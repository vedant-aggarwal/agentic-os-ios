import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Block, Button, Chip, Empty, Glyph, Group, Item, Press, Skeleton, SURF, t, tint } from '@/aspects/kit';
import { GoalsCard } from '@/goals/GoalsEntry';
import { errText, LineScreen, LineTop, NORA_TEXT, useToast } from '@/line/parts';
import {
  buttonsOf, cardTypeName, desk, isOffer, nudgeName,
  type CardButton, type DayLine, type DeskCard, type DeskJob, type Feedback, type MemoryEntry, type NudgeRow,
} from '@/lib/noraDesk';
import { NGlyph, NORA } from '@/nora/parts';
import { ScreenTimeCard } from '@/nora/screentime/ScreenTimePage';
import { C, F } from '@/theme';

// Nora's desk (route /nora/desk, from Home's "Nora's desk" row and agenticos://nora/desk). Her offers first, each
// answered in one tap: the tap goes to her chat as her button line and the card shows what he said. Then what she did
// today, her scheduled jobs (pause, resume, run now), what she remembers (edit, forget) and how often each kind of
// nudge comes (less, more, mute for a few days). A card under the offers opens his Goals, which she plans his days
// from. Server: modules/noraview.ts on the PC.

type Load<T> = { data: T | null; error: string | null };
const FRESH = { data: null, error: null };

function useLoad<T>(fn: () => Promise<T>) {
  const [s, set] = useState<Load<T>>(FRESH);
  const load = useCallback(async () => {
    try { const data = await fn(); set({ data, error: null }); } catch (e) { set((p) => ({ data: p.data, error: errText(e) })); }
  }, [fn]);
  return { ...s, load, set: (data: T) => set({ data, error: null }) };
}

export function NoraDesk() {
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const cards = useLoad(desk.cards);
  const today = useLoad(desk.today);
  const jobs = useLoad(desk.jobs);
  const memory = useLoad(desk.memory);
  const feedback = useLoad(desk.feedback);
  const [refreshing, setRefreshing] = useState(false);
  const all = useCallback(() => Promise.all([cards.load(), today.load(), jobs.load(), memory.load(), feedback.load()]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards.load, today.load, jobs.load, memory.load, feedback.load]);
  // on open and back; offers and today's lines again every minute while it's open
  useFocusEffect(useCallback(() => {
    void all();
    const id = setInterval(() => { void cards.load(); void today.load(); }, 60_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all]));

  const offers = (cards.data?.cards ?? []).filter(isOffer);
  const open = offers.filter((c) => !c.answered && c.state !== 'installed').length;
  const sub = !cards.data ? null : open ? `${open === 1 ? 'One offer' : `${open} offers`} waiting on you` : 'Nothing waiting on you';

  return (
    <LineScreen overlay={toast.node}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={[s.content, { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 16) + 48 }]}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={C.muted}
          onRefresh={() => { setRefreshing(true); void all().finally(() => setRefreshing(false)); }} />}>
        <LineTop title="Nora's desk" sub={sub} subColor={open ? NORA_TEXT : undefined} />
        <Offers cards={offers} state={cards} say={toast.say} reload={cards.load} />
        {/* his goals, which she plans his days from (route /goals) */}
        <GoalsCard />
        {/* feed minutes and her lock (route /nora/screen-time); only on a build with Screen Time */}
        <ScreenTimeCard />
        <DidToday state={today} />
        <Jobs state={jobs} say={toast.say} />
        <Memory state={memory} say={toast.say} />
        <Nudges state={feedback} say={toast.say} />
      </ScrollView>
    </LineScreen>
  );
}

type Say = (text: string, action?: { label: string; onPress: () => void } | null) => void;

function Loading({ rows = 2, h = 64 }: { rows?: number; h?: number }) {
  return <View style={s.gap8}>{Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={h} radius={20} />)}</View>;
}
function Trouble({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <Group pad>
      <Text style={t.subhead}>{text}</Text>
      <Press label="Try again" onPress={onRetry} wrap={s.start}><Text style={[t.label, { color: C.text }]}>Try again</Text></Press>
    </Group>
  );
}

