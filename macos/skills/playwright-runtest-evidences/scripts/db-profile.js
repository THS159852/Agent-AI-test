#!/usr/bin/env node
'use strict';
/**
 * Manage DB connection profiles WITHOUT ever printing their values.
 *
 *   node scripts/db-profile.js init <name>    create ~/.playwright-runtest-evidences/db-<name>.env (empty template) and print its path
 *   node scripts/db-profile.js status <name>  which keys are filled / missing (no values)
 *   node scripts/db-profile.js test <name>    connect + SELECT 1 (prints OK or the error, no secrets)
 *   node scripts/db-profile.js list           list profile names
 *
 * The USER opens the file and types IP, port, user, password, database. The agent must not read the file.
 */
const fs = require('fs');
const { initProfile, profileStatus, runQuery, PROFILE_DIR } = require('../lib/backend/db');
const { maskText } = require('../lib/backend/checks');

(async () => {
  const [cmd, name] = process.argv.slice(2);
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
