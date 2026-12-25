#!/usr/bin/env node
'use strict';
/**
 * Save what Claude read from Backlog (read-only MCP, after the user's OK) as Markdown under
 * <test root>/_tracker_sources/backlog/, so the change tracker scans it like any other document:
 * a changed issue / document / wiki page becomes a tracker record with the diff of its text.
 *
 *   node tracker-backlog-save.js --test <test root> --in <file.json>   (or JSON on stdin)
 *
 * JSON: one item or an array — the MCP response as is:
 *   issue     (get_issue)            { issueKey, summary, description, status, updated, … } + optional comments: [...]
 *   document  (get_document)         { id, title, json | plain, updated }
 *   wiki      (get_wiki)             { id, name, content, updated }
 * Prints `links`: the Backlog issues / wiki / documents named in descriptions and comments (URLs and bare keys of the
 * same project) that are not saved yet — Claude reads them too (one level), then saves them with this script.
 * One file per item: issue_<KEY>.md, document_<title>_<id>.md, wiki_<name>_<id>.md (same name every time → diffable).
 * Personal data is masked like everywhere else (emails, tokens); attachments are listed by name only.
 */
const fs = require('fs');
const path = require('path');
const C = require('../lib/testcase-converters');
const T = require('../lib/tracker');

const a = process.argv.slice(2); const o = {};
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
if (!o.test) { console.error('Usage: node tracker-backlog-save.js --test <test root> [--in <file.json>]  (JSON on stdin otherwise)'); process.exit(1); }
const dir = path.join(path.resolve(o.test), '_tracker_sources', 'backlog');
const raw = o.in ? fs.readFileSync(o.in, 'utf8') : fs.readFileSync(0, 'utf8');
let data = JSON.parse(raw); if (!Array.isArray(data)) data = [data];
const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'item';
const name = (x) => (x && (x.name || x.userId)) || '';
const maskPii = (s) => T.mask(String(s || '')).replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '***@***');

fs.mkdirSync(dir, { recursive: true });
const saved = []; const linkSet = new Map();
const findLinks = (text, from, projectKey) => {
  const t = String(text || '');
  for (const m of t.matchAll(/https?:\/\/[\w.-]+\.backlog(?:tool)?\.(?:com|jp)\/(view\/[A-Z][A-Z0-9_]*-\d+|wiki\/[^\s)\]>"']+|document\/[^\s)\]>"']+|alias\/wiki\/\d+)/g)) linkSet.set(m[0], { link: m[0], from });
  if (projectKey) for (const m of t.matchAll(new RegExp(`\\b${projectKey}-\\d+\\b`, 'g'))) if (m[0] !== from) linkSet.set(m[0], { link: m[0], from });
};
for (const item0 of data) {
  const item = item0 && (item0.issue || item0.document || item0.wiki || item0);
  if (!item || typeof item !== 'object') continue;
  let file; let md;
  if (item.issueKey) {
    const comments = item0.comments || item.comments || [];
    md = [
      `# ${item.issueKey} ${item.summary || ''}`, '',
      '| Field | Value |', '| --- | --- |',
      ...[['Type', item.issueType && item.issueType.name], ['Status', item.status && item.status.name], ['Priority', item.priority && item.priority.name],
        ['Milestone', (item.milestone || []).map((m) => m.name).join(', ')], ['Version', (item.versions || []).map((m) => m.name).join(', ')],
        ['Category', (item.category || []).map((m) => m.name).join(', ')], ['Assignee', name(item.assignee)], ['Due', item.dueDate || ''],
        ['Updated', item.updated || ''], ['Attachments', (item.attachments || []).map((f) => f.name).join(', ')]]
        .filter(([, v]) => v).map(([k, v]) => `| ${k} | ${String(v).replace(/\|/g, '\\|')} |`),
      '', '## Description', '', item.description || '(empty)', '',
      ...(comments.length ? ['## Comments', '', ...comments.filter((c) => c.content).map((c) => `### ${c.created || ''} · ${name(c.createdUser)}\n\n${c.content}\n`)] : []),
    ].join('\n');
    file = `issue_${safe(item.issueKey)}.md`;
    const pk = String(item.issueKey).replace(/-\d+$/, '');
    findLinks(item.description, item.issueKey, pk); for (const c of comments) findLinks(c.content, item.issueKey, pk);
  } else {
    md = C.backlogJsonToMarkdown(item);
    if (!md) { console.error(`Skipped: not a Backlog issue / document / wiki (keys: ${Object.keys(item).slice(0, 8).join(', ')})`); continue; }
    const isWiki = typeof item.content === 'string';
    file = `${isWiki ? 'wiki' : 'document'}_${safe(item.title || item.name)}_${safe(item.id)}.md`;
    if (item.updated) md += `\n\n---\nUpdated: ${item.updated}\n`;
    findLinks(md, item.title || item.name, null);
  }
  const out = path.join(dir, file); const text = `${maskPii(md).trim()}\n`;
  const before = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : null;
  if (before !== text) fs.writeFileSync(out, text);
  saved.push({ file: path.relative(path.resolve(o.test), out).split(path.sep).join('/'), state: before === null ? 'new' : before === text ? 'unchanged' : 'changed' });
}
// links not saved yet (issue keys already saved as issue_<KEY>.md are dropped)
const have = new Set(fs.readdirSync(dir).map((x) => (x.match(/^issue_(.+)\.md$/) || [])[1]).filter(Boolean));
const byKey = new Map(); for (const l of linkSet.values()) { const k = (l.link.match(/([A-Z][A-Z0-9_]*-\d+)$/) || [])[1] || l.link; if (!byKey.has(k) || /^https?:/.test(l.link)) byKey.set(k, l); }
const links = [...byKey.values()].filter((l) => { const k = (l.link.match(/([A-Z][A-Z0-9_]*-\d+)$/) || [])[1]; return !(k && have.has(k)); });
console.log(JSON.stringify({ folder: dir, saved, links }, null, 1));
