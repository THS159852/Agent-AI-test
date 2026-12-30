#!/usr/bin/env node
'use strict';
/**
 * Maintainer script: build the Claude Code plugin version of this skill.
 *
 *   node scripts/build-plugin.js [outDir]
 *   default outDir: <Agent-AI-test>/../Agent-AI-test-plugins/playwright-runtest-evidences — OUTSIDE the repo: SavePlugin
 *   skips git-ignored files (the old git-ignored plugins-build/ sent only plugin.json to claude.ai)
 *
 * Layout produced:
 *   <outDir>/.claude-plugin/plugin.json
 *   <outDir>/skills/playwright-runtest-evidences/   ← copy of this skill (without node_modules)
 *   <outDir>/skills/playwright-mobile-evidences/    ← companion skills (sibling folders), see COMPANIONS
 *   <outDir>/skills/testcase-generator/
 *
 * Only these skill folders are replaced; nothing else is deleted.
 */
const fs = require('fs');
const path = require('path');

const NAME = 'playwright-runtest-evidences';
const skillDir = path.join(__dirname, '..');
const outDir = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(skillDir, '..', '..', '..', '..', 'Agent-AI-test-plugins', NAME));
const pkg = require(path.join(skillDir, 'package.json'));
// --bump: next version written back to package.json, so every save to claude.ai has its own number and the MacBook
// can see in Manage Plugins whether it already has the newest one. User rule: the patch goes up to 10, then the minor
// moves on (1.5.9 → 1.5.10 → 1.6.0 … 1.6.10 → 1.7.0).
const nextVersion = (v) => { const [a, b, c] = v.split('.').map(Number); return c >= 10 ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`; };
if (process.argv.includes('--bump')) {
  const pj = path.join(skillDir, 'package.json');
  const p = JSON.parse(fs.readFileSync(pj, 'utf8'));
  p.version = nextVersion(p.version);
  fs.writeFileSync(pj, JSON.stringify(p, null, 2) + '\n');
  pkg.version = p.version;
  console.log(`Version → ${p.version}`);
}

if (!fs.existsSync(path.join(skillDir, 'lib', 'vendor', 'playwright-core', 'package.json'))) {
  console.error('lib/vendor is missing — run `node scripts/build-vendor.js` first.'); process.exit(1);
}

const target = path.join(outDir, 'skills', NAME);
fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
const SKIP = new Set(['node_modules', '.git', 'package-lock.json']);
fs.cpSync(skillDir, target, { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) });
// companion skills (sibling folders): the mobile / tablet edition and testcase-generator both use this skill's library
// (ExcelJS, Playwright) from the sibling folder
const COMPANIONS = ['playwright-mobile-evidences', 'testcase-generator', 'qa-orchestrator', 'qa-kit-inherit', 'qa-kit-update', 'qa-change-tracker', 'spec-sync'];
for (const name of COMPANIONS) {
  const dir = path.join(skillDir, '..', name);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) { console.warn(`(skipped ${name}: not found)`); continue; }
  const t = path.join(outDir, 'skills', name);
  fs.rmSync(t, { recursive: true, force: true });
  fs.cpSync(dir, t, { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) });
}


// Plugin copies of playwright-core keep only what runs the browser: its own SKILL.md files (lib/tools/skills, trace,
// cli-client), install scripts (bin/*.sh, *.ps1), xdg-open, type files and the trace-viewer UI (lib/vite) are left
// out — with them the claude.ai sync delivered the plugin without its content (only plugin.json on the Mac).
function prunePlaywrightCore(root) {
  const walkDirs = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name === 'playwright-core') out.push(f); else walkDirs(f, out); } } return out; };
  let n = 0;
  for (const pc of walkDirs(root)) {
    for (const rel of ['bin', 'types', 'index.d.ts', path.join('lib', 'vite'), path.join('lib', 'tools', 'skills'), path.join('lib', 'tools', 'trace'), path.join('lib', 'tools', 'cli-client', 'skill'), path.join('lib', 'xdg-open')]) {
      const f = path.join(pc, rel); if (fs.existsSync(f)) { fs.rmSync(f, { recursive: true, force: true }); n++; }
    }
  }
  const left = []; const scan = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) scan(f); else if (e.name === 'SKILL.md' && /vendor/.test(f)) left.push(f); } }; scan(root);
  if (left.length) throw new Error('SKILL.md left inside vendor: ' + left.join(', '));
  return n;
}
console.log(`Pruned playwright-core extras: ${prunePlaywrightCore(outDir)}`);

fs.mkdirSync(path.join(outDir, '.claude-plugin'), { recursive: true });
fs.writeFileSync(path.join(outDir, '.claude-plugin', 'plugin.json'), JSON.stringify({
  name: NAME,
  version: pkg.version,
  description: 'Run QA testcases (Excel, CSV, Markdown, JSON, Word, HTML, Backlog) with evidences for UI, API, DB (read-only), AWS CLI, email and language checks: screenshots, videos, test report per run, final report, Backlog bug reports, rerun / resume. Includes playwright-mobile-evidences (Android / iOS) and testcase-generator (FE / BE rules, coverage matrix, multi-model cross-check, Excel template export). Works offline with Node.js >= 18 and Chrome/Edge.',
}, null, 2) + '\n', 'utf8');

console.log(`Plugin built → ${outDir}`);
