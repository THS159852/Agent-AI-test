# Hướng dẫn sử dụng — `playwright-runtest-evidences`

Skill cho AI (Claude Code / agent) **tự động chạy testcase** và lấy **evidence** cho 4 loại kiểm tra:
**UI**, **API** (payload + response), **Database** (MySQL/PostgreSQL) và **AWS CLI**, rồi xuất **report** vào một folder
kết quả nằm ngang hàng với file testcase. (Kiểm tra terminal / CLI của bên thứ ba: **chưa hỗ trợ** — sẽ bổ sung sau.)

---

## 1. Yêu cầu — không cần cài đặt, không cần tải gì

Mọi thư viện đã được đóng gói sẵn trong `lib/vendor/` (playwright-core, exceljs, webm-muxer, driver MySQL `mysql2`, driver PostgreSQL `pg`).
Skill chạy được trên **máy không tải được file từ ngoài** (Windows hoặc MacBook). Máy chỉ cần có sẵn:

| Cần có | Kiểm tra |
|---|---|
| **Node.js ≥ 18** | `node -v` — nếu chưa có, nhờ IT cài |
| **Google Chrome** hoặc **Microsoft Edge** | Mac: có `/Applications/Google Chrome.app` · Windows: Chrome/Edge thông thường |
| **AWS CLI** (chỉ khi test AWS) | `aws --version` |
| DB: **không cần cài gì thêm** | Không cần DBeaver hay client DB nào — chỉ cần IP/Port/user/password như khi tạo kết nối trong DBeaver |

- Trình duyệt được chọn tự động theo thứ tự: Chromium của Playwright (nếu máy đã có) → Chrome → Edge.
- Video: nếu máy không có ffmpeg của Playwright (bình thường với máy offline), video được quay bằng chức năng
  screencast + bộ mã hoá có sẵn của Chrome. Kết quả giống nhau: mỗi case một file `execution_<testcaseid>.webm`.

### Dùng chung trên máy khác (cùng account Claude)

