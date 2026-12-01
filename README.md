# Agentic OS (mobile)

Expo / React Native app for iPhone. SwiftUI comes in later for widgets and Live Activities only.

Unbuilt features show "Not built yet", never mock content.

## Run against the TestFlight dev build

The TestFlight build is an Expo development build (expo-dev-client). Install it once, then load JS from Metro on the PC:

```
npm install
npm start          # same Wi-Fi: scan the QR code with the iPhone camera
npm run tunnel     # phone on mobile data or another network
```

Or type the URL Metro prints (`http://<PC LAN IP>:8081`) into the dev launcher.

## Native builds

`.github/workflows/ios-dev-client.yml` runs `expo prebuild` on a macOS runner, archives the Debug configuration
(the dev launcher is linked only in Debug), signs it for App Store distribution with a per-run certificate and
profile from `scripts/ios_signing.py`, and uploads it to TestFlight. It runs on pushes that change native inputs
(package files, app config, assets, scripts, the workflow). JS-only changes need no new build.

Build number: 100 + the workflow run number.

## Screen Time and the development build (over the air)

Screen Time (Apple's FamilyControls, DeviceActivity and ManagedSettings) lives in `modules/screen-time` (the app side,
route `/nora/screen-time` from Nora's desk) and three extensions, `targets/screentime-monitor`, `-shieldconfig` and
`-shieldaction` (bundle IDs `<app>.ActivityMonitor`, `.ShieldConfig`, `.ShieldAction`). Their shared Swift is
`modules/screen-time/shared/ScreenTimeCore.swift`: edit it there, then run `node scripts/screentime-sync.js` (CI checks
that the copies match). The app and the extensions share data through the keychain group `<team>.<app>.shared`; App
Groups can't be made through the App Store Connect API.

TestFlight needs Apple's Family Controls (Distribution) approval. Until the App Store profiles grant
`com.apple.developer.family-controls`, `scripts/ios_signing.py setup` writes `SCREEN_TIME=0` and the release build ships
without the extensions (`app.config.ts`). Once approved, the same code goes through TestFlight with no change.

Before that, `.github/workflows/ios-dev-ota.yml` makes a development-signed Release build for the registered iPhone:

```
python scripts/ios_signing.py register_devices <devices.json>   # local, with the ASC key env set
git push ios-build expo-v3:ota                                   # CI: build, sign, upload the encrypted IPA
python scripts/ota_publish.py                                    # PC: decrypt, manifest, install page via preview
```

It needs "Family Controls (Development)" turned on for the four App IDs in the developer portal (the API can't), and
the secrets `DEV_CERT_P12`, `DEV_CERT_PASSWORD` and `OTA_KEY` (local copies in `~/.config/agentic-os/dev-signing`).
A development build gets APNs sandbox push tokens; the app tells the PC with `env: "sandbox"` on `POST /devices`.
