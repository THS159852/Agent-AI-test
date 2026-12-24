'use strict';
/**
 * Test report (Excel) for the user to review the testcases of a ticket.
 *
 * 1. Every run → report/test_report.xlsx
 *    Summary sheet: run info + count per status (OK / NG / BLOCKED / In progress / Q&A / CNT / Retest), pass rate.
 *    Report sheet: No | Test Case ID | Title | Status | Reason | Evidences | Evidence folder | Bug report |
 *                  Backlog bug ticket | Executed at
 *      - Reason: why the testcase has this status — empty for OK.
 *      - Evidences: select box "Done" / "Not yet" — preset from the run (evidence folder with files → Done); editable.
 *      - Status: select box too (the user may correct it by hand).
 *      - Backlog bug ticket: filled by the user (e.g. PRJ-123) after logging the bug; carried to the next runs' reports
 *        and to the final report.
 *    Retest run (createRun({ rerun }) or { retest }): only the testcases that are not OK are listed (the OK ones kept
 *    from the previous run are left out).
 *
 *    Run issues sheet: problems that came up during the run (lib/run-findings.js).
 *    Missing testcases / Redundant testcases sheets: what the screens (DOM) / ticket need that no testcase covers, and
 *      testcases that are not needed — with a Decision select box for the user (the testcase file is never edited).
 *
 * 2. On request → writeFinalReport(testcaseFile): final_report/final_report_<file>_ddmm_hhmm.xlsx next to the
 *    testcase file — every testcase of the ticket with its latest result over all runs (first run + retests),
 *    the history per run, bug report link, Backlog bug ticket, Evidences (the user's edits are kept).
 */
const fs = require('fs');
const path = require('path');
const { lb, ORDER } = require('./status-label');

const EVIDENCE_VALUES = ['Done', 'Not yet'];
const FILL = { PASS: 'FFD9EAD3', FAIL: 'FFF4CCCC', BLOCKED: 'FFFCE5CD', 'IN PROGRESS': 'FFFFF2CC', QA: 'FFEAD1F5', 'NOT RUN': 'FFEEEEEE', SKIPPED: 'FFEEEEEE', RETEST: 'FFD2E3FC' };
const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E2F3' } };
const BORDER = { top: { style: 'thin', color: { argb: 'FFBFBFBF' } }, left: { style: 'thin', color: { argb: 'FFBFBFBF' } }, bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } }, right: { style: 'thin', color: { argb: 'FFBFBFBF' } } };
const norm = (st) => (st === 'SKIPPED' ? 'NOT RUN' : st);
const rel = (from, to) => path.relative(from, to).split(path.sep).join('/');
const pad = (n) => String(n).padStart(2, '0');

const evDir = (runDir, c) => (c.keptEvidence ? path.join(runDir, c.keptEvidence) : c.evidenceFolder && c.executed !== false ? path.join(runDir, c.evidenceFolder) : null);
function hasEvidence(runDir, c) {
  const d = evDir(runDir, c);
  if (!d) return false;
  try { return fs.readdirSync(d).some((f) => !/^evidence-report\.md$/.test(f)); } catch (_) { return false; }
}
const KEPT_RE = /^Kept from \S+ \(only NG testcases are retested\):?\s*/;
function reasonOf(c) {
  if (c.status === 'PASS') return '';
  const r = String(c.reason || '').replace(KEPT_RE, '').trim() || String(c.note || '').trim();
  const base = (c.note && !KEPT_RE.test(c.reason || '') ? String(c.note).trim() : '') || r;
  return c.keptFrom ? `${base} (not retested - result of ${c.keptFrom})` : base;
}
const isKept = (c) => !!c.keptFrom || (c.executed === false && KEPT_RE.test(c.reason || ''));

/** Values the user typed in a test_report.xlsx / final report: Map id → { ticket, evidences, status } */
async function readEdits(file) {
  const out = new Map();
  if (!file || !fs.existsSync(file)) return out;
  const ExcelJS = require('./deps').loadExcel();
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.readFile(file); } catch (_) { return out; }
  wb.eachSheet((ws) => {
    let hdrRow = 0; const col = {};
    ws.eachRow((row, i) => {
      if (hdrRow) return;
      row.eachCell((cell, k) => { const t = String(cell.text || '').trim().toLowerCase(); if (t) col[t] = k; });
      if (col['test case id'] && (col['backlog bug ticket'] || col.evidences)) hdrRow = i; else Object.keys(col).forEach((k) => delete col[k]);
    });
    if (!hdrRow) return;
    ws.eachRow((row, i) => {
      if (i <= hdrRow) return;
      const id = String(row.getCell(col['test case id']).text || '').trim();
      if (!id) return;
      const v = (name) => (col[name] ? String(row.getCell(col[name]).text || '').trim() : '');
      out.set(id, { ticket: v('backlog bug ticket'), evidences: v('evidences') });
    });
  });
  return out;
}

