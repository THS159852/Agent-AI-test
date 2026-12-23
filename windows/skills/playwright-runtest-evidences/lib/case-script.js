'use strict';
/**
 * Saves the code of each testcase as a script you can run again by hand:
 *   <result>/evidences/case_01_TC_ID/script/run_case.js
 *     node run_case.js                  real run of this testcase only (new result_runtest_* folder next to the testcase file)
 *     node run_case.js --script-check   fast trial run (headless, no evidence kept) — exit code 0 = script works
 * Open it in an IDE (VS Code: Run / F5) or run it in a terminal: no setup (Node.js >= 18 and the skill installed).
 *
 * The case function must be self-contained: it may use tc / ev, require() and what you put in
 * createRun({ scriptPrelude: '<code>' }) (shared constants / helper functions written as code text).
 * Passwords, tokens and keys are never written: Basic Auth asks in the browser, DB / AWS use the local profiles.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DROP_KEYS = new Set(['testcaseFile', 'resultDir', 'rerun', 'resume', 'only', 'scriptCheck', 'caseScripts', 'scriptPrelude',
  'statusOverrides', 'analysis', 'httpCredentials', 'storageState']);
const SECRET = /pass(word|wd)?$|secret|token|api[-_]?key|credential|cookie|authorization/i;

/** JSON-safe copy of the run options without secrets / one-off keys. */
function portableOptions(opts) {
  const clean = (v, depth = 0) => {
    if (v === null || typeof v !== 'object') return typeof v === 'function' || typeof v === 'symbol' ? undefined : v;
    if (v instanceof RegExp || depth > 6) return undefined;
    if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1)).filter((x) => x !== undefined);
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if ((depth === 0 && DROP_KEYS.has(k)) || k === 'httpCredentials' || SECRET.test(k)) continue;
      const c = clean(x, depth + 1);
      if (c !== undefined) out[k] = c;
    }
    return out;
  };
  const o = clean(opts) || {};
  if (opts.basicAuth && typeof opts.basicAuth === 'object') o.basicAuth = 'prompt';   // never the password
  return o;
}

function caseScript({ id, title, fn, caseOptions, runOptions, prelude, testcaseFile, scriptDir, libDir }) {
  const rel = path.relative(scriptDir, testcaseFile).split(path.sep).join('/');
  const src = String(fn);
  const lines = [
    '#!/usr/bin/env node',
    `// Testcase ${id} — ${String(title || '').replace(/\r?\n/g, ' ')}`,
    `// Saved by playwright-runtest-evidences on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} after the script was checked.`,
    '//   node run_case.js                  real run of this testcase (new result_runtest_* folder next to the testcase file)',
    '//   node run_case.js --script-check   fast trial run (headless, no evidence kept); exit code 0 = script works',
    '//   node run_case.js --headed         show the browser in the trial run',
    '// Open in an IDE and Run (VS Code: F5) — nothing to install (Node.js >= 18 and the skill installed).',
    "'use strict';",
    "const fs = require('fs');",
    "const path = require('path');",
    "const os = require('os');",
    'const LIB = [',
    `  ${JSON.stringify(libDir)},`,
    "  path.join(os.homedir(), '.claude', 'skills', 'playwright-runtest-evidences', 'lib'),",
    "  ...(function inPlugins(dir, depth) {   // skill installed from a claude.ai plugin",
    "    if (depth > 6 || !fs.existsSync(dir)) return [];",
    "    const hit = path.join(dir, 'skills', 'playwright-runtest-evidences', 'lib');",
    "    if (fs.existsSync(hit)) return [hit];",
    "    let out = []; for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) out = out.concat(inPlugins(path.join(dir, e.name), depth + 1));",
    "    return out;",
    "  })(path.join(os.homedir(), '.claude', 'plugins'), 0),",
    '].find((p) => fs.existsSync(p));',
    "if (!LIB) { console.error('playwright-runtest-evidences skill not found (~/.claude/skills/playwright-runtest-evidences).'); process.exit(2); }",
    'const { createRun } = require(LIB);',
    `const TESTCASE_FILE = [path.resolve(__dirname, ${JSON.stringify(rel)}), ${JSON.stringify(testcaseFile)}].find((p) => fs.existsSync(p));`,
    "if (!TESTCASE_FILE) { console.error('Testcase file not found: " + path.basename(testcaseFile).replace(/'/g, '') + "'); process.exit(2); }",
    `const CASE_ID = ${JSON.stringify(id)};`,
    `const OPTIONS = ${JSON.stringify(runOptions, null, 2)};`,
    `const CASE_OPTIONS = ${JSON.stringify(caseOptions || {}, null, 2)};`,
    '',
    ...(prelude ? ['// ---- shared helpers (scriptPrelude) ----', String(prelude).trim(), ''] : []),
    '// ---- the testcase ----',
    `const testcase = ${src};`,
    '',
    '(async () => {',
    "  const check = process.argv.includes('--script-check');",
    "  const browser = { ...(OPTIONS.browser || {}), ...(process.argv.includes('--headed') ? { headless: false } : {}) };",
    '  // Basic Auth: asked in the browser (the password is never saved here); RUNTEST_BASIC_AUTH is only set by the automatic check',
    '  const basicAuth = process.env.RUNTEST_BASIC_AUTH ? JSON.parse(process.env.RUNTEST_BASIC_AUTH) : OPTIONS.basicAuth;',
    '  const run = await createRun({ ...OPTIONS, ...(basicAuth !== undefined ? { basicAuth } : {}), browser, testcaseFile: TESTCASE_FILE, only: [CASE_ID], scriptCheck: check, caseScripts: false });',
    '  await run.case(CASE_ID, testcase, CASE_OPTIONS);',
    '  const r = await run.finish();',
    '  process.exitCode = check && r && r.ok === false ? 1 : 0;',
    "})().catch((e) => { console.error('ERROR', e && e.stack || e); process.exitCode = 1; });",
    '',
  ];
  return lines.join('\n');
}

