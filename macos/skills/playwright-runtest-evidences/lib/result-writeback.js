'use strict';
/**
 * Results written back INTO the testcase file (company template: Result / Date / PIC / Ticket No / Re-test result /
 * Re-test date / PIC / Note).
 *   - first real run of a case (Result empty, or only Block / NT = not executed yet) → Result / Date / PIC
 *   - every later run → Re-test result / Re-test date / PIC only (NG→OK / NG→NG); the first result is never changed
 *   - several runs: oldest first, so the latest run by time wins the re-test columns
 *   - Ticket No is left for the user; a copy of the file is kept in _old/testcase/ before it is written
 * Also exports setStyle(): exceljs shares style objects between cells loaded from a file, so `cell.fill = …` on one
 * cell can change other rows. Every style change on a loaded workbook goes through a cloned style.
 */
const fs = require('fs');
const path = require('path');

const VALUE = { PASS: 'OK', FAIL: 'NG', QA: 'QA', BLOCKED: 'Block', 'IN PROGRESS': 'NT', 'NOT RUN': 'NT', SKIPPED: 'NT', RETEST: 'NG' };
const OUT_OF_SCOPE_RE = /out of scope|対象外|ngoài scope|ngoài phạm vi/i;
const NOTES_RE = /^(notes?|remarks?|comments?|備考|ghi chú)$/i;
const pad = (n) => String(n).padStart(2, '0');

/** Assign a style change on a cloned style (never mutate the shared object). */
function setStyle(cell, patch) {
  const st = JSON.parse(JSON.stringify(cell.style || {}));
  Object.assign(st, patch);
  cell.style = st;
}
const setFill = (cell, argb) => setStyle(cell, { fill: argb ? { type: 'pattern', pattern: 'solid', fgColor: { argb } } : { type: 'pattern', pattern: 'none' } });

function templateValue(c) {
  if (['NOT RUN', 'SKIPPED'].includes(c.status) && OUT_OF_SCOPE_RE.test(`${c.note || ''} ${c.reason || ''}`)) return '対象外';
  return VALUE[c.status] || 'NT';
}

/** 'yyyy/mm/dd' (default), 'mm/dd/yyyy', 'mmddyyyy', 'dd-mm-yyyy' … — tokens yyyy / yy / mm / dd, anything else kept. */
function formatDate(iso, fmt = 'yyyy/mm/dd') {
  const d = iso ? new Date(iso) : new Date();
  if (isNaN(d)) return '';
  return String(fmt).replace(/yyyy|yy|mm|dd/gi, (t) => ({ yyyy: d.getFullYear(), yy: String(d.getFullYear()).slice(2), mm: pad(d.getMonth() + 1), dd: pad(d.getDate()) }[t.toLowerCase()]));
}

const cellText = (cell) => { try { return String(cell.text || '').trim(); } catch (_) { return String(cell.value == null ? '' : cell.value).trim(); } };

/** Column numbers of the result block in a header row, or null when the sheet is not the template. */
function templateColumns(hdr) {
  const names = [];
  hdr.eachCell((cell, col) => { names[col] = cellText(cell).replace(/\s+/g, ' '); });
  const find = (re, from = 1, to = names.length) => { for (let k = from; k < Math.min(to, names.length); k++) if (names[k] && re.test(names[k])) return k; return 0; };
  const at = {};
  at.result = find(/^(result|testing result|判定結果|結果)$/i);
  at.retest = find(/^re-?test result$/i);
  if (!at.result || !at.retest) return null;
  at.date = find(/^(date|実施日|日付)$/i, at.result, at.retest);
  at.pic = find(/^(pic|tester|担当者?|実施者)$/i, at.result, at.retest);
  at.ticket = find(/^(ticket ?no\.?|ticket|bug ?no\.?)$/i, at.result, at.retest);
  at.retestDate = find(/^re-?test date$/i, at.retest);
  at.retestPic = find(/^(pic|tester|担当者?|実施者)$/i, at.retest);
  at.note = find(NOTES_RE, at.retest) || find(NOTES_RE, at.result);
  at.evidence = find(/^evidences?$/i);
  return at;
}

/**
 * Write one case result into its row. opts: { pic, dateFormat, evidence (text), forceRetest }
 * Returns what was done: 'first' | 'retest' | 'kept' (first result kept, nothing to write) | 'skipped'.
 */
