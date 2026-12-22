'use strict';
/**
 * Shared check engine for API / DB / AWS evidence.
 *
 * A check: { path, <operator>: expected, description? }
 *   path      "status", "response.body.data.items[0].id", 'response.headers["content-type"]', "rows[0].status", "rowCount"
 *   operators equals | notEquals | contains | notContains | matches | exists | type | gt | gte | lt | lte | length | oneOf
 */

function parsePath(p) {
  const parts = [];
  const re = /([^.[\]]+)|\[(\d+)\]|\[["']([^"']+)["']\]/g;
  let m;
  while ((m = re.exec(String(p)))) parts.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? Number(m[2]) : m[3]);
  return parts;
}

function getPath(obj, p) {
  if (p === undefined || p === null || p === '' || p === '$') return { found: true, value: obj };
  let cur = obj;
  for (const k of parsePath(p)) {
    if (cur === null || cur === undefined) return { found: false, value: undefined };
    if (typeof cur === 'object' && k in Object(cur)) cur = cur[k];
    else if (typeof cur === 'object' && typeof k === 'string') {
      // case-insensitive fallback (HTTP headers, DB column names)
      const hit = Object.keys(cur).find((x) => x.toLowerCase() === k.toLowerCase());
      if (hit === undefined) return { found: false, value: undefined };
      cur = cur[hit];
    } else return { found: false, value: undefined };
  }
  return { found: true, value: cur };
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const short = (v) => {
  if (v === undefined) return '(not found)';
  const s = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v);
  return s && s.length > 200 ? s.slice(0, 197) + '...' : String(s);
};
function looseEqual(a, b) {
  if (a === b) return true;
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  if (a === null || b === null || a === undefined || b === undefined) return false;
  return String(a) === String(b); // "1" vs 1, DECIMAL strings vs numbers
}
const toRe = (m) => (m instanceof RegExp ? m : new RegExp(String(m)));

const OPS = {
  equals: (a, e) => looseEqual(a, e),
  notEquals: (a, e) => !looseEqual(a, e),
  contains: (a, e) => (Array.isArray(a) ? a.some((x) => looseEqual(x, e)) : String(a === undefined ? '' : typeof a === 'object' ? JSON.stringify(a) : a).includes(String(e))),
  notContains: (a, e) => !OPS.contains(a, e),
  matches: (a, e) => a !== undefined && toRe(e).test(typeof a === 'object' ? JSON.stringify(a) : String(a)),
  exists: (a, e, found) => (e === false ? !found : found),
  type: (a, e) => typeOf(a) === e,
  gt: (a, e) => Number(a) > Number(e),
  gte: (a, e) => Number(a) >= Number(e),
  lt: (a, e) => Number(a) < Number(e),
  lte: (a, e) => Number(a) <= Number(e),
  length: (a, e) => a !== undefined && a !== null && (a.length === Number(e)),
  oneOf: (a, e) => (e || []).some((x) => looseEqual(a, x)),
  // array has an item whose fields equal every field of e (partial match), e.g. { title: 'X VL Test', status: 'PUBLISHED' }
  hasItem: (a, e) => Array.isArray(a) && a.some((it) => it && typeof it === 'object' && Object.entries(e || {}).every(([k, v]) => looseEqual(getPath(it, k).value, v))),
};
const OP_LABEL = { equals: '=', notEquals: '≠', contains: 'contains', notContains: 'not contains', matches: 'matches', exists: 'exists', type: 'type', gt: '>', gte: '≥', lt: '<', lte: '≤', length: 'length =', oneOf: 'one of', hasItem: 'has item' };

const KNOWN_KEYS = new Set([...Object.keys(OPS), 'path', 'description']);
/**
 * Normalise one check. Shorthand { status: 200, rowCount: 1 } = one "equals" check per key.
 * Anything that cannot be understood becomes an invalid check (always FAIL) — never a silent pass.
 */
function expand(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return [{ invalid: `not a check object: ${JSON.stringify(c)}` }];
  const keys = Object.keys(c);
  const extra = keys.filter((k) => !KNOWN_KEYS.has(k));
  const hasOp = keys.some((k) => k in OPS);
  if (extra.length && !hasOp && !('path' in c)) return extra.map((k) => ({ path: k, equals: c[k] }));
  if (extra.length) return [{ invalid: `unknown key(s) ${extra.join(', ')} in ${JSON.stringify(c)}` }];
  if (!hasOp && !('path' in c)) return [{ invalid: `empty check ${JSON.stringify(c)}` }];
  if (keys.filter((k) => k in OPS).length > 1) return [{ invalid: `more than one operator in ${JSON.stringify(c)}` }];
  return [c];
}

/** Evaluate checks. Returns [{ description, path, op, expected, actual, ok }] */
function evaluate(data, checks = []) {
  return [].concat(checks || []).flatMap(expand).map((c) => {
    if (c.invalid) return { description: `Invalid check — ${c.invalid}`, path: '', op: 'invalid', expected: '', actual: '', ok: false, sensitive: false };
    const op = Object.keys(OPS).find((k) => k in c) || 'exists';
    const expected = op in c ? c[op] : true;
    const { found, value } = getPath(data, c.path);
    let ok = false;
    try { ok = !!OPS[op](value, expected, found); } catch (_) { ok = false; }
    const shown = op === 'length' ? (value && value.length) : op === 'type' ? typeOf(value) : value;
    const expText = expected instanceof RegExp ? String(expected) : short(expected);
    return {
      description: c.description || `${c.path || '$'} ${OP_LABEL[op]} ${expText}`,
      path: c.path || '$', op: OP_LABEL[op], expected: expText, actual: found ? short(shown) : '(not found)', ok, sensitive: isSensitiveKey(c.path),
    };
  });
}

// ------------------------------------------------------------------ masking
const SENSITIVE_KEY = /(pass(word|wd)?|secret|token|api[-_]?key|authorization|cookie|session|credential|private[-_]?key|access[-_]?key)/i;
function isSensitiveKey(k) { return SENSITIVE_KEY.test(String(k || '')); }

/** Deep-copy with sensitive keys replaced by "***". */
function maskDeep(v, depth = 0) {
  if (depth > 30 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => maskDeep(x, depth + 1));
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = isSensitiveKey(k) && x !== null && x !== '' ? '***' : maskDeep(x, depth + 1);
  return o;
}

/** Mask secrets inside free text (CLI output, query strings, raw bodies). */
function maskText(s) {
  return String(s == null ? '' : s)
    .replace(/AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}/g, 'AKIA****************')
    .replace(/("?(?:SecretAccessKey|SessionToken|secret|password|passwd|token|access_token|refresh_token|api[_-]?key)"?\s*[:=]\s*"?)([^"\s,&}]+)/gi, '$1***')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, '$1***');
}

module.exports = { expand, evaluate, getPath, maskDeep, maskText, isSensitiveKey, typeOf };
