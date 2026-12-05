import ActivityKit
import Foundation

// Nora's day plan in the Dynamic Island and on the Lock Screen (Layer 3 part 2). The PC (server/day-plan.ts) starts
// it by push when the planner's morning re-fit runs, updates it on every block change or tick, and ends it at the
// wind-down. This side only hands the PC the push tokens and, with the app open, starts the activity itself when
// the PC says it should be on and none is (a phone whose push-to-start token never reached the PC).

/// Same name and fields as TodayPlanAttributes in targets/controls/TodayLive.swift and the PC's TodayState
/// (server/day-plan.ts): ActivityKit matches them by name, so keep all three in step.
struct TodayPlanAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var id: String          // "<date>:<block id>", what the ✓ button ticks
    var title: String
    var kind: String        // study | exam | gym | voice | task | meal | rest | family | travel | ready | winddown | sleep | free
    var start: Double       // Unix seconds
    var end: Double
    var done: Bool
    var tickable: Bool
    var next: String?
    var nextKind: String?
    var nextAt: Double?
    var paper: String?      // today's exam paper while it's still ahead
    var paperAt: Double?
    var open: Int
    var total: Int
  }

  var day: String
}

/// The day activity's tokens to the PC (POST /devices): push-to-start (kind todaystart, iOS 17.2+) and the running
/// activity's update token (kind today). A swipe-away posts `dismissed`, which keeps it off for the rest of the day;
/// an end the PC pushed (wind-down, the 8-hour restart) does not. Main thread.
final class TodayActivities {
  static let shared = TodayActivities()

  private var started = false
  private var startToken: String?
  private var tokens: [String: String] = [:]
  private var watched: Set<String> = []
  private var postedWith: String?
  private var postedAt = Date.distantPast
  private var askedAt = Date.distantPast

  func start() {
    guard !started else { return }
    started = true
    if #available(iOS 17.2, *) {
      Task { @MainActor in
        for await data in Activity<TodayPlanAttributes>.pushToStartTokenUpdates {
          let token = Self.hex(data)
          self.startToken = token
          ServerLink.post("/devices", ["kind": "todaystart", "token": token])
        }
      }
    }
    for a in Activity<TodayPlanAttributes>.activities { watch(a) }
    Task { @MainActor in
      for await a in Activity<TodayPlanAttributes>.activityUpdates { self.watch(a) }
    }
  }

  /// JS after a sign-in and on coming to the front.
  func repost() {
    start()
    if let who = ServerLink.read("token"), who != postedWith || Date().timeIntervalSince(postedAt) > 6 * 3600 {
      postedWith = who
      postedAt = Date()
      if let t = startToken { ServerLink.post("/devices", ["kind": "todaystart", "token": t]) }
      for t in tokens.values { ServerLink.post("/devices", ["kind": "today", "token": t]) }
    }
    startIfDue()
  }

  private struct Answer: Decodable {
    struct Live: Decodable { let active: Bool; let off: Bool? }
    let state: TodayPlanAttributes.ContentState?
    let live: Live
    let date: String
  }

  /// With the app open: ask the PC whether the day's activity should be on; start it here if it should and isn't.
  private func startIfDue() {
    guard Date().timeIntervalSince(askedAt) > 90 else { return }
    askedAt = Date()
    guard ActivityAuthorizationInfo().areActivitiesEnabled,
          !Activity<TodayPlanAttributes>.activities.contains(where: { $0.activityState == .active }),
          let token = ServerLink.read("token"), let api = ServerLink.read("api"), let url = URL(string: api + "/plan/activity") else { return }
    var req = URLRequest(url: url)
    req.timeoutInterval = 12
    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    req.setValue("native", forHTTPHeaderField: "X-Client")
    URLSession.shared.dataTask(with: req) { data, resp, _ in
      guard let data, (resp as? HTTPURLResponse)?.statusCode == 200,
            let a = try? JSONDecoder().decode(Answer.self, from: data),
            a.live.active, a.live.off != true, let s = a.state else { return }
      DispatchQueue.main.async {
        guard !Activity<TodayPlanAttributes>.activities.contains(where: { $0.activityState == .active }) else { return }
        let content = ActivityContent(state: s, staleDate: Date(timeIntervalSince1970: s.end + 300), relevanceScore: 50)
        _ = try? Activity.request(attributes: TodayPlanAttributes(day: a.date), content: content, pushType: .token)
      }
    }.resume()
  }

  private func watch(_ a: Activity<TodayPlanAttributes>) {
    guard watched.insert(a.id).inserted else { return }
    Task { @MainActor in
      for await data in a.pushTokenUpdates {
        let token = Self.hex(data)
        self.tokens[a.id] = token
        ServerLink.post("/devices", ["kind": "today", "token": token])
      }
    }
    Task { @MainActor in
      var endedFirst = false
      for await state in a.activityStateUpdates {
        if state == .ended { endedFirst = true }
        guard state == .ended || state == .dismissed else { continue }
        if let t = self.tokens.removeValue(forKey: a.id) {
          // straight from active to dismissed is his swipe; ended first means the PC or iOS ended it
          ServerLink.post("/devices", ["kind": "today", "token": t, "end": true, "dismissed": state == .dismissed && !endedFirst])
        }
        if state == .dismissed { break }
      }
    }
  }

  private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }
}