Skill được đóng thành plugin ở `F:\Vietlink\agent\Agent-AI-test\plugins-build\playwright-runtest-evidences\` và lưu lên account
claude.ai. Máy khác đăng nhập cùng account Claude Code sẽ nhận plugin này. Lệnh gọi có dạng
`/playwright-runtest-evidences:playwright-runtest-evidences`.

### Dành cho người bảo trì skill (máy có internet)

Bản gốc duy nhất: repo **Agent-AI-test**, folder `windows/skills/playwright-runtest-evidences`
(máy Windows chính: `F:\Vietlink\agent\Agent-AI-test\`). Không sửa bản trong `macos/` — nó được chép từ bản Windows.

```bash
cd F:/Vietlink/agent/Agent-AI-test/windows/skills/playwright-runtest-evidences
npm install                       # chỉ cần khi muốn cập nhật thư viện
node scripts/build-vendor.js      # chép thư viện vào lib/vendor/
cd F:/Vietlink/agent/Agent-AI-test
node tools/sync-editions.mjs      # chép sang macos/ (và kiểm tra 2 bản khớp nhau)
node windows/skills/playwright-runtest-evidences/scripts/build-plugin.js   # plugin → plugins-build/
```

Sau đó commit + push repo, rồi lưu lại plugin lên account để máy khác nhận bản mới.

## 2. Cách gọi skill

Chỉ cần đưa đường dẫn file testcase + môi trường test, ví dụ:

```
@playwright-runtest-evidences chạy testcase F:/QA/1897/Testcases/testcase_1897.xlsx
trên https://stg.example.com, account lấy từ biến môi trường TEST_USER / TEST_PASS
```

Có kiểm tra DB / AWS thì nói thêm, ví dụ: *"DB dùng kết nối tên `stg`, AWS tôi đã assume role QA-ReadOnly"*.

- **Không cần nói định dạng file** — skill tự nhận diện: Excel `.xlsx/.xlsm`, `.csv/.tsv`, Markdown `.md`, `.json`
  (file `.xls` cũ cần lưu lại thành `.xlsx`).
- Có thể kèm tài liệu requirement/spec, ticket, hoặc đường dẫn source code để AI phân tích trước khi chạy.
- Có thể chỉ định chạy một phần: "chỉ chạy TC1897_001 → 005", "skip các case mobile".

### Chạy trên link dev/stg và Basic Auth

- Chỉ cần đưa link: *"chạy testcase `testcase_1897.xlsx` trên https://dev.example.com"*.
- Trước testcase đầu tiên, Chrome mở một form **Basic Auth** (Username / Password):
  - Trang có Basic Auth → **tự gõ** username, password rồi Enter. Sai (401) thì form hỏi lại.
  - Trang **không có** Basic Auth → nhấn **Enter 2 lần** (để trống) để bỏ qua. Enter có tác dụng ở bất kỳ đâu trên form.
- Giá trị chỉ giữ trong bộ nhớ của lần chạy đó: không lưu file, không ghi vào script/report/evidence, không cần gửi qua chat.
  Lần chạy sau sẽ hỏi lại.
- Không nhập trong 10 phút → các testcase báo **BLOCKED**.
- Link `localhost`: chỉ hỏi khi trang thật sự đòi Basic Auth. Màn hình login của web (form đăng nhập của ứng dụng) là một phần của các bước testcase, không phải Basic Auth.

## 3. AI sẽ làm gì

| Bước | Nội dung |
|---|---|
| 1. Nhận diện & đọc testcase | Tự phát hiện định dạng, đọc Test Case ID, Title, Precondition, Steps, Test data, Expected result. Header tiếng Anh / Việt / Nhật đều được |
| 2. Phân tích trước khi chạy | So testcase với requirement/spec và source code (nếu có). Báo cáo điểm không khớp, thiếu thông tin, case không tự động hoá được **trước khi chạy**. Nếu thiếu requirement/source code thì vẫn chạy và ghi rõ giới hạn phân tích |
| 3. Chuẩn bị | Lấy URL, account (không in mật khẩu ra), dò locator và các API mà màn hình gọi. Nếu có DB: hướng dẫn bạn điền file kết nối rồi test kết nối. Nếu có AWS: xác nhận role bạn đã assume |
| 4. Chọn evidence | AI tự quyết định chụp ảnh ở bước nào, highlight phần tử nào |
| 5. Chạy test | Mỗi testcase một browser context + **một video riêng** |
| 6. Xem lại kết quả | Phân biệt lỗi sản phẩm (FAIL) với lỗi môi trường (BLOCKED) / lỗi script (sửa và chạy lại) |
| 7. Báo cáo | Tóm tắt số PASS/FAIL/BLOCKED/SKIPPED/NOT RUN, danh sách case lỗi kèm đường dẫn evidence |

> ⚠️ File testcase gốc **không bao giờ bị sửa**. Expected result không bị thay đổi theo suy đoán — nếu thấy
> không khớp với requirement/source code, AI chỉ **báo cáo**, vẫn chạy theo expected result đang ghi.

## 4. Folder kết quả

Sau mỗi lần chạy, một folder mới được tạo **ngang hàng với file testcase**, tên `result_runtest_ddmm_hhmm`
(ngày-tháng_giờ-phút). Nếu trong cùng phút đã có folder → thêm `_2`, `_3`… Kết quả cũ không bao giờ bị ghi đè.

```text
Testcases/
├── testcase_1897.xlsx
└── result_runtest_2112_0930/
    ├── report/
    │   ├── index.html                 ← mở bằng trình duyệt: tổng hợp, lọc theo status, xem ảnh/video
    │   ├── summary.md                 ← tóm tắt dạng Markdown
    │   ├── results.json               ← dữ liệu đầy đủ (case + từng step)
    │   ├── pre-execution-analysis.md  ← kết quả phân tích trước khi chạy
    │   └── testcase_results.xlsx      ← file kết quả theo định dạng input (xem mục 7)
    └── evidences/
        ├── evidence-report.md         ← mục lục evidence của tất cả case
        ├── case_01_TC1897_001/
        │   ├── step_01.png
        │   ├── step_02.png
        │   ├── step_03.png + step_03_api.json       ← evidence API (ảnh + request/response đầy đủ)
        │   ├── step_04.png + step_04_sql.csv/.json  ← evidence DB
        │   ├── step_05.png + step_05_aws.txt        ← evidence AWS CLI
        │   ├── execution_TC1897_001.webm
        │   └── evidence-report.md     ← report evidence của case này
        └── case_02_TC1897_002/
            ├── step_01.png
            ├── execution_TC1897_002.webm
            └── evidence-report.md
