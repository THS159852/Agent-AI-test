# FE ticket rules (frontend screens)

The user's own rules for **FE tickets** (screens, mobile web, GA, network, DB check after a screen action), built up over
several tickets. Use them with the Excel template (`templates/template_testcase.xlsx`, see
[template-format.md](template-format.md)). They win over the generic parts of SKILL.md where they differ.

## 0. General rules

- Backlog is **read-only**: never create, edit, delete, comment or change status. "OK", "approve", "go ahead" are not
  permission to write to Backlog. Ask before each Backlog MCP call; use the MCP server that matches the ticket prefix.
- Do not read `.env` or `**/secrets/**`; never print API keys or tokens; never put real keys in the AI or in evidence.
  Dummy keys of a dev's local environment may be used.
- No bypass permission mode.
- Follow `docs/QA_GLOBAL_RULES.md` and the company AI policy ([ai-policy.md](ai-policy.md)).
- Never invent a business rule. Missing in the source → Assumptions / Questions / Risks.

## 1. Inputs to ask for at the start of a ticket

| Input | Meaning |
|---|---|
| Ticket key / number / URL | Number is used in file names |
| Layer | `FE` |
| ID prefix | e.g. `OWFE` |
| システム column value | e.g. `フロントエンド` |
| Template | default `templates/template_testcase.xlsx`, or the template the user uploads |
| Format example | a file already filled the right way (optional) |
| Reference cases of another bot | only to look for missed cases (optional) |
| Source files | ticket + related tickets, dev spec, QC checklist, business rules, wiki, Q&A with PM, fail responses |
| Q&A sheet | Q&A with PM / dev; keep only this ticket's rows |
| Environment | base URL, how to log in (e.g. set a cookie), device |
| Output folder | where the xlsx files go |

Start checklist: ask for missing inputs · confirm FE vs BE · list test accounts and how to log in · device (mobile web /
PC) and local limits (GA, mail, real login) · filter the Q&A and mark cases that depend on open questions.

## 2. Workflow

1. **Read the ticket and related tickets.** Summarize in `<TICKET>_summary.md`: goal, scope, screens / APIs, rules, open questions.
2. **Read the sources:** dev spec, QC checklist, business rules, requirement wiki (note the version / date read).
3. **Filter the Q&A:** only rows of this ticket and layer, split into **settled** and **open**; save as
   `QA_<number>_filtered.md`. Each time the user sends a new Q&A xlsx, read it and diff.
   - Settled Q&A wins over older Backlog comments.
   - A case that depends on an open question gets the Note `+ Pending: waiting for Q&A sheet ID n` — the row is
     filled yellow and the line follows the SKILL.md format `+ Yellow (pending) [<ref>]: … | List: sheet "Open questions"`.
4. **Build the test matrix** from the source (condition × screen / API × login state × account kind) before writing cases.
5. **One case type per round**, in the order happycase → edgecase → negativecase: generate → review (rebuild the
   coverage matrix from the source; never use the generation matrix as proof) → fix every Critical / Major → export →
   report → **STOP** and wait for the user's OK before the next type.
6. **Full file only when the user says so explicitly:** one sheet, happy → edge → negative, no new cases.
7. **After delivery** (the user runs tests in their own file): see sections 7 and 8.

## 3. Case types

| Type | Contains | ID |
|---|---|---|
| **happycase** | Each success branch of the spec is its own case (never merged), including "not logged in → log in → back to the same path". A special success branch (flag, token, payload) is still happy | `<PREFIX>-HP-001` |
| **edgecase** | Boundaries min/max, empty but valid values, duplicate keys, sort, length limits, edge values | `<PREFIX>-ED-001` |
| **negativecase** | Fail / error. First list **every** error of the fail response file; each error ID gets exactly **one** case. List the errors that have no case | `<PREFIX>-NG-001` |

Priority: P0 = main happy path and security blockers; P1 = errors / negatives in the source and important screens;
P2 = minor boundaries and minor UI.

## 4. Columns (FE)

Everything in **English**. Displayed strings, messages, table / column names and paths stay exactly as in the source
(Japanese included). Leave empty: Case2–4, Layout, Pre-condition (column L), Manual Test, Evidences, Result, Date, PIC,
Ticket No, Re-test columns.

| Column | FE |
|---|---|
| **No** | `=ROW()-20` (kept) |
| **システム** | the システム value of the ticket (e.g. `フロントエンド`) |
| **Screen** | Screen name + path, e.g. `お問い合わせ (/contactus)`. A component without its own path (e.g. global nav): `<name> (header shown on every screen; no own path)` and a line `Checked on: TOPページ (/)` |
| **Test viewpoint** | `+ Check:` / `+ Screen/URL:` / `+ Login state:` (account kind + code). Add `+ GA:` / `+ DB:` / `+ Mail:` **only** when Expected really checks it |
| **Detail** | line 1 `Happy case - <actor>`; line 2 `ID: <PREFIX>-HP-001`; line 3 `Priority: P1` |
| **Preconditions** | `+` bullets. Only this case's own state: login state, account (code + kind), data the dev must prepare, device / tools (DevTools device mode, Preserve log…) |
| **Case1** | `Verify <object> <result> when <condition>` |
| **Step** | Numbered, one action per step; the last step says exactly what to read |
| **Data test** | Concrete values: cookie / account (code, uid, kind, term), URL, input. Never "valid user" |
| **Expected value** | Blocks `FE:` / `Network:` / `GA:` / `DB:` / `Mail:` — only the blocks the case checks. Observable values, never "works correctly" |
| **Note** | Short: `+ Type: Happy case`, `+ FE check: <what to check>`. Only when needed: `+ Pending: waiting for Q&A sheet ID n`, `+ Block: …`, or an operational note |