// ── offers ───────────────────────────────────────────────────────────────────────────────────────────────────────
type Tap = { state: 'busy' | 'done'; label: string; error?: string };
function Offers({ cards, state, say, reload }: { cards: DeskCard[]; state: Load<unknown>; say: Say; reload: () => Promise<void> }) {
  const [taps, setTaps] = useState<Record<string, Tap>>({});
  const tap = async (c: DeskCard, b: CardButton) => {
    setTaps((m) => ({ ...m, [c.id]: { state: 'busy', label: b.label } }));
    try {
      await desk.tap(c, b);
      setTaps((m) => ({ ...m, [c.id]: { state: 'done', label: b.label } }));
      say(`Sent to Nora: ${b.label}`);
      void reload();
    } catch (e) {
      setTaps((m) => ({ ...m, [c.id]: { state: 'busy', label: b.label, error: errText(e) } }));
      setTimeout(() => setTaps((m) => { const n = { ...m }; delete n[c.id]; return n; }), 4000);
    }
  };
  // open ones first, newest first; answered ones after
  const sorted = [...cards].sort((a, b) => Number(!!(a.answered || taps[a.id]?.state === 'done')) - Number(!!(b.answered || taps[b.id]?.state === 'done')) || b.at.localeCompare(a.at));
  return (
    <Block title="Offers" sub="Things she can do for you. Nothing happens until you tap.">
      {!state.data && !state.error ? <Loading rows={2} h={150} />
        : !state.data ? <Trouble text={state.error ?? ''} onRetry={() => void reload()} />
          : !cards.length ? (
            <Empty title="No offers right now" body="When Nora spots something she can do for you, a missed slot, a stuck goal, a deadline, it shows here first." />
          ) : sorted.map((c) => <OfferCard key={c.id} c={c} tap={taps[c.id]} onTap={(b) => void tap(c, b)} />)}
    </Block>
  );
}

function OfferCard({ c, tap, onTap }: { c: DeskCard; tap?: Tap; onTap: (b: CardButton) => void }) {
  const answer = tap?.state === 'done' ? tap.label : c.answered?.label ?? (c.state === 'installed' ? 'Do it' : null);
  const busy = tap?.state === 'busy' && !tap.error;
  const buttons = buttonsOf(c);
  // an idea card: what she noticed is the headline, what she offers under it; any other card: its title and body
  const head = c.noticed && c.offer ? c.noticed : c.title;
  const body = c.noticed && c.offer ? c.offer : c.body;
  return (
    <Animated.View layout={LinearTransition.duration(200)} style={[s.card, !answer && s.cardOpen]}>
      <View style={s.row}>
        <NGlyph name="sparkle" size={14} color={answer ? C.faint : NORA} />
        <Text style={[t.footnote, s.flex, { color: answer ? C.faint : NORA_TEXT }]} numberOfLines={1}>{cardTypeName(c)}</Text>
        {c.at ? <Text style={[t.footnote, t.num]}>{when(c.at)}</Text> : null}
      </View>
      <Text style={[t.callout, answer && { color: C.textSoft }]}>{head}</Text>
      {body ? <Text style={t.subhead} numberOfLines={answer ? 2 : 6}>{body}</Text> : null}
      {answer ? (
        <Animated.View entering={FadeIn.duration(160)} style={s.row}>
          <Glyph sf="checkmark.circle.fill" d="M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM8 12.5l2.5 2.5L16 9.5" size={16} color={C.muted} />
          <Text style={t.small}>{`You said: ${answer}`}{c.answered?.at ? ` · ${when(c.answered.at)}` : ''}</Text>
        </Animated.View>
      ) : buttons.length ? (
        <View style={s.buttons}>
          {buttons.map((b, i) => (
            <Button key={b.id} small label={b.label} kind={i === 0 ? 'accent' : 'quiet'} color={NORA}
              busy={busy && tap?.label === b.label} disabled={busy} onPress={() => onTap(b)} />
          ))}
        </View>
      ) : null}
      {tap?.error ? <Text style={[t.caption, { color: C.danger }]}>{tap.error}</Text> : null}
    </Animated.View>
  );
}

