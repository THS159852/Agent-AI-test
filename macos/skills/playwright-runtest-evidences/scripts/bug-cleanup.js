#!/usr/bin/env node
'use strict';
/**
 * Bug folders that came from a script error (false NG), not from the product:
 *   node scripts/bug-cleanup.js --testcase <testcase file>                       list bug folders marked invalid
 *   node scripts/bug-cleanup.js --testcase <file> --mark <bug folder> --reason "…"   mark one invalid (bug.json "invalid": true)
 *   node scripts/bug-cleanup.js --testcase <file> --delete --yes                 delete the listed ones (ONLY after the user said yes)
 * The runner marks a bug folder invalid by itself when its case is run again after a script fix (redo).
 * Nothing is deleted without --delete --yes; list first, show the list to the user, wait for confirmation.
 */
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const base = process.env.INIT_CWD || process.cwd();
const val = (f) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined; };

const tc = val('--testcase') && path.resolve(base, val('--testcase'));
if (!tc) { console.error('Usage: node scripts/bug-cleanup.js --testcase <testcase file> [--mark <bug folder> --reason "…"] [--delete --yes]'); process.exit(2); }
const bugRoot = path.join(path.dirname(tc), 'bug');

if (val('--mark')) {
  const dir = path.resolve(base, val('--mark'));
  const bj = path.join(dir, 'bug.json');
  if (!fs.existsSync(bj)) { console.error(`No bug.json in ${dir}`); process.exit(2); }
  const j = JSON.parse(fs.readFileSync(bj, 'utf8'));
  j.invalid = true; j.invalidReason = val('--reason') || 'script error, not a product bug';
  fs.writeFileSync(bj, JSON.stringify(j, null, 2), 'utf8');
  console.log(`Marked invalid: ${path.relative(path.dirname(tc), dir)} — ${j.invalidReason}`);
  process.exit(0);
}

const found = [];
if (fs.existsSync(bugRoot)) {
  for (const cs of fs.readdirSync(bugRoot, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const b of fs.readdirSync(path.join(bugRoot, cs.name), { withFileTypes: true }).filter((e) => e.isDirectory() && /^bug_\d+/.test(e.name))) {
      const dir = path.join(bugRoot, cs.name, b.name);
      try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'bug.json'), 'utf8')); if (j.invalid) found.push({ dir, j, files: fs.readdirSync(dir).length }); } catch (_) { /* no bug.json */ }
    }
  }
}
if (!found.length) { console.log('No bug folder is marked invalid.'); process.exit(0); }
console.log(`Bug folders marked invalid (${found.length}):`);
for (const x of found) console.log(`   ${path.relative(path.dirname(tc), x.dir)}  (${x.files} file(s)) — ${x.j.testcase || ''} ${x.j.invalidReason || ''}`);
if (!argv.includes('--delete')) { console.log('\nShow this list to the user. Delete only after they confirm: add --delete --yes'); process.exit(0); }
if (!argv.includes('--yes')) { console.log('\n--delete needs --yes (given only after the user confirmed the list). Nothing deleted.'); process.exit(1); }
for (const x of found) { fs.rmSync(x.dir, { recursive: true, force: true }); console.log(`Deleted ${path.relative(path.dirname(tc), x.dir)}`); }
