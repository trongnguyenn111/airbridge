# AirBridge — Kịch bản Demo 2 phút & Checklist kiểm thử máy thật

> **Trạng thái trung thực:** Mọi kiểm thử tự động hiện tại (Vitest/Supertest, smoke HTTP thật,
> typecheck/lint/build) mới chạy trên **Linux** (loopback). Luồng trên **Windows thật, iPhone thật,
> file `.exe` đóng gói và GitHub Actions thật** đều **chưa đo** — không khẳng định 100% trước khi
> hoàn tất checklist ở Phần 3.

---

## Phần 1. Chuẩn bị trước khi quay

1. **Mạng & thiết bị:**
   - 1 PC Windows 10/11 và 1 iPhone (không jailbreak) kết nối cùng mạng Wi-Fi nhà (profile **Private**,
     không bật AP isolation / Wi-Fi khách).
   - Mở tường lửa TCP 8765 cho mạng Private bằng [`scripts/allow-firewall.ps1`](../scripts/allow-firewall.ps1)
     (PowerShell quyền Administrator) hoặc bấm *Cho phép* khi Windows hỏi lần đầu.
2. **Khởi chạy AirBridge trên PC:**
   - Từ mã nguồn: `pnpm install --frozen-lockfile && pnpm build && pnpm start` (hoặc chạy bản `.exe` khi đã đóng gói).
   - Mở `http://localhost:8765/desktop` trên trình duyệt PC và mở sẵn cửa sổ Explorer tới `Downloads\AirBridge`.
3. **Dữ liệu mẫu chuẩn bị sẵn:**
   - Trên iPhone: 1 ảnh `.HEIC` chụp sẵn, 1 video/file lớn (~100–200 MB để kịp thấy tốc độ + ETA + thao tác hủy),
     1–2 ảnh nhỏ để thử hàng đợi nhiều file.
   - Trên PC (đặt sẵn trong `Downloads\AirBridge` hoặc gửi từ iPhone trước): 1 ảnh `.jpg`/`.png` và 1 file văn bản
     `.txt`/`.md`/`.json`/`.log` (để minh họa xem trước nhanh 64 KB), 1 đoạn văn bản tiếng Việt có dấu
     (ví dụ: `Xin chào AirBridge — đồng bộ clipboard tiếng Việt!`) và 1 địa chỉ web `https://`.
4. **Bố cục quay màn hình (gợi ý):**
   - Nửa trái: màn hình PC (`/desktop` đặt cạnh cửa sổ thư mục `Downloads\AirBridge`).
   - Nửa phải: màn hình iPhone (phản chiếu hoặc quay trực tiếp) để người xem thấy phản hồi hai chiều theo thời gian thực.

---

## Phần 2. Kịch bản quay video demo 2 phút (0:00 → 2:00)

