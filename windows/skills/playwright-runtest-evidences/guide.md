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

### Key AWS: nhập trong Chrome, không cần assume role trước

- Khối key SRE gửi (`export AWS_ACCESS_KEY_ID=…` … `export AWS_SECURITY_TOKEN=…`) **chính là key tạm thời của role
  đã assume**, nên không có bước assume role riêng.
- Không cần chuẩn bị gì: tới bước AWS đầu tiên, nếu máy chưa có key, Chrome mở form **"Nhập AWS key (assume role)"**.
  Dán nguyên khối rồi nhấn **Enter**. Form tự chạy `aws sts get-caller-identity`, hiện ARN `assumed-role/<TênRole>`,
  rồi run chạy tiếp. Các case sau dùng lại key đó; hết hạn thì form hỏi lại.
- Không cần `export` trong Terminal, không gửi key qua chat. Key chỉ giữ trong bộ nhớ của lần chạy.
- Máy đã có credentials (ví dụ `aws sso login`, profile trong `~/.aws/config`) thì run dùng luôn, không mở form.

### Kết nối DB: nhập trong Chrome lần đầu

- Mỗi dự án / môi trường đặt một **tên kết nối**, ví dụ `nikkol-stg`.
- Tới bước DB đầu tiên, nếu chưa có thông tin, Chrome mở form **"Kết nối DB"**: Loại DB (PostgreSQL / MySQL /
  MariaDB), IP, Port, Tên DB, User, Password / token, SSL. Có DBeaver thì chọn kết nối để tự điền IP / Port / Tên DB
  (không lấy user / password của DBeaver).
- Nhấn **Enter**: kết nối được kiểm tra (`SELECT 1`), sai thì hỏi lại (giữ nguyên những gì đã điền, trừ password).
- **Lưu ở đâu:** IP, port, tên DB, loại DB, user, SSL lưu vào file kết nối trên máy này:
  - Windows: `C:\Users\<tên user>\.playwright-runtest-evidences\db-<tên kết nối>.env`
  - macOS: `/Users/<tên user>/.playwright-runtest-evidences/db-<tên kết nối>.env`
  File nằm ngoài repo và project, không đồng bộ qua Git / plugin. **Password / token không lưu** (`DB_PASSWORD`
  luôn trống), chỉ giữ trong bộ nhớ của lần chạy.
- Lần chạy sau: form đã điền sẵn, chỉ cần nhập password. Password đổi / hết hạn giữa chừng: form hỏi lại.

### Key AWS / database hết hạn giữa chừng

Key AWS tạm thời hoặc mật khẩu / token DB (PostgreSQL, MySQL…) thường hết hạn khoảng 1 tiếng sau khi dùng:
- **Chỉ khi AWS hoặc DB báo key hết hạn / bị từ chối**, Chrome mới mở form **nhập key mới**. Key không hết hạn thì
  dùng bình thường, **không bao giờ bị hỏi lại** (không hỏi theo giờ).
- Dán key mới rồi nhấn **Enter**:
  - DB: mật khẩu / token mới.
  - AWS: dán **nguyên khối SRE gửi, 1 lần** rồi Enter, ví dụ:
    ```
    export AWS_ACCESS_KEY_ID=...
    export AWS_CREDENTIAL_EXPIRATION=...
    export AWS_DEFAULT_REGION=...
    export AWS_REGION=...
    export AWS_SECRET_ACCESS_KEY=...
    export AWS_SECURITY_TOKEN=...
    ```
    Cũng nhận dạng `set`, `$Env:`, dòng trong file credentials, hoặc JSON của assume-role.
- Key được kiểm tra trước (sai thì form hỏi lại). Đúng thì **bước đang chạy được chạy lại và testcase chạy tiếp**.
  Notes của case ghi lại việc này.
- **Key không được lưu**: chỉ giữ trong bộ nhớ của lần chạy đó. Không ghi vào file kết nối DB, `~/.aws`, script,
  report, evidence, log, và không gửi qua chat. Key cũ đã hết hạn cũng không giữ lại. Lần chạy sau dùng lại cấu hình của bạn.
- Bấm **Bỏ qua**, đóng cửa sổ, hoặc không nhập trong 15 phút → bước đó **BLOCKED**. Các case sau dùng cùng key cũng
  BLOCKED, không hỏi lại. Khi có key mới, chạy lại các case đó theo số thứ tự.

## 3. AI sẽ làm gì

| Bước | Nội dung |
|---|---|
| 1. Nhận diện & đọc testcase | Tự phát hiện định dạng, đọc Test Case ID, Title, Precondition, Steps, Test data, Expected result. Header tiếng Anh / Việt / Nhật đều được |
| 2. Phân tích trước khi chạy | So testcase với requirement/spec và source code (nếu có). Báo cáo điểm không khớp, thiếu thông tin, case không tự động hoá được **trước khi chạy**. Nếu thiếu requirement/source code thì vẫn chạy và ghi rõ giới hạn phân tích |
| 3. Chuẩn bị | Lấy URL, account (không in mật khẩu ra), dò locator và các API mà màn hình gọi. Nếu có DB: hướng dẫn bạn điền file kết nối rồi test kết nối. Nếu có AWS: xác nhận role bạn đã assume |
| 4. Chọn evidence | AI tự quyết định chụp ảnh ở bước nào, highlight phần tử nào |
| 5. Chạy test | Mỗi testcase một browser context + **một video riêng** |
| 6. Xem lại kết quả | Phân biệt lỗi sản phẩm (FAIL) với lỗi môi trường (BLOCKED) / lỗi script (sửa và chạy lại) |
| 7. Báo cáo | Tóm tắt số OK/NG/BLOCKED/In progress/Q&A/CNT/Retest, file test_report.xlsx, danh sách case lỗi kèm đường dẫn evidence |

> ⚠️ File testcase gốc **không bao giờ bị sửa**. Expected result không bị thay đổi theo suy đoán — nếu thấy
> không khớp với requirement/source code, AI chỉ **báo cáo**, vẫn chạy theo expected result đang ghi.

### Chỉ cần đưa testcase — AI tự làm phần còn lại

