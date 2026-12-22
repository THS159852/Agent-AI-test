# Browser Document Generator — Guide

Turns one finished `playwright-browser-check` scan into a factual, test-ready document:
`<reportDir>/browser-test-document.md` (English, because it feeds `testcase-generator`).

## When it runs

- Automatically after a successful browser URL scan (`browser-url-check`).
- When a tester asks for a document of the observed screens, workflows, controls, validations and defects.

## What it reads

`scan-report.json`, `all-uris.json`, `new-features.json`, `bug-report.json`, `bug-report-en.md`,
`failed-requests-curl.txt` and the evidence file names of the **latest** run only.

## Rules

- Only what was observed: anything unclear is marked `Assumption`, anything missing `Not observed`.
- No passwords, cookies, tokens or authorization headers in the document.
- Scan status `auth_required` → log in first (`browser-url-check`); status `error` → no document, the blocker is reported.

## Common chain

```
browser-url-check → browser-document-generator → testcase-generator → testcase-reviewer
```

## Related

- Skill: [SKILL.md](SKILL.md)
- MCP: `playwright-browser-check` (`.mcp.json` or plugin `agent-ai-test-macos`)
