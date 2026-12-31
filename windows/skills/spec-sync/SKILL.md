---
name: spec-sync
description: "Keeps a QA workspace in step with the project's specifications, wherever they live (document website such as Box / Google Drive / SharePoint, wiki, issue tracker, chat channel, Q&A sheet, docs in git). Finds what changed since the last sync, downloads only the changed files, shows before → after for each change, updates only the affected sections of the QA reference documents, scans the Q&A sheet, lists the testcases / scripts that the change affects and asks before changing any of them, then saves a new baseline. Project values live in .claude/spec-sync.json. Run only when the user types /spec-sync."
argument-hint: "[check | export | init]"
disable-model-invocation: true
---

# Spec sync — keep the QA docs in step with the specifications

Runs **only when the user types `/spec-sync`** (`/spec-sync export`, `/spec-sync init`). Never on start-up, resume or a
schedule unless the user sets that up. Reply in the user's language, short.

`<SKILL>` = the folder of this file. Run every command **from the project root**: `node <SKILL>/scripts/sync.js <command>`.
Every value of the project (URLs, folder ids, channel, bot name, tracker key, Q&A file, ID patterns, which QA doc a source
file updates) is in **`.claude/spec-sync.json`** — never in this skill. Values in the examples below are examples only.

## Hard rules

| Rule | Why |
|---|---|
| Run only on the user's command | Sync downloads data and edits docs; the user decides when |
| The user logs in to every tool; never type, ask for, store or print passwords, tokens, cookies | Security policy |
| Issue tracker and chat are **read-only**: never create, edit, comment, react, change status or post | Visible to the customer / team |
| Never read `.env`, `secrets/`, MCP config files | Secrets |
| Compare the **main source** even when the channel says nothing changed | Channel bots skip languages / folders and can be late |
| Download only changed items; never re-read whole raw files (read section 2 of the report) | Token cost and time |
| Snapshot the QA docs before editing; old file versions stay in `.spec-sync/history/` | Every change can be reviewed and undone |
| **Never edit testcases / scripts during sync** — list them and ask | The user owns test artifacts |
| Before deleting / moving / renaming a file: list it and wait for the user's OK | User rule |
| Newest source wins: tracker decision / team-lead comment → latest change log → screen & message definitions → requirements → summaries | No mismatch between docs |
| Undefined or conflicting value → "Blocked – open question" with both source IDs; never invent an expected result | QA standard |
| Open questions waiting for the customer's Q&A answer: do not ask the PM; when the final testcase is due and still open, ask the user which way to go | Agreed working rule |
| Ask once before reading issue-tracker items (one question that lists the items is enough for that batch) | Company policy |
| A connector fails (browser MCP, tracker MCP, chat) → say which one and how to reconnect; never fall back to another way of logging in | Security |

## `/spec-sync init` — new project

1. `node <SKILL>/scripts/sync.js init` → `.claude/spec-sync.json` from the template (never overwrites).
2. Ask the user for this project's values (which sources exist, URLs / ids, channel and bot, tracker key + MCP server
   name, the Q&A file, the ID patterns of its documents, which QA doc each kind of source file updates). Fill the file;
   remove the sources the project does not have. **No secrets in it.**
3. First baseline: Steps 1–2 below with `compare <tree> --baseline --with-content`, run the download snippet, then
   `apply <download> --baseline` (stores the text of every file so the next run has a "before"). `qa --baseline` (remembers the
   Q&A rows, no report), `commit`. From then on every `/spec-sync` diffs against it.

## `/spec-sync export`
`node <SKILL>/scripts/sync.js export` (latest report → `<report>.xlsx`; `--out <file>` to choose). Give the path. Stop.

## `/spec-sync` (check & update)

### Step 0 — Signal sources (chat), read-only
1. `sync.js status` → `last_sync`.
2. Read the configured channel from `last_sync` on with the chat connector (all pages). No connector in this session →
   say "chat: not read (no connector)" and go on.
3. Save the messages (JSON array of `{ ts | time, user, text }`) in the scratchpad → `sync.js signal <file>`. It keeps
   the bot's / people's messages that name items, merges duplicates (an instant message and an hourly summary repeat
   the same files), ignores sync-echo lines (`ignore` in the project file).
