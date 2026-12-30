---
name: playwright-mobile-evidences
description: Run QA testcases of a website / web app on mobile and tablet screens — Android and iOS phones and tablets, portrait and landscape — with Playwright device emulation in Chrome / Edge, and collect evidence per device (screenshots, one video per device, reports, bug report per FAIL with the failing devices and OS versions). Same testcase formats, statuses, evidence folders and bug reports as playwright-runtest-evidences. Use when the user asks to test on mobile, tablet, smartphone, iPhone, iPad, Android, responsive, xoay ngang / dọc, test trên điện thoại / máy tính bảng, スマホ / タブレット確認, 横向き / 縦向き.
---

# Playwright Mobile / Tablet Run Test + Evidences

Runs the testcases of a testcase file on **Android and iOS phones and tablets, portrait and landscape**, and stores the
evidence of every device next to the testcase file. It is the mobile edition of **playwright-runtest-evidences** and uses
its library, workflow and rules — read that SKILL.md and follow it; only the differences are written here.

**Path resolution:** `$SKILL_DIR` = the folder containing this SKILL.md. The library is in the sibling skill:
`$RUNTEST_DIR` = `$SKILL_DIR/../playwright-runtest-evidences` (resolve to an absolute path) →
`require('<RUNTEST_DIR>/lib')`. Read `$RUNTEST_DIR/SKILL.md` first (workflow, inputs, statuses, evidence, Do not).

## What is tested

| Item | Default | How to change |
|---|---|---|
| Devices | Android phone **Pixel 7**, iOS phone **iPhone 15**, Android tablet **Galaxy Tab S9**, iOS tablet **iPad Pro 11** | `devices: [...]` — presets `'mobile'` (phones), `'tablet'`, `'all'`, `'android-phone'`, `'ios-phone'`, `'android-tablet'`, `'ios-tablet'`, or any Playwright device name (`'iPhone 15 Pro Max'`, `'Galaxy S24'`, `'Pixel 7a'`, `'iPad Pro 11'` …) |
| Orientation | **portrait and landscape** | `orientations: ['portrait']`, `['landscape']` |
| Per device | own browser context with the device's screen size, pixel ratio, touch, mobile user agent; own video; own evidence sub-folder | — |

Use what the testcase / user asks: a testcase that says "iPhone only" → `devices: ['ios-phone']`; "tablet landscape" →
`devices: ['tablet'], orientations: ['landscape']`. Without any hint: `devices: ['all']`, both orientations, and say so in
the pre-execution analysis.

## Script

```js
const { createRun } = require('<RUNTEST_DIR>/lib');
const run = await createRun({ testcaseFile, baseURL, environment: 'dev',
  devices: ['mobile', 'tablet'], orientations: ['portrait', 'landscape'] });
await run.case('TC_001', async (tc) => {
  // tc.device = { name, platform: 'Android'|'iOS', os, orientation, label, contextOptions }
  await tc.step(1, async (ev) => {
    await ev.goto('/');
    const menu = ev.page.getByRole('button', { name: 'Menu' });     // hamburger on small screens
    if (tc.device.platform === 'iOS' && tc.device.orientation === 'portrait') { /* device-specific path if the UI differs */ }
    await ev.click(menu, { label: 'Menu' });
    await ev.expectVisible(ev.page.getByRole('navigation'), 'Navigation is shown');
    await ev.checkDisplay(ev.page.locator('main'), {});             // cut-off text, overflow, broken images
  });
}, { bug: { function: 'Navigation' } });
// one testcase on other devices only: run.case(id, fn, { devices: ['ios-tablet'], orientations: ['landscape'] })
await run.finish();
```

- The same function runs once per device × orientation. Write locators that work on every screen size (roles, labels,
  text); branch on `tc.device` only where the testcase / UI really differs.
- Touch: `ev.click` works on touch devices (it taps). For swipe / long press use `ev.page.touchscreen` or
  `locator.dispatchEvent` and record the result with a check.
- Layout checks that matter on small screens: `ev.checkDisplay(scope)` (cut-off text, overflow, broken image),
  `ev.verify('No horizontal scroll', …)`, menu / navigation visible, buttons reachable, fixed headers not covering content.

## Results

- Case status = the worst device: any device FAIL → FAIL. The step tables show one line per device
  (`[iPhone 15 (iOS 17.5) - portrait] …`); `evidence-report.md` has a **Devices** table (device, OS, browser, orientation,
  status, reason).
- Evidence: `evidences/case_XX_<ID>/<device>_<orientation>/` (`pixel-7_portrait/step_01.png`, its video …).
- **Bug report** (FAIL): one bug per testcase listing the failing devices — title `[Bug][<screen>][<function>][Android/ iOS] …` (same text rules as playwright-runtest-evidences 5j: no document IDs, 発生内容 3 lines, `scripts/check-bug-reports.js` clean)
  (only the platforms that failed), 発生内容 with one bold label + screenshot per failing device, 再現環境 one line per
  failing device: `<device> - <OS version> - <browser> (<orientation>)`. Folders `bug/case_XX_<ID>/bug_1`,
  `bug_2_retest` … as in playwright-runtest-evidences 5j — rewrite the summary after the run the same way.
- Rerun the FAIL testcases (`rerun: 'failed'`), resume (`resume: true`), comparison with the previous run, visual diff,
  evidence Excel, testcase suggestions and secret masking work the same way.

## Limits — tell the user in the pre-execution analysis

- **Emulation in Chrome / Edge**: screen size, pixel ratio, touch, user agent, responsive CSS and orientation are those of
  the device, but the engine is Chromium. iOS **Safari (WebKit)**-only bugs, real device performance, the on-screen
  keyboard, OS dialogs and gestures of the OS are not reproduced → when a testcase depends on them, mark the step
  BLOCKED ("needs a real iOS device / Safari") or let the user check on a real device.
- **Native apps** (Android / iOS app, app version) are not covered by this skill — only websites / web apps in the mobile
  browser. Report app testcases as BLOCKED (not supported).
- OS versions in the reports are those of the device profiles (e.g. Android 14, iOS 17.5). If the user tests against
  another OS version, pass it: `devices: [{ name: 'iPhone 15', os: 'iOS 18.2' }]`.

## Do not

Everything in the "Do not" list of playwright-runtest-evidences, and:
- Do not claim a result on real Safari / a real device from an emulated run — the reports say "(emulated)".
- Do not reduce the device × orientation matrix silently; say which devices ran.

## Languages

Multi-language app: add `languages: ['ja', 'en', 'vi']` (and `languageSwitch`) to `createRun` together with
`devices` — each testcase runs for every device × orientation × language (`<device>_<orientation>_ja/` …). Rules,
`tc.t()` and `ev.checkI18n`: playwright-runtest-evidences 5l.