| Mốc thời gian | Cảnh quay & thao tác | Điều cần thấy rõ trên màn hình | Lời thoại gợi ý |
| --- | --- | --- | --- |
| **0:00 – 0:15** *(15 giây)* | Mở trang `/desktop` trên PC; chỉ vào biểu tượng trạng thái kết nối góc trên phải. | Tiêu đề AirBridge, chấm xanh **Đã kết nối**, địa chỉ LAN. | *"Đây là AirBridge — công cụ kết nối iPhone không jailbreak với Windows qua Wi-Fi nhà, không qua cloud hay tài khoản nào."* |
| **0:15 – 0:35** *(20 giây)* | Trên PC bấm **Tạo mã PIN ghép đôi** (có thể bấm vào QR để phóng to lightbox). Dùng Camera iPhone quét QR → mở PWA → bấm **Ghép đôi**. | Quy trình 3 bước, mã QR + PIN 6 số kèm thanh & đồng hồ đếm ngược 60s (`MM:SS`) trên PC; iPhone tự điền PIN; thiết bị xuất hiện ngay trong *Thiết bị đã ghép đôi* kèm trạng thái **Đang nối**. | *"Ghép đôi một chạm bằng QR phóng to và PIN 6 số đếm ngược 60 giây dùng một lần. Token riêng của từng thiết bị chỉ được lưu dạng băm SHA-256 trên PC."* |
| **0:35 – 1:10** *(35 giây)* | **Truyền file 2 chiều, xem trước & lịch sử:**<br>1. Trên iPhone (tab **Gửi file**) chọn cùng lúc 1 file lớn + 1 ảnh HEIC + 1 ảnh nhỏ.<br>2. Khi file lớn đang chạy, bấm **Hủy** file đó → hàng đợi tự sang 2 file tiếp theo.<br>3. Sang tab **File trên PC**: chạm ảnh để mở lightbox xem trước, chạm file `.log`/`.json` để xem trước 64 KB (nhấn `Esc` hoặc Đóng), rồi bấm **Tải ↓** 1 file về iPhone. Lướt qua khung **Lịch sử gần đây**. | Hàng đợi hiện rõ trạng thái (`Đang gửi`, `Đang chờ`, `Đã hủy`, `Hoàn tất`), tốc độ `MB/s` + ETA; file bị hủy bị dọn sạch khỏi `Downloads\AirBridge`; ảnh HEIC tự có thêm bản `.jpg` mà vẫn giữ gốc; lightbox ảnh và xem trước văn bản ≤64 KB tải bằng header Bearer; tải về hiện tốc độ/ETA và tự nối tiếp qua `Range` + `If-Range` khi đứt mạng; **Lịch sử gần đây** chỉ lưu metadata cục bộ (tối đa 100 mục). | *"Nhiều file đi theo hàng đợi tuần tự với tốc độ và ETA; hủy giữa chừng hoặc mất kết nối server tự dọn sạch file dở. Ảnh HEIC tự chuyển thêm bản JPG, file ảnh và văn bản xem trước ngay trong PWA không lộ token vào URL, còn tải từ PC tự nối tiếp nếu Wi-Fi chập chờn."* |
| **1:10 – 1:28** *(18 giây)* | **Clipboard 2 chiều & phím tắt desktop:**<br>1. Trên PC bấm **Dán nhanh** → **Gửi sang iPhone**.<br>2. Trên iPhone hiện toast thông báo kèm nút **Copy**.<br>3. Trên PC bấm phím `/` (hoặc `Ctrl+K`) để focus ô tìm lịch sử clipboard, gõ từ khóa không dấu (`xin chao`). | Toast xuất hiện ngay trên iPhone kèm nút Copy; phím tắt `/` hoặc `Ctrl+K` nhảy thẳng vào ô tìm kiếm và lọc đúng tiếng Việt không dấu; khung lưu ý Safari HTTP LAN & iOS Shortcuts hiện rõ. | *"Clipboard hai chiều báo toast ngay kèm nút Copy, có nút dán nhanh và tìm kiếm tiếng Việt không dấu — trên máy tính bấm `/` hoặc `Ctrl+K` là tìm ngay."* |
| **1:28 – 1:42** *(14 giây)* | Sang tab **Mở link**, nhập `https://example.com` → bấm **Mở trên PC** (trình duyệt PC bật tab). Lướt qua tab **Điều khiển** (mặc định TẮT) và công tắc trong *Cài đặt* trên PC. | Tab trình duyệt mở trên Windows; mục Điều khiển báo mặc định TẮT để bảo mật cho tới khi chủ máy tự bật. | *"Mở nhanh link http/https trên PC, chụp ảnh gửi thẳng PC, và điều khiển âm lượng/media/khóa máy — mặc định tắt để đảm bảo an toàn."* |
| **1:42 – 2:00** *(18 giây)* | **Độ ổn định, khôi phục sau reload & thu hồi tức thì:**<br>1. Tắt/khởi động lại server (hoặc tắt/bật Wi-Fi) rồi thử reload trang PWA để thấy trạng thái vẫn giữ phiên đã ghép đôi, hiện banner **Nối lại sau Xs** và tự xanh lại.<br>2. Trên PC bấm **Thu hồi** thiết bị. | Thanh trạng thái backoff tự nối lại rõ ràng trên cả PWA và `/desktop`, không bị đá nhầm về màn ghép đôi khi reload lúc mất mạng tạm; bấm Thu hồi là iPhone bị ngắt kết nối ngay lập tức và quay về màn ghép đôi kèm thông báo tiếng Việt rõ ràng. | *"Mất mạng hay khởi động lại server thì WebSocket tự nối lại với backoff, reload trang vẫn giữ nguyên phiên và tab đang dùng. Khi cần thu hồi, bấm một nút trên PC là thiết bị đăng xuất ngay lập tức."* |

---

## Phần 3. Checklist test Windows thật / iPhone thật / `.exe` thật còn nợ

Đánh dấu `[x]` chỉ khi **đã chạy thực tế trên máy thật** và ghi lại kết quả/môi trường đo vào bảng cuối trang.

### 3.1. Kiểm thử trên Windows thật (chạy từ nguồn & OS adapter)

