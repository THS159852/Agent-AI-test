---
name: testcase-generator
description: Generates structured QA test cases in English with Verify-prefixed titles from requirements, user stories, acceptance criteria, API specs, and UI documents, driven by a coverage matrix and the test design techniques that fit the ticket, and cross-checked by several AI models for scope and coverage before export. Follows the user's FE / BE ticket rules (happycase → edgecase → negativecase, one type per round) and exports into the company Excel testcase template (or a template the user uploads). Use when the user or tester agent needs test cases, scenarios, or validation coverage.
---

# Test Case Generator

Generate complete, traceable, executable test cases from requirements. Follow `docs/QA_GLOBAL_RULES.md` and the
company AI policy ([references/ai-policy.md](references/ai-policy.md)): no confidential / personal / production data
unless masked, minimum information, output is a draft the user reviews, Backlog read-only, no real keys or tokens.

## FE / BE tickets and the Excel template (the user's standard)

For a ticket of a project (Backlog ticket, FE screen or BE API / batch), this is the default way of working:

1. **Decide the layer** from the ticket: screens / UI / GA / mobile web → **FE**; API endpoints / batch / DB → **BE**
   (a ticket with both → split into an FE pack and a BE pack, or ask). Read the rules of that layer first:
   [references/fe-rules.md](references/fe-rules.md) · [references/be-rules.md](references/be-rules.md). They win over
   the generic parts below where they differ (columns, Note, IDs, Preconditions, Expected blocks).
2. **Ask for missing inputs** (ticket, ID prefix, システム value, sources, Q&A file, environment, output folder) —
   [references/prompt-template.vi.md](references/prompt-template.vi.md) is the user's prompt with every placeholder.
3. **One case type per round:** happycase → edgecase → negativecase. Each round = Steps 1–6 below (matrix,
   techniques, cross-check by other models) + review with `testcase-reviewer` → fix Critical / Major → export →
   report → **STOP** until the user says OK. Negativecase: one case per error ID of the fail response file, 100%.
4. **Export into the template:** default [templates/template_testcase.xlsx](templates/template_testcase.xlsx); when the
   user uploads another template, use it (`--template`) and follow its layout. Layout, columns and the export
   command: [references/template-format.md](references/template-format.md)
   (`scripts/export-testcases.js`, output `<type>case_<N>.xlsx`; `full_testcase_<N>.xlsx` only when the user asks).
   **N comes from `node scripts/next-number.js <output dir> <type>case`** (or `full_testcase`) — it never goes back:
   after the user deletes happycase_2.xlsx (or the latest), the next file is happycase_3, never a deleted number.
5. In this mode the case fields are the template columns (Screen, Test viewpoint, Detail, Preconditions, Case1, Step,
   Data test, Expected, Note) instead of the standard table of Step 4; Requirement Ref and Technique go in the report's
   coverage matrix, not in the Note (the FE rules forbid source refs in Note).

## Workflow

```
Progress:
- [ ] Step 1: Parse requirements and AC — write the scope (in / out)
- [ ] Step 2: Build the coverage matrix (every AC / rule / field / endpoint / state / role)
- [ ] Step 2b: Cross-check 1 — scope + matrix checked by another AI model (independent extraction)
- [ ] Step 3: Choose the test design techniques that fit this ticket (per matrix row)
- [ ] Step 4: Write test cases (Verify titles, English, Technique column)
- [ ] Step 5: Run quality checklist
- [ ] Step 5b: Cross-check 2 — the test cases reviewed by 2+ other AI models, reconcile, fix
- [ ] Step 6: Coverage summary, matrix, cross-check log, gaps — then export (FE / BE ticket: review with testcase-reviewer,
      export into the Excel template, report and STOP until the user's OK — see above)

Never export test cases that skipped Step 2b and Step 5b (unless only one model is available — then say so, Step 5b).
**Running as a subagent** (e.g. inside qc-agent) that cannot start subagents: do Steps 1–5 and 6, mark the output
`CROSS-CHECK PENDING` with the source paths, scope and matrix, and hand back — the main session then runs Steps 2b and
5b with other models before anything is exported.
```

### Step 1: Parse requirements

Extract and list before writing any test case:

