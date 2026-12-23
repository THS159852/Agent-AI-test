# QA Orchestrator — Hướng dẫn

## Làm gì
Điểm vào duy nhất cho việc QA. Bạn đưa input (ticket Backlog, spec, file testcase, URL, Excel, text) và yêu cầu;
skill tự lập kế hoạch, chia task cho sub-agent + skill phù hợp (song song khi được), check chéo, review và trả về
một kết quả. Bạn không cần chọn skill.

## Cách dùng
- Trong session Claude Code bất kỳ: gõ `/qa-orchestrator` **ở đầu** ô nhập rồi gõ yêu cầu, ví dụ
  `/qa-orchestrator tạo testcase BE cho ABC-12 từ @spec.md`. Gõ `/qa` là có gợi ý.
- Hoặc mở cả session dưới dạng agent: `claude --agent qa-orchestrator` (Windows và macOS).

`SKILL.md` được sinh tự động từ `agents/qa-orchestrator.md` bởi `tools/sync-editions.mjs` — sửa file agent, không sửa SKILL.md.
