# QA change tracker — hướng dẫn

Pull tay repo sản phẩm xong thì gõ `/qa-change-tracker` (trên Mac: `/playwright-runtest-evidences:qa-change-tracker`).

- Chỉ đọc commit mới của repo **local** (không bao giờ push / commit / pull / fetch, không gọi GitHub API).
- Mỗi commit của dev là một dòng: ID (UPD-001…), thời gian ddmmyy-hh:mm:ss, phạm vi FE / BE / AWS theo file thật (có
  cảnh báo khi dev không ghi nhãn hoặc nhãn khác), label của dev (type(scope) của commit và commit con, NC-xx, PR #, mã
  spec CHG-xxx), nội dung thay đổi (rê chuột vào tên file để xem code), testcase bị ảnh hưởng (sheet + ID; màn hình chưa
  có testcase thì có testcase draft).
- Lần đầu tạo artifact claude.ai (hoặc web local nếu máy không có artifact); các lần sau cập nhật đúng chỗ đó.
- Trước khi đưa bạn xem, trang được kiểm tra lại bằng trình duyệt thật; có lỗi thì sửa trước.
- Mỗi thay đổi có case bị ảnh hưởng, bạn quyết: sửa testcase / sửa script / chạy lại. Bản cũ giữ trong
  `test/phaseN/update/update_phase_N/_old/`.
- Không dùng Claude: `node <skill runtest>/scripts/tracker-update.js --test <thư mục test> --serve` (chỉ commit + gợi ý case).

Chi tiết: `skills/playwright-runtest-evidences/guide.md`, mục 8b.
