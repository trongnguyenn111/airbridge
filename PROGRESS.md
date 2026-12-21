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
- [ ] apps/desktop Electron Tray, electron-builder NSIS+Portable (.exe chưa kiểm chứng, CI windows build)
- [ ] CI ubuntu+windows + release.yml tag v*
- [ ] README.md (EN) + README.vi.md, CONTRIBUTING, SECURITY, CHANGELOG, version 1.0.0
