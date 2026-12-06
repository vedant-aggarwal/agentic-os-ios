import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SURF, t } from '@/aspects/kit';
import { NGlyph } from '@/nora/parts';
import { C, F } from '@/theme';
import { Chevron } from '@/today2/parts';

// Home's row for Nora's desk, under her Calls row: what the desk holds. Opens the desk (route /nora/desk). It used to
// count her offers; they left the desk on 2026-12-06, so the row fetches nothing.

export const openDesk = () => router.push('/nora/desk' as Href);

const SUB = 'Her jobs, what she remembers, how often she nudges';

export function DeskEntry() {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Nora's desk. ${SUB}`} accessibilityHint="Opens Nora's desk"
      onPress={openDesk} style={({ pressed }) => [s.row, pressed && { backgroundColor: SURF.pressed }]}>
      <View style={s.mark}>
        <NGlyph name="sparkle" size={18} color={C.textSoft} />
      </View>
      <View style={s.flex}>
        <Text style={s.title}>Nora&apos;s desk</Text>
        <Text style={t.small}>{SUB}</Text>
      </View>
      <Chevron />
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, borderCurve: 'continuous', backgroundColor: SURF.card },
  mark: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: SURF.raised },
  title: { fontFamily: F.medium, fontSize: 16, lineHeight: 22, color: C.text },
});
