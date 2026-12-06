import { createElement, type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { PoolHandle, PoolMsg } from './Pool';

export type { PoolHandle, PoolMsg } from './Pool';
export const POOL_OK = true;

/** Web build: the same page in an iframe, talking over postMessage. The iframe takes the pointer itself. */
export function PoolSurface({ ref, onMessage }: { ref: Ref<PoolHandle>; onMessage: (m: PoolMsg) => void }) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const handler = useRef(onMessage);
  useEffect(() => { handler.current = onMessage; }, [onMessage]);
  // the pool's page is its own file on the web, loaded when the logger opens rather than with the first screen
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    import('./poolHtml').then((m) => { if (live) setHtml(m.POOL_HTML); }).catch(() => {});
    return () => { live = false; };
  }, []);
  useImperativeHandle(ref, () => ({ send: (m) => frame.current?.contentWindow?.postMessage(m, '*') }), []);
  useEffect(() => {
    const f = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && e.data?.pool) handler.current(e.data.pool as PoolMsg);
    };
    window.addEventListener('message', f);
    return () => window.removeEventListener('message', f);
  }, []);
  if (!html) return null;
  return (
    <View style={StyleSheet.absoluteFill}>
      {createElement('iframe', {
        ref: frame, srcDoc: html, title: 'Mood',
        style: { border: 0, width: '100%', height: '100%', display: 'block', background: 'transparent' },
      })}
    </View>
  );
}
