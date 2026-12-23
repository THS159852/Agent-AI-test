# Test Case Generator — Guide

## What this skill does

Turns requirements into **executable QA test cases**: traceable, grouped, with concrete test data and a quality checklist before delivery.

## When to use

- User story ready for QA
- Regression pack for a feature
- API or UI spec needs validation steps
- Tester agent routes here after reading your prompt

## Output contract

| Deliverable | Format |
|-------------|--------|
| Test cases | Markdown table (see columns below) |
| Coverage | Summary + coverage matrix + techniques applied + gaps |
| Cross-check log | Which AI models cross-checked scope and cases, findings accepted / rejected |
| Gaps | Assumptions / Questions / Risks |

### Standard columns

`ID` · `Module` · `Requirement Ref` · `Title` · `Preconditions` · `Test Data` · `Steps` · `Expected Result` · `Priority` · `Test Type` · `Technique` · `Auto Candidate`

## Title rule (critical)

```
Verify <subject> <expected outcome>
```

All titles start with **Verify**. **Every column — Title, Steps, Expected Result, etc. — must be in English**, even when the source requirement is in Vietnamese. See [examples.md](examples.md).

## Coverage matrix first

Every test case comes from a coverage-matrix row (AC, business rule, field validation, API endpoint + status code,
state transition, role × action, screen element / message). Every in-scope row ends with a test case or a gap reason.

## Test design techniques — chosen per ticket

Chosen per matrix row from what the ticket contains (Technique column + "Techniques applied" summary):
equivalence partitioning, boundary values (only for limits the source defines), decision table / cause–effect,
state transition, pairwise, classification tree, use case / scenario, CRUD matrix, permission matrix, error guessing,
checklist. A technique the context does not support is not applied.

## Multi-model cross-check

1. Scope + matrix: another model extracts them independently from the source only; differences are settled against
   the source (unclear → Questions).
2. Test cases: at least 2 other models review in parallel (out of scope, missing conditions, wrong expected results,
   wrong technique, duplicates, invented rules). Agreed by 2+ models → fixed; one model only → fixed only when the
   source confirms it; disagreement → Questions. Max 2 rounds.
3. The cross-check log lists models, findings and decisions. Single-model environments say so explicitly.

## Priority

| Level | Typical content |
|-------|-----------------|
| P0 | Happy path, security, data loss, auth |
| P1 | Main negatives, validations, boundaries |
| P2 | Secondary flows |
| P3 | Cosmetic / edge nice-to-have |

## FE / BE tickets and the Excel template

- The layer of the ticket picks the rules: **FE** (screens, GA, network) → `references/fe-rules.md`; **BE** (API, batch, DB) → `references/be-rules.md`.
- One case type per round: happycase → edgecase → negativecase; each round is reviewed, exported, reported, then the skill stops until the user says OK.
- Export into `templates/template_testcase.xlsx` (cleaned company template) with `scripts/export-testcases.js`; a template uploaded by the user replaces it (`--template`). `full_testcase_<N>.xlsx` only on request.
- Prompt with placeholders: `references/prompt-template.vi.md`. Company AI policy: `references/ai-policy.md`.

## Export tips

Copy markdown table into:

- **Excel / Google Sheets** — paste and split columns
- **TestRail / Zephyr** — map columns to custom fields
- **Jira Xray** — Title → Summary, Steps → Test Steps

Ask the agent: "Export testcase as CSV" if you need comma-separated output.

## Workflow with other skills

```
requirement-analyzer (if AC messy) → testcase-generator → testcase-reviewer → testdata-generator → automation-script-writer
```

## MCP suggestions

| MCP | Benefit |
|-----|---------|
| Jira / Linear | Pull AC from ticket |
| Confluence / Notion | Full spec |
| Playwright / Browser | Confirm UI labels |
| OpenAPI tools | Parse endpoints |

## Files

| File | Purpose |
|------|---------|
| `SKILL.md` | Full workflow for AI |
| `examples.md` | Login, form, API samples |
| `GUIDE.vi.md` | Vietnamese guide |
| `references/fe-rules.md` · `references/be-rules.md` | FE / BE ticket rules |
| `references/template-format.md` · `templates/template_testcase.xlsx` | Excel template and how it is filled |
| `scripts/export-testcases.js` | Export into the template / merge the full file |
| `references/prompt-template.vi.md` · `references/ai-policy.md` | Prompt with placeholders · company AI policy |
