'use strict';
/**
 * Email / notification check — only when the testcase expects an email (registration, order, reset password…).
 *
 *   await ev.checkEmail({ to: 'anna.vltest@example.com', subject: 'Registration completed',
 *     contains: ['VL Test Anna Nguyen', 'Order No.'], timeout: 60000 });
 *
 * Reads the test mailbox of the environment:
 *   - Mailpit   (dev catcher, API /api/v1)   url e.g. http://localhost:8025
 *   - MailHog   (dev catcher, API /api/v2)   url e.g. http://localhost:8025
 * url: option, createRun({ mailUrl }) or env RUNTEST_MAIL_URL. provider: 'auto' (default) | 'mailpit' | 'mailhog'.
 * Only emails received after the testcase started are considered. Waits until the email arrives (timeout → FAIL).
 * Evidence: the email rendered as an image (From / To / Subject / Date + body) and email_<n>.html / .txt attachments.
 * Other mailboxes (Gmail, Outlook…) are not read by the skill: open them in a page with tc.openPage() and check there.
 */
const http = require('http');
const https = require('https');

function getJson(url, { auth, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const headers = { Accept: 'application/json' };
    if (auth && auth.username) headers.Authorization = `Basic ${Buffer.from(`${auth.username}:${auth.password || ''}`).toString('base64')}`;
    const req = (u.protocol === 'https:' ? https : http).get(u, { headers, rejectUnauthorized: false, timeout }, (res) => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', (d) => { b += d; });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error(`HTTP ${res.statusCode} ${url}`));
        try { resolve(JSON.parse(b)); } catch (e) { reject(new Error(`Not JSON from ${url}`)); }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`Timeout ${url}`)));
    req.on('error', reject);
  });
}

// ---- small MIME decoder for MailHog raw bodies
function decodeQP(s) { return s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); }
function decodePart(body, headers) {
  const enc = String((headers['content-transfer-encoding'] || [''])[0] || headers['Content-Transfer-Encoding'] || '').toLowerCase();
  let buf;
  if (/base64/.test(enc)) buf = Buffer.from(body.replace(/\s+/g, ''), 'base64');
  else if (/quoted-printable/.test(enc)) buf = Buffer.from(decodeQP(body), 'latin1');
  else buf = Buffer.from(body, 'utf8');
  return buf.toString('utf8');
}
function parseMime(raw) {
  const i = raw.search(/\r?\n\r?\n/);
  const headText = i >= 0 ? raw.slice(0, i) : '';
  const body = i >= 0 ? raw.slice(i).replace(/^\r?\n\r?\n/, '') : raw;
  const headers = {};
  headText.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach((l) => { const m = /^([\w-]+):\s*(.*)$/.exec(l); if (m) headers[m[1].toLowerCase()] = [m[2]]; });
  return { headers, body };
}
function mimeBodies(contentHeaders, body) {
  const h = {}; Object.entries(contentHeaders || {}).forEach(([k, v]) => { h[k.toLowerCase()] = Array.isArray(v) ? v : [v]; });
  const ct = String((h['content-type'] || [''])[0]);
  const bm = /boundary="?([^";]+)"?/i.exec(ct);
  if (/multipart/i.test(ct) && bm) {
    const out = { html: '', text: '' };
    for (const part of body.split(`--${bm[1]}`).slice(1)) {
      if (/^--/.test(part)) continue;
      const p = parseMime(part.replace(/^\r?\n/, ''));
      const sub = mimeBodies(p.headers, p.body);
      out.html = out.html || sub.html; out.text = out.text || sub.text;
    }
    return out;
  }
  const text = decodePart(body, h);
  return /text\/html/i.test(ct) ? { html: text, text: '' } : { html: '', text };
}

const htmlToText = (h) => String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim();

async function fetchMailpit(base, q, auth) {
  const query = [q.to ? `to:"${q.to}"` : '', q.subject ? `subject:"${q.subject}"` : ''].filter(Boolean).join(' ');
  const list = await getJson(`${base}/api/v1/${query ? `search?query=${encodeURIComponent(query)}&` : 'messages?'}limit=50`, { auth });
  const out = [];
  for (const m of list.messages || []) {
    const at = Date.parse(m.Created || m.Date || '');
    if (q.since && at && at < q.since) continue;
    const full = await getJson(`${base}/api/v1/message/${encodeURIComponent(m.ID)}`, { auth });
    out.push({ id: m.ID, at, from: (full.From && (full.From.Name ? `${full.From.Name} <${full.From.Address}>` : full.From.Address)) || '',
      to: (full.To || []).map((t) => t.Address).join(', '), subject: full.Subject || m.Subject || '', date: full.Date || m.Created || '', html: full.HTML || '', text: full.Text || '' });
  }
  return out;
}

async function fetchMailhog(base, q, auth) {
  const list = await getJson(q.to ? `${base}/api/v2/search?kind=to&query=${encodeURIComponent(q.to)}&limit=50` : `${base}/api/v2/messages?limit=50`, { auth });
  const out = [];
  for (const m of list.items || []) {
    const at = Date.parse(m.Created || '');
    if (q.since && at && at < q.since) continue;
    const H = (m.Content && m.Content.Headers) || {};
    const subjectRaw = (H.Subject || [''])[0];
    const subject = subjectRaw.replace(/=\?utf-8\?(B|Q)\?([^?]*)\?=/gi, (_, e, s) => (e.toUpperCase() === 'B' ? Buffer.from(s, 'base64').toString('utf8') : decodeQP(s.replace(/_/g, ' '))));
    const b = mimeBodies(H, (m.Content && m.Content.Body) || '');
    out.push({ id: m.ID, at, from: (H.From || [''])[0], to: (H.To || []).join(', '), subject, date: (H.Date || [m.Created])[0], html: b.html, text: b.text });
  }
  return out;
}

