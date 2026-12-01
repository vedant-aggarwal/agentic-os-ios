// Screen Time core, shared by the app (modules/screen-time) and its three Screen Time extensions
// (targets/screentime-monitor, -shieldconfig, -shieldaction). Each target compiles its own copy: edit THIS file
// (modules/screen-time/shared/ScreenTimeCore.swift) and run `node scripts/screentime-sync.js`; CI fails when a copy differs.
//
// What lives where:
//   keychain group "<team>.com.norrita.agenticos.shared" (already shared by the app and every extension; the API
//   can't make App Groups): service "agentic-os-screentime", accounts "state" (JSON STState), "queue" (events not yet
//   on the server) and "selection" (the FamilyActivitySelection he picked). The sign-in is service "agentic-os-pc",
//   accounts "token" and "api" (modules/shared-auth).
//   ManagedSettingsStore "nora": the shield. The app and its extensions share named stores.
//   Lists (2026-12-01): "feeds" (account "selection", as before), "games" ("selection.games") and "other"
//   ("selection.other"), plus up to 5 lists he names himself (account "lists": [{id, name}], each "selection.<id>"),
//   e.g. "Reddit" or "Chrome" with one app. Each is picked and counted on its own, so Nora sees where he goes when one
//   is locked and locks only the lists she (or he) names (the plan's lock.groups, default feeds). Apple never gives
//   app names; a list's name is the one he typed, sent to the server as a "lists" event.
//   DeviceActivity: "st.daily" (feeds), "st.daily.games", "st.daily.other" (00:00-23:59, repeats, a threshold every
//   5 / 10 / 15 minutes of use), "st.lock" (a server lock's end), "st.override" (the end of an unlock window, when the
//   shield goes back on), "st.b.<block id>" (one per work block today, a threshold at the block's feed limit).
//   Rules (2026-12-01, his ask): standing locks the phone keeps by itself, from the plan's "rules": the adult-website
//   filter (store "nora.rules", always), lists blocked all day ("always", e.g. Reddit; store "nora.rules") and the
//   night lock (store "nora.night", activity "st.night", e.g. 22:30-06:00: his night lists, and no deleting or
//   installing apps). Only an unlock from Nora (unlock_until) lifts their shields, never the filter; "Unlock now" is
//   off inside the night window.
//   Plan delivery: a silent push only reaches a running app, so the monitor extension also reads the plan on each
//   threshold (at most once a minute) and the shield's button reads it after an ask. The lock lands within one
//   threshold of use even with the app closed.
//
// Server contract (Agentic OS server, owner session):
//   POST /screentime/events {events: [{id, ts, kind, minutes_today?, group?, block_id?, note?}]} -> {ok, accepted}
//   GET  /screentime/plan -> {lock: {reason, until, groups?} | null, unlock_until, blocks: [{id, start, end, label,
//        feed_limit_min}], updated_at}

import DeviceActivity
import FamilyControls
import Foundation
import ManagedSettings
import Security

// MARK: - Model

struct STEvent: Codable {
  var id: String
  var ts: Int
  var kind: String // usage | shield_on | shield_off | unlock_request | unlock_now | auth | lists | slip
  var minutes_today: Int?
  var group: String? // usage of "games" or "other"; nil is feeds (what older builds sent)
  var block_id: String?
  var note: String?

  init(kind: String, minutes: Int? = nil, group: String? = nil, blockId: String? = nil, note: String? = nil, at: Date = Date()) {
    self.ts = Int(at.timeIntervalSince1970)
    self.kind = kind
    self.minutes_today = minutes
    self.group = group
    self.block_id = blockId
    self.note = note
    // usage is one per threshold per day, so a repeat of the same threshold dedupes on the server too
    if kind == "usage", let minutes {
      self.id = group.map { "st-\(ST.dayKey(at))-\($0)-u\(minutes)" } ?? "st-\(ST.dayKey(at))-u\(minutes)"
    } else {
      self.id = "st-\(kind)-\(UUID().uuidString.prefix(12).lowercased())"
    }
  }
}

struct STLock: Codable {
  var source: String // server | block
  var reason: String
  var until: Double // unix s
  var blockId: String?
  var at: Double
  var groups: [String]? // nil: feeds
}

struct STBlock: Codable {
  var id: String
  var label: String
  var start: Double
  var end: Double
  var limit: Int // minutes of feed use allowed inside the block
}

struct STNet: Codable {
  var ok = 0
  var fail = 0
  var lastAt: Double = 0
  var lastStatus = 0
  var lastFrom = ""
}

struct STRules: Codable, Equatable {
  var always: [String] = []      // lists shielded all day
  var night: [String] = []       // lists shielded inside the night window
  var nightStart = "22:30"
  var nightEnd = "06:00"
  var filter = true              // Apple's adult-website filter, all browsers
  var denyDelete = true          // at night: Agentic OS (and other apps) can't be deleted
  var denyInstall = true         // at night: no installing apps (a new browser)
  var filterDomains: [String] = ["redgifs.com"] // adult sites blocked by name on top of the filter

