import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, ErrorText, Muted, Pill } from '@/components/ui';
import { itemAction } from '@/lib/net';
import type { Item } from '@/lib/types';
import { c, statusColor } from '@/theme';

const DONE = ['skipped', 'saved', 'scheduled', 'failed'];
const STARTABLE = ['received', 'fetched', 'idea', 'held', 'skipped'];

export function itemTitle(i: Item) {
  return i.idea?.name || i.fileName || i.url || i.id;
}

export function ItemCard({ item, onChange, detail }: { item: Item; onChange: (i: Item) => void; detail?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(action: 'start' | 'skip' | 'post-today') {
    setBusy(action);
    setError(null);
    try {
      const res = await itemAction(item.id, action);
      if (res && 'item' in res && res.item) onChange(res.item);
      else
        onChange({
          ...item,
          ...(action === 'skip' ? { status: 'skipped' as const } : action === 'start' ? { status: 'queued' as const, dontMake: false } : { postToday: true }),
        });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const isContent = item.targetId === 'content-os';
  const canStart = isContent && (STARTABLE.includes(item.status) || item.dontMake);
  const canSkip = isContent && !DONE.includes(item.status);
  const canToday = isContent && !item.postToday && !['skipped', 'saved', 'failed', 'scheduled'].includes(item.status);

  return (
    <Card>
      <Pressable onPress={() => !detail && router.push({ pathname: '/item/[id]', params: { id: item.id } })} style={{ gap: 6 }}>
        <View style={s.head}>
          <Pill text={item.status} color={statusColor[item.status] || c.muted} />
          {item.account ? <Muted>@{item.account}</Muted> : null}
          {item.postToday ? <Muted>· post today</Muted> : null}
          {item.dontMake ? <Muted>· don&apos;t make</Muted> : null}
          <Muted style={{ marginLeft: 'auto' }}>{when(item.createdAt)}</Muted>
        </View>
        <Text style={s.title} numberOfLines={detail ? undefined : 2}>{itemTitle(item)}</Text>
        {item.idea ? (
          <View style={{ gap: 4 }}>
            <Text style={s.body}><Text style={s.k}>Replace: </Text>{item.idea.replace}</Text>
            <Text style={s.body} numberOfLines={detail ? undefined : 3}>{item.idea.summary}</Text>
          </View>
        ) : null}
        {item.hold ? <Muted>Held: {item.hold}</Muted> : null}
        {item.scheduledAt ? <Muted>Scheduled {new Date(item.scheduledAt).toLocaleString()}</Muted> : null}
        {item.error ? <ErrorText>{item.error}</ErrorText> : null}
      </Pressable>
      {canStart || canSkip || canToday ? (
        <View style={s.actions}>
          {canStart ? <Button title="Start" onPress={() => act('start')} busy={busy === 'start'} style={s.btn} /> : null}
          {canSkip ? <Button title="Don't make this" kind="secondary" onPress={() => act('skip')} busy={busy === 'skip'} style={s.btn} /> : null}
          {canToday ? <Button title="Post today" kind="secondary" onPress={() => act('post-today')} busy={busy === 'post-today'} style={s.btn} /> : null}
        </View>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Card>
  );
}

function when(iso: string) {
  const d = new Date(iso);
  if (isNaN(+d)) return '';
  const mins = Math.round((Date.now() - +d) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)}h`;
  return d.toLocaleDateString();
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { color: c.text, fontSize: 16, fontWeight: '600' },
  body: { color: c.text, fontSize: 14 },
  k: { color: c.muted, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: { flexGrow: 1, paddingVertical: 10 },
});