```

### Quy tắc đặt tên folder evidence

`case_01_TC1897_001` = `case_<số thứ tự chạy trong lần run>_<Test Case ID gốc>`

Luôn giữ Test Case ID gốc → truy vết được testcase dù thứ tự chạy thay đổi giữa các lần.
Case bị SKIPPED hoặc BLOCKED trước khi chạy thì không có folder evidence (vẫn có trong report).

### Nội dung `evidence-report.md` của từng case

- Test Case ID, Title, thứ tự chạy, **Status**, lý do FAIL/BLOCKED
- Thời gian bắt đầu / kết thúc / thời lượng, link video
- Bảng từng step: **Step – Action – Expected result – Actual result – Status – Evidence (tên file) – Timestamp**
- Danh sách các check đã thực hiện (OK/NG + giá trị thực tế)
- Ảnh chụp kèm mô tả

## 5. Evidence: ảnh, highlight, video

| Màu highlight | Ý nghĩa |
|---|---|
| 🟧 Cam | Phần tử được **click** (hiện cả trong video và ảnh chụp) |
| 🟩 Xanh lá (khung hoặc **vòng tròn**) | Phần tử / **hình ảnh** / vùng đang được kiểm tra |
| 🟦 Xanh dương | Ô nhập liệu đang được điền |
| 🟥 Đỏ | Phần tử có check bị lỗi |

- Highlight là lớp phủ (overlay) không chặn thao tác, **không thay đổi logic hay kết quả** của ứng dụng.
- Góc phải dưới có nhãn nhỏ `case_01_TC1897_001 • Step 2` để biết frame video thuộc case/step nào.
- **Mỗi testcase một video riêng**, không bao giờ gộp nhiều case vào một video. Video bắt đầu/kết thúc đúng phạm vi testcase.
- Ảnh được chụp ở các thời điểm có ý nghĩa: khi xác nhận expected result, khi click quan trọng, khi lỗi xảy ra.

## 6. Kiểm tra API, Database, AWS

Kết quả kiểm tra API/DB/AWS được **dựng thành ảnh evidence** (kèm bảng *Checks*: kiểm tra gì – mong đợi – thực tế – OK/NG),
đồng thời **hiện lên màn hình trong video** của case (~1,5 giây), và lưu thêm file dữ liệu gốc.

### 6.1 API — kiểm tra payload và response

Hai cách:
- **API do màn hình gọi**: AI thao tác UI (click/submit) và **bắt đúng request mà frontend gửi đi**.
- **Gọi API trực tiếp**: AI tự gửi request (dùng chung session đăng nhập với trình duyệt).

Evidence API hiển thị đầy đủ: **method, URL, query params, request headers, payload, status code + status text,
response headers (content-type…), response body, thời gian phản hồi** và bảng Checks. File `step_NN_api.json` chứa toàn bộ request/response.

Ví dụ những gì được check: `status = 201`, `url` chứa `/api/orders`, `request.body.quantity = 2` (payload),
`response.body.data.id` tồn tại, `response.headers["content-type"]` chứa `json`, `durationMs < 3000`.

### 6.2 Database (MySQL / PostgreSQL) — bạn tự nhập thông tin kết nối

1. AI chạy `node scripts/db-profile.js init stg` → tạo file `~/.playwright-runtest-evidences/db-stg.env` và chỉ đường mở file.
2. **Bạn tự mở file và điền** (giống thông tin trong DBeaver):
   ```
   DB_ENGINE=mysql        # mysql | postgres
   DB_HOST=10.x.x.x       # IP
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=...
   DB_NAME=ten_database
   ```
3. AI chạy `node scripts/db-profile.js test stg` để thử kết nối (chỉ in OK/lỗi, **không in mật khẩu**).

- AI **không đọc, không in** nội dung file này; không cần dán mật khẩu vào chat.
- **Chỉ đọc (read-only)**: chỉ cho phép SELECT / SHOW / DESCRIBE / EXPLAIN, chạy trong phiên read-only. Muốn ghi dữ liệu
  (UPDATE/INSERT…) phải được bạn đồng ý rõ ràng.
- Evidence: bảng kết quả giống lưới kết quả của DBeaver, **ô được kiểm tra đóng khung xanh (OK) / đỏ (NG)**, kèm câu SQL,
  tham số, số dòng, thời gian; thêm file `.csv` và `.json`. Cột như password/token được che `***`.
- DB chỉ vào được qua SSH tunnel/bastion: bạn tự mở tunnel trước rồi điền host/port local của tunnel vào file.

### 6.3 AWS CLI — bạn assume role trước khi chạy

- Bạn **assume role** trước, theo một trong hai cách:
  - Dùng **AWS profile** có `role_arn`/SSO trong `~/.aws/config` → báo AI tên profile (cách khuyến nghị); hoặc
  - Export credentials tạm thời trong Terminal rồi **mở Claude Code từ chính Terminal đó**.
- Trước khi kiểm tra, skill chạy `aws sts get-caller-identity` → **ARN của role** hiện trên mọi evidence AWS và trong report.
  Chưa assume / hết hạn → các bước AWS báo **BLOCKED** ("assume the role first"); assume lại rồi chạy lại.
- **Chỉ đọc**: list / get / describe / head / scan / query / logs tail (không `--follow`)… Lệnh thay đổi tài nguyên (put, cp, rm,
  invoke…) bị chặn trừ khi bạn đồng ý rõ ràng.
- Evidence: màn hình kiểu terminal (`$ aws ...` + output JSON), exit code, region, thời gian; thêm file `_aws.txt`.
  Access key / secret / session token được che.

### 6.4 Bảo mật

Header `authorization` / `cookie`, các field `password`, `token`, `secret`, `api_key`… và AWS key luôn được thay bằng `***`
trong ảnh, file JSON/CSV/TXT và report (việc kiểm tra vẫn dùng giá trị thật).

## 7. File kết quả theo định dạng input (tự động)

| Input | File xuất trong `report/` |
|---|---|
| Excel `.xlsx` | `testcase_results.xlsx` — bản sao file gốc + thêm cột *Execution Status, Actual Result, Failure/Block Reason, Evidence, Executed At* (ô status tô màu) + sheet *Execution Summary* và *Step Results* |
| CSV | `testcase_results.csv` (giữ nguyên cột gốc + cột kết quả) và `testcase_results.xlsx` |
| Markdown | `testcase_results.md` — từng testcase kèm status, actual result, bảng step, link evidence |
| JSON | `testcase_results.json` — object gốc + các field kết quả |

Luôn có thêm `index.html`, `summary.md`, `results.json`.

## 8. Trạng thái testcase

| Status | Ý nghĩa |
|---|---|
| **PASS** | Tất cả expected result đã được kiểm tra và đúng |
| **FAIL** | Ít nhất một expected result không đạt |
| **BLOCKED** | Không thể chạy tiếp do thiếu điều kiện tiên quyết, thông tin, account, môi trường lỗi — hoặc expected result không kiểm tra tự động được |
| **SKIPPED** | Cố ý không chạy trong lần này |
| **NOT RUN** | Chưa được chạy |

- Status được ghi ở cả **cấp testcase** và **cấp từng step**, kèm actual result và lý do lỗi.
- Playwright thao tác xong **không đồng nghĩa PASS** — phải có bước kiểm tra expected result.
- Step lỗi → các step sau ghi NOT RUN. Lỗi ở phần precondition/setup → BLOCKED.
- Phân biệt rõ: **FAIL** = ứng dụng sai so với expected; **BLOCKED** = không thể kiểm tra được.

## 9. Chỉnh kết quả sau khi kiểm tra thủ công

Nếu cần đổi status sau khi tự xem evidence (ví dụ step "not verified" đã được người kiểm tra xác nhận):

1. Sửa `report/results.json` (trường `status`, `actual`, `reason` của step).
2. Chạy lại để cập nhật tất cả report:

```bash
node F:/Vietlink/agent/Agent-AI-test/windows/skills/playwright-runtest-evidences/scripts/regenerate-report.js "<đường dẫn result_runtest_ddmm_hhmm>"
```

## 10. Lệnh tiện ích

```bash
# Xem testcase được đọc ra như thế nào (kiểm tra file trước khi chạy)
node F:/Vietlink/agent/Agent-AI-test/windows/skills/playwright-runtest-evidences/scripts/parse-testcases.js "<file testcase>"
```

Mẫu script chạy test cho AI: `templates/run-template.js`.

## 11. Mẹo để file testcase đọc chính xác

- Có một dòng header gồm ít nhất *Test Case ID* (hoặc *Title*) và *Steps* / *Expected Result*. Header có thể nằm ở dòng bất kỳ trong 30 dòng đầu, mỗi sheet có header sẽ được đọc.
- Steps và Expected result đánh số `1. … 2. …` trong cùng ô → được ghép theo từng step.
- Kiểu "một step mỗi dòng" (ID chỉ ghi ở dòng đầu hoặc ô merge) cũng được hỗ trợ.
- Markdown: dạng bảng, hoặc dạng heading `## TC1897_001: Title` với các mục `Preconditions:`, `Steps:`, `Expected Result:`.