/** Writes script/run_case.js (+ a VS Code launch config) into the case folder. Returns the file path. */
function writeCaseScript(run, c, fn, caseOptions, caseDir) {
  const dir = path.join(caseDir, 'script');
  fs.mkdirSync(path.join(dir, '.vscode'), { recursive: true });
  const file = path.join(dir, 'run_case.js');
  const cOpts = JSON.parse(JSON.stringify(caseOptions || {}, (k, v) => (typeof v === 'function' || SECRET.test(k) ? undefined : v)));
  fs.writeFileSync(file, caseScript({ id: c.id, title: c.title, fn, caseOptions: cOpts, runOptions: portableOptions(run.opts),
    prelude: run.opts.scriptPrelude, testcaseFile: run.testcaseFile, scriptDir: dir, libDir: __dirname }));
  fs.writeFileSync(path.join(dir, '.vscode', 'launch.json'), JSON.stringify({ version: '0.2.0', configurations: [
    { type: 'node', request: 'launch', name: `Run ${c.id}`, program: '${workspaceFolder}/run_case.js', cwd: '${workspaceFolder}' },
    { type: 'node', request: 'launch', name: `Script check ${c.id}`, program: '${workspaceFolder}/run_case.js', args: ['--script-check'], cwd: '${workspaceFolder}' },
  ] }, null, 2));
  return file;
}

/** Runs a saved run_case.js on its own (--script-check), without blocking this process. Promise<{ ok, output }> */
function verifyCaseScript(file, { basicAuth, timeoutMs = 300000 } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (basicAuth !== undefined && basicAuth !== null) env.RUNTEST_BASIC_AUTH = JSON.stringify(basicAuth);   // in memory only, never written to a file
    const p = spawn(process.execPath, [file, '--script-check'], { cwd: path.dirname(file), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    const t = setTimeout(() => { p.kill(); out += '\nERROR timeout'; }, timeoutMs);
    p.on('close', (code) => {
      clearTimeout(t);
      resolve({ ok: code === 0, output: out.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).filter((l) => /ERROR|Error|🔧|step |not found/.test(l)).slice(0, 8).join('\n') });
    });
  });
}

module.exports = { writeCaseScript, verifyCaseScript, portableOptions };
