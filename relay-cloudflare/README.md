# AirBridge relay công khai (Cloudflare Workers Free)

Relay WebSocket zero-knowledge cho gửi khác mạng: chỉ chuyển tiếp khung
ciphertext E2EE (P-256 ECDH + HKDF + AES-256-GCM) giữa PC và điện thoại
trong phòng 128-bit. Không phục vụ HTML/JS, không lưu file, không log nội dung.

## Vì sao Cloudflare Workers + Durable Objects

- Workers Free không cần thẻ; vượt hạn mức thì dừng, không phát sinh phí.
- Hạn mức free/ngày: 100.000 request Worker + 100.000 request Durable
  Object (tin WebSocket đến tính 20:1), 13.000 GB-giây duration, egress
  không tính phí. WebSocket hibernation: phòng chờ quét QR gần như không
  tốn duration.
- Giới hạn thật: hết hạn mức ngày thì relay ngừng tới 00:00 UTC; CPU
  10 ms/request trên free; file tối đa theo trần phiên 560 MiB.

## Chống lạm dụng (relay công khai, không token)

Token đăng ký không dùng ở bản công khai vì token đóng gói trong app
không còn là bí mật. Thay vào đó: phòng 128-bit ngẫu nhiên, QR hết hạn
tối đa 15 phút, 1 điện thoại/phòng, tối đa 10 lượt JOIN/phòng, khung
tối đa 512 KiB, phiên tối đa 560 MiB và 2 giờ, idle 60 giây tự đóng,
file vẫn vào khu cách ly chờ chủ PC duyệt, E2E giữ nguyên.

## Deploy

```bash
cd relay-cloudflare
npx wrangler login   # đăng nhập tài khoản Cloudflare của chủ dự án
npx wrangler deploy
```

Sau deploy, địa chỉ relay là `wss://airbridge-relay.<subdomain>.workers.dev/ws`.
Đặt địa chỉ này làm relay mặc định trong AirBridge (Cài đặt → Khác mạng)
để bấm Khác mạng là quét 4G được ngay. Kiểm tra: `GET /health` trả
`{"ok":true,...}`.
