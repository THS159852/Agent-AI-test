#!/usr/bin/env node
'use strict';
/**
 * Build the tracker page of ALL phases: <test root>/_change_tracker_site/index.html + data.json.
 * The same two files are the claude.ai artifact (shared account) and the local web (tracker-serve.js) — same features.
 *
 *   node tracker-site.js --test <test root> [--project "RMIF"] [--embed]
 *   --embed  also writes index.standalone.html with the data inside (opens with a double click, no server)
 */
const fs = require('fs');
const path = require('path');
const T = require('../lib/tracker');
const { parseTestcases } = require('../lib');

const a = process.argv.slice(2); const o = {};
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
if (!o.test) { console.error('Usage: node tracker-site.js --test <test root> [--project <name>] [--embed]'); process.exit(1); }
const testRoot = path.resolve(o.test);

(async () => {
  const phases = [];
  for (const n of T.phasesOf(testRoot)) {
    const t = T.load(testRoot, n);
    const cases = await T.readCases(testRoot, n, parseTestcases);
    // draft cases only listed in the tracker (no draft file yet) still show in their module
    for (const ch of t.changes) for (const d of ch.drafts || []) if (!cases.some((c) => c.id === d.id)) {
      const x = { key: `draft::${d.sheet}::${d.id}`, id: d.id, sheet: d.sheet || 'Draft', file: '(draft in tracker)', fileKind: 'draft', title: d.title || '', screen: d.screen || '', viewpoint: '' };
      const m = T.moduleOf({ ...x, screen: d.screen || d.id }); x.module = m.id; x.moduleName = m.name; x.action = T.actionOf(x); cases.push(x);
    }
    const results = T.latestResults(testRoot, n);
    const sts = T.caseStatuses(t, cases, results);
    const label = (s) => (t.statusLabels && t.statusLabels[s]) || s;
    const list = cases.map((c) => ({ phase: n, id: c.id, sheet: c.sheet, file: c.file, fileKind: c.fileKind, title: c.title, module: c.module, action: c.action, status: label(sts[c.key].status), lastRun: sts[c.key].lastRun.replace(/^result_runtest_/, '').replace(/ \((\w+)\)$/, ' · $1'), changes: sts[c.key].changes }));
    const mods = {};
    for (const c of list) { const m = mods[c.module] || (mods[c.module] = { id: c.module, name: '', count: 0, affected: 0 }); m.count++; if (sts[cases.find((x) => x.id === c.id && x.sheet === c.sheet).key].status === T.CASE_STATUS.AFFECTED) m.affected++; }
    for (const c of cases) if (mods[c.module] && !mods[c.module].name) mods[c.module].name = c.moduleName || '';
    const changes = t.changes.map((ch) => {
      const sc = T.scopeOf(ch);   // always from the files (rules may improve after the scan)
      return {
        id: ch.id, source: ch.source || 'git', needsAiRead: !!ch.needsAiRead, wholeDoc: !!ch.wholeDoc, dateOnly: !!ch.dateOnly, short: ch.short, time: ch.time, author: ch.author, subject: ch.subject, summary: ch.summary, labels: ch.labels, ...sc,
        status: ch.status, impacts: ch.impacts || [], drafts: ch.drafts || [], decision: ch.decision, note: ch.note || '', deployedAt: ch.deployedAt || '',
        candidateCount: (ch.candidates || []).length, moreFiles: ch.moreFiles || 0,
        files: ch.files.map((f, i) => ({ i, file: f.file, area: f.area, test: f.test, added: f.added, deleted: f.deleted, functions: f.functions, snippet: T.mask(f.snippet || '') })),
      };
    });
    phases.push({
      phase: n, final: !!t.final, finalAt: t.finalAt, repo: t.repo ? path.basename(t.repo) : '', head: t.lastCommit ? t.lastCommit.slice(0, 7) : '', lastScanAt: t.lastScanAt || '',
      counts: { cases: list.filter((c) => c.fileKind !== 'draft').length, // testcases of the current files only; drafts are counted apart
        affected: list.filter((c) => c.status === label(T.CASE_STATUS.AFFECTED)).length, openChanges: changes.filter((c) => !T.CLOSED.has(c.status)).length, drafts: list.filter((c) => c.fileKind === 'draft').length },
      modules: Object.values(mods).sort((x, y) => (x.id === 'Other') - (y.id === 'Other') || x.id.localeCompare(y.id, 'en', { numeric: true })),
      cases: list, changes, history: t.history, decisions: Array.isArray(t.userDecisions) ? t.userDecisions : [], qa: (t.qa || []).map((x) => ({ file: x.file, questions: x.questions, answered: x.answered, open: x.open || [], at: x.at || '' })),
    });
  }
  const data = { generatedAt: T.stamp(), project: o.project || '', phases };
  const site = path.join(testRoot, '_change_tracker_site');
  fs.mkdirSync(site, { recursive: true });
  const tpl = fs.readFileSync(path.join(__dirname, '..', 'tracker-site', 'index.html'), 'utf8');
  fs.writeFileSync(path.join(site, 'index.html'), tpl);
  fs.writeFileSync(path.join(site, 'data.json'), JSON.stringify(data));
  if (o.embed) fs.writeFileSync(path.join(site, 'index.standalone.html'), tpl.replace('<div id="pop"', `<script type="application/json" id="tracker-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>\n<div id="pop"`));
  console.log(JSON.stringify({ site, phases: phases.map((p) => ({ phase: p.phase, ...p.counts, changes: p.changes.length })), bytes: fs.statSync(path.join(site, 'data.json')).size }));
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
