'use strict';
/**
 * HTTP Basic Auth prompt for test environments (dev/stg sites protected by the browser's user/password dialog).
 *
 * At the start of a run a small form opens in Chrome; the user types the Basic Auth username + password there.
 * Site without Basic Auth → press Enter twice (both empty) to skip.
 * The values stay in memory only: never written to disk, logs, reports, evidence or the console.
 * Before tests start the entry is checked against baseURL: wrong (401) → asked again.
 */

const isLocal = (u) => { try { return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/i.test(new URL(u).hostname); } catch { return true; } };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function formHtml(origin, message, attempt) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Basic Auth — ${esc(origin)}</title>
<style>
 body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f3f4f6;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
 .box{background:#fff;border-radius:10px;box-shadow:0 4px 24px #0002;padding:28px 32px;width:440px}
 h2{margin:0 0 6px;font-size:19px} .o{color:#2563eb;word-break:break-all;font-size:14px;margin-bottom:14px}
 label{display:block;font-size:13px;color:#374151;margin:12px 0 4px} input{width:100%;box-sizing:border-box;padding:9px 10px;font-size:15px;border:1px solid #d1d5db;border-radius:6px}
 .hint{font-size:13px;color:#4b5563;background:#eff6ff;border-radius:6px;padding:9px 11px;margin-top:16px;line-height:1.5}
 .err{font-size:13px;color:#b91c1c;background:#fef2f2;border-radius:6px;padding:9px 11px;margin-bottom:10px}
 button{margin-top:16px;width:100%;padding:10px;font-size:15px;background:#2563eb;color:#fff;border:0;border-radius:6px;cursor:pointer}
</style></head><body><div class="box" id="f">
 <h2>Basic Auth${attempt > 1 ? ` (lần ${attempt})` : ''}</h2><div class="o">${esc(origin)}</div>
 ${message ? `<div class="err">${esc(message)}</div>` : ''}
 <label for="u">Username</label><input id="u" autocomplete="off" autofocus>
 <label for="p">Password</label><input id="p" type="password" autocomplete="new-password">
 <button type="button" id="ok">OK</button>
 <div class="hint">Trang <b>không có</b> Basic Auth → nhấn <b>Enter 2 lần</b> (để trống cả hai) để bỏ qua.<br>
 Giá trị chỉ giữ trong bộ nhớ của lần chạy này, không lưu file, không ghi vào report/evidence.</div>
</div><script>(()=>{
 const u=document.getElementById('u'),p=document.getElementById('p');
 // No <form>: nothing can navigate the page away; Enter in Username → Password, Enter in Password / OK → send.
 let sent=false;
 const send=()=>{if(sent)return;sent=true;const v=[u.value,p.value];u.value='';p.value='';
  document.body.innerHTML='<div class="box"><h2>Đang kiểm tra…</h2></div>';window.__basicAuthSubmit(v[0],v[1]);};
 // Enter works wherever the focus is: in Password (or on OK) → send, anywhere else → go to Password.
 document.addEventListener('keydown',e=>{if(e.key!=='Enter')return;e.preventDefault();
  const a=document.activeElement; if(a===p||a===document.getElementById('ok')) send(); else p.focus();});
 document.getElementById('ok').addEventListener('click',send);
 document.body.dataset.ready='1'; window.focus(); u.focus();
})();</script></body></html>`;
}

/** Status of baseURL with (or without) credentials: { status, basicChallenge } or { error }. */
async function probe(pw, url, creds) {
  const ctx = await pw.request.newContext({ ignoreHTTPSErrors: true, ...(creds ? { httpCredentials: creds } : {}) });
  try {
    const r = await ctx.get(url, { maxRedirects: 5, timeout: 20000, failOnStatusCode: false });
    const wa = r.headers()['www-authenticate'] || '';
    return { status: r.status(), basicChallenge: r.status() === 401 && /basic/i.test(wa) };
  } catch (e) {
    return { error: String((e && e.message) || e).split('\n')[0].slice(0, 200) };
  } finally { await ctx.dispose().catch(() => {}); }
}

/**
 * Ask for Basic Auth in a browser form until the entry works (or the user skips on a site without Basic Auth).
 * Returns { username, password, origin } or null (no Basic Auth). Throws on timeout / too many attempts.
 */
async function promptBasicAuth({ pw, browserType, launchOptions, browser, baseURL, timeoutMs = 10 * 60 * 1000, maxAttempts = 5 }) {
  const origin = new URL(baseURL).origin;
  // The prompt needs a visible window even when the run itself is headless.
  let ownBrowser = null;
  if (!browser || (launchOptions && launchOptions.headless)) {
    ownBrowser = await browserType.launch({ ...(launchOptions || {}), headless: false });
  }
  const ctx = await (ownBrowser || browser).newContext({ viewport: { width: 760, height: 620 } });
  const deadline = Date.now() + timeoutMs;
  try {
    let waiter = null;
    await ctx.exposeBinding('__basicAuthSubmit', (_src, u, p) => { if (waiter) waiter({ u: String(u || ''), p: String(p || '') }); });
    const page = await ctx.newPage();
    let message = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await page.setContent(formHtml(origin, message, attempt));
      await page.bringToFront().catch(() => {});
      console.log(`🔐 Basic Auth: waiting for input in the browser window (${origin}) — Enter twice to skip`);
      const left = deadline - Date.now();
      if (left <= 0) break;
      let timer;
      const entry = await Promise.race([
        new Promise((res) => { waiter = res; }),
        new Promise((res) => { timer = setTimeout(() => res(null), left); }),
        new Promise((res) => page.once('close', () => res('closed'))),
      ]);
      clearTimeout(timer); waiter = null;
      if (entry === null) break;
      if (entry === 'closed') throw Object.assign(new Error('Basic Auth window was closed before input'), { name: 'BlockedError' });

      if (!entry.u && !entry.p) {
        const r = await probe(pw, baseURL, null);
        if (r.basicChallenge) { message = `Trang này yêu cầu Basic Auth — hãy nhập username và password. Còn ${maxAttempts - attempt} lần.`; continue; }
        console.log('🔓 Basic Auth: skipped (site does not ask for it)');
        return null;
      }
      const creds = { username: entry.u, password: entry.p, origin };
      const r = await probe(pw, baseURL, creds);
      if (r.status === 401) { message = `Sai username hoặc password (401). Vừa nhập: username "${entry.u}", password ${[...entry.p].length} ký tự. Kiểm tra bộ gõ tiếng Việt (Unikey/EVKey) đang tắt. Còn ${maxAttempts - attempt} lần.`; continue; }
      if (r.error) console.log(`⚠️  Basic Auth: could not verify (${r.error}) — continuing with the values entered`);
      else console.log(`🔓 Basic Auth: OK (HTTP ${r.status})`);
      return creds;
    }
    throw Object.assign(new Error(Date.now() >= deadline ? 'Basic Auth was not entered in time' : `Basic Auth failed after ${maxAttempts} attempts`), { name: 'BlockedError' });
  } finally {
    await ctx.close().catch(() => {});
    if (ownBrowser) await ownBrowser.close().catch(() => {});
  }
}

module.exports = { promptBasicAuth, isLocal, probe };
