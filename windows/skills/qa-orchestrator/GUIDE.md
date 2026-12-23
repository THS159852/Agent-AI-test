# QA Orchestrator — Guide

## What it does
One entry point for QA work. You give the input (Backlog ticket, spec, testcase file, URL, Excel, free text) and the
request; it plans the work, runs each task with the right skill in sub-agents (in parallel when possible),
cross-checks and reviews the results, and returns one answer. You never pick a skill.

## How to start
- In any Claude Code session: type `/qa-orchestrator` **at the start** of the prompt, then the request, e.g.
  `/qa-orchestrator create BE test cases for ABC-12 from @spec.md`.
- Or start a whole session as the agent: `claude --agent qa-orchestrator` (Windows and macOS).

`SKILL.md` is generated from `agents/qa-orchestrator.md` by `tools/sync-editions.mjs` — edit the agent file.
