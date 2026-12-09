// Reaching the PC: the saved LAN address first (GET /health within 1.5 s), else the remote tunnel.
import Constants from 'expo-constants';
import * as store from './store';
import type { Estimate, Health, Item, PostOptions, Settings, TargetsResponse } from './types';

export const LAN_PORT = 4890;
const HEALTH_TIMEOUT_MS = 1500;
const ROUTE_TTL_MS = 30_000;

export type Route = { base: string; via: 'lan' | 'remote' };
let route: (Route & { at: number }) | null = null;

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public body?: any) {
    super(message);
  }
}

const unauthorized = new Set<() => void>();
/** Called when the PC answers 401 (token unknown or revoked). */
export function onUnauthorized(fn: () => void) {
  unauthorized.add(fn);
  return () => {
    unauthorized.delete(fn);
  };
}

async function timedFetch(url: string, init: RequestInit = {}, ms = 30_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function health(base: string, ms = HEALTH_TIMEOUT_MS): Promise<Health | null> {
  try {
    const res = await timedFetch(base + '/health', {}, ms);
    if (!res.ok) return null;
    const body = (await res.json()) as Health;
    return body?.ok && body.name === 'share-gateway' ? body : null;
  } catch {
    return null;
  }
}

export const lanBase = (ip: string) => `http://${ip}:${LAN_PORT}`;

/** Pick the LAN or the remote base. Cached for 30 s; `force` re-probes. */
export async function resolveRoute(force = false): Promise<Route> {
  if (route && !force && Date.now() - route.at < ROUTE_TTL_MS) return route;
  const ip = await store.getLan();
  if (ip) {
    const h = await health(lanBase(ip));
    if (h) {
      route = { base: lanBase(ip), via: 'lan', at: Date.now() };
      return route;
    }
  }
  route = { base: await store.getRemote(), via: 'remote', at: Date.now() };
  return route;
}

export function currentRoute(): Route | null {
  return route ? { base: route.base, via: route.via } : null;
}

/** After a LAN request fails at the network level, use the remote route for the next 30 s. */
async function dropLan() {
  route = { base: await store.getRemote(), via: 'remote', at: Date.now() };
  return route;
}

/** Learn the PC's LAN address from /health so the next request can try Wi-Fi first. */
export async function learnLan(base?: string) {
  const h = await health(base || (await resolveRoute()).base, 5000);
  const ip = h?.lan?.[0];
  if (ip) await store.setLan(ip);
  return h;
}

type Opts = { method?: string; json?: unknown; bytes?: Uint8Array; timeout?: number; auth?: boolean };

export async function request<T>(path: string, opts: Opts = {}): Promise<T> {
  const auth = opts.auth !== false;
  const token = auth ? await store.getToken() : null;
  if (auth && !token) throw new ApiError('Not paired with the PC', 401, 'NOT_PAIRED');
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  let body: any;
  if (opts.bytes) {
    headers['Content-Type'] = 'application/octet-stream';
    body = opts.bytes;
  } else if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  }
  const init: RequestInit = { method: opts.method || (body ? 'POST' : 'GET'), headers, body };

  let r = await resolveRoute();
  let res: Response;
  try {
    res = await timedFetch(r.base + path, init, opts.timeout);
  } catch (e) {
    if (r.via !== 'lan') throw new ApiError(networkMessage(e), 0, 'NETWORK');
    r = await dropLan();
    try {
      res = await timedFetch(r.base + path, init, opts.timeout);
    } catch (e2) {
      throw new ApiError(networkMessage(e2), 0, 'NETWORK');
    }
  }

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (res.status === 401 && auth) {
    unauthorized.forEach((fn) => fn());
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `PC answered ${res.status}`, res.status, data?.code, data);
  }
  return data as T;
}

function networkMessage(e: unknown) {
  if (e instanceof Error && e.name === 'AbortError') return 'The PC did not answer in time';
  return "Can't reach the PC (Wi-Fi or share.norrita.com)";
}

// ---- Routes ----

export async function pair(code: string) {
  const deviceName = Constants.deviceName || 'iPhone';
  const r = await resolveRoute(true);
  const res = await request<{ token: string; deviceId: string }>('/pair', {
    json: { code, deviceName },
    auth: false,
  });
  await store.setToken(res.token, res.deviceId);
  await learnLan(r.base).catch(() => null);
  route = null;
  return res;
}

export async function fetchTargets(): Promise<{ data: TargetsResponse | null; offline: boolean; error?: string }> {
  try {
    const data = await request<TargetsResponse>('/targets');
    await store.setCachedTargets(data);
    return { data, offline: false };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw e;
    const cached = await store.getCachedTargets();
    return { data: cached, offline: true, error: (e as Error).message };
  }
}

export type SharePayload = {
  targetId: string;
  mode: 'quick' | 'feedback' | 'note' | 'file';
  url?: string | null;
  text?: string | null;
  note?: string | null;
  process?: string;
  account?: string | null;
  dontMake?: boolean;
};

export const share = (p: SharePayload) => request<{ item: Item }>('/share', { json: p });

export const getItems = (limit = 50) => request<{ items: Item[] }>(`/items?limit=${limit}`);
export const getItem = (id: string) => request<{ item: Item }>(`/items/${encodeURIComponent(id)}`);
export const itemAction = (id: string, action: 'start' | 'skip' | 'post-today') =>
  request<{ item: Item } | null>(`/items/${encodeURIComponent(id)}/${action}`, { method: 'POST' });

export const getSettings = () => request<Settings>('/settings');
export const saveSettings = (s: Partial<Settings>) => request<Settings>('/settings', { json: s });

// ---- Process now / Post (a T3 Code session on the PC makes the reel; nothing posts until Post)
const enc = encodeURIComponent;
export const getEstimate = (id: string) => request<{ estimate: Estimate }>(`/items/${enc(id)}/estimate`);
export const processItem = (id: string, paid: boolean) =>
  request<{ item: Item; budgetInr: number; link: string | null }>(`/items/${enc(id)}/process`, { json: { paid }, timeout: 150_000 });
export const getPostOptions = (id: string) => request<PostOptions>(`/items/${enc(id)}/post-options`);
export const postItem = (id: string, target: string, at: string) =>
  request<{ item: Item }>(`/items/${enc(id)}/post`, { json: { target, at }, timeout: 150_000 });

/** A one-hour signed link to the finished reel that Safari can play (the token stays in the app). */
export async function playUrl(id: string) {
  const [r, res] = await Promise.all([resolveRoute(), request<{ path: string }>(`/items/${enc(id)}/play-url`)]);
  return r.base + res.path;
}

/** Image source for an authenticated media route (expo-image sends the headers). */
export async function authedSource(path: string) {
  const [r, token] = await Promise.all([resolveRoute(), store.getToken()]);
  return { uri: r.base + path, headers: token ? { Authorization: 'Bearer ' + token } : undefined };
}
