# VERDICT — AirBridge v1.0.1

Kiểm chứng 22/12/2026 trên VM Linux (Node v24.22.1, pnpm 10.34.10).
Rà soát v1.0.1 đối chiếu tài liệu với code thật và probe bảo mật bằng script
thật trước khi sửa; các lỗ tìm được (symlink thoát thư mục nhận, CSRF/DNS
rebinding qua quyền localhost, tên file dài trả 500 lộ đường dẫn, state JSON
hỏng làm sập server) đã vá kèm 14 test hồi quy — chi tiết CHANGELOG 1.0.1.
**Windows thật, iPhone thật và file .exe: chưa đo** — ghi rõ từng mục bên dưới,
không trình bày như đã chạy được trên máy thật.

Quyết định kiến trúc: master prompt mới chốt **Electron** cho app desktop
(thay Tauri nhắc trong VERDICT v0.1 và docs/FEASIBILITY.md).

## Đã xây theo cột mốc

- **v0.1 Core Transfer**: Fastify+WS+multipart+static cổng 8765, PIN 6 số 60s một lần,
  QR, token randomBytes(32) lưu băm SHA-256 `data/devices.json`, tạo PIN/thu hồi chỉ
  localhost, revoke đóng WS 4401, upload stream chống trùng/traversal, download Range,
  hộp văn bản lịch sử 50, open-link WS desktop, PWA `/` + `/desktop` + manifest.
- **v0.2 Shortcuts + Clipboard**: PlatformAdapter (clipboard/media/volume/lock/open
  URL/folder, mDNS stub `unsupported` rõ ràng; Windows `execFile` args cố định không
  shell, Linux/CI không crash), clipboard 2 chiều + lịch sử 50 + dedup/echo + poll hệ
  thống, API Shortcuts JSON gọn (upload/clipboard get-set/open-url), tab Clipboard +
  mục iOS Shortcuts Setup UI, `shortcuts/README.md` tiếng Việt từng bước.
- **v0.3 Smart Productivity**: HEIC→JPG tự động (heic-convert ISC + libheif-js LGPL-3.0,
  ghi NOTICE.md) giữ gốc/lỗi giữ gốc/công tắc; Instant Camera-to-PC UI/API/shortcut;
  open URL chỉ http/https; remote mini volume/media/lock công tắc quyền mặc định TẮT
  (403 khi tắt); trang Cài đặt + `data/settings.json` atomic;
  `scripts/allow-firewall.ps1` TCP 8765 Private (chưa đo Windows).
- **v1.0 Electron + Release**: `apps/desktop` Electron Tray (mở UI desktop, mở thư mục
  nhận, trạng thái, thoát; headless/CI không crash), electron-builder NSIS + Portable,
  CI ubuntu+windows, release.yml tag `v*`, README EN + README.vi, CONTRIBUTING,
  SECURITY, CHANGELOG, version 1.0.0 (nâng 1.0.1 ngày 22/12/2026).

## Số đo thật (Linux)

| Kiểm tra | Kết quả |
|---|---|
| `pnpm typecheck` (strict, 4 gói) | PASS |
| `pnpm lint` | PASS |
| `pnpm build` (shared+server+web+desktop) | PASS |
| Vitest + Supertest | 37/37 PASS (23 test v0.1–v0.3: PIN localhost/hết hạn/dùng lại/sai 5 lần, 401, revoke WS 4401, upload SHA-256, Range, traversal, trùng tên, clipboard dedup/50/echo, shortcuts auth/validation, URL validation, remote 403/bật gọi adapter test-double, HEIC fixture thật/fallback/công tắc, settings atomic, `/` `/desktop` manifest health 200; + 14 test v1.0.1: symlink tải/upload, tên file Windows/dài, Range sai định dạng/416, URL chứa mật khẩu, Origin/Host rebinding 403, token query đúng phạm vi, state hỏng, ghi atomic song song + 0600, tự huỷ ghép đôi, PIN sai định dạng, open-link chỉ tới desktop, chọn IP LAN) |
| Smoke HTTP thật `scripts/smoke-test.mjs` | 27/27 PASS (gồm upload/tải 20 MB hash khớp) |
| HEIC fixture thật tự tạo (691 byte, pillow-heif) → JPG | 1405 byte, magic `ffd8ff` |
| `pnpm install --frozen-lockfile` | PASS (pnpm 10.34.10 khớp `packageManager`, CI dùng cùng) |
| Bản server standalone (`pnpm deploy --prod --legacy`, chỉ giữ `dist`+`node_modules`+`package.json` như extraResources) | Chạy thật trên Linux: `/api/health` (version 1.0.1), `/desktop`, `/manifest.json`, `/icons/icon.png` đều 200 |

Tốc độ upload/tải đo trên loopback cùng máy, **không** phải tốc độ Wi-Fi thật.

## Chưa đo / chưa làm

- **Windows thật: chưa đo** — clipboard PowerShell `Get-Clipboard`/`Set-Clipboard` UTF-8, `rundll32` mở link/
  khóa máy, PowerShell media/volume, Explorer mở thư mục, Firewall script, thư mục
  Downloads, chọn LAN IP khi nhiều card mạng.
- **iPhone thật: chưa đo** — quét QR, PWA Add to Home Screen, Shortcuts Share Sheet/
  Back Tap, chụp camera, HEIC từ máy ảnh iPhone thật.
- **File .exe: chưa kiểm chứng** — electron-builder NSIS/Portable mới cấu hình;
  CI `windows-latest` build khi gắn tag. Đóng gói server + node_modules pnpm vào
  extraResources cần đo thật trên Windows (symlink/junction của pnpm là rủi ro đã biết).
- mDNS/Bonjour: stub `unsupported` (chưa có thư viện MIT đã kiểm chứng).
- HTTPS cục bộ: chưa làm. HTTP LAN không mã hóa — chỉ Wi-Fi nhà tin cậy,
  không port-forward.
- Ảnh chụp demo cho README: chưa có, cần chụp trên iPhone/Windows thật.
- Chưa push GitHub / chưa tạo repo GitHub (chỉ commit + tag local, chờ Trọng quyết);
  GitHub Actions (CI ubuntu+windows, release .exe) **chưa đo** vì chưa push.

## Git local

Tag `v0.1.0`, `v0.2.0`, `v0.3.0`, `v1.0.0`, `v1.0.1` — mỗi cột mốc commit sau khi test xanh.
Không commit `node_modules/`, `dist/`, `data/`, `release/`, `*.exe`, secret.
