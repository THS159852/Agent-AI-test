# QA Tester Agent System — Agent-AI-test

This repository holds **two independent editions** of the same QA agent pack (router + skills + MCP servers).
Clone once and use the folder for your operating system — nothing to edit after cloning.

| Edition | Folder | Scripts | Start Claude Code in |
|---|---|---|---|
| **Windows** | [`windows/`](windows/README.md) | `install.ps1`, `setup-backlog.ps1`, `verify-install.ps1`, `sync.ps1` (PowerShell) | `Agent-AI-test\windows` |
| **macOS** | [`macos/`](macos/README.md) | `install.sh`, `setup-backlog.sh`, `verify-install.sh`, `sync.sh` (bash/zsh) | `Agent-AI-test/macos` |

```bash
git clone https://github.com/vietlink-Sanh/skill-mcp-agent.git Agent-AI-test
cd Agent-AI-test/windows   # or: cd Agent-AI-test/macos
```

Each edition is self-contained:

- `.mcp.json.example` uses **relative paths** — the install script copies it to `.mcp.json` (local, git-ignored per the company AI policy); Claude Code starts the MCP servers from the edition folder.
- The Playwright Browser Check MCP is **prebuilt** (`agents/mcps/mcp-playwright-browser-check/dist/` + `vendor/`): no `npm install`, no `npx playwright install`. It uses Playwright's Chromium if present, otherwise the installed Chrome (or Edge on Windows).
- Requirements: Node.js ≥ 18, Google Chrome (or Microsoft Edge on Windows), Claude Code.

Full guides: [`windows/README.vi.md`](windows/README.vi.md) · [`macos/README.vi.md`](macos/README.vi.md) (Tiếng Việt) — [`windows/README.md`](windows/README.md) · [`macos/README.md`](macos/README.md) (English).

## Playwright test execution skills

- **playwright-runtest-evidences** — runs testcases (Excel, CSV, Markdown, JSON, Word, HTML, Backlog) on PC Chrome / Edge:
  UI, API, DB, AWS, email and language checks, evidence (screenshots, video, API / DB / AWS images), OK / NG / BLOCKED /
  CNT / Q&A / Retest statuses, Backlog-ready bug reports, retest of NG cases, comparison with the previous run, HTML /
  Excel reports.
- **playwright-mobile-evidences** — the same on Android / iOS phones and tablets, portrait and landscape (emulated).

What each skill can do, in detail: [windows/README.md](windows/README.md#playwright-test-execution-skills) ·
[windows/README.vi.md](windows/README.vi.md#skill-chạy-test-bằng-playwright) (Tiếng Việt).

## Maintaining the pack

Everything lives in this repo — including `playwright-runtest-evidences` — so there is one place to edit and one history.

1. Edit in `windows/`. GUIDE files and the install scripts (`.ps1` / `.sh`) differ per OS on purpose: edit both editions.
2. `node tools/sync-editions.mjs` — copies `skills/playwright-runtest-evidences` and the browser-check MCP to `macos/`,
   then checks that SKILL.md files, the router, docs and `.mcp.json.example` match (`--check` only checks).
3. Commit and push.
4. For machines on the same claude.ai account (plugins; output in `../Agent-AI-test-plugins/`, outside the repo because
   SavePlugin skips git-ignored files). Machines that clone the repo instead update with `/qa-kit-update --pull`
   (see "Other machines that clone from GitHub" in the edition README):
   - `node windows/skills/playwright-runtest-evidences/scripts/build-plugin.js`
   - `node macos/plugin/build-plugin.mjs` (router + MCP servers)
   - `node tools/build-skill-plugin.mjs <skill-name> --version x.y.z` (any other QA skill)

The install scripts skip a destination that is a link (junction/symlink) back to this repo, so projects can link to
`windows/skills/<skill>` and always use the current version.
