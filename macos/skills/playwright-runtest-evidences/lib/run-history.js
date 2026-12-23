'use strict';
/**
 * Earlier runs of the same testcase file (result_runtest_* folders next to it):
 *   - rerun   createRun({ rerun: 'failed' | '<result folder>' })  → only the FAIL testcases of the previous run
 *   - resume  createRun({ resume: true | '<result folder>' })      → continue an interrupted run in the same folder
 *   - compare with the previous run → report/comparison.md (new FAIL / fixed / still FAIL / other changes)
 *   - visual  screenshots compared with the previous run → report/visual-diff.md + visual-diff/<case>/<file>
 */
const fs = require('fs');
const path = require('path');

const STATE = '.run-state.json';
const { lb } = require('./status-label');

/** result_runtest_* folders of this testcase file, newest first (by start time in the results, then folder time). */
function previousRuns(testcaseFile, { exclude } = {}) {
  const parent = path.dirname(path.resolve(testcaseFile));
  const base = path.basename(testcaseFile);
  if (!fs.existsSync(parent)) return [];
  const out = [];
  for (const n of fs.readdirSync(parent)) {
    if (!/^result_runtest_/.test(n)) continue;
    const dir = path.join(parent, n);
    if (exclude && path.resolve(dir) === path.resolve(exclude)) continue;
    const res = path.join(dir, 'report', 'results.json');
    const st = path.join(dir, 'report', STATE);
    const file = fs.existsSync(res) ? res : fs.existsSync(st) ? st : null;
    if (!file) continue;
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { continue; }
    const tf = data.run && data.run.testcaseFile;
    if (tf && path.basename(tf) !== base) continue; // another testcase file in the same folder
    out.push({ dir, name: n, complete: file === res, data, time: Date.parse((data.run && data.run.startedAt) || '') || fs.statSync(file).mtimeMs });
  }
  return out.sort((a, b) => b.time - a.time);
}

function resolveRunDir(testcaseFile, which, { exclude, completeOnly } = {}) {
  if (which && which !== true && typeof which === 'string' && !/^(failed|fail|latest|last)$/i.test(which)) {
    const dir = path.isAbsolute(which) ? which : path.join(path.dirname(path.resolve(testcaseFile)), which);
    const runs = previousRuns(testcaseFile).filter((r) => path.resolve(r.dir) === path.resolve(dir));
    if (!runs.length) throw new Error(`No run results found in ${dir}`);
    return runs[0];
  }
  const runs = previousRuns(testcaseFile, { exclude }).filter((r) => !completeOnly || r.complete);
  return runs[0] || null;
}

/** Save the progress after every testcase (used by resume). */
function saveState(run) {
  const data = { run: { testcaseFile: run.testcaseFile, startedAt: run.startedAt, folder: run.dir }, seq: run.seq, cases: [...run.results.values()], issues: run.issues || [], gaps: run.gaps || [] };
  fs.writeFileSync(path.join(run.reportDir, STATE), JSON.stringify(data, null, 2), 'utf8');
  require('./resume-note').writeResume(run);   // RESUME.md: hand-over for a new session
}

function loadState(dir) {
  for (const f of [path.join(dir, 'report', STATE), path.join(dir, 'report', 'results.json')]) {
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  }
  return null;
}

// ----------------------------------------------------------------------------- comparison
const DONE = new Set(['PASS', 'FAIL', 'BLOCKED']);
function compareRuns(prev, cases) {
  const before = new Map((prev.data.cases || []).map((c) => [c.id, c]));
  const rows = { newFail: [], fixed: [], stillFail: [], changed: [], same: 0 };
  for (const c of cases) {
    const p = before.get(c.id);
    const was = p ? p.status : '(not in previous run)';
    if (!DONE.has(c.status) || c.executed === false) continue; // not executed this time
    const row = { id: c.id, title: c.title, was, now: c.status, reason: c.reason || '', wasReason: p ? p.reason || '' : '' };
    if (c.status === 'FAIL' && was === 'FAIL') rows.stillFail.push(row);
    else if (c.status === 'FAIL') rows.newFail.push(row);
    else if (was === 'FAIL' && c.status === 'PASS') rows.fixed.push(row);
    else if (was !== c.status) rows.changed.push(row);
    else rows.same += 1;
  }
  return { previous: prev.name, ...rows };
}

