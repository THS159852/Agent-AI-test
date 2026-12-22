---
name: playwright-runtest-evidences
description: Execute QA testcases from a testcase file or page (Excel .xlsx/.ods, CSV, Markdown/.txt, JSON, Word .docx, HTML, or Backlog Documents/Wiki — format auto-detected) with Playwright, after analysing them against requirements and source code. Checks UI, API (request payload + response, also requests captured from the UI), database (MySQL/PostgreSQL, read-only) and AWS CLI (assumed role, read-only), and collects per-testcase evidence (highlighted screenshots, rendered API/DB/AWS evidence images, one video per testcase, evidence-report.md), tracks PASS/FAIL/BLOCKED/SKIPPED/NOT RUN per testcase and per step, and writes a result_runtest_ddmm_hhmm folder next to the testcase file with report/ (HTML, Markdown, JSON, exported testcase results) and evidences/case_XX_TestCaseID/. Use when the user asks to run/execute testcases, run test with evidence, take evidences, chạy testcase, chạy test lấy evidence, テスト実行, エビデンス取得.
---

# Playwright Run Test + Evidences

Runs the testcases of a testcase file, verifies every expected result, and stores traceable evidence + reports next to
the testcase file. Supported checks: **UI**, **API**, **Database**, **AWS CLI**. (Terminal / third-party CLI checks are
not supported yet — mark such steps BLOCKED "not supported by the skill" or let the user verify them manually.)

**Path resolution:** `$SKILL_DIR` = the folder containing this SKILL.md
(e.g. `F:/Vietlink/agent/Agent-AI-test/windows/skills/playwright-runtest-evidences`). Use absolute paths everywhere.
The user guide for humans is `$SKILL_DIR/guide.md`.

## Requirements — nothing to download

All libraries are bundled in `$SKILL_DIR/lib/vendor/` (playwright-core, exceljs, webm-muxer, mysql2, pg). **Never run
`npm install` or `npx playwright install` for this skill** — it must work on machines that cannot download files
(Windows or macOS). The machine only needs:

1. **Node.js ≥ 18** — check with `node -v`. If missing, stop and tell the user Node.js must be installed by their IT
   (do not try to download it).
2. **Google Chrome or Microsoft Edge** installed. The runner launches, in order: Playwright's downloaded Chromium
   (if any) → installed Chrome → installed Edge. The chosen browser is printed (`🌐 Browser: …`) and stored in reports.
3. Only for DB checks: a DB connection profile filled in by the user (see step 3). No DB client/driver is needed —
   the user's DBeaver is not used by the skill; the user types the same IP/port/user/password they use in DBeaver.
4. Only for AWS checks: the **AWS CLI** installed and a role **assumed by the user** before the run (see step 3).

Video: when Playwright's ffmpeg is not present (normal on offline machines), each testcase video is recorded with
the Chrome screencast + built-in WebCodecs encoder instead (`ℹ️ … recording video with Chrome screencast`).
Same output: one `execution_<TestCaseID>.webm` per testcase, seekable, with highlights visible.

## Workflow — follow in order

### 1. Identify and parse the testcase file

- The user gives a file path (or a folder → pick the testcase file in it; ask only if there are several candidates).
- **Never ask for the format.** It is auto-detected (extension, then content sniffing):
  `.xlsx/.xlsm` (every sheet), `.csv/.tsv`, `.md/.txt` (tables or `## TC_ID: title` sections), `.json`,
  `.docx` (Word tables / headings), `.html/.htm` (exported pages: Confluence, Google Docs, saved web pages),
  `.ods` (LibreOffice), and **Backlog Documents / Wiki**. `.xls`, `.doc`, `.pdf`, `.numbers` → ask the user to save as
  `.xlsx` / `.docx` / `.md`. Google Sheets → File › Download › `.xlsx`.
- **Testcases written in Backlog** (Documents or Wiki, URL or ID given by the user): read them with the Backlog
  read-only MCP (`get_document` / `get_wiki`, set up as in the `backlog-qa` skill — if it does not connect, tell the
  user). Save the tool's JSON response **unchanged** as `<project testcase folder>/<name>.backlog.json` (ask which
  folder when unclear) and use that file as `testcaseFile`: Backlog Documents (rich text / tables) and Wiki (Markdown or
  Backlog notation `* heading`, `|a|b|h` tables) are converted automatically, and `result_runtest_*` goes next to it.
  Excel/Word testcases attached to a Backlog issue or wiki: download the attachment into the testcase folder (or ask the
  user to) and run the file.
- Run:
  ```bash
  node "$SKILL_DIR/scripts/parse-testcases.js" "<testcase file>" --json "<temp dir>/parsed.json"
  ```
  It prints each Test Case ID, title, preconditions, test data, steps and expected results, plus warnings
  (duplicate IDs, missing steps/expected results, header not found). Header names in EN/VI/JA are recognised
  (`Test Case ID`, `Title`, `Pre-condition`, `Steps`, `Test Data`, `Expected Result`, `前提条件`, `手順`, `期待結果`, `Kết quả mong đợi`…).
