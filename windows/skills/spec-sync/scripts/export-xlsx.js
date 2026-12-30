#!/usr/bin/env node
'use strict';
// Markdown report(s) → one .xlsx, no npm package. Each file → one sheet; headings bold, tables → columns,
// code blocks (before / after) and other text → one cell per row.
//   node export-xlsx.js <out.xlsx> <report.md> [more.md …]   (or require('./export-xlsx').exportMd(out, files))
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const strip = s => s.replace(/\*\*(.*?)\*\*/g, '$1').replace(/`([^`]*)`/g, '$1').replace(/_([^_]+)_/g, '$1').trim();
const col = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

function mdToRows(md) {
  const rows = []; let inCode = false, code = [];
  for (const line of md.split(/\r?\n/)) {
    if (/^```/.test(line)) { if (inCode) { rows.push({ cells: [code.join('\n')], style: 0 }); code = []; } inCode = !inCode; continue; }
    if (inCode) { code.push(line); continue; }
    if (/^\s*\|?\s*:?-{3,}/.test(line) && line.includes('|')) continue;            // table separator
    if (/^\s*\|/.test(line)) { const c = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(x => strip(x.replace(/\\\|/g, '|')));
      const prev = rows[rows.length - 1]; rows.push({ cells: c, style: prev && prev.table ? 0 : 1, table: true }); continue; } // first table row = header
    if (/^#{1,6} /.test(line)) { rows.push({ cells: [strip(line.replace(/^#+ /, ''))], style: 1 }); continue; }
    if (line.trim() === '' || /^---\s*$/.test(line)) continue;
    rows.push({ cells: [strip(line)], style: 0 });
  }
  return rows;
}
function sheetXml(rows) {
  const widths = []; rows.forEach(r => r.cells.forEach((c, i) => { widths[i] = Math.min(80, Math.max(widths[i] || 10, Math.min(String(c).split('\n')[0].length + 2, 80))); }));
  let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  if (widths.length) x += '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>';
  x += '<sheetData>';
  rows.forEach((r, ri) => { x += `<row r="${ri + 1}">` + r.cells.map((c, ci) => `<c r="${col(ci)}${ri + 1}" t="inlineStr" s="${r.style ? 1 : 2}"><is><t xml:space="preserve">${esc(c).slice(0, 32000)}</t></is></c>`).join('') + '</row>'; });
  return x + '</sheetData></worksheet>';
}
// minimal zip writer (deflate)
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) { const parts = [], central = []; let off = 0;
  for (const [name, content] of files) { const data = Buffer.from(content, 'utf8'), comp = zlib.deflateRawSync(data), nm = Buffer.from(name), crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26);
    parts.push(h, nm, comp);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    central.push(c, nm); off += 30 + nm.length + comp.length; }
  const cd = Buffer.concat(central), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]); }

function exportMd(out, inputs) {
const used = new Set();
const sheets = inputs.map(f => { let n = path.basename(f).replace(/\.md$/i, '').replace(/[\\/?*[\]:]/g, '_').slice(0, 31); let k = 2; while (used.has(n)) n = n.slice(0, 28) + '_' + k++; used.add(n); return { name: n, xml: sheetXml(mdToRows(fs.readFileSync(f, 'utf8'))) }; });
const files = [
  ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>'],
  ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
  ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>'],
  ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
  ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><name val="Meiryo UI"/></font><font><b/><sz val="10"/><name val="Meiryo UI"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDEBF7"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf borderId="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>'],
  ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s.xml]),
];
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, zip(files));
return { out, sheets: sheets.map((x) => x.name) };
}

module.exports = { exportMd };

if (require.main === module) {
  let [out, ...inputs] = process.argv.slice(2);
  if (!out || !inputs.length) { console.log('usage: node export-xlsx.js <out.xlsx> <report.md> [more.md …]'); process.exit(1); }
  const r = exportMd(out, inputs); console.log('written', r.out, r.sheets.join(', '));
}
