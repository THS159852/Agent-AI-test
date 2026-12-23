# Company AI tool policy — what it means for test case work

Summary of the company "AI Tool Guidelines" (the user's company rules) as they apply to this skill. The customer's own
rules win where they are stricter.

## Data
- Never put into the AI: top-secret information, customers' personal information, other companies' customer
  information, employees' sensitive information.
- Production data only when masked / anonymized. Test data is made up (e.g. `VL Test`), never real people.
- Give the AI only the minimum information needed for the task. Using AI on a customer project needs the customer's
  approval (the user confirms it).
- Data read through connectors / MCP goes to Anthropic: read only what the task needs.

## Output
- AI output is a draft: the user reviews it before it is submitted. Never present generated test cases as reviewed by
  a person; always report Assumptions / Questions / Risks and the cross-check result so the user can review.
- Check licenses of open-source code before using it.

## Tools and permissions
- Company account and company device only.
- Least privilege. Recommended settings: deny `Read(**/secrets/**)`; ask for `Read(**/.env)`, `Bash(curl *)`,
  `Bash(wget *)`, `Bash(git push *)`.
- No bypassPermissions mode (`--dangerously-skip-permissions`); use auto mode or normal mode.
- Only approved MCP servers, plugins and connectors.
- Skills: no inline shell execution (the `!` + backtick command syntax), security review of external skills, trusted
  sources only.
- No plaintext credentials in settings or committed files (`.mcp.json`, `.claude/settings.json` are not committed —
  use `.example` files and environment variables).
- Hooks: no harmful commands, no secrets.

## Incident
If confidential data may have been sent or leaked: stop, keep a record of what happened, and report to the ISO team
the same day.
