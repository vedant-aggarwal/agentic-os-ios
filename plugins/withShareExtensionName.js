// The share extension's name in the iOS share sheet. expo-share-intent names it "<app> - Share Extension"
// unless iosShareExtensionName is set, and that option also renames the Xcode target, which would then
// clash with the app target "Share". This keeps the target name and only changes CFBundleDisplayName.
const fs = require('fs');
const path = require('path');
const { withFinalizedMod } = require('expo/config-plugins');

const DISPLAY_NAME = 'Share';

module.exports = function withShareExtensionName(config) {
  return withFinalizedMod(config, [
    'ios',
    async (cfg) => {
      const plist = path.join(cfg.modRequest.platformProjectRoot, 'ShareExtension', 'ShareExtension-Info.plist');
      if (fs.existsSync(plist)) {
        const text = fs.readFileSync(plist, 'utf8');
        const next = text.replace(
          /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/,
          `$1${DISPLAY_NAME}$2`,
        );
        fs.writeFileSync(plist, next);
      }
      return cfg;
    },
  ]);
};
