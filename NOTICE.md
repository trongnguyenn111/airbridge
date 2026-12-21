# NOTICE — Giấy phép thư viện bên thứ ba

AirBridge phát hành theo giấy phép MIT (xem `LICENSE`). Các thư viện bên thứ ba
được dùng theo giấy phép của chúng:

| Thư viện | Vai trò | Giấy phép |
|---|---|---|
| fastify, @fastify/websocket, @fastify/multipart, @fastify/static | Server HTTP/WS/upload/static | MIT |
| qrcode | Tạo mã QR ghép đôi | MIT |
| react, react-dom | Giao diện PWA | MIT |
| vite, @vitejs/plugin-react, tailwindcss, @tailwindcss/vite | Build web | MIT |
| typescript | Typecheck/build | Apache-2.0 |
| eslint, @eslint/js, typescript-eslint, globals | Lint | MIT |
| tsx (chỉ dev) | Chạy server khi phát triển | MIT |
| heic-convert | Chuyển HEIC/HEIF → JPG/PNG | ISC |
| libheif-js (qua heic-convert) | Giải mã HEIF (WebAssembly) | LGPL-3.0 |
| jpeg-js (qua heic-convert) | Mã hóa JPEG | BSD-3-Clause |
| pngjs (qua heic-convert) | Mã hóa PNG | MIT |
| vitest, supertest, ws (chỉ test/dev) | Kiểm thử | MIT |
| electron, electron-builder (app desktop) | Đóng gói Windows Tray + NSIS/Portable | MIT |

Lưu ý LGPL-3.0 của libheif-js: AirBridge dùng thư viện qua npm như một
dependency độc lập (không sửa mã nguồn libheif-js); người dùng có thể thay thế
bản libheif-js trong `node_modules` bằng bản tương thích. Toàn văn giấy phép
nằm trong thư mục của từng package sau `pnpm install`.
