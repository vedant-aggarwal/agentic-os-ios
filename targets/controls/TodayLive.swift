import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

// Nora's day plan in the Dynamic Island and on the Lock Screen (Layer 3 part 2): the block he's in, the time left,
// what's next, and a ✓ that ticks the block without opening the app. On an exam day the paper stays in view until
// it's done. The PC (server/day-plan.ts) starts, updates and ends it by push; the ✓ posts /plan/tick from this
// extension and the PC pushes the new state back.

/// Same name and fields as TodayPlanAttributes in modules/calls/ios/TodayNative.swift and TodayState in
/// server/day-plan.ts: ActivityKit matches them by name, so keep all three in step.
struct TodayPlanAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var id: String
    var title: String
    var kind: String
    var start: Double
    var end: Double
    var done: Bool
    var tickable: Bool
    var next: String?
    var nextKind: String?
    var nextAt: Double?
    var paper: String?
    var paperAt: Double?
    var open: Int
    var total: Int
  }

  var day: String
}

// MARK: Ticks (shared with the plan widget)

enum PlanLink {
  /// POST /plan/tick; true when the PC took it (or has nothing left to tick).
  static func tick(_ id: String, done: Bool) async -> Bool {
    guard let token = PCLink.read("token"), let api = PCLink.read("api"), let url = URL(string: api + "/plan/tick") else { return false }
    var req = URLRequest(url: url)
    req.httpMethod = "POST"
    req.timeoutInterval = 10
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    req.setValue("native", forHTTPHeaderField: "X-Client")
    req.httpBody = try? JSONSerialization.data(withJSONObject: ["id": id, "done": done])
    guard let got = try? await URLSession.shared.data(for: req), let http = got.1 as? HTTPURLResponse else { return false }
    if http.statusCode < 300 { PlanStore.save(got.0) }
    return http.statusCode < 300 || http.statusCode == 404
  }
}

/// The ✓ on the Live Activity. A plain App Intent, so it runs here in the extension (no app launch).
struct PlanDoneIntent: AppIntent {
  static let title: LocalizedStringResource = "Done with this block"
  static let isDiscoverable = false

  @Parameter(title: "Block") var blockId: String

  init() {}
  init(blockId: String) { self.blockId = blockId }

  func perform() async throws -> some IntentResult {
    if !(await PlanLink.tick(blockId, done: true)) { PlanStore.queue(blockId, done: true) }
    WidgetCenter.shared.reloadTimelines(ofKind: PlanWidget.kind)
    WidgetCenter.shared.reloadTimelines(ofKind: "com.norrita.agenticos.tasks")
    return .result()
  }
}

// MARK: Look

enum PlanLook {
  static let nora = Color(hex: 0xF0457A)
  static let exam = Color(hex: 0xFF9F0A)

  static func symbol(_ kind: String) -> String {
    switch kind {
    case "study": return "book.fill"
    case "exam": return "pencil.and.list.clipboard"
    case "gym": return "figure.strengthtraining.traditional"
    case "voice": return "waveform"
    case "task": return "checklist"
    case "meal": return "fork.knife"
    case "rest": return "cup.and.saucer.fill"
    case "family": return "house.fill"
    case "travel": return "tram.fill"
    case "ready": return "sun.max.fill"
    case "winddown": return "moon.fill"
    case "sleep": return "bed.double.fill"
    case "wake": return "alarm.fill"
    case "free": return "circle.dotted"
    default: return "circle.fill"
    }
  }

  static func tint(_ kind: String) -> Color {
    switch kind {
    case "exam": return exam
    case "study": return Color(hex: 0x2EC4B6)
    case "gym": return Color(hex: 0xFF8A5B)
    case "voice": return Color(hex: 0xB79CFF)
    case "task": return Color(hex: 0x3DDC97)
    case "family": return Color(hex: 0xFF7AB6)
    case "winddown", "sleep": return Color(hex: 0x7D8CFF)
    case "free": return .white.opacity(0.55)
    default: return nora
    }
  }

  static func date(_ s: Double) -> Date { Date(timeIntervalSince1970: s) }
  static func clock(_ s: Double) -> String { India.hhmm(date(s)) }
  static func range(_ s: TodayPlanAttributes.ContentState) -> ClosedRange<Date> {
    let a = date(s.start), b = date(max(s.end, s.start + 60))
    return a...b
  }
  static func nextLine(_ s: TodayPlanAttributes.ContentState) -> String? {
    guard let n = s.next else { return nil }
    if let at = s.nextAt { return "\(clock(at))  \(n)" }
    return n
  }
  static func paperLine(_ s: TodayPlanAttributes.ContentState) -> String? {
    guard let p = s.paper else { return nil }
    let name = p.replacingOccurrences(of: "EXAM: ", with: "")
    if let at = s.paperAt { return "Paper \(clock(at)) · \(name)" }
    return "Paper · \(name)"
  }
  static func url(_ s: TodayPlanAttributes.ContentState) -> URL? { URL(string: "agenticos://nora/home") }
}

// MARK: Activity