  init() {}
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let d = STRules()
    always = try c.decodeIfPresent([String].self, forKey: .always) ?? d.always
    night = try c.decodeIfPresent([String].self, forKey: .night) ?? d.night
    nightStart = try c.decodeIfPresent(String.self, forKey: .nightStart) ?? d.nightStart
    nightEnd = try c.decodeIfPresent(String.self, forKey: .nightEnd) ?? d.nightEnd
    filter = try c.decodeIfPresent(Bool.self, forKey: .filter) ?? d.filter
    denyDelete = try c.decodeIfPresent(Bool.self, forKey: .denyDelete) ?? d.denyDelete
    denyInstall = try c.decodeIfPresent(Bool.self, forKey: .denyInstall) ?? d.denyInstall
    filterDomains = try c.decodeIfPresent([String].self, forKey: .filterDomains) ?? d.filterDomains
  }
}

struct STState: Codable {
  var day = ""
  var minutes = 0
  var lastUsageAt: Double = 0
  var fired: [String] = []
  var rejected = 0 // thresholds dropped as early or duplicate today
  var registeredAt: Double = 0
  var tracking = false
  var lock: STLock?
  var overrideUntil: Double = 0 // "Unlock now": no shield before this
  var unlockUntil: Double = 0 // the server's unlock_until
  var unlockAskedAt: Double = 0
  var blocks: [STBlock] = []
  var lastSync: Double = 0
  var lastSyncError: String?
  var planUpdatedAt: String?
  var net = STNet() // the extensions' own POSTs: did they reach the server?
  var gMinutes: [String: Int] = [:] // games / other: today's minutes (feeds stay in minutes / fired / lastUsageAt)
  var gFired: [String: [String]] = [:]
  var gLast: [String: Double] = [:]
  var unlockDay = ""
  var unlockCount = 0 // "Unlock now" presses today: each makes the next wait longer
  var held: STLock? // the lock an unlock window lifted, put back when the window ends
  var lastPlanFetch: Double = 0
  var rules = STRules()

  init() {}

  // every field optional on the way in, so a state saved by an older build still loads
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    day = try c.decodeIfPresent(String.self, forKey: .day) ?? ""
    minutes = try c.decodeIfPresent(Int.self, forKey: .minutes) ?? 0
    lastUsageAt = try c.decodeIfPresent(Double.self, forKey: .lastUsageAt) ?? 0
    fired = try c.decodeIfPresent([String].self, forKey: .fired) ?? []
    rejected = try c.decodeIfPresent(Int.self, forKey: .rejected) ?? 0
    registeredAt = try c.decodeIfPresent(Double.self, forKey: .registeredAt) ?? 0
    tracking = try c.decodeIfPresent(Bool.self, forKey: .tracking) ?? false
    lock = try c.decodeIfPresent(STLock.self, forKey: .lock)
    overrideUntil = try c.decodeIfPresent(Double.self, forKey: .overrideUntil) ?? 0
    unlockUntil = try c.decodeIfPresent(Double.self, forKey: .unlockUntil) ?? 0
    unlockAskedAt = try c.decodeIfPresent(Double.self, forKey: .unlockAskedAt) ?? 0
    blocks = try c.decodeIfPresent([STBlock].self, forKey: .blocks) ?? []
    lastSync = try c.decodeIfPresent(Double.self, forKey: .lastSync) ?? 0
    lastSyncError = try c.decodeIfPresent(String.self, forKey: .lastSyncError)
    planUpdatedAt = try c.decodeIfPresent(String.self, forKey: .planUpdatedAt)
    net = try c.decodeIfPresent(STNet.self, forKey: .net) ?? STNet()
    gMinutes = try c.decodeIfPresent([String: Int].self, forKey: .gMinutes) ?? [:]
    gFired = try c.decodeIfPresent([String: [String]].self, forKey: .gFired) ?? [:]
    gLast = try c.decodeIfPresent([String: Double].self, forKey: .gLast) ?? [:]
    unlockDay = try c.decodeIfPresent(String.self, forKey: .unlockDay) ?? ""
    unlockCount = try c.decodeIfPresent(Int.self, forKey: .unlockCount) ?? 0
    held = try c.decodeIfPresent(STLock.self, forKey: .held)
    lastPlanFetch = try c.decodeIfPresent(Double.self, forKey: .lastPlanFetch) ?? 0
    rules = try c.decodeIfPresent(STRules.self, forKey: .rules) ?? STRules()
  }
}

// MARK: - Core

enum ST {
  static let service = "agentic-os-screentime"
  static let authService = "agentic-os-pc"
  static let fallbackApi = "https://agentic.norrita.com/api/v1"
  static let stepMinutes = 5
  /// 48 thresholds (5 minutes to 4 hours). Apple documents no cap on events per activity, but forum reports show
  /// large sets misbehaving; 48 stays well clear and covers a bad day. Past 4 hours the count stays at 240.
  static let capMinutes = 240
  // DeviceActivity allows 20 monitored activities per app: 3 + 5 lists' dailies, lock, override, night and 9 blocks
  static let maxBlocks = 9
  static let maxCustomLists = 5
  static let daily = DeviceActivityName("st.daily")
  static let lockActivity = DeviceActivityName("st.lock")
  static let overrideActivity = DeviceActivityName("st.override")
  static let builtIn = ["feeds", "games", "other"]
  static let builtInNames = ["feeds": "Feeds", "games": "Games", "other": "Other distractions"]
  static var groups: [String] { builtIn + customLists().map(\.id) }
  static let unlockWindowMin = 10

