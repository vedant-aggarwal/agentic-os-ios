# Share (iOS)

Expo app on the `share` branch: an iOS share-sheet target that sends links, text and files to the PC's
`share-gateway` (Content OS share inbox and Send to PC). API contract: `content-os/plans/share-gateway-api.md`.

- Bundle `com.norrita.share`, extension `com.norrita.share.ShareExtension` (expo-share-intent),
  App Group `group.com.norrita.share`, URL scheme `share` (`share://pair?code=...` pairs the phone).
- The pairing token lives only in the iOS Keychain. Nothing secret is in the source or in `EXPO_PUBLIC_*`.
- Network: `http://<saved LAN IP>:4890` when `/health` answers within 1.5 s, else `https://share.norrita.com`.
- Builds: `.github/workflows/share-testflight.yml` (push to `share` or run it by hand) makes a Release build
  with the JS bundle embedded and uploads it to TestFlight. `npx tsc --noEmit` checks the code locally.