// ── today ────────────────────────────────────────────────────────────────────────────────────────────────────────
const LINE_GLYPH: Record<string, 'phone' | 'chat' | 'sparkle'> = { call: 'phone', message: 'chat', offer: 'sparkle' };
function DidToday({ state }: { state: Load<{ lines: DayLine[] }> & { load: () => Promise<void> } }) {
  const [all, setAll] = useState(false);
  const lines = [...(state.data?.lines ?? [])].reverse(); // newest first
  const shown = all ? lines : lines.slice(0, 6);
  return (
    <Block title="What Nora did today" action={lines.length > 6 ? (all ? 'Show less' : `All ${lines.length}`) : undefined} onAction={() => setAll((v) => !v)}>
      {!state.data && !state.error ? <Loading rows={1} h={160} />
        : !state.data ? <Trouble text={state.error ?? ''} onRetry={() => void state.load()} />
          : !lines.length ? <Group pad><Text style={t.subhead}>Nothing yet today.</Text><Text style={t.footnote}>Her calls, messages and briefs show here as she does them.</Text></Group>
            : (
              <Group inset={52}>
                {shown.map((l, i) => (
                  <View key={`${l.at}-${i}`} style={s.line}>
                    <Text style={[t.footnote, t.num, s.time]}>{l.time}</Text>
                    <View style={s.lineIcon}><NGlyph name={LINE_GLYPH[l.kind] ?? 'sparkle'} size={13} color={C.muted} /></View>
                    <Text style={[t.subhead, s.flex]} numberOfLines={all ? undefined : 2}>{l.text}</Text>
                  </View>
                ))}
              </Group>
            )}
    </Block>
  );
}

