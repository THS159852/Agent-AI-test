#!/usr/bin/env node
/**
 * Doc-watch check of the QA change tracker: compare the files a change-detector bot reported in chat (e.g. Slack
 * "Box Watch") with the files the last document sync really took in (spec-sync baseline). Read only: never posts.
 *
 *   node doc-watch.js --test <test root> --hint
 *       → { channel, oldest } : read the channel from `oldest` (unix seconds) with the chat connector
 *   node doc-watch.js --test <test root> --in <messages file>
 *       messages file = JSON array of { ts | time, text } or the raw text the connector returned
 *       → table bot vs baseline, written to <test root>/_change_tracker_site/doc_watch.md + .json
 *
 * Settings: "docWatch" in <test root>/_change_tracker_site/tracker.config.json, e.g.
 *   { "slack": "C0XXXX", "name": "#change-detector", "bot": "Box Watch",
 *     "pathRoot": "31_DesignDocuments/",              // path part kept from the bot's path (same as the baseline)
 *     "baseline": ".spec-sync/docs/manifest.json",    // { taken, files: [{ path, date }] } (relative to the project)
 *     "lastChanges": ".spec-sync/docs/changes_last.json",
 *     "covers": "/Documents\\(En\\)/",                 // files the bot reports (others are not expected in chat)
 *     "ignore": "\\bSYNC\\b|download(ed)? to local", "toleranceMin": 5 }
 * Exit 0 = match, 3 = mismatch (bot reported changes the baseline does not have, or the opposite).
 */
const fs = require('fs');
const path = require('path');

const a = process.argv.slice(2); const o = {};
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
if (!o.test) { console.error('Usage: node doc-watch.js --test <test root> (--hint | --in <messages file>)'); process.exit(1); }
const testRoot = path.resolve(o.test);
const siteDir = path.join(testRoot, '_change_tracker_site');
const cfgFile = path.join(siteDir, 'tracker.config.json');
const cfg = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
const dw = cfg.docWatch;
if (!dw || !dw.slack) { console.log(JSON.stringify({ docWatch: 'not configured', next: 'Add "docWatch" to tracker.config.json (ask the user for the bot channel) or skip.' })); process.exit(0); }
const projectRoot = o.project ? path.resolve(o.project) : path.dirname(testRoot);
const rel = (p) => (p ? path.resolve(projectRoot, p) : null);
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const nf = (s) => String(s || '').normalize('NFC').replace(/\\/g, '/').trim();
const baseline = readJson(rel(dw.baseline));
const lastCh = readJson(rel(dw.lastChanges));
const tol = (Number(dw.toleranceMin) || 5) * 60000;

// read window: from 1 h before the older of (baseline taken, last read) so the overlap proves what the baseline took in
const winKnown = [baseline && baseline.taken ? Date.parse(baseline.taken) : null, dw.lastReadAt ? Date.parse(dw.lastReadAt) : null].filter(Boolean);
const from = (winKnown.length ? Math.min(...winKnown) : Date.now() - 2 * 86400000) - 3600000;
if (o.hint) {
  console.log(JSON.stringify({ channel: dw.slack, name: dw.name || '', oldest: Math.floor(from / 1000), oldestIso: new Date(from).toISOString(), baselineTaken: baseline && baseline.taken || null }, null, 1));
  process.exit(0);
}
if (!o.in) { console.error('--in <messages file> is required (or --hint)'); process.exit(1); }

