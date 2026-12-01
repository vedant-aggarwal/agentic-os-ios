import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Block, Button, Glyph, Group, Item, Metric, Metrics, SURF, t, tint } from '@/aspects/kit';
import { errText, LineScreen, LineTop, NORA, NORA_TEXT, useNow, useToast } from '@/line/parts';
import { onScreenTime, screenTime, screenTimeAvailable, syncScreenTime, told, type STStatus } from '@/lib/screenTime';
import { Chevron } from '@/today2/parts';
import { C, F } from '@/theme';

// Screen Time (route /nora/screen-time, from the card on Nora's desk and agenticos://nora/screentime): allow it, pick
// the feed apps (nothing is picked for him), today's minutes on them, Nora's lock with the hard "Unlock now" behind a
// 30-second wait, today's work blocks and when the phone last synced with the PC. Native: modules/screen-time.

const WAIT_S = 30;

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
  const picked = st.apps + st.categories + st.domains;
  const locked = !!st.lock && st.lock.until * 1000 > now;
  const sub = !authorized ? 'Not allowed yet' : !picked ? 'No feed apps picked yet' : locked ? 'Locked by Nora' : `${st.minutes} min on feeds today`;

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
          <Block title="Feed apps" sub="The apps and categories Nora counts and locks.">
            <Group>
              <Item title={picked ? pickedLine(st) : 'None picked yet'}
                sub={picked ? (st.tracking ? 'Counting now' : 'Not counting yet') : 'Pick Instagram, YouTube, Snapchat and X, or any you like.'}
                action={<Button small kind={picked ? 'quiet' : 'accent'} color={NORA} label={picked ? 'Change' : 'Pick apps'}
                  busy={busy === 'pick'} disabled={!!busy}
                  onPress={() => void run('pick', screenTime.pick)} />} />
            </Group>
          </Block>
        ) : null}

        {authorized && picked ? (
          <Block title="Today">
            <Group pad>
              <Metrics>
                <Metric size="l" value={String(st.minutes)} unit="min" label="on feeds today" color={locked ? NORA : undefined} />
                <Metric size="l" value={st.lastUsageAt ? hm(st.lastUsageAt) : '—'} label="last counted" />
              </Metrics>
              <Text style={t.footnote}>Counted in 5-minute steps by iOS, up to 4 hours a day.</Text>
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

/** The lock: why and until when, his ask to Nora, and "Unlock now", which unlocks only after a 30-second wait. */
function LockBlock({ st, now, busy, run }: { st: STStatus; now: number; busy: string | null; run: Run }) {
  // the wait belongs to the lock it started on: a new lock starts it again
  const [wait, setWait] = useState<{ from: number; lockAt: number } | null>(null);
  const l = st.lock;
  const locked = !!l && l.until * 1000 > now;
  const waitFrom = wait && l && wait.lockAt === l.at ? wait.from : null;
  const setWaitFrom = (from: number | null) => setWait(from && l ? { from, lockAt: l.at } : null);
  const left = waitFrom ? Math.max(0, WAIT_S - Math.floor((now - waitFrom) / 1000)) : WAIT_S;
  const asked = locked && st.unlockAskedAt > (l?.at ?? 0);

  if (!locked || !l) {
    const mine = st.overrideUntil * 1000 > now, hers = st.unlockUntil * 1000 > now;
    return (
      <Block title="Lock">
        <Group pad>
          <Text style={t.subhead}>Not locked.</Text>
          {mine ? <Text style={t.footnote}>{`You unlocked it. Nora can't lock again before ${hm(st.overrideUntil)}.`}</Text> : null}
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
        <Text style={t.footnote}>{`Until ${hm(l.until)}${l.source === 'block' ? ' (end of the block)' : ''}`}</Text>
        {asked ? <Text style={[t.footnote, { color: NORA_TEXT }]}>{`You asked Nora at ${hm(st.unlockAskedAt)}. Her answer unlocks it here.`}</Text> : null}
        {waitFrom === null ? (
          <Button kind="quiet" label={`Unlock now (${WAIT_S} s)`} disabled={!!busy} onPress={() => setWaitFrom(Date.now())} />
        ) : left > 0 ? (
          <View style={s.row}>
            <Text style={[t.subhead, s.flex, t.num]}>{`Unlock in ${left} s`}</Text>
            <Button small kind="quiet" label="Cancel" onPress={() => setWaitFrom(null)} />
          </View>
        ) : (
          <View style={s.row}>
            <Button kind="danger" label="Unlock now" busy={busy === 'unlock'} disabled={!!busy}
              onPress={() => void run('unlock', screenTime.unlockNow, 'Unlocked. Nora hears that you did.')} />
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
  const picked = st.apps + st.categories + st.domains;
  const locked = !!st.lock && st.lock.until * 1000 > now;
  const line = st.authorization !== 'approved' || !picked
    ? 'Let Nora see your feed minutes and lock them in work blocks.'
    : `${st.minutes} min on feeds today${locked ? ' · Locked' : ''}`;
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

function pickedLine(st: STStatus) {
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
