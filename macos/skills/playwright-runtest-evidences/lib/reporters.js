'use strict';
/**
 * Report writers.
 *  - evidences/<case>/evidence-report.md   (per testcase)
 *  - evidences/evidence-report.md          (index of all evidence folders)
 *  - report/index.html, summary.md, results.json
 *  - report/testcase_results.<fmt>         (auto-selected by input format)
 */
const fs = require('fs');
const path = require('path');

const { lb, setLabels, summaryLine, ORDER, COLOR, ICON } = require('./status-label');

const mdCell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const dur = (ms) => (ms ? `${(ms / 1000).toFixed(1)}s` : '-');

// ------------------------------------------------------------------ per-case evidence report
function writeCaseEvidenceReport(file, r) {
  const L = [];
  L.push(`# Evidence Report — ${r.id}`, '');
  L.push('| Item | Value |', '|---|---|');
  L.push(`| Test Case ID | ${mdCell(r.id)} |`);
  L.push(`| Title | ${mdCell(r.title)} |`);
  L.push(`| Execution sequence | ${r.seq} |`);
  L.push(`| Status | ${ICON[r.status] || ''} **${lb(r.status)}** |`);
  if (r.reason) L.push(`| Failure / block reason | ${mdCell(r.reason)} |`);
  L.push(`| Started | ${r.startedAt || '-'} |`);
  L.push(`| Ended | ${r.endedAt || '-'} |`);
  L.push(`| Duration | ${dur(r.durationMs)} |`);
  L.push(`| Video | ${r.videos && r.videos.length ? r.videos.map((v) => `[${v.device}](${enc(v.file)})`).join('<br>') : r.video ? `[${r.video}](${enc(r.video)})` : '-'} |`);
  if (r.bugReport) L.push(`| Bug report | \`${mdCell(r.bugReport)}\` (next to the testcase file) |`);
  L.push('');
  if (r.devices && r.devices.length) {
    L.push('## Devices', '', '| Device | OS | Browser | Orientation | Status | Reason |', '|---|---|---|---|---|---|');
    r.devices.forEach((d) => L.push(`| ${mdCell(d.name)} | ${mdCell(d.os)} | ${mdCell(d.browser)} | ${d.orientation} | ${ICON[d.status] || ''} ${lb(d.status)} | ${mdCell(d.reason)} |`));
    L.push('');
  }
  if (r.preconditions) L.push('## Preconditions', '', r.preconditions, '');
  if (r.testData) L.push('## Test data', '', r.testData, '');
  L.push('## Steps', '');
  L.push('| Step | Action | Expected result | Actual result | Status | Evidence | Timestamp |', '|---|---|---|---|---|---|---|');
  for (const s of r.steps) {
    const evid = s.evidences.map((f) => `[${f}](${enc(f)})`).join('<br>');
    L.push(`| ${s.no} | ${mdCell(s.action)} | ${mdCell(s.expected)} | ${mdCell(s.actual)} | ${ICON[s.status] || ''} ${lb(s.status)}${s.reason && s.status !== 'PASS' ? '<br>' + mdCell(s.reason) : ''} | ${evid || '-'} | ${s.timestamp || '-'} |`);
  }
  L.push('');
  const inferred = r.steps.flatMap((s) => (s.inferred || []).map((t) => `- Step ${s.no}: ${t}`));
  if (inferred.length) L.push('## Inferred steps', '', '_Actions not spelled out in the testcase, worked out from the page (DOM) — please review._', '', ...inferred, '');
  const entered = r.steps.flatMap((s) => (s.entered || []).map((t) => `- Step ${s.no}: ${t}`));
  if (entered.length) L.push('## Test data entered', '', ...entered, '');
  const tl = r.steps.flatMap((s) => (s.timeline || []).map((t) => ({ ...t, step: s.no }))).sort((a, b) => a.at - b.at);
  if (tl.length) {
    L.push('## AWS timeline', '', '| Time | Step | Event |', '|---|---|---|');
    tl.forEach((t) => L.push(`| ${t.time} | ${t.step} | ${mdCell(t.text)} |`));
    L.push('');
  }
  const dataFiles = r.steps.flatMap((s) => (s.dataFiles || []).map((d) => ({ ...d, step: s.no })));
  if (dataFiles.length) {
    L.push('## Test data files', '', '_Generated for this testcase and checked before use. Paths are relative to the result folder._', '',
      '| Step | File | Based on | Content | Check |', '|---|---|---|---|---|');
    dataFiles.forEach((d) => L.push(`| ${d.step} | \`${d.file}\` | ${mdCell(d.source || '-')} | ${mdCell(d.summary)} | ${d.ok ? '✅ OK' : '❌ ' + mdCell(d.problems.join('; '))} |`));
    L.push('');
  }
  const checks = r.steps.flatMap((s) => s.checks.map((k) => ({ ...k, step: s.no })));
  if (checks.length) {
    L.push('## Verifications', '', '| Step | Check | Result | Actual | Timestamp |', '|---|---|---|---|---|');
    checks.forEach((k) => L.push(`| ${k.step} | ${mdCell(k.description)} | ${k.ok ? '✅ OK' : '❌ NG'} | ${mdCell(k.actual || k.detail)} | ${k.timestamp} |`));
    L.push('');
  }
  if (r.screenshots.length) {
    L.push('## Screenshots', '');
    r.screenshots.forEach((x) => L.push(`### ${x.step != null ? `Step ${x.step} — ` : ''}${x.label}`, '', `\`${x.file}\` · ${x.timestamp}`, '', `![${x.file}](${enc(x.file)})`, ''));
  }
  if (r.notes.length) L.push('## Notes', '', ...r.notes.map((n) => `- ${n}`), '');
  L.push('_Highlight legend: 🟧 orange = clicked element · 🟩 green = verified target (image/area) · 🟦 blue = input field · 🟥 red = failed check._', '');
  fs.writeFileSync(file, L.join('\n'), 'utf8');
}

