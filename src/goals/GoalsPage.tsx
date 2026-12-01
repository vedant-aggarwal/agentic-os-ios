import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AspectContext, type AspectCtx } from '@/aspects/context';
import { Block, Button, Failed, Group, haptic, Icon, Keypad, Screen, Skeleton, t, undoable, UndoToast } from '@/aspects/kit';
import { HOME as GROWTH_HOME, WHEEL } from '@/aspects/growth/data';
import { ScoreScreen } from '@/aspects/growth/ScoreScreen';
import type { WheelData } from '@/aspects/growth/types';
import { NAME, whenSaid } from '@/aspects/growth/ui';
import { Wheel, WheelKey } from '@/aspects/growth/Wheel';
import { AddGoal } from '@/aspects/mission/AddGoal';
import { CloseFlow } from '@/aspects/mission/CloseFlow';
import { act, HANDOFF, HOME, message, paceOf, refresh, useSources } from '@/aspects/mission/data';
import { GoalScreen, MeasureSheet } from '@/aspects/mission/GoalScreen';
import { GoalsTab, LADDER } from '@/aspects/mission/Goals';
import { NavContext, type AddInit, type Nav } from '@/aspects/mission/nav';
import { PurposeLine, PurposeTab } from '@/aspects/mission/Purpose';
import { TieSheet } from '@/aspects/mission/Tie';
import type { Goal, Home as MissionHome, Ladder } from '@/aspects/mission/types';
import { lightTap } from '@/components/Glass';
import { goBack, LineScreen, LineTop, RoundButton, useToast } from '@/line/parts';
import { openLink } from '@/lib/links';
import { invalidate, useGet } from '@/lib/mod';
import { ASPECT_COLOR, C, type AspectKey } from '@/theme';

// Goals (route /goals, from Home's Goals row, Nora's desk and agenticos://goals): one page for where he is going.
// His mission line on top, then every goal on the ladder (life, year, quarter, month, week) with its progress and
// pace, the goals past their end to close, and his life wheel with Score now. Nora reads the same goals when she
// plans his days.
//
// The page is built from the Mission and Growth pages' own parts (src/aspects/mission, src/aspects/growth), so a goal
// added, edited, closed or scored here is the same write those pages make. Those parts expect the aspect host
// (src/aspects/AspectHost.tsx); this route gives them the same context: Mission's colour, the safe areas, a notice
// line, back handling for the screens that slide over it, and Mission's navigation for opening a goal or a sheet.

const noop = () => {};

