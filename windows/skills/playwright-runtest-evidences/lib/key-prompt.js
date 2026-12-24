'use strict';
/**
 * Expired DB password / AWS key during a run → ask for the new one in a small Chrome form, then continue.
 *
 * Only when the key really fails: the form opens ONLY when AWS / the database answers "expired" or "authentication
 * failed" for the key in use. A key that does not expire is never asked again (no timer, no prompt every hour).
 *   1. ev.sql / ev.dbRecord / ev.aws / the AWS flow helpers get an "expired / authentication failed" error,
 *   2. a form opens in Chrome (like Basic Auth): the USER pastes the new key and presses Enter,
 *   3. it is checked (DB: SELECT 1 · AWS: sts get-caller-identity) — wrong → asked again,
 *   4. the same step runs again with it and the testcase goes on.
 * Not entered in time, window closed, or "Bỏ qua" → BLOCKED (later testcases on the same key are not asked again).
 *
 * The new key is NEVER stored: it stays in the memory of this run only (not written to any file, profile, log,
 * report, evidence, console or chat) and is used only for the DB / AWS checks of this run. The expired key is not kept
 * either. The next run starts again from the user's own setup (DB profile / AWS profile or shell credentials).
 */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Errors that mean "the key is no longer valid" (not network / SQL errors).
const DB_KEY_ERR = /28P01|password authentication failed|PAM authentication failed|ER_ACCESS_DENIED_ERROR|Access denied for user|authentication token.*expired|token.*has expired/i;
// "Unable to locate credentials" = no key on the machine yet → the same form asks for the first key (step 1 export the
// SRE block, step 2 sts get-caller-identity — done by the form, not in a terminal).
const AWS_MISSING = /Unable to locate credentials|Partial credentials found/i;
const AWS_KEY_ERR = /Unable to locate credentials|Partial credentials found|ExpiredToken|RequestExpired|InvalidClientTokenId|The security token included in the request is (invalid|expired)|Token has expired|SSO session.*(expired|invalid)|Error when retrieving token|UnrecognizedClientException|credentials.*expired/i;

const isKeyError = (kind, err) => {
  const t = `${(err && err.code) || ''} ${(err && err.message) || err || ''}`;
  // db: profile not set up / password empty (keyMissing, set by backend/db.js) or the password / token rejected
  return kind === 'db' ? !!(err && err.keyMissing) || DB_KEY_ERR.test(t) : AWS_KEY_ERR.test(t);
};

const AWS_NAMES = { aws_access_key_id: 'AWS_ACCESS_KEY_ID', aws_secret_access_key: 'AWS_SECRET_ACCESS_KEY', aws_session_token: 'AWS_SESSION_TOKEN',
  accesskeyid: 'AWS_ACCESS_KEY_ID', secretaccesskey: 'AWS_SECRET_ACCESS_KEY', sessiontoken: 'AWS_SESSION_TOKEN', region: 'AWS_REGION',
  // SRE / credential helpers often send the legacy name AWS_SECURITY_TOKEN (= session token)
  aws_security_token: 'AWS_SESSION_TOKEN', securitytoken: 'AWS_SESSION_TOKEN' };
const AWS_KEEP = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_REGION', 'AWS_DEFAULT_REGION'];
// AWS_CREDENTIAL_EXPIRATION and other lines of the block are read but not needed: the form opens only when AWS itself
// answers "expired", never on a timer.

/**
 * Parse what the user pasted for AWS: `export AWS_...=` (macOS/Linux), `set AWS_...=` (cmd), `$Env:AWS_...="…"`
 * (PowerShell), `aws_access_key_id = …` (credentials file) or the JSON of `aws sts assume-role` / get-session-token.
 */
function parseAws(text) {
  const out = {};
  const put = (k, v) => {
    const key = AWS_NAMES[String(k).toLowerCase()] || String(k).toUpperCase();
    if (AWS_KEEP.includes(key) && v) out[key] = String(v).trim();
  };
  const t = String(text || '').trim();
  try {
    const j = JSON.parse(t);
    const c = j.Credentials || j.credentials || j.roleCredentials || j;
    for (const [k, v] of Object.entries(c)) put(k, v);
  } catch (_) {
    for (const line of t.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+|set\s+|\$env:)?([A-Za-z_][\w]*)\s*[=:]\s*(.*?)\s*;?\s*$/i.exec(line);
      if (!m) continue;
      let v = m[2].replace(/,$/, '');
      if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
      put(m[1].replace(/^"|"$/g, ''), v);
    }
  }
  if (!out.AWS_REGION && out.AWS_DEFAULT_REGION) out.AWS_REGION = out.AWS_DEFAULT_REGION;
  if (out.AWS_SESSION_TOKEN) out.AWS_SECURITY_TOKEN = out.AWS_SESSION_TOKEN; // both names, so an old one in the shell never wins
  return out;
}

