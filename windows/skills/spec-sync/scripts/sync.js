#!/usr/bin/env node
'use strict';
/**
 * spec-sync helper. No network, no credentials: listing / downloading happens in the user's logged-in browser (Playwright
 * MCP) or through a connector; this script only compares, converts, diffs and writes the report.
 * Run from the project root (or pass --project <dir>). Project values come from .claude/spec-sync.json.
 *
 *   node sync.js init                                  create .claude/spec-sync.json from the template (never overwrites)
 *   node sync.js status                                last sync, pending run, sources
 *   node sync.js snippet [--source S]                  browser snippet that lists the source tree (tools with a snippet)
 *   node sync.js signal <messages.json>                chat messages → items the channel reported (cross-check only)
 *   node sync.js compare <tree.json> [--source S] [--baseline [--with-content]]
 *   node sync.js apply <download.json> [--source S] [--baseline]
 *   node sync.js qa [--source Q] [--baseline]          scan every Q&A sheet (always, even with no other change); --baseline: remember only
 *   node sync.js snapshot                              copy the QA docs before editing them
 *   node sync.js docdiff                               QA docs before → after into the report
 *   node sync.js impacts --tests <dir> [--scripts <dir>] [--terms a,b]   testcases / scripts that mention the changes
 *   node sync.js commit [--source S]                   save the new baseline, close the run
 *   node sync.js export [<report.md>] [--out <file.xlsx>]
 *
 * tree.json  = [{ type: 'file', id, path, date | version, ext? }, …]   (folders may be listed too; they are ignored)
 * download.json = { "<id>": { b64 } | { text } | { file: "<local path>" } | { err } }
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const T = require('./lib/text');

const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const val = (f) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined; };
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && ['--source', '--project', '--tests', '--scripts', '--terms', '--out'].includes(argv[i - 1])));
const cmd = positional[0]; const arg = positional[1];

const ROOT = path.resolve(val('--project') || process.cwd());
const CONFIG = path.join(ROOT, '.claude', 'spec-sync.json');
const TEMPLATE = path.join(__dirname, '..', 'templates', 'spec-sync.json');
const rd = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const wr = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const pad = (n) => String(n).padStart(2, '0');
const stampNow = () => { const d = new Date(); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };
const localTime = (iso) => { if (!iso) return '-'; const d = new Date(iso); return isNaN(d) ? String(iso) : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const toIso = (d) => { if (d == null || d === '') return ''; const x = new Date(typeof d === 'number' && d < 1e12 ? d * 1000 : d); return isNaN(x) ? String(d) : x.toISOString(); };

/** browser_evaluate with `filename` saves a JavaScript literal, not always strict JSON. */
function readLoose(file) {
  const t = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/^```\w*\s*|\s*```\s*$/g, '').trim();
  try { return JSON.parse(t); } catch (_) { return vm.runInNewContext(`(${t})`, {}, { timeout: 5000 }); }
}

// ------------------------------------------------------------------ config + state
const DEFAULTS = { state: '.spec-sync', reports: 'documents/updates', reportLanguage: 'en', sources: [],
  qaDocs: { dir: 'documents', include: '\\.md$', map: {} },
  idPatterns: ['\\b[A-Z]{2,5}-\\d+(?:-[A-Z]?\\d+)*\\b'] };
function loadConfig() {
  if (!fs.existsSync(CONFIG)) { console.error(`❌ ${rel(CONFIG)} not found → node ${rel(__filename)} init, then fill it (see GUIDE.md)`); process.exit(2); }
  const c = { ...DEFAULTS, ...rd(CONFIG) };
  c.qaDocs = { ...DEFAULTS.qaDocs, ...(c.qaDocs || {}) };
  if (/"<[^>"]+>/.test(JSON.stringify({ s: c.sources, i: c.idPatterns, q: c.qaDocs }))) console.log('⚠️  .claude/spec-sync.json still has <placeholders> — fill the real values of this project');
  return c;
}
let C; let S; let STATE;
function paths(source) {
  const st = path.join(ROOT, C.state);
  return { st, src: path.join(st, source || '_'), history: path.join(st, 'history'), reports: path.join(ROOT, C.reports) };
}
const loadState = () => (fs.existsSync(STATE) ? rd(STATE) : {});
const saveState = (s) => wr(STATE, JSON.stringify(s, null, 1));
const FILE_KINDS = new Set(['web-folder', 'wiki', 'git', 'folder']);
function pickSource(kinds = FILE_KINDS) {
  const name = val('--source');
  const list = C.sources.filter((s) => kinds.has(s.kind));
  const s = name ? C.sources.find((x) => x.name === name) : list[0];
  if (!s) { console.error(`❌ source ${name ? `"${name}" ` : ''}not found in ${rel(CONFIG)} (sources: ${C.sources.map((x) => x.name).join(', ') || 'none'})`); process.exit(2); }
  if (!s.name) s.name = s.kind;
  return s;
}
const skipExt = (src) => new Set((src.skip || ['.gsheet', '.py', '.DS_Store']).map((x) => x.replace(/^\./, '').toLowerCase()));
const extOf = (f) => String(f.ext || path.extname(f.path || '').slice(1)).toLowerCase();
/** skipped on BOTH sides (an older baseline may still list them — they must not look deleted) */
const isSkipped = (skip, f) => skip.has(extOf(f)) || skip.has(path.basename(f.path || '').toLowerCase().replace(/^\./, ''));
const dateOf = (f) => toIso(f.date != null ? f.date : f.updated != null ? f.updated : f.modified);

