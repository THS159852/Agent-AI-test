---
name: playwright-runtest-evidences
description: Execute QA testcases from a testcase file or page (Excel .xlsx/.ods, CSV, Markdown/.txt, JSON, Word .docx, HTML, or Backlog Documents/Wiki — format auto-detected) with Playwright, after analysing them against requirements and source code. Checks UI, API (request payload + response, also requests captured from the UI), database (MySQL/PostgreSQL, read-only) and AWS CLI (assumed role, read-only), and collects per-testcase evidence (highlighted screenshots, rendered API/DB/AWS evidence images, one video per testcase, evidence-report.md), tracks OK/NG/BLOCKED/In progress/Q&A/CNT/Retest per testcase and per step, and writes a result_runtest_ddmm_hhmm folder next to the testcase file with report/ (HTML, Markdown, JSON, Excel test report, exported testcase results; final report of the ticket on request) and evidences/case_XX_TestCaseID/. Use when the user asks to run/execute testcases, run test with evidence, take evidences, chạy testcase, chạy test lấy evidence, テスト実行, エビデンス取得.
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
0. Default: just pick a short connection name per project / environment (e.g. `nikkol-stg`) and pass it
   (`createRun({ db: 'nikkol-stg' })`). At the **first DB step** with no profile or no password, the run opens the
   **DB form in Chrome**: DB type (PostgreSQL / MySQL / MariaDB), IP, port, DB name, user, password / token, SSL — IP /
   port / DB name can be taken from a DBeaver connection (never the DBeaver credentials). It is checked with `SELECT 1`
   (wrong → asked again, what was typed is kept except the password), the step runs again and the run goes on.
   **IP, port, DB name, type, user, SSL are saved** in `~/.playwright-runtest-evidences/db-<name>.env` (this machine
   only, outside the repo / project) so the next run only asks for the password; **the password / token is never
   saved** (memory of the run only; `DB_PASSWORD` stays empty). Password rejected / expired later → the same form
   asks again (pre-filled). Never ask for DB details or passwords in the chat.
1. Or prepare the profile file yourself: ask the user for a short connection name (e.g. `stg`), then run
   `node "$SKILL_DIR/scripts/db-profile.js" init <name>` — it creates `~/.playwright-runtest-evidences/db-<name>.env`
   and prints its path + the command to open it (`open -e …` on macOS, `notepad …` on Windows).
2. Ask the user to fill in **DB_ENGINE (mysql | postgres), DB_HOST (IP), DB_PORT, DB_USER, DB_PASSWORD, DB_NAME**
   (same values as in DBeaver) and save. **Never open, read, cat or print this file**, never ask the user to paste the
   password into the chat.
3. `node "$SKILL_DIR/scripts/db-profile.js" status <name>` (shows only which keys are filled) →
   `node "$SKILL_DIR/scripts/db-profile.js" test <name>` (connects, `SELECT 1`). Fix with the user until ✅.
4. If the DB is reachable only through an SSH tunnel/bastion, the user must open the tunnel themselves and put the
   local forwarded host/port in the profile.