| Item | Notes |
|------|-------|
| Feature / module | Used for grouping and ID prefix |
| Actors / roles | Each role → permission tests |
| Preconditions | Shared setup reused across cases |
| Acceptance criteria | Numbered; primary traceability source |
| Business rules | If/then rules → decision-table candidates |
| Validations | Field rules: required, format, min/max |
| API endpoints / UI screens | Separate API vs UI cases when both exist |
| Out of scope | Do NOT write tests for these |
| **Languages of the product** | Every language the web / app supports (see "Languages" below) — never assume one |

If AC are missing, derive **test conditions** from descriptions, mark as `[Derived]`, and add Questions.

Write the **scope** before anything else — it is what every cross-check is measured against:

| In scope (with source ref) | Out of scope (with reason / source) | Unclear → Questions |
|---|---|---|

### Step 2: Coverage matrix (the center of the work)

The coverage matrix drives everything: every test case comes from a matrix row, and every in-scope row ends with at
least one test case or an explicit gap reason. Rows = every **AC, business rule, field validation, API endpoint +
status code, state transition, role × action, screen element / message** of the ticket. Columns:

| Row (source ref) | Item | Conditions (positive / negative / boundary / role / error) | Technique | Test case IDs | Status |
|---|---|---|---|---|---|
| AC-1 | Login with email + password | valid; wrong password; locked account | EP, decision table | LOGIN-TC-001..004 | Covered |
| BR-2 | Password 8–64 chars | 7, 8, 64, 65, empty | BVA | LOGIN-TC-005..009 | Covered |
| UI-3 | [Forgot password] link | navigates to /reset | checklist | — | Gap: out of scope (ticket #12) |

For **each AC**, list conditions before writing cases:

| AC | Type | Condition | Priority hint |
|----|------|-----------|---------------|
| AC-1 | Positive | Valid input → success | P0 |
| AC-1 | Negative | Invalid input → rejected | P1 |
| AC-1 | Boundary | Min / max / empty / null | P1 |
| AC-1 | Role | Unauthorized actor blocked | P0–P1 |

One test case = **one main verification**. Split combined scenarios.

### Languages — test every language of the product

When the web / app has more than one language (JA / EN / VI …), test cases cover **every** language — not only the
default one. Find the languages first, from (in this order): the ticket / spec, the language switcher of the screen
(`node <playwright-runtest-evidences>/scripts/detect-languages.js <url> --src <source>` lists `<html lang>`, hreflang,
switcher items, `?lang=` / `/ja/` URLs and locale files like `locales/ja.json`), the source code's locale files.
Unknown → ask (Questions), never guess. A Japanese request from the user's prompt is added when they say so.

- **Coverage matrix**: add a column / dimension `Languages` and rows for the language behaviour itself.
- **Functional cases** (save, search, validation…): one case, marked `Languages: JA, EN, VI` in the **Pre-condition**
  (or Test data) — the runner runs it once per language. Expected texts that differ per language are written for
  each language: `Message: JA "保存しました" / EN "Saved successfully" / VI "Đã lưu thành công"` (from the spec /
  locale files; unknown text → `[TBD]` + Question, never invented).
- **Language cases** (one per language when the result differs, else one case with `Languages:`):
  labels, buttons, menus, placeholders, validation / error / success messages and emails translated (no raw keys like
  `label.save`, no `{0}`, no other language left); date / time / number / currency format of each language;
  layout with long translations (no text cut off, no overflow, no horizontal scroll); switching the language keeps
  the user on the same page with the data kept; the choice persists after reload / next page / next login; default
  language (browser language / first visit) and fallback for an unsupported language; content entered in one
  language shown correctly in the others (Japanese / Vietnamese characters, no mojibake); PDF / CSV / email exports
  in the selected language when the product has them.
- **Language first**: in every case that runs per language, step 1 (or the Pre-condition) is "Switch the language to
  <language>" — before any other step — so the whole case runs in that language.
- Titles and all fields stay in **English** (the user's standard); only quoted UI texts are in the product language.
- Delivery summary states the languages covered and which cases run per language.

### Step 2b: Cross-check 1 — scope and matrix (another model)

Before writing test cases, start **one subagent on a different model** from yours (Claude Code: Agent tool with
`model`: e.g. you are Opus → `sonnet`; you are Sonnet → `opus`). Give it **only the source** (ticket, spec, screens,
API docs — paths or text) and ask it to extract, independently, the in / out of scope list and the matrix rows with
conditions. Do **not** give it your scope or matrix (an anchored reviewer just agrees).
Compare its result with yours: every row or scope item only one side has → check the source; keep it if the source
supports it (quote), drop it if not, add it to Questions if the source is unclear. Record each difference and the
decision in the cross-check log (Step 6).

### Step 3: Test design techniques — choose by context

Pick techniques **per matrix row** from what the ticket actually contains — not the same list for every ticket. Record
the technique in the matrix and in the test case's **Technique** column, and list in the summary which techniques were
applied and which were not (with why).

| Signal in the ticket | Technique |
|---|---|
| Input with valid / invalid classes (type, format, enum) | **Equivalence partitioning** |
| Numeric / length / date / count limits that the source **defines** | **Boundary value analysis** (min−1, min, max, max+1; empty, null, whitespace). No defined limit → Question, never invent one |
| Several conditions decide the outcome (discount, approval, eligibility) | **Decision table** / **cause–effect** |
| Status / workflow (Draft → Submitted → Approved / Rejected) | **State transition** (valid + invalid transitions) |
| Several independent parameters / options / environments | **Pairwise** / combinatorial (say how many combinations were reduced) |
| Many input dimensions with sub-classes (search filters, forms) | **Classification tree** |
| End-to-end user flows, main + alternative flows | **Use case / scenario** testing |
| Data created / read / updated / deleted across screens or APIs | **CRUD matrix** |
| Roles with different rights | **Permission matrix** (role × action) |
| Known risky spots: double submit, back button, session timeout, special / Japanese characters, concurrent edit, big file | **Error guessing** |
| UI conventions, messages, labels, layout items on the screen | **Checklist-based** |

A technique that does not fit the context is not applied (e.g. no BVA when the spec gives no limits, no state
transition when there is no status). Priority follows risk: P0 for main flows, security, data loss.

**Coverage types** (skip if N/A, note in summary):

Positive · Negative · Boundary · Validation · Exception · Permission/Role · UI · API · Error handling · Localization · Accessibility · Performance (only if requirement mentions)

### Step 4: Write test cases

> **Examples only.** Names, codes, prefixes, labels, URLs and selectors in these rules (QC-AUTO, Cancel Application, SCR109-HP-003, MSG-105-E02, mm/dd/yyyy, Ant Design messages …) are examples from one project. In a real project always use that project's own values: its testcase file and template, its spec / message definitions, its phase split document, its config (`createRun` options) and `.claude/qa-kit.overrides.md`. Never copy an example value into a project script or testcase; when a value is not known, ask the user.

#### Language rule (mandatory)

**Every field of every test case must be written in English** — Title, Preconditions, Test Data, Steps, **Expected Result**, Test Type, and any notes. Never write Expected Result (or any other column) in Vietnamese, even if the source requirement is in Vietnamese. Translate requirement content into English when authoring cases.

- No Vietnamese (or other team language) anywhere — also not in Note or the "Open questions" sheet.
- **On-screen texts are never translated or paraphrased:** messages, labels and other UI texts are copied **exactly**
  from the message / field definitions of the source (EN or JA). A JA case uses the JA text:
  `「管理コードは100文字以内で入力してください。」`. (A VI text only when the product itself has a VI UI and the
  text is copied from its source.)

#### Full words, no codes in any column (mandatory)

A reader without the spec must be able to read and run the case. In **every column** (Screen, Test viewpoint / Ref,
Preconditions, Title, Steps, Test Data, Expected Result, both Note columns):

- Write the exact message shown, in quotes, in the language of the case:
  `the error message "Cannot delete: data has been entered." is shown` — not `Delete shows MSG-105-E02`.
- Write button / field labels as on screen: `click [Delete]`, `"Item Classification"`.
- Write data states in plain words: `the supplier has already saved a draft (data entered, not yet submitted)` —
  not `status = DRAFT_SUPPLIER`.
- **No codes at all**, Note included — write what they mean:
  | Code | Write instead |
  |---|---|
  | screen `SCR-105` | the screen name: `the Order List screen` |
  | message `MSG-105-E02` | the message text in quotes |
  | `API-113` | its purpose: `order delete API` (+ method and path when the case checks the request) |
  | change `CHG-12` | `2026-01-15 spec change (save error message on the Order Edit screen)` |
  | question `OQ-10` | `open question "<topic>"` |
  | requirement `F-03` | the requirement name |
  | another testcase `TC-LOGIN-003` | `case No.3` (+ `of sheet "<name>"` when it is in another sheet) |
  | script / document file name | what it is: `the main suite script`, `the coverage matrix` |
- Allowed: the case's own ID line (`ID: …`, used by runs and trackers) and test data a field really takes (an
  order code, a company code).
- An API value the case must check is **data**, keep it: `error.details[].rule is "MSG-109-E11"`.
- No "per CHG-xxx", "see OQ-10", "as defined" in Expected — write the observable result itself.

#### Title rules (mandatory)

- **Language:** English only
- **Prefix:** Every title starts with **`Verify`**
- **Pattern:** `Verify <subject> <expected outcome>`
- **One behavior per title** — no "and" chaining unrelated checks

| Type | Title pattern | Example |
|------|---------------|---------|
| Happy path | Verify \<actor\> can \<action\> when \<valid condition\> | Verify user can log in with valid credentials |
| Negative | Verify \<action\> fails when \<invalid condition\> | Verify login fails when password is incorrect |
| Validation | Verify error is shown when \<field\> is \<invalid state\> | Verify error is shown when email format is invalid |
| Permission | Verify \<role\> cannot \<restricted action\> | Verify guest cannot access admin settings |
| API | Verify \<METHOD\> \<endpoint\> returns \<code\> when \<condition\> | Verify POST /orders returns 400 when quantity is zero |
| UI | Verify \<element/state\> is displayed when \<condition\> | Verify success message is displayed after form submission |

#### ID convention

```
<MODULE>-TC-<NNN>     e.g. LOGIN-TC-001, API-ORD-TC-012
```

Use project convention if user specifies one.

#### Standard output table

| ID | Module | Requirement Ref | Title | Preconditions | Test Data | Steps | Expected Result | Priority | Test Type | Technique | Auto Candidate |
|----|--------|-----------------|-------|---------------|-----------|-------|-----------------|----------|-----------|-----------|----------------|

| Column | Rule |
|--------|------|
| **Module** | Feature or screen name |
| **Requirement Ref** | US-xxx / AC-n / BR-n |
| **Test Data** | Concrete values (not "valid email" — use `user@test.com`) |
| **Steps** | Numbered; one action per step |
| **Expected Result** | **English only.** Observable: exact message, URL, status code, DB/UI state |
| **Technique** | Design technique the case comes from (EP, BVA, Decision table, State transition, Pairwise, Use case, CRUD, Permission, Error guessing, Checklist) |
| **Auto Candidate** | Yes / No — Yes for stable P0/P1 repeatable cases |

#### Steps format

```
1. Navigate to /login
2. Enter email "qa@test.com"
3. Enter password "ValidPass123"
4. Click [Sign In]
```

Use `[Button Name]`, `{fieldName}` for UI. For API, include method, endpoint, headers, body.

#### Self-contained cases and producer cases

- A case that **changes or deletes** data creates its own record with a unique code (`<PREFIX>-{RUN}-DEL22`), so it
  runs alone and in any order. It never uses a shared record (a delete would break later cases).
- Read-only cases may share records. Each shared record has **one named producer case**, written in the
  precondition: `D1 = created by SCR109-HP-003`.
- `{RUN}` = run token `yyyyMMddHHmm`, so reruns never collide; every record the test creates has the **test prefix**
  (+ `{RUN}`) and existing data is never touched.
- Count side effects per run (e.g. every create sends a notification e-mail) and state them in the plan / report.

#### Preconditions = concrete setup + execution order

"Shared record D1 exists" is not enough for a manual tester. Precondition block:

```text
+ Shared record D1 exists (created by <producer case>): D1 = <field> "<value>", <field> "<value>", …
+ Execution order: 24/72 in the main suite (<script>), right after <previous case>
+ Setup before this case (skip a record that already exists for this {RUN}):
   1. Create D1: run <producer case> first, or do it by hand:
      a) Switch the header language to "EN", open <screen>, click [Create Material]
      b) Enter <field> "<value>", … (fields not listed stay empty), click [Save]
      c) Enter "<code>" in "<search field>", click [Search] → exactly 1 row of D1 is shown
```

Case without shared data: `+ Setup before this case: none — this case prepares its own data and can run alone`.
Note column: `+ Run order: n/N (execution order of the main suite; differs from the file order)`.

#### Pending cases: yellow row + "Open questions" sheet

- Fill the **whole row** yellow (`highlight: true`) only when the case **depends on an open question** (may change
  after the answer). Not a bug marker; no stray fills on single cells.
- Note line: `+ Yellow (pending) [<ref>]: <question> | Status: <…> | Read: <file – section> | List: sheet "Open questions"`.
- Sheet **"Open questions"**: Ref ID / Question / Conflicting sources / Status / Where to read / Yellow testcases /
  No. of cases.
- When a question closes: update the cases, remove the yellow fill and the Note line, mark the row `Closed` (or
  `Partly closed` + what is still open).

#### Special patterns (generate when the source has them)

| Situation | Case to write |
|---|---|
| Button of a function built in a **later phase** (phase taken from the project's phase split document, never guessed) | One check per button: `[Cancel Application] is shown in its normal colour (not greyed out); clicking it does nothing: no dialog or screen opens, no message is shown, the URL and the row do not change (this function is built in Phase 4)` |
| **Spec change on a screen already built** | Expected follows the new spec; run only after **Dev fix → request confirmed → QC test**. Until then NT / Block, Note `+ Block: waiting for dev fix per <change>` — **never NG**. (A function never built at all is a normal NG) |
| Concurrency rule **"first operation wins"** (edge) | Two tabs of the same browser: 1. create an own record; 2. open the list in tab A and tab B, search it in both; 3. tab A: delete + confirm → "Deleted."; 4. tab B (stale row): delete + confirm → the conflict message (exact text), no success message; 5. reload tab B → the record is not listed |
| **Over-length input** (UI may cut at `maxlength` while the spec says "show the error message") | Judge it both ways without junk data: `5. Read the length of the field value. If it is shorter than the pasted text (input was cut at the maximum), record NG ("input was cut at the maximum length; the error message was not shown") and STOP – do NOT click [Save] (the cut value is valid and would create a record)` |

#### Test data sources, DevTools steps and tag checks (mandatory)

- **Messages and values come from the project, never invented.** Every message, error body, label or value a case uses,
  checks or **simulates**: docs / specs first (change log, screen and message definitions, API design, requirements,
  tracker decisions), then source code (i18n / message files, error handlers, constants). Write the source in the Note
  as **readable text, no codes or file names** (rule above): `500 body: error code from the API design, section on error
  codes; text from the frontend's English message file`. The exact path / section goes only in the run evidence
  (`{ source }` of `ev.simulate`). When the docs give only part (code but not text), take the rest from the code and say so. Docs and code differ → docs win, the difference is a finding. Found nowhere → **Blocked – open question** with
  the sources checked (yellow row + Open questions sheet). Never `{"message": "Something bad happened"}`.
- **A DevTools action is a numbered step** (simulated server error, blocked request, offline, response lost after the
  request reached the server, changed headers / cookies / storage), with its evidence in the Expected of that step:
  `4. Make the server fail: answer the create request with HTTP 500 (body: <body from the source>); the request does not reach the server`
  → `5. Click [Save]` → `6. Read the message, the URL and the field values`. Expected of step 4: the set-up, the real request
  the app sent and what the app received are recorded. A simulated error never reaches the server; a lost-response case
  creates only its own record.
- **Script / analytics tag (GA, GTM, pixel, chat widget) cases**: steps = open the page and wait until fully loaded →
  DevTools → Elements → find the tag (highlight the node) → compare the rendered tag with the spec text → optional Network
  (the tag's request sent, 2xx). Expected = the **meaningful parts** (src host / path, IDs, config values / events /
  consent, placement when the spec asks, loaded once). Formatting differences (attribute order, quotes, whitespace,
  `async=""`, `nonce` / `data-*`, `//host` vs `https://host`, GTM loader plus its injected script) are **not bugs**.
  No exact tag text in the spec → open question, not a guess.

#### Draft vs final file

- While the spec still moves, edits go to `<name>_draft.xlsx`; the original stays as delivered.
- Every edited case gets a Note line `+ Change ddmmyy: <what and why>`.
- The real run and the final file happen **only when the user says "final"**. Before producing it, list every case
  still yellow / waiting for an answer and ask the user how to handle each (ask dev, ask PM, keep Blocked).

#### API test case extension

When testing APIs, add after the table or in Steps:

```
Request: POST /api/v1/orders
Headers: Authorization: Bearer <token>, Content-Type: application/json
Body: { "productId": "P001", "quantity": 0 }
Expected: HTTP 400, body.error = "quantity must be greater than 0"
```

#### Grouping

Organize output by module or AC:

```markdown
### Login — AC-1: Valid authentication
| ID | ... |

### Login — AC-2: Invalid credentials
| ID | ... |
```

### Step 5: Quality checklist (before delivery)

Every deliverable must pass:

- [ ] Every title starts with **Verify** and is in English
- [ ] Every field — including **Expected Result** — is in English (no Vietnamese)
- [ ] Every case maps to a Requirement Ref (or `[Derived]`)
- [ ] Steps are reproducible by another tester without guessing
- [ ] Expected results are specific (no "works correctly", "OK", "as expected")
- [ ] Test data is concrete, not placeholder-only
- [ ] No invented business rules — gaps listed in Questions
- [ ] No duplicate cases testing the same condition
- [ ] P0 covers all critical happy paths and security/permission blockers
- [ ] Negative and boundary covered for each validated field / rule
- [ ] Assumptions / Questions / Risks section included when anything is unclear
- [ ] Every in-scope matrix row has a test case or a gap reason; no test case without a matrix row
- [ ] Every case has a Technique that fits its row; no technique applied without support in the source
- [ ] No test case for an out-of-scope item
- [ ] Multi-language product: every language listed; functional cases marked `Languages:`; language cases
      (translation, formats, layout, switch, persistence, default / fallback) present; per-language expected texts
- [ ] No code in any column, Note included (screen / MSG / API / CHG / question / requirement IDs, IDs of other
      testcases, file names) — readable text; only the own ID line and real test data stay
- [ ] On-screen texts identical to the source text (EN / JA), never translated or paraphrased
- [ ] Every case that changes / deletes data creates its own `<PREFIX>-{RUN}-…` record; every shared record names
      its producer case; preconditions say who creates what and how, plus the execution order
- [ ] Every message / value / mock body has a source (docs first, then code) in the Note, as readable text (no codes / file names); no invented text
- [ ] Each DevTools action is its own numbered step with evidence (set-up + real request + what the app received + screen)
- [ ] Tag cases compare meaningful parts (src, IDs, config, placement, once), not formatting
- [ ] Yellow rows ↔ `+ Yellow (pending)` Note lines match one to one; "Open questions" sheet lists them

**Run the text check before export** (and on every edited file):
`node scripts/check-testcase-text.js <cases.json | testcases.xlsx | testcases.md> [--sheet <name>]` — finds bare
codes, Vietnamese text, "per CHG- / see OQ- / as defined" in Expected, yellow fill without the pending Note line (and
the reverse). Exit 1 = Major found: every hit is rewritten or the code moved to Note, then run it again.
`export-testcases.js` also runs it on the written file (warn only; `--no-check` skips it).

### Step 5b: Cross-check 2 — test cases reviewed by other models

Start **at least 2 subagents in parallel, on 2 different models** (at least one different from yours; e.g. you are
Opus → `sonnet` + `haiku`, or `opus` + `sonnet` when you are another model). Give each the **source**, the **scope**,
the **coverage matrix** and the **test cases** — not your reasoning — and ask for findings only, as a list:

`{ type: out_of_scope | missing_condition | matrix_gap | wrong_expected | wrong_technique | duplicate | unclear | invented_rule, testcase, row, evidence: "<quote from the source>", suggestion }`

Reconcile (you decide, the source is the judge):
- Found by 2+ models → apply, unless the source contradicts it (write why).
- Found by one model → apply only after you find it in the source (quote); otherwise reject with the reason.
- Models disagree and the source does not settle it → do not guess: add to Questions.
- Never add a business rule that is not in the source, whatever a model says.
Fix the test cases and matrix, then send **only the changed cases** for one more round (max 2 rounds).
If only one model can be used (no subagents / no other model available), still do Steps 2b and 5b as separate
passes with fresh instructions, and write **"Cross-check: single model only — <reason>"** in the summary. Never say
the cases were cross-checked by several models when they were not.

### Step 6: Coverage summary

```markdown
## Coverage Summary
| Metric | Count |
| Total test cases | N |
| P0 / P1 / P2 / P3 | x / x / x / x |
| By type | Functional X, UI Y, API Z, ... |

## Coverage matrix
| AC / Rule | Positive | Negative | Boundary | Role | Covered |
| AC-1 | ✓ | ✓ | ✓ | — | Yes |

## Techniques applied
| Technique | Applied to (matrix rows) | Why / why not |

## Cross-check log
| Round | Model | Findings | Accepted | Rejected (reason) |
| Scope (2b) | sonnet | 3 | 2 | 1 — not in the ticket |
| Cases (5b) | opus / haiku | 7 / 4 | 6 | 5 — see below |

Each accepted / rejected finding with its source quote. Models used and whether any check was single-model.

## Gaps & N/A
- <what was not tested and why>

## Assumptions / Questions / Risks
```

## Anti-patterns

| Avoid | Do instead |
|-------|------------|
| Title without Verify | Always prefix Verify |
| Vietnamese in any field (esp. Expected Result) | English only in every column |
| Vague expected result | Exact message, code, URL, state |
| One case for 5 AC | Split per AC/condition |
| Invented max length "50 chars" | Ask in Questions or mark Assumption |
| Invented error text in a mock body ("Something bad happened") | Text from the docs, then the code; source in Note; else open question |
| "Use DevTools to make the API fail" inside another step | Its own numbered step with status, body (from the source) and evidence |
| Tag NG because the rendered tag looks different | Compare src / IDs / config / placement / once; formatting is not a bug |
| Duplicate login happy path ×3 | One P0 + role variants if needed |
| Steps: "Perform login" | Numbered atomic actions with data |
| Same techniques for every ticket | Choose per matrix row from the ticket's context |
| Exporting straight after one model wrote the cases | Cross-check scope (2b) and cases (5b) with other models first |
| Accepting a reviewer's finding without a source quote | Verify in the source; unclear → Questions |
| "Delete shows MSG-105-E02", "per CHG-12", "see OQ-10", "opens SCR-105", "created by TC-003" | The exact message / label / screen name / "case No.3" in words; no code in any column |
| Translated or paraphrased UI text | Copy the EN / JA text of the source verbatim |
| Delete case that uses a record of another case | Own record `<PREFIX>-{RUN}-…`; shared records only for read-only cases, with a named producer |
| "Record D1 exists" as precondition | Who creates it, how to create it by hand, execution order |
| Yellow fill as a bug marker / stray cell fills | Whole row yellow only for an open question + `Yellow (pending)` Note line |
| NG for a built screen whose spec just changed | NT / Block until Dev fix → request confirmed → QC test |
| Writing new cases over the black end row "※この行以降は削除禁止" (or re-creating it with only column A black) | Insert rows above the end row and shift it down; check its fill on every column (text check reports it) |
| Editing the delivered file while the spec moves / running before "final" | `<name>_draft.xlsx` + `Change ddmmyy` notes; real run only after "final" |

## Examples

See [examples.md](examples.md) for full login, form validation, and API samples.

## Related skills

- **requirement-analyzer** — load first when AC are messy or incomplete
- **testcase-reviewer** — after generation, audit mismatches and map findings to screens
- **testdata-generator** — after cases, generate data sets per Test Data column
- **automation-script-writer** — automate cases marked Auto Candidate = Yes

## Additional resources

- [GUIDE.md](GUIDE.md) · [GUIDE.vi.md](GUIDE.vi.md) · [examples.md](examples.md)
- FE / BE rules: [references/fe-rules.md](references/fe-rules.md) · [references/be-rules.md](references/be-rules.md)
- Excel template: [templates/template_testcase.xlsx](templates/template_testcase.xlsx) · [references/template-format.md](references/template-format.md) · `scripts/export-testcases.js` · text check `scripts/check-testcase-text.js`
- Editing an xlsx with ExcelJS: styles loaded from a file are shared objects — never assign `cell.fill` / `font` /
  `alignment` / `border` directly; assign a cloned style (`const st = JSON.parse(JSON.stringify(cell.style || {})); st.fill = …; cell.style = st;`), then compare fills with the backup
- Prompt with placeholders: [references/prompt-template.vi.md](references/prompt-template.vi.md) · company AI policy: [references/ai-policy.md](references/ai-policy.md)
