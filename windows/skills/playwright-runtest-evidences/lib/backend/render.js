'use strict';
/**
 * Evidence rendering for API / DB / AWS checks.
 *  - renderToPng(): full-page PNG rendered in a separate (non-recorded) browser context
 *  - showOverlay(): the same content shown over the testcase page for a moment, so it appears in the video
 *    (inside a Shadow DOM → the application's CSS/JS is not affected)
 */
const { maskDeep, typeOf } = require('./checks');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MAX_BODY_LINES = 400;

function pretty(v) {
  if (v === undefined) return '';
  if (typeof v === 'string') {
    try { return JSON.stringify(JSON.parse(v), null, 2); } catch (_) { return v; }
  }
  try { return JSON.stringify(v, null, 2); } catch (_) { return String(v); }
}
function clip(text) {
  const lines = String(text).split('\n');
  return lines.length > MAX_BODY_LINES ? lines.slice(0, MAX_BODY_LINES).join('\n') + `\n… (${lines.length - MAX_BODY_LINES} more lines — see attached file)` : String(text);
}

const CSS = `
*{box-sizing:border-box}body,.ev{margin:0;font:13px/1.45 -apple-system,"Segoe UI",system-ui,sans-serif;color:#1f2328;background:#fff}
.ev{padding:18px 20px;min-width:900px}
.hd{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.tag{font:700 11px/1 system-ui;color:#fff;border-radius:4px;padding:4px 8px}
.ttl{font-size:15px;font-weight:600;word-break:break-all}.meta{color:#59636e;font-size:12px}
h3{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#59636e;margin:16px 0 6px}
table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{border:1px solid #d1d9e0;padding:4px 8px;text-align:left;vertical-align:top;white-space:pre-wrap;word-break:break-word}
th{background:#f6f8fa;font-weight:600}
.ok{background:#dafbe1}.ng{background:#ffebe9}.okc{outline:3px solid #1a7f37;outline-offset:-3px;background:#dafbe1}.ngc{outline:3px solid #cf222e;outline-offset:-3px;background:#ffebe9}
.res{font-weight:700}.res.ok{color:#1a7f37}.res.ng{color:#cf222e}
pre{margin:0;background:#f6f8fa;border:1px solid #d1d9e0;border-radius:6px;padding:10px 12px;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
.term{background:#0d1117;color:#e6edf3;border-color:#30363d}.term .cmd{color:#7ee787}.term .err{color:#ff7b72}
.grid th{background:#e8eef5;position:sticky;top:0}.grid td.n{color:#8c959f;text-align:right;background:#f6f8fa}
.null{color:#8c959f;font-style:italic}.ft{margin-top:12px;color:#8c959f;font-size:11px}
`;

function checksTable(results) {
  if (!results || !results.length) return '';
  return `<h3>Checks</h3><table><tr><th>#</th><th>Check</th><th>Path</th><th>Expected</th><th>Actual</th><th>Result</th></tr>${results.map((r, i) => `
<tr class="${r.ok ? 'ok' : 'ng'}"><td>${i + 1}</td><td>${esc(r.description)}</td><td>${esc(r.path)}</td><td>${esc(r.op)} ${esc(r.expected)}</td><td>${esc(r.sensitive ? '***' : r.actual)}</td><td class="res ${r.ok ? 'ok' : 'ng'}">${r.ok ? 'OK' : 'NG'}</td></tr>`).join('')}</table>`;
}

function kvTable(obj) {
  const e = Object.entries(obj || {});
  if (!e.length) return '<p class="meta">(none)</p>';
  return `<table>${e.map(([k, v]) => `<tr><th style="width:28%">${esc(k)}</th><td>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</td></tr>`).join('')}</table>`;
}

function page(inner, caption) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body><div class="ev">${inner}<div class="ft">${esc(caption || '')}</div></div></body></html>`;
}

// ------------------------------------------------------------------ API
function apiHtml(call, results, caption) {
  const q = call.request; const s = call.response;
  const statusColor = s.status >= 500 ? '#cf222e' : s.status >= 400 ? '#bf8700' : s.status >= 300 ? '#0969da' : '#1a7f37';
  let params = {};
  try { const u = new URL(q.url); u.searchParams.forEach((v, k) => { params[k] = v; }); } catch (_) { params = {}; }
  const reqBody = q.body === undefined || q.body === null || q.body === '' ? '(no payload)' : clip(pretty(maskDeep(q.bodyJson !== undefined ? q.bodyJson : q.body)));
  const resBody = s.body === undefined || s.body === '' ? '(empty body)' : clip(pretty(maskDeep(s.bodyJson !== undefined ? s.bodyJson : s.body)));
  return page(`
