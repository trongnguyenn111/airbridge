<div align="center">

<img src="docs/logo.png" width="320" alt="Biểu tượng AirBridge">

# AirBridge

**Cầu nối mã nguồn mở, chạy hoàn toàn trong Wi-Fi nhà, giữa iPhone và máy Windows của bạn.**

[English](README.md) | **Tiếng Việt** | [中文](README.zh-CN.md)

[Trang web ghép nối](https://trongnguyenn111.github.io/airbridge/) · [Tải bản .exe (v1.4.0)](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) · [Trang gửi từ xa](https://trongnguyenn111.github.io/airbridge/remote.html) · [Hướng dẫn Phím tắt](shortcuts/README.md) · [Kiến trúc](ARCHITECTURE.md) · [Thiết kế Khác mạng](docs/remote-access-design.md) · [Kịch bản demo](docs/DEMO.md) · [Kịch bản TikTok](docs/TIKTOK.md) · [Bảo mật](SECURITY.md)

[![stars](https://img.shields.io/github/stars/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/stargazers)
[![license](https://img.shields.io/github/license/trongnguyenn111/airbridge?style=flat)](LICENSE)
[![release](https://img.shields.io/github/v/release/trongnguyenn111/airbridge?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![CI](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/trongnguyenn111/airbridge/actions/workflows/ci.yml)
[![downloads](https://img.shields.io/github/downloads/trongnguyenn111/airbridge/total?style=flat)](https://github.com/trongnguyenn111/airbridge/releases)
[![platform](https://img.shields.io/badge/platform-Windows%20%2B%20iPhone%20Safari-blue?style=flat)](#)
[![tests](https://img.shields.io/badge/tests-Vitest%20389%20%2B%20smoke%2063-brightgreen?style=flat)](#)

<img src="docs/demo/desktop-inbox-v130.png" width="860" alt="Giao diện máy tính AirBridge v1.3.0: ghép đôi QR, thiết bị và nút bật/tắt điều khiển PC, Hộp thư PC thông minh">

<sub>Ảnh chụp thật giao diện máy tính AirBridge v1.3.0 bằng Chromium headless trên Linux. Điều khiển PC trên điện thoại: <a href="docs/demo/mobile-remote-v130.png">mobile-remote-v130.png</a> · Trang khách QR: <a href="docs/demo/guest-qr-v130.png">guest-qr-v130.png</a> · Ảnh bản v1.0.1 cũ: <a href="docs/demo/desktop-demo.jpg">desktop-demo.jpg</a>, <a href="docs/demo/mobile-demo.png">mobile-demo.png</a>.</sub>

</div>

> **Phiên bản & trạng thái nói thẳng:** Bản **v1.4.0 đã phát hành ngày 24/12/2026** trên [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) kèm `AirBridge.Setup.1.4.0.exe` (99.192.917 byte) và `AirBridge-Portable-1.4.0.exe` (88.084.614 byte). Màn hình chính desktop có hai nút lớn — **📶 Cùng Wi-Fi** và **🌍 Khác mạng / ở xa (4G)** — gửi khác mạng dùng ngay relay Cloudflare Workers miễn phí mặc định của dự án (`airbridge-relay.trongnguyenn180229.workers.dev`, mã hóa đầu-cuối, file vào khu cách ly chờ chủ PC duyệt; giới hạn gói miễn phí — phiên tối đa 560 MiB, tối đa 2 giờ, nhàn 60 giây tự đóng; vẫn tự host relay riêng được trong Cài đặt). Vòng A–H sau phát hành (giữ nguyên số phiên bản, commit local) bổ sung: xem trước video/audio/PDF (A), tải nhiều file dạng ZIP (B), hàng đợi gửi song song tối đa 3 file (C), thẻ cài PWA + đổi tên thiết bị/lần hoạt động cuối (D), đo tốc độ LAN trong chẩn đoán (E), tự đồng bộ clipboard opt-in mặc định tắt (F), giữ màn hình sáng khi truyền + tự khởi động cùng Windows mặc định tắt + kiểm tra bản mới trong app + link tải khách hết hạn + cài Phím tắt 1 chạm (H). Kiểm thử tự động xanh trên Linux (**Vitest 389/389**, **smoke HTTP thật 63/63**); **quét QR 4G bằng iPhone thật, cài trên Dell/Windows thật, Wake Lock/clipboard trên máy thật vẫn chưa đo** (không khẳng định 100%).

AirBridge kết nối **iPhone không jailbreak** với **máy Windows** qua Wi-Fi nhà — không tài khoản
đám mây, không cần server công khai. Quét mã QR ghép đôi một lần bằng Camera iPhone (hoặc mở nhanh
`http://<ten-may>.local:8765` ở v1.4.0), sau đó gửi ảnh/video/file gốc hai chiều (đứt mạng tự gửi
tiếp và tự kiểm tra file nguyên vẹn), gom gọn vào Hộp thư PC thông minh, bật QR khách cho bạn bè
gửi file không cần cài app, chép/dán chữ hai chiều, tự đổi ảnh HEIC sang JPG và (chỉ khi bạn bật)
dùng iPhone điều khiển chuột, bàn phím, slide, loa, khóa màn hình hoặc hẹn tắt/khởi động lại PC.
Khi cần gửi file từ ngoài mạng nhà, v1.4.0 bổ sung tùy chọn **Gửi từ xa** qua
**relay Cloudflare Workers miễn phí mặc định của dự án** (hoặc relay tự host của chính bạn)
với mã hóa đầu-cuối (P-256 ECDH + AES-256-GCM), file vào khu cách ly chờ chủ PC duyệt.

## Vì sao AirBridge — thứ các lựa chọn khác không gộp được

LocalSend, PairDrop, KDE Connect đều tốt; AirBridge sinh ra cho đúng việc
**iPhone không jailbreak ↔ máy Windows** và gộp những thứ không công cụ nào gộp trong một
luồng không-cài-app (bảng đầy đủ: [So sánh](#so-sánh-khách-quan-chỉ-dữ-kiện-kiểm-chứng-được)):

- 🌍 **Gửi khác mạng mã hóa đầu-cuối, dùng ngay** — gửi từ 4G/5G hay Wi-Fi khác qua relay
  Cloudflare Workers miễn phí mặc định của dự án (hoặc tự host relay riêng); P-256 ECDH +
  AES-256-GCM, relay chỉ thấy dữ liệu đã mã hóa, file vào khu cách ly chờ chủ PC duyệt.
  LocalSend/KDE Connect chỉ cùng mạng LAN; PairDrop khác mạng qua phòng signaling/TURN,
  không có khu cách ly chờ chủ duyệt.
- 🔁 **Đứt mạng gửi tiếp + kiểm tra nguyên vẹn** — gửi/tải theo khối, rớt Wi-Fi tự nối tiếp,
  mọi file kiểm SHA-256, chỉ hiện **“Đã lưu trên PC”** khi byte đã thật sự nằm trên đĩa.
  Các lựa chọn khác đứt là gửi lại từ đầu.
- 🧭 **Tự chọn đường nhanh** — AirBridge đo và gợi ý Cùng Wi-Fi hay relay từ xa nhanh hơn cho
  lần gửi này, thay vì để bạn đoán.
- 📥 **Hộp thư PC thông minh + kéo thả ra ngoài** — file đến tự phân 6 nhóm, HEIC→JPG, báo
  file trùng, cảnh báo file chương trình, trích thẻ link/số điện thoại/OTP; kéo thẳng file
  từ Hộp thư ra Explorer hay app khác.
- 🎟️ **QR khách cách ly** — bạn bè gửi file không cần app, không ghép đôi; quyền khách không
  xem được file/Hộp thư/clipboard/điều khiển của bạn (`403` ở mọi nơi khác), file chờ bạn
  duyệt, QR hết hạn và thu hồi ngay được.
- 🎛️ **Điều khiển PC từ trình duyệt iPhone** — touchpad, bàn phím, slide, loa, khóa máy, hẹn
  tắt/khởi động lại; mặc định TẮT, chỉ trong LAN, không bao giờ mở qua relay.
- 🧾 **Biên nhận chống sửa lén + cập nhật streaming** — biên nhận xuất ra có vân tay SHA-256 kiểm tra lại được trong app (chống sửa lén, không phải chữ ký số); bản mới tải theo dòng với tiến độ thật, hủy được, băm kiểm chứng ngay khi tải.
- 📱 **iPhone không cài gì** — Camera gốc → Safari PWA. Không jailbreak, không tài khoản mây.

Giới hạn nói thẳng ở dưới: iPhone/Windows/4G thật **chưa đo** — kiểm thử tự động trên Linux
xanh (**Vitest 389/389**, **smoke HTTP thật 63/63**).

## Cài đặt (dễ hiểu cho người dùng thường)

### 1. Trên máy tính Windows (khuyên dùng — bản v1.4.0 phát hành 24/12/2026)
- **Bản cài đặt (tiện nhất):** Tải [`AirBridge.Setup.1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) (99.192.917 byte) rồi bấm chạy để cài như phần mềm Windows bình thường.
- **Bản Portable (chạy luôn không cần cài):** Tải [`AirBridge-Portable-1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) (88.084.614 byte) rồi bấm mở trực tiếp.
- Mở AirBridge lên là giao diện máy tính (`http://localhost:8765/desktop`) tự mở và **hiện sẵn mã QR** để kết nối.

### 2. Trên iPhone (KHÔNG cần cài app)
- Đảm bảo iPhone và máy tính đang bắt **cùng một mạng Wi-Fi nhà**.
- Mở ứng dụng **Camera** mặc định trên iPhone, đưa lên **quét mã QR** trên màn hình PC rồi chạm vào đường dẫn để mở bằng **Safari**.
- Tùy chọn: bấm **Chia sẻ → Thêm vào Màn hình chính** để dùng như ứng dụng bình thường.

### 3. Khi ở khác mạng / ra ngoài dùng 4G (v1.4.0)
- Trên máy tính, ở ngay dưới đầu trang màn hình chính `/desktop` có hai nút lớn: **📶 Cùng Wi-Fi** và **🌍 Khác mạng / ở xa (4G)** — bấm nút Khác mạng.
- Dùng ngay được qua **relay Cloudflare Workers miễn phí mặc định của dự án** (`airbridge-relay.trongnguyenn180229.workers.dev`, không cần mã đăng ký; giới hạn gói miễn phí: phiên tối đa 560 MiB, tối đa 2 giờ, nhàn 60 giây tự đóng). Muốn riêng tư/tự chủ hơn vẫn tự chạy relay riêng (`node scripts/relay.mjs` hoặc bản Rust tại [`crates/airbridge-relay/`](crates/airbridge-relay/README.md)) rồi trỏ Cài đặt sang đó — xem [docs/remote-access-design.md](docs/remote-access-design.md).
- Bấm **Tạo QR gửi từ xa (10 phút)** rồi dùng Camera iPhone quét để gửi file mã hóa đầu-cuối vào khu cách ly chờ bạn duyệt trên PC.

### Chạy bản v1.4.0 từ mã nguồn

| Nền tảng | Cách cài / chạy | Trạng thái |
|---|---|---|
| Windows x64 (v1.4.0 đã phát hành 24/12/2026) | Tải [`AirBridge.Setup.1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) (99.192.917 byte) hoặc [`AirBridge-Portable-1.4.0.exe`](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) (88.084.614 byte) | CI build trên `windows-latest`; chưa đo trên máy Dell/Windows thật |
| Mọi PC (v1.4.0 từ mã nguồn) | Node.js ≥ 20 + pnpm 10, rồi chạy các lệnh bên dưới | Đã kiểm chứng trên Linux (typecheck + lint + Vitest 389/389 + smoke 63/63 + Rust `cargo test` 26/26) |
| iPhone | Không cần cài app: quét QR bằng Camera mở Safari (cùng Wi-Fi nhà), hoặc quét QR gửi từ xa qua relay WSS tự host | Chưa đo trên iPhone thật & mạng 4G thật |
| Android (Chrome) | Cùng giao diện web như iPhone (API web chuẩn File/XHR/fetch, không cài app): quét QR bằng camera điện thoại mở Chrome cùng Wi-Fi; tên thiết bị mặc định tự nhận “Android” | **Chưa đo trên máy Android thật** — dùng chung đường code với iOS Safari, mới qua kiểm thử tự động; tính năng riêng iOS (Phím tắt/Back Tap, đổi HEIC) không áp dụng |

```bash
git clone https://github.com/trongnguyenn111/airbridge.git
cd airbridge
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

## Hướng dẫn nhanh 3 bước cho các tính năng chính

### 📥 Hộp thư PC thông minh (v1.2.0)
1. **Gửi từ iPhone:** Chọn ảnh, video, tài liệu hoặc ghi chú/link trên iPhone rồi gửi sang máy tính.
2. **Xem gọn theo từng nhóm:** Mở mục **Hộp thư** trên PC hoặc iPhone — file tự phân vào 6 nhóm (Ảnh, Video, Tài liệu, Âm thanh, File nén, Khác), tự báo nếu trùng nội dung (không bao giờ tự xóa file), còn file chương trình/chạy lệnh sẽ có cảnh báo và bị chặn mở trực tiếp.
3. **Thao tác một chạm:** Xem trước ảnh/file chữ, mở file hoặc mở thư mục trên PC, sao chép/mở link web, hoặc lưu ghi chú thành file `.txt`. Các quy tắc thư mục con chi tiết nằm gọn trong **Cài đặt nâng cao**.
4. **“Đã gửi” ≠ “Đã lưu trên PC” (vòng 3):** đạt 100% mới nghĩa là byte đã rời điện thoại — giao diện hiện **“Chờ PC xác nhận…”** cho tới khi server trả biên nhận (`receipt.saved: true`) sau khi ghi file xong, lúc đó mới hiện **“Đã lưu trên PC”** kèm đường dẫn. Lịch sử truyền (chỉ metadata, không lưu nội dung file) hiện cùng phân biệt này và có nút **Gửi lại** 1 chạm khi file còn trong phiên mở trang.
5. **Gửi cả thư mục giữ cấu trúc (vòng 4):** bấm **📂 Chọn thư mục** hoặc kéo-thả thư mục vào khung gửi — từng file đi đường nối tiếp như gửi lẻ (tiến trình + biên nhận **Đã lưu trên PC** theo từng file) và nằm đúng thư mục con trên PC, không bị rải theo loại/ngày. Giới hạn rõ ràng: tối đa **500 file**, tổng **8 GB**, sâu tối đa **8 cấp** mỗi lần gửi (server ép trần theo batch); thư mục rỗng không được tạo lại, tên dành riêng Windows (vd `CON`) bị loại kèm lý do. Khách QR không gửi được thư mục, vẫn giữ giới hạn phiên khách cũ.
6. **Dán ảnh thẳng vào Hộp thư PC (vòng 5):** sao chép ảnh chụp màn hình hoặc ảnh bất kỳ rồi dán (Ctrl+V / chạm giữ → Dán) ở bất kỳ tab nào trên trang đã ghép đôi — ảnh được gửi như file ảnh qua đường nối tiếp cũ (tiến trình + biên nhận **Đã lưu trên PC**, nguồn Hộp thư “clipboard”). Giới hạn rõ ràng: chỉ **PNG/JPEG/GIF/WebP/BMP** (không SVG/HEIC), tối đa **25 MB/ảnh** và **10 ảnh/lần dán**, server ép thật kể cả kiểm tra magic bytes; dán chữ vào ô nhập không bị ảnh hưởng. Khách QR cũng dán được, qua đường upload khách cũ với nguyên giới hạn phiên khách (duyệt, số file, dung lượng).
7. **Thẻ thông minh trong ghi chú (vòng 6):** đoạn chữ gửi vào Hộp thư tự hiện thẻ bấm được cho **link `http`/`https`** (hiện tên miền, bấm **Mở link**/**Sao chép**), **số điện thoại Việt Nam/quốc tế hợp lệ** (bấm **Gọi**/**Sao chép**) và **mã OTP** khi có ngữ cảnh mã xác thực (bấm **Sao chép mã**, kèm cảnh báo đừng chia sẻ). AirBridge **không tự mở/gọi** gì cả; link `javascript:`/`data:` và scheme lạ không bao giờ thành thẻ mở được.
8. **Nén ảnh tùy chọn trước khi gửi (vòng 7):** ở tab **Gửi file**, **Giữ gốc** là mặc định (chọn file là gửi ngay, không đổi gì). Chọn **Nén nhẹ** (cạnh dài ≤2560px, chất lượng 90), **Nén vừa** (≤1920px, chất lượng 82) hoặc **Nén mạnh** (≤1280px, chất lượng 72) thì ảnh JPG/HEIC đã chọn sẽ chờ trong danh sách xem lại, hiện **dung lượng ước tính sau nén** từng ảnh và tổng trước khi bấm **Gửi**. Nén chạy ngay trên điện thoại (canvas thu nhỏ + mã hóa lại JPEG); bản nén chỉ được gửi khi thật sự nhỏ hơn gốc ít nhất 2% — không thì tự gửi gốc. Video, PNG và file khác luôn gửi nguyên. Lưu ý: bản nén là JPG và mất thông tin EXIF/vị trí; ảnh gốc trên điện thoại không bị đụng. HEIC chỉ nén được khi trình duyệt tự giải mã được; không thì gửi HEIC gốc và PC vẫn tự tạo bản JPG như cũ.
9. **Tìm, lọc và xóa hàng loạt trong Hộp thư (vòng 8):** tìm theo tên/nội dung **không dấu**, nhiều từ theo thứ tự bất kỳ (`dep anh` ra “Ảnh đẹp.jpg”), lọc theo nhóm loại, **khoảng ngày nhận** (Từ ngày/Đến ngày) và **đuôi file**, rồi bấm **☑️ Chọn để xóa** để tích file (hoặc chọn tất cả đang hiện), xem số file/tổng dung lượng và **xác nhận xóa vĩnh viễn** ở bước thứ hai. Chỉ file thật trong Hộp thư mới chọn/xóa được — ghi chú/link và file cách ly sai checksum không bao giờ bị xóa hàng loạt; server kiểm chứng lại từng mục và chặn đường dẫn thoát thư mục/symlink nên không xóa được gì ngoài thư mục nhận.

### 🎛️ Điều khiển PC & Nguồn từ xa (v1.2.0 – v1.4.0)
1. **Bật trên máy tính:** Ở trang `/desktop`, bấm nút bật **Điều khiển PC bằng iPhone** (mặc định **TẮT** để bảo vệ máy).
2. **Mở tab Điều khiển trên iPhone:** Chạm tab **Điều khiển** ở thanh dưới cùng và chọn nhanh chế độ **Chuột**, **Gõ chữ** hoặc **Slide/Loa**.
3. **Điều khiển an toàn bằng một tay:** Vuốt vùng cảm ứng để di chuột, chạm để bấm chuột trái, gõ chữ/phím đặc biệt, chuyển slide, tăng giảm loa, khóa màn hình hoặc hẹn **Tắt máy / Khởi động lại PC** (bắt buộc xác nhận 2 bước nêu rõ hậu quả, có nút **Hủy tắt máy** và giới hạn chặt 1 lần/60 giây). *Lệnh điều khiển Windows thật (chuột/phím & `shutdown.exe`) chưa được test trên máy Windows vật lý; trên Linux phần chuột/phím chạy chế độ mô phỏng thử nghiệm.*

### 🎟️ QR khách gửi file không cần cài app (v1.4.0)
1. **Bật mã QR trên máy tính:** Ở `/desktop` → tab **QR khách**, chọn thời gian mở (mặc định **10 phút**) rồi bấm **Bật QR cho khách**.
2. **Khách quét và gửi ngay:** Bạn bè dùng Camera điện thoại quét QR là vào thẳng trang gửi file (`/guest`), không cần cài app — chỉ gửi được file/chữ vào PC, hoàn toàn không xem được file hay dữ liệu trên máy bạn.
3. **Chủ PC duyệt nhận hoặc xóa:** Mặc định file khách gửi nằm vùng chờ riêng — bạn bấm **Duyệt vào Hộp thư** để nhận vào `Downloads/AirBridge`, hoặc bấm **Từ chối & xóa** (xác nhận 2 bước) để xóa sạch. Có thể bấm tắt/thu hồi QR bất cứ lúc nào.

### 🌍 Gửi file khác mạng qua relay mã hóa đầu-cuối (v1.4.0)
1. **Không cần cài gì (relay mặc định):** gửi khác mạng dùng ngay qua relay Cloudflare Workers miễn phí mặc định của dự án (mã hóa đầu-cuối; giới hạn gói miễn phí: phiên tối đa 560 MiB, tối đa 2 giờ, nhàn 60 giây tự đóng). Tùy chọn: tự chạy relay riêng trên VPS bất kỳ có reverse proxy TLS (`wss://`), chạy `RELAY_REGISTER_TOKEN=<bí-mật> node scripts/relay.mjs` (Node ≥ 20, 0 dependency) hoặc tùy chọn binary Rust thuần `std` [`crates/airbridge-relay/`](crates/airbridge-relay/README.md) (0 crate ngoài, ~561 KiB trên Linux, đỉnh RSS ~4,6–8,1 MiB).
2. **Tạo QR trên PC:** Ở đầu màn hình chính `/desktop`, bấm **🌍 Khác mạng / ở xa (4G)** rồi bấm tạo QR khác mạng 10 phút (nếu tự host relay thì nhập địa chỉ `wss://` + mã đăng ký 1 lần trong Cài đặt trước).
3. **Quét trên iPhone & duyệt trên PC:** Camera mở trang gửi tin cậy độc lập trên GitHub Pages (`docs/remote.html`), xóa ngay bí mật `#fragment` khỏi thanh địa chỉ, mã hóa đầu-cuối P-256 ECDH + AES-256-GCM và gửi từng khối 256 KiB qua relay. Relay không đọc được file và không cấp JavaScript. Trên PC, file khớp mã `manifestHash` sẽ vào khu cách ly chờ bạn bấm **Duyệt vào Hộp thư** hoặc **Từ chối & xóa**.

<div align="center">
<table>
<tr>
<td align="center"><img src="docs/demo/mobile-remote-v130.png" width="240" alt="Giao diện Điều khiển PC AirBridge v1.3.0 ở chiều rộng 390px"><br><sub>Điều khiển PC trên điện thoại (chụp Chromium 390px)</sub></td>
<td align="center"><img src="docs/demo/guest-qr-v130.png" width="240" alt="Giao diện trang khách QR AirBridge v1.3.0 ở chiều rộng 390px"><br><sub>Trang khách gửi file (chụp Chromium 390px)</sub></td>
</tr>
</table>
</div>

## v1.5.0 local (chưa phát hành)

- Gửi nhiều thiết bị, biên nhận SHA, tải cập nhật verified trong app, Safe Offload, Tường sự kiện, chunk thích ứng và asset nén sẵn.
- Hộp thư thông minh: Buổi chụp, Burst Rescue/Compare, Privacy Preflight, Deadline Radar, Study Pack theo môn Việt Nam, Exam Week, Import Guard, Duplicate Rescue, Storage Forecast, Caption Bank, Link Vault, Checklist ghi chú, Photo Diet, Guest Recap, Transfer Diary, Smart Rename Plan, Survival Kit, Consent Checklist, Device Story, Focus Mode, Print Pack, Weekly Goal, Memory Lane, File Type Diet, Backup Buddy, Tóm tắt Hộp thư, ghim mục, saved views, preset, sắp xếp, thẻ gọn và gập thẻ thông minh.
- Export local ẩn dữ liệu nhạy cảm ở nơi đã ghi rõ; không tự đăng, không tự xoá, không khẳng định AI nhận diện nội dung. iPhone 4G/Windows/Wake Lock/clipboard máy thật vẫn chưa đo.

## Tính năng mới trong v1.2.0 – v1.4.0

### v1.4.0 — mDNS `.local`, Nguồn PC từ xa & Gửi khác mạng E2EE tự host (đã phát hành 24/12/2026)
- 🆕 **Vòng A–H (sau phát hành, vẫn v1.4.0, 0 dependency mới)** — **A** xem trước video/audio/PDF qua endpoint Range có xác thực (`preload=metadata`, cảnh báo file lớn, SVG/HTML vẫn chỉ tải xuống); **B** chọn nhiều file **Tải ZIP** (ZIP STORE stream + CRC32, chỉ thiết bị ghép/localhost, khách `403`, tối đa 300 id, chặn traversal/symlink); **C** hàng đợi gửi song song (tối đa **3 file cùng lúc** cả điện thoại + desktop, tạm dừng/hủy từng file, tổng tốc độ/ETA trung thực); **D** thẻ cài PWA (hướng dẫn Thêm vào Màn hình chính iOS, prompt thật Android, ẩn thì nhớ, standalone thì không hiện) + shortcut manifest + đổi tên thiết bị ghép + lưu lần hoạt động cuối; **E** đo tốc độ LAN trong chẩn đoán (8 MiB mỗi chiều, không ghi đĩa, hủy được, giới hạn lượt); **F** tự đồng bộ clipboard (**opt-in, mặc định tắt** ở cả hai máy, chống vòng lặp bằng băm, trần 20.000 ký tự, không spam Hộp thư, ghi rõ giới hạn tab ẩn iOS); **H** giữ màn hình sáng khi truyền, công tắc tự khởi động cùng Windows (**mặc định tắt**, Cài đặt + Tray), kiểm tra bản mới trong app (GitHub Releases, chỉ mở trang tải, không tự cài), **link tải khách hết hạn** (chủ PC tạo cho từng file, token lưu băm, mặc định 15 phút, giới hạn lượt, thu hồi được, có QR; token khách gửi và token link tải không dùng thay nhau được), thẻ cài Phím tắt 1 chạm (sao chép địa chỉ/URL/mã ghép nối, mã không hiện dạng chữ).
- 🌍 **Gửi file khác mạng mã hóa đầu-cuối qua Relay tự host (0 dependency mới — thiết kế được Opus 5.5 / Arena Router review)** — máy chủ relay RFC 6455 thuần Node ([`scripts/relay.mjs`](scripts/relay.mjs)) **không bao giờ cấp HTML/JS**, bắt buộc `RELAY_REGISTER_TOKEN` (không đăng ký công khai), áp trần tổng kết nối (`maxConnections=256`, khớp `crates/airbridge-relay`) và trần theo IP (`maxConnectionsPerIp=32`); client PC kết nối outbound mặc định TẮT (`apps/server/src/remote-relay.ts`, `remote-crypto.ts`, `ws-minimal.ts`) có mutex tuần tự hóa `createSession`/`closeActiveSession`, vòng lặp ghi đủ chống partial write + hash trên đúng byte đã ghi, và `PING`/`PONG` định kỳ hai đầu phone+PC (giữ phiên QR đã khóa khi chọn file >60s nhưng vẫn đóng bảo vệ idle khi bỏ phiên); trang gửi sạch bản production trên GitHub Pages ([`docs/remote.html`](docs/remote.html), [`docs/remote.js`](docs/remote.js), không chứa hook test) bằng WebCrypto thuần (`P-256 ECDH` + bí mật QR 256-bit + `HKDF-SHA256` + proof `HMAC-SHA256` trên transcript chuẩn + `AES-256-GCM` counter 64-bit, nonce `0x00000000||counter`, AAD gắn session/hướng/counter); chỉ khóa QR sau `PHONE_FIN` hợp lệ; chunk 256 KiB (tối đa 8 chưa ACK, backpressure) + kiểm `manifestHash`; giới hạn file 512 MiB prototype, idle 60s, phiên tối đa 2h; PC lưu file tạm bằng tên UUID vào khu cách ly chờ duyệt (không điều khiển PC qua relay). Chi tiết kiến trúc & tiêu chí đo thật tại [docs/remote-access-design.md](docs/remote-access-design.md).
- 📂 **Gửi thư mục từ web giữ cấu trúc (vòng 4, 0 dependency mới)** — nút **Chọn thư mục** (`webkitdirectory`) + kéo-thả thư mục (`webkitGetAsEntry`) trên trang đã ghép đôi; client khai batch (`POST /api/folder-uploads`) để server ép trần **500 file / tổng 8 GB / sâu 8 cấp**, từng file vẫn upload nối tiếp + SHA-256 + receipt **Đã lưu trên PC** kèm đường dẫn tương đối; đường dẫn kiểm chứng từng đoạn (chặn traversal, ổ đĩa Windows, tên dành riêng) và thư mục đích tạo qua kiểm tra symlink từng cấp nên không ghi thoát khỏi `Downloads/AirBridge`; file trùng có sẵn được thêm hậu tố `(1)` không ghi đè; không tự mở hàng loạt file trên PC. Thư mục rỗng không tạo lại được (giới hạn API trình duyệt), symlink phía nguồn trình duyệt không phân biệt được với file thường; khách QR bị `403` khỏi API này và giữ nguyên giới hạn cũ. Chưa đo chọn/kéo-thả thư mục trên iPhone/Android/Dell thật.
- 🖼️ **Dán ảnh từ clipboard vào Hộp thư PC (vòng 5, 0 dependency mới)** — dán (Ctrl+V / chạm giữ → Dán) ở bất kỳ tab nào trên trang đã ghép đôi hoặc trang khách QR; ảnh vào hàng đợi như file thường (upload nối tiếp + SHA-256 + receipt **Đã lưu trên PC**, nguồn Hộp thư `clipboard`, tự đặt tên `anh-dan-<giờ>` khi tên clipboard chung chung). Giới hạn server ép thật cho thiết bị đã ghép: chỉ **PNG/JPEG/GIF/WebP/BMP** (loại SVG/HEIC/TIFF), **25 MB/ảnh**, **10 ảnh/lần dán**, đuôi file phải khớp MIME và magic bytes được kiểm tra lúc hoàn tất nên file giả danh không vào Hộp thư; dán chữ vào ô nhập giữ nguyên. Khách QR dán qua upload khách cũ nên giới hạn duyệt/số file/dung lượng của phiên giữ nguyên. Chưa đo dán ảnh clipboard trên iPhone/Android/Dell thật.
- 🔗 **Thẻ link/SĐT/OTP trong Hộp thư thông minh (vòng 6, 0 dependency mới)** — ghi chú chữ được trích thành thẻ bấm được: link chỉ nhận `http`/`https` viết tường minh đã kiểm chứng (hiện tên miền trước khi mở, mở tab mới `rel="noopener noreferrer"`, chặn `javascript:`/`data:`/`vbscript:`/`file:`/`blob:` kể cả `https://` lồng trong payload, link tương đối `//host`, `www.` trần và link chứa `user:pass@`); số điện thoại chỉ nhận định dạng hợp lệ (di động VN `03/05/07/08/09`, cố định `02x`, tổng đài `1800/1900`, `+84`/`0084`, quốc tế E.164 `+...` 7–15 chữ số, `+1` kiểm mã vùng NANP) với nút **Gọi** (`tel:+84...`) + **Sao chép**; mã OTP 4–8 ký tự chỉ trích khi có ngữ cảnh rõ (OTP/mã xác thực/verification code...) nên không nhầm năm/giá/số đơn, chỉ có nút **Sao chép mã** kèm cảnh báo đừng chia sẻ. Tối đa 12 thẻ/mục, quét 20.000 ký tự đầu, **không bao giờ tự mở/gọi/sao chép** — mọi hành động đều do người dùng bấm. Chưa đo bấm gọi/mở link trên iPhone/Android/Dell thật.
- 🗜️ **Nén JPG/HEIC tùy chọn ngay trên điện thoại, xem ước tính trước khi gửi (vòng 7, 0 dependency mới)** — **Giữ gốc** vẫn là mặc định và gửi ngay; Nén nhẹ/vừa/mạnh (cạnh dài ≤2560/1920/1280px, chất lượng JPEG 90/82/72) đưa ảnh đã chọn vào danh sách chờ xem lại với **dung lượng ước tính** từng ảnh + tổng (đổi mức nén là tính lại ngay, bỏ từng mục hoặc hủy toàn bộ được). Mã hóa bằng canvas thu nhỏ theo bước (áp hướng EXIF) + JPEG trên thiết bị; chỉ dùng bản nén khi nhỏ hơn gốc ít nhất 2%, lỗi giải mã/mã hóa tự quay về bản gốc, ảnh chụp bằng nút Chụp cũng qua cùng luồng xem lại. PNG/GIF/WebP/video/file khác không bao giờ bị đổi định dạng. Bản nén mất EXIF/vị trí; ảnh gốc trên điện thoại không đổi. Nén HEIC phụ thuộc trình duyệt có giải mã được HEIC không (iOS Safari mới) — chưa đo trên iPhone thật.
- 🔍 **Tìm/lọc Hộp thư + xóa hàng loạt có xác nhận (vòng 8, 0 dependency mới)** — tìm không dấu đa từ theo tên/nội dung (thứ tự tự do, `đ→d`), lọc nhóm loại kèm **khoảng ngày** (từ/đến, gồm hai đầu, ngày cục bộ) và **đuôi file**, server áp cùng quy tắc ở `GET /api/inbox?q=&filter=&from=&to=&ext=` (ngày/đuôi sai → `400`). Chế độ **Chọn để xóa** chỉ tích được file thật trong Hộp thư (ghi chú/link và file cách ly không chọn được), hiện số file + tổng dung lượng, bắt xác nhận lần hai kèm danh sách file; `POST /api/inbox/bulk-delete` còn bắt `confirm: true`, chỉ nhận id mục hộp thư (không bao giờ nhận đường dẫn từ client, tối đa 300), bỏ qua mục lạ/không phải file/cách ly, giữ file còn mục khác tham chiếu, và chỉ xóa trên đĩa qua kiểm tra từng đoạn chống traversal + symlink + realpath strictly inside thư mục nhận. Trang desktop/iPhone khác tự cập nhật qua sự kiện WebSocket `inbox-deleted`. Giao diện chọn/xóa chưa đo trên iPhone/Android/Dell thật.
- 💾 **Xuất/nhập cấu hình an toàn (vòng 9, 0 dependency mới)** — danh sách thiết bị đã ghép + thu hồi từng thiết bị đã có sẵn, nên vòng này thêm thẻ **Sao lưu cấu hình** (tab **Cài đặt** trên PC): xuất cài đặt ra file JSON, nhập sang máy khác với hộp xác nhận tóm tắt 2 bước. File **chỉ chứa các trường cài đặt theo allowlist — không bao giờ chứa token/băm token ghép đôi, phiên khách, mã đăng ký relay, khóa CA, clipboard hay nội dung Hộp thư**; cả hai endpoint **chỉ localhost**. Nhập file từ chối mọi khóa lạ (file lén chèn `tokenHash` bị `400`, không đổi gì), kiểm chứng kiểu/khoảng giá trị/URL, trường thiếu về mặc định, **ép tắt công tắc nhạy cảm** (điều khiển PC, tự mở link/file, tự nhận file khách, gửi từ xa qua relay) kể cả file ghi bật, và giữ thư mục nhận hiện tại (báo skipped) khi thư mục trong file không tạo được trên máy này. Giao diện chọn file/xác nhận chưa đo trên Dell/iPhone thật.
- 🩺 **Chẩn đoán kết nối ngay trong app (vòng 10, 0 dependency mới)** — thẻ **Chẩn đoán kết nối** (tab **Cài đặt** trên PC, và **Cài đặt nâng cao** trên điện thoại) kiểm tra 6 mục ngay trên máy tính: máy chủ, IP mạng nhà (riêng/link-local/công cộng, ghi rõ khi nhiều card mạng), mDNS `.local`, HTTPS mạng nhà (có chứng chỉ chưa/hết hạn/cần khởi động lại), relay gửi từ xa và thiết bị đã ghép. Mỗi mục báo trạng thái trung thực — **đạt / cảnh báo / lỗi / đang tắt / chưa kiểm chứng**: tính năng đang tắt không phải lỗi, mDNS “đạt” chỉ chứng minh PC đang phát (chưa chứng minh điện thoại phân giải được), relay cấu hình đủ vẫn là **chưa kiểm chứng** vì chẩn đoán không tự kết nối ra relay/Internet. Nút **Sao chép báo cáo** cho bản text gửi nhờ hỗ trợ đã che IP còn dải mạng (`192.168.x.x`), che tên máy `.local`, cắt mọi token/secret/fragment; `GET /api/diagnostics` chỉ localhost/thiết bị đã ghép (token khách QR bị `403`) và không bao giờ trả token, phòng/host relay hay tên thiết bị. Giao diện chạy/sao chép chưa đo trên Dell/iPhone thật.
- ⌨️ **Phím tắt desktop + thả file bất kỳ đâu + thông báo nhận xong (vòng 11, 0 dependency mới)** — vùng kéo-thả, kéo lên Tray, thông báo gửi xong và phím tắt trong trang (`/`, `Ctrl+K`, `Esc`) đã có sẵn, nên vòng này bổ sung phần còn thiếu: **phím tắt toàn cục `Ctrl+Alt+A`** trong app Electron mở/ẩn cửa sổ kéo-thả gọn từ bất kỳ đâu (phím bị ứng dụng khác chiếm thì menu Tray ghi rõ thay vì im lặng hỏng, và không tự giành lại phím mỗi vòng kiểm tra), **kéo-thả file ở bất kỳ đâu trong cửa sổ web/Electron desktop** với lớp phủ toàn cửa sổ gửi tới thiết bị đã ghép (thả ngoài khung không còn làm trình duyệt tự mở file mất trang; kéo chữ vào ô nhập giữ nguyên), **`Ctrl+O`** chọn file gửi, và **thông báo desktop khi nhận file xong** — Electron nghe WebSocket localhost nên báo cả khi chỉ chạy ở khay hệ thống, nhiều file dồn dập gom thành 1 thông báo, bấm vào mở Hộp thư; trang trình duyệt chỉ báo khi tab đang ẩn/mất tiêu điểm và đã được cấp quyền thông báo để tránh báo trùng. Cả thông báo lẫn phím tắt toàn cục mặc định **BẬT**, tắt được trong **Cài đặt** hoặc menu Tray. Phím tắt/thông báo/kéo-thả trên Dell/Windows thật chưa đo.
- 🌓 **Giao diện sáng/tối — mặc định theo hệ thống + chọn tay lưu local (vòng 12, 0 dependency mới)** — trước đây giao diện chỉ có nền tối cứng; nay mặc định theo `prefers-color-scheme` của hệ thống và có bộ chọn **Hệ thống / Sáng / Tối** ở đầu trang máy tính, điện thoại và trang khách. Lựa chọn tay chỉ lưu trong `localStorage` của chính trình duyệt đó (`airbridge.theme`, không gửi lên server), áp dụng trước khi vẽ trang nên không nháy màu, đồng bộ giữa các tab và đổi theo hệ thống ngay khi đang để Hệ thống; trang gửi từ xa độc lập cũng theo sáng/tối hệ thống. Cặp màu chữ/nền được khóa bằng test tương phản WCAG (≥ 4.5:1 ở cả hai giao diện, kể cả chữ trắng trên gradient nút chính) và mọi nút/ô chọn/vùng bấm tối thiểu **44px**. Hiển thị thật trên iPhone/Dell chưa đo.
- 🌐 **i18n UI chính — Tiếng Việt / English / 中文 + chọn ngôn ngữ lưu local (vòng 13, 0 dependency mới)** — trước đây giao diện cứng tiếng Việt (chỉ README 3 thứ tiếng); nay UI chính (đầu trang, tab, ghép đôi, nút/hành động chính, trạng thái kết nối, trang khách QR, bộ chọn giao diện/ngôn ngữ) mặc định theo ngôn ngữ trình duyệt (`navigator.languages`: `vi*` → Tiếng Việt, `zh*` → 中文 giản thể, còn lại English) và có bộ chọn **Hệ thống / Tiếng Việt / English / 中文** ở đầu trang máy tính (kể cả cửa sổ kéo-thả gọn), điện thoại và trang khách. Lựa chọn tay chỉ lưu trong `localStorage` của chính trình duyệt đó (`airbridge.language`, không gửi lên server), đặt `<html lang>` + meta description trước khi vẽ trang, đồng bộ giữa các tab và đổi theo `languagechange` khi đang để Hệ thống; cả 3 bản dịch được test khóa cùng tập khóa và cùng tập `{placeholder}`. Chuỗi sâu trong các mục nâng cao (thông báo lỗi chi tiết từ server…) vẫn tiếng Việt, sẽ dịch dần — không tuyên bố dịch 100%. Hiển thị thật trên iPhone/Dell chưa đo.
- ⚡ **Hiệu năng bundle/startup (vòng 14, 0 dependency mới, đo trước/sau trên Linux)** — trước đây web là 1 chunk JS 545.319 byte (gzip 164.104) chứa cả Mobile+Desktop+Guest, điện thoại phải tải cả code desktop + thư viện QR. Nay tách chunk theo route bằng `React.lazy` (+ chunk `react-vendor` riêng, hash không đổi khi code app đổi): JS ban đầu từng route **Mobile 414.041 B / gzip 131.590 (−24,1% / −19,8%)**, **Desktop 451.400 / 141.037 (−17,2% / −14,0%)**, **Guest 295.166 / 97.170 (−45,9% / −40,8%)**; tổng JS mọi chunk 545.984 B (+0,12% chi phí tách chunk, ghi rõ). Asset có hash trong `assets/*` được phục vụ `Cache-Control: public, max-age=31538900, immutable`, còn `index.html`/`sw.js`/manifest giữ `no-cache`. Server không còn nạp `heic-convert`/libheif-js lúc khởi động (dynamic import khi có file HEIC đầu tiên): import app server giảm trung vị 0,387s → 0,276s, Vitest giảm 40,18s (242 test) → 30,70s (249 test, collect 35,09s → 23,53s). `tsc` typecheck lặp lại dùng cache incremental (web ~8,0s → ~2,5s, server ~7,8s → ~2,5s; bản build emit không incremental). Thời gian tải trên iPhone/Dell thật chưa đo.
- 🔐 **Kiểm chứng bảo mật toàn diện (vòng 15, 0 dependency mới)** — tìm và sửa **lỗi chí tử qua mặt bằng đường dẫn mã hóa**: hook bảo mật so pathname thô trong khi Fastify giải mã percent-encoding trước khi khớp route, nên `/%61pi/settings/export` vào đúng route thật mà bỏ qua kiểm tra Origin/Host (DNS rebinding)/cách ly token khách (trang lạ đọc được file xuất cấu hình và lái được thao tác chỉ-localhost). Nay pathname được chuẩn hóa đúng như router. Đồng thời: thiết bị đã ghép đôi từng quản lý được phiên khách (tạo phiên auto-accept vượt giới hạn chủ PC, thu hồi phiên của chủ, tự duyệt file cách ly khách/relay, nhận nội dung khách qua WS) — quản lý khách nay **chỉ localhost** + sự kiện WS chỉ cho desktop, khớp mô hình "chờ chủ PC duyệt". Kèm trần flood khung text relay + dọn file cách ly mồ côi khi ghi hàng chờ lỗi, dọn bucket rate limiter khách, và hộp xác nhận nhập cấu hình hiện rõ thư mục nhận/relay/trang gửi sẽ bị trỏ tới đâu trước khi bấm nhập.
- 📡 **Responder mDNS / DNS-SD `.local` thật (0 dependency, `apps/server/src/mdns.ts`)** — tự viết hoàn toàn bằng Node (`node:dgram`, UDP multicast `224.0.0.251:5353`): chuẩn hóa tên máy an toàn thành `<ten-may>.local`, quảng bá `_airbridge._tcp.local`, phòng thủ packet malformed, thăm dò probe & tự đổi hậu tố `-2` khi trùng tên, rate-limit phản hồi, known-answer suppression (RFC 6762 §7.1), legacy unicast chỉ trả lời dải IP LAN/private, gửi goodbye `TTL=0` khi tắt server, hạ trạng thái trung thực & rơi về IP LAN khi bind hoặc gửi multicast lỗi (`EPERM`). Mặc định **BẬT** và tắt được trong **Cài đặt nâng cao**.
- ⏻ **Tắt / khởi động lại PC từ xa + Hủy tắt máy (`platform.ts`, `remote.ts`, `RemoteControlSection.tsx`)** — yêu cầu `remoteEnabled` đang bật + thiết bị đã ghép (chưa ghép `401`, khách `403`), **xác nhận 2 bước** ở UI, lệnh allowlist cố định qua `execFile` theo từng OS (Linux chỉ dùng `shutdown` hẹn giờ 1 phút, không fallback `systemctl` tắt tức thì), rate limit chặt **1 lần/60 giây** (tách ngăn riêng cho nút Hủy tắt máy và không tiêu hao lượt khi thất bại do thiếu quyền/không hỗ trợ), audit log sạch.

### v1.3.0 — Đã phát hành ngày 23/12/2026 (QR khách, Gửi tiếp/Kiểm tra nguyên vẹn, Bảo mật LAN, Tiện tay Windows & UX)
- 🎟️ **QR Khách gửi file (`/guest`)** — hạn 1–60 phút (mặc định **10 phút**), mã phiên 32 byte chỉ hiện **một lần** (PC chỉ lưu băm SHA-256), thu hồi tức thì (`410` khi hết hạn), cách ly quyền `403`, giới hạn an toàn (**50 MB/file**, **200 MB/phiên**, **10 file/phiên**, **10 lần gửi/phút**), mặc định **chờ chủ PC duyệt** (`data/guest-quarantine/`).
- 📤 **Đứt mạng gửi tiếp & tự kiểm tra file nguyên vẹn** — upload/download nối tiếp, SHA-256 theo luồng (thuần JS 0 dependency chạy được trên HTTP mạng nhà; file lỗi trả `422` và giữ riêng tại `data/checksum-quarantine/`, không tự xóa).
- 🔐 **Tùy chọn Bảo mật LAN / HTTPS cục bộ (mặc định TẮT)** — tự sinh Local Root CA + chứng chỉ ECDSA P-256 thuần Node (`apps/server/src/tls.ts`), cổng đồng hành `8766`, tải `airbridge-local-ca.crt` + hướng dẫn tại [docs/lan-https-design.md](docs/lan-https-design.md).
- 🪟 **Tiện tay Windows & làm gọn UX** — kéo thả **gửi file từ PC sang iPhone**, cửa sổ kéo-thả gọn Electron (`?mode=drop`), tùy chọn menu chuột phải Explorer `HKCU`, tiếng Việt đời thường đo trên Chromium headless **390×844** và **1280×900**.

### v1.2.0 — Hộp thư PC thông minh & Điều khiển PC (gồm trong bản phát hành v1.3.0)
- 📥 **Hộp thư PC thông minh** — phân loại 6 nhóm, thư mục con tùy chọn theo loại/ngày, báo trùng SHA-256 không xóa file, cảnh báo & chặn mở trực tiếp file chương trình/script (`403`), thẻ chữ/link (`http`/`https` only), tìm không dấu.
- 🎛️ **Điều khiển PC bằng iPhone** — chuột/phím/slide/loa/khóa màn hình; **mặc định TẮT**, chỉ lệnh allowlist, rate limit 2 ngăn, nhật ký audit ẩn chữ gõ.
- ⚡ **Nâng cấp truyền file & ổn định** — tốc độ `MB/s` + ETA, hàng đợi hủy/gửi lại, xem trước ảnh/file chữ an toàn, lịch sử truyền 100 mục, clipboard 2 chiều tìm không dấu, WS tự nối lại, HEIC → JPG.

### Nợ kỹ thuật / Nghiên cứu dài hạn
- 🔄 **Gửi tiếp khi rớt sóng 4G giữa phiên relay** và đo thực tế 4G/CGNAT qua VPS WSS (xem [docs/remote-access-design.md](docs/remote-access-design.md)).
- 📡 **AirDrop thật qua AWDL:** để dành nghiên cứu dài hạn v2.0; không gắn UI giả.

## So sánh khách quan (chỉ dữ kiện kiểm chứng được)

| Tiêu chí | AirBridge v1.4.0 | LocalSend | PairDrop | KDE Connect |
|---|---|---|---|---|
| Cần cài app trên iPhone | Không (PWA Safari + Phím tắt tùy chọn) | Có (app iOS) | Không (trình duyệt web) | Có (app iOS) |
| Cùng mạng / Khác mạng | Wi-Fi nhà + `.local` mDNS + tùy chọn **relay E2EE** (relay Cloudflare Workers miễn phí mặc định hoặc tự host; xem [docs/remote-access-design.md](docs/remote-access-design.md)) | Cùng mạng LAN | Cùng mạng LAN + khác mạng qua phòng signaling/TURN | Cùng mạng LAN |
| QR khách gửi file | Có (mặc định 10 phút, cách ly quyền, vùng chờ duyệt) | Không có link khách cách ly riêng | Có (link phòng trình duyệt) | Không (cần ghép đôi) |
| Hộp thư PC thông minh | Có (6 nhóm file, thư mục con tùy chọn, HEIC→JPG, báo trùng & kiểm tra nguyên vẹn, cảnh báo file chương trình, thẻ chữ/link) | Thư mục nhận / lưu nhanh | Lưu tải xuống trình duyệt | Thư mục nhận, clipboard, link |
| Điều khiển PC từ xa | Có (chỉ LAN, mặc định TẮT; không mở qua relay; code Windows chưa test máy thật) | Không | Không | Có (plugin native) |
| Đứt mạng gửi tiếp + biên nhận kiểm SHA-256 | Có (gửi tiếp theo khối, biên nhận “Đã lưu trên PC”) | Không (gửi lại từ đầu) | Không (WebRTC gửi lại) | Không |
| Tự chọn đường nhanh (LAN hay relay) | Có (đo rồi gợi ý) | — (chỉ LAN) | — | — (chỉ LAN) |
| Kéo file từ hộp thư ra app khác | Có (kéo thả Hộp thư) | — | — (tải qua trình duyệt) | — |
| Tự đổi HEIC→JPG khi nhận | Có | Không | Không | Không |
| Giấy phép | MIT (kèm `libheif-js` LGPL-3.0 qua `heic-convert`, xem [NOTICE.md](NOTICE.md)) | MIT | GPL-3.0 | GPL-2.0 / GPL-3.0 |

## Tường lửa Windows & App `.exe`

- **Windows Firewall:** chỉ mở cổng TCP `8765` cho mạng *Private* (Wi-Fi nhà) — chạy [`scripts/allow-firewall.ps1`](scripts/allow-firewall.ps1) bằng PowerShell quyền Administrator, hoặc bấm Cho phép khi Windows hỏi lần đầu.
- **App Windows (`.exe`):** bản **v1.4.0** (24/12/2026) đã phát hành tại [GitHub Releases](https://github.com/trongnguyenn111/airbridge/releases/tag/v1.4.0) gồm `AirBridge.Setup.1.4.0.exe` (99.192.917 byte) và `AirBridge-Portable-1.4.0.exe` (88.084.614 byte). Vòng A–H sau phát hành là commit local giữ nguyên số v1.4.0 (chưa vào bản `.exe` mới).

> ⚠️ **Giới hạn nói thẳng:** Máy **Dell/Windows thật** (bản `.exe`, lệnh `shutdown.exe`, mDNS UDP 5353/Tường lửa, điều khiển chuột/phím, menu chuột phải Explorer, clipboard PowerShell), **iPhone thật** (iOS Safari `.local`, cảm ứng, Shortcuts, CA HTTPS, `docs/remote.html`) và truyền file **4G/CGNAT thật** qua VPS relay `wss://` **chưa được đo trên phần cứng thật**. Chi tiết: [CHANGELOG.md](CHANGELOG.md), [PROGRESS.md](PROGRESS.md), [docs/remote-access-design.md](docs/remote-access-design.md), [VERDICT.md](VERDICT.md), [docs/DEMO.md](docs/DEMO.md).

## Bảo mật

- Tạo mã ghép đôi, ngắt ghép thiết bị, sửa cài đặt và cấu hình relay từ xa: **chỉ localhost** (chính máy PC; yêu cầu ngoài/CSRF bị chặn `403`).
- Mã thiết bị và mã khách dài 32 byte ngẫu nhiên, chỉ lưu băm SHA-256 trên đĩa (`0600` trên POSIX). Mã đăng ký relay lưu riêng ở `data/remote-relay-auth.json` (`0600`), không bao giờ lộ ra API/WS/log.
- Điều khiển PC **mặc định TẮT**, chỉ chạy trong LAN (tuyệt đối không chạy qua relay), chỉ nhận lệnh allowlist qua `execFile` args cố định, rate limit nguồn 1 lần/60s, xác nhận 2 bước và audit log sạch.
- Gửi từ xa (khác mạng) **mặc định TẮT**, dùng relay tự host không cấp HTML/JS (`scripts/relay.mjs`), trang gửi chạy độc lập trên GitHub Pages (`docs/remote.html`), mã hóa đầu-cuối P-256 ECDH + HKDF-SHA256 + AES-256-GCM (counter 64-bit chống replay/sửa đổi), file nhận bắt buộc vào khu cách ly chờ duyệt.
- ⚠️ Mặc định dùng HTTP trong Wi-Fi nhà (chưa mã hóa đường truyền). Chỉ dùng trên Wi-Fi nhà tin cậy, tuyệt đối không mở cổng `8765` ra Internet. Xem [docs/lan-https-design.md](docs/lan-https-design.md) & [SECURITY.md](SECURITY.md).

## Kiến trúc & Phát triển

Monorepo pnpm, TypeScript strict toàn bộ:

| Gói / Thành phần | Vai trò |
|---|---|
| `apps/server` | Fastify + WebSocket + multipart + static PWA (`8765`, HTTPS tùy chọn `8766`); mDNS; client remote relay E2EE; `PlatformAdapter` |
| `apps/web` | React + Vite + Tailwind PWA: điện thoại `/`, máy tính `/desktop`, khách `/guest` |
| `apps/desktop` | Electron Tray + cửa sổ kéo-thả + menu chuột phải Explorer (`win32`-guarded) |
| `packages/shared` | Kiểu dữ liệu dùng chung, schema cài đặt, SHA-256 cuốn chiếu |
| `scripts/relay.mjs` | Máy chủ relay WebSocket tự host độc lập 0 dependency (RFC 6455, không cấp HTML/JS) |
| `crates/airbridge-relay` | Tùy chọn relay Rust thuần `std` (0 crate ngoài, binary Linux ~561 KiB, `cargo test` 26/26; chạy sau reverse proxy TLS) |
| `docs/remote.html` | Trang gửi từ xa độc lập trên GitHub Pages (vanilla JS WebCrypto) |

```bash
pnpm typecheck   # tsc strict mọi gói
pnpm lint        # eslint
pnpm test        # build shared+server+web, Vitest (389) + smoke HTTP thật (63)
pnpm build       # shared + server + web + desktop
```

Tài liệu: [ARCHITECTURE.md](ARCHITECTURE.md) · [CHANGELOG.md](CHANGELOG.md) · [PROGRESS.md](PROGRESS.md) · [docs/remote-access-design.md](docs/remote-access-design.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [NOTICE.md](NOTICE.md) · [LICENSE](LICENSE)

## Câu hỏi thường gặp

- **Có cần jailbreak hay tài khoản đám mây không?** Không. iPhone nguyên bản, không cần cài app, không cần tài khoản đám mây.
- **Gửi khác mạng có dùng luôn được không?** Có — qua relay Cloudflare Workers miễn phí mặc định của dự án (mã hóa đầu-cuối, file vào khu cách ly chờ duyệt; giới hạn gói miễn phí: phiên tối đa 560 MiB, tối đa 2 giờ, nhàn 60 giây tự đóng). Muốn tự kiểm soát hoàn toàn thì tự chạy `scripts/relay.mjs` hoặc `crates/airbridge-relay` trên máy chủ riêng có HTTPS/WSS rồi trỏ Cài đặt vào đó.
- **iPhone không kết nối được tới PC trong Wi-Fi nhà?** Kiểm tra cùng Wi-Fi nhà, tắt VPN, cho phép Windows Firewall cổng `8765` mạng *Private*.
- **Đã test trên Dell Windows, iPhone và 4G thật chưa?** Chưa: hiện mới qua kiểm thử tự động trên Linux (Vitest 389/389, smoke 63/63, Rust relay `cargo test` 26/26, gồm truyền 10 MiB E2EE qua relay cục bộ và đo UI 390px Chromium headless), cần đo máy thật theo checklist [docs/DEMO.md](docs/DEMO.md).
