# Excel testcase template

Default template: `templates/template_testcase.xlsx` (the user's company template, cleaned: no person names, no
project data, no external links). **When the user uploads another template, use that one** (`--template <file>`),
read its layout first (header row, columns, "do not delete" columns), and follow it; if its layout differs from the
one below (header not on row 20, other columns), map the fields by header name and tell the user.

## Layout

| Sheet | Use |
|---|---|
| 表紙 | Cover + version history (leave as is) |
| 集計表(Summary), 日次集計表(Daily Summary), 日次報告書(daily report), 集計 | Hidden summary sheets with formulas / charts (leave as is) |
| リストデータ※削除禁止 | Dropdown lists: Result `OK / NG / QA / Block / NT / 対象外`, Re-test `NG→OK / NG→NG` (never delete) |
| 検証用アカウント(account for Test) | Leave empty |
| **Happycase** | The test sheet. The export renames it per case type: `Happycase` / `Edgecase` / `Negativecase` / full file |
| **Test accounts (local)** | Test accounts: No / Code / Login value / Account type / kind / term / uid / Used in / Note |

Test sheet: rows 1–19 = summary formulas (Items, OK, NG, QA, Block, NT, NG→OK, NG→NG, Out of scope) — never change.
**Header row 20, data from row 21**, column A `=ROW()-20`. The row `※この行以降は削除禁止` ends the data area; the
summary formulas count rows 20..80 (the export script inserts rows inside that range when there are more than 60 cases).
**Adding cases to an existing file** (user rule): the end row `※この行以降は削除禁止` is a black row across every column.
Insert the new rows **above** it (shift it down — exceljs `ws.spliceRows(endRow, 0, …)` / `insertRow`), never write
new cases over it and never re-create it by hand (a re-created row kept only column A black and had to be fixed by
hand). Afterwards check: the end row has the same fill on every column, no case is below it, the summary / COUNTIF
ranges still include the new rows. `scripts/check-testcase-text.js` reports a broken end row or a case below it (Major).
Columns with `※Do not delete this column` / `※この列は削除禁止` are never deleted.

| Col | Header | Filled by the generator |
|---|---|---|
| A | No | `=ROW()-20` |
| B | システム | yes |
| C | Screen | yes |
| D | Test viewpoint | yes |
| E | Detail | yes (type, ID, priority / actor) |
| F | Preconditions | yes |
| G | Case1 | yes (`Verify …`) |
| H–M | Case2, Case3, Case4, Layout, Pre-condition, Manual Test | **empty** |
| N | Step | yes |
| O | Data test | yes |
| P | Expected value (includes Input) | yes |
| Q | Evidences | empty |
| R | Note | yes (`+ Type: …` first) |
| S–Z | Result, Date, PIC, Ticket No, Re-test result, Re-test date, PIC, Note | **empty** (filled when tests run) |

Result values when tests are run (playwright-runtest-evidences writes them with `resultFormat: 'template'`):
OK = OK, NG = NG, Q&A = `QA`, BLOCKED = `Block`, CNT / In progress = `NT`, out of scope = `対象外`;
retest → `Re-test result` `NG→OK` / `NG→NG`.

## Export

Get N first — it never goes back, even after the user deleted earlier or the latest files (kept in
`<OUTPUT_DIR>/.testcase-seq.json`):

```bash
node <skill>/scripts/next-number.js <OUTPUT_DIR> happycase      # prints e.g. 3 → happycase_3.cases.json + happycase_3.xlsx
```

Keep each case type as a JSON file next to the output (`happycase_<N>.cases.json`), then:

```bash
node <skill>/scripts/export-testcases.js --cases happycase_<N>.cases.json --out <OUTPUT_DIR>/happycase_<N>.xlsx --sheet Happycase
# full file, only when the user asks — reads the reviewed xlsx files, adds no case:
node <skill>/scripts/export-testcases.js --cases happycase_<N>.xlsx,edgecase_<N>.xlsx,negativecase_<N>.xlsx --out <OUTPUT_DIR>/full_testcase_<N>.xlsx --sheet "Full testcase"
```

JSON fields per case: `system, screen, viewpoint, detail, preconditions, case, step, data, expected, note, highlight`
(`highlight: true` = yellow, case depends on an open question — with a `+ Yellow (pending) [<ref>]: …` Note line).
After writing, the export runs `scripts/check-testcase-text.js` on the output (warn only; `--no-check` skips it). Optional `accounts: [{code, login, type, kind, term, uid, usedIn, note}]`
and `accountsTitle` fill the "Test accounts (local)" sheet. Text is written as text (a value starting with `+` or `=`
never becomes a formula). On Windows with Excel the file is written through Excel (charts, formulas, validations
kept); elsewhere ExcelJS is used and the hidden summary charts are dropped (the script says so).

Never overwrite the user's executed test file: write a new file (or a copy with a backup, see the FE / BE rules).

## Languages

Multi-language product: write `Languages: JA, EN, VI` as the last line of the **Pre-condition** cell of each case
that must run in every language (the runner reads it), and per-language texts in Expected Result as
`JA "…" / EN "…" / VI "…"`. Language-specific cases name the language in the title
(`Verify the date format on the order list in JA`).
