import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Redirect, Stack, router, useFocusEffect } from 'expo-router';
import { ItemCard } from '@/components/ItemCard';
import { Button, Card, ErrorText, Muted } from '@/components/ui';
import { ApiError, getItems } from '@/lib/net';
import * as store from '@/lib/store';
import type { Item } from '@/lib/types';
import { c } from '@/theme';

export default function Items() {
  const [paired, setPaired] = useState<boolean | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    store.getToken().then((t) => setPaired(!!t));
  }, []);

  const load = useCallback(async (spinner = false) => {
    if (spinner) setLoading(true);
    try {
      const res = await getItems(50);
      setItems(res.items || []);
      setError(null);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!paired) return;
      load();
      const t = setInterval(() => load(), 15_000);
      return () => clearInterval(t);
    }, [paired, load]),
  );

  if (paired === null) return null;
  if (!paired) return <Redirect href="/pair" />;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => router.push('/settings')} hitSlop={10}>
              <Text style={{ color: c.accent, fontSize: 16 }}>Settings</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={items || []}
        keyExtractor={(i) => i.id}
        contentContainerStyle={s.list}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => load(true)} tintColor={c.muted} />}
        ListHeaderComponent={error ? <ErrorText>{error}</ErrorText> : undefined}
        ListEmptyComponent={
          items ? (
            <Card>
              <Text style={s.h1}>Nothing shared yet</Text>
              <Muted>Open a reel, photo or file in any app, tap Share, then pick Share.</Muted>
              <Button title="Refresh" kind="secondary" onPress={() => load(true)} />
            </Card>
          ) : (
            <Muted>Loading…</Muted>
          )
        }
        renderItem={({ item }) => (
          <ItemCard item={item} onChange={(next) => setItems((list) => (list || []).map((i) => (i.id === next.id ? next : i)))} />
        )}
      />
    </View>
  );
}

const s = StyleSheet.create({
  list: { padding: 16, gap: 12 },
  h1: { color: c.text, fontSize: 18, fontWeight: '700' },
});