// ── jobs ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function Jobs({ state, say }: { state: Load<{ jobs: DeskJob[] }> & { load: () => Promise<void> }; say: Say }) {
  const [open, setOpen] = useState<string | null>(null);
  const [arm, setArm] = useState<string | null>(null); // "Run now" waits for a second tap
  const [busy, setBusy] = useState<string | null>(null);
  const [old, setOld] = useState(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (armTimer.current) clearTimeout(armTimer.current); }, []);
  const jobs = state.data?.jobs ?? [];
  const live = jobs.filter((j) => j.state === 'active' || j.state === 'paused' || j.enabled);
  const done = jobs.filter((j) => !live.includes(j));
  const act = async (j: DeskJob, op: 'pause' | 'resume' | 'run') => {
    if (op === 'run' && arm !== j.id) {
      setArm(j.id);
      if (armTimer.current) clearTimeout(armTimer.current);
      armTimer.current = setTimeout(() => setArm(null), 4000);
      return;
    }
    setArm(null); setBusy(`${j.id}:${op}`);
    try {
      await desk.job(j.id, op);
      say(op === 'run' ? `${jobName(j)} runs within a minute` : op === 'pause' ? `${jobName(j)} paused` : `${jobName(j)} back on`);
      await state.load();
    } catch (e) { say(errText(e)); } finally { setBusy(null); }
  };
  const row = (j: DeskJob) => {
    const paused = j.state === 'paused' || !j.enabled;
    const failed = j.lastResult && j.lastResult !== 'ok';
    const sub = [paused ? 'Paused' : j.nextRun ? `Next ${when(j.nextRun)}` : null,
      j.lastRun ? `last ran ${when(j.lastRun)}${j.lastResult ? (failed ? ', failed' : ', fine') : ''}` : 'hasn’t run yet'].filter(Boolean).join(' · ');
    return (
      <View key={j.id}>
        <Item title={jobName(j)} sub={sub} onPress={() => setOpen((v) => (v === j.id ? null : j.id))} label={`${jobName(j)}. ${sub}`}
          titleStyle={paused ? { color: C.muted } : undefined}
          left={<View style={[s.dot, { backgroundColor: paused ? C.faint : failed ? C.danger : '#30D158' }]} />}
          right={<Glyph sf={open === j.id ? 'chevron.up' : 'chevron.down'} d={open === j.id ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} size={14} color={C.faint} />} />
        {open === j.id ? (
          <Animated.View entering={FadeIn.duration(140)} style={s.jobActs}>
            <Button small kind={arm === j.id ? 'accent' : 'quiet'} color={NORA} label={arm === j.id ? 'Tap again to run' : 'Run now'}
              busy={busy === `${j.id}:run`} disabled={!!busy} onPress={() => void act(j, 'run')} />
            {paused
              ? <Button small kind="quiet" label="Turn back on" busy={busy === `${j.id}:resume`} disabled={!!busy} onPress={() => void act(j, 'resume')} />
              : <Button small kind="quiet" label="Pause" busy={busy === `${j.id}:pause`} disabled={!!busy} onPress={() => void act(j, 'pause')} />}
          </Animated.View>
        ) : null}
      </View>
    );
  };
  return (
    <Block title="Her jobs" sub="What she does on a schedule. Tap one to pause it or run it now.">
      {!state.data && !state.error ? <Loading rows={3} h={52} />
        : !state.data ? <Trouble text={state.error ?? ''} onRetry={() => void state.load()} />
          : !jobs.length ? <Group pad><Text style={t.subhead}>No scheduled jobs.</Text></Group>
            : (
              <>
                <Group inset={36}>{live.map(row)}</Group>
                {done.length ? (
                  <>
                    <Press label={old ? 'Hide finished jobs' : `Show ${done.length} finished`} onPress={() => setOld((v) => !v)} wrap={s.start} feel="tick">
                      <Text style={[t.label, s.more]}>{old ? 'Hide finished' : `${done.length} finished`}</Text>
                    </Press>
                    {old ? <Group inset={36}>{done.map(row)}</Group> : null}
                  </>
                ) : null}
              </>
            )}
    </Block>
  );
}
const jobName = (j: DeskJob) => (j.name ?? j.id).replace(/^Nora\s+/i, '').replace(/^./, (c) => c.toUpperCase());

