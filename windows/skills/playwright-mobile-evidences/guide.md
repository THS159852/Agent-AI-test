# Hướng dẫn sử dụng — `playwright-mobile-evidences`

Chạy testcase của website / web app trên **Mobile và Tablet**: Android + iOS, xoay **dọc + ngang**, mỗi thiết bị có
evidence (ảnh, video) riêng. Dùng chung thư viện, cách đọc testcase, report, bug Backlog với `playwright-runtest-evidences`.

## Cách gọi

```text
Chạy testcase F:/project/Testcases/testcase_1897.xlsx trên mobile và tablet, link https://dev.example.com
Chạy testcase này trên iPhone, xoay ngang
```

## Thiết bị mặc định

| Loại | Android | iOS |
|---|---|---|
| Điện thoại | Pixel 7 (Android 14) | iPhone 15 (iOS 17.5) |
| Tablet | Galaxy Tab S9 | iPad Pro 11 |

Mỗi thiết bị chạy cả **dọc** và **ngang**. Muốn máy khác (iPhone 15 Pro Max, Galaxy S24…) hoặc chỉ một hướng thì nói với AI.

## Kết quả

- Evidence: `evidences/case_XX_<ID>/<thiết bị>_<hướng>/` (ảnh + video riêng từng máy).
- Case FAIL nếu bất kỳ máy nào FAIL. Report có bảng thiết bị (OS, browser, hướng, kết quả).
- Bug Backlog: title `[Bug][<màn hình>][<chức năng>][Android/ iOS] …` (không ghi mã SCR- / MSG-…, 発生内容 3 dòng, chạy `check-bug-reports.js`) (chỉ nền tảng bị lỗi), 発生内容 có ảnh từng máy lỗi,
  再現環境 ghi `<thiết bị> - <OS version> - <browser> (<hướng>)`.

## Giới hạn

- Là **giả lập trong Chrome/Edge**: đúng kích thước màn hình, mật độ điểm ảnh, cảm ứng, user agent, responsive, xoay
  màn hình — nhưng không phải Safari thật. Lỗi chỉ có trên Safari/iOS thật, bàn phím ảo, hiệu năng máy thật → cần check
  trên máy thật (AI đánh BLOCKED và ghi rõ).
- Không test **app native** (ứng dụng cài trên điện thoại) — chỉ website / web app trên trình duyệt mobile.
