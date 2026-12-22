'use strict';
/**
 * Upload test files: real, openable files generated for every format the requirement allows and a set it must
 * refuse, plus edge cases (size limit, empty, fake extension, double extension, upper-case extension, Unicode name).
 *
 *   const files = await generateUploadFiles(dir, { allowed: ['jpg', 'png', 'gif'], maxBytes: 2 * 1024 * 1024 }, renderPage);
 *   → [{ name, path, ext, bytes, expect: 'accept' | 'reject', reason }]
 *
 * Images (png, jpg, webp) are drawn in the browser (canvas, "VL Test" written on them); gif (animated), bmp, svg,
 * pdf, docx, xlsx, zip, txt, csv, json, html, php, js… are built here. Formats that cannot be generated (video,
 * heic…) are listed with `missing: true` — pass a sample with { samples: { mp4: 'path/to/sample.mp4' } }.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', json: 'application/json', zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html', php: 'application/x-php', js: 'text/javascript',
};
const DEFAULT_REJECT = ['pdf', 'txt', 'svg', 'webp', 'bmp', 'gif', 'png', 'jpg', 'docx', 'xlsx', 'csv', 'zip', 'html', 'php', 'js'];
const crc32 = (b) => (zlib.crc32 ? zlib.crc32(b) : crcFallback(b)) >>> 0;
function crcFallback(b) { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c; }
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

// ---- builders --------------------------------------------------------------------------------------------------
function gif(w = 64, h = 64, frames = 2) {
  const pal = Buffer.from([0x1e, 0x88, 0xe5, 0xff, 0xff, 0xff, 0xe5, 0x39, 0x35, 0x2e, 0x7d, 0x32]); // blue, white, red, green
  const parts = [Buffer.from('GIF89a'), u16(w), u16(h), Buffer.from([0xf1, 0, 0]), pal,
    Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0])];
  for (let f = 0; f < frames; f++) {
    // stripes that move between frames → visibly animated
    const px = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.push(((Math.floor((x + f * 16) / 16)) + (y > h / 2 ? 2 : 0)) % 4);
    // LZW, min code size 2: [clear, p, p] groups keep the code width at 3 bits
    const codes = []; for (let i = 0; i < px.length; i += 2) { codes.push(4, px[i]); if (i + 1 < px.length) codes.push(px[i + 1]); } codes.push(5);
    const bytes = []; let acc = 0; let n = 0;
    for (const c of codes) { acc |= c << n; n += 3; while (n >= 8) { bytes.push(acc & 0xff); acc >>= 8; n -= 8; } }
    if (n) bytes.push(acc & 0xff);
    const sub = []; for (let i = 0; i < bytes.length; i += 255) { const chunk = bytes.slice(i, i + 255); sub.push(chunk.length, ...chunk); } sub.push(0);
    parts.push(Buffer.from([0x21, 0xf9, 4, 0x04]), u16(50), Buffer.from([0, 0]), Buffer.from([0x2c]), u16(0), u16(0), u16(w), u16(h), Buffer.from([0, 2]), Buffer.from(sub));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}
function bmp(w = 64, h = 48) {
  const row = Math.ceil((w * 3) / 4) * 4; const data = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * row + x * 3; data[o] = 0xe5; data[o + 1] = x * 3; data[o + 2] = y * 4; }
  return Buffer.concat([Buffer.from('BM'), u32(54 + data.length), u32(0), u32(54), u32(40), u32(w), u32(h), u16(1), u16(24), u32(0), u32(data.length), u32(2835), u32(2835), u32(0), u32(0), data]);
}
function pdf(text = 'VL Test upload file') {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const stream = `BT /F1 18 Tf 24 70 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
function zip(entries) { // stored (no compression) — valid for zip/docx/xlsx
  const local = []; const central = []; let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.from(content); const nm = Buffer.from(name); const crc = crc32(data);
    const head = Buffer.concat([u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(nm.length), u16(0), nm]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(nm.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), nm]));
    local.push(head, data); offset += head.length + data.length;
  }
  const cd = Buffer.concat(central);
  return Buffer.concat([...local, cd, u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cd.length), u32(offset), u16(0)]);
}
const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
function docx(text) {
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', `${RELS}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`],
  ]);
}
function xlsx(rows) {
  const cell = (v, r, c) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${v}</t></is></c>`;
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ['_rels/.rels', `${RELS}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="VL Test" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', `${RELS}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join('')}</row>`).join('')}</sheetData></worksheet>`],
  ]);
}
const svg = () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#1e88e5"/><text x="20" y="68" font-size="24" fill="#fff" font-family="Arial">VL Test</text></svg>\n');

/** png / jpg / webp drawn in the browser */
async function canvasImage(renderPage, mime, w = 320, h = 200, quality = 0.9) {
  const page = await renderPage();
  try {
    const b64 = await page.evaluate(({ mime, w, h, quality }) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#1e88e5'); g.addColorStop(1, '#2e7d32'); x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.fillStyle = '#fff'; x.font = `bold ${Math.round(h / 5)}px Arial`; x.fillText('VL Test', w * 0.1, h * 0.55);
      x.font = `${Math.round(h / 12)}px Arial`; x.fillText(`${mime} ${w}x${h}`, w * 0.1, h * 0.8);
      return c.toDataURL(mime, quality).split(',')[1];
    }, { mime, w, h, quality });
    const buf = Buffer.from(b64, 'base64');
    return buf;
  } finally { await page.close().catch(() => {}); }
}