**AWS (the role's temporary key — the SRE export block — entered in Chrome, or credentials already on the machine):**
0. Default, nothing to prepare: at the **first AWS step** with no credentials on the machine, the run opens the key
   form in Chrome ("Nhập AWS key (assume role)"). The user pastes the block the SRE sent (`export AWS_ACCESS_KEY_ID=…`
   … `export AWS_SECURITY_TOKEN=…` — temporary credentials of the assumed role) and presses Enter; the form runs
   `aws sts get-caller-identity` (= step 2 of the SRE flow), shows the `assumed-role/<Role>` ARN, and the run goes on.
   Every later case of the run uses it; when it expires the form asks again. Memory only, never stored. Never ask
   the user to export it in a terminal or paste it in the chat.
1. Or the user prepares credentials **before** the run, in a way visible to this session:
   - an AWS profile with `role_arn` / SSO in `~/.aws/config` (then pass `aws: { profile: '<name>' }` to `createRun`), or
   - export the temporary credentials in a terminal and start Claude Code **from that terminal**.
2. The run calls `aws sts get-caller-identity` first; the assumed role ARN is shown on every AWS evidence and in the
   report. `keyPrompt: false` and no valid credentials → the AWS steps are **BLOCKED** ("assume the role first").

**Key expired during the run (AWS temporary keys, DB passwords / tokens that expire ~1 h after use) — automatic:**
- Only when AWS or the database **really answers "expired" / "authentication failed"** for the key in use (ExpiredToken,
  InvalidClientTokenId, RequestExpired · PostgreSQL 28P01 / password or PAM authentication failed · MySQL access
  denied), the run opens a **key form in Chrome** (like Basic Auth). A key that does not expire is **never** asked again:
  there is no timer and no prompt every hour.
- The user pastes the new key and presses **Enter** (DB: the new password / token; AWS: the whole block —
  `export AWS_...=` / `set` / `$Env:` / credentials-file lines / assume-role JSON; the block SREs send —
  `AWS_ACCESS_KEY_ID`, `AWS_CREDENTIAL_EXPIRATION`, `AWS_DEFAULT_REGION`, `AWS_REGION`, `AWS_SECRET_ACCESS_KEY`,
  `AWS_SECURITY_TOKEN` (legacy name of the session token) — is pasted as is, once). It is checked first (DB `SELECT 1`,
  AWS `sts get-caller-identity`; wrong → asked again, up to 5 times), then **the same step runs again and the testcase
  goes on**; the case gets the note "DB/AWS key … expired - the user entered a new key, the step ran again".
- **The key is never stored**: memory of that run only — not written to the DB profile, `~/.aws`, any file, script,
  log, report, evidence or the console, and used for nothing but that run's DB / AWS checks. The expired key is not
  kept either. The next run starts from the user's own setup again.
- "Bỏ qua", window closed, or nothing within 15 min → that step is **BLOCKED**; later testcases on the same key turn
  BLOCKED without asking again (rerun them by number after the user has a new key).
- **Never ask the user to paste a key in the chat.** When the console shows `🔑 … waiting for the new key in the browser
  window`, tell the user (in their language): "Key DB/AWS đã hết hạn — dán key mới vào cửa sổ Chrome rồi nhấn Enter".
  Runs that use DB / AWS are started **in the background** (like Basic Auth) so the run can wait.
- `createRun({ keyPrompt: false })` turns the form off (expired key → BLOCKED); `keyPromptTimeoutMs` (default 900000).

- **Which testcases run — Status / Bug columns of the testcase file** (every run, every kind of testcase; `run.case`
  applies it automatically, `node scripts/parse-testcases.js <file>` prints the decision per case):

  | Status (or Bug column) | Run? → status shown |
  |---|---|
  | Open / In progress / empty (未実施, 実施中, Đang test…) | **Run** |
  | Blocked (ブロック…) | not run → **BLOCKED** |
  | CNT / Could Not Test (実施不可…) | not run → **CNT** |
  | Q&A / waiting for confirmation (確認待ち, 回答待ち, chờ confirm…) — waiting for PM / the customer (e.g. Mediba) | not run → **Q&A** |
  | Has a bug — status Bug / Fail / NG / Reopen / Resolved / Fixed / Retest, or the Bug column filled | not run → **Retest**, until the user asks for a retest: `createRun({ retest: ['TC_ID', …] })` or `retest: true` (all) |
  | Pass / OK / Done / Closed | not run → **OK** (already done) |
  | Other value | not run → **CNT** (note shows the value) |

  **Notes column**: the reason of every BLOCKED / In progress / Q&A / CNT / Retest testcase is written — short but clear, in English —
  into the **Notes column of the testcase file itself** (Notes / Remark / Comment / 備考 / Ghi chú) in the exported copy
  (`report/testcase_results.*`, never the original); no second Notes column is added. An existing note is kept and the
  reason is added on a new line, e.g. `[CNT] No iOS 16 device available`. Only a file without a Notes column gets a
  `Notes` column after the result columns. Pass the real reason told by PM / dev / the user (below); "reason not given"
  only when nobody said.

  No Status column → all run (the Status is normally empty). Only the user can turn the filter off (`statusFilter: false`).
  **Blocked / CNT / bug reported later by PM or dev and told by the user in chat** → do not edit the testcase file;
  pass them in the next run, **with the reason after `:`** (→ Notes column):
  `createRun({ statusOverrides: { TC_001: 'Blocked: Login API is not deployed on DEV yet', TC_007: 'CNT: No iOS 16 device available',
  TC_008: 'Q&A: Asked PM whether the max length is 100 or 200', TC_009: 'Bug PRJ-12' } })` (overrides the file).
  Also in the script: `run.issue({...})` (problem → Run issues sheet), `run.testcaseGap({...})` (missing / redundant testcase, 6c).
  In the script: `run.qa('TC_008', 'reason')`, `run.skip('TC_007', 'reason')` (CNT), `run.qa(id, reason)` · `run.skip(id, reason, { as: 'BLOCKED' })`. Markdown: a
  `**Status:** Blocked` / `**Bug:** PRJ-12` line in the testcase section works the same.
- **Test scope** — ask if the user did not say:
  - **Happy case** (default, `createRun({ scope: 'happy' })`): testcases whose expected result is an error / validation
    message are **not run (CNT)** automatically ("Error-message testcase — not run in a happy-case run"). If the user asks to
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
| DevTools action (server error, blocked request, offline, lost response, changed headers) | `ev.simulate({ mode, match, status, body, source }, action)` → set-up + **real request** + what the app received, then a screenshot (5r) |
| Script / GA / GTM / pixel tag | `ev.checkTag(specText, { source, placement, network })` → Elements view with tag nodes highlighted, spec vs rendered by meaning (5r) |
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
run.skip('TC1897_005', 'Mobile only - out of scope');  // not tested → CNT, reason → Notes
run.qa('TC1897_006', 'Asked PM about the limit');        // waiting for PM / customer → Q&A
await run.finish();                                    // untouched testcases → CNT; writes all reports
```

Script rules:
- One `run.case()` per testcase, in testcase order. Use the **original Test Case ID** string.
- One `tc.step(n)` per testcase step. Steps without expected result may have no check; **every step with an expected
  result must record at least one check** (`ev.expectVisible/expectHidden/expectText/expectUrl/expectImageLoaded/expectCount/verify/record`).
  A step without a check is reported **BLOCKED – not verified**, never PASS. Do not mark PASS just because actions ran.
- Preconditions/setup (login, data creation) go inside `run.case` before the steps; an error there = BLOCKED.
- Use `ev.block('reason')` when the environment/data/account prevents continuing (→ BLOCKED, not FAIL).
- **BLOCKED = the testcase could not be executed / was not reached** (no account, environment down, feature not
  reachable, precondition missing). It is **never a replacement for NG**: a case that ran and showed NG stays NG.
  The runner enforces it — an automatic retry that is then stopped by the state the first attempt left (record
  already exists, data used up) keeps the NG of the earlier attempt; a rerun on request (6a) or a retest of an NG
  case that ends BLOCKED keeps NG (evidence of the blocked try in `attempts/rerun_blocked_…`, reason in Notes).
  Before rerunning a case that creates data, use new data (`ev.fillData` adds a unique suffix) or clean it up so the
  rerun can really run.
- Return a string from a step to set the "actual observed result" explicitly when helpful.
- **API checks must cover what the expected result says, and at least**: `status`, `method`, `url` (or path), the
  relevant **payload** fields (`request.body.*`, `request.query.*`), the **response** body fields (`response.body.*`) and,
  when relevant, `response.headers["content-type"]` and `durationMs`. Each check is one row in the evidence image.
- **DB / AWS are read-only.** Never pass `allowWrite: true` unless the user explicitly asked for that exact write in
  this conversation. Use parameters (`?` for MySQL, `$1` for PostgreSQL) instead of concatenating values.
  **Standing exception (user rule): bulk test data** — when a testcase needs many records, insert them yourself with
  `ev.bulkData` (5d-bis): INSERT of new "VL Test" rows only, never UPDATE / DELETE, never on production.
- A DB/AWS/API problem that prevents checking (cannot connect, no credentials, SQL error) → BLOCKED automatically.
  Exception: an **expired / rejected DB or AWS key** first opens the key form (see "Key expired during the run").
  A check that runs and does not match → FAIL.
- **Each case function is self-contained**: inside `run.case(id, async (tc) => { … })` use only `tc`, `ev`, `require()`
  and literal values. Shared constants / helper functions go in `createRun({ scriptPrelude: '<code text>' })`. Reason:
  the code of every case is saved as `script/run_case.js` (below) and must run on its own.

### 5o. Script check BEFORE the real run (mandatory) — fix script errors first

Never find script errors during the real run. Before step 6, run the same script as a **trial run**:
```bash
node "<temp dir>/run-<name>.js" --script-check      # the script passes createRun({ scriptCheck: process.argv.includes('--script-check') })
```
Trial run = headless, fast (speed 3), no video / reports / bug reports, a wrong locator fails after 8 s, results in the
OS temp folder (nothing next to the testcase file). It prints one verdict per testcase and writes `script-check.json`:

| Verdict | Meaning | What you do |
| --- | --- | --- |
| `SCRIPT OK` | script ran; the saved `run_case.js` also ran on its own | nothing (an NG here is an app result, not a script error) |
| `FIX SCRIPT` | code error (TypeError, undefined variable, bad selector), a step with no check, or `run_case.js` fails on its own | fix the script |
| `CHECK LOCATOR` | element not found / several matches | open the page (snapshot / screenshot) and fix the locator; only a real missing element stays for the real run |
| `BLOCKED` | environment / account / data problem | not a script error: report it, keep it for the real run |

Fix and **re-run the trial for the failed cases only** (`createRun({ only: ['TC_ID', …] })` or `--script-check` with
`only`), **automatically, again and again until every case is `SCRIPT OK`** (or `BLOCKED` by the environment), without
asking the user. Only then do the real run (step 6). A check that fails because the APP behaves wrongly is not a
script error: the script is correct (the element is found, the check runs, the value differs) → it stays for the real
run, where it becomes NG. Use the page (`diagnosis/`, snapshot, screenshot) to tell the two apart before each fix.
Steps that must happen only once (real email to a person, payment, one-time code) can check `tc.scriptCheck` and skip
that action in the trial run.

The whole rule:
| Situation | Result |
| --- | --- |
| Script error while writing the script (trial run) | fix the script, trial again — until it runs |
| Script was right in the trial, but fails in the real run (page differs, timing, data) | fix the script automatically and `redo` those cases in the same folder — until it runs (6) |
| Script right, app behaves wrongly | NG (after the automatic retries) → bug report |
| Script wrong AND app wrong | rare (scripts are fixed until they run); still NG once the corrected script confirms it |

### 5p. Saved script of each testcase (automatic)

After a case runs without script errors, its code is saved as `evidences/case_XX_<ID>/script/run_case.js` (+
`.vscode/launch.json`). The user can open it in an IDE and Run (F5), or in a terminal: `node run_case.js` (real run of
that testcase only, new result folder next to the testcase file), `node run_case.js --script-check` (trial),
`--headed` (show the browser). It finds the skill (repo / `~/.claude/skills` / plugin) and the testcase file by itself.
No password, token or key is written in it: Basic Auth is asked in the browser, DB / AWS use the local profiles.
In the trial run each saved script is also run on its own — `FIX SCRIPT` when it fails there. `createRun({ caseScripts: false })` turns this off.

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
  (the marker goes FIRST — user rule, same as bulk / CMS data: text "VL Test Customer feedback about delivery", email "vltest.john.smith@example.com", URL "https://example.com/vl-test/…";
  number/tel/date/pattern fields keep a valid plain value; maxlength respected). Use plain `ev.fill()` only for login
  credentials, search keys and values that must match existing data.
- **Length / boundary tests** (max-1, max, max+1, very long text): `ev.fillLength(locator, n, { label })` types
  **grammatically correct English sentences of exactly n characters** (first sentence carries VL Test) — never one
  character repeated ("aaaa…") and never a single extra character pasted on. It outlines the field in the screenshot
  with the length and records how many characters the field kept (maxlength cuts max+1 → check it). Japanese or
  another language only when the prompt asks: `{ sentences: [...] }`. API: `tooLong:<field>:<n>` uses the same text.
- **Test only a fully loaded page.** `ev.goto()` and `ev.click()` wait automatically until the page is ready: load
  event, network quiet, no visible spinner / loading mask / skeleton, fonts loaded, DOM stable — before the next action
  or check. After other actions that load data (typing in a search box, switching a tab by keyboard, scrolling an
  infinite list) call `await ev.waitForReady()` before checking. Never check a page that is still loading.
  `createRun({ waitForReady: false })` turns this off (only when a page never stops changing, e.g. a live ticker).
- **Always show the area under test**: every click / input / check is outlined (`ev.click`, `ev.fill*`,
  `ev.screenshot(label, { highlight })`, `ev.expect*`), so whoever reads the evidence sees which field or block was
  checked. Never take a plain screenshot of a check without `highlight`.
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

### 5c-bis. Numbered folders and files never go back

Everything numbered by run or creation order keeps counting up, even after the user deletes earlier or the latest
ones — a new folder / file never takes the number of a deleted one (nobody can mix up an old and a new run):
`bug/case_XX_<ID>/bug_<k>` / `bug_<k>_retest`, `result_runtest_ddmm_hhmm_<k>` (same minute), `final_report_…_<k>.xlsx`
(same minute — never overwritten), `api-test-data/<case>/<NN>_step…json` (continues after a rerun), browser-check
`run <N> - …`, testcase-generator `<type>case_<N>.xlsx`. The highest number used is kept in a small hidden file
(`.runtest-seq.json` next to the testcase file, `.run-seq.json` in the browser-check host folder,
`.testcase-seq.json` in the testcase output folder) — do not delete it. A bug whose earlier bug folders were all
deleted gets a full report (`bug_<k>`, no `_retest`).

### 5d-bis. Bulk test data (tests that need many records)

When a testcase needs a large amount of data (pagination, infinite scroll, search / filter / sort over many rows,
export, totals, list performance) and the environment does not have it, **create it yourself, then run the test** —
no need to ask each time (user rule). Use `ev.bulkData` in the first step (or a setup step) of the testcase:

```js
await ev.bulkData({ table: 'news', count: 120,             // via 'db' (default) — the testcase's DB connection
  fields: { title: 'title', body: 'paragraph', author: 'person', email: 'email', status: 'pick:PUBLISHED|DRAFT',
            price: 'int:100-999', created_at: 'date' } });
await ev.bulkData({ via: 'api', count: 30, fields: { name: 'person', email: 'email' },
  api: (row) => ({ method: 'POST', url: '/api/customers', json: row }) });          // through the app's API
await ev.bulkData({ via: 'ui', count: 5, fields: { title: 'title' }, ui: async (row, i, ev) => { /* CMS form */ } });
```

- **Every text value starts with "VL Test"** followed by readable English words, like CMS data:
  `VL Test Golden Harbor Update 001`, `VL Test Emma Brown 001`, `VL Test The spring order arrived at the north
  warehouse.`, `vltest.emma.brown.001.k7q2@example.com`, `VLTEST-K7Q2-001`. Each run uses other word combinations
  and a run code (emails / codes); a duplicate-key error on a unique column → new words, the batch is retried.
  Field specs: title, person, company, sentence, paragraph, email, code, url, phone, int:a-b, decimal:a-b, bool, now,
  date, seq, pick:A|B, constants, or `(i, w, row) => value`. Fill every NOT NULL column the table needs (read the
  schema / migration first) so the rows look real in the app.
- Which channel: **API or CMS/UI** when the app has one and the count is small (goes through the app's own logic);
  **DB** for large counts or when there is no API (columns from the schema; foreign keys must point at existing rows).
- **Never deleted**: the rows stay so the evidence can be traced later. Evidence = **the queries only** (user rule — no
  image, no case note): `step_NN_bulk_<table>.sql` (every INSERT with its values, re-runnable, + the SELECT to find the
  rows again in DBeaver) and `step_NN_bulk_<table>.xlsx` (the rows, to check in Excel); via API: `…_bulk_api.txt`
  (requests) + `.xlsx` (rows + status + id). The checks (rows inserted, rows found again) go to the step's check list.
- DB: INSERT only, parameterised, in batches (`batch`, default 200). Refused (BLOCKED) when the connection name, host,
  database or baseURL looks like production (prod / production / prd / live).
- Existing data is never changed: tests on existing records still read them (`ev.sql`, `ev.dbRecord`).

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
| Record created in the CMS is in the CMS list (row found, column by column) | `ev.expectListItem(list, 'VL Test Title', { columns: { Title, Status, … }, search })` |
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
- **Server error / network error the UI must handle** (500, timeout, offline, lost response): `ev.simulate` (5r) with the
  status and body taken from the docs, then the code (`source` required), then `ev.expectText` on the message from the spec.

### 5j. Bug report for every FAIL (automatic) — copy-paste into Backlog

A testcase that FAILs once is stopped and gets a bug report right away (no automatic re-runs):

```text
<testcase folder>/bug/case_03_TC_ID/bug_1/              first FAIL
                                  bug_1/retest_checklist.md   points to verify again ([FE] / [API] …, ← NG) — for QC, not posted
                                  bug_2_retest/       a retest that still FAILs (bug_3_retest, bug_4_retest …)
     bug_TC_ID.txt   TITLE + DESCRIPTION (Backlog Markdown, JA - EN headings) + ATTACHMENTS list
     TC_ID_*         the evidence that led to the bug: screenshots, video, API / DB / AWS evidence, logs, queries.txt
```

- Title: `[Bug][<screen>][<function>][<platform>] <summary>` — screen = where the bug shows, function = what is broken (no spec IDs such as SCR- / MSG- / CHG- / API-: the developer has no spec to look them up); platform `PC - <Windows|macOS> - <browser>`, or the failing
  devices `Android/ iOS` (mobile / tablet). 再現率 is always `100% (3/3)`; 前提条件 only `DEV` / `STG` / `LOCAL`
  (from `createRun({ environment })`, else guessed from baseURL); 再現環境 = browser + version + OS (PC) or device + OS
  version + browser (mobile / tablet), one line per failing device.
- Give the screen, the function and an English summary when you know them: `run.case(id, fn, { bug: { screen: 'News list', function: 'Outbrain Tag
  Deletion' } })` or `tc.bug({ function, summary })`. Function otherwise comes from a Function / Screen / 機能 / 画面
  column, else the title.
- **After the run, open every bug txt** (Read it, its FAIL screenshot and the API / DB / AWS evidence) and rewrite the
  generated text — **English, grammatically correct, short but clear**, so a developer sees at once where the bug is:
  - TITLE summary: one sentence of what is wrong (e.g. "The API is still sending requests to outbrain when deleting all
    cookies and clearing the browser cache").
  - 発生内容: **short — a reader must get the problem at once** (user rule): keep `**Occurred in: <UI | API | DB | AWS | Email>** (<page URL / METHOD endpoint / table / service>) — step N of 手順 - Procedure` (fix it if the detection is wrong), then **one sentence** of what is wrong. No `Expected:` line (期待結果 below already says it). No lists of what else the screen shows, no reasons, no `Actual:` line; `Please check:` only when the place to look is not obvious.
  - 手順: the steps to reproduce; the step where the bug shows is marked `← ★Issue occurs at this step★`, then the
    `※事象発生※ ★Issue occurs★` line.
  - 期待結果: one normal-behaviour sentence, **expected result first, then the trigger** ("<what is shown / happens>, when
    <user action>."), no "After the fix:" prefix, readable without the testcase (e.g. "No request is sent to Outbrain,
    when all cookies are deleted and the cache is cleared."),
    and nothing else. The **retest checklist** (every point to verify again, one line each, tagged `[FE]` / `[API]` / `[DB]` / `[AWS]` / `[Email]`, failed point marked `← NG`) is **not part of the ticket** (user rule: too long for Backlog): the run writes it to `retest_checklist.md` and `bug.json` `retestChecks` in the bug folder — use it when retesting.
  - Keep every heading, image line and the format. Do not touch other attempts.
- **Retest still FAIL (`bug_2_retest`, `bug_3_retest` …) = no new ticket.** Its txt is a **comment for the ticket logged at
  bug_1** (the TICKET line shows that title), short — only that the bug is still there + the evidence, not a ticket:
  `Hi {dev}-san,` (the user fills the name and adds cc) / "I retested this issue on <env> (<date>, <platform>) and the bug
  still occurs." + one sentence: at which step and what is still wrong / the screenshot lines (the user attaches the files) /
  `Thank you,`. A different failure than last time is noted ("Note: the result is different from the previous test").
  Rewrite it in clear English the same way. `bug.json` in each attempt keeps title / reason for the next retest.
- Images are `![image][file]`: the user attaches the files with the same names and Backlog shows them. Videos are
  attachments (Backlog does not play them inline). Passwords / tokens / keys are masked in the text.
- **No document IDs anywhere in the ticket / comment** (developers read it without the spec): no spec / document codes
  (`SCR-…`, `MSG-…`, `CHG-…`, `API-…`, `OQ-…`, `PRD F-…`, field numbers such as `No.9` / `#15a`, "per CHG-x", "see spec §3.5"),
  no internal script labels / placeholders (`D1`, `LG1`, `{RUN}`) and no testcase IDs (only in attachment file names; the
  txt keeps the testcase in an `INTERNAL` block below ATTACHMENTS that is not copied). Write the screen name (+ URL), the
  field / button label, the **full message text** in quotes, `METHOD /path`, and the real record (the code of that run,
  from its evidence; unknown → "the newly created test record"). Only exception: a value the API really returned / sent
  (e.g. a rule code in a 422 body) may stay in quotes, explained in words next to it. The generator removes the common
  ID forms outside quotes; the prefixes above are **examples** — use the project's own document codes (`--ids`).
- **発生内容 = 2 lines** (a 3rd `Please check:` only when the place to look is not obvious): `**Occurred in: …** (…) — step N of
  手順 - Procedure` / ONE sentence of what is wrong, then the platform line + screenshot. No `Expected:` line (user rule
  2026-12-30: 期待結果 says it). A doubt for the tester (possible false positive, data to double-check) may go on one
  extra line `Note for QC: …` — the user deletes it before logging (check-bug-reports warns while it is there). No lists of
  what is shown correctly, no section names, no reasons, no notes about other testcases, no copied expected block.
  Several real problems in one bug → one compact sentence naming all of them (never drop or add one).
  対象ページ・機能 = screen (+ function) + URL. Title summary = one sentence as the user sees it (no "Not as expected",
  no "(actual: …)").
- **Before handing bugs to the user** run `node scripts/check-bug-reports.js --testcase <testcase file>` (also run in short
  form at the end of every run). It must end with 0 errors: IDs / labels / testcase IDs in the text, title format, title
  still the generated text (warning until rewritten), no retest checklist in the ticket, 期待結果 without step wording / copied expected block, `bug.json` `title` = txt TITLE (update both together), retest
  TICKET = the bug_1 title (rewrite bug_1 → update the TICKET lines), images in the folder and in ATTACHMENTS. Its
  warnings: 発生内容 too long, ID inside quotes, **case no longer NG in the latest run** (fixed since → do not log it),
  bug marked invalid. Possible false positives (script / tool problem, test data taken as "untranslated text", API called
  without the app's language header…) → tell the user, never present them as product bugs.
- `createRun({ bugReports: false })` turns it off.

### 5k. Email / notification — only when the testcase expects an email

`await ev.checkEmail({ to, subject, contains: ['VL Test Anna Nguyen'], timeout: 60000 })` reads the test mailbox of
the environment (Mailpit or MailHog API; URL from `createRun({ mailUrl })` / env `RUNTEST_MAIL_URL` — ask the user if
unknown, no URL → BLOCKED). Only emails received after the testcase started count; waits until it arrives (timeout →
FAIL). Evidence: the email rendered as an image + `email_<n>.html/.txt`. Other mailboxes (Gmail…): open them with
`tc.openPage()` and check there.

### 5l. Languages — run every language of the product

When the web / app has several languages, every testcase runs **once per language** (own context, video and
evidence sub-folder `ja/`, `en/` …; a NG in one language makes the case NG with `[VI] …` in the reason).
1. Find the languages: testcase (`Languages: JA, EN, VI` line), ticket / spec, and
   `node "$SKILL_DIR/scripts/detect-languages.js" <url> --src <source folder>` (html lang, hreflang, switcher items,
   `?lang=` / `/ja/` URLs, locale files). Unknown → ask the user before the run.
2. `createRun({ languages: ['ja', 'en', 'vi'], languageSwitch })` — how the app picks the language:
   `'locale'` (default: browser locale + Accept-Language), `{ query: 'lang' }` (`?lang=ja` added to every `ev.goto`),
   `{ path: '/{lang}' }` (`/ja/page`), `{ cookie: 'locale' }`, `{ localStorage: 'i18nextLng' }`, or `'ui'` (the script
   clicks the language menu itself using `tc.lang`). A testcase with its own `Languages:` line runs only those;
   `run.case(id, fn, { languages: ['ja'] })` overrides both.
3. **Switch the language FIRST** — before any other action or check, so every screenshot / check of the run is in
   that language. `'locale'` / `query` / `path` / `cookie` / `localStorage` are applied before the first page opens
   (checked by `<html lang>`, shown as the first check). With `'ui'` the script does it right after the first
   `ev.goto`: `await ev.switchLanguage(async () => { await page.locator('#lang').selectOption(tc.lang); })`
   (checks `<html lang>` or `{ verify: { text } }`, takes a "Language EN" screenshot). Any other action first =
   script error "Switch the language first" (fixed in the script check, never a bug); the switch does not work →
   BLOCKED for that language (the case cannot run in it).
4. In the script, texts that differ per language: `tc.t({ ja: '保存しました', en: 'Saved successfully', vi: 'Đã lưu thành công' })`
   (also `ev.t`); `tc.lang` = current language. Locators by role / test id rather than by translated text when possible.
5. On every screen the testcase checks, add `await ev.checkI18n(scope)` (language of the run by default).
6. Report: say which languages were run; the evidence report shows each language separately.

`ev.checkI18n` — run it `await ev.checkI18n(scope, { lang: 'ja', allow: ['VL Test', 'Vietlink'] })`:
raw translation keys, placeholders not filled, untranslated text (English on a JA page, Japanese on an EN/VI page…),
broken characters, text cut off, horizontal scroll — outlined in red, one check row per kind, any problem → FAIL.
Put brand names, test data and codes in `allow`.

### 5m. Secrets on screen (automatic)

Password fields, fields named token / secret / API key / access key / client secret / OTP, and secret-looking text
(JWT, `Bearer …`, AWS keys, `sk_live_…`, `token: …`) are covered by a grey "masked" box in every screenshot and
video. Nothing else is masked (test data is dummy). `ev.fill` on a password field hides the value in the reports too.
`createRun({ maskSecrets: false })` turns it off.

### 5n. Mobile / tablet

Testing on Android / iOS phones and tablets, portrait and landscape, is the **playwright-mobile-evidences** skill
(same library: `createRun({ devices: ['mobile', 'tablet'], orientations: ['portrait', 'landscape'] })`).

### 5q. Field rules from real projects (mandatory)

Lessons from day-to-day use on a customer project. They come before convenience:

> **Examples only.** Names, codes, prefixes, labels, URLs and selectors in these rules (QC-AUTO, Cancel Application, SCR109-HP-003, MSG-105-E02, mm/dd/yyyy, Ant Design messages …) are examples from one project. In a real project always use that project's own values: its testcase file and template, its spec / message definitions, its phase split document, its config (`createRun` options) and `.claude/qa-kit.overrides.md`. Never copy an example value into a project script or testcase; when a value is not known, ask the user.

| Rule | How |
|---|---|
| **NG is never replaced by BLOCKED.** BLOCKED = the case could not be executed (environment down, seed data / account missing, open question) | The runner keeps the NG of an earlier attempt. After the run, read every BLOCKED reason: one caused by the case's own earlier attempt (record already created …) is corrected to NG |
| **A product defect found while preparing a step is NG**, not BLOCKED (company list empty, [Delete] button missing, error on save) | `ev.productFail(description, actual)` → NG + bug report. `ev.block(reason)` only for environment / data / account / open question |
| **Language first**: when a case tests a language, its first action is a visible click on the language switch + a check | `ev.switchLanguage(fn, { verify })` right after `ev.goto` (5l) — localStorage alone is invisible in the video |
| **Self-contained data**: a case that changes / deletes data creates its own record; shared read-only records have one named producer case | `tc.code('DEL22')` → `<prefix>-<yyyyMMddHHmm>-DEL22` (run token, reruns never collide); `tc.runCodePattern('01')` matches records of earlier runs too (checks like "every listed code is D1") |
| **Data safety**: scripts change / delete only records created by the test | `ev.guardTarget(code, 'delete')` before every change → BLOCKED "DATA SAFETY: refused …" otherwise. `createRun({ dataSafety: { prefix: 'QC-AUTO', protected: [...] } })` (default prefix "VL Test") |
| **Spec wins over the UI**: when the UI differs from the spec (column header, label), the expected result stays as the spec → NG, Note "UI differs from spec (observed <date>)". Never adapt expected results to the UI | — |
| **Spec changed on a screen already built** → "Dev fix → request confirmed → QC test": until dev reports the fix the case is NT / Block ("waiting for dev fix per <change>"), never NG. A function never built is a normal NG | `run.skip(id, 'Waiting for dev fix per …', { as: 'BLOCKED' })` or `run.block` |
| **Function of a later phase**: its button is shown in its normal colour and clicking it does nothing | `ev.clickInert(locator, '[Cancel Application]')` (dialog that opens anyway is cancelled, never confirmed) |
| **Concurrency "first operation wins"**: two tabs of the same browser | `const b = await tc.openPage(listUrl)` (new tab, same login) + `ev.onPage(b)`: tab A deletes first, tab B on its stale row gets the conflict message |
| **Results in the testcase file itself** (company template) | `createRun({ writeBack: { pic: 'Name', dateFormat: 'mm/dd/yyyy' } })` or `node scripts/fill-results.js --file <xlsx> --auto --pic <name>`: first run → Result / Date / PIC; later runs → Re-test result / Re-test date / PIC only (NG→OK / NG→NG); the first result is never changed; latest run by time wins; Ticket No left for the user; copy in `_old/testcase/` first; a run is never written twice. Close the file in Excel first |
| **Static step check before every run** (after every testcase or script edit) | `node scripts/check-script-steps.js <testcase> <script.js>` — step numbers of the script vs the testcase, cases missing, cases blocked / skipped. Helpers that number steps themselves: `// @steps 3-7` in the case block |
| **Bug report text** (title, 発生内容, IDs) | 5j: `[Bug][screen][function][device - OS - browser] summary`, no document IDs / script labels / testcase IDs, 発生内容 2 lines (no Expected:), 期待結果 "<result>, when <user action>."; `scripts/check-bug-reports.js` clean before handing over |
| **Bug folder from a script error** (false NG) | marked `"invalid": true` in `bug.json` automatically after a script-fix redo (or `scripts/bug-cleanup.js --mark <folder>`). `scripts/bug-cleanup.js --testcase <file>` lists them; delete only after the user says yes (`--delete --yes`) |
| **Video starts on a page, not white** | automatic: a small "Opening <app>…" page is shown before the first navigation when video is on (`createRun({ appName })`, `loadingPage: false` turns it off) |
| **Speed** | `--speed 1.25` / `createRun({ speed: 1.25 })` divides cosmetic waits and highlight time; video plays at 1×. Meaningful waits are never shortened: `ev.wait(120000, { real: true, why: 'Last Updated must change' })` |
| **Open questions**: a case that depends on an open question (yellow row in the testcase) is run only when the user decides; before the final run list every yellow / waiting case and ask how to handle each (ask dev, ask PM, keep Blocked) | — |

Tool notes: Playwright MCP `browser_evaluate` with `filename` saves a **JavaScript literal**, not JSON — return
`JSON.stringify(...)` from the function (or parse with `vm.runInNewContext('(' + text + ')')`), and the file must be inside
the MCP allowed roots (project folder / `.playwright-mcp`), not the session scratchpad. Excel edits with exceljs: styles
loaded from a file are shared — change a style only through a clone (`setStyle(cell, patch)` / `setFill(cell, argb)` of
`require('<SKILL_DIR>/lib')`) and compare fills with a backup afterwards. Windows: `rmdir` fails "Device or resource busy"
when the shell's cwd is inside the folder; non-ASCII regex inside `node -e` in Git Bash breaks — write the script to a file.

### 5r. Test data sources, DevTools actions and tag checks (mandatory)

**Rule 1 — messages and test data come from the project, never invented.** Every message, error body, label or value a
testcase uses, checks or **simulates** (mock body, placeholder text, test value):

| Priority | Source |
|---|---|
| 1 | Docs / specs: change log, screen and message definitions, API design, requirements, tracker decisions (the standard from the PM / tech lead) |
| 2 | Source code: i18n / message files, error handlers, constants (only part of the truth: the code may be wrong or old) |
| — | Found nowhere → **Blocked – open question** with the sources checked. Never guess |

- Search the docs first, then the code, before writing a mock body, a placeholder or a test value.
- Write the source in `{ source }` of the run (document + section, or file path) and in the testcase Note as readable
  text without codes or file names (testcase-generator rule: "the API design, section on error codes"). When the docs give only part
  (the code but not the text), take the rest from the code and say so ("500 body = API design §5 (code) + <messages file> (text)").
- Docs and code differ → the docs win; the difference is a finding (bug or open question).
- ✗ `{"error":{"message":"Something bad happened"}}` (invented) — evidence built on invented text cannot be compared with
  what dev sees, and readers take it as the real server message.

**Rule 2 — a DevTools action is a testcase step with its own evidence.** Simulating a server error, blocking a request,
going offline, dropping a response after it reached the server, changing headers / cookies / storage to set up a state:

- Written as a numbered step in the testcase ("4. Make the server fail: answer the create request with HTTP 500 (body:
  <body from Rule 1>); the request does not reach the server" → "5. Click [Save]" → "6. Read the message, the URL and the field values").
- In the script: `ev.simulate({ mode, match, method, status, body, source }, () => ev.click(...))`. One evidence image with
  **1. the set-up** (what was overridden / blocked, simulated status + body + source), **2. the real request the app sent**
  (method, URL, headers, payload), **3. what the app received** (simulated response or `net::ERR_…`), then **4. a screenshot of
  the screen**; `step_NN_devtools.json`. Modes: `respond` (status / body; never reaches the server), `block`, `offline`,
  `drop` (reaches the server, the answer is lost — the case creates only its own test record), `headers`.
- `mode: 'respond'` without `source` → the case is BLOCKED (open question). Never a silent `page.route` / `route.fulfill`
  with only an "inferred" note.
- Cookies / local storage set-up: do it in a step, then `ev.screenshot('Set-up: …')` + a note of the key and value (masked when secret).

**Rule 3 — script / analytics tag (GA, GTM, pixel, chat widget) in Elements: compare meaning, not formatting.**
`await ev.checkTag(specText, { source, placement: 'head', network: /collect\?.*tid=G-ABC123/ })` after the page is fully
loaded → evidence image: meaningful parts table (spec vs rendered: equal / different), spec and rendered text side by side,
every `<script>` of the page with the tag nodes **highlighted**, the tag's network request when asked; `step_NN_tag.json`.

| Not a bug (formatting) | NG (meaning) |
|---|---|
| attribute order; quotes / whitespace / line breaks; `async` vs `async=""`; `//host` vs `https://host`; `nonce`, `data-*`, `type` added by the framework / CSP; GTM loader **plus** the script it injected | wrong / missing ID (measurement, container, pixel); `src` host or path differs; config values / events / consent differ; wrong placement (when the spec asks); tag missing; tag loaded twice |

Meaningful parts equal → **OK**, with the note "rendered form differs only in formatting". The spec has no exact tag text →
Rule 1: open question (`ev.checkTag` without spec text → BLOCKED), never a guess. Manual runs: DevTools → Elements,
highlight the node in the screenshot, put spec and rendered text side by side.

**Checklist before reporting:** every message / value / mock body has a source (docs first, then code) in the Note · no
invented text in the testcase, the script or the evidence · each DevTools action has its own step and evidence (set-up +
real request + what the app received + screen) · tag checks: node highlighted, spec vs rendered side by side, meaningful
parts compared before calling it NG.

### 6. Run, then review the results

```bash
node "<temp dir>/run-<name>.js"
```

**Speed** — the user can set it in the prompt: `speed: 1.25`, `speed: 1`, `speed: 1.5` (also "tốc độ x1.25",
"chạy chậm" → 1, "chạy nhanh" → 2). Pass it as `createRun({ speed })` or `node run-<name>.js --speed 1.25`
(command line wins; then `speed`; then env `RUNTEST_SPEED`; default 1.5). Range 0.5–3. The run prints
`⏱️  Speed x1.25` — say the speed used in your report. At every speed the tested area stays highlighted.

**Evidence pace (viewHold)** — actions may be fast, but what a viewer must SEE stays on screen for a fixed time that
speed does not shorten: choosing data (`ev.selectData`, `ev.pickDate`, clicking an option / radio / checkbox /
menu item) holds the chosen value highlighted ~1 s; switching a tab (`role="tab"`, tab list, tab class) holds the new
tab content ~1.2 s; a new browser tab (`ev.newTab(() => ev.click(link))`, `ev.switchTab(i)`) is brought to front,
fully loaded and held ~1.2 s. Use these helpers (not raw `page.selectOption` / `page.click`) so the hold applies.
Change with `createRun({ viewHold: { tab: 1500, select: 1200, page: 1500 } })`; off in the script check.

**Automatic retries (no action needed)** — a slow page must not become NG:
| Why the case did not pass | What the runner does |
| --- | --- |
| Case creates / changes / deletes data (detected from the testcase text: "click [Save] / [Delete] / 登録 …", or `run.case(id, fn, { changesData: true })`) | **no automatic second run** — a retry would find the record of attempt 1 and hide the real NG. `{ changesData: false }` or `{ retries: {…} }` on the case overrides |
| Timeout / element not found / state not reached in time | runs the case again, **up to 5 attempts**, each at normal pace with longer waits (x1.5, x2 …). Passes later → OK + note "Passed on attempt N - slowness, not a bug" |
| The page answered with a different value | runs once more to confirm (2 attempts) |
| Code error in the script (TypeError, undefined function / variable, bad selector) | not retried; listed as **SCRIPT FIX NEEDED** — never a bug |
Earlier attempts are kept in `evidences/case_XX/attempts/attempt_N/`; every failed / blocked step also saves the page
structure in `diagnosis/step_NN_page.yml` (what was on the page) so a wrong locator is easy to tell from a real bug.
`createRun({ retries: { timeout: 5, fail: 2 } })` changes the numbers. Toasts that disappear quickly: `ev.expectToast()`.

Then — **fix script problems yourself, do not report them**:
1. `run.finish()` prints `🛠️ SCRIPT FIX NEEDED: <ids>` (also `result.scriptFixNeeded`) → fix the script right away
   and run those cases again **in the same result folder**: `createRun({ resume: '<result_runtest_…>', redo: [ids] })`.
   The old evidence of the broken script is moved to `attempts/before_script_fix/`; the reports are rebuilt with the real
   result. Repeat until no script error is left. Never show a script error to the user as a test result.
2. For every FAIL, look at the screenshot (Read the PNG) **and `diagnosis/step_NN_page.yml`** and decide:
   - The locator / wait / data of the script is wrong (element is there with another name, toast missed, state needs
     a wait) → fix the script and `redo` those cases (same folder). Not a bug.
   - The script is right and the result is the same in all attempts (5 for timeouts) → **real product defect**, keep FAIL.
     The runner writes the reason in the **Notes** column and in every report, e.g. "NG - product issue, not a script
     error: the page loaded fully, the element was found and the check ran (2 attempts, same result). Step 1 expected:
     Status is Hidden. Actual: "Visible"." Keep it (rewrite it more clearly if needed, never remove it), so nobody
     mistakes the NG for a test problem.
   - Environment problem → it must be BLOCKED (use `ev.block`).
   - A bug report written before the script fix is listed as `⚠️ Bug report(s) written with the broken script` → tell
     the user which `bug/.../bug_N*` folder is wrong and ask before deleting it.
   - When several NG cases are checked (e.g. by sub-agents), group the real defects by root cause (one bug ticket per
     cause) and rewrite the bug reports in clear English.
2. For a step reported "not verified" that you verified by viewing the evidence, edit `report/results.json`
   (step `status`, `actual`, `reason: "Verified manually from step_0N.png"`), then rebuild every report:
   ```bash
   node "$SKILL_DIR/scripts/regenerate-report.js" "<result_runtest_ddmm_hhmm folder>"
   ```

### 6a. Run chosen testcases again on request ("chạy lại case số 5", "run case 1, 2, 5, 6, 10, 20")

The user names testcases by their **number in the testcase file** (1 = first testcase), a range or a Test Case ID —
one or many at once. Use the saved scripts, do not write new ones:

```bash
node "$SKILL_DIR/scripts/rerun-case.js" <testcase file | result_runtest_… folder> 5
node "$SKILL_DIR/scripts/rerun-case.js" <testcase file> 1,2,5,6,10,20          # several, one run
node "$SKILL_DIR/scripts/rerun-case.js" <testcase file> 3-7,TC_012 --new --speed 1.25
```

- Default: the cases run again **in the latest result folder** (`run_all.js --redo`); the other cases keep their
  result, all reports / Excel are rebuilt, the old evidence of each rerun case is moved to
  `attempts/before_rerun_<ddmm_hhmm>/` (nothing deleted) and the case gets a note "Run again on request".
- `--new`: a new result folder with only these cases (`run_all.js --only`). `--list`: show which testcases the
  numbers mean, run nothing — use it first when the user's number could be ambiguous and confirm.
- `--headed` / `--speed` are passed on. The cases run one after the other (one browser, one video each), so test data
  of one case never collides with another.
- No `run_all.js` → each case's `evidences/case_XX/script/run_case.js --redo`. A case with no saved script → write its
  script, then `createRun({ resume: '<result folder>', redo: ['<ID>'] })`.
- The same flags work on the saved scripts themselves: `node <result>/script/run_all.js --redo 5,TC_010` uses IDs,
  `--only TC_001,TC_002` (new folder), `node <result>/evidences/case_05_…/script/run_case.js --redo`.
- Report back the before → after result of each rerun case.

### 6b. Retest and interrupted runs

- **User asks to retest the failed testcases** → `createRun({ rerun: 'failed' })`: only the FAIL testcases of the latest
  run run again (BLOCKED ones do not), the others keep their result of that run (OK, BLOCKED, …). A testcase that still FAILs gets
  `bug_2_retest` (… `bug_N_retest`). `rerun: '<result folder>'` picks another run.
- **Run interrupted** (closed, crashed, timed out) → `createRun({ resume: true })` (or `resume: '<result folder>'`):
  same result folder, testcases already OK / NG / BLOCKED / CNT / Q&A / Retest are kept, the others run, reports are rebuilt.
- **Continue in a NEW session without reading old data again** (crash, window closed by mistake, tokens ran out):
  - The runner keeps, after every testcase: `<result>/RESUME.md` (done / not done, reasons, the one command to continue,
    agent notes), `<result>/script/run_all.js` (copy of the execution script) and the list of unfinished runs
    `~/.playwright-runtest-evidences/active-runs.json`.
  - At the start of a run request, and whenever the user says "chạy tiếp" / "continue" / "続けて": read
    `active-runs.json`; for an unfinished run of this testcase file read **only its RESUME.md** (not results.json, not
    screenshots, not the testcase file again) and run the command in it: `node "<result>/script/run_all.js" --resume`.
    "chạy tiếp" means run it — no question. Then continue from the "Agent notes".
  - **Keep RESUME.md useful**: after each decision that a new session would need (script fixed and why, NG triage
    groups, cases waiting for the user, next step) append one short line under "## Agent notes". Never write
    passwords / tokens there.
  - Write the execution script with **absolute paths** (testcase file, skill lib, data files) so the copy in
    `script/run_all.js` runs from anywhere.
- Every run compares itself with the previous run of the same testcase file: `report/comparison.md` (new FAIL / fixed /
  still FAIL) and `report/visual-diff.md` + `visual-diff/` (screenshots that changed — informational, look at them and
  report unexpected UI changes). `compare: false` / `visualDiff: false` turn them off.
- **Bug → fixed: evidence of BOTH runs is kept.** A testcase that was NG in an earlier run and is OK now (retest in a new
  folder, `rerun`, `--redo` / `rerun-case.js` in the same folder, or a normal run after the dev fix) gets
  `evidences/case_XX_<ID>/bug_vs_fixed/`: `bug_<run>/` = a **copy** of the NG run's evidence (screenshots, video,
  evidence-report; the earlier result folder stays complete), `compare.html` = both videos and every step (status,
  actual, screenshots) side by side, `compare.md` = the same as Markdown. The case's evidence-report gets a
  "Bug → fixed" row, `report/bug_vs_fixed.md` lists every such case of the run, and the NG run's `bug.json` gets
  `fixed: true` + `fixedIn`. Source of the NG: the evidence moved aside by the redo → the run given to `rerun` → the
  latest earlier run where the case was executed (only when it was NG there). A redo after a **script** fix is not a
  product fix → no comparison. `createRun({ fixCompare: false })` turns it off. Show the user the compare.html link
  of each fixed case in the final answer.

### 6c. Test report (Excel) per run and final report of the ticket

- **Every run** writes `report/test_report.xlsx` (`createRun({ testReport: false })` turns it off):
  - Summary sheet: run info, count and % per status (OK / NG / BLOCKED / In progress / Q&A / CNT / Retest), pass rate.
  - Report sheet: No | Test Case ID | Title | Status | **Reason** | **Evidences** | Evidence folder | Bug report |
    **Backlog bug ticket** | Executed at.
    - Reason: why the testcase has this status — short, clear, English; **empty for OK**.
    - Evidences: select box **Done / Not yet** — preset Done when the run saved evidence for the testcase; the user
      can change it. Status is a select box too.
    - Backlog bug ticket: left empty — the user types the ticket (e.g. PRJ-123) after logging the bug; it is carried
      to the next runs' reports and to the final report.
  - **Retest run** (`rerun` / `retest`): only the testcases that are **not OK** are listed (the retested ones with
    their new result + the ones still BLOCKED / CNT / … from the previous run). OK testcases are not listed.
  - A testcase not retested keeps the result of the run being retested (status, reason, evidence link, bug report).
  - **One sheet per kind of finding** (besides Summary and Report):
    - **Run issues** — every problem that came up during the run. Filled automatically (setup / environment errors,
      BLOCKED causes, bugs found, page errors: console errors, JS exceptions, HTTP 4xx/5xx, failed requests, testcase
      file warnings, report / tool problems). **Also record every other problem yourself** with
      `run.issue({ category, testcase, issue, impact, action })` — category Environment / Application / Test data /
      Testcase / Requirement / Tool / Other. E.g. env slow or down, account locked, test data missing, unclear spec,
      unexpected popup, a workaround you had to use. Short, clear, English.
    - **Missing testcases** — after reading the **whole DOM** of the screens of the ticket (fields, buttons, links,
      tabs, select options, states, validation / error messages, permissions) and the ticket / spec, compare with the
      testcases and record what **no testcase covers**:
      `run.testcaseGap({ type: 'missing', area, detail, source: 'DOM' | 'Ticket' | 'Source code', suggestion: 'Verify …', priority, testcase })`.
      Fields / buttons the run saw that no testcase names and steps it had to infer are added automatically.
    - **Redundant testcases** — testcases that repeat another one, check nothing new, or are out of the ticket's scope:
      `run.testcaseGap({ type: 'redundant', testcase, overlaps, detail, suggestion: 'Remove' | 'Merge into …' })`.
      Testcases with identical steps and expected results are added automatically.
    - Missing / Redundant have a **Decision** select box (Add / Not needed / Ask PM — Remove / Merge / Keep): the user
      decides and edits the testcase file by hand. Never edit the testcase file.
    Record gaps and issues **during** the run (they survive a resume). In the chat report give the counts.
- **Final report — only when the user asks** ("export report final", "report final cho ticket"):
  `node <SKILL_DIR>/scripts/final-report.js "<testcase file>"` (or `require('<SKILL_DIR>/lib').writeFinalReport(file)`)
  → `final_report/final_report_<file>_ddmm_hhmm.xlsx` next to the testcase file:
  - every testcase of the file with its **latest result over all runs** (first run + every retest), Reason, Evidences
    (the user's Done / Not yet edits are kept), Evidence folder, Bug report(s), Backlog bug ticket (typed by the user
    in the run reports), Last tested, and one column per run (Run 1, Run 2 (retest)… — `-` = not retested there);
  - Summary sheet: final count per status, pass rate, list of the runs with links.
  Give the user the file path and the final counts.

### 7. Report to the user

Give: result folder path, status summary (Total / OK / NG / BLOCKED / In progress / Q&A / CNT / Retest / pass rate),
the `report/test_report.xlsx` path with the number of run issues and missing / redundant testcases,
a table of FAIL & BLOCKED with reason and evidence folder, the bug report paths (`bug/case_XX_ID/bug_N…/`), the
comparison with the previous run (new FAIL / fixed / still FAIL, changed screens), the testcase update suggestions
(`report/testcase_suggestions.md`), pre-execution findings that remain open, and analysis limitations.

## Change tracker — dev code / document changes → affected testcases (per phase)

Use when the user says they pulled new code, asks which cases a dev change affects, or asks for the tracker page. The
user's command for it is **`/qa-change-tracker`** (skill next to this one): it runs `scripts/tracker-update.js` (scan +
page + check in one go; settings remembered in `<test root>/_change_tracker_site/tracker.config.json`), then creates the
artifact on the first run and updates the same one later (slug kept with `--set-artifact`), or builds / refreshes the
local web (`--serve`) where claude.ai artifacts are not available.
**Never push, commit, pull or fetch in the product repo — read only (`git log` / `git show` / `rev-list`). The user
pulls; update the tracker only after that.** Do not open other files of a `.ssh` folder that holds the repo.
**No repo on the machine** (the project does not allow it / not cloned) is normal: the tracker then works from the
project **documents** (`--docs`, any file type — md / txt from the dev, Word, Excel, PowerPoint, PDF, HTML, CSV,
JSON, images; lib/tracker-docs.js) and from **Backlog** issues / documents / wiki the user lets you read (read-only MCP,
ask before the calls; a ticket = issue + all comments + the Backlog links / keys named in them, one level) saved with
`scripts/tracker-backlog-save.js` into `<test root>/_tracker_sources/backlog/`; Slack threads, other claude.ai connectors,
screenshots (picture + what it says) and pasted text saved with `scripts/tracker-source-save.js` into
`<test root>/_tracker_sources/<kind>/`. A project without Backlog or Slack works the same with whatever it has. With
a repo, documents are scanned too, so spec changes are caught next to code changes. Document records: change-log
rows (ID like CHG-506 / CR-3 in the first column) → one record per new / changed row; other files → one per added /
changed / removed file with the text diff; first scan = rows dated from the day the phase was first run and files
modified since then (whole document to review); `needsAiRead` = no text could be taken out → open it with Read.

**Which testcases are counted:** every testcase file in `phaseN/` and `update_phase_N/`. When a newer file replaces
older ones (renamed, merged sheets, a `_draft` copy), list the old files in `tracker.config.json` so the page counts only
the current set; the files stay on disk. Paths are relative to the test root; `/regex/` also works. Example:
```json
{ "ignoreTestcaseFiles": ["phase1/testcase_login.xlsx", "phase1/update/update_phase_1/testcase_login_v1.xlsx", "/_backup\\.xlsx$/"] }
```
Totals and the Status chart count only the testcases of these files; draft cases kept in the tracker are shown apart
("testcase draft", Modules tab). A case is "retest needed" only when its latest run is older than an open change that
touches it (`deployedAt` / `time`); a case run after the change shows its run result.

0. **Pull check:** with a local repo, ask the user first "Đã pull code mới nhất về repo local chưa?" (Yes → continue with
   `tracker-update.js --pulled yes`; No → stop, read nothing, the user pulls and runs again). Same on every machine.
1. **Slack (if the Slack tools exist):** read the dev-notice channel the user named; each "DEV deployed — OK · <sha>
   [time]" gives a deployed commit. If a sha is not in the local repo (`git cat-file -e <sha>^{commit}`), tell the user to
   pull first. Pass them as `--deployed sha@ddmmyy-hh:mm:ss,…`.
2. **Scan:** `node <SKILL_DIR>/scripts/tracker-scan.js --test <test root> --phase <N> [--source <repo>] [--docs <folders>] [--deployed …]`
   → one record per commit, ID `UPD-001…` (CHG-xxx is the project's spec change log), merges skipped (their branch
   name gives the Backlog key): time ddmmyy-hh:mm:ss, dev labels from the LOCAL repo only (GitHub PR labels are not in
   git): squash title `type(scope)`, every sub-commit `* type(scope):` of the squash body, `Refs: NC-xx`, PR #, the spec
   `CHG-xxx` the body names, **real scope FE / BE / AWS from the files** (+ a warning when the dev's
   label is missing or different), files, masked code per file, candidate testcases (same screen / API / message ID).
   CI / docs / build / test-only commits are set to "No test impact".
3. **Impact analysis (you) — nothing missed, every statement accounted for.** Document records: read the changed text
   (the original file when `wholeDoc`, `needsAiRead` or the diff is cut), split it into single requirement statements and
   map each one to the testcases it changes, to a draft when none covers it, or to "no test impact — <why>"; the reason
   quotes the statement and says before → after. Code records: for each open change read the diff (`git show <sha> -- <file>`). Besides the named screen,
   check **shared code** (components, API error parser, layout CSS, i18n, form rules, API framework / dependency bumps)
   and grep who uses it in the phase's screens. List affected testcases by **sheet + ID** with a one-line reason. A
   changed screen with no testcase → **draft cases** (`DRAFT-SCR204-001`, sheet "Draft SCR-204", title Verify…) for
   tracking only. Write a short English summary. Then `node scripts/tracker-apply.js --test <root> --phase <N> patch.json`
   (format in the script header; it refuses an impact that names a testcase that does not exist).
4. **Page:** `node scripts/tracker-site.js --test <root>` → `<test root>/_change_tracker_site/index.html + data.json`
   (all phases: phase picker → phase → tabs Overview / Modules (one tab per action: Language, Validation / error,
   Search / filter, Create, Save / update, Delete, Click / navigation, Display / layout, Export / download…) / Code
   changes (open) / History (log + closed changes) / Status; code shows on hover of a file name).
5. **Re-check before showing (user rule):** `node scripts/tracker-check.js --test <root>` must print "OK to show"
   (data checks + the page in headless Chromium at 1910 px, 1280 px and 400 px; a document record left unchecked fails). Fix every problem and run it again first.
   Look at `_check/*.png` once.
6. **Show:** shared claude.ai account → publish the two files as one artifact (`publish_files`: index.html + data.json;
   republish the same slug each update; keep the slug in tracker.json "artifact"). No claude.ai artifacts (machine that
   cloned from GitHub) → `node scripts/tracker-serve.js --test <root>` (local web, same page and features; reload after
   each update). Everyone who opens the artifact sees the code snippets: it stays private unless the user shares it.
7. **Ask the user, per change with affected cases:** regenerate / fix the testcase? fix the test script? rerun? (manual
   approval each time). Before changing anything: `node scripts/tracker-snapshot.js --test <root> --phase <N> --kind
   testcase|script --change CHG-xxx <file|folder>` → `update_phase_N/_old/<kind>/v<k>_<ddmmyy-hhmmss>/` (never deleted;
   the old version is used again if the spec goes back). New testcase files and their runs go in
   `test/phaseN/update/update_phase_N/` (same tree as the phase: testcase files, result_runtest_*, bug, final_report).
   Record decisions / statuses with tracker-apply.js (change status: Waiting for approval → Testcase updated → Script
   updated → Retested; case status overrides; `"decisions": [{ text, refs }]` = user decisions given in chat, kept and
   shown on the page), rebuild + check + republish. The customer Q&A workbook (Q&A / QA list / 質問 in the file name) is
   read at every sync: new questions, new answers and status changes become records; `docs.qa` of the scan lists the
   questions still open — report them before the final testcase.
8. **Phase final:** only when the user says dev no longer changes that phase → `tracker-scan.js … --final`; later commits
   go to the next phase.

## Statuses

Only these statuses are shown (reports, exports, Excel evidence, comparison, console). There is **no SKIPPED**.

| Shown | Internal (results.json / code) | Meaning |
|---|---|---|
| **OK** | PASS | All expected results were verified by a check |
| **NG** | FAIL | At least one expected result was not met — the testcase has a bug (bug report written) |
| **BLOCKED** | BLOCKED | Could not proceed: missing prerequisite, information, account, environment, or expected result could not be verified automatically; or Blocked by PM / dev |
| **In progress** | IN PROGRESS | Not finished yet — not reached in this run (no \`run.case\` for it), or the run stopped before / during it. Becomes OK / NG / … when it runs (resume) |
| **CNT** | NOT RUN | Could Not Test — the testcase is not tested (CNT in the file, out of this run's scope, error case in a happy run) |
| **Q&A** | QA | Waiting for Q&A / confirmation from PM or the customer (e.g. Mediba) — not run |
| **Retest** | RETEST | Has a bug, waiting for the fix — runs (and becomes OK / NG) when a retest is asked |

The reason of BLOCKED / In progress / Q&A / CNT / Retest goes to the Notes column (section 6). In the company testcase template the
Result column gets the template values instead (OK / NG / QA / Block / NT / 対象外, retest NG→OK / NG→NG — section 7). Old results with SKIPPED are shown as CNT.
This document says PASS / FAIL for the internal values. `createRun({ statusLabels: false })` shows PASS / FAIL / NOT RUN.

Recorded at testcase **and** step level. After a FAIL/BLOCKED step, remaining steps are CNT (not reached); a testcase with no step executed is In progress.
Case status: any FAIL → FAIL; else any BLOCKED → BLOCKED; all steps PASS → PASS.

## Output structure (created automatically next to the testcase file)

```text
Testcases/
├── testcase_1897.xlsx                      ← never modified
├── bug/case_03_TC1897_003/bug_1/           ← bug report of a FAIL testcase (5j)
├── final_report/final_report_testcase_1897_2312_1700.xlsx  ← final report of the ticket, on request (6c)
└── result_runtest_2112_0930/               ← ddmm_hhmm; _2, _3… if the minute already exists
    ├── report/
    │   ├── index.html                      ← interactive report (filters, thumbnails, videos)
    │   ├── summary.md
    │   ├── results.json                    ← full data (case + step level)
    │   ├── pre-execution-analysis.md       ← when analysisFile/analysis was given
    │   ├── test_report.xlsx                ← test report: status, reason, Evidences (Done / Not yet), bug, Backlog ticket (6c)
    │   ├── evidence.xlsx                   ← evidence workbook: summary + one sheet per testcase with its images
    │   ├── testcase_suggestions.md         ← inferred steps / fields / buttons the testcase does not mention
    │   ├── comparison.md, visual-diff.md   ← vs the previous run (when there is one)
    │   ├── bug_vs_fixed.md                 ← NG before → OK now: links to each case's side-by-side comparison
    │   └── testcase_results.xlsx|.csv|.md|.json   ← auto-selected by input format
    └── evidences/
        ├── evidence-report.md              ← index of all evidence folders
        ├── case_01_TC1897_001/
        │   ├── script/run_case.js          ← code of this testcase, runnable by hand (5p)
        │   ├── step_01.png
        │   ├── step_02.png, step_02_2.png
        │   ├── step_03.png + step_03_api.json      ← API evidence (image + full request/response)
        │   ├── step_04.png + step_04_sql.csv/.json ← DB evidence
        │   ├── step_05.png + step_05_aws.txt       ← AWS CLI evidence
        │   ├── execution_TC1897_001.webm
        │   ├── bug_vs_fixed/               ← only when NG before → OK now: bug_<run>/ (NG evidence copy) + compare.html/.md
        │   └── evidence-report.md
        └── case_02_TC1897_002/ …
```

Evidence folder = `case_<execution sequence 2 digits>_<original Test Case ID>` — always traceable even if order changes.
Testcases not run (CNT / Q&A / Retest / BLOCKED from the status) and pre-blocked (`run.block`) testcases have no evidence folder; they are listed in the reports.

### Export by input format (automatic)

| Input | Exports in `report/` |
|---|---|
| `.xlsx` | `testcase_results.xlsx` = copy of the original workbook + columns *Execution Status, Actual Result, Failure/Block Reason, Evidence, Executed At* + sheets *Execution Summary*, *Step Results*; plus HTML/MD/JSON |
| `.xlsx` in the **company testcase template** (header row with *Result* and *Re-test result*, e.g. files made by testcase-generator) | no extra columns: the results go into the template's own columns with its values — *Result* `OK` / `NG` / `QA` (Q&A) / `Block` (BLOCKED) / `NT` (CNT, In progress, Retest pending = `NG`) / `対象外` (CNT with an "out of scope" reason), *Date*, *Evidences* (evidence folder), the result *Note* after Result (reasons). Retest run: a case that was NG keeps `NG` in *Result* and gets *Re-test result* `NG→OK` / `NG→NG` + *Re-test date*. The design Note column is not touched. `createRun({ resultFormat: 'columns' })` forces the extra columns instead |
| `.csv` | `testcase_results.csv` (original columns + result columns) and `testcase_results.xlsx`; plus HTML/MD/JSON |
| `.md` | `testcase_results.md` (each testcase with status, actual result, step table, evidence links); plus HTML/JSON |
| `.json` | `testcase_results.json` (original objects + result fields); plus HTML/MD |

## Library reference (`require('<SKILL_DIR>/lib')`)

`createRun(opts)` — `testcaseFile` (required), `baseURL`, `environment`, `analysisFile` | `analysis` (markdown),
`browser: { name: 'chromium'|'firefox'|'webkit', headless, slowMo, launchOptions }`, `contextOptions` (viewport, storageState, httpCredentials, locale…),
`video` (default true), `videoMode` (`'auto'` default: Playwright video if ffmpeg exists, else Chrome screencast | `'native'` | `'screencast'`),
`languages` (`['ja', 'en', 'vi']` — every testcase runs per language, 5l), `languageSwitch` (`'locale'` | `{ query }` | `{ path }` | `{ cookie }` | `{ localStorage }` | `'ui'`), `retries` (default `{ timeout: 5, fail: 2 }`; cases that change data: no retry), `writeBack` (`{ pic, dateFormat, file }` — results into the testcase file, 5q), `dataSafety` (`{ prefix, protected }`, 5q), `fixCompare` (default true — NG before → OK now keeps both runs' evidence in bug_vs_fixed/, 6b), `appName` / `loadingPage` (page shown before the first navigation, default on with video), `redo` (with `resume`: cases whose script was fixed), `scriptCheck` (trial run, 5o), `only` (`['TC_ID']` — run these cases only), `caseScripts` (default true, 5p), `scriptPrelude` (shared code for saved scripts), `scriptCheckTimeout` (default 8000 ms),
`caption` (default true), `speed` (default 1.5 = pauses ÷ 1.5; 1 = old pace, 1.25 = a little slower), `highlightMs` (default 700 ÷ speed, at least 350 ms),
`testDataSuffix` (marker added by `fillData`, default `'VL Test'`), `testDataPosition` (`'prefix'` default — "VL Test …" \| `'suffix'`), `apiCollections` (default true), `scope` (`'happy'` default \| `'regression'`), `retest` (`true` \| `['TC_ID']` — run cases that have a bug), `statusFilter` (default true), `errorMessages` (run error-message testcases in a happy run), `basicAuth` (`'prompt'` = ask in the browser — default for a non-localhost baseURL | `false` | `{ username, password }`), `basicAuthTimeoutMs` (default 600000), `keyPrompt` (default true — key form when a DB / AWS key expires mid-run; `false` = BLOCKED), `keyPromptTimeoutMs` (default 900000),
`bugReports` (default true), `testReport` (default true), `resultFormat` (`'auto'` = template columns when the file is the company template, `'columns'` = always extra columns), `maskSecrets` (default true), `rerun` (`'failed'` \| result folder), `resume` (`true` \| result folder), `compare` / `visualDiff` (default true), `visualDiffThreshold` (default 0.002), `testcaseSuggestions` / `evidenceExcel` (default true), `mailUrl` (Mailpit / MailHog), `devices` / `orientations` (mobile / tablet — see playwright-mobile-evidences),
`db` (default DB connection name for `ev.sql`), `aws: { profile, region }` (defaults for `ev.aws`), `overlayMs` (how long API/DB/AWS evidence stays on screen in the video, default 1500; 0 = no overlay).
To force a browser: `browser: { launchOptions: { channel: 'chrome' } }` (or `'msedge'`, or `executablePath`).

`run.case(id, async (tc) => …, { video, contextOptions, highlightMs, bug: { screen, function, summary }, devices, orientations, changesData, retries })` · `run.skip(id, reason)` · `run.block(id, reason)` · `run.finish()`

`tc.page`, `tc.context`, `tc.dir`, `tc.device`, `tc.lang`, `tc.runToken`, `tc.code(suffix)`, `tc.runCodePattern(suffix)`, `tc.t({ ja, en, vi })`, `ev.switchLanguage(fn, { verify })` · `tc.step(no | { no, action, expected }, async (ev) => …)` · `tc.note(text)` · `tc.bug({ screen, function, summary, platform })`

`ev` (inside a step):

| Method | Purpose |
|---|---|
| `goto(url)` | navigate; failure → BLOCKED |
| `click(locator, { screenshot, label })` | orange highlight → (screenshot) → click |
| `fill(locator, value, { mask })` | blue highlight → fill; `mask` hides the value in reports. Credentials, search keys |
| `fillData(locator, value, { label })` | test data: fill with the **VL Test** marker in a valid form; returns the typed value |
| `expectToast(action, text, { locator, exact, timeout })` | toast / snackbar: starts watching before the action, outlined screenshot the moment it shows; records the actual toast text when it differs |
| `fillLength(locator, n, { label, sentences })` | length test: English sentences of exactly n characters, field outlined in the screenshot; returns the characters the field kept |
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
| `bulkData({ table, count, fields, via, api, ui, key, batch })` | many "VL Test" rows for tests that need a lot of data (5d-bis): DB INSERT (never on production) / API / UI; evidence = `.sql` (all INSERTs) + `.xlsx` (rows), no image; kept (not deleted); returns `{ rows }` |
| `tc.openPage(url, { fresh, baseURL, name })` / `ev.onPage(page)` | another page in the testcase (front site, guest) / use any helper on it |
| `expectListItem(list, match, { columns, search, row })` | the created record is in the list; columns checked by header; row highlighted |
| `checkDisplay(scope, { texts, allowTruncated, ignore })` | values visible + no placeholder/garbage text, broken image, cut-off value, horizontal overflow |
| `expectNoPageErrors({ since: 'step'\|'case', ignore })` | no console error / JS exception / failed request / HTTP ≥ 400 on the testcase pages |
| `compareData(title, sources, fields)` | same values across CMS / API / UI / DB — comparison table image + json |
| `timeline(text)` | add an event to the testcase AWS timeline |
| check op `hasItem` | `{ path: 'response.body.data', hasItem: { title: 'VL Test X' } }` — array contains an item with these fields |
| `uploadTestFiles({ allowed, maxBytes, minBytes, rejected, samples })` | generate + validate upload files (allowed / refused formats + edge cases) → `[{ name, path, expect, reason }]` |
| `checkUploads(input, files, { accepted, rejected, observe, before, after, reset })` | upload each file, compare accepted/rejected with the expectation, screenshot per file |
| `expectErrorMessage(message, { field, value, submit, errors, notSaved })` | error-message testcase on UI/CMS: message shown, data not saved |
| `apiErrors(validSpec, cases, { messagePath })` | error-message testcase on an API: 4xx (or given status) + message, never 5xx |
| `checkEmail({ to, subject, contains, notContains, url, timeout })` | email received in the test mailbox (Mailpit / MailHog) + contents; rendered email as evidence |
| `checkI18n(scope, { lang: 'ja'\|'en'\|'vi', allow, ignore })` | raw keys, unfilled placeholders, untranslated text, broken characters, cut-off text |
| `inferred(text)` | record an action not spelled out in the testcase (shown as "Inferred" in reports) |
| `productFail(desc, actual)` | product defect found while preparing a step → NG + bug report (not BLOCKED) |
| `guardTarget(code, action)` | data safety: BLOCKED unless the record code starts with the test prefix and is not protected |
| `clickInert(locator, label, { waitMs })` | button of a later-phase function: shown, enabled, click does nothing (no dialog / screen / message, URL unchanged) |
| `wait(ms, { real, why })` | pause; cosmetic ÷ speed, `real: true` never shortened |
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
| `simulate({ mode, match, method, status, body, source, headers }, action, { label, screenshot })` | DevTools action as a step (5r): respond / block / offline / drop / headers; captures the real request; evidence image + `_devtools.json` + screenshot after. `respond` without `source` → BLOCKED |
| `checkTag(specText, { source, placement, network, label })` | script / analytics tag in the DOM vs the spec by meaning (5r); returns `{ ok, rows, notes }`; no spec text → BLOCKED |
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
- Do not invent a message, mock body or test value: docs first, then code, else Blocked – open question (5r). No silent `route.fulfill`: use `ev.simulate`.
- Do not call a script / GA tag NG for formatting only (attribute order, quotes, nonce, injected loader): compare meaning with `ev.checkTag` (5r).
- Do not mark PASS without a check of the expected result.
- Do not combine several testcases in one video or one evidence folder.
- Do not write scripts into the skill folder or the project; use a temp folder.
- Do not print or store secrets in scripts' output or reports. Never read the DB profile files or AWS credential files.
- Do not write to the database or change AWS resources unless the user explicitly asked for that exact change.
- Terminal / third-party CLI checks are not supported yet — do not improvise them; report those steps as BLOCKED (not supported).
