// Screen Time (modules/screen-time/shared/ScreenTimeCore.swift is copied in as ScreenTimeCore.swift). Needs
// com.apple.developer.family-controls: the development profile grants it once "Family Controls (Development)" is on
// for the App ID; App Store profiles only after Apple approves Family Controls (Distribution). Until then CI leaves
// the three Screen Time targets out of TestFlight builds (SCREEN_TIME=0, app.config.ts). Signed by
// scripts/ios_manual_signing.rb.
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'device-activity-monitor',
  name: 'AgenticActivityMonitor',
  displayName: 'Agentic OS Activity Monitor',
  bundleIdentifier: '.ActivityMonitor',
  deploymentTarget: '16.4',
  frameworks: ['DeviceActivity', 'FamilyControls', 'ManagedSettings', 'Security'],
  entitlements: {
    'com.apple.developer.family-controls': true,
    'keychain-access-groups': [`$(AppIdentifierPrefix)${config.ios.bundleIdentifier}.shared`],
  },
});
