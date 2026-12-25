#!/usr/bin/env node
'use strict';
/**
 * Re-check the tracker BEFORE showing it to the user (user rule: check first, fix, then show).
 *
 *   node tracker-check.js --test <test root> [--allow-unchecked]
 * Data: time format ddmmyy-hh:mm:ss, every change has scope + files, every impact names a real testcase (sheet + id)
 *       or a draft, open product changes have their impact checked, no unmasked secret in data.json.
 * Page: opens the site in headless Chromium — phase picker, every phase tab, scope filter, hover code popup,
 *       module tabs, back to phase picker, no script error, no sideways scroll at 400 px.
 * Writes _change_tracker_site/_check/check_report.md (+ screenshots). Exit 0 = OK to show, 2 = fix first.
 */
const fs = require('fs');
const path = require('path');
const T = require('../lib/tracker');

const a = process.argv.slice(2); const o = {};
for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) { const k = a[i].slice(2); o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
if (!o.test) { console.error('Usage: node tracker-check.js --test <test root> [--allow-unchecked]'); process.exit(1); }
const testRoot = path.resolve(o.test);
const site = path.join(testRoot, '_change_tracker_site');
const out = path.join(site, '_check');
const problems = []; const notes = [];
const bad = (m) => problems.push(m); const ok = (m) => notes.push(m);

(async () => {
  let D; try { D = JSON.parse(fs.readFileSync(path.join(site, 'data.json'), 'utf8')); } catch (e) { bad(`data.json missing or broken: ${e.message} — run tracker-site.js`); return finish(); }
  const raw = fs.readFileSync(path.join(site, 'data.json'), 'utf8');
  // secrets that escaped masking
  for (const [re, what] of [[/\b(AKIA|ASIA)[A-Z0-9]{16}\b/, 'AWS access key'], [/-----BEGIN [A-Z ]*PRIVATE KEY-----(?![^-]*\*\*\*masked)/, 'private key'], [/\bgh[pousr]_[A-Za-z0-9]{20,}/, 'GitHub token'], [/\bxox[abpr]-[A-Za-z0-9-]{10,}/, 'Slack token'], [/(password|secret|api[_-]?key|token)\\?"?\s*[:=]\s*\\?["']?(?!\*\*\*)[A-Za-z0-9+/_-]{12,}/i, 'password / key value']]) if (re.test(raw)) bad(`data.json contains an unmasked ${what}`);
  const TIME = /^\d{6}-\d{2}:\d{2}:\d{2}$/;
  for (const p of D.phases) {
    const caseKeys = new Set(p.cases.map((c) => `${c.sheet}::${c.id}`));
    for (const c of p.changes) {
      if (!TIME.test(c.time)) bad(`Phase ${p.phase} ${c.id}: time "${c.time}" is not ddmmyy-hh:mm:ss`);
      if (!c.scope || !c.scope.length) bad(`Phase ${p.phase} ${c.id}: no scope (FE / BE)`);
      if (!c.files.length) bad(`Phase ${p.phase} ${c.id}: no changed file`);
      for (const i of c.impacts) if (!caseKeys.has(`${i.sheet}::${i.id}`) && !(c.drafts || []).some((d) => d.id === i.id)) bad(`Phase ${p.phase} ${c.id}: affected testcase ${i.sheet}/${i.id} does not exist`);
      const product = c.source === 'docs' || (c.scope || []).some((x) => ['FE', 'BE', 'AWS'].includes(x));
      if (!o['allow-unchecked'] && product && c.status === 'New' && !c.impacts.length && !(c.drafts || []).length) bad(`Phase ${p.phase} ${c.id} (${c.short} ${c.subject.slice(0, 60)}): impact not checked yet`);
    }
    ok(`Phase ${p.phase}: ${p.cases.length} testcases, ${p.changes.length} changes, ${p.modules.length} modules`);
  }

  // page check in a real browser
  let pw; try { pw = require('../lib/deps').loadPlaywright(); } catch (e) { bad(`Playwright not available for the page check: ${e.message}`); return finish(); }
  const { start } = require('./tracker-serve');
  fs.mkdirSync(out, { recursive: true });
  const srv = await new Promise((res) => start(47900 + Math.floor(Math.random() * 90), (sv, port) => res({ sv, port }), testRoot));
  const url = `http://127.0.0.1:${srv.port}/`;
  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const [w, h] of [[1910, 940], [1280, 900], [400, 860]]) {
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.text())) errs.push(m.text()); });
      await page.goto(url, { waitUntil: 'load' }); await page.waitForTimeout(300);
      const cards = await page.locator('.phase').count();
      if (cards !== D.phases.length) bad(`[${w}px] phase picker shows ${cards} phase(s), data has ${D.phases.length}`);
      const wide = async (where) => { const sw = await page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth); if (sw > 1) bad(`[${w}px] ${where}: page scrolls sideways (${sw}px)`); };
      await wide('phase picker');
      if (w === 1280) await page.screenshot({ path: path.join(out, 'home.png') });
      for (const p of D.phases) {
        await page.locator(`.phase[data-go="p${p.phase}"]`).click(); await page.waitForTimeout(150);
        if (!/^#p\d+$/.test(await page.evaluate(() => location.hash))) bad(`[${w}px] click on phase ${p.phase} did not open it`);
        for (const [tab, check] of [['', 'h2'], ['-modules', '.side a'], ['-changes', 'main'], ['-history', 'h2'], ['-status', '[data-cases]']]) {
          await page.evaluate((hsh) => { location.hash = hsh; }, `#p${p.phase}${tab}`); await page.waitForTimeout(150);
          if (!(await page.locator(check).count())) bad(`[${w}px] phase ${p.phase} tab "${tab || 'overview'}" is empty`);
          await wide(`phase ${p.phase} ${tab || 'overview'}`);
        }
        // changes: one row per open change, scope filter, hover code
        await page.evaluate((hsh) => { location.hash = hsh; }, `#p${p.phase}-changes`); await page.waitForTimeout(150);
        const open = p.changes.filter((c) => !['Retested', 'No test impact', 'Not needed (user)'].includes(c.status));
        const rows = await page.locator('[data-changes] tbody tr').count();
        if (rows !== open.length) bad(`[${w}px] phase ${p.phase}: ${rows} change rows shown, ${open.length} open changes in data`);
        const be = open.filter((c) => (c.scope || []).includes('BE')).length;
        const chip = page.locator('[data-scopes] .chip[data-sc="BE"]');
        if (be && await chip.count()) { await chip.click(); const vis = await page.locator('[data-changes] tbody tr:not([hidden])').count(); if (vis !== be) bad(`[${w}px] phase ${p.phase}: BE filter shows ${vis}, expected ${be}`); await page.locator('[data-scopes] .chip[data-sc=""]').click(); }
        await page.mouse.move(2, 2); await page.keyboard.press('Escape'); await page.waitForTimeout(300);   // like a user: mouse away, popup closed
        const fileBtn = page.locator('.file:visible').first();
        if (await fileBtn.count()) {
          if (w === 1280) await fileBtn.hover(); else await fileBtn.click();
          await page.waitForTimeout(120);
          const shown = await page.evaluate(() => getComputedStyle(document.getElementById('pop')).display === 'block' && document.getElementById('pop-c').textContent.length > 0);
          if (!shown) bad(`[${w}px] phase ${p.phase}: hovering a file does not show its code`);
          if (w === 1280) {
            await page.screenshot({ path: path.join(out, `phase${p.phase}_changes_hover.png`) });
            const second = page.locator('.file:visible').nth(1);
            if (await second.count()) { try { await second.hover({ timeout: 3000 }); } catch (_) { bad(`[${w}px] phase ${p.phase}: the code popup covers the next file name`); } }
          }
          await page.keyboard.press('Escape');
        }
        if (w === 1280) { await page.evaluate((hsh) => { location.hash = hsh; }, `#p${p.phase}-modules`); await page.waitForTimeout(150); await page.screenshot({ path: path.join(out, `phase${p.phase}_modules.png`) }); }
        // cells with 10+ items scroll inside themselves
        await page.evaluate((hsh) => { location.hash = hsh; }, `#p${p.phase}-changes`); await page.waitForTimeout(250);
        const longCells = await page.evaluate(() => [...document.querySelectorAll('.cap')].map((el) => ({ n: [...el.querySelectorAll('.it')].filter((x) => x.offsetParent !== null).length, capped: el.scrollHeight > el.clientHeight + 2, tall: el.clientHeight > 380 })).filter((x) => x.n >= 11 || x.tall));
        const notCapped = longCells.filter((x) => !x.capped || x.tall).length;
        if (notCapped) bad(`[${w}px] phase ${p.phase}: ${notCapped} cell(s) with more than 10 items do not scroll inside the cell (or are taller than 360 px)`);
        await page.evaluate((hsh) => { location.hash = hsh; }, `#p${p.phase}-modules`); await page.waitForTimeout(150);
        // module tab chips filter rows
        const chips = page.locator('[data-chips] .chip');
        if (await chips.count() > 1) { await chips.nth(1).click(); const act = await chips.nth(1).getAttribute('data-act'); const wrong = await page.locator(`[data-cases] tbody tr:not([hidden])`).evaluateAll((rs, x) => rs.filter((r) => r.dataset.act !== x).length, act); if (wrong) bad(`[${w}px] phase ${p.phase}: action tab "${act}" shows ${wrong} other row(s)`); }
        await page.locator('.back').click(); await page.waitForTimeout(150);
        if (!(await page.locator('.phase').count())) bad(`[${w}px] "← Chọn phase" does not go back to the phase picker`);
      }
      if (errs.length) bad(`[${w}px] script errors: ${[...new Set(errs)].slice(0, 5).join(' | ')}`);
      await page.close();
    }
    ok('Page checked at 1910 px, 1280 px and 400 px');
  } finally { await browser.close(); srv.sv.close(); }
  finish();
})().catch((e) => { bad(`check crashed: ${e.stack || e.message}`); finish(); });

function finish() {
  fs.mkdirSync(out, { recursive: true });
  const md = [`# Tracker check — ${T.stamp()}`, '', problems.length ? `## ❌ ${problems.length} problem(s) — fix before showing` : '## ✅ OK to show', '', ...problems.map((x) => `- ${x}`), '', '## Checked', ...notes.map((x) => `- ${x}`), ''].join('\n');
  fs.writeFileSync(path.join(out, 'check_report.md'), md);
  console.log(md);
  process.exitCode = problems.length ? 2 : 0;
}
