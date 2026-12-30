# QA Tester Agent System

> **MacBook: claude.ai plugins only, no git clone.** Skills, agents and MCP come from the plugins
> `playwright-runtest-evidences` and `agent-ai-test-macos` on the claude.ai account (turn on with `/plugin`). New version:
> save the plugins again from Windows → restart Claude Code on the Mac. Project rules + docs: `/playwright-runtest-evidences:qa-kit-inherit` (once),
> `/playwright-runtest-evidences:qa-kit-update` (after new versions). Agent: `/playwright-runtest-evidences:qa-orchestrator`.
> install.sh / sync.sh here are only for a machine that has the repo (not used on the MacBook).
> Another Mac that clones from GitHub and is not on the same claude.ai account: see "Other machines that clone from GitHub" under Install.

One **Agent** receives requests and routes to the right **Skill**. No sub-agents.

## Architecture

```
User request → qa-agent-router (Agent) → skills/<name>/SKILL.md → Output
```

| Layer     | What                                | Where |
|-----------|-------------------------------------|-------|
| **Agent** | Intake, triage, route to skill (router only — not under `skills/`) | `agents/qa-agent-router.md` |
| **Orchestrator** | Main-session agent: plans the request, splits it into tasks, runs them with skills in parallel sub-agents, cross-checks, merges one answer — start with `claude --agent qa-orchestrator` | `agents/qa-orchestrator.md` |
| **QA kit** | `/qa-kit-inherit`: copy every agent, skill, rule, doc and MCP entry of this repo into another project (Windows / macOS). `/qa-kit-update`: bring that project up to date later (keeps your edits, deletes nothing) | `skills/qa-kit-inherit`, `skills/qa-kit-update` |
| **Change tracker** | `/qa-change-tracker`: after you pull the product repo by hand, lists each dev commit (FE / BE scope, labels, code on hover) with the testcases it affects, per phase — claude.ai artifact (shared account) or local web. Reads the local repo only | `skills/qa-change-tracker` |
| **Spec sync** | `/spec-sync`: compares the project's spec sources (Box / Google Drive / SharePoint, wiki, issue tracker, chat signal, Q&A sheet, docs in git) with the last sync, downloads only what changed, before → after per change, updates only the affected sections of the QA docs, scans the Q&A sheet, lists the testcases / scripts affected (asks before changing them), saves a new baseline. Project values in `.claude/spec-sync.json` | `skills/spec-sync` |
| **Skill** | Do the work (testcase, plan, estimate, ...) | `skills/<name>/SKILL.md` |
| **Guide** | Human docs (EN + VI)                 | `skills/<name>/GUIDE.md`, `GUIDE.vi.md` |

## Structure

```
macos/                      ← macOS edition — start Claude Code here
├── README.md / README.vi.md
├── .mcp.json.example           ← MCP config (relative paths); install creates the local .mcp.json from it (.mcp.json is never committed)
├── install.sh  setup-backlog.sh  verify-install.sh  sync.sh
├── docs/
│   ├── QA_GLOBAL_RULES.md (+ .vi.md)
│   ├── BACKLOG_MCP_SETUP.md (+ .vi.md)
│   └── SKILL_CALL_EXAMPLES.md
├── agents/
│   ├── qa-agent-router.md (+ .vi.md)
│   ├── qa-orchestrator.md        ← claude --agent qa-orchestrator
│   └── mcps/mcp-playwright-browser-check/
│       ├── dist/server.mjs         ← prebuilt server (no npm install needed)
│       ├── vendor/playwright-core/
│       ├── src/  build.mjs         ← source + build script for maintainers
│       └── browser-check-reports/  ← generated, ignored by Git
├── config/                     ← rule sources, installed as .claude/rules/*.md
└── skills/<skill-name>/SKILL.md (+ GUIDE)
```

## Skills