- **Bước thiếu hoặc khó hiểu:** AI mở màn hình, đọc DOM để tìm field, block, dropdown, lịch chọn ngày, button rồi tự làm
  bước còn thiếu. Kết quả mong đợi giữ đúng như testcase; đúng → **PASS**, và report ghi rõ các thao tác **"Inferred"**
  (tự suy ra) để bạn xem lại. Chỉ BLOCKED khi trên trang không có cách làm.
- **Dữ liệu test:** giá trị cố định, **tiếng Anh có nghĩa**, giống dữ liệu thật — không random. Mọi ô AI nhập dữ liệu đều **bắt đầu bằng**
  dấu **VL Test** theo dạng ô cho phép:

  | Loại ô | Ví dụ |
  |---|---|
  | Chữ (tên, tiêu đề, địa chỉ, ghi chú…) | `VL Test Customer feedback about delivery` |
  | Email | `vltest.john.smith@example.com` |
  | URL | `https://example.com/vl-test/shop` |
  | Số, số điện thoại, ngày, mã có định dạng | giá trị hợp lệ, không thêm chữ (ô không nhận chữ) |

  Ô đăng nhập và ô tìm dữ liệu có sẵn không thêm VL Test.
- **Test độ dài (max-1, max, max+1, text rất dài):** nhập **câu văn tiếng Anh đúng ngữ pháp, đúng n ký tự**
  (`ev.fillLength`), không lặp 1 ký tự kiểu "aaaa…". Ảnh evidence khoanh ô đang test kèm số ký tự, report ghi ô giữ
  lại bao nhiêu ký tự (ô có maxlength sẽ cắt max+1). Cần test tiếng Nhật thì ghi trong prompt.
- **Tốc độ chạy:** mặc định x1.5. Muốn đổi thì ghi luôn trong prompt, ví dụ `chạy testcase ... speed: 1.25`
  (hoặc `speed: 1` = tốc độ cũ, `speed: 1.5`, "chạy chậm" = 1). Chạy tay: `node run_case.js --speed 1.25`.
  Đầu mỗi lần chạy có dòng `⏱️  Speed x1.25` để biết đang chạy tốc độ nào.
- **Evidence xem kịp:** thao tác có thể nhanh, nhưng chọn data (select, ngày, option, radio, checkbox) giữ giá trị
  đã chọn trên màn hình ~1 giây, chuyển tab giữ nội dung tab mới ~1,2 giây, mở tab trình duyệt mới cũng dừng ~1,2 giây —
  không bị speed rút ngắn, để người xem video kịp thấy. Đổi bằng `viewHold: { tab: 1500, select: 1200 }`.
- **Tự chạy lại khi timeout:** case NG vì timeout / không thấy phần tử sẽ tự chạy lại tới 5 lần (chậm hơn, chờ lâu hơn);
  pass ở lần sau → OK (ghi chú "Passed on attempt N"). Giá trị sai → chạy lại 1 lần để xác nhận. Vẫn NG sau 5 lần
  với script đúng → bug. Mỗi step lỗi lưu `diagnosis/step_NN_page.yml` (trang lúc lỗi) để phân biệt script sai / bug.
- **Chờ trang load hết mới test:** sau khi mở trang và sau mỗi click, tự chờ trang load xong (load, network xong,
  không còn spinner / loading / skeleton, font đã load, DOM không còn thay đổi) rồi mới thao tác / kiểm tra.
- **NG do app sai ghi rõ lý do:** cột Notes và các report ghi "NG - product issue, not a script error: ... expected ...
  Actual ..." để không ai hiểu nhầm là lỗi test.
- **Bị dừng giữa chừng (tắt nhầm, lỗi, hết token):** mỗi lần chạy có `RESUME.md` trong folder kết quả (case nào xong,
  case nào chưa, ghi chú của AI, lệnh chạy tiếp) và bản copy script `script/run_all.js`. Mở session mới và gõ
  "chạy tiếp" — AI chỉ đọc RESUME.md (không đọc lại dữ liệu cũ) rồi chạy `node "<folder kết quả>/script/run_all.js" --resume`:
  case đã xong giữ nguyên, chỉ chạy case còn lại. Tự chạy tay cũng được bằng đúng lệnh đó.
- **Chạy lại case theo yêu cầu:** nói "chạy lại case số 5" hoặc "chạy lại case 1, 2, 5, 6, 10, 20" (số thứ tự trong
  file testcase, dải `3-7`, hoặc ID). Dùng script đã lưu, chạy lần lượt trong cùng folder kết quả mới nhất, các case
  khác giữ nguyên kết quả, report được làm lại, evidence cũ chuyển vào `attempts/before_rerun_…`. Muốn folder mới thì
  thêm `--new`. Tự chạy: `node scripts/rerun-case.js <file testcase> 1,2,5`.
- **Đổi ngôn ngữ trước tiên:** test tiếng Anh thì đổi sang tiếng Anh trước mọi thao tác rồi mới test, tiếng Nhật cũng
  vậy. Đổi qua menu thì script gọi `ev.switchLanguage(...)` ngay sau khi mở trang; thao tác khác trước đó = lỗi script
  (tự sửa). Không đổi được ngôn ngữ → BLOCKED cho ngôn ngữ đó.
- **BLOCKED chỉ dùng cho case không chạy được / không đụng tới được** (không có tài khoản, môi trường lỗi…), không bao
  giờ thay cho NG. Case đã chạy và NG thì giữ NG, kể cả khi lần chạy lại bị chặn (vd. bản ghi lần trước đã tạo) —
  evidence lần bị chặn để trong `attempts/`, lý do ghi ở Notes.
- **Đa ngôn ngữ:** web / app có nhiều ngôn ngữ thì mỗi testcase chạy cho từng ngôn ngữ (evidence tách folder `ja/`,
  `en/`, `vi/`; NG ở ngôn ngữ nào ghi rõ `[VI] …`). Ngôn ngữ lấy từ dòng `Languages: JA, EN, VI` trong testcase, spec,
  hoặc `scripts/detect-languages.js <url> --src <source>` (tự tìm menu ngôn ngữ, ?lang=, /ja/, file locale).
- **Lỗi script không lên report:** lỗi code / locator sai thì AI tự sửa script và chạy lại đúng case đó trong cùng
  folder kết quả (`resume` + `redo`), report chỉ còn kết quả thật. Toast hiện nhanh: `ev.expectToast`.
  Highlight vùng đang click / nhập / kiểm tra vẫn hiện trong video và trong ảnh để người xem biết đang check vùng nào.
