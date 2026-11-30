import { api } from './api';
import { DEMO } from './demo';
import { nora } from './nora';

// Nora's desk on the PC (server modules/noraview.ts, under /api/v1/mod/noraview):
//   GET  /cards                 her open cards; idea cards are her offers, each with its own buttons
//   POST /cards { id, action }  -> { text }: the button line for her chat. The PC sends nothing itself; the app posts
//                                  the text to her chat, then POST /cards/answered so the card shows his answer
//   GET  /today                 what she did today, as plain lines
//   GET  /jobs, POST /jobs { id, op: pause|resume|run }        her scheduled jobs (Hermes cron)
//   GET  /memory, POST /memory { op: edit|forget, file, index, text? }   what she remembers (MEMORY.md, USER.md)
//   GET  /feedback, POST /feedback { type, op: mute|unmute|boost|ease, until? }   how often each kind of nudge comes

export type CardButton = { id: string; label: string };
export type DeskCard = {
  id: string; kind: string; type?: string; state?: string; title: string; body: string; at: string;
  buttons?: CardButton[]; actions?: string[];
  answered?: { button: string; label: string; at: string } | null;
  noticed?: string; offer?: string;
};
export type DayLine = { at: string; time: string; kind: 'call' | 'message' | 'offer' | 'job' | string; text: string };
export type DeskJob = {
  id: string; name: string | null; schedule: string | null; nextRun: string | null; lastRun: string | null;
  lastResult: string | null; enabled: boolean; state: string;
};
export type MemoryEntry = { file: 'memory' | 'user'; index: number; text: string; keptAt: string | null };
export type NudgeRow = { weight: number; muted_until: string | null; last_sent?: string };
export type Feedback = { types: Record<string, NudgeRow> };

const P = '/mod/noraview';
const post = <T>(path: string, body: unknown) => api<T>(P + path, { method: 'POST', body });

/** The cards that are offers: her idea cards and any kind the app doesn't know yet (call notes and file drafts aren't). */
export const isOffer = (c: DeskCard) => c.kind !== 'call' && c.kind !== 'draft' && c.kind !== 'brief';
/** A card's buttons: its own, or the older action list. */
export function buttonsOf(c: DeskCard): CardButton[] {
  if (c.buttons?.length) return c.buttons;
  const names: Record<string, string> = { approve: 'Do it', send: 'More like this', reject: 'Not this', snooze: 'Later' };
  return (c.actions ?? []).filter((a) => names[a]).map((a) => ({ id: a, label: names[a] }));
}

export const desk = {
  cards: () => (DEMO ? demo.cards() : api<{ cards: DeskCard[] }>(`${P}/cards`)),
  today: () => (DEMO ? demo.today() : api<{ day: string; lines: DayLine[] }>(`${P}/today`)),
  jobs: () => (DEMO ? demo.jobs() : api<{ jobs: DeskJob[] }>(`${P}/jobs`)),
  memory: () => (DEMO ? demo.memory() : api<{ entries: MemoryEntry[] }>(`${P}/memory`)),
  feedback: () => (DEMO ? demo.feedback() : api<Feedback>(`${P}/feedback`)),
  /** A tap on a card's button: the PC words it as her button line, the app posts that to her chat, then the card is
   *  marked answered. Throws when the line didn't reach her. */
  async tap(card: DeskCard, button: CardButton) {
    if (DEMO) { await wait(500); return; }
    const r = await post<{ text: string }>('/cards', { id: card.id, action: button.id });
    if (!r?.text) throw new Error('Nora didn’t get that.');
    await nora.send(r.text);
    await post('/cards/answered', { id: card.id, action: button.id }).catch(() => {}); // she has it; the mark is cosmetic
  },
  job: (id: string, op: 'pause' | 'resume' | 'run') => (DEMO ? wait(400) : post(`/jobs`, { id, op })),
  editMemory: (e: MemoryEntry, text: string) => (DEMO ? wait(400) : post('/memory', { op: 'edit', file: e.file, index: e.index, text })),
  forget: (e: MemoryEntry) => (DEMO ? wait(400) : post('/memory', { op: 'forget', file: e.file, index: e.index })),
  nudge: (type: string, op: 'mute' | 'unmute' | 'boost' | 'ease', until?: string) =>
    (DEMO ? demo.nudge(type, op, until) : post<Feedback>('/feedback', until ? { type, op, until } : { type, op })),
};

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ── words ────────────────────────────────────────────────────────────────────────────────────────────────────────
const NUDGE_NAME: Record<string, string> = {
  gym: 'Gym reminders', 'voice-practice': 'Voice practice', 'task-push': 'Nudges about tasks', mail: 'Emails worth a look',
  news: 'News', slip: 'Missed calendar slots', chase: 'Follow-up calls and messages', resurface: 'Bringing back skipped tasks',
  goal: 'Offers about your goals', deadline: 'Deadline offers', calendar: 'Calendar offers', overnight: 'Overnight research',
};
/** "task-push" -> "Nudges about tasks"; an unknown type reads as its words. */
export function nudgeName(type: string) {
  return NUDGE_NAME[type] ?? (type.charAt(0).toUpperCase() + type.slice(1)).replace(/-/g, ' ');
}
const CARD_TYPE: Record<string, string> = {
  goal: 'Your goals', deadline: 'Deadline', mail: 'Email', calendar: 'Calendar', overnight: 'Overnight research',
  'missed-slot': 'Missed slot', slot: 'Missed slot', offer: 'Offer', daily: 'Today’s offer',
};
export function cardTypeName(c: DeskCard) {
  const t = c.type ?? c.kind;
  return CARD_TYPE[t] ?? (t ? (t.charAt(0).toUpperCase() + t.slice(1)).replace(/-/g, ' ') : 'Offer');
}

