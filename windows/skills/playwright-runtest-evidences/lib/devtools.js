'use strict';
/**
 * DevTools actions as testcase steps (rule: a DevTools action needs its own evidence) and
 * script / analytics tag checks (rule: compare the rendered tag with the spec by meaning, not formatting).
 *
 *   simulate(page, context, spec, action) → { setup, request, received, mode }
 *   tagCompare(specText, rendered, opts)  → { rows, ok, notes }
 *   simulateHtml(...) / tagHtml(...)      → evidence page (rendered to PNG by the runner)
 */
const { page: pageHtml, pretty } = require('./backend/render');
const { maskDeep } = require('./backend/checks');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ------------------------------------------------------------------ simulate (route override / block / offline / lost response)
const MODES = ['respond', 'block', 'offline', 'drop', 'headers'];
const NET_ERR = { block: 'blockedbyclient', drop: 'failed', offline: 'internetdisconnected' };

function toRegex(match) {
  if (match instanceof RegExp) return match;
  const s = String(match);
  if (s.includes('*')) return new RegExp('^' + s.split('**').map((p) => p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$');
  return new RegExp(s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
}

function parse(text, ct) {
  if (text == null) return undefined;
  if (/json/i.test(ct || '') || /^\s*[[{]/.test(text)) { try { return JSON.parse(text); } catch (_) { /* text */ } }
  return text;
}

/**
 * spec: { mode, match, method, status, body, contentType, headers (for mode 'headers': request headers to add/override),
 *         source (where the status / body comes from — required when a body is given), timeout }
 * The real request the app sends is captured in every mode.
 */
async function simulate(pg, context, spec, action) {
  const mode = spec.mode || (spec.offline ? 'offline' : spec.status != null || spec.body !== undefined ? 'respond' : 'block');
  if (!MODES.includes(mode)) throw new Error(`simulate: unknown mode "${mode}" (${MODES.join(' | ')})`);
  const re = toRegex(spec.match || '**');
  const m = spec.method && String(spec.method).toUpperCase();
  const hit = (req) => re.test(req.url()) && (!m || req.method() === m);
  let request = null; let received = null; let reachedServer = false;
  const grab = async (req) => {
    const h = await req.allHeaders().catch(() => req.headers());
    request = { method: req.method(), url: req.url(), headers: h, body: parse(req.postData(), h['content-type']) };
  };
  const ct = spec.contentType || (typeof spec.body === 'string' ? 'text/plain' : 'application/json');
  const bodyText = spec.body === undefined ? '' : typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body);
  const handler = async (route) => {
    const req = route.request();
    if (!hit(req)) return route.fallback();
    if (request) return route.fallback();   // only the first matching request is simulated
    await grab(req);
    if (mode === 'respond') {
      await route.fulfill({ status: spec.status || 500, contentType: ct, headers: spec.responseHeaders, body: bodyText });
      received = { kind: 'simulated response', status: spec.status || 500, headers: { 'content-type': ct, ...(spec.responseHeaders || {}) }, body: spec.body };
    } else if (mode === 'block') {
      await route.abort(NET_ERR.block);
      received = { kind: 'network error', error: 'net::ERR_BLOCKED_BY_CLIENT' };
    } else if (mode === 'drop') {
      const real = await route.fetch().catch((e) => ({ error: e }));   // the request reaches the server, the answer is lost
      reachedServer = !real.error;
      await route.abort(NET_ERR.drop);
      received = { kind: 'network error (response lost)', error: 'net::ERR_FAILED', serverStatus: real.error ? `fetch failed: ${real.error.message}` : real.status() };
    } else if (mode === 'headers') {
      const headers = { ...req.headers(), ...(spec.headers || {}) };
      request.headers = { ...request.headers, ...(spec.headers || {}) };
      reachedServer = true;
      const resp = await route.fetch({ headers }).catch((e) => ({ error: e }));
      if (resp.error) { await route.abort('failed'); received = { kind: 'network error', error: resp.error.message }; }
      else { await route.fulfill({ response: resp }); received = { kind: 'real response (changed request headers)', status: resp.status(), body: parse(await resp.text().catch(() => ''), resp.headers()['content-type']) }; }
    }
  };
  if (mode === 'offline') {
    const onReq = (req) => { if (!request && hit(req)) grab(req).catch(() => {}); };
    const onFail = (req) => { if (hit(req) && !received) received = { kind: 'network error', error: (req.failure() && req.failure().errorText) || 'net::ERR_INTERNET_DISCONNECTED' }; };
    pg.on('request', onReq); pg.on('requestfailed', onFail);
    await context.setOffline(true);
    try { await action(); await pg.waitForTimeout(spec.settleMs != null ? spec.settleMs : 800); } finally {
      await context.setOffline(false); pg.off('request', onReq); pg.off('requestfailed', onFail);
    }
    if (!received) received = { kind: 'network error', error: request ? 'net::ERR_INTERNET_DISCONNECTED' : '(no matching request was sent while offline)' };
  } else {
    await pg.route('**/*', handler);
    try {
      await action();
      const until = Date.now() + (spec.timeout || 15000);
      while (!received && Date.now() < until) await pg.waitForTimeout(100);
    } finally { await pg.unroute('**/*', handler).catch(() => {}); }
  }
  const setup = { mode, match: String(spec.match || '**'), method: m || '(any)', status: mode === 'respond' ? spec.status || 500 : undefined,
    body: mode === 'respond' ? spec.body : undefined, headers: mode === 'headers' ? spec.headers : undefined, source: spec.source || '',
    reachesServer: mode === 'drop' || mode === 'headers' };
  return { mode, setup, request, received, reachedServer };
}

const MODE_TEXT = {
  respond: 'Response override: the request is answered in the browser and does NOT reach the server',
  block: 'Request blocking: the request is cut before it leaves the browser',
  offline: 'Network offline: every request fails while the action runs',
  drop: 'Lost response: the request reaches the server, the answer is dropped',
  headers: 'Changed request headers: the changed request reaches the server',
};

function kv(obj) {
  const e = Object.entries(obj || {}).filter(([, v]) => v !== undefined && v !== '');
  return `<table>${e.map(([k, v]) => `<tr><th style="width:24%">${esc(k)}</th><td>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</td></tr>`).join('')}</table>`;
}

function simulateHtml(r, checks, caption) {
  const s = r.setup; const q = r.request; const x = r.received || {};
  const color = r.received && r.received.status >= 500 ? '#cf222e' : '#bf8700';
  return pageHtml(`
<div class="hd"><span class="tag" style="background:#8250df">DevTools action</span><span class="ttl">${esc(MODE_TEXT[s.mode])}</span></div>
${checks && checks.length ? `<h3>Checks</h3><table><tr><th>#</th><th>Check</th><th>Actual</th><th>Result</th></tr>${checks.map((c, i) => `<tr class="${c.ok ? 'ok' : 'ng'}"><td>${i + 1}</td><td>${esc(c.description)}</td><td>${esc(c.actual)}</td><td class="res ${c.ok ? 'ok' : 'ng'}">${c.ok ? 'OK' : 'NG'}</td></tr>`).join('')}</table>` : ''}
<h3>1. Set-up — what was overridden / blocked</h3>${kv({ Mode: s.mode, 'URL match': s.match, Method: s.method, 'Simulated status': s.status, 'Changed headers': s.headers && maskDeep(s.headers), 'Reaches the server': s.reachesServer ? 'yes (only this case\'s own test record)' : 'no', Source: s.source || (s.mode === 'respond' ? 'MISSING — not allowed (body must come from the docs / code)' : '') })}
${s.mode === 'respond' ? `<h3>Simulated body</h3><pre>${esc(s.body === undefined || s.body === '' ? '(empty body)' : pretty(s.body))}</pre>` : ''}
<h3>2. Real request the app sent</h3>${q ? `${kv({ Method: q.method, URL: q.url })}<h3>Request headers</h3>${kv(maskDeep(q.headers))}<h3>Payload</h3><pre>${esc(q.body === undefined || q.body === '' ? '(no payload)' : pretty(maskDeep(q.body)))}</pre>` : '<p class="meta">(no matching request was sent)</p>'}
<h3>3. What the app received</h3>${kv({ Kind: x.kind, Status: x.status, Body: s.mode === 'respond' ? 'the simulated body above' : undefined, Error: x.error, 'Server answered (not seen by the app)': x.serverStatus })}
${x.body !== undefined && s.mode !== 'respond' ? `<pre>${esc(pretty(maskDeep(x.body)))}</pre>` : ''}
<p class="meta">4. The screen result is in the next screenshot of this step.</p>`, caption);
}

// ------------------------------------------------------------------ tag check (GA / GTM / pixel / widget)
const ID_RES = [/\bG-[A-Z0-9]{4,}\b/g, /\bGTM-[A-Z0-9]{4,}\b/g, /\bUA-\d{4,}-\d+\b/g, /\bAW-\d{6,}\b/g, /\bDC-\d{6,}\b/g];

function normUrl(u, base) {
  if (!u) return null;
  try {
    const x = new URL(String(u).startsWith('//') ? 'https:' + u : u, base || 'https://x.invalid/');
    const q = [...x.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('&');
    return { host: x.host.toLowerCase(), path: x.pathname.replace(/\/+$/, '') || '/', query: q, key: `${x.host.toLowerCase()}${x.pathname.replace(/\/+$/, '')}` };
  } catch (_) { return { host: '', path: String(u), query: '', key: String(u) }; }
}

/** inline JS without formatting: quotes, whitespace, trailing semicolons */
function normJs(t) {
  return String(t || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/["`]/g, "'").replace(/\s+/g, '').replace(/;+/g, ';').replace(/;}/g, '}').replace(/^;|;$/g, '');
}

/** calls that carry meaning: gtag(...), fbq(...), dataLayer.push(...), ttq.load(...) */
function callsOf(js) {
  const n = normJs(js); const out = [];
  const re = /\b(gtag|fbq|ttq\.\w+|dataLayer\.push|_linkedin_partner_id=|clarity|hj)\(/g; let mm;
  while ((mm = re.exec(n))) {
    let depth = 0; let i = mm.index + mm[0].length - 1; const start = mm.index;
    for (; i < n.length; i++) { if (n[i] === '(') depth++; else if (n[i] === ')' && --depth === 0) break; }
    const call = n.slice(start, i + 1);
    if (!/^gtag\('js',/.test(call)) out.push(call);   // gtag('js', new Date()) carries no setting
  }
  // the GTM loader snippet: keep only its container id
  if (/gtm\.js/.test(n)) { const gtm = /'(GTM-[A-Z0-9]+)'/.exec(n); if (gtm) out.push(`gtm-loader(${gtm[1]})`); }
  return [...new Set(out)];
}

function idsOf(text) { const s = new Set(); for (const r of ID_RES) for (const m of String(text || '').match(r) || []) s.add(m); return [...s]; }

/** spec text → list of tags { kind: 'src'|'inline', src, js, calls, ids } */
function parseSpec(text) {
  const tags = []; const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(text))) {
    const src = (/\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(m[1]) || [])[1];
    if (src) tags.push({ kind: 'src', src, html: m[0], ids: idsOf(src) });
    if (m[2].trim()) tags.push({ kind: 'inline', js: m[2].trim(), html: m[0], calls: callsOf(m[2]), ids: idsOf(m[2]) });
  }
  if (!tags.length && String(text).trim()) tags.push({ kind: 'inline', js: String(text).trim(), html: String(text).trim(), calls: callsOf(text), ids: idsOf(text) });
  return tags;
}

/**
 * rendered: [{ i, src, text, html, inHead }] from the page (src as written in the DOM, resolved by the browser too).
 * opts: { placement: 'head'|'body', baseUrl }
 */
function tagCompare(specText, rendered, { placement, baseUrl } = {}) {
  const tags = parseSpec(specText); const rows = []; const used = new Set();
  const add = (part, spec, render, ok, note) => rows.push({ part, spec, render, ok, note });
  for (const t of tags) {
    if (t.kind === 'src') {
      const want = normUrl(t.src, baseUrl);
      const hits = rendered.filter((r) => r.src && normUrl(r.src, baseUrl).key === want.key);
      const same = hits.filter((r) => { const n = normUrl(r.src, baseUrl); return !want.query || want.query === n.query || want.query.split('&').every((kv) => n.query.split('&').includes(kv)); });
      same.forEach((r) => used.add(r.i));
      add('src host / path', `${want.host}${want.path}`, hits.length ? `${normUrl(hits[0].src, baseUrl).host}${normUrl(hits[0].src, baseUrl).path}` : '(not found)', hits.length > 0);
      if (want.query) add('src query (IDs)', want.query, hits.length ? normUrl(hits[0].src, baseUrl).query : '(not found)', same.length > 0);
      if (same.length > 1) add('loaded once', '1 tag', `${same.length} tags`, false, 'duplicate tag');
      if (placement && same.length) add(`placement of ${want.host}${want.path}`, placement, same[0].inHead ? 'head' : 'body', (placement === 'head') === !!same[0].inHead);
    } else {
      const inl = rendered.filter((r) => !r.src && r.text);
      for (const call of t.calls) {
        const hit = inl.filter((r) => callsOf(r.text).includes(call));
        hit.forEach((r) => used.add(r.i));
        const close = hit.length ? call : (inl.map((r) => callsOf(r.text).find((c) => c.split(',')[0] === call.split(',')[0] && c.slice(0, 5) === call.slice(0, 5))).find(Boolean) || '(not found)');
        add(/^gtm-loader/.test(call) ? 'GTM container' : /config/.test(call) ? 'config' : 'call', call, close, hit.length > 0);
        if (hit.length > 1) add('loaded once', '1 tag', `${hit.length} tags`, false, 'duplicate tag');
        if (placement && hit.length) add(`placement of ${call.slice(0, 40)}`, placement, hit[0].inHead ? 'head' : 'body', (placement === 'head') === !!hit[0].inHead);
      }
      if (!t.calls.length) {   // unknown snippet: compare the whole inline text without formatting
        const hit = inl.filter((r) => normJs(r.text).includes(normJs(t.js)));
        hit.forEach((r) => used.add(r.i));
        add('inline script (formatting ignored)', t.js.slice(0, 200), hit.length ? hit[0].text.slice(0, 200) : '(not found)', hit.length > 0);
      }
    }
  }
  const specIds = [...new Set(tags.flatMap((t) => t.ids))];
  const pageIds = [...new Set(rendered.flatMap((r) => idsOf(`${r.src || ''} ${r.text || ''}`)))];
  for (const id of specIds) add('ID', id, pageIds.includes(id) ? id : `(missing; page has: ${pageIds.join(', ') || 'none'})`, pageIds.includes(id));
  const other = pageIds.filter((x) => !specIds.includes(x) && specIds.some((s) => s.split('-')[0] === x.split('-')[0]));
  const notes = other.length ? [`Other IDs of the same kind on the page (not in the spec): ${other.join(', ')}`] : [];
  if (!tags.length) notes.push('The spec has no tag text — open question (never guess the tag).');
  return { rows, ok: tags.length > 0 && rows.every((r) => r.ok), notes, matched: [...used] };
}

function tagHtml({ spec, source, rendered, cmp, network, url }, caption) {
  const marked = new Set(cmp.matched);
  const dom = rendered.map((r) => `<div style="${marked.has(r.i) ? 'background:#fff8c5;outline:3px solid #d4a72c;outline-offset:-2px;' : 'color:#59636e;'}padding:3px 6px;margin:2px 0;border-radius:4px"><span class="meta">${r.inHead ? '&lt;head&gt;' : '&lt;body&gt;'} #${r.i + 1}${marked.has(r.i) ? ' ◀ tag' : ''}</span>\n${esc(r.html.length > 900 ? r.html.slice(0, 900) + ' …' : r.html)}</div>`).join('');
  return pageHtml(`
<div class="hd"><span class="tag" style="background:#0969da">Elements · script / tag check</span><span class="ttl">${esc(url || '')}</span>
<span class="tag" style="background:${cmp.ok ? '#1a7f37' : '#cf222e'}">${cmp.ok ? 'OK' : 'NG'}</span></div>
${cmp.ok ? '<p><b>Meaningful parts equal</b> — the rendered form differs only in formatting (attribute order, quotes, whitespace, nonce / data-* attributes, injected loader).</p>' : ''}
<h3>Meaningful parts — spec vs rendered</h3><table><tr><th>Part</th><th>Spec</th><th>Rendered</th><th>Result</th></tr>${cmp.rows.map((r) => `<tr class="${r.ok ? 'ok' : 'ng'}"><td>${esc(r.part)}</td><td>${esc(r.spec)}</td><td>${esc(r.render)}${r.note ? `\n(${esc(r.note)})` : ''}</td><td class="res ${r.ok ? 'ok' : 'ng'}">${r.ok ? 'equal' : 'different'}</td></tr>`).join('')}</table>
${cmp.notes.map((n) => `<p class="meta">⚠ ${esc(n)}</p>`).join('')}
<h3>Side by side</h3><table><tr><th style="width:50%">Spec${source ? ` — ${esc(source)}` : ''}</th><th>Rendered (tag nodes)</th></tr><tr><td><pre>${esc(spec)}</pre></td><td><pre>${esc(rendered.filter((r) => marked.has(r.i)).map((r) => r.html).join('\n') || '(not found)')}</pre></td></tr></table>
${network ? `<h3>Network — request of the tag</h3><table><tr><th>URL</th><th>Status</th></tr>${network.length ? network.map((n) => `<tr class="${n.status >= 200 && n.status < 300 || n.status === 0 ? 'ok' : 'ng'}"><td>${esc(n.url)}</td><td>${esc(n.status === 0 ? 'sent (status hidden by the browser)' : n.status)}</td></tr>`).join('') : '<tr class="ng"><td colspan="2">(no request matched)</td></tr>'}</table>` : ''}
<h3>Elements — every &lt;script&gt; on the page (tag nodes highlighted)</h3><pre>${dom || '(no script)'}</pre>`, caption);
}

/** read every script node of the page (Elements view) */
async function readScripts(pg) {
  return pg.evaluate(() => [...document.querySelectorAll('script')].map((s, i) => ({ i, src: s.getAttribute('src') ? s.src : null, srcAttr: s.getAttribute('src'),
    text: s.src ? '' : s.textContent, html: s.outerHTML, inHead: !!s.closest('head') })));
}

/** requests of the page so far, from resource timing (status where the browser exposes it) */
async function readNetwork(pg, match) {
  const re = toRegex(match);
  const list = await pg.evaluate(() => performance.getEntriesByType('resource').map((e) => ({ url: e.name, status: e.responseStatus || 0 })));
  return list.filter((x) => re.test(x.url));
}

module.exports = { simulate, simulateHtml, tagCompare, tagHtml, readScripts, readNetwork, parseSpec, callsOf, normJs, MODES };
