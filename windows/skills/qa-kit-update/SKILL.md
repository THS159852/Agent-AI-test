---
name: qa-kit-update
description: "Cập nhật bộ QA đã kế thừa: kéo bản mới nhất của agent, skill, rule, docs, MCP từ Agent-AI-test vào project đang mở (hoặc mọi project với --all). Không ghi đè file bạn đã sửa, không tự xoá."
argument-hint: "[thư mục project | --all] [--pull] [--no-mcp | --mcp]"
disable-model-invocation: true
---

# qa-kit-update — bring an inherited project up to date

Use after Agent-AI-test changed (new skill, fixed agent, updated rules). Reads `.claude/qa-kit.json` of the project
(written by `/qa-kit-inherit`) to know the source and what it installed.

MacBook (claude.ai plugins only, no git): first make sure the newest plugins are loaded (saved again on claude.ai →
restart Claude Code), then this command refreshes the rules and docs of the project from the newest
`agent-ai-test-macos` plugin; skills / agents / MCP need nothing (they come from the plugins). See qa-kit-inherit
"MacBook". Never use `--pull` there.

## Steps

1. Target = the folder in `$ARGUMENTS`, else the current working folder; `--all` = every project inherited on this
   machine (list in `~/.qa-kit/projects.json`). `--pull` = `git pull` the Agent-AI-test repo first.
2. Preview: `node "<this skill folder>/scripts/run.mjs" "<target>" --dry-run` (add `--all` / `--pull` when asked) and
   show the summary. Then run it without `--dry-run`.
3. The script:
   - adds new files and updates the files the kit installed and nobody changed;
   - **keeps files you edited in the project** (listed as "kept your version") — overwrite them only if the user asks
     (`--force`);
   - **never deletes**: files the source no longer has are only listed; show the list and ask the user before running
     again with `--prune` (removes only the unchanged ones);
   - adds MCP servers that are missing in `.mcp.json`, never touches existing entries (keys). **`--no-mcp`** = never
     touch `.mcp.json` at all; the choice is remembered in `.claude/qa-kit.json` (`--mcp` turns it back on). When the
     only pending change is MCP, the summary says "nothing to update except MCP; skipped";
   - creates `.claude/qa-kit.overrides.md` once and **never overwrites it**: project settings (Backlog MCP server
     name, context skill to load first, files to read only). Router, orchestrator and backlog-qa read it. Put project
     changes there instead of editing kit files (edited kit files are kept, but stop receiving kit fixes).
4. Report in the user's language (new / updated / kept / no longer in the source) and tell the user to open a **new**
   Claude Code session so the new versions load. Not inherited yet → the script runs inherit instead.
