'use strict';
/**
 * Testcase parser — auto-detects the testcase file format and normalizes it.
 *
 * Supported: .xlsx/.xlsm (Excel), .csv/.tsv, .md/.markdown/.txt, .json, .docx (Word), .html/.htm, .ods (LibreOffice),
 *            Backlog Document / Wiki (JSON saved from get_document / get_wiki)
 * Output shape (one entry per testcase):
 * {
 *   id, title, preconditions, testData, priority, expected,
 *   steps: [{ no, action, data, expected }],
 *   source: { format, sheet, row, rows: [..] },   // where it came from (used for export)
 *   raw: { <original header>: <value> }            // original columns, preserved as-is
 * }
 */
const fs = require('fs');
const path = require('path');
const conv = require('./testcase-converters');

// Header aliases (EN / VI / JA). Compared after normalization (lowercase, no spaces/punct).
const ALIASES = {
  id: ['testcaseid', 'tcid', 'caseid', 'id', 'testid', 'no', 'tcno', 'matc', 'mãtc', 'matestcase', 'mãtestcase', 'テストケースid', '項番', 'ケースid', 'no.'],
  title: ['title', 'case1', 'testcase', 'testcasetitle', 'testcasename', 'name', 'summary', 'scenario', 'testscenario', 'tieude', 'tiêuđề', 'tentestcase', 'têntestcase', 'テスト項目', 'テストケース名', '項目', '確認項目'],
  preconditions: ['precondition', 'preconditions', 'precond', 'prerequisite', 'prerequisites', 'dieukien', 'điềukiện', 'điềukiệntiênquyết', '前提条件', '事前条件'],
  steps: ['steps', 'teststeps', 'step', 'procedure', 'actions', 'action', 'stepdescription', 'cacbuoc', 'cácbước', 'bướcthựchiện', '手順', 'テスト手順', '操作手順', '操作'],
  testData: ['testdata', 'datatest', 'data', 'inputdata', 'dulieu', 'dữliệu', 'dữliệutest', 'テストデータ', '入力値', '入力データ'],
  expected: ['expected', 'expectedresult', 'expectedresults', 'expectedoutput', 'ketquamongdoi', 'kếtquảmongđợi', '期待結果', '期待値', '確認内容'],
  priority: ['priority', 'severity', 'douutien', 'độưutiên', '優先度'],
  stepNo: ['stepno', 'stepnumber', 'step#', 'buoc', 'bước', 'ステップ', '手順no'],
};

const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/[\s_\-:：()（）#.]/g, '');

function matchField(header) {
  const n = norm(header);
  if (!n) return null;
  for (const [field, list] of Object.entries(ALIASES)) {
    if (list.some((a) => norm(a) === n)) return field;
  }
  // loose contains-match for long headers like "Expected Result (VN)" — not for sentences (cover / description cells)
  if (n.length > 40) return null;
  if (/expect|mongđợi|mongdoi|期待/.test(n)) return 'expected';
  if (/precond|điềukiện|前提/.test(n)) return 'preconditions';
  if (/teststep|手順|bước/.test(n)) return 'steps';
  if (/testdata|dữliệu|テストデータ/.test(n)) return 'testData';
  if (/testcaseid|tcid|caseid/.test(n)) return 'id';
  return null;
}

function mapHeaders(headers) {
  const map = {};
  headers.forEach((h, idx) => {
    const f = matchField(h);
    if (f && map[f] === undefined) map[f] = idx;
  });
  return map;
}

function isHeaderRow(cells) {
  const map = mapHeaders(cells);
  const keys = Object.keys(map);
  return keys.length >= 2 && (keys.includes('id') || keys.includes('title')) &&
    (keys.includes('steps') || keys.includes('expected') || keys.includes('title'));
}

/** Split a multi-line "1. xxx\n2. yyy" text into items. */
function splitNumbered(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!t) return [];
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
  const re = /^(?:step\s*)?(\d{1,3})\s*[.)\-:、．]\s*/i;
  if (lines.length > 1 && lines.filter((l) => re.test(l)).length >= 2) {
    const items = [];
    for (const l of lines) {
      if (re.test(l)) items.push(l.replace(re, ''));
      else if (items.length) items[items.length - 1] += '\n' + l;
      else items.push(l);
    }
    return items;
  }
  if (lines.length > 1 && lines.every((l) => /^[-*•・]\s+/.test(l))) {
    return lines.map((l) => l.replace(/^[-*•・]\s+/, ''));
  }
  return [lines.length === 1 ? t.replace(re, '') : t];
}