// ------------------------------------------------------------------ labels (report language)
const LBL = {
  en: { title: 'Spec update', source: 'Source', baseline: 'compared with the baseline of', s1: '1. Changed items', s2: '2. What changed in the source files (before → after)', s3: '3. Q&A sheet', s4: '4. QA documents changed (before → after)', s5: '5. Testcases / scripts that may be affected — NOT changed, ask the user',
    kind: 'Type', item: 'Item', oldDate: 'Old date', newDate: 'New date', ids: 'IDs', reported: 'Channel reported?', updated: 'Updated', added: 'Added', deleted: 'Deleted', moved: 'Moved / renamed', notText: '(no text: read it with the Read tool)', failed: 'Not downloaded / converted', none2: '(none)',
    change: 'Change', section: 'section', oldLine: 'old line', newLine: 'new line', before: 'Before', after: 'After', none: '(nothing — added)', removed: '(removed)', more: '… {n} more changes (see the full text file).', top: '(top of file)', firstLines: '(new file — first 30 lines)', hunks: 'change(s)',
    yes: 'yes', no: 'no', notCovered: 'no (not covered by the channel)', channel: 'Channel', channelLine: 'reported {n} item(s) ({from} – {to}); not found in the comparison: {miss}', channelNone: 'not read', docsFill: '_(filled by `docdiff` after the QA documents are updated)_', docsNone: 'No change in the QA documents.', doc: 'QA document', places: 'Changes', sections: 'Sections',
    qaFile: 'Q&A file', qaCount: '{rows} question(s), {open} without an answer', qaFirst: 'first scan: {rows} question(s), {open} without an answer — remembered', qaNew: 'New question', qaAnswered: 'Answered', qaAnswerChanged: 'Answer changed', qaStatus: 'Status changed', qaOpen: 'Still open (no answer)', qaNoChange: 'no change', impFile: 'File', impWhere: 'Sheet / line', impRow: 'Row (first cell)', impTerm: 'Mentions', impText: 'Text', impNone: 'Nothing found for: {terms}' },
  vi: { title: 'Cập nhật spec', source: 'Nguồn', baseline: 'so với baseline', s1: '1. Danh sách thay đổi', s2: '2. Nội dung thay đổi trong file nguồn (trước → sau)', s3: '3. File Q&A', s4: '4. Tài liệu QA đã cập nhật (trước → sau)', s5: '5. Testcase / script có thể bị ảnh hưởng — CHƯA sửa, hỏi user',
    kind: 'Loại', item: 'Mục', oldDate: 'Ngày cũ', newDate: 'Ngày mới', ids: 'ID liên quan', reported: 'Kênh chat báo?', updated: 'Cập nhật', added: 'Thêm mới', deleted: 'Đã xoá', moved: 'Di chuyển / đổi tên', notText: '(không lấy được text: đọc bằng Read)', failed: 'Không tải / chuyển được', none2: '(không có)',
    change: 'Thay đổi', section: 'mục', oldLine: 'dòng cũ', newLine: 'dòng mới', before: 'Trước', after: 'Sau', none: '(không có — thêm mới)', removed: '(đã xoá)', more: '… còn {n} chỗ thay đổi khác (xem file text đầy đủ).', top: '(đầu file)', firstLines: '(file mới — 30 dòng đầu)', hunks: 'chỗ thay đổi',
    yes: 'có', no: 'không', notCovered: 'không (kênh không theo dõi mục này)', channel: 'Kênh chat', channelLine: 'đã báo {n} mục ({from} – {to}); không thấy trong so sánh: {miss}', channelNone: 'không đọc', docsFill: '_(điền bởi bước `docdiff` sau khi cập nhật tài liệu QA)_', docsNone: 'Tài liệu QA không thay đổi.', doc: 'Tài liệu QA', places: 'Số chỗ đổi', sections: 'Mục bị đổi',
    qaFile: 'File Q&A', qaCount: '{rows} câu hỏi, {open} câu chưa trả lời', qaFirst: 'lần quét đầu: {rows} câu hỏi, {open} câu chưa có trả lời — đã ghi nhớ', qaNew: 'Câu hỏi mới', qaAnswered: 'Đã có trả lời', qaAnswerChanged: 'Trả lời thay đổi', qaStatus: 'Đổi status', qaOpen: 'Vẫn chưa trả lời', qaNoChange: 'không thay đổi', impFile: 'File', impWhere: 'Sheet / dòng', impRow: 'Dòng (ô đầu)', impTerm: 'Nhắc tới', impText: 'Nội dung', impNone: 'Không tìm thấy: {terms}' },
};
let L;

