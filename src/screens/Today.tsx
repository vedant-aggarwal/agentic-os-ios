import { useCallback, useEffect, useMemo, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { ActivityIndicator, AppState, Platform, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
// gesture handler's ScrollView, so the hero's sideways drag can take over from the page's scroll
import { ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Backdrop, EdgeGlow } from '@/components/Backdrop';
import { EdgeBlur } from '@/components/EdgeBlur';
import { Dock, dockInset, orbFromBottom } from '@/components/Dock';
import { Notice } from '@/components/Notice';
import { SignIn } from '@/components/SignIn';
import { AccountSheet } from '@/components/AccountSheet';
import { KbMicBar } from '@/components/KbMicBar';
import { PcMicSheet } from '@/components/PcMicSheet';
import { VoicesSheet } from '@/components/VoicesSheet';
import { RemoteDesktop } from '@/components/remote/RemoteDesktop';
import { FilesSheet } from '@/components/FilesSheet';
import { PcControls, type PcTab } from '@/components/PcControls';
import { useAgent } from '@/lib/agent';
import { micCenter, pillCenter, TOP_GAP, TOP_H, TopBar } from '@/components/TopBar';
import { api, signOut } from '@/lib/api';
import { gazeTouch } from '@/lib/gaze';
import { type Offline, useToday } from '@/lib/useToday';
import { addDays, clock, dayLabel, myDay } from '@/aspects/kit/time';
import { haptic } from '@/aspects/kit/tokens';
import { deriveToday } from '@/lib/today';
import { dayPhrase, dayWord, payloadFor, stampOn, useMyDay, useWeekEvents } from '@/today2/when';
import { DaySwipe } from '@/today2/DaySwipe';
import { AspectChips } from '@/today2/AspectChips';
import { DayHead, DayPill, HEAD_H, PickDay } from '@/today2/DayHead';
import { WeekView } from '@/today2/Week';
import { useBody } from '@/lib/body';
import { startContactSync } from '@/lib/contacts';
import { TodayPlan, TodayToast, useTodayToast } from '@/today2/TodayPlan';
import { addReach } from '@/today2/day';
import type { AspectProgress } from '@/lib/today';
import { useWispr } from '@/lib/wispr';
import { noraUi } from '@/nora/state';
import { MoodLogger } from '@/mood/MoodLogger';
import { useKeyboardMic } from '@/lib/kbmic';
import { flush as flushOutbox, onQueued, useOutbox } from '@/lib/outbox';
import { Hero, HERO_H } from '@/hero/Hero';
import { AspectHost, dockClearance, initialAspect, initialLink, type HostEntry } from '@/aspects/AspectHost';
import { LifeContext } from '@/aspects/_linked/life';
import { sectionEntry, SECTION_TARGETS } from '@/lib/aspectLinks';
import { onLink, openLink } from '@/lib/links';
import { invalidate, warm } from '@/lib/mod';
import { C, F, type AspectKey } from '@/theme';
import DeskToday from '@/desk/DeskToday';
import { useNora } from '@/nora/state';
import { useDesktop } from '@/desk/store';
import { preloadPages, WARM } from '@/aspects/registry';
import { DEMO } from '@/lib/demo';
import { PetLab } from '@/pet/PetLab';
import { motion, useEver, useForeground, useMotionAllowed } from '@/today2/motion';

// A desktop browser gets its own layout (src/desk); phones and narrow windows keep this one.
// dev, web sample mode only: `?demo&petlab` opens the mood pet's test page (src/pet/PetLab)
const PET_LAB = DEMO && new URLSearchParams(location.search).has('petlab');
export default function Today() {
  return PET_LAB ? <PetLab /> : <TodayScreen />;
}

// Every aspect page made ready so the first tap opens drawn: their reads (lib/mod warm) and each page's code. Not at
// launch, where it held up Today's own reads: it starts at his first touch on Today, or after Today has sat for 6 s,
// and again on coming back to the front, at most every 5 minutes. The reads go as three batches of about 15, one after
// another, not one batch of 45: the PC answers a batch's reads one by one, so a page's own read never waits behind all.
let warmedAt = 0;
const WARM_PART = 15;
async function warmPages() {
  if (Date.now() - warmedAt < 5 * 60_000) return;
  warmedAt = Date.now();
  const all = [...WARM.collections.map((c) => ({ c, g: null })), ...WARM.gets.map((g) => ({ c: null, g }))];
  for (let i = 0; i < all.length; i += WARM_PART) {
    const part = all.slice(i, i + WARM_PART);
    await warm({ collections: part.flatMap((x) => (x.c ? [x.c] : [])), gets: part.flatMap((x) => (x.g ? [x.g] : [])) });
  }
  preloadPages(); // web: each page's file; phone: each page's module, so the first tap draws at once
}

function TodayScreen() {
  useEffect(() => {
    const t = setTimeout(() => { void warmPages(); }, 6000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void warmPages(); });
    return () => { clearTimeout(t); sub.remove(); };
  }, []);
  return useDesktop() ? <DeskToday /> : <PhoneToday />;
}

function PhoneToday() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const t = useToday();
  const [local, setLocal] = useState<string | null>(null);
  const [aspect, setAspect] = useState<AspectKey | null>(initialAspect); // the aspect page the orb's dial opened
  const [immersive, setImmersive] = useState(false); // an aspect page's full-screen flow has hidden the dock
  const [entry, setEntry] = useState<HostEntry | null>(null); // a link on its way to the aspect page
  const doneEntry = useCallback((stamp: number) => setEntry((e) => (e?.stamp === stamp ? null : e)), []);
  const { reload } = t;
  // Back on Today: a section may have changed its tasks (a goal's task in Mission, a move from Growth's review).
  const closeAspect = useCallback(() => { setAspect(null); setImmersive(false); setEntry(null); void reload(); }, [reload]);
  // the orb's dial and a page's own jump open a page at its home
  const openAspect = useCallback((key: AspectKey) => { setEntry(null); setAspect(key); }, []);
  const [micOpen, setMicOpen] = useState(false); // opened by tapping the PC mic button
  const [voicesOpen, setVoicesOpen] = useState(false); // the top bar's waveform button
  const [accountOpen, setAccountOpen] = useState(false); // the top bar's person button
  // the mood logger, flying out of the smiley at this point (dev, web sample mode: `?demo&mood` gives the web bar the
  // phone's mood button, and `mood=1` also opens the logger on load)
  const [moodFrom, setMoodFrom] = useState<{ x: number; y: number } | null>(() =>
    DEMO && new URLSearchParams(location.search).get('mood') === '1' ? { x: width - 102, y: insets.top + 32 } : null);
  const [filesOpen, setFilesOpen] = useState(false); // the top bar's To PC button
  const [remoteOpen, setRemoteOpen] = useState(false); // the top bar's Remote PC button: the PC's screen, full screen
  const [pcTab, setPcTab] = useState<PcTab | null>(null); // hold Remote PC: media remote and power
  const [heroOn, setHeroOn] = useState(true); // the 3D hero renders only while some of it is on screen
  // The page opens on the plan (the hero's last 40 pt peek under the top bar), the day's head just above it. Once the
  // head's middle is under the bar, a pill there says which day the sheet is on (only while it isn't today).
  const startY = insets.top + HERO_H - 40 + HEAD_H + 24;
  const headGone = insets.top + HERO_H + 20 + HEAD_H / 2 - (insets.top + TOP_GAP + TOP_H);
  const [headOff, setHeadOff] = useState(() => Platform.OS !== 'web' && startY > headGone);
  // His day rolls at 04:00, as capture, mood and the routines count it: at 01:30 Today is still the evening's, its
  // tasks due that day and everything it ticks lands there (GET /today's date is the calendar's).
  const liveDay = useMyDay();
  // The day on screen: today unless he swiped or picked another (null follows today, so 04:00 turns it over). The
  // whole sheet moves to it: its plan, its ticks (they land on that day) and the hero's count. Pinched in, the week.
  const [shown, setShown] = useState<string | null>(null);
  const D = shown ?? liveDay;
  const away = D !== liveDay;
  const [zoom, setZoom] = useState<'day' | 'week'>('day');
  const [picking, setPicking] = useState(false);
  const goTo = useCallback((d: string) => setShown(d === liveDay ? null : d), [liveDay]);
  const step = useCallback((n: -1 | 1) => goTo(addDays(D, zoom === 'week' ? 7 * n : n)), [goTo, D, zoom]);
  const backToToday = useCallback(() => { setShown(null); setZoom('day'); }, []);
  const ready = t.state.status === 'ready' ? t.state : null;
  const events = useWeekEvents(liveDay, ready?.today.date ?? null);
  const liveToday = useMemo(() => (ready ? payloadFor(ready.today, liveDay, events) : null), [ready, liveDay, events]);
  const dayToday = useMemo(() => (ready && liveToday ? (away ? payloadFor(ready.today, D, null) : liveToday) : null), [ready, liveToday, away, D]);
  const dayView = useMemo(() => (ready && dayToday ? deriveToday(dayToday, ready.life, ready.areas, myDay) : null), [ready, dayToday]);
  // the life pages read today's rows from here, whichever day the sheet is on
  const liveView = useMemo(() => (ready && liveToday ? (away ? deriveToday(liveToday, ready.life, ready.areas, myDay) : dayView) : null), [ready, liveToday, away, dayView]);
  // Each day's routine ticks per aspect (shower, meals, habits...), reported by the plan on screen. The crystals count
  // the shown day's on top of its tasks, so every tick on Today fills its crystal; the orb's arcs stay on today's.
  const [routines, setRoutines] = useState<Record<string, AspectProgress>>({});
  const onRoutine = useCallback((r: AspectProgress) =>
    setRoutines((m) => (JSON.stringify(m[D]) === JSON.stringify(r) ? m : { ...m, [D]: r })), [D]);
  const reach = useMemo(() => (dayView ? addReach(dayView.reach, routines[D] ?? null) : {}), [dayView, routines, D]);
  // today's count as the hero says it (tasks plus routine ticks): the week's row for today reads it, so the two agree
  // (today's gym and meals come from live reads the week's records don't hold)
  const liveCount = useMemo(() => {
    const r = routines[liveDay];
    if (!liveView || !r) return null;
    const ticks = Object.values(r).reduce((a, p) => ({ done: a.done + (p?.done ?? 0), total: a.total + (p?.total ?? 0) }), { done: 0, total: 0 });
    return { done: liveView.done + ticks.done, total: liveView.total + ticks.total };
  }, [liveView, routines, liveDay]);
  // the shown day's count per aspect, as its section rings count it: the plan's tasks plus the routine ticks
  const dayCounts = useMemo(() => (dayView ? addReach(dayView.aspects, routines[D] ?? null) : {}), [dayView, routines, D]);
  const planned = useMemo(() => (liveView ? addReach(liveView.aspects, routines[liveDay] ?? null) : {}), [liveView, routines, liveDay]);
  // A page pushed over Today (Work, a job, a project) leaves Today mounted underneath: both WebGL scenes stop then,
  // else they keep drawing every frame behind the page and the whole app stutters.
  const focused = useIsFocused();
  // Today's looping animations (the hero, the gym figure, the strip's glow, the dock's orb, the pet) run only while
  // Today is in front and the app in the foreground (today2/motion.ts); off-screen ones also hold still.
  const front = focused && !aspect && !moodFrom;
  useEffect(() => { motion.set(front); }, [front]);
  const allowed = useMotionAllowed();
  const fg = useForeground();
  // dev, web sample mode only: window.__mood() opens the mood logger (for driving it from a test browser); __day(n)
  // moves the sheet n days (the swipe), __week() pinches in or out
  useEffect(() => {
    if (!DEMO) return;
    const w = window as unknown as { __mood?: (x?: number, y?: number) => void; __day?: (n: number) => void; __week?: () => void };
    w.__mood = (x, y) => setMoodFrom({ x: x ?? width - 102, y: y ?? insets.top + 32 });
    w.__day = (n) => goTo(addDays(D, n));
    w.__week = () => setZoom((z) => (z === 'week' ? 'day' : 'week'));
  }, [width, insets.top, goTo, D]);
  // Wispr on the PC (the PC mic page's controls) and the PC agent; the phone's volume buttons drive nothing (lib/wispr.ts)
  const native = Platform.OS !== 'web'; // the web app has no PC controls: no Wispr, no PC agent
  const mic = useWispr();
  const kbMic = useKeyboardMic(); // records for the keyboard extension (agenticos://flow)
  const agent = useAgent(!!t.view && native);
  const nu = useNora();
  const noraOpen = nu.chat;
  const callUp = !!nu.call; // a call owns the mic: the PC mic page stays shut while one is up (lib/calls.ts)
  const b = useBody(!!t.view); // today's workout, water and protein, under the Body part of the plan
  const tt = useTodayToast();
  const signedIn = !!t.view;
  useEffect(() => (signedIn ? startContactSync() : undefined), [signedIn]); // contacts to the PC, at most every 12 h (lib/contacts.ts)
  // A command is being taken or worked on (the Action button may have started it with the app shut): show it.
  const agentLive = agent.heard === 'listening' || agent.busy;
  const { settle } = mic;
  useEffect(() => { if (agent.busy || agent.heard === 'nothing') settle(); }, [agent.busy, agent.heard, settle]); // the PC took a locked command
  // Something is running: a dictation, a command being heard, or the agent working. The PC page opens for it,
  // and if he closes it, it stays closed (still running) until the next thing starts.
  const live = agentLive || mic.phase !== 'idle';
  const [closedLive, setClosedLive] = useState(false);
  if (!live && closedLive) setClosedLive(false);
  const notBuilt = useCallback((what: string) => setLocal(`${what}: not built yet`), []);
  const { clearNotice } = t;
  const clear = useCallback(() => { setLocal(null); clearNotice(); }, [clearNotice]);
  // writes kept on the phone while the PC is out of reach (lib/outbox.ts): said as each is kept, counted on the pill
  const unsent = useOutbox();
  useEffect(() => onQueued(() => setLocal('Saved on phone, sends when your PC is back')), []);
  const { reload: reloadBody } = b;
  // Ticking a task here moves the goal it serves: Mission and Growth read it again.
  const { toggle: toggleTask, cancel: cancelTask, restore: restoreTask } = t;
  const toggle = useCallback(async (id: string) => { await toggleTask(id); invalidate('/mod/mission/'); invalidate('/mod/growth/'); }, [toggleTask]);
  // a tick on an earlier day counts as done that day; a later day hasn't started, so it waits
  const { say } = tt;
  const toggleOnDay = useCallback(async (id: string) => {
    if (D > liveDay) { haptic.warn(); say(`${dayWord(D, liveDay)} hasn't started yet`); return; }
    await toggleTask(id, away ? stampOn(D) : undefined);
    invalidate('/mod/mission/'); invalidate('/mod/growth/');
  }, [D, liveDay, away, toggleTask, say]);
  // cancelling one for today (a repeating one skips to its next) or bringing it back moves its goal the same way
  const cancel = useCallback(async (id: string) => { await cancelTask(id); invalidate('/mod/mission/'); invalidate('/mod/growth/'); }, [cancelTask]);
  const restore = useCallback(async (id: string) => { await restoreTask(id); invalidate('/mod/mission/'); invalidate('/mod/growth/'); }, [restoreTask]);

  // Links into a section (agenticos://<aspect>/<part>, from a push, a widget, a tap on Today or another page) open
  // that page and hand it the part; agenticos://today comes back here.
  useEffect(() => {
    const offs = SECTION_TARGETS.map((target) => onLink(target, (link) => {
      const e = sectionEntry(link);
      if (!e) return;
      setAspect(e.aspect);
      setEntry(e);
    }));
    offs.push(onLink('today', () => closeAspect()));
    if (initialLink) openLink(initialLink);
    return () => { for (const off of offs) off(); };
  }, [closeAspect]);
  // A link for Today (a section, Nora, tasks, a push or widget tap) first closes the pages drawn over it, so what it
  // opens is in view; agenticos://voice opens Voices.
  useEffect(() => {
    const close = () => { setRemoteOpen(false); setFilesOpen(false); setVoicesOpen(false); setAccountOpen(false); setPcTab(null); setMoodFrom(null); };
    const offs = [...SECTION_TARGETS, 'today', 'nora', 'tasks'].map((target) => onLink(target, close));
    offs.push(onLink('voice', () => { close(); setVoicesOpen(true); }));
    return () => { for (const off of offs) off(); };
  }, []);

  const micShown = !callUp && (micOpen || (live && !closedLive));
  const pcMicEver = useEver(micShown), filesEver = useEver(filesOpen), voicesEver = useEver(voicesOpen), accountEver = useEver(accountOpen);
  const remoteEver = useEver(remoteOpen), pcEver = useEver(pcTab != null), pickEver = useEver(picking);

  if (t.state.status === 'signedOut') return <SignIn onDone={t.reload} />;

  const v = dayView;
  const day = ready;
  const orb = orbFromBottom(insets.bottom);
  const savedUp = !!day && (!!day.from || !!t.offline || !!unsent);
  const openDay = (d: string) => { goTo(d); setZoom('day'); };
  return (
    // every touch on Today is passed to the smiley, which looks toward the finger
    // (the first touch also starts the other pages' warm-up)
    <View style={s.screen} {...gazeTouch} onTouchStart={(e) => { gazeTouch.onTouchStart(e); void warmPages(); }}>
      <Backdrop orb={orb} />
      {v && day ? (<ScrollView
        contentContainerStyle={{ flexGrow: 1 }}
        contentOffset={{ x: 0, y: startY }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={100}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          const on = y < insets.top + HERO_H; if (on !== heroOn) setHeroOn(on);
          const off = y > headGone; if (off !== headOff) setHeadOff(off);
          motion.scrolled();
        }}
        refreshControl={<RefreshControl refreshing={t.refreshing} onRefresh={() => { t.refresh(); reloadBody(); }} tintColor={C.muted} />}>
        <Hero view={v} reach={reach} top={insets.top} topBar={TOP_GAP + TOP_H} active={allowed && front && heroOn}
          when={dayPhrase(D, liveDay)} ahead={D > liveDay} />

        <View style={[s.sheet, { paddingBottom: dockInset(insets.bottom) + 16 }]}>
          {/* a sideways swipe moves the sheet a day (a week, on the week); a pinch in shows the week */}
          <DaySwipe day={D} zoom={zoom} onDay={step} onZoom={setZoom}>
            {zoom === 'week' ? (
              <WeekView day={D} live={liveDay} liveCount={liveCount} tasks={day.today.tasks} waterTarget={b.body?.food.water_target ?? 20} todayHasBody={!!b.body}
                onOpen={openDay} onShift={(n) => goTo(addDays(D, 7 * n))} />
            ) : (
              <View style={s.day}>
                <DayHead day={D} live={liveDay} onDay={goTo} onToday={backToToday} onPick={() => setPicking(true)} onWeek={() => setZoom('week')} />
                {/* the nine aspects, each with the shown day's count; a tap opens its page */}
                <AspectChips counts={dayCounts} onOpen={openAspect} />
                <TodayPlan key={D} today={dayToday ?? day.today} life={day.life} areas={day.areas} body={b.body} say={tt.say} hide={tt.hide}
                  onOpen={openLink} onToggleTask={(id) => { void toggleOnDay(id); }} onCancelTask={(id) => { void cancel(id); }} onRestoreTask={(id) => { void restore(id); }}
                  onHome={(list) => noraUi.openHome(list)} onRoutine={onRoutine} />
              </View>
            )}
          </DaySwipe>
          <Pressable accessibilityRole="button" onPress={async () => { await signOut(); t.reload(); }} style={s.more}>
            <Text style={[s.moreText, { color: C.faint }]}>Sign out</Text>
          </Pressable>
        </View>
      </ScrollView>) : (
        // No day to draw: the first launch on this phone before the PC answers, or the PC out of reach with no day ever
        // saved. The top bar and dock still work around it, so Nora, Projects, Account and the PC tools stay in reach.
        <View style={[s.fill, s.center]}>
          {t.state.status === 'error' ? (<>
            <Text style={s.errTitle}>Today didn&apos;t load</Text>
            <Text style={s.errBody}>{t.state.message}</Text>
            <Pressable accessibilityRole="button" accessibilityState={{ busy: t.retrying }} disabled={t.retrying} onPress={() => { void t.retry(); }} style={s.retry}>
              {t.retrying ? <ActivityIndicator size="small" color={C.scene} /> : <Text style={s.retryText}>Try again</Text>}
            </Pressable>
          </>) : <Animated.View entering={FadeIn.delay(600)}><ActivityIndicator color={C.muted} /></Animated.View>}
        </View>
      )}

      {/* t^2.6 over the zone: about 1 pt where the navbar's top edge sits (40% down), then dense under the
          bar, 14 pt at the bottom edge */}
      {/* the same blur under the top bar, dense at the screen's top edge */}
      <EdgeBlur edge="top" height={insets.top + TOP_GAP + TOP_H + 28} strength={30} curve={2} />
      {/* on web the bar would sit over Nora's chat header */}
      {native || !noraOpen ? <TopBar top={insets.top} width={width} live={live} petActive={focused && fg && !aspect} onMic={() => { setClosedLive(false); setMicOpen(true); }}
        onRemote={() => setRemoteOpen(true)} onRemoteHold={() => setPcTab('media')}
        onVoices={() => setVoicesOpen(true)} onFiles={() => setFilesOpen(true)} onAccount={() => setAccountOpen(true)} onMood={setMoodFrom} /> : null}
      {savedUp ? (
        <SavedCopy top={insets.top + TOP_GAP + TOP_H + 10} from={day.from} offline={t.offline} unsent={unsent} busy={t.retrying}
          onRetry={() => { void flushOutbox(); void t.retry(); }} />
      ) : null}
      {v && day && away && headOff && !aspect ? (
        <DayPill top={insets.top + TOP_GAP + TOP_H + 10 + (savedUp ? 44 : 0)} day={D} live={liveDay} onToday={backToToday} onPick={() => setPicking(true)} />
      ) : null}
      {/* an aspect page grows out of the orb, over Today and its top bar; the dock stays above it */}
      {/* the pages read today's rows and tick them through Today, so a tick shows on both at once; with no day drawn
          they have their own saved copies */}
      <LifeContext value={liveView && day ? { sections: liveView.sections, areaAspects: day.life.areaAspects, toggle } : null}>
        <AspectHost aspect={aspect} origin={{ x: width / 2, y: height - orb }} dock={immersive ? insets.bottom : dockClearance(insets.bottom)}
          entry={entry} onEntryDone={doneEntry} onClose={closeAspect} onOpen={openAspect} onNotice={setLocal} onImmersive={setImmersive} />
      </LifeContext>
      {/* a page's full-screen flow hides the dock, so the blur and glow under it go too (they washed out its buttons) */}
      {!immersive ? <EdgeBlur height={insets.bottom + 150} strength={35} curve={2.6} /> : null}
      {!immersive ? <EdgeGlow height={insets.bottom + 200} orb={orb} /> : null}
      <TodayToast toast={tt.toast} bottom={insets.bottom + 112} />
      {kbMic.state === 'recording' ? <KbMicBar bottom={insets.bottom + 112} onStop={() => void kbMic.stop()} /> : null}
      <Notice text={kbMic.state === 'recording' ? null : kbMic.error ?? local ?? t.notice} bottom={insets.bottom + 112} onClear={clear} />
      <Dock bottom={insets.bottom} width={width} aspects={planned} onNotBuilt={notBuilt} onMood={setMoodFrom} onSay={tt.say}
        onAspect={openAspect} onHome={aspect ? closeAspect : undefined} hidden={immersive} active={focused && fg} />
      {/* opens by itself while a dictation or a PC command is running, and closes once it has sent */}
      {/* each sheet is drawn from the first time it opens (useEver): one never opened costs nothing */}
      {pcMicEver ? <PcMicSheet open={micShown} onScreen={() => setRemoteOpen(true)} origin={micCenter(insets.top, width)} phase={mic.phase}
        since={mic.since} error={mic.error} source={mic.source} sourceNote={mic.sourceNote} onSource={mic.setSource}
        onClose={() => { setMicOpen(false); if (live) setClosedLive(true); }}
        onTalkIn={mic.startTalk} onTalkOut={mic.endTalk} onHandsFree={mic.toggleHandsFree}
        onSayIn={mic.sayIn} onSayOut={mic.sayOut} onSayLock={mic.sayLock} onSayToggle={mic.sayToggle} sayLocked={mic.locked} agent={agent} live={mic.live} offline={mic.offline}
        onStop={() => { agent.stop(); mic.cancel(); api('/pc/keys', { method: 'POST', body: { action: 'stop' } }).catch(() => {}); }} /> : null}
      {filesEver ? <FilesSheet open={filesOpen} origin={pillCenter(0, insets.top, width)} onClose={() => setFilesOpen(false)} /> : null}
      {voicesEver ? <VoicesSheet open={voicesOpen} origin={pillCenter(3, insets.top, width)} onClose={() => setVoicesOpen(false)} /> : null}
      {accountEver ? <AccountSheet open={accountOpen} onClose={() => setAccountOpen(false)} onSignedOut={t.reload} /> : null}
      {remoteEver ? <RemoteDesktop open={remoteOpen} onClose={() => setRemoteOpen(false)} /> : null}
      {pcEver ? <PcControls tab={pcTab} onTab={setPcTab} onClose={() => setPcTab(null)} /> : null}
      {/* on an earlier day the smiley logs that day's mood */}
      {moodFrom ? <MoodLogger from={moodFrom} day={D < liveDay ? { date: D, when: dayPhrase(D, liveDay) } : undefined} onClose={() => setMoodFrom(null)} /> : null}
      {pickEver ? <PickDay open={picking} day={D} onClose={() => setPicking(false)} onPick={(d) => { setPicking(false); openDay(d); }} /> : null}
    </View>
  );
}