- **Chạy thử script trước khi chạy thật:** AI chạy thử nhanh (headless, không lưu evidence) để tìm lỗi script (sai
  locator, lỗi code, step chưa có check), tự sửa và chạy thử lại tới khi script chạy được, xong mới chạy testcase thật.
  Chạy thật mà script lỗi → tự sửa và chạy lại case đó tới khi chạy được. Script đúng mà app sai → NG (bug).
- **Script của từng case:** sau khi chạy, mỗi folder `evidences/case_XX_<ID>/` có `script/run_case.js`. Mở bằng IDE
  (VS Code: F5) hoặc chạy `node run_case.js` là chạy lại đúng case đó; `--script-check` để chạy thử, `--headed` để
  xem browser. File này đã được chạy thử độc lập lúc tạo; không chứa mật khẩu / token (Basic Auth hỏi trong browser).
- **Selectbox / chọn ngày:** chọn đúng giá trị testcase yêu cầu (không chọn ngẫu nhiên).
- **Form nhiều block:** điền **đủ mọi block** và mọi field bắt buộc (kể cả field testcase không nhắc) để form hợp lệ.
- **Button:** mỗi màn hình được kiểm tra **tất cả button** (hiển thị, nhãn, bật/tắt) kèm ảnh khoanh từng button; button
  testcase nhắc tới thì bấm và kiểm tra kết quả. Button nguy hiểm (xoá, thanh toán…) chỉ bấm khi testcase yêu cầu.

### Số thứ tự của folder / file không bao giờ quay lại

- Mọi folder / file đánh số theo lần chạy hoặc lần tạo (bug `bug_<k>` / `bug_<k>_retest`, `result_runtest_…_<k>` trong cùng
  phút, `final_report_…_<k>.xlsx`, file request trong `api-test-data`, `run <N>` của browser check, `happycase_<N>.xlsx`…)
  luôn **tăng tiếp**. Bạn xoá folder lần 1 hay lần mới nhất thì lần sau vẫn lấy số kế tiếp, không dùng lại số đã xoá,
  nên không lẫn bản mới với bản cũ.
- Số lớn nhất đã dùng được nhớ trong file ẩn nhỏ: `.runtest-seq.json` (cạnh file testcase), `.run-seq.json` (folder
  host của browser check), `.testcase-seq.json` (folder chứa file testcase xuất ra). **Đừng xoá các file này.**

### Data test số lượng lớn (tự insert, không xoá)

- Testcase cần nhiều dữ liệu (phân trang, tìm kiếm / lọc / sắp xếp, export, tổng số…) mà môi trường chưa có thì AI
  **tự tạo dữ liệu rồi chạy test**, không cần hỏi.
- Mọi giá trị chữ **bắt đầu bằng "VL Test"**, sau đó là từ tiếng Anh có nghĩa, giống dữ liệu tạo trên CMS:
  `VL Test Golden Harbor Update 001`, `VL Test Emma Brown 001`, `vltest.emma.brown.001.k7q2@example.com`.
  Mỗi lần chạy dùng bộ từ khác nên không trùng dữ liệu cũ.
- Tạo qua API / CMS nếu số lượng ít; qua DB (INSERT) nếu số lượng lớn hoặc không có API. Chỉ INSERT dòng mới, không
  sửa / xoá dữ liệu có sẵn. **Không bao giờ chạy trên production** (kết nối / host / URL có chữ prod, production, prd, live).
- **Dữ liệu không bị xoá** để sau này truy vết evidence. Evidence chỉ lưu **câu query**: file `step_NN_bulk_<bảng>.sql`
  (toàn bộ câu INSERT kèm giá trị, chạy lại được, và câu SELECT để tìm lại trong DBeaver) và file Excel
  `step_NN_bulk_<bảng>.xlsx` (các dòng đã tạo). Không chụp ảnh, không ghi Notes.

### Data test API và AWS

Trong folder kết quả có thêm (cây folder giống `evidences/`, mỗi case một folder `case_XX_<TestCaseID>`):

```
result_runtest_ddmm_hhmm/
├── evidences/case_01_TC_xxx/ …
├── aws-test-data/case_01_TC_xxx/customers_vltest.csv     file đem upload bằng AWS CLI
└── api-test-data/
    ├── case_01_TC_xxx/01_step1_POST_api_login.json        request đã gửi (đã che mật khẩu/token)
    ├── case_01_TC_xxx/curl.txt                            cURL của các API trong case đó
    ├── postman/  (collection + environment)                → import vào Postman (Windows)
    ├── bruno/<tên file testcase>/  (+ .env)                → mở bằng Bruno trên VS Code (Windows) / Bruno app (Mac)
    └── README.md
```

- **AWS:** file upload được sinh theo testcase, hoặc theo file mẫu bạn đưa lúc test. File được **kiểm tra trước khi
  upload** (đúng cột, số dòng, đọc được…). Sai thì case BLOCKED và không upload gì.
- **API:** collection sinh tự động từ các API đã chạy. Bruno/Postman có sẵn assert lấy từ kết quả mong đợi.
- **cURL:** mỗi case có `curl.txt` chứa lệnh cURL của các API trong case đó. Giá trị bảo mật là biến `${PASSWORD}`…,
  chạy `set -a; . "../bruno/<tên>/.env"; set +a` trước (bash/zsh trên Mac, Git Bash trên Windows) rồi copy lệnh để chạy.
- **File `.env`** (trong `bruno/<tên>/`): giá trị thường (BASE_URL, email, mã sản phẩm…) đã điền sẵn. **Giá trị bảo mật
  (username, password, token, key…) để trống — bạn tự điền.** Postman: điền cùng tên biến trong environment.
  Không commit/chia sẻ file `.env` sau khi đã điền.

### Test AWS — evidence bắt buộc của mỗi case

