#!/usr/bin/env node
'use strict';
/**
 * Local web of the tracker (for machines that do not share the claude.ai account — same page, same features as the artifact).
 *
 *   node tracker-serve.js --test <test root> [--port 4790] [--no-open]
 * Rebuild the data first with tracker-site.js; reload the browser to see new data. Only listens on 127.0.0.1.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const a = process.argv.slice(2); const o = {};
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
/** start(port, cb(server, port), testRoot) — serves <testRoot>/_change_tracker_site on 127.0.0.1 */
function start(port, cb, testRoot) {
  const site = path.join(path.resolve(testRoot), '_change_tracker_site');
  const srv = http.createServer((q, r) => {
    const rel = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const f = path.join(site, rel);
    if (!f.startsWith(site) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.statusCode = 404; return r.end('not found'); }
    r.setHeader('content-type', TYPES[path.extname(f)] || 'application/octet-stream'); r.setHeader('cache-control', 'no-store');
    fs.createReadStream(f).pipe(r);
  });
  srv.on('error', (e) => { if (e.code === 'EADDRINUSE' && !o.port) start(port + 1, cb, testRoot); else throw e; });
  srv.listen(port, '127.0.0.1', () => cb(srv, port));
  return srv;
}
module.exports = { start };
if (require.main === module) {
  if (!o.test) { console.error('Usage: node tracker-serve.js --test <test root> [--port 4790] [--no-open]'); process.exit(1); }
  if (!fs.existsSync(path.join(path.resolve(o.test), '_change_tracker_site', 'index.html'))) { console.error(`No site yet: run  node tracker-site.js --test ${o.test}`); process.exit(1); }
  start(Number(o.port) || 4790, (srv, port) => {
  const url = `http://127.0.0.1:${port}/`;
  console.log(`Tracker: ${url}   (Ctrl+C to stop)`);
  if (!o['no-open']) { const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]; try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref(); } catch (_) { /* print only */ } }
}, o.test);
}
