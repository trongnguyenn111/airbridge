# AirBridge 🌉

**Kết nối iPhone (không jailbreak) với Windows qua mạng LAN — không server trung gian, không tài khoản đám mây.**

Quét QR ghép đôi một lần, sau đó gửi ảnh/file gốc từ iPhone lên PC, tải file từ PC xuống iPhone, gửi văn bản hai chiều, mở link trên PC — tất cả trong Wi-Fi nhà của bạn.

> *English summary: AirBridge is an open-source LAN bridge between a non-jailbroken iPhone and a Windows PC. Pair once with a QR code + 6-digit PIN, then stream original files both ways, share text, and open links on the PC — no cloud server, no account. Server: Fastify + TypeScript. Client: React PWA + iOS Shortcuts. MIT licensed.*

## Tính năng v0.1

- 🔐 **Ghép đôi QR + PIN 6 số** (hết hạn 60 giây, dùng một lần), Device Token riêng từng máy, thu hồi tức thì
- 📤 **Gửi file gốc iPhone → PC** stream thẳng xuống `Downloads/AirBridge`, không nạp vào RAM, không nén ảnh
- 📥 **Tải file PC → iPhone** hỗ trợ Range (tải tiếp đoạn)
- 📋 **Hộp gửi văn bản hai chiều** + lịch sử 50 mục (clipboard hệ thống qua Shortcuts ở v0.2 — Safari iOS khóa clipboard trên HTTP LAN)
- 🔗 **Mở link trên PC** từ iPhone
- 🖥️ Trang desktop `/desktop`: tạo QR/PIN, xem và thu hồi thiết bị
- 📱 PWA Dark Glassmorphism, thêm vào màn hình chính iPhone được
- ⚡ WebSocket thông báo tức thì: thiết bị mới, file mới, văn bản mới

## Cài đặt và chạy

Yêu cầu: Node.js ≥ 20, pnpm.

```bash
pnpm install
pnpm build
pnpm start
```

Server in ra địa chỉ LAN, ví dụ `http://192.168.1.10:8765`.

1. Trên PC mở `http://localhost:8765/desktop` → bấm **Tạo mã ghép đôi**.
2. iPhone quét QR (cùng Wi-Fi) → xác nhận ghép đôi.
3. Xong: gửi file, văn bản, link ngay trong PWA. Bấm **Chia sẻ → Thêm vào Màn hình chính** để dùng như app.

**Windows Firewall:** lần đầu chạy, Windows hỏi quyền mạng — chọn **Private (Riêng tư)**. Nếu đã lỡ chặn, mở TCP 8765 cho mạng Private trong Windows Defender Firewall. Wi-Fi công cộng có AP isolation có thể chặn thiết bị thấy nhau — AirBridge thiết kế cho Wi-Fi nhà.

## iOS Shortcuts (Share Sheet / Back Tap)

Hướng dẫn từng bước tạo phím tắt gửi ảnh từ Share Sheet, Back Tap gửi clipboard: xem [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md).

## Kiến trúc

TypeScript monorepo (pnpm workspaces): `apps/server` Fastify + WebSocket, `apps/web` React + Vite + Tailwind, `packages/shared` types dùng chung. Chi tiết: [`ARCHITECTURE.md`](ARCHITECTURE.md). Đánh giá khả quan và giới hạn iOS: [`docs/FEASIBILITY.md`](docs/FEASIBILITY.md).

## Bảo mật

- Token thiết bị 32 byte ngẫu nhiên, server chỉ lưu bản băm SHA-256.
- Tạo PIN và thu hồi thiết bị chỉ từ localhost.
- HTTP trong LAN **không mã hóa** — chỉ dùng trên Wi-Fi tin cậy, tuyệt đối không port-forward ra Internet. HTTPS cục bộ là mục tiêu v0.5.

## Lộ trình

| Bản | Nội dung |
| --- | --- |
| v0.1 | Core Transfer: ghép đôi QR/PIN, file hai chiều, hộp văn bản, PWA |
| v0.2 | Bộ Shortcuts Share Sheet/Back Tap, clipboard hệ thống, Instant Camera/Screenshot-to-PC |
| v0.3 | HEIC→JPG, remote control mini (media, âm lượng, khóa máy) |
| v1.0 | App Windows System Tray (Tauri v2 + Rust) |

## Kiểm chứng

```bash
pnpm start        # terminal 1
pnpm test         # terminal 2 — 17 kiểm tra HTTP thật
```

## Giấy phép

MIT — xem [LICENSE](LICENSE).
