#!/usr/bin/env node
'use strict';
/**
 * Maintainer script (run on a machine WITH internet, after `npm install`):
 * copies the dependencies into lib/vendor/ so the skill runs on machines that cannot
 * download anything (only Node.js >= 18 + an installed Chrome/Edge are required there).
 *
 *   npm install && node scripts/build-vendor.js
 *
 *  - lib/vendor/playwright-core/  ← copy of node_modules/playwright-core (pure JS, no dependencies)
 *  - lib/vendor/exceljs.js        ← exceljs bundled into one file with esbuild
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.join(__dirname, '..');
const vendor = path.join(root, 'lib', 'vendor');
fs.mkdirSync(vendor, { recursive: true });

const src = path.join(root, 'node_modules', 'playwright-core');
if (!fs.existsSync(src)) { console.error('Run `npm install` first.'); process.exit(1); }
const dst = path.join(vendor, 'playwright-core');
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
console.log(`playwright-core ${require(path.join(dst, 'package.json')).version} → ${dst}`);

execSync('npx esbuild node_modules/exceljs/lib/exceljs.nodejs.js --bundle --platform=node --format=cjs --target=node18 --minify --legal-comments=external --outfile=lib/vendor/exceljs.js',
  { cwd: root, stdio: 'inherit' });
// DB drivers (pure JS) bundled into single files
execSync('npx esbuild node_modules/mysql2/promise.js --bundle --platform=node --format=cjs --target=node18 --minify --legal-comments=external --outfile=lib/vendor/mysql2.js',
  { cwd: root, stdio: 'inherit' });
execSync('npx esbuild node_modules/pg/lib/index.js --bundle --platform=node --format=cjs --target=node18 --minify --legal-comments=external --external:pg-native --external:pg-cloudflare --outfile=lib/vendor/pg.js',
  { cwd: root, stdio: 'inherit' });

// webm-muxer (browser IIFE build, global `WebMMuxer`) — used by the ffmpeg-free video recorder
fs.copyFileSync(path.join(root, 'node_modules', 'webm-muxer', 'build', 'webm-muxer.js'), path.join(vendor, 'webm-muxer.js'));
const muxLic = path.join(root, 'node_modules', 'webm-muxer', 'LICENSE');
if (fs.existsSync(muxLic)) fs.copyFileSync(muxLic, path.join(vendor, 'webm-muxer.LICENSE'));
console.log('Done. Commit/publish lib/vendor/ together with the skill.');