  /// Minutes between thresholds: fine for feeds and his own lists, coarser for games and other.
  static func step(_ g: String) -> Int { g == "games" ? 10 : g == "other" ? 15 : 5 }
  static func dailyName(_ g: String) -> DeviceActivityName { g == "feeds" ? daily : DeviceActivityName("st.daily.\(g)") }
  static func groupOf(_ a: DeviceActivityName) -> String? {
    if a == daily { return "feeds" }
    let p = "st.daily."
    guard a.rawValue.hasPrefix(p) else { return nil }
    let g = String(a.rawValue.dropFirst(p.count))
    return groups.contains(g) ? g : nil
  }
  /// The wait before "Unlock now" works: 1, 3, then 10 minutes, by how often he has used it today.
  static func unlockWait(count: Int) -> Int { count <= 0 ? 60 : count == 1 ? 180 : 600 }
  static func unlockCountToday() -> Int { let s = loadState(); return s.unlockDay == dayKey() ? s.unlockCount : 0 }
  static let blockPrefix = "st.b."
  static let shieldStore = ManagedSettingsStore(named: ManagedSettingsStore.Name("nora"))
  static let ruleStore = ManagedSettingsStore(named: ManagedSettingsStore.Name("nora.rules"))
  static let nightStore = ManagedSettingsStore(named: ManagedSettingsStore.Name("nora.night"))
  static let nightActivity = DeviceActivityName("st.night")

  // MARK: time

