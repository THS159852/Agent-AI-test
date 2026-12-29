#!/usr/bin/env node
'use strict';
/**
 * Read what changed since the phase was tested into the tracker of a phase. Two sources, either or both:
 *   --source <repo>     new commits of the LOCAL product repo (read only — the user pulls by hand)
 *   --docs a,b,…        documents of the project (any file type, see lib/tracker-docs.js) — for projects whose repo is
 *                       not on this machine, and to catch spec changes next to the code. <test root>/_tracker_sources/
 *                       (Backlog issues / documents / wiki saved by tracker-backlog-save.js) is always scanned.
 *
 *   node tracker-scan.js --test <test root> --phase 1 [--source <repo>] [--docs <folder|file>,…] [--since <sha>] [--deployed sha@time,…] [--final] [--reopen]
 *
 * First scan of a phase without --since: starts after the commit that was HEAD when the phase was first run
 * (earliest result_runtest_* of the phase), so every change since testing is listed.
 * Prints a JSON summary for the AI: each new change with its candidate testcases (same screen / API / message ID).
 * The AI checks them and writes the confirmed impacts with tracker-apply.js.
 */
const fs = require('fs');
const path = require('path');
const T = require('../lib/tracker');
const D = require('../lib/tracker-docs');
const { parseTestcases } = require('../lib');

const a = process.argv.slice(2); const o = {};
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
if (!o.test || !o.phase) { console.error('Usage: node tracker-scan.js --test <test root> --phase <N> [--source <repo>] [--docs <folder|file>,...] [--since <sha>] [--deployed sha@ddmmyy-hh:mm:ss,...] [--final] [--reopen]'); process.exit(1); }
const testRoot = path.resolve(o.test); const phase = Number(o.phase);

