'use strict';
/**
 * Text conversion (docx / xlsx / pptx / svg / md / html / txt / csv / json) and a line diff, with no npm package.
 * PDF / images / old .doc / .xls → null (the AI reads them with the Read tool).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ------------------------------------------------------------------ zip / office text
function unzip(buf) {
  const files = {}; let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < n; i++) {
    const m = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), fl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + fl).toString('utf8');
    const lfl = buf.readUInt16LE(lo + 26), lxl = buf.readUInt16LE(lo + 28);
    const data = buf.slice(lo + 30 + lfl + lxl, lo + 30 + lfl + lxl + cs);
    files[name] = m === 8 ? zlib.inflateRawSync(data) : data;
    p += 46 + fl + xl + cl;
  }
  return files;
}
const dec = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, d) => String.fromCodePoint(parseInt(d, 16))).replace(/&amp;/g, '&');

function docx(buf) {
  const x = unzip(buf)['word/document.xml'].toString('utf8');
  return dec(x.replace(/<w:tab\/>/g, '\t').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, ''));
}

/** xlsx → { sheetName: [[cell, …], …] } (cell text; empty cells kept as '' so columns line up). */
function xlsxRows(buf) {
  const z = unzip(buf); let ss = [];
  if (z['xl/sharedStrings.xml']) ss = [...z['xl/sharedStrings.xml'].toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => dec((m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
  const wb = z['xl/workbook.xml'].toString('utf8'); const rels = z['xl/_rels/workbook.xml.rels'].toString('utf8');
  const colNo = (ref) => { const l = (/^[A-Z]+/.exec(ref) || [''])[0]; let n = 0; for (const ch of l) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const out = {};
  for (const s of wb.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const t = (rels.match(new RegExp(`Id="${s[2]}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${s[2]}"`)) || [])[1];
    if (!t) continue;
    const f = z[`xl/${t.replace(/^\/?xl\//, '').replace(/^\//, '')}`]; if (!f) continue;
    const rows = [];
    for (const r of f.toString('utf8').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = c[1], b = c[2] || ''; let v = (b.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        if (/t="s"/.test(a) && v != null) v = ss[+v];
        else if (/t="inlineStr"/.test(a)) v = (b.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((x) => x.replace(/<[^>]+>/g, '')).join('');
        const ref = (/r="([A-Z]+)\d+"/.exec(a) || [])[1];
        const i = ref ? colNo(ref) : cells.length;
        while (cells.length < i) cells.push('');
        cells[i] = v == null ? '' : dec(String(v)).replace(/\r?\n/g, ' ');
      }
      if (cells.some((x) => x !== '')) rows.push(cells);
    }
    out[dec(s[1])] = rows;
  }
  return out;
}
function xlsx(buf) {
  let out = '';
  for (const [name, rows] of Object.entries(xlsxRows(buf))) {
    out += `\n## Sheet: ${name}\n`;
    for (const r of rows) out += r.filter((x) => x !== '').join(' | ') + '\n';
  }
  return out;
}
function pptx(buf) {
  const z = unzip(buf);
  const slides = Object.keys(z).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/\d+/.exec(a)[0]) - Number(/\d+/.exec(b)[0]));
  return slides.map((n, i) => `\n## Slide ${i + 1}\n` + z[n].toString('utf8').replace(/<\/a:p>/g, '\n').replace(/<a:t>([^<]*)<\/a:t>/g, (_, t) => t).replace(/<[^>]+>/g, '').split('\n').map((x) => dec(x).trim()).filter(Boolean).join('\n')).join('\n');
}
function svg(buf) { return [...buf.toString('utf8').matchAll(/<(text|tspan|title|desc)[^>]*>([^<]*)</g)].map((m) => dec(m[2]).trim()).filter(Boolean).join('\n'); }

/** Text of a file, or null when it cannot be taken out here (PDF, images, .doc / .xls …). */
function toText(file) {
  const ext = path.extname(file).toLowerCase(); const b = fs.readFileSync(file);
  if (ext === '.docx') return docx(b);
  if (ext === '.xlsx' || ext === '.xlsm') return xlsx(b);
  if (ext === '.pptx') return pptx(b);
  if (ext === '.svg') return svg(b);
  if (['.md', '.markdown', '.html', '.htm', '.rtf', '.txt', '.json', '.csv', '.tsv', '.yaml', '.yml', '.xml'].includes(ext)) return b.toString('utf8');
  return null;
}

// ------------------------------------------------------------------ line diff (Myers, prefix / suffix trimmed)
function diffLines(a, b) {
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length; while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const A = a.slice(s, ea), B = b.slice(s, eb), N = A.length, M = B.length, MAX = N + M;
  const ops = [];
  if (N * M > 4e8 || MAX > 60000) {   // too big: the middle is one replaced block
    A.forEach((_, i) => ops.push(['-', s + i, -1])); B.forEach((_, j) => ops.push(['+', -1, s + j]));
  } else {
    const V = new Int32Array(2 * MAX + 2), trace = []; let done = false;
    for (let d = 0; d <= MAX && !done; d++) {
      trace.push(V.slice());
      for (let k = -d; k <= d; k += 2) {
        let x = (k === -d || (k !== d && V[MAX + k - 1] < V[MAX + k + 1])) ? V[MAX + k + 1] : V[MAX + k - 1] + 1; let y = x - k;
        while (x < N && y < M && A[x] === B[y]) { x++; y++; }
        V[MAX + k] = x; if (x >= N && y >= M) { done = true; break; }
      }
    }
    let x = N, y = M; const rev = [];
    for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
      const v = trace[d], k = x - y;
      const pk = (k === -d || (k !== d && v[MAX + k - 1] < v[MAX + k + 1])) ? k + 1 : k - 1; const px = v[MAX + pk], py = px - pk;
      while (x > px && y > py) { rev.push(['=', s + x - 1, s + y - 1]); x--; y--; }
      if (d > 0) { if (x === px) rev.push(['+', -1, s + y - 1]); else rev.push(['-', s + x - 1, -1]); }
      x = px; y = py;
    }
    ops.push(...rev.reverse());
  }
  const hunks = []; let cur = null;
  for (const [t, i, j] of ops) {
    if (t === '=') { cur = null; continue; }
    if (!cur) { cur = { aStart: i >= 0 ? i : null, bStart: j >= 0 ? j : null, del: [], add: [] }; hunks.push(cur); }
    if (t === '-') { cur.del.push(a[i]); if (cur.aStart == null) cur.aStart = i; } else { cur.add.push(b[j]); if (cur.bStart == null) cur.bStart = j; }
  }
  return hunks;
}
const headingAt = (lines, idx, top) => { for (let i = Math.min(idx == null ? 0 : idx, lines.length - 1); i >= 0; i--) if (/^#{1,6} /.test(lines[i])) return lines[i].replace(/^#+ /, '').trim(); return top; };
const clip = (s, n = 700) => (s.length > n ? `${s.slice(0, n)} …` : s);
/** Long lines changed in place: only a window around the changed part. */
function focusPair(x, y, W = 160) {
  if (x.length <= 400 && y.length <= 400) return [x, y];
  let p = 0; while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let q = 0; while (q < x.length - p && q < y.length - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
  const cut = (t, a, b) => (a > 0 ? '… ' : '') + t.slice(a, b) + (b < t.length ? ' …' : '');
  const a0 = Math.max(0, p - W);
  return [cut(x, a0, Math.min(x.length, x.length - q + W)), cut(y, a0, Math.min(y.length, y.length - q + W))];
}
/** Hunks → Markdown "before → after" blocks. L = labels. */
function hunksMd(oldLines, newLines, hunks, L, maxHunks = 40) {
  let out = '';
  hunks.slice(0, maxHunks).forEach((h0, n) => {
    let h = h0;
    if (h.del.length === h.add.length) { const d = [], a = []; h.del.forEach((x, i) => { const [p1, p2] = focusPair(x, h.add[i]); d.push(p1); a.push(p2); }); h = { ...h, del: d, add: a }; }
    const where = h.bStart != null ? headingAt(newLines, h.bStart, L.top) : headingAt(oldLines, h.aStart, L.top);
    out += `\n**${L.change} ${n + 1}** – ${L.section}: _${where}_ (${L.oldLine} ${h.aStart != null ? h.aStart + 1 : '-'} / ${L.newLine} ${h.bStart != null ? h.bStart + 1 : '-'})\n\n`;
    out += `${L.before}:\n\`\`\`\n${h.del.length ? h.del.slice(0, 30).map((l) => clip(l)).join('\n') + (h.del.length > 30 ? `\n… (+${h.del.length - 30})` : '') : L.none}\n\`\`\`\n`;
    out += `${L.after}:\n\`\`\`\n${h.add.length ? h.add.slice(0, 30).map((l) => clip(l)).join('\n') + (h.add.length > 30 ? `\n… (+${h.add.length - 30})` : '') : L.removed}\n\`\`\`\n`;
  });
  if (hunks.length > maxHunks) out += `\n${L.more.replace('{n}', hunks.length - maxHunks)}\n`;
  return out;
}

module.exports = { unzip, toText, xlsxRows, diffLines, hunksMd, headingAt };