- If parsing is wrong (unusual layout), read the file yourself and fix the understanding — do **not** edit the file.

### 2. Pre-execution analysis (report BEFORE running)

For each testcase:

1. Read ID, title, preconditions, steps, test data, expected results.
2. Compare with available requirements/specifications (ticket, spec docs, browser product doc, user story — look in the
   testcase folder, the project, or what the user provided).
3. If source code is available, inspect the relevant implementation (routes, validation, messages, permissions) and
   compare its behaviour with the testcase and the requirements.
4. List inconsistencies: requirement ↔ testcase, testcase ↔ source code, expected result ambiguous/untestable,
   missing data/account/precondition, steps that cannot be automated.

Write the findings to `<temp dir>/pre-execution-analysis.md` using this structure, and show a short version to the user:

```markdown
# Pre-execution analysis — <testcase file>
## Sources used
- Requirements: <files/tickets> | NOT AVAILABLE
- Source code: <paths> | NOT AVAILABLE
## Findings
| # | Test Case ID | Type (Req↔TC / TC↔Code / Missing info / Not automatable) | Detail | Impact on execution |
## Analysis limitations
- e.g. No requirement document available — expected results taken as written in the testcase.
## Execution plan
| Test Case ID | Run / Block / Skip | Check types (UI / API / DB / AWS) | Evidence plan (screenshots, highlight targets, API/DB/AWS evidence, video) |
```

Rules:
- **Never modify the original testcase** and never change an expected result based on assumptions. Execute against the
  expected result as written; report the mismatch.
- If requirements or source code are unavailable, continue with what exists and state the limitation explicitly.
- Proceed with execution after reporting. Stop and ask only when something blocks execution (no URL, no credentials,
  no environment) or the user asked to review findings first.

### 3. Gather execution inputs

- Target URL / environment, accounts. Read credentials from env vars or files the user points to;
  **never print passwords/tokens** in output, scripts committed anywhere, or reports (`ev.fill(..., { mask: true })`).
- **Test URL (dev/stg instead of local):** pass it as `baseURL`. The web app's own login screen is part of the
  testcase steps (credentials from env vars / files the user points to), not of Basic Auth.
- **HTTP Basic Auth (browser user/password dialog in front of some dev sites):** by default, for any non-localhost
  `baseURL`, the run opens a small "Basic Auth" form in Chrome before the first testcase. The **user types** the
  username + password there; a site without Basic Auth → the user presses **Enter twice** (both empty) to skip.
  The entry is checked against `baseURL` first (401 → asked again, up to 5 times; site needs Basic Auth but left
  empty → asked again). Values are kept **in memory only** for that run — never ask for them in chat, never put them
  in scripts, env files or reports; every run asks again. Not entered within 10 min → all testcases BLOCKED.
  Because the run waits for the user: **start the run script in the background**, then tell the user (in their
  language) "Chrome đang chờ bạn nhập Basic Auth — không có thì nhấn Enter 2 lần". `basicAuth: false` turns it off
  (e.g. the user says there is none). For a localhost URL the form only appears when the site answers 401 with a Basic
  Auth challenge (`basicAuth: 'prompt'` forces it).
- Use the Playwright MCP browser (`browser_navigate`, `browser_snapshot`) to explore the app and find robust locators
  (`getByRole`, `getByLabel`, `getByText`, `data-testid`) before writing the script. Also note the API endpoints the
  UI calls (`browser_network_requests`) for the API checks.

**Database (user types the connection, the agent never sees it):**
1. Ask the user for a short connection name (e.g. `stg`), then run
   `node "$SKILL_DIR/scripts/db-profile.js" init <name>` — it creates `~/.playwright-runtest-evidences/db-<name>.env`
   and prints its path + the command to open it (`open -e …` on macOS, `notepad …` on Windows).
2. Ask the user to fill in **DB_ENGINE (mysql | postgres), DB_HOST (IP), DB_PORT, DB_USER, DB_PASSWORD, DB_NAME**
   (same values as in DBeaver) and save. **Never open, read, cat or print this file**, never ask the user to paste the
   password into the chat.
3. `node "$SKILL_DIR/scripts/db-profile.js" status <name>` (shows only which keys are filled) →
   `node "$SKILL_DIR/scripts/db-profile.js" test <name>` (connects, `SELECT 1`). Fix with the user until ✅.
4. If the DB is reachable only through an SSH tunnel/bastion, the user must open the tunnel themselves and put the
   local forwarded host/port in the profile.

**AWS (user assumes the role, the skill uses it):**
1. Ask the user to assume the role **before** the run, in a way visible to this session:
   - an AWS profile with `role_arn` / SSO in `~/.aws/config` (then pass `aws: { profile: '<name>' }` to `createRun`), or
   - export the temporary credentials in a terminal and start Claude Code **from that terminal**.
2. The run calls `aws sts get-caller-identity` first; the assumed role ARN is shown on every AWS evidence and in the
   report. No valid credentials / expired → the AWS steps are **BLOCKED** ("assume the role first"); ask the user to
   re-assume, then re-run.

