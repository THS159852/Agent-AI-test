---
name: backlog-qa
description: Reads Nulab Backlog tickets via the project read-only MCP, then routes to QA skills to explain requirements, generate test cases, or review test cases. Use when the user pastes a Backlog issue key or URL, or asks to generate/review test cases or clarify requirements from a ticket.
---

# Backlog QA

Read the ticket first. Then load a QA skill. Never write to Backlog.

Always follow `docs/QA_GLOBAL_RULES.md`.

## When to use

User pastes an issue key (`PROJ-123`), a Backlog URL, or asks to explain / generate / review from a ticket.

## Step 1: Read the ticket (MCP, read-only)

Use the Backlog read-only MCP server `backlog-readonly` (tools such as `get_issue`) — or the server name written under
"Backlog MCP server name" in the project's `.claude/qa-kit.overrides.md` (read it first when it exists; projects may
name their server differently). It comes from one of:

- the project's **`.mcp.json`** at the project root (Claude Code; written by `setup-backlog`) — values in its `backlog-readonly` → `env`;
- the **plugin `agent-ai-test-macos`** (claude.ai account) — values from the environment variables `BACKLOG_DOMAIN`, `BACKLOG_API_KEY`, `BACKLOG_DEFAULT_PROJECT` (shell profile / Windows user variables) or a `.backlog-mcp.env` file in the project.

There is no `.cursor/` folder any more; never read or write `.cursor/mcp.json`.

If the server is missing or fails because `BACKLOG_DOMAIN` / `BACKLOG_API_KEY` are not set, stop and tell the user where to fill them in (the place that matches their setup above). Do not guess credentials, and never ask the user to paste the API key into the chat.

1. Parse `issueIdOrKey` from the key or URL.
2. Call `get_issue`.
3. Call `get_issue_comments` if the description is thin or AC may be in comments.
4. Call `get_issue_attachments` if files are listed; note names you cannot download.
5. Optionally call `get_wiki` / `get_document` when the ticket links wiki or documents.

Treat title, description, AC, custom fields, comments, and attachment names as the **source**. Do not invent business rules.

This workspace is **read-only** for Backlog. Do not create, update, delete, comment, or change status.

## Step 2: Route to a project skill

Read the skill file, then follow it using the ticket as the requirement source.

| User intent | Skill | Path |
|-------------|-------|------|
| Explain / làm rõ requirement | requirement-explainer | `skills/requirement-explainer/SKILL.md` |
| Parse actors, AC, rules | requirement-analyzer | `skills/requirement-analyzer/SKILL.md` |
| Generate test cases | testcase-generator | `skills/testcase-generator/SKILL.md` |
| Review generated test cases | testcase-reviewer | `skills/testcase-reviewer/SKILL.md` |
| Domain / glossary | domain-learner | `skills/domain-learner/SKILL.md` |
| Scope / impact | scope-analyzer | `skills/scope-analyzer/SKILL.md` |
| Estimate | estimate-planner | `skills/estimate-planner/SKILL.md` |
| Test plan | test-plan-generator | `skills/test-plan-generator/SKILL.md` |
| Test data | testdata-generator | `skills/testdata-generator/SKILL.md` |
| Other QA work | qa-agent-router table | `agents/qa-agent-router.md` |

Default: if the user wants test cases, use `testcase-generator`. If the ticket is unclear first, run `requirement-analyzer` then the requested skill.

For a full pack (only when asked):

```
requirement-analyzer → testcase-generator → testcase-reviewer
```

## Step 3: Output

Return the skill result in chat. Do not post it back to Backlog.

Include:

- Ticket key used as source
- Skill(s) used
- Assumptions / questions / risks if AC are missing

## Examples

```text
Làm rõ requirement PROJ-123
```

```text
Generate test cases from https://example.backlog.jp/view/PROJ-45
```

```text
Review test cases vừa generate với ticket PROJ-45
```

## Related skills

- **qa-agent-router** — entry point; loads this skill when a Backlog key/URL is present
- **requirement-analyzer** / **testcase-generator** / **testcase-reviewer** — usual next skills

## Additional resources

- [GUIDE.md](GUIDE.md) · [GUIDE.vi.md](GUIDE.vi.md)
