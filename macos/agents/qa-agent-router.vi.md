# QA Agent Router — Hướng dẫn tiếng Việt

## Mô hình đơn giản

```
User nhập yêu cầu → QA Agent Router → Skill phù hợp → Kết quả
```

**Chỉ có 1 Agent.** Không có sub-agent.

| Thành phần | Vai trò |
|------------|---------|
| **Agent**  | Nhận request, đọc prompt/file, chọn đúng skill, trả kết quả |
| **Skill**  | Làm việc thực tế (phân tích, sinh testcase, lập plan, ...) |

## Agent làm gì

0. Nếu dự án có `.claude/qa-kit.overrides.md` thì đọc trước (tên Backlog MCP server, skill ngữ cảnh cần load trước, file chỉ được đọc) — thiết lập trong đó ưu tiên hơn mặc định của kit
1. Đọc yêu cầu user (text, @file, ticket, PDF, Excel, ...)
2. Phân loại intent (testcase? explain? estimate? ...)
3. **Load skill** tương ứng từ `skills/<tên>/SKILL.md`
4. Thực thi theo workflow trong skill
5. Trả kết quả gọn cho user

## Agent KHÔNG làm gì

- Không tự viết testcase khi chưa load skill
- Không delegate sang "sub-agent" khác
- Không trùng việc của skill

## Bảng routing nhanh

| User cần              | Skill |
|----------------------|-------|
| Phân tích requirement | `requirement-analyzer` |
| Học domain            | `domain-learner` |
| Giải thích requirement | `requirement-explainer` |
| **Sinh testcase**     | **`testcase-generator`** |
| **Review testcase đã sinh** | **`testcase-reviewer`** |
| Ticket Backlog (key / URL) | `backlog-qa` (đọc ticket, rồi skill QA) |
| Viết script automation | `automation-script-writer` |
| Lập test plan         | `test-plan-generator` |
| Phân tích scope       | `scope-analyzer` |
| Estimate effort        | `estimate-planner` |
| Exploratory testing    | `exploratory-tester` |
| Test API              | `api-testing` |
| Kiểm tra URL bằng browser | `browser-url-check` |
| Sinh tài liệu test từ browser | `browser-document-generator` |
| Sinh test data        | `testdata-generator` |
| Phân tích rủi ro      | `risk-analyzer` |
| Chiến lược regression | `regression-advisor` |
| **Chạy testcase + lấy evidence (UI, API, DB, AWS)** | **`playwright-runtest-evidences`** |
| **Chạy testcase trên Mobile / Tablet (Android + iOS, dọc + ngang)** | **`playwright-mobile-evidences`** |
| **Nhiều việc cùng lúc — tự lập kế hoạch, chia sub-agent, gộp kết quả** (`/qa-orchestrator` hoặc `claude --agent qa-orchestrator`) | **`qa-orchestrator`** |
| **Kế thừa toàn bộ bộ QA vào project khác** (`/qa-kit-inherit`) | **`qa-kit-inherit`** |
| **Cập nhật project đã kế thừa bộ QA** (`/qa-kit-update`) | **`qa-kit-update`** |
| **Dev đẩy code mới (bạn đã pull) hoặc tài liệu / Backlog thay đổi — testcase nào bị ảnh hưởng; không có repo vẫn chạy** (`/qa-change-tracker`) | **`qa-change-tracker`** |
| **Đồng bộ spec (Box / Drive / SharePoint / wiki / tracker / chat / file Q&A) vào tài liệu QA — trước → sau, testcase bị ảnh hưởng, baseline mới** (`/spec-sync`, chỉ chạy khi bạn gõ lệnh) | **`spec-sync`** |

## Ví dụ prompt

Xem đầy đủ cách gọi từng skill: `docs/SKILL_CALL_EXAMPLES.md`

```
Use qa-agent-router to generate test cases from @user-story-login.md
```

Agent sẽ tự route sang skill `testcase-generator`.

Khi user dán issue key hoặc URL Backlog, agent load `skills/backlog-qa/SKILL.md` trước (MCP chỉ đọc), rồi mới chạy skill QA. Không ghi lên Backlog.

Chuỗi chuẩn khi tester muốn tạo testcase từ website:

```text
browser-url-check → browser-document-generator → testcase-generator → testcase-reviewer
```

## Quy tắc testcase

- Tiếng **Anh**
- Tiêu đề bắt đầu **`Verify`**

## File liên quan

- Agent (EN): `agents/qa-agent-router.md`
- Quy chuẩn: `docs/QA_GLOBAL_RULES.vi.md`
- Giải thích từng skill: `skills/<tên>/GUIDE.vi.md`
