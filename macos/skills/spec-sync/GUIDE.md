# spec-sync — guide

`/spec-sync` keeps the QA documents of a project in step with its specifications. It compares the spec sources with the
last sync, downloads only what changed, shows before → after, updates only the affected sections of the QA docs, scans
the Q&A sheet and lists the testcases / scripts that may need a change — it **asks before** changing any of them.

## Set up a new project

1. Open Claude Code in the project and type `/spec-sync init`. It creates `.claude/spec-sync.json` from the template.
2. Fill it (Claude asks you): remove the sources the project does not have.

| Field | What |
|---|---|
| `sources[].kind` | `web-folder`, `wiki`, `git`, `tracker`, `chat`, `qa-sheet` |
| `sources[].tool` | `box` (browser snippet included), `gdrive`, `sharepoint`, `confluence`, `backlog`, `slack` … |
| `url`, `rootId`, `root` | folder URL, its id, the name shown as the top of each path |
| `skip` | file types never compared (`.gsheet`, `.py`, `.DS_Store`) |
| `channelCovers` | regex of the paths the chat bot reports (e.g. only one language folder) |
| chat `botName`, `ignore` | who reports changes; lines to ignore ("downloaded to local") |
| tracker `project`, `mcp` | tracker key and the read-only MCP server name |
| qa-sheet `in` + `path` (or `file`), `sheet`, `columns` | where the Q&A workbook is and its header names |
| `qaDocs.dir`, `include`, `map` | QA docs folder, which files, which doc each kind of source file updates |
| `idPatterns` | regex of the project's document IDs (screens, messages, changes, APIs) |
| `historyDoc` | QA doc whose history table gets one line per sync |
| `reportLanguage` | `en` or `vi` |

   **Never put a token, cookie or password in it.** You log in to every tool yourself.
3. First run = baseline (no diff): Claude lists the source, saves it as the baseline and stores the text of every file,
   so the next run can show before → after.

## Every update

Type `/spec-sync`. Claude:
1. reads the chat channel since the last sync (read-only) — a signal only;
2. opens the main source (you log in when asked);
3. compares with the baseline (added / updated / deleted / moved, "Channel reported?");
4. downloads only the changed files, writes the report (`documents/updates/<stamp>_spec_update.md` by default);
5. updates the QA docs (only the affected places, dated, old value crossed out, source ID), scans the Q&A sheet,
   lists affected testcases / scripts;
6. saves the new baseline and tells you what changed, what it updated and what it wants to ask.

`/spec-sync export` turns the latest report into Excel.

## Other tools (no browser snippet yet)

Build the tree with the tool's connector and save it as JSON:
`[{ "type": "file", "id": "…", "path": "root/folder/file.docx", "date": "2026-12-30T10:00:00Z" }]`, then
`sync.js compare <tree.json>`. For the download write `{ "<id>": { "b64": "…" } }` (or `{ "text": "…" }` for pages,
`{ "file": "<local path>" }` for files already on disk). The rest is the same.

## Where things are

- `.spec-sync/` — baseline, downloaded files (raw + text), history (old versions, QA docs before), last Q&A scan.
  Keep it out of git.
- Reports — the `reports` folder in the project file.
