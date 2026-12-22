# PROGRESS — AirBridge

Cập nhật sau mỗi hạng mục qua test. Windows/iPhone/.exe thật: **chưa đo** (chỉ đo Linux/CI).

## v0.1 Core Transfer
- [x] Fastify+WS+multipart+static cổng 8765, PWA `/` + `/desktop` + manifest
- [x] PIN 6 số 60s một lần, QR, token randomBytes(32) lưu băm SHA-256, tạo PIN/thu hồi chỉ localhost, revoke đóng WS 4401
- [x] Upload stream chống trùng tên/traversal, download Range, hộp văn bản lịch sử 50, open-link qua WS desktop
- [x] Baseline: build + lint + smoke 17/17 PASS (Linux, 21/12/2026)

## v0.2 Shortcuts + Clipboard
- [x] PlatformAdapter (clipboard/media/volume/lock/open URL/folder/mDNS stub unsupported rõ ràng; Windows execFile args cố định, Linux/CI không crash)
- [x] Clipboard 2 chiều + lịch sử 50 + dedup/echo, lưu atomic data/clipboard.json, poll clipboard hệ thống Windows
- [x] API Shortcuts upload/clipboard get-set/open-url (Bearer, JSON gọn)
- [x] Tab Clipboard UI + mục iOS Shortcuts Setup (mobile + desktop) + shortcuts/README.md tiếng Việt
- [x] Test Vitest+Supertest 15/15 + smoke 23/23 (Linux; iPhone/Windows thật chưa đo)

## v0.3 Smart Productivity
- [x] HEIC→JPG tự động + công tắc + lỗi giữ gốc (heic-convert ISC, libheif-js LGPL-3.0 ghi NOTICE.md; fixture HEIC thật tự tạo)
- [x] Instant Camera-to-PC UI/API/shortcut (/api/camera, /api/shortcuts/camera)
- [x] Open URL chỉ http/https qua adapter execFile không shell (chặn javascript/file/data)
- [x] Remote mini volume/media/lock, công tắc quyền mặc định TẮT, 403 khi tắt
- [x] Trang Cài đặt (HEIC, remote, thư mục nhận, trạng thái) + scripts/allow-firewall.ps1 TCP 8765 Private (chưa đo Windows)
- [x] Test Vitest+Supertest 23/23 + smoke mở rộng (Linux; Windows/iPhone thật chưa đo)

## v1.0 Electron + Release
- [x] apps/desktop Electron Tray (mở UI desktop, mở thư mục nhận, trạng thái, thoát; headless/CI không crash, typecheck/build Linux được, không chạy GUI)
- [x] electron-builder NSIS+Portable .exe (.exe chưa kiểm chứng trên Windows thật, CI windows-latest build khi gắn tag v*)
- [x] CI ubuntu+windows (frozen install, typecheck, lint, test, build) + release.yml tag v* (artifact + GitHub Release)
- [x] README.md (EN) + README.vi.md, CONTRIBUTING, SECURITY, CHANGELOG 0.1→1.0, NOTICE giấy phép, version 1.0.0
- [ ] Đo trên Windows thật + iPhone thật + .exe thật (chưa đo — cần máy thật)

## v1.0.1 Rà soát + vá bảo mật (22/12/2026)
- [x] Đối chiếu README/PROGRESS với code thật; sửa tài liệu lệch (ARCHITECTURE, apps/web/README, docs/SHORTCUTS gộp về shortcuts/README, FEASIBILITY ghi rõ phần lỗi thời)
- [x] Vá symlink thoát thư mục nhận (tải + upload xuyên symlink gãy), giữ chỗ file `wx` chống ghi đè song song, xóa file dở khi lỗi
- [x] Chặn CSRF/DNS rebinding (Origin cùng Host; Host localhost phải là địa chỉ của chính máy), PIN sai định dạng tính lần thử, token query chỉ cho WS/tải file
- [x] Tên file Windows/dài làm sạch (không còn 500 lộ đường dẫn), Range sai định dạng trả toàn bộ file, state JSON hỏng không sập server, ghi atomic fsync + 0600
- [x] Thiết bị tự huỷ ghép đôi (`/api/pairing/unpair`), `lanUrl` + chọn IP LAN ưu tiên mạng riêng, clipboard Windows PowerShell UTF-8 (chưa đo Windows)
- [x] UI: lỗi HEIC hiện rõ, popup mở link bị chặn báo rõ, SW không cache URL chứa PIN/token, icon PNG cho PWA
- [x] Test Vitest+Supertest 37/37 (thêm 14 test hồi quy) + smoke 27/27 + typecheck/lint/build sạch (Linux); bản deploy standalone chạy thật health/desktop/manifest/icon 200
- [ ] Đo trên Windows thật + iPhone thật + .exe thật + GitHub Actions thật (chưa đo — chưa push, cần máy thật)

