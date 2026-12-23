#!/usr/bin/env node
/**
 * Run chosen testcases again with their saved scripts — e.g. "chạy lại case số 5", "run case 1, 2, 5, 6, 10, 20 again".
 *
 *   node rerun-case.js <testcase file | result_runtest_… folder> <cases> [--new] [--speed 1.25] [--headed] [--list]
 *     <cases>   5            number in the testcase file (No / order, 1 = first testcase)
 *               1,2,5,6,10,20   several at once (one run, one after the other)
 *               3-7,12       ranges
 *               TC_005       Test Case IDs (mix allowed: 2,TC_010)
 *     --new     write a NEW result folder with only these cases (default: run them again IN the latest result folder,
 *               the other cases keep their result, all reports rebuilt; old evidence kept in attempts/before_rerun_…)
 *     --list    only show which testcases the numbers mean, run nothing
 * Uses <result>/script/run_all.js (whole script) or each case's evidences/case_XX/script/run_case.js.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseTestcases } = require('../lib/testcase-parser');
const hist = require('../lib/run-history');

const argv = process.argv.slice(2);
const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--speed'].includes(argv[i - 1])));
const safeName = (s) => String(s).trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'NO_ID';

function fail(msg) { console.error(`❌ ${msg}`); process.exit(1); }

(async () => {
  if (pos.length < 2) fail('Usage: node rerun-case.js <testcase file | result folder> <cases e.g. 5 or 1,2,5,6,10,20 or 3-7> [--new] [--speed 1.25] [--headed] [--list]');
  let target = path.resolve(pos[0]);
  const selector = pos.slice(1).join(',');
  let resultDir = null; let testcaseFile = null;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    resultDir = target;
    const st = hist.loadState(resultDir);
    testcaseFile = st && st.run && st.run.testcaseFile;
    if (!testcaseFile) fail(`No run state in ${resultDir}`);
  } else {
    if (!fs.existsSync(target)) fail(`Not found: ${target}`);
    testcaseFile = target;
    const prev = hist.resolveRunDir(testcaseFile, 'latest', { completeOnly: false });
    resultDir = prev ? prev.dir : null;
  }
  const parsed = await parseTestcases(testcaseFile);
  const cases = parsed.cases;
  // numbers / ranges / IDs → testcases
  const ids = []; const unknown = [];
  for (const part of selector.split(/[,\s、]+/).filter(Boolean)) {
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    const nums = range ? Array.from({ length: Math.abs(range[2] - range[1]) + 1 }, (_, k) => Math.min(+range[1], +range[2]) + k) : /^\d+$/.test(part) ? [+part] : null;
    if (nums) for (const n of nums) { const c = cases[n - 1]; if (c) ids.push(c.id); else unknown.push(`#${n}`); }
    else { const c = cases.find((x) => x.id === part) || cases.find((x) => safeName(x.id).toLowerCase() === safeName(part).toLowerCase()); if (c) ids.push(c.id); else unknown.push(part); }
  }
  const uniq = [...new Set(ids)];
  console.log(`📄 ${testcaseFile} (${cases.length} testcases)`);
  for (const id of uniq) { const n = cases.findIndex((c) => c.id === id) + 1; console.log(`   #${n}  ${id} — ${cases[n - 1].title}`); }
  if (unknown.length) fail(`Not in the testcase file: ${unknown.join(', ')}`);
  if (!uniq.length) fail('No testcase selected');
  if (flags.has('--list')) return;
  if (!resultDir) fail('No earlier run of this testcase file: write and run the execution script first (the saved scripts come from a run).');

  const pass = [...(val('--speed') ? ['--speed', val('--speed')] : []), ...(flags.has('--headed') ? ['--headed'] : [])];
  const runAll = path.join(resultDir, 'script', 'run_all.js');
  const node = (file, extra) => {
    console.log(`\n▶️  node ${path.relative(resultDir, file)} ${extra.join(' ')}`);
    const p = spawnSync(process.execPath, [file, ...extra, ...pass], { cwd: path.dirname(file), stdio: 'inherit' });
    return p.status;
  };
  console.log(`📁 ${flags.has('--new') ? 'new result folder (only these cases)' : `run again in ${path.basename(resultDir)} (other cases keep their result)`}`);
  if (fs.existsSync(runAll)) {
    process.exitCode = node(runAll, flags.has('--new') ? ['--only', uniq.join(',')] : ['--redo', uniq.join(',')]) || 0;
    return;
  }
  // no whole script: each case's own script
  const evDir = path.join(resultDir, 'evidences');
  const folders = fs.existsSync(evDir) ? fs.readdirSync(evDir) : [];
  const missing = [];
  for (const id of uniq) {
    const f = folders.find((x) => new RegExp(`^case_\\d+_${safeName(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i').test(x));
    const s = f && path.join(evDir, f, 'script', 'run_case.js');
    if (!s || !fs.existsSync(s)) { missing.push(id); continue; }
    node(s, flags.has('--new') ? [] : ['--redo']);
  }
  if (missing.length) fail(`No saved script for: ${missing.join(', ')} — write the script for them and run createRun({ resume: '${path.basename(resultDir)}', redo: ${JSON.stringify(missing)} })`);
})().catch((e) => fail(e.message));
