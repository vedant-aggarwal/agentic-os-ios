import BackgroundTasks
import DeviceActivity
import ExpoModulesCore
import FamilyControls
import ManagedSettings
import SwiftUI
import UIKit

/// JS side of Screen Time (src/lib/screenTime.ts): authorize, pick the feed apps, today's minutes, the lock and
/// "Unlock now", and a sync with the server. The same sync runs natively on a background refresh and on a silent
/// push with a "screentime" key, so the lock follows the server's plan with JS not running. ScreenTimeCore.swift (a
/// copy of modules/screen-time/shared/ScreenTimeCore.swift) holds what the app shares with the extensions.
public final class AosScreenTimeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AosScreenTime")

    Function("status") { () -> [String: Any] in
      ScreenTimeSync.status()
    }

    AsyncFunction("authorize") { () async -> [String: Any] in
      do {
        try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
      } catch {
        ST.enqueue(STEvent(kind: "auth", note: "failed: \(String(describing: error).prefix(160))"))
        var s = ScreenTimeSync.status()
        s["error"] = Self.authError(error)
        return s
      }
      ST.enqueue(STEvent(kind: "auth", note: ScreenTimeSync.authName()))
      if ST.anyPicked() { try? ST.startAllDaily() }
      _ = await ScreenTimeSync.run(reason: "authorized")
      return ScreenTimeSync.status()
    }

    /// Shows Apple's app picker over the app for one group (feeds | games | other). Resolves { changed, apps,
    /// categories, domains }.
    AsyncFunction("pick") { (group: String?, promise: Promise) in
      let g = ST.groups.contains(group ?? "") ? group! : "feeds"
      guard let top = self.appContext?.utilities?.currentViewController() else {
        promise.resolve(["changed": false, "error": "No screen to show the picker on."] as [String: Any])
        return
      }
      var host: UIViewController?
      let view = FeedPicker(title: ScreenTimeSync.title(g), selection: ST.selection(g) ?? FamilyActivitySelection()) { picked in
        host?.dismiss(animated: true)
        host = nil
        guard let picked else {
          promise.resolve(["changed": false])
          return
        }
        if ST.ruleHolds(g), !ST.covers(picked, ST.selection(g)) {
          promise.resolve(["changed": false, "error": "\(ST.listName(g)) is in your rules right now, so you can add apps but not take any out. Ask Nora to change the rule."] as [String: Any])
          return
        }
        ST.saveSelection(picked, group: g)
        ST.applyRules()
        var problem: String?
        do { try ST.startDaily(g) } catch { problem = "Tracking didn't start: \(error.localizedDescription)" }
        // a shield that is on covers the new choice of the groups it locks; today's blocks watch the feeds
        if let l = ST.loadState().lock, let sel = ST.union(l.groups ?? ["feeds"]) { ST.shieldOn(sel) }
        if g == "feeds" { ST.registerBlocks(ST.loadState().blocks) }
        var out: [String: Any] = [
          "changed": true, "apps": picked.applicationTokens.count, "categories": picked.categoryTokens.count,
          "domains": picked.webDomainTokens.count,
        ]
        if let problem { out["error"] = problem }
        promise.resolve(out)
      }
      let vc = UIHostingController(rootView: view)
      vc.isModalInPresentation = true // Done or Cancel, so the promise always settles
      host = vc
      top.present(vc, animated: true)
    }.runOnQueue(.main)

    /// A list he names (e.g. "Reddit"); then pick its apps with pick(id). Resolves the status with "id", or "error".
    AsyncFunction("addList") { (name: String) -> [String: Any] in
      var s = ScreenTimeSync.status()
      if let id = ST.addList(name) { s["id"] = id } else {
        s["error"] = ST.customLists().count >= ST.maxCustomLists ? "At most \(ST.maxCustomLists) lists of your own." : "Give the list a name."
      }
      return s
    }

    /// Removes one of his own lists (the three built-in ones stay).
    AsyncFunction("removeList") { (id: String) async -> [String: Any] in
      let r = ST.loadState().rules
      if r.always.contains(id) || r.night.contains(id) {
        var s = ScreenTimeSync.status(); s["error"] = "\(ST.listName(id)) is in your rules. Take it out of the rules first."; return s
      }
      ST.removeList(id)
      await ST.flush(from: "app")
      return ScreenTimeSync.status()
    }

    /// Sends queued events and applies the server's plan. Resolves the status with ok / error.
    AsyncFunction("sync") { () async -> [String: Any] in
      await ScreenTimeSync.run(reason: "app")
    }

    /// The hard way out (after the app's wait, which grows with each use today): the shield comes off for
    /// ST.unlockWindowMin minutes, then goes back on while the lock still runs. The server hears unlock_now.
    AsyncFunction("unlockNow") { () async -> [String: Any] in
      if ST.hardUnlock() == nil {
        var s = ScreenTimeSync.status(); s["error"] = "At night only Nora can unlock. Tap \"Nora se poocho\" on the app."; return s
      }
      await ST.flush(from: "app")
      return ScreenTimeSync.status()
    }

    /// His rules (all-day lists, the night lists and hours, the adult filter). Tighter ones apply at once; looser ones
    /// go to Nora, who answers like an unlock ask. Resolves the status plus {applied, asked, gives_up} or error.
    AsyncFunction("setRules") { (rules: [String: Any]) async -> [String: Any] in
      _ = await ST.flush(from: "app") // the server must know his list names first
      guard let body = try? JSONSerialization.data(withJSONObject: rules) else {
        var s = ScreenTimeSync.status(); s["error"] = "Bad rules."; return s
      }
      let (code, data) = await ST.send("/screentime/rules", method: "POST", body: body)
      let j = data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } ?? [:]
      if (200..<300).contains(code) { _ = await ScreenTimeSync.run(reason: "rules") }
      var s = ScreenTimeSync.status()
      if (200..<300).contains(code) {
        s["applied"] = j["applied"] as? Bool ?? false
        s["asked"] = j["asked"] as? Bool ?? false
        s["gives_up"] = j["gives_up"] ?? []
      } else {
        s["error"] = (j["error"] as? String) ?? (code == 0 ? "Can't reach your PC." : "Rules answered \(code).")
      }
      return s
    }

    /// His private slip log: when, and what led there (optional). No streaks; Nora's dream reads the pattern.
    AsyncFunction("logSlip") { (note: String?) async -> [String: Any] in
      let n = note?.trimmingCharacters(in: .whitespacesAndNewlines)
      ST.enqueue(STEvent(kind: "slip", note: n?.isEmpty == false ? String(n!.prefix(200)) : nil))
      _ = await ST.flush(from: "app")
      return ScreenTimeSync.status()
    }

    /// Stops tracking and takes Nora's lock off (nothing is deleted on the server). The rules stay; not at night.
    AsyncFunction("stop") { () -> [String: Any] in
      if ST.inNight(ST.loadState().rules) {
        var s = ScreenTimeSync.status(); s["error"] = "Not at night."; return s
      }
      ST.stopDaily()
      ST.clearShield(note: "tracking stopped")
      ST.shieldStore.clearAllSettings()
      ST.registerBlocks([])
      DeviceActivityCenter().stopMonitoring()
      ST.registerNight()
      ST.applyRules()
      return ScreenTimeSync.status()
    }

    /// "development" for a development-signed build (its push tokens are APNs sandbox tokens), "production", or nil.
    Function("apsEnvironment") { () -> String? in
      ScreenTimeSync.apsEnvironment
    }
  }

  private static func authError(_ error: Error) -> String {
    let text = String(describing: error)
    if text.localizedCaseInsensitiveContains("entitlement") || text.localizedCaseInsensitiveContains("invalidAccount") {
      return "This build isn't allowed Screen Time yet (Family Controls entitlement missing)."
    }
    if text.localizedCaseInsensitiveContains("restricted") { return "Screen Time is restricted on this iPhone." }
    if text.localizedCaseInsensitiveContains("denied") { return "Screen Time access was declined." }
    return "Screen Time access failed: \(text.prefix(140))"
  }
}

