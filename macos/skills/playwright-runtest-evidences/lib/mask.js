'use strict';
/**
 * Hide secrets on the tested pages, so they never appear in screenshots or videos:
 *   - password fields, and fields whose name / id / label / placeholder says password, token, secret, API key,
 *     access key, private key, client secret, OTP (when they hold a value)
 *   - secret-looking text on the page: JWT (eyJ…), "Bearer …", AWS keys (AKIA… / ASIA…), sk_live_… / ghp_… style
 *     keys, and "password: …" / "token=…" / "api_key: …" values
 * Everything else (dummy test data) stays visible. The page itself is not changed: grey boxes are drawn on a
 * separate overlay layer (data-pw-evidence-overlay) above the secret.
 * On by default; createRun({ maskSecrets: false }) turns it off.
 */

function maskInitScript() {
  return () => {
    if (window.__PW_EV_MASK__) return;
    window.__PW_EV_MASK__ = true;
    const FIELD = /pass(word|wd)?|pwd|token|secret|api[-_ ]?key|apikey|access[-_ ]?key|private[-_ ]?key|client[-_ ]?secret|credential|\botp\b|パスワード|mật khẩu/i;
    const TEXT = [
      /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,}/g,
      /\bBearer\s+[\w.~+/-]{12,}=*/gi,
      /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
      /\b(sk|pk|rk)_(live|test)_\w{10,}/g,
      /\b(ghp|gho|ghs|github_pat|xoxb|xoxp)[-_][\w-]{10,}/g,
      // "token: value" → only the value is covered (group 3)
      /\b(password|passwd|pwd|token|secret|api[_ -]?key|access[_ -]?key|private[_ -]?key|client[_ -]?secret)(\s*[:=]\s*["']?)([^\s"'<>,;]{4,})/gi,
    ];
    let box = null; let pending = false;
    const draw = () => {
      pending = false;
      if (!document.body) return;
      if (!box || !box.isConnected) {
        box = document.createElement('div');
        box.id = '__pw_ev_mask';
        box.setAttribute('data-pw-evidence-overlay', '1');
        Object.assign(box.style, { position: 'absolute', left: '0', top: '0', width: '0', height: '0', zIndex: '2147483646', pointerEvents: 'none' });
        document.documentElement.appendChild(box);
      }
      const rects = [];
      for (const e of document.querySelectorAll('input, textarea')) {
        const t = (e.type || '').toLowerCase();
        if (['hidden', 'checkbox', 'radio', 'submit', 'button', 'reset', 'file', 'image', 'range', 'color'].includes(t) || !e.value) continue;
        const hint = [e.name, e.id, e.getAttribute('autocomplete'), e.getAttribute('placeholder'), e.getAttribute('aria-label'),
          e.labels && e.labels[0] ? e.labels[0].textContent : ''].join(' ');
        if (t === 'password' || FIELD.test(hint)) rects.push(e.getBoundingClientRect());
      }
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n; let count = 0;
      while ((n = walker.nextNode()) && count < 8000) {
        count += 1;
        const s = n.nodeValue;
        if (!s || s.length < 8) continue;
        const p = n.parentElement;
        if (!p || p.closest('[data-pw-evidence-overlay], script, style, noscript, template')) continue;
        for (const re of TEXT) {
          re.lastIndex = 0; let m;
          while ((m = re.exec(s))) {
            const r = document.createRange();
            const start = m[3] !== undefined ? m.index + m[0].length - m[3].length : m.index;
            r.setStart(n, start); r.setEnd(n, m.index + m[0].length);
            for (const q of r.getClientRects()) rects.push(q);
          }
        }
      }
      box.textContent = '';
      for (const r of rects) {
        if (!r.width || !r.height) continue;
        const d = document.createElement('div');
        Object.assign(d.style, { position: 'absolute', left: `${r.left + window.scrollX - 1}px`, top: `${r.top + window.scrollY - 1}px`,
          width: `${r.width + 2}px`, height: `${r.height + 2}px`, background: '#5f6368', borderRadius: '3px',
          color: '#fff', font: '600 10px/1 system-ui, sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' });
        d.textContent = r.width > 46 && r.height > 10 ? 'masked' : '';
        box.appendChild(d);
      }
    };
    const later = () => { if (!pending) { pending = true; setTimeout(draw, 50); } };
    window.__PW_EV_MASK_DRAW__ = draw;
    const start = () => {
      new MutationObserver((ms) => { if (box && ms.every((m) => box.contains(m.target))) return; later(); })
        .observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['value', 'type', 'class', 'style', 'hidden'] });
      later();
    };
    addEventListener('input', later, true);
    addEventListener('change', later, true);
    addEventListener('scroll', later, true);
    addEventListener('resize', later);
    setInterval(later, 1000);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  };
}

/** Install on a page (before it navigates) unless createRun({ maskSecrets: false }). */
async function installMask(page, opts = {}) {
  if (!page || opts.maskSecrets === false || page.__rtMasked) return;
  page.__rtMasked = true;
  await page.addInitScript(maskInitScript());
  // redraw right before every screenshot (a value set by the page a moment ago is covered too)
  const shot = page.screenshot.bind(page);
  page.screenshot = async (o) => { await redrawMask(page); return shot(o); };
}

/** Redraw now (e.g. right before a screenshot after a programmatic change). */
async function redrawMask(page) {
  if (!page) return;
  await page.evaluate(() => { if (window.__PW_EV_MASK_DRAW__) window.__PW_EV_MASK_DRAW__(); }).catch(() => {});
}

/** Same text patterns, for strings written into reports (bug report text, notes). */
const SECRET_TEXT = [
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,}/g, '***'],
  [/\b(Bearer)\s+[\w.~+/-]{12,}=*/gi, '$1 ***'],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, '$1****************'],
  [/\b(sk|pk|rk)_(live|test)_\w{10,}/g, '$1_$2_***'],
  [/\b(password|passwd|pwd|token|secret|api[_ -]?key|access[_ -]?key|private[_ -]?key|client[_ -]?secret)(\s*[:=]\s*)["']?[^\s"'<>,;]{4,}/gi, '$1$2***'],
];
const maskText = (s) => SECRET_TEXT.reduce((t, [re, rep]) => t.replace(re, rep), String(s == null ? '' : s));

module.exports = { maskInitScript, installMask, redrawMask, maskText };