- [ ] Chạy `scripts/allow-firewall.ps1` bằng PowerShell Administrator: mở đúng TCP 8765 profile *Private*, không mở *Public*.
- [ ] Máy có nhiều card mạng (Wi-Fi + VPN / WSL / Hyper-V): `lanUrl` và mã QR chọn đúng IP LAN thật iPhone truy cập được.
- [ ] Clipboard Windows UTF-8 (`powershell.exe` `Get-Clipboard`/`Set-Clipboard`):
  - [ ] iPhone gửi chữ tiếng Việt có dấu (`Tiếng Việt — ₫ — emoji 🎉`) → `Ctrl+V` trên Notepad/Chrome Windows không lỗi font/dấu.
  - [ ] Copy chữ tiếng Việt trên Windows → poll tự động (hoặc bấm *Kéo từ PC*) đưa đúng chữ về iPhone, không bị lặp/echo.
- [ ] Mở link (`rundll32 url.dll,FileProtocolHandler`): mở được `https://` trên trình duyệt mặc định Windows; thử `javascript:` / `file://` / `data:` bị chặn 400.
- [ ] Mở thư mục nhận (`explorer.exe`): bấm *Mở thư mục nhận* trên `/desktop` mở đúng thư mục `Downloads\AirBridge` (và sau khi đổi thư mục nhận sang ổ đĩa khác, ví dụ `D:\AirBridge`).
- [ ] Remote mini: mặc định TẮT trả 403; bật công tắc trên `/desktop` → kiểm tra tăng/giảm âm lượng, tắt tiếng, play/pause, bài kế/trước, khóa máy (`LockWorkStation`).
- [ ] Hủy upload lớn giữa chừng (hoặc tắt server / mất Wi-Fi nửa mở quá 60s) trên NTFS: file dở bị xóa sạch trong thư mục nhận, không bị lỗi khóa file (`EBUSY`), upload lại cùng tên không bị đổi thành `(1)`.
- [ ] Gửi file lớn (>1 GB) qua Wi-Fi thật kéo dài hơn 5 phút: không bị cắt ngang do timeout HTTP, RAM tiến trình Node ổn định (streaming thật).
- [ ] Trạng thái trực tuyến (`Đang nối` / `Ngoại tuyến`) trên `/desktop` cập nhật tức thì khi iPhone mở/tắt PWA; phím tắt `/` / `Ctrl+K` / `Esc` hoạt động đúng.
- [ ] Kiểm tra log server trên console Windows: lỗi xuất dạng JSON có cấu trúc, không xuất hiện PIN, Bearer token hay nội dung clipboard.

### 3.2. Kiểm thử trên iPhone thật (Safari PWA & iOS Shortcuts)

- [ ] Quét QR bằng Camera mặc định iOS → mở đúng trang PWA với PIN điền sẵn → ghép đôi thành công; dùng lại PIN đó bị từ chối 410.
- [ ] **Chia sẻ → Thêm vào Màn hình chính** (Add to Home Screen): icon hiển thị đúng, bố cục không bị tai thỏ/Dynamic Island che (`safe-area-inset`).
- [ ] Gửi nhiều file liên tiếp (ảnh + video lớn >100 MB):
  - [ ] Hàng đợi hiển thị rõ từng trạng thái (`Đang chờ`, `Đang gửi`, `Hoàn tất`).
  - [ ] Hiển thị tốc độ `MB/s` và thời gian còn lại ước tính (ETA) ổn định, không nhảy loạn hoặc hiện `NaN`/`Infinity`.
  - [ ] Bấm **Hủy** khi file lớn đang gửi: dừng ngay, file kế tiếp trong hàng đợi vẫn gửi tiếp bình thường, PC không còn file dở.
- [ ] Upload ảnh `.HEIC` chụp từ Camera iPhone thật: giữ file `.HEIC` gốc + tạo bản `.jpg` mở xem bình thường trên Windows Photos.
- [ ] Instant Camera-to-PC: bấm nút chụp trong PWA → ảnh đi thẳng lên thư mục nhận PC.
- [ ] Tải file từ PC về iPhone:
  - [ ] File vừa (ví dụ 20–100 MB) qua nút **Tải ↓**: thấy thanh tiến độ, tốc độ `MB/s`, ETA, nút **Hủy** hoạt động, tự nối tiếp khi Wi-Fi chập chờn và lưu được vào Tệp (Files).
  - [ ] File rất lớn (>250 MB) qua nút **Trực tiếp**: trình tải gốc của Safari tải ổn định (hỗ trợ `Range` + `ETag`/`If-Range`), không văng tab vì tràn RAM.
- [ ] Xem trước file & lịch sử truyền:
  - [ ] Bấm vào ảnh (`.jpg`/`.png`/`.webp`) mở lightbox; bấm `.txt`/`.md`/`.json`/`.log` xem trước tối đa 64 KB; đóng bằng nút Đóng / chạm nền.
  - [ ] Mục **Lịch sử gần đây** ghi đúng metadata và giữ sau khi reload; nút **Xóa lịch sử** hoạt động sạch.