<div class="hd"><span class="tag" style="background:#0969da">API${call.source === 'captured' ? ' · captured from UI' : ''}</span>
<span class="ttl">${esc(q.method)} ${esc(q.url)}</span>
<span class="tag" style="background:${statusColor}">${esc(s.status)} ${esc(s.statusText || '')}</span><span class="meta">${call.durationMs != null ? esc(call.durationMs) + ' ms' : ''}</span></div>
${checksTable(results)}
<h3>Request</h3>${kvTable({ Method: q.method, URL: q.url })}
${Object.keys(params).length ? `<h3>Query params</h3>${kvTable(maskDeep(params))}` : ''}
<h3>Request headers</h3>${kvTable(maskDeep(q.headers))}
<h3>Payload</h3><pre>${esc(reqBody)}</pre>
<h3>Response — ${esc(s.status)} ${esc(s.statusText || '')}</h3>
<h3>Response headers</h3>${kvTable(maskDeep(s.headers))}
<h3>Response body</h3><pre>${esc(resBody)}</pre>`, caption);
}

// ------------------------------------------------------------------ DB
function cellText(v) {
  if (v === null || v === undefined) return '<span class="null">NULL</span>';
  if (v instanceof Date) return esc(v.toISOString());
  if (typeof v === 'object') return esc(JSON.stringify(v));
  return esc(v);
}

function sqlHtml(q, results, caption, maxRows = 200) {
  // highlight cells referenced by checks like rows[0].status
  const cellMark = {};
  (results || []).forEach((r) => {
    const m = /^rows\[(\d+)\]\.?\[?["']?([^"'\]]+)["']?\]?$/.exec(r.path);
    if (m) cellMark[`${m[1]}|${m[2].toLowerCase()}`] = r.ok ? 'okc' : 'ngc';
  });
  const shown = q.rows.slice(0, maxRows);
  const head = `<tr><th>#</th>${q.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>`;
  const body = shown.map((row, i) => `<tr><td class="n">${i + 1}</td>${q.columns.map((c) => {
    const v = row[c];
    const masked = /(pass(word|wd)?|secret|token|api[-_]?key)/i.test(c) && v !== null && v !== '' ? '***' : null;
    return `<td class="${cellMark[`${i}|${c.toLowerCase()}`] || ''}">${masked ? masked : cellText(v)}</td>`;
  }).join('')}</tr>`).join('');
  return page(`
<div class="hd"><span class="tag" style="background:#8250df">DATABASE</span><span class="ttl">${esc(q.label)}</span>
<span class="meta">${esc(q.rowCount)} row(s) · ${esc(q.durationMs)} ms${q.readOnly ? ' · read-only session' : ''}</span></div>
<h3>Query</h3><pre>${esc(q.sql)}</pre>${q.params && q.params.length ? `<h3>Parameters</h3><pre>${esc(JSON.stringify(q.params))}</pre>` : ''}
${checksTable(results)}
<h3>Result</h3>${q.columns.length ? `<table class="grid">${head}${body}</table>` : `<p class="meta">${esc(q.info || 'No result set')}</p>`}
${q.rows.length > maxRows ? `<p class="meta">Showing ${maxRows} of ${q.rows.length} rows — full result in attached CSV/JSON.</p>` : ''}`, caption);
}

// ------------------------------------------------------------------ AWS CLI
function awsHtml(r, results, caption) {
  const out = r.json !== undefined ? pretty(maskDeep(r.json)) : r.stdoutMasked;
  return page(`
<div class="hd"><span class="tag" style="background:#ff9900">AWS CLI</span><span class="ttl">${esc(r.identity || '')}</span>
<span class="tag" style="background:${r.exitCode === 0 ? '#1a7f37' : '#cf222e'}">exit ${esc(r.exitCode)}</span><span class="meta">${esc(r.durationMs)} ms${r.region ? ' · ' + esc(r.region) : ''}${r.profile ? ' · profile ' + esc(r.profile) : ''}</span></div>
${checksTable(results)}
<h3>Terminal</h3><pre class="term"><span class="cmd">$ ${esc(r.commandLine)}</span>
${esc(clip(out || ''))}${r.stderrMasked ? `\n<span class="err">${esc(clip(r.stderrMasked))}</span>` : ''}</pre>`, caption);
}

// ------------------------------------------------------------------ output
async function renderToPng(context, html, file) {
  const p = await context.newPage();
  try {
    await p.setContent(html, { waitUntil: 'load' });
    await p.screenshot({ path: file, fullPage: true });
  } finally { await p.close().catch(() => {}); }
}

/** Show the evidence over the testcase page (visible in the video), then remove it. */
async function showOverlay(page, html, ms = 1500) {
  if (!ms) return;
  const body = html.replace(/^[\s\S]*<body>/, '').replace(/<\/body>[\s\S]*$/, '');
  const style = (html.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
  const ok = await page.evaluate(({ body, style }) => {
    if (!document.documentElement) return false;
    const host = document.createElement('div');
    host.id = '__pw_ev_backend_overlay';
    host.setAttribute('data-pw-evidence-overlay', '1');
    Object.assign(host.style, { position: 'fixed', inset: '0', zIndex: '2147483645', background: 'rgba(0,0,0,.45)', pointerEvents: 'none', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px' });
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${style}.wrap{max-height:calc(100vh - 48px);overflow:hidden;border-radius:8px;box-shadow:0 8px 32px rgba(0,0,0,.4);background:#fff;max-width:96vw}</style><div class="wrap">${body}</div>`;
    document.documentElement.appendChild(host);
    return true;
  }, { body, style }).catch(() => false);
  if (!ok) return;
  await page.waitForTimeout(ms);
  await page.evaluate(() => { const e = document.getElementById('__pw_ev_backend_overlay'); if (e) e.remove(); }).catch(() => {});
}

module.exports = { page, apiHtml, sqlHtml, awsHtml, renderToPng, showOverlay, pretty, typeOf };
