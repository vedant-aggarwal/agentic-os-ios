#!/usr/bin/env node
// Copies modules/screen-time/shared/ScreenTimeCore.swift into the app module and the three Screen Time extensions,
// which each compile their own copy. `--check` (CI) fails when a copy differs instead of writing.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'modules/screen-time/shared/ScreenTimeCore.swift');
const copies = [
  'modules/screen-time/ios/ScreenTimeCore.swift',
  'targets/screentime-monitor/ScreenTimeCore.swift',
  'targets/screentime-shieldconfig/ScreenTimeCore.swift',
  'targets/screentime-shieldaction/ScreenTimeCore.swift',
];
const check = process.argv.includes('--check');
const want = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
for (const rel of copies) {
  const file = path.join(root, rel);
  const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
  if (have === want) continue;
  if (check) { console.error(`${rel} differs from modules/screen-time/shared/ScreenTimeCore.swift`); bad++; continue; }
  fs.writeFileSync(file, want);
  console.log(`wrote ${rel}`);
}
if (bad) { console.error('Run: node scripts/screentime-sync.js'); process.exit(1); }
if (check) console.log('Screen Time core copies match');