| Evidence | Nội dung |
|---|---|
| File upload | File data test (đã kiểm tra trước khi upload) trong `aws-test-data/case_XX_<ID>/` |
| Upload lên S3 | Log lệnh upload + object trên S3 (dung lượng khớp file gốc). Upload là thao tác ghi nên AI hỏi bạn trước |
| Lambda | Log CloudWatch: START → END/REPORT, thời gian chạy, không có ERROR; file `.log` đầy đủ |
| Batch | Job được tạo sau khi upload → RUNNING → SUCCEEDED/FAILED (lịch sử từng lần kiểm tra) + log của job |
| DB | DynamoDB (item) và MySQL/PostgreSQL (cùng kết nối bạn dùng trong DBeaver) |
| Timeline | Trong evidence-report: giờ upload → Lambda → Batch |

Lấy kết nối DB từ DBeaver: `node scripts/db-profile.js dbeaver` (xem danh sách) rồi
`node scripts/db-profile.js dbeaver "<tên kết nối>" <tên>`. Host/port/database được copy, **username/password để trống
cho bạn tự điền**.

### Kiểm tra DB sau khi tạo/sửa dữ liệu

Khi testcase yêu cầu kiểm tra DB sau bước tạo/sửa dữ liệu (submit UI, tạo trên CMS, gọi API, import qua AWS), AI
**tự viết câu query** để kiểm tra bản ghi và lưu vào evidence:
- `evidences/case_XX_<ID>/queries.txt`: tất cả câu query (SQL và DynamoDB) của case đó, **theo thứ tự chạy**.
- Mỗi câu SQL có thêm file `.sql` (mở trong DBeaver để chạy lại), `.csv`, `.json` và ảnh kết quả. Cột nhạy cảm
  (token, password…) bị che `***`.

### Tạo trên CMS → kiểm tra Frontend (chỉ khi testcase yêu cầu)

Chỉ làm khi step hoặc expected result của testcase có nhắc tới Frontend (website, trang public, app…), áp dụng cho cả
testcase CMS, API và AWS. Không nhắc thì bỏ qua.

| Mục tiêu | Skill kiểm tra |
|---|---|
| Data trong list của CMS | Tìm đúng dòng vừa tạo (VL Test), kiểm tra từng cột (tiêu đề, trạng thái, ngày…), khoanh dòng trong ảnh |
| Data ngoài Frontend | Mở trang ngoài như khách (không đăng nhập CMS), tìm đúng bài/bản ghi vừa tạo |
| API trả về đúng | Payload + response của API trang ngoài gọi, response phải chứa bản ghi vừa tạo |
| UI hiển thị đúng / có lỗi không | Giá trị hiển thị đủ; không có `undefined`, `null`, `NaN`, `[object Object]`, `Invalid Date`, `{{ }}`, lỗi font; không ảnh hỏng, không bị cắt chữ, không tràn ngang; không lỗi console/JS/API 4xx-5xx (lưu `page-errors.txt`). Chỗ lỗi được khoanh đỏ |
| Dữ liệu khớp nhau | Một bảng so sánh từng field giữa CMS / API / Frontend / DB |

### Upload file (ảnh, gif, tài liệu…)

Khi dữ liệu tạo trên CMS/UI có upload file, AI lấy **định dạng cho phép và giới hạn dung lượng từ yêu cầu/testcase**, rồi
**tự sinh file** để upload (mở được thật, có chữ "VL Test"), lưu ở `upload-test-data/case_XX_<ID>/`:

| Nhóm file | Kỳ vọng |
|---|---|
| Mỗi định dạng được phép (vd: jpg, png, gif động) | Được chấp nhận |
| Mọi định dạng khác (pdf, txt, svg, webp, bmp, docx, xlsx, csv, zip, html, php, js…) | Bị từ chối |
| Đuôi viết hoa (`.JPG`), tên file tiếng Nhật | Được chấp nhận |
| Đúng bằng giới hạn dung lượng | Được chấp nhận |
| Vượt giới hạn 1 byte, file 0 byte | Bị từ chối |
| File text đổi đuôi thành `.jpg`, đuôi kép `.jpg.php` | Bị từ chối |

Mỗi file có 1 ảnh evidence (khoanh ô upload + preview hoặc thông báo lỗi) và 1 dòng kết quả ghi cả thông báo màn hình
hiển thị. Định dạng không tự sinh được (video, heic…) sẽ ghi chú trong report để bạn đưa file mẫu.

### Định dạng testcase đọc được

| Nguồn | Ghi chú |
|---|---|
| Excel `.xlsx/.xlsm`, LibreOffice `.ods` | Đọc mọi sheet |
| CSV / TSV | |
| Markdown `.md`, `.txt` | Dạng bảng hoặc từng mục `## TC_ID: tiêu đề` |
| Word `.docx` | Bảng và tiêu đề trong file Word |
| HTML `.html` | Trang xuất từ Confluence, Google Docs, trang web đã lưu |
| JSON | |
| **Backlog Documents / Wiki** | Đưa link hoặc ID, AI đọc qua Backlog MCP (chỉ đọc), lưu thành `<tên>.backlog.json` trong folder testcase của dự án rồi chạy; folder kết quả nằm cạnh file đó |
| File đính kèm trên Backlog (Excel/Word) | Tải về folder testcase rồi chạy |

Không đọc trực tiếp: `.xls` (cũ), `.doc`, `.pdf`, `.numbers` → lưu lại thành `.xlsx` / `.docx` / `.md`. Google Sheets → tải về `.xlsx`.

### Case nào được chạy (cột Status / Bug trong file testcase)

Áp dụng cho mọi lần chạy, mọi loại testcase (UI, CMS, API, AWS):

| Status (hoặc cột Bug) | Kết quả |
|---|---|
| Open / In progress / để trống (未実施, 実施中, Đang test…) | **Chạy test** |
| Blocked | Không chạy → **BLOCKED** |
| CNT (Could Not Test) | Không chạy → **CNT** |
| Q&A / chờ confirm (確認待ち…) — chờ PM hay Mediba trả lời | Không chạy → **Q&A** |
| Có bug (status Bug / Fail / NG / Reopen / Resolved / Fixed / Retest, hoặc cột Bug có mã bug) | Không chạy → **Retest** — chạy khi bạn yêu cầu **retest** (một vài case hoặc tất cả) |
| Pass / OK / Done / Closed | Không chạy → **OK** (đã xong) |
| Giá trị khác | Không chạy → **CNT**, Notes ghi rõ giá trị |