export function GoalsPage() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const toast = useToast();
  const dock = Math.max(insets.bottom, 16) + 16; // no dock on a route: the safe area and a little air

  // Back: the screens that slide over the page (a goal, Purpose, scoring) close first, newest first. While one is
  // open the stack's own swipe-back is off and a drag in from the left edge closes it instead, as on the aspect pages.
  const backs = useRef<(() => void)[]>([]);
  const [layers, setLayers] = useState(0);
  const onBack = useCallback((handler: () => void) => {
    backs.current.push(handler);
    setLayers(backs.current.length);
    return () => { backs.current = backs.current.filter((h) => h !== handler); setLayers(backs.current.length); };
  }, []);
  const edgeBack = usePanGesture({
    activeOffsetX: [-10000, 12],
    failOffsetY: [-16, 16],
    runOnJS: true,
    onDeactivate: (e) => {
      if (e.canceled || !(e.translationX > 64 || e.velocityX > 600)) return;
      lightTap();
      backs.current.at(-1)?.();
    },
  });

  const say = toast.say;
  const ctx: AspectCtx = useMemo(() => ({
    aspect: 'mission', color: ASPECT_COLOR.mission, open: true, close: goBack, insets, width, height, dock,
    notice: (text: string) => say(text), setImmersive: noop, openAspect: (k: AspectKey) => { openLink(`agenticos://${k}`); },
    onBack, entry: null, doneEntry: noop,
  }), [insets, width, height, dock, say, onBack]);
  // the wheel and its scoring draw in Growth's colour, where the wheel lives
  const growthCtx: AspectCtx = useMemo(() => ({ ...ctx, aspect: 'growth', color: ASPECT_COLOR.growth }), [ctx]);

  // ── Mission's navigation, for the parts that open a goal, a sheet or another tab ──
  const [goals, setGoals] = useState<{ id: string; open: boolean; n: number }[]>([]);
  const [add, setAdd] = useState<AddInit | null>(null);
  const [closing, setClosing] = useState(false);
  const [purpose, setPurpose] = useState(false);
  const [measure, setMeasure] = useState<string | null>(null);
  const [tie, setTie] = useState<string | null>(null);
  const [moving, setMoving] = useState<Goal | null>(null);
  const [scoring, setScoring] = useState(false);
  const popGoal = useCallback((n: number) => {
    setGoals((gs) => gs.map((g) => (g.n === n ? { ...g, open: false } : g)));
    setTimeout(() => setGoals((gs) => gs.filter((g) => g.n !== n)), 460);
  }, []);
  const nav: Nav = useMemo(() => ({
    tab: 'goals',
    // Purpose (the lifetime directions and earlier lines) slides over this page; the other tabs live on Mission
    openTab: (tab) => { if (tab === 'purpose') setPurpose(true); else openLink(`agenticos://mission/${tab === 'goals' ? 'ladder' : tab}`); },
    goal: (id) => setGoals((gs) => [...gs, { id, open: true, n: Date.now() }]),
    add: (init = {}) => setAdd(init),
    close: () => setClosing(true),
    record: () => { openLink('agenticos://mission/record'); },
    first: () => { openLink('agenticos://mission/projects'); },
    measure: (g) => setMeasure(g),
    tie: (g) => setTie(g),
    progress: (g) => setMoving(g),
  }), []);

  const home = useGet<MissionHome>(HOME);
  const ladder = useGet<Ladder>(LADDER);
  const [refreshing, setRefreshing] = useState(false);
  const reload = useCallback(() => {
    refresh(); // every Mission read
    invalidate(HANDOFF);
    invalidate(WHEEL);
    invalidate(GROWTH_HOME);
    invalidate('/tasks');
  }, []);
  // coming back to the page reads it again, so the week and the days left are never as he left them
  const first = useRef(true);
  useFocusEffect(useCallback(() => {
    if (first.current) { first.current = false; return; }
    reload();
  }, [reload]));

  // a goal measured by hand: the keypad sets it, Undo puts the old number back
  const logProgress = async (g: Goal, p: number) => {
    const was = Math.round(g.progress);
    if (p === was) return;
    try {
      await act(`/goal/${g.id}`, { progress: p });
      haptic.medium();
      undoable(`Progress set to ${p}%`, () => act(`/goal/${g.id}`, { progress: was }).then(() => {}).catch((e) => say(message(e))));
    } catch (e) { say(message(e)); }
  };

  const sub = useSummary(ladder.data);
  return (
    <AspectContext value={ctx}>
      <NavContext value={nav}>
        <Stack.Screen options={{ gestureEnabled: layers === 0 }} />
        <LineScreen overlay={(
          <>
            <Screen open={purpose} onClose={() => setPurpose(false)} title="Purpose"><PurposeTab /></Screen>
            <CloseFlow open={closing} onClose={() => setClosing(false)} home={home.data} />
            {goals.map((g) => <GoalScreen key={g.n} id={g.id} open={g.open} onClose={() => popGoal(g.n)} />)}
            <AspectContext value={growthCtx}>
              <ScoreScreen open={scoring} onClose={() => { setScoring(false); invalidate(WHEEL); }} />
            </AspectContext>
            <AddGoal init={add} onClose={() => setAdd(null)} today={home.data?.today ?? null} />
            <MeasureSheet goal={measure} onClose={() => setMeasure(null)} />
            <TieSheet goal={tie} onClose={() => setTie(null)} />
            <Keypad open={!!moving} onClose={() => setMoving(null)} title="Log progress" sub={moving?.title ?? null}
              fields={[{ key: 'p', label: 'Progress', value: moving ? Math.round(moving.progress) : 0, step: 5, min: 0, max: 100, unit: '%' }]}
              presets={[25, 50, 75, 100].map((v) => ({ label: `${v}%`, values: { p: v } }))}
              onDone={(v) => { const g = moving; setMoving(null); if (g && v.p != null) void logProgress(g, Math.max(0, Math.min(100, Math.round(v.p)))); }} />
            {layers ? <GestureDetector gesture={edgeBack}><View style={s.edge} /></GestureDetector> : null}
            <UndoToast bottom={dock + 12} />
            {toast.node}
          </>
        )}>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
            contentContainerStyle={[s.content, { paddingTop: insets.top + 8, paddingBottom: dock + 48 }]}
            refreshControl={<RefreshControl refreshing={refreshing} tintColor={C.muted}
              onRefresh={() => { setRefreshing(true); reload(); setTimeout(() => setRefreshing(false), 700); }} />}>
            <LineTop title="Goals" sub={sub}
              right={<RoundButton label="Add a goal" onPress={() => nav.add({})}><Icon name="plus" size={18} /></RoundButton>} />
            <PurposeLine />
            <GoalsTab active />
            <AspectContext value={growthCtx}>
              <LifeWheel onScore={() => setScoring(true)} />
            </AspectContext>
            <Text style={[t.footnote, s.foot]}>Nora reads these goals and your wheel when she plans your days.</Text>
          </ScrollView>
        </LineScreen>
      </NavContext>
    </AspectContext>
  );
}

