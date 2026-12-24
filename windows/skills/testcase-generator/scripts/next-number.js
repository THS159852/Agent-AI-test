#!/usr/bin/env node
'use strict';
/**
 * Next number for a generated testcase file — never goes back (user rule): deleting happycase_2.xlsx (or the latest)
 * never makes the next file happycase_2 again, so nobody mixes up an old and a new file.
 *
 *   node scripts/next-number.js <output dir> <prefix>      e.g.  node scripts/next-number.js ./Testcases happycase
 *   → prints the number (e.g. 3) and remembers it; use it for both <prefix>_<N>.cases.json and <prefix>_<N>.xlsx
 *   --peek  print the next number without reserving it
 *
 * The highest number ever used per prefix is kept in <output dir>/.testcase-seq.json;
 * next = max(remembered, highest <prefix>_<N>.* still in the folder) + 1.
 */
const fs = require('fs');
const path = require('path');

const [dir, prefix] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!dir || !prefix) { console.error('Usage: node scripts/next-number.js <output dir> <prefix e.g. happycase | edgecase | negativecase | full_testcase> [--peek]'); process.exit(1); }
const peek = process.argv.includes('--peek');
const file = path.join(dir, '.testcase-seq.json');
let j = {}; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { j = {}; }
const esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);
const re = new RegExp(`^${esc}_(\\d+)\\.`, 'i');
const onDisk = fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => re.exec(n)).filter(Boolean).map((m) => Number(m[1])) : [];
const n = Math.max(Number(j[prefix]) || 0, ...onDisk, 0) + 1;
if (!peek) { j[prefix] = n; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(j, null, 2)}\n`); }
console.log(n);