| Skill                   | Purpose |
|-------------------------|---------|
| requirement-analyzer    | Parse and structure requirements |
| domain-learner          | Learn business domain |
| requirement-explainer   | Explain requirements plainly |
| **testcase-generator**  | **Generate test cases (Verify…, English)** |
| **testcase-reviewer**   | **Review generated test cases (mismatch / screen report)** |
| **backlog-qa**          | **Read Backlog tickets (read-only MCP), then route to QA skills** |
| automation-script-writer| Write automation scripts |
| test-plan-generator     | Create test plans |
| scope-analyzer          | Analyze impact scope |
| estimate-planner        | Estimate QA effort |
| exploratory-tester      | Exploratory testing charters |
| risk-analyzer           | QA risk register |
| testdata-generator      | Test data sets |
| api-testing             | API test design |
| browser-url-check       | Explore and test URLs with Playwright MCP |
| browser-document-generator | Convert browser runs into testcase-ready documents |
| regression-advisor      | Regression strategy |
| **playwright-runtest-evidences** | **Execute testcases (Excel, CSV, Markdown, JSON, Word, HTML, Backlog) and collect evidence: UI, API (payload + response), DB (MySQL/PostgreSQL), AWS CLI, email, language; Backlog bug reports for NG cases** |
| **playwright-mobile-evidences** | **Execute testcases on mobile / tablet: Android + iOS, portrait + landscape (uses the playwright-runtest-evidences library)** |

## Playwright test execution skills

Two skills run your testcases in a real browser and collect the evidence for you. You give the testcase file and the URL;
the skill analyses, runs, checks every expected result, takes evidence, writes reports and bug reports.

### playwright-runtest-evidences — run testcases on PC (Chrome / Edge)

| What | Details |
|---|---|
| **Testcase input** | Excel (.xlsx / .ods), CSV, Markdown / .txt, JSON, Word (.docx), HTML, Backlog Documents / Wiki — format detected automatically. The original file is never modified |
| **Before running** | Pre-execution analysis against requirements / source code: unclear steps, missing data, risks — reported first |
| **Which testcases run** | Status column: empty / Open / In progress → run; Blocked, CNT, Q&A, bug waiting for retest → not run, reason written to the Notes column. Scope: happy case (default) or full regression (adds error-message testcases) |
| **UI checks** | Click, fill forms (all blocks, every select / date), check all buttons, messages, images, layout; missing steps are worked out from the page (marked "Inferred") |
| **Test data** | English dummy data ("VL Test …"), files per testcase for API / AWS, `.env`, `curl.txt` |
| **File upload** | Format matrix (jpg, png, gif, pdf, docx…) with generated sample files, valid and invalid |
| **API** | Request payload + response (status, body, schema), also requests captured from the UI |
| **Database** | MySQL / PostgreSQL, read-only: query after create / update / delete, `queries.txt` per testcase |
| **AWS** | AWS CLI with an assumed role, read-only (S3, SQS, Lambda, CloudWatch logs…), full flow evidence |
| **CMS → Frontend** | Data created in the CMS checked on the website / app — only when the testcase asks |
| **Email** | Mail received via Mailpit / MailHog: to, subject, content, rendered image |
| **Language** | JA / EN / VI: raw keys, untranslated text, broken characters, text cut off |
| **Login** | Login forms, OAuth / SSO sessions, HTTP Basic Auth (you type it in a small form; none → press Enter twice) |
| **Secrets** | Passwords, tokens and keys on screen are masked in screenshots and videos |
| **Evidence** | Highlighted screenshot per step, API / DB / AWS / email evidence images, one video per testcase, `evidence-report.md` |
| **Statuses** | **OK**, **NG** (has a bug), **BLOCKED**, **CNT** (not tested), **Q&A** (waiting for PM / customer), **Retest** (bug waiting for the fix) — per testcase and per step |
| **Bug report** | Every NG testcase gets `bug/case_XX_ID/bug_1/`: Backlog-ready text in English (title `[Bug][Screen][Function][Platform] …`, no document IDs, where it occurred: UI / API / DB / AWS / Email, steps with the failing step marked, expected result after the fix) + its evidence + `retest_checklist.md` (for QC, not in the ticket); `scripts/check-bug-reports.js` checks the texts. A retest that still fails → `bug_2_retest/` … with a short comment for the same ticket |
| **Retest / resume** | Retest only the NG testcases; continue an interrupted run in the same folder |
| **Compare** | With the previous run: new NG, fixed, still NG, screens that changed (visual diff) |
| **Reports** | `index.html` (filters, thumbnails, videos), `summary.md`, `results.json`, `evidence.xlsx` (one sheet per testcase with images), testcase results exported in the input format, testcase update suggestions |