struct TodayLiveWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: TodayPlanAttributes.self) { ctx in
      TodayLockScreen(state: ctx.state)
        .activityBackgroundTint(Color.scene.opacity(0.92))
        .activitySystemActionForegroundColor(.white)
        .widgetURL(PlanLook.url(ctx.state))
    } dynamicIsland: { ctx in
      let s = ctx.state
      let tint = PlanLook.tint(s.kind)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          PlanMark(kind: s.kind, done: s.done, size: 40).padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          PlanTimeLeft(state: s)
            .font(.system(.title3, design: .rounded).weight(.semibold).monospacedDigit())
            .foregroundStyle(tint).frame(maxWidth: 80, alignment: .trailing).padding(.trailing, 4)
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            Text(s.title).font(.headline).lineLimit(1)
            Text(s.kind == "free" ? "until \(PlanLook.clock(s.end))" : "\(PlanLook.clock(s.start))–\(PlanLook.clock(s.end))")
              .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        DynamicIslandExpandedRegion(.bottom) {
          PlanBottom(state: s).padding(.top, 6)
        }
      } compactLeading: {
        Image(systemName: s.done ? "checkmark.circle.fill" : PlanLook.symbol(s.kind)).foregroundStyle(tint)
      } compactTrailing: {
        PlanTimeLeft(state: s).monospacedDigit().foregroundStyle(tint).frame(maxWidth: 48)
      } minimal: {
        Image(systemName: s.done ? "checkmark.circle.fill" : PlanLook.symbol(s.kind)).foregroundStyle(tint)
      }
      .keylineTint(tint)
      .widgetURL(PlanLook.url(s))
    }
  }
}

struct TodayLockScreen: View {
  let state: TodayPlanAttributes.ContentState

  var body: some View {
    let tint = PlanLook.tint(state.kind)
    VStack(alignment: .leading, spacing: 10) {
      if state.kind == "exam" {
        Text("PAPER NOW").font(.caption.weight(.heavy)).foregroundStyle(PlanLook.exam).tracking(1)
      } else if let p = PlanLook.paperLine(state) {
        Label(p, systemImage: "pencil.and.list.clipboard").font(.caption.weight(.semibold)).foregroundStyle(PlanLook.exam).lineLimit(1)
      }
      HStack(spacing: 12) {
        PlanMark(kind: state.kind, done: state.done, size: 40)
        VStack(alignment: .leading, spacing: 2) {
          Text(state.title).font(.headline).foregroundStyle(.white).lineLimit(1)
          Text(state.kind == "free" ? "until \(PlanLook.clock(state.end))" : "\(PlanLook.clock(state.start))–\(PlanLook.clock(state.end))")
            .font(.subheadline).foregroundStyle(.white.opacity(0.65)).lineLimit(1)
        }
        Spacer(minLength: 8)
        PlanTimeLeft(state: state)
          .font(.system(.title3, design: .rounded).weight(.semibold).monospacedDigit())
          .foregroundStyle(tint).frame(maxWidth: 84, alignment: .trailing)
      }
      if state.end > state.start {
        ProgressView(timerInterval: PlanLook.range(state), countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
          .tint(tint)
      }
      PlanBottom(state: state)
    }
    .padding(16)
  }
}

/// Next block on the left, the ✓ on the right.
struct PlanBottom: View {
  let state: TodayPlanAttributes.ContentState

  var body: some View {
    HStack(spacing: 8) {
      if let n = PlanLook.nextLine(state) {
        HStack(spacing: 6) {
          Text("Next").font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.5))
          Text(n).font(.subheadline).foregroundStyle(.white.opacity(0.85)).lineLimit(1)
        }
      } else if state.total > 0 {
        Text("\(state.total - state.open) of \(state.total) done today").font(.subheadline).foregroundStyle(.white.opacity(0.7))
      }
      Spacer(minLength: 6)
      if state.tickable {
        if state.done {
          Label("Done", systemImage: "checkmark").font(.subheadline.weight(.semibold)).foregroundStyle(PlanLook.nora)
            .frame(minHeight: 36)
        } else {
          Button(intent: PlanDoneIntent(blockId: state.id)) {
            Label("Done", systemImage: "checkmark")
              .font(.subheadline.weight(.semibold)).foregroundStyle(.white)
              .padding(.horizontal, 14).frame(minHeight: 36)
              .background(PlanLook.nora, in: Capsule())
          }
          .buttonStyle(.plain)
        }
      }
    }
  }
}

struct PlanMark: View {
  let kind: String
  let done: Bool
  let size: CGFloat

  var body: some View {
    let tint = PlanLook.tint(kind)
    ZStack {
      Circle().fill(tint.opacity(0.2))
      Image(systemName: done ? "checkmark" : PlanLook.symbol(kind)).font(.system(size: size * 0.42, weight: .semibold)).foregroundStyle(tint)
    }
    .frame(width: size, height: size)
  }
}

/// Time left in the block, counting down on the phone between pushes.
struct PlanTimeLeft: View {
  let state: TodayPlanAttributes.ContentState

  var body: some View {
    if state.end <= Date().timeIntervalSince1970 {
      Text(PlanLook.clock(state.end))
    } else {
      Text(timerInterval: PlanLook.range(state), countsDown: true).multilineTextAlignment(.trailing)
    }
  }
}
