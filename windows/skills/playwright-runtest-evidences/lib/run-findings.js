'use strict';
/**
 * What the run found besides the testcase results — written to their own sheets of report/test_report.xlsx:
 *
 *   Run issues           problems that came up during the run: environment / setup errors, BLOCKED causes, bugs (NG),
 *                        page errors (console errors, JS exceptions, HTTP 4xx/5xx, failed requests), testcase file
 *                        warnings, tool problems, and anything recorded with run.issue(...)
 *   Missing testcases    what the screens (DOM) / the ticket have that no testcase covers — recorded by the agent with
 *                        run.testcaseGap({ type: 'missing', ... }) after reading the DOM and the ticket, plus what the
 *                        run found itself (fields / buttons not named, steps the testcase did not spell out)
 *   Redundant testcases  testcases that repeat another one or test something out of the ticket's scope — run.testcaseGap(
 *                        { type: 'redundant', ... }) plus testcases with the same steps and expected results
 * The user decides (Decision select box); the testcase file is never edited.
 */
const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
const one = (s, n = 400) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

const ISSUE_CATEGORIES = ['Environment', 'Application', 'Test data', 'Testcase', 'Requirement', 'Tool', 'Other'];

/** Issues of the run (auto + recorded). */
function collectIssues(run, cases) {
  const out = [...(run.issues || [])];
  for (const w of run.parsed.warnings || []) out.push({ category: 'Testcase', testcase: '', issue: `Testcase file: ${one(w)}`, impact: 'The testcase may be read differently from what was meant', action: 'Check the testcase file' });
  for (const c of cases) {
    if (c.executed === false) continue;
    if (c.setupError) out.push({ category: c.setupError.status === 'FAIL' ? 'Application' : 'Environment', testcase: c.id, issue: `Precondition / setup: ${one(c.setupError.reason)}`, impact: `Testcase ${c.status === 'FAIL' ? 'NG' : 'BLOCKED'}`, action: 'Check the environment / precondition, then retest', time: c.startedAt });
    else if (c.status === 'BLOCKED') out.push({ category: /verified automatically|manual verification/i.test(c.reason || '') ? 'Tool' : 'Environment', testcase: c.id, issue: one(c.reason), impact: 'Testcase BLOCKED', action: /manual/i.test(c.reason || '') ? 'Verify by hand and update the result' : 'Fix the cause, then retest', time: c.endedAt });
    if (c.status === 'FAIL') out.push({ category: 'Application', testcase: c.id, issue: `Bug: ${one(c.reason)}`, impact: 'Testcase NG', action: c.bugReport ? `Log the bug (${c.bugReport})` : 'Log the bug', time: c.endedAt });
    const seen = new Set();
    for (const p of c.pageIssues || []) {
      const key = `${p.kind}|${p.text}`;
      if (seen.has(key)) continue; seen.add(key);
      if (seen.size > 15) break;
      out.push({ category: 'Application', testcase: c.id, issue: `${p.kind}${p.device ? ` [${p.device}]` : ''}: ${one(p.text, 300)}`, impact: 'Seen on the page during the testcase (the result may still be OK)', action: 'Check with dev whether it is expected', time: p.time, page: p.url });
    }
  }
  for (const w of run.runWarnings || []) out.push({ category: 'Tool', testcase: '', issue: one(w), impact: 'Part of the report is missing', action: 'Rerun or tell the AI' });
  return out.map((x) => ({ category: ISSUE_CATEGORIES.includes(x.category) ? x.category : 'Other', testcase: x.testcase || '', issue: one(x.issue, 600), impact: one(x.impact || ''), action: one(x.action || ''), time: x.time || '', page: x.page || '' }));
}

/** Missing / redundant testcases: recorded by the agent + found by the run. */
function collectGaps(run, cases, suggestions) {
  const missing = []; const redundant = [];
  for (const g of run.gaps || []) (g.type === 'redundant' ? redundant : missing).push(g);
  for (const s of suggestions || []) {
    s.inferred.forEach((x) => missing.push({ area: s.title, testcase: s.id, detail: `Step ${x.step} is not spelled out in the testcase: ${one(x.text)}`, source: 'Run (inferred step)', suggestion: 'Add this step to the testcase', priority: 'Low' }));
    if (s.fields.length) missing.push({ area: s.title, testcase: s.id, detail: `Fields on the screen not named in the testcase: ${s.fields.map((f) => f.label).join(', ')}`, source: 'Run (DOM)', suggestion: 'Add them to the steps / test data, or a validation testcase for each', priority: 'Medium' });
    if (s.buttons.length) missing.push({ area: s.title, testcase: s.id, detail: `Buttons on the screen no testcase checks: ${s.buttons.map((b) => b.label).join(', ')}`, source: 'Run (DOM)', suggestion: 'Add a testcase for each button that matters', priority: 'Medium' });
  }
  // same steps + expected results → redundant
  const sig = new Map();
  for (const c of run.parsed.cases) {
    const k = norm([...(c.steps || []).map((s) => `${s.action}|${s.data}|${s.expected}`), c.expected].join('#'));
    if (!k.replace(/[#|]/g, '')) continue;
    if (sig.has(k)) redundant.push({ testcase: c.id, overlaps: sig.get(k), detail: `Same steps and expected results as ${sig.get(k)}`, source: 'Testcase file', suggestion: `Remove or merge into ${sig.get(k)}` });
    else sig.set(k, c.id);
  }
  const fix = (g) => ({ area: one(g.area || ''), testcase: one(g.testcase || ''), overlaps: one(g.overlaps || ''), detail: one(g.detail || g.text || '', 600), source: one(g.source || 'Agent (DOM / ticket)'), suggestion: one(g.suggestion || ''), priority: g.priority || '' });
  return { missing: missing.map(fix), redundant: redundant.map(fix) };
}

module.exports = { collectIssues, collectGaps, ISSUE_CATEGORIES };