/** Build step list, pairing actions with expected results. */
function buildSteps(stepsText, expectedText, dataText) {
  const actions = splitNumbered(stepsText);
  const expects = splitNumbered(expectedText);
  if (!actions.length && !expects.length) return [];
  if (!actions.length) return [{ no: 1, action: '', data: dataText || '', expected: expects.join('\n') }];
  const paired = expects.length === actions.length;
  return actions.map((a, i) => ({
    no: i + 1,
    action: a,
    data: i === 0 ? (dataText || '') : '',
    expected: paired ? expects[i] : (i === actions.length - 1 ? expects.join('\n') : ''),
  }));
}

function finalizeCase(c, idx) {
  if (!c.id) c.id = `TC_${String(idx + 1).padStart(3, '0')}`;
  if (!c.steps || !c.steps.length) c.steps = buildSteps(c._stepsText, c._expectedText, c.testData);
  c.expected = c.expected || c._expectedText || '';
  delete c._stepsText; delete c._expectedText;
  return c;
}

// ---------------------------------------------------------------- tabular (xlsx/csv/md tables)
function casesFromTable(rows, source) {
  // rows: array of { cells: [..], row: <1-based row number> }
  let hIdx = rows.findIndex((r, i) => i < 30 && isHeaderRow(r.cells));
  if (hIdx < 0) return { cases: [], headerRow: null, headers: [] };
  const headers = rows[hIdx].cells.map((h) => String(h || '').trim());
  const map = mapHeaders(headers);
  const cases = [];
  let cur = null;
  const val = (cells, f) => (map[f] === undefined ? '' : String(cells[map[f]] == null ? '' : cells[map[f]]).trim());

  // company template: the ID is written in the Detail column ("ID: OW-HP-001"); the No column is only =ROW()-20
  const detailIdx = headers.findIndex((h) => /^(detail|details|詳細)$/i.test(h));
  const idFromDetail = (cells) => { const m = detailIdx < 0 ? null : String(cells[detailIdx] || '').match(/\bID\s*[:：]\s*([A-Za-z0-9][\w.\-]*)/); return m ? m[1] : ''; };
  for (let i = hIdx + 1; i < rows.length; i++) {
    const { cells, row } = rows[i];
    if (!cells.some((c) => String(c == null ? '' : c).trim())) continue;
    if (/削除禁止|do not delete/i.test(String(cells[0] || ''))) break; // end of the template's data area
    let id = val(cells, 'id');
    const title = val(cells, 'title');
    const dId = idFromDetail(cells);
    if (dId && (!id || /^\d+$/.test(id))) id = dId;
    // a row that has only the row number (template formula) and nothing else is an empty template row
    if (!title && !val(cells, 'steps') && !val(cells, 'expected') && cells.filter((c) => String(c == null ? '' : c).trim()).length <= 2) continue;
    // A new case starts on a new ID (or a new title when there is no ID column).
    // Same ID repeated (merged cells) or empty ID = continuation row of the current case.
    const startsNew = !cur || (id && id !== cur.id) || (map.id === undefined && title && title !== cur.title);
    if (startsNew) {
      const raw = {};
      headers.forEach((h, k) => { if (h) raw[h] = cells[k] == null ? '' : cells[k]; });
      cur = {
        id, title,
        preconditions: val(cells, 'preconditions'),
        testData: val(cells, 'testData'),
        priority: val(cells, 'priority'),
        _stepsText: val(cells, 'steps'),
        _expectedText: val(cells, 'expected'),
        steps: [],
        source: { ...source, row, rows: [row] },
        raw,
      };
      // one-row-per-step layout uses a "Step No" column
      if (map.stepNo !== undefined && val(cells, 'stepNo')) {
        cur.steps.push({ no: Number(val(cells, 'stepNo')) || 1, action: cur._stepsText, data: cur.testData, expected: cur._expectedText });
      }
      cases.push(cur);
    } else {
      // continuation row (multi-row case): append step / text
      cur.source.rows.push(row);
      const a = val(cells, 'steps'); const e = val(cells, 'expected'); const d = val(cells, 'testData');
      if (map.stepNo !== undefined || cur.steps.length) {
        cur.steps.push({ no: Number(val(cells, 'stepNo')) || cur.steps.length + 1, action: a, data: d, expected: e });
      } else {
        // first continuation: convert case into per-row steps
        cur.steps.push({ no: 1, action: cur._stepsText, data: cur.testData, expected: cur._expectedText });
        cur.steps.push({ no: 2, action: a, data: d, expected: e });
      }
      const p = val(cells, 'preconditions');
      if (p) cur.preconditions = [cur.preconditions, p].filter(Boolean).join('\n');
    }
  }
  cases.forEach((c, i) => {
    if (c.steps.length) c._expectedText = c.steps.map((s) => s.expected).filter(Boolean).join('\n');
    finalizeCase(c, i);
  });
  return { cases, headerRow: rows[hIdx].row, headers };
}

