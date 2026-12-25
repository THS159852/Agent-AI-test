#!/usr/bin/env node
'use strict';
/**
 * Keep the current testcase file / test script before it is changed — never deleted, so an old version can be used
 * again if the spec goes back.
 *
 *   node tracker-snapshot.js --test <test root> --phase 1 --kind testcase|script [--change CHG-003] <file or folder> [...]
 *   → update_phase_N/_old/<kind>/v<k>_<ddmmyy-hhmmss>/<name>   (k never goes back, even after deletes)
 */
const fs = require('fs');
const path = require('path');
const T = require('../lib/tracker');
const { nextSeq } = require('../lib/seq');

const a = process.argv.slice(2); const o = {}; const pos = [];
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; } else pos.push(a[i]);
if (!o.test || !o.phase || !['testcase', 'script'].includes(o.kind) || !pos.length) { console.error('Usage: node tracker-snapshot.js --test <test root> --phase <N> --kind testcase|script [--change CHG-xxx] <file|folder> ...'); process.exit(1); }
const testRoot = path.resolve(o.test); const phase = Number(o.phase);
const p = T.paths(testRoot, phase);
const base = path.join(p.old, o.kind);
const used = fs.existsSync(base) ? fs.readdirSync(base).map((n) => /^v(\d+)_/.exec(n)).filter(Boolean).map((m) => Number(m[1])) : [];
const k = nextSeq(p.old, o.kind, used);
const dest = path.join(base, `v${k}_${T.fileStamp()}`);
fs.mkdirSync(dest, { recursive: true });
const done = [];
for (const src of pos) {
  if (!fs.existsSync(src)) { console.error(`Missing: ${src}`); process.exit(1); }
  fs.cpSync(src, path.join(dest, path.basename(src)), { recursive: true });
  done.push(path.basename(src));
}
const t = T.load(testRoot, phase);
t.history.push({ at: T.stamp(), type: 'snapshot', text: `Kept old ${o.kind}${o.change ? ` (${o.change})` : ''}: ${done.join(', ')} → _old/${o.kind}/${path.basename(dest)}` });
T.save(testRoot, phase, t);
console.log(dest);
