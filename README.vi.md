<div align="center">

<img src="docs/logo.png" width="320" alt="Biểu tượng AirBridge">

# AirBridge

**Cầu nối mã nguồn mở, chạy hoàn toàn trong Wi-Fi nhà, giữa iPhone và máy Windows của bạn.**

[English](README.md) | **Tiếng Việt** | [中文](README.zh-CN.md)

[Trang web ghép nối](https://trongnguyenn111.github.io/airbridge/) · [Tải bản .exe (v1.0.1)](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) · [Hướng dẫn Phím tắt](shortcuts/README.md) · [Kiến trúc](ARCHITECTURE.md) · [Kịch bản demo](docs/DEMO.md) · [Kịch bản TikTok](docs/TIKTOK.md) · [Bảo mật](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)

<img src="docs/demo/desktop-inbox-v130.png" width="860" alt="Giao diện máy tính AirBridge v1.3.0: ghép đôi QR, thiết bị và nút bật/tắt điều khiển PC, Hộp thư PC thông minh">

<sub>Ảnh chụp thật giao diện máy tính AirBridge v1.3.0 bằng Chromium headless trên Linux. Điều khiển PC trên điện thoại: <a href="docs/demo/mobile-remote-v130.png">mobile-remote-v130.png</a> · Trang khách QR: <a href="docs/demo/guest-qr-v130.png">guest-qr-v130.png</a> · Ảnh bản v1.0.1 cũ: <a href="docs/demo/desktop-demo.jpg">desktop-demo.jpg</a>, <a href="docs/demo/mobile-demo.png">mobile-demo.png</a>.</sub>

</div>

> **Phiên bản & trạng thái nói thẳng:** Bản phát hành chính thức hiện tại trên GitHub là **v1.0.1**. Mã nguồn hiện tại đang ở mốc **v1.3.0 (chưa phát hành)**, bao gồm nhóm tính năng **v1.2.0** (Hộp thư PC thông minh + Điều khiển PC) và **v1.3.0** (QR khách + đứt mạng gửi tiếp & kiểm tra file nguyên vẹn + tùy chọn bảo mật LAN HTTPS + tiện tay Windows + làm gọn UX). Kiểm thử tự động hiện chạy trên Linux (**Vitest 86/86**, **smoke HTTP thật 44/44**, **đo bố cục 390px & 1280px bằng Chromium headless**); **Windows thật, iPhone thật, file `.exe` và GitHub Actions thật vẫn chưa test** (không khẳng định 100%).

AirBridge kết nối **iPhone không jailbreak** với **máy Windows** qua Wi-Fi nhà — không đám mây,
không tài khoản, không máy chủ trung gian. Quét mã QR ghép đôi một lần, sau đó gửi ảnh/video/file
gốc hai chiều (đứt mạng tự gửi tiếp và tự kiểm tra file nguyên vẹn), gom gọn vào Hộp thư PC thông
minh, bật QR khách cho bạn bè gửi file không cần cài app, chép/dán chữ hai chiều, tự đổi ảnh HEIC
sang JPG và (chỉ khi bạn bật) dùng iPhone điều khiển chuột, bàn phím, slide, loa hoặc khóa màn hình PC.

## Cài đặt

| Nền tảng | Cách cài | Trạng thái |
|---|---|---|
| Windows x64 (bản phát hành v1.0.1) | Tải `AirBridge.Setup.1.0.1.exe` (bản cài) hoặc `AirBridge-Portable-1.0.1.exe` (portable) tại [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.0.1) | CI build trên `windows-latest`; chưa test trên máy Windows thật |
| Mọi PC (v1.3.0 từ mã nguồn, chưa phát hành) | Node.js ≥ 20 + pnpm 10, rồi chạy các lệnh bên dưới | Đã kiểm chứng trên Linux (typecheck + lint + Vitest 86/86 + smoke 44/44 + đo 390px Chromium) |
| iPhone | Không cần cài app: quét QR bằng Safari, rồi **Chia sẻ → Thêm vào Màn hình chính** | Chưa test trên iPhone thật |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Mở `http://localhost:8765/desktop` trên máy tính, bấm **Tạo mã QR ghép đôi**, rồi dùng Camera
iPhone (cùng Wi-Fi nhà) quét mã để bắt đầu dùng.

## Hướng dẫn nhanh 3 bước cho các tính năng mới

### 📥 Hộp thư PC thông minh (v1.2.0)
1. **Gửi từ iPhone:** Chọn ảnh, video, tài liệu hoặc ghi chú/link trên iPhone rồi gửi sang máy tính.
2. **Xem gọn theo từng nhóm:** Mở mục **Hộp thư** trên PC hoặc iPhone — file tự phân vào 6 nhóm (Ảnh, Video, Tài liệu, Âm thanh, File nén, Khác), tự báo nếu trùng nội dung (không bao giờ tự xóa file), còn file chương trình/chạy lệnh sẽ có cảnh báo và bị chặn mở trực tiếp.
3. **Thao tác một chạm:** Xem trước ảnh/file chữ, mở file hoặc mở thư mục trên PC, sao chép/mở link web, hoặc lưu ghi chú thành file `.txt`. Các quy tắc thư mục con chi tiết nằm gọn trong **Cài đặt nâng cao**.

### 🎛️ Điều khiển PC bằng iPhone (v1.2.0)
1. **Bật trên máy tính:** Ở trang `/desktop`, bấm nút bật **Điều khiển PC bằng iPhone** (mặc định **TẮT** để bảo vệ máy).
2. **Mở tab Điều khiển trên iPhone:** Chạm tab **Điều khiển** ở thanh dưới cùng và chọn nhanh chế độ **Chuột**, **Gõ chữ** hoặc **Slide/Loa**.
3. **Điều khiển dễ bằng một tay:** Vuốt vùng cảm ứng để di chuột, chạm để bấm chuột trái, gõ chữ/phím đặc biệt, chuyển slide, tăng giảm loa hoặc khóa màn hình PC (có xác nhận 2 bước chống bấm nhầm). *Lệnh điều khiển Windows thật chưa được test trên máy Windows vật lý; trên Linux chạy chế độ mô phỏng thử nghiệm.*

### 🎟️ QR khách gửi file không cần cài app (v1.3.0)
1. **Bật mã QR trên máy tính:** Ở `/desktop` → tab **QR khách**, chọn thời gian mở (mặc định **10 phút**) rồi bấm **Bật QR cho khách**.
2. **Khách quét và gửi ngay:** Bạn bè dùng Camera điện thoại quét QR là vào thẳng trang gửi file (`/guest`), không cần cài app — chỉ gửi được file/chữ vào PC, hoàn toàn không xem được file hay dữ liệu trên máy bạn.
3. **Chủ PC duyệt nhận hoặc xóa:** Mặc định file khách gửi nằm vùng chờ riêng — bạn bấm **Duyệt vào Hộp thư** để nhận vào `Downloads/AirBridge`, hoặc bấm **Từ chối & xóa** (xác nhận 2 bước) để xóa sạch. Có thể bấm tắt/thu hồi QR bất cứ lúc nào.

<div align="center">
<table>
<tr>
<td align="center"><img src="docs/demo/mobile-remote-v130.png" width="240" alt="Giao diện Điều khiển PC AirBridge v1.3.0 ở chiều rộng 390px"><br><sub>Điều khiển PC trên điện thoại (chụp Chromium 390px)</sub></td>
<td align="center"><img src="docs/demo/guest-qr-v130.png" width="240" alt="Giao diện trang khách QR AirBridge v1.3.0 ở chiều rộng 390px"><br><sub>Trang khách gửi file (chụp Chromium 390px)</sub></td>
</tr>
</table>
</div>

## Tính năng mới trong v1.2.0 & v1.3.0 (chưa phát hành)

### v1.2.0 — Hộp thư PC thông minh & Điều khiển PC (chưa phát hành)
- 📥 **Hộp thư PC thông minh** — tự phân loại 6 nhóm (Ảnh, Video, Tài liệu, Âm thanh, File nén, Khác); tùy chọn lưu thư mục con theo loại và/hoặc theo ngày (`YYYY-MM-DD`) trong `Downloads/AirBridge` (mặc định giữ thư mục phẳng cũ); tự phát hiện file trùng nội dung bằng SHA-256 theo luồng (chỉ gắn nhãn, tuyệt đối không tự xóa/ghi đè); cảnh báo rõ và chặn mở trực tiếp (`403`) với file chương trình/script (`.exe`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.sh`, `.js`, `.vbs`, `.scr`, `.jar`…); thẻ hành động cho chữ/link (chỉ mở `http`/`https`, lưu thành `.txt`); tìm kiếm tiếng Việt không dấu. *Nợ kỹ thuật: chưa làm OCR ảnh chụp màn hình.*
- 🎛️ **Điều khiển PC bằng iPhone** — di chuột/chạm click/click phải/cuộn dọc (`touch-action: none`), gõ chữ từ xa (≤500 ký tự) + các phím đặc biệt cho phép (`Enter`, `Backspace`, `Tab`, `Esc`, `Space`, mũi tên, `Home`/`End`/`PageUp`/`PageDown`, `F1`–`F12`), chuyển slide, âm lượng/nhạc và khóa màn hình. **Mặc định TẮT**, chỉ nhận lệnh trong danh sách cho phép (không nhận lệnh shell tùy ý), chỉ thiết bị đã ghép, giới hạn tần suất hai ngăn, có nhật ký điều khiển (không lưu nội dung chữ gõ) trong Cài đặt nâng cao. *Nợ kỹ thuật: chưa bật tắt/khởi động lại PC để tránh mất dữ liệu.*
- ⚡ **Nâng cấp truyền file & độ ổn định** — tốc độ `MB/s` + thời gian còn lại, hàng đợi gửi nhiều file có hủy/gửi lại & tự dọn file dở trên PC, xem trước ảnh/file chữ (≤64 KB) an toàn không lộ mã ghép nối vào URL, lịch sử truyền 100 mục trên trình duyệt, chép/dán chữ 2 chiều có tìm không dấu, WebSocket tự nối lại + trạng thái đang nối/chưa mở app + giữ phiên khi tải lại trang, phím tắt máy tính (`/` hoặc `Ctrl+K`, `Esc`), tự chuyển ảnh HEIC → JPG có tùy chọn giữ ảnh gốc.

### v1.3.0 — QR khách, Gửi tiếp/Kiểm tra file nguyên vẹn, Bảo mật LAN, Tiện tay Windows & UX (chưa phát hành)
- 🎟️ **QR Khách gửi file (`/guest`)** — chọn hạn 1–60 phút (mặc định **10 phút**), mã phiên 32 byte chỉ hiện **một lần** (PC chỉ lưu bản băm SHA-256), thu hồi tức thì và tự đóng khi hết giờ (`410`), cách ly tuyệt đối (chặn `403` mọi API chủ PC & WebSocket). Giới hạn mặc định an toàn (chỉnh trong Cài đặt nâng cao): **50 MB/file**, **200 MB/phiên**, **10 file/phiên**, tối đa **10 lần gửi/phút**, mặc định **chờ chủ PC duyệt** (`guestAutoAccept: false`, giữ ở `data/guest-quarantine/` cho tới khi duyệt hoặc xóa).
- 📤 **Đứt mạng gửi tiếp & tự kiểm tra file nguyên vẹn** — gửi file theo từng đoạn (`/api/uploads/init|chunk|complete`), rớt Wi-Fi hoặc tải lại trang tự gửi tiếp đúng chỗ đang dở; tải về từ PC hỗ trợ nối tiếp qua `HEAD`/`ETag`/`Range`/`If-Range`. Tự kiểm tra file nguyên vẹn bằng SHA-256 theo luồng (thuần JS 0 dependency chạy được cả trên HTTP mạng nhà; giới hạn tự tính trên điện thoại **256 MB**, máy tính **512 MB** — PC luôn kiểm tra mọi dung lượng). File lỗi khi truyền trả `422` (không báo thành công giả) và được giữ riêng tại `data/checksum-quarantine/`, không tự xóa.
- 🔐 **Tùy chọn Bảo mật LAN / HTTPS cục bộ (mặc định TẮT)** — tự sinh Local Root CA + chứng chỉ máy chủ ECDSA P-256 hạn 365 ngày thuần Node (0 dependency, `apps/server/src/tls.ts`), mở cổng HTTPS đồng hành `8766` khi bật, cho tải `airbridge-local-ca.crt` kèm hướng dẫn cài tin cậy từng bước ngay trong **Cài đặt nâng cao** và tài liệu [docs/lan-https-design.md](docs/lan-https-design.md). Mặc định vẫn giữ HTTP (dùng trong Wi-Fi nhà); cài chứng chỉ CA trên iPhone thật **chưa đo**.
- 🪟 **Tiện tay Windows** — kéo thả **gửi file từ PC sang iPhone** trên `/desktop` và cửa sổ kéo-thả gọn Electron (`?mode=drop`, chọn đúng iPhone khi có nhiều máy, iPhone hiện nút **Tải ngay**); tùy chọn menu chuột phải Explorer **“Gửi sang iPhone”** qua registry `HKCU` (không cần quyền Admin, chỉ chạy trên `win32`, Linux là no-op, gỡ cài đặt NSIS tự dọn sạch). *Chưa test trên Windows thật.*
- ✨ **Làm gọn UX dễ dùng** — mở lên hiểu ngay trong 3 bước, mỗi màn hình một nút chính rõ nhất, tiếng Việt đời thường (ẩn thuật ngữ kỹ thuật & cấu hình phức tạp vào **Cài đặt nâng cao**), thanh tab dưới tầm ngón cái trên iPhone, đồng hồ đếm ngược QR rõ ràng, xác nhận 2 bước chống bấm nhầm cho thao tác nguy hiểm; đã đo thực tế trên Chromium headless **390×844** và **1280×900** (0px tràn ngang, mọi nút chạm ≥44px).

### Kế hoạch 2.0 (để dành / nợ thiết kế — CHƯA triển khai)
- 🌍 **Gửi file khác mạng Internet (4G/5G ↔ PC ở nhà):** hiện dừng ở tài liệu thiết kế [docs/remote-access-design.md](docs/remote-access-design.md) (phân tích WebRTC/STUN/TURN/CGNAT, hoặc dùng ngay qua VPN cá nhân như WireGuard/Tailscale). Không gắn giao diện giả hay máy chủ trung gian tự bịa.
- 📡 **AirDrop thật qua AWDL:** để dành kế hoạch 2.0; AirBridge 1.2–1.3 chạy qua Wi-Fi nhà tiêu chuẩn.

## So sánh khách quan (chỉ dữ kiện kiểm chứng được)

| Tiêu chí | AirBridge (v1.3.0 chưa phát hành) | LocalSend | PairDrop | KDE Connect |
|---|---|---|---|---|
| Cần cài app trên iPhone | Không (PWA Safari + Phím tắt tùy chọn) | Có (app iOS) | Không (trình duyệt web) | Có (app iOS) |
| Cùng mạng / Khác mạng | Cùng mạng Wi-Fi nhà (khác mạng để dành 2.0: [docs/remote-access-design.md](docs/remote-access-design.md), hoặc qua VPN cá nhân) | Cùng mạng LAN | Cùng mạng LAN + khác mạng qua phòng signaling/TURN | Cùng mạng LAN |
| QR khách gửi file | Có (mặc định 10 phút, cách ly quyền, vùng chờ duyệt) | Không có link khách cách ly riêng | Có (link phòng trình duyệt) | Không (cần ghép đôi) |
| Hộp thư PC thông minh | Có (6 nhóm file, thư mục con tùy chọn, HEIC→JPG, báo trùng & kiểm tra nguyên vẹn, cảnh báo file chương trình, thẻ chữ/link) | Thư mục nhận / lưu nhanh | Lưu tải xuống trình duyệt | Thư mục nhận, clipboard, link |
| Điều khiển PC từ xa | Có, mặc định TẮT (chuột, bàn phím, slide, loa, khóa máy; code Windows chưa test máy thật) | Không | Không | Có (plugin native) |
| Giấy phép | MIT (kèm `libheif-js` LGPL-3.0 qua `heic-convert`, xem [NOTICE.md](NOTICE.md)) | MIT | GPL-3.0 | GPL-2.0 / GPL-3.0 |

## Tường lửa Windows & App `.exe`

- **Windows Firewall:** chỉ mở cổng TCP `8765` cho mạng *Private* (Wi-Fi nhà) — chạy [`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1) bằng PowerShell quyền Administrator, hoặc bấm Cho phép khi Windows hỏi lần đầu.
- **App Windows (`.exe`):** gắn tag `v*` sẽ kích hoạt `.github/workflows/release.yml` build bản NSIS + Portable `.exe` trên `windows-latest`. Bản `.exe` đã phát hành hiện là **v1.0.1**; bản 1.2.0/1.3.0 chưa tạo tag hay phát hành.

> ⚠️ **Giới hạn nói thẳng:** Bản `.exe`, điều khiển chuột/phím/mở file/menu chuột phải Explorer/clipboard PowerShell trên **Windows thật**, trải nghiệm cảm ứng/Shortcuts/tin cậy chứng chỉ CA HTTPS trên **iPhone thật**, và GitHub Actions CI/Release **chưa test trên máy thật**. Chi tiết: [CHANGELOG.md](CHANGELOG.md), [PROGRESS.md](PROGRESS.md), [VERDICT.md](VERDICT.md), [docs/DEMO.md](docs/DEMO.md).

## Bảo mật

- Tạo mã ghép đôi, ngắt ghép thiết bị, sửa cài đặt: **chỉ localhost** (chính máy PC; yêu cầu từ trang web lạ bị chặn `403`). Thiết bị đã ghép có thể tự ngắt nối ngay trên điện thoại.
- Mã thiết bị và mã khách dài 32 byte ngẫu nhiên, chỉ lưu bản băm SHA-256 trên đĩa (ghi atomic, quyền `0600` trên POSIX). Ngắt ghép là đóng WebSocket ngay lập tức.
- QR khách cách ly quyền (`403` mọi API chủ PC & WebSocket), mặc định chờ duyệt cùng giới hạn dung lượng/số file/tốc độ.
- Điều khiển PC **mặc định TẮT**, chỉ nhận lệnh trong danh sách cho phép, tuyệt đối không nhận lệnh shell. Thao tác hệ điều hành chạy qua `execFile` args cố định.
- ⚠️ Mặc định dùng HTTP trong Wi-Fi nhà (chưa mã hóa đường truyền). Chỉ dùng trên Wi-Fi nhà tin cậy, tuyệt đối không mở cổng `8765` ra Internet. Tùy chọn HTTPS cục bộ (cổng `8766`, mặc định TẮT) nằm trong **Cài đặt nâng cao** — xem [docs/lan-https-design.md](docs/lan-https-design.md) & [SECURITY.md](SECURITY.md).

## Kiến trúc & Phát triển

Monorepo pnpm, TypeScript strict toàn bộ:

| Gói | Vai trò |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + static PWA (cổng `8765`, HTTPS tùy chọn `8766`); `PlatformAdapter` |
| `apps/web` | React + Vite + Tailwind PWA: điện thoại `/`, máy tính `/desktop`, khách `/guest` |
| `apps/desktop` | Electron Tray + cửa sổ kéo-thả + menu chuột phải Explorer (`win32`-guarded) |
| `packages/shared` | Kiểu dữ liệu dùng chung, schema cài đặt, SHA-256 cuốn chiếu |

```bash
pnpm typecheck   # tsc strict mọi gói
pnpm lint        # eslint
pnpm test        # build shared+server+web, Vitest + Supertest + smoke HTTP thật
pnpm build       # shared + server + web + desktop
```

Tài liệu: [ARCHITECTURE.md](ARCHITECTURE.md) · [CHANGELOG.md](CHANGELOG.md) · [PROGRESS.md](PROGRESS.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [NOTICE.md](NOTICE.md) · [LICENSE](LICENSE)

## Câu hỏi thường gặp

- **Có cần jailbreak hay tài khoản đám mây không?** Không. iPhone nguyên bản, chạy trong Wi-Fi nhà, không server trung gian.
- **iPhone không kết nối được tới PC?** Kiểm tra cùng Wi-Fi nhà, tắt VPN, cho phép Windows Firewall cổng `8765` mạng *Private* (Wi-Fi công cộng thường chặn thiết bị thấy nhau).
- **Ảnh HEIC gửi sang Windows mở không được?** AirBridge tự tạo thêm bản JPG cạnh ảnh gốc (bật/tắt trong Cài đặt).
- **Đã test trên Windows & iPhone thật chưa?** Chưa: hiện mới qua kiểm thử tự động trên Linux (kể cả đo UI 390px trên Chromium headless), cần test máy thật theo checklist [docs/DEMO.md](docs/DEMO.md).
