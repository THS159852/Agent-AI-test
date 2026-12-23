'use strict';
/**
 * Statuses shown in reports, exports, Excel evidence, comparison and the console (the user's convention):
 *
 *   OK       PASS — every expected result verified
 *   NG       FAIL — has a bug (bug report written)
 *   BLOCKED  could not proceed (environment / prerequisite / not verifiable), or Blocked in the testcase file
 *   In progress  not finished yet — not reached in this run, or the run stopped before / during the testcase
 *   CNT      Could Not Test — the testcase is not tested (CNT in the testcase file, out of this run's scope)
 *   Q&A      waiting for Q&A / confirmation from PM or the customer — not run
 *   Retest   has a bug waiting for the fix / retest — runs only when a retest is requested
 *
 * Internally (results.json, code) the statuses are PASS / FAIL / BLOCKED / NOT RUN / QA / RETEST (old results may have
 * SKIPPED, shown as CNT). createRun({ statusLabels: false }) shows PASS / FAIL / NOT RUN instead of OK / NG / CNT.
 */
const ORDER = ['PASS', 'FAIL', 'BLOCKED', 'IN PROGRESS', 'QA', 'NOT RUN', 'RETEST'];
const DEFAULT = { PASS: 'OK', FAIL: 'NG', 'IN PROGRESS': 'In progress', 'NOT RUN': 'CNT', SKIPPED: 'CNT', QA: 'Q&A', RETEST: 'Retest' };
const ALWAYS = { 'IN PROGRESS': 'In progress', QA: 'Q&A', RETEST: 'Retest', SKIPPED: 'NOT RUN' };
const ICON = { PASS: '✅', FAIL: '❌', BLOCKED: '⛔', 'IN PROGRESS': '⏳', 'NOT RUN': '⚪', SKIPPED: '⚪', QA: '❓', RETEST: '🔁' };
const COLOR = { PASS: '1e8e3e', FAIL: 'd93025', BLOCKED: 'f29900', 'IN PROGRESS': 'f6b26b', 'NOT RUN': '9aa0a6', SKIPPED: '9aa0a6', QA: '8e24aa', RETEST: '1a73e8' };
let current = { ...DEFAULT };

function setLabels(labels) { current = labels === false ? { ...ALWAYS } : { ...DEFAULT, ...(labels && typeof labels === 'object' ? labels : {}) }; }
const lb = (st) => (Object.prototype.hasOwnProperty.call(current, st) ? current[st] : st);
/** "Total 7 | OK 2 | NG 1 | BLOCKED 2 | In progress 0 | Q&A 0 | CNT 1 | Retest 1" */
const summaryLine = (s) => `Total ${s.total} | ${ORDER.map((k) => `${lb(k)} ${s[k] || 0}`).join(' | ')}`;

module.exports = { setLabels, lb, summaryLine, ORDER, ICON, COLOR, DEFAULT };
