'use strict';
/**
 * Dependency loader. Order:
 *   1. lib/vendor/ (bundled with the skill — works offline, nothing to download)
 *   2. node_modules installed next to the skill (npm install)
 */
const path = require('path');
const fs = require('fs');

const VENDOR = path.join(__dirname, 'vendor');

function loadPlaywright() {
  const v = path.join(VENDOR, 'playwright-core');
  if (fs.existsSync(path.join(v, 'package.json'))) return require(v);
  try { return require('playwright'); } catch (_) { /* next */ }
  try { return require('playwright-core'); } catch (_) { /* next */ }
  throw new Error('Playwright library not found: lib/vendor/playwright-core is missing and `npm install` was not run.');
}

function loadExcel() {
  const v = path.join(VENDOR, 'exceljs.js');
  if (fs.existsSync(v)) return require(v);
  try { return require('exceljs'); } catch (_) { /* next */ }
  throw new Error('exceljs not found: lib/vendor/exceljs.js is missing and `npm install` was not run.');
}

/** Bundled single-file libraries: lib/vendor/<name>.js (mysql2, pg). */
function loadVendor(name) {
  const v = path.join(VENDOR, `${name}.js`);
  if (fs.existsSync(v)) return require(v);
  try { return require(name); } catch (_) { /* next */ }
  throw new Error(`${name} not found: lib/vendor/${name}.js is missing (run scripts/build-vendor.js on a machine with internet).`);
}

module.exports = { loadPlaywright, loadExcel, loadVendor };
