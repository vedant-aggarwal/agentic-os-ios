import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Block, Button, Glyph, Group, Item, Metric, Metrics, SURF, t, tint } from '@/aspects/kit';
import { errText, LineScreen, LineTop, NORA, NORA_TEXT, useNow, useToast } from '@/line/parts';
import { onScreenTime, screenTime, screenTimeAvailable, ST_GROUPS, syncScreenTime, told, type STGroup, type STGroupId, type STList, type STRulesResult, type STStatus } from '@/lib/screenTime';
import { Chevron } from '@/today2/parts';
import { C, F } from '@/theme';

// Screen Time (route /nora/screen-time, from the card on Nora's desk and agenticos://nora/screentime): allow it, pick
// three groups (feeds, games, other distractions; nothing is picked for him), today's minutes on each, Nora's lock
// (she picks which groups) with the hard "Unlock now" behind a wait that grows with each use today, today's work
// blocks and when the phone last synced with the PC. Native: modules/screen-time.

const WAIT_S = 30; // an older native build without unlockWait
const BUILT_IN: Record<string, { title: string; empty: string }> = {
  feeds: { title: 'Feeds', empty: 'Instagram, YouTube, Snapchat, X: the apps you scroll.' },
  games: { title: 'Games', empty: 'Any games on the phone.' },
  other: { title: 'Other distractions', empty: 'Anything else you lose time on. Leave out work and chat apps.' },
};
const NONE: STGroup = { apps: 0, categories: 0, domains: 0, minutes: 0, lastUsageAt: 0, tracking: false };

/** Every list in order (an older native build has only the three built-in ones). */
function listsOf(st: STStatus): STList[] {
  return st.lists?.length ? st.lists : ST_GROUPS.map((id) => ({ id, name: BUILT_IN[id].title, builtIn: true }));
}
const titleOf = (st: STStatus, id: string) => (BUILT_IN[id]?.title ?? listsOf(st).find((l) => l.id === id)?.name ?? id);

/** Each list's picks and minutes (an older native build reports only the feeds, in the top-level fields). */
function groupsOf(st: STStatus): Record<STGroupId, STGroup> {
  const out: Record<STGroupId, STGroup> = {};
  for (const l of listsOf(st)) out[l.id] = st.groups?.[l.id] ?? NONE;
  if (!st.groups) out.feeds = { apps: st.apps, categories: st.categories, domains: st.domains, minutes: st.minutes, lastUsageAt: st.lastUsageAt, tracking: st.tracking };
  return out;
}
const count = (g: STGroup) => g.apps + g.categories + g.domains;

