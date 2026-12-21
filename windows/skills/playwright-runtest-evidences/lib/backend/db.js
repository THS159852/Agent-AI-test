'use strict';
/**
 * Database queries for evidence (MySQL / MariaDB / PostgreSQL) — drivers bundled in lib/vendor, no install needed.
 *
 * Connection profiles are files the USER fills in (IP, port, user, password…); the agent never reads or prints them:
 *   ~/.playwright-runtest-evidences/db-<name>.env
 *     DB_ENGINE=mysql            # mysql | mariadb | postgres
 *     DB_HOST=10.0.0.12
 *     DB_PORT=3306
 *     DB_USER=root
 *     DB_PASSWORD=...
 *     DB_NAME=ashura
 *     DB_SSL=false               # true → TLS without certificate verification
 *
 * Read-only by default: only SELECT / WITH / SHOW / DESCRIBE / EXPLAIN, single statement, executed in a
 * read-only session. Writing requires { allowWrite: true } and the user's explicit approval.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadVendor } = require('../deps');

const PROFILE_DIR = process.env.RUNTEST_EVIDENCES_HOME || path.join(os.homedir(), '.playwright-runtest-evidences');
const KEYS = ['DB_ENGINE', 'DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'DB_SSL'];

const safe = (s) => String(s).trim().replace(/[^\w.-]+/g, '_');
const profilePath = (name) => path.join(PROFILE_DIR, `db-${safe(name)}.env`);

function readEnvFile(file) {
  const o = {};
  for (const line of fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1); else v = v.replace(/\s+#.*$/, '');
    o[m[1]] = v;
  }
  return o;
}

const TEMPLATE = `# Database connection for playwright-runtest-evidences — fill in, save, keep this file private.
# Never commit or share this file. The AI agent only loads it; it does not read or print the values.
DB_ENGINE=mysql
DB_HOST=
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=
DB_SSL=false
`;

/** Create an empty template (never overwrites). Returns the path. */
function initProfile(name) {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const f = profilePath(name);
  if (!fs.existsSync(f)) {
    fs.writeFileSync(f, TEMPLATE, { encoding: 'utf8', mode: 0o600 });
  }
  return f;
}

/** Which keys are filled — never the values. */
function profileStatus(name) {
  const f = profilePath(name);
  if (!fs.existsSync(f)) return { file: f, exists: false, filled: [], missing: KEYS.slice(0, 6) };
  const e = readEnvFile(f);
  const required = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];
  return { file: f, exists: true, filled: KEYS.filter((k) => e[k]), missing: required.filter((k) => !e[k]) };
}

function engineOf(e) {
  const v = String(e || 'mysql').toLowerCase();
  if (/^(postgres|postgresql|pg|pgsql)$/.test(v)) return 'postgres';
  if (/^(mysql|mariadb|aurora|aurora-mysql)$/.test(v)) return 'mysql';
  throw new Error(`Unsupported DB_ENGINE "${e}" (use mysql, mariadb or postgres)`);
}

/** Load a profile by name, or accept an explicit object { engine, host, port, user, password, database, ssl }. */
function loadProfile(conn) {
  let e;
  let label;
  if (conn && typeof conn === 'object') {
    e = { DB_ENGINE: conn.engine, DB_HOST: conn.host, DB_PORT: conn.port, DB_USER: conn.user, DB_PASSWORD: conn.password, DB_NAME: conn.database, DB_SSL: conn.ssl };
    label = conn.label || `${conn.host}/${conn.database}`;
  } else {
    const st = profileStatus(conn);
    if (!st.exists) throw Object.assign(new Error(`DB connection "${conn}" is not set up. Fill in ${st.file} (create it with: node scripts/db-profile.js init ${conn})`), { blocked: true });
    if (st.missing.length) throw Object.assign(new Error(`DB connection "${conn}" is missing: ${st.missing.join(', ')} (file ${st.file})`), { blocked: true });
    e = readEnvFile(st.file);
    label = conn;
  }
  const engine = engineOf(e.DB_ENGINE);
  return {
    engine, host: e.DB_HOST, port: Number(e.DB_PORT) || (engine === 'postgres' ? 5432 : 3306), user: e.DB_USER, password: e.DB_PASSWORD,
    database: e.DB_NAME, ssl: /^(1|true|yes|on|require)$/i.test(String(e.DB_SSL || '')),
    label: `${label} (${engine} ${e.DB_HOST}:${e.DB_PORT || ''}/${e.DB_NAME || ''})`,
  };
}