// ---- exact size padding (file stays valid) ---------------------------------------------------------------------
function padTo(buf, ext, target) {
  const need = target - buf.length;
  if (need === 0) return buf;
  if (need < 0) return null;
  if (ext === 'png') { // tEXt chunk before IEND: 12 bytes overhead + "Comment\0"
    const n = need - 12 - 8; if (n < 0) return null;
    const data = Buffer.concat([Buffer.from('Comment\0'), Buffer.alloc(n, 0x41)]);
    const chunk = Buffer.concat([Buffer.alloc(4), Buffer.from('tEXt'), data, Buffer.alloc(4)]);
    chunk.writeUInt32BE(data.length, 0); chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
    return Buffer.concat([buf.subarray(0, buf.length - 12), chunk, buf.subarray(buf.length - 12)]);
  }
  if (ext === 'jpg' || ext === 'jpeg') { // COM segments after SOI: 4 bytes overhead each, ≤ 65533 data
    const segs = []; let left = need;
    while (left > 0) { if (left < 4) return null; let d = Math.min(65533, left - 4); if (left - 4 - d > 0 && left - 4 - d < 4) d -= 4; const s = Buffer.alloc(4 + d, 0x41); s[0] = 0xff; s[1] = 0xfe; s.writeUInt16BE(d + 2, 2); segs.push(s); left -= 4 + d; }
    return Buffer.concat([buf.subarray(0, 2), ...segs, buf.subarray(2)]);
  }
  if (ext === 'gif') { // comment extension before the trailer: 0x21 0xFE, sub-blocks (1 + ≤255), 0x00
    for (let n = Math.max(0, need - 3 - Math.ceil(need / 256)); n <= need; n++) {
      const blocks = Math.ceil(n / 255); if (3 + blocks + n !== need) continue;
      const parts = [Buffer.from([0x21, 0xfe])]; for (let i = 0; i < n; i += 255) { const l = Math.min(255, n - i); parts.push(Buffer.from([l]), Buffer.alloc(l, 0x41)); }
      parts.push(Buffer.from([0]));
      return Buffer.concat([buf.subarray(0, buf.length - 1), ...parts, buf.subarray(buf.length - 1)]);
    }
    return null;
  }
  if (ext === 'pdf') return Buffer.concat([buf, Buffer.from(`%${'A'.repeat(Math.max(0, need - 2))}\n`).subarray(0, need)]);
  if (['txt', 'csv', 'json', 'svg', 'html'].includes(ext)) return ext === 'json' ? null : Buffer.concat([buf, Buffer.alloc(need, 0x20)]);
  if (ext === 'bmp') { const b = Buffer.concat([buf, Buffer.alloc(need)]); b.writeUInt32LE(b.length, 2); return b; }
  return null;
}

async function build(ext, renderPage) {
  switch (ext) {
    case 'png': return canvasImage(renderPage, 'image/png');
    case 'jpg': case 'jpeg': return canvasImage(renderPage, 'image/jpeg');
    case 'webp': return canvasImage(renderPage, 'image/webp');
    case 'gif': return gif();
    case 'bmp': return bmp();
    case 'svg': return svg();
    case 'pdf': return pdf();
    case 'docx': return docx('Product description VL Test');
    case 'xlsx': return xlsx([['id', 'name'], ['1', 'Michael Johnson VL Test']]);
    case 'zip': return zip([['readme_vltest.txt', 'VL Test archive\n']]);
    case 'txt': return Buffer.from('Upload test file VL Test\n');
    case 'csv': return Buffer.from('id,name,email\n1,Michael Johnson VL Test,michael.johnson.vltest@example.com\n');
    case 'json': return Buffer.from('{ "name": "Michael Johnson VL Test" }\n');
    case 'html': return Buffer.from('<!doctype html><title>VL Test</title><p>VL Test</p>\n');
    case 'php': return Buffer.from("<?php echo 'VL Test'; ?>\n");
    case 'js': return Buffer.from("console.log('VL Test');\n");
    default: return null;
  }
}

