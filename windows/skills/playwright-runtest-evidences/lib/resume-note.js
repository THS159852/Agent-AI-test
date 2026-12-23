'use strict';
/**
 * Short hand-over file so an interrupted run (crash, window closed, tokens ran out) can continue in a NEW session
 * without reading old data again:
 *   <result_runtest_…>/RESUME.md        what is done, what is left, the one command to continue, agent notes
 *   <result_runtest_…>/script/run_all.js copy of the execution script (run it with --resume to continue)
 *   ~/.playwright-runtest-evidences/active-runs.json   unfinished runs (removed when a run finishes)
 * The "## Agent notes" section is kept when the file is rewritten: the agent writes its decisions / pending fixes there.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const INDEX = path.join(os.homedir(), '.playwright-runtest-evidences', 'active-runs.json');
const NOTES_HEAD = '## Agent notes';
const DONE = new Set(['PASS', 'FAIL', 'BLOCKED', 'SKIPPED', 'QA', 'RETEST']);
const LABEL = { PASS: 'OK', FAIL: 'NG', BLOCKED: 'BLOCKED', SKIPPED: 'CNT', QA: 'Q&A', RETEST: 'Retest', 'NOT RUN': 'CNT', 'IN PROGRESS': 'In progress' };

function readIndex() { try { return JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch (_) { return { runs: [] }; } }
function writeIndex(ix) { try { fs.mkdirSync(path.dirname(INDEX), { recursive: true }); fs.writeFileSync(INDEX, JSON.stringify(ix, null, 2)); } catch (_) { /* optional */ } }

function writeResume(run, { complete = false } = {}) {
  if (run.scriptCheck || !run.dir) return;
  const file = path.join(run.dir, 'RESUME.md');
  let notes = `${NOTES_HEAD}\n\n- (decisions, pending script fixes, NG triage progress — one line each)\n`;
  try { const old = fs.readFileSync(file, 'utf8'); const i = old.indexOf(NOTES_HEAD); if (i >= 0) notes = old.slice(i); } catch (_) { /* new */ }
  const only = Array.isArray(run.opts.only) && run.opts.only.length ? new Set(run.opts.only) : null;
  const cases = (run.parsed.cases || []).filter((c) => !only || only.has(c.id));
  const done = []; const left = [];
  for (const c of cases) {
    const r = run.results.get(c.id);
    const executedOrDecided = r && (DONE.has(r.status) || (r.executed === false && r.status === 'NOT RUN' && r.reason !== 'Not executed in this run'));
    if (executedOrDecided) done.push(`| ${c.id} | ${LABEL[r.status] || r.status} | ${String(r.note || r.reason || '').replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 140)} |`);
    else left.push(c.id);
  }
  const script = path.join(run.dir, 'script', 'run_all.js');
  const hasScript = fs.existsSync(script);
  const L = [
    `# Resume — ${path.basename(run.testcaseFile)}`,
    '',
    `**Status:** ${complete ? 'COMPLETE' : left.length ? 'NOT FINISHED — continue with the command below' : 'all testcases run, reports not written yet — continue with the command below'}  `,
    `**Updated:** ${new Date().toISOString().slice(0, 19).replace('T', ' ')}  `,
    `**Testcase file:** ${run.testcaseFile}  `,
    `**Result folder:** ${run.dir}  `,
    `**Base URL:** ${run.opts.baseURL || '-'} · **Speed:** x${run.speed} · **Scope:** ${run.opts.scope || 'happy'}${only ? ` · **Only:** ${[...only].join(', ')}` : ''}`,
    '',
    complete ? '' : '## Continue (new session: read only this file)',
    complete ? '' : '',
    complete ? '' : (hasScript
      ? `\`\`\`bash\nnode "${script}" --resume\n\`\`\`\nDone testcases are kept; only the ones not done run. Then review the results as usual (skill step 6).`
      : 'Run the execution script again with `createRun({ resume: true, ... })` (or `--resume`): done testcases are kept.'),
    complete ? '' : '',
    `## Done (${done.length}/${cases.length})`,
    '',
    '| Test Case ID | Status | Reason / note |',
    '| --- | --- | --- |',
    ...(done.length ? done : ['| - | - | - |']),
    '',
    `## Not done yet (${left.length})`,
    '',
    left.length ? left.join(', ') : '-',
    '',
    notes.trimEnd(),
    '',
  ].filter((x, i, a) => !(x === '' && a[i - 1] === ''));
  try { fs.writeFileSync(file, L.join('\n')); } catch (_) { return; }
  const ix = readIndex();
  ix.runs = (ix.runs || []).filter((x) => path.resolve(x.dir) !== path.resolve(run.dir));
  if (!complete) ix.runs.unshift({ dir: run.dir, testcaseFile: run.testcaseFile, resume: file, done: done.length, total: cases.length, updatedAt: new Date().toISOString() });
  writeIndex(ix);
}

/** Copy the execution script into <result>/script/run_all.js (so --resume works even if the temp folder is gone). */
function keepRunScript(run) {
  try {
    const main = process.argv[1] && path.resolve(process.argv[1]);
    if (!main || !/\.(c?js|mjs)$/i.test(main) || !fs.existsSync(main)) return;
    if (path.basename(main) === 'run_case.js') return;
    const dest = path.join(run.dir, 'script', 'run_all.js');
    if (path.resolve(main) === path.resolve(dest)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(main, dest);
  } catch (_) { /* optional */ }
}

module.exports = { writeResume, keepRunScript, INDEX };
