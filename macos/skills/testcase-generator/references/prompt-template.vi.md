# Prompt mẫu generate testcase (FE / BE)

Copy khối PROMPT, thay `{{...}}`, rồi gửi. Lượt đầu `{{CASE_TYPE}}` = `happycase`, sau khi bạn OK thì `edgecase`, rồi `negativecase`.

| Placeholder | Ý nghĩa | Ví dụ |
|---|---|---|
| `{{TICKET_KEY}}` / `{{TICKET_NUMBER}}` / `{{TICKET_URL}}` | Ticket | `PROJ-1877` / `1877` / URL Backlog |
| `{{LAYER}}` | `FE` hoặc `BE` | `BE` |
| `{{SYSTEM_COLUMN}}` | Giá trị cột システム | FE `フロントエンド`, BE `バックエンドAPI` |
| `{{ID_PREFIX}}` | Prefix ID | `OW` |
| `{{TEMPLATE_XLSX}}` | Template (để trống = template mặc định của skill) | — |
| `{{FORMAT_EXAMPLE}}` | File đã fill đúng kiểu cột (nếu có) | `happycase_<ticket>_example.xlsx` |
| `{{REFERENCE_BOT_XLSX}}` | Case do AI khác gen, chỉ để soi thiếu case (nếu có) | — |
| `{{SOURCE_FILES}}` | Ticket, spec / test strategy, fail responses, wiki, Q&A — mỗi dòng một file | — |
| `{{QA_SHEET}}` | File Q&A (lọc dòng của ticket) | `qc-be-fe-questions.xlsx` |
| `{{ENV}}` | Môi trường: base URL, cách login, thiết bị | local, login bằng cookie |
| `{{OUTPUT_DIR}}` | Folder xuất | `...\tickets\1877\generate\testcase` |

## PROMPT

```text
Dùng skill testcase-generator. Layer {{LAYER}} → đọc references/{{LAYER}}-rules.md của skill (fe-rules.md / be-rules.md)
và references/template-format.md, references/ai-policy.md trước khi viết testcase.

Ticket: {{TICKET_KEY}} — {{TICKET_URL}}
Layer: {{LAYER}}   システム: {{SYSTEM_COLUMN}}   ID prefix: {{ID_PREFIX}}
Môi trường: {{ENV}}

Source (đọc hết, không bịa rule ngoài source; Q&A đã chốt thắng comment cũ):
{{SOURCE_FILES}}
Q&A: {{QA_SHEET}} — lọc dòng của ticket này, chia đã chốt / còn mở.

Template: {{TEMPLATE_XLSX}} (trống = template mặc định của skill)
Format mẫu: {{FORMAT_EXAMPLE}}
Tham khảo để soi thiếu case (source thắng nếu lệch): {{REFERENCE_BOT_XLSX}}
Output: {{OUTPUT_DIR}}\{{CASE_TYPE}}_{{TICKET_NUMBER}}.xlsx

Lượt này CHỈ làm: {{CASE_TYPE}}
1. Lập scope + coverage matrix từ source, cho model AI khác kiểm tra chéo (Step 2b).
2. Generate theo quy tắc {{LAYER}}, chọn kỹ thuật thiết kế phù hợp từng dòng matrix.
3. Cho 2+ model khác review chéo (Step 5b), rồi review bằng testcase-reviewer (tự dựng lại matrix từ source).
4. Sửa hết Critical / Major. Chỉ export khi đã review xong; còn gap P0 hoặc error chưa cover thì chưa export.
5. Report rồi DỪNG, chờ tôi OK mới làm loại tiếp theo.

Backlog chỉ đọc. Không ghi gì lên Backlog.

Report sau lượt:
- file đã xuất; số case, ID đầu–cuối
- bảng TC ID | màn hình / API / batch | điều kiện đã cover
- coverage matrix (dòng source nào Covered / chưa) + kỹ thuật đã dùng
- cross-check log (model nào, finding nào nhận / bỏ, lý do)
- findings reviewer còn lại (chỉ Minor)
- Assumptions / Questions / Risks (kèm Q&A ID và các No bị ảnh hưởng)
- negativecase: error nào trong fail response chưa có case (bắt buộc)
- so với bot reference: case bot có mà pack này chưa có, và lý do

Lệnh xuất full (chỉ khi tôi nói rõ): gộp 3 file đã OK vào một sheet theo thứ tự happy → edge → negative,
không thêm case → {{OUTPUT_DIR}}\full_testcase_{{TICKET_NUMBER}}.xlsx
```