/**
 * rules: { allowed: ['jpg','png','gif'], rejected?: [...], maxBytes?, minBytes?, samples?: { ext: path },
 *          edgeCases?: true, prefix?: 'upload' }
 */
async function generateUploadFiles(dir, rules, renderPage) {
  const allowed = [...new Set((rules.allowed || []).map((e) => String(e).toLowerCase().replace(/^\./, '')))];
  if (!allowed.length) throw new Error('generateUploadFiles: give the allowed formats, e.g. { allowed: ["jpg","png","gif"] }');
  const same = (a, b) => a === b || (['jpg', 'jpeg'].includes(a) && ['jpg', 'jpeg'].includes(b));
  const rejected = (rules.rejected || DEFAULT_REJECT).map((e) => String(e).toLowerCase().replace(/^\./, '')).filter((e) => !allowed.some((a) => same(a, e)));
  const prefix = rules.prefix || 'upload';
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  const cache = {};
  const make = async (ext) => {
    if (cache[ext] !== undefined) return cache[ext];
    if (rules.samples && rules.samples[ext]) cache[ext] = fs.readFileSync(rules.samples[ext]);
    else cache[ext] = await build(ext, renderPage);
    return cache[ext];
  };
  const write = (name, buf, ext, expect, reason) => {
    const p = path.join(dir, name); fs.writeFileSync(p, buf);
    out.push({ name, path: p, ext, mime: MIME[ext] || 'application/octet-stream', bytes: buf.length, expect, reason });
  };
  const tooBig = (b) => rules.maxBytes && b.length > rules.maxBytes;
  for (const ext of allowed) {
    const buf = await make(ext);
    if (!buf) { out.push({ name: `${prefix}_vltest.${ext}`, ext, expect: 'accept', reason: `allowed format — cannot be generated, give a sample (samples.${ext})`, missing: true }); continue; }
    if (tooBig(buf)) { out.push({ name: `${prefix}_vltest.${ext}`, ext, expect: 'accept', reason: `generated file is larger than maxBytes — give a smaller sample`, missing: true }); continue; }
    write(`${prefix}_vltest.${ext}`, buf, ext, 'accept', 'allowed format');
  }
  for (const ext of rejected) {
    const buf = await make(ext);
    if (buf) write(`${prefix}_vltest_not_allowed.${ext}`, buf, ext, 'reject', 'format not allowed');
  }
  if (rules.edgeCases !== false) {
    const base = allowed.find((e) => ['png', 'jpg', 'jpeg', 'gif'].includes(e)) || allowed.find((e) => cache[e]);
    const b = base && cache[base];
    if (b) {
      write(`${prefix.toUpperCase()}_VLTEST_UPPER.${base.toUpperCase()}`, b, base, 'accept', 'allowed format, upper-case extension');
      write(`アップロード_VL_Test_画像.${base}`, b, base, 'accept', 'allowed format, Japanese / Unicode file name');
      write(`${prefix}_vltest_double.${base}.php`, Buffer.from("<?php echo 'VL Test'; ?>\n"), 'php', 'reject', 'double extension (.php at the end)');
      write(`${prefix}_vltest_fake_content.${base}`, Buffer.from('This is a text file renamed to an image VL Test\n'), base, 'reject', `fake ${base}: text content with an allowed extension`);
      write(`${prefix}_vltest_empty.${base}`, Buffer.alloc(0), base, 'reject', 'empty file (0 bytes)');
      if (rules.maxBytes) {
        const exact = padTo(b, base, rules.maxBytes);
        if (exact) write(`${prefix}_vltest_exact_max.${base}`, exact, base, 'accept', `exactly the size limit (${rules.maxBytes} bytes)`);
        const over = padTo(b, base, rules.maxBytes + 1);
        if (over) write(`${prefix}_vltest_over_max.${base}`, over, base, 'reject', `1 byte over the size limit (${rules.maxBytes + 1} bytes)`);
      }
      if (rules.minBytes && rules.minBytes > 1) {
        const under = b.length < rules.minBytes ? b : null;
        if (under) write(`${prefix}_vltest_under_min.${base}`, under, base, 'reject', `below the minimum size (${rules.minBytes} bytes)`);
      }
    }
  }
  return out;
}

module.exports = { generateUploadFiles, padTo, MIME, builders: { gif, bmp, pdf, zip, docx, xlsx, svg } };