function stripSql(sql) {
  return String(sql).replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(--|#)[^\n]*/g, ' ').trim();
}
function isReadOnlySql(sql) {
  const s = stripSql(sql).replace(/;\s*$/, '');
  if (!s || s.includes(';')) return false; // single statement only
  return /^(select|with|show|describe|desc|explain|values|table)\b/i.test(s);
}

const CONN_ERR = /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|ECONNRESET|ER_ACCESS_DENIED|ER_DBACCESS_DENIED|ER_BAD_DB_ERROR|28P01|28000|3D000|password authentication|no pg_hba|timeout|Connection lost/i;

/** Run one query. Returns { label, sql, params, columns, rows, rowCount, durationMs, readOnly, info } */
async function runQuery(conn, sql, { params = [], allowWrite = false, timeoutMs = 30000 } = {}) {
  const p = loadProfile(conn);
  const readOnly = !allowWrite;
  if (readOnly && !isReadOnlySql(sql)) {
    throw Object.assign(new Error('Only a single read-only statement (SELECT/WITH/SHOW/DESCRIBE/EXPLAIN) is allowed. Writing needs { allowWrite: true } and the user\'s approval.'), { blocked: true });
  }
  const t0 = Date.now();
  try {
    if (p.engine === 'mysql') {
      const mysql = loadVendor('mysql2');
      const c = await mysql.createConnection({
        host: p.host, port: p.port, user: p.user, password: p.password, database: p.database, connectTimeout: 15000,
        dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false,
        ssl: p.ssl ? { rejectUnauthorized: false } : undefined,
      });
      try {
        if (readOnly) await c.query('SET SESSION TRANSACTION READ ONLY');
        const [rows, fields] = await c.query({ sql, values: params, timeout: timeoutMs });
        if (Array.isArray(rows)) {
          return { label: p.label, sql, params, columns: (fields || []).map((f) => f.name), rows, rowCount: rows.length, durationMs: Date.now() - t0, readOnly };
        }
        return { label: p.label, sql, params, columns: [], rows: [], rowCount: rows.affectedRows || 0, durationMs: Date.now() - t0, readOnly, info: `affectedRows=${rows.affectedRows} ${rows.info || ''}` };
      } finally { await c.end().catch(() => {}); }
    }
    const { Client } = loadVendor('pg');
    const c = new Client({
      host: p.host, port: p.port, user: p.user, password: p.password, database: p.database,
      connectionTimeoutMillis: 15000, statement_timeout: timeoutMs, ssl: p.ssl ? { rejectUnauthorized: false } : undefined,
    });
    await c.connect();
    try {
      if (readOnly) await c.query('BEGIN READ ONLY');
      const r = await c.query(sql, params);
      if (readOnly) await c.query('ROLLBACK');
      return { label: p.label, sql, params, columns: (r.fields || []).map((f) => f.name), rows: r.rows || [], rowCount: r.rows ? r.rows.length : r.rowCount, durationMs: Date.now() - t0, readOnly, info: r.command };
    } finally { await c.end().catch(() => {}); }
  } catch (e) {
    if (CONN_ERR.test(`${e.code || ''} ${e.message}`)) e.blocked = true;
    throw e;
  }
}

function toCsv(q, maskCols = /(pass(word|wd)?|secret|token|api[-_]?key)/i) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [q.columns.map(esc).join(',')];
  q.rows.forEach((r) => lines.push(q.columns.map((c) => (maskCols.test(c) && r[c] !== null && r[c] !== '' ? '***' : esc(r[c]))).join(',')));
  return '\uFEFF' + lines.join('\r\n');
}

module.exports = { runQuery, initProfile, profileStatus, profilePath, loadProfile, isReadOnlySql, toCsv, PROFILE_DIR };
