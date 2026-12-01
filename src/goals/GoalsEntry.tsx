import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Glyph, SURF, t, tint } from '@/aspects/kit';
import { LADDER } from '@/aspects/mission/Goals';
import type { Ladder } from '@/aspects/mission/types';
import { useGet } from '@/lib/mod';
import { ASPECT_COLOR, C, F } from '@/theme';
import { Chevron } from '@/today2/parts';

// The way into Goals (route /goals): a row on Home under Nora's desk, and a card on her desk. Both read the ladder
// the page reads (shared and cached by lib/mod), so the count is the page's own.

export const openGoals = () => router.push('/goals' as Href);
const MISSION = ASPECT_COLOR.mission;
/** A target: Goals' mark wherever it is linked from. */
export function GoalsGlyph({ size = 18, color = MISSION }: { size?: number; color?: string }) {
  return <Glyph sf="target" d="M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10zM12 11a1 1 0 1 0 0 2a1 1 0 0 0 0-2z" size={size} color={color} />;
}

/** What the goals hold in a few words: "4 open · 3 past their end", or an invitation when there are none. */
function useGoalsLine(fallback: string) {
  const l = useGet<Ladder>(LADDER).data;
  if (!l) return fallback;
  const open = [...l.far, ...l.rungs.flatMap((r) => r.goals), ...l.later].filter((g) => g.status === 'active').length;
  if (!open && !l.stale) return 'Nothing set yet. Start with this week';
  return [`${open} open`, l.stale ? `${l.stale} past ${l.stale === 1 ? 'its' : 'their'} end` : null].filter(Boolean).join(' · ');
}

/** Home's row: Goals, with what they hold. */
export function GoalsEntry() {
  const sub = useGoalsLine('Your mission, goals and life wheel');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Goals. ${sub}`} accessibilityHint="Opens your goals"
      onPress={openGoals} style={({ pressed }) => [s.row, pressed && { backgroundColor: SURF.pressed }]}>
      <View style={[s.mark, { backgroundColor: tint(MISSION, 0.14) }]}><GoalsGlyph /></View>
      <View style={s.flex}>
        <Text style={s.title}>Goals</Text>
        <Text numberOfLines={1} style={t.small}>{sub}</Text>
      </View>
      <Chevron />
    </Pressable>
  );
}

/** The card on Nora's desk: his goals, and why she cares about them. */
export function GoalsCard() {
  const sub = useGoalsLine('');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Your goals. Nora uses these to plan your days. ${sub}`} accessibilityHint="Opens your goals"
      onPress={openGoals} style={({ pressed }) => [s.row, s.card, pressed && { backgroundColor: SURF.pressed }]}>
      <View style={[s.mark, { backgroundColor: tint(MISSION, 0.14) }]}><GoalsGlyph /></View>
      <View style={s.flex}>
        <Text style={s.title}>Your goals</Text>
        <Text numberOfLines={2} style={t.small}>Nora uses these to plan your days.</Text>
        {sub ? <Text numberOfLines={1} style={[t.small, { color: C.faint }]}>{sub}</Text> : null}
      </View>
      <Chevron />
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, borderCurve: 'continuous', backgroundColor: SURF.card },
  card: { backgroundColor: SURF.group },
  mark: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: F.medium, fontSize: 16, lineHeight: 22, color: C.text },
});
