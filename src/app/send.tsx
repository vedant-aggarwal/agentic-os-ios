import { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useShareIntentContext, type ShareIntent } from 'expo-share-intent';
import { Button, Card, Chip, Choice, ErrorText, Field, Label, Muted, Progress, ToggleRow } from '@/components/ui';
import { ApiError, fetchTargets, share } from '@/lib/net';
import * as store from '@/lib/store';
import { uploadFile } from '@/lib/upload';
import type { Item, Target, TargetsResponse } from '@/lib/types';
import { c } from '@/theme';

type Payload = {
  url: string | null;
  text: string | null;
  files: { uri: string; name: string; mime: string; size: number | null }[];
};

function toPayload(si: ShareIntent | null): Payload | null {
  if (!si) return null;
  const files = (si.files || []).map((f) => ({
    uri: f.path.startsWith('file://') || f.path.includes('://') ? f.path : 'file://' + f.path,
    name: f.fileName || f.path.split('/').pop() || 'file',
    mime: f.mimeType || 'application/octet-stream',
    size: f.size ?? null,
  }));
  const text = si.text?.trim() || null;
  const url = si.webUrl || (text && /^https?:\/\/\S+$/i.test(text) ? text : null);
  if (!files.length && !url && !text) return null;
  return { url, text: url && text === url ? null : text, files };
}

const kindOf = (p: Payload) => (p.files.length ? 'file' : p.url ? 'url' : 'text');

