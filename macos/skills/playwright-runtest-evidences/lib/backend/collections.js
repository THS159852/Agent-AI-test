'use strict';
/**
 * API test collections generated from the API calls of a run (ev.api + ev.captureApi):
 *
 *   <result folder>/api-test-data/
 *   ├── README.md                                   how to import / run (Postman, Bruno VS Code, Bruno app)
 *   ├── postman/<name>.postman_collection.json      Postman v2.1 — one folder per testcase, tests from the run's checks
 *   ├── postman/<name>.postman_environment.json     baseUrl + secret variables (empty)
 *   └── bruno/<name>/                                Bruno collection folder (bruno.json, environments/, one folder per testcase)
 *
 * Secrets are never written: authorization / cookie / token / password… headers and body fields become variables
 * ({{authorization}}, {{password}}…) that are empty in the environment files.
 */
const fs = require('fs');
const path = require('path');
const { isSensitiveKey } = require('./checks');

const EXTRA_SECRET = /^(user(_?name)?|login(_?id)?|client[-_]?(id|secret)|otp|pin|passcode|.*[-_]?key)$/i;
const isSecret = (k) => isSensitiveKey(k) || EXTRA_SECRET.test(String(k || ''));
const DROP_HEADERS = /^(host|content-length|connection|accept-encoding|user-agent|origin|referer|sec-.*|priority|pragma|cache-control|upgrade-insecure-requests|dnt|te)$/i;
const safeFile = (s) => String(s).replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'request';
const pad2 = (n) => String(n).padStart(2, '0');
const varName = (k) => String(k).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'secret';

/** Split a request URL into {{baseUrl}} + path when it is on the run's base origin. */
function urlParts(fullUrl, baseURL) {
  let u; try { u = new URL(fullUrl); } catch (_) { return { raw: fullUrl, onBase: false, path: fullUrl, query: [] }; }
  let base = null; try { base = baseURL ? new URL(baseURL) : null; } catch (_) { base = null; }
  const query = [...u.searchParams.entries()].map(([key, value]) => ({ key, value }));
  if (base && u.origin === base.origin) {
    const basePath = base.pathname.replace(/\/$/, '');
    const rest = basePath && u.pathname.startsWith(basePath) ? u.pathname.slice(basePath.length) : u.pathname;
    return { raw: `{{baseUrl}}${rest}${u.search}`, onBase: true, path: rest, query };
  }
  return { raw: `${u.origin}${u.pathname}${u.search}`, onBase: false, path: u.pathname, query, origin: u.origin };
}

/** Replace secret values by {{variables}}; collects the variable names used. */
function scrubHeaders(headers = {}, secrets) {
  const out = [];
  for (const [k, v] of Object.entries(headers || {})) {
    if (DROP_HEADERS.test(k)) continue;
    if (isSecret(k)) { const n = varName(k); secrets.add(n); out.push({ key: k, value: `{{${n}}}` }); } else out.push({ key: k, value: String(v) });
  }
  return out;
}
function scrubBody(v, secrets, depth = 0, shared = null) {
  if (depth > 8 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => scrubBody(x, secrets, depth + 1));
  const o = {};
  for (const [k, x] of Object.entries(v)) {
    if (isSecret(k) && x !== null && x !== '' && typeof x !== 'object') { const n = varName(k); secrets.add(n); o[k] = `{{${n}}}`; }
    else if (depth === 0 && shared && shared.has(varName(k)) && shared.get(varName(k)) === x) o[k] = `{{${varName(k)}}}`;
    else o[k] = scrubBody(x, secrets, depth + 1);
  }
  return o;
}

