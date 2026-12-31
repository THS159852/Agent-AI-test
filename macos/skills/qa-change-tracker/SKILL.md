---
name: qa-change-tracker
description: "Chạy sau khi bạn tự pull code hoặc tài liệu dự án được cập nhật: hỏi bạn đã pull code mới nhất chưa (Yes chạy tiếp / No thoát để pull), rồi đọc commit mới của repo local (chỉ đọc) và/hoặc tài liệu (mọi loại file: md, Word, Excel, PowerPoint, PDF, ảnh…, kể cả issue/document/wiki Backlog), tìm testcase bị ảnh hưởng, cập nhật bảng theo dõi — lần đầu tạo artifact claude.ai (hoặc web local nếu không dùng chung account), các lần sau cập nhật đúng bảng đó. Không có repo vẫn chạy được. Gõ /qa-change-tracker [thư mục test]."
argument-hint: "[thư mục test, vd: test] [--phase N] [--docs thư mục tài liệu]"
disable-model-invocation: true
---

# QA change tracker — update after a pull or a document update

The user pulls the product repo **by hand** (when the project has one on this machine) and / or the project documents
change, then types this command. Reply in the user's language.

**Sources — any mix, whichever the project has:**
- **Local product repo** (read only) — new commits. Many projects do not allow the repo on the QA machine: then there
  is no repo and the tracker works from documents only. Never ask the user to clone it.
- **Documents** — every file type under the doc folders (`--docs`, remembered; found by name next to the test root
  when not set: documents / docs / spec / design / requirements …): Markdown / text the dev or BrSE gives, Word, Excel,
  PowerPoint, PDF, HTML, CSV / JSON / YAML, images. Change-log tables give one record per new / changed row; other
  files one record per added / changed / removed file with the text diff. Files whose text cannot be taken out
  (images, scanned PDFs, old .doc / .xls) are recorded too, marked `needsAiRead` — open them with the Read tool.
- **Backlog** (read-only MCP that ships with the kit — the user sets it up in each project, so it exists only in a session
  opened in the project; no Backlog tools in this session → skip Backlog, say so in one line, never ask for keys;
  **ask the user before Backlog calls** — one question that lists the exact items to read is enough for that batch).
  A ticket link / key the user gives → read the issue **and all its comments**, then every Backlog link or key of the
  same project named in its description or comments (other issues with their comments, wiki pages, documents) — one
  level deep; go deeper only when the user asks. Save each with
  `node <RUNTEST>/scripts/tracker-backlog-save.js --test <root> --in <file.json>` (JSON array of MCP responses; an
  issue with `comments`); its output `links` lists the linked items not saved yet. Files land in
  `<test root>/_tracker_sources/backlog/`; the next update diffs them like any document.
- **Slack** (claude.ai Slack connector, read only) — a Slack link the user gives → read that message and its whole
  thread (and the channel messages around it when the link is a channel), then
  `node <RUNTEST>/scripts/tracker-source-save.js --test <root> --kind slack --name <short title> --from <link> --in <messages.json>`.
- **Anything else** — no Backlog or Slack in a project is fine. Any claude.ai connector the user has (Google Drive,
  Notion, Confluence, Jira, Gmail, …): read what the user points to, save it with `tracker-source-save.js --kind
  <connector> --name … --from <link> --in <file>`. **Screenshots / photos** the user sends into the project: save the
  picture with `--kind image --in <picture path>` and also write what it says (every visible requirement, label,
  message, value) into `--kind text --name <same title> --in <file>`, so the diff works next time. Pasted text →
  `--kind text`. Tell the user in one line which sources were read and which were not available.
- Write every JSON / text you pass to these scripts in the scratchpad, not in the project.

**Hard rules**
- The product repo is **read only, local only**: `git log`, `git show`, `git rev-list`, `git cat-file`. Never push,
  commit, pull, fetch, checkout or reset there, never call the GitHub API for it. If the user's message asks for one of
  these, refuse and say why.
