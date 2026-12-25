#!/usr/bin/env node
'use strict';
/**
 * One command after the user pulled the product repo by hand: read the new commits (LOCAL repo, read only — never
 * push / commit / pull / fetch there), rebuild the tracker page, re-check it, and (with --serve) show the local web.
 *
 *   node tracker-update.js --test <test root> [--source <repo>] [--docs <folder|file>,...] [--phase N] [--deployed sha@time,...] [--serve] [--project RMIF] [--slack <channel id>]
 *   node tracker-update.js --test <test root> --set-artifact <slug> [<url>]     (remember the claude.ai artifact)
 *
 * Settings are kept in <test root>/_change_tracker_site/tracker.config.json (source repo, project, artifact slug), so
 * after the first run only --test is needed. Phase: the highest phase that is not final (or --phase).
 * First run with --serve starts the local web and opens the browser; later runs just rebuild — the open page reloads
 * its data by itself. The claude.ai artifact is created / updated by Claude (/qa-change-tracker), not by this script.
 * Prints a JSON summary; "needsImpact" lists the new changes whose affected testcases Claude still has to check.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync, spawn } = require('child_process');
const T = require('../lib/tracker');

const a = process.argv.slice(2); const o = {}; const pos = [];
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; } else pos.push(a[i]);
if (!o.test) { console.error('Usage: node tracker-update.js --test <test root> [--source <repo>] [--phase N] [--deployed sha@time,...] [--serve] | --set-artifact <slug> [url]'); process.exit(1); }
const testRoot = path.resolve(o.test);
const site = path.join(testRoot, '_change_tracker_site');
const cfgFile = path.join(site, 'tracker.config.json');
let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) { cfg = {}; }
const saveCfg = () => { fs.mkdirSync(site, { recursive: true }); fs.writeFileSync(cfgFile, `${JSON.stringify(cfg, null, 2)}\n`); };
const node = (script, args) => execFileSync(process.execPath, [path.join(__dirname, script), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

if (o['set-artifact']) {
  cfg.artifact = { slug: o['set-artifact'], url: pos[0] || (cfg.artifact && cfg.artifact.url) || '', savedAt: T.stamp() };
  saveCfg(); console.log(JSON.stringify({ artifact: cfg.artifact })); process.exit(0);
}

if (o.source) cfg.source = path.resolve(o.source);
if (o.docs) cfg.docs = String(o.docs).split(',').map((x) => path.resolve(x.trim())).filter(Boolean);
if (o['no-repo']) delete cfg.source;
if (o.project) cfg.project = o.project;
if (o.slack) cfg.slack = o.slack;
// no repo on this machine (not allowed / not cloned) → documents; doc folders next to the test root are found by name
const hasRepo = !!cfg.source && fs.existsSync(path.join(cfg.source, '.git'));
if (!cfg.docs || !cfg.docs.length) { const g = require('../lib/tracker-docs').guessDocFolders(testRoot); if (g.length) { cfg.docs = g; cfg.docsGuessed = true; } }
if (!hasRepo && !(cfg.docs || []).length && !fs.existsSync(path.join(testRoot, '_tracker_sources'))) { console.error('First run: give --source <local repo folder> and / or --docs <document folder(s)> (remembered). No repo on this machine? --docs is enough.'); process.exit(1); }
saveCfg();

const phases = T.phasesOf(testRoot);
const phase = Number(o.phase) || [...phases].reverse().find((n) => !T.load(testRoot, n).final) || phases[phases.length - 1];
if (!phase) { console.error(`No phase<N> folder in ${testRoot}`); process.exit(1); }

const scanArgs = ['--test', testRoot, '--phase', String(phase), ...(cfg.source ? ['--source', cfg.source] : []), ...((cfg.docs || []).length ? ['--docs', cfg.docs.join(',')] : [])];
if (o.deployed) scanArgs.push('--deployed', o.deployed);
const scan = JSON.parse(node('tracker-scan.js', scanArgs));
node('tracker-site.js', ['--test', testRoot, ...(cfg.project ? ['--project', cfg.project] : [])]);
const t = T.load(testRoot, phase);
const needsImpact = t.changes.filter((c) => c.status === T.CHANGE_STATUS.NEW && !(c.impacts || []).length && !(c.drafts || []).length).map((c) => ({ id: c.id, source: c.source || 'git', short: c.short, subject: c.subject, ...(c.source === 'docs' ? { docPath: c.docPath, needsAiRead: c.needsAiRead, wholeDoc: c.wholeDoc } : {}) }));
let check = 'skipped (impact not checked yet — Claude checks it, then runs tracker-check.js)';
if (!needsImpact.length) { try { node('tracker-check.js', ['--test', testRoot]); check = 'OK'; } catch (e) { check = `problems — see ${path.join(site, '_check', 'check_report.md')}`; } }

const out = { phase, repo: hasRepo ? cfg.source : null, docs: scan.docs || null, warnings: scan.warnings || [], head: scan.head ? scan.head.slice(0, 7) : '', newChanges: (scan.newChanges || []).length, needsImpact, check, site, artifact: cfg.artifact || null };

if (!o.serve) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
// local web: reuse a running server of this site, else start one (detached, keeps running) and open the browser
const port = Number(cfg.port) || 4790;
const probe = () => new Promise((res) => { const q = http.get({ host: '127.0.0.1', port, path: '/data.json', timeout: 1500 }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on('error', () => res(false)); q.on('timeout', () => { q.destroy(); res(false); }); });
(async () => {
  const url = `http://127.0.0.1:${port}/`;
  if (await probe()) { out.web = `${url} (already open — the page reloads the new data by itself)`; }
  else {
    const child = spawn(process.execPath, [path.join(__dirname, 'tracker-serve.js'), '--test', testRoot, '--port', String(port), ...(o['no-open'] ? ['--no-open'] : [])], { detached: true, stdio: 'ignore' });
    child.unref(); cfg.port = port; saveCfg();
    out.web = `${url} (started${o['no-open'] ? '' : ', opened in the browser'})`;
  }
  console.log(JSON.stringify(out, null, 1));
})();
