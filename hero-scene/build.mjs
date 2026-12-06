// Bundles main.js with three.js (pinned in package.json) and the rock scans in assets/ (made by shrink.py) into one
// self-contained page, src/hero/scene.html, which the app ships as an asset: the phone's WebView opens it from the
// app itself and the web build fetches it from its own server, so the scene needs no CDN and works offline. It used
// to be a JS string (sceneHtml.ts) with three.js and 12 MB of scans coming from CDNs at every open; as an asset the
// page stays out of the JS bundle, which also keeps it from running Metro out of memory.
// Run from hero-scene/: `npm run build` (needs bun). Also writes dist/index.html to open on its own.
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';

const r = await Bun.build({ entrypoints: ['./main.js'], minify: true, target: 'browser', format: 'esm' });
if (!r.success) { console.error(r.logs); process.exit(1); }
const js = (await r.outputs[0].text()).replaceAll('</script', '<\\/script');

// rock maps as data URLs keyed `<rock>_<map>`; the HDR as bare base64 under `env` (main.js parses it itself)
const assets = {};
for (const f of readdirSync('./assets')) {
  const b64 = readFileSync(`./assets/${f}`).toString('base64');
  if (f.endsWith('.jpg')) assets[f.slice(0, -4)] = `data:image/jpeg;base64,${b64}`;
  else if (f.endsWith('.hdr')) assets.env = b64;
}
const html = (await Bun.file('./index.html').text())
  .replace('/*ASSETS*/', () => JSON.stringify(assets))
  .replace('/*SCENE*/', () => js);

mkdirSync('./dist', { recursive: true });
await Bun.write('./dist/index.html', html);
await Bun.write('../src/hero/scene.html', html);
console.log(`scene: ${(html.length / 1024).toFixed(0)} KB (code ${(js.length / 1024).toFixed(0)} KB)`);
