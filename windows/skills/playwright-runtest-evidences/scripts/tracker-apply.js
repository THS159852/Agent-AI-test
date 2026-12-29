#!/usr/bin/env node
'use strict';
/**
 * Write what the AI checked (and the user decided) into the tracker of a phase. Every change is logged in history.
 *
 *   node tracker-apply.js --test <test root> --phase 1 <patch.json>
 *
 * patch.json:
 * {
 *   "changes": { "CHG-003": { "summary": "SCR-204: sections S6–S11 on the form engine", "status": "Impact checked",
 *                              "impacts": [{ "sheet": "Full testcase", "id": "SCR105-HP-004", "reason": "…" }],
 *                              "drafts":  [{ "sheet": "Draft SCR-204", "id": "DRAFT-SCR204-001", "title": "Verify …" }],
 *                              "decision": { "testcase": "approved", "script": "pending", "rerun": "pending" }, "note": "…" } },
 *   "cases":   { "SCR105-HP-004": { "status": "Updating testcase", "note": "…" } },
 *   "history": ["free text"],
 *   "decisions": [{ "text": "Max length follows field X", "refs": ["UPD-012", "OQ-10"], "by": "user" }]
 * }
 * decisions = what the user decided in chat; kept in the tracker (shown on the page, never lost between sessions).
 * Impacts must name a testcase that exists in the phase (sheet + id) or a draft listed in "drafts" — else it stops.
 */
const fs = require('fs');
const path = require('path');
const T = require('../lib/tracker');
const { parseTestcases } = require('../lib');

const a = process.argv.slice(2); const o = {}; const pos = [];
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; } else pos.push(a[i]);
if (!o.test || !o.phase || !pos[0]) { console.error('Usage: node tracker-apply.js --test <test root> --phase <N> <patch.json>'); process.exit(1); }
const testRoot = path.resolve(o.test); const phase = Number(o.phase);

(async () => {
  const patch = JSON.parse(fs.readFileSync(pos[0], 'utf8'));
  const t = T.load(testRoot, phase);
  const cases = await T.readCases(testRoot, phase, parseTestcases);
  const byIdSheet = new Set(cases.map((c) => `${c.sheet}::${c.id}`)); const byId = new Set(cases.map((c) => c.id));
  const now = T.stamp(); const errors = []; const log = [];
  const okStatus = new Set(Object.values(T.CHANGE_STATUS)); const okCase = new Set([...Object.values(T.CASE_STATUS), ...Object.values(t.statusLabels || {})]);
  for (const [id, p] of Object.entries(patch.changes || {})) {
    const ch = t.changes.find((c) => c.id === id || c.short === id || c.sha === id);
    if (!ch) { errors.push(`${id}: no such change`); continue; }
    const drafts = p.drafts || ch.drafts || [];
    const draftKeys = new Set(drafts.map((d) => `${d.sheet}::${d.id}`));
    for (const im of p.impacts || []) {
      if (!im.id) errors.push(`${id}: impact without id`);
      else if (im.sheet ? !(byIdSheet.has(`${im.sheet}::${im.id}`) || draftKeys.has(`${im.sheet}::${im.id}`)) : !byId.has(im.id)) errors.push(`${id}: testcase ${im.sheet || '?'}/${im.id} not found in phase ${phase}`);
    }
    if (p.status && !okStatus.has(p.status)) errors.push(`${id}: unknown status "${p.status}" (${[...okStatus].join(' | ')})`);
    if (errors.length) continue;
    if (p.summary !== undefined) ch.summary = p.summary;
    if (p.impacts) { ch.impacts = p.impacts.map((x) => ({ sheet: x.sheet || '', id: x.id, reason: x.reason || '' })); log.push(`${id}: ${ch.impacts.length} affected testcase(s)`); }
    if (p.drafts) { ch.drafts = p.drafts; log.push(`${id}: ${p.drafts.length} draft testcase(s)`); }
    if (p.decision) { ch.decision = { ...ch.decision, ...p.decision }; log.push(`${id}: decision ${Object.entries(p.decision).map(([k, v]) => `${k}=${v}`).join(', ')}`); }
    if (p.status && p.status !== ch.status) { log.push(`${id}: ${ch.status} → ${p.status}`); ch.status = p.status; }
    if (p.note) { ch.note = p.note; }
    ch.updatedAt = now;
  }
  for (const [k, p] of Object.entries(patch.cases || {})) {
    if (!byId.has(k) && !cases.some((c) => c.key === k) && !t.changes.some((ch) => (ch.drafts || []).some((d) => d.id === k))) { errors.push(`case ${k}: not found`); continue; }
    if (p.status && !okCase.has(p.status)) { errors.push(`case ${k}: unknown status "${p.status}"`); continue; }
    t.cases[k] = { ...(t.cases[k] || {}), ...p, at: new Date().toISOString() };
    log.push(`case ${k}: ${p.status || 'note'}`);
  }
  if (errors.length) { console.error(`Nothing written:\n- ${errors.join('\n- ')}`); process.exit(2); }
  for (const h of patch.history || []) log.push(h);
  for (const d of patch.decisions || []) {
    if (!d || !String(d.text || '').trim()) continue;
    (t.userDecisions = Array.isArray(t.userDecisions) ? t.userDecisions : []).push({ at: now, text: String(d.text).trim(), refs: [].concat(d.refs || []).map(String), by: d.by || 'user' });
    log.push(`User decision: ${String(d.text).trim().slice(0, 160)}`);
  }
  if (patch.statusLabels) t.statusLabels = { ...(t.statusLabels || {}), ...patch.statusLabels };
  if (log.length) t.history.push({ at: now, type: 'update', text: log.join(' · ') });
  T.save(testRoot, phase, t);
  console.log(`✅ tracker phase ${phase}: ${log.length} update(s)`);
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
