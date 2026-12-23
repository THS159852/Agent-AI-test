# qa-kit-inherit — Hướng dẫn

Kế thừa bộ QA vào project đang mở: cài toàn bộ agent, skill, rule, docs và MCP của Agent-AI-test vào .claude/ của project (Windows / macOS). Chạy 1 lần khi bắt đầu project mới.

- Trong Claude Code: gõ `/qa-kit-inherit` (có thể kèm thư mục project).
- Trong terminal: `node "<thư mục skill>/scripts/qa-kit.mjs inherit" "<project>"` (`--dry-run` để xem trước).
- Chạy được trên Windows và macOS (Node.js >= 18). Không tự xoá file; file bạn đã sửa được giữ nguyên.
