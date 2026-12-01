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
      if !ST.isEmpty(ST.selection()) { try? ST.startDaily() }
      _ = await ScreenTimeSync.run(reason: "authorized")
      return ScreenTimeSync.status()
    }

    /// Shows Apple's app picker over the app. Resolves { changed, apps, categories, domains }.
    AsyncFunction("pick") { (promise: Promise) in
      guard let top = self.appContext?.utilities?.currentViewController() else {
        promise.resolve(["changed": false, "error": "No screen to show the picker on."] as [String: Any])
        return
      }
      var host: UIViewController?
      let view = FeedPicker(selection: ST.selection() ?? FamilyActivitySelection()) { picked in
        host?.dismiss(animated: true)
        host = nil
        guard let picked else {
          promise.resolve(["changed": false])
          return
        }
        ST.saveSelection(picked)
        var problem: String?
        do { try ST.startDaily() } catch { problem = "Tracking didn't start: \(error.localizedDescription)" }
        // a shield that is on covers the new choice; today's blocks watch it too
        if ST.loadState().lock != nil, !ST.isEmpty(picked) { ST.shieldOn(picked) }
        ST.registerBlocks(ST.loadState().blocks)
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

    /// Sends queued events and applies the server's plan. Resolves the status with ok / error.
    AsyncFunction("sync") { () async -> [String: Any] in
      await ScreenTimeSync.run(reason: "app")
    }

    /// The hard way out (after the app's 30-second wait): the shield comes off now and stays off until the end of the
    /// lock or block it was for (at least 30 minutes, at most the end of the day). The server hears unlock_now.
    AsyncFunction("unlockNow") { () async -> [String: Any] in
      let s = ST.loadState()
      let now = Date().timeIntervalSince1970
      var until = now + 30 * 60
      if let l = s.lock { until = max(until, l.until) }
      until = min(until, max(ST.endOfDay(), now + 30 * 60))
      ST.mutate { st in st.overrideUntil = until }
      ST.clearShield(note: "unlock now")
      ST.shieldStore.clearAllSettings()
      ST.enqueue(STEvent(kind: "unlock_now", blockId: s.lock?.blockId, note: "until \(Int(until))"))
      await ST.flush(from: "app")
      return ScreenTimeSync.status()
    }

    /// Stops tracking and takes any shield off (nothing is deleted on the server).
    AsyncFunction("stop") { () -> [String: Any] in
      ST.stopDaily()
      ST.clearShield(note: "tracking stopped")
      ST.shieldStore.clearAllSettings()
      ST.registerBlocks([])
      DeviceActivityCenter().stopMonitoring()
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
  @State var selection: FamilyActivitySelection
  let done: (FamilyActivitySelection?) -> Void

  var body: some View {
    NavigationView {
      FamilyActivityPicker(selection: $selection)
        .navigationTitle("Feed apps")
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

    _ = await ST.flush(from: "app")
    guard AuthorizationCenter.shared.authorizationStatus == .approved else {
      var s = status(); s["ok"] = false; s["error"] = "Screen Time isn't authorized yet."; return s
    }
    // tracking registered (it can be lost when the app is reinstalled)
    if !ST.isEmpty(ST.selection()), !DeviceActivityCenter().activities.contains(ST.daily) { try? ST.startDaily() }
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

  static func status() -> [String: Any] {
    let s = ST.loadState()
    let sel = ST.selection()
    let today = ST.dayKey()
    let center = DeviceActivityCenter()
    func orNull(_ v: Any?) -> Any { v ?? NSNull() }
    func lockDict(_ l: STLock?) -> Any {
      guard let l else { return NSNull() }
      return ["reason": l.reason, "until": l.until, "source": l.source, "blockId": orNull(l.blockId), "at": l.at] as [String: Any]
    }
    return [
      "available": true,
      "extensions": extensionsPresent,
      "authorization": authName(),
      "apps": sel?.applicationTokens.count ?? 0,
      "categories": sel?.categoryTokens.count ?? 0,
      "domains": sel?.webDomainTokens.count ?? 0,
      "tracking": center.activities.contains(ST.daily),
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
