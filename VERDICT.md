# VERDICT — AirBridge v0.1 MVP

Kiểm chứng đêm 21/12/2026 trên VM Linux (Node v24.22.1, pnpm 12.30.1). Chưa test trên Windows thật và iPhone thật — hai mục đó ghi rõ **chưa đo**.

## Đã xây

- TypeScript monorepo pnpm workspaces: `apps/server` (Fastify + @fastify/websocket/multipart/static), `apps/web` (React + Vite + Tailwind PWA), `packages/shared` (types `DeviceInfo`/`PairingSession`/`TransferItem`/`WsEvent`/`ApiResponse`).
- Cùng cổng 8765: mobile `/`, desktop `/desktop`.
- Ghép đôi: PIN 6 số 60 giây dùng một lần, QR `http://<LAN_IP>:8765/?pair=<PIN>`, token `crypto.randomBytes(32)`, `data/devices.json` chỉ lưu băm SHA-256, tạo PIN/thu hồi chỉ localhost, thu hồi ngắt WebSocket.
- Upload stream xuống `~/Downloads/AirBridge` (đổi bằng `AIRBRIDGE_DOWNLOAD_DIR`), chống trùng tên + path traversal; download hỗ trợ Range/Content-Disposition.
- Hộp gửi văn bản + lịch sử 50 mục, mở link qua sự kiện desktop, WebSocket pairing/upload/clipboard/open-link/revoke.
- README Việt + tóm tắt Anh, ARCHITECTURE.md, docs/SHORTCUTS.md, docs/FEASIBILITY.md, LICENSE MIT, ESLint, tsconfig strict.
- Repo git local đã init, **chưa commit, chưa push GitHub** (chờ Trọng xác nhận riêng).

## Số đo thật

| Kiểm tra | Kết quả |
| --- | --- |
| `pnpm -r build` (shared + server + web) | PASS, web dist 316 KB, JS gzip 87,48 KB |
| `pnpm lint` | PASS |
| Smoke test HTTP thật `scripts/smoke-test.mjs` | **17/17 PASS** |
| Upload file giả lập 20 MB (loopback) | 55,9 MB/s lần 1; 18,0 MB/s lần 2 (VM đang tải) |
| Tải về 20 MB + so hash SHA-256 | khớp cả 2 lần, 67,4 MB/s lần 1; 25,2 MB/s lần 2 |
| Sai PIN / PIN dùng lại / không token / token sau thu hồi | 401 / 410 / 401 / 401 |
| Range bytes=0-99 | 206, đúng 100 byte |
| Path traversal `../../etc/passwd` | 404 bị chặn |
| Link `file://` | 400 bị chặn |
| PWA `/`, `/desktop`, `/manifest.json` | 200 |

Lưu ý: tốc độ đo trên loopback cùng máy, **không** phải tốc độ Wi-Fi thật. Tốc độ LAN iPhone↔Windows: **chưa đo**.

## Kiểm chứng độc lập + đã sửa

Đội kiểm chứng độc lập rà code, tìm thấy và đã sửa + test lại: PIN sai 5 lần bị hủy (429, PIN đúng sau đó 410 — đã đo thật); trang desktop nối WebSocket localhost để thật sự mở link/nhận sự kiện; token qua query chỉ còn cho tải file + WS, log redact token/PIN; upload bị cắt cụt trả 413 và xóa file dở; Range suffix `bytes=-500` đúng; tên file chứa `%` không còn lỗi; contract toast/danh sách thiết bị web↔server khớp; revoke đóng 4401 thì client về màn ghép đôi.
Còn tồn tại ghi nhận: Vite dev proxy khiến máy LAN qua cổng 5173 hiện là localhost (chỉ dùng khi dev, bản thật chạy cổng 8765); chưa rate-limit tổng upload; `lanIp()` có thể chọn nhầm adapter ảo trên Windows nhiều card mạng — chưa đo máy thật.

## Chưa làm / chưa đo

- Chưa test iPhone thật (quét QR, PWA Add to Home Screen, Shortcuts) và Windows thật (Firewall Private TCP 8765, thư mục Downloads) — chưa đo.
- Clipboard hệ thống hai chiều: v0.2 qua Shortcuts (Safari khóa clipboard trên HTTP LAN).
- HEIC→JPG, Instant Camera, remote control mini: v0.2–v0.3, chưa làm.
- Windows System Tray Tauri v2 + Rust, mở link trực tiếp trên Windows: v1.0, chưa làm (v0.1 phát sự kiện cho trang desktop mở).
- HTTPS cục bộ: v0.5. HTTP LAN không mã hóa, chỉ Wi-Fi nhà tin cậy.
- Ảnh chụp demo cho README: chưa có, cần chụp trên iPhone/Windows thật.

## Để lên GitHub

1. Trọng xác nhận tên repo + public/private.
2. Chụp 3–4 ảnh demo (desktop QR, PWA mobile, gửi file) gắn vào README.
3. Commit đầu + push; bật Issues/Discussions nếu muốn nhận đóng góp.
