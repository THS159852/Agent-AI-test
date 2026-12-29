'use strict';
/**
 * Change tracker from DOCUMENTS — for projects whose code repo is not on the QA machine (no access / no clone), and
 * next to the repo when there is one. Any file type is read; nothing is skipped silently:
 *
 *   text      .md .markdown .txt .csv .tsv .json .yaml .yml .xml .html .htm .rtf .log .ini .sql .feature …
 *   Office    .docx (paragraphs + tables) · .xlsx/.xlsm (every sheet → table) · .pptx (every slide) · .ods/.odt/.odp
 *   PDF       pdftotext when installed, else the text streams of the PDF; marked "AI reads the PDF" when little text
 *   others    images, .doc/.xls (old binary), drawings … → recorded by content hash, marked "AI reads the file"
 *             (Claude opens images / PDFs itself with the Read tool)
 *   Backlog   issues / documents / wiki pages that Claude fetched (read-only MCP, with the user's OK) and saved as
 *             Markdown by tracker-backlog-save.js into <test root>/_tracker_sources/backlog/ — scanned like any doc
 *
 *   change-log tables (rows starting with an ID like CHG-506, CR-12, REQ-3 …, ≥ 3 rows) → one record per NEW or
 *   CHANGED row; every other document → one record per added / changed / removed file, with the text diff (hover).
 *
 * First scan of a phase (no earlier copy): change-log rows dated on/after the phase's first run, and documents
 * modified on/after it ("review the whole document" — no earlier copy to diff). Later scans diff against the copy
 * kept in update_phase_N/_tracker/docs_snapshot/ (extracted text, never the original binaries).
 * Scope (FE / BE / AWS) comes from the text: screens → FE, APIs / tables / DB → BE, infra → AWS.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const C = require('./testcase-converters');

const PLAIN = /\.(md|markdown|mdx|txt|text|csv|tsv|json|jsonc|ya?ml|xml|rtf|log|ini|cfg|conf|toml|sql|feature|gherkin|adoc|asciidoc|rst|tex|properties|puml|mmd|drawio|svg|ipynb)$/i;
const SKIP_DIR = /^(\.git|node_modules|_old|_tracker|_change_tracker_site|_check|result_runtest_.*|evidences|\.playwright-mcp|__pycache__)$/;
const SKIP_FILE = /^(~\$|\.~lock|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
const ROW_ID = /^\|\s*\**([A-Z][A-Z0-9]{1,9}-\d{1,5})\**\s*\|/;
const MAX_FILE = 64 * 1024 * 1024;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const xmlText = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCharCode(d)).replace(/&amp;/g, '&');

// ---------------------------------------------------------------- reading any file as text
function xlsxText(buf) {
  const z = C.unzip(buf);
  const shared = z['xl/sharedStrings.xml'] ? (z['xl/sharedStrings.xml']().toString('utf8').match(/<si>[\s\S]*?<\/si>/g) || []).map((si) => (si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(xmlText).join('')) : [];
  const wb = z['xl/workbook.xml'] ? z['xl/workbook.xml']().toString('utf8') : '';
  const names = (wb.match(/<sheet [^>]*>/g) || []).map((s) => xmlText((s.match(/name="([^"]*)"/) || [])[1] || ''));
  const out = [];
  const sheets = Object.keys(z).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  sheets.forEach((k, i) => {
    const xml = z[k]().toString('utf8'); const rows = [];
    for (const r of xml.match(/<row[ >][\s\S]*?<\/row>/g) || []) {
      const cells = [];
      for (const c of r.match(/<c [^>]*\/>|<c [^>]*>[\s\S]*?<\/c>/g) || []) {
        const ref = (c.match(/r="([A-Z]+)\d+"/) || [])[1] || ''; let col = 0; for (const ch of ref) col = col * 26 + ch.charCodeAt(0) - 64;
        const t = (c.match(/ t="([^"]+)"/) || [])[1]; const v = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        const val = t === 's' ? shared[Number(v)] || '' : t === 'inlineStr' ? (c.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(xmlText).join('') : v !== undefined ? xmlText(v) : '';
        cells[(col || cells.length + 1) - 1] = val;
      }
      if (cells.some((x) => String(x || '').trim())) rows.push(Array.from(cells, (x) => x || ''));
    }
    out.push(`## Sheet: ${names[i] || k}`, '', C.tableMd(rows), '');
  });
  return out.join('\n');
}
function pptxText(buf) {
  const z = C.unzip(buf);
  return Object.keys(z).filter((k) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(k))
    .sort((a, b) => (a.includes('notes') - b.includes('notes')) || Number(a.match(/(\d+)\.xml/)[1]) - Number(b.match(/(\d+)\.xml/)[1]))
    .map((k) => `## ${k.includes('notes') ? 'Notes' : 'Slide'} ${k.match(/(\d+)\.xml/)[1]}\n${(z[k]().toString('utf8').match(/<a:p>[\s\S]*?<\/a:p>/g) || []).map((p) => (p.match(/<a:t>[\s\S]*?<\/a:t>/g) || []).map(xmlText).join('')).filter(Boolean).join('\n')}`).join('\n\n');
}
function odfText(buf) {
  const z = C.unzip(buf); const xml = z['content.xml'] ? z['content.xml']().toString('utf8') : '';
  return xml.replace(/<text:(h|p)[^>]*>/g, '\n').replace(/<table:table-cell[^>]*>/g, ' | ').replace(/<text:line-break\/>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
}
function pdfText(file, buf) {
  try { return execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (_) { /* fallback */ }
  const zlib = require('zlib'); const parts = []; const s = buf.toString('latin1'); const re = /stream\r?\n([\s\S]*?)endstream/g; let m;
  while ((m = re.exec(s))) {
    let data = Buffer.from(m[1], 'latin1'); try { data = zlib.inflateSync(data); } catch (_) { /* not deflated */ }
    const t = data.toString('latin1'); const txt = [];
    for (const x of t.match(/\((?:\\.|[^\\)])*\)\s*Tj|\[(?:[^\]])*\]\s*TJ/g) || []) txt.push((x.match(/\((?:\\.|[^\\)])*\)/g) || []).map((y) => y.slice(1, -1).replace(/\\([()\\])/g, '$1')).join(''));
    if (txt.length) parts.push(txt.join(' '));
  }
  return parts.join('\n');
}
/** { text, kind, needsAiRead, hash } — text is null when nothing readable could be taken out. */
function docText(file) {
  const buf = fs.readFileSync(file); const hash = sha(buf); const ext = path.extname(file).toLowerCase();
  const res = (text, kind, needsAiRead = false) => ({ text, kind, needsAiRead, hash });
  try {
    if (PLAIN.test(file) || (!ext && !buf.subarray(0, 4096).includes(0))) {
      let t = buf.toString('utf8'); if (ext === '.rtf') t = t.replace(/\\par[d]?/g, '\n').replace(/\{\\\*[^}]*\}|\\[a-z]+-?\d* ?|[{}]/g, '');
      return res(t, 'text');
    }
    if (ext === '.html' || ext === '.htm') return res(C.htmlToMarkdown(buf.toString('utf8')), 'html');
    if (ext === '.docx' || ext === '.docm' || ext === '.dotx') return res(C.docxToMarkdown(file), 'Word');
    if (ext === '.xlsx' || ext === '.xlsm' || ext === '.xltx') return res(xlsxText(buf), 'Excel');
    if (ext === '.pptx' || ext === '.pptm') return res(pptxText(buf), 'PowerPoint');
    if (ext === '.ods') return res(C.odsSheets(file).map((s) => `## Sheet: ${s.name}\n\n${C.tableMd(s.rows.map((r) => r.cells))}`).join('\n\n'), 'ODF');
    if (ext === '.odt' || ext === '.odp') return res(odfText(buf), 'ODF');
    if (ext === '.pdf') { const t = pdfText(file, buf); return res(t, 'PDF', t.replace(/\s/g, '').length < 200); }
  } catch (e) { return res(null, `${ext || 'file'} (could not be read: ${e.message})`, true); }
  const kind = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic)$/i.test(file) ? 'image' : (ext.slice(1) || 'binary');
  return res(null, kind, true);
}

