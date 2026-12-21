# Embed Backlog (read-only) into a new project

Two commands. Credentials stay **empty in Git**. You fill them locally and enable the MCP.

```bash
cd ~/Agent-AI-test/macos

# 1) Skills
./install.sh -Target ~/path/to/new-project

# 2) Backlog MCP
./setup-backlog.sh -Target ~/path/to/new-project
```

Then:

1. Fill `BACKLOG_DOMAIN`, `BACKLOG_API_KEY`, `BACKLOG_DEFAULT_PROJECT` in the new project's `.mcp.json`
2. Start Claude Code in the project, approve MCP `backlog-readonly`, check with `claude mcp list`

Do not commit a real `BACKLOG_API_KEY`. Keep env empty in Git.

This repo only (skills into `~/.claude`):

```bash
./install.sh
```

## What each command installs

| Command | What |
|---------|------|
| `./install.sh -Target` | All QA skills + router into `~/.claude` and into the project (`skills/`, `docs/`, `agents/`) |
| `./setup-backlog.sh -Target` | `.mcp.json` with `backlog-readonly` (empty env), `.claude/rules/backlog-readonly.md`, `.claude/settings.json` (Backlog MCP calls always ask) |

## Fill MCP (you)

```json
"backlog-readonly": {
  "command": "npx",
  "args": ["-y", "backlog-readonly-mcp"],
  "env": {
    "BACKLOG_DOMAIN": "your-space.backlog.jp",
    "BACKLOG_API_KEY": "your-api-key",
    "BACKLOG_DEFAULT_PROJECT": "YOUR_PROJECT_KEY"
  }
}
```

Smoke test:

```text
Làm rõ requirement PROJ-123
```

## Security

- Never commit a real API key
- Do not create, update, comment, or change Backlog status

## Related

- Scripts: `./install.sh`, `./setup-backlog.sh`
- Skill: `skills/backlog-qa/SKILL.md`
- MCP config: `.mcp.json`