module.exports = function install({ StepEvidence, BlockedError, VerificationError, nowIso, shortError }) {
  const S = StepEvidence.prototype;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  S.checkEmail = async function checkEmail({ to, subject, contains = [], notContains = [], url, provider = 'auto', auth, since, timeout = 60000, interval = 3000, label } = {}) {
    const base = String(url || this.tc.run.opts.mailUrl || process.env.RUNTEST_MAIL_URL || '').replace(/\/+$/, '');
    if (!base) throw new BlockedError('checkEmail: no test mailbox URL (Mailpit / MailHog). Ask the user for it: createRun({ mailUrl }) or env RUNTEST_MAIL_URL.');
    const q = { to, subject, since: since !== undefined ? since : this.tc.startedAtMs - 5000 };
    const t0 = Date.now();
    let kind = provider; let found = null; let lastErr = ''; let seen = [];
    while (Date.now() - t0 <= timeout) {
      try {
        if (kind === 'auto') {
          try { seen = await fetchMailpit(base, q, auth); kind = 'mailpit'; } catch (e) { seen = await fetchMailhog(base, q, auth); kind = 'mailhog'; }
        } else seen = kind === 'mailpit' ? await fetchMailpit(base, q, auth) : await fetchMailhog(base, q, auth);
        found = seen.filter((m) => (!to || m.to.toLowerCase().includes(String(to).toLowerCase())) && (!subject || m.subject.includes(subject)))
          .sort((a, b) => (b.at || 0) - (a.at || 0))[0] || null;
        if (found) break;
      } catch (e) { lastErr = shortError(e); }
      await new Promise((r) => setTimeout(r, interval));
    }
    if (!found && lastErr && !seen.length) throw new BlockedError(`Test mailbox ${base} cannot be read: ${lastErr}`);
    const waited = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
    const text = found ? (found.text || htmlToText(found.html)) : '';
    const results = [{ description: `Email${subject ? ` "${subject}"` : ''}${to ? ` to ${to}` : ''} is received`, ok: !!found, actual: found ? `received (${found.date}) after ${waited}` : `not received within ${timeout / 1000}s` }];
    for (const c of [].concat(contains)) results.push({ description: `Email contains "${c}"`, ok: !!found && (text.includes(c) || String(found.html).includes(c)), actual: found ? (text.includes(c) ? 'found' : 'not found') : '-' });
    for (const c of [].concat(notContains)) results.push({ description: `Email does not contain "${c}"`, ok: !!found && !text.includes(c), actual: found ? (text.includes(c) ? 'found' : 'not found') : '-' });
    this.tc.emailNo = (this.tc.emailNo || 0) + 1;
    const n = this.tc.emailNo;
    const head = found ? `<table class="kv"><tr><th>From</th><td>${esc(found.from)}</td></tr><tr><th>To</th><td>${esc(found.to)}</td></tr><tr><th>Subject</th><td>${esc(found.subject)}</td></tr><tr><th>Date</th><td>${esc(found.date)}</td></tr><tr><th>Mailbox</th><td>${esc(kind)} ${esc(base)}</td></tr></table>`
      : `<p class="bad">No email${subject ? ` with subject "${esc(subject)}"` : ''}${to ? ` to ${esc(to)}` : ''} received since the testcase started (waited ${waited}, mailbox ${esc(base)}).</p>`;
    const body = found ? (found.html ? `<div class="mail">${found.html.replace(/<script[\s\S]*?<\/script>/gi, '')}</div>` : `<pre>${esc(found.text)}</pre>`) : '';
    const checks = results.map((r) => `<tr><td>${r.ok ? '✅' : '❌'}</td><td>${esc(r.description)}</td><td>${esc(r.actual)}</td></tr>`).join('');
    const html = `<!doctype html><meta charset="utf-8"><style>body{font:14px system-ui,sans-serif;margin:16px;color:#202124}h2{margin:0 0 8px}.kv th{text-align:left;padding:3px 12px 3px 0;color:#5f6368}.mail{border:1px solid #dadce0;border-radius:6px;padding:12px;margin:10px 0;max-width:900px}.bad{color:#d93025;font-weight:600}table.c{border-collapse:collapse;margin-top:8px}table.c td{border:1px solid #dadce0;padding:4px 8px}.cap{color:#5f6368;font-size:12px;margin-top:6px}</style>
<h2>📧 Email check</h2>${head}${body}<table class="c">${checks}</table><div class="cap">${esc(this._caption('Email'))}</div>`;
    const attachments = found ? [{ suffix: `email_${n}.html`, content: found.html || `<pre>${esc(found.text)}</pre>` }, { suffix: `email_${n}.txt`, content: `From: ${found.from}\nTo: ${found.to}\nSubject: ${found.subject}\nDate: ${found.date}\n\n${text}\n` }] : [];
    await this._backend(html, attachments, results, label || `Email: ${subject || to || 'received'}`);
    return found;
  };
};
