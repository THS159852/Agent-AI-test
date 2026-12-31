# QA change tracker — hướng dẫn

Pull tay repo sản phẩm xong, hoặc khi tài liệu dự án được cập nhật, thì gõ `/qa-change-tracker` (trên Mac:
`/playwright-runtest-evidences:qa-change-tracker`).

- **Luôn hỏi trước:** "Bạn đã pull code mới nhất về repo local chưa?" — Yes: chạy tiếp, đọc repo + tài liệu cùng lúc;
  No: thoát để bạn pull rồi gõ lại lệnh. Áp dụng cho mọi máy (dùng chung account claude.ai hay clone kit từ GitHub).
- **Không có repo vẫn chạy được:** đọc tài liệu dự án (mọi loại file: md / txt dev đưa, Word, Excel, PowerPoint, PDF,
  HTML, CSV, JSON, ảnh…) và issue / document / wiki Backlog (hỏi bạn trước khi đọc). Thư mục tài liệu: `--docs <thư mục>`
  (nhớ cho lần sau), không đưa thì tự tìm thư mục documents / docs / spec… cạnh thư mục test. Mỗi dòng change log mới /
  sửa, mỗi file thêm / sửa / xoá là một dòng; AI tách từng ý và gán vào testcase / draft hoặc ghi rõ lý do không ảnh hưởng.
- **Link Backlog** → đọc ticket + mọi comment + các link Backlog nhắc trong đó. **Link Slack** → đọc tin nhắn + thread.
  Không có Backlog / Slack thì dùng connector khác của claude.ai, hoặc chụp ảnh nội dung gửi vào.
- **Kiểm tra doc-watch** (khi dự án có kênh bot báo thay đổi tài liệu, ví dụ Slack "Box Watch"): mỗi lần chạy, tracker
  đọc kênh (chỉ đọc) và so các file bot báo với những gì lần đồng bộ tài liệu gần nhất (`/spec-sync`) đã lấy về.
  Khớp (MATCH) → báo 1 dòng rồi chạy tiếp. Không khớp (MISMATCH) → bảng trong `_change_tracker_site/doc_watch.md` + 1
  dòng lịch sử, và nhắc bạn chạy `/spec-sync` (bạn tự đăng nhập) rồi chạy lại tracker; tracker không tự chạy sync,
  vẫn làm tiếp với tài liệu đang có trên máy và ghi rõ là tài liệu đang cũ. Cài một lần: `docWatch` trong
  `_change_tracker_site/tracker.config.json` (kênh, tên bot, gốc đường dẫn, baseline = manifest của spec-sync, các file
  bot theo dõi); lần đầu tracker sẽ hỏi. Không có connector chat → ghi "doc-watch: chưa đọc".

- Chỉ đọc commit mới của repo **local** (không bao giờ push / commit / pull / fetch, không gọi GitHub API).
- Mỗi commit của dev là một dòng: ID (UPD-001…), thời gian ddmmyy-hh:mm:ss, phạm vi FE / BE / AWS theo file thật (có
  cảnh báo khi dev không ghi nhãn hoặc nhãn khác), label của dev (type(scope) của commit và commit con, NC-xx, PR #, mã
  spec CHG-xxx), nội dung thay đổi (rê chuột vào tên file để xem code), testcase bị ảnh hưởng (sheet + ID; màn hình chưa
  có testcase thì có testcase draft).
- Lần đầu tạo artifact claude.ai (hoặc web local nếu máy không có artifact); các lần sau cập nhật đúng chỗ đó.
- Trước khi đưa bạn xem, trang được kiểm tra lại bằng trình duyệt thật; có lỗi thì sửa trước.
- Mỗi thay đổi có case bị ảnh hưởng, bạn quyết: sửa testcase / sửa script / chạy lại. Bản cũ giữ trong
  `test/phaseN/update/update_phase_N/_old/`.
- Không dùng Claude: `node <skill runtest>/scripts/tracker-update.js --test <thư mục test> --serve` (hỏi y / n đã pull chưa; chỉ commit + gợi ý case).

Chi tiết: `skills/playwright-runtest-evidences/guide.md`, mục 8b.
