import { API, ApiError, currentToken } from './api';

// Nora on the PC (server/nora.ts, routes under /api/v1/nora). Chat is one long thread:
//   GET  /nora                        -> NoraState, the last 80 messages
//   GET  /nora?after=<id>&wait=<s>    -> NoraState with only newer messages; held open up to 25 s until something changes
//   POST /nora/messages { text }      -> { id, turn }; her reply arrives through the poll, up to three messages
//   POST /nora/undo { change | turn } -> undo what a turn changed
//   POST /nora/asks/<id>/answer       -> answer a question an agent sent through her
// Home (GET /nora/home) is her day: what waits on him (asks), what she did (items, each with Undo), what she noticed,
// her read of his day (mood) and her last check. Feed items answer, undo and snooze under /nora/feed/<id>/.
// Calls: POST /nora/call with a WebRTC offer, or the relay socket /nora/relay that streams 24 kHz PCM;
// GET /nora/call/live follows the call on now, wherever its audio runs.

export type NoraChange = { id: number; label: string; undone: boolean };
export type NoraDid = { id: string; kind: string; app: string | null; title: string; undo: boolean; undone: boolean; status?: string };
export type NoraAskState = { id: string; from: string; urgency: string; status: string; answer: string | null; kind: string };
export type NoraMeta = {
  changes?: NoraChange[]; did?: NoraDid[]; turn?: string; via?: string;
  ask?: string; askState?: NoraAskState;
  // a call's note in the thread: its length, then what was covered once the write up is done
  callId?: string; seconds?: number; actions?: string[]; writeup?: 'running' | 'done' | 'failed'; calling?: boolean;
};
export type NoraMessage = {
  id: number; role: string; text: string; at: string; meta?: NoraMeta;
  /** On this phone only: sent, not yet confirmed by the PC. */
  pending?: boolean;
  /** On this phone only: the send failed with this message. */
  failed?: string;
  /** On this phone only: pictures sent with it (ids on the PC, and local uris to draw until the PC's copy lands). */
  att?: { ids: string[]; uris: string[] };
};
export type NoraIncoming = { id: string; reason: string; at: string; expires: number };
export type NoraState = {
  messages: NoraMessage[]; busy: { status: string; since: number } | null; incoming: NoraIncoming | null;
  prefs: { name?: string }; live: string[];
};

export type FeedKind = 'did' | 'noticed' | 'nudge' | 'ask' | 'alarm' | 'call';
export type FeedItem = {
  id: string; at: string; time: string; kind: FeedKind; app: string | null; title: string; text: string | null;
  source: string; from?: string; status: string; urgency: number; undo: boolean; undone: boolean;
  ask: { yes: string; no: string; question?: boolean; request?: string | null; draft?: string | null } | null;
  /** `seen`: he has seen it (the climb has stopped) */
  ladder: { rung: number; ceiling: number; next: string | null; seen?: boolean } | null;
};
export type NoraMood = { stress: number; energy: number; valence: number; label: string; line: string; overloaded: boolean };
export type NoraHome = {
  name: string; day: string; now: string; awake: boolean; inCall: boolean;
  busy: { title: string; until: string } | null;
  heartbeat: { on: boolean; last: { at: string; time: string; kind: string; note: string | null } | null; next: string | null; today: number };
  items: FeedItem[]; older: FeedItem[]; asks: FeedItem[];
  mood: NoraMood | null;
  calls: { morning: string; night: string };
  upcoming?: { id: string; title: string; at: string; time: string }[];
};
export type LiveCall = {
  id: string; relay: boolean; connected: boolean; muted: boolean; handoff: boolean; seconds: number;
  transcript: { who: string; text: string; at: string }[];
};
export type VoiceMode = { realtime: boolean; free: boolean; codex: boolean; engine: string };