function comparisonMd(cmp) {
  const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
  const L = [`# Comparison with the previous run — ${cmp.previous}`, '',
    `| New ${lb('FAIL')} | Fixed (${lb('FAIL')} → ${lb('PASS')}) | Still ${lb('FAIL')} | Other changes | Unchanged |`, '|---|---|---|---|---|',
    `| ${cmp.newFail.length} | ${cmp.fixed.length} | ${cmp.stillFail.length} | ${cmp.changed.length} | ${cmp.same} |`, ''];
  const table = (title, rows, withWas) => {
    if (!rows.length) return;
    L.push(`## ${title}`, '', withWas ? '| Test Case ID | Title | Before | Now | Reason now |' : '| Test Case ID | Title | Reason now | Reason before |',
      withWas ? '|---|---|---|---|---|' : '|---|---|---|---|');
    rows.forEach((r) => L.push(withWas ? `| ${cell(r.id)} | ${cell(r.title)} | ${lb(r.was)} | ${lb(r.now)} | ${cell(r.reason)} |` : `| ${cell(r.id)} | ${cell(r.title)} | ${cell(r.reason)} | ${cell(r.wasReason)} |`));
    L.push('');
  };
  table(`❌ New ${lb('FAIL')}`, cmp.newFail, true);
  table(`✅ Fixed (${lb('FAIL')} → ${lb('PASS')})`, cmp.fixed, true);
  table(`🔁 Still ${lb('FAIL')}`, cmp.stillFail, false);
  table('↔️ Other status changes', cmp.changed, true);
  return L.join('\n');
}

// ----------------------------------------------------------------------------- visual diff
/**
 * Compare the screenshots of each testcase with the same file in the previous run (pixel diff in the browser).
 * Informational only — never changes a status. The bottom-right evidence caption is ignored.
 */