- Do not open other files of a `.ssh` folder that holds the repo (keys). Never print secrets; code snippets are masked.
- Re-check before showing (user rule): the page is shown only after `tracker-check.js` prints "OK to show".

**Where things are**
- Scripts: `<RUNTEST>/scripts/tracker-*.js`, where `<RUNTEST>` = the folder `playwright-runtest-evidences` next to this
  skill's folder (`<this skill dir>/../playwright-runtest-evidences`). Full method: section "Change tracker" of
  `<RUNTEST>/SKILL.md` — read it once per session.
- Test root = the argument, else `./test` (the folder holding `phase1`, `phase2`, …). Settings (repo folder, Slack
  channel, artifact slug) are remembered in `<test root>/_change_tracker_site/tracker.config.json`.

## Steps

1. **Settings.** Read `tracker.config.json`. First run: look for a local repo (a folder with `.git` under the
   project's `source/`) and for doc folders; confirm both with the user in one question (repo may be "none"); pass
   `--source` and / or `--docs a,b` once (remembered; `--no-repo` forgets a repo). If the user mentions Backlog
   items, ask to read them (step "Backlog" above) before the update.
2. **Slack (optional, read only).** If the config has `slack` (channel ID) and Slack tools exist: read the last 30
   messages; every "deployed — OK · <sha> [time]" is a deployed commit. A sha missing from the local repo
   (`git -C <repo> cat-file -e <sha>^{commit}`) → tell the user DEV has code they have not pulled (do not pull).
   Pass the found ones as `--deployed sha@ddmmyy-hh:mm:ss,…` (time from the message, as ddmmyy-hh:mm:ss).
2b. **Doc-watch check (every run when the config has `docWatch`, read only).** A change-detector bot channel (e.g. Slack
   "Box Watch") reports the spec files changed on the document source. Compare it with what the document sync really
   took in, so the tracker never works on stale documents:
   `node <this skill dir>/scripts/doc-watch.js --test <root> --hint` → read the channel from `oldest` with the chat
   connector (all pages), save the messages in the scratchpad (JSON array of `{ ts | time, text }` or the raw text) →
   `node <this skill dir>/scripts/doc-watch.js --test <root> --in <file>` → `_change_tracker_site/doc_watch.md`.
   - **MATCH** → one line to the user, continue.
   - **MISMATCH** (bot reported files after the last sync, or the sync took in files the bot covers but did not report)
     → show the table, add its `historyLine` to the tracker (`tracker-apply.js` `"history"`) and tell the user: run the
     document sync (`/spec-sync`, the user logs in) and then this command again. Never run the sync yourself; continue
     the update with the code / documents already on the machine, and say the documents are behind.
   - No `docWatch` in the config and the project has such a channel (spec-sync `chat` source, or the user names it)
     → ask once and add it (`slack`, `name`, `bot`, `pathRoot`, `baseline` = the sync's manifest, `lastChanges`,
     `covers`, `ignore` — header of the script). No chat connector → say "doc-watch: not read (no connector)".
3. **Pull check (every run that has a local repo — shared claude.ai account or a machine that cloned the kit).**
   Before anything is read, ask the user one question with two options: "Bạn đã pull code mới nhất về repo local
   chưa?" — **Yes, pulled — continue** / **No — stop so I can pull**. Show the repo, branch and local HEAD (commit +
   time + title) in the question (`tracker-update.js` without `--pulled` prints them as `repoInfo` and exits 3;
   `behindKnown` > 0 = commits already known on GitHub not pulled yet — say so). **No** → stop the whole command, read
   nothing, tell the user to pull by hand and type the command again. **Yes** → continue with `--pulled yes`. No repo
   on the machine (documents only) → no question. Never pull / fetch yourself.
   **Update.** `node <RUNTEST>/scripts/tracker-update.js --test <root> --pulled yes [--source <repo>] [--docs <folders>] [--deployed …] [--phase N]`
   It reads the local repo (new commits) **and** the documents / saved Backlog / Slack / connector sources in the same
   run, so code and spec changes come together.
   → JSON: `newChanges`, `needsImpact`, `docs` (folders, first scan, files to read by eye), `warnings`, `check`, `artifact`.