## 5. Settled conventions (corrected by the user many times)

1. **No abbreviated references.** Not "Checklist #1; QA #1". Write the full document name and what the item means, so a
   reader without the documents understands. No source references in Note.
2. **Preconditions have no** generic lines like `+ Test env: DEV/STG …` or `+ Browser: PC Chrome latest`.
3. **Operational notes go in Note**, not in Preconditions (e.g. "ask the dev to run the seed", "uid changes after
   Docker down/up", "waiting for dev X").
4. **Every case states the login state** (not logged in / logged in with account X, kind + code). Never "Any visitor".
5. **Test accounts** go in the sheet **"Test accounts (local)"** at the end of the workbook (No / Code / Login value /
   Account type / kind / term / uid / Used in / Note). The template's 検証用アカウント sheet stays empty.
6. **No empty GA / DB lines** such as "GA: none", "DB: n/a", "database unchanged". If the requirement is that no GA
   fires, write `GA: no event expected`.
7. **What can only be checked on DEV / STG** (e.g. a real login that returns to the DEV domain) → Note: what local can
   check and what must be retested on DEV / STG.
8. **Regression cases** (existing behavior the ticket does not change) → Note `+ Regression only: …`.
9. **Text comparison:** compare the words only, ignore line breaks / spaces (unless the spec says otherwise). Wording
   different from similar pages but matching the wiki is not a bug.
10. **When the user asks which cases are affected**, answer with the list of No only; explain only when asked.
11. **Note / result notes in English**, short but complete.
12. Questions to dev / PM: only what the current cases need; each question lists the affected No.

## 6. Environment and check layers (FE)

| Layer | How to check |
|---|---|
| **FE** | UI, href, text, badge, accordion. Mobile web only when the product is mobile (DevTools device mode, e.g. iPhone SE 375x667, or a real device). A PC user agent may be rewritten to the PC site |
| **Network** | Status code, Location header, query params, image / asset requests (200 / 404). Preserve log on |
| **GA** | Local without GTM → stub in the Console: `window.trEventBe = (el,c,a,l)=>console.log('[GA]',{c,a,l})`; if the page navigates, keep the log in sessionStorage. Console level Info on. DebugView only on DEV / STG |
| **DB** | SELECT only; compare columns. QC may have no UPDATE right → ask the dev to reset data |
| **Mail** | Local mail goes to the dev's sandbox → ask the dev to read it. If the data was reset, send a new mail |
| **Server-to-server** | Calls from the Next.js server to BE are not in the browser Network tab → verify by DB or ask the dev for the server log |

Local login: set a cookie (e.g. `document.cookie = "<COOKIE>=<code>; path=/";`); logout = delete the cookie. For
"log in → come back" flows that cannot finish locally: check the `targeturl` param on the login URL, then set the
cookie and reopen the page.

## 7. When the spec / wiki / Q&A changes

1. Read the delta file (e.g. `10_qc-delta-*.md`) or diff the wiki / Q&A.
2. **Scan every column of every case**, not only the title, for changed paths / keys / texts. List the affected No.
3. Back up the file → **edit the user's running test file in place** through Excel (keeps charts and format), keeping
   the results they entered.
4. New cases go at the end of the sheet: copy format and validation from the row above, column A `=ROW()-20`, extend
   the summary formulas (S7..S19) and data validation to the new last row.
5. Cases whose expectation changed get the Note `Re-test required`. Cases no longer valid → propose N/A or rewrite.
6. Diff with the backup to make sure only the intended cells changed.

Excel technique: write through Excel (COM on Windows), read / verify with ExcelJS or openpyxl. Japanese text goes
through a UTF-8 JSON file (PowerShell 5.1 breaks non-ASCII in a .ps1). Check the file is not open in Excel before writing.

## 8. How to run a case (when the user asks)

1. **Prepare:** account / cookie, data, device mode, DevTools (Preserve log, Info level).
2. **Steps:** exactly the Step column, with Console scripts if needed (one path per line, ready to paste).
3. **Where to check:** FE / Network / Console-GA / DB (SELECT) / Mail.
4. **OK when / NG when.**
5. **Result note (English, short)** for the result Note column if the case is Block / Pending / local only.

## 9. Field patterns (from real projects)

- **Buttons of a later phase.** The phase of each function comes from the project's phase split document. When the
  project decides "shown in its normal colour, click does nothing", one check per button: shown, not greyed out;
  clicking it opens no dialog / screen, shows no message, URL and row unchanged. Never confirm a dialog that does open.
- **Concurrency "first operation wins".** Two tabs of the same browser on an own record: tab A acts first (success
  message), tab B acts on its stale row → the conflict message (exact source text) and no success message; reload tab
  B → the result of tab A is shown.
- **Over-length input.** The UI may cut input at `maxlength` while the spec asks for an error message. Step: read the
  field value length; shorter than the pasted text → record NG ("input was cut at the maximum length; the error
  message was not shown") and STOP without [Save] (the cut value is valid and would create junk data).
- **Spec change on a built screen** → Dev fix → request confirmed → QC test; until then NT / Block, never NG.
- **UI differs from the spec** (e.g. a column header): Expected stays as the spec; the difference is a defect.