/** Says the day on screen isn't the PC's latest: the copy saved on the phone (an earlier day's while the PC is asked,
 *  or the last one with the PC out of reach). A tap asks the PC again. */
function SavedCopy({ top, from, offline, unsent, busy, onRetry }: {
  top: number; from?: string; offline: Offline | null; unsent: number; busy: boolean; onRetry: () => void;
}) {
  const when = from ? dayLabel(from) : 'Today';
  const copy = when === 'Today' ? 'Saved copy' : when === 'Yesterday' ? 'Yesterday\'s copy' : `Copy from ${when}`;
  const why = !offline ? 'updating' : `${offline.unreachable ? 'PC offline' : 'not updated'} since ${clock(offline.since)}`;
  // writes waiting on the phone: on their own (the day is current) the pill says only that
  const parts = [...(from || offline ? [copy, why] : []), ...(unsent ? [`${unsent} waiting to sync`] : [])];
  const updating = !offline && (!!from || !unsent);
  return (
    // an earlier day's copy is usually replaced within a second: the pill comes in only if it is still up after that
    <Animated.View entering={offline || unsent ? FadeIn.duration(160) : FadeIn.delay(900).duration(160)} exiting={FadeOut.duration(160)}
      pointerEvents="box-none" style={[s.savedWrap, { top }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${parts.join(', ')}. Try again.`} accessibilityState={{ busy }}
        disabled={busy} onPress={onRetry} hitSlop={8} style={s.saved}>
        <View style={[s.savedDot, { backgroundColor: offline || unsent ? '#F5A524' : C.muted }]} />
        <Text style={s.savedText}>{parts.join(' · ')}</Text>
        {busy || updating ? <ActivityIndicator size="small" color={C.muted} style={s.savedSpin} /> : (
          <Svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke={C.textSoft} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><Path d="M21 3v5h-5" />
          </Svg>
        )}
      </Pressable>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.scene },
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  day: { gap: 24 },
  sheet: {
    flexGrow: 1, backgroundColor: C.sheet, borderTopLeftRadius: 28, borderTopRightRadius: 28,
    paddingTop: 20, paddingHorizontal: 16, gap: 24, borderTopWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.08)',
  },
  more: { minHeight: 44, justifyContent: 'center' },
  moreText: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: C.textSoft },
  emptyText: { fontFamily: F.regular, fontSize: 16, lineHeight: 24, color: C.muted },
  errTitle: { fontFamily: F.semibold, fontSize: 24, lineHeight: 32, color: C.text },
  errBody: { fontFamily: F.regular, fontSize: 16, lineHeight: 24, color: C.muted, textAlign: 'center' },
  retry: { height: 48, paddingHorizontal: 24, borderRadius: 24, backgroundColor: C.text, alignItems: 'center', justifyContent: 'center' },
  retryText: { fontFamily: F.semibold, fontSize: 16, color: C.scene },
  savedWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  saved: {
    flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: 14, paddingRight: 12, paddingVertical: 10,
    borderRadius: 22, backgroundColor: 'rgba(30,31,35,0.94)', boxShadow: '0 6px 18px rgba(0,0,0,0.4)',
  },
  savedDot: { width: 7, height: 7, borderRadius: 4 },
  savedText: { flexShrink: 1, fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: C.textSoft },
  savedSpin: { width: 16, height: 16, transform: [{ scale: 0.8 }] },
});
