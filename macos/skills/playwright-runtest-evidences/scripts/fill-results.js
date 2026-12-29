#!/usr/bin/env node
'use strict';
/**
 * Write run results INTO the testcase file itself (company template columns):
 *   node scripts/fill-results.js --file <testcase.xlsx> [--first <result folder>] [--retest <folder> <folder>…]
 *                                [--auto] [--pic <name>] [--date-format mm/dd/yyyy] [--dry-run]
 *
 *   first run of a case  → Result / Date / PIC
 *   later runs           → Re-test result / Re-test date / PIC only (NG→OK / NG→NG); the first result is never changed
 *   several folders      → oldest first, so the latest run by time wins the re-test columns
 *   --auto               → every result_runtest_* folder next to the testcase file (complete runs), oldest first
 *   Ticket No stays empty for the user. A copy of the file is kept in _old/testcase/ before it is written.
 *   Close the file in Excel first.
 */
const fs = require('fs');
const path = require('path');
const { fillResults } = require('../lib/result-writeback');

const argv = process.argv.slice(2);
const base = process.env.INIT_CWD || process.cwd();
const val = (f) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined; };
const list = (f) => { const i = argv.indexOf(f); if (i < 0) return []; const out = []; for (let k = i + 1; k < argv.length && !argv[k].startsWith('--'); k++) out.push(argv[k]); return out; };

(async () => {
  const file = val('--file') && path.resolve(base, val('--file'));
  if (!file || !fs.existsSync(file)) { console.error('Usage: node scripts/fill-results.js --file <testcase.xlsx> [--first <folder>] [--retest <folder>…] [--auto] [--pic <name>] [--date-format mm/dd/yyyy] [--dry-run]'); process.exit(2); }
  const first = val('--first') ? [path.resolve(base, val('--first'))] : [];
  const retest = list('--retest').map((f) => path.resolve(base, f));
  let folders = [...first, ...retest];
  if (argv.includes('--auto') || !folders.length) {
    const dir = path.dirname(file);
    folders = fs.readdirSync(dir).filter((n) => /^result_runtest_/.test(n)).map((n) => path.join(dir, n))
      .filter((d) => fs.existsSync(path.join(d, 'report', 'results.json')))
      .filter((d) => { try { return path.resolve(JSON.parse(fs.readFileSync(path.join(d, 'report', 'results.json'), 'utf8')).run.testcaseFile) === path.resolve(file); } catch (_) { return false; } });
    if (!folders.length) { console.error(`No result_runtest_* folder of ${path.basename(file)} found next to it`); process.exit(2); }
  }
  for (const f of folders) if (!fs.existsSync(path.join(f, 'report', 'results.json'))) { console.error(`No report/results.json in ${f}`); process.exit(2); }
  const res = await fillResults(file, folders.map((folder) => ({ folder })), {
    pic: val('--pic'), dateFormat: val('--date-format'), dryRun: argv.includes('--dry-run'), retestFolders: new Set(retest),
  });
  const n = (k) => res.written.filter((x) => x.did === k).length;
  console.log(`${res.saved ? 'Written into' : argv.includes('--dry-run') ? 'Dry run (nothing written) for' : 'Nothing to write in'} ${path.basename(file)}`);
  console.log(`Runs (oldest first): ${res.runs.map((r) => path.basename(r)).join(' → ')}`);
  console.log(`First results: ${n('first')} · Re-tests: ${n('retest')} · First result kept: ${n('kept')} · Already written before: ${n('already written')} · Skipped: ${n('skipped')}`);
  for (const x of res.written.filter((w) => !['skipped', 'already written'].includes(w.did))) console.log(`   ${x.run} · ${x.id} (${x.sheet} row ${x.row}): ${x.status} → ${x.did}`);
  if (res.sheetsWithoutTemplate.length) console.log(`⚠️  No Result / Re-test result columns in sheet(s): ${res.sheetsWithoutTemplate.join(', ')} - not written`);
  if (res.backup) console.log(`Copy before writing: ${res.backup}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