// ------------------------------------------------------------------ report (data → markdown)
function pending(create) {
  const s = loadState();
  if (!s.pending && create) { s.pending = { stamp: stampNow(), sources: [] }; saveState(s); }
  return s.pending ? s : null;
}
function reportData(st) { const f = path.join(paths().history, st.pending.stamp, 'report.json'); return fs.existsSync(f) ? rd(f) : { stamp: st.pending.stamp, sources: {}, qa: [], docs: null, impacts: null }; }
function saveReport(st, data) {
  wr(path.join(paths().history, st.pending.stamp, 'report.json'), JSON.stringify(data, null, 1));
  const file = path.join(paths().reports, `${st.pending.stamp}_spec_update.md`);
  const s = st.pending.stamp;
  let md = `# ${L.title} – ${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}\n\n`;
  md += `## ${L.s1}\n`;
  for (const [name, d] of Object.entries(data.sources)) {
    md += `\n**${L.source}: ${name}** (${d.where || ''}) — ${L.baseline} ${d.baselineDate || '-'}\n\n`;
    md += `| ${L.kind} | ${L.item} | ${L.oldDate} | ${L.newDate} | ${L.ids} | ${L.reported} |\n|---|---|---|---|---|---|\n`;
    md += (d.rows.length ? d.rows.map((r) => `| ${r.kind} | ${r.item} | ${r.old} | ${r.new} | ${r.ids || '-'} | ${r.reported || '-'} |`).join('\n') : `| - | ${L.none2} | | | | |`) + '\n';
    if (d.failed && d.failed.length) md += `\n**${L.failed}:** ${d.failed.join('; ')}\n`;
    md += `\n${L.channel}: ${d.channel || L.channelNone}\n`;
  }
  md += `\n## ${L.s2}\n`;
  const det = Object.values(data.sources).flatMap((d) => d.details || []);
  md += det.length ? det.join('\n') : `\n${L.none2}\n`;
  md += `\n## ${L.s3}\n\n${data.qa && data.qa.length ? data.qa.join('\n') : L.none2}\n`;
  md += `\n## ${L.s4}\n\n${data.docs == null ? L.docsFill : data.docs}\n`;
  md += `\n## ${L.s5}\n\n${data.impacts == null ? L.none2 : data.impacts}\n`;
  wr(file, md);
  st.pending.report = rel(file); saveState(st);
  return file;
}

// ------------------------------------------------------------------ chat signal
function channelCheck(src, items) {
  const f = path.join(paths().st, 'signal.json');
  if (!fs.existsSync(f)) return { text: '', mark: () => '' };
  const sig = rd(f); const its = sig.items || [];
  const norm = (p) => String(p || '').normalize('NFC').toLowerCase().replace(/\\/g, '/');
  const hit = (it) => its.find((x) => norm(it.path).endsWith(norm(x.path)) || norm(x.path).endsWith(norm(it.path)) || path.posix.basename(norm(it.path)) === path.posix.basename(norm(x.path)));
  const covered = (it) => !src.channelCovers || new RegExp(src.channelCovers, 'i').test(it.path || '');
  const mark = (it) => (hit(it) ? L.yes : covered(it) ? L.no : L.notCovered);
  const found = (x) => items.some((it) => { const h = hit(it); return h && norm(h.path) === norm(x.path); });
  const miss = [...new Map(its.filter((x) => !found(x)).map((x) => [norm(x.path), `${x.kind || ''} ${x.path}`.trim()])).values()];
  const text = L.channelLine.replace('{n}', its.length).replace('{from}', localTime(sig.from)).replace('{to}', localTime(sig.to)).replace('{miss}', miss.length ? miss.join('; ') : '-');
  return { text, mark, miss };
}

// ------------------------------------------------------------------ commands
function cmdInit() {
  if (fs.existsSync(CONFIG)) { console.log(`✋ ${rel(CONFIG)} already exists — not overwritten`); return; }
  wr(CONFIG, fs.readFileSync(TEMPLATE, 'utf8'));
  console.log(`✅ ${rel(CONFIG)} created from the template → fill this project's values (no secrets), then run the first baseline (GUIDE.md)`);
}

function cmdStatus() {
  const s = loadState();
  console.log(JSON.stringify({ config: rel(CONFIG), last_sync: s.last_sync || null, last_report: s.last_report || null, pending: s.pending || null,
    sources: C.sources.map((x) => ({ name: x.name, kind: x.kind, tool: x.tool, baseline: fs.existsSync(path.join(paths(x.name).src, 'manifest.json')) ? rd(path.join(paths(x.name).src, 'manifest.json')).taken : null })) }, null, 1));
}

function cmdSnippet() {
  const src = pickSource();
  const f = path.join(__dirname, 'browser', `${src.tool}-list.js`);
  if (!fs.existsSync(f)) { console.log(`No browser snippet for tool "${src.tool}". Build ${'tree.json'} with the tool's connector / MCP instead: [{ type: 'file', id, path, date, ext }] (GUIDE.md "Other tools").`); return; }
  const out = path.join(paths(src.name).src, 'list_snippet.js');
  wr(out, fs.readFileSync(f, 'utf8').replace(/__ROOT_ID__/g, JSON.stringify(String(src.rootId || ''))).replace(/__ROOT_NAME__/g, JSON.stringify(src.root || 'root')));
  console.log(JSON.stringify({ snippet: rel(out), saveTreeTo: rel(path.join(paths(src.name).src, 'tree_latest.json')) }));
}

