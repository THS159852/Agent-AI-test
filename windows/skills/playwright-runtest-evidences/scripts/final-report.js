#!/usr/bin/env node
'use strict';
/**
 * Final test report of a ticket: every testcase of the testcase file with its latest result over all runs
 * (first run + retests), run history, bug report, Backlog bug ticket and Evidences (Done / Not yet).
 *   node scripts/final-report.js <testcase file> [--out <file.xlsx>] [--include-incomplete]
 * → final_report/final_report_<file>_ddmm_hhmm.xlsx next to the testcase file.
 */
const path = require('path');
const { writeFinalReport } = require('../lib/test-report');
const { lb, ORDER } = require('../lib/status-label');

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--out');
if (!file) { console.error('Usage: node scripts/final-report.js <testcase file> [--out <file.xlsx>] [--include-incomplete]'); process.exit(1); }
const oi = args.indexOf('--out');
writeFinalReport(path.resolve(file), { out: oi >= 0 ? path.resolve(args[oi + 1]) : undefined, includeIncomplete: args.includes('--include-incomplete') })
  .then((r) => {
    console.log(`📊 Final report: ${r.file}`);
    console.log(`   ${r.testcases} testcase(s) from ${r.runs.length} run(s): ${r.runs.join(', ')}`);
    console.log(`   Total ${r.summary.total} | ${ORDER.map((k) => `${lb(k)} ${r.summary[k] || 0}`).join(' | ')} | Pass rate ${r.summary.passRate}`);
  })
  .catch((e) => { console.error(`❌ ${e.message}`); process.exit(1); });
