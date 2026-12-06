import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { C, F } from '@/theme';
import type { T3State, T3Thread } from '../types';
import { ago } from './format';
import { LiveDot } from './LiveDot';
import { Press } from './Press';
import { LEAD, NEEDS, T } from './tokens';

// T3 Code in the hub, read-only: the status line ("T3 Code · 3 working · 1 needs you") and one row per thread that is
// working or waiting on him. Tapping a row shows its newest message under it; nothing is ever sent to a thread.

export const t3Word = (t: T3Thread) => (t.status === 'needs_you' ? 'Needs you' : 'Working');

/** "T3 Code · 3 working · 1 needs you"; "T3 Code isn't running" when it's closed on the PC. */
export function t3Line(st: T3State | null, error: string | null): { lead: string; rest: string[]; needs: boolean } {
  if (!st) return { lead: error ? 'Can’t reach T3 Code' : 'Checking T3 Code', rest: [], needs: false };
  if (!st.status.running) return { lead: 'T3 Code isn’t running', rest: [], needs: false };
  const { working, needsYou } = st.status;
  const rest = [
    ...(working ? [`${working} working`] : []),
    ...(needsYou ? [`${needsYou} needs you`] : []),
  ];
  return { lead: 'T3 Code', rest: rest.length ? rest : ['idle'], needs: needsYou > 0 };
}

/** One T3 thread: state dot, title, where and what state, its age; a tap opens its newest message below. */
export function T3Row({ thread: t }: { thread: T3Thread }) {
  const [open, setOpen] = useState(false);
  const needs = t.status === 'needs_you';
  const where = [t.project, t.subagent ? 'subtask' : null].filter(Boolean).join(' · ');
  const canOpen = !!t.lastMessage;
  return (
    <Press onPress={() => { if (canOpen) setOpen((v) => !v); }} disabled={!canOpen} style={s.row}
      accessibilityLabel={[t.title, t3Word(t), where, ago(t.updatedAt)].filter(Boolean).join(', ')}
      accessibilityHint={canOpen ? (open ? 'Hides its last message' : 'Shows its last message') : undefined}
      accessibilityState={{ expanded: canOpen ? open : undefined }}>
      <View style={s.top}>
        <View style={s.lead}><LiveDot tone={needs ? 'needs' : 'live'} pulse={!needs} /></View>
        <View style={s.mid}>
          <Text numberOfLines={2} style={T.row}>{t.title}</Text>
          <Text style={[T.sub, { color: needs ? NEEDS : C.muted }]}>{[t3Word(t), where].filter(Boolean).join(' · ')}</Text>
        </View>
        <Text style={[T.meta, s.age]}>{ago(t.updatedAt)}</Text>
      </View>
      {open && t.lastMessage ? (
        <View style={s.last}>
          <Text style={s.lastWho}>{t.lastRole === 'user' ? 'You' : 'Agent'}</Text>
          <Text selectable style={s.lastText}>{t.lastMessage}</Text>
        </View>
      ) : null}
    </Press>
  );
}

const s = StyleSheet.create({
  row: { minHeight: 56, paddingVertical: 8, justifyContent: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lead: { width: LEAD, alignItems: 'center', justifyContent: 'center' },
  mid: { flex: 1, minWidth: 0 },
  age: { textAlign: 'right' },
  last: {
    marginTop: 8, marginLeft: LEAD + 12, padding: 12, borderRadius: 14, gap: 4,
    backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.09)',
  },
  lastWho: { fontFamily: F.semibold, fontSize: 12, lineHeight: 16, color: C.faint },
  lastText: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: C.textSoft },
});