// ---------------------------------------------------------------- files, change logs, scope, diff
function walk(target, out = []) {
  if (!fs.existsSync(target)) return out;
  const st = fs.statSync(target);
  const visit = (dir, base) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_FILE.test(e.name)) continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIR.test(e.name) && !e.name.startsWith('.')) visit(f, base); } else { try { if (fs.statSync(f).size <= MAX_FILE) out.push({ abs: f, rel: path.relative(base, f).split(path.sep).join('/') }); } catch (_) { /* gone */ } }
    }
  };
  if (st.isFile()) out.push({ abs: target, rel: path.basename(target) }); else visit(target, target);
  return out;
}
const labelOf = (target) => path.basename(fs.existsSync(target) && fs.statSync(target).isFile() ? path.dirname(target) : target);

function changeLogRows(text) {
  const lines = String(text || '').split(/\r?\n/); const rows = []; let header = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\|.*\|\s*$/.test(l) && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) { header = l.split('|').slice(1, -1).map((x) => x.trim()); i++; continue; }
    if (!/^\|/.test(l)) { header = null; continue; }
    const m = ROW_ID.exec(l);
    if (m && header) {
      const vals = l.split('|').slice(1, -1).map((x) => x.trim());
      const cells = {}; header.forEach((h, k) => { cells[h || `col${k + 1}`] = vals[k] || ''; });
      rows.push({ id: m[1], cells, text: header.map((h, k) => `${h}: ${vals[k] || ''}`).join('\n'), hash: sha(l) });
    }
  }
  return rows;
}