/** Top-level, non-secret body values that are the same in every request → shared variables (filled in .env). */
function sharedVars(entries) {
  const seen = new Map(); const clash = new Set();
  for (const e of entries) {
    const r = e.call.request || {};
    let b = r.bodyJson !== undefined ? r.bodyJson : r.body;
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch (_) { b = null; } }
    if (!b || typeof b !== 'object' || Array.isArray(b)) continue;
    for (const [k, x] of Object.entries(b)) {
      if (isSecret(k) || typeof x !== 'string' || x === '') continue; // strings only: {{var}} keeps JSON types
      const n = varName(k);
      if (['baseurl'].includes(n)) continue;
      if (seen.has(n) && seen.get(n) !== x) clash.add(n); else seen.set(n, x);
    }
  }
  for (const n of clash) seen.delete(n);
  return seen;
}

/** One request, normalised for both writers. */
function normalise(entry, baseURL, secrets, shared) {
  const req = entry.call.request || {};
  const headers = scrubHeaders(req.headers, secrets);
  const ct = (headers.find((h) => h.key.toLowerCase() === 'content-type') || {}).value || '';
  let body = null;
  const b = req.bodyJson !== undefined ? req.bodyJson : req.body;
  if (b !== undefined && b !== null && b !== '' && !['GET', 'HEAD'].includes(req.method)) {
    if (/x-www-form-urlencoded/i.test(ct) && typeof b === 'object') body = { mode: 'form', fields: Object.entries(scrubBody(b, secrets, 0, shared)).map(([key, value]) => ({ key, value: String(value) })) };
    else if (/multipart\/form-data/i.test(ct)) body = { mode: 'multipart', fields: Object.entries(scrubBody(typeof b === 'object' ? b : {}, secrets, 0, shared)).map(([key, value]) => ({ key, value: String(value) })) };
    else if (typeof b === 'object') body = { mode: 'json', text: JSON.stringify(scrubBody(b, secrets, 0, shared), null, 2) };
    else {
      let parsed; try { parsed = JSON.parse(String(b)); } catch (_) { parsed = undefined; }
      body = parsed && typeof parsed === 'object' ? { mode: 'json', text: JSON.stringify(scrubBody(parsed, secrets, 0, shared), null, 2) } : { mode: 'text', text: String(b) };
    }
  }
  return { ...entry, method: req.method || 'GET', url: urlParts(req.url, baseURL), headers, body, checks: entry.checks || [] };
}

// ---- assertions from the run's checks ---------------------------------------------------------------------------
const OP_KEYS = ['hasItem', 'equals', 'notEquals', 'contains', 'notContains', 'matches', 'exists', 'type', 'gt', 'gte', 'lt', 'lte', 'length', 'oneOf'];
/** Map a check path to the response; request-side checks (method, url, request.*) are not replayable → null. */
function responseTarget(p) {
  const s = String(p || '');
  if (s === 'status') return { kind: 'status', path: '' };
  if (s === 'durationMs') return { kind: 'time', path: '' };
  if (s === 'response.body' || s.startsWith('response.body.') || s.startsWith('response.body[')) return { kind: 'body', path: s.replace(/^response\.body\.?/, '') };
  const h = s.match(/^response\.headers(?:\.([\w-]+)|\[["']([^"']+)["']\])$/);
  if (h) return { kind: 'header', path: (h[1] || h[2]).toLowerCase() };
  return null;
}
function opOf(c) { return OP_KEYS.find((k) => k in c); }

