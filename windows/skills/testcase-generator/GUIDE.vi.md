# Test Case Generator — Hướng dẫn

## Skill này làm gì

Chuyển requirement thành **testcase QA thực thi được**: có traceability, test data cụ thể, checklist chất lượng trước khi giao.

## Khi nào dùng

- User Story sẵn sàng cho QA
- Cần bộ regression
- Spec API/UI cần bước kiểm thử
- Tester agent route sang skill này sau khi đọc prompt

## Output

| Thành phần | Nội dung |
|------------|----------|
| Testcase | Bảng markdown (12 cột chuẩn, có cột Technique) |
| Coverage | Summary + coverage matrix + kỹ thuật đã áp dụng + gaps |
| Cross-check log | Model nào đã check chéo, lỗi tìm thấy, chấp nhận / bác bỏ |
| Thiếu sót | Assumptions / Questions / Risks |

### Cột chuẩn

`ID` · `Module` · `Requirement Ref` · `Title` · `Preconditions` · `Test Data` · `Steps` · `Expected Result` · `Priority` · `Test Type` · `Technique` · `Auto Candidate`

## Quy tắc tiêu đề (bắt buộc)

```
Verify <đối tượng> <kết quả mong đợi>
```

- Tiếng **Anh**
- Bắt đầu **Verify**
- **Toàn bộ các cột — Title, Steps, Expected Result, ... — đều phải viết bằng tiếng Anh**, kể cả khi yêu cầu gốc bằng tiếng Việt
- Ví dụ đầy đủ: [examples.md](examples.md)

## Coverage matrix là trung tâm

Mọi testcase sinh ra từ 1 dòng của matrix (AC, business rule, validation field, API endpoint + status code, chuyển
trạng thái, quyền role × action, element / message trên màn hình). Dòng nào trong scope cũng phải có testcase hoặc ghi rõ
lý do gap. Không có testcase nào nằm ngoài matrix / ngoài scope.

## Kỹ thuật thiết kế test — chọn theo ngữ cảnh ticket

Chọn kỹ thuật cho **từng dòng matrix** dựa trên nội dung ticket, không áp cùng một bộ cho mọi ticket. Testcase có cột
**Technique**, phần tổng kết ghi kỹ thuật nào đã áp dụng / không áp dụng và vì sao.

| Dấu hiệu trong ticket | Kỹ thuật |
|----------|----------|
| Input có lớp hợp lệ / không hợp lệ | Equivalence partitioning |
| Giới hạn số / độ dài / ngày **được spec định nghĩa** | Boundary value analysis (spec không ghi giới hạn → hỏi, không tự bịa) |
| Nhiều điều kiện quyết định kết quả | Decision table / cause–effect |
| Có status / workflow | State transition |
| Nhiều tham số / option độc lập | Pairwise |
| Form / bộ lọc nhiều chiều | Classification tree |
| Luồng end-to-end chính + phụ | Use case / scenario |
| Dữ liệu tạo / xem / sửa / xoá qua màn hình, API | CRUD matrix |
| Nhiều role khác quyền | Permission matrix |
| Điểm dễ lỗi: double submit, back, hết session, ký tự đặc biệt / tiếng Nhật, sửa đồng thời | Error guessing |
| Quy ước UI, label, message | Checklist |

## Check chéo bằng nhiều model AI

Testcase không chỉ do 1 model sinh ra rồi export ngay:

1. **Check scope + matrix (trước khi viết case):** 1 model khác chỉ đọc tài liệu gốc, tự rút ra scope và matrix; so với
   bản của model chính, chỗ nào khác nhau thì đối chiếu tài liệu gốc để quyết định, không rõ thì đưa vào Questions.
2. **Check testcase (sau khi viết):** ít nhất 2 model khác nhau review song song (scope, thiếu điều kiện, sai expected,
   sai kỹ thuật, trùng case, tự bịa rule). Lỗi được 2+ model cùng chỉ ra → sửa; chỉ 1 model chỉ ra → chỉ sửa khi tìm
   thấy trong tài liệu gốc; các model bất đồng → đưa vào Questions. Sửa xong review lại phần đã đổi (tối đa 2 vòng).
3. Output có **Cross-check log**: model nào đã check, bao nhiêu lỗi, chấp nhận / bác bỏ và lý do.
   Nếu môi trường chỉ có 1 model thì ghi rõ "Cross-check: single model only".

## Mức ưu tiên

| Mức | Nội dung thường gặp |
|-----|---------------------|
| P0 | Happy path, bảo mật, mất dữ liệu, auth |
| P1 | Negative chính, validation, boundary |
| P2 | Luồng phụ |
| P3 | Cosmetic |

## Cột mới so với bản cũ

| Cột | Ý nghĩa |
|-----|---------|
| **Module** | Nhóm theo feature/màn hình |
| **Test Data** | Giá trị cụ thể (`user@test.com`, không chỉ "email hợp lệ") |
| **Auto Candidate** | Yes/No — case nào nên automate |

