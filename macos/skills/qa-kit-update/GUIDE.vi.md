# qa-kit-update — Hướng dẫn

Cập nhật bộ QA đã kế thừa: kéo bản mới nhất của agent, skill, rule, docs, MCP từ Agent-AI-test vào project đang mở (hoặc mọi project với --all). Không ghi đè file bạn đã sửa, không tự xoá.

- Trong Claude Code: gõ `/qa-kit-update` (có thể kèm thư mục project hoặc `--all`).
- Trong terminal: `node "<thư mục skill>/scripts/run.mjs" "<project>"` (`--dry-run` để xem trước).
- Chạy được trên Windows và macOS (Node.js >= 18). Không tự xoá file; file bạn đã sửa được giữ nguyên.