4. **Impact (each id in needsImpact) — no change and no case may be missed.** Follow "Change tracker" step 3 of the
   runtest SKILL.md. Code records: read the diff, check shared code and who uses it. Document records (`source: docs`):
   read the changed text (`files[0].snippet`, the whole original at `docPath` when `wholeDoc` or the diff is cut,
   the Read tool for `needsAiRead` files — images, PDFs), split it into single requirement statements (screen /
   item / rule / message / API / permission / flow), and map **every** statement to the testcases it changes, or to a
   draft when no testcase covers it, or say plainly "no test impact — <why>" (formatting, typo, other phase, already
   covered unchanged). List affected testcases by sheet + ID with a reason that quotes the statement, short English
   summary that says what changed (before → after); `tracker-apply.js`; then `tracker-site.js` and
   `tracker-check.js` — fix and repeat until "OK to show" (the check fails while a document record is unchecked).
   Look at `_check/*.png` once.
   **Customer Q&A workbook** (file name with Q&A / QA list / 質問 / 問合せ / question, xlsx / ods / csv / md): read at
   every sync, even when the change log has nothing new. One record per new question, new / changed answer or status
   change (`qa: true`, `qaOpen`) — map each answer to the testcases / drafts it changes like any document statement.
   The scan output `docs.qa` lists every Q&A file with its still-open questions (also shown on the page). Unanswered
   questions stay "waiting for Q&A"; do not ask the PM about them when the user decided to wait for the customer.
   Large syncs (many changed files / change-log rows): extract the new rows to a small file first, then one sub-agent
   per target QC document group (never two agents on one file); each edit tagged `[Updated <date time>] + <change ID>`,
   old text struck with `~~ ~~`, not deleted; finish with "impact on the draft testcases" (case IDs + needed change).
5. **Show.**
   - **claude.ai artifact tools available** (publish_files): config has `artifact.slug` → `get_artifact(slug)` for the
     live version and its read mode → `publish_files` with slug, base_version (+ shared_live when the read mode is
     users / org / public), files `index.html` and `data.json` from `<test root>/_change_tracker_site/`. No slug yet →
     `publish_files` without slug, title "QA change tracker", icon "checklist", then
     `node <RUNTEST>/scripts/tracker-update.js --test <root> --set-artifact <slug> <url>`. If the files cannot be
     attached (folder not readable by this session), ask the user to open Claude in the project folder or run
     `/add-dir <test root>` — do not copy the files elsewhere to get around it.
   - **No artifact tools** (machine that cloned the kit from GitHub): `node <RUNTEST>/scripts/tracker-update.js --test
     <root> --serve` → local web at http://127.0.0.1:4790/ (first time it starts and opens the browser; later the open
     page reloads by itself).
6. **Report + ask.** One short table: new changes (ID, time, scope FE/BE/AWS, labels, affected testcases), then for
   every change with affected testcases ask: regenerate / fix the testcase? fix the test script? rerun? — the user
   approves each by hand. Before changing a testcase or script: `tracker-snapshot.js` (old version kept in
   `update_phase_N/_old/`, never deleted). Record decisions with `tracker-apply.js`, rebuild, check, republish.
   **User decisions given in chat** ("max length follows field X", "build phase follows the phase split", "ignore the
   UAT date mismatch") are stored with `tracker-apply.js` → `"decisions": [{ "text": "…", "refs": ["UPD-012"] }]` (kept in
   tracker.json, shown on the page "Quyết định của user") and written into every affected open point as
   `[User decision <date>]`. Ask only blocking questions, but explain every decision question in plain words with the
   options and what each one changes.
7. **Before the final testcase / final run**: one checklist to the user of everything still open — Q&A questions not
   answered (`docs.qa`), yellow / pending testcases, changes waiting for dev fix — and ask how to handle each (wait,
   ask dev, ask PM, keep Blocked).
8. **Phase final** only when the user says so: `tracker-scan.js --test <root> --phase N --final`.
