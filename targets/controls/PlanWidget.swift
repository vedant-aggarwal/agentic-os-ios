import AppIntents
import Foundation
import SwiftUI
import WidgetKit

// "Nora plan": today's plan tasks (her three at most) and routines as tick boxes, plus the block he's in. Lock Screen
// (accessoryRectangular) and Home Screen (small, medium). Reads GET /plan/today with the sign-in the app shares
// through the keychain group (PCLink); a tick posts /plan/tick (the PC marks the agentos task done with evidence
// "ticked on phone" and the block done in Nora's plan). When the PC can't be reached a tick waits here and goes out
// on the next reload.

// MARK: What the PC sends

struct PlanPayload: Codable {
  struct Block: Codable {
    let key: String
    let title: String
    let kind: String
    let start: Double
    let end: Double
    let done: Bool
  }
  struct TaskRow: Codable {
    let id: String
    let title: String
    let done: Bool
  }
  struct Routine: Codable {
    let id: String
    let title: String
    let kind: String
    let start: Double
    let end: Double
    let done: Bool
  }
  struct Exam: Codable {
    let title: String
    let start: Double
  }
  let date: String
  let now: Block?
  let next: Block?
  let tasks: [TaskRow]
  let routines: [Routine]
  let exam: Exam?
}

// MARK: Store: last good answer, ticks waiting for the PC

enum PlanStore {
  private static let dataKey = "aos.plan.today"
  private static let syncedKey = "aos.plan.synced"
  private static let pendingKey = "aos.plan.pending"
  private static var d: UserDefaults { .standard }

  static var pending: [String: Bool] {
    get { (d.dictionary(forKey: pendingKey) as? [String: Bool]) ?? [:] }
    set { d.set(newValue, forKey: pendingKey) }
  }

  static func queue(_ id: String, done: Bool) {
    var p = pending
    p[id] = done
    pending = p
  }

  static func save(_ raw: Data) {
    guard (try? JSONDecoder().decode(PlanPayload.self, from: raw)) != nil else { return }
    d.set(raw, forKey: dataKey)
    d.set(Date(), forKey: syncedKey)
  }

  static func cached() -> (plan: PlanPayload, synced: Date?)? {
    guard let raw = d.data(forKey: dataKey), let p = try? JSONDecoder().decode(PlanPayload.self, from: raw) else { return nil }
    return (p, d.object(forKey: syncedKey) as? Date)
  }

  /// Sends the waiting ticks, then reads the PC. Returns false when signed out.
  static func refresh() async -> Bool {
    guard let token = PCLink.read("token"), let api = PCLink.read("api"), let url = URL(string: api + "/plan/today") else { return false }
    for (id, done) in pending {
      if await PlanLink.tick(id, done: done) {
        var p = pending
        p.removeValue(forKey: id)
        pending = p
      }
    }
    var req = URLRequest(url: url)
    req.timeoutInterval = 12
    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    req.setValue("native", forHTTPHeaderField: "X-Client")
    guard let got = try? await URLSession.shared.data(for: req), let http = got.1 as? HTTPURLResponse else { return true }
    if http.statusCode == 401 { return false }
    if http.statusCode < 300 { save(got.0) }
    return true
  }
}

// MARK: The tick

struct PlanTickIntent: SetValueIntent {
  static let title: LocalizedStringResource = "Tick a plan item"
  static let isDiscoverable = false

  @Parameter(title: "Item") var itemId: String
  @Parameter(title: "Done") var value: Bool

  init() {}
  init(itemId: String) { self.itemId = itemId }

  func perform() async throws -> some IntentResult {
    PlanStore.queue(itemId, done: value)
    if await PlanLink.tick(itemId, done: value) {
      var p = PlanStore.pending
      p.removeValue(forKey: itemId)
      PlanStore.pending = p
    }
    WidgetCenter.shared.reloadTimelines(ofKind: "com.norrita.agenticos.tasks")
    return .result()
  }
}

// MARK: Rows

struct PlanRow: Identifiable {
  let id: String
  let title: String
  let time: String?
  let kind: String
  let done: Bool
}

struct PlanEntry: TimelineEntry {
  enum State { case ready, signedOut, unreachable, sample }
  let date: Date
  let state: State
  let nowTitle: String?
  let nowKind: String
  let nowEnd: Date?
  let paper: String?
  let rows: [PlanRow]
  let open: Int
}