(async () => {
  const t = T.load(testRoot, phase);
  const now = T.stamp();
  if (o.final) {
    t.final = true; t.finalAt = now; t.history.push({ at: now, type: 'final', text: `Phase ${phase} final — dev no longer changes this phase; new commits go to the next phase.` });
    T.save(testRoot, phase, t); console.log(JSON.stringify({ phase, final: true, at: now })); return;
  }
  if (o.reopen) { t.final = false; t.history.push({ at: now, type: 'reopen', text: `Phase ${phase} reopened.` }); }
  if (t.final && !o.reopen) { console.log(JSON.stringify({ phase, final: true, message: `Phase ${phase} is final since ${t.finalAt}. Scan the next phase, or pass --reopen.` })); return; }
  const repoArg = o.source || t.repo || '';
  const repo = repoArg ? path.resolve(repoArg) : '';
  const hasRepo = !!repo && fs.existsSync(path.join(repo, '.git'));
  const srcDir = path.join(testRoot, '_tracker_sources');
  const docFolders = [...new Set([...String(o.docs || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => path.resolve(x)), ...(fs.existsSync(srcDir) ? [srcDir] : [])])];
  if (!hasRepo && !docFolders.length) { console.error(repo ? `Not a git repo: ${repo} — give --docs <folder> to track the documents instead` : 'Give --source <local repo> and / or --docs <document folder(s)>'); process.exit(1); }
  const warnings = []; if (repo && !hasRepo) warnings.push(`Repo not found on this machine: ${repo} — only documents were scanned`);
  const res0 = T.latestResults(testRoot, phase); const firstRun = Object.values(res0).map((r) => r.at).filter(Boolean).sort()[0];

  // deployed marks from Slack (#…-dev-notice): short sha → time
  const deployed = {};
  for (const x of String(o.deployed || '').split(',').filter(Boolean)) { const [s, at] = x.split('@'); deployed[s.trim().slice(0, 7)] = (at || '').trim(); }

  let since = o.since || t.lastCommit;
  if (hasRepo && !since) {
    const first = firstRun;
    if (first) { try { since = T.git(repo, ['rev-list', '-1', `--before=${first}`, 'HEAD']).trim(); } catch (_) { since = null; } }
    t.since = since ? { sha: since, reason: `HEAD when phase ${phase} was first run (${first})` } : { sha: null, reason: 'last 30 commits (no run found)' };
  }
  const known = new Set(t.changes.map((c) => c.sha));
  const commits = hasRepo ? T.commitsSince(repo, since).filter((c) => c.parents.length < 2 && !known.has(c.sha)) : [];
  const cases = await T.readCases(testRoot, phase, parseTestcases);
  const modules = new Set(cases.map((c) => c.module));
  const added = [];
  for (const c of commits) {
    const d = T.commitDetail(repo, c.sha);
    const ch = {
      id: T.nextChangeId(t), sha: c.sha, short: c.short, time: c.time, author: c.author, subject: c.subject, branch: c.branch,
      labels: T.labelsOf(c.subject, c.branch, c.body), body: T.mask(c.body).slice(0, 6000), areas: [...new Set(d.files.map((f) => f.area))], files: d.files, moreFiles: d.moreFiles,
      summary: '', status: T.CHANGE_STATUS.NEW, impacts: [], drafts: [], decision: { testcase: 'pending', script: 'pending', rerun: 'pending' },
      deployedAt: deployed[c.short.slice(0, 7)] || '', scannedAt: now,
    };
    Object.assign(ch, T.scopeOf(ch));
    const cand = T.candidates(ch, cases);
    ch.ids = cand.ids; ch.candidates = cand.list;
    ch.noTestcaseScreens = cand.ids.screens.filter((s) => !modules.has(s));
    // only CI / docs / build / test files → no test impact (the AI may change it)
    const prodFiles = d.files.filter((f) => !f.test && !['CI', 'Docs', 'Build / deps'].includes(f.area));
    if (!prodFiles.length) { ch.status = T.CHANGE_STATUS.NO_IMPACT; ch.summary = 'Only CI / docs / build / test files changed — no product behaviour change.'; }
    t.changes.push(ch); added.push(ch);
  }
  // documents (and Backlog items saved under _tracker_sources): one record per new / changed change-log row or document
  let docInfo = null;
  if (docFolders.length) {
    const snapDir = path.join(T.paths(testRoot, phase).trk, 'docs_snapshot');
    const sinceDate = firstRun ? new Date(firstRun) : null;
    const r = D.scanDocs({ folders: docFolders, snapDir, seen: t.docSeen || {}, since: sinceDate, mask: T.mask, stamp: T.stamp });
    t.docSeen = r.seen; t.docFolders = docFolders;
    docInfo = { folders: docFolders, firstScan: r.first, since: firstRun || null, records: r.records.length, needsAiRead: r.unread, qa: r.qa || [] };
    // customer Q&A workbooks: re-read at every sync; still-open questions are kept for the page and the final checklist
    t.qa = (r.qa || []).map((x) => ({ ...x, at: now }));
    for (const rec of r.records) {
      const key = `doc:${require('crypto').createHash('sha1').update(`${rec.docKey}|${rec.files[0].snippet}`).digest('hex').slice(0, 12)}`;
      if (known.has(key)) continue; known.add(key);
      const ch = {
        id: T.nextChangeId(t), sha: key, short: 'docs', time: rec.time, author: '', dateOnly: !!rec.dateOnly, subject: rec.subject, branch: '',
        source: 'docs', qa: !!rec.qa, qaOpen: !!rec.qaOpen, docKey: rec.docKey, docPath: rec.path || '', needsAiRead: !!rec.needsAiRead, wholeDoc: !!rec.wholeDoc, docScope: rec.docScope || [],
        labels: rec.labels, body: (rec.body || '').slice(0, 6000), areas: ['Docs'], files: rec.files, moreFiles: 0,
        summary: '', status: T.CHANGE_STATUS.NEW, impacts: [], drafts: [], decision: { testcase: 'pending', script: 'pending', rerun: 'pending' }, deployedAt: '', scannedAt: now,
      };
      Object.assign(ch, T.scopeOf(ch));
      const cand = T.candidates(ch, cases);
      ch.ids = cand.ids; ch.candidates = cand.list; ch.noTestcaseScreens = cand.ids.screens.filter((s) => !modules.has(s));
      t.changes.push(ch); added.push(ch);
    }
  }
  // records of an older version: body + labels again from the local repo (read only)
  for (const ch of t.changes) if (hasRepo && ch.source !== 'docs' && ch.body === undefined) { try { ch.body = T.mask(T.git(repo, ['log', '-1', '--format=%b', ch.sha]).trim()).slice(0, 6000); ch.labels = T.labelsOf(ch.subject, ch.branch || '', ch.body); } catch (_) { ch.body = ''; } }
  for (const ch of t.changes) if (ch.source !== 'docs' && !ch.deployedAt && deployed[ch.short.slice(0, 7)]) ch.deployedAt = deployed[ch.short.slice(0, 7)];
  if (hasRepo) { t.repo = repo; try { t.lastCommit = T.git(repo, ['rev-parse', 'HEAD']).trim(); } catch (_) { /* keep */ } }
  t.lastScanAt = now;
  t.history.push({ at: now, type: 'scan', text: (() => { const c = added.filter((x) => x.source !== 'docs'); const d = added.filter((x) => x.source === 'docs'); const parts = []; if (hasRepo) parts.push(c.length ? `${c.length} new commit(s) ${c[0].short}…${c[c.length - 1].short} (${c.map((x) => x.id).join(', ')})` : 'no new commit'); if (docFolders.length) parts.push(d.length ? `${d.length} document change(s) (${d.map((x) => x.id).join(', ')})` : 'no document change'); return `Scan: ${parts.join('; ')}.`; })() });
  T.save(testRoot, phase, t);
  console.log(JSON.stringify({
    phase, repo: hasRepo ? repo : null, head: hasRepo ? t.lastCommit : null, since: t.since, docs: docInfo, warnings, cases: cases.length, newChanges: added.map((ch) => ({
      id: ch.id, source: ch.source || 'git', docPath: ch.docPath, needsAiRead: ch.needsAiRead, wholeDoc: ch.wholeDoc, short: ch.short, time: ch.time, subject: ch.subject, labels: ch.labels, scope: ch.scope, scopeNote: ch.scopeNote, areas: ch.areas, status: ch.status,
      files: ch.files.map((f) => `${f.area}${f.test ? ' (test)' : ''}: ${f.file} +${f.added}/-${f.deleted}${f.functions.length ? ` [${f.functions.join(' | ')}]` : ''}`),
      ids: ch.ids, noTestcaseScreens: ch.noTestcaseScreens, candidates: ch.candidates.length, candidateSample: ch.candidates.slice(0, 15).map((x) => `${x.sheet}/${x.id} (${x.why})`),
    })),
  }, null, 1));
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
