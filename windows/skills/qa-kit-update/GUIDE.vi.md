# qa-kit-update — Hướng dẫn

Cập nhật bộ QA đã kế thừa: kéo bản mới nhất của agent, skill, rule, docs, MCP từ Agent-AI-test vào project đang mở (hoặc mọi project với --all). Không ghi đè file bạn đã sửa, không tự xoá.

- Trong Claude Code: gõ `/qa-kit-update` (có thể kèm thư mục project hoặc `--all`).
- Trong terminal: `node "<thư mục skill>/scripts/run.mjs" "<project>"` (`--dry-run` để xem trước).
- Chạy được trên Windows và macOS (Node.js >= 18). Không tự xoá file; file bạn đã sửa được giữ nguyên.

- **MacBook (chỉ dùng plugin claude.ai, không clone Git):** script tự nhận ra không có repo và chuyển sang chế độ
  plugin. Skill, agent, MCP đã có sẵn từ plugin cho mọi project (không chép); chỉ chép rules (`.claude/rules/`) và
  docs (`docs/`) từ plugin `agent-ai-test-macos` mới nhất. Không dùng `git clone`, `--pull`, `--source` trên Mac.

- **Cập nhật cho MacBook:** trên Windows lưu lại plugin lên claude.ai → trên Mac thoát và mở lại Claude Code (plugin tự
  về bản mới) → gõ `/qa-kit-update` trong project để làm mới rules + docs.