### playwright-mobile-evidences — run testcases on mobile and tablet

| What | Details |
|---|---|
| **Devices** | Android phone (Pixel 7), iPhone 15, Android tablet (Galaxy Tab S9), iPad Pro 11 — or any device you name (iPhone 15 Pro Max, Galaxy S24…) |
| **Orientation** | Portrait and landscape (or only one) |
| **Per device** | Own screen size, pixel ratio, touch, mobile user agent, own video and evidence sub-folder |
| **Everything else** | Same as playwright-runtest-evidences: testcase formats, checks (UI / API / DB / AWS / email), statuses, reports |
| **Bug report** | Lists the failing devices with OS versions, e.g. `[Bug][Home][Navigation][Android/ iOS] …`, with an image per device |
| **Limits** | Device emulation in Chrome / Edge: not real Safari, not real-device performance, no on-screen keyboard or OS dialogs. Native apps are not supported (reported BLOCKED) |

### How to ask

```text
Run the testcases in Testcases/testcase_1897.xlsx on https://dev.example.com and take evidence
Run full regression for testcase_1897.xlsx
Retest the NG testcases
TC_007 is CNT: no iOS 16 device. TC_008 is Q&A: asked PM about the max length
Run testcase_1897.xlsx on mobile and tablet, portrait and landscape
Test on iPhone only, landscape
```

Output: a `result_runtest_ddmm_hhmm/` folder (and `bug/` when there are bugs) **next to the testcase file**.
Full details: `skills/playwright-runtest-evidences/guide.md` and `skills/playwright-mobile-evidences/guide.md` (Vietnamese).

## Install (Claude Code)

Everything needed is already in this folder: **no `npm install`, no `npx playwright install`, no path editing**.
Requirements: **Node.js ≥ 18**, **Google Chrome (`/Applications/Google Chrome.app`)**, Claude Code, and macOS Terminal (bash/zsh).

```bash
cd ~/Agent-AI-test/macos
chmod +x *.sh   # once, if the scripts are not executable

# 1) Copy all QA skills into the project (.claude/skills) and into ~/.claude/skills
./install.sh -Target ~/path/to/new-project

# 2) Embed Backlog MCP (empty env) into the project
./setup-backlog.sh -Target ~/path/to/new-project

# 3) Check both commands wrote the expected files
./verify-install.sh -Target ~/path/to/new-project
```

Then fill `BACKLOG_DOMAIN`, `BACKLOG_API_KEY`, and `BACKLOG_DEFAULT_PROJECT` in that project's `.mcp.json`, start Claude Code in that project and approve the MCP server `backlog-readonly` (check with `claude mcp list`).

This repo only (skills into `~/.claude`):

```bash
./install.sh
```

Checklist: [`docs/BACKLOG_MCP_SETUP.vi.md`](docs/BACKLOG_MCP_SETUP.vi.md) · [`docs/BACKLOG_MCP_SETUP.md`](docs/BACKLOG_MCP_SETUP.md)

### Other machines that clone from GitHub (not on the same claude.ai account)

A machine that is not signed in to the same claude.ai account gets no plugins. Updates reach it only through GitHub. Claude Code can be signed in with any account. (For the MacBook on the shared account, see the note at the top: plugins only, no clone.)

**First install**
1. Get read access to `vietlink-Sanh/skill-mcp-agent` and clone it (e.g. `~/Agent-AI-test`).
2. Run the three commands above (`install.sh`, `setup-backlog.sh`, `verify-install.sh`) in the `macos` folder.
3. Backlog is optional: enter the key only for projects that use Backlog (several projects sharing it use an object). Projects without Backlog skip this; `.mcp.json` has no effect on them.
4. Open the project in Claude Code and type `/qa-kit-inherit` to add the rules and docs to the project.

**When there is a new version**

| What changed | What to do |
|---|---|
| Project rules and docs | In the project type `/qa-kit-update --pull`. It runs `git pull` on the repo, then refreshes the project. Add `--all` to refresh every project installed on the machine. |
| Skills, agents, MCP | `git pull` (or `/qa-kit-update --pull`), then run `./install.sh` again (and `./install.sh -Target <project>` if you installed into a project). Not needed when the skills are symlinks to the repo. |

