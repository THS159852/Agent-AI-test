# qa-kit-update — Guide

Cập nhật bộ QA đã kế thừa: kéo bản mới nhất của agent, skill, rule, docs, MCP từ Agent-AI-test vào project đang mở (hoặc mọi project với --all). Không ghi đè file bạn đã sửa, không tự xoá.

- In Claude Code: type `/qa-kit-update` (optionally a project folder or `--all`).
- In a terminal: `node "<skill folder>/scripts/run.mjs" "<project>"` (`--dry-run` to preview).
- Works on Windows and macOS (Node.js >= 18). Nothing is deleted; files you edited are kept.
- `--no-mcp`: never touch the project's `.mcp.json`; remembered in `.claude/qa-kit.json` (`--mcp` turns it back on). When only MCP is pending the summary says "nothing to update except MCP; skipped".
- `.claude/qa-kit.overrides.md`: project settings (Backlog MCP server name, context skill to load first, files to read only…). Created once, never overwritten; router, orchestrator and backlog-qa read it. Edit it instead of kit files.

- **MacBook (claude.ai plugins only, no git clone):** with no repo on the machine the script uses plugin mode: skills,
  agents and MCP come from the plugins for every project (not copied); only rules (`.claude/rules/`) and docs
  (`docs/`) are copied from the newest `agent-ai-test-macos` plugin. No `git clone`, `--pull` or `--source` on the Mac.

- **Other machines that clone from GitHub (not on the same claude.ai account), Windows or macOS:** no plugins; new
  versions come only through GitHub. Type `/qa-kit-update --pull`: it runs `git pull` on the Agent-AI-test repo, then
  refreshes the project's rules + docs (`--all` = every project on the machine). If skills/agents/MCP changed, run
  `install.ps1` (Windows) or `install.sh` (macOS) again after the pull, unless the skills are junctions/symlinks to
  the repo. Open a new Claude Code session so the new skills load.
