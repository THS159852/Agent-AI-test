'use strict';
/**
 * report/evidence.xlsx — evidence workbook (エビデンス) to hand over as Excel:
 *   Summary sheet: run info + one row per testcase (status, reason, link to its sheet)
 *   One sheet per executed testcase: case info, step table, then every screenshot / API / DB / AWS evidence image
 *   inserted under its step (scaled to fit), with its label and time.
 * Videos cannot be embedded: their file path is written (relative to the result folder).
 * createRun({ evidenceExcel: false }) turns it off.
 */
const fs = require('fs');
const path = require('path');

const { lb, summaryLine } = require('./status-label');
const FILL = { PASS: 'FFD9EAD3', FAIL: 'FFF4CCCC', BLOCKED: 'FFFCE5CD', 'IN PROGRESS': 'FFFFF2CC', SKIPPED: 'FFEEEEEE', 'NOT RUN': 'FFEEEEEE', QA: 'FFEAD1F5', RETEST: 'FFD2E3FC' };
const MAX_W = 900;

function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const m = b[i + 1]; const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

function sheetName(seq, id, used) {
  let n = `${String(seq).padStart(2, '0')}_${String(id)}`.replace(/[[\]:*?/\\]/g, '_').slice(0, 31);
  let k = 2; const base = n;
  while (used.has(n.toLowerCase())) n = `${base.slice(0, 28)}_${k++}`;
  used.add(n.toLowerCase());
  return n;
}

async function writeEvidenceExcel(out, data) {
  const ExcelJS = require('./deps').loadExcel();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'playwright-runtest-evidences';
  const used = new Set(['summary']);
  const sum = wb.addWorksheet('Summary');
  sum.columns = [{ width: 6 }, { width: 22 }, { width: 50 }, { width: 12 }, { width: 70 }, { width: 22 }];
  // header row 'Reason' column = notes
  const run = data.run;
  const info = [['Testcase file', path.basename(run.testcaseFile)], ['Result folder', path.basename(run.folder)], ['Environment', run.environment || run.baseURL],
    ['Browser', run.browser], ['Started', run.startedAt], ['Ended', run.endedAt], ['Scope', run.scope || ''],
    ['Result', summaryLine(data.summary)]];
  sum.addRow(['Evidence']).font = { bold: true, size: 14 };
  info.forEach(([k, v]) => { const r = sum.addRow(['', k, v]); r.getCell(2).font = { bold: true }; });
  sum.addRow([]);
  const head = sum.addRow(['No', 'Test Case ID', 'Title', 'Status', 'Notes', 'Evidence sheet']);
  head.font = { bold: true }; head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E2F3' } }; });

  const caseSheets = [];
  data.cases.forEach((c, i) => {
    const executed = c.evidenceFolder && c.executed !== false && ['PASS', 'FAIL', 'BLOCKED'].includes(c.status);
    const name = executed ? sheetName(c.seq || i + 1, c.id, used) : '';
    const r = sum.addRow([i + 1, c.id, c.title, lb(c.status), c.reason || '', name || '-']);
    r.getCell(4).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[c.status] || 'FFFFFFFF' } };
    r.alignment = { vertical: 'top', wrapText: true };
    if (name) r.getCell(6).value = { text: name, hyperlink: `#'${name}'!A1` };
    if (name) caseSheets.push({ c, name });
  });

  for (const { c, name } of caseSheets) {
    const ws = wb.addWorksheet(name);
    ws.columns = [{ width: 7 }, { width: 38 }, { width: 38 }, { width: 38 }, { width: 11 }];
    ws.addRow([`${c.id} — ${c.title}`]).font = { bold: true, size: 13 };
    const kv = [['Status', lb(c.status)], ['Reason', c.reason || '-'], ['Started', c.startedAt || '-'], ['Duration', c.durationMs ? `${(c.durationMs / 1000).toFixed(1)}s` : '-'],
      ['Video', (c.videos && c.videos.length ? c.videos.map((v) => `${c.evidenceFolder}/${v.file} (${v.device})`) : c.video ? [`${c.evidenceFolder}/${c.video}`] : ['-']).join('\n')]];
    kv.forEach(([k, v]) => { const r = ws.addRow([k, v]); r.getCell(1).font = { bold: true }; r.alignment = { wrapText: true, vertical: 'top' }; if (k === 'Status') r.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[c.status] || 'FFFFFFFF' } }; });
    ws.addRow([]);
    const h = ws.addRow(['Step', 'Action', 'Expected result', 'Actual result', 'Status']);
    h.font = { bold: true }; h.eachCell((x) => { x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E2F3' } }; });
    for (const s of c.steps) {
      const r = ws.addRow([s.no, s.action, s.expected, s.actual, lb(s.status)]);
      r.alignment = { wrapText: true, vertical: 'top' };
      r.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL[s.status] || 'FFFFFFFF' } };
    }
    ws.addRow([]);
    const evDir = path.join(run.folder, c.evidenceFolder);
    const shots = (c.screenshots || []).filter((sc) => /\.(png|jpe?g)$/i.test(sc.file) && fs.existsSync(path.join(evDir, sc.file)));
    let lastStep;
    for (const sc of shots) {
      if (sc.step !== lastStep) { const t = ws.addRow([sc.step == null ? 'Setup' : `Step ${sc.step}`]); t.font = { bold: true, size: 12 }; lastStep = sc.step; }
      ws.addRow(['', `${sc.label || ''}`, sc.file, sc.timestamp || '']).font = { italic: true, color: { argb: 'FF5F6368' } };
      const file = path.join(evDir, sc.file);
      const sz = pngSize(file) || { width: 1280, height: 720 };
      const scale = Math.min(1, MAX_W / sz.width);
      const w = Math.round(sz.width * scale); const hgt = Math.round(sz.height * scale);
      const imgId = wb.addImage({ filename: file, extension: /\.png$/i.test(file) ? 'png' : 'jpeg' });
      const row = ws.rowCount + 1;
      ws.addImage(imgId, { tl: { col: 1, row: row - 1 }, ext: { width: w, height: hgt } });
      const rows = Math.ceil(hgt / 20) + 1;
      for (let k = 0; k < rows; k += 1) ws.addRow([]);
    }
  }
  await wb.xlsx.writeFile(out);
  return out;
}

module.exports = { writeEvidenceExcel, pngSize };
