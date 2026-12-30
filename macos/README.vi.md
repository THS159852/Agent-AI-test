# Hệ thống QA Tester Agent

> **MacBook: chỉ dùng bản kế thừa từ claude.ai, không clone Git.** Skill, agent và MCP đến từ 2 plugin
> `playwright-runtest-evidences` và `agent-ai-test-macos` trên tài khoản claude.ai (bật bằng `/plugin`). Có bản mới:
> lưu lại plugin từ Windows → mở lại Claude Code trên Mac. Rules + docs cho project: `/playwright-runtest-evidences:qa-kit-inherit` (1 lần),
> `/playwright-runtest-evidences:qa-kit-update` (khi có bản mới). Agent: `/playwright-runtest-evidences:qa-orchestrator`.
> Các file install.sh / sync.sh trong folder này chỉ dành cho máy có repo (không dùng trên MacBook).
> Mac khác clone từ GitHub, không dùng chung tài khoản claude.ai: xem mục "Máy khác clone từ GitHub" trong phần Cài đặt.

**1 Agent** nhận yêu cầu và đẩy sang **Skill** phù hợp. Không dùng sub-agent.

## Kiến trúc

```
User nhập yêu cầu → qa-agent-router (Agent) → skills/<tên>/SKILL.md → Kết quả
```

| Lớp     | Làm gì                           | Ở đâu |
|---------|----------------------------------|------|
| **Agent** | Nhận request, phân loại, chọn skill (router — chỉ trong `agents/`) | `agents/qa-agent-router.md` |
| **Orchestrator** | Agent chạy ở session chính: tự lập kế hoạch, chia task cho các sub-agent + skill (song song khi được), check chéo, gộp 1 kết quả — mở bằng `claude --agent qa-orchestrator` | `agents/qa-orchestrator.md` |
| **QA kit** | `/qa-kit-inherit`: kế thừa toàn bộ agent, skill, rule, docs, MCP của repo này vào project khác (Windows / macOS). `/qa-kit-update`: cập nhật project đó khi repo đổi (giữ file bạn sửa, không tự xoá) | `skills/qa-kit-inherit`, `skills/qa-kit-update` |
| **Theo dõi thay đổi** | `/qa-change-tracker`: sau khi bạn tự pull repo sản phẩm, liệt kê từng commit của dev (phạm vi FE / BE, label, rê chuột xem code) cùng testcase bị ảnh hưởng, theo phase — artifact claude.ai (dùng chung account) hoặc web local. Chỉ đọc repo local | `skills/qa-change-tracker` |
| **Đồng bộ spec** | `/spec-sync`: so sánh các nguồn spec của dự án (Box / Google Drive / SharePoint, wiki, tracker, tín hiệu từ kênh chat, file Q&A, tài liệu trong git) với lần sync trước, chỉ tải phần thay đổi, trước → sau từng thay đổi, chỉ sửa đúng mục bị ảnh hưởng trong tài liệu QA, quét file Q&A, liệt kê testcase / script bị ảnh hưởng (hỏi trước khi sửa), lưu baseline mới. Giá trị của dự án nằm trong `.claude/spec-sync.json` | `skills/spec-sync` |
| **Skill** | Xử lý chuyên môn (testcase, plan, ...) | `skills/<tên>/SKILL.md` |
| **Guide** | Tài liệu cho người (EN + VI)     | `skills/<tên>/GUIDE.vi.md` |

## Cấu trúc thư mục

