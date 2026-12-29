# qa-kit-update — Hướng dẫn

Cập nhật bộ QA đã kế thừa: kéo bản mới nhất của agent, skill, rule, docs, MCP từ Agent-AI-test vào project đang mở (hoặc mọi project với --all). Không ghi đè file bạn đã sửa, không tự xoá.

- Trong Claude Code: gõ `/qa-kit-update` (có thể kèm thư mục project hoặc `--all`).
- Trong terminal: `node "<thư mục skill>/scripts/run.mjs" "<project>"` (`--dry-run` để xem trước).
- Chạy được trên Windows và macOS (Node.js >= 18). Không tự xoá file; file bạn đã sửa được giữ nguyên.
- `--no-mcp`: không bao giờ đụng vào `.mcp.json` của project; lựa chọn được nhớ trong `.claude/qa-kit.json` (`--mcp` để bật lại). Nếu chỉ còn MCP cần cập nhật, kết quả ghi "nothing to update except MCP; skipped".
- `.claude/qa-kit.overrides.md`: file thiết lập riêng của dự án (tên Backlog MCP server, skill ngữ cảnh cần load trước, file chỉ được đọc…). Kit tạo một lần và không bao giờ ghi đè; router, orchestrator, backlog-qa đọc file này. Sửa ở đây thay vì sửa file của kit.

- **MacBook (chỉ dùng plugin claude.ai, không clone Git):** script tự nhận ra không có repo và chuyển sang chế độ
  plugin. Skill, agent, MCP đã có sẵn từ plugin cho mọi project (không chép); chỉ chép rules (`.claude/rules/`) và
  docs (`docs/`) từ plugin `agent-ai-test-macos` mới nhất. Không dùng `git clone`, `--pull`, `--source` trên Mac.

- **Cập nhật cho MacBook:** trên Windows lưu lại plugin lên claude.ai → trên Mac thoát và mở lại Claude Code (plugin tự
  về bản mới) → gõ `/qa-kit-update` trong project để làm mới rules + docs.

- **Máy khác clone từ GitHub (không dùng chung tài khoản claude.ai), Windows hoặc macOS:** không có plugin, bản mới
  chỉ đến qua GitHub. Gõ `/qa-kit-update --pull`: lệnh tự `git pull` repo Agent-AI-test rồi làm mới rules + docs
  của project (`--all` = mọi project trên máy). Nếu bản mới có thay đổi skill/agent/MCP, chạy lại `install.ps1`
  (Windows) hoặc `install.sh` (macOS) sau khi pull, trừ khi skill được nối bằng junction/symlink tới repo. Mở session
  Claude Code mới để nạp skill mới.
