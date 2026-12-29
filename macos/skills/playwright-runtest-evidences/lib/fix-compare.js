'use strict';
/**
 * Bug → fixed: a testcase that was NG (bug) in an earlier run and is OK now keeps the evidence of BOTH runs side by side
 * in its evidence folder, so the bug and the fix can be compared:
 *
 *   evidences/case_XX_<ID>/                 ← evidence of the run that passed (the fix)
 *   evidences/case_XX_<ID>/bug_vs_fixed/
 *       bug_<run folder or "rerun_ddmm_hhmmss">/   ← copy of the evidence of the NG run (screenshots, video, report)
 *       compare.html                         ← side by side: video, every step (status, actual, screenshots), bug report
 *       compare.md                           ← the same as Markdown
 *
 * Where the NG evidence comes from (first match):
 *   1. run again in the same folder (--redo / rerun-case.js): the evidence moved aside to attempts/before_rerun_*;
 *   2. retest of the NG cases (createRun({ rerun })): that run;
 *   3. otherwise the latest earlier run of the same testcase file in which the case was executed — when it was NG.
 * A redo after a SCRIPT fix is not a product fix (its NG came from the script) → no comparison.
 * The NG evidence is copied (not moved): the earlier result folder stays complete.
 * createRun({ fixCompare: false }) turns it off.
 */
const fs = require('fs');
const path = require('path');
const hist = require('./run-history');
const { lb } = require('./status-label');

const SKIP_DIRS = new Set(['script', 'attempts', 'bug_vs_fixed']);
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const enc = (p) => String(p).split('/').map(encodeURIComponent).join('/');
const md = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const executed = (c) => c && c.executed !== false && ['PASS', 'FAIL', 'BLOCKED'].includes(c.status) && !c.keptFrom;

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const s = path.join(src, e.name); const d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s, d); else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

/** The NG run of case c before this run → { label, when, dir (its evidence folder), result } or null. */
function findBugRun(run, c, redoOf) {
  if (redoOf) {
    if (run.opts.rerunReason !== 'rerun' || redoOf.status !== 'FAIL') return null;   // script fix → not a product fix
    const aside = run._redoAside && run._redoAside[c.id];
    return aside && fs.existsSync(aside) ? { label: `rerun_${path.basename(aside).replace(/^before_rerun_/, '')}`, from: `this folder (attempts/${path.basename(aside)})`, when: redoOf.startedAt, dir: aside, result: redoOf } : null;
  }
  let runs = hist.previousRuns(run.testcaseFile, { exclude: run.dir });
  if (run.rerunPrevDir) { const i = runs.findIndex((x) => path.resolve(x.dir) === path.resolve(run.rerunPrevDir)); if (i > 0) runs = runs.slice(i); }
  for (const p of runs) {
    const was = (p.data.cases || []).find((x) => x.id === c.id);
    if (!executed(was)) continue;            // not run / kept from an older run there → look further back
    if (was.status !== 'FAIL' || !was.evidenceFolder) return null;
    const dir = path.join(p.dir, was.evidenceFolder);
    return fs.existsSync(dir) ? { label: p.name, from: p.name, when: was.startedAt, dir, result: was } : null;
  }
  return null;
}

function stepPairs(bug, fixed) {
  const nos = [...new Set([...(bug.steps || []), ...(fixed.steps || [])].map((s) => s.no))].sort((a, b) => Number(a) - Number(b));
  return nos.map((no) => ({ no, b: (bug.steps || []).find((s) => s.no === no) || null, f: (fixed.steps || []).find((s) => s.no === no) || null }));
}

function videos(r) { return r.videos && r.videos.length ? r.videos : r.video ? [{ device: '', file: r.video }] : []; }

