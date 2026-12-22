#!/usr/bin/env node
'use strict';
/**
 * Manage DB connection profiles WITHOUT ever printing their values.
 *
 *   node scripts/db-profile.js init <name>    create ~/.playwright-runtest-evidences/db-<name>.env (empty template) and print its path
 *   node scripts/db-profile.js status <name>  which keys are filled / missing (no values)
 *   node scripts/db-profile.js test <name>    connect + SELECT 1 (prints OK or the error, no secrets)
 *   node scripts/db-profile.js list           list profile names
 *   node scripts/db-profile.js dbeaver [connection] [name]
 *                                             list DBeaver connections, or create db-<name>.env from one: engine, host, port,
 *                                             database are copied; DB_USER / DB_PASSWORD stay EMPTY for the user (DBeaver's
 *                                             encrypted credentials file is never read)
 *
 * The USER opens the file and types IP, port, user, password, database. The agent must not read the file.
 */
const fs = require('fs');
const { initProfile, profileStatus, runQuery, PROFILE_DIR } = require('../lib/backend/db');
const { maskText } = require('../lib/backend/checks');

(async () => {
  const [cmd, name] = process.argv.slice(2);
  if (cmd === 'dbeaver') {
    const os = require('os'); const path = require('path');
    const home = os.homedir();
    const roots = process.platform === 'darwin' ? [path.join(home, 'Library', 'DBeaverData', 'workspace6')]
      : process.platform === 'win32' ? [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'DBeaverData', 'workspace6')]
        : [path.join(home, '.local', 'share', 'DBeaverData', 'workspace6')];
    const files = [];
    for (const r of roots) if (fs.existsSync(r)) for (const p of fs.readdirSync(r)) { const f = path.join(r, p, '.dbeaver', 'data-sources.json'); if (fs.existsSync(f)) files.push(f); }
    const conns = [];
    for (const f of files) {
      let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { continue; }
      for (const [id, c] of Object.entries(j.connections || {})) {
        const cfg = c.configuration || {}; const drv = String(c.driver || c.provider || '').toLowerCase();
        const engine = /postgres/.test(drv) ? 'postgres' : /mariadb/.test(drv) ? 'mariadb' : /mysql/.test(drv) ? 'mysql' : '';
        conns.push({ id, name: c.name || id, engine, driver: c.driver || c.provider, host: cfg.host, port: cfg.port, database: cfg.database });
      }
    }
    const pick = process.argv[3]; const profName = process.argv[4] || pick;
    if (!pick) {
      if (!conns.length) { console.log('(no DBeaver connection found)'); return; }
      conns.forEach((c) => console.log(`- ${c.name}  [${c.engine || 'unsupported: ' + c.driver}]`));
      console.log('→ node scripts/db-profile.js dbeaver "<connection name>" <profile name>');
      return;
    }
    const c = conns.find((x) => x.name === pick || x.id === pick);
    if (!c) { console.error(`DBeaver connection not found: ${pick}`); process.exit(1); }
    if (!c.engine) { console.error(`Engine not supported (${c.driver}). Supported: MySQL, MariaDB, PostgreSQL.`); process.exit(1); }
    const { profilePath } = require('../lib/backend/db');
    const f = profilePath(profName);
    if (fs.existsSync(f)) { console.error(`Profile already exists, not overwritten: ${f}`); process.exit(1); }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, ['# From DBeaver connection "' + c.name + '" — fill DB_USER and DB_PASSWORD yourself. Keep this file private.',
      `DB_ENGINE=${c.engine}`, `DB_HOST=${c.host || ''}`, `DB_PORT=${c.port || (c.engine === 'postgres' ? 5432 : 3306)}`,
      'DB_USER=', 'DB_PASSWORD=', `DB_NAME=${c.database || ''}`, 'DB_SSL=false', ''].join('\n'), { encoding: 'utf8', mode: 0o600 });
    console.log(`Profile file: ${f}\n→ Fill DB_USER and DB_PASSWORD (left empty), save, then: node scripts/db-profile.js test ${profName}`);
    return;
  }
  if (cmd === 'list') {
    const names = fs.existsSync(PROFILE_DIR) ? fs.readdirSync(PROFILE_DIR).filter((f) => /^db-.+\.env$/.test(f)).map((f) => f.slice(3, -4)) : [];
    console.log(names.length ? names.join('\n') : '(no DB profile yet)');
    return;
  }
  if (!name || !['init', 'status', 'test'].includes(cmd)) {
    console.error('Usage: node scripts/db-profile.js init|status|test <name>   |   list'); process.exit(1);
  }
  if (cmd === 'init') {
    const f = initProfile(name);
    console.log(`Profile file: ${f}`);
    console.log('→ Open it, fill in DB_ENGINE, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, then save.');
    console.log(process.platform === 'darwin' ? `   macOS: open -e "${f}"` : `   Windows: notepad "${f}"`);
    return;
  }
  const st = profileStatus(name);
  if (cmd === 'status') {
    console.log(`File: ${st.file}\nExists: ${st.exists}\nFilled: ${st.filled.join(', ') || '-'}\nMissing: ${st.missing.join(', ') || '-'}`);
    return;
  }
  try {
    const q = await runQuery(name, 'SELECT 1 AS ok');
    console.log(`✅ Connected: ${q.label} — ${q.durationMs} ms (read-only session)`);
  } catch (e) {
    console.log(`❌ Cannot connect "${name}": ${maskText(e.code ? e.code + ' ' : '')}${maskText(e.message).slice(0, 300)}`);
    process.exit(2);
  }
})();