function writeRow(row, at, c, opts = {}) {
  const set = (col, v) => { if (!col || v === undefined || v === null) return; const cell = row.getCell(col); cell.value = v; setStyle(cell, { alignment: { ...((cell.style && cell.style.alignment) || {}), wrapText: true, vertical: 'top' } }); };
  const when = formatDate(c.startedAt || c.endedAt, opts.dateFormat);
  const executed = c.executed !== false && !c.keptFrom;
  const first = cellText(row.getCell(at.result));
  const firstDone = /^(OK|NG|QA|対象外)$/i.test(first);       // Block / NT / empty = the case did not really run yet
  const val = templateValue(c);
  let did = 'skipped';
  if (!executed) {
    if (!first) { set(at.result, val); did = 'first'; }
  } else if (!firstDone && !opts.forceRetest) {
    set(at.result, val);
    set(at.date, when);
    if (opts.pic) set(at.pic, opts.pic);
    did = 'first';
  } else if (/^NG$/i.test(first) || (opts.forceRetest && !first)) {
    if (!first) set(at.result, 'NG');
    if (['PASS', 'FAIL'].includes(c.status)) {
      set(at.retest, c.status === 'PASS' ? 'NG→OK' : 'NG→NG');
      set(at.retestDate, when);
      if (opts.pic) set(at.retestPic, opts.pic);
      did = 'retest';
    } else did = 'kept';
  } else {
    // first result OK / QA: the template has no re-test value for it — keep it, say what the later run showed
    did = 'kept';
    if (at.note && executed && val !== first) {
      const nc = row.getCell(at.note); const line = `+ Re-run ${when}: ${val} (first result ${first} kept)`;
      if (!cellText(nc).includes(line)) set(at.note, cellText(nc) ? `${cellText(nc)}\n${line}` : line);
    }
  }
  if (at.evidence && opts.evidence && did !== 'skipped') set(at.evidence, opts.evidence);
  return did;
}

/** Copy of the file in <dir>/_old/testcase/<name>_<ddmmyy-hhmmss><ext> before it is written. */
function backup(file) {
  const d = new Date(); const stamp = `${pad(d.getDate())}${pad(d.getMonth() + 1)}${String(d.getFullYear()).slice(2)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const dir = path.join(path.dirname(file), '_old', 'testcase');
  fs.mkdirSync(dir, { recursive: true });
  const to = path.join(dir, `${path.basename(file, path.extname(file))}_${stamp}${path.extname(file)}`);
  fs.copyFileSync(file, to);
  return to;
}

/**
 * Write the results of one or more runs into the testcase xlsx itself.
 *   runs: [{ data }] or [{ folder }] (result_runtest_* folder → report/results.json); sorted oldest first.
 *   opts: { pic, dateFormat, dryRun, retestFolders: Set of folder paths that are re-tests even when Result is empty }
 */
async function fillResults(file, runs, opts = {}) {
  if (!/\.xlsx$/i.test(file)) throw new Error(`Results can be written back only into an .xlsx testcase file (got ${path.basename(file)})`);
  const loaded = runs.map((r) => {
    const data = r.data || JSON.parse(fs.readFileSync(path.join(r.folder, 'report', 'results.json'), 'utf8'));
    return { ...r, data, at: (data.run && (data.run.startedAt || data.run.endedAt)) || '' };
  }).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const ExcelJS = require('./deps').loadExcel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const { parseTestcases } = require('./testcase-parser');
  const parsed = await parseTestcases(file);
  const sheets = new Map((parsed.meta.sheets || []).map((s) => [s.name, s]));
  // which run already wrote which case (a run is never written twice): <dir>/_old/testcase/<name>.writeback.json
  const ledgerFile = path.join(path.dirname(file), '_old', 'testcase', `${path.basename(file, path.extname(file))}.writeback.json`);
  let ledger = {}; try { ledger = JSON.parse(fs.readFileSync(ledgerFile, 'utf8')); } catch (_) { ledger = {}; }
  const log = []; const noTemplate = new Set();
  for (const run of loaded) {
    const folderName = run.folder ? path.basename(run.folder) : path.basename((run.data.run && run.data.run.folder) || '');
    const done = new Set(ledger[folderName] || []);
    for (const c of run.data.cases || []) {
      if (done.has(String(c.id))) { log.push({ run: folderName, id: c.id, sheet: (c.source || {}).sheet, row: (c.source || {}).row, status: c.status, did: 'already written' }); continue; }
      const src = c.source || {}; const sh = sheets.get(src.sheet); const ws = sh && wb.getWorksheet(src.sheet);
      if (!ws || !src.row) continue;
      const at = templateColumns(ws.getRow(sh.headerRow));
      if (!at) { noTemplate.add(src.sheet); continue; }
      const ev = c.evidenceFolder ? `${folderName}/${c.evidenceFolder}/` : '';
      const did = writeRow(ws.getRow(src.row), at, c, { pic: opts.pic, dateFormat: opts.dateFormat, evidence: ev, forceRetest: !!(opts.retestFolders && run.folder && opts.retestFolders.has(path.resolve(run.folder))) });
      log.push({ run: folderName, id: c.id, sheet: src.sheet, row: src.row, status: c.status, did });
      if (did !== 'skipped') (ledger[folderName] = ledger[folderName] || []).push(String(c.id));
    }
  }
  let saved = null; let copy = null;
  if (!opts.dryRun && log.some((x) => !['skipped', 'already written'].includes(x.did))) {
    copy = backup(file);
    try { await wb.xlsx.writeFile(file); saved = file; fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2), 'utf8'); } catch (e) {
      throw new Error(/EBUSY|EPERM|locked/i.test(e.message) ? `${path.basename(file)} is open in Excel - close it and run again (nothing written; copy kept in ${copy})` : e.message);
    }
  }
  return { file, saved, backup: copy, runs: loaded.map((r) => r.folder || (r.data.run && r.data.run.folder)), written: log, sheetsWithoutTemplate: [...noTemplate] };
}

module.exports = { setStyle, setFill, templateColumns, templateValue, writeRow, formatDate, fillResults, backup };
