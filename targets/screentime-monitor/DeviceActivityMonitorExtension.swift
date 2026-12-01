import DeviceActivity
import Foundation
import ManagedSettings

// Screen Time's DeviceActivityMonitor (<app>.ActivityMonitor). iOS wakes it, app closed or not, for:
//   st.daily  a threshold "u.<minutes>" each 5 minutes of feed use today -> a usage event {ts, minutes_today}
//   st.b.<id> a work block: its "limit" threshold (feed minutes inside the block) shields the feeds; the block's end
//             takes that shield off
//   st.lock   the end of the server's lock -> the shield comes off
// Every event is queued in the shared keychain first, then POSTed with a short wait: Apple ends this extension when
// the callback returns, so a request cut off here is sent by the app on its next foreground or background refresh.
class DeviceActivityMonitorExtension: DeviceActivityMonitor {
  override func intervalDidStart(for activity: DeviceActivityName) {
    super.intervalDidStart(for: activity)
    if activity == ST.daily {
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
    if activity == ST.lockActivity, let l = s.lock, l.source == "server", now >= l.until - 60 {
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
    if activity == ST.daily {
      guard event.rawValue.hasPrefix("u."), let m = Int(event.rawValue.dropFirst(2)) else { return }
      if let e = ST.recordUsage(minutes: m) {
        ST.enqueue(e)
        ST.flushBlocking(from: "monitor")
      }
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
