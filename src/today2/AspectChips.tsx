import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { haptic, SURF, t } from '@/aspects/kit/tokens';
import { ASPECT_KEYS, ASPECT_NAME } from '@/lib/aspects';
import type { AspectProgress } from '@/lib/today';
import { ASPECT_COLOR, C, F, type AspectKey } from '@/theme';
import { useSwipeBlock } from './DaySwipe';

/** The nine aspects as a row of chips under the day's head, each with the day's count for it (the same numbers as
 *  the section rings and the hero); a tap opens that aspect's page. Scrolls sideways without moving the day. */
export function AspectChips({ counts, onOpen }: { counts: AspectProgress; onOpen: (key: AspectKey) => void }) {
  const block = useSwipeBlock();
  return (
    <View style={s.wrap}>
      <ScrollView horizontal block={block} showsHorizontalScrollIndicator={false} contentContainerStyle={s.row}>
        {ASPECT_KEYS.map((k) => {
          const p = counts[k];
          const count = p?.total ? `${p.done}/${p.total}` : null;
          return (
            <Pressable key={k} accessibilityRole="button" accessibilityLabel={`${ASPECT_NAME[k]}${p?.total ? `, ${p.done} of ${p.total} done` : ''}`}
              accessibilityHint="Opens the page" onPress={() => { haptic.tick(); onOpen(k); }}
              style={({ pressed }) => [s.chip, pressed && { backgroundColor: SURF.pressed }]}>
              <View style={[s.dot, { backgroundColor: ASPECT_COLOR[k] }]} />
              <Text style={s.name}>{ASPECT_NAME[k]}</Text>
              {count ? <Text style={[s.count, t.num]}>{count}</Text> : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginHorizontal: -16 },
  row: { paddingHorizontal: 16, gap: 8 },
  chip: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: 22,
    backgroundColor: SURF.card,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  name: { fontFamily: F.medium, fontSize: 15, lineHeight: 20, color: C.text },
  count: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: C.muted },
});
