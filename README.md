# QA Tester Agent System — Agent-AI-test

This repository holds **two independent editions** of the same QA agent pack (router + skills + MCP servers).
Clone once and use the folder for your operating system — nothing to edit after cloning.

| Edition | Folder | Scripts | Start Claude Code in |
|---|---|---|---|
| **Windows** | [`windows/`](windows/README.md) | `install.ps1`, `setup-backlog.ps1`, `verify-install.ps1`, `sync.ps1` (PowerShell) | `Agent-AI-test\windows` |
| **macOS** | [`macos/`](macos/README.md) | `install.sh`, `setup-backlog.sh`, `verify-install.sh`, `sync.sh` (bash/zsh) | `Agent-AI-test/macos` |

```bash
git clone https://github.com/THS159852/Agent-AI-test.git
cd Agent-AI-test/windows   # or: cd Agent-AI-test/macos
```

Each edition is self-contained:

- `.mcp.json` uses **relative paths** — Claude Code starts the MCP servers from the edition folder.
- The Playwright Browser Check MCP is **prebuilt** (`agents/mcps/mcp-playwright-browser-check/dist/` + `vendor/`): no `npm install`, no `npx playwright install`. It uses Playwright's Chromium if present, otherwise the installed Chrome (or Edge on Windows).
- Requirements: Node.js ≥ 18, Google Chrome (or Microsoft Edge on Windows), Claude Code.

Full guides: [`windows/README.vi.md`](windows/README.vi.md) · [`macos/README.vi.md`](macos/README.vi.md) (Tiếng Việt) — [`windows/README.md`](windows/README.md) · [`macos/README.md`](macos/README.md) (English).

> When you change a skill, the router, a doc or the MCP source, apply the same change in **both** editions.