/** Backlog tickets typed in the reports of earlier runs of this testcase file (newest wins). */
async function earlierTickets(testcaseFile, excludeDir) {
  const hist = require('./run-history');
  const runs = hist.previousRuns(testcaseFile, { exclude: excludeDir }).reverse(); // oldest first
  const map = new Map();
  for (const r of runs) {
    const edits = await readEdits(path.join(r.dir, 'report', 'test_report.xlsx'));
    edits.forEach((e, id) => { if (e.ticket) map.set(id, e.ticket); });
  }
  return map;
}

function styleHeader(row) {
  row.font = { bold: true };
  row.eachCell((c) => { c.fill = HEAD_FILL; c.border = BORDER; c.alignment = { vertical: 'middle', wrapText: true }; });
}
function statusCell(cell, st) {
  cell.value = lb(norm(st));
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[st] || 'FFFFFFFF' } };
  cell.font = { bold: true };
  cell.dataValidation = { type: 'list', allowBlank: true, formulae: [`"${ORDER.map(lb).join(',')}"`] };
}
function evidenceCell(cell, value) {
  cell.value = value;
  cell.dataValidation = { type: 'list', allowBlank: false, formulae: [`"${EVIDENCE_VALUES.join(',')}"`], showErrorMessage: true, errorTitle: 'Evidences', error: 'Choose Done or Not yet' };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: value === 'Done' ? 'FFD9EAD3' : 'FFFCE5CD' } };
}
const link = (text, target) => (target ? { text, hyperlink: target } : text);
function countRows(cases) {
  const s = { total: cases.length };
  ORDER.forEach((k) => { s[k] = 0; });
  cases.forEach((c) => { const k = norm(c.status); s[k] = (s[k] || 0) + 1; });
  const ex = s.PASS + s.FAIL + s.BLOCKED;
  s.passRate = ex ? `${((s.PASS / ex) * 100).toFixed(1)}%` : '-';
  return s;
}
function summaryTable(ws, s, title) {
  ws.addRow([]);
  ws.addRow([title]).font = { bold: true, size: 12 };
  styleHeader(ws.addRow(['Status', 'Count', '%']));
  ORDER.forEach((k) => {
    const r = ws.addRow([lb(k), s[k] || 0, s.total ? `${(((s[k] || 0) / s.total) * 100).toFixed(1)}%` : '0%']);
    r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[k] || 'FFFFFFFF' } };
    r.eachCell((c) => { c.border = BORDER; });
  });
  const t = ws.addRow(['Total', s.total, '100%']); t.font = { bold: true }; t.eachCell((c) => { c.border = BORDER; });
  ws.addRow(['Pass rate (OK / (OK + NG + BLOCKED))', s.passRate]).font = { italic: true };
}

function sheetTable(wb, name, columns, rows, { decision, empty } = {}) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map(([, w]) => ({ width: w }));
  styleHeader(ws.addRow(columns.map(([h]) => h)));
  if (!rows.length) { ws.addRow(['', empty || 'Nothing found in this run']).font = { italic: true, color: { argb: 'FF5F6368' } }; return ws; }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  rows.forEach((vals, i) => {
    const r = ws.addRow([i + 1, ...vals]);
    r.eachCell({ includeEmpty: true }, (cell) => { cell.border = BORDER; cell.alignment = { vertical: 'top', wrapText: true }; });
    if (decision) {
      const cell = r.getCell(columns.length);
      cell.dataValidation = { type: 'list', allowBlank: true, formulae: [`"${decision.join(',')}"`] };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
    }
  });
  return ws;
}

