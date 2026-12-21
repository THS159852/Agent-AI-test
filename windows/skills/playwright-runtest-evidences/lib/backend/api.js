'use strict';
/**
 * API calls with full request/response capture.
 *   callApi()     — send a request directly (shares cookies/session with the testcase browser context)
 *   captureApi()  — catch the request the UI sends while an action runs (click/submit), with payload + response
 * Both return the same shape (used by checks):
 *   { source, method, url, status, statusText, durationMs,
 *     request:  { method, url, query, headers, body },
 *     response: { status, statusText, headers, body } }
 */

const BINARY = /^(image|audio|video|font)\/|application\/(pdf|zip|octet-stream|x-|vnd\.)/i;

function parseBody(text, contentType) {
  if (text === undefined || text === null) return { body: undefined };
  if (/json/i.test(contentType || '') || /^\s*[[{]/.test(text)) {
    try { return { body: JSON.parse(text), bodyJson: JSON.parse(text) }; } catch (_) { /* not JSON */ }
  }
  if (/x-www-form-urlencoded/i.test(contentType || '')) {
    const o = {}; new URLSearchParams(text).forEach((v, k) => { o[k] = v; });
    return { body: o, bodyJson: o };
  }
  return { body: text };
}

function queryOf(url) {
  const q = {};
  try { new URL(url).searchParams.forEach((v, k) => { q[k] = v; }); } catch (_) { /* relative */ }
  return q;
}

async function readResponse(resp) {
  const headers = typeof resp.allHeaders === 'function' ? await resp.allHeaders().catch(() => resp.headers()) : resp.headers();
  const ct = headers['content-type'] || '';
  let body; let bodyJson; let raw = null;
  if (BINARY.test(ct)) {
    raw = await resp.body().catch(() => null);
    body = `(binary ${ct}, ${raw ? raw.length : '?'} bytes)`;
  } else {
    const text = await resp.text().catch(() => '');
    ({ body, bodyJson } = parseBody(text, ct));
  }
  return { status: resp.status(), statusText: resp.statusText(), headers, body, bodyJson, raw };
}

function shape(source, request, response, durationMs) {
  return {
    source, method: request.method, url: request.url, status: response.status, statusText: response.statusText, durationMs,
    request, response,
  };
}

/**
 * Direct call. spec: { method='GET', url, headers, params, json, data, form, multipart, timeout }
 * Relative URLs use the run's baseURL.
 */
async function callApi(requestContext, spec) {
  const method = (spec.method || 'GET').toUpperCase();
  const headers = { ...(spec.headers || {}) };
  const opts = { method, headers, params: spec.params, timeout: spec.timeout || 30000, failOnStatusCode: false, ignoreHTTPSErrors: true };
  let sentBody;
  if (spec.json !== undefined) { opts.data = spec.json; sentBody = spec.json; if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json'; }
  else if (spec.data !== undefined) { opts.data = spec.data; sentBody = spec.data; }
  else if (spec.form !== undefined) { opts.form = spec.form; sentBody = spec.form; headers['content-type'] = headers['content-type'] || 'application/x-www-form-urlencoded'; }
  else if (spec.multipart !== undefined) { opts.multipart = spec.multipart; sentBody = Object.fromEntries(Object.entries(spec.multipart).map(([k, v]) => [k, typeof v === 'object' && v && v.name ? `(file ${v.name})` : v])); }
  const t0 = Date.now();
  const resp = await requestContext.fetch(spec.url, opts);
  const durationMs = Date.now() - t0;
  const url = resp.url();
  const response = await readResponse(resp);
  const request = { method, url, query: queryOf(url), headers, body: sentBody, bodyJson: typeof sentBody === 'object' ? sentBody : undefined };
  return shape('direct', request, response, durationMs);
}

function toMatcher(match, method) {
  let fn;
  if (typeof match === 'function') fn = match;
  else if (match instanceof RegExp) fn = (req) => match.test(req.url());
  else if (typeof match === 'string' && match.includes('*')) {
    const re = new RegExp('^' + match.split('**').map((p) => p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$');
    fn = (req) => re.test(req.url());
  } else fn = (req) => req.url().includes(String(match));
  const m = method && method.toUpperCase();
  return (req) => (!m || req.method() === m) && fn(req);
}

/** Wait for the first request matching `match` triggered by `action()`; returns request + response. */
async function captureApi(page, match, action, { method, timeout = 20000 } = {}) {
  const matcher = toMatcher(match, method);
  const respPromise = page.waitForResponse((r) => matcher(r.request()), { timeout });
  respPromise.catch(() => {});
  await action();
  const resp = await respPromise;
  const req = resp.request();
  const reqHeaders = await req.allHeaders().catch(() => req.headers());
  const post = req.postData();
  const parsed = parseBody(post === null ? undefined : post, reqHeaders['content-type']);
  const request = { method: req.method(), url: req.url(), query: queryOf(req.url()), headers: reqHeaders, body: parsed.body, bodyJson: parsed.bodyJson };
  const response = await readResponse(resp);
  const t = req.timing();
  const durationMs = t && t.responseEnd > 0 ? Math.round(t.responseEnd) : null;
  return shape('captured', request, response, durationMs);
}

module.exports = { callApi, captureApi };
