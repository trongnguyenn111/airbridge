# Changelog

Định dạng theo [Keep a Changelog](https://keepachangelog.com/). Mốc nào chưa đo
trên Windows/iPhone thật đều ghi rõ.

## [1.3.0] — Chưa phát hành (Unreleased)

> **Trạng thái:** Đang ở working tree chưa commit/tag/phát hành (bản phát hành chính thức gần nhất trên GitHub là **v1.0.1**).
> Kiểm thử tự động chạy trên Linux (**Vitest 86/86**, **smoke HTTP thật 44/44**, đo UI 390px + 1280px bằng Chromium headless);
> **Windows thật, iPhone thật, file `.exe` và GitHub Actions thật vẫn chưa đo** (không khẳng định 100%).
> Khác mạng Internet (P2P/TURN) và AirDrop thật (AWDL) để dành **kế hoạch 2.0** (chỉ có tài liệu thiết kế/nợ, không gắn tính năng giả).

### Added
- **QR Khách gửi file (`apps/server/src/guest.ts`, `GuestApp.tsx`, `GuestAccessSection.tsx`)**:
  - Chủ PC (từ `/desktop` hoặc thiết bị đã ghép) tạo phiên QR khách với thời hạn cấu hình `1–60` phút (mặc định **10 phút**);
    token ngẫu nhiên `crypto.randomBytes(32)` chỉ hiển thị **một lần** lúc tạo, server chỉ lưu băm SHA-256 trong
    `data/guest-sessions.json` (`0600`), thu hồi tức thì (`DELETE /api/guest/sessions/:id`) và tự vô hiệu khi hết hạn (`410`).
  - Trang khách tối giản tiếng Việt nền đen `/guest` (không cần cài app, xóa `?token=` khỏi thanh địa chỉ ngay khi mở):
    CHỈ cho phép gửi file và văn bản vào Hộp thư. Hook `onRequest` chặn `403` mọi yêu cầu mang token khách gọi tới API chủ PC
    (`/api/files`, `/api/inbox`, `/api/clipboard`, `/api/remote`, `/api/devices`, `/api/settings`, `/api/tls/*`, `/ws`, …).
  - Giới hạn mặc định an toàn (cấu hình trong Cài đặt nâng cao): tối đa **50 MB/file**, **200 MB/phiên**, **10 file/phiên**,
    giới hạn tốc độ **10 lần gửi/phút** (`429` + `Retry-After`). Mặc định chế độ **chờ chủ PC duyệt** (`guestAutoAccept: false`):
    file khách nằm tại `data/guest-quarantine/<sessionId>/` ngoài `Downloads/AirBridge` cho tới khi bấm **Duyệt vào Hộp thư**
    hoặc **Từ chối & xóa** (xóa sạch file tạm). File chương trình/script luôn gắn cảnh báo và không bao giờ tự mở;
    path traversal trên tên file khách bị chặn thẳng `400`.
- **Đứt mạng gửi tiếp + kiểm tra file nguyên vẹn SHA-256 (`apps/server/src/resumable.ts`, `apps/web/src/upload-resume.ts`, `sha256.ts`, `packages/shared/src/sha256.ts`)**:
  - Upload theo đoạn nối tiếp (`/api/uploads/init`, `GET /api/uploads/:id`, `PUT /api/uploads/:id/chunk`,
    `POST /api/uploads/:id/complete`, `DELETE /api/uploads/:id`): lưu `.part` tạm tại `data/uploads/`, ngắt giữa đoạn
    tự cắt về mốc offset an toàn gần nhất để gửi tiếp chính xác; client tự đồng bộ vị trí và gửi tiếp khi rớt mạng hoặc sau reload.
  - Thuật toán `IncrementalSha256` (FIPS 180-4) thuần TypeScript 0 dependency, O(1) RAM — chạy được cả trên HTTP LAN nơi
    `crypto.subtle` bị khóa; giới hạn tự tính phía client **256 MB trên di động/Safari** và **512 MB trên máy tính**
    (server luôn tính SHA-256 theo luồng stream cho mọi kích thước file). Download nối tiếp (`download-resume.ts`) bổ sung
    kiểm chứng đối chiếu `X-AirBridge-SHA256` theo luồng.
  - Hiển thị trạng thái kiểm tra nguyên vẹn rõ ràng (`đang kiểm tra` / `đã kiểm tra file nguyên vẹn` / `file bị lỗi khi gửi`)
    trong API, hàng đợi, Hộp thư và lịch sử truyền. File sai mã kiểm tra trả `422` (không báo thành công giả), gắn nhãn rõ
    và giữ riêng an toàn tại `data/checksum-quarantine/`, tuyệt đối không tự xóa.
- **Tùy chọn Bảo mật LAN / HTTPS cục bộ (`apps/server/src/tls.ts`, `docs/lan-https-design.md`)**:
  - Giữ HTTP mặc định kèm ghi chú Wi-Fi nhà; thêm tùy chọn bật/tắt `httpsEnabled` (mặc định TẮT) trong **Cài đặt nâng cao** trên `/desktop`.
    Sinh bộ Local Root CA + chứng chỉ máy chủ ECDSA P-256 X.509v3 (hạn 365 ngày ≤ 398 ngày ATS, SAN IP/localhost) thuần `node:crypto`
    + ASN.1 DER (0 dependency, chạy cả Windows & Linux không cần OpenSSL CLI), mở cổng HTTPS đồng hành `8766` khi bật, cung cấp tải
    `airbridge-local-ca.crt` + hướng dẫn tin cậy từng bước tiếng Việt và cảnh báo giới hạn/rủi ro (chưa đo iPhone thật).
- **Windows tiện tay (`apps/desktop/src/windows-integration.ts`, `apps/desktop/src/main.ts`, `apps/desktop/build/installer.nsh`, `DesktopSendSection.tsx`)**:
  - Thêm API localhost `POST /api/desktop/send` và sự kiện WebSocket `send-to-device` gửi file từ PC sang iPhone đã ghép
    (chọn đích thiết bị khi có nhiều iPhone, thông báo nút **Tải ngay** trên PWA).
  - Electron bổ sung cửa sổ kéo-thả gọn (`?mode=drop`) từ Tray, hỗ trợ `--send-file`, và tùy chọn menu chuột phải Explorer
    **“Gửi sang iPhone (AirBridge)”** qua `HKCU` registry (không cần admin, guard `process.platform === "win32"`, Linux/dev no-op,
    gỡ cài đặt NSIS tự xóa khóa registry qua `customUnInstall`). *Chưa test trên Windows thật.*
- **Tài liệu thiết kế Khác mạng — kế hoạch 2.0 (`docs/remote-access-design.md`)**:
  - Dừng trung thực ở tài liệu thiết kế (nợ cho kế hoạch 2.0 cùng AirDrop thật AWDL, không gắn UI giả, không relay tự bịa):
    phân tích WebRTC/STUN/TURN/CGNAT, so sánh VPN cá nhân (WireGuard/Tailscale) vs tự host Signaling+TURN vs relay dự án,
    chi phí, riêng tư, rủi ro lạm dụng và tiêu chí nghiệm thu.
- **Test v1.3.0**: thêm 10 test Vitest (`apps/server/test/v130.test.ts`: vòng đời/băm SHA-256/hết hạn/thu hồi token khách,
  cách ly quyền 403 trên toàn bộ API chủ + WS, khu cách ly duyệt/từ chối xóa + file thực thi không tự mở, giới hạn dung lượng/số file/rate limit/path traversal thô,
  `IncrementalSha256` khớp `node:crypto`, ngắt giữa chunk + resume + `verified`, sai checksum 422 + cách ly không xóa + download checksum,
  sinh CA/Leaf X.509v3 + bắt tay HTTPS thật, PC→iPhone targeted WS, guard `win32`/HKCU/`--send-file`) và 9 mục smoke HTTP thật →
  tổng Vitest **86/86**, smoke **44/44**.

### Changed
- **Đơn giản hóa & chuẩn hóa UX toàn diện (1.2–1.3)**:
  - Tiếng Việt đời thường trên toàn bộ màn hình chính (bỏ thuật ngữ kỹ thuật như `checksum`, `SHA-256`, `token`, `allowlist`, `rate limit`, `Bearer` khỏi màn hình chính; chỉ để chi tiết kỹ thuật trong phần gấp gọn / **Cài đặt nâng cao**).
  - Gấp gọn các mục nâng cao (quy tắc phân loại Hộp thư chi tiết, giới hạn QR khách, HTTPS cục bộ, nhật ký điều khiển PC/Audit, Phím tắt iOS Shortcuts) vào **Cài đặt nâng cao** trên `/desktop`; mặc định an toàn dùng được ngay.
  - Tổ chức lại `/desktop` gọn gàng (hàng trên: Ghép đôi 3 bước + Thiết bị & nút bật/tắt Điều khiển PC rõ ràng; phía dưới: 4 tab `Hộp thư & Gửi file`, `QR khách`, `Chép & dán`, `Cài đặt`).
  - Tối ưu dùng một tay trên iPhone 390px: thanh điều hướng dưới cùng vừa tầm ngón cái (`min-h-[52px]`), mỗi màn hình một nút chính rõ nhất, điều khiển PC chia 3 chế độ (`Chuột`, `Gõ chữ`, `Slide/Loa`), đồng hồ đếm ngược QR khách nổi bật, xác nhận 2 bước chống bấm nhầm cho hành động nguy hiểm (khóa màn hình PC, tắt/thu hồi QR khách, từ chối/xóa file khách, mở thư mục file chương trình, ngắt ghép đôi).
  - Kiểm chứng bằng Chromium headless ở **390×844** và **1280×900**: 0px tràn ngang, 100% nút chạm ≥44px, chữ chính ≥14px, 0 thuật ngữ kỹ thuật ngoài phần gấp gọn.

---

## [1.2.0] — Chưa phát hành (Unreleased)

> **Trạng thái:** Đã hoàn thiện trong working tree (gộp cùng bản đích 1.3.0 trước khi phát hành);
> mọi kiểm thử tự động chạy trên Linux (**Vitest 76/76** tại mốc này, **smoke 35/35**), **Windows/iPhone thật chưa đo**.

### Added
- **Hộp thư PC thông minh (`apps/server/src/inbox.ts`, `SmartInboxSection.tsx`)**:
  - Tự phân loại file nhận vào 6 nhóm (`Ảnh`, `Video`, `Tài liệu`, `Âm thanh`, `File nén`, `Khác`)
    theo đuôi + MIME; tuỳ chọn tạo thư mục con theo loại và/hoặc theo ngày (`YYYY-MM-DD`) trong
    `Downloads/AirBridge` (mặc định tắt thư mục con để giữ nguyên đường dẫn phẳng cũ); chống path
    traversal và symlink ở mọi cấp đường dẫn (kể cả tên loại/ngày do server sinh).
  - Tùy chọn giữ hoặc bỏ file HEIC gốc sau khi chuyển JPG thành công (`heicKeepOriginal`, mặc định BẬT;
    lỗi chuyển đổi luôn giữ bản gốc), hiển thị trạng thái chuyển đổi trong Hộp thư.
  - Phát hiện trùng file bằng SHA-256 tính theo luồng stream trong lúc ghi (không nạp file lớn vào RAM),
    gắn nhãn "trùng với `<tên file>`", tuyệt đối không tự xóa hay ghi đè file người dùng.
  - Nhận diện file thực thi/script (`.exe`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.sh`, `.js`, `.vbs`,
    `.scr`, `.jar`…): gắn nhãn cảnh báo rõ, KHÔNG BAO GIỜ tự mở và chặn mở trực tiếp qua API (`403`),
    chỉ cho mở thư mục để người dùng tự kiểm tra.
  - Text/link nhận được hiển thị thành thẻ hành động trong Hộp thư: sao chép, mở link (chỉ `http`/`https`;
    `javascript:`/`file:`/`data:` bị từ chối hoặc gắn nhãn chặn), lưu đoạn chữ thành `.txt` vào thư mục
    `Văn bản` khi người dùng bấm. Tự mở link/file **mặc định TẮT**.
  - API Inbox (`/api/inbox`, `/api/inbox/text`, `/api/inbox/:id/save-text`, `/api/inbox/:id/open`,
    `/api/inbox/:id/open-folder`, `/api/inbox/:id/download`) yêu cầu thiết bị đã ghép (hoặc localhost PC),
    kiểm chứng đường dẫn trong thư mục AirBridge và kiểm tra khả năng nền tảng (`PlatformAdapter.openFile`).
  - Giao diện Hộp thư tiếng Việt mobile-first nền đen/Liquid Glass đồng nhất trên cả PWA và `/desktop`:
    lọc theo loại, tìm không dấu, badge trạng thái, khu cài đặt quy tắc, vùng chạm `>=44px`.
  - *Nợ kỹ thuật*: OCR ảnh chụp màn hình chưa làm (không giả lập OCR vì thiếu công cụ nhẹ offline/giấy phép rõ).
- **Điều khiển PC bằng iPhone (`apps/server/src/remote.ts`, `RemoteControlSection.tsx`, `platform.ts`)**:
  - Nâng cấp `POST /api/remote` với schema allowlist cứng trong `@airbridge/shared`: touchpad
    (`mouse-move`, `mouse-click`, `mouse-right-click`, `mouse-scroll`), bàn phím (`keyboard-text` ≤500 ký tự,
    `keyboard-key` allowlist gồm `Enter`, `Backspace`, `Tab`, `Escape`, `Space`, mũi tên, `Home`/`End`/`PageUp`/`PageDown`,
    `F1`–`F12`), trình chiếu (`present-prev`, `present-next`), âm lượng/media và khóa màn hình (`lock`).
  - Bảo mật cứng: tuyệt đối không nhận lệnh shell tuỳ ý, validate chặt giới hạn `dx`/`dy`/cuộn/độ dài chữ,
    chỉ thiết bị đã ghép (`401`) + công tắc `remoteEnabled` mặc định TẮT (`403`), rate limit riêng hai ngăn
    (touchpad 60/s mượt mà, lệnh rời rạc 20/2s chống flood → `429`), audit log tối thiểu (`GET /api/remote/audit`
    localhost-only + structured log ghi thời gian/thiết bị/loại action, tuyệt đối KHÔNG log nội dung chữ gõ/clipboard).
  - `WindowsAdapter` tái dùng cơ chế `execFile` + `user32.dll` args cố định/stdin UTF-8 (chưa đo Windows thật);
    `PosixAdapter` trên Linux/dev dùng chế độ mock/no-op có ghi loại lệnh để kiểm thử logic và UI.
  - Giao diện Điều khiển mobile-first (`RemoteControlSection.tsx`): vùng touchpad lớn + thanh cuộn dọc đặt
    `touch-action: none`, nút click trái/phải/cuộn, ô gửi chữ + phím đặc biệt + F1–F12, trình chiếu/media/khóa máy.
  - *Nợ kỹ thuật*: tắt/khởi động lại PC chưa bật để tránh rủi ro mất dữ liệu và chưa kiểm chứng Windows thật.
- **Test mới vòng này**: thêm 10 test Vitest (`apps/server/test/v105.test.ts`: đủ 6 loại file, thư mục con theo loại/ngày,
  HEIC giữ/bỏ gốc, trùng SHA-256 không xóa file, link `http`/`https` vs `javascript:`/`file:`, lưu `.txt` vào `Văn bản`,
  path traversal + symlink thư mục phân loại, file thực thi cảnh báo + chặn mở trực tiếp, remote allowlist/auth/validate/rate-limit/audit
  không lộ chữ gõ, Linux mock adapter) và 5 mục smoke HTTP thật (`scripts/smoke-test.mjs`) → tổng Vitest **76/76**, smoke **35/35**.
- **Truyền file nâng cao trên PWA**: hiển thị tốc độ truyền (`MB/s` theo cửa sổ trượt)
  và thời gian còn lại ước tính (ETA) khi upload và download; hàng đợi nhiều file
  tuần tự rõ trạng thái từng file (`Đang chờ`, `Đang gửi`, `Hoàn tất`, `Đã hủy`,
  `Lỗi`) kèm tóm tắt hàng đợi, nút **Hủy** từng file / **Hủy tất cả** / **Gửi lại**
  và nút **Trực tiếp** dự phòng cho file rất lớn (>250 MB trên Safari iOS).
- **Hủy upload phía server & dọn file dở**: phát hiện hủy kết nối/multipart cắt cụt,
  hủy `pipeline` qua `AbortSignal`, đóng handle trước khi xóa file dở trên đĩa, ẩn
  file đang upload dở khỏi `GET /api/files` và không phát sự kiện WebSocket `upload`.
- **Clipboard nâng cao**: nút **Dán nhanh** trên cả PWA và trang `/desktop` (giữ nguyên
  hướng dẫn trung thực về giới hạn Safari HTTP LAN), toast thông báo kèm tên thiết bị
  + nội dung xem trước + nút **Copy** nhanh khi nhận từ máy kia, và tìm kiếm lịch sử
  clipboard tiếng Việt không phân biệt hoa/thường/dấu (cả trên UI và `GET /api/clipboard?q=`).
- **Độ ổn định WebSocket & log lỗi có cấu trúc**: WebSocket phía PWA và `/desktop`
  tự kết nối lại với exponential backoff + jitter (1s → 30s), tự nối lại khi có mạng
  hoặc mở lại tab, hiển thị rõ trạng thái kết nối + đếm ngược + nút **Nối lại ngay**;
  server ghi log lỗi JSON có cấu trúc tối thiểu (`apps/server/src/logger.ts`) với
  redaction chặt (không bao giờ log token, PIN, header Authorization hay query `?token=`/`?pair=`).
- **Tài liệu demo**: thêm [`docs/DEMO.md`](docs/DEMO.md) gồm kịch bản quay video demo
  2 phút và checklist kiểm thử Windows/iPhone/`.exe` thật còn nợ.
- **Xem trước file trong PWA**: bấm vào ảnh bitmap (`.jpg`/`.jpeg`/`.png`/`.gif`/`.webp`/`.bmp`/`.avif`/`.ico`)
  trong danh sách *File trên PC* mở lightbox (`FilePreviewModal`), hoặc bấm file văn bản
  (`.txt`/`.md`/`.json`/`.log`) xem trước tối đa 64 KB (có định dạng JSON tuỳ chọn và nút Copy).
  Tải dữ liệu qua endpoint `/api/files/:filename` hiện có bằng header `Authorization: Bearer`
  (không đưa token vào URL/log) + `Range` + `X-Content-Type-Options: nosniff`; đóng bằng nút Đóng,
  phím `Esc` hoặc chạm nền tối; file khác (kể cả `.svg`/`.heic`/video/zip) giữ nút tải.
- **Lịch sử truyền gần đây (`localStorage`)**: component dùng chung `TransferHistorySection`
  hiển thị lịch sử gần đây trên PWA và `/desktop`, giới hạn 100 mục, kèm nút **Xóa lịch sử**;
  chỉ lưu metadata (`fileName`, hướng gửi/nhận, kích thước, thời gian, trạng thái xong/hủy/lỗi),
  tuyệt đối không lưu nội dung file hay clipboard.
- **UX ghép đôi rõ hơn cho người mới**: hiển thị quy trình 3 bước ngắn tiếng Việt và nhãn trạng
  thái ghép đôi trực tiếp trên cả `/desktop` và PWA; đồng hồ + thanh đếm ngược thời gian PIN còn
  hiệu lực (`POST /api/pairing/create` trả thêm `ttlMs`), hết hạn làm mờ QR kèm hướng dẫn và nút
  **Tạo mã PIN mới**, ghép đôi xong tự hủy PIN cũ trên UI; hỗ trợ bấm phóng to mã QR thành lightbox.
- **Phím tắt desktop**: `/` (không cướp phím khi đang gõ trong ô nhập) hoặc `Ctrl+K` (`Cmd+K`)
  focus ô tìm lịch sử clipboard, `Esc` đóng lightbox/modal; hiển thị rõ ghi chú phím tắt trong
  giao diện (tooltip, nhãn `<kbd>` và thanh ghi chú).
- **Độ ổn định truyền file lớn & tải nối lại**:
  - Server bỏ trần `requestTimeout` 5 phút của Node (`requestTimeout: 0`, vẫn giữ `headersTimeout: 60s`),
    thêm watchdog không hoạt động `uploadIdleTimeoutMs` (60s) để phát hiện kết nối nửa mở và dọn sạch file
    dở (ghi log `upload.timeout` không lộ token), bổ sung hook `preClose` + xử lý `SIGINT`/`SIGTERM` để hủy
    upload dở và dọn sạch file khi dừng server, xả luồng part rỗng tránh treo busboy, cố định thư mục nhận
    trong suốt phiên upload.
  - Endpoint `GET`/`HEAD /api/files/:filename` bổ sung `ETag`, `Last-Modified`, `Cache-Control: private, no-cache`,
    kiểm tra mạnh `If-Range` theo RFC 9110, đóng `fs.ReadStream` ngay khi client hủy tải giữa chừng và chặn chặt
    tên file traversal (`../file` trả 400).
  - Client `download-resume.ts` tự phát hiện đứt luồng hoặc kết thúc sớm thiếu byte để nối tiếp tự động qua
    `Range` + `If-Range` (dùng header `Authorization: Bearer`, không đưa token vào URL) với exponential backoff,
    tự reset tải sạch từ byte 0 nếu file trên PC thay đổi, và giải phóng bộ nhớ đệm ngay khi hủy/lỗi.
- **UX kết nối, lỗi tiếng Việt & khôi phục sau reload**:
  - Chuẩn hóa toàn bộ lỗi mạng và mã HTTP sang tiếng Việt dễ hiểu (`errors.ts`, không còn hiện lỗi trình duyệt
    tiếng Anh kiểu `Failed to fetch` / `Load failed`).
  - Khôi phục phiên sau reload (`session.ts`): nếu server đang tạm khởi động lại/mất mạng lúc tải lại trang PWA
    mà vẫn có token, giữ nguyên phiên đã ghép đôi (cùng tên máy chủ & tab đang mở) để WebSocket tự nối lại thay
    vì đá nhầm về màn hình ghép đôi; chỉ đăng xuất khi server xác nhận `401` hoặc `paired: false`.
  - Hàng đợi upload tự tạm dừng các file đang chờ khi mất mạng (tránh lỗi dây chuyền), thêm nút **Gửi lại lỗi**,
    cảnh báo `beforeunload` khi đang truyền file, hiển thị trạng thái đang gửi cho Instant Camera, và bỏ toast
    ghép đôi lặp mỗi khi reload/reconnect.
  - Trang `/desktop` thêm banner kết nối lại đồng nhất, cập nhật cài đặt/thu hồi theo thời gian thực qua WS,
    hiển thị trạng thái `Đang nối` / `Ngoại tuyến` theo thời gian thực cho từng thiết bị (qua sự kiện WS `presence`
    và ping/pong heartbeat phía server), không ghi đè ô nhập thư mục nhận khi người dùng đang gõ.
- **Test mới**: thêm 10 test Vitest (`apps/server/test/v102.test.ts`), 8 test Vitest (`apps/server/test/v103.test.ts`),
  11 test Vitest (`apps/server/test/v104.test.ts`: streaming 64 MB loopback + kiểm chứng SHA-256 & giới hạn JS heap,
  watchdog `uploadIdleTimeoutMs`, `app.close` dọn file dở, hủy upload nhiều file dọn sạch cả 2 file, part rỗng không
  treo, `HEAD`/`ETag`/`If-Range`/ngắt tải giữa chừng/chặn `../file`, `downloadResumable` nối tiếp + đổi file + abort
  + không thử lại 401, WS `presence`/`revoke`, khôi phục phiên/tab sau reload, chuẩn hóa lỗi tiếng Việt) và 3 mục
  smoke HTTP thật (`scripts/smoke-test.mjs`, gồm `HEAD + ETag` và `Range 206 + If-Range`) → tổng Vitest 66/66,
  smoke 30/30.

### Fixed
- Đóng ngay kết nối HTTP keep-alive rỗi khi dừng server (`forceCloseConnections: "idle"`), tránh treo khi thoát app hoặc chạy test.
- Cấu hình ESLint bổ sung `globals.browser` cho `docs/**/*.js` để `pnpm lint` sạch toàn repo.
- Trang `/desktop` gửi clipboard không còn tự nhận lại sự kiện WebSocket `clipboard`
  của chính mình (tránh hiện toast nhầm như nhận từ iPhone).
- Hiển thị rõ cảnh báo lỗi chuyển đổi HEIC (`conversionError`) ngay trên thẻ file
  trong hàng đợi upload của PWA.
- Electron Tray (`apps/desktop/src/main.ts`) dùng backoff tăng dần khi thử kiểm tra
  trạng thái server lúc mới khởi động.
- Service Worker (`apps/web/public/sw.js`) chỉ fallback về `/` với yêu cầu điều hướng
  (`mode === 'navigate'`) thay vì trả HTML cho asset JS/CSS bị thiếu khi ngoại tuyến.

## [1.0.1] — 2026-12-22

Rà soát toàn diện đối chiếu tài liệu với code + kiểm tra bảo mật; mọi mục dưới
đây đo trên Linux, Windows/iPhone/.exe thật vẫn **chưa đo**.

### Fixed
- Đóng gói `.exe`: server trong `extraResources` chuyển sang bản standalone tạo
  bằng `pnpm --filter @airbridge/server deploy --prod --legacy deploy-server`
  (kiểm chứng độc lập: copy thẳng `apps/server/node_modules` dạng symlink pnpm
  làm server đóng gói lỗi `ERR_MODULE_NOT_FOUND @airbridge/shared`; bản deploy
  chạy standalone trả `/api/health` + `/desktop` 200 trên Linux. `.exe` trên
  Windows thật vẫn **chưa đo**).
- **Symlink thoát thư mục nhận**: symlink trong thư mục nhận trước đây tải
  được file ở ngoài thư mục, và upload trùng tên symlink gãy ghi xuyên ra
  ngoài. Nay upload giữ chỗ file đích độc quyền (`wx`), symlink không được
  liệt kê/tải xuống, upload song song cùng tên không ghi đè nhau, lỗi giữa
  chừng xóa file dở.
- **CSRF/DNS rebinding**: trang web lạ gọi vào `localhost:8765` (Origin khác,
  hoặc tên miền lạ trỏ về 127.0.0.1) trước đây đọc được cài đặt/tạo được PIN
  nhờ quyền localhost. Nay bị chặn 403; Shortcuts (không gửi Origin) không
  bị ảnh hưởng.
- Tên file quá dài trước đây trả 500 kèm đường dẫn tuyệt đối của máy chủ;
  nay làm sạch tên (tên dành riêng Windows `CON`/`NUL`…, chấm cuối, giới hạn
  200 byte) và lỗi 500 không lộ thông tin nội bộ.
- Dữ liệu state hỏng (`clipboard.json` sai hình dạng, thiết bị thiếu
  `tokenHash`, `downloadDir` tương đối trong settings) trước đây làm sập
  server/500; nay lọc bỏ khi khởi động. Ghi JSON atomic thêm fsync, xếp hàng
  theo file, quyền 0600 trên POSIX.
- Range sai định dạng/nhiều đoạn trả toàn bộ file thay vì 416; 416 kèm
  `Content-Range: bytes */<size>`. Thư mục nhận là gốc `/` tải file được.
- Open-URL chặn thêm link chứa mật khẩu và ký tự điều khiển; sự kiện mở link
  dự phòng chỉ gửi tới trang desktop, không phát cho thiết bị khác.
- PIN sai định dạng tính là lần thử sai; token qua query chỉ còn dùng cho
  WebSocket + tải file.
- Clipboard Windows chuyển từ `clip.exe` sang PowerShell
  `Get-Clipboard`/`Set-Clipboard` ép UTF-8 (tránh hỏng dấu tiếng Việt theo
  codepage; **chưa đo Windows thật**).
- UI: bỏ tên thiết bị mặc định hardcode, lỗi chuyển HEIC hiện rõ trong thông
  báo, popup mở link bị chặn thì báo thay vì nói đã mở, trang desktop hiện
  địa chỉ LAN cho Shortcuts Setup, service worker không cache URL chứa
  `?pair=`/`?token=`, manifest/apple-touch-icon thêm PNG 256.
- `pnpm test` tự build shared+server+web trước (clone mới chạy thẳng được);
  CI chạy typecheck → lint → test → build trên ubuntu+windows, quyền tối
  thiểu + timeout; release kiểm tra tag khớp `version` trong package.json.
  GitHub Actions thật **chưa đo** (chưa push).

### Added
- Thiết bị tự huỷ ghép đôi: `POST /api/pairing/unpair` + nút trong PWA
  (token mất hiệu lực ngay).
- `lanUrl` trong `/api/status` + `/api/settings`; chọn IP LAN ưu tiên
  192.168/10/172.16-31 khi máy nhiều card mạng.
- 14 test hồi quy mới (`apps/server/test/v101.test.ts`): tổng Vitest 37/37,
  smoke HTTP thật 27/27 (Linux).

## [1.0.0] — 2026-12-21

### Added
- `apps/desktop`: Electron System Tray cho Windows (mở UI desktop, mở thư mục nhận,
  trạng thái, thoát), tự khởi động server; không crash khi headless/CI.
- electron-builder: NSIS installer + Portable `.exe` (**chưa kiểm chứng trên Windows
  thật**, CI `windows-latest` build khi gắn tag `v*`).
- `.github/workflows/ci.yml` (ubuntu + windows: frozen install, typecheck, lint,
  build, test) và `release.yml` (tag `v*` → build `.exe` → artifact + GitHub Release).
- README.md (English) + README.vi.md, CONTRIBUTING.md, SECURITY.md, NOTICE.md.

### Changed
- Chốt **Electron** cho app desktop (thay Tauri nhắc trong VERDICT v0.1).
- Version toàn bộ gói lên 1.0.0.

## [0.3.0] — 2026-12-21

### Added
- HEIC/HEIF → JPG tự động khi upload (heic-convert ISC, libheif-js LGPL-3.0 — xem
  NOTICE.md), giữ file gốc, lỗi chuyển đổi giữ gốc + `conversionError`, công tắc Cài đặt.
- Instant Camera-to-PC: UI chụp gửi thẳng, `POST /api/camera`, `POST /api/shortcuts/camera`.
- Remote mini âm lượng/media/khóa máy (`POST /api/remote`), công tắc quyền trong
  Cài đặt **mặc định TẮT**, API trả 403 khi tắt.
- Trang Cài đặt trên desktop: HEIC, remote, thư mục nhận (hiển thị/đổi an toàn),
  trạng thái; `data/settings.json` ghi atomic; sửa cài đặt chỉ localhost.
- `scripts/allow-firewall.ps1` mở TCP 8765 profile Private (**chưa đo Windows**).
- Tab Điều khiển trên mobile; test Vitest+Supertest lên 23, smoke 27/27.

## [0.2.0] — 2026-12-21

### Added
- `PlatformAdapter` (clipboard đọc/ghi, media/volume/lock, mở URL, mở thư mục,
  mDNS stub `unsupported` rõ ràng). Windows dùng `execFile` args cố định
  (`clip.exe`/`Get-Clipboard`, `rundll32` lock, PowerShell `keybd_event`);
  Linux/CI fallback không crash.
- Clipboard hai chiều + lịch sử 50 + dedup/echo, lưu atomic `data/clipboard.json`,
  poll clipboard hệ thống Windows, `POST /api/clipboard/pull`.
- API Shortcuts JSON gọn (Bearer): `POST /api/shortcuts/upload`,
  `GET/POST /api/shortcuts/clipboard`, `POST /api/shortcuts/open-url`.
- Tab Clipboard UI cập nhật + mục iOS Shortcuts Setup (mobile + desktop),
  `shortcuts/README.md` từng bước Share Sheet/Back Tap tiếng Việt.
- Test Vitest + Supertest (15 test) + smoke tự spawn server 23/23.
- Server tách `createApp()` để test; revoke đóng WebSocket mã 4401.

## [0.1.0] — 2026-12-21

### Added
- Core Transfer: Fastify + WebSocket + multipart + static cổng 8765,
  PWA mobile `/` + desktop `/desktop` + manifest.
- Ghép đôi PIN 6 số 60 giây một lần + QR, token `randomBytes(32)` lưu băm SHA-256,
  tạo PIN/thu hồi chỉ localhost.
- Upload stream chống trùng tên/traversal, download Range, hộp văn bản lịch sử 50,
  open-link qua WebSocket desktop. Smoke HTTP thật 17/17 (Linux).
