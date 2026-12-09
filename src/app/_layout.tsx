import { useEffect } from 'react';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ShareIntentProvider } from 'expo-share-intent';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { onUnauthorized } from '@/lib/net';
import { clearToken } from '@/lib/store';
import { c } from '@/theme';

export default function RootLayout() {
  useEffect(
    () =>
      onUnauthorized(() => {
        clearToken().finally(() => router.replace('/pair'));
      }),
    [],
  );

  return (
    <ShareIntentProvider options={{ resetOnBackground: false }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: c.bg },
            headerTintColor: c.text,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: c.bg },
          }}>
          <Stack.Screen name="index" options={{ title: 'Share' }} />
          <Stack.Screen name="send" options={{ title: 'Send', presentation: 'card' }} />
          <Stack.Screen name="pair" options={{ title: 'Pair with PC' }} />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          <Stack.Screen name="item/[id]" options={{ title: 'Item' }} />
        </Stack>
      </SafeAreaProvider>
    </ShareIntentProvider>
  );
}
