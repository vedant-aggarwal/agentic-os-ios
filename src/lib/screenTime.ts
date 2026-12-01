import { requireOptionalNativeModule } from 'expo';
import { AppState, Platform } from 'react-native';
import { currentToken } from './api';

// Screen Time (modules/screen-time): Apple's FamilyControls / DeviceActivity / ManagedSettings in the app and three
// extensions. Nora sees real minutes on his feed apps (a usage event every 5 minutes of use) and locks them during work
// blocks; the shield's "Nora se poocho" asks her for an unlock; "Unlock now" in the app is the hard way out.
// The native side talks to the server itself (POST /screentime/events, GET /screentime/plan) so the same sync runs on
// a background refresh and a silent push; JS only shows the state and starts a sync when the app comes forward.
// Times from native are unix seconds.

export type STGroupId = 'feeds' | 'games' | 'other';
export const ST_GROUPS: STGroupId[] = ['feeds', 'games', 'other'];
export type STGroup = { apps: number; categories: number; domains: number; minutes: number; lastUsageAt: number; tracking: boolean };
export type STLock = { reason: string; until: number; source: 'server' | 'block'; blockId: string | null; at: number; groups?: STGroupId[] };
export type STBlock = { id: string; label: string; start: number; end: number; limit: number };
export type STStatus = {
  available: boolean;
  /** the three extensions are in this build (a TestFlight build leaves them out until Apple approves) */
  extensions: boolean;
  authorization: 'approved' | 'denied' | 'notDetermined';
  apps: number; categories: number; domains: number;
  /** each group picked and counted on its own (an older build has only the feeds, in the fields above) */
  groups?: Record<STGroupId, STGroup>;
  /** "Unlock now" presses today, the wait before the next one works (s) and the window it opens (min) */
  unlockCount?: number; unlockWait?: number; unlockWindow?: number;
  tracking: boolean;
  minutes: number;
  lastUsageAt: number;
  rejected: number;
  lock: STLock | null;
  overrideUntil: number;
  unlockUntil: number;
  unlockAskedAt: number;
  lastSync: number;
  lastSyncError: string | null;
  planUpdatedAt: string | null;
  blocks: STBlock[];
  queued: number;
  /** the extensions' own POSTs: ok / failed counts, so the phone shows whether they reach the server */
  net: { ok: number; fail: number; lastAt: number; lastStatus: number; lastFrom: string };
  aps: string | null;
  ok?: boolean;
  error?: string;
};
export type PickResult = { changed: boolean; apps?: number; categories?: number; domains?: number; error?: string };

type Native = {
  status(): STStatus;
  authorize(): Promise<STStatus>;
  pick(group?: STGroupId): Promise<PickResult>;
  sync(): Promise<STStatus>;
  unlockNow(): Promise<STStatus>;
  stop(): Promise<STStatus>;
  apsEnvironment(): string | null;
};

const N: Native | null = Platform.OS === 'ios' ? requireOptionalNativeModule<Native>('AosScreenTime') : null;

/** This build has the Screen Time module (an older build or the web doesn't). */
export const screenTimeAvailable = () => !!N;

export const screenTime = {
  status: (): STStatus | null => { try { return N?.status() ?? null; } catch { return null; } },
  authorize: () => (N ? N.authorize() : Promise.reject(new Error('Screen Time needs the new build.'))),
  pick: (group: STGroupId = 'feeds') => (N ? N.pick(group) : Promise.reject(new Error('Screen Time needs the new build.'))),
  sync: () => (N ? N.sync() : Promise.reject(new Error('Screen Time needs the new build.'))),
  unlockNow: () => (N ? N.unlockNow() : Promise.reject(new Error('Screen Time needs the new build.'))),
  stop: () => (N ? N.stop() : Promise.reject(new Error('Screen Time needs the new build.'))),
};

/** "development" on a development-signed build: its push tokens are APNs sandbox tokens. */
export function apsEnvironment(): string | null {
  try { return N?.apsEnvironment() ?? null; } catch { return null; }
}

const subs = new Set<(s: STStatus) => void>();
/** Hear every new status (after a sync, an unlock, a pick). */
export function onScreenTime(f: (s: STStatus) => void) { subs.add(f); return () => { subs.delete(f); }; }
export const told = (s: STStatus | null) => { if (s) subs.forEach((f) => f(s)); return s; };

let last = 0;
/** Sync when authorized and signed in, at most every 20 seconds. */
export async function syncScreenTime(force = false): Promise<STStatus | null> {
  if (!N || !currentToken()) return null;
  const s = screenTime.status();
  if (!s || s.authorization !== 'approved') return s;
  if (!force && Date.now() - last < 20_000) return s;
  last = Date.now();
  try { return told(await N.sync()); } catch { return s; }
}

/** Mounted once by the root layout: a sync each time the app comes forward (sends what the extensions queued, reads
 *  the plan, applies the lock or the unlock). Background refresh and silent pushes sync natively. */
export function startScreenTime(): () => void {
  if (!N) return () => {};
  void syncScreenTime(true);
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void syncScreenTime(); });
  return () => sub.remove();
}
