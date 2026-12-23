#!/usr/bin/env node
/**
 * Which languages does the project have? Looks at the page and (optionally) the source code.
 *   node detect-languages.js <url> [--src <source folder>] [--user u --pass p]   (Basic Auth only if the site asks)
 * Prints: <html lang>, hreflang alternates, language switcher candidates (links / buttons / select options with a
 * language name or code), ?lang= / /ja/ style URLs, and locale files in the source (locales/ja.json, lang/en/…, *.po).
 * Use the result to fill createRun({ languages, languageSwitch }) and the testcase language coverage.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { loadPlaywright } = require('../lib/deps');

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:/i.test(a));
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const LANG_WORD = /^(日本語|english|tiếng việt|中文|简体中文|繁體中文|한국어|ไทย|français|deutsch|español|bahasa indonesia|ja|jp|en|vi|vn|zh|cn|ko|kr|th|fr|de|es|id)$/i;

function scanSource(dir) {
  const found = new Map(); const SKIP = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', '.next']);
  const walk = (d, depth) => {
    if (depth > 7) return;
    let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of list) {
      if (SKIP.has(e.name)) continue;
      const f = path.join(d, e.name);
      const parent = path.basename(d).toLowerCase();
      if (e.isDirectory()) {
        if (/^(locales?|lang|langs|i18n|translations?|messages)$/i.test(parent) && /^[a-z]{2}([-_][A-Za-z]{2})?$/.test(e.name)) found.set(e.name, f);
        walk(f, depth + 1);
      } else if (/^(locales?|lang|langs|i18n|translations?|messages)$/i.test(parent) && /^([a-z]{2}([-_][A-Za-z]{2})?)\.(json|ya?ml|js|ts|php|po|properties)$/i.test(e.name)) {
        found.set(e.name.replace(/\..*$/, ''), f);
      } else if (/\.(po|xlf|arb)$/i.test(e.name)) found.set(e.name, f);
    }
  };
  walk(dir, 0);
  return [...found.entries()];
}

(async () => {
  if (!url && !opt('--src')) { console.log('Usage: node detect-languages.js <url> [--src <source folder>]'); process.exit(1); }
  if (url) {
    const pw = loadPlaywright();
    let browser;
    for (const o of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) { try { browser = await pw.chromium.launch({ headless: true, ...o }); break; } catch (_) { /* next */ } }
    if (!browser) { console.error('No browser could be started.'); process.exit(2); }
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, ...(opt('--user') ? { httpCredentials: { username: opt('--user'), password: opt('--pass') || '' } } : {}) });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 60000 }).catch((e) => console.error(`⚠️  ${String(e.message).split('\n')[0]}`));
    const info = await page.evaluate((src) => {
      const re = new RegExp(src, 'i');
      const txt = (e) => (e.innerText || e.textContent || '').trim();
      const sw = [];
      for (const e of document.querySelectorAll('a, button, [role="menuitem"], [role="option"], option, li')) {
        const t = txt(e); if (t && t.length <= 20 && re.test(t)) sw.push(`${e.tagName.toLowerCase()}: "${t}"${e.getAttribute('href') ? ` → ${e.getAttribute('href')}` : ''}`);
      }
      return {
        htmlLang: document.documentElement.getAttribute('lang') || '',
        hreflang: [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => `${l.getAttribute('hreflang')} → ${l.getAttribute('href')}`),
        switcher: [...new Set(sw)].slice(0, 30),
        urlStyle: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).filter((h) => /[?&](lang|locale|hl|language)=|^\/(ja|en|vi|zh|ko)(\/|$)/i.test(h)).slice(0, 10),
        storage: Object.keys(localStorage).filter((k) => /lang|locale|i18n/i.test(k)).map((k) => `${k}=${localStorage.getItem(k)}`),
      };
    }, LANG_WORD.source);
    const cookies = (await ctx.cookies()).filter((c) => /lang|locale|i18n/i.test(c.name)).map((c) => `${c.name}=${c.value}`);
    console.log(`🌐 ${url}`);
    console.log(`   <html lang>: ${info.htmlLang || '-'}`);
    console.log(`   hreflang: ${info.hreflang.join(' | ') || '-'}`);
    console.log(`   language switcher candidates: ${info.switcher.length ? '\n     ' + info.switcher.join('\n     ') : '-'}`);
    console.log(`   language URLs (?lang= / /ja/): ${info.urlStyle.join(' | ') || '-'}`);
    console.log(`   cookies: ${cookies.join(' | ') || '-'} · localStorage: ${info.storage.join(' | ') || '-'}`);
    await browser.close();
  }
  if (opt('--src')) {
    const files = scanSource(opt('--src'));
    console.log(`📁 locale files in ${opt('--src')}: ${files.length ? '\n     ' + files.map(([k, f]) => `${k}  (${f})`).join('\n     ') : '-'}`);
  }
})();
