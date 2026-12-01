// Screen Time in the app target (modules/screen-time): the Family Controls entitlement, and the background refresh
// that keeps the lock in step with the server's plan (BGTaskSchedulerPermittedIdentifiers + the "fetch" mode).
// SCREEN_TIME=0 (CI, a TestFlight build before Apple approves Family Controls (Distribution)) leaves the entitlement
// out; app.config.ts then also leaves out the three Screen Time extensions.
const { withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');

const REFRESH_ID = 'com.norrita.agenticos.screentime.refresh';

module.exports = function withScreenTime(config) {
  const on = process.env.SCREEN_TIME !== '0';
  config = withInfoPlist(config, (cfg) => {
    const ids = new Set(cfg.modResults.BGTaskSchedulerPermittedIdentifiers || []);
    ids.add(REFRESH_ID);
    cfg.modResults.BGTaskSchedulerPermittedIdentifiers = [...ids];
    const modes = new Set(cfg.modResults.UIBackgroundModes || []);
    modes.add('fetch');
    cfg.modResults.UIBackgroundModes = [...modes];
    return cfg;
  });
  return withEntitlementsPlist(config, (cfg) => {
    if (on) cfg.modResults['com.apple.developer.family-controls'] = true;
    else delete cfg.modResults['com.apple.developer.family-controls'];
    return cfg;
  });
};