**Cột Notes**: lý do của case BLOCKED / In progress / Q&A / CNT / Retest được ghi ngắn gọn, rõ ý (tiếng Anh) vào **chính cột Notes có sẵn
của testcase** (Notes / Remark / Comment / 備考 / Ghi chú) trong file kết quả xuất ra (file gốc không bị sửa), không thêm cột
trùng. Note cũ được giữ, lý do thêm vào dòng mới, ví dụ `[CNT] No iOS 16 device available`. Chỉ file không có cột Notes
mới được thêm cột `Notes`.

Status mặc định để trống (= chạy). Sau khi chạy, PM/dev báo case nào **Blocked / CNT / Q&A / có bug** thì bạn báo trong chat
**kèm lý do** (ví dụ "TC_007 CNT vì không có máy iOS 16"), lần chạy sau AI không chạy các case đó và ghi lý do vào Notes — **không sửa file testcase**. File không có cột Status thì chạy hết. Report ghi lý do skip của từng case. File Markdown: dòng `**Status:** Blocked`
hoặc `**Bug:** PRJ-12` trong phần của case cũng được hiểu như vậy.

### Happy case và Full regression

| Chế độ | Case error message trong file testcase |
|---|---|
| **Happy case** (mặc định) | Không chạy — tự đánh dấu CNT kèm lý do. Muốn chạy thì bạn yêu cầu thêm khi chạy happy case |
| **Full regression** | Chạy hết, kể cả error message của dữ liệu tạo từ CMS, UI, API, AWS |

- Chỉ chạy **các case có trong file testcase** — không tự thêm luồng hay case lỗi ngoài testcase.
- Case error message được nhận biết từ expected result ("error", "is required", "invalid", "not allowed", "422", エラー,
  必須, lỗi, bắt buộc…). "Không có lỗi" / "without errors" không tính là case lỗi.
- UI/CMS: kiểm tra đúng câu thông báo lỗi, khoanh ô nhập và thông báo, và xác nhận dữ liệu **không** bị lưu.
- API: status 4xx (hoặc đúng status trong testcase) + câu thông báo trong response; lỗi 5xx là FAIL.
- Report ghi rõ chế độ đã chạy (Test scope).

### Khi case bị FAIL — bug để log lên Backlog

Case fail 1 lần là dừng và ghi bug ngay, vào folder `bug` nằm cạnh file testcase:

```text
Testcases/bug/case_03_TC1897_003/
├── bug_1/                 ← lần đầu fail (+ retest_checklist.md: các điểm cần check lại khi retest — chỉ cho QC, không đưa lên Backlog)
├── bug_2_retest/          ← retest lần 2 vẫn fail (bug_3_retest, bug_4_retest…)
│   ├── bug_TC1897_003.txt ← TITLE + nội dung để copy-paste + danh sách file đính kèm
│   └── TC1897_003_*       ← ảnh, video, log, DB, API dẫn tới bug
```

- Title: `[Bug][<màn hình>][<chức năng>][<nền tảng>] <mô tả>` (không ghi mã SCR- / MSG- / CHG- / API-). Nền tảng PC: `PC - Windows - Chrome`; Mobile/Tablet: `Android/ iOS`.
- Nội dung theo mẫu Backlog (概要, 発生日時, 対象ページ・機能 = màn hình + URL, 発生内容, 再現率 `100% (3/3)`, 前提条件 DEV/STG/LOCAL,
  手順, 期待結果, 再現環境 có version browser + OS, hoặc thiết bị + OS version).
- **Không ghi mã tài liệu** trong ticket / comment (SCR-, MSG-, CHG-, API-, OQ-, số thứ tự field…), không ghi nhãn nội bộ của
  script (D1, LG1, {RUN}) và mã testcase (chỉ nằm trong tên file ảnh; mã testcase nằm ở khối INTERNAL cuối file, không copy).
  Thay bằng tên màn hình, nhãn field / nút, nguyên văn message trong ngoặc kép, `METHOD /path`, mã record thật của lần chạy.
  Ngoại lệ: giá trị API thật sự trả về thì để trong ngoặc kép và giải thích bằng lời. Các mã trên chỉ là ví dụ — dùng mã
  tài liệu của dự án (`--ids`).
- **発生内容 = 2 dòng**: Occurred in … step N / một câu cái gì sai; rồi dòng nền tảng + ảnh. Không có dòng `Expected:`
  (期待結果 bên dưới đã nói). `Please check:` chỉ thêm khi chỗ cần xem không rõ. Điều AI còn nghi ngờ (có thể false
  positive, dữ liệu cần kiểm lại) ghi 1 dòng `Note for QC: …` — **xoá dòng này trước khi log** lên Backlog.
- **期待結果** chỉ một câu: **kết quả đúng trước, thao tác sau** — `<cái gì hiện ra / xảy ra>, when <thao tác của user>.`
  (vd. `"Deleted." is shown and the row disappears, when [Delete] is clicked and confirmed.`). Không ghi "After the fix:",
  không mở đầu bằng "When …,", không chép khối expected của testcase, không ghi "at step N". Câu tự sinh chỉ có phần kết quả —
  AI viết lại sau lần chạy phải thêm ", when …". Danh sách check khi retest ([FE] / [API] …, ← NG) **không nằm trong ticket** mà ở
  `retest_checklist.md` + `bug.json` `retestChecks` trong folder bug — đọc nó trước mỗi lần retest bug đó.
- Viết lại xong thì chạy `node scripts/check-bug-reports.js --testcase <file testcase>` — phải 0 lỗi (title đúng mẫu, không mã ID,
  `bug.json` cùng title, TICKET của retest = title bug_1, ảnh có trong folder + ATTACHMENTS). Cảnh báo "đã PASS ở lần chạy
  mới nhất" = bug đã được fix → không log. Nghi ngờ do script / tool (false positive) thì báo user, không coi là bug.
- Dán title và nội dung lên Backlog, kéo thả các file trong folder vào phần đính kèm → ảnh hiện ngay trong mô tả.
- Retest vẫn còn bug (`bug_2_retest`, `bug_3_retest`…) → **không tạo ticket mới**: file .txt là **comment** cho ticket đã log
  lần đầu (dòng TICKET ghi title của ticket đó), theo mẫu `Hi {dev}-san,` / nội dung / evidence / `Thank you,`.
  Bạn điền tên dev, mention người liên quan, đính kèm file trong folder.