export function ScreenTimePage() {
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [st, setSt] = useState<STStatus | null>(() => screenTime.status());
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const now = useNow(1000);

  const read = useCallback(() => setSt(screenTime.status()), []);
  useEffect(() => onScreenTime(setSt), []);
  useFocusEffect(useCallback(() => {
    read();
    void syncScreenTime(true).then((s) => s && setSt(s));
    const id = setInterval(read, 10_000);
    return () => clearInterval(id);
  }, [read]));

  const run = async (key: string, f: () => Promise<STStatus | { error?: string }>, ok?: string) => {
    setBusy(key);
    try {
      const r = await f();
      if ('authorization' in r) told(r as STStatus);
      read();
      if (r.error) toast.say(r.error); else if (ok) toast.say(ok);
    } catch (e) { toast.say(errText(e)); } finally { setBusy(null); }
  };

  if (!screenTimeAvailable() || !st) {
    return (
      <LineScreen>
        <View style={[s.content, { paddingTop: insets.top + 8 }]}>
          <LineTop title="Screen Time" />
          <Group pad><Text style={t.subhead}>Screen Time needs the new iPhone build. It isn&apos;t in this one.</Text></Group>
        </View>
      </LineScreen>
    );
  }

  const authorized = st.authorization === 'approved';
  const groups = groupsOf(st);
  const lists = listsOf(st);
  const picked = lists.reduce((n, l) => n + count(groups[l.id]), 0);
  const locked = !!st.lock && st.lock.until * 1000 > now;
  const addList = () => Alert.prompt('New list', 'Name it after the app, like Reddit or Chrome. Nora locks it by this name.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Next', onPress: (name?: string) => {
      if (!name?.trim()) return;
      void run('add', async () => {
        const r = await screenTime.addList(name.trim());
        if (r.error || !r.id) return r;
        return screenTime.pick(r.id).then(() => screenTime.status() ?? r);
      }, `${name.trim()} added`);
    } },
  ], 'plain-text');
  const sub = !authorized ? 'Not allowed yet' : !picked ? 'Nothing picked yet' : locked ? 'Locked by Nora' : `${groups.feeds.minutes} min on feeds today`;

  return (
    <LineScreen overlay={toast.node}>
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={[s.content, { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 16) + 48 }]}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={C.muted}
          onRefresh={() => { setRefreshing(true); void syncScreenTime(true).then((r) => { if (r) setSt(r); }).finally(() => setRefreshing(false)); }} />}>
        <LineTop title="Screen Time" sub={sub} subColor={locked ? NORA_TEXT : undefined} />

        {!st.extensions ? (
          <Group pad tone={C.muted}>
            <Text style={t.subhead}>This build can&apos;t track or lock yet.</Text>
            <Text style={t.footnote}>Apple still has to approve Screen Time (Family Controls) for TestFlight builds. The development build has it.</Text>
          </Group>
        ) : null}

        {!authorized ? (
          <Block title="Allow Screen Time" sub="Nora sees how long you spend on the apps you pick, and can lock them during work blocks. iOS asks once; nothing leaves the phone but the minutes.">
            <Group pad>
              {st.authorization === 'denied' ? (
                <Text style={t.subhead}>It was turned off. Allow it again here, or in Settings › Screen Time › Apps with Screen Time Access.</Text>
              ) : null}
              <Button label="Allow Screen Time" kind="accent" color={NORA} busy={busy === 'auth'} disabled={!!busy}
                onPress={() => void run('auth', screenTime.authorize, 'Screen Time allowed')} />
            </Group>
          </Block>
        ) : null}

        {authorized ? (
          <Block title="What Nora watches" sub="Each list is counted on its own, so Nora sees where you go when one is locked, and locks only the lists she or you name (“sirf Reddit band karo”). Apple never tells her app names; a list's name is yours.">
            <Group>
              {lists.map((l) => {
                const g = groups[l.id] ?? NONE;
                const n = count(g);
                const own = !l.builtIn;
                return (
                  <Item key={l.id} title={titleOf(st, l.id)}
                    sub={n ? `${pickedLine(g)} · ${g.tracking ? 'counting' : 'not counting yet'}` : BUILT_IN[l.id]?.empty ?? 'Pick the app for this list.'}
                    action={<View style={s.row}>
                      <Button small kind={n || l.id !== 'feeds' ? 'quiet' : 'accent'} color={NORA} label={n ? 'Change' : 'Pick'}
                        busy={busy === `pick-${l.id}`} disabled={!!busy}
                        onPress={() => void run(`pick-${l.id}`, async () => {
                          const r = await screenTime.pick(l.id);
                          // a whole category (Social, Entertainment) also locks WhatsApp, Messages, Spotify... (2026-12-02)
                          if (r.changed && r.categories && l.id !== 'games') {
                            Alert.alert('You picked a whole category', 'A category locks every app in it: Social has WhatsApp, Messages and FaceTime; Entertainment has Spotify and Netflix. Tap Change and tick single apps instead.');
                          }
                          return r;
                        })} />
                      {own ? <Button small kind="quiet" label="Remove" disabled={!!busy}
                        onPress={() => Alert.alert(`Remove ${l.name}?`, 'Nora stops counting and locking it.', [
                          { text: 'Keep', style: 'cancel' },
                          { text: 'Remove', style: 'destructive', onPress: () => void run(`rm-${l.id}`, () => screenTime.removeList(l.id), `${l.name} removed`) },
                        ])} /> : null}
                    </View>} />
                );
              })}
            </Group>
            {st.lists && lists.filter((l) => !l.builtIn).length < (st.maxLists ?? 5) ? (
              <Button kind="quiet" label="Add a list (one app, like Reddit)" busy={busy === 'add'} disabled={!!busy} onPress={addList} />
            ) : null}
          </Block>
        ) : null}

        {authorized && st.rules ? <RulesBlock st={st} busy={busy} run={run} /> : null}

        {authorized && st.rules ? (
          <Block title="Slips" sub="Private. No streaks, no score. Nora looks at what led there, not at you.">
            <Group pad>
              <Button kind="quiet" label="Log a slip" busy={busy === 'slip'} disabled={!!busy}
                onPress={() => Alert.prompt('Log a slip', 'What led there? A word or two is enough (bored, reels, Reddit). You can leave it empty.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Log it', onPress: (note?: string) => void run('slip', () => screenTime.logSlip(note?.trim() || undefined), 'Logged. Drink some water and step out for a minute.') },
                ], 'plain-text')} />
            </Group>
          </Block>
        ) : null}

        {authorized && picked ? (
          <Block title="Today">
            <Group pad>
              <Metrics>
                {lists.filter((l) => count(groups[l.id])).map((l) => (
                  <Metric key={l.id} size="l" value={String(groups[l.id].minutes)} unit="min" label={titleOf(st, l.id).toLowerCase()}
                    color={locked && (st.lock?.groups ?? ['feeds']).includes(l.id) ? NORA : undefined} />
                ))}
              </Metrics>
              <Text style={t.footnote}>Counted by iOS in steps (5 min; games 10, other 15), up to 4 hours a day each.</Text>
            </Group>
          </Block>
        ) : null}

        {authorized && picked ? <LockBlock st={st} now={now} busy={busy} run={run} /> : null}

        {authorized && st.blocks.length ? (
          <Block title="Work blocks today" sub="Inside a block, the feeds lock once you pass its limit, even with the app closed.">
            <Group>
              {st.blocks.map((b) => (
                <Item key={b.id} title={b.label} sub={`${hm(b.start)}–${hm(b.end)} · ${b.limit ? `feeds up to ${b.limit} min` : 'no feeds'}`} />
              ))}
            </Group>
          </Block>
        ) : null}

        {authorized ? (
          <Block title="Sync with your PC">
            <Group pad>
              <Text style={t.subhead}>{st.lastSync ? `Last synced ${ago(st.lastSync, now)}` : 'Not synced yet'}{st.queued ? ` · ${st.queued} waiting to send` : ''}</Text>
              {st.lastSyncError ? <Text style={[t.footnote, { color: C.danger }]}>{st.lastSyncError}</Text> : null}
              <Text style={t.footnote}>{netLine(st)}</Text>
              <View style={s.row}>
                <Button small kind="quiet" label="Sync now" busy={busy === 'sync'} disabled={!!busy}
                  onPress={() => void run('sync', screenTime.sync, 'Synced')} />
                {picked ? <Button small kind="quiet" label="Stop tracking" disabled={!!busy}
                  onPress={() => void run('stop', screenTime.stop, 'Tracking stopped')} /> : null}
              </View>
            </Group>
          </Block>
        ) : null}
      </ScrollView>
    </LineScreen>
  );
}