```
macos/                      ← bản macOS, mở Claude Code tại đây
├── README.md / README.vi.md
├── .mcp.json.example           ← cấu hình MCP (đường dẫn tương đối); script install tạo .mcp.json local từ file này (.mcp.json không bao giờ được commit)
├── install.sh  setup-backlog.sh  verify-install.sh  sync.sh
├── docs/
│   ├── QA_GLOBAL_RULES.md (+ .vi.md)
│   ├── BACKLOG_MCP_SETUP.md (+ .vi.md)
│   └── SKILL_CALL_EXAMPLES.md
├── agents/
│   ├── qa-agent-router.md (+ .vi.md)
│   ├── qa-orchestrator.md        ← claude --agent qa-orchestrator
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

## Skill chạy test bằng Playwright

Hai skill chạy testcase trên browser thật và lấy evidence giúp bạn. Bạn đưa file testcase và URL; skill phân tích, chạy,
kiểm tra từng expected result, chụp evidence, viết report và bug report.

### playwright-runtest-evidences — chạy testcase trên PC (Chrome / Edge)

| Hạng mục | Làm được gì |
|---|---|
| **File testcase** | Excel (.xlsx / .ods), CSV, Markdown / .txt, JSON, Word (.docx), HTML, Backlog Documents / Wiki — tự nhận định dạng. File gốc không bao giờ bị sửa |
| **Trước khi chạy** | Phân tích testcase với requirement / source code: step chưa rõ, thiếu data, rủi ro — báo trước |
| **Case nào được chạy** | Cột Status: trống / Open / In progress → chạy; Blocked, CNT, Q&A, bug chờ retest → không chạy, lý do ghi vào cột Notes. Phạm vi: happy case (mặc định) hoặc full regression (thêm case error message) |
| **Kiểm tra UI** | Click, nhập form (đủ các block, mọi select / date), check đủ button, message, hình ảnh, layout; step thiếu thì tự suy ra từ màn hình (ghi "Inferred") |
| **Test data** | Data giả tiếng Anh ("VL Test …"), file data cho API / AWS theo từng case, `.env`, `curl.txt` |
| **Upload file** | Ma trận định dạng (jpg, png, gif, pdf, docx…) với file mẫu tự tạo, hợp lệ và không hợp lệ |
| **API** | Request payload + response (status, body, schema), cả request bắt được từ UI |
| **Database** | MySQL / PostgreSQL, chỉ đọc: query sau khi tạo / sửa / xoá, `queries.txt` theo từng case |
| **AWS** | AWS CLI bằng assumed role, chỉ đọc (S3, SQS, Lambda, CloudWatch log…), evidence đủ luồng |
| **CMS → Frontend** | Data tạo ở CMS được kiểm tra trên website / app — chỉ khi testcase yêu cầu |
| **Email** | Mail nhận qua Mailpit / MailHog: người nhận, tiêu đề, nội dung, ảnh hiển thị mail |
| **Ngôn ngữ** | JA / EN / VI: key chưa dịch, chữ chưa dịch, lỗi font, chữ bị cắt |
| **Đăng nhập** | Form login, OAuth / SSO, HTTP Basic Auth (bạn tự nhập vào form nhỏ; không có thì nhấn Enter 2 lần) |
| **Thông tin bí mật** | Password, token, key trên màn hình được che trong ảnh và video |
| **Evidence** | Ảnh từng step có highlight, ảnh evidence API / DB / AWS / email, 1 video mỗi case, `evidence-report.md` |
| **Status** | **OK**, **NG** (có bug), **BLOCKED**, **CNT** (không test), **Q&A** (chờ PM / khách hàng), **Retest** (bug chờ fix) — theo case và theo step |
| **Bug report** | Mỗi case NG có `bug/case_XX_ID/bug_1/`: nội dung tiếng Anh copy dán lên Backlog (title `[BUG][Chức năng][Platform] …`, lỗi ở đâu: UI / API / DB / AWS / Email, các step có đánh dấu step lỗi, expected result sau khi fix, checklist retest) + evidence. Retest vẫn lỗi → `bug_2_retest/` … là comment ngắn cho ticket cũ |
| **Retest / chạy tiếp** | Chỉ retest case NG; chạy tiếp lần chạy bị dừng giữa chừng trong cùng folder |
| **So sánh** | Với lần chạy trước: NG mới, đã fix, vẫn NG, màn hình thay đổi (visual diff) |
| **Report** | `index.html` (lọc, ảnh nhỏ, video), `summary.md`, `results.json`, `evidence.xlsx` (mỗi case 1 sheet có ảnh), file kết quả testcase cùng định dạng với file đầu vào, gợi ý cập nhật testcase |

### playwright-mobile-evidences — chạy testcase trên Mobile và Tablet

| Hạng mục | Làm được gì |
|---|---|
| **Thiết bị** | Android phone (Pixel 7), iPhone 15, Android tablet (Galaxy Tab S9), iPad Pro 11 — hoặc máy bạn chỉ định (iPhone 15 Pro Max, Galaxy S24…) |
| **Hướng màn hình** | Xoay dọc và xoay ngang (hoặc chỉ một hướng) |
| **Mỗi thiết bị** | Kích thước màn hình, pixel ratio, cảm ứng, user agent mobile riêng; video và folder evidence riêng |
| **Còn lại** | Giống playwright-runtest-evidences: định dạng testcase, kiểm tra UI / API / DB / AWS / email, status, report |
| **Bug report** | Ghi rõ thiết bị bị lỗi kèm OS version, ví dụ `[BUG][Navigation][Android/ iOS] …`, có ảnh từng thiết bị |
| **Giới hạn** | Giả lập thiết bị trên Chrome / Edge: không phải Safari thật, không đo hiệu năng máy thật, không có bàn phím ảo hay hộp thoại của OS. App native chưa hỗ trợ (ghi BLOCKED) |

### Cách yêu cầu

```text
Chạy testcase trong Testcases/testcase_1897.xlsx trên https://dev.example.com và lấy evidence
Chạy full regression cho testcase_1897.xlsx
Retest các case NG
TC_007 CNT vì không có máy iOS 16, TC_008 Q&A đang hỏi PM giới hạn ký tự
Chạy testcase_1897.xlsx trên mobile và tablet, xoay dọc và ngang
Chỉ test trên iPhone, xoay ngang
```

Kết quả: folder `result_runtest_ddmm_hhmm/` (và `bug/` khi có bug) **nằm cạnh file testcase**.
Chi tiết: `skills/playwright-runtest-evidences/guide.md` và `skills/playwright-mobile-evidences/guide.md`.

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

### Máy khác clone từ GitHub (không dùng chung tài khoản claude.ai)

Máy không đăng nhập chung tài khoản claude.ai thì không nhận được plugin. Bản cập nhật chỉ đến qua GitHub. Claude Code đăng nhập bằng tài khoản nào cũng được. (MacBook dùng chung tài khoản thì xem ghi chú đầu trang: chỉ dùng plugin, không clone.)

**Cài lần đầu**
1. Có quyền đọc repo `vietlink-Sanh/skill-mcp-agent`, rồi clone về (ví dụ `~/Agent-AI-test`).
2. Chạy 3 lệnh ở trên (`install.sh`, `setup-backlog.sh`, `verify-install.sh`) trong folder `macos`.
3. Backlog là tùy chọn: chỉ dự án nào dùng Backlog mới cần nhập key (nhiều dự án dùng chung thì cấu hình dạng object). Dự án không dùng Backlog thì bỏ qua, `.mcp.json` không ảnh hưởng gì.
4. Mở project trong Claude Code, gõ `/qa-kit-inherit` để đưa rules và docs vào project.

**Khi có bản mới**

| Thay đổi | Làm gì |
|---|---|
| Rules và docs của project | Trong project gõ `/qa-kit-update --pull`. Lệnh tự `git pull` repo rồi làm mới project. Thêm `--all` để làm mới mọi project đã cài trên máy. |
| Skill, agent, MCP | `git pull` (hoặc `/qa-kit-update --pull`), rồi chạy lại `./install.sh` (và `./install.sh -Target <project>` nếu đã cài vào project). Không cần chạy lại nếu skill được nối bằng symlink tới repo. |

Sau khi cập nhật, mở session Claude Code mới để nạp skill mới. Lệnh có tên ngắn: `/qa-kit-inherit`, `/qa-kit-update`, `/qa-orchestrator`.

## Playwright Browser Check MCP

`.mcp.json` trong folder này (script install tạo từ `.mcp.json.example`) khởi động MCP bằng **đường dẫn tương đối** (`node agents/mcps/mcp-playwright-browser-check/dist/server.mjs`), nên clone về đâu cũng chạy được.

1. Mở Claude Code **tại folder này** (`macos/`): `claude`
2. Đồng ý (approve) các MCP server của project khi được hỏi
3. Kiểm tra: `claude mcp list` → `playwright-browser-check` ✓ Connected (`backlog-readonly` lỗi cho tới khi điền BACKLOG_*)

Trình duyệt: Chromium của Playwright nếu máy đã từng tải, nếu không thì dùng Google Chrome (`/Applications/Google Chrome.app`) đã cài.
Video evidence: `.mp4` khi có ffmpeg, nếu không thì giữ `.webm` gốc (hoặc không có video khi thiếu ffmpeg của Playwright) — việc kiểm tra vẫn chạy bình thường.

| Đường dẫn local | Lý do Git bỏ qua |
|------|-------------------|
| `browser-check-reports/` | Report, ảnh, video local |
| `.auth-sessions/` | Cookie và storage của phiên OAuth/SSO |
| `BACKLOG_*` đã điền trong `.mcp.json` | `.mcp.json` nằm trong .gitignore (quy chuẩn AI công ty); trên Git chỉ có `.mcp.json.example` với giá trị trống |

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