## Unreleased (sau v1.0.1 — 22/12/2026)
- [x] Truyền file PWA: hiển thị tốc độ (`MB/s`) + thời gian còn lại ước tính (ETA) khi upload và download; hàng đợi nhiều file tuần tự rõ trạng thái từng file (`Đang chờ` / `Đang gửi` / `Hoàn tất` / `Đã hủy` / `Lỗi`), nút hủy từng file / hủy tất cả / gửi lại; giữ liên kết tải trực tiếp dự phòng cho file rất lớn trên Safari
- [x] Hủy upload phía server: `AbortController` + đóng stream trước khi xóa file dở, ẩn file đang ghi khỏi `/api/files`, không phát WS `upload` khi hủy
- [x] Clipboard: nút Dán nhanh trên PWA + `/desktop`, toast kèm nút Copy khi nhận từ máy kia (sửa không dội ngược về chính desktop), lịch sử tìm kiếm được tiếng Việt không dấu (UI + `GET /api/clipboard?q=`), giữ nguyên giới hạn Safari HTTP LAN
- [x] Độ ổn định: WebSocket tự kết nối lại với exponential backoff + jitter (1s → 30s) trên cả PWA và `/desktop`, hiển thị rõ trạng thái kết nối + đếm ngược + nút Nối lại ngay; server ghi log lỗi JSON có cấu trúc tối thiểu (`apps/server/src/logger.ts`), không log token/PIN
- [x] Tài liệu: thêm `docs/DEMO.md` (kịch bản quay video demo 2 phút + checklist máy thật còn nợ), cập nhật `CHANGELOG.md` (Unreleased) + `PROGRESS.md`
- [x] Xem trước file trong danh sách file PWA (`FilePreviewModal` + `preview.ts`): bấm vào ảnh bitmap mở lightbox, bấm file văn bản (`.txt`/`.md`/`.json`/`.log`) xem trước tối đa 64 KB qua endpoint `/api/files/:filename` kèm header `Authorization: Bearer` (không lộ token vào URL/log) + `Range` + `X-Content-Type-Options: nosniff`; đóng bằng nút Đóng / `Esc` / chạm nền; file khác giữ nút tải (trang `/desktop` không có danh sách file vì `/api/files` giữ nguyên yêu cầu Bearer token)
- [x] Lịch sử truyền (`TransferHistorySection` + `history.ts`): lưu `localStorage` phía client (tên file, hướng gửi/nhận, kích thước, thời gian, trạng thái xong/hủy/lỗi), giới hạn 100 mục, nút **Xóa lịch sử**, đồng bộ giữa tab cùng origin, tuyệt đối không lưu nội dung file/clipboard
- [x] UX ghép đôi (`pairing.ts`, `/desktop` + PWA): thanh + đồng hồ đếm ngược PIN (`MM:SS`, server trả thêm `ttlMs`), hết hạn làm mờ QR và hiện hướng dẫn + nút **Tạo mã PIN mới**, trạng thái ghép đôi rõ ràng + quy trình 3 bước ngắn tiếng Việt; tự chốt trạng thái khi ghép đôi thành công qua WS
- [x] Phím tắt desktop (`shortcuts.ts`, `/desktop` + PWA khi mở trên máy tính): `/` (không cướp khi đang nhập liệu) hoặc `Ctrl+K` (`Cmd+K`) focus ô tìm clipboard, `Esc` đóng lightbox/modal, ghi chú phím tắt rõ trong giao diện (tooltip, `<kbd>` nội tuyến và thanh ghi chú)
- [x] Độ ổn định truyền file lớn & nối lại: bỏ trần `requestTimeout` 5 phút của Node (`requestTimeout: 0`, giữ `headersTimeout: 60s`), thêm watchdog `uploadIdleTimeoutMs` (60s) và dọn file dở khi dừng server (`preClose` + `SIGINT`/`SIGTERM`), xả luồng part rỗng tránh treo busboy, cố định thư mục nhận cho mỗi phiên upload; download `GET`/`HEAD /api/files/:filename` bổ sung `ETag`, `Last-Modified`, `If-Range`, đóng `ReadStream` ngay khi client ngắt và chặn traversal chặt hơn; client `download-resume.ts` tự nối tiếp qua `Range` + `If-Range` (header Bearer, không đưa token vào URL) khi đứt luồng/thiếu byte và tự tải lại từ đầu nếu file thay đổi
- [x] UX desktop/PWA & khôi phục sau reload: chuẩn hóa toàn bộ lỗi mạng/HTTP sang tiếng Việt dễ hiểu (`errors.ts`, bỏ lỗi tiếng Anh kiểu `Failed to fetch`/`Load failed`), khôi phục phiên ghép đôi & tab đang mở sau reload khi server tạm mất kết nối (`session.ts`), tạm dừng hàng đợi upload khi mất mạng + nút gửi lại lỗi + tự chạy tiếp khi nối lại, bỏ toast ghép đôi lặp khi reload/reconnect, banner kết nối lại đồng nhất trên `/desktop`, trạng thái trực tuyến (`Đang nối`/`Ngoại tuyến`) theo thời gian thực qua WS `presence` + heartbeat ping/pong, sửa fallback điều hướng Service Worker (`sw.js`)
- [x] Cập nhật `docs/DEMO.md` (kịch bản demo 2 phút + checklist máy thật khớp đầy đủ tính năng hiện tại), `README.md`, `README.vi.md`, `ARCHITECTURE.md`, `PROGRESS.md`, `CHANGELOG.md` trung thực (ghi rõ chưa đo Windows/iPhone/`.exe`/CI thật, không khẳng định 100%)
- [x] Test Vitest+Supertest 66/66 (+11 test mới ở `v104.test.ts`: streaming 64 MB loopback kiểm chứng SHA-256 & giới hạn heap, watchdog `uploadIdleTimeoutMs`, `app.close` dọn file dở, hủy upload nhiều file dọn hết, part filename rỗng không treo, `HEAD`/`ETag`/`If-Range`/ngắt tải giữa chừng/chặn `../file`, `downloadResumable` nối tiếp & đổi file & abort & không thử lại 401, WS `presence`/`revoke`, khôi phục phiên/tab sau reload, dịch lỗi tiếng Việt) + smoke HTTP thật 30/30 (có đo tốc độ 20 MB loopback kèm nhãn loopback) + typecheck/lint/build exit 0 (Linux; không thêm dependency mới)
- [ ] Đo trên Windows thật + iPhone thật + .exe thật + GitHub Actions thật (chưa đo — xem checklist chi tiết tại `docs/DEMO.md`)