### Chạy lại case FAIL, chạy tiếp khi bị gián đoạn, so sánh với lần trước

- "Retest các case fail" → chỉ chạy lại case **FAIL** của lần chạy trước (case BLOCKED không chạy lại).
- Đang chạy mà bị tắt / lỗi giữa chừng → "chạy tiếp" → chạy nốt các case chưa chạy, cùng folder kết quả.
- Mỗi lần chạy tự so sánh với lần trước: `report/comparison.md` (case mới fail, đã fix, vẫn fail) và
  `report/visual-diff.md` (màn hình thay đổi, có ảnh đánh dấu vùng đổi màu đỏ — chỉ để tham khảo, không đổi status).
- **Lần trước bị bug (NG), lần này đã fix (OK)** → giữ evidence của **cả 2 lần** trong
  `evidences/case_XX_<ID>/bug_vs_fixed/`: `bug_<lần chạy>/` là bản copy evidence lần bị bug (ảnh, video, report),
  `compare.html` đặt 2 video và từng step (status, kết quả, ảnh) cạnh nhau để so sánh, `compare.md` là bản Markdown.
  `report/bug_vs_fixed.md` liệt kê mọi case như vậy; `bug.json` của bug cũ được ghi `fixed: true`. Áp dụng cho
  retest folder mới, chạy lại cùng folder (`--redo` / `rerun-case.js`) và lần chạy thường sau khi dev fix. Chạy lại vì
  sửa script (NG do script) thì không tính là fix. Tắt: `createRun({ fixCompare: false })`.

### Các file thêm trong report

- `report/test_report.xlsx` — **report của lần chạy** để bạn đánh giá: sheet Summary đếm OK / NG / BLOCKED / In progress /
  Q&A / CNT / Retest + pass rate; sheet Report có cột **Reason** (lý do status, trống với case OK), **Evidences** (selectbox
  Done / Not yet, tự chọn sẵn theo kết quả chạy, bạn sửa được), link evidence, link bug report và cột **Backlog bug ticket**
  để bạn tự điền mã ticket sau khi log bug (lần retest sau và report final tự mang theo).
  Lần **retest**: report chỉ liệt kê các case **không phải OK**.
  Mỗi hạng mục là 1 sheet riêng:
  - **Run issues** — mọi vấn đề phát sinh khi chạy: lỗi môi trường / setup, nguyên nhân BLOCKED, bug tìm thấy, lỗi trên
    trang (console error, JS exception, HTTP 4xx/5xx, request lỗi), cảnh báo file testcase, và các vấn đề AI ghi nhận
    (môi trường chậm/sập, account bị khoá, thiếu data, spec không rõ…) — kèm ảnh hưởng và việc cần làm.
  - **Missing testcases** — sau khi đọc toàn bộ DOM màn hình và ticket, những gì chưa testcase nào cover (field,
    button, link, tab, trạng thái, message lỗi, quyền…), kèm testcase đề xuất (Verify …) và mức ưu tiên.
  - **Redundant testcases** — testcase trùng nhau, không kiểm tra gì mới hoặc ngoài scope ticket.
  - 2 sheet Missing / Redundant có cột **Decision** dạng selectbox (Add / Not needed / Ask PM — Remove / Merge / Keep)
    để bạn quyết định rồi tự sửa file testcase (AI không sửa file testcase).
- **Report final của ticket** — khi bạn yêu cầu "export report final": file
  `final_report/final_report_<file>_ddmm_hhmm.xlsx` cạnh file testcase, gồm toàn bộ testcase với kết quả mới nhất qua mọi
  lần chạy (lần đầu + các lần retest), Reason, Evidences, link evidence, bug report, Backlog bug ticket, cột lịch sử từng
  lần chạy (Run 1, Run 2 (retest)…; `-` = lần đó không retest) và sheet tổng hợp.
- `report/evidence.xlsx` — evidence dạng Excel (エビデンス): sheet tổng hợp + mỗi case một sheet, ảnh chèn theo step.
- `report/testcase_suggestions.md` — đề xuất bổ sung testcase (step phải tự suy ra, field / button testcase chưa nhắc).
  File testcase gốc không bị sửa; có thể đưa file này cho skill review testcase.

### Email, đa ngôn ngữ, che thông tin nhạy cảm

- Testcase có yêu cầu gửi email → AI kiểm tra hộp thư test (Mailpit / MailHog của môi trường dev — cần cho AI URL),
  chụp nội dung email làm evidence.
- Testcase yêu cầu kiểm tra ngôn ngữ (JA / EN / VI) → tìm key chưa dịch, chữ chưa dịch, vỡ ký tự, chữ bị cắt.
- Password, token, key quan trọng tự bị che (ô xám "masked") trên ảnh và video. Dữ liệu khác để nguyên.

### Quy tắc rút ra từ dự án thật

> **Chỉ là ví dụ:** tên, mã, prefix, nhãn nút, định dạng ngày trong các quy tắc này lấy từ một dự án mẫu. Khi chạy trong dự án thật, skill luôn dùng giá trị của chính dự án đó (file testcase, spec, tài liệu chia phase, cấu hình, `.claude/qa-kit.overrides.md`); không biết thì hỏi bạn, không chép giá trị ví dụ.

- **NG không bao giờ thành BLOCKED.** BLOCKED chỉ dùng khi case không chạy được (môi trường, data, account, câu hỏi còn mở).
  Lỗi sản phẩm gặp ngay lúc chuẩn bị bước (danh sách rỗng, thiếu nút Xoá…) là **NG**, có bug report.
- **Case tạo / sửa / xoá data không tự chạy lại lần 2.** Chạy lại sẽ thấy record của lần 1 và che mất NG thật.
- **Mỗi case tự tạo data mình sửa/xoá** (mã riêng theo lần chạy `<prefix>-yyyyMMddHHmm-xx`). Script chỉ được
  sửa/xoá record do test tạo; data có sẵn trên môi trường không bao giờ bị đụng.
- **Spec thắng UI:** UI khác spec → NG, Note ghi "UI differs from spec". Màn hình đã build mà spec đổi → chờ dev sửa
  (NT / Block), không NG.
