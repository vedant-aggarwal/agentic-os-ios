import type { ConfigContext, ExpoConfig } from 'expo/config';

// CI sets IOS_BUILD_NUMBER (100 + the workflow run number) so every TestFlight upload
// is higher than the old Capacitor builds of the same bundle id.
// WEB_SPA=1 (or ASPECTS_WEB, set by the dev server the aspect builders shared) serves the web preview as a plain
// single-page app: Metro's dev server rendering runs out of memory on this PC while files change, a preview doesn't
// need it, and each aspect page then loads as its own chunk, so a broken file in one aspect breaks only that aspect.
// SCREEN_TIME=0 leaves the Screen Time extensions (targets/screentime-*) out of the build and the Family Controls
// entitlement off the app (modules/screen-time/app.plugin.js). CI sets it for a TestFlight build whose App Store
// profiles don't grant Family Controls yet (Apple's Distribution approval pending), so the same code ships through
// TestFlight on its own once approval lands. Unset: everything is built.
const SCREEN_TIME = process.env.SCREEN_TIME !== '0';
type Plugins = NonNullable<ExpoConfig['plugins']>;
const withoutScreenTime = (plugins: ExpoConfig['plugins']): Plugins => (plugins ?? []).map((p): Plugins[number] =>
  (p === '@bacons/apple-targets' ? ['@bacons/apple-targets', { match: '!(screentime-*)' }] : p));

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  ...(SCREEN_TIME ? {} : { plugins: withoutScreenTime(config.plugins) }),
  ios: {
    ...config.ios,
    buildNumber: process.env.IOS_BUILD_NUMBER || config.ios?.buildNumber,
  },
  ...(process.env.WEB_SPA === '1' || process.env.ASPECTS_WEB ? { web: { ...config.web, output: 'single' as const } } : {}),
});
