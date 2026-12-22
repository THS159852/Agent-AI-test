# Hệ thống QA Tester Agent

**1 Agent** nhận yêu cầu và đẩy sang **Skill** phù hợp. Không dùng sub-agent.

## Kiến trúc

```
User nhập yêu cầu → qa-agent-router (Agent) → skills/<tên>/SKILL.md → Kết quả
```

| Lớp     | Làm gì                           | Ở đâu |
|---------|----------------------------------|------|
| **Agent** | Nhận request, phân loại, chọn skill (router — chỉ trong `agents/`) | `agents/qa-agent-router.md` |
| **Skill** | Xử lý chuyên môn (testcase, plan, ...) | `skills/<tên>/SKILL.md` |
| **Guide** | Tài liệu cho người (EN + VI)     | `skills/<tên>/GUIDE.vi.md` |

## Cấu trúc thư mục

```
macos/                      ← bản macOS, mở Claude Code tại đây
├── README.md / README.vi.md
├── .mcp.json                   ← cấu hình MCP, đường dẫn tương đối — clone về dùng ngay
├── install.sh  setup-backlog.sh  verify-install.sh  sync.sh
├── docs/
│   ├── QA_GLOBAL_RULES.md (+ .vi.md)
│   ├── BACKLOG_MCP_SETUP.md (+ .vi.md)
│   └── SKILL_CALL_EXAMPLES.md
├── agents/
│   ├── qa-agent-router.md (+ .vi.md)
│   └── mcps/mcp-playwright-browser-check/
│       ├── dist/server.mjs         ← server đã đóng gói (không cần npm install)
│       ├── vendor/playwright-core/
│       ├── src/  build.mjs         ← mã nguồn + script build cho người bảo trì
│       └── browser-check-reports/  ← tự sinh, Git bỏ qua
├── config/                     ← rule nguồn, được cài thành .claude/rules/*.md
└── skills/<skill-name>/SKILL.md (+ GUIDE)
```

## Tại sao không cần sub-agent?

| Sub-agent (cũ)                     | Skill (đúng mô hình) |
|------------------------------------|----------------------|
| Mỗi việc 1 agent riêng → trùng lặp | 1 agent điều phối, skill làm việc |
| Tool phải chọn agent nào           | Agent đọc prompt → load skill |
| Agent + Skill trùng nội dung       | Agent mỏng, skill đầy đủ workflow |

**Agent = người nhận và route. Skill = người xử lý.**

## Danh sách Skill

| Skill                  | Mục đích |
|------------------------|----------|
| requirement-analyzer   | Phân tích requirement |
| domain-learner         | Học domain nghiệp vụ |
| requirement-explainer  | Giải thích requirement |
| **testcase-generator** | **Sinh testcase (Verify, tiếng Anh)** |
| **testcase-reviewer** | **Review testcase đã sinh (mismatch / theo màn hình)** |
| **backlog-qa**         | **Đọc ticket Backlog (MCP chỉ đọc), rồi route sang skill QA** |
| automation-script-writer | Viết script automation |
| test-plan-generator    | Lập test plan |
| scope-analyzer         | Phân tích scope |
| estimate-planner       | Estimate effort |
| exploratory-tester     | Exploratory testing |
| risk-analyzer          | Phân tích rủi ro |
| testdata-generator     | Sinh test data |
| api-testing            | Test API |
| browser-url-check      | Khám phá và kiểm tra URL bằng Playwright MCP |
| browser-document-generator | Chuyển kết quả browser thành tài liệu sẵn sàng sinh testcase |
| regression-advisor     | Chiến lược regression |
| **playwright-runtest-evidences** | **Chạy testcase (Excel, CSV, Markdown, JSON, Word, HTML, Backlog) và lấy evidence: UI, API (payload + response), DB (MySQL/PostgreSQL), AWS CLI, email, đa ngôn ngữ; tự soạn bug Backlog cho case FAIL** — hướng dẫn: `skills/playwright-runtest-evidences/guide.md` |
| **playwright-mobile-evidences** | **Chạy testcase trên Mobile / Tablet: Android + iOS, xoay dọc + ngang** — hướng dẫn: `skills/playwright-mobile-evidences/guide.md` |

## Cài đặt

Mọi thứ cần thiết đã có sẵn trong folder này: **không cần `npm install`, không cần `npx playwright install`, không phải sửa đường dẫn**.
Cần có: **Node.js ≥ 18**, **Google Chrome (`/Applications/Google Chrome.app`)**, Claude Code, Terminal của macOS (bash/zsh).

```bash
cd ~/Agent-AI-test/macos
chmod +x *.sh   # một lần, nếu script chưa có quyền chạy

# 1) Copy toàn bộ skill QA vào dự án (.claude/skills) và vào ~/.claude/skills
./install.sh -Target ~/duong-dan/du-an-moi

# 2) Nhúng MCP Backlog (env trống) vào dự án
./setup-backlog.sh -Target ~/duong-dan/du-an-moi

# 3) Check 2 lệnh trên đã ghi file đúng chưa
./verify-install.sh -Target ~/duong-dan/du-an-moi
```

