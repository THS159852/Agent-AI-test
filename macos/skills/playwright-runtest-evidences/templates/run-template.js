/**
 * Execution script template — copy to a temp folder (NOT into the skill or the project),
 * replace the placeholders, then:
 *   node <temp>/run-<TC>.js --script-check   1) trial run: fix every FIX SCRIPT / CHECK LOCATOR, re-run until all SCRIPT OK
 *   node <temp>/run-<TC>.js                  2) real run (evidence, reports, script/run_case.js per case)
 * Keep each case function self-contained (tc / ev / require / literals); shared code → scriptPrelude.
 *
 * One tc.step() per testcase step. Every step that has an expected result MUST record
 * at least one check (ev.expect* / ev.verify / ev.record) — otherwise it is reported as
 * BLOCKED "not verified", never as PASS.
 */
const path = require('path');
const { createRun } = require(path.join('__SKILL_DIR__', 'lib'));   // e.g. F:/Vietlink/agent/Agent-AI-test/windows/skills/playwright-runtest-evidences

(async () => {
  const run = await createRun({
    testcaseFile: '__TESTCASE_FILE__',            // result_runtest_ddmm_hhmm/ is created next to this file
    baseURL: '__BASE_URL__',
    environment: 'STG',                             // free text shown in reports
    analysisFile: '__ANALYSIS_MD__',                // pre-execution analysis (optional) → report/pre-execution-analysis.md
    browser: { name: 'chromium', headless: false, slowMo: 50 },
    video: true,                                    // one video per testcase
    speed: 1.5,                                     // 1 = old pace, 1.25 a bit slower; highlights stay visible (≥ 350 ms)
    scriptCheck: process.argv.includes('--script-check'), // trial run before the real run (SKILL.md 5o)
    // only: ['TC1897_003'],                        // re-run the trial for the cases you fixed
    db: 'stg',                                      // DB profile name (user fills ~/.playwright-runtest-evidences/db-stg.env)
    aws: { profile: undefined, region: 'ap-northeast-1' }, // role assumed by the user before the run
  });

  // ---- TC example: login + image check -------------------------------------------------
  // After reading the whole DOM of the ticket's screens + the ticket: testcases that are missing / not needed
  // (→ "Missing testcases" / "Redundant testcases" sheets of report/test_report.xlsx; the user decides)
  run.testcaseGap({ type: 'missing', area: 'Profile screen', detail: 'No testcase for the [Cancel] button', source: 'DOM',
    suggestion: 'Verify the form closes without saving when [Cancel] is clicked', priority: 'Medium' });
  run.testcaseGap({ type: 'redundant', testcase: 'TC1897_013', overlaps: 'TC1897_001', detail: 'Same check as TC1897_001 step 2', suggestion: 'Merge into TC1897_001' });
  // Any problem during the run (→ "Run issues" sheet)
  // run.issue({ category: 'Environment', testcase: 'TC1897_010', issue: 'STG was down 10:05-10:15 (HTTP 503)', impact: 'Retried after it came back', action: '' });

  await run.case('TC1897_001', async (tc) => {
    const { page } = tc;

    await tc.step(1, async (ev) => {
      await ev.goto('/login');
      await ev.expectVisible(page.getByRole('heading', { name: /login/i }), 'Login screen is displayed');
    });

    await tc.step(2, async (ev) => {
      await ev.fill(page.getByLabel('Email'), process.env.TEST_USER || '');
      await ev.fill(page.getByLabel('Password'), process.env.TEST_PASS || '', { mask: true });
      await ev.click(page.getByRole('button', { name: 'Login' }), { screenshot: true, label: 'Login' }); // orange highlight
      await ev.expectUrl(/dashboard/, 'Redirected to dashboard');
      await ev.expectText(page.locator('.welcome'), 'Welcome', 'Welcome message is shown');
    });

    await tc.step(3, async (ev) => {
      // image under test → green outline (or circle)
      await ev.expectImageLoaded(page.locator('img.avatar'), 'Avatar image is displayed', { shape: 'circle' });
      return 'Avatar displayed correctly';      // optional: actual observed result
    });
  });

  // ---- TC example: API sent by the UI — payload + response -----------------------------
  await run.case('TC1897_010', async (tc) => {
    const { page } = tc;
    await tc.step(1, async (ev) => {
      await ev.goto('/orders/new');
      await ev.fill(page.getByLabel('Quantity'), '2');
      await ev.captureApi('/api/orders', () => ev.click(page.getByRole('button', { name: 'Order' }), { label: 'Order' }), {
        method: 'POST',
        expect: [
          { path: 'url', contains: '/api/orders' },
          { path: 'request.headers["content-type"]', contains: 'application/json' },
          { path: 'request.body.quantity', equals: 2 },              // payload
          { path: 'status', equals: 201 },
          { path: 'response.headers["content-type"]', contains: 'json' },
          { path: 'response.body.data.id', exists: true },           // response
          { path: 'durationMs', lt: 3000 },
        ],
      });
    });
  });

  // ---- TC example: API called directly ------------------------------------------------------
  await run.case('TC1897_011', async (tc) => {
    await tc.step(1, async (ev) => {
      await ev.api({ method: 'GET', url: '/api/orders', params: { status: 'PAID' } }, { expect: [
        { path: 'status', equals: 200 }, { path: 'request.query.status', equals: 'PAID' },
        { path: 'response.body.data', type: 'array' }, { path: 'response.body.data[0].status', equals: 'PAID' },
      ] });
    });
  });

  // ---- TC example: data in DB (read-only) ---------------------------------------------------
  await run.case('TC1897_012', async (tc) => {
    await tc.step(1, async (ev) => {
      await ev.sql('SELECT id, status, quantity FROM orders WHERE id = ?', { params: [1001], expect: [
        { path: 'rowCount', equals: 1 }, { path: 'rows[0].status', equals: 'PAID' }, { path: 'rows[0].quantity', equals: 2 },
      ] });
    });
  });

  // ---- TC example: AWS (role assumed by the user) ------------------------------------------
  await run.case('TC1897_013', async (tc) => {
    await tc.step(1, async (ev) => {
      await ev.aws(['s3api', 'list-objects-v2', '--bucket', 'my-export-bucket', '--prefix', 'exports/2026-12-21/'], { expect: [
        { path: 'output.KeyCount', gte: 1 }, { path: 'output.Contents[0].Key', matches: 'orders\\.csv$' }, { path: 'output.Contents[0].Size', gt: 0 },
      ] });
    });
  });

  // ---- not executable now -----------------------------------------------------------------
  // run.block('TC1897_002', 'No test account with role Admin on STG');
  // run.skip('TC1897_003', 'Out of scope for this run (mobile only)');

  await run.finish();
})().catch((e) => { console.error(e); process.exit(1); });
