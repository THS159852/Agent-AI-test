'use strict';
/**
 * Multi-language check (JA / EN / VI) — only when the testcase asks to check a language / translation.
 * Switch the language the way the testcase says (language menu, ?lang=, Accept-Language…), then:
 *
 *   await ev.checkI18n(page.locator('main'), { lang: 'ja', allow: ['VL Test', 'Vietlink', 'OK'] });
 *
 * Finds, among the visible texts:
 *   - raw translation keys     label.submit, common.button_save, MSG_SAVE_OK, __key__, [missing "x" translation]
 *   - placeholders not filled  {0}, %s, %d, :attribute, {{name}}, ${name}
 *   - untranslated text        lang 'ja': English sentences (no kana / kanji);  'en': Japanese or Vietnamese text;
 *                              'vi': Japanese text
 *   - broken characters        mojibake (Ã, â€, �)
 *   - text cut off / overflowing its box (long translations), horizontal scroll of the page
 * Problems are outlined in red on one screenshot, one check row per kind; any problem → FAIL.
 * `allow`: words / texts that are fine in any language (brand names, test data, codes).
 */
module.exports = function install({ StepEvidence, hl, VerificationError, nowIso }) {
  const S = StepEvidence.prototype;

  S.checkI18n = async function checkI18n(scope, { lang, allow = [], ignore = [], maxItems = 15, label } = {}) {
    const L = String(lang || (this.tc && this.tc.lang) || '').toLowerCase().slice(0, 2);   // default: the language of this run
    if (!/^[a-z]{2}$/.test(L)) throw new Error("checkI18n: give lang ('ja', 'en', 'vi', 'zh', 'ko' …) or run with createRun({ languages })");
    // untranslated-text rules exist for ja / en / vi; keys, placeholders, mojibake and overflow are checked for every language
    // language names in a language switcher are written in their own language on purpose → never "not translated"
    allow = [...allow, '日本語', 'にほんご', 'English', 'Tiếng Việt', 'Tiếng Anh', 'Tiếng Nhật', '中文', '简体中文', '繁體中文', '한국어', 'ไทย', 'Français', 'Deutsch', 'Español', 'Bahasa Indonesia', 'Português', 'Italiano'];
    const root = scope ? scope.first() : this.page.locator('body');
    const found = await root.evaluate((rootEl, { L, allow, ignore }) => {
      const out = []; let id = 0;
      const allowRe = allow.length ? new RegExp(allow.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi') : null;
      const ignoreSel = ['[data-pw-evidence-overlay]', 'script', 'style', 'noscript', 'code', 'pre', ...ignore].join(',');
      const CJK = /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/;
      const VI = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
      const mark = (el, kind, text) => { const k = `i18n${(id += 1)}`; el.setAttribute('data-rt-i18n', k); out.push({ kind, text: text.slice(0, 120), key: k }); };
      const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
      const seen = new Set(); let n;
      while ((n = walker.nextNode())) {
        const el = n.parentElement; const raw = (n.nodeValue || '').trim();
        if (!el || !raw || el.closest(ignoreSel) || !visible(el)) continue;
        const t = allowRe ? raw.replace(allowRe, ' ').trim() : raw;
        if (!t) continue;
        if (/^[a-z][\w-]*(\.[a-z_][\w-]*){1,}$/i.test(t) && !/^\d|\.(com|jp|vn|net|org|html?|php|png|jpe?g)$/i.test(t) && /[a-z]/.test(t) && !/\s/.test(t)) { mark(el, 'Raw translation key', t); continue; }
        if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+){1,}$/.test(t) || /^__\w+__$/.test(t) || /translation missing|\[missing ["'].*["'] translation\]/i.test(t)) { mark(el, 'Raw translation key', t); continue; }
        if (/\{\d+\}|%[sd]\b|(^|\s):[a-z_]{3,}\b|\{\{[^}]*\}\}|\$\{[^}]*\}/.test(t)) { mark(el, 'Placeholder not filled', t); continue; }
        if (/Ã.|Â[\u00a0-\u00bf]|â€|�/.test(t)) { mark(el, 'Broken characters', t); continue; }
        const words = (t.match(/[A-Za-z]{2,}/g) || []);
        if (L === 'ja' && !CJK.test(t) && words.length >= 2 && words.join('').length >= 8) { mark(el, 'Not translated (English shown)', t); continue; }
        if (L === 'en' && CJK.test(t)) { mark(el, 'Not translated (Japanese shown)', t); continue; }
        if (L === 'en' && VI.test(t)) { mark(el, 'Not translated (Vietnamese shown)', t); continue; }
        if (L === 'vi' && CJK.test(t)) { mark(el, 'Not translated (Japanese shown)', t); continue; }
        if (!seen.has(el)) {
          seen.add(el);
          const s = getComputedStyle(el);
          if ((el.scrollWidth > el.clientWidth + 2 && s.overflowX !== 'visible') || (el.scrollHeight > el.clientHeight + 2 && s.overflowY === 'hidden' && el.clientHeight > 0)) mark(el, 'Text cut off', t);
        }
      }
      if (document.documentElement.scrollWidth > window.innerWidth + 2) out.push({ kind: 'Page scrolls horizontally', text: `${document.documentElement.scrollWidth}px > ${window.innerWidth}px`, key: null });
      return out;
    }, { L, allow: [].concat(allow), ignore: [].concat(ignore) });

    const kinds = ['Raw translation key', 'Placeholder not filled', 'Not translated', 'Broken characters', 'Text cut off', 'Page scrolls horizontally'];
    const targets = found.filter((f) => f.key).slice(0, 40).map((f) => this.page.locator(`[data-rt-i18n="${f.key}"]`));
    await this.screenshot(label || `Language check (${L.toUpperCase()})`, { highlight: targets, color: found.length ? hl.COLORS.fail : hl.COLORS.target });
    await this.page.evaluate(() => document.querySelectorAll('[data-rt-i18n]').forEach((e) => e.removeAttribute('data-rt-i18n'))).catch(() => {});
    const ts = nowIso();
    const bad = [];
    for (const k of kinds) {
      const items = found.filter((f) => f.kind.startsWith(k));
      const ok = !items.length;
      const actual = ok ? 'none' : items.slice(0, maxItems).map((i) => `"${i.text}"`).join(', ') + (items.length > maxItems ? ` … (+${items.length - maxItems})` : '');
      this.s.checks.push({ description: `${L.toUpperCase()}: ${k === 'Not translated' ? 'all texts translated' : `no ${k.toLowerCase()}`}`, ok, actual, detail: '', timestamp: ts });
      if (!ok) bad.push(`${k}: ${actual}`);
    }
    if (bad.length) throw new VerificationError(`Language ${L.toUpperCase()} — ${bad.join('; ')}`);
    return found;
  };
};
