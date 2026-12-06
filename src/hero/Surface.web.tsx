import { createElement, type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { SceneMsg, SurfaceHandle } from './types';

// The scene page (hero-scene/build.mjs, three.js and its rock maps inside) is a file of the web build, not part of
// the JS bundle: it is fetched when the hero first draws (the browser keeps it, its name is hashed) and given to the
// iframe as srcdoc. An iframe src would be refused: the server sends X-Frame-Options: DENY with every file.
const SCENE_URL = String(require('./scene.html'));
let page: Promise<string | null> | null = null;
const loadPage = () => (page ??= fetch(SCENE_URL).then((r) => (r.ok ? r.text() : null)).catch(() => { page = null; return null; }));

export const SURFACE_OK = true;

// A page opened straight onto an aspect on a stage server (`?stage=8203&aspect=soul`) is a builder's preview or a
// screenshot. The scene would only sit hidden behind the page, and in a headless browser its WebGL runs in software
// and stalls the page for seconds at a time. Without `aspect=` the scene loads as usual.
const NO_SCENE = typeof location !== 'undefined' && /[?&]stage=\d/.test(location.search) && /[?&]aspect=\w/.test(location.search);

/** Web build: the same page in an iframe, talking over postMessage. */
export function Surface({ ref, onMessage }: { ref: Ref<SurfaceHandle>; onMessage: (m: SceneMsg) => void }) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const handler = useRef(onMessage);
  useEffect(() => { handler.current = onMessage; }, [onMessage]);
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    if (NO_SCENE) return;
    let live = true;
    loadPage().then((h) => { if (!live) return; if (h) setHtml(h); else handler.current({ t: 'error', msg: 'scene page did not load' }); });
    return () => { live = false; };
  }, []);
  useImperativeHandle(ref, () => ({ send: (m) => frame.current?.contentWindow?.postMessage(m, '*') }), []);
  useEffect(() => {
    const f = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && e.data?.hero) handler.current(e.data.hero as SceneMsg);
    };
    window.addEventListener('message', f);
    return () => window.removeEventListener('message', f);
  }, []);
  if (NO_SCENE || !html) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {createElement('iframe', {
        ref: frame, srcDoc: html, title: 'Today',
        style: { border: 0, width: '100%', height: '100%', display: 'block', background: 'transparent' },
      })}
    </View>
  );
}
