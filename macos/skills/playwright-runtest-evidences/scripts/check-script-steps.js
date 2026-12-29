#!/usr/bin/env node
'use strict';
/**
 * Static check (no browser) of the run script against the testcase file — run it after every testcase or script edit,
 * before spending environment time:
 *   node scripts/check-script-steps.js <testcase file | parsed.json> <script.js> [more scripts…] [--json out.json]
 *
 * Per testcase: the step numbers used in the script (tc.step(n …), { no: n }) vs the numbered steps of the testcase.
 * Helpers that number steps themselves: mark the case block with a comment `// @steps 3-7` (or `// @steps 3,4,5`).
 * Also lists testcases not in the script, script IDs not in the testcase file, and cases the script blocks / skips.
 * Exit code 1 when a step mismatch or a missing case is found.
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const jIdx = args.indexOf('--json');
const jsonOut = jIdx >= 0 ? args[jIdx + 1] : null;
const files = args.filter((a, i) => !a.startsWith('--') && (jIdx < 0 || i !== jIdx + 1));
if (files.length < 2) { console.error('Usage: node scripts/check-script-steps.js <testcase file | parsed.json> <script.js> [more…] [--json out.json]'); process.exit(2); }
const base = process.env.INIT_CWD || process.cwd();

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const range = (txt) => {
  const out = new Set();
  for (const part of String(txt).split(/[,\s]+/).filter(Boolean)) {
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (m) for (let k = Number(m[1]); k <= Number(m[2]); k++) out.add(k);
    else if (/^\d+$/.test(part)) out.add(Number(part));
  }
  return out;
};

(async () => {
  const tcFile = path.resolve(base, files[0]);
  let parsed;
  if (/\.json$/i.test(tcFile)) {
    const j = JSON.parse(fs.readFileSync(tcFile, 'utf8').replace(/^\uFEFF/, ''));
    parsed = j.cases ? j : { cases: Array.isArray(j) ? j : [] };
  } else parsed = await require('../lib/testcase-parser').parseTestcases(tcFile);
  const cases = (parsed.cases || []).filter((c) => c && c.id);
  const ids = cases.map((c) => String(c.id));
  const src = files.slice(1).map((f) => ({ f: path.resolve(base, f), text: fs.readFileSync(path.resolve(base, f), 'utf8') }));

  // every place a testcase ID is the first argument of a call: run.case('ID', …), C('ID', …), caseFn("ID" …)
  const marks = [];
  for (const s of src) {
    for (const id of ids) {
      const re = new RegExp(`\\(\\s*(['"\`])${esc(id)}\\1\\s*[,)]`, 'g');
      let m; while ((m = re.exec(s.text))) marks.push({ file: s.f, id, at: m.index });
    }
  }
  const byFile = new Map();
  for (const m of marks) { if (!byFile.has(m.file)) byFile.set(m.file, []); byFile.get(m.file).push(m); }
  const blocks = new Map();   // id -> text of its block(s)
  for (const [file, list] of byFile) {
    const text = src.find((s) => s.f === file).text;
    list.sort((a, b) => a.at - b.at);
    list.forEach((m, k) => { const end = k + 1 < list.length ? list[k + 1].at : text.length; blocks.set(m.id, (blocks.get(m.id) || '') + '\n' + text.slice(m.at, end)); });
  }
  // IDs used in the script that the testcase file does not have (looks like an ID: letters + digits with - or _)
  const unknown = new Set();
  for (const s of src) {
    const re = /\.case\(\s*(['"`])([^'"`]+)\1/g; let m;
    while ((m = re.exec(s.text))) if (!ids.includes(m[2])) unknown.add(m[2]);
  }

  const rows = []; let bad = 0;
  for (const c of cases) {
    const want = new Set((c.steps || []).map((x) => Number(x.no)).filter((n) => Number.isFinite(n)));
    const b = blocks.get(String(c.id));
    if (!b) { rows.push({ id: c.id, verdict: 'NOT IN SCRIPT', testcaseSteps: [...want] }); bad++; continue; }
    const have = new Set();
    let m; const r1 = /\bstep\(\s*(\d+)\s*[,)]/g; while ((m = r1.exec(b))) have.add(Number(m[1]));
    const r2 = /\bno\s*:\s*(\d+)/g; while ((m = r2.exec(b))) have.add(Number(m[1]));
    const r3 = /@steps\s+([\d,\s-]+)/g; while ((m = r3.exec(b))) for (const n of range(m[1])) have.add(n);
    const missing = [...want].filter((n) => !have.has(n)).sort((a, z) => a - z);
    const extra = [...have].filter((n) => !want.has(n)).sort((a, z) => a - z);
    const blocked = /\b(ev|run)\.(block|skip)\(/.test(b) ? ((/\b(?:ev|run)\.(?:block|skip)\(\s*(?:['"`][^'"`]*['"`]\s*,\s*)?(['"`])([^'"`]{0,140})\1/.exec(b) || [])[2] || 'blocks / skips on a condition') : '';
    const verdict = missing.length || extra.length ? 'STEP MISMATCH' : 'OK';
    if (verdict !== 'OK') bad++;
    rows.push({ id: c.id, verdict, testcaseSteps: [...want].sort((a, z) => a - z), scriptSteps: [...have].sort((a, z) => a - z), missing, extra, blocked });
  }

  console.log(`Static script check — ${path.basename(tcFile)} vs ${src.map((s) => path.basename(s.f)).join(', ')}`);
  for (const r of rows) {
    const icon = r.verdict === 'OK' ? '✅' : '🔧';
    let line = `${icon} ${r.id}: ${r.verdict}`;
    if (r.verdict === 'STEP MISMATCH') line += `${r.missing.length ? ` — steps not in the script: ${r.missing.join(', ')}` : ''}${r.extra.length ? ` — script steps not in the testcase: ${r.extra.join(', ')}` : ''}`;
    if (r.blocked) line += ` · blocks / skips: ${r.blocked}`;
    console.log(line);
  }
  if (unknown.size) console.log(`⚠️  IDs in the script that the testcase file does not have: ${[...unknown].join(', ')}`);
  console.log(`\n${rows.length - bad}/${rows.length} OK${bad ? ` — fix ${bad} before the run` : ''}`);
  if (jsonOut) fs.writeFileSync(path.resolve(base, jsonOut), JSON.stringify({ testcaseFile: tcFile, scripts: src.map((s) => s.f), cases: rows, unknownIds: [...unknown] }, null, 2));
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e.message); process.exit(2); });