function html(c, bug, fixed, bugRel, fixedRel, info) {
  const cell = (s, rel, cls) => {
    if (!s) return `<td class="${cls}"><i>-</i></td>`;
    const imgs = (s.evidences || []).filter((f) => /\.(png|jpe?g|gif|webp)$/i.test(f))
      .map((f) => `<a href="${enc(rel + f)}" target="_blank"><img src="${enc(rel + f)}" loading="lazy" alt="${esc(f)}"></a>`).join('');
    const other = (s.evidences || []).filter((f) => !/\.(png|jpe?g|gif|webp)$/i.test(f)).map((f) => `<a href="${enc(rel + f)}">${esc(f)}</a>`).join('<br>');
    return `<td class="${cls}"><b class="st ${esc(s.status)}">${esc(lb(s.status))}</b><div class="act">${esc(s.actual || s.reason || '')}</div>${imgs}${other ? `<div>${other}</div>` : ''}</td>`;
  };
  const vid = (r, rel) => videos(r).map((v) => `<figure><video controls preload="metadata" src="${enc(rel + v.file)}"></video><figcaption>${esc(v.device || v.file)}</figcaption></figure>`).join('') || '<i>no video</i>';
  const rows = stepPairs(bug, fixed).map(({ no, b, f }) => {
    const s = f || b;
    return `<tr><th>${esc(no)}</th><td class="txt">${esc(s.action)}<div class="exp">${esc(s.expected || '')}</div></td>${cell(b, bugRel, 'bug')}${cell(f, fixedRel, 'fix')}</tr>`;
  }).join('\n');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bug vs fixed — ${esc(c.id)}</title><style>
body{font:14px/1.45 system-ui,sans-serif;margin:16px;color:#222}h1{font-size:20px;margin:0 0 8px}
table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:1px solid #ccc;padding:6px;vertical-align:top;overflow-wrap:anywhere}
thead th{background:#f3f3f3;position:sticky;top:0}col.no{width:44px}col.txt{width:22%}
td.bug{background:#fff6f6}td.fix{background:#f5fff6}img{max-width:100%;display:block;margin:4px 0;border:1px solid #ddd}
.st{display:inline-block;padding:0 6px;border-radius:3px;color:#fff;background:#888}.st.PASS{background:#2e7d32}.st.FAIL{background:#c62828}.st.BLOCKED{background:#ef6c00}
.exp{color:#555;margin-top:4px;font-size:12px}.act{white-space:pre-wrap;font-size:12px;margin:4px 0}
.vids{display:grid;grid-template-columns:1fr 1fr;gap:12px}video{width:100%}figure{margin:0}
.meta td{width:50%}@media(max-width:700px){.vids{grid-template-columns:1fr}}
</style></head><body>
<h1>Bug → fixed: ${esc(c.id)} — ${esc(c.title)}</h1>
<table class="meta"><tr><th>❌ Run with the bug</th><th>✅ Run after the fix</th></tr>
<tr><td>${esc(info.bugFrom)}<br>${esc(bug.startedAt || '')}<br><b>${esc(bug.reason || '')}</b>${bug.bugReport ? `<br>Bug report: <code>${esc(bug.bugReport)}</code>` : ''}</td>
<td>${esc(info.fixedFrom)}<br>${esc(fixed.startedAt || '')}<br><b>${esc(lb('PASS'))}</b></td></tr></table>
<h2>Video</h2><div class="vids"><div>${vid(bug, bugRel)}</div><div>${vid(fixed, fixedRel)}</div></div>
<h2>Steps</h2><table><colgroup><col class="no"><col class="txt"><col><col></colgroup>
<thead><tr><th>#</th><th>Action / expected</th><th>❌ Bug</th><th>✅ Fixed</th></tr></thead><tbody>
${rows}
</tbody></table></body></html>`;
}

function markdown(c, bug, fixed, bugRel, fixedRel, info) {
  const L = [`# Bug → fixed — ${c.id}`, '', `${c.title}`, '', '| | ❌ Run with the bug | ✅ Run after the fix |', '|---|---|---|',
    `| Run | ${md(info.bugFrom)} | ${md(info.fixedFrom)} |`, `| Started | ${bug.startedAt || '-'} | ${fixed.startedAt || '-'} |`,
    `| Result | ${lb('FAIL')} — ${md(bug.reason)} | ${lb('PASS')} |`, `| Bug report | ${bug.bugReport ? '`' + md(bug.bugReport) + '`' : '-'} | |`,
    `| Video | ${videos(bug).map((v) => `[${v.device || v.file}](${enc(bugRel + v.file)})`).join('<br>') || '-'} | ${videos(fixed).map((v) => `[${v.device || v.file}](${enc(fixedRel + v.file)})`).join('<br>') || '-'} |`, '',
    '## Steps', '', '| # | Action | ❌ Bug | ✅ Fixed |', '|---|---|---|---|'];
  const ev = (s, rel) => (s ? `${lb(s.status)}${s.actual ? ': ' + md(s.actual) : ''}${(s.evidences || []).map((f) => `<br>[${f}](${enc(rel + f)})`).join('')}` : '-');
  for (const { no, b, f } of stepPairs(bug, fixed)) L.push(`| ${no} | ${md((f || b).action)} | ${ev(b, bugRel)} | ${ev(f, fixedRel)} |`);
  L.push('', '_Open compare.html for the screenshots and videos side by side._', '');
  return L.join('\n');
}

/** Called after the case finished. r = this run's result (must be PASS), dir = its evidence folder. */
function writeFixCompare(run, c, r, dir, redoOf) {
  if (run.opts.fixCompare === false || run.scriptCheck || r.status !== 'PASS' || r.executed === false) return null;
  const bug = findBugRun(run, c, redoOf);
  if (!bug) return null;
  const out = path.join(dir, 'bug_vs_fixed');
  const bugDir = path.join(out, `bug_${bug.label}`.replace(/[^\w.-]+/g, '_'));
  copyDir(bug.dir, bugDir);
  const bugRel = `${path.basename(bugDir)}/`; const fixedRel = '../';
  const info = { bugFrom: bug.from, fixedFrom: `${path.basename(run.dir)}${redoOf ? ' (run again in the same folder)' : ''}` };
  fs.writeFileSync(path.join(out, 'compare.html'), html(c, bug.result, r, bugRel, fixedRel, info), 'utf8');
  fs.writeFileSync(path.join(out, 'compare.md'), markdown(c, bug.result, r, bugRel, fixedRel, info), 'utf8');
  // bug report of the NG run: note that the retest passed (bug-cleanup / tracker can show it as fixed)
  if (bug.result.bugReport) {
    try {
      const bj = path.join(path.dirname(path.resolve(path.dirname(run.testcaseFile), bug.result.bugReport)), 'bug.json');
      const j = JSON.parse(fs.readFileSync(bj, 'utf8'));
      if (!j.invalid) { j.fixed = true; j.fixedIn = `${path.basename(run.dir)}/${r.evidenceFolder}`; j.fixedAt = r.endedAt || new Date().toISOString(); fs.writeFileSync(bj, JSON.stringify(j, null, 2), 'utf8'); }
    } catch (_) { /* no bug.json */ }
  }
  r.fixCompare = { from: bug.from, bugEvidence: `bug_vs_fixed/${path.basename(bugDir)}`, html: 'bug_vs_fixed/compare.html', md: 'bug_vs_fixed/compare.md', bugReason: bug.result.reason || '', bugReport: bug.result.bugReport || '' };
  r.notes.push(`Bug → fixed: was NG in ${bug.from} (${String(bug.result.reason || '').slice(0, 120)}). Evidence of both runs side by side: ${r.evidenceFolder}/bug_vs_fixed/compare.html`);
  return r.fixCompare;
}

module.exports = { writeFixCompare, findBugRun };
