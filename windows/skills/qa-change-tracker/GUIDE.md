# QA change tracker — guide

Type `/qa-change-tracker` after you pulled the product repo by hand, or when the project documents changed (on the Mac:
`/playwright-runtest-evidences:qa-change-tracker`).

- **Always asks first:** "Have you pulled the latest code into the local repo?" — Yes: continue, reads the repo and the
  documents together; No: stops so you can pull, then type the command again. Same on every machine.
- **Works without a repo:** reads the project documents (any file type: md / txt from the dev, Word, Excel, PowerPoint,
  PDF, HTML, CSV, JSON, images) and Backlog issues / documents / wiki (asks before reading). Doc folders: `--docs <folder>`
  (remembered), else folders named documents / docs / spec… next to the test folder. Each new / changed change-log row and
  each added / changed / removed file is a row; the AI maps every changed statement to testcases / drafts or says why not.
- **Backlog link** → the ticket + all comments + the Backlog links named in them. **Slack link** → the message + thread.
  No Backlog / Slack → any other claude.ai connector, or screenshots of the content sent into the project.
- **Doc-watch check** (when the project has a change-detector bot channel, e.g. Slack "Box Watch"): every run reads the
  channel (read only) and compares the files the bot reported with what the last document sync (`/spec-sync`) took in.
  MATCH → one line, continue. MISMATCH → a table in `_change_tracker_site/doc_watch.md` + a history line, and you are
  told to run `/spec-sync` (you log in) and then the tracker again; the tracker never runs the sync itself and says the
  documents are behind. Set up once: `docWatch` in `_change_tracker_site/tracker.config.json` (channel, bot name, path
  root, baseline = the spec-sync manifest, files the bot covers); the tracker asks the first time. No chat connector →
  "doc-watch: not read".

- Reads the new commits of the **local** repo only (never pushes, commits, pulls or fetches; no GitHub API).
- One row per dev commit: ID (UPD-001…), time ddmmyy-hh:mm:ss, scope FE / BE / AWS from the real files (warning when the
  dev's label is missing or different), dev labels (commit type(scope), sub-commits, NC-xx, PR #, spec CHG-xxx), what
  changed (code shows on hover of a file name), affected testcases (sheet + ID, drafts when a screen has no testcase).
- First run creates the claude.ai artifact (or the local web on a machine without artifacts); later runs update it.
- Before showing, the page is re-checked in a real browser; problems are fixed first.
- For each change with affected testcases you decide: fix testcase / fix script / rerun. Old versions are kept in
  `test/phaseN/update/update_phase_N/_old/`.
- Without Claude: `node <runtest skill>/scripts/tracker-update.js --test <test folder> --serve` (commits + candidates only).

Details: `skills/playwright-runtest-evidences/SKILL.md`, section "Change tracker".