function cmdSignal() {
  if (!arg) { console.error('usage: signal <messages.json>  (JSON array of { ts | time, user | bot, text })'); process.exit(2); }
  const chat = C.sources.find((x) => x.kind === 'chat') || {};
  let msgs = readLoose(path.resolve(arg)); if (!Array.isArray(msgs)) msgs = msgs.messages || [];
  const who = chat.botName ? new RegExp(chat.botName, 'i') : null;
  const ignore = new RegExp(chat.ignore || 'download(ed)? to local|\\bSYNC\\b', 'i');
  const KIND = [['ADD', /\b(add(ed)?|new|created?)\b|追加|新規/i], ['DELETE', /\b(delete[ds]?|removed?)\b|削除/i], ['MOVE', /\b(move[ds]?|renamed?)\b|移動|名前変更/i], ['UPDATE', /\b(update[ds]?|changed?|modified|edit(ed)?)\b|更新|変更/i]];
  const itemRe = new RegExp(chat.itemPattern || '([^\\s`*|<>"]+\\.[A-Za-z0-9]{2,5})(?=[\\s`*|>")]|$)', 'g');
  const seen = new Map(); let from = null; let to = null; let n = 0;
  for (const m of msgs) {
    const user = String(m.user || m.bot || m.username || m.author || '');
    if (who && !who.test(user) && !who.test(String(m.text || '').slice(0, 80))) continue;
    const t = toIso(m.ts != null ? Number(m.ts) : m.time || m.date);
    for (const line of String(m.text || '').split(/\r?\n/)) {
      if (ignore.test(line)) continue;
      const lineKind = (KIND.find(([, re]) => re.test(line)) || ['UPDATE'])[0];
      for (const x of line.matchAll(itemRe)) {
        // 'updated A, added B' → A = UPDATE, B = ADD: the keyword closest before the item wins
        const head = line.slice(0, x.index); let kind = lineKind; let at = -1;
        for (const [k, re] of KIND) { const g = new RegExp(re.source, 'gi'); let mm; while ((mm = g.exec(head))) if (mm.index > at) { at = mm.index; kind = k; } }
        const p = x[1].replace(/^\/+/, ''); const k = `${kind}|${p}`;
        if (!seen.has(k)) seen.set(k, { kind, path: p, time: t }); n++;
        if (t) { if (!from || t < from) from = t; if (!to || t > to) to = t; }
      }
    }
  }
  const items = [...seen.values()];
  wr(path.join(paths().st, 'signal.json'), JSON.stringify({ read_at: new Date().toISOString(), from, to, items }, null, 1));
  console.log(JSON.stringify({ reported: items.length, mentions: n, from, to }));
  items.forEach((x) => console.log(`${x.kind.padEnd(7)} ${x.path}`));
}

function cmdCompare() {
  const src = pickSource(); const P = paths(src.name);
  if (!arg) { console.error('usage: compare <tree.json> [--source S] [--baseline [--with-content]]'); process.exit(2); }
  const raw = readLoose(path.resolve(arg)); const tree = (Array.isArray(raw) ? raw : raw.items || []).filter((x) => (x.type || 'file') === 'file');
  const treeFile = path.join(P.src, 'tree_latest.json');
  if (path.resolve(arg) !== treeFile) wr(treeFile, JSON.stringify(tree, null, 1));
  const skip = skipExt(src);
  const files = tree.filter((f) => !isSkipped(skip, f));
  const manFile = path.join(P.src, 'manifest.json');
  if (flag('--baseline') || !fs.existsSync(manFile)) {
    // first run: the tree becomes the baseline; no diff. --with-content: download every file once so later diffs have a "before"
    wr(manFile, JSON.stringify({ taken: new Date().toISOString(), files: files.map((f) => ({ id: String(f.id), path: f.path, ext: extOf(f), date: dateOf(f) })) }, null, 1));
    const ids = files.map((f) => String(f.id));
    if (flag('--with-content')) writeDownloadSnippet(src, ids);
    console.log(JSON.stringify({ baseline: true, files: files.length, download_snippet: flag('--with-content') ? rel(path.join(P.src, 'download_snippet.js')) : null }));
    if (!flag('--baseline')) console.log('ℹ️  No baseline yet: this tree is now the baseline. Next run compares against it.');
    return;
  }
  const man = rd(manFile); man.files = man.files.filter((f) => !isSkipped(skip, f)); const old = new Map(man.files.map((f) => [String(f.id), f]));
  const added = [], updated = [], moved = [], seen = new Set();
  for (const f of files) {
    const id = String(f.id); seen.add(id); const o = old.get(id); const nd = dateOf(f);
    if (!o) added.push({ id, path: f.path, new: nd });
    else {
      if (nd && (!o.date || (Date.parse(nd) && Date.parse(o.date) ? Date.parse(nd) > Date.parse(o.date) : nd !== o.date))) updated.push({ id, path: f.path, old: o.date, new: nd });
      if (o.path !== f.path) moved.push({ id, from: o.path, to: f.path });
    }
  }
  const deleted = man.files.filter((f) => !seen.has(String(f.id))).map((f) => ({ id: String(f.id), path: f.path, old: f.date }));
  const ch = { checked_at: new Date().toISOString(), source: src.name, baseline: man.taken, added, updated, deleted, moved };
  wr(path.join(P.src, 'changes.json'), JSON.stringify(ch, null, 1));
  const total = added.length + updated.length + deleted.length + moved.length;
  const cc = channelCheck(src, [...added, ...updated, ...deleted, ...moved.map((m) => ({ path: m.to }))]);
  const dl = [...added, ...updated].map((x) => x.id);
  if (dl.length) writeDownloadSnippet(src, dl);
  const s = loadState(); (s.sources = s.sources || {})[src.name] = { last_check: ch.checked_at, result: { added: added.length, updated: updated.length, deleted: deleted.length, moved: moved.length } }; saveState(s);
  console.log(JSON.stringify({ source: src.name, baseline: man.taken, added: added.length, updated: updated.length, deleted: deleted.length, moved: moved.length, to_download: dl.length,
    download_snippet: dl.length ? rel(path.join(P.src, 'download_snippet.js')) : null }));
  const mk = (it) => (cc.text ? `  [${L.reported}: ${cc.mark(it)}]` : '');
  updated.forEach((x) => console.log(`UPDATED ${localTime(x.old)} -> ${localTime(x.new)} ${x.path}${mk(x)}`));
  added.forEach((x) => console.log(`ADDED   ${localTime(x.new)} ${x.path}${mk(x)}`));
  deleted.forEach((x) => console.log(`DELETED ${x.path}${mk(x)}`));
  moved.forEach((x) => console.log(`MOVED   ${x.from} -> ${x.to}`));
  if (cc.text && cc.miss.length) console.log(`⚠️  The channel reported items the comparison did not find (baseline already updated? outside the root? renamed?): ${cc.miss.join('; ')}`);
  if (!total) console.log(cc.text && cc.miss.length ? '⚠️  Comparison found NO change but the channel reported items → show them to the user and ask whether to check again.' : `✅ No changes since ${localTime(man.taken)}`);
}