Open a new Claude Code session after updating so the new skills load. Commands keep their short names: `/qa-kit-inherit`, `/qa-kit-update`, `/qa-orchestrator`.

## Playwright Browser Check MCP

`.mcp.json` in this folder (created by the install script from `.mcp.json.example`) starts it with a **relative path** (`node agents/mcps/mcp-playwright-browser-check/dist/server.mjs`), so it works wherever the repo is cloned.

1. Start Claude Code **in this folder** (`macos/`): `claude`
2. Approve the project MCP servers when asked
3. Check: `claude mcp list` → `playwright-browser-check` ✓ Connected (`backlog-readonly` fails until BACKLOG_* are filled)

Browser: Playwright's own Chromium if it was ever downloaded, otherwise the installed Google Chrome (`/Applications/Google Chrome.app`).
Video evidence: `.mp4` when ffmpeg is available, otherwise the original `.webm` (or no video when Playwright's ffmpeg is missing) — the check itself always runs.

| Local path | Why it is ignored by Git |
|------|-------------------|
| `browser-check-reports/` | Local reports, screenshots, videos |
| `.auth-sessions/` | Cookies and browser storage from OAuth/SSO session capture |
| Filled `BACKLOG_*` in `.mcp.json` | `.mcp.json` is in .gitignore (company AI policy); only `.mcp.json.example` with empty values is committed |

Maintainers (machine with internet), after editing `src/`: `cd agents/mcps/mcp-playwright-browser-check && npm install && npm run build` and commit `dist/` + `vendor/` **in both editions**.

### Run the first browser check

In Claude Code:

```text
Check browser https://example.com and generate test documentation
```

The MCP opens a visible fullscreen browser, performs user-like actions sequentially, and closes each browser after its feature finishes.

After the run, reports are created automatically:

```text
agents/mcps/mcp-playwright-browser-check/browser-check-reports/
└── example.com/
    ├── baseline.json
    └── run 1 - <datetime>/
        ├── summary-en.md
        ├── summary-vi.md
        ├── bug-report-en.md
        ├── bug-report-vi.md
        ├── failed-requests-curl.txt
        ├── browser-test-document.md
        └── evidences/
```

`browser-test-document.md` is the input for generating test cases:

```text
Generate test cases from @<reportDir>/browser-test-document.md
```

### Authentication

Both authentication methods remain available:

- **Username/password:** HTTP Basic/Digest and regular HTML login forms. The agent
  returns `auth_required`, asks for test credentials, and retries the scan.
- **Saved browser session:** Google, Microsoft, and other OAuth/SSO flows. The agent
  opens a visible browser through `capture_browser_session`; finish login manually once,
  then future checks reuse the named session through `check_browser_url`.

Passwords are not written to reports. Saved sessions are stored locally under
`.auth-sessions/`, are ignored by Git, and must never be shared or committed. When a
session expires, capture it again using the same session name.

## Usage

See copy-paste prompts for **every skill**: [`docs/SKILL_CALL_EXAMPLES.md`](docs/SKILL_CALL_EXAMPLES.md).

```
Use qa-agent-router to generate test cases from @requirements.md
```

The agent reads your prompt, routes to `testcase-generator` skill, and returns results.

You can also invoke a skill directly:

```
Follow skills/testcase-generator/SKILL.md for this user story: ...
```

## Typical routing

| User request        | Skill chain |
|--------------------|------------|
| Generate test cases | testcase-generator |
| Review generated test cases | testcase-reviewer |
| Backlog ticket (PROJ-123 / URL) | backlog-qa → then the requested QA skill |
| Explain requirement | requirement-explainer |
| Estimate effort     | scope-analyzer → estimate-planner |
| Full QA pack        | analyzer → scope → plan → testcase → testdata |
| Run testcases + evidence | playwright-runtest-evidences |
| Run testcases on mobile / tablet | playwright-mobile-evidences |

## GitHub workflow

The repository holds two independent editions: `windows/` and `macos/`. Clone once, then use the folder for your OS.

```bash
git clone https://github.com/vietlink-Sanh/skill-mcp-agent.git Agent-AI-test
cd Agent-AI-test/macos
./install.sh
```

Daily sync (pull + reinstall into `~/.claude`):

```bash
./sync.sh
```

When you change a skill, router or doc, apply the same change in **both** `windows/` and `macos/`.