enum PlanBuild {
  static func entry(signedIn: Bool, at: Date = Date()) -> PlanEntry {
    guard signedIn else { return PlanEntry(date: at, state: .signedOut, nowTitle: nil, nowKind: "free", nowEnd: nil, paper: nil, rows: [], open: 0) }
    guard let c = PlanStore.cached(), c.plan.date == India.day.string(from: at) else {
      return PlanEntry(date: at, state: .unreachable, nowTitle: nil, nowKind: "free", nowEnd: nil, paper: nil, rows: [], open: 0)
    }
    let p = c.plan, pending = PlanStore.pending, t = at.timeIntervalSince1970
    let tasks = p.tasks.map { PlanRow(id: $0.id, title: $0.title, time: nil, kind: "task", done: pending[$0.id] ?? $0.done) }
    // routines still ahead (or running) first, in time order; the ones already past stay only when done
    let routines = p.routines
      .filter { $0.end > t || $0.done || pending[$0.id] == true }
      .map { PlanRow(id: $0.id, title: $0.title, time: India.hhmm(Date(timeIntervalSince1970: $0.start)), kind: $0.kind, done: pending[$0.id] ?? $0.done) }
    let all = tasks + routines
    let rows = all.filter { !$0.done } + all.filter { $0.done } // open first, each in its own order
    // the block he's in, as of this entry's moment (blocks don't change between pushes)
    var nowTitle = p.now?.title, nowKind = p.now?.kind ?? "free", nowEnd = p.now.map { Date(timeIntervalSince1970: $0.end) }
    if let n = p.now, n.end <= t, let nx = p.next, nx.start <= t {
      nowTitle = nx.title; nowKind = nx.kind; nowEnd = Date(timeIntervalSince1970: nx.end)
    }
    let paper: String? = p.exam.flatMap { (e: PlanPayload.Exam) -> String? in
      e.start > t ? "Paper \(India.hhmm(Date(timeIntervalSince1970: e.start)))" : nil
    }
    return PlanEntry(date: at, state: .ready, nowTitle: nowTitle, nowKind: nowKind, nowEnd: nowEnd, paper: paper, rows: rows,
                     open: rows.filter { !$0.done }.count)
  }

  static let sample = PlanEntry(date: Date(), state: .sample, nowTitle: "Study: Real Analysis", nowKind: "study",
                                nowEnd: Date().addingTimeInterval(50 * 60), paper: nil, rows: [
    PlanRow(id: "s1", title: "Send the invoice", time: nil, kind: "task", done: false),
    PlanRow(id: "s2", title: "Revise formulas", time: "17:00", kind: "study", done: false),
    PlanRow(id: "s3", title: "Voice practice", time: "18:15", kind: "voice", done: false),
    PlanRow(id: "s4", title: "Wind-down", time: "23:30", kind: "winddown", done: false),
  ], open: 4)
}

struct PlanProvider: TimelineProvider {
  func placeholder(in context: Context) -> PlanEntry { PlanBuild.sample }

  func getSnapshot(in context: Context, completion: @escaping (PlanEntry) -> Void) {
    if context.isPreview {
      let e = PlanBuild.entry(signedIn: true)
      completion(e.state == .ready ? e : PlanBuild.sample)
      return
    }
    Task { completion(PlanBuild.entry(signedIn: await PlanStore.refresh())) }
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<PlanEntry>) -> Void) {
    Task {
      let signedIn = await PlanStore.refresh()
      let e = PlanBuild.entry(signedIn: signedIn)
      // reload at the block's end (so "now" moves on) or in 15 minutes, sooner while a tick waits
      var next = Date().addingTimeInterval(PlanStore.pending.isEmpty ? 15 * 60 : 5 * 60)
      if let end = e.nowEnd, end > Date().addingTimeInterval(60), end < next { next = end.addingTimeInterval(5) }
      completion(Timeline(entries: [e], policy: .after(next)))
    }
  }
}

// MARK: Widget

struct PlanWidget: Widget {
  static let kind = "com.norrita.agenticos.plan"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: PlanProvider()) { entry in
      PlanWidgetView(entry: entry)
        .containerBackground(for: .widget) {
          ZStack {
            Color.scene
            RadialGradient(colors: [Color(hex: 0xF0457A, alpha: 0.22), Color(hex: 0xF0457A, alpha: 0)],
                           center: .bottomTrailing, startRadius: 0, endRadius: 220)
          }
        }
        .widgetURL(URL(string: "agenticos://nora/home"))
    }
    .configurationDisplayName("Nora plan")
    .description("Today's plan: the block you're in, your tasks and routines. Tick them without opening the app.")
    .supportedFamilies([.accessoryRectangular, .systemSmall, .systemMedium])
  }
}

