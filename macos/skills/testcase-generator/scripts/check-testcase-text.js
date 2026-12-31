#!/usr/bin/env node
'use strict';
/**
 * Text check of a testcase file before export / review (field rules from real projects).
 *
 *   node scripts/check-testcase-text.js <testcases.xlsx | cases.json | testcases.md> [--sheet <name>]
 *
 * Columns (found by header, case-insensitive): Preconditions / Steps / Test Data / Expected Result (+ Note).
 * Reports:
 *   (a) codes in ANY column (Note included): screen SCR-105, message MSG-xxx-E01, API-12, CHG-3, OQ-10, F-03,
 *       Q&A #4, and IDs of other testcases → write the readable text (screen name, message text in quotes, "case No.N").
 *       Only the testcase's own ID line and real test data are allowed: an API value the case checks
 *       (`rule is "MSG-109-E11"`) and codes in the Test Data column → info only.
 *   (b) Vietnamese text in any cell (Major; inside quotes = Minor: allowed only when the product has a VI UI
 *       and the text is copied verbatim from the source).
 *   (c) "per CHG-", "see OQ-", "as defined" in Expected.
 *   (d) yellow row without a "Yellow (pending)" Note line, a pending Note line without the yellow fill,
 *       stray yellow cells (xlsx; JSON uses "highlight").
 *   (e) xlsx template end row "※この行以降は削除禁止": its fill must be the same on every header column (new cases are
 *       inserted ABOVE it — never written over it and re-created with only column A black), and no testcase may be
 *       written below it (Major).
 * Exit code 1 when a Major issue is found, 0 otherwise.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const CODE_RE = /\b(SCR-\d{2,4}[A-Z]?|MSG-\w+-[EWI]\d+|API-\d+|CHG-\d+|OQ-[\w-]*\d+|F-\d{2}[a-z]?)\b|Q&A #\d+\b/g;
const VI_RE = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
const VI_RE_G = new RegExp(VI_RE.source, 'gi');
const PHRASE_RE = /\bper CHG-|\bsee OQ-|\bas defined\b/gi;
const PENDING_RE = /Yellow \(pending\)|^\s*\+\s*Pending:/im;

// field → header patterns (normalized: lower case, letters/digits/spaces only)
const FIELDS = {
  preconditions: /^(pre ?conditions?|precondition|preconditions?)$/,
  steps: /^(test )?(steps?|procedure|test procedure|steps to reproduce)$/,
  data: /^(test ?data|data ?test|input data|input|data)$/,
  expected: /^expected( result| results| value| output)?\b/,
  note: /^(notes?|remarks?|comments?)$/,
  id: /^(id|test ?case ?id|tc ?id|case ?id)$/,
};
const CHECKED = ['preconditions', 'steps', 'data', 'expected'];
const LABEL = { preconditions: 'Preconditions', steps: 'Steps', data: 'Test Data', expected: 'Expected', note: 'Note' };
const norm = (h) => String(h || '').replace(/\(.*?\)/g, ' ').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const fieldOf = (h) => { const n = norm(h); for (const [f, re] of Object.entries(FIELDS)) if (re.test(n)) return f; return null; };

function args() {
  const a = process.argv.slice(2); const o = { _: [] };
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('--')) o[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
    else o._.push(a[i]);
  }
  return o;
}

function loadExcelJS() {
  const tries = [path.join(__dirname, '..', '..', 'playwright-runtest-evidences', 'lib', 'deps'), path.join(os.homedir(), '.claude', 'skills', 'playwright-runtest-evidences', 'lib', 'deps')];
  for (const t of tries) { try { return require(t).loadExcel(); } catch (_) { /* next */ } }
  try { return require('exceljs'); } catch (_) { throw new Error('ExcelJS not found: install the playwright-runtest-evidences skill or run "npm i exceljs"'); }
}

const cellText = (c) => {
  const v = c.value; if (v == null) return '';
  if (v.richText) return v.richText.map((x) => x.text).join('');
  if (v.formula || v.sharedFormula) return v.result == null ? '' : String(v.result);
  if (v.text != null) return String(v.text);
  return String(v);
};
const isYellow = (c) => { const f = c.fill; return !!(f && f.type === 'pattern' && f.pattern === 'solid' && f.fgColor && /FFFF00$/i.test(f.fgColor.argb || '')); };

