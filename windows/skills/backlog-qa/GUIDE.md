# Backlog QA — Guide

## What this skill does

Reads a Nulab Backlog ticket through the **read-only** MCP, then routes to another QA skill (explain, analyze, generate/review test cases). It never writes back to Backlog.

## When to use

- User pastes `PROJ-123` or a Backlog issue URL
- User asks to explain / generate / review from a ticket

## Setup

Fill these in `.mcp.json` (keep them empty in Git):

| Env | Meaning |
|-----|---------|
| `BACKLOG_DOMAIN` | Space host, e.g. `your-space.backlog.jp` |
| `BACKLOG_API_KEY` | Personal API key (never commit) |
| `BACKLOG_DEFAULT_PROJECT` | Default project key (optional) |

Edit `.mcp.json` at the repo root. Restart Claude Code after filling BACKLOG_* (check with `claude mcp list`).

For a **new project:**

```powershell
.\install.ps1 -Target "F:\path\to\new-project"
.\setup-backlog.ps1 -Target "F:\path\to\new-project"
```

If those values are empty, the skill must stop and ask you to fill them.

## Typical chain

```
backlog-qa (read ticket) → requirement-analyzer → testcase-generator → testcase-reviewer
```

## Related

- Skill: [SKILL.md](SKILL.md)
- Router: `agents/qa-agent-router.md`
- MCP: `.mcp.json`