- **Which testcases run — Status / Bug columns of the testcase file** (every run, every kind of testcase; `run.case`
  applies it automatically, `node scripts/parse-testcases.js <file>` prints the decision per case):

  | Status (or Bug column) | Run? |
  |---|---|
  | Open / In progress / empty (未実施, 実施中, Đang test…) | **Run** |
  | Blocked / CNT / Could Not Test (ブロック, 実施不可…) | SKIPPED |
  | Has a bug — status Bug / Fail / NG / Reopen / Resolved / Fixed, or the Bug column filled | SKIPPED, until the user asks for a retest: `createRun({ retest: ['TC_ID', …] })` or `retest: true` (all) |
  | Pass / Done / Closed | SKIPPED (already done) |
  | Other value | SKIPPED (reason shows the value) |

  No Status column → all run (the Status is normally empty). Only the user can turn the filter off (`statusFilter: false`).
  **Blocked / CNT / bug reported later by PM or dev and told by the user in chat** → do not edit the testcase file;
  pass them in the next run: `createRun({ statusOverrides: { TC_001: 'Blocked', TC_007: 'CNT', TC_009: 'Bug PRJ-12' } })`
  (overrides the file; the report says "reported by PM / dev"). Markdown: a
  `**Status:** Blocked` / `**Bug:** PRJ-12` line in the testcase section works the same.
- **Test scope** — ask if the user did not say:
  - **Happy case** (default, `createRun({ scope: 'happy' })`): testcases whose expected result is an error / validation
    message are **SKIPPED** automatically ("Error-message testcase — not run in a happy-case run"). If the user asks to
    include the error messages: `createRun({ scope: 'happy', errorMessages: true })`.
  - **Full regression** (`createRun({ scope: 'regression' })`): every testcase runs, error-message testcases included —
    for data created from CMS, UI, API and AWS.
  - Error messages are tested **only through the testcases of the file**. Never add flows or negative cases that are
    not in the testcase file. A testcase is detected as an error-message case from its expected result ("error",
    "is required", "invalid", "not allowed", "422", エラー, 必須, lỗi, bắt buộc…; "no errors" does not count); override with
    `run.case(id, fn, { errorCase: true | false })`. The report shows the scope.

### 4. Decide the evidence for each testcase (your judgement)

| Situation | Evidence |
|---|---|
| Expected result verified (message, screen, value, state) | `ev.expect*` → screenshot with the verified element highlighted **green** |
| Click that matters for the scenario | `ev.click(locator, { screenshot: true })` → **orange** highlight, visible in video and screenshot |
| Image / logo / banner / image area under test | `ev.expectImageLoaded(locator, desc, { shape: 'circle' })` or `ev.screenshot(label, { highlight, shape: 'circle' })` → **green** outline/circle |
| Input fields | `ev.fill` → short **blue** highlight in the video |
| Failure | automatic screenshot, failed element outlined **red** |
| API called directly (endpoint test) | `ev.api(spec, { expect })` → evidence image: method, URL, query, request headers, **payload**, status, response headers, **response body**, timing + checks table; `step_NN_api.json` |
| API sent by the UI (button/submit) | `ev.captureApi(match, () => ev.click(...), { method, expect })` → same evidence for the **real request the frontend sent** |
| Data saved/changed in DB | `ev.sql(query, { connection, params, expect })` → evidence image like a DBeaver result grid (checked cells outlined green/red) + `_sql.csv`, `_sql.json` |
| AWS resources (S3 file, logs, DynamoDB item, Lambda config…) | `ev.aws([...args], { expect })` → terminal-style evidence with the assumed role + `_aws.txt` |
| Every executed testcase | its **own** video `execution_<TestCaseID>.webm` (on by default); API/DB/AWS evidence is also shown as an overlay in the video |

Take screenshots at meaningful points (verifications, state changes, failures) — not after every keystroke.
Overlays are `pointer-events:none` elements appended to `<html>`; they never change application logic or results.
A small caption badge (`case_01_TC1897_001 • Step 2`) is shown bottom-right so video frames are traceable.

### 5. Write the execution script