4. One line to the user: "The channel reported N items since <last_sync>" / "no changes reported".
   The channel is a **signal only** — it decides nothing.

### Step 1 — Log in to the main source
Open it in the browser (Playwright MCP) or use its connector. A login page → ask the user to log in in that window and
wait for "done". Never type credentials.

### Step 2 — List and compare
1. Tools with a snippet (`scripts/browser/<tool>-list.js`, now: `box`): `sync.js snippet` → run the printed snippet with
   `browser_evaluate` (`function` = its content, `filename` = the printed `saveTreeTo`, inside the allowed roots). Other
   tools: build the same `tree.json` with the connector — `[{ type: 'file', id, path, date, ext }]` (wiki pages: id = page
   id, path = space/title, date = updated time or version). Save it to a file, never into the chat.
2. `sync.js compare <tree.json> [--source <name>]` → added / updated / deleted / moved, a `Channel reported?` mark per
   item, warnings for items the channel named but the comparison did not find.
3. Show a short table: type, path, old → new date, channel reported?
   - In the comparison but not in the channel → normal for what the bot does not cover (`channelCovers`), else
     "not reported by the channel".
   - In the channel but not in the comparison → **warn** (baseline already updated, outside the root, renamed).
   - Comparison = 0 but the channel reported items → do not stop silently; show the list and ask whether to check again.
4. Nothing changed and the channel agrees → "No changes since <time>". Still run the **Q&A scan** (Step 4.3), then stop.

### Step 3 — Download only the changed items and diff
1. Run `.spec-sync/<source>/download_snippet.js` with `browser_evaluate` (tokens stay inside the page; it returns file
   content only) → `download.json`. Tools without a snippet: fetch the ids in `to_download.json` with the connector and
   write `{ "<id>": { b64 } | { text } | { file: "<local path>" } }`.
2. `sync.js apply <download.json> [--source <name>]` → old version kept in `.spec-sync/history/<stamp>/before/`, new
   raw + text written, report `<reports>/<stamp>_spec_update.md`: section 1 = changed items, section 2 = **before → after
   per change** (section, old line / new line). PDF / images / old Office files have no text → read them with the Read
   tool and write the before → after yourself.
3. Same content in two languages → read **one** in detail, check the other only for differences between them.
4. **Read every revision-history / change-log row added since the last sync** — "no new change ID" is not "no change":
   notes added to old IDs, new error cases, schedule moves arrive without a new ID.

### Step 4 — Update the QA documents
1. `sync.js snapshot` **before** the first edit.
2. Read **section 2 of the report only**. For each change, grep the IDs it names (and the affected **action / screen /
   field**) in the QA docs and edit **only that place** — the target doc per source file is in `qaDocs.map`:
   - keep the format; add a dated tag, e.g. `[Updated <YYYY-MM-DD HH:mm>]`;
   - cross out the old value (`~~old~~`) and write the new one with the source change ID;
   - a change that conflicts with the old text → follow the newest source; still unclear → "Open points / conflicts".
3. **Q&A sheet — `sync.js qa` on every run**, even when nothing else changed (it reads the copy in the downloaded tree,
   or `file`). It reports new questions, new answers, changed answers, status changes and the questions still open;
   update the Q&A reference and the phase documents from it. Questions now answered → close the matching open points.
4. **Impact list (do not edit, ask):** `sync.js impacts --tests <testcase dir> [--scripts <script dir>] [--terms a,b]` →
   section 5 of the report lists where testcases / scripts mention the changed IDs. A text match is a lead: read each
   place and write the reason that quotes the change, e.g.
   `<TC-ID>: expected result says "<old behaviour>"; the spec now says "<new behaviour>" (<change ID>).`
   Also look for the affected **action** — behaviour notes ("the error now shows after the confirmation dialog",
   "over-length text is kept, not cut") make testcases wrong although no message ID changed. List bug reports already
   written and open questions that are now closed.
5. Many changed files (> 5) → split the doc updates to sub-agents by target document.
6. `sync.js docdiff` → section 4 of the report: which QA doc, which section, before → after.
7. Add one line to the history table of `historyDoc` (date, changed source items, latest change ID).