/** Run issues / Missing testcases / Redundant testcases sheets. */
function addFindingSheets(wb, data) {
  const issues = data.issues || []; const gaps = data.gaps || {}; const missing = gaps.missing || []; const redundant = gaps.redundant || [];
  const sum = wb.getWorksheet('Summary');
  if (sum) {
    sum.addRow([]);
    sum.addRow(['Findings of this run']).font = { bold: true, size: 12 };
    [['Run issues', issues.length, 'sheet "Run issues"'], ['Missing testcases', missing.length, 'sheet "Missing testcases" — decide: Add / Not needed / Ask PM'],
      ['Redundant testcases', redundant.length, 'sheet "Redundant testcases" — decide: Remove / Merge / Keep']]
      .forEach((x) => { const r = sum.addRow(x); r.getCell(1).font = { bold: true }; });
  }
  sheetTable(wb, 'Run issues', [['No', 5], ['Category', 14], ['Test Case ID', 16], ['Issue', 70], ['Impact', 36], ['Action needed', 36], ['Time', 22], ['Page', 40]],
    issues.map((x) => [x.category, x.testcase, x.issue, x.impact, x.action, x.time, x.page]), { empty: 'No problem came up during this run' });
  sheetTable(wb, 'Missing testcases', [['No', 5], ['Area / screen', 26], ['Not covered', 60], ['Found from', 18], ['Suggested testcase', 55], ['Related testcase', 16], ['Priority', 10], ['Decision', 14]],
    missing.map((x) => [x.area, x.detail, x.source, x.suggestion, x.testcase, x.priority, '']), { decision: ['Add', 'Not needed', 'Ask PM'], empty: 'No missing testcase found' });
  sheetTable(wb, 'Redundant testcases', [['No', 5], ['Test Case ID', 16], ['Overlaps with', 16], ['Why redundant / out of scope', 60], ['Found from', 18], ['Suggestion', 40], ['Decision', 14]],
    redundant.map((x) => [x.testcase, x.overlaps, x.detail, x.source, x.suggestion, '']), { decision: ['Remove', 'Merge', 'Keep'], empty: 'No redundant testcase found' });
}

