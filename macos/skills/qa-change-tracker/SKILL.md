---
name: qa-change-tracker
description: "Chạy sau khi bạn tự pull code: đọc commit mới của repo local (chỉ đọc), tìm testcase bị ảnh hưởng, cập nhật bảng theo dõi — lần đầu tạo artifact claude.ai (hoặc web local nếu không dùng chung account), các lần sau cập nhật đúng bảng đó. Gõ /qa-change-tracker [thư mục test]."
argument-hint: "[thư mục test, vd: test] [--phase N]"
disable-model-invocation: true
---

# QA change tracker — update after a pull

The user pulls the product repo **by hand**, then types this command. Reply in the user's language.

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

1. **Settings.** Read `tracker.config.json`. First run without `source`: find the local repo (a folder with `.git`
   under the project's `source/`) and confirm it with the user in one question; it is passed as `--source` once.
2. **Slack (optional, read only).** If the config has `slack` (channel ID) and Slack tools exist: read the last 30
   messages; every "deployed — OK · <sha> [time]" is a deployed commit. A sha missing from the local repo
   (`git -C <repo> cat-file -e <sha>^{commit}`) → tell the user DEV has code they have not pulled (do not pull).
   Pass the found ones as `--deployed sha@ddmmyy-hh:mm:ss,…` (time from the message, as ddmmyy-hh:mm:ss).
3. **Update.** `node <RUNTEST>/scripts/tracker-update.js --test <root> [--source <repo>] [--deployed …] [--phase N]`
   → JSON: `newChanges`, `needsImpact`, `check`, `artifact`.
4. **Impact (each id in needsImpact).** Follow "Change tracker" step 3 of the runtest SKILL.md: read the diff, check
   shared code and who uses it, list affected testcases by sheet + ID with a reason, drafts for screens with no
   testcase, short English summary; `tracker-apply.js`; then `tracker-site.js` and `tracker-check.js` — fix and repeat
   until "OK to show". Look at `_check/*.png` once.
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
7. **Phase final** only when the user says so: `tracker-scan.js --source <repo> --test <root> --phase N --final`.