function writeDownloadSnippet(src, ids) {
  const f = path.join(__dirname, 'browser', `${src.tool}-download.js`); const out = path.join(paths(src.name).src, 'download_snippet.js');
  if (!fs.existsSync(f)) { wr(path.join(paths(src.name).src, 'to_download.json'), JSON.stringify(ids, null, 1)); console.log(`ℹ️  No download snippet for "${src.tool}": fetch these ids with the connector → ${rel(path.join(paths(src.name).src, 'to_download.json'))}; write download.json as { id: { b64 } | { text } | { file } }`); return; }
  wr(out, fs.readFileSync(f, 'utf8').replace('__IDS__', JSON.stringify(ids)));
}

const idsIn = (text) => [...new Set((C.idPatterns || []).filter((p) => !/^<.*>$/.test(p)).flatMap((p) => String(text).match(new RegExp(p, 'g')) || []))];

function cmdApply() {
  const src = pickSource(); const P = paths(src.name);
  if (!arg) { console.error('usage: apply <download.json> [--source S] [--baseline]'); process.exit(2); }
  const dl = readLoose(path.resolve(arg));
  const rawDir = path.join(P.src, 'raw'); const txtDir = path.join(P.src, 'text');
  const put = (it, v) => {
    const rawP = path.join(rawDir, it.path);
    if (v.b64) wr(rawP, Buffer.from(v.b64, 'base64'));
    else if (v.file) wr(rawP, fs.readFileSync(path.resolve(ROOT, v.file)));
    else if (v.text != null) wr(rawP, String(v.text));
    let t = null; try { t = T.toText(rawP); } catch (e) { t = null; it.convErr = e.message; }
    if (t == null && v.text != null) t = String(v.text);
    return t;
  };
  if (flag('--baseline')) {   // first run with content: store the text, no report
    const man = rd(path.join(P.src, 'manifest.json')); let n = 0; const bad = [];
    for (const f of man.files) {
      const v = dl[f.id]; if (!v || v.err) { if (v) bad.push(`${f.path} (${v.err})`); continue; }
      const t = put(f, v); if (t != null) wr(path.join(txtDir, `${f.path}.txt`), t); n++;
    }
    console.log(JSON.stringify({ baseline_content: n, failed: bad.length })); bad.forEach((x) => console.log(`FAILED ${x}`));
    return;
  }
  const ch = rd(path.join(P.src, 'changes.json'));
  const st = pending(true); const data = reportData(st); const hist = path.join(P.history, st.pending.stamp, 'before', src.name);
  const rows = [], details = [], failed = [];
  const cc = channelCheck(src, [...ch.added, ...ch.updated, ...ch.deleted, ...ch.moved.map((m) => ({ path: m.to }))]);
  const items = [...ch.updated.map((x) => ({ ...x, kind: L.updated })), ...ch.added.map((x) => ({ ...x, kind: L.added }))];
  for (const it of items) {
    const v = dl[it.id];
    if (!v || v.err || (!v.b64 && v.text == null && !v.file)) { failed.push(`${it.path} (${v ? v.err || 'empty' : 'not downloaded'})`); continue; }
    const rawP = path.join(rawDir, it.path); const txtP = path.join(txtDir, `${it.path}.txt`);
    for (const [p, base, sub] of [[rawP, rawDir, 'raw'], [txtP, txtDir, 'text']]) if (fs.existsSync(p)) wr(path.join(hist, sub, path.relative(base, p)), fs.readFileSync(p));
    const oldTxt = fs.existsSync(txtP) ? fs.readFileSync(txtP, 'utf8') : '';
    const newTxt = put(it, v);
    const row = { kind: it.kind, item: it.path, old: localTime(it.old), new: localTime(it.new), reported: cc.text ? cc.mark(it) : '' };
    if (newTxt == null) { row.ids = L.notText; rows.push(row); continue; }
    wr(txtP, newTxt);
    const a = oldTxt.split(/\r?\n/), b = newTxt.split(/\r?\n/);
    const hunks = oldTxt ? T.diffLines(a, b) : [{ aStart: null, bStart: 0, del: [], add: b.slice(0, 30) }];
    row.ids = idsIn(hunks.map((h) => h.del.concat(h.add).join('\n')).join('\n')).slice(0, 25).join(', ');
    rows.push(row);
    details.push(`\n### ${src.name}: ${it.path}\n\n${hunks.length} ${L.hunks}.${oldTxt ? '' : ` ${L.firstLines}`}\n${T.hunksMd(a, b, hunks, L)}`);
  }
  for (const x of ch.deleted) rows.push({ kind: L.deleted, item: x.path, old: localTime(x.old), new: '-', reported: cc.text ? cc.mark(x) : '' });
  for (const x of ch.moved) rows.push({ kind: L.moved, item: `${x.from} → ${x.to}`, old: '-', new: '-', reported: '' });
  data.sources[src.name] = { where: src.url || src.root || src.tool || '', baselineDate: localTime(ch.baseline), rows, details, failed, channel: cc.text };
  if (!st.pending.sources.includes(src.name)) st.pending.sources.push(src.name);
  const file = saveReport(st, data);
  console.log(JSON.stringify({ report: rel(file), items: rows.length, failed: failed.length }));
}