// ── sample data for ?demo (no PC) ────────────────────────────────────────────────────────────────────────────────
const at = (h: number, m = 0) => {
  const d = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`).toISOString();
};
const hm = (h: number, m = 0) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
let demoFeedback: Feedback = {
  types: {
    gym: { weight: 1, muted_until: null }, 'voice-practice': { weight: 1, muted_until: null }, 'task-push': { weight: 1.5, muted_until: null },
    mail: { weight: 1, muted_until: null }, news: { weight: 0.5, muted_until: new Date(Date.now() + 3 * 864e5).toISOString() },
    slip: { weight: 1, muted_until: null },
  },
};
const demo = {
  async cards(): Promise<{ cards: DeskCard[] }> {
    await wait(350);
    const IDEA = [{ id: 'approve', label: 'Do it' }, { id: 'send', label: 'More like this' }, { id: 'reject', label: 'Not this' }];
    return { cards: [
      { id: 'idea:missed-slot:s1', kind: 'idea', type: 'missed-slot', state: 'offered', title: 'Your 10:00 writing slot went by',
        body: 'Move it to 16:00, after lunch? Nothing moves until you say so.', at: at(10, 5),
        buttons: [{ id: 'do:s1', label: 'Move it' }, { id: 'later:s1', label: 'Tomorrow' }, { id: 'not:missed-slot', label: 'Leave it' }] },
      { id: 'idea:goal:g1', kind: 'idea', type: 'goal', state: 'offered', title: 'I can list the one stuck step and wait.',
        noticed: 'Read 12 books this year: stuck since October; only you can pick the next one.', offer: 'I can list the one stuck step and wait.',
        body: 'Read 12 books this year: stuck since October. Nothing happens until you say yes.', at: at(7, 30), buttons: IDEA },
      { id: 'idea:deadline:d1', kind: 'idea', type: 'deadline', state: 'offered', title: 'I can draft the form answers for you to check.',
        noticed: 'The scholarship form closes on Friday.', offer: 'I can draft the form answers for you to check.',
        body: '', at: at(9, 0), buttons: IDEA, answered: { button: 'approve', label: 'Do it', at: at(9, 20) } },
    ] satisfies DeskCard[] };
  },
  async today(): Promise<{ day: string; lines: DayLine[] }> {
    await wait(300);
    return { day: '', lines: [
      { at: at(7, 0), time: hm(7), kind: 'call', text: 'Called you for wake-up (missed)' },
      { at: at(7, 5), time: hm(7, 5), kind: 'message', text: 'Sent you a WhatsApp: Gym was at 6, still time to go?' },
      { at: at(7, 30), time: hm(7, 30), kind: 'offer', text: 'Offered help with Read 12 books this year' },
      { at: at(9, 7), time: hm(9, 7), kind: 'job', text: 'Sent your morning brief' },
      { at: at(12, 30), time: hm(12, 30), kind: 'message', text: 'Sent you a WhatsApp: The essay is 2 days late. First step: open the draft.' },
      { at: at(19, 30), time: hm(19, 30), kind: 'call', text: 'Called you about the evening review (answered, 2 min)' },
      { at: at(21, 12), time: hm(21, 12), kind: 'job', text: 'Sent your night brief' },
    ] satisfies DayLine[] };
  },
  async jobs(): Promise<{ jobs: DeskJob[] }> {
    await wait(600);
    const j = (id: string, name: string, next: string | null, last: string | null, lastResult: string | null, enabled = true): DeskJob =>
      ({ id, name, schedule: null, nextRun: next, lastRun: last, lastResult, enabled, state: enabled ? 'active' : 'paused' });
    return { jobs: [
      j('a1', 'Nora heartbeat', at(21, 29), at(20, 59), 'ok'),
      j('a2', 'Nora nightly planning call', at(21, 30), at(21, 30), 'ok'),
      j('a3', 'Nora nightly written brief', at(21, 10), at(21, 12), 'ok'),
      j('a4', 'Nora deadlines', at(9, 0), at(9, 0), 'error'),
      j('a5', 'Weekly check-in', null, null, null, false),
    ] };
  },
  async memory(): Promise<{ entries: MemoryEntry[] }> {
    await wait(300);
    return { entries: [
      { file: 'user', index: 0, text: 'Likes short replies. Studies in the mornings.', keptAt: null },
      { file: 'user', index: 1, text: 'Gym on weekdays at 6 pm.', keptAt: null },
      { file: 'memory', index: 0, text: 'Quiet hours 23:00 to 06:30: no calls unless urgent.', keptAt: null },
      { file: 'memory', index: 1, text: 'Nightly planning call at 21:30.', keptAt: null },
      { file: 'memory', index: 2, text: 'Exams in December; keep evenings light that month.', keptAt: null },
    ] satisfies MemoryEntry[] };
  },
  async feedback(): Promise<Feedback> { await wait(250); return demoFeedback; },
  async nudge(type: string, op: string, until?: string): Promise<Feedback> {
    await wait(250);
    const r = { ...(demoFeedback.types[type] ?? { weight: 1, muted_until: null }) };
    if (op === 'mute') r.muted_until = until ?? new Date(Date.now() + 7 * 864e5).toISOString();
    else if (op === 'unmute') r.muted_until = null;
    else if (op === 'boost') r.weight = Math.min(2, r.weight + 0.5);
    else r.weight = Math.max(0, r.weight - 0.5);
    demoFeedback = { types: { ...demoFeedback.types, [type]: r } };
    return demoFeedback;
  },
};
