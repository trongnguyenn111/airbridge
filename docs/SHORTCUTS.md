# AirBridge — iOS Shortcuts (Phím tắt)

> **Hướng dẫn từng bước hiện hành nằm ở [`shortcuts/README.md`](../shortcuts/README.md)**
> (5 phím tắt: gửi file Share Sheet, clipboard lên PC, clipboard về iPhone,
> mở link trên PC, chụp gửi PC). File này chỉ giữ bảng API để tra nhanh,
> tránh hai bản hướng dẫn lệch nhau. **Chưa đo trên iPhone thật.**

Mọi API Shortcuts cần header `Authorization: Bearer <device-token>`
(token lấy trong PWA sau khi ghép đôi, tab Clipboard → iOS Shortcuts Setup).
Địa chỉ server là IP LAN của PC, cổng 8765 — địa chỉ thật hiện ở mục
iOS Shortcuts Setup trên trang `/desktop`.

| Việc | Method + đường dẫn | Body | Trả về |
|---|---|---|---|
| Gửi file/ảnh lên PC | `POST /api/shortcuts/upload` | multipart, field `file` | `{ ok, file, size, files }` |
| Chụp gửi thẳng lên PC | `POST /api/shortcuts/camera` | multipart, field `file` | `{ ok, file, size, files }` |
| Gửi clipboard lên PC | `POST /api/shortcuts/clipboard` | JSON `{ "text": "..." }` | `{ ok, text, deduped, systemClipboard }` |
| Lấy clipboard từ PC | `GET /api/shortcuts/clipboard` | — | `{ ok, text, at, from }` |
| Mở link trên PC | `POST /api/shortcuts/open-url` | JSON `{ "url": "https://..." }` | `{ ok, url, openedVia }` |

- Chỉ link `http://`/`https://` được mở; scheme khác (kể cả link chứa mật
  khẩu dạng `https://user:pass@host`) bị trả lỗi 400.
- Token sai/đã bị thu hồi → 401. Thu hồi từng thiết bị trên trang `/desktop`
  của PC, hoặc thiết bị tự huỷ ghép đôi trong PWA.
- Ảnh `.heic` gửi lên được tự chuyển thêm bản `.jpg` nếu công tắc HEIC đang
  bật trong Cài đặt; file gốc luôn được giữ.
- Token nằm dạng chữ thường trong phím tắt: đừng chia sẻ phím tắt đã chứa
  token. Lộ token thì thu hồi thiết bị đó trên PC rồi ghép đôi lại.