function brunoAssertions(checks) {
  const lines = []; const skipped = [];
  for (const c of checks) {
    const t = responseTarget(c.path); const op = opOf(c); const v = op ? c[op] : undefined;
    if (!t || !op) { skipped.push(c); continue; }
    const key = t.kind === 'status' ? 'res.status' : t.kind === 'time' ? 'res.responseTime'
      : t.kind === 'header' ? `res.headers['${t.path}']` : `res.body${t.path ? (t.path.startsWith('[') ? '' : '.') + t.path : ''}`;
    const lit = (x) => (typeof x === 'number' || typeof x === 'boolean' ? String(x) : JSON.stringify(String(x)));
    const map = {
      equals: () => `eq ${lit(v)}`, notEquals: () => `neq ${lit(v)}`, contains: () => `contains ${lit(v)}`, notContains: () => `notContains ${lit(v)}`,
      matches: () => `matches ${String(v instanceof RegExp ? v.source : v)}`, exists: () => (v === false ? 'isUndefined' : 'isDefined'),
      gt: () => `gt ${v}`, gte: () => `gte ${v}`, lt: () => `lt ${v}`, lte: () => `lte ${v}`, length: () => `length ${v}`,
      oneOf: () => (Array.isArray(v) ? `in ${v.map(lit).join(', ')}` : null),
      type: () => ({ string: 'isString', number: 'isNumber', boolean: 'isBoolean', array: 'isArray', null: 'isNull', object: 'isJson' }[v] || null),
    };
    const out = map[op] ? map[op]() : null;
    if (!out) { skipped.push(c); continue; }
    lines.push(`  ${key}: ${out}`);
  }
  return { lines, skipped };
}

function postmanTests(checks) {
  const L = []; const skipped = [];
  for (const c of checks) {
    const t = responseTarget(c.path); const op = opOf(c); const v = op ? c[op] : undefined;
    if (!t || !op) { skipped.push(c); continue; }
    const actual = t.kind === 'status' ? 'pm.response.code' : t.kind === 'time' ? 'pm.response.responseTime'
      : t.kind === 'header' ? `pm.response.headers.get(${JSON.stringify(t.path)})` : `get(json(), ${JSON.stringify(t.path)})`;
    const lit = JSON.stringify(v instanceof RegExp ? v.source : v);
    const expr = {
      equals: `pm.expect(String(${actual})).to.eql(String(${lit}))`, notEquals: `pm.expect(String(${actual})).to.not.eql(String(${lit}))`,
      contains: `pm.expect(${actual}).to.include(${lit})`, notContains: `pm.expect(${actual}).to.not.include(${lit})`,
      matches: `pm.expect(String(${actual})).to.match(new RegExp(${lit}))`,
      exists: v === false ? `pm.expect(${actual}).to.be.undefined` : `pm.expect(${actual}).to.not.be.undefined`,
      gt: `pm.expect(Number(${actual})).to.be.above(${lit})`, gte: `pm.expect(Number(${actual})).to.be.at.least(${lit})`,
      lt: `pm.expect(Number(${actual})).to.be.below(${lit})`, lte: `pm.expect(Number(${actual})).to.be.at.most(${lit})`,
      length: `pm.expect(${actual}).to.have.lengthOf(${lit})`,
      hasItem: `pm.expect((${actual} || []).some((it) => Object.entries(${lit}).every(([k, v]) => String(get(it, k)) === String(v)))).to.be.true`, oneOf: `pm.expect(${actual}).to.be.oneOf(${lit})`,
      type: `pm.expect(${actual} === null ? 'null' : Array.isArray(${actual}) ? 'array' : typeof ${actual}).to.eql(${lit})`,
    }[op];
    const name = c.description || `${c.path} ${op} ${lit}`;
    L.push(`pm.test(${JSON.stringify(name)}, function () { ${expr}; });`);
  }
  if (L.length) L.unshift(
    'const json = () => { try { return pm.response.json(); } catch (e) { return undefined; } };',
    "const get = (o, p) => !p ? o : p.replace(/\\[(\\d+)\\]/g, '.$1').split('.').filter(Boolean).reduce((a, k) => (a == null ? undefined : a[k]), o);");
  return { lines: L, skipped };
}

