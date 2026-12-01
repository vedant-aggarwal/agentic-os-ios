import Foundation
import ManagedSettings
import UserNotifications

// The shield's buttons (<app>.ShieldAction). "Nora se poocho" queues an unlock_request in the shared keychain, POSTs
// it (the app sends it on its next open when this can't), leaves a notification, and redraws the shield to say he
// asked. The server wakes Nora at once; her answer is in the plan, which this reads on every tap ("Jawab dekho"),
// so a yes lifts the shield right here. Close closes the app. "Unlock now" in the app is the hard way out.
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
      // The first tap asks Nora; a tap after that ("Jawab dekho") only reads her answer. One ask per 2 minutes.
      let asked = s.unlockAskedAt > (s.lock?.at ?? 0) && now - s.unlockAskedAt < 120
      if !asked {
        ST.mutate { st in st.unlockAskedAt = now }
        ST.enqueue(STEvent(kind: "unlock_request", blockId: s.lock?.blockId,
                           note: String((s.lock.map { $0.reason } ?? "rule: \(ST.ruleReason())").prefix(200))))
        notify()
      }
      // Read the plan now: when she has already said yes, the shield comes off here (a silent push can't wake a
      // closed app, so this is how her answer lands).
      Task {
        _ = await ST.syncPlan(from: "shield", timeout: 6)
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
    c.body = "Ek minute mein jawab aayega. Phir lock screen pe \"Jawab dekho\" dabao."
    c.userInfo = ["url": "agenticos://nora/screentime"]
    let r = UNNotificationRequest(identifier: "st-unlock-request", content: c, trigger: nil)
    UNUserNotificationCenter.current().add(r)
  }
}
