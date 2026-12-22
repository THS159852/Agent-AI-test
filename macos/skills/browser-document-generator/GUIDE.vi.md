# Browser Document Generator — Hướng dẫn

Biến kết quả của **một** lần quét `playwright-browser-check` thành tài liệu mô tả đúng những gì quan sát được, dùng làm
đầu vào viết testcase: `<reportDir>/browser-test-document.md` (tiếng Anh, vì `testcase-generator` đọc file này).

## Khi nào chạy

- Tự động sau khi quét URL thành công (`browser-url-check`).
- Khi tester cần tài liệu về các màn hình, luồng thao tác, control, validation và lỗi đã quan sát.

## Đọc từ đâu

`scan-report.json`, `all-uris.json`, `new-features.json`, `bug-report.json`, `bug-report-en.md`,
`failed-requests-curl.txt` và tên file evidence của lần chạy **mới nhất**.

## Quy tắc

- Chỉ ghi điều đã thấy: chỗ chưa chắc ghi `Assumption`, chỗ không có thông tin ghi `Not observed`.
- Không ghi mật khẩu, cookie, token, header authorization vào tài liệu.
- Quét trả về `auth_required` → đăng nhập trước (`browser-url-check`); trả về `error` → không tạo tài liệu, báo lỗi chặn.

## Chuỗi phổ biến

```
browser-url-check → browser-document-generator → testcase-generator → testcase-reviewer
```

## Liên quan

- Skill: [SKILL.md](SKILL.md)
- MCP: `playwright-browser-check` (`.mcp.json` hoặc plugin `agent-ai-test-macos`)
