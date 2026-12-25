# QA change tracker — guide

Type `/qa-change-tracker` after you pulled the product repo by hand (on the Mac: `/playwright-runtest-evidences:qa-change-tracker`).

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