### Step 5 — Commit and report
1. `sync.js commit` (baseline of every source compared in this run; closes the run).
2. Report to the user (their language, short):
   - the channel cross-check (one line);
   - the changed items;
   - QA docs and sections changed (one line before → after each);
   - testcases / scripts affected — ask: fix the testcase? fix the script? rerun?;
   - **phase-scope changes** (a schedule note moving features between phases) — flag them explicitly, never re-plan
     quietly;
   - a rule that the build must be reworked "not in time" → those testcases stay **NG** with "Spec changed, waiting for
     dev fix", not Blocked;
   - questions for the BA / PM; the report path; ask whether to export it (`/spec-sync export`).
3. Optional: `/qa-change-tracker` picks up the updated docs for the tracker page.

## Sources (any mix — the project file says which exist)

| Kind (`kind`) | Examples (`tool`) | How to read | Role |
|---|---|---|---|
| `web-folder` | Box, Google Drive, SharePoint / OneDrive, Dropbox | Browser session (Playwright MCP) or the tool's connector: tree with dates, download changed files | Main source of files |
| `wiki` | Confluence, Notion, Backlog Wiki, GitHub / GitLab wiki | Connector / MCP, read-only: page updated time / version; download = `{ text }` | Main source of page-based specs |
| `git` | `docs/` folder of a repo | `git log` / `git ls-files` (local, read-only — never pull / commit / push); download = `{ file }` | Specs under version control |
| `tracker` | Backlog, Jira, GitHub Issues | Read-only MCP: ticket + **all comments** + linked items one level deep (ask first) | Decisions, team-lead / PM answers |
| `chat` | Slack, Teams, Google Chat | Connector, read-only, since the last sync → `signal` | **Signal only** |
| `qa-sheet` | Q&A spreadsheet shared with the customer | `qa` (library read, never by eye) | Answers that close open questions |

## Files

```
.claude/spec-sync.json                    project values (template: templates/spec-sync.json)
.spec-sync/state.json                     last_sync, last_report, the run in progress
.spec-sync/<source>/manifest.json         baseline (id, path, date) · tree_latest.json · changes.json · raw/ · text/
.spec-sync/<source>/download_snippet.js   browser snippet for the changed ids (tools with a snippet)
.spec-sync/signal.json                    items the channel reported
.spec-sync/qa/<name>.json                 last Q&A scan
.spec-sync/history/<stamp>/               before/ (old source files), docs_before/ (QA docs), report.json
<reports>/<stamp>_spec_update.md          1 changed items · 2 before → after · 3 Q&A · 4 QA docs before → after · 5 impacts
```
Keep `.spec-sync/` out of git if the project is a repo (raw spec files). Each report is self-contained so it can be
exported and sent without opening the workspace.

## Lessons learned (generic)

1. A change-detector bot in chat is useful but incomplete (it reported one language folder; the real comparison found
   twice as many files). Use it to cross-check and to know *when* to run.
2. "No new change ID" ≠ "no change" (Step 3.4).
3. Schedule changes move scope between phases — flag them.
4. Behaviour notes change expected results — grep testcases for the affected action, not only the message ID.
5. "Rework not in time for UAT" → testcases stay NG with a note, not Blocked.
6. Two languages of one doc → diff one in detail, the other only for mismatches.
7. Keep each report self-contained (list, before / after, QA-doc diff).
8. Connectors can fail — say which and how to reconnect; no other login path.

## Common errors
- `Box listing failed 401/403` → the session expired: ask the user to log in again.
- `.gsheet`, `.py`, `.DS_Store` are skipped on purpose (`skip`).
- Moved / renamed files are only reported; update paths in the QA docs that point to them.
- `not found in .claude/spec-sync.json` / placeholders warning → `/spec-sync init` or fill the project file.
- Japanese / accented file names can be stored in another Unicode form (NFD) by the tool: the scripts match both forms;
  copy a path from `tree_latest.json` instead of typing it when it still does not match.
- **Moving a project from an older sync tool**: build `.spec-sync/<source>/manifest.json` (`{ taken, files: [{ id, path, ext,
  date }] }`) from its baseline, copy its raw / text copies to `.spec-sync/<source>/raw|text/`, set `last_sync` in
  `.spec-sync/state.json`, `qa --baseline`; keep the old files until the user says they can go.
