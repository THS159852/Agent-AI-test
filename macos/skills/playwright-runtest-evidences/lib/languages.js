'use strict';
/**
 * Multi-language runs: every testcase runs once per language of the project (own context, video, evidence sub-folder),
 * like the device matrix. createRun({ languages: ['ja', 'en', 'vi'], languageSwitch }) or per case
 * run.case(id, fn, { languages: ['ja'] }), or a line "Languages: JA, EN" in the testcase (precondition / test data / title).
 *
 * languageSwitch — how the app picks the language (default 'locale'):
 *   'locale'                       browser locale + Accept-Language header (apps that follow the browser)
 *   { query: 'lang' }              goto('/page') → /page?lang=ja
 *   { path: '/{lang}' }            goto('/page') → /ja/page
 *   { cookie: 'locale', value: '{lang}' }          cookie set before the page opens
 *   { localStorage: 'i18nextLng', value: '{lang}' } localStorage set before the page opens
 *   'ui'                           the script switches it itself (language menu) using tc.lang
 * Several can be combined in an array. In the script: tc.lang ('ja'), tc.t({ ja: '保存しました', en: 'Saved' }).
 */
const LOCALES = { ja: 'ja-JP', en: 'en-US', vi: 'vi-VN', zh: 'zh-CN', ko: 'ko-KR', th: 'th-TH', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', id: 'id-ID', pt: 'pt-BR', it: 'it-IT' };
const NAMES = [
  ['ja', /^(ja|jp|jpn|japanese|日本語|日本|nhật|tiếng nhật|にほんご)$/i], ['en', /^(en|eng|english|英語|anh|tiếng anh)$/i],
  ['vi', /^(vi|vn|vie|vietnamese|tiếng việt|việt|ベトナム語)$/i], ['zh', /^(zh|cn|chinese|中文|中国語|简体中文|繁體中文|tiếng trung)$/i],
  ['ko', /^(ko|kr|korean|한국어|韓国語|tiếng hàn)$/i], ['th', /^(th|thai|ไทย|タイ語)$/i], ['fr', /^(fr|french|français)$/i],
  ['de', /^(de|german|deutsch)$/i], ['es', /^(es|spanish|español)$/i], ['id', /^(id|indonesian|bahasa indonesia)$/i],
];

function norm(x) {
  if (!x) return null;
  if (typeof x === 'object') { const code = String(x.code || x.lang || '').toLowerCase().slice(0, 2); return code ? { code, locale: x.locale || LOCALES[code] || code, label: x.label || code.toUpperCase() } : null; }
  const s = String(x).trim(); if (!s) return null;
  const m = NAMES.find(([, re]) => re.test(s));
  const code = m ? m[0] : /^[a-z]{2}([-_][A-Za-z]{2})?$/i.test(s) ? s.slice(0, 2).toLowerCase() : null;
  return code ? { code, locale: /^[a-z]{2}[-_][A-Za-z]{2}$/i.test(s) ? s.replace('_', '-') : LOCALES[code] || code, label: code.toUpperCase() } : null;
}
const parse = (list) => { const out = []; for (const x of [].concat(list || [])) { const n = norm(x); if (n && !out.some((o) => o.code === n.code)) out.push(n); } return out; };

/** "Languages: JA, EN" / "Ngôn ngữ: JA / EN" / "言語：日本語、英語" in the testcase text. */
function fromCase(c) {
  const text = [c.title, c.preconditions, c.testData, ...(c.steps || []).map((s) => `${s.action || ''} ${s.data || ''}`)].join('\n');
  const m = /(?:languages?|ngôn ngữ|言語)\s*[:：]\s*([^\n]+)/i.exec(text);
  return m ? parse(m[1].split(/[,/、・|]|\s+and\s+|\s+và\s+/).map((s) => s.trim()).filter(Boolean)) : [];
}

/** devices (or PC) × languages → run variants (same shape as a device: label, slug, contextOptions). */
function variants(devices, langs) {
  if (!langs.length) return devices;
  const base = devices.length ? devices : [null];
  const out = [];
  for (const b of base) for (const l of langs) {
    out.push({ ...(b || { name: 'PC', orientation: '', platform: 'PC', os: '', browser: '' }), lang: l.code, language: l,
      label: b ? `${b.label} · ${l.label}` : l.label, slug: b ? `${b.slug}_${l.code}` : l.code,
      contextOptions: { ...(b ? b.contextOptions : {}), locale: l.locale, extraHTTPHeaders: { 'Accept-Language': `${l.locale},${l.code};q=0.9` } } });
  }
  return out;
}

const fill = (v, lang) => String(v == null ? '{lang}' : v).replace(/\{lang\}/g, lang.code).replace(/\{locale\}/g, lang.locale);
const switches = (sw) => [].concat(sw || 'locale');

/** Cookie / localStorage switches, before the first page opens. */
async function applySwitch(context, baseURL, sw, lang) {
  for (const s of switches(sw)) {
    if (s && s.cookie && baseURL) await context.addCookies([{ name: s.cookie, value: fill(s.value, lang), url: new URL(baseURL).origin }]);
    if (s && s.localStorage) await context.addInitScript(({ k, v }) => { try { localStorage.setItem(k, v); } catch (_) { /* not allowed */ } }, { k: s.localStorage, v: fill(s.value, lang) });
  }
}

/** ?lang= / path prefix switches, applied to every ev.goto(). */
function rewriteUrl(url, sw, lang) {
  let u = String(url);
  for (const s of switches(sw)) {
    if (s && s.path) {
      const pre = fill(s.path, lang).replace(/\/$/, '');
      if (/^https?:/i.test(u)) { const x = new URL(u); if (!x.pathname.startsWith(pre + '/') && x.pathname !== pre) x.pathname = pre + x.pathname; u = x.toString(); }
      else if (!u.startsWith(pre + '/') && u !== pre) u = pre + (u.startsWith('/') ? u : '/' + u);
    }
    if (s && s.query) {
      const abs = /^https?:/i.test(u); const x = new URL(u, 'http://x');
      x.searchParams.set(s.query, fill(s.value, lang));
      u = abs ? x.toString() : x.pathname + x.search + x.hash;
    }
  }
  return u;
}

/** languageSwitch 'ui' (or { ui: true }): the script switches the language itself, first thing in the case. */
const needsUiSwitch = (sw) => switches(sw).some((s) => s === 'ui' || (s && s.ui));

module.exports = { needsUiSwitch, LOCALES, parse, fromCase, variants, applySwitch, rewriteUrl };