- [ ] Khôi phục sau reload & thông báo lỗi tiếng Việt:
  - [ ] Đang ở tab bất kỳ, tạm dừng server rồi reload PWA: vẫn giữ nguyên phiên ghép đôi và tab cũ (không bị đá về màn ghép đôi), hiện banner nối lại và tự khôi phục khi server chạy lại; mọi lỗi mạng hiện tiếng Việt dễ hiểu (không có `"Failed to fetch"` / `"Load failed"`).
- [ ] Clipboard trên Safari HTTP LAN:
  - [ ] Khi PC gửi văn bản sang: iPhone hiện toast thông báo có tên người gửi + nội dung xem trước + nút **Copy**.
  - [ ] Nút **Dán nhanh**: trên HTTP LAN Safari chặn `readText()` → focus vào ô nhập và hiện hướng dẫn nhấn giữ để dán (không báo giả thành công).
  - [ ] Tìm kiếm lịch sử clipboard: gõ tiếng Việt có dấu và không dấu đều lọc chính xác.
- [ ] Bộ 5 phím tắt trong [`shortcuts/README.md`](../shortcuts/README.md):
  - [ ] Share Sheet gửi ảnh/file lên PC.
  - [ ] Back Tap (chạm 2 lần) gửi clipboard iPhone lên PC.
  - [ ] Back Tap (chạm 3 lần) lấy clipboard PC về iPhone.
  - [ ] Share Sheet mở URL trên PC.
  - [ ] Phím tắt chụp ảnh gửi thẳng PC.
- [ ] WebSocket tự kết nối lại: tắt/bật Wi-Fi trên iPhone hoặc khóa màn hình 1–2 phút rồi mở lại → hiển thị rõ trạng thái nối lại (backoff) và tự xanh lại khi có mạng/mở màn hình; bấm **Nối lại ngay** phản hồi tức thì.
- [ ] Thu hồi thiết bị từ `/desktop`: iPhone bị ngắt WS mã 4401, thoát về màn hình ghép đôi ngay.
- [ ] Tự **Huỷ ghép đôi** từ PWA: token mất hiệu lực ngay, thiết bị khác (nếu có) không bị ảnh hưởng.

### 3.3. Kiểm thử `.exe` thật & GitHub Actions CI/Release

- [ ] Đẩy mã lên GitHub (khi sẵn sàng) và kiểm tra `.github/workflows/ci.yml` PASS trên cả `ubuntu-latest` và `windows-latest`.
- [ ] Kiểm tra `.github/workflows/release.yml` tạo đủ 2 artifact: NSIS installer `.exe` và `AirBridge-Portable-<version>.exe`.
- [ ] Chạy thử bản **Portable `.exe`** trên máy Windows sạch (không có Node.js / pnpm):
  - [ ] Server đóng gói (`deploy-server` trong `extraResources`) khởi động sạch, không lỗi `ERR_MODULE_NOT_FOUND`.
  - [ ] Biểu tượng khay hệ thống (System Tray) hiện đúng icon, menu mở `/desktop`, mở thư mục nhận, hiển thị trạng thái phiên bản + số thiết bị.
  - [ ] Bấm *Thoát AirBridge* từ Tray: tiến trình server con tắt hẳn trong Task Manager.
- [ ] Chạy thử bản **NSIS installer `.exe`**: cài đặt, shortcut Desktop/Start Menu, gỡ cài đặt sạch.
- [ ] Ghi nhận cảnh báo Windows SmartScreen (vì bản phát hành chưa ký số code-signing) để hướng dẫn người dùng.

---

### Nhật ký số đo thực tế (điền sau khi đo trên máy thật)

| Ngày đo | Máy PC (Windows) | Máy iPhone (iOS) | Mạng Wi-Fi | Tốc độ upload thật | Tốc độ download thật | Ghi chú / lỗi gặp |
| --- | --- | --- | --- | --- | --- | --- |
| *Chưa đo* | — | — | — | — | — | — |


### 3.4. v1.5 local — kiểm chứng máy thật còn nợ (UNMEASURED)

- [ ] iPhone thật quét QR **Khác mạng / 4G**, gửi file vào khu cách ly, chủ PC duyệt — UNMEASURED.
- [ ] Windows/Dell thật cài Setup v1.5, SmartScreen, autostart — UNMEASURED.
- [ ] Kéo thả file Hộp thư ra Explorer Windows thật — UNMEASURED.
- [ ] Wake Lock/clipboard iOS thật khi truyền file lớn — UNMEASURED.
- [ ] Cảm ứng thật: ghim sao, preset, sắp xếp, Focus Mode trên iPhone Safari — UNMEASURED.
- [ ] Zoom 200% + dark mode + font scaling trên máy thật — UNMEASURED.