// ---- parse the messages
const raw = fs.readFileSync(o.in, 'utf8');
let msgs = null; try { const j = JSON.parse(raw); msgs = Array.isArray(j) ? j : Array.isArray(j.messages) ? j.messages : typeof j.messages === 'string' ? null : null; if (!msgs && typeof j.messages === 'string') msgs = splitRaw(j.messages); } catch { msgs = splitRaw(raw); }
function splitRaw(s) {
  const out = []; const re = /\[(\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?)\s*([+-]\d\d(?::?\d\d)?)?\]/g; let m; const idx = [];
  while ((m = re.exec(s))) idx.push({ at: m.index, time: m[1], tz: m[2] || '+00' });
  idx.forEach((x, i) => out.push({ time: `${x.time.replace(' ', 'T')}${x.time.length === 16 ? ':00' : ''}${tzNorm(x.tz)}`, text: s.slice(x.at, i + 1 < idx.length ? idx[i + 1].at : s.length) }));
  return out;
}
function tzNorm(t) { const m = /^([+-])(\d\d):?(\d\d)?$/.exec(t || '+00'); return m ? `${m[1]}${m[2]}:${m[3] || '00'}` : '+00:00'; }
const msgTime = (m) => { if (m.ts && /^\d+(\.\d+)?$/.test(String(m.ts))) return Number(m.ts) * 1000; const t = Date.parse(m.time || m.ts || ''); return Number.isNaN(t) ? null : t; };
const ignore = dw.ignore ? new RegExp(dw.ignore, 'i') : null;
const root = dw.pathRoot ? nf(dw.pathRoot) : '';
const reported = new Map(); let firstMsg = null; let lastMsg = null;
for (const m of msgs || []) {
  const text = String(m.text || ''); const t = msgTime(m); if (!t) continue;
  if (dw.bot && !text.includes(dw.bot)) continue;
  firstMsg = firstMsg == null ? t : Math.min(firstMsg, t); lastMsg = lastMsg == null ? t : Math.max(lastMsg, t);
  const tzMatch = /([+-]\d\d:\d\d)$/.exec(m.time || ''); const tz = tzMatch ? tzMatch[1] : '+00:00';
  const day = new Date(t + offsetMs(tz)).toISOString().slice(0, 10);
  let type = 'UPDATE';
  for (const line of text.split('\n')) {
    const h = /\*(UPDATE|ADD|ADDED|NEW|DELETE|DELETED|REMOVE|MOVE|MOVED|RENAME|SYNC)\*/i.exec(line); if (h) type = h[1].toUpperCase().replace(/ED$/, '').replace('NEW', 'ADD').replace('REMOVE', 'DELETE').replace('RENAME', 'MOVE');
    const it = /(\d\d:\d\d)\s*[•·-]\s*`([^`]+)`/.exec(line); if (!it) continue;
    if (type === 'SYNC' || (ignore && ignore.test(line))) continue;
    let p = nf(it[2]); if (root && p.includes(root)) p = p.slice(p.indexOf(root));
    let at = Date.parse(`${day}T${it[1]}:00${tz}`); if (at > t + 60000) at -= 86400000; // summary of the previous day
    const prev = reported.get(p);
    if (!prev || at > prev.at) reported.set(p, { path: p, at, types: [...new Set([...(prev ? prev.types : []), type])] });
    else prev.types = [...new Set([...prev.types, type])];
  }
}
function offsetMs(tz) { const m = /^([+-])(\d\d):(\d\d)$/.exec(tz); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60000 : 0; }

// ---- compare with the baseline
const files = new Map(((baseline && baseline.files) || []).map((f) => [nf(f.path), f]));
const taken = baseline && baseline.taken ? Date.parse(baseline.taken) : null;
const fmt = (ms) => (ms ? new Date(ms + 7 * 3600000).toISOString().replace('T', ' ').slice(0, 16) : '-');
const rows = [];
for (const r of [...reported.values()].sort((x, y) => x.at - y.at)) {
  const f = files.get(r.path); const fDate = f && f.date ? Date.parse(f.date) : null;
  let state; let ok;
  if (r.types.includes('DELETE') && !r.types.includes('ADD') && !f) { state = 'Synced (deleted in the baseline)'; ok = true; }
  else if (!baseline) { state = 'No baseline to compare'; ok = null; }
  else if (!f) { state = 'Not in the baseline — run the document sync'; ok = false; }
  else if (fDate && fDate >= r.at - tol) { state = 'Synced'; ok = true; }
  else if (taken && r.at <= taken) { state = 'Synced (bot reported before the last sync — late report; the sync compared the source after it)'; ok = true; }
  else if (taken && r.at > taken) { state = 'Reported after the last sync — not in the tracker yet (the document sync confirms it on the source; the bot can report late)'; ok = false; }
  else { state = 'Baseline older than the bot report — check'; ok = false; }
  rows.push({ path: r.path, types: r.types.join('/'), reportedAt: fmt(r.at), baselineDate: fmt(fDate), state, ok });
}
// opposite direction: files the last sync found changed that the bot did not report (inside its coverage)
const covers = dw.covers ? new RegExp(dw.covers) : null; const notReported = [];
for (const k of ['added', 'updated', 'deleted', 'moved']) for (const f of (lastCh && lastCh[k]) || []) {
  const p = nf(f.path || f.to || f.from); const d = Date.parse(f.new || f.date || '') || null;
  if (d && d < from) continue; // outside the read window
  if (reported.has(p)) continue;
  notReported.push({ path: p, type: k, date: fmt(d), expected: covers ? covers.test(p) : true });
}
const bad = rows.filter((r) => r.ok === false); const missedByBot = notReported.filter((x) => x.expected);
const verdict = !baseline ? 'NO BASELINE' : bad.length ? 'MISMATCH — run the document sync (/spec-sync), then the tracker again' : missedByBot.length ? 'MISMATCH — the bot did not report some synced files' : 'MATCH';
const now = new Date().toISOString();
const md = [`# Doc-watch check — ${fmt(Date.now())}`, '', `Channel: ${dw.name || dw.slack} · bot: ${dw.bot || 'any'} · read from ${fmt(from)} · bot messages ${fmt(firstMsg)} → ${fmt(lastMsg)} · baseline taken ${fmt(taken)}`, '', `**${verdict}**`, '',
  '| File reported by the bot | Type | Reported | Baseline date | Result |', '|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.path} | ${r.types} | ${r.reportedAt} | ${r.baselineDate} | ${r.ok === false ? '❌ ' : r.ok ? '✅ ' : ''}${r.state} |`),
  ...(rows.length ? [] : ['| (no file reported) | | | | |']), '',
  '## Synced files the bot did not report', notReported.length ? '| File | Type | Date | Bot covers it? |\n|---|---|---|---|\n' + notReported.map((x) => `| ${x.path} | ${x.type} | ${x.date} | ${x.expected ? 'yes — ❌ not reported' : 'no (normal)'} |`).join('\n') : 'None.', ''].join('\n');
fs.mkdirSync(siteDir, { recursive: true });
fs.writeFileSync(path.join(siteDir, 'doc_watch.md'), md);
fs.writeFileSync(path.join(siteDir, 'doc_watch.json'), JSON.stringify({ at: now, verdict, rows, notReported }, null, 1));
cfg.docWatch.lastReadAt = now; cfg.docWatch.lastVerdict = verdict; fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
console.log(JSON.stringify({ verdict, reported: rows.length, notSynced: bad.map((r) => r.path), notReportedByBot: missedByBot.map((x) => x.path), report: path.join(siteDir, 'doc_watch.md'), historyLine: `Doc-watch (${dw.name || dw.slack}): ${verdict}; bot reported ${rows.length} file(s), ${bad.length} not synced${bad.length ? ': ' + bad.map((r) => r.path.split('/').pop()).join(', ') : ''}.` }, null, 1));
process.exit(verdict === 'MATCH' ? 0 : 3);
