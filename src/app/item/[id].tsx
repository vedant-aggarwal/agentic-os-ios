import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { ItemCard } from '@/components/ItemCard';
import { Button, Card, Chip, ErrorText, Label, Muted } from '@/components/ui';
import { authedSource, getItem, getPostOptions, playUrl, postItem } from '@/lib/net';
import type { Item, PostOptions } from '@/lib/types';
import { c } from '@/theme';

type Src = { uri: string; headers?: Record<string, string> };

function fmt(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item, setItem] = useState<Item | null>(null);
  const [sheet, setSheet] = useState<Src | null>(null);
  const [poster, setPoster] = useState<Src | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getItem(String(id));
      setItem(res.item);
      const enc = encodeURIComponent(res.item.id);
      if (res.item.hasSheet) setSheet(await authedSource(`/items/${enc}/sheet.jpg`));
      if (res.item.hasPoster) setPoster(await authedSource(`/items/${enc}/poster.jpg?v=${encodeURIComponent(res.item.updatedAt)}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // While the PC works on it, refresh every 10 s.
  const live = item && ['processing', 'posting', 'received', 'fetching', 'analyzing'].includes(item.status);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [live, load]);

  if (error && !item) return <ErrorText>{error}</ErrorText>;
  if (!item) return <Muted style={{ padding: 16 }}>Loading…</Muted>;

  const update = (next: Item) => {
    setItem(next);
    setTimeout(load, 1500);
  };

  return (
    <ScrollView contentContainerStyle={s.wrap}>
      <ItemCard item={item} onChange={update} detail />
      {item.hasVideo || poster ? <Preview item={item} poster={poster} /> : null}
      {item.status === 'ready' ? <PostCard item={item} onPosted={update} /> : null}
      {item.result?.caption ? (
        <Card>
          <Label>Caption</Label>
          <Text style={s.body} selectable>{item.result.caption}</Text>
        </Card>
      ) : null}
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
        <Muted>Target: {item.targetId}{item.account ? ` · @${item.account}` : ''}</Muted>
        {item.session?.link ? (
          <Pressable onPress={() => Linking.openURL(item.session!.link!)}>
            <Text style={s.link}>T3 Code session ({item.session.purpose}, {item.session.status})</Text>
          </Pressable>
        ) : null}
        {item.post?.url ? (
          <Pressable onPress={() => Linking.openURL(item.post!.url!)}>
            <Text style={s.link}>Open the post</Text>
          </Pressable>
        ) : null}
        <Muted>{item.id}</Muted>
      </Card>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </ScrollView>
  );
}

function Preview({ item, poster }: { item: Item; poster: Src | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function play() {
    setBusy(true);
    setError(null);
    try {
      await Linking.openURL(await playUrl(item.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <Label>{item.hasVideo ? 'Finished reel' : 'Shared image'}</Label>
      {poster ? (
        <Pressable onPress={item.hasVideo ? play : undefined}>
          <Image source={poster} style={s.poster} contentFit="cover" />
          {item.hasVideo ? (
            <View style={s.playBadge}>
              <Text style={s.playText}>▶</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
      {item.hasVideo ? <Button title="Play" kind="secondary" onPress={play} busy={busy} /> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Card>
  );
}

function PostCard({ item, onPosted }: { item: Item; onPosted: (i: Item) => void }) {
  const [opts, setOpts] = useState<PostOptions | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [at, setAt] = useState<string>('next');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getPostOptions(item.id)
      .then((o) => {
        setOpts(o);
        const t = o.targets.find((x) => x.id === o.defaultTarget) || o.targets[0];
        if (t) {
          setTarget(t.id);
          setAt(t.slots[0] || 'now');
        }
      })
      .catch((e) => setError((e as Error).message));
  }, [item.id]);

  const t = opts?.targets.find((x) => x.id === target) || null;

  function pick(id: string) {
    const next = opts?.targets.find((x) => x.id === id);
    setTarget(id);
    setAt(next?.slots[0] || 'now');
  }

  const whenLabel = (v: string) => (v === 'now' ? (t?.via === 'realflow' ? 'In 15 min' : 'Now') : fmt(v));

  function confirm() {
    if (!t) return;
    const via = t.via === 'realflow' ? 'RealFlow schedules it' : 'A T3 session posts it with the logged-in browser';
    Alert.alert('Post this reel?', `${t.label}\n${whenLabel(at)}\n\n${via}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Post', onPress: send },
    ]);
  }

  async function send() {
    if (!t) return;
    setBusy(true);
    setError(null);
    try {
      const res = await postItem(item.id, t.id, at);
      onPosted(res.item);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Label>Post</Label>
      {item.post?.status === 'failed' && item.post.error ? <ErrorText>Last try failed: {item.post.error}</ErrorText> : null}
      {!opts ? <Muted>Loading accounts…</Muted> : null}
      {opts ? (
        <>
          <Muted>Account</Muted>
          <View style={s.chips}>
            {opts.targets.map((x) => (
              <Chip key={x.id} label={x.label} selected={x.id === target} onPress={() => pick(x.id)} />
            ))}
          </View>
          <Muted>When</Muted>
          <View style={s.chips}>
            {[...(t?.slots || []), 'now'].map((v) => (
              <Chip key={v} label={whenLabel(v)} selected={v === at} onPress={() => setAt(v)} />
            ))}
          </View>
          {t?.via === 'realflow' && t.id === 'norrita.ai' ? <Muted>norrita.ai: max 4 reels a day; times shown are free slots.</Muted> : null}
          <Button title="Post" onPress={confirm} busy={busy} disabled={!t} />
        </>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Card>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 12 },
  sheet: { width: '100%', aspectRatio: 1, borderRadius: 8, backgroundColor: c.card2 },
  poster: { width: '60%', aspectRatio: 9 / 16, alignSelf: 'center', borderRadius: 10, backgroundColor: c.card2 },
  playBadge: { position: 'absolute', top: '45%', alignSelf: 'center', width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  playText: { color: '#fff', fontSize: 24, marginLeft: 4 },
  body: { color: c.text, fontSize: 15 },
  link: { color: c.accent, fontSize: 15 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