Sau đó tự điền `BACKLOG_DOMAIN`, `BACKLOG_API_KEY`, `BACKLOG_DEFAULT_PROJECT` trong `.mcp.json` của dự án đó, mở Claude Code trong dự án và đồng ý (approve) MCP `backlog-readonly` (kiểm tra bằng `claude mcp list`).

Chỉ repo này (skill vào `~/.claude`):

```bash
./install.sh
```

Checklist: [`docs/BACKLOG_MCP_SETUP.vi.md`](docs/BACKLOG_MCP_SETUP.vi.md)

## Playwright Browser Check MCP

`.mcp.json` trong folder này đã khởi động MCP bằng **đường dẫn tương đối** (`node agents/mcps/mcp-playwright-browser-check/dist/server.mjs`), nên clone về đâu cũng chạy được.

1. Mở Claude Code **tại folder này** (`macos/`): `claude`
2. Đồng ý (approve) các MCP server của project khi được hỏi
3. Kiểm tra: `claude mcp list` → `playwright-browser-check` ✓ Connected (`backlog-readonly` lỗi cho tới khi điền BACKLOG_*)

Trình duyệt: Chromium của Playwright nếu máy đã từng tải, nếu không thì dùng Google Chrome (`/Applications/Google Chrome.app`) đã cài.
Video evidence: `.mp4` khi có ffmpeg, nếu không thì giữ `.webm` gốc (hoặc không có video khi thiếu ffmpeg của Playwright) — việc kiểm tra vẫn chạy bình thường.

| Đường dẫn local | Lý do Git bỏ qua |
|------|-------------------|
| `browser-check-reports/` | Report, ảnh, video local |
| `.auth-sessions/` | Cookie và storage của phiên OAuth/SSO |
| `BACKLOG_*` đã điền trong `.mcp.json` | Không commit API key thật — giá trị trên Git luôn để trống |

Người bảo trì (máy có internet), sau khi sửa `src/`: `cd agents/mcps/mcp-playwright-browser-check && npm install && npm run build` rồi commit `dist/` + `vendor/` **ở cả 2 bản**.

### Chạy browser check đầu tiên

Trong Claude Code:

```text
Check browser https://example.com and generate test documentation
```

MCP sẽ mở trình duyệt fullscreen, thực hiện tuần tự các thao tác giống người dùng và đóng từng browser sau khi kiểm tra xong chức năng.

Sau lần chạy, report tự động được tạo:

```text
agents/mcps/mcp-playwright-browser-check/browser-check-reports/
└── example.com/
    ├── baseline.json
    └── run 1 - <datetime>/
        ├── summary-en.md
        ├── summary-vi.md
        ├── bug-report-en.md
        ├── bug-report-vi.md
        ├── failed-requests-curl.txt
        ├── browser-test-document.md
        └── evidences/
```

Dùng `browser-test-document.md` để sinh testcase:

```text
Generate test cases from @<reportDir>/browser-test-document.md
```

### Xử lý authentication

Hệ thống giữ đồng thời hai phương thức:

- **Username/password:** dùng cho HTTP Basic/Digest và form login HTML thông thường.
  Agent trả `auth_required`, hỏi tài khoản test rồi gọi lại browser check.
- **Session đã đăng nhập:** dùng cho Google, Microsoft và OAuth/SSO. Agent mở browser
  hiển thị bằng `capture_browser_session`; người dùng đăng nhập thủ công một lần, sau đó
  các lần test dùng lại session theo tên qua `check_browser_url`.

Password không được ghi vào report. Session được lưu local trong `.auth-sessions/`, đã
được Git bỏ qua và không được chia sẻ hoặc commit. Khi session hết hạn, capture lại với
cùng tên session.

## Cách dùng

Xem prompt copy-paste cho **từng skill**: [`docs/SKILL_CALL_EXAMPLES.md`](docs/SKILL_CALL_EXAMPLES.md).

```
Use qa-agent-router to generate test cases from @requirements.md
```

Agent tự route sang skill `testcase-generator`.

Gọi trực tiếp một skill:

```
Follow skills/testcase-generator/SKILL.md for this user story: ...
```
## Luồng routing

| Yêu cầu          | Skill |
|------------------|-------|
| Sinh testcase    | testcase-generator |
| Review testcase đã sinh | testcase-reviewer |
| Giải thích requirement | requirement-explainer |
| Estimate         | scope-analyzer → estimate-planner |
| Gói QA đầy đủ    | analyzer → scope → plan → testcase → testdata |

## Quản lý bằng GitHub

Repo có 2 bản độc lập: `windows/` và `macos/`. Clone một lần, dùng folder đúng hệ điều hành.

```bash
git clone https://github.com/vietlink-Sanh/skill-mcp-agent.git Agent-AI-test
cd Agent-AI-test/macos
./install.sh
```

Cập nhật hàng ngày (pull + cài lại vào `~/.claude`):

```bash
./sync.sh
```

Khi sửa skill, router hoặc tài liệu, sửa **cả 2 bản** `windows/` và `macos/`.
