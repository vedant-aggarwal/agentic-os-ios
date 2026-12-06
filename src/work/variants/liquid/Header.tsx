import { StyleSheet, Text, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { C, F } from '@/theme';
import { t3Line } from '../../ui/t3';
import type { HeaderProps } from '../types';
import { useClock } from './motion';
import { LIVE, NEEDS } from './palette';

// The Work head in Liquid: the title, then T3 Code's status line in a frosted strip ("T3 Code · 3 working · 1 needs
// you") with a dot that breathes while threads work or wait. The strip wraps rather than cut a number off on a
// narrow phone. The Claude and Codex limit capsules came from Orca and left with it; Vessel.tsx still draws them for
// whenever a new source of those numbers exists.

export function LiquidHeader({ t3, t3Error }: HeaderProps) {
  const { t } = useClock();
  const line = t3Line(t3, t3Error);
  const working = t3?.status.running ? t3.status.working : 0;
  const waiting = t3?.status.running ? t3.status.needsYou : 0;
  const dot = !t3 ? 'rgba(255,255,255,0.4)' : !t3.status.running ? 'rgba(255,255,255,0.3)' : waiting ? NEEDS : working ? LIVE : 'rgba(255,255,255,0.5)';
  const label = [line.lead, ...line.rest].join(', ');
  return (
    <View style={s.header}>
      <Text accessibilityRole="header" style={s.title}>Work</Text>
      <View style={s.strip} accessible accessibilityLabel={label}>
        <View style={s.glint} />
        <BreathDot color={dot} on={working + waiting > 0} clock={t} />
        <Text style={s.text}>
          <Text style={s.lead}>{line.lead}</Text>
          {line.rest.map((r) => (
            <Text key={r} style={[s.rest, line.needs && r.endsWith('needs you') && s.wait]}>{`  ·  ${r}`}</Text>
          ))}
        </Text>
      </View>
      {t3?.error ? <Text style={s.note}>{t3.error}</Text> : null}
    </View>
  );
}

/** The status dot: it breathes while threads work or wait, three slow breaths a lap. */
function BreathDot({ color, on, clock }: { color: string; on: boolean; clock: SharedValue<number> }) {
  const halo = useAnimatedStyle(() => {
    const b = on ? 0.5 - 0.5 * Math.cos(clock.value * Math.PI * 6) : 0.25;
    return { opacity: 0.1 + 0.36 * b, transform: [{ scale: 0.7 + 0.6 * b }] };
  });
  return (
    <View style={s.dotBox}>
      <Animated.View style={[s.dotHalo, { backgroundColor: color }, halo]} />
      <View style={[s.dotCore, { backgroundColor: color }, on && { boxShadow: `0 0 8px ${color}` }]} />
    </View>
  );
}

const s = StyleSheet.create({
  header: { paddingBottom: 26, gap: 14 },
  title: { fontFamily: F.semibold, fontSize: 32, lineHeight: 38, letterSpacing: -0.9, color: C.text },
  strip: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 10, paddingLeft: 14, paddingRight: 16, borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.16)',
    boxShadow: '0 6px 18px rgba(0,0,0,0.22)',
  },
  glint: { position: 'absolute', top: 0, left: 22, right: 22, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.32)' },
  text: { flex: 1, fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: C.muted },
  lead: { fontFamily: F.semibold, color: C.textSoft },
  rest: { fontFamily: F.medium, color: C.muted, fontVariant: ['tabular-nums'] },
  wait: { color: NEEDS },
  note: { fontFamily: F.regular, fontSize: 13, lineHeight: 18, color: C.faint },
  dotBox: { width: 8, height: 8, alignItems: 'center', justifyContent: 'center' },
  dotHalo: { position: 'absolute', width: 18, height: 18, borderRadius: 9 },
  dotCore: { width: 8, height: 8, borderRadius: 4 },
});