## 12. Cấu trúc skill

```text
playwright-runtest-evidences/
├── SKILL.md                 ← hướng dẫn cho AI
├── guide.md                 ← tài liệu này
├── package.json
├── lib/
│   ├── index.js
│   ├── testcase-parser.js   ← nhận diện định dạng + đọc testcase
│   ├── runner.js            ← chạy case/step, status, video, evidence
│   ├── highlight.js         ← overlay highlight + nhãn case/step
│   ├── backend/             ← api.js, db.js, aws.js, checks.js, render.js (kiểm tra API/DB/AWS + dựng evidence)
│   ├── reporters.js         ← evidence-report, index.html, summary.md, results.json, export
│   ├── deps.js              ← nạp thư viện từ lib/vendor/ (không cần npm install)
│   ├── screencast-recorder.js ← quay video không cần ffmpeg
│   └── vendor/              ← playwright-core, exceljs.js, webm-muxer.js (đóng gói sẵn)
├── scripts/
│   ├── parse-testcases.js
│   ├── regenerate-report.js
│   ├── db-profile.js        ← tạo / kiểm tra / test file kết nối DB (không in giá trị)
│   ├── build-vendor.js      ← (bảo trì) cập nhật lib/vendor/
│   └── build-plugin.js      ← (bảo trì) tạo bản plugin để lưu lên account Claude
└── templates/
    └── run-template.js
```