/** The line under the title: how many open goals keep their pace, and how many ran past their end. */
function useSummary(l: Ladder | null) {
  const open = useMemo(() => (l ? [...l.far, ...l.rungs.flatMap((r) => r.goals)].filter((g) => g.status === 'active') : []), [l]);
  const src = useSources(open);
  if (!l) return null;
  const paced = open.map((g) => paceOf(g, src)).filter((p) => p && p !== 'Done');
  const on = paced.filter((p) => p === 'On pace').length;
  return [
    paced.length ? `${on} of ${paced.length} on pace` : open.length ? `${open.length} open` : 'No goals set yet',
    l.stale ? `${l.stale} past ${l.stale === 1 ? 'its' : 'their'} end` : null,
  ].filter(Boolean).join(' · ');
}

/** His life wheel: the latest scores, when he scored them, and Score now (Growth's scoring, the same write). */
function LifeWheel({ onScore }: { onScore: () => void }) {
  const { width } = useWindowDimensions();
  const w = useGet<WheelData>(WHEEL);
  const [pick, setPick] = useState<AspectKey | null>(null);
  const d = w.data;
  const sc = d?.scoring;
  const size = Math.min(width - 64, 340);
  const sec = pick ? d?.sections.find((x) => x.key === pick) ?? null : null;
  const sub = !sc ? null : !sc.scored ? 'Not scored yet' : `Scored ${whenSaid(sc.last!)}${sc.due ? '. Time to score it again' : ''}`;
  return (
    <Block title="Life wheel" sub={sub} action={d ? 'Score now' : undefined} onAction={onScore}>
      {!d ? (w.error ? <Failed message={w.error} onRetry={w.refresh} /> : <Skeleton height={size + 80} radius={22} />) : (
        <Group pad>
          <View style={s.center}>
            <Wheel sections={d.sections} size={size} selected={pick} onSelect={(k) => setPick((p) => (p === k ? null : k))} />
          </View>
          {sec ? (
            <Text style={t.subhead}>
              {`${NAME[sec.key]}: ${sec.felt != null ? `you scored ${sec.felt}` : 'not scored'}${sec.measured != null ? `, your data reads ${Math.round(sec.measured * 10) / 10}` : sec.note ? '. Not tracked yet' : ''}.`}
            </Text>
          ) : null}
          <WheelKey />
          <Button label={sc?.due || !sc?.scored ? 'Score now' : 'Score again'} kind={sc?.due || !sc?.scored ? 'accent' : 'soft'} onPress={onScore} />
        </Group>
      )}
    </Block>
  );
}

const s = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 28 },
  center: { alignItems: 'center' },
  foot: { paddingHorizontal: 4, textAlign: 'center' },
  edge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 16 },
});