- **Nút của chức năng làm ở phase sau:** hiện màu bình thường, bấm không có gì xảy ra — skill tự kiểm.
- **Ghi kết quả thẳng vào file testcase** (template công ty): lần đầu → Result / Date / PIC; các lần sau chỉ ghi
  Re-test (NG→OK / NG→NG), kết quả đầu không bao giờ bị sửa; file được copy vào `_old/testcase/` trước khi ghi.
  Lệnh: `node scripts/fill-results.js --file <file.xlsx> --auto --pic <tên>` (đóng file Excel trước).
- **Kiểm tra script trước khi chạy** (không mở browser): `node scripts/check-script-steps.js <testcase> <script.js>`.
- **Bug do lỗi script** được đánh dấu "invalid"; `node scripts/bug-cleanup.js --testcase <file>` liệt kê, chỉ xoá khi
  bạn đồng ý.
- **Message và data test lấy từ dự án, không tự bịa.** Mọi message, body giả lập, nhãn, giá trị: tìm trong tài liệu
  trước (change log, định nghĩa màn hình / message, API design, requirement, quyết định trên tracker), rồi tới code
  (file i18n / message, error handler, constant). Ghi nguồn vào `{ source }` của lần chạy (tài liệu + mục, hoặc đường dẫn file); trong Note của testcase thì viết
  bằng chữ dễ đọc, không mã, không tên file (ví dụ "API design, mục mã lỗi"). Tài liệu và code khác nhau → theo
  tài liệu, chỗ khác nhau là một phát hiện. Không tìm thấy → **Blocked – open question**. Giả lỗi mà không có `source` → case BLOCKED.
- **Thao tác DevTools là một bước riêng, có evidence riêng** (giả lỗi server, chặn request, offline, mất response, đổi
  header / cookie / storage): `ev.simulate({ mode, match, status, body, source }, () => ev.click(...))` → ảnh gồm 1. thiết
  lập (giả gì, status, body, nguồn), 2. request thật app đã gửi, 3. app nhận được gì (`net::ERR_…` hoặc response giả),
  rồi 4. ảnh màn hình sau đó. Chế độ: `respond` (không tới server), `block`, `offline`, `drop` (tới server, mất
  response; chỉ tạo record test của chính case), `headers`.
- **Kiểm tra tag script / GA / GTM / pixel trong Elements: so ý nghĩa, không so từng ký tự.** `ev.checkTag(specText,
  { source, placement, network })` → bảng phần quan trọng (src, ID, config, vị trí, chỉ load 1 lần) spec ↔ render, hai
  bản đặt cạnh nhau, node tag được tô sáng. Khác thứ tự thuộc tính, dấu nháy, khoảng trắng, `async=""`, `nonce`,
  `//host`, loader GTM kèm script nó chèn → **không phải bug** (OK, ghi "chỉ khác định dạng"). Sai ID / thiếu config /
  thiếu tag / load 2 lần → NG. Spec không có nguyên văn tag → câu hỏi mở, không đoán.
- Video không còn trắng 4–5 giây đầu (hiện trang "Opening…" trước khi mở app).

### Test trên Mobile / Tablet

Dùng skill **playwright-mobile-evidences**: Android + iOS, điện thoại + tablet, xoay dọc + ngang.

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
Case không chạy (CNT / Q&A / Retest) hoặc BLOCKED trước khi chạy thì không có folder evidence (vẫn có trong report).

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
| Excel theo **template testcase của công ty** (hàng header có *Result* và *Re-test result*, vd file do testcase-generator tạo) | không thêm cột: kết quả ghi vào đúng cột của template với giá trị của template — *Result* `OK` / `NG` / `QA` (Q&A) / `Block` (BLOCKED) / `NT` (CNT, In progress; Retest đang chờ fix = `NG`) / `対象外` (CNT có lý do "out of scope"), *Date*, *Evidences* (folder evidence), cột *Note* kết quả nằm sau Result (lý do). Lần retest: case trước đó NG giữ `NG` ở *Result*, ghi *Re-test result* `NG→OK` / `NG→NG` + *Re-test date*. Cột Note thiết kế không bị đụng. `createRun({ resultFormat: 'columns' })` để quay về kiểu thêm cột |
| CSV | `testcase_results.csv` (giữ nguyên cột gốc + cột kết quả) và `testcase_results.xlsx` |
| Markdown | `testcase_results.md` — từng testcase kèm status, actual result, bảng step, link evidence |
| JSON | `testcase_results.json` — object gốc + các field kết quả |

Luôn có thêm `index.html`, `summary.md`, `results.json`.

## 8. Trạng thái testcase

Report, file kết quả testcase, Excel evidence, test report và console chỉ dùng các status sau (không còn SKIPPED):

| Status | Ý nghĩa |
|---|---|
| **OK** | Tất cả expected result đã được kiểm tra và đúng |
| **NG** | Ít nhất một expected result không đạt — case có bug (có bug report) |
| **BLOCKED** | Không thể chạy tiếp do thiếu điều kiện tiên quyết, thông tin, account, môi trường lỗi — hoặc expected result không kiểm tra tự động được; hoặc PM/dev báo Blocked |
| **In progress** | Chưa test xong — chưa chạy tới trong lần này, hoặc lần chạy bị dừng giữa chừng (chạy tiếp thì thành OK / NG / …) |
| **CNT** | Could Not Test — case không test (CNT trong file, ngoài phạm vi lần chạy, case error message khi chạy happy case) |
| **Q&A** | Đang chờ Q&A / confirm từ PM hoặc Mediba — không chạy |
| **Retest** | Có bug, đang chờ fix — sẽ chạy lại (thành OK / NG) khi bạn yêu cầu retest |

Lý do của BLOCKED / In progress / Q&A / CNT / Retest ghi vào cột Notes và cột Reason của test report. Với file theo template
testcase của công ty, cột Result ghi giá trị của template (OK / NG / QA / Block / NT / 対象外, retest NG→OK / NG→NG — mục 7).

