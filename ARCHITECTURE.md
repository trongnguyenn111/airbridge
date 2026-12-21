# Kiến trúc AirBridge

AirBridge kết nối iPhone (không jailbreak) với máy tính qua mạng LAN nhà, không server trung gian, không tài khoản đám mây.

```
iPhone (PWA / Shortcuts) ──HTTP + WebSocket (LAN, cổng 8765)──► Server trên PC
                                                                    │
                                          ┌─────────────────────────┼──────────────────┐
                                          │                         │                  │
                                   ~/Downloads/AirBridge     data/devices.json   Trang /desktop
                                   (file nhận, stream)       (token đã băm)      (QR/PIN, thu hồi)
```

## Monorepo (pnpm workspaces)

| Gói | Vai trò |
| --- | --- |
| `apps/server` | Fastify + TypeScript: API, WebSocket, phục vụ PWA cùng cổng 8765 |
| `apps/web` | React + Vite + Tailwind PWA: mobile tại `/`, desktop tại `/desktop` |
| `packages/shared` | Types dùng chung: `DeviceInfo`, `PairingSession`, `TransferItem`, `WsEvent`, `ApiResponse` |

## Ghép đôi và bảo mật

1. Trang `/desktop` trên PC (chỉ localhost) gọi `POST /api/pairing/create` → PIN 6 số, sống 60 giây, kèm QR chứa `http://<LAN_IP>:8765/?pair=<PIN>`.
2. iPhone quét QR hoặc nhập PIN → `POST /api/pairing/verify` → server xóa PIN ngay sau khi dùng, cấp Device Token `crypto.randomBytes(32)`.
3. Server chỉ lưu **băm SHA-256** của token trong `data/devices.json`, không lưu token gốc.
4. Mọi API còn lại cần `Authorization: Bearer <token>`; thiết bị lạ nhận `401`.
5. `DELETE /api/devices/:id` (chỉ localhost) thu hồi token và ngắt WebSocket của thiết bị đó ngay lập tức.

Giới hạn thật: HTTP trong LAN không mã hóa. Chỉ dùng trên Wi-Fi nhà tin cậy, không mở port-forward ra Internet. HTTPS cục bộ là mục tiêu v0.5.

## Truyền file

- Upload: `@fastify/multipart` stream thẳng xuống đĩa (`pipeline`), không nạp file vào RAM; chống trùng tên bằng hậu tố `(1)`, `(2)`; chống path traversal bằng `path.basename` + kiểm tra thư mục đích.
- Download: `GET /api/files/:filename` hỗ trợ `Range` (tải tiếp đoạn) và `Content-Disposition`.
- Thư mục nhận mặc định `~/Downloads/AirBridge`, đổi bằng biến môi trường `AIRBRIDGE_DOWNLOAD_DIR`.

## Clipboard và link

- Safari iOS khóa clipboard hệ thống trên HTTP LAN (không phải secure context), nên v0.1 có **hộp gửi văn bản** trong PWA + lịch sử 50 mục; clipboard hệ thống hai chiều qua iOS Shortcuts ở v0.2 (xem `docs/SHORTCUTS.md`).
- `POST /api/open-link` phát sự kiện WebSocket cho trang desktop mở link; mở trực tiếp trên Windows thuộc bản Tauri v1.0.

## Sự kiện WebSocket `/ws`

`pairing` (thiết bị mới ghép), `upload` (file mới), `clipboard` (văn bản mới), `open-link`, `revoke` (bị thu hồi).

## Lộ trình

- **v0.1 Core Transfer** (bản này): ghép đôi QR/PIN, truyền file hai chiều, hộp văn bản, PWA, trang desktop.
- **v0.2 Shortcuts**: bộ phím tắt Share Sheet/Back Tap, clipboard hệ thống, Instant Camera/Screenshot-to-PC.
- **v0.3 Smart Productivity**: HEIC→JPG, lịch sử clipboard đầy đủ, remote control mini (media, âm lượng, khóa máy).
- **v1.0 Tauri flagship**: app Windows System Tray (Tauri v2 + Rust), tự khởi động, mở link/file trực tiếp, ký số.
