#!/usr/bin/env node
'use strict';
/**
 * Save any other source the user gives (through a claude.ai connector or by hand) under
 * <test root>/_tracker_sources/<kind>/ so the change tracker scans it like a document (diff on the next update).
 * Backlog has its own script (tracker-backlog-save.js — issue + comments + the Backlog links they name).
 *
 *   node tracker-source-save.js --test <root> --kind slack     --name <thread name> --from <url> --in <messages.json>
 *   node tracker-source-save.js --test <root> --kind <connector: drive | notion | confluence | jira | gmail | …>
 *                               --name <title> --from <url> --in <text | markdown | json file>
 *   node tracker-source-save.js --test <root> --kind image     --name <what it shows> --in <picture file>
 *   node tracker-source-save.js --test <root> --kind text      --name <title> --in <file>   (pasted text, a screenshot
 *                                                                                           transcribed by Claude …)
 * Slack JSON: an array of messages (or { messages: [...] }) with user / user_name, text, ts — thread replies included.
 * Same --kind + --name → same file every time, so a later save shows what changed. Emails and secrets are masked.
 */
const fs = require('fs');
const path = require('path');
const T = require('../lib/tracker');

const a = process.argv.slice(2); const o = {};
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
if (!o.test || !o.kind || !o.in) { console.error('Usage: node tracker-source-save.js --test <root> --kind <slack|image|text|connector name> --name <title> [--from <url>] --in <file>'); process.exit(1); }
const kind = String(o.kind).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'item';
const dir = path.join(path.resolve(o.test), '_tracker_sources', kind);
const maskPii = (s) => T.mask(String(s || '')).replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '***@***');
fs.mkdirSync(dir, { recursive: true });
const name = safe(o.name || path.basename(o.in, path.extname(o.in)));
const head = `# ${o.name || name}\n\n${o.from ? `Source: ${o.from}\n` : ''}Saved: ${T.stamp()}\n\n`;

let out; let body; let binary = false;
if (kind === 'image') {
  out = path.join(dir, `${name}${path.extname(o.in).toLowerCase() || '.png'}`); binary = true;
} else if (kind === 'slack') {
  let d = JSON.parse(fs.readFileSync(o.in, 'utf8')); const msgs = Array.isArray(d) ? d : d.messages || d.replies || [];
  const when = (ts) => { const n = Number(String(ts || '').split('.')[0]); return n ? T.stamp(new Date(n * 1000)) : String(ts || ''); };
  body = msgs.map((m) => `### ${when(m.ts)} · ${m.user_name || m.username || m.user || ''}\n\n${m.text || ''}${(m.files || []).length ? `\n\nFiles: ${m.files.map((f) => f.name || f.title).join(', ')}` : ''}\n`).join('\n');
  out = path.join(dir, `${name}.md`);
} else {
  const raw = fs.readFileSync(o.in, 'utf8');
  let text = raw; try { const j = JSON.parse(raw); text = typeof j === 'string' ? j : j.content || j.text || j.markdown || j.body || `\`\`\`json\n${JSON.stringify(j, null, 2)}\n\`\`\``; } catch (_) { /* plain text */ }
  body = text; out = path.join(dir, `${name}.md`);
}
let state;
if (binary) {
  const nb = fs.readFileSync(o.in); const ob = fs.existsSync(out) ? fs.readFileSync(out) : null;
  state = !ob ? 'new' : ob.equals(nb) ? 'unchanged' : 'changed'; if (state !== 'unchanged') fs.writeFileSync(out, nb);
} else {
  // the "Saved:" line changes every time — compare without it
  const text = `${maskPii(head + body).trim()}\n`; const strip = (s) => s.replace(/^Saved: .*$/m, '');
  const before = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : null;
  state = before === null ? 'new' : strip(before) === strip(text) ? 'unchanged' : 'changed';
  if (state !== 'unchanged') fs.writeFileSync(out, text);
}
console.log(JSON.stringify({ file: path.relative(path.resolve(o.test), out).split(path.sep).join('/'), state }, null, 1));