type Run = (key: string, f: () => Promise<STStatus>, ok?: string) => Promise<void>;

/** His standing rules: each list all day or at night, the night hours, the adult filter. Tighter ones apply at once;
 *  looser ones go to Nora as an ask (the server decides which is which). */
function RulesBlock({ st, busy, run }: { st: STStatus; busy: string | null; run: Run }) {
  const r = st.rules!;
  const groups = groupsOf(st);
  const send = (key: string, body: Parameters<typeof screenTime.setRules>[0]) => void run(key, async () => {
    const res: STRulesResult = await screenTime.setRules(body);
    if (res.asked) return { ...res, error: `Asked Nora (${(res.gives_up ?? []).join('; ')}). Her yes applies it here.` };
    return res;
  }, 'Rule on');
  const flip = (xs: string[], id: string) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]);
  return (
    <Block title="Your rules" sub={`Always on, even with the app closed. Turning a rule on works at once; turning one off asks Nora. Night: ${r.nightStart}–${r.nightEnd}.`}>
      <Group>
        <Item title="Adult websites" sub={r.filter ? 'Blocked in every browser, all day.' : 'Not blocked.'}
          action={<Button small kind={r.filter ? 'accent' : 'quiet'} color={NORA} label={r.filter ? 'On' : 'Off'} disabled={!!busy}
            busy={busy === 'filter'} onPress={() => send('filter', { adult_filter: !r.filter })} />} />
        {listsOf(st).map((l) => {
          const on = r.always.includes(l.id), night = r.night.includes(l.id);
          return (
            <Item key={l.id} title={titleOf(st, l.id)}
              sub={!count(groups[l.id] ?? NONE) ? 'Pick its apps first.' : on ? 'Locked all day.' : night ? `Locked ${r.nightStart}–${r.nightEnd}.` : 'No rule.'}
              action={<View style={s.row}>
                <Button small kind={on ? 'accent' : 'quiet'} color={NORA} label="All day" disabled={!!busy} busy={busy === `a-${l.id}`}
                  onPress={() => send(`a-${l.id}`, { always: flip(r.always, l.id) })} />
                <Button small kind={night ? 'accent' : 'quiet'} color={NORA} label="Night" disabled={!!busy} busy={busy === `n-${l.id}`}
                  onPress={() => send(`n-${l.id}`, { night: { groups: flip(r.night, l.id) } })} />
              </View>} />
          );
        })}
      </Group>
      <Text style={t.footnote}>{`At night${r.denyDelete ? ', apps can\u2019t be deleted' : ''}${r.denyInstall ? ', nothing new installs' : ''}, and only Nora unlocks.${st.nightNow ? ' Night lock is on now.' : ''}`}</Text>
    </Block>
  );
}

