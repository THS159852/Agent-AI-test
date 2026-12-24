# qa-kit-inherit — Guide

Kế thừa bộ QA vào project đang mở: cài toàn bộ agent, skill, rule, docs và MCP của Agent-AI-test vào .claude/ của project (Windows / macOS). Chạy 1 lần khi bắt đầu project mới.

- In Claude Code: type `/qa-kit-inherit` (optionally a project folder).
- In a terminal: `node "<skill folder>/scripts/qa-kit.mjs inherit" "<project>"` (`--dry-run` to preview).
- Works on Windows and macOS (Node.js >= 18). Nothing is deleted; files you edited are kept.

- **MacBook (claude.ai plugins only, no git clone):** with no repo on the machine the script uses plugin mode: skills,
  agents and MCP come from the plugins for every project (not copied); only rules (`.claude/rules/`) and docs
  (`docs/`) are copied from the newest `agent-ai-test-macos` plugin. No `git clone`, `--pull` or `--source` on the Mac.
