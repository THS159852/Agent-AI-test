#!/usr/bin/env node
'use strict';
/**
 * Detect format + parse a testcase file and print a normalized summary.
 *   node scripts/parse-testcases.js <testcase-file> [--json out.json] [--full]
 */
const fs = require('fs');
const path = require('path');
const { parseTestcases } = require('../lib/testcase-parser');

(async () => {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { console.error('Usage: node scripts/parse-testcases.js <testcase-file> [--json out.json] [--full]'); process.exit(1); }
  const jIdx = args.indexOf('--json');
  const res = await parseTestcases(path.resolve(process.env.INIT_CWD || process.cwd(), file));
  if (jIdx >= 0 && args[jIdx + 1]) {
    fs.writeFileSync(path.resolve(args[jIdx + 1]), JSON.stringify(res, null, 2), 'utf8');
    console.log(`Saved normalized testcases → ${path.resolve(args[jIdx + 1])}`);
  }
  console.log(`File   : ${res.file}`);
  console.log(`Format : ${res.format}  ${JSON.stringify(res.meta)}`);
  console.log(`Cases  : ${res.cases.length}`);
  for (const c of res.cases) {
    console.log(`\n[${c.id}] ${c.title}${c.priority ? `  (priority: ${c.priority})` : ''}`);
    const d = require('../lib/case-status').decide(c, { retest: args.includes('--retest') });
    if (d.info.statusCol || d.info.bug) console.log(`  Status: ${d.info.status || '(empty)'}${d.info.bug ? ` · Bug: ${d.info.bug}` : ''} → ${d.run ? 'RUN' : 'SKIP'}${d.reason ? ` (${d.reason})` : ''}`);
    if (c.preconditions) console.log(`  Pre : ${c.preconditions.replace(/\n/g, ' / ')}`);
    if (c.testData) console.log(`  Data: ${c.testData.replace(/\n/g, ' / ')}`);
    c.steps.forEach((s) => {
      console.log(`  ${s.no}. ${s.action.replace(/\n/g, ' / ')}`);
      if (s.expected) console.log(`     => ${s.expected.replace(/\n/g, ' / ')}`);
    });
    if (args.includes('--full')) console.log('  raw:', JSON.stringify(c.raw));
  }
  if (res.warnings.length) { console.log('\nWARNINGS:'); res.warnings.forEach((w) => console.log(`  - ${w}`)); }
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
