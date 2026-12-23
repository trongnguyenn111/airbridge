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

## v1.2.0 — Hộp thư PC thông minh + Điều khiển PC (chưa phát hành / chưa đo Windows-iPhone thật)
- [x] Truyền file PWA nâng cao: tốc độ (`MB/s`), ETA, hàng đợi tuần tự (`Đang chờ`/`Đang gửi`/`Hoàn tất`/`Đã hủy`/`Lỗi`), hủy upload phía server dọn sạch file dở, xem trước ảnh/văn bản 64 KB (`FilePreviewModal`), lịch sử truyền cục bộ 100 mục (`TransferHistorySection`), ghép đôi đếm ngược 60s + phóng to QR, phím tắt desktop (`/` / `Ctrl+K` / `Esc`), tải nối tiếp (`HEAD`/`ETag`/`If-Range`/`Range`), WebSocket backoff + presence + khôi phục phiên sau reload, chuẩn hóa lỗi tiếng Việt (`v102`–`v104`)
- [x] Hộp thư PC thông minh (`apps/server/src/inbox.ts`, `SmartInboxSection.tsx`): tự phân loại 6 nhóm (Ảnh/Video/Tài liệu/Âm thanh/File nén/Khác), thư mục con tùy chọn theo loại/ngày, HEIC→JPG (giữ/bỏ gốc), phát hiện trùng nội dung SHA-256 không xóa file, cảnh báo & chặn mở trực tiếp file thực thi/script (`403`), thẻ text/link (chỉ `http`/`https`, lưu `.txt` vào `Văn bản`), lọc & tìm không dấu
- [x] Điều khiển PC bằng iPhone (`apps/server/src/remote.ts`, `RemoteControlSection.tsx`, `platform.ts`): touchpad + cuộn dọc, bàn phím từ xa + phím đặc biệt allowlist, trình chiếu, âm lượng/media, khóa màn hình; mặc định TẮT (`403`), rate limit 2 ngăn, audit log ẩn nội dung gõ, Windows fixed-arg + Linux mock no-op
- [x] Test Vitest 76/76 (`v105.test.ts`), smoke 35/35 (Linux)

## v1.3.0 — QR khách + Gửi tiếp/Kiểm tra file nguyên vẹn + Bảo mật LAN + Tiện tay Windows + UX (chưa phát hành)
- [x] QR Khách gửi file (`/guest`, `apps/server/src/guest.ts`, `GuestApp.tsx`, `GuestAccessSection.tsx`): hạn 1–60 phút (mặc định 10 phút), token 32 byte hiện 1 lần chỉ lưu băm SHA-256, cách ly quyền 403 toàn bộ API chủ + WS, giới hạn mặc định an toàn (50 MB/file, 200 MB/phiên, 10 file, 10 lần/phút), khu cách ly chờ duyệt (`guestAutoAccept: false`)
- [x] Đứt mạng gửi tiếp (`apps/server/src/resumable.ts`, `upload-resume.ts`, `download-resume.ts`) + kiểm tra file nguyên vẹn SHA-256 thuần JS 0 dependency (`packages/shared/src/sha256.ts`): tự đồng bộ offset & gửi tiếp, sai checksum trả `422` và giữ riêng tại `data/checksum-quarantine/` (không tự xóa)
- [x] Tùy chọn Bảo mật LAN / HTTPS cục bộ (`apps/server/src/tls.ts`, `docs/lan-https-design.md`): mặc định TẮT, Local Root CA + Leaf ECDSA P-256 X.509v3 thuần Node (0 dependency), cổng đồng hành `8766`, tải `airbridge-local-ca.crt` + hướng dẫn tin cậy iPhone (chưa đo iPhone thật)
- [x] Windows tiện tay (`apps/desktop/src/windows-integration.ts`, `DesktopSendSection.tsx`, `installer.nsh`): gửi file PC → iPhone chọn thiết bị đích, cửa sổ kéo-thả gọn (`?mode=drop`), menu chuột phải Explorer `HKCU` (guard `win32`, Linux no-op, NSIS gỡ sạch; chưa đo Windows thật)
- [x] Rà soát & sửa UX đơn giản hóa 1.2–1.3: tiếng Việt đời thường trên màn hình chính (ẩn thuật ngữ kỹ thuật vào chi tiết/Cài đặt nâng cao gấp gọn), thanh tab dưới tầm ngón cái trên iPhone, xác nhận 2 bước cho hành động nguy hiểm, đồng hồ đếm ngược QR nổi bật; đo thực tế bằng Chromium headless ở 390×844 và 1280×900 (0px tràn ngang, 100% nút ≥44px)
- [x] Test Vitest 86/86 (`v130.test.ts`), smoke HTTP thật 44/44, typecheck/lint/build PASS (Linux, 0 dependency mới)
- [ ] Đo trên Windows thật + iPhone thật + `.exe` thật + GitHub Actions thật (chưa đo — xem `docs/DEMO.md`)

## Kế hoạch v2.0 (nợ thiết kế — chưa triển khai)
- [ ] Truy cập khác mạng Internet (P2P WebRTC/TURN hoặc hướng dẫn VPN cá nhân — xem `docs/remote-access-design.md`)
- [ ] AirDrop thật qua AWDL (nghiên cứu dài hạn; không gắn tính năng giả)