/** rows: [{ where, id, cells: { field: [{ label, text }] }, all: [{ label, text }], yellow, stray }] */
async function readXlsx(file, sheetName) {
  const ExcelJS = loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const sheets = sheetName ? [wb.getWorksheet(sheetName)].filter(Boolean) : wb.worksheets;
  if (!sheets.length) throw new Error(`sheet "${sheetName}" not found`);
  const rows = [];
  for (const ws of sheets) {
    let hdr = 0; let map = null;
    for (let r = 1; r <= Math.min(40, ws.rowCount); r++) {
      const m = {}; let hits = 0;
      ws.getRow(r).eachCell((c, col) => { const f = fieldOf(cellText(c)); if (f) { (m[f] = m[f] || []).push({ col, label: cellText(c).replace(/\s+/g, ' ').trim() }); if (CHECKED.includes(f)) hits++; } });
      if (hits >= 2 && m.expected) { hdr = r; map = m; break; }   // a testcase table always has an Expected column
    }
    if (!hdr) continue;
    const hdrCols = []; ws.getRow(hdr).eachCell((c, col) => { if (cellText(c).trim()) hdrCols.push(col); });
    for (let r = hdr + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      if (/削除禁止/.test(cellText(row.getCell(1)))) {
        // (e) the end row must keep the same fill on every column (insert new cases above it, never over it)
        const key = (c) => { const f = c.fill && c.fill.fgColor; return f ? JSON.stringify(f) : ''; };
        const first = key(row.getCell(1)); const last = Math.max(...hdrCols);
        const bad = []; for (let col = 1; col <= last; col++) if (key(row.getCell(col)) !== first) bad.push(col);
        if (bad.length) rows.push({ where: `${ws.name}!row ${r}`, id: '(end row)', cells: {}, all: [], endRow: `end row "※この行以降は削除禁止" is broken: columns ${bad.join(', ')} do not have the fill of column A → insert new cases above the end row (shift it down), never write over it; restore the row style from the template` });
        for (let r2 = r + 1; r2 <= ws.rowCount; r2++) {
          const row2 = ws.getRow(r2);
          if ((map.expected || []).some(({ col }) => cellText(row2.getCell(col)).trim())) { rows.push({ where: `${ws.name}!row ${r2}`, id: '(below end row)', cells: {}, all: [], endRow: 'testcase written below the end row "※この行以降は削除禁止" → move it above the end row (insert rows)' }); break; }
        }
        break;
      }
      const all = []; let y = 0;
      for (const col of hdrCols) { const c = row.getCell(col); const t = cellText(c); if (t.trim()) all.push({ label: cellText(ws.getRow(hdr).getCell(col)).replace(/\s+/g, ' ').trim(), text: t }); if (isYellow(c)) y++; }
      const cells = {};
      for (const [f, cols] of Object.entries(map)) cells[f] = cols.map(({ col, label }) => ({ label, text: cellText(row.getCell(col)) }));
      const filled = CHECKED.some((f) => (cells[f] || []).some((x) => x.text.trim()));
      if (!filled) continue;   // empty template rows (some carry fills) are not cases
      let id = (cells.id || []).map((x) => x.text).find(Boolean) || '';
      if (!id) { const m = all.map((x) => x.text).join('\n').match(/\bID:\s*(\S+)/); if (m) id = m[1]; }
      // the result Note column (after Result / Re-test) is not the case Note: use the first Note column
      if (cells.note) cells.note = cells.note.slice(0, 1);
      rows.push({ where: `${ws.name}!row ${r}`, id, cells, all, yellow: y >= Math.max(1, Math.ceil(hdrCols.length / 2)), stray: y > 0 && y < Math.ceil(hdrCols.length / 2), fills: true });
    }
  }
  if (!rows.length) throw new Error('no testcase table found (needs a header row with at least two of Preconditions / Steps / Test Data / Expected)');
  return rows;
}

function fromObjects(list, whereOf, fills) {
  return list.map((c, i) => {
    const cells = {}; const all = [];
    for (const [k, v] of Object.entries(c)) {
      if (v == null || typeof v === 'object' || typeof v === 'boolean') continue;
      const f = fieldOf(k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')) || ({ step: 'steps', precondition: 'preconditions', testdata: 'data', expectedresult: 'expected' })[k.toLowerCase()];
      const t = String(v); all.push({ label: k, text: t });
      if (f) (cells[f] = cells[f] || []).push({ label: k, text: t });
    }
    let id = c.id || c.ID || ''; if (!id) { const m = all.map((x) => x.text).join('\n').match(/\bID:\s*(\S+)/); if (m) id = m[1]; }
    return { where: whereOf(i), id, cells, all, yellow: !!c.highlight, stray: false, fills };
  });
}

function readJson(file) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const list = Array.isArray(d) ? d : d.cases || d.testcases || d.testCases || [];
  if (!list.length) throw new Error('JSON has no cases (expects an array or { cases: [...] })');
  return fromObjects(list, (i) => `case #${i + 1}`, list.some((c) => 'highlight' in c));
}

function readMd(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const split = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((x) => x.trim().replace(/<br\s*\/?>/gi, '\n'));
  const rows = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (!/^\s*\|/.test(lines[i]) || !/^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) continue;
    const hdr = split(lines[i]);
    if (hdr.filter((h) => CHECKED.includes(fieldOf(h))).length < 2) continue;
    let j = i + 2;
    for (; j < lines.length && /^\s*\|/.test(lines[j]); j++) {
      const v = split(lines[j]); const o = {};
      hdr.forEach((h, k) => { o[h] = v[k] || ''; });
      rows.push(...fromObjects([o], () => `line ${j + 1}`, false));
    }
    i = j;
  }
  if (!rows.length) throw new Error('no Markdown testcase table found');
  return rows;
}