export default function Send() {
  const { shareIntent, resetShareIntent } = useShareIntentContext();
  const [payload, setPayload] = useState<Payload | null>(() => toPayload(shareIntent));
  const [paired, setPaired] = useState<boolean | null>(null);
  const [data, setData] = useState<TargetsResponse | null>(null);
  const [offline, setOffline] = useState(false);
  const [pins, setPinsState] = useState<string[]>([]);
  const [hideSendToPc, setHide] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  // Keep a copy: the share intent can be reset while a send is still running.
  useEffect(() => {
    const p = toPayload(shareIntent);
    if (p) setPayload(p);
  }, [shareIntent]);

  const load = useCallback(async () => {
    const token = await store.getToken();
    setPaired(!!token);
    setPinsState(await store.getPins());
    setHide(await store.getHideSendToPc());
    const cached = await store.getCachedTargets();
    if (cached) setData(cached);
    if (!token) return;
    try {
      const res = await fetchTargets();
      if (res.data) setData(res.data);
      setOffline(res.offline);
    } catch {
      /* 401 handled by the layout */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const targets = useMemo(() => {
    const list = (data?.targets || []).filter((t) => {
      if (t.type !== 'send-to-pc') return true;
      return !hideSendToPc && data?.settings?.sendToPc !== false;
    });
    const pinned = pins.map((id) => list.find((t) => t.id === id)).filter(Boolean) as Target[];
    return [...pinned, ...list.filter((t) => !pins.includes(t.id))];
  }, [data, pins, hideSendToPc]);

  async function togglePin(id: string) {
    let next = pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id];
    if (next.length > store.MAX_PINS) next = next.slice(next.length - store.MAX_PINS);
    setPinsState(next);
    await store.setPins(next);
  }

  function finish() {
    resetShareIntent();
    setPayload(null);
    router.replace('/');
  }

  if (paired === false) {
    return (
      <View style={s.wrap}>
        <Card>
          <Text style={s.h1}>Pair with your PC first</Text>
          <Muted>The shared item stays here while you pair.</Muted>
          <Button title="Pair now" onPress={() => router.push({ pathname: '/pair', params: { next: 'send' } })} />
        </Card>
      </View>
    );
  }

  if (!payload) {
    return (
      <View style={s.wrap}>
        <Card>
          <Text style={s.h1}>Nothing to send</Text>
          <Muted>Use the iOS share sheet in any app and pick Share.</Muted>
          <Button title="Go to items" kind="secondary" onPress={() => router.replace('/')} />
        </Card>
      </View>
    );
  }

  const kind = kindOf(payload);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
        <Card>
          <Label>Sharing</Label>
          {payload.url ? <Text style={s.body} numberOfLines={3}>{payload.url}</Text> : null}
          {payload.text ? <Text style={s.body} numberOfLines={4}>{payload.text}</Text> : null}
          {payload.files.map((f) => (
            <Text key={f.uri} style={s.body} numberOfLines={1}>
              {f.name} {f.size ? `· ${fmtSize(f.size)}` : ''}
            </Text>
          ))}
        </Card>

        {offline ? <Muted>Offline: showing the saved target list.</Muted> : null}
        {!data ? <Muted>Loading targets…</Muted> : null}

        {targets.map((t) => {
          const fits = t.accepts.includes(kind as any) && t.enabled;
          const open = selected === t.id;
          const pinned = pins.includes(t.id);
          return (
            <Card key={t.id} style={!fits ? { opacity: 0.45 } : undefined}>
              <Pressable onPress={() => fits && setSelected(open ? null : t.id)} style={s.targetHead}>
                <View style={{ flex: 1 }}>
                  <Text style={s.targetTitle}>{t.label}</Text>
                  <Muted>{!t.enabled ? 'Off on the PC' : !fits ? `Doesn't take ${kind}` : t.description || ''}</Muted>
                </View>
                <Pressable onPress={() => togglePin(t.id)} hitSlop={10}>
                  <Text style={[s.pin, pinned && { color: c.warn }]}>{pinned ? '★' : '☆'}</Text>
                </Pressable>
              </Pressable>
              {open && fits ? <TargetPanel target={t} payload={payload} onDone={finish} /> : null}
            </Card>
          );
        })}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function TargetPanel({ target, payload, onDone }: { target: Target; payload: Payload; onDone: () => void }) {
  const options = target.processOptions || [];
  const defaultProcess = options.find((o) => o.default && o.enabled)?.id || options.find((o) => o.enabled)?.id || 'queue';
  const [feedback, setFeedback] = useState(false);
  const [note, setNote] = useState('');
  const [process, setProcess] = useState(defaultProcess);
  const [account, setAccount] = useState<string | null>(target.defaultAccount || target.accounts?.[0] || null);
  const [dontMake, setDontMake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ file: string; sent: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [signal] = useState({ cancelled: false });

  useEffect(() => () => void (signal.cancelled = true), [signal]);

  async function send(mode: string) {
    setBusy(true);
    setError(null);
    const withFeedback = mode === 'feedback';
    const extra = target.type === 'content-os'
      ? { process: withFeedback ? process : 'queue', account, dontMake: withFeedback ? dontMake : false }
      : { account: null as string | null };
    const noteText = withFeedback || target.type !== 'content-os' ? note.trim() || null : null;
    try {
      const done: Item[] = [];
      if (payload.files.length) {
        for (const f of payload.files) {
          setProgress({ file: f.name, sent: 0, total: f.size || 1 });
          const res = await uploadFile(
            { ...f, targetId: target.id, mode, note: noteText, ...extra },
            (sent, total) => setProgress({ file: f.name, sent, total }),
            signal,
          );
          done.push(res.item);
        }
      } else {
        const res = await share({ targetId: target.id, mode: mode as any, url: payload.url, text: payload.text, note: noteText, ...extra });
        done.push(res.item);
      }
      setItems(done);
    } catch (e) {
      const msg = e instanceof ApiError && e.code === 'SEND_TO_PC_OFF' ? 'Send to PC is switched off on the PC.' : (e as Error).message;
      setError(msg + (payload.files.length ? ' Tap send again to resume.' : ''));
    } finally {
      setBusy(false);
    }
  }

  if (items) {
    return (
      <View style={s.panel}>
        <Text style={[s.body, { color: c.good }]}>Sent{items.length > 1 ? ` (${items.length})` : ''}: {items.map((i) => i.status).join(', ')}</Text>
        <Button title="Done" onPress={onDone} />
      </View>
    );
  }

  const progressView = progress ? (
    <View style={{ gap: 6 }}>
      <Muted>{progress.file}: {fmtSize(progress.sent)} of {fmtSize(progress.total)}</Muted>
      <Progress value={progress.sent / progress.total} />
    </View>
  ) : null;

  if (target.type === 'content-os') {
    return (
      <View style={s.panel}>
        {target.accounts?.length ? (
          <>
            <Label>Account</Label>
            <View style={s.chips}>
              {target.accounts.map((a) => <Chip key={a} label={a} selected={account === a} onPress={() => setAccount(a)} />)}
            </View>
          </>
        ) : null}
        {!feedback ? (
          <>
            <Button title="Quick share" onPress={() => send('quick')} busy={busy} />
            <Button title="Share with feedback" kind="secondary" onPress={() => setFeedback(true)} disabled={busy} />
          </>
        ) : (
          <>
            <Label>Additional feedback</Label>
            <Field value={note} onChangeText={setNote} placeholder="What to change, what to keep…" multiline />
            <Label>Process now using</Label>
            {options.map((o) => (
              <Choice key={o.id} label={o.label} note={o.enabled ? undefined : o.note || 'off'} selected={process === o.id} disabled={!o.enabled} onPress={() => setProcess(o.id)} />
            ))}
            <ToggleRow label="Don't make this" hint="Keep the idea card only" value={dontMake} onChange={setDontMake} />
            <Button title="Share with feedback" onPress={() => send('feedback')} busy={busy} />
            <Button title="Back to quick share" kind="secondary" onPress={() => setFeedback(false)} disabled={busy} />
          </>
        )}
        {progressView}
        {error ? <ErrorText>{error}</ErrorText> : null}
      </View>
    );
  }

  const mode = target.modes[0] || 'note';
  return (
    <View style={s.panel}>
      {target.type !== 'send-to-pc' ? <Field value={note} onChangeText={setNote} placeholder="Note (optional)" multiline /> : null}
      <Button title={payload.files.length ? `Send ${payload.files.length > 1 ? payload.files.length + ' files' : 'file'}` : 'Send'} onPress={() => send(mode)} busy={busy} />
      {progressView}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

function fmtSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 12 },
  h1: { color: c.text, fontSize: 20, fontWeight: '700' },
  body: { color: c.text, fontSize: 15 },
  targetHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  targetTitle: { color: c.text, fontSize: 17, fontWeight: '600' },
  pin: { color: c.muted, fontSize: 24 },
  panel: { gap: 10, paddingTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
