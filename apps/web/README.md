# AirBridge Web (PWA)

React + Vite + TypeScript + Tailwind CSS v4. Dark Glassmorphism, tiếng Việt, mobile-first.

## Route (cùng cổng server 8765)

- `/` — giao diện điện thoại: ghép đôi PIN (QR mở `/?pair=<PIN>` tự điền PIN),
  gửi file (progress thật), chụp gửi thẳng (Instant Camera), file trên PC,
  clipboard, mở link trên PC, điều khiển từ xa mini, tự huỷ ghép đôi.
- `/desktop` — giao diện máy tính: tạo PIN + QR, danh sách thiết bị, thu hồi
  ghép đôi, clipboard, hướng dẫn iOS Shortcuts (kèm địa chỉ LAN), Cài đặt
  (HEIC, điều khiển từ xa, thư mục nhận).

Server cần phục vụ `dist/index.html` cho cả `/` và `/desktop` (SPA fallback),
cùng các API `/api/*` và WebSocket `/ws`.

## Chạy dev

```bash
pnpm install --frozen-lockfile   # ở thư mục gốc repo
pnpm --filter @airbridge/web dev # Vite dev, proxy /api và /ws -> http://localhost:8765
```

## Build

```bash
pnpm --filter @airbridge/web build   # tsc --noEmit && vite build -> dist/
pnpm --filter @airbridge/web preview # xem thử bản build (vẫn proxy API sang 8765)
```

PWA: `public/manifest.json` + `public/icons/icon.svg`/`icon.png` + `public/sw.js`
(service worker chỉ đăng ký ở bản build, không cache `/api`, `/ws` hay URL chứa
`?pair=`/`?token=`). Lưu ý: qua HTTP LAN không phải secure context nên Safari
iOS có thể không đăng ký service worker — Add to Home Screen vẫn tạo lối tắt;
chưa đo trên iPhone thật.
Token ghép đôi lưu ở `localStorage`, không có token thật trong source.