// --- Q&A sheet: compare rows with the last scan (new question / answered / answer changed / status changed)
function qaRowsOf(q) {
  let file = q.file ? path.resolve(ROOT, q.file) : null;
  if (!file && q.in && q.path) {
    file = path.join(paths(q.in).src, 'raw', q.path);
    if (!fs.existsSync(file)) {   // same name in another Unicode form (NFC / NFD), as tools store Japanese names differently
      const want = q.path.normalize('NFC'); const base = path.join(paths(q.in).src, 'raw'); let found = null;
      const walk = (d) => { if (found || !fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (path.relative(base, p).split(path.sep).join('/').normalize('NFC') === want) { found = p; return; } } };
      walk(base); if (found) file = found;
    }
  }
  if (!file || !fs.existsSync(file)) return { err: `file not found (${q.file || `${q.in}:${q.path}`}) — download it first (it must be in the tree of "${q.in}")` };
  const book = T.xlsxRows(fs.readFileSync(file));
  const names = q.sheet ? Object.keys(book).filter((n) => n === q.sheet || new RegExp(q.sheet, 'i').test(n)) : Object.keys(book);
  const cols = q.columns || {};
  const asRe = (v, d) => (Array.isArray(v) ? v : v ? [v] : d).map((x) => new RegExp(`^\\s*${String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i'));
  const want = { id: asRe(cols.id, ['No', 'No.', '#', 'ID', '番号']), question: asRe(cols.question, ['Question', '質問', 'Câu hỏi']), answer: asRe(cols.answer, ['Answer', '回答', 'Trả lời']), status: asRe(cols.status, ['Status', 'ステータス', '状態']) };
  const rows = [];
  for (const n of names) {
    const sheet = book[n]; const hi = sheet.findIndex((r) => r.some((c) => want.question.some((re) => re.test(c))));
    if (hi < 0) continue;
    const h = sheet[hi]; const idx = (res) => h.map((c, i) => (res.some((re) => re.test(c)) ? i : -1)).filter((i) => i >= 0);
    const I = { id: idx(want.id)[0], q: idx(want.question), a: idx(want.answer), s: idx(want.status)[0] };
    for (const r of sheet.slice(hi + 1)) {
      const question = I.q.map((i) => r[i] || '').filter(Boolean).join(' / '); if (!question) continue;
      let id = `${names.length > 1 ? `${n}:` : ''}${(I.id != null && r[I.id]) || `${n}#${rows.length + 1}`}`;
      if (rows.some((x) => x.id === id)) { let k = 2; while (rows.some((x) => x.id === `${id}#${k}`)) k++; id = `${id}#${k}`; }   // the same No. used twice in the sheet
      rows.push({ id, question, answer: I.a.map((i) => r[i] || '').filter(Boolean).join(' / '), status: I.s != null ? r[I.s] || '' : '' });
    }
  }
  return { file, rows };
}
function cmdQa() {
  const list = C.sources.filter((x) => x.kind === 'qa-sheet' && (!val('--source') || x.name === val('--source')));
  if (!list.length) { console.log('No qa-sheet source in the project file — nothing to scan.'); return; }
  const onlyRemember = flag('--baseline');
  const st = onlyRemember ? null : pending(true); const data = st ? reportData(st) : { qa: [] }; data.qa = [];
  const cut = (s) => (s.length > 220 ? `${s.slice(0, 220)} …` : s);
  for (const q of list) {
    const name = q.name || 'qa'; const snapF = path.join(paths().st, 'qa', `${name}.json`);
    const r = qaRowsOf(q);
    if (r.err) { data.qa.push(`**${L.qaFile}: ${name}** — ${r.err}`); console.log(`⚠️  ${name}: ${r.err}`); continue; }
    const open = r.rows.filter((x) => !x.answer);
    const prev = fs.existsSync(snapF) ? rd(snapF) : null;
    const lines = [`**${L.qaFile}: ${name}** (${rel(r.file)}) — ${L.qaCount.replace('{rows}', r.rows.length).replace('{open}', open.length)}`];
    if (!prev) lines.push(`- ${L.qaFirst.replace('{rows}', r.rows.length).replace('{open}', open.length)}`);
    else {
      const old = new Map(prev.rows.map((x) => [x.id, x])); let n = 0;
      for (const x of r.rows) {
        const o = old.get(x.id);
        if (!o) { lines.push(`- ${L.qaNew} ${x.id}: ${cut(x.question)}${x.answer ? ` → ${cut(x.answer)}` : ''}`); n++; continue; }
        if (!o.answer && x.answer) { lines.push(`- ${L.qaAnswered} ${x.id}: ${cut(x.question)} → ${cut(x.answer)}`); n++; } else if (o.answer && x.answer !== o.answer) { lines.push(`- ${L.qaAnswerChanged} ${x.id}: ${cut(o.answer)} → ${cut(x.answer)}`); n++; }
        if ((o.status || '') !== (x.status || '')) { lines.push(`- ${L.qaStatus} ${x.id}: ${o.status || '-'} → ${x.status || '-'}`); n++; }
      }
      if (!n) lines.push(`- ${L.qaNoChange}`);
    }
    if (open.length) lines.push(`- ${L.qaOpen}: ${open.slice(0, 30).map((x) => x.id).join(', ')}${open.length > 30 ? ' …' : ''}`);
    wr(snapF, JSON.stringify({ scanned_at: new Date().toISOString(), file: rel(r.file), rows: r.rows }, null, 1));
    data.qa.push(lines.join('\n'));
    console.log(lines.join('\n'));
  }
  if (st) saveReport(st, data);
}