/** The lock: why and until when, his ask to Nora, and "Unlock now", which unlocks only after a 30-second wait. */
function LockBlock({ st, now, busy, run }: { st: STStatus; now: number; busy: string | null; run: Run }) {
  // the wait belongs to the lock it started on: a new lock starts it again
  const [wait, setWait] = useState<{ from: number; lockAt: number } | null>(null);
  const l = st.lock;
  const locked = !!l && l.until * 1000 > now;
  const waitFrom = wait && l && wait.lockAt === l.at ? wait.from : null;
  const setWaitFrom = (from: number | null) => setWait(from && l ? { from, lockAt: l.at } : null);
  const waitS = st.unlockWait ?? WAIT_S;
  const left = waitFrom ? Math.max(0, waitS - Math.floor((now - waitFrom) / 1000)) : waitS;
  const asked = locked && st.unlockAskedAt > (l?.at ?? 0);

  if (!locked || !l) {
    const mine = st.overrideUntil * 1000 > now, hers = st.unlockUntil * 1000 > now;
    return (
      <Block title="Lock">
        <Group pad>
          <Text style={t.subhead}>Not locked.</Text>
          {mine ? <Text style={t.footnote}>{`You unlocked it until ${hm(st.overrideUntil)}. If the lock still runs then, it comes back.`}</Text> : null}
          {hers ? <Text style={t.footnote}>{`Nora unlocked it until ${hm(st.unlockUntil)}.`}</Text> : null}
          {!mine && !hers ? <Text style={t.footnote}>When Nora&apos;s focus guard trips during a work block, these apps get Apple&apos;s lock screen. Its button asks her to unlock.</Text> : null}
        </Group>
      </Block>
    );
  }
  return (
    <Block title="Lock">
      <Group pad tone={NORA}>
        <View style={s.row}>
          <Glyph sf="lock.fill" d="M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z" size={16} color={NORA} />
          <Text style={[t.callout, s.flex]}>Nora ne lock kiya</Text>
        </View>
        <Text style={t.subhead}>{l.reason}</Text>
        <Text style={t.footnote}>{`${lockedGroups(st, l.groups)} until ${hm(l.until)}${l.source === 'block' ? ' (end of the block)' : ''}`}</Text>
        {asked ? <Text style={[t.footnote, { color: NORA_TEXT }]}>{`You asked Nora at ${hm(st.unlockAskedAt)}. Her answer unlocks it here.`}</Text> : null}
        {st.nightNow ? (
          <Text style={t.footnote}>At night only Nora unlocks. Tap &quot;Nora se poocho&quot; on the locked app.</Text>
        ) : waitFrom === null ? (
          <View style={{ gap: 6 }}>
            <Button kind="quiet" label={`Unlock now (wait ${waitLabel(waitS)})`} disabled={!!busy} onPress={() => setWaitFrom(Date.now())} />
            <Text style={t.footnote}>{`Opens ${st.unlockWindow ?? 10} min, then the lock comes back. Each use today makes the next wait longer${st.unlockCount ? ` (used ${st.unlockCount}× today)` : ''}. Nora hears about it.`}</Text>
          </View>
        ) : left > 0 ? (
          <View style={s.row}>
            <Text style={[t.subhead, s.flex, t.num]}>{`Unlock in ${left >= 60 ? `${Math.floor(left / 60)}:${pad(left % 60)}` : `${left} s`}`}</Text>
            <Button small kind="quiet" label="Cancel" onPress={() => setWaitFrom(null)} />
          </View>
        ) : (
          <View style={s.row}>
            <Button kind="danger" label="Unlock now" busy={busy === 'unlock'} disabled={!!busy}
              onPress={() => void run('unlock', screenTime.unlockNow, `Unlocked for ${st.unlockWindow ?? 10} min. Nora hears that you did.`)} />
            <Button small kind="quiet" label="Keep it locked" onPress={() => setWaitFrom(null)} />
          </View>
        )}
      </Group>
    </Block>
  );
}