/** report/test_report.xlsx of one run. data = the run data of runner.finish(). */
async function writeRunReport(out, data) {
  const ExcelJS = require('./deps').loadExcel();
  const run = data.run;
  const runDir = run.folder; const reportDir = path.dirname(out); const tcDir = path.dirname(run.testcaseFile);
  const retestOnly = !!(run.retest || run.rerunOf);
  const rows = data.cases.filter((c) => !(retestOnly && c.status === 'PASS' && c.executed === false));
  // retest: OK testcases (kept or already OK) are not listed
  const tickets = await earlierTickets(run.testcaseFile, runDir);

  const wb = new ExcelJS.Workbook(); wb.creator = 'playwright-runtest-evidences';
  const sum = wb.addWorksheet('Summary');
  sum.columns = [{ width: 38 }, { width: 60 }, { width: 10 }];
  sum.addRow([retestOnly ? 'Test report — retest' : 'Test report']).font = { bold: true, size: 14 };
  [['Testcase file', path.basename(run.testcaseFile)], ['Result folder', path.basename(runDir)], ['Environment', run.environment || run.baseURL || ''],
    ['Browser / devices', [run.browser, ...(run.devices || [])].filter(Boolean).join(', ')], ['Started', run.startedAt], ['Ended', run.endedAt],
    ...(run.rerunOf ? [['Retest of', run.rerunOf]] : []),
    ...(retestOnly ? [['Listed', 'Only the testcases that are not OK (OK testcases of the previous run are not listed)']] : [])]
    .forEach(([k, v]) => { const r = sum.addRow([k, v]); r.getCell(1).font = { bold: true }; });
  summaryTable(sum, countRows(rows), retestOnly ? 'Status (testcases in this retest report)' : 'Status');

  const ws = wb.addWorksheet('Report', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [{ width: 5 }, { width: 18 }, { width: 46 }, { width: 13 }, { width: 60 }, { width: 11 }, { width: 30 }, { width: 40 }, { width: 18 }, { width: 22 }];
  styleHeader(ws.addRow(['No', 'Test Case ID', 'Title', 'Status', 'Reason', 'Evidences', 'Evidence folder', 'Bug report', 'Backlog bug ticket', 'Executed at']));
  ws.autoFilter = { from: 'A1', to: 'J1' };
  rows.forEach((c, i) => {
    const ev = hasEvidence(runDir, c);
    const r = ws.addRow([i + 1, c.id, c.title || '', '', reasonOf(c), '', '', '', tickets.get(c.id) || '', c.executed === false ? '' : (c.startedAt || '')]);
    statusCell(r.getCell(4), c.status);
    evidenceCell(r.getCell(6), ev ? 'Done' : 'Not yet');
    if (ev) { const d = evDir(runDir, c); r.getCell(7).value = link(c.keptEvidence ? `${c.keptFrom}/${path.basename(d)}` : path.basename(d), rel(reportDir, d)); }
    if (c.bugReport) r.getCell(8).value = link(c.bugReport, rel(reportDir, path.join(tcDir, c.bugReport)));
    r.eachCell({ includeEmpty: true }, (cell) => { cell.border = BORDER; cell.alignment = { vertical: 'top', wrapText: true }; });
    [7, 8].forEach((k) => { if (r.getCell(k).value && r.getCell(k).value.hyperlink) r.getCell(k).font = { color: { argb: 'FF1155CC' }, underline: true }; });
  });
  addFindingSheets(wb, data);
  await wb.xlsx.writeFile(out);
  return { file: out, rows: rows.length, retestOnly, issues: (data.issues || []).length, missing: ((data.gaps || {}).missing || []).length, redundant: ((data.gaps || {}).redundant || []).length };
}

/**
 * Final report of every testcase of the testcase file (= the ticket), from all its runs.
 * opts: { out, includeIncomplete=false } → { file, summary, runs }
 */
async function writeFinalReport(testcaseFile, opts = {}) {
  const ExcelJS = require('./deps').loadExcel();
  const hist = require('./run-history');
  const tcFile = path.resolve(testcaseFile);
  const tcDir = path.dirname(tcFile);
  const runs = hist.previousRuns(tcFile).filter((r) => r.complete || opts.includeIncomplete).reverse(); // oldest first
  if (!runs.length) throw new Error(`No result_runtest_* folder with results for ${path.basename(tcFile)} in ${tcDir}`);
  const now = new Date();
  let out = opts.out;
  if (!out) {   // same minute → _2, _3… (never overwrites, never back to a deleted number — lib/seq.js)
    const base = `final_report_${path.basename(tcFile).replace(/\.[^.]+$/, '')}_${pad(now.getDate())}${pad(now.getMonth() + 1)}_${pad(now.getHours())}${pad(now.getMinutes())}`;
    const fr = path.join(tcDir, 'final_report');
    const num = (n) => { if (n === `${base}.xlsx`) return 1; if (!n.startsWith(`${base}_`) || !n.endsWith('.xlsx')) return null; const k = n.slice(base.length + 1, -5); return /^\d+$/.test(k) ? Number(k) : null; };
    const used = fs.existsSync(fr) ? fs.readdirSync(fr).map(num).filter((x) => x !== null) : [];
    const k = require('./seq').nextSeq(tcDir, `final:${base}`, used, { prune: `final:final_report_${path.basename(tcFile).replace(/\.[^.]+$/, '')}_` });
    out = path.join(fr, k === 1 ? `${base}.xlsx` : `${base}_${k}.xlsx`);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const outDir = path.dirname(out);

  // testcase order: the testcase file now, then any id only seen in the runs
  const order = []; const titles = new Map();
  try {
    const parsed = await require('./testcase-parser').parseTestcases(tcFile);
    parsed.cases.forEach((c) => { order.push(c.id); titles.set(c.id, c.title); });
  } catch (_) { /* file moved / unreadable: use the runs */ }
  runs.slice().reverse().forEach((r) => (r.data.cases || []).forEach((c) => { if (!titles.has(c.id)) { order.push(c.id); titles.set(c.id, c.title); } }));

  // edits typed by the user in the run reports (oldest → newest; newest wins)
  const edits = new Map();
  for (const r of runs) {
    (await readEdits(path.join(r.dir, 'report', 'test_report.xlsx'))).forEach((e, id) => {
      const cur = edits.get(id) || {};
      edits.set(id, { ticket: e.ticket || cur.ticket || '', evidences: { ...(cur.evidences || {}), [r.name]: e.evidences } });
    });
  }

  const final = order.map((id) => {
    let latest = null; let latestRun = null; const history = []; const bugs = [];
    runs.forEach((r) => {
      const c = (r.data.cases || []).find((x) => x.id === id);
      if (!c) { history.push(''); return; }
      if (c.bugReport && !bugs.includes(c.bugReport)) bugs.push(c.bugReport);
      if (isKept(c)) { history.push('-'); return; } // not retested in that run
      history.push(lb(norm(c.status)));
      latest = c; latestRun = r;
    });
    const e = edits.get(id) || {};
    let evidences = latest && hasEvidence(latestRun.dir, latest) ? 'Done' : 'Not yet';
    const typed = latestRun && e.evidences && e.evidences[latestRun.name];
    if (EVIDENCE_VALUES.includes(typed)) evidences = typed;
    return { id, title: titles.get(id) || '', c: latest, run: latestRun, history, bugs, ticket: e.ticket || '', evidences };
  });

  const wb = new ExcelJS.Workbook(); wb.creator = 'playwright-runtest-evidences';
  const sum = wb.addWorksheet('Summary');
  sum.columns = [{ width: 38 }, { width: 70 }, { width: 10 }];
  sum.addRow(['Final test report']).font = { bold: true, size: 14 };
  [['Testcase file', path.basename(tcFile)], ['Generated', now.toLocaleString('sv-SE').replace(/-/g, '/')], ['Runs', `${runs.length} (first run + ${runs.length - 1} retest / rerun)`]]
    .forEach(([k, v]) => { const r = sum.addRow([k, v]); r.getCell(1).font = { bold: true }; });
  const s = countRows(final.map((f) => ({ status: f.c ? f.c.status : 'IN PROGRESS' })));
  summaryTable(sum, s, 'Final status (latest result of each testcase)');
  sum.addRow([]);
  sum.addRow(['Runs']).font = { bold: true, size: 12 };
  styleHeader(sum.addRow(['Run', 'Result folder / started', 'Type']));
  runs.forEach((r, i) => {
    const d = r.data.run || {};
    const row = sum.addRow([`Run ${i + 1}`, link(`${r.name}  (${d.startedAt || ''})`, rel(outDir, path.join(r.dir, 'report', 'index.html'))), d.rerunOf || d.retest ? 'Retest' : d.resumedFrom ? 'Resumed' : 'Run']);
    row.getCell(2).font = { color: { argb: 'FF1155CC' }, underline: true };
    row.eachCell((c) => { c.border = BORDER; });
  });

  const ws = wb.addWorksheet('Final report', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] });
  const runCols = runs.map((r, i) => `Run ${i + 1}${(r.data.run || {}).rerunOf || (r.data.run || {}).retest ? ' (retest)' : ''}\n${r.name.replace(/^result_runtest_/, '')}`);
  ws.columns = [{ width: 5 }, { width: 18 }, { width: 46 }, { width: 13 }, { width: 60 }, { width: 11 }, { width: 30 }, { width: 40 }, { width: 18 }, { width: 22 }, ...runs.map(() => ({ width: 13 }))];
  const head = ws.addRow(['No', 'Test Case ID', 'Title', 'Status', 'Reason', 'Evidences', 'Evidence folder', 'Bug report', 'Backlog bug ticket', 'Last tested', ...runCols]);
  styleHeader(head); head.height = 30;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 10 + runs.length } };
  final.forEach((f, i) => {
    const st = f.c ? f.c.status : 'IN PROGRESS';
    const reason = f.c ? reasonOf(f.c) : 'Not tested yet - not in any run';
    const r = ws.addRow([i + 1, f.id, f.title, '', reason, '', '', '', f.ticket, f.run ? `${f.run.name.replace(/^result_runtest_/, '')}` : '', ...f.history]);
    statusCell(r.getCell(4), st);
    evidenceCell(r.getCell(6), f.evidences);
    if (f.c && hasEvidence(f.run.dir, f.c)) { const d = evDir(f.run.dir, f.c); r.getCell(7).value = link(`${path.basename(path.dirname(path.dirname(d)))}/${path.basename(d)}`, rel(outDir, d)); }
    if (f.bugs.length) {
      const caseBugDir = path.dirname(path.dirname(f.bugs[0]));
      r.getCell(8).value = link(f.bugs.join('\n'), rel(outDir, path.join(tcDir, caseBugDir)));
    }
    f.history.forEach((h, k) => {
      const cell = r.getCell(11 + k);
      const key = Object.keys(FILL).find((x) => lb(norm(x)) === h);
      if (key) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[key] } };
      cell.alignment = { horizontal: 'center' };
    });
    r.eachCell({ includeEmpty: true }, (cell) => { cell.border = BORDER; if (!cell.alignment) cell.alignment = { vertical: 'top', wrapText: true }; });
    [7, 8].forEach((k) => { if (r.getCell(k).value && r.getCell(k).value.hyperlink) r.getCell(k).font = { color: { argb: 'FF1155CC' }, underline: true }; });
  });
  await wb.xlsx.writeFile(out);
  return { file: out, summary: s, runs: runs.map((r) => r.name), testcases: final.length };
}

module.exports = { writeRunReport, writeFinalReport, readEdits, EVIDENCE_VALUES };
