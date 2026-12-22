# Backlog QA — Hướng dẫn

## Skill này làm gì

Đọc ticket Nulab Backlog qua MCP **chỉ đọc**, rồi chuyển sang skill QA khác (giải thích, phân tích, sinh/review testcase). **Không** ghi ngược lên Backlog.

## Khi nào dùng

- User dán `PROJ-123` hoặc URL ticket Backlog
- User nhờ giải thích / sinh / review từ ticket

## Cấu hình

MCP server `backlog-readonly` cần các giá trị dưới đây. Điền ở đâu:

- **Dùng repo / cài vào project (Claude Code):** file `.mcp.json` ở gốc project, khối `backlog-readonly` → `env` (trên Git để trống).
- **Dùng plugin `agent-ai-test-macos` (account Claude):** biến môi trường (`~/.zshrc` trên Mac, `setx` trên Windows) hoặc file `.backlog-mcp.env` trong project.

Không còn dùng folder `.cursor/` nữa.

| Env | Ý nghĩa |
|-----|---------|
| `BACKLOG_DOMAIN` | Host space, ví dụ `your-space.backlog.jp` |
| `BACKLOG_API_KEY` | API key cá nhân (không commit) |
| `BACKLOG_DEFAULT_PROJECT` | Project key mặc định (tuỳ chọn) |

Sửa `.mcp.json` ở gốc project (hoặc đặt biến môi trường nếu dùng plugin). Mở lại Claude Code sau khi điền BACKLOG_* (kiểm tra bằng `claude mcp list`).

Nhúng vào **dự án mới:**

```powershell
.\install.ps1 -Target "F:\duong-dan\du-an-moi"
.\setup-backlog.ps1 -Target "F:\duong-dan\du-an-moi"
```

Nếu các giá trị còn trống, skill phải dừng và nhờ bạn điền.

## Chuỗi phổ biến

```
backlog-qa (đọc ticket) → requirement-analyzer → testcase-generator → testcase-reviewer
```

## Liên quan

- Skill: [SKILL.md](SKILL.md)
- Router: `agents/qa-agent-router.md`
- MCP: `.mcp.json` (project) hoặc plugin `agent-ai-test-macos`
