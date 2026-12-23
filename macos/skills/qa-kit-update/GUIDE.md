# qa-kit-update — Guide

Cập nhật bộ QA đã kế thừa: kéo bản mới nhất của agent, skill, rule, docs, MCP từ Agent-AI-test vào project đang mở (hoặc mọi project với --all). Không ghi đè file bạn đã sửa, không tự xoá.

- In Claude Code: type `/qa-kit-update` (optionally a project folder or `--all`).
- In a terminal: `node "<skill folder>/scripts/run.mjs" "<project>"` (`--dry-run` to preview).
- Works on Windows and macOS (Node.js >= 18). Nothing is deleted; files you edited are kept.