function insideQuotes(text, idx) {
  // nearest opening quote before idx that is not closed before idx
  const pairs = [['"', '"'], ['\u201c', '\u201d'], ['\u300c', '\u300d']];
  for (const [o, c] of pairs) {
    let open = -1;
    for (let k = 0; k < idx; k++) {
      const ch = text[k];
      if (o === c) { if (ch === o) open = open < 0 ? k : -1; }
      else if (ch === o) open = k; else if (ch === c) open = -1;
    }
    if (open >= 0) return { open, quote: o };
  }
  return null;
}

function check(rows) {
  const issues = [];
  const allIds = [...new Set(rows.map((x) => x.id).filter((x) => x && x.length >= 4 && !/^\(/.test(x)))];
  const add = (sev, r, label, msg) => issues.push({ sev, where: r.where, id: r.id, label, msg });
  for (const r of rows) {
    if (r.endRow) { add('MAJOR', r, 'End row', r.endRow); continue; }
    const idLabels = new Set((r.cells.id || []).map((x) => x.label));
    const dataLabels = new Set((r.cells.data || []).map((x) => x.label));
    for (const { label, text: raw } of r.all) {
      if (idLabels.has(label)) continue;                       // the ID column itself
      const text = raw.replace(/\bID:\s*\S+/g, '');          // the case's own "ID: …" line
      for (const m of text.matchAll(CODE_RE)) {
        const q = insideQuotes(text, m.index);
        if (q && /(\bis|\bequals?|==?|:)\s*$/i.test(text.slice(0, q.open))) add('INFO', r, label, `"${m[0]}" is a checked API value (allowed)`);
        else if (dataLabels.has(label)) add('INFO', r, label, `"${m[0]}" in Test Data (allowed only when the field really takes this code)`);
        else add('MAJOR', r, label, `code "${m[0]}" → write it out (screen name, message text in quotes, API purpose, change date + topic); no codes in any column, Note included`);
      }
      for (const other of allIds) {
        if (!other || other === r.id || !text.includes(other)) continue;
        add('MAJOR', r, label, `ID of another testcase "${other}" → write "case No.<n>" (+ sheet name when it is in another sheet)`);
      }
    }
    for (const { label, text } of r.cells.expected || []) for (const m of text.matchAll(PHRASE_RE)) add('MAJOR', r, label, `"${m[0]}" → write the observable result itself`);
    for (const { label, text } of r.all) {
      const seen = new Set();
      for (const m of text.matchAll(VI_RE_G)) {
        const q = insideQuotes(text, m.index);
        const sev = q ? 'MINOR' : 'MAJOR';
        if (seen.has(sev)) continue; seen.add(sev);
        const s = Math.max(0, m.index - 15);
        add(sev, r, label, `Vietnamese text "…${text.slice(s, m.index + 15).replace(/\s+/g, ' ')}…" → ${q ? 'allowed only when the product has a VI UI and the text is copied verbatim from the source' : 'English only'}`);
      }
    }
    if (r.fills) {
      const note = (r.cells.note || []).map((x) => x.text).join('\n');
      const pending = PENDING_RE.test(note);
      if (r.yellow && !pending) add('MINOR', r, 'Note', 'yellow row without a "+ Yellow (pending) [<ref>]: …" Note line');
      if (!r.yellow && pending) add('MINOR', r, 'Note', 'pending Note line but the row is not filled yellow');
      if (r.stray) add('MINOR', r, 'Fill', 'stray yellow fill on single cells (fill the whole row or none)');
    }
  }
  return issues;
}

(async () => {
  const o = args();
  const file = o._[0];
  if (!file) { console.error('Usage: node check-testcase-text.js <testcases.xlsx|.json|.md> [--sheet <name>]'); process.exit(2); }
  const ext = path.extname(file).toLowerCase();
  const rows = ext === '.xlsx' ? await readXlsx(file, o.sheet) : ext === '.json' ? readJson(file) : readMd(file);
  const issues = check(rows);
  const count = (s) => issues.filter((i) => i.sev === s).length;
  console.log(`Testcase text check: ${path.basename(file)} — ${rows.length} cases`);
  for (const i of issues) console.log(`  [${i.sev}] ${i.where}${i.id ? ` (${i.id})` : ''} · ${i.label}: ${i.msg}`);
  console.log(`Result: ${count('MAJOR')} major, ${count('MINOR')} minor, ${count('INFO')} info${count('MAJOR') ? ' — fix every major (write the codes out as readable text) before export' : ' — OK'}`);
  process.exit(count('MAJOR') ? 1 : 0);
})().catch((e) => { console.error(`check-testcase-text: ${e.message}`); process.exit(2); });
