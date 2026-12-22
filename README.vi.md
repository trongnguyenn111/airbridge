<div align="center">

<img src="apps/web/public/icons/icon.png" width="160" alt="Biểu tượng AirBridge">

# AirBridge

**Cầu nối mã nguồn mở, chạy hoàn toàn trong mạng nhà, giữa iPhone và máy Windows của bạn.**

[English](README.md) | **Tiếng Việt** | [中文](README.zh-CN.md)

[Trang web ghép nối](https://trongnguyenn111.github.io/airbridge/) · [Tải bản .exe](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) · [Hướng dẫn Phím tắt](shortcuts/README.md) · [Kiến trúc](ARCHITECTURE.md) · [Kịch bản demo](docs/DEMO.md) · [Kịch bản TikTok](docs/TIKTOK.md) · [Bảo mật](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)

<img src="docs/demo/desktop-demo.jpg" width="860" alt="Trang máy tính AirBridge trên màn hình nền đen: ghép đôi QR/PIN, thiết bị đã ghép, clipboard hai chiều">

<sub>Giao diện thật AirBridge dựng trên khung màn hình nền đen — ảnh minh họa, không phải ảnh chụp máy thật. Giao diện điện thoại: <a href="docs/demo/mobile-demo.png">docs/demo/mobile-demo.png</a>.</sub>

</div>

AirBridge kết nối **iPhone không jailbreak** với **máy Windows** qua mạng LAN trong nhà —
không server trung gian, không tài khoản đám mây. Quét QR ghép đôi một lần, sau đó gửi
ảnh/file gốc hai chiều, đồng bộ clipboard, mở link trên PC, tự chuyển HEIC sang JPG, chụp
ảnh gửi thẳng lên PC và (chỉ khi bạn bật) điều khiển âm lượng/nhạc hoặc khóa máy từ điện
thoại. Mọi thứ nằm trong Wi-Fi nhà của bạn.

## Cài đặt

| Nền tảng | Cách cài | Trạng thái |
|---|---|---|
| Windows x64 | Tải `AirBridge.Setup.1.0.1.exe` (bản cài) hoặc `AirBridge-Portable-1.0.1.exe` (bản portable) ở [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) | CI build trên `windows-latest`; chưa kiểm chứng trên máy Windows thật |
| Mọi PC (từ mã nguồn) | Node.js ≥ 20 + pnpm 10, rồi chạy các lệnh bên dưới | Đã kiểm chứng trên Linux (test + smoke) |
| iPhone | Không cần cài: quét QR ghép đôi bằng Safari, rồi **Chia sẻ → Thêm vào Màn hình chính** (PWA) | Chưa kiểm chứng trên iPhone thật |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Sau đó mở `http://localhost:8765/desktop` trên PC, bấm **Tạo mã PIN ghép đôi**, rồi dùng
iPhone cùng Wi-Fi nhà quét mã QR. Mọi bản phát hành nằm ở
[GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/latest).

## Vì sao AirBridge

- **Không có đám mây ở giữa.** File và clipboard đi thẳng giữa iPhone và PC trong mạng nhà —
  không tải lên server trung gian nào, cũng không cần tạo tài khoản.
- **File gốc, không bị nén.** Ảnh và video nhiều GB stream thẳng xuống đĩa
  (`Downloads/AirBridge`), không nén lại, không nạp vào RAM.
- **Ghép đôi thu hồi được.** Mã PIN 6 số sống 60 giây và dùng một lần; mỗi thiết bị một
  token riêng (chỉ lưu băm SHA-256), thu hồi là ngắt kết nối ngay.
- **Giới hạn nói thẳng.** Lưu lượng LAN là HTTP thường (chỉ dùng Wi-Fi nhà đáng tin, tuyệt
  đối không mở cổng 8765 ra Internet), bản `.exe`/luồng iPhone thật chưa kiểm chứng trên
  máy thật — xem [VERDICT.md](VERDICT.md) để biết đã đo gì, chưa đo gì.

## Dùng thử trong 3 phút 🚀

1. **Trên PC:** cài Node.js ≥ 20 + pnpm 10, chạy `pnpm install --frozen-lockfile && pnpm build && pnpm start`.
2. **Ghép đôi:** mở `http://localhost:8765/desktop` → **Tạo mã PIN ghép đôi** → iPhone (cùng Wi-Fi nhà) quét QR.
3. **Gửi thử:** chọn 1 ảnh trên iPhone gửi sang PC, rồi copy 1 dòng chữ và dán trên PC bằng `Ctrl+V`.
4. **Dùng như app:** trên iPhone bấm **Chia sẻ → Thêm vào Màn hình chính**.

Kẹt ở bước nào xem mục **Câu hỏi thường gặp** cuối trang. Muốn quay video giới thiệu?
Xem kịch bản sẵn: [docs/TIKTOK.md](docs/TIKTOK.md) · kịch bản demo: [docs/DEMO.md](docs/DEMO.md).

## Tính năng

- 🔐 **Ghép đôi QR + PIN 6 số** (hết hạn 60 giây kèm thanh đếm ngược trực quan, hướng dẫn
  + nút tạo PIN mới khi hết hạn, quy trình 3 bước ngắn tiếng Việt, dùng một lần), token riêng
  từng máy chỉ lưu băm SHA-256, thu hồi tức thì (WebSocket đóng mã 4401)
- 📤 **Gửi file gốc iPhone → PC** stream thẳng xuống `Downloads/AirBridge` (không giới hạn thời gian
  cứng 5 phút cho file nhiều GB), không nạp vào RAM, không nén ảnh; hàng đợi nhiều file có tốc độ
  (`MB/s`), thời gian còn lại (ETA), hủy từng file/tất cả, tạm dừng hàng đợi khi mất mạng + nút gửi
  lại lỗi; server tự dọn file dở khi hủy, quá thời gian chờ không có dữ liệu (`60s`) hoặc khi dừng
  server; chống trùng tên + path traversal
- 📥 **Tải file PC → iPhone** hỗ trợ `HEAD`, `ETag`, `Last-Modified`, `Range` + `If-Range` (tải
  tiếp đoạn an toàn khi file thay đổi), client tự nối tiếp khi đứt mạng/thiếu byte, hiện tốc độ/ETA
  và nút hủy, giữ thêm liên kết tải trực tiếp cho file rất lớn trên Safari
- 👁️ **Xem trước file ngay trong PWA**: bấm vào file ảnh bitmap (`.jpg/.png/.gif/.webp/...`)
  mở lightbox xem ảnh, bấm file văn bản (`.txt/.md/.json/.log`) xem trước tối đa 64 KB qua
  endpoint tải hiện có với header `Authorization: Bearer` (không lộ token vào URL/log) + `Range`;
  đóng bằng nút Đóng, `Esc` hoặc chạm nền tối; file khác giữ nút tải
- 🕒 **Lịch sử truyền gần đây** lưu `localStorage` phía trình duyệt (tối đa 100 mục: tên file,
  hướng gửi/nhận, kích thước, thời gian, trạng thái xong/hủy/lỗi) kèm nút **Xóa lịch sử**;
  không lưu nội dung file hay clipboard
- 🖼️ **HEIC → JPG tự động** khi upload (giữ cả gốc; lỗi chuyển đổi thì giữ gốc + báo lỗi,
  không bao giờ mất file), có công tắc trong Cài đặt
- 📸 **Instant Camera-to-PC**: chụp trong PWA hoặc bằng Phím tắt, ảnh về thẳng PC
- 📋 **Clipboard hai chiều**: chữ từ iPhone ghi thẳng vào clipboard Windows, kéo ngược
  clipboard PC về iPhone; lịch sử 50 mục, chống lặp/echo, nút dán nhanh, toast kèm nút Copy
  và tìm kiếm tiếng Việt không dấu
- 🔗 **Mở link trên PC**: chỉ http/https (chặn `javascript:`/`file:`/`data:`),
  mở bằng `execFile` args cố định, không qua shell
- 🎛️ **Điều khiển từ xa mini**: âm lượng, media, khóa máy — **mặc định TẮT**,
  chủ máy bật trong Cài đặt (API trả 403 khi đang tắt)
- 📱 **PWA + iOS Shortcuts**: gửi từ Share Sheet, Back Tap clipboard 2 chiều,
  mở link, chụp gửi PC ([hướng dẫn từng bước](shortcuts/README.md));
  WebSocket tự nối lại với exponential backoff + jitter (kèm timeout thiết lập kết nối),
  khôi phục phiên & tab đang mở sau khi reload kể cả khi PC đang khởi động lại, thông báo lỗi
  tiếng Việt dễ hiểu
- 🖥️ **Trang desktop** `/desktop`: ghép đôi QR/PIN (đếm ngược 60s, phóng to QR, 3 bước ngắn),
  quản lý thiết bị kèm trạng thái trực tuyến (`Đang nối` / `Ngoại tuyến`) theo thời gian thực,
  banner kết nối lại khi server gián đoạn, clipboard, lịch sử truyền gần đây, Cài đặt (HEIC, điều
  khiển từ xa, thư mục nhận, trạng thái) và phím tắt desktop (`/` hoặc `Ctrl+K` tìm clipboard,
  `Esc` đóng lightbox/modal)
- 🪟 **App Electron Tray cho Windows**, đóng gói NSIS + Portable `.exe`
  bằng GitHub Actions trên `windows-latest`

## Chạy từ mã nguồn

Yêu cầu: Node.js ≥ 20, pnpm 10 (xem `packageManager` trong `package.json`).

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Server in ra địa chỉ LAN, ví dụ `http://192.168.1.10:8765`.

1. Trên PC mở `http://localhost:8765/desktop` → bấm **Tạo mã PIN ghép đôi**.
2. iPhone quét QR (cùng Wi-Fi) → xác nhận ghép đôi.
3. Gửi file, văn bản, link ngay trong PWA. Bấm **Chia sẻ → Thêm vào Màn hình chính**
   để dùng như app.

**Windows Firewall:** chỉ mở TCP 8765 cho mạng *Private* (Wi-Fi nhà) — chạy
[`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1) bằng PowerShell quyền
Administrator, hoặc bấm Cho phép khi Windows hỏi lần đầu.

## App Windows (.exe)

Khi gắn tag `v*`, workflow `.github/workflows/release.yml` build app Electron Tray
trên `windows-latest` và đính kèm `.exe` NSIS + Portable vào GitHub Release.
Menu Tray: mở giao diện máy tính, mở thư mục nhận, xem trạng thái, thoát.
App tự khởi động server AirBridge cổng 8765.

> ⚠️ Nói thẳng: bản `.exe` **chưa kiểm chứng trên Windows thật**, luồng iPhone
> **chưa kiểm chứng trên iPhone thật**, và GitHub Actions CI/Release chưa chạy đo thật
> (không khẳng định 100%). Mọi kiểm thử tự động hiện mới chạy trên Linux
> (Vitest/Supertest + smoke HTTP thật). Chi tiết mục nào đã/chưa đo:
> [VERDICT.md](VERDICT.md), [PROGRESS.md](PROGRESS.md), [docs/DEMO.md](docs/DEMO.md).

## Bảo mật

- Tạo PIN, thu hồi thiết bị, sửa Cài đặt: **chỉ localhost** (chính máy PC);
  yêu cầu từ trang web lạ (Origin khác, hoặc tên miền lạ trỏ về 127.0.0.1 kiểu
  DNS rebinding) bị chặn 403. Thiết bị đã ghép đôi tự huỷ ghép đôi được trong PWA.
- Token thiết bị ngẫu nhiên 32 byte, chỉ lưu băm SHA-256 trong `data/devices.json`
  (ghi atomic). Thu hồi là ngắt WebSocket ngay.
- Điều khiển từ xa **mặc định TẮT**, chủ máy tự bật.
- Lệnh hệ điều hành chạy bằng `execFile` args cố định — không nội suy input vào shell.
  Mở link chỉ nhận http/https (link chứa mật khẩu bị chặn).
- Upload giữ chỗ file đích độc quyền: gửi song song không ghi đè nhau, symlink
  có sẵn không lái được file ra ngoài thư mục nhận; symlink trong thư mục nhận
  không được liệt kê/tải xuống.
- ⚠️ HTTP trong LAN **không mã hóa**. Chỉ dùng Wi-Fi nhà tin cậy, tuyệt đối không
  port-forward cổng 8765 ra Internet. HTTPS cục bộ là mục tiêu tương lai.
- Báo lỗi bảo mật: [SECURITY.md](SECURITY.md).

## Kiến trúc

Monorepo pnpm, TypeScript strict:

| Gói | Vai trò |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + static PWA cổng 8765; `PlatformAdapter` cho thao tác hệ điều hành |
| `apps/web` | React + Vite + Tailwind PWA: mobile `/`, desktop `/desktop` |
| `apps/desktop` | Electron Tray + electron-builder (NSIS/Portable) |
| `packages/shared` | Types dùng chung |

Chi tiết: [ARCHITECTURE.md](ARCHITECTURE.md) · Tiến độ: [PROGRESS.md](PROGRESS.md) ·
Thay đổi: [CHANGELOG.md](CHANGELOG.md) · Giấy phép thư viện: [NOTICE.md](NOTICE.md)

## Phát triển

```bash
pnpm typecheck   # tsc strict mọi gói
pnpm lint        # eslint
pnpm test        # build shared+server+web, Vitest + Supertest + smoke HTTP thật
pnpm build       # shared + server + web + desktop
```

Đóng góp: [CONTRIBUTING.md](CONTRIBUTING.md). Giấy phép MIT: [LICENSE](LICENSE)
(thư viện bên thứ ba giữ giấy phép riêng, gồm libheif-js LGPL-3.0 — xem [NOTICE.md](NOTICE.md)).

## Câu hỏi thường gặp

- **Có cần jailbreak / tài khoản đám mây không?** Không. iPhone nguyên bản, chạy trong Wi-Fi nhà (LAN), không server trung gian.
- **iPhone không thấy PC?** Kiểm tra cùng Wi-Fi, tắt VPN, cho phép Windows Firewall cổng 8765 mạng *Private*; Wi-Fi công cộng/cơ quan hay chặn thiết bị thấy nhau (AP isolation).
- **Ảnh HEIC gửi sang PC mở không được?** AirBridge tự tạo thêm bản JPG (giữ cả gốc), bật/tắt trong Cài đặt.
- **Có an toàn không?** Ghép đôi QR+PIN 60 giây, token từng máy, thu hồi tức thì; nhưng HTTP trong LAN chưa mã hóa — chỉ dùng Wi-Fi nhà tin cậy, không mở cổng ra Internet.
- **Đã hoàn thiện 100% chưa?** Chưa khẳng định: `.exe`/Windows thật và iPhone thật chưa kiểm chứng đầy đủ, xem [VERDICT.md](VERDICT.md).