struct PlanWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: PlanEntry

  var body: some View {
    if family == .accessoryRectangular { lockScreen } else { home }
  }

  // Lock Screen: the block now, then the first two open items as tick boxes.
  private var lockScreen: some View {
    VStack(alignment: .leading, spacing: 1) {
      switch entry.state {
      case .signedOut: Text("Agentic OS: sign in").font(.system(size: 13, weight: .semibold))
      case .unreachable: Text("Nora plan: no plan yet").font(.system(size: 13, weight: .semibold))
      case .ready, .sample:
        HStack(spacing: 4) {
          Image(systemName: PlanLook.symbol(entry.nowKind)).font(.system(size: 11, weight: .semibold))
          Text(entry.nowTitle ?? "Free").font(.system(size: 13, weight: .semibold)).lineLimit(1)
          if let end = entry.nowEnd, end > entry.date {
            Spacer(minLength: 2)
            Text(timerInterval: entry.date...end, countsDown: true).font(.system(size: 12).monospacedDigit())
              .multilineTextAlignment(.trailing).frame(maxWidth: 44)
          }
        }
        ForEach(entry.rows.filter { !$0.done }.prefix(2)) { r in
          HStack(spacing: 5) {
            Toggle(isOn: r.done, intent: PlanTickIntent(itemId: r.id)) { EmptyView() }
              .toggleStyle(LockTick())
            Text(r.title).font(.system(size: 12)).lineLimit(1)
          }
        }
        if entry.rows.filter({ !$0.done }).isEmpty, !entry.rows.isEmpty {
          Text("All \(entry.rows.count) done").font(.system(size: 12))
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .widgetAccentable()
  }

  private var small: Bool { family == .systemSmall }
  private var shown: Int { small ? 3 : 4 }

  private var home: some View {
    VStack(alignment: .leading, spacing: small ? 5 : 4) {
      header
      switch entry.state {
      case .signedOut: notice("Sign in", "Open Agentic OS and sign in.")
      case .unreachable: notice("No plan yet", "Nora's plan shows here once it's made.")
      case .sample, .ready:
        if entry.rows.isEmpty { notice("Nothing to tick", "Just the plan today.") } else { rows }
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .redacted(reason: entry.state == .sample ? .placeholder : [])
  }

  private var header: some View {
    VStack(alignment: .leading, spacing: 1) {
      HStack(spacing: 6) {
        Text("Nora plan").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.inkSoft)
        Spacer(minLength: 4)
        if let p = entry.paper {
          Text(p).font(.system(size: 11, weight: .bold)).foregroundStyle(PlanLook.exam).lineLimit(1)
        } else if entry.open > 0 {
          Text("\(entry.open) left").font(.system(size: 11)).foregroundStyle(Color.inkFaint)
        }
      }
      HStack(spacing: 5) {
        Image(systemName: PlanLook.symbol(entry.nowKind)).font(.system(size: 11, weight: .semibold)).foregroundStyle(PlanLook.tint(entry.nowKind))
        Text(entry.nowTitle ?? "Free").font(.system(size: small ? 13 : 14, weight: .semibold))
          .foregroundStyle(entry.nowKind == "exam" ? PlanLook.exam : Color.ink).lineLimit(1)
        if !small, let end = entry.nowEnd, end > entry.date {
          Spacer(minLength: 4)
          Text("till \(India.hhmm(end))").font(.system(size: 12).monospacedDigit()).foregroundStyle(Color.inkFaint)
        }
      }
    }
    .padding(.bottom, 2)
  }

  private var rows: some View {
    VStack(alignment: .leading, spacing: small ? 5 : 3) {
      ForEach(entry.rows.prefix(shown)) { r in
        HStack(spacing: 8) {
          Toggle(isOn: r.done, intent: PlanTickIntent(itemId: r.id)) { EmptyView() }
            .toggleStyle(RingToggle(color: PlanLook.tint(r.kind)))
          Text(r.title).font(.system(size: 13, weight: .medium))
            .foregroundStyle(r.done ? Color.inkFaint : Color.ink).strikethrough(r.done).lineLimit(1)
          if !small, let time = r.time {
            Spacer(minLength: 4)
            Text(time).font(.system(size: 12).monospacedDigit()).foregroundStyle(Color.inkFaint)
          }
        }
        .frame(height: small ? 20 : 19)
      }
    }
  }

  private func notice(_ title: String, _ text: String) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.ink)
      Text(text).font(.system(size: 12)).foregroundStyle(Color.inkSoft)
    }
  }
}

/// The Lock Screen's tick box: monochrome, the system tints it.
struct LockTick: ToggleStyle {
  func makeBody(configuration: Configuration) -> some View {
    Button(action: { configuration.isOn.toggle() }) {
      Image(systemName: configuration.isOn ? "checkmark.circle.fill" : "circle")
        .font(.system(size: 12, weight: .semibold))
        .contentShape(Rectangle().inset(by: -4))
    }
    .buttonStyle(.plain)
  }
}
