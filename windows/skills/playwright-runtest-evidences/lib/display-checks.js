'use strict';
/**
 * CMS → front UI checks:
 *   tc.openPage(url, { fresh })        second page (front site / guest) in the same testcase
 *   ev.onPage(page)                     use any helper on that page
 *   ev.expectListItem(list, match, …)   the created record is in the CMS list, column by column
 *   ev.checkDisplay(scope, …)           data shown correctly: expected values visible, no placeholder/garbage text,
 *                                       no broken image, not cut off, no horizontal overflow
 *   ev.expectNoPageErrors(…)            no console error / JS exception / failed request (4xx-5xx) on the pages
 *   ev.compareData(title, sources, …)   same values in CMS, API, front UI, DB (one table image)
 */
const fs = require('fs');
const path = require('path');

const BAD_TEXT = [
  ['undefined', /(^|[\s:(>"'])undefined($|[\s)<,."'])/],
  ['null', /(^|[\s:(>"'])null($|[\s)<,."'])/],
  ['NaN', /(^|[\s:(>"'$¥€£])NaN($|[\s)<,.%"'])/],
  ['[object Object]', /\[object Object\]/],
  ['Invalid Date', /Invalid Date/],
  ['template not rendered ({{ }})', /\{\{[^}]*\}\}|\$\{[^}]*\}/],
  ['escaped HTML shown (&lt; &amp; …)', /&(lt|gt|amp|quot|#\d+);/],
  ['broken encoding (Ã â€ �)', /Ã.|Â[\u00a0-\u00bf]|â€|�/],
];

module.exports = function install({ CaseRun, StepEvidence, backend, hl, BlockedError, VerificationError, nowIso, shortError }) {
  const S = StepEvidence.prototype;
  const C = CaseRun.prototype;
  const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const norm = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/\s+/g, ' ').trim();

  // ---- page issues (console errors, JS exceptions, failed requests), collected for every page of the testcase ----
  C._watchPage = function _watchPage(page, name) {
    if (!page || page.__rtWatched) return;
    page.__rtWatched = true;
    const add = (kind, text) => (this.pageIssues = this.pageIssues || []).push({ at: Date.now(), time: nowIso(), page: name || 'main', url: page.url(), kind, text: String(text).slice(0, 400) });
    page.on('console', (m) => { if (m.type() === 'error') add('console error', m.text()); });
    page.on('pageerror', (e) => add('JS exception', e && e.message ? e.message : e));
    page.on('requestfailed', (r) => { const f = r.failure(); if (!/ERR_ABORTED/.test(f ? f.errorText : '')) add('request failed', `${r.method()} ${r.url()} — ${f ? f.errorText : ''}`); });
    page.on('response', (r) => { if (r.status() >= 400 && !/favicon\.ico/.test(r.url())) add(`HTTP ${r.status()}`, `${r.request().method()} ${r.url()}`); });
  };

  /**
   * Open another page in this testcase — e.g. the front site after creating data in the CMS.
   *   const front = await tc.openPage('https://www.example.com/news', { fresh: true });   // fresh = guest (no CMS login)
   *   await tc.step(3, async (ev) => { const f = ev.onPage(front); await f.checkDisplay(...); });
   * fresh: new browser context (no cookies/login; Basic Auth kept). Default: new tab in the same context.
 * baseURL: for relative URLs of a fresh context (default: the run's baseURL). Give a full URL for another site.
   */
  C.openPage = async function openPage(url, { fresh = false, name, baseURL, contextOptions = {} } = {}) {
    let page;
    if (fresh) {
      const browser = this.context.browser();
      if (!browser) throw new BlockedError('openPage({ fresh }) needs a launched browser');
      const ctx = await browser.newContext({ viewport: (this.page.viewportSize && this.page.viewportSize()) || { width: 1366, height: 768 }, ignoreHTTPSErrors: true, baseURL: baseURL || this.run.opts.baseURL,
        ...(this.run.opts.contextOptions || {}), ...(this.device ? this.device.contextOptions : {}), ...(this.basicAuth ? { httpCredentials: this.basicAuth } : {}), ...contextOptions });
      (this.extraContexts = this.extraContexts || []).push(ctx);
      page = await ctx.newPage();
    } else page = await this.context.newPage();
    await require('./mask').installMask(page, this.run.opts);
    this._watchPage(page, name || (fresh ? 'front (guest)' : 'tab 2'));
    if (url) {
      try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) { throw new BlockedError(`Cannot open ${url}: ${shortError(e)}`); }
    }
    return page;
  };

  /** Same helpers, on another page (screenshots keep numbering in the same step). */
  S.onPage = function onPage(page) {
    const e = Object.create(this);
    e.page = page;
    return e;
  };

  /**
   * The record created in the CMS is in the list: finds the row containing `match` (e.g. the VL Test title),
   * highlights it and checks the columns. Tables map columns by header text; other lists check that the row
   * contains each value.
   *   await ev.expectListItem(page.locator('table'), 'VL Test Spring campaign', {
   *     columns: { Title: 'VL Test Spring campaign', Status: 'Published', Category: 'News' },
   *     search: { input: page.getByPlaceholder('Search'), value: 'VL Test Spring campaign' } });
   */
  S.expectListItem = async function expectListItem(list, match, { columns = {}, row: rowSelector, search, timeout = 15000, description } = {}) {
    timeout = Math.round(timeout * ((this.tc && this.tc.timeoutScale) || 1));   // longer waits on a retry
    if (search && search.input) {
      await this.fill(search.input, search.value || String(match), { label: 'Search' });
      await search.input.press('Enter').catch(() => {});
      if (search.button) await this.click(search.button, { screenshot: false, label: 'Search' });
      await this.page.waitForTimeout(800);
    }
    const isTable = await list.first().evaluate((el) => el.tagName === 'TABLE' || !!el.querySelector('table')).catch(() => false);
    const rows = rowSelector ? list.locator(rowSelector) : isTable ? list.locator('tbody tr, tr:not(:has(th))') : list.locator(':scope > *');
    const row = rows.filter({ hasText: match instanceof RegExp ? match : String(match) }).first();
    let found = false;
    try { await row.waitFor({ state: 'visible', timeout }); found = true; } catch (_) { found = false; }
    if (!found) {
      await this.screenshot(`FAILED: row "${match}" not in the list`, { highlight: list.first(), color: hl.COLORS.fail }).catch(() => {});
      this._check(description || `List shows "${match}"`, false, 'not found in the list');
    }
    await row.scrollIntoViewIfNeeded().catch(() => {});
    const results = [];
    let headers = [];
    if (isTable && Object.keys(columns).length) {
      headers = await list.first().evaluate((el) => {
        const t = el.tagName === 'TABLE' ? el : el.querySelector('table');
        const hr = t.querySelector('thead tr') || t.querySelector('tr');
        return [...hr.children].map((c) => c.innerText.replace(/\s+/g, ' ').trim());
      }).catch(() => []);
    }
    const cells = await row.evaluate((r) => [...r.children].map((c) => c.innerText.replace(/\s+/g, ' ').trim())).catch(() => []);
    const rowText = (await row.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    for (const [col, want] of Object.entries(columns)) {
      const idx = headers.findIndex((h) => h.toLowerCase() === col.toLowerCase());
      const idx2 = idx >= 0 ? idx : headers.findIndex((h) => h.toLowerCase().includes(col.toLowerCase()));
      const actual = idx2 >= 0 ? cells[idx2] : rowText;
      const ok = want instanceof RegExp ? want.test(actual) : norm(actual).includes(norm(want));
      results.push({ description: `${col}: ${want}`, ok, actual: idx2 >= 0 ? actual : `(column not found) row: ${rowText.slice(0, 120)}` });
    }
    const bad = results.filter((r) => !r.ok);
    await this.screenshot(`${bad.length ? 'FAILED' : 'Verified'}: list row "${match}"`, { highlight: row, color: bad.length ? hl.COLORS.fail : hl.COLORS.target });
    this.s.checks.push({ description: description || `List shows "${match}"`, ok: true, actual: rowText.slice(0, 200), detail: '', timestamp: nowIso() });
    for (const r of results) this.s.checks.push({ description: `List row — ${r.description}`, ok: r.ok, actual: r.actual, detail: '', timestamp: nowIso() });
    if (bad.length) throw new VerificationError(bad.map((r) => `List row — ${r.description} — actual: ${r.actual}`).join('; '));
    return { row, cells, headers, text: rowText };
  };

  /**
   * Is the data displayed correctly? Checks inside `scope` (default: whole page):
   *  - every expected value is visible (texts / values)
   *  - no placeholder or garbage text (undefined, null, NaN, [object Object], Invalid Date, {{ }}, &lt;, Ã…)
   *  - no broken image; expected values are not cut off (overflow/ellipsis); no horizontal page overflow
   * Problems are outlined in red in the screenshot.
   *   await ev.checkDisplay(page.locator('article'), { texts: ['VL Test Spring campaign', '2026/12/25'] });
   */
  S.checkDisplay = async function checkDisplay(scope, { texts = [], allowTruncated = false, ignore = [], label = 'Displayed data', fullPage = false } = {}) {
    const root = scope || this.page.locator('body');
    await root.first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const want = [].concat(texts).map(String);
    const ign = [].concat(ignore).map((x) => (x instanceof RegExp ? x.source : String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const info = await root.first().evaluate((el, { want, bad, ign }) => {
      const out = { missing: [], truncated: [], badText: [], brokenImg: [], overflowX: false };
      const ignRe = ign.length ? new RegExp(ign.join('|')) : null;
      const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      const text = el.innerText.replace(/\s+/g, ' ');
      const mark = (e, why) => { e.setAttribute('data-rt-problem', why); };
      for (const t of want) {
        if (!text.includes(t.replace(/\s+/g, ' '))) { out.missing.push(t); continue; }
        // smallest element holding the full value → cut off?
        const all = [...el.querySelectorAll('*')].filter((e) => vis(e) && e.innerText && e.innerText.replace(/\s+/g, ' ').includes(t.replace(/\s+/g, ' ')));
        const leaf = all.filter((e) => ![...e.children].some((c) => all.includes(c))).pop();
        if (leaf && (leaf.scrollWidth > leaf.clientWidth + 1 || leaf.scrollHeight > leaf.clientHeight + 2) && /hidden|clip/.test(getComputedStyle(leaf).overflow + getComputedStyle(leaf).overflowX + getComputedStyle(leaf).overflowY)) {
          out.truncated.push(t); mark(leaf, 'truncated');
        }
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const p = n.parentElement; if (!p || !vis(p) || /^(SCRIPT|STYLE|NOSCRIPT|CODE|PRE|TEXTAREA)$/.test(p.tagName)) continue;
        const s = ` ${n.textContent} `;
        for (const [name, src, flags] of bad) {
          const re = new RegExp(src, flags);
          if (re.test(s) && !(ignRe && ignRe.test(s))) { out.badText.push(`${name}: "${n.textContent.trim().slice(0, 80)}"`); mark(p, name); }
        }
      }
      for (const img of el.querySelectorAll('img')) {
        if (!vis(img)) continue;
        if (img.complete && img.naturalWidth === 0) { out.brokenImg.push(img.currentSrc || img.src || '(no src)'); mark(img, 'broken image'); }
      }
      out.overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
      return out;
    }, { want, bad: BAD_TEXT.map(([n, r]) => [n, r.source, r.flags]), ign }).catch((e) => ({ error: e.message }));
    if (info.error) throw new BlockedError(`checkDisplay: ${info.error}`);
    const problems = this.page.locator('[data-rt-problem]');
    const n = await problems.count();
    const marks = []; for (let i = 0; i < Math.min(n, 30); i++) marks.push(problems.nth(i));
    const allOk = !info.missing.length && !info.badText.length && !info.brokenImg.length && !info.overflowX && (allowTruncated || !info.truncated.length);
    await this.screenshot(`${allOk ? 'Verified' : 'Display problems'}: ${label}`, { highlight: [root.first(), ...marks], color: allOk ? hl.COLORS.target : hl.COLORS.fail, fullPage });
    await this.page.evaluate(() => document.querySelectorAll('[data-rt-problem]').forEach((e) => e.removeAttribute('data-rt-problem'))).catch(() => {});
    const rows = [];
    want.forEach((t) => rows.push([`${label}: "${t}" is displayed`, !info.missing.includes(t), info.missing.includes(t) ? 'not displayed' : 'displayed']));
    rows.push([`${label}: no placeholder / garbage text`, !info.badText.length, info.badText.slice(0, 5).join('; ') || 'none']);
    rows.push([`${label}: no broken image`, !info.brokenImg.length, info.brokenImg.slice(0, 3).join('; ') || 'none']);
    rows.push([`${label}: values not cut off`, allowTruncated || !info.truncated.length, info.truncated.length ? `cut off: ${info.truncated.join('; ')}${allowTruncated ? ' (allowed)' : ''}` : 'none']);
    rows.push([`${label}: no horizontal overflow`, !info.overflowX, info.overflowX ? 'page wider than the window' : 'none']);
    const ts = nowIso();
    rows.forEach(([d, ok, a]) => this.s.checks.push({ description: d, ok, actual: a, detail: '', timestamp: ts }));
    const bad = rows.filter((r) => !r[1]);
    if (bad.length) throw new VerificationError(bad.map((r) => `${r[0]} — actual: ${r[2]}`).join('; '));
    return info;
  };

  /**
   * No console error, JS exception, failed request or HTTP 4xx/5xx on the testcase pages (since the step started, or
   * the whole testcase with { since: 'case' }). The list is saved as page-errors.txt.
   */
  S.expectNoPageErrors = async function expectNoPageErrors({ since = 'step', ignore = [], kinds, description = 'No console error / JS exception / failed request on the page' } = {}) {
    const from = since === 'case' ? 0 : (this.s.startedAtMs || 0);
    const ign = [].concat(ignore).map((x) => (x instanceof RegExp ? x : new RegExp(String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))));
    const list = (this.tc.pageIssues || []).filter((i) => i.at >= from && (!kinds || kinds.some((k) => i.kind.startsWith(k))) && !ign.some((re) => re.test(`${i.kind} ${i.text}`)));
    if (list.length) {
      const f = `step_${String(this.s.no).padStart(2, '0')}_page-errors.txt`;
      fs.writeFileSync(path.join(this.tc.dir, f), list.map((i) => `${i.time}  [${i.page}] ${i.kind}: ${i.text}\n   on ${i.url}`).join('\n') + '\n');
      this.s.evidences.push(f);
    }
    this._check(description, list.length === 0, list.length ? `${list.length} issue(s): ${list.slice(0, 3).map((i) => `${i.kind}: ${i.text.slice(0, 100)}`).join(' | ')}` : 'none');
    return list;
  };

  /**
   * Same data everywhere: compares the fields across sources (CMS, API, front UI, DB…) in one evidence table.
   *   await ev.compareData('Article', { CMS: cmsValues, API: res.response.body.data, 'Front UI': { title: await h1.innerText() }, DB: q.rows[0] },
   *     ['title', 'status', { field: 'publishDate', DB: 'publish_date' }]);
   * A field may name the key per source ({ field, API: 'data.title', DB: 'title' }); dotted paths are allowed.
   * Values are compared as trimmed text (normalize: function to change it). Missing in a source = not compared.
   */
  S.compareData = async function compareData(title, sources, fields, { normalize } = {}) {
    const get = (o, p) => String(p).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean).reduce((a, k) => (a == null ? undefined : a[k]), o);
    const names = Object.keys(sources);
    const nf = normalize || norm;
    const results = []; const table = [];
    for (const f of [].concat(fields)) {
      const spec = typeof f === 'string' ? { field: f } : f;
      const vals = names.map((n) => { const v = get(sources[n], spec[n] || spec.field); return v === undefined ? undefined : v; });
      const present = vals.filter((v) => v !== undefined);
      const ok = present.length > 0 && present.every((v) => nf(v) === nf(present[0]));
      table.push({ field: spec.field, vals, ok });
      results.push({ description: `${title} — ${spec.field} is the same in ${names.filter((n, i) => vals[i] !== undefined).join(', ')}`, path: spec.field, op: '=', expected: norm(present[0]).slice(0, 80), actual: ok ? 'same' : names.map((n, i) => `${n}: ${vals[i] === undefined ? '—' : norm(vals[i]).slice(0, 60)}`).join(' | '), ok, sensitive: backend.checks.isSensitiveKey(spec.field) });
    }
    const mask = (field, v) => (backend.checks.isSensitiveKey(field) ? '***' : v === undefined ? '—' : norm(v));
    const html = backend.render.page(`
<div class="hd"><span class="tag" style="background:#6f42c1">DATA</span><span class="ttl">${esc(title)} — same data in ${esc(names.join(' / '))}</span></div>
<h3>Comparison</h3><table><tr><th>Field</th>${names.map((n) => `<th>${esc(n)}</th>`).join('')}<th>Result</th></tr>${table.map((r) => `
<tr class="${r.ok ? 'ok' : 'ng'}"><td>${esc(r.field)}</td>${r.vals.map((v) => `<td>${esc(mask(r.field, v))}</td>`).join('')}<td class="res ${r.ok ? 'ok' : 'ng'}">${r.ok ? 'OK' : 'NG'}</td></tr>`).join('')}</table>`, this._caption('DATA'));
    const json = JSON.stringify({ title, fields: table.map((r) => ({ field: r.field, ok: r.ok, ...Object.fromEntries(names.map((n, i) => [n, mask(r.field, r.vals[i])])) })) }, null, 2);
    await this._backend(html, [{ suffix: 'compare.json', content: json }], results, `${title}: CMS / API / UI / DB comparison`);
    return table;
  };
};