/** The card on Nora's desk: today's feed minutes and the lock, or the way to set it up. */
export function ScreenTimeCard() {
  const [st, setSt] = useState<STStatus | null>(() => screenTime.status());
  const now = useNow(30_000);
  useEffect(() => onScreenTime(setSt), []);
  useFocusEffect(useCallback(() => { setSt(screenTime.status()); }, []));
  if (!screenTimeAvailable() || !st) return null;
  const groups = groupsOf(st);
  const lists = listsOf(st);
  const picked = lists.reduce((n, l) => n + count(groups[l.id]), 0);
  const locked = !!st.lock && st.lock.until * 1000 > now;
  const extra = lists.filter((l) => l.id !== 'feeds' && groups[l.id].minutes).map((l) => `${groups[l.id].minutes} ${titleOf(st, l.id).toLowerCase()}`);
  const line = st.authorization !== 'approved' || !picked
    ? 'Let Nora see your feed minutes and lock them in work blocks.'
    : `${groups.feeds.minutes} min on feeds today${extra.length ? ` · ${extra.join(' · ')}` : ''}${locked ? ' · Locked' : ''}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Screen Time. ${line}`} accessibilityHint="Opens Screen Time"
      onPress={() => router.push('/nora/screen-time' as Href)} style={({ pressed }) => [s.card, pressed && { backgroundColor: SURF.pressed }]}>
      <View style={[s.mark, { backgroundColor: tint(NORA, 0.14) }]}>
        <Glyph sf="hourglass" d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9" size={18} color={NORA} />
      </View>
      <View style={s.flex}>
        <Text style={s.title}>Screen Time</Text>
        <Text numberOfLines={2} style={[t.small, locked ? { color: NORA_TEXT } : null]}>{line}</Text>
      </View>
      <Chevron />
    </Pressable>
  );
}

function lockedGroups(st: STStatus, gs?: STGroupId[]) {
  const names = (gs?.length ? gs : ['feeds']).map((g) => titleOf(st, g));
  return names.join(' + ');
}

function waitLabel(sec: number) {
  return sec >= 60 ? `${Math.round(sec / 60)} min` : `${sec} s`;
}

function pickedLine(st: { apps: number; categories: number; domains: number }) {
  const parts = [st.apps ? `${st.apps} ${st.apps === 1 ? 'app' : 'apps'}` : null,
    st.categories ? `${st.categories} ${st.categories === 1 ? 'category' : 'categories'}` : null,
    st.domains ? `${st.domains} ${st.domains === 1 ? 'website' : 'websites'}` : null];
  return parts.filter(Boolean).join(', ');
}

function netLine(st: STStatus) {
  const { ok, fail, lastStatus, lastAt } = st.net;
  if (!ok && !fail) return 'The lock screen and the tracker haven’t sent anything themselves yet.';
  return `The tracker and lock screen sent ${ok} ${ok === 1 ? 'time' : 'times'} straight to your PC, ${fail} didn’t get through`
    + (lastAt ? ` (last ${hm(lastAt)}, ${lastStatus ? `answer ${lastStatus}` : 'no answer'})` : '') + '. The app sends anything left.';
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "14:05" (local) from unix seconds. */
function hm(sec: number) {
  const d = new Date(sec * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function ago(sec: number, now: number) {
  const m = Math.floor((now - sec * 1000) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `at ${hm(sec)}`;
}

const s = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 28 },
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, borderCurve: 'continuous', backgroundColor: SURF.group },
  mark: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: F.medium, fontSize: 16, lineHeight: 22, color: C.text },
});
