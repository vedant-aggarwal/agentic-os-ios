import ActivityKit
import Foundation
import UIKit

// Nora's day plan in the Dynamic Island and on the Lock Screen (Layer 3 part 2). The PC (server/day-plan.ts) starts
// it by push from his wake, updates it on every block change or tick, and ends it at the wind-down. This side hands
// the PC the push tokens and, each time the app comes to the front, asks the PC what to show: it starts the activity
// itself when none is running, or brings the running one up to date (and ends any extra copies). His "Show plan on
// Lock Screen" switch (AccountSheet) is kept here too: off ends it and nothing starts until it's on again.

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
/// activity's update token (kind today). A swipe-away posts `dismissed`, which stops the PC's push starts for the rest
/// of the day (opening the app brings it back); an end the PC pushed (wind-down, the 8-hour restart) does not. Main
/// thread.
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
    // on every return to the front, without waiting for JS (which may still be loading)
    NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
      TodayActivities.shared.refresh()
    }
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
    refresh()
  }

  // MARK: His switch

  private static let offKey = "aos.todayLive.off"

  /// "Show plan on Lock Screen". On by default.
  var enabled: Bool { !UserDefaults.standard.bool(forKey: Self.offKey) }

  /// The switch from JS (which also tells the PC, POST /plan/activity). Off ends every Today activity on the phone now.
  func setEnabled(_ on: Bool) {
    UserDefaults.standard.set(!on, forKey: Self.offKey)
    if on {
      askedAt = .distantPast
      refresh()
    } else {
      endAll(except: nil)
    }
  }

  // MARK: Start or update from the app

  private struct Answer: Decodable {
    struct Live: Decodable { let active: Bool; let off: Bool?; let disabled: Bool? }
    let state: TodayPlanAttributes.ContentState?
    let live: Live
    let date: String
  }

  private var running: [Activity<TodayPlanAttributes>] {
    Activity<TodayPlanAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale }
  }

  /// With the app at the front: ask the PC what the day's activity should show (asking also tells it he's up). None
  /// running: start it here. One running: bring it up to date. More than one (several push starts): keep the first.
  /// A swipe-away earlier today doesn't stop this; his switch does. Main thread.
  func refresh() {
    guard enabled else { endAll(except: nil); return }
    guard Date().timeIntervalSince(askedAt) > 20, ActivityAuthorizationInfo().areActivitiesEnabled,
          let token = ServerLink.read("token"), let api = ServerLink.read("api"), let url = URL(string: api + "/plan/activity") else { return }
    askedAt = Date()
    var req = URLRequest(url: url)
    req.timeoutInterval = 12
    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    req.setValue("native", forHTTPHeaderField: "X-Client")
    URLSession.shared.dataTask(with: req) { data, resp, _ in
      guard let data, (resp as? HTTPURLResponse)?.statusCode == 200,
            let a = try? JSONDecoder().decode(Answer.self, from: data) else { return }
      DispatchQueue.main.async { self.apply(a) }
    }.resume()
  }

  private func apply(_ a: Answer) {
    guard enabled else { endAll(except: nil); return }
    if a.live.disabled == true { endAll(except: nil); return }
    guard a.live.active, let s = a.state else { return } // the PC ends it at the wind-down by push
    let content = ActivityContent(state: s, staleDate: Date(timeIntervalSince1970: s.end + 300), relevanceScore: 50)
    if let keep = running.first {
      if running.count > 1 {
        endAll(except: keep.id)
        // the PC keeps one update token; an extra's may have been the last it got, and its end takes that away
        let keepId = keep.id
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
          if let t = self.tokens[keepId] { ServerLink.post("/devices", ["kind": "today", "token": t]) }
        }
      }
      if keep.content.state != s { Task { await keep.update(content) } }
    } else {
      do {
        _ = try Activity.request(attributes: TodayPlanAttributes(day: a.date), content: content, pushType: .token)
      } catch {
        NSLog("[today] Live Activity didn't start: \(error)")
      }
    }
  }

  /// Ends every Today activity but `except`, off the lock screen at once.
  private func endAll(except id: String?) {
    for act in Activity<TodayPlanAttributes>.activities where act.id != id && act.activityState != .ended && act.activityState != .dismissed {
      Task { await act.end(nil, dismissalPolicy: .immediate) }
    }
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