// ------------------------------------------------------------------ evidences index
function writeEvidenceIndex(file, data) {
  const L = [`# Evidences — ${path.basename(data.run.folder)}`, ''];
  L.push(`Testcase file: \`${data.run.testcaseFile}\``, '');
  L.push('| # | Evidence folder | Test Case ID | Title | Status | Screenshots | Video | Evidence report |', '|---|---|---|---|---|---|---|---|');
  data.cases.filter((c) => c.evidenceFolder).sort((a, b) => a.seq - b.seq).forEach((c) => {
    const f = c.evidenceFolder.replace(/^evidences\//, '');
    L.push(`| ${c.seq} | \`${f}\` | ${mdCell(c.id)} | ${mdCell(c.title)} | ${ICON[c.status]} ${lb(c.status)} | ${c.screenshots.length} | ${c.video ? `[video](${enc(f + '/' + c.video)})` : '-'} | [evidence-report.md](${enc(f)}/evidence-report.md) |`);
  });
  const noEv = data.cases.filter((c) => !c.evidenceFolder);
  if (noEv.length) {
    L.push('', '## Testcases without evidence folder', '', '| Test Case ID | Status | Reason |', '|---|---|---|');
    noEv.forEach((c) => L.push(`| ${mdCell(c.id)} | ${lb(c.status)} | ${mdCell(c.reason)} |`));
  }
  L.push('');
  fs.writeFileSync(file, L.join('\n'), 'utf8');
}

// ------------------------------------------------------------------ summary.md
function writeSummaryMd(file, data) {
  const s = data.summary; const r = data.run;
  const L = [`# Test Execution Summary — ${path.basename(r.folder)}`, ''];
  L.push('| Item | Value |', '|---|---|');
  L.push(`| Testcase file | \`${r.testcaseFile}\` (${r.inputFormat}) |`);
  if (r.baseURL) L.push(`| Base URL | ${r.baseURL} |`);
  if (r.environment) L.push(`| Environment | ${mdCell(r.environment)} |`);
  if (r.scope) L.push(`| Test scope | ${mdCell(r.scope)} |`);
  if (r.awsIdentity) L.push(`| AWS role (assumed) | ${mdCell(r.awsIdentity)} |`);
  L.push(`| Browser | ${r.browser} |`, `| Started | ${r.startedAt} |`, `| Ended | ${r.endedAt} |`);
  if (r.analysisReport) L.push(`| Pre-execution analysis | [${r.analysisReport}](${r.analysisReport}) |`);
  L.push('', '## Status summary', '', `| Total | ${ORDER.map(lb).join(' | ')} | Pass rate (of executed) |`, `|---|${ORDER.map(() => '---').join('|')}|---|`);
  L.push(`| ${s.total} | ${ORDER.map((k) => s[k] || 0).join(' | ')} | ${s.passRate} |`, '');
  L.push('## Results', '', '| # | Test Case ID | Title | Status | Actual result / reason | Evidence |', '|---|---|---|---|---|---|');
  data.cases.forEach((c, i) => {
    const ev = c.evidenceFolder ? `[${c.evidenceFolder.replace(/^evidences\//, '')}](../${enc(c.evidenceFolder)}/evidence-report.md)` : '-';
    L.push(`| ${i + 1} | ${mdCell(c.id)} | ${mdCell(c.title)} | ${ICON[c.status]} ${lb(c.status)} | ${mdCell(c.status === 'PASS' ? c.actual : (c.reason || c.actual))} | ${ev} |`);
  });
  const bad = data.cases.filter((c) => ['FAIL', 'BLOCKED'].includes(c.status));
  if (bad.length) {
    L.push('', `## ${lb('FAIL')} / BLOCKED details`, '');
    bad.forEach((c) => {
      L.push(`### ${ICON[c.status]} ${c.id} — ${lb(c.status)}`, '', `- Reason: ${c.reason}`);
      if (c.status === 'FAIL' && c.note && c.note !== c.reason) L.push(`- Note: ${c.note}`);
      c.steps.filter((x) => ['FAIL', 'BLOCKED'].includes(x.status)).forEach((x) => L.push(`- Step ${x.no}: expected "${x.expected}" → actual "${x.actual}"`));
      L.push('');
    });
  }
  if (r.parserWarnings && r.parserWarnings.length) L.push('## Testcase file warnings', '', ...r.parserWarnings.map((w) => `- ${w}`), '');
  fs.writeFileSync(file, L.join('\n'), 'utf8');
}

// ------------------------------------------------------------------ index.html
function writeHtml(file, data) {
  const s = data.summary; const r = data.run;
  const total = Math.max(1, s.total);
  const bar = ORDER.map((k) => (s[k] ? `<span style="width:${(s[k] / total) * 100}%;background:#${COLOR[k]}" title="${lb(k)}: ${s[k]}"></span>` : '')).join('');
  const cards = ORDER.map((k) => `<div class="card"><div class="n" style="color:#${COLOR[k]}">${s[k]}</div><div>${lb(k)}</div></div>`).join('');
  const rows = data.cases.map((c, i) => {
    const base = c.evidenceFolder ? `../${c.evidenceFolder}/` : '';
    const steps = c.steps.map((st) => `<tr><td>${esc(st.no)}</td><td>${esc(st.action)}</td><td>${esc(st.expected)}</td><td>${esc(st.actual)}${(st.inferred || []).length ? `<div class="why">Inferred: ${esc(st.inferred.join('; '))}</div>` : ''}${(st.entered || []).length ? `<div class="muted">Data: ${esc(st.entered.join('; '))}</div>` : ''}</td>
      <td><span class="b" style="background:#${COLOR[st.status]}">${lb(st.status)}</span>${st.reason && st.status !== 'PASS' ? `<div class="why">${esc(st.reason)}</div>` : ''}</td>
      <td>${st.evidences.map((f) => (/\.(png|jpe?g)$/i.test(f) ? `<a href="${esc(enc(base + f))}" target="_blank"><img src="${esc(enc(base + f))}" loading="lazy" alt="${esc(f)}"></a>` : `<a class="att" href="${esc(enc(base + f))}" target="_blank">📎 ${esc(f)}</a>`)).join('')}</td><td class="ts">${esc(st.timestamp || '')}</td></tr>`).join('');
    const video = c.video ? `<video controls preload="none" src="${esc(enc(base + c.video))}"></video>` : '';
    const other = c.screenshots.filter((x) => x.step == null).map((x) => `<a href="${esc(enc(base + x.file))}" target="_blank"><img src="${esc(enc(base + x.file))}" alt=""></a>`).join('');
    return `<details class="case" data-status="${c.status === 'SKIPPED' ? 'NOT RUN' : c.status}"><summary><span class="b" style="background:#${COLOR[c.status]}">${lb(c.status)}</span>
      <b>${i + 1}. ${esc(c.id)}</b> — ${esc(c.title)} <span class="muted">${c.evidenceFolder ? esc(c.evidenceFolder) : ''} ${dur(c.durationMs)}</span></summary>
      ${c.reason ? `<p class="why"><b>Reason:</b> ${esc(c.reason)}</p>` : ''}
      ${c.status === 'FAIL' && c.note && c.note !== c.reason ? `<p class="why"><b>Note:</b> ${esc(c.note)}</p>` : ''}
      ${c.preconditions ? `<p><b>Preconditions:</b> ${esc(c.preconditions)}</p>` : ''}
      <table><thead><tr><th>Step</th><th>Action</th><th>Expected</th><th>Actual</th><th>Status</th><th>Evidence</th><th>Time</th></tr></thead><tbody>${steps}</tbody></table>
      ${other}${video}${c.evidenceFolder ? `<p><a href="${esc(enc(base + 'evidence-report.md'))}">evidence-report.md</a></p>` : ''}</details>`;
  }).join('\n');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Test report — ${esc(path.basename(r.folder))}</title>
<style>
body{font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:24px;color:#202124;background:#f8f9fa}
h1{font-size:20px;margin:0 0 4px}.muted{color:#5f6368;font-size:12px}.meta{margin:8px 0 16px}
.cards{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0}.card{background:#fff;border:1px solid #dadce0;border-radius:8px;padding:10px 16px;min-width:90px;text-align:center}
.card .n{font-size:24px;font-weight:700}.bar{display:flex;height:10px;border-radius:5px;overflow:hidden;background:#e8eaed;margin-bottom:16px}
.filters button{border:1px solid #dadce0;background:#fff;border-radius:16px;padding:3px 12px;margin-right:6px;cursor:pointer}.filters button.on{background:#202124;color:#fff}
.case{background:#fff;border:1px solid #dadce0;border-radius:8px;margin:8px 0;padding:8px 12px}.case summary{cursor:pointer}
.b{display:inline-block;color:#fff;font-size:11px;font-weight:700;border-radius:4px;padding:1px 7px;margin-right:6px}
table{border-collapse:collapse;width:100%;margin:8px 0;font-size:13px}th,td{border:1px solid #e0e0e0;padding:4px 6px;vertical-align:top;text-align:left;white-space:pre-wrap}
th{background:#f1f3f4}td img{max-width:160px;max-height:100px;border:1px solid #ccc;margin:2px;display:block}.ts{font-size:11px;color:#5f6368}
.why{color:#b3261e}.att{display:block;font-size:12px;margin:2px 0}video{max-width:640px;width:100%;display:block;margin-top:8px}
</style></head><body>
<h1>Test execution report — ${esc(path.basename(r.folder))}</h1>
<div class="meta muted">Testcase: ${esc(r.testcaseFile)} (${esc(r.inputFormat)}) · ${r.baseURL ? 'URL: ' + esc(r.baseURL) + ' · ' : ''}Browser: ${esc(r.browser)}${r.awsIdentity ? ' · AWS role: ' + esc(r.awsIdentity) : ''} · ${esc(r.startedAt)} → ${esc(r.endedAt)}
${r.analysisReport ? ` · <a href="${esc(r.analysisReport)}">Pre-execution analysis</a>` : ''} · <a href="../evidences/evidence-report.md">Evidences index</a></div>
<div class="cards"><div class="card"><div class="n">${s.total}</div><div>TOTAL</div></div>${cards}<div class="card"><div class="n">${s.passRate}</div><div>Pass rate</div></div></div>
<div class="bar">${bar}</div>
<div class="filters"><button class="on" data-f="ALL">All</button>${ORDER.map((k) => `<button data-f="${k}">${lb(k)} (${s[k]})</button>`).join('')}</div>
${rows}
<script>
document.querySelectorAll('.filters button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.filters button').forEach(x=>x.classList.remove('on'));b.classList.add('on');
const f=b.dataset.f;document.querySelectorAll('.case').forEach(c=>c.style.display=(f==='ALL'||c.dataset.status===f)?'':'none');});
</script></body></html>`;
  fs.writeFileSync(file, html, 'utf8');
}

// ------------------------------------------------------------------ format-specific export
const RESULT_COLS = ['Execution Status', 'Actual Result', 'Notes', 'Evidence', 'Executed At'];
// a Notes / Remark column of the testcase file gets the reason of BLOCKED / CNT / Q&A / Retest cases too (in the export copy)
const NOTES_RE = /^(notes?|remarks?|comments?|memo|備考|メモ|コメント|ghi ?chú|chú ?thích|nhận ?xét)$/i;
const NOTE_STATUSES = ['BLOCKED', 'IN PROGRESS', 'NOT RUN', 'SKIPPED', 'QA', 'RETEST'];
function withNote(old, c) {
  if (!NOTE_STATUSES.includes(c.status) && !(c.status === 'FAIL' && c.note)) return old;   // NG: the confirmed reason (product issue)
  const prev = String(old == null ? '' : old).trim();
  const real = c.note !== undefined ? c.note : c.reason; // real reason told by PM / dev / the user
  if (real) return prev.includes(real) ? prev : (prev ? `${prev}\n[${lb(c.status)}] ${real}` : `[${lb(c.status)}] ${real}`);
  return prev || (c.reason ? `[${lb(c.status)}] ${c.reason}` : prev); // generic reason only when the note is empty
}
const resultCols = (hasNotes) => (hasNotes ? RESULT_COLS.filter((h) => h !== 'Notes') : RESULT_COLS);
const resultVals = (c, hasNotes) => { const v = resultValues(c); return hasNotes ? v.filter((x, k) => k !== 2) : v; };
const evidenceRef = (c) => (c.evidenceFolder ? `${c.evidenceFolder}/` : '');
const resultValues = (c) => [lb(c.status), c.actual || '', (c.status === 'FAIL' && c.note) || c.reason || '', evidenceRef(c), c.startedAt || c.endedAt || ''];

// Company testcase template (header row with Result + Re-test result columns): the results go into its own columns with
// its own values (OK / NG / QA / Block / NT / 対象外, retest NG→OK / NG→NG) instead of extra columns.
const TEMPLATE_VALUE = { PASS: 'OK', FAIL: 'NG', QA: 'QA', BLOCKED: 'Block', 'IN PROGRESS': 'NT', 'NOT RUN': 'NT', SKIPPED: 'NT', RETEST: 'NG' };
const OUT_OF_SCOPE_RE = /out of scope|対象外|ngoài scope|ngoài phạm vi/i;
function templateValue(c) {
  if (['NOT RUN', 'SKIPPED'].includes(c.status) && OUT_OF_SCOPE_RE.test(`${c.note || ''} ${c.reason || ''}`)) return '対象外';
  return TEMPLATE_VALUE[c.status] || 'NT';
}
function templateColumns(hdr) {
  const at = {}; const names = [];
  hdr.eachCell((cell, col) => { names[col] = String(cell.text || '').replace(/\s+/g, ' ').trim(); });
  const find = (re, from = 1) => { for (let k = from; k < names.length; k++) if (names[k] && re.test(names[k])) return k; return 0; };
  at.result = find(/^(result|testing result|判定結果|結果)$/i);
  at.retest = find(/^re-?test result$/i);
  if (!at.result || !at.retest) return null;
  at.date = find(/^(date|実施日|日付)$/i, at.result);
  at.retestDate = find(/^re-?test date$/i, at.retest);
  at.note = find(NOTES_RE, at.retest) || find(NOTES_RE, at.result); // the result Note (after Result), not the design Note
  at.evidence = find(/^evidences?$/i);
  return at;
}
const shortDate = (iso) => { const d = iso ? new Date(iso) : new Date(); return isNaN(d) ? '' : `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`; };
function writeTemplateRow(row, at, c, retest) {
  const set = (col, v) => { if (!col || v === undefined) return; const cell = row.getCell(col); cell.value = v; cell.alignment = { wrapText: true, vertical: 'top' }; };
  const when = shortDate(c.startedAt || c.endedAt);
  const kept = c.executed === false && c.keptFrom;
  const wasNg = ['FAIL', 'RETEST'].includes(c.prevStatus) || /^NG$/.test(String(row.getCell(at.result).text || '').trim());
  if (retest && !kept && wasNg && ['PASS', 'FAIL'].includes(c.status)) {
    if (!String(row.getCell(at.result).text || '').trim()) set(at.result, 'NG');
    set(at.retest, c.status === 'PASS' ? 'NG→OK' : 'NG→NG');
    set(at.retestDate, when);
  } else if (!kept || !String(row.getCell(at.result).text || '').trim()) {
    set(at.result, templateValue(c));
    if (c.executed !== false) set(at.date, when);
  }
  const ev = c.evidenceFolder ? evidenceRef(c) : (c.keptEvidence ? `${c.keptEvidence}/` : '');
  if (at.evidence && ev) set(at.evidence, ev);
  if (at.note) { const nc = row.getCell(at.note); const v = withNote(nc.text, c); if (v !== nc.text) set(at.note, v); }
}

function statusFill(ws, cell, status) {
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + (COLOR[status] || 'FFFFFF') } };
  cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
}

function addSummarySheets(wb, data) {
  const name = (n) => { let x = n; let i = 2; while (wb.getWorksheet(x)) x = `${n} ${i++}`; return x; };
  const sum = wb.addWorksheet(name('Execution Summary'));
  sum.columns = [{ width: 6 }, { width: 22 }, { width: 50 }, { width: 12 }, { width: 60 }, { width: 50 }, { width: 26 }];
  sum.addRow(['Testcase file', data.run.testcaseFile]);
  sum.addRow(['Run folder', data.run.folder]);
  sum.addRow(['Started', data.run.startedAt, '', 'Ended', data.run.endedAt]);
  sum.addRow([]);
  sum.addRow(['Total', ...ORDER.map(lb), 'Pass rate']).font = { bold: true };
  sum.addRow([data.summary.total, ...ORDER.map((k) => data.summary[k]), data.summary.passRate]);
  sum.addRow([]);
  const h = sum.addRow(['#', 'Test Case ID', 'Title', 'Status', 'Actual Result', 'Reason', 'Evidence']); h.font = { bold: true };
  data.cases.forEach((c, i) => {
    const row = sum.addRow([i + 1, c.id, c.title, lb(c.status), c.actual, c.reason, evidenceRef(c)]);
    statusFill(sum, row.getCell(4), c.status);
    row.alignment = { wrapText: true, vertical: 'top' };
  });
  const st = wb.addWorksheet(name('Step Results'));
  st.columns = [{ header: 'Test Case ID', width: 20 }, { header: 'Step', width: 6 }, { header: 'Action', width: 45 }, { header: 'Expected Result', width: 45 },
    { header: 'Actual Result', width: 45 }, { header: 'Status', width: 11 }, { header: 'Reason', width: 40 }, { header: 'Evidence', width: 40 }, { header: 'Timestamp', width: 26 }];
  st.getRow(1).font = { bold: true };
  data.cases.forEach((c) => c.steps.forEach((s) => {
    const row = st.addRow([c.id, s.no, s.action, s.expected, s.actual, lb(s.status), s.reason, s.evidences.map((f) => `${evidenceRef(c)}${f}`).join('\n'), s.timestamp || '']);
    statusFill(st, row.getCell(6), s.status);
    row.alignment = { wrapText: true, vertical: 'top' };
  }));
}

async function exportXlsx(out, data, parsed) {
  const ExcelJS = require('./deps').loadExcel();
  const wb = new ExcelJS.Workbook();
  if (parsed.format === 'xlsx') {
    await wb.xlsx.readFile(parsed.file); // copy of the original — the original file is never written
    for (const sh of (parsed.meta.sheets || [])) {
      const ws = wb.getWorksheet(sh.name); if (!ws) continue;
      const hdr = ws.getRow(sh.headerRow);
      const tpl = data.run.resultFormat !== 'columns' && templateColumns(hdr);
      if (tpl) {
        data.cases.filter((c) => c.source && c.source.sheet === sh.name).forEach((c) => writeTemplateRow(ws.getRow(c.source.row), tpl, c, data.run.retest));
        continue;
      }
      const start = ws.columnCount + 1;
      let notesCol = 0;
      hdr.eachCell((cell, col) => { if (!notesCol && col < start && NOTES_RE.test(String(cell.text || '').trim())) notesCol = col; });
      resultCols(!!notesCol).forEach((t, k) => {
        const cell = hdr.getCell(start + k); cell.value = t; cell.font = { bold: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
        ws.getColumn(start + k).width = k === 0 ? 14 : 36;
      });
      data.cases.filter((c) => c.source && c.source.sheet === sh.name).forEach((c) => {
        const row = ws.getRow(c.source.row);
        if (notesCol) { const nc = row.getCell(notesCol); const v = withNote(nc.text, c); if (v !== nc.text) { nc.value = v; nc.alignment = { wrapText: true, vertical: 'top' }; } }
        resultVals(c, !!notesCol).forEach((v, k) => { const cell = row.getCell(start + k); cell.value = v; cell.alignment = { wrapText: true, vertical: 'top' }; });
        statusFill(ws, row.getCell(start), c.status);
      });
    }
  } else {
    const ws = wb.addWorksheet('Testcase Results');
    ws.columns = [{ header: 'Test Case ID', width: 20 }, { header: 'Title', width: 40 }, { header: 'Preconditions', width: 30 }, { header: 'Steps', width: 45 },
      { header: 'Expected Result', width: 45 }, ...RESULT_COLS.map((h, k) => ({ header: h, width: k === 0 ? 14 : 36 }))];
    ws.getRow(1).font = { bold: true };
    data.cases.forEach((c) => {
      const row = ws.addRow([c.id, c.title, c.preconditions, c.steps.map((s) => `${s.no}. ${s.action}`).join('\n'), c.steps.map((s) => s.expected).filter(Boolean).join('\n') || c.expected, ...resultValues(c)]);
      row.alignment = { wrapText: true, vertical: 'top' };
      statusFill(ws, row.getCell(6), c.status);
    });
  }
  addSummarySheets(wb, data);
  await wb.xlsx.writeFile(out);
}

function csvEsc(v) { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

function exportCsv(out, data, parsed) {
  // Rebuild from original rows: keep every original column, append result columns.
  const text = fs.readFileSync(parsed.file, 'utf8').replace(/^\uFEFF/, '');
  const delim = parsed.meta.delimiter || ',';
  const rows = require('./testcase-parser')._parseDelimited(text, delim);
  const byRow = new Map(data.cases.map((c) => [c.source && c.source.row, c]));
  const notesIdx = (rows[parsed.meta.headerRow - 1] || []).findIndex((h) => NOTES_RE.test(String(h || '').trim()));
  const has = notesIdx >= 0;
  const outRows = rows.map((cellsIn, i) => {
    let cells = cellsIn;
    const rowNo = i + 1;
    if (rowNo === parsed.meta.headerRow) return [...cells, ...resultCols(has)];
    const c = byRow.get(rowNo);
    if (c && has) { cells = [...cells]; cells[notesIdx] = withNote(cells[notesIdx], c); }
    return c ? [...cells, ...resultVals(c, has)] : [...cells, ...resultCols(has).map(() => '')];
  });
  fs.writeFileSync(out, '\uFEFF' + outRows.map((r) => r.map((v) => (delim === ',' ? csvEsc(v) : String(v).replace(/[\t\n]/g, ' '))).join(delim === ',' ? ',' : delim)).join('\r\n'), 'utf8');
}

function exportMd(out, data) {
  const L = [`# Testcase Execution Results — ${path.basename(data.run.folder)}`, '', `Source: \`${data.run.testcaseFile}\``, ''];
  L.push(`**${summaryLine(data.summary)}**`, '');
  data.cases.forEach((c) => {
    L.push(`## ${c.id}: ${c.title}`, '');
    L.push(`- **Execution Status:** ${ICON[c.status]} ${lb(c.status)}`);
    if (c.priority) L.push(`- **Priority:** ${c.priority}`);
    if (c.preconditions) L.push(`- **Preconditions:** ${c.preconditions.replace(/\n/g, '; ')}`);
    if (c.testData) L.push(`- **Test data:** ${c.testData.replace(/\n/g, '; ')}`);
    L.push(`- **Actual Result:** ${(c.actual || '-').replace(/\n/g, '; ')}`);
    if (c.reason) L.push(`- **Failure/Block Reason:** ${c.reason}`);
    if (c.status === 'FAIL' && c.note && c.note !== c.reason) L.push(`- **Note:** ${c.note}`);
    if (c.evidenceFolder) L.push(`- **Evidence:** [${c.evidenceFolder}](../${enc(c.evidenceFolder)}/evidence-report.md)${c.video ? ` · video \`${c.video}\`` : ''}`);
    L.push(`- **Executed At:** ${c.startedAt || '-'}`, '');
    if (c.steps.length) {
      L.push('| Step | Action | Expected Result | Actual Result | Status |', '|---|---|---|---|---|');
      c.steps.forEach((s) => L.push(`| ${s.no} | ${mdCell(s.action)} | ${mdCell(s.expected)} | ${mdCell(s.actual)} | ${ICON[s.status]} ${lb(s.status)} |`));
      L.push('');
    }
  });
  fs.writeFileSync(out, L.join('\n'), 'utf8');
}

// ------------------------------------------------------------------ all
async function writeAllReports(dir, data, parsed) {
  setLabels(data.run.statusLabels);
  const rep = path.join(dir, 'report');
  fs.mkdirSync(rep, { recursive: true });
  const files = [];
  const w = (name) => { const f = path.join(rep, name); files.push(f); return f; };
  fs.writeFileSync(w('results.json'), JSON.stringify(data, null, 2), 'utf8');
  writeSummaryMd(w('summary.md'), data);
  writeHtml(w('index.html'), data);
  // Auto-selected export by input format
  if (parsed.format === 'xlsx') await exportXlsx(w('testcase_results.xlsx'), data, parsed);
  else if (parsed.format === 'csv') { exportCsv(w('testcase_results.csv'), data, parsed); await exportXlsx(w('testcase_results.xlsx'), data, parsed); }
  else if (parsed.format === 'ods') { exportCsv(w('testcase_results.csv'), data, parsed); await exportXlsx(w('testcase_results.xlsx'), data, parsed); }
  else if (['md', 'docx', 'html', 'backlog'].includes(parsed.format)) { exportMd(w('testcase_results.md'), data); await exportXlsx(w('testcase_results.xlsx'), data, parsed); }
  else if (parsed.format === 'json') {
    const orig = JSON.parse(fs.readFileSync(parsed.file, 'utf8').replace(/^\uFEFF/, ''));
    const arr = Array.isArray(orig) ? orig : (orig.testcases || orig.testCases || orig.cases || orig.tests || []);
    data.cases.forEach((c) => { const o = arr[c.source && c.source.index]; if (o && typeof o === 'object') Object.assign(o, { executionStatus: lb(c.status), actualResult: c.actual, failureReason: c.reason, evidence: evidenceRef(c), executedAt: c.startedAt }); });
    fs.writeFileSync(w('testcase_results.json'), JSON.stringify(orig, null, 2), 'utf8');
  }
  const evIndex = path.join(dir, 'evidences', 'evidence-report.md');
  writeEvidenceIndex(evIndex, data); files.push(evIndex);
  return files;
}

module.exports = { writeCaseEvidenceReport, writeAllReports, writeEvidenceIndex };