// ---------------------------------------------------------------- Excel
function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if (v.text !== undefined) return typeof v.text === 'object' ? cellText(v.text) : String(v.text);
    if (v.result !== undefined) return cellText(v.result);
    if (v instanceof Date) return isNaN(v) ? "" : v.toISOString().slice(0, 10);
    if (v.error) return String(v.error);
  }
  return String(v);
}

async function parseExcel(file) {
  const ExcelJS = require('./deps').loadExcel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const sheets = [];
  let all = [];
  wb.eachSheet((ws) => {
    if (ws.state === 'hidden' || ws.state === 'veryHidden') return; // template summary / list sheets
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (r, rowNumber) => {
      const cells = [];
      for (let c = 1; c <= ws.columnCount; c++) cells.push(cellText(r.getCell(c).value).trim());
      rows.push({ cells, row: rowNumber });
    });
    const res = casesFromTable(rows, { format: 'xlsx', sheet: ws.name });
    if (res.cases.length) {
      const m = mapHeaders(res.headers);
      sheets.push({ name: ws.name, headerRow: res.headerRow, headers: res.headers, count: res.cases.length, full: m.steps !== undefined || m.expected !== undefined, cases: res.cases });
    }
  });
  // a sheet with only ID / title-like columns (cover, index) is not a testcase sheet when another sheet has steps / expected
  const keep = sheets.some((x) => x.full) ? sheets.filter((x) => x.full) : sheets;
  keep.forEach((x) => { all = all.concat(x.cases); delete x.cases; delete x.full; });
  return { cases: all, meta: { sheets: keep } };
}