Copy `$SKILL_DIR/templates/run-template.js` to the session temp/scratchpad folder (**never** into the skill folder or the
user's project), fill it in, and run it with `node <script>`. Structure:

```js
const { createRun } = require('<SKILL_DIR>/lib');
const run = await createRun({ testcaseFile, baseURL, environment, analysisFile, browser: { headless: false } });
await run.case('TC1897_001', async (tc) => {          // one context + one video per testcase
  await tc.step(1, async (ev) => {                     // step numbers = testcase step numbers
    await ev.goto('/login');
    await ev.expectVisible(tc.page.getByRole('heading', { name: 'Login' }), 'Login screen is displayed');
  });
  await tc.step(2, async (ev) => { /* actions + checks for step 2 */ });
});
run.block('TC1897_004', 'No admin account on STG');   // cannot execute → BLOCKED
run.skip('TC1897_005', 'Mobile only — out of scope'); // intentionally excluded → SKIPPED
await run.finish();                                    // untouched testcases → NOT RUN; writes all reports
```

Script rules:
- One `run.case()` per testcase, in testcase order. Use the **original Test Case ID** string.
- One `tc.step(n)` per testcase step. Steps without expected result may have no check; **every step with an expected
  result must record at least one check** (`ev.expectVisible/expectHidden/expectText/expectUrl/expectImageLoaded/expectCount/verify/record`).
  A step without a check is reported **BLOCKED – not verified**, never PASS. Do not mark PASS just because actions ran.
- Preconditions/setup (login, data creation) go inside `run.case` before the steps; an error there = BLOCKED.
- Use `ev.block('reason')` when the environment/data/account prevents continuing (→ BLOCKED, not FAIL).
- Return a string from a step to set the "actual observed result" explicitly when helpful.
- **API checks must cover what the expected result says, and at least**: `status`, `method`, `url` (or path), the
  relevant **payload** fields (`request.body.*`, `request.query.*`), the **response** body fields (`response.body.*`) and,
  when relevant, `response.headers["content-type"]` and `durationMs`. Each check is one row in the evidence image.
- **DB / AWS are read-only.** Never pass `allowWrite: true` unless the user explicitly asked for that exact write in
  this conversation. Use parameters (`?` for MySQL, `$1` for PostgreSQL) instead of concatenating values.
- A DB/AWS/API problem that prevents checking (cannot connect, no credentials, SQL error) → BLOCKED automatically.
  A check that runs and does not match → FAIL.

### 5b. Incomplete or unclear steps — work them out from the page

The user may give only a testcase file. Steps can be missing or vague ("register a user", "fill in the form"). Do not
stop and do not mark them BLOCKED just because the wording is short:
1. Open the screen with the Playwright MCP browser and read the DOM (`browser_snapshot`): find the fields, blocks/sections,
   dropdowns, date pickers and buttons the step needs.
2. Do the missing actions in the script and record each one with `ev.inferred('Clicked "Next" to reach the confirm screen')`.
3. Verify the expected result exactly as written. Inferred actions do not change the expected result. If it matches →
   PASS. Reports list the inferred actions as "Inferred" for the user to review.
4. BLOCKED only when the page still does not show how to do it (element absent, needs data/account you do not have).

### 5c. Test data and forms

- **Test data = fixed, meaningful English values** that look like real input — never random strings, timestamps, UUIDs
  or "asdf/test123". Use the testcase's test data when given. Same data on every rerun.
- Type the data the test creates with `ev.fillData()`: it appends the marker **VL Test** in a form the field accepts
  (text "Customer feedback about delivery VL Test", email "john.smith.vltest@example.com", URL ".../vl-test";
  number/tel/date/pattern fields keep a valid plain value; maxlength respected). Use plain `ev.fill()` only for login
  credentials, search keys and values that must match existing data.
- **Select boxes and dates: choose exactly what the testcase says** (`ev.selectData()`, `ev.pickDate()` or click the
  option / calendar day). If the testcase does not say, choose the value that fits the scenario — never a random option.
- **Fill every block/section of the form** with valid data — also the required fields the testcase does not mention —
  so the submission is valid and no case is missed. Before submitting, `await ev.emptyRequiredFields()` must return
  `[]` (fill what it lists; for multi-step forms check each page).
- **Buttons: check them all.** On each screen under test call `ev.checkButtons(scope, { expect })` — every visible
  button is outlined in one screenshot and recorded (label, enabled/disabled); `expect` verifies the states the testcase
  states. Click and verify the result of every button the testcase names. Never click destructive buttons (delete,
  pay, send to real users…) unless the testcase asks for it.

### 5d. API and AWS test data (files per testcase)

- **AWS (e.g. upload with `aws s3 cp`)**: generate the file to upload from the testcase, or from the sample file the
  user gives during the test, with `ev.testDataFile(name, content | { from: sample }, { expect })` **before** the AWS
  command. Meaningful English data, VL Test marker in text values and in the file name (`customers_vltest.csv`).
  The file goes to `aws-test-data/case_XX_<TestCaseID>/` (same tree as `evidences/`) and is **checked right away**
  (`expect`: csv header/rows, json keys, size, VL Test…); invalid → BLOCKED, nothing is uploaded. Then upload the
  returned `path` (`allowWrite: true` only with the user's approval) and verify with read-only commands.
- **API**: payloads built before the call follow the same flow with `kind: 'api'` (`api-test-data/case_XX_<ID>/`; the
  returned `data` is the parsed JSON to send). Every `ev.api` / `ev.captureApi` request is also saved there
  automatically (secrets masked).
- `run.finish()` writes **API collections** to `api-test-data/`: Postman (collection + environment), a Bruno collection
  (VS Code extension / Bruno app) with one folder per testcase, asserts from the run's checks, and a `.env`. Each
  `api-test-data/case_XX_<ID>/` also gets `curl.txt` — the cURL of that testcase's calls (security values as `${VAR}`). Normal
  values in `.env` are filled; **security values (username, password, token, key, cookie…) are left empty** for the
  user to fill. Turn off with `createRun({ apiCollections: false })`.

### 5e. AWS flow — required evidence

For an AWS testcase (file → S3 → Lambda / Batch → DB), record **all** of these, each in the testcase's evidence folder:

| Evidence | Helper |
|---|---|
| Test data file (validated before upload) | `ev.testDataFile(...)` → `aws-test-data/case_XX_<ID>/` |
| Upload log + object in S3 (size = local file) | `ev.s3Upload(file, 's3://…', { allowWrite: true })` — write, user's approval |
| Lambda run (START, END/REPORT, no ERROR, expected log lines) + full log | `ev.lambdaRun(name, { filter, mustContain })` |
| Batch job (created after the upload → SUCCEEDED/FAILED, poll history) + its log | `ev.batchJob({ jobQueue, jobName })` |
| DynamoDB item(s) | `ev.dynamo({ table, key \| keyCondition+values, expect })` |
| Database rows (MySQL / PostgreSQL — same connection as DBeaver) | `ev.dbRecord(...)` / `ev.sql(...)` |
| Any other log group | `ev.awsLogs({ logGroup, filter, mustContain })`; anything else to wait for: `ev.awsWaitFor(args, until)` |

Logs and jobs are searched from the time of the last `s3Upload` of the testcase (`since` to override) and by the
file name, so logs of other people's runs are not mixed in. The report gets an **AWS timeline** (upload → Lambda →
Batch). Ask the user for the Lambda function name, Batch job queue/name, DynamoDB table and DB connection if the
testcase/specs do not say.

### 5f. DB check after creating or changing data

When the testcase step or expected result asks to check the data in the DB (data saved / updated / deleted / imported)
— after a UI submit, CMS create/edit, API POST/PUT/PATCH/DELETE or AWS import — **write the query yourself** and
verify the record:
- Find the record by what the test entered (VL Test values, email, the id returned by the API/UI); select only the
  columns the expected result is about (+ id, status, created/updated time).
- Prefer `ev.dbRecord(table, where, { columns, orderBy, expect })` (parameterised, engine-aware); use `ev.sql` for joins.
- Every query (SQL and DynamoDB) is listed in order in `evidences/case_XX_<ID>/queries.txt`; each SQL also has its
  own `.sql` (re-run in DBeaver), `.csv`, `.json` and image.
- DB connection from DBeaver: `node scripts/db-profile.js dbeaver` (list) → `… dbeaver "<connection>" <name>` copies
  engine/host/port/database; the user fills DB_USER / DB_PASSWORD.

### 5g. CMS → Frontend (website / app) — only when the testcase asks

Apply these checks **only when a step or expected result of the testcase mentions the Frontend** (website, public
page, app, "displayed to users"…) — whether the data comes from the CMS, an API or an AWS import. No mention → skip.

| Target | Helper |
|---|---|
| Record created in the CMS is in the CMS list (row found, column by column) | `ev.expectListItem(list, 'Title VL Test', { columns: { Title, Status, … }, search })` |
| Data shown on the Frontend | `const front = await tc.openPage('/news', { fresh: true })` (guest; full URL for another site), `const f = ev.onPage(front)` |
| API of the Frontend returns the data (payload + response) | `f.captureApi('/api/…', () => f.goto(...), { expect: [{ path: 'response.body.data', hasItem: { title, status } }] })` |
| Data displayed correctly, no UI error | `f.checkDisplay(scope, { texts: [values] })` (visible, no undefined/null/NaN/[object Object]/Invalid Date/{{ }}/&lt;/broken encoding, no broken image, not cut off, no horizontal overflow) + `f.expectNoPageErrors()` (console error, JS exception, failed request, HTTP 4xx/5xx → `page-errors.txt`) |
| Same values in CMS / API / Frontend / DB | `ev.compareData('Article', { CMS, API, 'Website UI': ui, DB: row }, ['title', 'status', …])` → one comparison table |

Text cut off on purpose (ellipsis in a card) → `checkDisplay(..., { allowTruncated: true })` only when the design says so.

### 5h. File upload fields (image, gif, document…)

When data created in the CMS/UI has a file upload, test **every allowed format and the formats that must be refused**
— take the allowed list, size limit (and any other rule) from the requirement/testcase; never guess them. Generate the
files, do not ask the user for them:

```js
const files = await ev.uploadTestFiles({ allowed: ['jpg', 'png', 'gif'], maxBytes: 2 * 1024 * 1024 });
await ev.checkUploads(page.locator('input[type=file]'), files, {
  accepted: page.locator('.preview'), rejected: page.locator('.error-message'),
  after: async () => { /* e.g. click Save when the app validates on submit */ },
});
```

- Generated (real, openable, "VL Test" inside): png / jpg / webp (drawn in the browser), animated gif, bmp, svg, pdf,
  docx, xlsx, zip, txt, csv, json, html, php, js → `upload-test-data/case_XX_<ID>/`, checked to open before use.
- Allowed formats → must be **accepted**; every other format → must be **rejected**; plus edge cases: upper-case
  extension and Japanese file name (accept), exactly the size limit (accept), 1 byte over (reject), empty file
  (reject), fake content with an allowed extension (reject), double extension `.jpg.php` (reject).
- Formats that cannot be generated (video, heic…) are noted in the report — use a user sample:
  `uploadTestFiles({ allowed, samples: { mp4: 'path/to/sample.mp4' } })`. Custom refusal list: `rejected: [...]`.
- Each file: one screenshot (input + preview/error outlined) and one check row with the message shown. After the
  matrix, upload one allowed file and continue the testcase flow (save, list, Frontend…).

### 5i. Error-message testcases (full regression, or when asked)

Implement exactly what the error-message testcase says:
- **UI / CMS**: `ev.expectErrorMessage('Title is required', { field, value: '', submit, errors, notSaved })` — the
  message from the expected result is shown (native browser validation counts), the field and message are outlined,
  and `notSaved` proves the data was not created.
- **API**: `ev.apiErrors(validRequest, [{ kind: 'missing:title', status: 422, message: 'title is required' }], { messagePath })`
  — kinds `missing:<field>`, `wrongType:<field>`, `tooLong:<field>:<n>`, `noAuth`, `empty` or `{ spec }`; 5xx is a FAIL.
- **AWS**: the invalid file named by the testcase (`ev.testDataFile`) → `ev.s3Upload` → `ev.lambdaRun` / `ev.awsLogs`
  with `mustContain` the error (and `failOn: null` when an error line is the expected result) → `ev.dbRecord` expecting
  `rowCount: 0`.
- File uploads: the refused formats of `checkUploads` are error cases too — run them when the testcase asks for them.

### 6. Run, then review the results

```bash
node "<temp dir>/run-<name>.js"
```

Then:
1. Open `report/summary.md` and, for every FAIL, look at the screenshot (Read the PNG) and decide:
   - Real product defect → keep FAIL.
   - Script problem (wrong locator, timing) → fix the script and run again (a **new** result folder is created;
     old folders are never overwritten. Ask the user before deleting an invalid run folder).
   - Environment problem → it must be BLOCKED (use `ev.block`).
2. For a step reported "not verified" that you verified by viewing the evidence, edit `report/results.json`
   (step `status`, `actual`, `reason: "Verified manually from step_0N.png"`), then rebuild every report:
   ```bash
   node "$SKILL_DIR/scripts/regenerate-report.js" "<result_runtest_ddmm_hhmm folder>"
   ```

### 7. Report to the user

Give: result folder path, status summary (Total / PASS / FAIL / BLOCKED / SKIPPED / NOT RUN / pass rate),
a table of FAIL & BLOCKED with reason and evidence folder, pre-execution findings that remain open, and analysis limitations.

## Statuses

| Status | Meaning |
|---|---|
| PASS | All expected results were verified by a check |
| FAIL | At least one expected result was not met (check failed / action on app failed) |
| BLOCKED | Could not proceed: missing prerequisite, information, account, environment, or expected result could not be verified automatically |
| SKIPPED | Intentionally excluded (`run.skip`) |
| NOT RUN | Not executed in this run |

Recorded at testcase **and** step level. After a FAIL/BLOCKED step, remaining steps are NOT RUN.
Case status: any FAIL → FAIL; else any BLOCKED → BLOCKED; all steps PASS → PASS.

## Output structure (created automatically next to the testcase file)

```text
Testcases/
├── testcase_1897.xlsx                      ← never modified
└── result_runtest_2112_0930/               ← ddmm_hhmm; _2, _3… if the minute already exists
    ├── report/
    │   ├── index.html                      ← interactive report (filters, thumbnails, videos)
    │   ├── summary.md
    │   ├── results.json                    ← full data (case + step level)
    │   ├── pre-execution-analysis.md       ← when analysisFile/analysis was given
    │   └── testcase_results.xlsx|.csv|.md|.json   ← auto-selected by input format
    └── evidences/
        ├── evidence-report.md              ← index of all evidence folders
        ├── case_01_TC1897_001/
        │   ├── step_01.png
        │   ├── step_02.png, step_02_2.png
        │   ├── step_03.png + step_03_api.json      ← API evidence (image + full request/response)
        │   ├── step_04.png + step_04_sql.csv/.json ← DB evidence
        │   ├── step_05.png + step_05_aws.txt       ← AWS CLI evidence
        │   ├── execution_TC1897_001.webm
        │   └── evidence-report.md
        └── case_02_TC1897_002/ …
```

Evidence folder = `case_<execution sequence 2 digits>_<original Test Case ID>` — always traceable even if order changes.
SKIPPED and pre-blocked (`run.block`) testcases have no evidence folder; they are listed in the reports.

### Export by input format (automatic)

| Input | Exports in `report/` |
|---|---|
| `.xlsx` | `testcase_results.xlsx` = copy of the original workbook + columns *Execution Status, Actual Result, Failure/Block Reason, Evidence, Executed At* + sheets *Execution Summary*, *Step Results*; plus HTML/MD/JSON |
| `.csv` | `testcase_results.csv` (original columns + result columns) and `testcase_results.xlsx`; plus HTML/MD/JSON |
| `.md` | `testcase_results.md` (each testcase with status, actual result, step table, evidence links); plus HTML/JSON |
| `.json` | `testcase_results.json` (original objects + result fields); plus HTML/MD |

## Library reference (`require('<SKILL_DIR>/lib')`)

`createRun(opts)` — `testcaseFile` (required), `baseURL`, `environment`, `analysisFile` | `analysis` (markdown),
`browser: { name: 'chromium'|'firefox'|'webkit', headless, slowMo, launchOptions }`, `contextOptions` (viewport, storageState, httpCredentials, locale…),
`video` (default true), `videoMode` (`'auto'` default: Playwright video if ffmpeg exists, else Chrome screencast | `'native'` | `'screencast'`),
`caption` (default true), `highlightMs` (default 700),
`testDataSuffix` (marker added by `fillData`, default `'VL Test'`), `apiCollections` (default true), `scope` (`'happy'` default \| `'regression'`), `retest` (`true` \| `['TC_ID']` — run cases that have a bug), `statusFilter` (default true), `errorMessages` (run error-message testcases in a happy run), `basicAuth` (`'prompt'` = ask in the browser — default for a non-localhost baseURL | `false` | `{ username, password }`), `basicAuthTimeoutMs` (default 600000),
`db` (default DB connection name for `ev.sql`), `aws: { profile, region }` (defaults for `ev.aws`), `overlayMs` (how long API/DB/AWS evidence stays on screen in the video, default 1500; 0 = no overlay).
To force a browser: `browser: { launchOptions: { channel: 'chrome' } }` (or `'msedge'`, or `executablePath`).

`run.case(id, async (tc) => …, { video, contextOptions, highlightMs })` · `run.skip(id, reason)` · `run.block(id, reason)` · `run.finish()`

`tc.page`, `tc.context`, `tc.dir` · `tc.step(no | { no, action, expected }, async (ev) => …)` · `tc.note(text)`

`ev` (inside a step):

| Method | Purpose |
|---|---|
| `goto(url)` | navigate; failure → BLOCKED |
| `click(locator, { screenshot, label })` | orange highlight → (screenshot) → click |
| `fill(locator, value, { mask })` | blue highlight → fill; `mask` hides the value in reports. Credentials, search keys |
| `fillData(locator, value, { label })` | test data: fill with the **VL Test** marker in a valid form; returns the typed value |
| `selectData(locator, option, { label })` | native `<select>`: choose by label, then value; option missing → BLOCKED (lists options) |
| `pickDate(locator, 'YYYY-MM-DD', { label, format })` | date/datetime-local/month input, or text field in `format` (default YYYY/MM/DD) |
| `emptyRequiredFields(scope?)` | required fields still empty in all blocks → `[{ label, name }]` |
| `checkButtons(scope?, { expect })` | all visible buttons: screenshot + check per button; `expect` { 'Save': 'enabled' \| 'disabled' \| 'visible' } |
| `testDataFile(name, content \| { from }, { kind: 'aws'\|'api', expect, source })` | test data file in `aws-test-data/`/`api-test-data/` `case_XX_ID/`, validated before use (invalid → BLOCKED); returns `{ path, rel, data }` |
| `s3Upload(file, s3Uri, { allowWrite })` | S3 upload (write) + head-object proof; sets the time used by the log/job helpers |
| `lambdaRun(name, { filter, mustContain, logGroup })` | waits for the Lambda log (START … REPORT), no error lines, saves `cloudwatch.log` |
| `batchJob({ jobQueue, jobName \| jobId, expectStatus })` | finds the job created after the upload, waits for the end, checks status, saves its log |
| `awsLogs({ logGroup, stream, filter, since, until, mustContain, failOn })` | CloudWatch log evidence (image + full `.log`) |
| `awsWaitFor(args, until, { timeout, interval })` | poll a read-only AWS command until a condition; poll history saved |
| `dynamo({ table, key \| keyCondition, values, expect })` | DynamoDB get-item / query; check `item.*`, `items[n].*`, `count` |
| `dbRecord(table, where, { columns, orderBy, expect })` | generated parameterised SELECT for the record the step created |
| `tc.openPage(url, { fresh, baseURL, name })` / `ev.onPage(page)` | another page in the testcase (front site, guest) / use any helper on it |
| `expectListItem(list, match, { columns, search, row })` | the created record is in the list; columns checked by header; row highlighted |
| `checkDisplay(scope, { texts, allowTruncated, ignore })` | values visible + no placeholder/garbage text, broken image, cut-off value, horizontal overflow |
| `expectNoPageErrors({ since: 'step'\|'case', ignore })` | no console error / JS exception / failed request / HTTP ≥ 400 on the testcase pages |
| `compareData(title, sources, fields)` | same values across CMS / API / UI / DB — comparison table image + json |
| `timeline(text)` | add an event to the testcase AWS timeline |
| check op `hasItem` | `{ path: 'response.body.data', hasItem: { title: 'X VL Test' } }` — array contains an item with these fields |
| `uploadTestFiles({ allowed, maxBytes, minBytes, rejected, samples })` | generate + validate upload files (allowed / refused formats + edge cases) → `[{ name, path, expect, reason }]` |
| `checkUploads(input, files, { accepted, rejected, observe, before, after, reset })` | upload each file, compare accepted/rejected with the expectation, screenshot per file |
| `expectErrorMessage(message, { field, value, submit, errors, notSaved })` | error-message testcase on UI/CMS: message shown, data not saved |
| `apiErrors(validSpec, cases, { messagePath })` | error-message testcase on an API: 4xx (or given status) + message, never 5xx |
| `inferred(text)` | record an action not spelled out in the testcase (shown as "Inferred" in reports) |
| `screenshot(label, { highlight, shape: 'rect'|'circle', color, fullPage })` | screenshot with highlighted targets |
| `highlight(locator, opts)` / `unhighlight(h)` | keep a highlight on screen (e.g. during video) |
| `expectVisible(loc, desc)` / `expectHidden(loc, desc)` | visibility checks (+ screenshot) |
| `expectText(loc, textOrRegex, desc, { exact })` | text check, actual text recorded |
| `expectUrl(pattern, desc)` | URL check |
| `expectImageLoaded(loc, desc, { shape })` | image visible and really loaded (naturalWidth > 0), green highlight |
| `expectCount(loc, n, desc)` | element count |
| `verify(desc, fn, { screenshot, highlight })` | custom check: fn returns boolean or `{ ok, actual }` |
| `record(desc, ok, actual)` | record a check done another way (e.g. downloaded file) |
| `api(spec, { expect, label })` | call an API directly — spec `{ method, url, headers, params, json \| data \| form \| multipart, timeout }`; relative URL → baseURL; shares the testcase's cookies/session. Returns the call |
| `captureApi(match, action, { method, expect, timeout })` | run `action` (click/submit) and capture the API request the UI sends — match = URL substring, glob, RegExp or `(request) => bool`. No matching request → FAIL |
| `sql(query, { connection, params, expect, maxRows, allowWrite })` | query the DB (read-only session); returns `{ columns, rows, rowCount }` |
| `aws(args[], { expect, profile, region, allowFailure, timeout, allowWrite })` | run `aws <args>` (JSON output parsed) with the assumed role; exit code 0 required unless `allowFailure` or an `exitCode` check is given |

### Check spec (`expect` of api / captureApi / sql / aws)

`{ path, <operator>: value, description? }` — operators: `equals`, `notEquals`, `contains`, `notContains`, `matches` (regex),
`exists` (true/false), `type` ('string'|'number'|'boolean'|'array'|'object'|'null'), `gt`, `gte`, `lt`, `lte`, `length`, `oneOf`.
`equals` compares as text when types differ ("1" = 1, DECIMAL strings).
Shorthand: `{ status: 200, rowCount: 1 }` = one `equals` check per key. Only one operator per check. A check that cannot
be understood (unknown key, empty, two operators) is reported as a FAIL "Invalid check" — fix the script and rerun.

| Kind | Paths |
|---|---|
| API | `status`, `statusText`, `method`, `url`, `durationMs`, `request.query.<k>`, `request.headers["<name>"]`, `request.body.<field>` (payload), `response.status`, `response.headers["content-type"]`, `response.body.<field>` (e.g. `response.body.data.items[0].id`) |
| DB | `rowCount`, `columns`, `rows[0].<column>` (checked cells are outlined in the evidence) |
| AWS | `exitCode`, `output.<field>` (parsed JSON, e.g. `output.Contents[0].Key`), `stdout`, `stderr`, `durationMs` |

Sensitive values (authorization/cookie headers, password/token/secret/api_key fields and columns, AWS keys) are shown as
`***` in every evidence file and report; checks still run on the real values.
| `block(reason)` | stop testcase as BLOCKED |
| `actual(text)` / `note(text)` | set actual result / add a note |

All `expect*` take `{ timeout, screenshot }` (screenshot defaults to true; failures always screenshot).

## Do not

- Do not modify, rename or overwrite the testcase file or a previous result folder.
- Do not change expected results to make a testcase pass.
- Do not mark PASS without a check of the expected result.
- Do not combine several testcases in one video or one evidence folder.
- Do not write scripts into the skill folder or the project; use a temp folder.
- Do not print or store secrets in scripts' output or reports. Never read the DB profile files or AWS credential files.
- Do not write to the database or change AWS resources unless the user explicitly asked for that exact change.
- Terminal / third-party CLI checks are not supported yet — do not improvise them; report those steps as BLOCKED (not supported).
