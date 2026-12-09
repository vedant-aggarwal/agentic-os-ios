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

// Times for Schedule are picked in IST (both RealFlow Instagram accounts post on IST).
const IST_MS = 5.5 * 3600_000;
const istDay = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istMinutes = (ms: number) => {
  const d = new Date(ms + IST_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const pad = (n: number) => String(n).padStart(2, '0');
const isoIst = (day: string, minutes: number) => `${day}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00+05:30`;
const hhmm = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  return `${((h + 11) % 12) + 1}:${pad(minutes % 60)} ${h < 12 ? 'AM' : 'PM'}`;
};
function nextDays(n: number, nowMs: number) {
  const today = istDay(nowMs);
  return Array.from({ length: n }, (_, i) => {
    const day = istDay(Date.parse(today + 'T12:00:00+05:30') + i * 86400_000);
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(day + 'T12:00:00+05:30').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
    return { day, label };
  });
}

function PostCard({ item, onPosted }: { item: Item; onPosted: (i: Item) => void }) {
  const [opts, setOpts] = useState<PostOptions | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [day, setDay] = useState(() => istDay(nowMs));
  const [minutes, setMinutes] = useState(() => Math.min(23 * 60 + 45, Math.ceil((istMinutes(nowMs) + 30) / 15) * 15));
  const [busy, setBusy] = useState<'now' | 'schedule' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep "now" fresh for the too-soon check without reading the clock during render.
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    getPostOptions(item.id)
      .then((o) => {
        setOpts(o);
        const t = o.targets.find((x) => x.id === o.defaultTarget) || o.targets[0];
        if (t) setTarget(t.id);
      })
      .catch((e) => setError((e as Error).message));
  }, [item.id]);

  const t = opts?.targets.find((x) => x.id === target) || null;
  const realflow = (opts?.targets || []).filter((x) => x.via === 'realflow');
  const shown = scheduling ? realflow : opts?.targets || [];

  function pickSlot(iso: string) {
    const ms = Date.parse(iso);
    setDay(istDay(ms));
    setMinutes(istMinutes(ms));
  }

  function openSchedule() {
    setError(null);
    const rt = t?.via === 'realflow' ? t : realflow[0];
    if (!rt) {
      setError('No RealFlow account is set up for scheduling.');
      return;
    }
    setTarget(rt.id);
    if (rt.slots[0]) pickSlot(rt.slots[0]);
    setScheduling(true);
  }

  // Minutes wrap within the chosen day; steps of 15 minutes or an hour.
  const step = (d: number) => setMinutes((m) => Math.min(23 * 60 + 45, Math.max(0, m + d)));
  const at = isoIst(day, minutes);
  const tooSoon = Date.parse(at) < nowMs + 5 * 60_000;

  function confirmNow() {
    if (!t) return;
    const how = t.via === 'realflow' ? 'RealFlow publishes it in about 3 minutes, after the upload.' : 'A T3 session posts it now with the logged-in browser.';
    Alert.alert('Post now?', `${t.label}\n\n${how}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Post now', onPress: () => send('now') },
    ]);
  }

  function confirmSchedule() {
    if (!t) return;
    Alert.alert('Schedule this reel?', `${t.label}\n${fmt(at)} IST\n\nRealFlow publishes it at that time.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Schedule', onPress: () => send('schedule') },
    ]);
  }

  async function send(kind: 'now' | 'schedule') {
    if (!t) return;
    setBusy(kind);
    setError(null);
    try {
      const res = await postItem(item.id, t.id, kind === 'now' ? 'now' : at);
      onPosted(res.item);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <Label>{scheduling ? 'Schedule with RealFlow' : 'Post'}</Label>
      {item.post?.status === 'failed' && item.post.error ? <ErrorText>Last try failed: {item.post.error}</ErrorText> : null}
      {!opts ? <Muted>Loading accounts…</Muted> : null}
      {opts ? (
        <>
          <Muted>Account</Muted>
          <View style={s.chips}>
            {shown.map((x) => (
              <Chip key={x.id} label={x.label} selected={x.id === target} onPress={() => setTarget(x.id)} />
            ))}
          </View>
          {scheduling && t ? (
            <>
              {t.slots.length ? (
                <>
                  <Muted>Free slots</Muted>
                  <View style={s.chips}>
                    {t.slots.map((v) => (
                      <Chip key={v} label={fmt(v)} selected={v === at} onPress={() => pickSlot(v)} />
                    ))}
                  </View>
                </>
              ) : null}
              <Muted>Day</Muted>
              <View style={s.chips}>
                {nextDays(7, nowMs).map((d) => (
                  <Chip key={d.day} label={d.label} selected={d.day === day} onPress={() => setDay(d.day)} />
                ))}
              </View>
              <Muted>Time (IST)</Muted>
              <View style={s.stepper}>
                <Chip label="−1h" selected={false} onPress={() => step(-60)} />
                <Chip label="−15m" selected={false} onPress={() => step(-15)} />
                <Text style={s.time}>{hhmm(minutes)}</Text>
                <Chip label="+15m" selected={false} onPress={() => step(15)} />
                <Chip label="+1h" selected={false} onPress={() => step(60)} />
              </View>
              {tooSoon ? <Muted>Pick a time at least 5 minutes from now.</Muted> : null}
              {t.id === 'norrita.ai' ? <Muted>norrita.ai: max 4 reels a day; a 5th is refused unless the item is marked Post today.</Muted> : null}
              <Button title={`Schedule · ${fmt(at)}`} onPress={confirmSchedule} busy={busy === 'schedule'} disabled={tooSoon} />
              <Button title="Back" kind="secondary" onPress={() => setScheduling(false)} />
            </>
          ) : (
            <View style={s.row}>
              <Button title="Post now" onPress={confirmNow} busy={busy === 'now'} disabled={!t} style={s.half} />
              <Button title="Schedule" kind="secondary" onPress={openSchedule} disabled={!realflow.length} style={s.half} />
            </View>
          )}
          {!scheduling && t && t.via !== 'realflow' ? <Muted>Schedule is for the RealFlow Instagram accounts.</Muted> : null}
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
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  time: { color: c.text, fontSize: 20, fontWeight: '700', minWidth: 92, textAlign: 'center' },
  row: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
});
