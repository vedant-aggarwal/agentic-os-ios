import DeviceActivity
import Foundation
import ManagedSettings

// Screen Time's DeviceActivityMonitor (<app>.ActivityMonitor). iOS wakes it, app closed or not, for:
//   st.daily, st.daily.games, st.daily.other  a threshold "u.<minutes>" each 5 / 10 / 15 minutes of that group's use
//             today -> a usage event {ts, minutes_today, group}; then the plan is read (at most once a minute), so a
//             lock Nora set reaches the phone within one threshold of use even when the silent push didn't
//   st.b.<id> a work block: its "limit" threshold (feed minutes inside the block) shields the feeds; the block's end
//             takes that shield off
//   st.lock   the end of the server's lock -> the shield comes off
//   st.override the end of an unlock window ("Unlock now" or Nora's unlock) -> the lock it lifted goes back on
//   st.night  the night window's start and end -> the rules re-applied (night lists, no deleting/installing apps)
// Every event is queued in the shared keychain first, then POSTed with a short wait: Apple ends this extension when
// the callback returns, so a request cut off here is sent by the app on its next foreground or background refresh.
class DeviceActivityMonitorExtension: DeviceActivityMonitor {
  override func intervalDidStart(for activity: DeviceActivityName) {
    super.intervalDidStart(for: activity)
    if activity == ST.nightActivity {
      ST.applyRules()
      ST.syncPlanBlocking(from: "monitor", force: true)
      ST.applyRules(at: Date().addingTimeInterval(90)) // the start can fire a few seconds early
      return
    }
    if ST.groupOf(activity) != nil {
      // a new day: yesterday's count resets on the first threshold, nothing to send
      return
    }
    if let b = ST.block(activity), b.limit == 0 {
      if ST.applyShield(reason: ST.blockReason(b), source: "block", until: b.end, blockId: b.id) != nil {
        ST.flushBlocking(from: "monitor")
      }
    }
  }

  override func intervalDidEnd(for activity: DeviceActivityName) {
    super.intervalDidEnd(for: activity)
    let s = ST.loadState()
    let now = Date().timeIntervalSince1970
    if activity == ST.nightActivity {
      // intervalDidEnd can fire a moment early: re-check a minute later is not possible here, so use the end minute
      ST.applyRules(at: Date().addingTimeInterval(90))
      ST.flushBlocking(from: "monitor")
    } else if activity == ST.overrideActivity {
      ST.endUnlockWindow()
      ST.syncPlanBlocking(from: "monitor", force: true)
    } else if activity == ST.lockActivity, let l = s.lock, l.source == "server", now >= l.until - 60 {
      ST.clearShield(note: "server lock until reached")
      ST.flushBlocking(from: "monitor")
    } else if activity.rawValue.hasPrefix(ST.blockPrefix), let l = s.lock, l.source == "block",
              ST.blockPrefix + (l.blockId ?? "") == activity.rawValue {
      ST.clearShield(note: "block ended")
      ST.flushBlocking(from: "monitor")
    }
  }

  override func eventDidReachThreshold(_ event: DeviceActivityEvent.Name, activity: DeviceActivityName) {
    super.eventDidReachThreshold(event, activity: activity)
    if let g = ST.groupOf(activity) {
      guard event.rawValue.hasPrefix("u."), let m = Int(event.rawValue.dropFirst(2)) else { return }
      if let e = ST.recordUsage(minutes: m, group: g) { ST.enqueue(e) }
      ST.syncPlanBlocking(from: "monitor")
      ST.applyRules()
      return
    }
    if event.rawValue == "limit", let b = ST.block(activity) {
      let now = Date().timeIntervalSince1970
      // a block threshold that fires outside its block (early-fire reports) is ignored
      guard now >= b.start - 60, now < b.end else { return }
      if ST.applyShield(reason: ST.blockReason(b), source: "block", until: b.end, blockId: b.id) != nil {
        ST.flushBlocking(from: "monitor")
      }
    }
  }
}
