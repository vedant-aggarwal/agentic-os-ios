// The share extension opens share://dataUrl=<scheme>ShareKey; route it to the send screen.
// Everything else (share://pair?code=...) passes through to expo-router.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    if (path.includes('dataUrl=')) return '/send';
    return path;
  } catch {
    return '/';
  }
}