function qaDocFiles() {
  const dir = path.join(ROOT, C.qaDocs.dir); const inc = new RegExp(C.qaDocs.include || '\\.md$', 'i'); const out = [];
  const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/^(updates|_old|history|\.)/.test(e.name) && path.resolve(p) !== path.resolve(paths().reports)) walk(p); } else if (inc.test(e.name)) out.push(p); } };
  walk(dir); return out;
}
function cmdSnapshot() {
  const st = pending(true); const dst = path.join(paths().history, st.pending.stamp, 'docs_before'); let n = 0;
  for (const f of qaDocFiles()) { wr(path.join(dst, path.relative(path.join(ROOT, C.qaDocs.dir), f)), fs.readFileSync(f)); n++; }
  st.pending.snapshot = true; saveState(st);
  console.log(`snapshot ${n} file(s) -> ${rel(dst)}`);
}
function cmdDocdiff() {
  const st = pending(false); if (!st || !st.pending.snapshot) { console.error('❌ no snapshot in this run → node sync.js snapshot BEFORE editing the QA docs'); process.exit(1); }
  const base = path.join(ROOT, C.qaDocs.dir); const src = path.join(paths().history, st.pending.stamp, 'docs_before');
  let tab = `| ${L.doc} | ${L.places} | ${L.sections} |\n|---|---|---|\n`; let out = ''; let any = false;
  for (const f of qaDocFiles()) {
    const r = path.relative(base, f); const oldP = path.join(src, r);
    const a = fs.existsSync(oldP) ? fs.readFileSync(oldP, 'utf8').split(/\r?\n/) : []; const b = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    const h = T.diffLines(a, b); if (!h.length) continue; any = true;
    const secs = [...new Set(h.map((x) => (x.bStart != null ? T.headingAt(b, x.bStart, L.top) : T.headingAt(a, x.aStart, L.top))))];
    tab += `| ${rel(f)} | ${h.length} | ${secs.slice(0, 8).join('; ')}${secs.length > 8 ? ' …' : ''} |\n`;
    out += `\n### ${rel(f)}\n${T.hunksMd(a, b, h, L, 60)}`;
  }
  const data = reportData(st); data.docs = any ? tab + out : L.docsNone;
  const file = saveReport(st, data); console.log(`docdiff → ${rel(file)}`);
}

