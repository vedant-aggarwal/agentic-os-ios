import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, ErrorText, Label, Muted, ToggleRow } from '@/components/ui';
import { currentRoute, fetchTargets, getSettings, learnLan, resolveRoute, saveSettings, type Route } from '@/lib/net';
import * as store from '@/lib/store';
import { c } from '@/theme';

export default function Settings() {
  const [sendToPc, setSendToPc] = useState(true);
  const [lan, setLan] = useState<string | null>(null);
  const [remote, setRemote] = useState('');
  const [route, setRoute] = useState<Route | null>(currentRoute());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLan(await store.getLan());
    setRemote(await store.getRemote());
    const hidden = await store.getHideSendToPc();
    const cached = await store.getCachedTargets();
    setSendToPc(!hidden && cached?.settings?.sendToPc !== false);
    try {
      const sres = await getSettings();
      setSendToPc(sres.sendToPc && !hidden);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setRoute(await resolveRoute(true));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function toggle(v: boolean) {
    setSendToPc(v);
    await store.setHideSendToPc(!v);
    setBusy(true);
    try {
      const res = await saveSettings({ sendToPc: v });
      setSendToPc(res.sendToPc);
      await fetchTargets();
      setError(null);
    } catch (e) {
      setError(`Hidden on this phone; the PC was not updated: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function findLan() {
    setBusy(true);
    try {
      const h = await learnLan();
      setLan(await store.getLan());
      setRoute(await resolveRoute(true));
      if (!h) setError("The PC didn't answer /health.");
    } finally {
      setBusy(false);
    }
  }

  function unpair() {
    Alert.alert('Unpair this iPhone?', 'You will need a new code from the PC to pair again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unpair',
        style: 'destructive',
        onPress: async () => {
          await store.clearPairing();
          router.replace('/pair');
        },
      },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={s.wrap}>
      <Card>
        <ToggleRow
          label="Send to PC"
          hint="Off hides the target here and makes the PC refuse uploads."
          value={sendToPc}
          onChange={toggle}
          disabled={busy}
        />
      </Card>
      <Card>
        <Label>Connection</Label>
        <Text style={s.body}>Wi-Fi: {lan ? `http://${lan}:4890` : 'not known yet'}</Text>
        <Text style={s.body}>Remote: {remote}</Text>
        <Muted>Using now: {route ? (route.via === 'lan' ? 'Wi-Fi (LAN)' : 'remote tunnel') : 'checking…'}</Muted>
        <Button title="Find PC on Wi-Fi" kind="secondary" onPress={findLan} busy={busy} />
      </Card>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Card>
        <Button title="Re-pair" kind="secondary" onPress={() => router.push('/pair')} />
        <Button title="Unpair" kind="danger" onPress={unpair} />
      </Card>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 12 },
  body: { color: c.text, fontSize: 15 },
});
