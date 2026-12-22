'use strict';
/**
 * Test data FILES (files to upload with the AWS CLI, request payloads for APIs…), generated per testcase from the
 * testcase or from a sample file the user provided, written in a tree that mirrors evidences/:
 *
 *   result_runtest_ddmm_hhmm/aws-test-data/case_01_TC1897_001/customers_vltest.csv
 *   result_runtest_ddmm_hhmm/api-test-data/case_02_TC1897_002/create-order.json
 *
 * Every file is validated right after it is written — before the testcase uses it. Invalid → the testcase is BLOCKED.
 */
const fs = require('fs');

/** Minimal RFC-4180 CSV parser (quotes, escaped quotes, CRLF/LF). */
function parseCsv(text, delimiter = ',') {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (q) throw new Error('unclosed quote');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const asList = (x) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

/**
 * expect (all optional):
 *   minBytes, maxBytes, allowEmpty            size
 *   ext: '.csv'                               file extension
 *   contains: 'text' | ['a', 'b']             text files must contain each value
 *   vlTest: true                              content must carry the "VL Test" marker (text files)
 *   csv: { delimiter, header: ['id','name'], rows, minRows, maxRows }   data rows = rows after the header
 *   json: { requiredKeys: ['id'], items, minItems }                     object keys, or keys of every array item
 * Returns { ok, problems: [], summary }.
 */
function validateDataFile(file, expect = {}) {
  const problems = [];
  if (!fs.existsSync(file)) return { ok: false, problems: ['file was not written'], summary: '' };
  const buf = fs.readFileSync(file);
  const size = buf.length;
  const lower = file.toLowerCase();
  const ext = (lower.match(/\.[a-z0-9]+$/) || [''])[0];
  let summary = `${size} bytes`;
  if (!size && !expect.allowEmpty) problems.push('file is empty');
  if (expect.minBytes !== undefined && size < expect.minBytes) problems.push(`size ${size} < minBytes ${expect.minBytes}`);
  if (expect.maxBytes !== undefined && size > expect.maxBytes) problems.push(`size ${size} > maxBytes ${expect.maxBytes}`);
  if (expect.ext && ext !== String(expect.ext).toLowerCase()) problems.push(`extension ${ext || '(none)'} ≠ ${expect.ext}`);
  const isText = ['.csv', '.tsv', '.json', '.txt', '.log', '.xml', '.html', '.md', '.yaml', '.yml', '.ndjson', '.jsonl'].includes(ext) || expect.csv || expect.json;
  let text = '';
  if (isText) {
    text = buf.toString('utf8');
    if (Buffer.from(text, 'utf8').length !== size) problems.push('not valid UTF-8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    for (const c of asList(expect.contains)) if (!text.includes(String(c))) problems.push(`does not contain "${c}"`);
    if (expect.vlTest && !/vl[\s._-]?test/i.test(text)) problems.push('no "VL Test" marker in the content');
  }
  if (ext === '.csv' || ext === '.tsv' || expect.csv) {
    const o = expect.csv || {};
    try {
      const rows = parseCsv(text, o.delimiter || (ext === '.tsv' ? '\t' : ','));
      const header = rows[0] || [];
      const data = rows.slice(1);
      summary += ` · CSV ${header.length} columns × ${data.length} rows`;
      const bad = data.findIndex((r) => r.length !== header.length);
      if (bad >= 0) problems.push(`row ${bad + 2} has ${data[bad].length} columns, header has ${header.length}`);
      if (o.header) {
        const want = asList(o.header).map(String);
        const missing = want.filter((h) => !header.map((x) => x.trim()).includes(h));
        if (missing.length) problems.push(`missing columns: ${missing.join(', ')}`);
      }
      if (o.rows !== undefined && data.length !== o.rows) problems.push(`${data.length} data rows ≠ ${o.rows}`);
      if (o.minRows !== undefined && data.length < o.minRows) problems.push(`${data.length} data rows < ${o.minRows}`);
      if (o.maxRows !== undefined && data.length > o.maxRows) problems.push(`${data.length} data rows > ${o.maxRows}`);
    } catch (e) { problems.push(`CSV cannot be read: ${e.message}`); }
  }
  if (ext === '.json' || expect.json) {
    const o = expect.json || {};
    try {
      const j = JSON.parse(text);
      const items = Array.isArray(j) ? j : [j];
      summary += Array.isArray(j) ? ` · JSON array of ${j.length}` : ' · JSON object';
      for (const k of asList(o.requiredKeys)) {
        const miss = items.findIndex((it) => !it || typeof it !== 'object' || !(k in it));
        if (miss >= 0) problems.push(`key "${k}" missing${Array.isArray(j) ? ` in item ${miss}` : ''}`);
      }
      if (o.items !== undefined && items.length !== o.items) problems.push(`${items.length} items ≠ ${o.items}`);
      if (o.minItems !== undefined && items.length < o.minItems) problems.push(`${items.length} items < ${o.minItems}`);
    } catch (e) { problems.push(`JSON cannot be parsed: ${e.message}`); }
  }
  if (ext === '.jsonl' || ext === '.ndjson') {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const bad = lines.findIndex((l) => { try { JSON.parse(l); return false; } catch (_) { return true; } });
    if (bad >= 0) problems.push(`line ${bad + 1} is not JSON`);
    summary += ` · ${lines.length} JSON lines`;
  }
  return { ok: problems.length === 0, problems, summary };
}

module.exports = { validateDataFile, parseCsv };