- Status được ghi ở cả **cấp testcase** và **cấp từng step**, kèm actual result và lý do lỗi.
- Playwright thao tác xong **không đồng nghĩa PASS** — phải có bước kiểm tra expected result.
- Step lỗi → các step sau ghi CNT (không chạy tới). Lỗi ở phần precondition/setup → BLOCKED.
- Phân biệt rõ: **FAIL** = ứng dụng sai so với expected; **BLOCKED** = không thể kiểm tra được.

## 8b. Theo dõi thay đổi code / tài liệu của dev → testcase bị ảnh hưởng (theo phase)

- **Hỏi pull trước khi đọc repo:** máy có repo local thì lệnh luôn hỏi "Bạn đã pull code mới nhất về repo local chưa?"
  — chọn **Yes** để chạy tiếp (đọc repo + tài liệu + Backlog / Slack cùng lúc), **No** để thoát ra pull rồi gõ lại lệnh.
  Chạy tay bằng `node … tracker-update.js` trong terminal cũng hỏi y / n như vậy.
- **Không có repo vẫn chạy được.** Nhiều dự án không cho clone repo về máy QA: khi đó tracker đọc **tài liệu của dự án**
  (mọi loại file: md / txt dev đưa, Word, Excel, PowerPoint, PDF, HTML, CSV, JSON, ảnh…) và **Backlog** (issue /
  document / wiki — AI hỏi bạn trước mỗi lần đọc, chỉ đọc). Có repo thì đọc cả code lẫn tài liệu. Thư mục tài liệu đưa
  bằng `--docs` (nhớ lại cho các lần sau); không đưa thì tự tìm thư mục tên documents / docs / spec / design… cạnh thư
  mục test. Bảng change log (dòng bắt đầu bằng mã như CHG-506) → mỗi dòng mới / sửa là một bản ghi; file khác → mỗi file
  thêm / sửa / xoá là một bản ghi, rê chuột vào tên file để xem phần chữ đã đổi. File không lấy được chữ (ảnh, PDF scan)
  vẫn được ghi lại và AI mở file gốc để đọc. AI tách từng ý thay đổi và gán vào testcase / draft, hoặc ghi rõ "không ảnh
  hưởng test — lý do", để không sót ý nào.
- **Link Backlog:** gửi link ticket → AI đọc ticket, toàn bộ comment, và các link / mã Backlog được nhắc trong mô tả hoặc
  comment (ticket khác, wiki, document — một tầng). **Link Slack:** AI đọc tin nhắn và cả thread. Backlog / Slack dùng
  được khi dự án đã setup MCP / connector. Dự án không có Backlog hay Slack vẫn dùng được với connector khác của claude.ai
  (Google Drive, Notion, Confluence…), hoặc bạn chụp ảnh nội dung gửi vào — AI lưu ảnh và chép lại nội dung chữ để lần
  sau so khác biệt. Tất cả lưu trong `test/_tracker_sources/`.

- **Không bao giờ push / commit / pull trong repo sản phẩm.** AI chỉ đọc code bạn đã pull về. Bạn pull xong thì báo
  (ví dụ "đã pull code mới"), AI mới cập nhật.
- **Lệnh cập nhật:** pull tay xong thì gõ **`/qa-change-tracker`** (trên Mac: `/playwright-runtest-evidences:qa-change-tracker`).
  Lần đầu lệnh tạo artifact mới (hoặc dựng web local nếu máy không có artifact claude.ai), các lần sau cập nhật đúng
  artifact / web đó. Không dùng Claude: `node <skill>/scripts/tracker-update.js --test <thư mục test> --serve` (chỉ đọc
  commit + gợi ý case; phần phân tích ảnh hưởng cần Claude).
- **Label của dev** lấy từ repo local: tiêu đề commit `feat(web)`, các commit con trong squash (`feat(api)`…),
  `Refs: NC-xx`, PR #, mã spec `CHG-xxx`. Label đánh trên GitHub PR không có trong git nên không đọc được (AI chỉ đọc repo
  local). Mã dòng của tracker là `UPD-001…` để không trùng mã CHG của spec.
- AI đọc kênh Slack thông báo deploy (nếu có) để biết dev đã deploy commit nào mà máy bạn chưa pull → nhắc bạn pull.
- Mỗi commit của dev là **một dòng**: ID, thời gian (ddmmyy-hh:mm:ss), **Phạm vi FE / BE / AWS tính theo file thật**
  (có cảnh báo khi dev không ghi nhãn hoặc nhãn sai), label của dev (feat(web), NC-xx, PR #), thông tin update (rê chuột
  vào tên file để xem đoạn code), testcase bị ảnh hưởng (sheet + ID; màn hình chưa có testcase thì có testcase draft).
- Trang gồm: chọn phase → Tổng quan / Modules (mỗi nhóm thao tác một tab) / Thay đổi code / Lịch sử / Status; nút
  **← Chọn phase** để quay lại.
  - Dùng chung account claude.ai: trang là **artifact**, xem được trên mọi máy Windows / Mac cùng account.
  - Máy clone từ GitHub: `node <skill>/scripts/tracker-serve.js --test <thư mục test>` → web local giống hệt.
- AI luôn chạy `tracker-check.js` (kiểm tra dữ liệu + mở trang thật ở 1280px và 400px) và sửa xong mới đưa bạn xem.
- Khi có case bị ảnh hưởng, AI hỏi bạn từng thay đổi: sửa testcase? sửa script? chạy lại? — bạn duyệt tay. Bản cũ luôn
  được giữ trong `test/phaseN/update/update_phase_N/_old/` (không xoá). File mới và kết quả chạy nằm trong
  `update_phase_N/` theo cây giống phase.
- Phase chỉ "final" khi bạn báo dev không sửa phase đó nữa.

- **File Q&A của khách** (tên có Q&A / QA list / 質問…) được đọc lại mỗi lần đồng bộ: câu hỏi mới, câu trả lời mới,
  đổi trạng thái thành bản ghi để phân tích ảnh hưởng; trang tracker có mục "Câu hỏi Q&A chờ khách trả lời".
- **Quyết định của bạn trong chat** được lưu vào tracker và hiện ở mục "Quyết định của user".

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

```bash
# Report final cho toàn bộ testcase của ticket (gộp mọi lần chạy + retest)
node F:/Vietlink/agent/Agent-AI-test/windows/skills/playwright-runtest-evidences/scripts/final-report.js "<file testcase>"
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