async function visualDiff(run, prev, cases, { threshold = 0.002 } = {}) {
  const before = new Map((prev.data.cases || []).map((c) => [c.id, c]));
  const pairs = [];
  for (const c of cases) {
    const p = before.get(c.id);
    if (!p || !p.evidenceFolder || !c.evidenceFolder || !DONE.has(c.status) || c.executed === false) continue;
    for (const sc of c.screenshots || []) {
      if (!/\.png$/i.test(sc.file)) continue;
      const a = path.join(prev.dir, p.evidenceFolder, sc.file);
      const b = path.join(run.dir, c.evidenceFolder, sc.file);
      if (fs.existsSync(a) && fs.existsSync(b)) pairs.push({ c, file: sc.file, label: sc.label, a, b });
    }
  }
  if (!pairs.length) return { previous: prev.name, compared: 0, changed: [] };
  const ctx = await run._renderContext();
  const page = await ctx.newPage();
  const changed = [];
  try {
    for (const p of pairs) {
      const res = await page.evaluate(async ({ a, b }) => {
        const load = (src) => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; });
        const [ia, ib] = [await load(a), await load(b)];
        if (ia.width !== ib.width || ia.height !== ib.height) return { sizeChanged: `${ia.width}x${ia.height} → ${ib.width}x${ib.height}` };
        const w = ia.width; const h = ia.height;
        const cv = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h); };
        const da = cv(ia); const db = cv(ib);
        const capX = Math.floor(w * 0.45); const capY = h - Math.max(28, Math.round(h * 0.08)); // evidence caption (bottom right, scaled on mobile) differs per run
        const out = document.createElement('canvas'); out.width = w * 3 + 20; out.height = h + 28;
        const o = out.getContext('2d');
        o.fillStyle = '#fff'; o.fillRect(0, 0, out.width, out.height);
        o.fillStyle = '#202124'; o.font = '600 16px system-ui, sans-serif';
        o.fillText('Previous run', 8, 19); o.fillText('This run', w + 18, 19); o.fillText('Changed pixels (red)', w * 2 + 28, 19);
        o.drawImage(ia, 0, 28); o.drawImage(ib, w + 10, 28);
        const diff = o.createImageData(w, h); let n = 0; let minX = w; let minY = h; let maxX = 0; let maxY = 0;
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const k = (y * w + x) * 4;
            const d = Math.abs(da.data[k] - db.data[k]) + Math.abs(da.data[k + 1] - db.data[k + 1]) + Math.abs(da.data[k + 2] - db.data[k + 2]);
            const ignore = x >= capX && y >= capY;
            if (d > 48 && !ignore) {
              n += 1; diff.data[k] = 229; diff.data[k + 1] = 57; diff.data[k + 2] = 53; diff.data[k + 3] = 255;
              if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
            } else {
              const g = (db.data[k] + db.data[k + 1] + db.data[k + 2]) / 3;
              diff.data[k] = diff.data[k + 1] = diff.data[k + 2] = 200 + g / 5; diff.data[k + 3] = 255;
            }
          }
        }
        o.putImageData(diff, w * 2 + 20, 28);
        if (n) { o.strokeStyle = '#e53935'; o.lineWidth = 3; o.strokeRect(w + 10 + minX - 3, 28 + minY - 3, maxX - minX + 6, maxY - minY + 6); }
        return { ratio: n / (w * h), png: n ? out.toDataURL('image/png') : null, box: n ? [minX, minY, maxX, maxY] : null };
      }, { a: `data:image/png;base64,${fs.readFileSync(p.a).toString('base64')}`, b: `data:image/png;base64,${fs.readFileSync(p.b).toString('base64')}` });
      if (res.sizeChanged || res.ratio > threshold) {
        const rel = path.join('visual-diff', path.basename(p.c.evidenceFolder), p.file.replace(/\.png$/i, '_diff.png'));
        if (res.png) {
          fs.mkdirSync(path.dirname(path.join(run.dir, rel)), { recursive: true });
          fs.writeFileSync(path.join(run.dir, rel), Buffer.from(res.png.split(',')[1], 'base64'));
        }
        changed.push({ id: p.c.id, file: p.file, label: p.label, ratio: res.ratio, sizeChanged: res.sizeChanged || '', diff: res.png ? rel.split(path.sep).join('/') : '' });
      }
    }
  } finally { await page.close().catch(() => {}); }
  return { previous: prev.name, compared: pairs.length, changed };
}

function visualDiffMd(v) {
  const L = [`# Screen changes compared with the previous run — ${v.previous}`, '',
    `_${v.compared} screenshot(s) compared with the same screenshot of the previous run. Informational: statuses are not changed —`,
    'look at each changed screen and decide if it is an expected change or a UI bug._', ''];
  if (!v.changed.length) { L.push('No visible change.'); return L.join('\n'); }
  L.push('| Test Case ID | Screenshot | Changed | Diff image |', '|---|---|---|---|');
  v.changed.forEach((c) => L.push(`| ${c.id} | ${c.file} — ${String(c.label || '').replace(/\|/g, '\\|')} | ${c.sizeChanged ? 'size ' + c.sizeChanged : (c.ratio * 100).toFixed(2) + '% of pixels'} | ${c.diff ? `[${c.diff}](../${c.diff.split('/').map(encodeURIComponent).join('/')})` : '-'} |`));
  return L.join('\n');
}

module.exports = { previousRuns, resolveRunDir, saveState, loadState, compareRuns, comparisonMd, visualDiff, visualDiffMd, STATE };