/** fetch with the sign-in, a time limit and an optional abort from the caller. */
export async function noraReq<T>(path: string, o: { method?: string; body?: unknown; signal?: AbortSignal; timeout?: number } = {}): Promise<T> {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  o.signal?.addEventListener('abort', stop);
  const t = setTimeout(stop, o.timeout ?? 20_000);
  const token = currentToken();
  let res: Response;
  try {
    res = await fetch(API + path, {
      method: o.method ?? 'GET', signal: ctl.signal,
      headers: {
        'X-Client': 'native',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  } catch {
    if (o.signal?.aborted) throw new ApiError(-1, 'Stopped.');
    throw new ApiError(0, "Can't reach your PC. Check it's on and online.");
  } finally {
    clearTimeout(t);
    o.signal?.removeEventListener('abort', stop);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Server answered ${res.status}.`);
  return data as T;
}

const post = <T>(path: string, body: unknown = {}, timeout?: number) => noraReq<T>(path, { method: 'POST', body, timeout });
const enc = encodeURIComponent;

export const nora = {
  state: (signal?: AbortSignal) => noraReq<NoraState>('/nora', { signal }),
  poll: (after: number, signal?: AbortSignal) => noraReq<NoraState>(`/nora?after=${after}&wait=25`, { signal, timeout: 40_000 }),
  send: (text: string, attachments: string[] = []) =>
    post<{ id: number; turn: string }>('/nora/messages', attachments.length ? { text, attachments } : { text }),
  undoChange: (change: number) => post<{ undone: string[] }>('/nora/undo', { change }),
  answerAsk: (id: string, text: string) => post(`/nora/asks/${enc(id)}/answer`, { text }),
  home: (signal?: AbortSignal) => noraReq<NoraHome>('/nora/home', { signal, timeout: 30_000 }),
  /** A feed ask: yes or no. An agent's question (id ask_...) takes the words as its answer. */
  answerItem: (id: string, b: { choice: 'yes' | 'no'; text?: string }) => post<{ error?: string }>(`/nora/feed/${enc(id)}/answer`, b, 60_000),
  undoItem: (id: string) => post(`/nora/feed/${enc(id)}/undo`),
  snoozeItem: (id: string, minutes = 10) => post(`/nora/feed/${enc(id)}/snooze`, { minutes }),
  /** He has seen these items (Home, her page, a tapped push): they stop climbing toward an alarm or a call. */
  seen: (ids: string[]) => post('/nora/seen', { ids }),
  voiceMode: () => noraReq<VoiceMode>('/nora/voice-mode', { timeout: 8000 }),
  startCall: (b: { sdp: string; incomingId?: string | null; reason?: string; engine?: string }) =>
    post<{ callId: string; sdp: string }>('/nora/call', b, 90_000),
  callReady: (id: string) => post(`/nora/call/${enc(id)}/ready`),
  endCall: (id: string) => post(`/nora/call/${enc(id)}/end`),
  muteCall: (id: string, muted: boolean) => post(`/nora/call/${enc(id)}/mute`, { muted }),
  liveCall: (signal?: AbortSignal) => noraReq<{ call: LiveCall | null }>('/nora/call/live', { signal, timeout: 5000 }),
  decline: (incomingId: string) => post(`/nora/incoming/${enc(incomingId)}/decline`),
  snooze: (incomingId: string, minutes?: number) => post(`/nora/incoming/${enc(incomingId)}/snooze`, { minutes }),
};

// what this phone has told the PC he saw, so a page that reads again every minute doesn't say it again
const told = new Map<string, number>();
/** Tells the PC he has seen the open items among `items` that are still climbing (at most once a minute each). */
export function markSeen(items: Pick<FeedItem, 'id' | 'status' | 'ladder'>[]) {
  const now = Date.now();
  const ids = items.filter((x) => x.ladder && !x.ladder.seen && x.status === 'open' && now - (told.get(x.id) ?? 0) > 60_000).map((x) => x.id);
  if (!ids.length) return;
  for (const id of ids) told.set(id, now);
  nora.seen(ids).catch(() => { for (const id of ids) told.delete(id); });
}

/** "calendar" -> "Calendar". */
export const appName = (app: string | null | undefined) => (app ? app.charAt(0).toUpperCase() + app.slice(1) : 'Nora');

/** Seconds as 1:05 or 1:02:05. */
export function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** A call's length in words: "2 min", "under a minute". */
/** Hermes's internal tags ("[Cron delivery: …]", "[You (Nora) sent Vedant this …]", run refs, queue stamps), in case an
 *  older PC still sends them inside a message. The PC drops them and splits stacked messages (server/nora-hermes-chat.ts). */
export function withoutTags(s: string) {
  return s.replace(/^\[(?:You \(Nora\) sent Vedant this[^\]\n]*|(?:Webhook|Cron) delivery:[^\]\n]*|ref [^\]\n]*|queued [^\]\n]*)\]\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

export function callLength(sec: number | undefined) {
  if (!sec || sec < 60) return 'under a minute';
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}