/**
 * Customer Q&A workbook (bilingual EN Question / Answer + JA 質問 / 回答): one row per question, keyed by sheet + No.
 * Works on the text of xlsx / ods / csv / md (markdown tables); the header row is the first row with a question column
 * (title rows above it are skipped). Returns [{ key, id, sheet, question, answer, status, open, hash, text }].
 */
const QA_FILE = /q\s*&\s*a|q\s*and\s*a|(^|[^a-z])qa([\s_-]*(list|sheet|table|log)|[\s_.-]|$)|qna|質問|問合せ|問い合わせ|課題管理|question/i;
const isQaFile = (rel) => QA_FILE.test(path.basename(rel)) && /\.(xlsx|xlsm|ods|csv|tsv|md|txt)$/i.test(rel);
function qaRows(text) {
  const out = []; let sheet = ''; let block = [];
  const cellsOf = (l) => l.split('|').slice(1, -1).map((x) => x.replace(/<br>/g, '\n').trim());
  const flush = () => {
    const rows = block; block = [];
    const h = rows.findIndex((r) => r.some((c) => /^(question|質問|questions?\s*\(en\)|câu hỏi|q)$|question|質問内容|質問/i.test(c) && c.length < 40));
    if (h < 0) return;
    const hdr = rows[h].map((c) => c.replace(/\s+/g, ' '));
    const col = (re, not) => hdr.findIndex((c) => re.test(c) && !(not && not.test(c)));
    const iId = col(/^(no\.?|#|id|ref(\.| id)?|番号|q ?no\.?|管理番号|qa ?no\.?)$/i);
    const qCols = hdr.map((c, k) => (/question|質問|câu hỏi/i.test(c) && !/date|日|by|者|status|no\b/i.test(c) ? k : -1)).filter((k) => k >= 0);
    const aCols = hdr.map((c, k) => (/answer|回答|trả lời|reply|response/i.test(c) && !/date|日|by|者|status/i.test(c) ? k : -1)).filter((k) => k >= 0);
    const iSt = col(/status|ステータス|状態|状況|trạng thái|対応/i);
    for (const r of rows.slice(h + 1)) {
      const q = qCols.map((k) => r[k] || '').filter(Boolean).join(' / ');
      if (!q) continue;
      const id = (iId >= 0 ? r[iId] : r[0]) || String(out.length + 1);
      const answer = aCols.map((k) => r[k] || '').filter(Boolean).join(' / ');
      const status = iSt >= 0 ? r[iSt] || '' : '';
      const closed = /closed|done|answered|resolved|complete|完了|回答済|解決|クローズ|対応済|đã trả lời|đóng/i.test(status);
      const open = !closed && (!answer || /open|pending|waiting|未回答|未対応|確認中|対応中|保留|chờ/i.test(status));
      const textRow = hdr.map((c, k) => (r[k] ? `${c}: ${r[k]}` : '')).filter(Boolean).join('\n');
      out.push({ key: `${sheet}#${id}`, id, sheet, question: q, answer, status, open, hash: sha(`${q}|${answer}|${status}`), text: textRow });
    }
  };
  for (const l of String(text || '').split(/\r?\n/)) {
    const m = /^##\s*Sheet:\s*(.*)$/.exec(l);
    if (m) { flush(); sheet = m[1].trim(); continue; }
    if (/^\|.*\|\s*$/.test(l)) { if (!/^\|[\s:|-]+\|\s*$/.test(l)) block.push(cellsOf(l)); continue; }
    if (block.length) flush();
  }
  flush();
  return out;
}

function parseDate(s, now = new Date()) {
  const t = String(s || '').trim();
  let m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(t); if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(t); if (m) return +m[1] > 12 ? new Date(+m[3], +m[2] - 1, +m[1]) : new Date(+m[3], +m[1] - 1, +m[2]);
  m = /^(\d{1,2})\/(\d{1,2})\b/.exec(t);
  if (m) { let d = new Date(now.getFullYear(), +m[1] - 1, +m[2]); if (d - now > 7 * 864e5) d = new Date(now.getFullYear() - 1, +m[1] - 1, +m[2]); return d; }
  return null;
}
const dateCell = (cells) => { for (const [k, v] of Object.entries(cells)) if (/date|ngày|日付|日|day|updated/i.test(k) && parseDate(v)) return parseDate(v); return null; };

function docScope(text) {
  const s = new Set(); const t = String(text || '');
  if (/\bSCR[-_ ]?\d{2,4}\b|\bscreen|màn hình|画面|\bUI\b|\bUX\b|layout|wireframe|mockup|button|placeholder|modal|dialog|tooltip|toast/i.test(t)) s.add('FE');
  if (/\bAPI[-_ ]?\d{1,4}\b|\bTBL[-_ ]?\d+|table def|\bDB\b|database|endpoint|\bbatch\b|migration|bảng|テーブル|response|request|status code|webhook|auth0|salesforce/i.test(t)) s.add('BE');
  if (/\binfra|\bAWS\b|\bECS\b|\bRDS\b|Aurora|CloudFront|CloudWatch|\bS3\b|\bIAM\b|\bVPC\b|terraform|\bCDK\b|\bALB\b|lambda/i.test(t)) s.add('AWS');
  return ['FE', 'BE', 'AWS'].filter((x) => s.has(x));
}

function textDiff(oldText, newText, dir) {
  const a = path.join(dir, '.a.txt'); const b = path.join(dir, '.b.txt');
  fs.writeFileSync(a, oldText); fs.writeFileSync(b, newText);
  try { execFileSync('git', ['diff', '--no-index', '--unified=3', '--no-color', a, b], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); return ''; } catch (e) {
    if (e.status === 1 && e.stdout) { const l = e.stdout.split(/\r?\n/); const s = l.findIndex((x) => x.startsWith('@@')); return s >= 0 ? l.slice(s).join('\n') : ''; }
  } finally { try { fs.unlinkSync(a); fs.unlinkSync(b); } catch (_) { /* gone */ } }
  // no git on the machine: removed lines then added lines
  const A = oldText.split(/\r?\n/); const B = newText.split(/\r?\n/); const sa = new Set(A); const sb = new Set(B);
  return [...A.filter((x) => !sb.has(x)).map((x) => `-${x}`), ...B.filter((x) => !sa.has(x)).map((x) => `+${x}`)].join('\n');
}
const snippetOf = (lines, max = 160) => lines.slice(0, max).join('\n') + (lines.length > max ? `\n… (${lines.length - max} more lines — open the document)` : '');

/**
 * Scan doc folders / files against the snapshot. Returns { records, first, seen, unread } — records follow the tracker
 * change shape (no id): source 'docs', docKey, time, subject, labels, files[{file, area:'Docs', snippet,…}], docScope,
 * needsAiRead (Claude must open the original), wholeDoc (no earlier copy — review all of it), path (original file).
 */
function scanDocs({ folders, snapDir, seen = {}, since = null, mask = (x) => x, stamp }) {
  const idxFile = path.join(snapDir, '.index.json');
  const first = !fs.existsSync(idxFile);
  fs.mkdirSync(snapDir, { recursive: true });
  let index = {}; try { index = JSON.parse(fs.readFileSync(idxFile, 'utf8')); } catch (_) { index = {}; }
  const records = []; const nowSeen = { ...seen }; const current = new Set(); const unread = [];
  const labels = folders.map((x) => labelOf(path.resolve(x)));
  for (const folder of folders) {
    const target = path.resolve(folder); const label = labelOf(target);
    for (const f of walk(target)) {
      const key = `${label}/${f.rel}`; current.add(key);
      const st = fs.statSync(f.abs);
      const prev = index[key];
      if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) continue;   // unchanged
      const d = docText(f.abs);
      if (prev && prev.hash === d.hash) { index[key] = { ...prev, size: st.size, mtimeMs: st.mtimeMs }; continue; }
      const isNewFile = !prev && !first;
      const snap = path.join(snapDir, `${key}.txt`);
      const oldText = fs.existsSync(snap) ? fs.readFileSync(snap, 'utf8') : null;
      const text = d.text === null ? null : mask(d.text);
      const qa = text && isQaFile(f.rel) ? qaRows(text) : [];
      const rows = text && !qa.length ? changeLogRows(text) : [];
      const base = { source: 'docs', path: f.abs, kind: d.kind, needsAiRead: d.needsAiRead };
      if (qa.length) {
        // customer Q&A: new questions, new / changed answers, status changes (first scan: remembered, open ones listed)
        let known = nowSeen[key];
        if (!known && oldText) {   // first time read as Q&A but an earlier copy exists: compare with that copy, not "all new"
          const old = qaRows(oldText); known = Object.fromEntries(old.map((q) => [q.key, q.hash]));
          nowSeen[`${key}::rows`] = Object.fromEntries(old.map((q) => [q.key, { answer: q.answer, status: q.status }]));
        }
        known = known || {};
        for (const q of qa) {
          const was = known[q.key]; known[q.key] = q.hash;
          if (first || was === q.hash) continue;
          const wasRow = (nowSeen[`${key}::rows`] || {})[q.key] || {};
          const what = !was ? 'new question' : (!wasRow.answer && q.answer) ? 'answered' : (wasRow.answer !== q.answer) ? 'answer changed' : (wasRow.status !== q.status) ? `status ${wasRow.status || '-'} → ${q.status || '-'}` : 'question changed';
          const cut = (x, n) => (String(x).length > n ? `${String(x).slice(0, n)}…` : String(x));
          records.push({
            ...base, docKey: `${key}#${q.key}`, time: stamp(st.mtime), qa: true, qaOpen: q.open,
            subject: `Q&A ${q.id} (${what}): ${cut(q.question, 140)}${q.answer ? ` → ${cut(q.answer, 160)}` : ' → (no answer yet)'}`,
            labels: ['Q&A', `doc ${path.basename(f.rel)}`], docScope: docScope(q.text), body: q.text,
            files: [{ file: `${key} › ${q.sheet ? q.sheet + ' › ' : ''}${q.id}`, area: 'Docs', test: false, added: 1, deleted: was ? 1 : 0, functions: [], snippet: `${was ? `(${what})\n` : ''}+ ${q.text.split('\n').join('\n+ ')}` }],
          });
        }
        nowSeen[key] = known;
        nowSeen[`${key}::rows`] = Object.fromEntries(qa.map((q) => [q.key, { answer: q.answer, status: q.status }]));
      } else if (rows.length >= 3) {
        const known = nowSeen[key] || {};   // id → row hash
        for (const r of rows) {
          const was = known[r.id];
          if (was === r.hash) continue;
          known[r.id] = r.hash;
          const dt = dateCell(r.cells);
          // a date without a time on the day of the first run may be before or after it → counted (never missed)
          const sinceDay = since ? new Date(since.getFullYear(), since.getMonth(), since.getDate()) : null;
          if (first && !(sinceDay && dt && dt >= sinceDay)) continue;
          const what = Object.entries(r.cells).find(([k]) => /decision|quyết định|nội dung|内容|content|summary|description|change|detail/i.test(k));
          const where = Object.entries(r.cells).find(([k]) => /screen|màn hình|ảnh hưởng|影響|affect|impact|scope|FR|module|画面/i.test(k));
          records.push({
            ...base, docKey: `${key}#${r.id}`, time: stamp(dt && !was && dt.toDateString() !== st.mtime.toDateString() ? new Date(Math.min(+dt + 12 * 3600e3, Date.now())) : st.mtime), dateOnly: !!(dt && !was && dt.toDateString() !== st.mtime.toDateString()),
            subject: (() => { const x = String(what ? what[1] : r.text.split('\n')[1] || '').replace(/\*\*/g, ''); return `${was ? 'Changed ' : ''}${r.id}: ${x.length > 240 ? `${x.slice(0, 240)}…` : x}`; })(),
            labels: [`spec ${r.id}`, `doc ${path.basename(f.rel)}`],
            docScope: docScope(r.text), body: r.text,
            files: [{ file: `${key} › ${r.id}`, area: 'Docs', test: false, added: 1, deleted: was ? 1 : 0, functions: where ? [String(where[1]).slice(0, 100)] : [], snippet: `${was ? '(row changed)\n' : ''}+ ${r.text.split('\n').join('\n+ ')}` }],
          });
        }
        nowSeen[key] = known;
      } else if (first ? (since && st.mtime >= since) : true) {
        let lines; let subject;
        if (text === null) { lines = [`(${d.kind} — no text could be taken out; Claude opens the original file to read it)`, `file: ${f.abs}`]; subject = `${isNewFile ? 'New' : 'Changed'} ${d.kind}: ${f.rel}`; }
        else if (oldText === null) { lines = text.split(/\r?\n/).map((x) => `+${x}`); subject = `${first ? 'Updated after the phase was tested (no earlier copy — review the whole document)' : 'New document'}: ${f.rel}`; }
        else { lines = textDiff(oldText, text, snapDir).split(/\r?\n/); subject = `Document updated: ${f.rel}`; }
        const diffText = lines.filter((x) => /^[+-]/.test(x)).join('\n');
        if (d.needsAiRead) unread.push(f.abs);
        records.push({
          ...base, docKey: key, time: stamp(st.mtime), subject,
          labels: [`doc ${path.basename(f.rel)}`, ...(d.kind !== 'text' ? [d.kind] : [])],
          docScope: docScope(diffText || f.rel), wholeDoc: oldText === null, body: diffText.slice(0, 6000),
          files: [{ file: key, area: 'Docs', test: false, added: lines.filter((x) => /^\+/.test(x)).length, deleted: lines.filter((x) => /^-/.test(x)).length, functions: [], snippet: snippetOf(lines) }],
        });
      }
      if (text !== null) { fs.mkdirSync(path.dirname(snap), { recursive: true }); fs.writeFileSync(snap, text); }
      index[key] = { size: st.size, mtimeMs: st.mtimeMs, hash: d.hash, kind: d.kind };
    }
  }
  if (!first) {
    for (const key of Object.keys(index)) {
      if (current.has(key) || !labels.some((l) => key.startsWith(`${l}/`))) continue;
      records.push({ source: 'docs', docKey: key, time: stamp(), subject: `Document removed: ${key}`, labels: [`doc ${path.basename(key)}`], docScope: docScope(key), files: [{ file: key, area: 'Docs', test: false, added: 0, deleted: 1, functions: [], snippet: '(the document was removed)' }] });
      delete index[key]; try { fs.unlinkSync(path.join(snapDir, `${key}.txt`)); } catch (_) { /* none */ }
    }
  }
  fs.writeFileSync(idxFile, JSON.stringify(index));
  const qaFiles = [];
  for (const key of Object.keys(index)) {
    if (!isQaFile(key)) continue;
    let t = ''; try { t = fs.readFileSync(path.join(snapDir, `${key}.txt`), 'utf8'); } catch (_) { continue; }
    const rowsQ = qaRows(t); if (!rowsQ.length) continue;
    qaFiles.push({ file: key, questions: rowsQ.length, answered: rowsQ.filter((q) => q.answer).length, open: rowsQ.filter((q) => q.open).map((q) => ({ id: q.id, sheet: q.sheet, question: q.question.slice(0, 300), status: q.status })) });
  }
  return { records, first, seen: nowSeen, unread, qa: qaFiles };
}

/** Doc folders next to the test root when none is set (documents, docs, spec(s), design, requirements …). */
function guessDocFolders(testRoot) {
  const up = path.dirname(path.resolve(testRoot));
  return fs.readdirSync(up, { withFileTypes: true }).filter((e) => e.isDirectory() && /^(documents?|docs?|specs?|specifications?|design|requirements?|tai[_-]?lieu|資料|仕様書?)$/i.test(e.name)).map((e) => path.join(up, e.name));
}

module.exports = { scanDocs, docText, changeLogRows, qaRows, isQaFile, parseDate, docScope, guessDocFolders };
