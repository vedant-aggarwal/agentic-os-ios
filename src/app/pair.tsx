import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, ErrorText, Field, Label, Muted } from '@/components/ui';
import { pair } from '@/lib/net';
import * as store from '@/lib/store';
import { c } from '@/theme';
import { parsePairLink, validIp, validRemote, type Link } from '@/lib/pairing';


export default function Pair() {
  const params = useLocalSearchParams<{ code?: string; lan?: string; remote?: string; next?: string }>();
  const [code, setCode] = useState('');
  const [lan, setLan] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const auto = useRef(false);

  useEffect(() => {
    store.getLan().then((ip) => ip && setLan((cur) => cur || ip));
  }, []);

  async function apply(link: Link) {
    if (link.lan && validIp(link.lan)) {
      setLan(link.lan);
      await store.setLan(link.lan);
    }
    if (link.remote && validRemote(link.remote)) await store.setRemote(link.remote);
    if (link.code) setCode(link.code.replace(/\D/g, '').slice(0, 6));
  }

  async function submit(theCode = code) {
    setError(null);
    if (!/^\d{6}$/.test(theCode)) {
      setError('Enter the 6-digit code from `content-axi share pair` on the PC.');
      return;
    }
    if (lan && !validIp(lan)) {
      setError('PC Wi-Fi address should look like 192.168.1.20');
      return;
    }
    setBusy(true);
    try {
      await store.setLan(lan || null);
      await pair(theCode);
      router.replace(params.next === 'send' ? '/send' : '/');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Opened from the pairing QR/link: fill in and pair straight away.
  useEffect(() => {
    if (auto.current || !params.code) return;
    auto.current = true;
    const link = { code: params.code, lan: params.lan, remote: params.remote };
    apply(link).then(() => submit(String(params.code).replace(/\D/g, '').slice(0, 6)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.code]);

  async function paste() {
    const text = await Clipboard.getStringAsync();
    const link = parsePairLink(text || '');
    if (link) {
      await apply(link);
      if (link.code) submit(link.code.replace(/\D/g, '').slice(0, 6));
    } else if (/^\d{6}$/.test((text || '').trim())) {
      setCode(text.trim());
    } else {
      setError('The clipboard has no share://pair link or 6-digit code.');
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
        <Text style={s.h1}>Pair this iPhone with your PC</Text>
        <Muted>On the PC run `content-axi share pair`, then enter the code it shows, or scan its QR with the Camera app.</Muted>
        <Card>
          <Label>Pairing code</Label>
          <Field
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
            placeholder="123456"
            keyboardType="number-pad"
            maxLength={6}
            style={s.code}
            autoFocus={!params.code}
          />
          <Label>PC Wi-Fi address (optional)</Label>
          <Field value={lan} onChangeText={setLan} placeholder="192.168.1.20" keyboardType="numbers-and-punctuation" autoCapitalize="none" />
          <Muted>Without it the first request goes through share.norrita.com; the PC then tells the app its address.</Muted>
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button title="Pair" onPress={() => submit()} busy={busy} disabled={code.length !== 6} />
          <Button title="Paste pairing link" kind="secondary" onPress={paste} disabled={busy} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 14 },
  h1: { color: c.text, fontSize: 22, fontWeight: '700' },
  code: { fontSize: 28, letterSpacing: 8, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
