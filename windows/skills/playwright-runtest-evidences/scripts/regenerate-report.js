#!/usr/bin/env node
'use strict';
/**
 * Re-generate every report of an existing run from report/results.json
 * (e.g. after a manual verification changed a BLOCKED step to PASS/FAIL).
 *   node scripts/regenerate-report.js <result_runtest_ddmm_hhmm folder>
 */
const fs = require('fs');
const path = require('path');
const { parseTestcases } = require('../lib/testcase-parser');
const { writeAllReports, writeCaseEvidenceReport } = require('../lib/reporters');
const { summarize } = require('../lib/runner');

(async () => {
  const dir = process.argv[2] && path.resolve(process.argv[2]);
  const jf = dir && path.join(dir, 'report', 'results.json');
  if (!jf || !fs.existsSync(jf)) { console.error('Usage: node scripts/regenerate-report.js <result folder containing report/results.json>'); process.exit(1); }
  const data = JSON.parse(fs.readFileSync(jf, 'utf8'));
  // Re-derive case status from step statuses that were edited by hand
  for (const c of data.cases) {
    const st = c.steps.map((s) => s.status);
    if (c.executed !== false && !['SKIPPED', 'NOT RUN', 'IN PROGRESS', 'QA', 'RETEST'].includes(c.status) && st.length) {
      c.status = st.includes('FAIL') ? 'FAIL' : st.includes('BLOCKED') ? 'BLOCKED' : st.every((x) => x === 'PASS') ? 'PASS' : st.every((x) => x === 'NOT RUN') ? (c.status === 'BLOCKED' || c.blockedBy ? 'BLOCKED' : 'IN PROGRESS') : 'BLOCKED';
      if (c.status === 'PASS') c.reason = '';
    }
    if (c.evidenceFolder) writeCaseEvidenceReport(path.join(dir, c.evidenceFolder, 'evidence-report.md'), c);
  }
  data.summary = summarize(data.cases);
  data.run.regeneratedAt = new Date().toISOString();
  const parsed = await parseTestcases(data.run.testcaseFile);
  const files = await writeAllReports(dir, data, parsed);
  console.log('Regenerated:'); files.forEach((f) => console.log('  ' + f));
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