/// Apple's picker in a sheet with Cancel and Done. It starts from his last choice (empty the first time).
struct FeedPicker: View {
  let title: String
  @State var selection: FamilyActivitySelection
  let done: (FamilyActivitySelection?) -> Void

  init(title: String, selection: FamilyActivitySelection, done: @escaping (FamilyActivitySelection?) -> Void) {
    self.title = title
    self._selection = State(initialValue: selection)
    self.done = done
  }

  var body: some View {
    NavigationView {
      FamilyActivityPicker(selection: $selection)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { done(nil) } }
          ToolbarItem(placement: .confirmationAction) { Button("Done") { done(selection) } }
        }
    }
    .preferredColorScheme(.dark)
  }
}

/// The sync shared by JS, the background refresh and silent pushes.
enum ScreenTimeSync {
  static let refreshId = "com.norrita.agenticos.screentime.refresh"
  private static let lock = NSLock()
  private static var running = false
  private static var listsSent = false

  static func authName() -> String {
    switch AuthorizationCenter.shared.authorizationStatus {
    case .approved: return "approved"
    case .denied: return "denied"
    default: return "notDetermined"
    }
  }

  static func run(reason: String) async -> [String: Any] {
    lock.lock()
    if running { lock.unlock(); var s = status(); s["ok"] = true; s["skipped"] = true; return s }
    running = true
    lock.unlock()
    defer { lock.lock(); running = false; lock.unlock() }

    if !listsSent { ST.enqueueLists(); listsSent = true } // the server learns his list names once per launch
    _ = await ST.flush(from: "app")
    guard AuthorizationCenter.shared.authorizationStatus == .approved else {
      var s = status(); s["ok"] = false; s["error"] = "Screen Time isn't authorized yet."; return s
    }
    // tracking registered (it can be lost when the app is reinstalled)
    let have = DeviceActivityCenter().activities
    for g in ST.groups where !ST.isEmpty(ST.selection(g)) && !have.contains(ST.dailyName(g)) { try? ST.startDaily(g) }
    // an unlock window that ended while nothing ran: the lock it lifted goes back on
    ST.endUnlockWindow()
    let (code, data) = await ST.send("/screentime/plan")
    var error: String?
    if (200..<300).contains(code), let d = data, let plan = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] {
      ST.applyPlan(plan)
      ST.mutate { s in s.lastSync = Date().timeIntervalSince1970; s.lastSyncError = nil }
    } else {
      error = code == 0 ? (ST.token == nil ? "Not signed in." : "Can't reach your PC.") : "The plan answered \(code)."
      let e = error
      ST.mutate { s in s.lastSyncError = e }
    }
    _ = await ST.flush(from: "app") // what applying the plan queued
    var s = status()
    s["ok"] = error == nil
    if let error { s["error"] = error }
    s["reason"] = reason
    return s
  }

  static func title(_ g: String) -> String { g == "feeds" ? "Feed apps" : ST.listName(g) }

  static func status() -> [String: Any] {
    let s = ST.loadState()
    let sel = ST.selection()
    let today = ST.dayKey()
    let center = DeviceActivityCenter()
    func orNull(_ v: Any?) -> Any { v ?? NSNull() }
    func lockDict(_ l: STLock?) -> Any {
      guard let l else { return NSNull() }
      return ["reason": l.reason, "until": l.until, "source": l.source, "blockId": orNull(l.blockId), "at": l.at,
              "groups": l.groups ?? ["feeds"]] as [String: Any]
    }
    var groups: [String: Any] = [:]
    for g in ST.groups {
      let gs = ST.selection(g)
      let mins = s.day == today ? (g == "feeds" ? s.minutes : (s.gMinutes[g] ?? 0)) : 0
      let last = s.day == today ? (g == "feeds" ? s.lastUsageAt : (s.gLast[g] ?? 0)) : 0
      groups[g] = ["apps": gs?.applicationTokens.count ?? 0, "categories": gs?.categoryTokens.count ?? 0,
                   "domains": gs?.webDomainTokens.count ?? 0, "minutes": mins, "lastUsageAt": last,
                   "tracking": center.activities.contains(ST.dailyName(g))] as [String: Any]
    }
    let unlocks = ST.unlockCountToday()
    return [
      "available": true,
      "groups": groups,
      "lists": ST.groups.map { ["id": $0, "name": ST.listName($0), "builtIn": ST.builtIn.contains($0)] as [String: Any] },
      "maxLists": ST.maxCustomLists,
      "unlockCount": unlocks,
      "unlockWait": ST.unlockWait(count: unlocks),
      "unlockWindow": ST.unlockWindowMin,
      "rules": ["always": s.rules.always, "night": s.rules.night, "nightStart": s.rules.nightStart, "nightEnd": s.rules.nightEnd,
                "filter": s.rules.filter, "denyDelete": s.rules.denyDelete, "denyInstall": s.rules.denyInstall] as [String: Any],
      "nightNow": ST.inNight(s.rules),
      "extensions": extensionsPresent,
      "authorization": authName(),
      "apps": sel?.applicationTokens.count ?? 0,
      "categories": sel?.categoryTokens.count ?? 0,
      "domains": sel?.webDomainTokens.count ?? 0,
      "tracking": ST.groups.contains { center.activities.contains(ST.dailyName($0)) },
      "minutes": s.day == today ? s.minutes : 0,
      "lastUsageAt": s.day == today ? s.lastUsageAt : 0,
      "rejected": s.day == today ? s.rejected : 0,
      "lock": lockDict(s.lock),
      "overrideUntil": s.overrideUntil,
      "unlockUntil": s.unlockUntil,
      "unlockAskedAt": s.unlockAskedAt,
      "lastSync": s.lastSync,
      "lastSyncError": orNull(s.lastSyncError),
      "planUpdatedAt": orNull(s.planUpdatedAt),
      "blocks": s.blocks.map { ["id": $0.id, "label": $0.label, "start": $0.start, "end": $0.end, "limit": $0.limit] as [String: Any] },
      "queued": ST.queue().count,
      "net": ["ok": s.net.ok, "fail": s.net.fail, "lastAt": s.net.lastAt, "lastStatus": s.net.lastStatus, "lastFrom": s.net.lastFrom] as [String: Any],
      "aps": orNull(apsEnvironment),
    ]
  }

  /// The three Screen Time extensions are in the app (TestFlight builds leave them out until Apple approves).
  static let extensionsPresent: Bool = {
    guard let dir = Bundle.main.builtInPlugInsURL,
          let items = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return false }
    return items.contains { $0.hasPrefix("AgenticActivityMonitor") }
  }()

  static let apsEnvironment: String? = {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
          let raw = try? Data(contentsOf: url), let text = String(data: raw, encoding: .isoLatin1),
          let key = text.range(of: "<key>aps-environment</key>") else { return nil }
    let rest = text[key.upperBound...]
    guard let a = rest.range(of: "<string>"), let b = rest.range(of: "</string>"), a.upperBound <= b.lowerBound else { return nil }
    return String(rest[a.upperBound..<b.lowerBound])
  }()

  static func scheduleRefresh() {
    let r = BGAppRefreshTaskRequest(identifier: refreshId)
    r.earliestBeginDate = Date(timeIntervalSinceNow: 20 * 60)
    try? BGTaskScheduler.shared.submit(r)
  }
}

