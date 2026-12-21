# Changelog

Định dạng theo [Keep a Changelog](https://keepachangelog.com/). Mốc nào chưa đo
trên Windows/iPhone thật đều ghi rõ.

## [Unreleased]

### Fixed
- Đóng gói `.exe`: server trong `extraResources` chuyển sang bản standalone tạo
  bằng `pnpm --filter @airbridge/server deploy --prod --legacy deploy-server`
  (kiểm chứng độc lập: copy thẳng `apps/server/node_modules` dạng symlink pnpm
  làm server đóng gói lỗi `ERR_MODULE_NOT_FOUND @airbridge/shared`; bản deploy
  chạy standalone trả `/api/health` + `/desktop` 200 trên Linux. `.exe` trên
  Windows thật vẫn **chưa đo**).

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
