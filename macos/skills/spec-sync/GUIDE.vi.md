# spec-sync — hướng dẫn

`/spec-sync` giữ tài liệu QA của dự án khớp với spec. Skill so sánh các nguồn spec với lần sync trước, chỉ tải phần thay
đổi, hiện trước → sau, chỉ sửa đúng mục bị ảnh hưởng trong tài liệu QA, quét file Q&A và liệt kê testcase / script có
thể cần sửa — **hỏi bạn trước** khi sửa bất kỳ cái nào.

## Cài cho dự án mới

1. Mở Claude Code trong dự án, gõ `/spec-sync init` → tạo `.claude/spec-sync.json` từ mẫu.
2. Điền file đó (Claude sẽ hỏi bạn): xoá các nguồn dự án không có.

| Trường | Ý nghĩa |
|---|---|
| `sources[].kind` | `web-folder`, `wiki`, `git`, `tracker`, `chat`, `qa-sheet` |
| `sources[].tool` | `box` (có sẵn snippet trình duyệt), `gdrive`, `sharepoint`, `confluence`, `backlog`, `slack` … |
| `url`, `rootId`, `root` | URL thư mục, id của nó, tên hiện ở đầu mỗi đường dẫn |
| `skip` | loại file không so sánh (`.gsheet`, `.py`, `.DS_Store`) |
| `channelCovers` | regex các đường dẫn bot chat có báo (vd. chỉ 1 thư mục ngôn ngữ) |
| chat `botName`, `ignore` | ai báo thay đổi; dòng bỏ qua ("downloaded to local") |
| tracker `project`, `mcp` | mã dự án tracker và tên MCP chỉ-đọc |
| qa-sheet `in` + `path` (hoặc `file`), `sheet`, `columns` | file Q&A nằm đâu và tên các cột tiêu đề |
| `qaDocs.dir`, `include`, `map` | thư mục tài liệu QA, file nào, loại file nguồn nào cập nhật tài liệu nào |
| `idPatterns` | regex mã tài liệu của dự án (màn hình, message, change, API) |
| `historyDoc` | tài liệu QA có bảng lịch sử, mỗi lần sync thêm 1 dòng |
| `reportLanguage` | `en` hoặc `vi` |

   **Không bao giờ ghi token, cookie, mật khẩu vào file này.** Bạn tự đăng nhập mọi công cụ.
3. Lần chạy đầu = baseline (không diff): Claude lấy danh sách nguồn, lưu làm baseline và lưu text của mọi file để lần
   sau hiện được trước → sau.

## Mỗi lần cập nhật

Gõ `/spec-sync`. Claude sẽ:
1. đọc kênh chat từ lần sync trước (chỉ đọc) — chỉ là tín hiệu đối chiếu;
2. mở nguồn chính (bạn đăng nhập khi được nhờ);
3. so với baseline (thêm / sửa / xoá / di chuyển, cột "Kênh chat báo?");
4. chỉ tải file thay đổi, viết báo cáo (mặc định `documents/updates/<stamp>_spec_update.md`);
5. sửa tài liệu QA (đúng chỗ bị ảnh hưởng, có ngày, gạch giá trị cũ, ghi mã nguồn), quét file Q&A, liệt kê testcase /
   script bị ảnh hưởng;
6. lưu baseline mới và báo bạn: cái gì đổi, đã sửa gì, cần hỏi gì.

`/spec-sync export` xuất báo cáo mới nhất ra Excel.

## Công cụ khác (chưa có snippet trình duyệt)

Lấy cây thư mục bằng connector của công cụ đó, lưu JSON:
`[{ "type": "file", "id": "…", "path": "root/folder/file.docx", "date": "2026-12-30T10:00:00Z" }]`, rồi
`sync.js compare <tree.json>`. Phần tải về ghi `{ "<id>": { "b64": "…" } }` (hoặc `{ "text": "…" }` cho trang wiki,
`{ "file": "<đường dẫn>" }` cho file đã có trên máy). Các bước còn lại như nhau.

## Các file

- `.spec-sync/` — baseline, file đã tải (raw + text), lịch sử (bản cũ, tài liệu QA trước khi sửa), lần quét Q&A gần nhất.
  Không đưa vào git.
- Báo cáo — thư mục `reports` trong file cấu hình.