/// Background refresh and silent pushes ({"aps": {"content-available": 1}, "screentime": 1}) run the sync natively.
public final class AosScreenTimeAppDelegate: ExpoAppDelegateSubscriber {
  private var observer: NSObjectProtocol?

  public func application(_ application: UIApplication,
                          didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    let allowed = (Bundle.main.object(forInfoDictionaryKey: "BGTaskSchedulerPermittedIdentifiers") as? [String]) ?? []
    if allowed.contains(ScreenTimeSync.refreshId) {
      BGTaskScheduler.shared.register(forTaskWithIdentifier: ScreenTimeSync.refreshId, using: nil) { task in
        ScreenTimeSync.scheduleRefresh()
        let finished = NSLock()
        var completed = false
        let complete: (Bool) -> Void = { ok in
          finished.lock(); defer { finished.unlock() }
          if !completed { completed = true; task.setTaskCompleted(success: ok) }
        }
        let work = Task { _ = await ScreenTimeSync.run(reason: "background"); complete(true) }
        task.expirationHandler = { work.cancel(); complete(false) }
      }
      observer = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil,
                                                        queue: .main) { _ in ScreenTimeSync.scheduleRefresh() }
    }
    return true
  }

  public func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                          fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
    guard userInfo["screentime"] != nil else { completionHandler(.noData); return }
    Task {
      let r = await ScreenTimeSync.run(reason: "push")
      completionHandler((r["ok"] as? Bool) == true ? .newData : .failed)
    }
  }
}