function cmdImpacts() {
  const st = pending(false); if (!st) { console.error('❌ no sync run in progress (compare / apply first)'); process.exit(1); }
  const data = reportData(st);
  const fromReport = idsIn(Object.values(data.sources).flatMap((d) => d.details || []).join('\n'));
  const terms = [...new Set([...fromReport, ...(val('--terms') ? val('--terms').split(',').map((x) => x.trim()).filter(Boolean) : [])])];
  const dirs = [val('--tests'), val('--scripts')].filter(Boolean).map((d) => path.resolve(ROOT, d));
  if (!dirs.length || !terms.length) { console.error(`usage: impacts --tests <dir> [--scripts <dir>] [--terms a,b]   (terms from the report: ${fromReport.length})`); process.exit(2); }
  const hits = [];
  const scan = (file) => {
    let text = null; try { text = T.toText(file); } catch (_) { return; }
    if (text == null && /\.(js|ts|mjs|cjs|py|feature|spec)$/i.test(file)) text = fs.readFileSync(file, 'utf8');
    if (text == null) return;
    let sheet = '';
    text.split(/\r?\n/).forEach((line, i) => {
      const sh = /^## (Sheet|Slide): (.*)$/.exec(line); if (sh) { sheet = sh[2]; return; }
      const found = terms.filter((t) => line.includes(t));
      if (found.length) hits.push({ file: rel(file), where: sheet ? `${sheet}` : `${i + 1}`, row: sheet ? line.split(' | ')[0] : '', term: found.join(', '), text: line.length > 160 ? `${line.slice(0, 160)} …` : line });
    });
  };
  const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/^(node_modules|\.git|_old|result_runtest_|evidences)/.test(e.name)) walk(p); } else if (!/^~\$/.test(e.name) && /\.(xlsx|xlsm|csv|tsv|md|txt|docx|json|js|ts|mjs|cjs|py|feature)$/i.test(e.name)) scan(p); } };
  dirs.forEach(walk);
  const md = hits.length ? `| ${L.impFile} | ${L.impWhere} | ${L.impRow} | ${L.impTerm} | ${L.impText} |\n|---|---|---|---|---|\n` + hits.slice(0, 300).map((h) => `| ${h.file} | ${h.where} | ${String(h.row).replace(/\|/g, '\\|')} | ${h.term} | ${h.text.replace(/\|/g, '\\|')} |`).join('\n') + (hits.length > 300 ? `\n\n… +${hits.length - 300}` : '') : L.impNone.replace('{terms}', terms.join(', '));
  data.impacts = `${md}\n\n_Terms: ${terms.join(', ')}. A text match is a lead, not a verdict: read each place, write the reason that quotes the change, and ask the user before changing any testcase / script. Also look for the affected ACTION (behaviour notes change expected results without a new ID)._`;
  const file = saveReport(st, data); console.log(JSON.stringify({ terms: terms.length, hits: hits.length, report: rel(file) }));
}

function cmdCommit() {
  const st = pending(false);
  const names = val('--source') ? [val('--source')] : st ? st.pending.sources : [];
  for (const name of names) {
    const P = paths(name); const ch = path.join(P.src, 'changes.json'); const tree = path.join(P.src, 'tree_latest.json');
    if (!fs.existsSync(tree)) { console.log(`⚠️  ${name}: no tree_latest.json — skipped`); continue; }
    const src = C.sources.find((x) => x.name === name) || {}; const skip = skipExt(src);
    const files = rd(tree).filter((f) => (f.type || 'file') === 'file' && !isSkipped(skip, f));
    wr(path.join(P.src, 'manifest.json'), JSON.stringify({ taken: new Date().toISOString(), files: files.map((f) => ({ id: String(f.id), path: f.path, ext: extOf(f), date: dateOf(f) })) }, null, 1));
    if (fs.existsSync(ch)) fs.renameSync(ch, path.join(P.src, 'changes_last.json'));
    console.log(`baseline ${name}: ${files.length} file(s)`);
  }
  const s = loadState(); s.last_sync = new Date().toISOString(); if (s.pending) { s.last_report = s.pending.report || s.last_report; delete s.pending; } saveState(s);
  console.log(`✅ sync closed at ${localTime(s.last_sync)}${s.last_report ? ` — report ${s.last_report}` : ''}`);
}

function cmdExport() {
  const s = loadState(); const rep = arg ? path.resolve(arg) : s.last_report ? path.join(ROOT, s.last_report) : s.pending && s.pending.report ? path.join(ROOT, s.pending.report) : null;
  if (!rep || !fs.existsSync(rep)) { console.error('❌ no report to export'); process.exit(1); }
  const d = new Date(); const out = val('--out') || path.join(path.dirname(rep), `${path.basename(rep, '.md')}.xlsx`);
  require('./export-xlsx').exportMd(out, [rep]);
  console.log(`✅ ${rel(path.resolve(out))} (${localTime(d.toISOString())})`);
}

// ------------------------------------------------------------------
if (cmd === 'init') { cmdInit(); process.exit(0); }
C = loadConfig(); L = LBL[C.reportLanguage] || LBL.en; STATE = path.join(ROOT, C.state, 'state.json');
const COMMANDS = { status: cmdStatus, snippet: cmdSnippet, signal: cmdSignal, compare: cmdCompare, apply: cmdApply, qa: cmdQa, snapshot: cmdSnapshot, docdiff: cmdDocdiff, impacts: cmdImpacts, commit: cmdCommit, export: cmdExport };
if (!COMMANDS[cmd]) { console.log('commands: init | status | snippet | signal <messages.json> | compare <tree.json> | apply <download.json> | qa | snapshot | docdiff | impacts --tests <dir> | commit | export'); process.exit(cmd ? 1 : 0); }
COMMANDS[cmd]();