function dotenv(baseURL, shared, secrets, envKey) {
  const q = (v) => (/[\s#"'=]/.test(String(v)) ? JSON.stringify(String(v)) : String(v));
  const L = ['# API test data — generated by playwright-runtest-evidences', '# Values below are filled from the test run.', `BASE_URL=${q(baseURL || '')}`];
  for (const [k, v] of shared) L.push(`${envKey(k)}=${q(v)}`);
  if (secrets.size) {
    L.push('', '# Security values — fill these in yourself (username, password, token, key…). Never commit this file.');
    for (const k of secrets) L.push(`${envKey(k)}=`);
  }
  return L.join('\n') + '\n';
}

// ---- writers ------------------------------------------------------------------------------------------------------
function writePostman(dir, name, groups, baseURL, envName, secrets, shared) {
  fs.mkdirSync(dir, { recursive: true });
  const item = groups.map((g) => ({
    name: `${g.caseId} — ${g.caseTitle}`,
    item: g.requests.map((r) => {
      const req = { method: r.method, header: r.headers.map((h) => ({ key: h.key, value: h.value })), url: { raw: r.url.raw } };
      if (r.url.onBase) { req.url.host = ['{{baseUrl}}']; req.url.path = r.url.path.split('/').filter(Boolean); }
      if (r.url.query.length) req.url.query = r.url.query.map((q) => ({ key: q.key, value: q.value }));
      if (r.body) {
        if (r.body.mode === 'json') req.body = { mode: 'raw', raw: r.body.text, options: { raw: { language: 'json' } } };
        else if (r.body.mode === 'text') req.body = { mode: 'raw', raw: r.body.text };
        else if (r.body.mode === 'form') req.body = { mode: 'urlencoded', urlencoded: r.body.fields };
        else req.body = { mode: 'formdata', formdata: r.body.fields.map((f) => ({ ...f, type: 'text' })) };
      }
      const t = postmanTests(r.checks);
      return { name: r.name, request: req, event: t.lines.length ? [{ listen: 'test', script: { type: 'text/javascript', exec: t.lines } }] : [] };
    }),
  }));
  const collection = {
    info: { name, description: `Generated by playwright-runtest-evidences from a test run. Environment: ${envName}. Secret variables are empty — fill them in the environment.`,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item,
    variable: [{ key: 'baseUrl', value: baseURL || '' }],
  };
  const env = { name: envName, values: [{ key: 'baseUrl', value: baseURL || '', type: 'default', enabled: true },
    ...[...shared].map(([k, v]) => ({ key: k, value: String(v), type: 'default', enabled: true })),
    ...[...secrets].map((k) => ({ key: k, value: '', type: 'secret', enabled: true }))], _postman_variable_scope: 'environment' };
  const f1 = path.join(dir, `${safeFile(name)}.postman_collection.json`);
  const f2 = path.join(dir, `${safeFile(name)}.postman_environment.json`);
  fs.writeFileSync(f1, JSON.stringify(collection, null, 2) + '\n', 'utf8');
  fs.writeFileSync(f2, JSON.stringify(env, null, 2) + '\n', 'utf8');
  return [f1, f2];
}

function writeBruno(dir, name, groups, baseURL, envName, secrets, shared) {
  const root = path.join(dir, safeFile(name));
  fs.mkdirSync(path.join(root, 'environments'), { recursive: true });
  fs.writeFileSync(path.join(root, 'bruno.json'), JSON.stringify({ version: '1', name, type: 'collection', ignore: ['node_modules', '.git'] }, null, 2) + '\n', 'utf8');
  const envKey = (k) => (k === 'baseUrl' ? 'BASE_URL' : k.toUpperCase());
  const keys = ['baseUrl', ...shared.keys(), ...secrets];
  const envLines = ['vars {', ...keys.map((k) => `  ${k}: {{process.env.${envKey(k)}}}`), '}'];
  fs.writeFileSync(path.join(root, '.env'), dotenv(baseURL, shared, secrets, envKey), 'utf8');
  fs.writeFileSync(path.join(root, '.gitignore'), '.env\n', 'utf8');
  const envFile = path.join(root, 'environments', `${safeFile(envName)}.bru`);
  fs.writeFileSync(envFile, envLines.join('\n') + '\n', 'utf8');
  const indent = (t) => String(t).split('\n').map((l) => `  ${l}`).join('\n');
  groups.forEach((g, gi) => {
    const folder = path.join(root, `${pad2(gi + 1)} ${safeFile(g.caseId)}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'folder.bru'), `meta {\n  name: ${pad2(gi + 1)} ${safeFile(g.caseId)} — ${safeFile(g.caseTitle)}\n  seq: ${gi + 1}\n}\n`, 'utf8');
    g.requests.forEach((r, ri) => {
      const bodyKind = !r.body ? 'none' : r.body.mode === 'json' ? 'json' : r.body.mode === 'text' ? 'text' : r.body.mode === 'form' ? 'formUrlEncoded' : 'multipartForm';
      const B = [`meta {\n  name: ${safeFile(r.name)}\n  type: http\n  seq: ${ri + 1}\n}`,
        `${r.method.toLowerCase()} {\n  url: ${r.url.raw}\n  body: ${bodyKind}\n  auth: none\n}`];
      if (r.url.query.length) B.push(`params:query {\n${r.url.query.map((q) => `  ${q.key}: ${q.value}`).join('\n')}\n}`);
      if (r.headers.length) B.push(`headers {\n${r.headers.map((h) => `  ${h.key}: ${h.value}`).join('\n')}\n}`);
      if (r.body) {
        if (bodyKind === 'json') B.push(`body:json {\n${indent(r.body.text)}\n}`);
        else if (bodyKind === 'text') B.push(`body:text {\n${indent(r.body.text)}\n}`);
        else B.push(`body:${bodyKind === 'formUrlEncoded' ? 'form-urlencoded' : 'multipart-form'} {\n${r.body.fields.map((f) => `  ${f.key}: ${f.value}`).join('\n')}\n}`);
      }
      const a = brunoAssertions(r.checks);
      if (a.lines.length) B.push(`assert {\n${a.lines.join('\n')}\n}`);
      const notes = [`Testcase ${g.caseId} step ${r.step}${r.source === 'captured' ? ' — request sent by the UI (captured)' : ''}.`];
      if (a.skipped.length) notes.push(`Checks not replayable here (request side / other): ${a.skipped.map((c) => c.description || c.path).join('; ')}`);
      B.push(`docs {\n${indent(notes.join('\n'))}\n}`);
      fs.writeFileSync(path.join(folder, `${pad2(ri + 1)} ${safeFile(r.name)}.bru`), B.join('\n\n') + '\n', 'utf8');
    });
  });
  return [root];
}

/**
 * cURL of every API call of a testcase → api-test-data/case_XX_<ID>/curl.txt (bash / zsh / Git Bash).
 * Security values are shell variables (${PASSWORD}…) read from the collection's .env; nothing secret is written.
 */
function writeCurl(outDir, name, groups, baseURL, shared, secrets) {
  const files = [];
  const envKey = (k) => (k === 'baseUrl' ? 'BASE_URL' : k.toUpperCase());
  // 'text' with {{var}} → shell words: shared vars back to their value, secrets/baseUrl → "${VAR}"
  const sh = (text) => {
    text = String(text).replace(/\{\{([\w]+)\}\}/g, (m0, k) => (shared.has(k) ? String(shared.get(k)) : m0));
    const parts = text.split(/(\{\{[\w]+\}\})/);
    return parts.map((p) => {
      const m = p.match(/^\{\{([\w]+)\}\}$/);
      if (m && (secrets.has(m[1]) || m[1] === 'baseUrl')) return `"\${${envKey(m[1])}}"`;
      return p === '' ? '' : `'${p.replace(/'/g, "'\\''")}'`;
    }).join('') || "''";
  };
  for (const g of groups) {
    const folder = g.caseFolder || safeFile(g.caseId);
    const dir = path.join(outDir, folder);
    fs.mkdirSync(dir, { recursive: true });
    const L = [`# cURL — ${g.caseId} ${g.caseTitle}`, '#',
      `# Security values are variables (${[...secrets].map((k) => '${' + envKey(k) + '}').join(', ') || 'none'}). Load them first:`,
      `#   set -a; . "../bruno/${safeFile(name)}/.env"; set +a      (bash / zsh / Git Bash on Windows)`,
      '# Run each command from this folder.', ''];
    g.requests.forEach((r, i) => {
      const C = [`curl -i -X ${r.method} ${sh(r.url.raw)}`];
      for (const h of r.headers) C.push(`  -H ${sh(`${h.key}: ${h.value}`)}`);
      if (r.body) {
        if (r.body.mode === 'json' || r.body.mode === 'text') C.push(`  --data-raw ${sh(r.body.text)}`);
        else if (r.body.mode === 'form') r.body.fields.forEach((f) => C.push(`  --data-urlencode ${sh(`${f.key}=${f.value}`)}`));
        else r.body.fields.forEach((f) => C.push(`  -F ${sh(`${f.key}=${f.value}`)}`));
      }
      L.push(`# [${i + 1}] Step ${r.step} — ${r.name}${r.source === 'captured' ? ' (sent by the UI)' : ''}`, C.join(' \\\n'), '');
    });
    const f = path.join(dir, 'curl.txt');
    fs.writeFileSync(f, L.join('\n'), 'utf8');
    files.push(f);
  }
  return files;
}

function readme(name, envName) {
  const col = `bruno/${safeFile(name)}`;
  return `# API test data — ${name}

Generated from the API calls of this test run.

## 1. Fill the security values first

\`${col}/.env\` holds the variables of the collection. Normal values (BASE_URL, email, ids…) are already filled from
the run. **Security values (username, password, token, key, cookie…) are empty — fill them yourself.** The file is
listed in \`.gitignore\`; never commit or share it once filled.

## 2. Import

| Tool | Import |
|---|---|
| **Bruno – VS Code extension** (Windows) | Open the folder \`${col}\` → environment **${envName}** (reads \`.env\` automatically) |
| **Bruno app** (macOS) | Open Collection → \`${col}\` → environment **${envName}** (reads \`.env\` automatically) |
| **Postman** (Windows) | Import both files in \`postman/\` → environment **${envName}** → type the empty security values in the environment (same names as in \`.env\`) |

## 3. What is inside

- One folder per testcase (same order as the testcase file); requests marked "captured" were sent by the UI.
- Asserts/tests come from the run's response checks (status, response body, headers, time); request-side checks are
  listed in each request's docs.
- \`case_XX_<TestCaseID>/\` folders next to this file: the exact request of every API call, per testcase (secrets masked),
  \`curl.txt\` (cURL of the testcase's calls; security values are \`\${VAR}\` from \`.env\`), plus any payload file
  generated for the testcase before the run.
`;
}

/**
 * entries: [{ caseId, caseTitle, step, name, source: 'direct'|'captured', call, checks }]
 * Returns the written paths, or [] when there is no API call.
 */
function writeApiCollections(outDir, { name, baseURL, environment, entries }) {
  if (!entries || !entries.length) return [];
  const envName = environment || 'Test';
  const secrets = new Set();
  const shared = sharedVars(entries);
  const groups = [];
  for (const e of entries) {
    let g = groups.find((x) => x.caseId === e.caseId);
    if (!g) { g = { caseId: e.caseId, caseTitle: e.caseTitle, caseFolder: e.caseFolder, requests: [] }; groups.push(g); }
    g.requests.push(normalise(e, baseURL, secrets, shared));
  }
  fs.mkdirSync(outDir, { recursive: true });
  const files = [
    ...writePostman(path.join(outDir, 'postman'), name, groups, baseURL, envName, secrets, shared),
    ...writeBruno(path.join(outDir, 'bruno'), name, groups, baseURL, envName, secrets, shared),
    ...writeCurl(outDir, name, groups, baseURL, shared, secrets),
  ];
  const r = path.join(outDir, 'README.md');
  fs.writeFileSync(r, readme(name, envName), 'utf8');
  return [r, ...files];
}

module.exports = { writeApiCollections, brunoAssertions, postmanTests, urlParts };
