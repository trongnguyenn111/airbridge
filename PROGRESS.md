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