## Checklist trước khi giao

- Mọi title bắt đầu **Verify**, tiếng Anh
- Expected result cụ thể (message, URL, status code)
- Không tự bịa business rule
- Không trùng case
- P0 đủ happy path + security

## Ticket FE / BE và template Excel (chuẩn của bạn)

- Skill tự chọn quy tắc theo layer của ticket: **FE** (màn hình, GA, network) → `references/fe-rules.md`; **BE** (API, batch, DB) → `references/be-rules.md`. Ticket có cả hai thì tách 2 pack hoặc hỏi bạn.
- Mỗi lượt chỉ 1 loại case: happycase → edgecase → negativecase. Mỗi lượt: matrix + kỹ thuật + check chéo nhiều model → review bằng testcase-reviewer → export → report → **dừng chờ bạn OK**.
- Xuất vào template `templates/template_testcase.xlsx` (đã làm sạch: không tên người, không dữ liệu dự án, không link ngoài; giữ chart / công thức / dropdown). Upload template khác thì skill dùng template đó (`--template`).
- File: `<loại>case_<số ticket>.xlsx`; `full_testcase_<số ticket>.xlsx` (gộp 1 sheet) chỉ khi bạn ra lệnh.
- Prompt mẫu có đủ placeholder: `references/prompt-template.vi.md`. Quy chuẩn AI công ty: `references/ai-policy.md`.
- Khi run test bằng playwright-runtest-evidences trên file theo template này, kết quả ghi vào cột Result (OK / NG / QA / Block / NT / 対象外), retest ghi Re-test result (NG→OK / NG→NG).

## Quy tắc thực tế (từ dự án thật)

- Viết đầy đủ bằng chữ, không chỉ ghi mã: message để trong ngoặc kép đúng như trên màn hình, label đúng như trên màn hình, trạng thái data mô tả bằng lời; mã message / API / change / câu hỏi chỉ để ở cột Note (giá trị API mà case kiểm tra là data, được giữ lại).
- Toàn bộ tiếng Anh; text hiển thị chép nguyên văn từ tài liệu gốc (EN / JA), không dịch, không diễn đạt lại.
- Case tự chứa: case sửa / xoá data tự tạo record riêng `<PREFIX>-{RUN}-…` (`{RUN}` = `yyyyMMddHHmm`); record dùng chung (chỉ đọc) có đúng 1 case tạo ra (producer case) được ghi tên.
- Precondition là các bước chuẩn bị cụ thể (ai tạo record nào, cách tạo tay) + dòng thứ tự chạy; Note `+ Run order: n/N`.
- Dòng vàng = case phụ thuộc câu hỏi mở, kèm dòng Note `+ Yellow (pending) [<ref>]: …` và sheet "Open questions"; bỏ màu khi câu hỏi đã đóng.
- Draft và final: sửa vào `<tên>_draft.xlsx` kèm Note `+ Change ddmmyy: …`; chỉ chạy thật / tạo file final khi bạn nói "final" (trước đó liệt kê các case còn mở và hỏi bạn cách xử lý từng case).
- Nút của chức năng phase sau: "hiển thị màu bình thường, bấm không có gì xảy ra"; spec đổi trên màn hình đã build: Dev fix → xác nhận request → QC test (trước đó NT / Block, không bao giờ NG); case biên 2 tab "thao tác trước thắng"; input quá độ dài đánh giá được cả hai hướng mà không tạo data rác.
- Trước khi export: `node scripts/check-testcase-text.js <cases.json | .xlsx | .md>` (mã trơn, tiếng Việt, "per CHG- / see OQ- / as defined", dòng vàng ↔ Note); lệnh export cũng tự chạy kiểm tra này (chỉ cảnh báo).

## Export

- Paste bảng vào Excel / Google Sheets
- Map sang TestRail, Zephyr, Jira Xray
- Có thể yêu cầu agent: "Export testcase as CSV"

## Luồng với skill khác

```
requirement-analyzer (AC lộn xộn) → testcase-generator → testcase-reviewer → testdata-generator → automation-script-writer
```

## File trong folder

| File | Mục đích |
|------|----------|
| `SKILL.md` | Workflow đầy đủ cho AI |
| `examples.md` | Ví dụ login, form, API |
| `GUIDE.md` | Bản tiếng Anh |
| `references/fe-rules.md` · `references/be-rules.md` | Quy tắc ticket FE / BE |
| `references/template-format.md` · `templates/template_testcase.xlsx` | Template Excel và cách điền |
| `scripts/export-testcases.js` | Xuất testcase vào template / gộp file full |
| `scripts/check-testcase-text.js` | Kiểm tra text trước khi export (mã trơn, không phải tiếng Anh, dòng vàng ↔ Note) |
| `references/prompt-template.vi.md` | Prompt mẫu có placeholder |
| `references/ai-policy.md` | Quy chuẩn AI công ty áp dụng cho việc viết testcase |
