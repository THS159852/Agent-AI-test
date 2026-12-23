# qa-kit-inherit — Guide

Kế thừa bộ QA vào project đang mở: cài toàn bộ agent, skill, rule, docs và MCP của Agent-AI-test vào .claude/ của project (Windows / macOS). Chạy 1 lần khi bắt đầu project mới.

- In Claude Code: type `/qa-kit-inherit` (optionally a project folder).
- In a terminal: `node "<skill folder>/scripts/qa-kit.mjs inherit" "<project>"` (`--dry-run` to preview).
- Works on Windows and macOS (Node.js >= 18). Nothing is deleted; files you edited are kept.
