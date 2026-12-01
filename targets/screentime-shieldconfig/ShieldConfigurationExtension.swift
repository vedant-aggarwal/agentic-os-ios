import ManagedSettings
import ManagedSettingsUI
import UIKit

// The shield over a locked feed app (<app>.ShieldConfig): "Nora ne lock kiya" with the reason, "Nora se poocho"
// (targets/screentime-shieldaction records the ask) and Close. Once he has asked, it says so.
class ShieldConfigurationExtension: ShieldConfigurationDataSource {
  override func configuration(shielding application: Application) -> ShieldConfiguration { make() }
  override func configuration(shielding application: Application, in category: ActivityCategory) -> ShieldConfiguration { make() }
  override func configuration(shielding webDomain: WebDomain) -> ShieldConfiguration { make() }
  override func configuration(shielding webDomain: WebDomain, in category: ActivityCategory) -> ShieldConfiguration { make() }

  private func make() -> ShieldConfiguration {
    let s = ST.loadState()
    let reason = s.lock?.reason ?? "Focus time"
    let asked = s.unlockAskedAt > (s.lock?.at ?? 0) && Date().timeIntervalSince1970 - s.unlockAskedAt < 3 * 3600
    let rose = UIColor(red: 1.0, green: 0.48, blue: 0.64, alpha: 1)
    let sub = asked
      ? "\(reason)\n\nNora ko pooch liya. Jawab dekhne ke liye Agentic OS kholo."
      : reason
    return ShieldConfiguration(
      backgroundBlurStyle: .systemUltraThinMaterialDark,
      backgroundColor: UIColor(red: 0.04, green: 0.05, blue: 0.06, alpha: 0.92),
      icon: UIImage(systemName: "lock.fill")?.withTintColor(rose, renderingMode: .alwaysOriginal),
      title: ShieldConfiguration.Label(text: "Nora ne lock kiya", color: .white),
      subtitle: ShieldConfiguration.Label(text: sub, color: UIColor(white: 0.82, alpha: 1)),
      primaryButtonLabel: ShieldConfiguration.Label(text: asked ? "Phir se poocho" : "Nora se poocho", color: UIColor(red: 0.08, green: 0.09, blue: 0.11, alpha: 1)),
      primaryButtonBackgroundColor: rose,
      secondaryButtonLabel: ShieldConfiguration.Label(text: "Close", color: .white)
    )
  }
}
