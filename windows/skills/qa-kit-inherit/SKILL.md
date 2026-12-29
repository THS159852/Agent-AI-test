---
name: qa-kit-inherit
description: "Kế thừa bộ QA vào project đang mở: cài toàn bộ agent, skill, rule, docs và MCP của Agent-AI-test vào .claude/ của project (Windows / macOS). Chạy 1 lần khi bắt đầu project mới."
argument-hint: "[thư mục project — bỏ trống = thư mục hiện tại]"
disable-model-invocation: true
---

# qa-kit-inherit — install the whole QA kit into a project

Copies everything from Agent-AI-test (the edition of this OS: `windows/` or `macos/`) into the project:

| What | Where in the project |
| --- | --- |
| all skills (runtest, mobile, testcase-generator, qa-orchestrator, …) | `.claude/skills/<name>/` |
| agents (qa-agent-router, qa-orchestrator) | `.claude/agents/` |
| rules (QA skills, Backlog read-only) | `.claude/rules/` |
| QA_GLOBAL_RULES and other docs the skills refer to | `docs/` |
| MCP servers (browser check, Backlog read-only) — only the missing ones; `--no-mcp` = never touch it (remembered) | `.mcp.json` (git-ignored) |
| Project overrides (Backlog server name, context skill, read-only files) — created once, never overwritten | `.claude/qa-kit.overrides.md` |
| what was installed + from where (for `/qa-kit-update`) | `.claude/qa-kit.json` |

## MacBook — claude.ai plugins only (no git clone)

The MacBook never clones Agent-AI-test: everything comes from the claude.ai account. With no repo on the machine
the script switches to **plugin mode** by itself (or `--from-plugins`):
- skills, agents (`qa-orchestrator`, `qa-agent-router`) and MCP servers are **not copied** — the plugins
  `playwright-runtest-evidences` and `agent-ai-test-macos` already give them to every project, and newer versions
  arrive when the plugins are saved again on claude.ai (from Windows) and Claude Code is restarted;
- only the project files the plugins cannot provide are copied, from the newest installed `agent-ai-test-macos`
  plugin: rules → `.claude/rules/`, docs (QA_GLOBAL_RULES …) → `docs/`; `.claude/qa-kit.json` says
  `"mode": "plugin"`;
- no plugin found → tell the user to check `/plugin` (both plugins on, same claude.ai account) and restart.
Never suggest `git clone` / `git pull` / `--source` / `--pull` on the MacBook.

## Steps

1. Target = the folder the user gave in `$ARGUMENTS`, else the current working folder. It must not be the Agent-AI-test
   repo itself.
2. Preview first: run
   `node "<this skill folder>/scripts/qa-kit.mjs" inherit "<target>" --dry-run`
   and show the user the short summary (skills / agents / files / .mcp.json). Then run it without `--dry-run`.
   (`<this skill folder>` = the folder of this SKILL.md; the script finds the Agent-AI-test source by itself, or
   pass `--source "<path to Agent-AI-test>"` when it cannot.)
3. Report in the user's language: what was installed, files kept because they already existed with other content
   (never overwritten — `--force` only when the user asks), MCP servers added (keys to fill in `.mcp.json`, never
   print them).
4. Tell the user to open a **new** Claude Code session in that folder, then use `/qa-orchestrator`,
   `claude --agent qa-orchestrator` and the skills as usual. Later changes of Agent-AI-test: `/qa-kit-update`.

Never delete anything in the project. Never write API keys / passwords into any file.