// ── memory ───────────────────────────────────────────────────────────────────────────────────────────────────────
function Memory({ state, say }: { state: Load<{ entries: MemoryEntry[] }> & { load: () => Promise<void> }; say: Say }) {
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [arm, setArm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState<Record<string, boolean>>({});
  const entries = state.data?.entries ?? [];
  const key = (e: MemoryEntry) => `${e.file}:${e.index}`;
  const save = async (e: MemoryEntry) => {
    const text = draft.trim();
    if (!text) return;
    setBusy(true);
    try { await desk.editMemory(e, text); setEditing(null); say('Saved. Nora uses it from her next message.'); await state.load(); }
    catch (err) { say(errText(err)); } finally { setBusy(false); }
  };
  const forget = async (e: MemoryEntry) => {
    if (arm !== key(e)) { setArm(key(e)); setTimeout(() => setArm((v) => (v === key(e) ? null : v)), 4000); return; }
    setBusy(true);
    try { await desk.forget(e); setOpen(null); setArm(null); say('Forgotten'); await state.load(); }
    catch (err) { say(errText(err)); } finally { setBusy(false); }
  };
  const group = (file: 'user' | 'memory', title: string, sub: string) => {
    const list = entries.filter((e) => e.file === file);
    if (!list.length) return null;
    const shown = all[file] ? list : list.slice(0, 5);
    return (
      <Block key={file} title={title} sub={sub} action={list.length > 5 ? (all[file] ? 'Show less' : `All ${list.length}`) : undefined}
        onAction={() => setAll((m) => ({ ...m, [file]: !m[file] }))}>
        <Group>
          {shown.map((e) => {
            const k = key(e);
            if (editing === k) {
              return (
                <View key={k} style={s.edit}>
                  <TextInput value={draft} onChangeText={setDraft} multiline autoFocus maxLength={4000} accessibilityLabel="What Nora remembers"
                    placeholderTextColor={C.faint} selectionColor={NORA} keyboardAppearance="dark" style={s.input} />
                  <View style={s.buttons}>
                    <Button small label="Save" kind="accent" color={NORA} busy={busy} disabled={!draft.trim()} onPress={() => void save(e)} />
                    <Button small label="Cancel" kind="quiet" disabled={busy} onPress={() => setEditing(null)} />
                  </View>
                </View>
              );
            }
            return (
              <View key={k}>
                <Item title={e.text} lines={open === k ? 20 : 3} onPress={() => { setOpen((v) => (v === k ? null : k)); setArm(null); }}
                  titleStyle={s.memText} label={e.text} />
                {open === k ? (
                  <Animated.View entering={FadeIn.duration(140)} style={s.jobActs}>
                    <Button small kind="quiet" label="Edit" disabled={busy} onPress={() => { setDraft(e.text); setEditing(k); }} />
                    <Button small kind={arm === k ? 'danger' : 'quiet'} label={arm === k ? 'Tap again to forget' : 'Forget'} busy={busy && arm === k}
                      disabled={busy} onPress={() => void forget(e)} />
                  </Animated.View>
                ) : null}
              </View>
            );
          })}
        </Group>
      </Block>
    );
  };
  if (!state.data && !state.error) return <Block title="What she remembers"><Loading rows={3} h={52} /></Block>;
  if (!state.data) return <Block title="What she remembers"><Trouble text={state.error ?? ''} onRetry={() => void state.load()} /></Block>;
  if (!entries.length) return <Block title="What she remembers"><Group pad><Text style={t.subhead}>She hasn’t saved anything yet.</Text></Group></Block>;
  return (
    <>
      {group('user', 'What she knows about you', 'Tap one to change it or make her forget it.')}
      {group('memory', 'Her notes', 'Rules and facts she keeps for herself.')}
    </>
  );
}

// ── nudges ───────────────────────────────────────────────────────────────────────────────────────────────────────
const DAYS = [1, 3, 7];
function Nudges({ state, say }: { state: Load<Feedback> & { set: (f: Feedback) => void; load: () => Promise<void> }; say: Say }) {
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const types = Object.entries(state.data?.types ?? {}).sort((a, b) => nudgeName(a[0]).localeCompare(nudgeName(b[0])));
  const change = async (type: string, op: 'mute' | 'unmute' | 'boost' | 'ease', days?: number) => {
    setBusy(type);
    try {
      const until = days ? daysFromNow(days) : undefined;
      const f = await desk.nudge(type, op, until);
      if (f?.types) state.set({ types: f.types });
      say(op === 'mute' ? `${nudgeName(type)}: off for ${days === 1 ? 'a day' : `${days} days`}` : op === 'unmute' ? `${nudgeName(type)}: back on`
        : `${nudgeName(type)}: ${howOften(f?.types?.[type] ?? null).toLowerCase()}`);
    } catch (e) { say(errText(e)); } finally { setBusy(null); }
  };
  return (
    <Block title="How often she nudges you" sub="Fewer or more of each kind, or a break for a few days.">
      {!state.data && !state.error ? <Loading rows={3} h={52} />
        : !state.data ? <Trouble text={state.error ?? ''} onRetry={() => void state.load()} />
          : (
            <Group>
              {types.map(([type, r]) => {
                const muted = isMuted(r);
                return (
                  <View key={type}>
                    <Item title={nudgeName(type)} sub={muted ? `Off until ${when(r.muted_until!)}` : howOften(r)}
                      onPress={() => setOpen((v) => (v === type ? null : type))}
                      right={<Level w={muted ? 0 : r.weight} />} />
                    {open === type ? (
                      <Animated.View entering={FadeIn.duration(140)} style={s.nudgeActs}>
                        <View style={s.buttons}>
                          <Button small kind="quiet" label="Less often" disabled={!!busy || r.weight <= 0} onPress={() => void change(type, 'ease')} />
                          <Button small kind="quiet" label="More often" disabled={!!busy || r.weight >= 2} onPress={() => void change(type, 'boost')} />
                        </View>
                        {muted ? (
                          <Button small kind="soft" color={NORA} label="Turn back on" busy={busy === type} onPress={() => void change(type, 'unmute')} />
                        ) : (
                          <View style={s.row}>
                            <Text style={t.footnote}>Pause for</Text>
                            {DAYS.map((d) => <Chip key={d} label={d === 1 ? '1 day' : `${d} days`} onPress={busy ? undefined : () => void change(type, 'mute', d)} />)}
                          </View>
                        )}
                      </Animated.View>
                    ) : null}
                  </View>
                );
              })}
            </Group>
          )}
    </Block>
  );
}
const daysFromNow = (days: number) => new Date(Date.now() + days * 864e5).toISOString();
const isMuted = (r: NudgeRow) => !!r.muted_until && Date.parse(r.muted_until) > Date.now();
function howOften(r: NudgeRow | null) {
  const w = r?.weight ?? 1;
  return w <= 0 ? 'Off' : w < 1 ? 'Less often' : w === 1 ? 'Normal' : w < 2 ? 'More often' : 'Most often';
}
/** Four little bars: how often, at a glance. */
function Level({ w }: { w: number }) {
  const n = Math.round(w * 2); // 0..4
  return (
    <View style={s.level} accessibilityElementsHidden>
      {[1, 2, 3, 4].map((i) => <View key={i} style={[s.bar, { height: 4 + i * 3, backgroundColor: i <= n ? NORA : SURF.raised }]} />)}
    </View>
  );
}

// ── time words ───────────────────────────────────────────────────────────────────────────────────────────────────
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "21:29" today, "Tomorrow 09:00", "Yesterday 21:30", "3 Dec 09:00" (IST, like the PC). Takes the ISO time at the
 *  start of Hermes's "2026-11-30T21:00:51+05:30  ok". */
export function when(s: string) {
  const m = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?/.exec(s);
  const ms = m ? Date.parse(m[0].replace(' ', 'T')) : NaN;
  if (!Number.isFinite(ms)) return s.slice(0, 24);
  const ist = (x: number) => new Date(x + 5.5 * 3600_000).toISOString();
  const d = ist(ms), today = ist(Date.now()).slice(0, 10);
  const hm = d.slice(11, 16), day = d.slice(0, 10);
  if (day === today) return hm;
  if (day === ist(Date.now() + 864e5).slice(0, 10)) return `Tomorrow ${hm}`;
  if (day === ist(Date.now() - 864e5).slice(0, 10)) return `Yesterday ${hm}`;
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${hm}`;
}

const s = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 28 },
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  gap8: { gap: 8 },
  start: { alignSelf: 'flex-start' },
  card: { borderRadius: 22, borderCurve: 'continuous', padding: 16, gap: 10, backgroundColor: SURF.group, borderWidth: 1, borderColor: 'transparent' },
  cardOpen: { backgroundColor: tint(NORA, 0.08), borderColor: tint(NORA, 0.24) },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingHorizontal: 16, paddingVertical: 11 },
  time: { width: 40, paddingTop: 2, color: C.faint },
  lineIcon: { width: 14, paddingTop: 4, alignItems: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  jobActs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingBottom: 14 },
  nudgeActs: { gap: 10, paddingHorizontal: 16, paddingBottom: 14 },
  more: { paddingVertical: 8, paddingHorizontal: 4, color: C.textSoft },
  memText: { fontFamily: F.regular, color: C.textSoft },
  edit: { padding: 12, gap: 10 },
  input: {
    minHeight: 96, borderRadius: 14, padding: 12, backgroundColor: SURF.card, color: C.text,
    fontFamily: F.regular, fontSize: 15, lineHeight: 21, textAlignVertical: 'top',
  },
  level: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 18 },
  bar: { width: 4, borderRadius: 2 },
});
