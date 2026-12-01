import Foundation
import ManagedSettings
import UserNotifications

// The shield's buttons (<app>.ShieldAction). "Nora se poocho" queues an unlock_request in the shared keychain, POSTs
// it (the app sends it on its next open when this can't), leaves a notification that opens Agentic OS on its Screen
// Time page, and redraws the shield to say he asked. Close closes the app. Unlocking is the server's answer
// (lock: null or unlock_until), which the app applies, or "Unlock now" in the app.
class ShieldActionExtension: ShieldActionDelegate {
  override func handle(action: ShieldAction, for application: ApplicationToken,
                       completionHandler: @escaping (ShieldActionResponse) -> Void) {
    respond(action, completionHandler)
  }

  override func handle(action: ShieldAction, for webDomain: WebDomainToken,
                       completionHandler: @escaping (ShieldActionResponse) -> Void) {
    respond(action, completionHandler)
  }

  override func handle(action: ShieldAction, for category: ActivityCategoryToken,
                       completionHandler: @escaping (ShieldActionResponse) -> Void) {
    respond(action, completionHandler)
  }

  private func respond(_ action: ShieldAction, _ done: @escaping (ShieldActionResponse) -> Void) {
    switch action {
    case .primaryButtonPressed:
      let s = ST.loadState()
      let now = Date().timeIntervalSince1970
      // one ask per minute: a second tap only redraws
      if now - s.unlockAskedAt > 60 {
        ST.mutate { st in st.unlockAskedAt = now }
        ST.enqueue(STEvent(kind: "unlock_request", blockId: s.lock?.blockId, note: String((s.lock?.reason ?? "").prefix(200))))
        notify()
      }
      Task {
        await ST.flush(from: "shield", timeout: 8)
        done(.defer)
      }
    case .secondaryButtonPressed:
      done(.close)
    @unknown default:
      done(.close)
    }
  }

  private func notify() {
    let c = UNMutableNotificationContent()
    c.title = "Nora ko pooch liya"
    c.body = "Agentic OS kholo: Nora ka jawab Screen Time mein dikhega."
    c.userInfo = ["url": "agenticos://nora/screentime"]
    let r = UNNotificationRequest(identifier: "st-unlock-request", content: c, trigger: nil)
    UNUserNotificationCenter.current().add(r)
  }
}
