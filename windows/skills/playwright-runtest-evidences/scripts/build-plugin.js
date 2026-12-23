#!/usr/bin/env node
'use strict';
/**
 * Maintainer script: build the Claude Code plugin version of this skill.
 *
 *   node scripts/build-plugin.js [outDir]
 *   default outDir: <Agent-AI-test>/plugins-build/playwright-runtest-evidences   (git-ignored)
 *
 * Layout produced:
 *   <outDir>/.claude-plugin/plugin.json
 *   <outDir>/skills/playwright-runtest-evidences/   ← copy of this skill (without node_modules)
 *
 * Only <outDir>/skills/playwright-runtest-evidences is replaced; nothing else is deleted.
 */
const fs = require('fs');
const path = require('path');

const NAME = 'playwright-runtest-evidences';
const skillDir = path.join(__dirname, '..');
const outDir = path.resolve(process.argv[2] || path.join(skillDir, '..', '..', '..', 'plugins-build', NAME));
const pkg = require(path.join(skillDir, 'package.json'));

if (!fs.existsSync(path.join(skillDir, 'lib', 'vendor', 'playwright-core', 'package.json'))) {
  console.error('lib/vendor is missing — run `node scripts/build-vendor.js` first.'); process.exit(1);
}

const target = path.join(outDir, 'skills', NAME);
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
const SKIP = new Set(['node_modules', '.git', 'package-lock.json']);
fs.cpSync(skillDir, target, { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) });
// companion skill: mobile / tablet edition (uses this skill's library from the sibling folder)
const MOBILE = 'playwright-mobile-evidences';
const mobileDir = path.join(skillDir, '..', MOBILE);
if (fs.existsSync(path.join(mobileDir, 'SKILL.md'))) {
  const mt = path.join(outDir, 'skills', MOBILE);
  fs.rmSync(mt, { recursive: true, force: true });
  fs.cpSync(mobileDir, mt, { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) });
}

fs.mkdirSync(path.join(outDir, '.claude-plugin'), { recursive: true });
fs.writeFileSync(path.join(outDir, '.claude-plugin', 'plugin.json'), JSON.stringify({
  name: NAME,
  version: pkg.version,
  description: 'Run QA testcases (Excel, CSV, Markdown, JSON, Word, HTML, Backlog) and collect evidences for UI, API, database (MySQL/PostgreSQL, read-only), AWS CLI, email and language checks — screenshots, videos, Excel evidence, Excel test report per run + final report of the ticket, Backlog bug reports for NG cases, rerun / resume, comparison with the previous run; plus playwright-mobile-evidences for Android / iOS phones and tablets, portrait and landscape. Works offline: needs only Node.js >= 18 and Chrome/Edge.',
}, null, 2) + '\n', 'utf8');

console.log(`Plugin built → ${outDir}`);