/**
 * DB form: engine, IP, port, database, user, password (+ SSL), pre-filled from the saved non-secret fields or a DBeaver
 * connection. Sends JSON. Only the password is empty each time.
 */
function dbFormHtml({ name, reason, message, attempt, prefill = {}, dbeaver = [], missing }) {
  const title = missing ? `Kết nối DB — ${name}` : `DB key / password hết hạn — ${name}`;
  const v = (k) => esc(prefill[k] === undefined || prefill[k] === null ? '' : prefill[k]);
  const eng = String(prefill.engine || 'postgres').toLowerCase();
  const opt = (val, label) => `<option value="${val}"${(/^(postgres|postgresql|pg)$/.test(eng) ? 'postgres' : eng) === val ? ' selected' : ''}>${label}</option>`;
  const dbv = dbeaver.filter((c) => c.engine);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
 body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f3f4f6;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
 .box{background:#fff;border-radius:10px;box-shadow:0 4px 24px #0002;padding:24px 30px;width:580px}
 h2{margin:0 0 6px;font-size:19px} .o{color:#6b7280;font-size:12px;margin-bottom:10px;word-break:break-all}
 label{display:block;font-size:12px;color:#374151;margin:9px 0 3px} input,select{width:100%;box-sizing:border-box;padding:8px 10px;font-size:14px;border:1px solid #d1d5db;border-radius:6px}
 .g{display:grid;grid-template-columns:1fr 1fr;gap:0 12px} .ssl{display:flex;align-items:center;gap:6px;font-size:13px;margin-top:10px} .ssl input{width:auto}
 .hint{font-size:13px;color:#4b5563;background:#eff6ff;border-radius:6px;padding:9px 11px;margin-top:14px;line-height:1.5}
 .err{font-size:13px;color:#b91c1c;background:#fef2f2;border-radius:6px;padding:9px 11px;margin-bottom:8px}
 .row{display:flex;gap:10px;margin-top:14px} button{flex:1;padding:10px;font-size:15px;border:0;border-radius:6px;cursor:pointer}
 #ok{background:#2563eb;color:#fff} #skip{background:#e5e7eb;color:#111827}
</style></head><body><div class="box">
 <h2>${esc(title)}${attempt > 1 ? ` (lần ${attempt})` : ''}</h2>
 <div class="o">${esc(reason || '')}</div>
 ${message ? `<div class="err">${esc(message)}</div>` : ''}
 ${dbv.length ? `<label for="dbv">Lấy IP / Port / Tên DB từ DBeaver (không lấy user / password)</label><select id="dbv"><option value="">—</option>${dbv.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join('')}</select>` : ''}
 <div class="g">
  <div><label for="engine">Loại DB</label><select id="engine">${opt('postgres', 'PostgreSQL')}${opt('mysql', 'MySQL')}${opt('mariadb', 'MariaDB')}</select></div>
  <div><label for="database">Tên DB</label><input id="database" value="${v('database')}" autocomplete="off"></div>
  <div><label for="host">IP / Host</label><input id="host" value="${v('host')}" autocomplete="off"></div>
  <div><label for="port">Port</label><input id="port" value="${v('port')}" autocomplete="off" placeholder="5432 / 3306"></div>
  <div><label for="user">User</label><input id="user" value="${v('user')}" autocomplete="off"></div>
  <div><label for="k">Password / token</label><input id="k" type="password" autocomplete="new-password"></div>
 </div>
 <label class="ssl"><input type="checkbox" id="ssl"${prefill.ssl ? ' checked' : ''}> SSL</label>
 <div class="row"><button type="button" id="ok">OK — chạy tiếp</button><button type="button" id="skip">Bỏ qua (BLOCKED)</button></div>
 <div class="hint">Điền rồi nhấn <b>Enter</b>: kết nối được kiểm tra (SELECT 1), bước đang chạy được chạy lại và testcase chạy tiếp.<br>
 IP, port, tên DB, user được lưu vào file kết nối trên máy này cho lần sau. <b>Password / token không lưu</b>: chỉ giữ trong
 bộ nhớ của lần chạy này, không ghi vào report / evidence / log, không gửi vào chat.</div>
</div><script>(()=>{
 const $=(i)=>document.getElementById(i); const dbv=${JSON.stringify(dbv.map((c) => ({ engine: c.engine, host: c.host || '', port: c.port || '', database: c.database || '' })))};
 if($('dbv'))$('dbv').addEventListener('change',e=>{const c=dbv[e.target.value];if(!c)return;$('engine').value=c.engine;$('host').value=c.host;$('port').value=c.port;$('database').value=c.database;$('user').focus();});
 let sent=false;
 const send=(skip)=>{if(sent)return;sent=true;const v=skip?'':JSON.stringify({engine:$('engine').value,host:$('host').value.trim(),port:$('port').value.trim(),database:$('database').value.trim(),user:$('user').value.trim(),password:$('k').value,ssl:$('ssl').checked});$('k').value='';
  document.body.innerHTML='<div class="box"><h2>'+(skip?'Đã bỏ qua':'Đang kiểm tra kết nối…')+'</h2></div>';window.__keySubmit(v,!!skip);};
 document.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();send(false);}});
 $('ok').addEventListener('click',()=>send(false)); $('skip').addEventListener('click',()=>send(true));
 document.body.dataset.ready='1'; window.focus();
 const first=['host','port','database','user','k'].map($).find((x)=>!x.value); (first||$('k')).focus();
})();</script></body></html>`;
}

function formHtml({ kind, name, reason, message, attempt, prefill, dbeaver, missing }) {
  if (kind === 'db') return dbFormHtml({ name, reason, message, attempt, prefill, dbeaver, missing });
  const isAws = kind === 'aws';
  const first = isAws && AWS_MISSING.test(reason || '');
  const title = first ? `Nhập AWS key (assume role) — ${name}` : isAws ? `AWS key hết hạn — ${name}` : `DB key / password hết hạn — ${name}`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
 body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f3f4f6;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
 .box{background:#fff;border-radius:10px;box-shadow:0 4px 24px #0002;padding:26px 30px;width:560px}
 h2{margin:0 0 6px;font-size:19px} .o{color:#6b7280;font-size:12px;margin-bottom:12px;word-break:break-all}
 textarea,input{width:100%;box-sizing:border-box;padding:9px 10px;font-size:14px;border:1px solid #d1d5db;border-radius:6px;font-family:ui-monospace,Consolas,monospace}
 textarea{height:130px;resize:vertical;-webkit-text-security:disc}
 .hint{font-size:13px;color:#4b5563;background:#eff6ff;border-radius:6px;padding:9px 11px;margin-top:14px;line-height:1.5}
 .err{font-size:13px;color:#b91c1c;background:#fef2f2;border-radius:6px;padding:9px 11px;margin-bottom:10px}
 .row{display:flex;gap:10px;margin-top:14px} button{flex:1;padding:10px;font-size:15px;border:0;border-radius:6px;cursor:pointer}
 #ok{background:#2563eb;color:#fff} #skip{background:#e5e7eb;color:#111827}
</style></head><body><div class="box">
 <h2>${esc(title)}${attempt > 1 ? ` (lần ${attempt})` : ''}</h2>
 <div class="o">${esc(reason || '')}</div>
 ${message ? `<div class="err">${esc(message)}</div>` : ''}
 ${isAws
    ? '<textarea id="k" autofocus spellcheck="false" placeholder="Dán nguyên khối key mới (export / set / $Env: / credentials file / JSON)"></textarea>'
    : '<input id="k" type="password" autocomplete="new-password" autofocus placeholder="Dán key / password mới">'}
 <div class="row"><button type="button" id="ok">OK — chạy tiếp</button><button type="button" id="skip">Bỏ qua (BLOCKED)</button></div>
 <div class="hint">Dán key mới rồi nhấn <b>Enter</b>: bước đang chạy sẽ được chạy lại và testcase chạy tiếp.${isAws ? ' (Shift+Enter = xuống dòng.)' : ''}<br>
 Key chỉ giữ trong bộ nhớ của lần chạy này: không lưu file, không ghi vào report / evidence / log, không gửi vào chat.</div>
</div><script>(()=>{
 const k=document.getElementById('k'); let sent=false;
 const send=(skip)=>{if(sent)return;sent=true;const v=skip?'':k.value;k.value='';
  document.body.innerHTML='<div class="box"><h2>'+(skip?'Đã bỏ qua':'Đang kiểm tra key…')+'</h2></div>';window.__keySubmit(v,!!skip);};
 document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send(false);}});
 document.getElementById('ok').addEventListener('click',()=>send(false));
 document.getElementById('skip').addEventListener('click',()=>send(true));
 document.body.dataset.ready='1'; window.focus(); k.focus();
})();</script></body></html>`;
}

/**
 * Ask for the new key until it works.
 *   check(value) → resolves when the key works, throws with the reason when not (DB: SELECT 1, AWS: get-caller-identity)
 *   keep(value)  → hands it to the run (memory only)
 * Returns { ok: true, waitedMs } or { ok: false, reason }.
 */
async function promptKey({ browserType, launchOptions, browser, kind, name, reason, parse = (v) => v, check, keep,
  prefill = {}, dbeaver = [], missing = false, timeoutMs = 15 * 60 * 1000, maxAttempts = 5 }) {
  let ownBrowser = null;
  if (!browser || (launchOptions && launchOptions.headless)) ownBrowser = await browserType.launch({ ...(launchOptions || {}), headless: false });
  const ctx = await (ownBrowser || browser).newContext({ viewport: { width: 820, height: 640 } });
  const t0 = Date.now(); const deadline = t0 + timeoutMs;
  try {
    let waiter = null;
    await ctx.exposeBinding('__keySubmit', (_src, v, skip) => { if (waiter) waiter({ v: String(v || ''), skip: !!skip }); });
    const page = await ctx.newPage();
    let message = '';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await page.setContent(formHtml({ kind, name, reason, message, attempt, prefill, dbeaver, missing }));
      await page.bringToFront().catch(() => {});
      console.log(`🔑 ${kind === 'aws' ? 'AWS' : 'DB'} ${kind === 'db' && missing ? `connection "${name}" not set up / no password` : `key "${name}" ${kind === 'aws' && AWS_MISSING.test(reason || '') ? 'not set yet' : 'expired'}`} — waiting for input in the browser window (Enter = continue; "Bỏ qua" = BLOCKED)`);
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
      if (entry === 'closed') return { ok: false, reason: 'the key window was closed before a new key was entered' };
      if (entry.skip) return { ok: false, reason: 'the user skipped entering a new key', skipped: true };
      let value;
      try { value = parse(entry.v.trim()); } catch (_) { value = null; }
      if (kind === 'db' && value) {
        prefill = { ...value, password: undefined };   // asked again → keep what was typed, except the password
        const miss = ['host', 'port', 'database', 'user', 'password'].filter((k) => !value[k]);
        if (miss.length) { message = `Còn thiếu: ${miss.join(', ')}.`; attempt--; continue; }
      }
      if (!value || (typeof value === 'object' && !Object.keys(value).length)) { message = 'Chưa có key — hãy dán key mới.'; continue; }
      if (kind === 'aws' && (!value.AWS_ACCESS_KEY_ID || !value.AWS_SECRET_ACCESS_KEY)) {
        message = `Không đọc được AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY trong nội dung vừa dán. Còn ${maxAttempts - attempt} lần.`; continue;
      }
      let checked;
      try { checked = await check(value); } catch (e) {
        const why = String((e && e.message) || e).split('\n')[0].slice(0, 180);
        message = `${kind === 'db' ? 'Chưa kết nối được' : 'Key chưa dùng được'}: ${why}. Còn ${maxAttempts - attempt} lần.`; continue;
      }
      keep(value);
      if (checked && checked.text) {   // show who we are now (sts get-caller-identity) before the form closes
        await page.setContent(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>OK</title></head><body style="font-family:system-ui,sans-serif;background:#f3f4f6;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="background:#fff;border-radius:10px;box-shadow:0 4px 24px #0002;padding:26px 30px;width:560px"><h2 style="margin:0 0 10px;color:#15803d">✅ Key OK — đang chạy tiếp</h2><div style="font-size:13px;color:#374151">${kind === 'aws' ? 'aws sts get-caller-identity' : 'SELECT 1'}:</div><div style="font-family:ui-monospace,Consolas,monospace;font-size:13px;word-break:break-all;margin-top:6px">${esc(checked.text)}</div></div></body></html>`).catch(() => {});
        await page.waitForTimeout(2500).catch(() => {});
      }
      console.log(`🔑 ${kind === 'aws' ? 'AWS' : 'DB'} key "${name}": new key OK — continuing`);
      return { ok: true, waitedMs: Date.now() - t0 };
    }
    return { ok: false, reason: Date.now() >= deadline ? `no new key entered within ${Math.round(timeoutMs / 60000)} min` : `the new key did not work after ${maxAttempts} attempts` };
  } finally {
    await ctx.close().catch(() => {});
    if (ownBrowser) await ownBrowser.close().catch(() => {});
  }
}

module.exports = { isKeyError, parseAws, promptKey, DB_KEY_ERR, AWS_KEY_ERR, AWS_MISSING };
