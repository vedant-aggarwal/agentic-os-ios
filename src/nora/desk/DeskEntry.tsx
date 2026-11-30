import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SURF, t, tint } from '@/aspects/kit';
import { desk, isOffer } from '@/lib/noraDesk';
import { NGlyph, NORA } from '@/nora/parts';
import { useNora } from '@/nora/state';
import { C, F } from '@/theme';
import { Chevron, NORA_TEXT } from '@/today2/parts';

// Home's row for Nora's desk, under her Calls row: how many offers wait on him, else what the desk holds. Opens the
// desk (route /nora/desk). Reads her cards when Home opens and each minute while it stays open.

export const openDesk = () => router.push('/nora/desk' as Href);

export function DeskEntry() {
  const homeOpen = useNora().home;
  const [waiting, setWaiting] = useState<number | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  useEffect(() => {
    if (!homeOpen) return;
    let on = true;
    const read = () => desk.cards().then((r) => {
      if (!on) return;
      const open = r.cards.filter((c) => isOffer(c) && !c.answered && c.state !== 'installed');
      setWaiting(open.length);
      setFirst(open[0] ? (open[0].noticed && open[0].offer ? open[0].noticed : open[0].title) : null);
    }, () => {});
    void read();
    const id = setInterval(read, 60_000);
    return () => { on = false; clearInterval(id); };
  }, [homeOpen]);
  const n = waiting ?? 0;
  const sub = n ? (n === 1 ? `1 offer: ${first ?? ''}` : `${n} offers waiting on you`) : 'Her jobs, what she remembers, how often she nudges';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Nora's desk. ${sub}`} accessibilityHint="Opens Nora's desk"
      onPress={openDesk} style={({ pressed }) => [s.row, pressed && { backgroundColor: SURF.pressed }]}>
      <View style={[s.mark, n ? { backgroundColor: tint(NORA, 0.16) } : null]}>
        <NGlyph name="sparkle" size={18} color={n ? NORA : C.textSoft} />
      </View>
      <View style={s.flex}>
        <Text style={s.title}>Nora&apos;s desk</Text>
        <Text numberOfLines={1} style={[t.small, n ? { color: NORA_TEXT } : null]}>{sub}</Text>
      </View>
      {n ? <View style={s.badge}><Text style={[s.badgeText, t.num]}>{n > 99 ? '99+' : n}</Text></View> : null}
      <Chevron />
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, borderCurve: 'continuous', backgroundColor: SURF.card },
  mark: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: SURF.raised },
  title: { fontFamily: F.medium, fontSize: 16, lineHeight: 22, color: C.text },
  badge: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: NORA },
  badgeText: { fontFamily: F.semibold, fontSize: 13, lineHeight: 16, color: '#fff' },
});