// ---------------------------------------------------------------- CSV / TSV
function parseDelimited(text, delim) {
  const rows = []; let row = []; let field = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function parseCsv(file) {
  let text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const delim = file.toLowerCase().endsWith('.tsv') || (first.split('\t').length > first.split(',').length) ? '\t'
    : (first.split(';').length > first.split(',').length ? ';' : ',');
  const rows = parseDelimited(text, delim).map((cells, i) => ({ cells, row: i + 1 }));
  const res = casesFromTable(rows, { format: 'csv' });
  return { cases: res.cases, meta: { delimiter: delim, headerRow: res.headerRow, headers: res.headers } };
}

// ---------------------------------------------------------------- Markdown
function parseMarkdown(file) { return parseMarkdownText(fs.readFileSync(file, 'utf8')); }

function parseMarkdownText(src) {
  const text = String(src).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');

  // 1) Pipe tables
  const tables = []; let cur = null;
  lines.forEach((l, i) => {
    if (/^\s*\|.*\|\s*$/.test(l)) {
      if (/^\s*\|?\s*:?-{2,}/.test(l.replace(/\|/g, '|'))) return; // separator row
      const cells = l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/<br\s*\/?>/gi, '\n'));
      if (!cur) { cur = []; tables.push(cur); }
      cur.push({ cells, row: i + 1 });
    } else cur = null;
  });
  let cases = [];
  for (const t of tables) {
    const res = casesFromTable(t, { format: 'md' });
    cases = cases.concat(res.cases);
  }
  if (cases.length) return { cases, meta: { layout: 'table' } };

  // 2) Heading sections: "## TC-001: Title" / "### TC_1897_001 - Title"
  const headRe = /^(#{2,4})\s+(?:\*\*)?([A-Za-z][A-Za-z_\-]{0,15}\d[\w\-]*)(?:\*\*)?\s*[:：\-–]?\s*(.*)$/;
  let c = null; let section = null;
  const push = () => { if (c) cases.push(c); };
  lines.forEach((l, i) => {
    const m = l.match(headRe);
    if (m) {
      push();
      c = { id: m[2], title: m[3].trim(), preconditions: '', testData: '', priority: '', _stepsText: '', _expectedText: '', steps: [], source: { format: 'md', row: i + 1, rows: [i + 1] }, raw: {} };
      section = null; return;
    }
    if (!c) return;
    const sec = l.match(/^\s*(?:#{3,6}\s*)?(?:\*\*)?([^*:：]{2,40}?)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.*)$/);
    const f = sec ? matchField(sec[1]) : null;
    // "Status: Blocked" / "Bug: PRJ-12" lines → raw (used to decide which cases run)
    if (!f && sec) {
      const { STATUS_COLS, BUG_COLS } = require('./case-status');
      const k = norm(sec[1]);
      if (STATUS_COLS.includes(k) || BUG_COLS.includes(k)) { c.raw[sec[1].trim()] = sec[2].trim(); section = null; return; }
    }
    if (f) {
      section = f;
      const rest = sec[2].trim();
      if (rest) appendSection(c, f, rest);
      return;
    }
    if (section && l.trim()) appendSection(c, section, l.trim());
  });
  push();
  cases.forEach((x, i) => finalizeCase(x, i));
  return { cases, meta: { layout: 'sections' } };
}

function appendSection(c, f, textLine) {
  const t = textLine.replace(/^[-*•]\s+/, (m) => (f === 'steps' || f === 'expected' ? '- ' : ''));
  const key = f === 'steps' ? '_stepsText' : f === 'expected' ? '_expectedText' : f;
  if (key === 'id' || key === 'title') { c[key] = c[key] || t; return; }
  if (key === 'stepNo') return;
  c[key] = c[key] ? c[key] + '\n' + t : t;
}

// ---------------------------------------------------------------- ODS (LibreOffice Calc)
function parseOds(file) {
  let all = []; const sheets = [];
  for (const sh of conv.odsSheets(file)) {
    const res = casesFromTable(sh.rows, { format: 'ods', sheet: sh.name });
    if (res.cases.length) { sheets.push({ name: sh.name, headerRow: res.headerRow, headers: res.headers, count: res.cases.length }); all = all.concat(res.cases); }
  }
  return { cases: all, meta: { sheets } };
}

// ---------------------------------------------------------------- JSON
function parseJson(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  // Backlog Document / Wiki saved from the Backlog MCP (get_document / get_wiki)
  const bmd = conv.backlogJsonToMarkdown(data);
  if (bmd !== null) { const r = parseMarkdownText(bmd); return { ...r, format: 'backlog', meta: { ...r.meta, source: 'backlog', title: (data.document || data.wiki || data).title || (data.document || data.wiki || data).name } }; }
  const arr = Array.isArray(data) ? data : (data.testcases || data.testCases || data.cases || data.tests || []);
  const cases = arr.map((o, i) => {
    const c = { id: '', title: '', preconditions: '', testData: '', priority: '', _stepsText: '', _expectedText: '', steps: [], source: { format: 'json', index: i }, raw: o };
    for (const [k, v] of Object.entries(o)) {
      const f = matchField(k);
      if (!f) continue;
      if (f === 'steps' && Array.isArray(v)) {
        c.steps = v.map((s, j) => (typeof s === 'string' ? { no: j + 1, action: s, data: '', expected: '' }
          : { no: s.no || s.step || j + 1, action: s.action || s.step_description || s.description || s.step || '', data: s.data || s.testData || '', expected: s.expected || s.expectedResult || '' }));
      } else if (f === 'steps') c._stepsText = String(v);
      else if (f === 'expected') c._expectedText = Array.isArray(v) ? v.join('\n') : String(v);
      else if (f !== 'stepNo') c[f] = Array.isArray(v) ? v.join('\n') : String(v);
    }
    return finalizeCase(c, i);
  });
  return { cases, meta: {} };
}

// ---------------------------------------------------------------- detection
function detectFormat(file) {
  const ext = path.extname(file).toLowerCase();
  if (['.xlsx', '.xlsm'].includes(ext)) return 'xlsx';
  if (['.csv', '.tsv'].includes(ext)) return 'csv';
  if (['.md', '.markdown', '.txt', '.text'].includes(ext)) return 'md';
  if (ext === '.docx') return 'docx';
  if (['.html', '.htm'].includes(ext)) return 'html';
  if (ext === '.ods') return 'ods';
  if (['.doc', '.pdf', '.pages', '.numbers'].includes(ext)) throw new Error(`${ext} is not supported: save it as .docx / .xlsx / .md (or copy the table into a .md / .csv file) and run again.`);
  if (ext === '.json') return 'json';
  if (ext === '.xls') throw new Error('Legacy .xls is not supported: save it as .xlsx and run again.');
  // Sniff content when extension is unknown
  const buf = fs.readFileSync(file);
  if (buf[0] === 0x50 && buf[1] === 0x4b) { // zip container
    const names = Object.keys(conv.unzip(buf));
    if (names.includes('word/document.xml')) return 'docx';
    if (names.includes('content.xml')) return 'ods';
    return 'xlsx';
  }
  if (/^\s*<(!doctype html|html)/i.test(buf.slice(0, 200).toString('utf8'))) return 'html';
  const head = buf.slice(0, 2000).toString('utf8').trim();
  if (head.startsWith('{') || head.startsWith('[')) return 'json';
  if (/^\s*#|\|.*\|/m.test(head)) return 'md';
  return 'csv';
}

async function parseTestcases(file) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`Testcase file not found: ${abs}`);
  const format = detectFormat(abs);
  const res = format === 'xlsx' ? await parseExcel(abs)
    : format === 'csv' ? parseCsv(abs)
      : format === 'md' ? parseMarkdown(abs)
        : format === 'docx' ? parseMarkdownText(conv.docxToMarkdown(abs))
          : format === 'html' ? parseMarkdownText(conv.htmlToMarkdown(fs.readFileSync(abs, 'utf8')))
            : format === 'ods' ? parseOds(abs)
              : parseJson(abs);
  const fmt = res.format || format;

  const warnings = [];
  const seen = new Set();
  res.cases.forEach((c) => {
    if (seen.has(c.id)) warnings.push(`Duplicate Test Case ID: ${c.id}`);
    seen.add(c.id);
    if (!c.title) warnings.push(`${c.id}: missing title`);
    if (!c.steps.length || c.steps.every((s) => !s.action)) warnings.push(`${c.id}: missing test steps`);
    if (!c.expected && c.steps.every((s) => !s.expected)) warnings.push(`${c.id}: missing expected result`);
  });
  if (!res.cases.length) warnings.push('No testcase found: check that the file has a header row (e.g. "Test Case ID", "Title", "Steps", "Expected Result").');
  return { file: abs, format: fmt, meta: res.meta, cases: res.cases, warnings };
}

module.exports = { parseTestcases, detectFormat, splitNumbered, matchField, _parseDelimited: parseDelimited };
