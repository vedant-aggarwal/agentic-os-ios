import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { ItemCard } from '@/components/ItemCard';
import { Card, ErrorText, Label, Muted } from '@/components/ui';
import { authedSource, getItem } from '@/lib/net';
import type { Item } from '@/lib/types';
import { c } from '@/theme';

export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item, setItem] = useState<Item | null>(null);
  const [sheet, setSheet] = useState<{ uri: string; headers?: Record<string, string> } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getItem(String(id));
      setItem(res.item);
      if (res.item.hasSheet) setSheet(await authedSource(`/items/${encodeURIComponent(res.item.id)}/sheet.jpg`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!item) return <Muted style={{ padding: 16 }}>Loading…</Muted>;

  return (
    <ScrollView contentContainerStyle={s.wrap}>
      <ItemCard item={item} onChange={setItem} detail />
      {sheet ? (
        <Card>
          <Label>Frame sheet</Label>
          <Image source={sheet} style={s.sheet} contentFit="contain" />
        </Card>
      ) : null}
      {item.idea?.plan ? (
        <Card>
          <Label>Plan</Label>
          <Text style={s.body}>{item.idea.plan}</Text>
          {item.idea.estimateCredits != null ? <Muted>Estimate: {item.idea.estimateCredits} credits</Muted> : null}
          {item.idea.comparedWith?.length ? <Muted>Compared with: {item.idea.comparedWith.join(', ')}</Muted> : null}
        </Card>
      ) : null}
      {item.note ? (
        <Card>
          <Label>Your feedback</Label>
          <Text style={s.body}>{item.note}</Text>
        </Card>
      ) : null}
      <Card>
        <Label>Details</Label>
        {item.url ? <Text style={s.body} selectable>{item.url}</Text> : null}
        <Muted>Process: {item.process} · Target: {item.targetId}</Muted>
        {item.hasVideo ? <Muted>Finished reel is ready on the PC.</Muted> : null}
        <Muted>{item.id}</Muted>
      </Card>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 12 },
  sheet: { width: '100%', aspectRatio: 1, borderRadius: 8, backgroundColor: c.card2 },
  body: { color: c.text, fontSize: 15 },
});
