import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, ErrorText, Muted, Pill } from '@/components/ui';
import { itemAction } from '@/lib/net';
import { canProcess, displayStatus, processNow, statusKey } from '@/lib/process';
import type { Item } from '@/lib/types';
import { c, statusColor } from '@/theme';

const DONE = ['skipped', 'saved', 'scheduled', 'failed', 'processing', 'ready', 'posting', 'posted'];
const STARTABLE = ['received', 'fetched', 'idea', 'held', 'skipped'];

export function itemTitle(i: Item) {
  return i.result?.title || i.idea?.name || i.fileName || i.url || i.id;
}

export function ItemCard({ item, onChange, detail }: { item: Item; onChange: (i: Item) => void; detail?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onProcess() {
    setBusy('process');
    setError(null);
    try {
      const next = await processNow(item);
      if (next) onChange(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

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
  const showProcess = canProcess(item) && !(item.status === 'ready' && !detail);
  const canStart = isContent && !showProcess && (STARTABLE.includes(item.status) || item.dontMake);
  const canSkip = isContent && !DONE.includes(item.status);
  const canToday = isContent && !item.postToday && !['skipped', 'saved', 'failed', 'scheduled', 'posting', 'posted'].includes(item.status);
  const sessionLink = item.session?.link && ['processing', 'posting'].includes(item.status) ? item.session.link : null;

  return (
    <Card>
      <Pressable onPress={() => !detail && router.push({ pathname: '/item/[id]', params: { id: item.id } })} style={{ gap: 6 }}>
        <View style={s.head}>
          <Pill text={displayStatus(item)} color={statusColor[statusKey(item)] || c.muted} />
          {item.kind === 'image' ? <Muted>image</Muted> : null}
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
        {item.status === 'processing' ? <Muted>A T3 Code session on the PC is making this reel{item.session?.paidBudgetInr ? ` (paid up to Rs ${item.session.paidBudgetInr})` : ' (free tools)'}.</Muted> : null}
        {item.status === 'ready' ? <Muted>Ready. Open it to preview and post.</Muted> : null}
        {item.post?.at && ['posting', 'posted'].includes(item.status) ? <Muted>{item.status === 'posting' ? 'Posting' : 'Posted'}{item.post.target ? ` to ${item.post.target}` : ''} · {new Date(item.post.at).toLocaleString()}</Muted> : null}
        {item.scheduledAt && !item.post ? <Muted>Scheduled {new Date(item.scheduledAt).toLocaleString()}</Muted> : null}
        {item.error ? <ErrorText>{item.error}</ErrorText> : null}
      </Pressable>
      {showProcess || sessionLink || (item.status === 'ready' && !detail) ? (
        <View style={s.actions}>
          {showProcess ? <Button title={item.status === 'failed' ? 'Process again' : item.status === 'ready' ? 'Make again' : 'Process now'} kind={item.status === 'ready' ? 'secondary' : 'primary'} onPress={onProcess} busy={busy === 'process'} style={s.btn} /> : null}
          {item.status === 'ready' && !detail ? <Button title="Preview & Post" onPress={() => router.push({ pathname: '/item/[id]', params: { id: item.id } })} style={s.btn} /> : null}
          {sessionLink ? <Button title="Open session" kind="secondary" onPress={() => Linking.openURL(sessionLink)} style={s.btn} /> : null}
        </View>
      ) : null}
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
