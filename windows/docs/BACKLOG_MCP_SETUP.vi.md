# Nhúng Backlog (chỉ đọc) vào dự án mới

Hai lệnh. Credential trên Git **để trống**. Bạn tự điền local rồi bật MCP.

```powershell
cd F:\Vietlink\agent\Agent-AI-test\windows

# 1) Skill
.\install.ps1 -Target "F:\duong-dan\du-an-moi"

# 2) MCP Backlog
.\setup-backlog.ps1 -Target "F:\duong-dan\du-an-moi"
```

Sau đó:

1. Điền `BACKLOG_DOMAIN`, `BACKLOG_API_KEY`, `BACKLOG_DEFAULT_PROJECT` trong `.mcp.json` của dự án đó
2. Mở Claude Code trong dự án, đồng ý MCP `backlog-readonly`, kiểm tra bằng `claude mcp list`

Không commit `BACKLOG_API_KEY` thật. Trên Git để env trống.

Chỉ repo agents (skill vào `~/.claude`):

```powershell
.\install.ps1
```

## Mỗi lệnh làm gì

| Lệnh | Việc |
|------|------|
| `install.ps1 -Target` | Toàn bộ skill QA + router vào `~/.claude` và vào dự án (`skills/`, `docs/`, `agents/`) |
| `setup-backlog.ps1 -Target` | `.mcp.json` có `backlog-readonly` (env trống), `.claude/rules/backlog-readonly.md`, `.claude/settings.json` (mọi lệnh Backlog MCP đều hỏi trước) |

## Điền MCP (bạn)

```json
"backlog-readonly": {
  "command": "npx",
  "args": ["-y", "backlog-readonly-mcp"],
  "env": {
    "BACKLOG_DOMAIN": "your-space.backlog.jp",
    "BACKLOG_API_KEY": "your-api-key",
    "BACKLOG_DEFAULT_PROJECT": "YOUR_PROJECT_KEY"
  }
}
```

Thử:

```text
Làm rõ requirement PROJ-123
```

## Bảo mật

- Không commit API key thật
- Không tạo / sửa / comment / đổi status ticket Backlog

## Liên quan

- Script: `install.ps1`, `setup-backlog.ps1`
- Skill: `skills/backlog-qa/SKILL.md`
- Cấu hình MCP: `.mcp.json`