  static func dayKey(_ d: Date = Date()) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: d)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  static func minutesSinceMidnight(_ d: Date = Date()) -> Int {
    Int(d.timeIntervalSince(Calendar.current.startOfDay(for: d)) / 60)
  }

  static func endOfDay(_ d: Date = Date()) -> Double {
    Calendar.current.startOfDay(for: d).addingTimeInterval(86_400 - 1).timeIntervalSince1970
  }

  /// ISO 8601 (with or without fractions or zone), unix seconds or ms, or "HH:MM" (today, local).
  static func parseTime(_ v: Any?) -> Double? {
    if let n = v as? NSNumber { let x = n.doubleValue; return x > 1e12 ? x / 1000 : x }
    guard let s = (v as? String)?.trimmingCharacters(in: .whitespaces), !s.isEmpty else { return nil }
    if let x = Double(s) { return x > 1e12 ? x / 1000 : x }
    let hm = s.split(separator: ":")
    if s.count <= 5, hm.count == 2, let h = Int(hm[0]), let m = Int(hm[1]) {
      return Calendar.current.date(bySettingHour: h, minute: m, second: 0, of: Date())?.timeIntervalSince1970
    }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: s) { return d.timeIntervalSince1970 }
    f.formatOptions = [.withInternetDateTime]
    if let d = f.date(from: s) { return d.timeIntervalSince1970 }
    // no zone: local time
    let l = DateFormatter()
    l.locale = Locale(identifier: "en_US_POSIX")
    for fmt in ["yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm"] {
      l.dateFormat = fmt
      if let d = l.date(from: s) { return d.timeIntervalSince1970 }
    }
    return nil
  }

  // MARK: keychain

  /// The app's bundle ID, also from inside an extension (<app>.<Extension>).
  static var appBundleId: String {
    let id = Bundle.main.bundleIdentifier ?? "com.norrita.agenticos"
    guard Bundle.main.bundleURL.pathExtension == "appex", let dot = id.lastIndex(of: ".") else { return id }
    return String(id[..<dot])
  }

  /// "<team>.<app>.shared", read off a probe item's default access group (its first keychain-access-groups entry).
  static let group: String? = {
    let probe: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "agentic-os-probe",
      kSecAttrAccount as String: "probe-st",
    ]
    var attrs = probe
    attrs[kSecReturnAttributes as String] = true
    var out: CFTypeRef?
    var st = SecItemCopyMatching(attrs as CFDictionary, &out)
    if st == errSecItemNotFound {
      var add = attrs
      add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
      st = SecItemAdd(add as CFDictionary, &out)
    }
    guard st == errSecSuccess, let a = out as? [String: Any], let g = a[kSecAttrAccessGroup as String] as? String,
          let team = g.split(separator: ".").first else { return nil }
    return "\(team).\(ST.appBundleId).shared"
  }()

  static func read(_ account: String, service: String = ST.service) -> Data? {
    let q: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess else { return nil }
    return out as? Data
  }

  @discardableResult
  static func write(_ account: String, _ data: Data?) -> Bool {
    var key: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    if let group { key[kSecAttrAccessGroup as String] = group }
    guard let data else { return SecItemDelete(key as CFDictionary) == errSecSuccess }
    let st = SecItemUpdate(key as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if st == errSecSuccess { return true }
    if st != errSecItemNotFound { SecItemDelete(key as CFDictionary) }
    var add = key
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
  }

  // MARK: state, queue, selection

  static func loadState() -> STState {
    guard let d = read("state"), let s = try? JSONDecoder().decode(STState.self, from: d) else { return STState() }
    return s
  }

  static func saveState(_ s: STState) {
    if let d = try? JSONEncoder().encode(s) { write("state", d) }
  }

  @discardableResult
  static func mutate<T>(_ f: (inout STState) -> T) -> T {
    var s = loadState()
    let r = f(&s)
    saveState(s)
    return r
  }

  static func queue() -> [STEvent] {
    guard let d = read("queue"), let q = try? JSONDecoder().decode([STEvent].self, from: d) else { return [] }
    return q
  }

  static func enqueue(_ e: STEvent) {
    var q = queue().filter { $0.id != e.id }
    q.append(e)
    if q.count > 400 { q.removeFirst(q.count - 400) }
    if let d = try? JSONEncoder().encode(q) { write("queue", d) }
  }

  static func dequeue(_ ids: Set<String>) {
    let q = queue().filter { !ids.contains($0.id) }
    if let d = try? JSONEncoder().encode(q) { write("queue", d) }
  }

  static func selectionAccount(_ g: String) -> String { g == "feeds" ? "selection" : "selection.\(g)" }

  static func selection(_ g: String = "feeds") -> FamilyActivitySelection? {
    guard let d = read(selectionAccount(g)) else { return nil }
    return try? JSONDecoder().decode(FamilyActivitySelection.self, from: d)
  }

  static func saveSelection(_ s: FamilyActivitySelection, group g: String = "feeds") {
    if let d = try? JSONEncoder().encode(s) { write(selectionAccount(g), d) }
  }

  /// The picked apps of these groups together (nil when none of them has any).
  static func union(_ gs: [String]) -> FamilyActivitySelection? {
    var out = FamilyActivitySelection()
    var any = false
    for g in gs {
      guard let s = selection(g), !isEmpty(s) else { continue }
      any = true
      out.applicationTokens.formUnion(s.applicationTokens)
      out.categoryTokens.formUnion(s.categoryTokens)
      out.webDomainTokens.formUnion(s.webDomainTokens)
    }
    return any ? out : nil
  }

  static func anyPicked() -> Bool { groups.contains { !isEmpty(selection($0)) } }

  // MARK: his own lists

  struct STList: Codable { var id: String; var name: String }

  static func customLists() -> [STList] {
    guard let d = read("lists"), let l = try? JSONDecoder().decode([STList].self, from: d) else { return [] }
    return l
  }

  static func listName(_ id: String) -> String {
    builtInNames[id] ?? customLists().first { $0.id == id }?.name ?? id
  }

  /// A new list named by him. Its id is a slug of the name ("Reddit" -> "reddit", "YT Shorts" -> "yt-shorts"), made
  /// unique. nil when the name is empty or there are already maxCustomLists.
  static func addList(_ name: String) -> String? {
    let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(24))
    var l = customLists()
    guard !clean.isEmpty, l.count < maxCustomLists else { return nil }
    var slug = String(clean.lowercased().map { $0.isLetter || $0.isNumber ? $0 : "-" })
    while slug.contains("--") { slug = slug.replacingOccurrences(of: "--", with: "-") }
    slug = slug.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    if slug.isEmpty || !slug.allSatisfy({ $0.isASCII }) { slug = "list" }
    slug = String(slug.prefix(20))
    var id = slug, n = 2
    while builtIn.contains(id) || l.contains(where: { $0.id == id }) { id = "\(slug)-\(n)"; n += 1 }
    l.append(STList(id: id, name: clean))
    if let d = try? JSONEncoder().encode(l) { write("lists", d) }
    enqueueLists()
    return id
  }

  /// Removes one of his lists: its picks, its daily activity, and it from any lock.
  static func removeList(_ id: String) {
    guard !builtIn.contains(id) else { return }
    let l = customLists().filter { $0.id != id }
    if let d = try? JSONEncoder().encode(l) { write("lists", d) }
    write(selectionAccount(id), nil)
    DeviceActivityCenter().stopMonitoring([dailyName(id)])
    if let lock = loadState().lock, let gs = lock.groups, gs.contains(id) {
      let left = gs.filter { $0 != id }
      if let sel = union(left.isEmpty ? ["feeds"] : left) { shieldOn(sel) } else { shieldStore.clearAllSettings() }
    }
    enqueueLists()
  }

  /// Tells the server the names of the lists ("lists" event, note "id=Name;id=Name").
  static func enqueueLists() {
    let note = groups.map { "\($0)=\(listName($0).replacingOccurrences(of: ";", with: ",").replacingOccurrences(of: "=", with: "-"))" }
      .joined(separator: ";")
    enqueue(STEvent(kind: "lists", note: String(note.prefix(300))))
  }

  static func isEmpty(_ s: FamilyActivitySelection?) -> Bool {
    guard let s else { return true }
    return s.applicationTokens.isEmpty && s.categoryTokens.isEmpty && s.webDomainTokens.isEmpty
  }

  // MARK: network

  static var token: String? { read("token", service: authService).flatMap { String(data: $0, encoding: .utf8) } }
  static var api: String { read("api", service: authService).flatMap { String(data: $0, encoding: .utf8) } ?? fallbackApi }

  /// JSON call to the server with the owner session. (0, nil) when signed out or unreachable.
  static func send(_ path: String, method: String = "GET", body: Data? = nil, timeout: TimeInterval = 15) async -> (Int, Data?) {
    guard let token, let url = URL(string: api + path) else { return (0, nil) }
    var r = URLRequest(url: url)
    r.httpMethod = method
    r.timeoutInterval = timeout
    r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    r.setValue("native", forHTTPHeaderField: "X-Client")
    if let body {
      r.httpBody = body
      r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    do {
      let (data, resp) = try await URLSession.shared.data(for: r)
      return ((resp as? HTTPURLResponse)?.statusCode ?? 0, data)
    } catch {
      return (0, nil)
    }
  }

  /// POSTs every queued event; the ones the server took leave the queue. Returns the HTTP status (0: unreachable).
  @discardableResult
  static func flush(from: String, timeout: TimeInterval = 15) async -> Int {
    let q = queue()
    guard !q.isEmpty else { return 200 }
    guard let body = try? JSONEncoder().encode(["events": q]) else { return 0 }
    let (status, _) = await send("/screentime/events", method: "POST", body: body, timeout: timeout)
    if (200..<300).contains(status) { dequeue(Set(q.map(\.id))) }
    if from != "app" {
      mutate { s in
        if (200..<300).contains(status) { s.net.ok += 1 } else { s.net.fail += 1 }
        s.net.lastAt = Date().timeIntervalSince1970
        s.net.lastStatus = status
        s.net.lastFrom = from
      }
    }
    return status
  }

  /// For an extension whose life ends when its synchronous callback returns (Apple: DeviceActivityMonitor): wait up to
  /// `seconds` for the POST. Everything is already queued, so a cut-off request is sent by the app later.
  static func flushBlocking(from: String, seconds: TimeInterval = 4) {
    let done = DispatchSemaphore(value: 0)
    Task.detached {
      _ = await ST.flush(from: from, timeout: seconds)
      done.signal()
    }
    _ = done.wait(timeout: .now() + seconds + 0.5)
  }

  // MARK: usage

  /// One threshold of a group's daily activity ("u.<minutes>"). Thresholds can fire early or twice (iOS 26.x reports),
  /// so a threshold counts only when it is new today, is above today's count, fits in the time since midnight, and
  /// (outside the catch-up burst right after the schedule is registered, when past use today is replayed) the count
  /// grows no faster than the clock. Returns the usage event, or nil when dropped.
  static func recordUsage(minutes m: Int, group g: String = "feeds", at now: Date = Date()) -> STEvent? {
    mutate { s -> STEvent? in
      let day = dayKey(now), t = now.timeIntervalSince1970
      if s.day != day {
        s.day = day; s.minutes = 0; s.fired = []; s.lastUsageAt = 0; s.rejected = 0
        s.gMinutes = [:]; s.gFired = [:]; s.gLast = [:]
      }
      let feeds = g == "feeds"
      let name = "u.\(m)"
      var fired = feeds ? s.fired : (s.gFired[g] ?? [])
      let have = feeds ? s.minutes : (s.gMinutes[g] ?? 0)
      let last = feeds ? s.lastUsageAt : (s.gLast[g] ?? 0)
      if fired.contains(name) { s.rejected += 1; return nil }
      if m <= have {
        fired.append(name)
        if feeds { s.fired = fired } else { s.gFired[g] = fired }
        return nil
      }
      if m > minutesSinceMidnight(now) + 1 { s.rejected += 1; return nil }
      let catchUp = t - s.registeredAt < 180
      if !catchUp, last > 0, t - last + 60 < Double(m - have) * 60 { s.rejected += 1; return nil }
      fired.append(name)
      if feeds {
        s.fired = fired; s.minutes = m; s.lastUsageAt = t
      } else {
        s.gFired[g] = fired; s.gMinutes[g] = m; s.gLast[g] = t
      }
      return STEvent(kind: "usage", minutes: m, group: feeds ? nil : g, at: now)
    }
  }

  /// (Re)registers one group's daily activity with a threshold every step(g) minutes of use of its picked apps.
  static func startDaily(_ g: String = "feeds") throws {
    let name = dailyName(g)
    let center = DeviceActivityCenter()
    guard let sel = selection(g), !isEmpty(sel) else {
      center.stopMonitoring([name])
      let left = groups.contains { center.activities.contains(dailyName($0)) }
      mutate { s in s.tracking = left }
      return
    }
    var events: [DeviceActivityEvent.Name: DeviceActivityEvent] = [:]
    for m in stride(from: step(g), through: capMinutes, by: step(g)) {
      events[DeviceActivityEvent.Name("u.\(m)")] = event(sel, minutes: m, past: true)
    }
    let schedule = DeviceActivitySchedule(intervalStart: DateComponents(hour: 0, minute: 0),
                                          intervalEnd: DateComponents(hour: 23, minute: 59), repeats: true)
    center.stopMonitoring([name])
    mutate { s in s.registeredAt = Date().timeIntervalSince1970; s.tracking = true }
    try center.startMonitoring(name, during: schedule, events: events)
  }

  /// Every group's daily activity (an empty group's is stopped). Throws the first failure after trying them all.
  static func startAllDaily() throws {
    var first: Error?
    for g in groups {
      do { try startDaily(g) } catch { if first == nil { first = error } }
    }
    if let first { throw first }
  }

  static func stopDaily() {
    DeviceActivityCenter().stopMonitoring(groups.map(dailyName))
    mutate { s in s.tracking = false }
  }

  static func event(_ sel: FamilyActivitySelection, minutes: Int, past: Bool) -> DeviceActivityEvent {
    let threshold = DateComponents(minute: minutes)
    if #available(iOS 17.4, *) {
      return DeviceActivityEvent(applications: sel.applicationTokens, categories: sel.categoryTokens,
                                 webDomains: sel.webDomainTokens, threshold: threshold, includesPastActivity: past)
    }
    return DeviceActivityEvent(applications: sel.applicationTokens, categories: sel.categoryTokens,
                               webDomains: sel.webDomainTokens, threshold: threshold)
  }

  // MARK: shield

  /// Shields the selection unless he pressed Unlock now or the server granted an unlock that still holds. Returns the
  /// shield_on event (queued), or nil when nothing was applied.
  @discardableResult
  static func applyShield(reason: String, source: String, until: Double, blockId: String? = nil,
                          groups gs: [String] = ["feeds"]) -> STEvent? {
    let now = Date().timeIntervalSince1970
    guard let sel = union(gs) else { return nil }
    let s = loadState()
    if now < s.overrideUntil || now < s.unlockUntil || until <= now { return nil }
    if let l = s.lock, l.source == source, l.reason == reason, l.blockId == blockId, abs(l.until - until) < 1,
       (l.groups ?? ["feeds"]) == gs {
      shieldOn(sel) // already recorded; make sure it is applied
      return nil
    }
    shieldOn(sel)
    mutate { st in
      st.lock = STLock(source: source, reason: reason, until: until, blockId: blockId, at: now, groups: gs)
      st.held = nil
    }
    let e = STEvent(kind: "shield_on", blockId: blockId, note: String("\(source) [\(gs.joined(separator: ","))]: \(reason)".prefix(200)))
    enqueue(e)
    return e
  }

  static func shieldOn(_ sel: FamilyActivitySelection) {
    let st = shieldStore
    st.shield.applications = sel.applicationTokens.isEmpty ? nil : sel.applicationTokens
    st.shield.applicationCategories = sel.categoryTokens.isEmpty ? nil : .specific(sel.categoryTokens)
    st.shield.webDomains = sel.webDomainTokens.isEmpty ? nil : sel.webDomainTokens
    st.shield.webDomainCategories = sel.categoryTokens.isEmpty ? nil : .specific(sel.categoryTokens)
  }

  /// Removes the shield. Queues shield_off when there was one.
  @discardableResult
  static func clearShield(note: String) -> STEvent? {
    shieldStore.clearAllSettings()
    let had = mutate { s -> STLock? in let l = s.lock; s.lock = nil; return l }
    guard let had else { return nil }
    let e = STEvent(kind: "shield_off", blockId: had.blockId, note: note)
    enqueue(e)
    return e
  }

  // MARK: plan (the app: foreground, background refresh, silent push)

  /// Reads GET /screentime/plan and applies it: the server's lock or unlock, and today's work blocks as DeviceActivity
  /// schedules whose feed-limit threshold the monitor extension turns into a shield while the app is closed.
  static func applyPlan(_ plan: [String: Any], full: Bool = true) {
    let now = Date().timeIntervalSince1970
    let unlockUntil = parseTime(plan["unlock_until"]) ?? 0
    if let rj = plan["rules"] as? [String: Any] {
      var r = STRules()
      r.always = (rj["always"] as? [String]) ?? []
      if let n = rj["night"] as? [String: Any] {
        r.night = (n["groups"] as? [String]) ?? []
        r.nightStart = (n["start"] as? String) ?? r.nightStart
        r.nightEnd = (n["end"] as? String) ?? r.nightEnd
        r.denyDelete = (n["deny_delete"] as? Bool) ?? r.denyDelete
        r.denyInstall = (n["deny_install"] as? Bool) ?? r.denyInstall
      }
      r.filter = (rj["adult_filter"] as? Bool) ?? r.filter
      r.filterDomains = (rj["filter_domains"] as? [String]) ?? r.filterDomains
      let old = loadState().rules
      mutate { s in s.rules = r }
      if old != r || !DeviceActivityCenter().activities.contains(nightActivity) { registerNight() }
    }
    var blocks: [STBlock] = []
    for case let b as [String: Any] in (plan["blocks"] as? [Any]) ?? [] {
      guard let start = parseTime(b["start"]), let end = parseTime(b["end"]), end > now, end > start else { continue }
      let id = (b["id"] as? String) ?? (b["id"] as? NSNumber)?.stringValue ?? "\(Int(start))"
      let limit = (b["feed_limit_min"] as? NSNumber)?.intValue ?? 0
      blocks.append(STBlock(id: id, label: (b["label"] as? String) ?? "Work block", start: start, end: end, limit: max(0, limit)))
    }
    blocks.sort { $0.start < $1.start }
    blocks = Array(blocks.prefix(maxBlocks))
    mutate { s in
      s.unlockUntil = unlockUntil
      s.blocks = blocks
      s.planUpdatedAt = plan["updated_at"] as? String
    }

    // the server's lock
    let current = loadState().lock
    if unlockUntil > now {
      if let current {
        mutate { s in s.held = current }
        clearShield(note: "server unlock_until")
      }
      scheduleOverrideEnd(unlockUntil) // the rules' shields come back at its end too
    } else if let lock = plan["lock"] as? [String: Any] {
      let until = parseTime(lock["until"]) ?? endOfDay()
      let reason = (lock["reason"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Focus time"
      var gs = ((lock["groups"] as? [String]) ?? []).filter { groups.contains($0) }
      if gs.isEmpty { gs = ["feeds"] }
      if until <= now {
        if current?.source == "server" { clearShield(note: "server lock ended") }
      } else if applyShield(reason: reason, source: "server", until: until, groups: gs) != nil {
        scheduleLockEnd(until)
      }
    } else if current?.source == "server" {
      clearShield(note: "server lock null")
      DeviceActivityCenter().stopMonitoring([lockActivity])
    }
    // a block's shield whose block is gone from the plan
    if let l = loadState().lock, l.source == "block", !blocks.contains(where: { $0.id == l.blockId && $0.end > now }) {
      clearShield(note: "block no longer in plan")
    }
    if full { registerBlocks(blocks) }
    applyRules()
  }

  // MARK: rules

  static func minutesOf(_ hm: String) -> Int? {
    let p = hm.split(separator: ":")
    guard p.count == 2, let h = Int(p[0]), let m = Int(p[1]), (0..<24).contains(h), (0..<60).contains(m) else { return nil }
    return h * 60 + m
  }

  static func inNight(_ r: STRules, at d: Date = Date()) -> Bool {
    guard let a = minutesOf(r.nightStart), let b = minutesOf(r.nightEnd), a != b else { return false }
    let m = minutesSinceMidnight(d)
    return a > b ? (m >= a || m < b) : (m >= a && m < b)
  }

  static func setShield(_ st: ManagedSettingsStore, _ sel: FamilyActivitySelection?) {
    guard let sel, !isEmpty(sel) else {
      st.shield.applications = nil; st.shield.applicationCategories = nil
      st.shield.webDomains = nil; st.shield.webDomainCategories = nil
      return
    }
    st.shield.applications = sel.applicationTokens.isEmpty ? nil : sel.applicationTokens
    st.shield.applicationCategories = sel.categoryTokens.isEmpty ? nil : .specific(sel.categoryTokens)
    st.shield.webDomains = sel.webDomainTokens.isEmpty ? nil : sel.webDomainTokens
    st.shield.webDomainCategories = sel.categoryTokens.isEmpty ? nil : .specific(sel.categoryTokens)
  }

  /// The standing rules, applied from the saved copy (app, monitor extension, shield button all call this): the
  /// adult filter and the always-lists on "nora.rules"; inside the night window the night lists and no deleting or
  /// installing apps on "nora.night". Nora's unlock window lifts the shields only.
  static func applyRules(at d: Date = Date()) {
    let s = loadState()
    let r = s.rules
    let unlocked = d.timeIntervalSince1970 < s.unlockUntil
    ruleStore.webContent.blockedByFilter = r.filter ? .auto(Set(r.filterDomains.map { WebDomain(domain: $0) })) : nil
    setShield(ruleStore, unlocked ? nil : union(r.always))
    let night = inNight(r, at: d)
    setShield(nightStore, night && !unlocked ? union(r.night) : nil)
    nightStore.application.denyAppRemoval = night && r.denyDelete ? true : nil
    nightStore.application.denyAppInstallation = night && r.denyInstall ? true : nil
  }

  /// The shield's line when a rule (not a lock) put it there.
  static func ruleReason(at d: Date = Date()) -> String {
    let r = loadState().rules
    return inNight(r, at: d) ? "Raat ka lock, \(r.nightStart) se \(r.nightEnd) tak. Sirf Nora khol sakti hai."
                             : "Ye hamesha band hai. Sirf Nora khol sakti hai."
  }

  /// A list a rule holds now (all day, or the night lists inside the night): its picks can't shrink and it can't be
  /// removed until Nora changes the rule.
  static func ruleHolds(_ g: String, at d: Date = Date()) -> Bool {
    let r = loadState().rules
    return r.always.contains(g) || (inNight(r, at: d) && r.night.contains(g))
  }

  static func covers(_ a: FamilyActivitySelection, _ b: FamilyActivitySelection?) -> Bool {
    guard let b else { return true }
    return b.applicationTokens.isSubset(of: a.applicationTokens) && b.categoryTokens.isSubset(of: a.categoryTokens)
      && b.webDomainTokens.isSubset(of: a.webDomainTokens)
  }

  /// The night window as a repeating DeviceActivity, so the monitor extension switches it on and off by itself.
  static func registerNight() {
    let center = DeviceActivityCenter()
    center.stopMonitoring([nightActivity])
    let r = loadState().rules
    guard let a = minutesOf(r.nightStart), let b = minutesOf(r.nightEnd), a != b,
          !r.night.isEmpty || r.denyDelete || r.denyInstall else { return }
    let sch = DeviceActivitySchedule(intervalStart: DateComponents(hour: a / 60, minute: a % 60),
                                     intervalEnd: DateComponents(hour: b / 60, minute: b % 60), repeats: true)
    try? center.startMonitoring(nightActivity, during: sch)
  }

  /// Reads the plan and applies it (the lock part only when full is false: the extensions don't touch block
  /// schedules). Returns false when the server didn't answer.
  @discardableResult
  static func syncPlan(from: String, timeout: TimeInterval = 6, full: Bool = false) async -> Bool {
    _ = await flush(from: from, timeout: timeout)
    let (code, data) = await send("/screentime/plan", timeout: timeout)
    guard (200..<300).contains(code), let d = data,
          let plan = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return false }
    applyPlan(plan, full: full)
    mutate { s in s.lastPlanFetch = Date().timeIntervalSince1970; s.lastSync = s.lastPlanFetch; s.lastSyncError = nil }
    _ = await flush(from: from, timeout: timeout) // what applying it queued
    return true
  }

  /// For the monitor extension: sends what is queued and, at most once a minute, reads the plan, waiting up to
  /// `seconds` (its life ends when the callback returns).
  static func syncPlanBlocking(from: String, seconds: TimeInterval = 5, force: Bool = false) {
    let due = force || Date().timeIntervalSince1970 - loadState().lastPlanFetch > 60
    let done = DispatchSemaphore(value: 0)
    Task.detached {
      if due { _ = await ST.syncPlan(from: from, timeout: seconds / 2) } else { _ = await ST.flush(from: from, timeout: seconds) }
      done.signal()
    }
    _ = done.wait(timeout: .now() + seconds + 0.5)
  }

  /// "Unlock now" (after the app's wait): the shield comes off for unlockWindowMin minutes, then the lock it lifted
  /// goes back on (the monitor extension at st.override's end). Each press today makes the next wait longer. The
  /// server hears unlock_now with the window's end. Returns that end.
  @discardableResult
  static func hardUnlock() -> Double? {
    if inNight(loadState().rules) { return nil } // at night only Nora unlocks (his rule)
    let now = Date().timeIntervalSince1970
    let until = now + Double(unlockWindowMin * 60)
    let day = dayKey()
    let lock = loadState().lock
    mutate { st in
      if st.unlockDay != day { st.unlockDay = day; st.unlockCount = 0 }
      st.unlockCount += 1
      st.overrideUntil = until
      if let lock, lock.until > until { st.held = lock }
    }
    clearShield(note: "unlock now")
    shieldStore.clearAllSettings()
    enqueue(STEvent(kind: "unlock_now", blockId: lock?.blockId, note: "until \(Int(until))"))
    scheduleOverrideEnd(until)
    return until
  }

  /// An unlock window ended (the monitor extension): the held lock goes back on if it still runs.
  static func endUnlockWindow() {
    let now = Date().timeIntervalSince1970
    let s = loadState()
    mutate { st in
      if now >= st.overrideUntil - 60 { st.overrideUntil = 0 }
      if now >= st.unlockUntil - 60 { st.unlockUntil = 0 }
    }
    if s.lock == nil, let h = s.held, h.until > now,
       applyShield(reason: h.reason, source: h.source, until: h.until, blockId: h.blockId, groups: h.groups ?? ["feeds"]) != nil,
       h.source == "server" {
      scheduleLockEnd(h.until)
    }
    applyRules()
  }

  static func scheduleOverrideEnd(_ until: Double) {
    let center = DeviceActivityCenter()
    center.stopMonitoring([overrideActivity])
    let now = Date()
    let end = Date(timeIntervalSince1970: until)
    guard end > now else { return }
    try? center.startMonitoring(overrideActivity, during: schedule(min(now, end.addingTimeInterval(-15 * 60)), end, extendTo15: false))
  }

  /// The monitor extension removes a server shield when its time is up, app open or not.
  static func scheduleLockEnd(_ until: Double) {
    let center = DeviceActivityCenter()
    center.stopMonitoring([lockActivity])
    let now = Date()
    // DeviceActivity wants an interval of at least 15 minutes: start it earlier when the lock ends sooner
    let end = Date(timeIntervalSince1970: until)
    let start = min(now, end.addingTimeInterval(-15 * 60))
    guard end > now else { return }
    try? center.startMonitoring(lockActivity, during: schedule(start, end, extendTo15: false))
  }

  static func registerBlocks(_ blocks: [STBlock]) {
    let center = DeviceActivityCenter()
    let keep = Set(blocks.map { blockPrefix + $0.id })
    let stale = center.activities.filter { $0.rawValue.hasPrefix(blockPrefix) && !keep.contains($0.rawValue) }
    if !stale.isEmpty { center.stopMonitoring(stale) }
    guard let sel = selection(), !isEmpty(sel) else { return }
    let now = Date()
    for b in blocks {
      let name = DeviceActivityName(blockPrefix + b.id)
      let start = max(now, Date(timeIntervalSince1970: b.start))
      let end = Date(timeIntervalSince1970: b.end)
      guard end > start else { continue }
      var events: [DeviceActivityEvent.Name: DeviceActivityEvent] = [:]
      if b.limit > 0 { events[DeviceActivityEvent.Name("limit")] = event(sel, minutes: b.limit, past: false) }
      center.stopMonitoring([name])
      try? center.startMonitoring(name, during: schedule(start, end, extendTo15: true), events: events)
    }
  }

  static func schedule(_ start: Date, _ end: Date, extendTo15: Bool) -> DeviceActivitySchedule {
    var e = end
    if extendTo15, e.timeIntervalSince(start) < 15 * 60 { e = start.addingTimeInterval(15 * 60) }
    let parts: Set<Calendar.Component> = [.year, .month, .day, .hour, .minute, .second]
    return DeviceActivitySchedule(intervalStart: Calendar.current.dateComponents(parts, from: start),
                                  intervalEnd: Calendar.current.dateComponents(parts, from: e), repeats: false)
  }

  static func block(_ activity: DeviceActivityName) -> STBlock? {
    guard activity.rawValue.hasPrefix(blockPrefix) else { return nil }
    let id = String(activity.rawValue.dropFirst(blockPrefix.count))
    return loadState().blocks.first { $0.id == id }
  }

  static func blockReason(_ b: STBlock) -> String {
    b.limit > 0 ? "\(b.label): feed limit \(b.limit) min crossed" : "\(b.label): no feeds in this block"
  }
}
