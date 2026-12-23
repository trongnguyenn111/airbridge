# Thiết kế Bảo mật LAN & Tùy chọn HTTPS Cục bộ (AirBridge)

Tài liệu này ghi nhận quyết định kiến trúc, triển khai tùy chọn hiện có và kế hoạch dài hạn cho HTTPS trong mạng LAN nhà của AirBridge — không mua domain, không phụ thuộc dịch vụ trả phí, và không tuyên bố sai sự thật về mức độ đã kiểm chứng.

---

## 1. Hiện trạng & giới hạn của HTTP LAN (mặc định)

- **Mặc định hiện tại vẫn là HTTP cổng `8765`** (`http://<IP-LAN>:8765`).
- Lý do giữ HTTP làm mặc định:
  - Hoạt động ngay lập tức trên iPhone mà không vướng màn hình cảnh báo chứng chỉ hay bước cài hồ sơ CA phức tạp.
  - Không làm hỏng người dùng hiện tại và không khóa ngoài cửa sổ `/desktop`.
- **Giới hạn thật phải nói rõ:**
  - HTTP trong mạng LAN **không mã hóa đường truyền**. Thiết bị khác cùng Wi-Fi có khả năng nghe lén mạng (ARP spoofing / Wi-Fi mở) có thể đọc file, clipboard và token Bearer.
  - Safari iOS coi `http://<IP-LAN>:8765` là *non-secure context* → khóa Web Clipboard API, Web Crypto `crypto.subtle` (AirBridge khắc phục phần SHA-256 bằng thuật toán incremental thuần JS không phụ thuộc `crypto.subtle`), và giới hạn Service Worker/PWA.
  - **Khuyến nghị bắt buộc:** chỉ dùng chế độ HTTP trên **Wi-Fi nhà tin cậy**, tuyệt đối **không mở cổng (port-forward) 8765 ra Internet**.

---

## 2. Triển khai tùy chọn HTTPS cục bộ (mặc định TẮT)

AirBridge cung cấp tùy chọn bật/tắt **HTTPS mạng nhà dùng Local Root CA** (`settings.httpsEnabled = false` mặc định), viết hoàn toàn bằng `node:crypto` + bộ mã hóa ASN.1 DER X.509v3 thuần TypeScript trong [`apps/server/src/tls.ts`](../apps/server/src/tls.ts) (**0 dependency mới**, chạy được trên cả Windows lẫn Linux mà không cần cài OpenSSL CLI).

### 2.1. Cấu trúc chứng chỉ sinh ra (`data/tls/`)

| Tệp | Quyền POSIX | Vai trò & ghi chú bảo mật |
|---|---|---|
| `ca-key.pem` | `0600` | Khóa riêng ECDSA P-256 của Local Root CA. **KHÔNG BAO GIỜ** phục vụ qua HTTP/API. |
| `ca-cert.pem` | `0644` | Chứng chỉ gốc X.509v3 (`BasicConstraints: CA:TRUE, pathlen:0`, `KeyUsage: keyCertSign, cRLSign`, hiệu lực 10 năm). Có thể tải xuống qua `GET /api/tls/ca-cert` (yêu cầu localhost hoặc thiết bị đã ghép, chặn khách). |
| `server-key.pem` | `0600` | Khóa riêng ECDSA P-256 của chứng chỉ máy chủ. |
| `server-cert.pem` | `0644` | Chứng chỉ máy chủ X.509v3 ký bởi Local CA: `BasicConstraints: CA:FALSE`, `KeyUsage: digitalSignature`, `ExtKeyUsage: serverAuth`, `SAN` gồm tất cả IPv4 LAN hiện tại + `127.0.0.1` + `::1` + `localhost` + `<hostname>.local`. Thời hạn **365 ngày** (tuân thủ giới hạn ≤ 398 ngày của Apple iOS/macOS ATS). |
| `meta.json` | `0600` | Metadata fingerprint SHA-256, danh sách SAN, ngày hết hạn. |

### 2.2. Cổng HTTPS đồng hành (Companion Port)

- Khi `settings.httpsEnabled === true`, lúc khởi động `apps/server/src/index.ts` mở thêm cổng HTTPS đồng hành mặc định **`8766`** (`AIRBRIDGE_HTTPS_PORT`) chuyển tiếp yêu cầu HTTP và WebSocket `upgrade` vào cùng một instance Fastify (dùng chung 100% thiết bị, phiên khách, Hộp thư và WebSocket).
- Cổng HTTP `http://localhost:8765/desktop` vẫn được giữ lại để người dùng **không bao giờ tự khóa mình ra khỏi trang Cài đặt** nếu trình duyệt từ chối chứng chỉ tự sinh.

### 2.3. Hướng dẫn tin cậy chứng chỉ trên iPhone (từng bước)

1. Trên PC vào `http://localhost:8765/desktop` → mục **Cài đặt → Bảo mật LAN / HTTPS cục bộ**.
2. Bấm **Tạo chứng chỉ CA cục bộ**, bật công tắc HTTPS, rồi khởi động lại AirBridge.
3. Trên iPhone mở Safari tới `http://<IP-PC>:8765/api/tls/ca-cert` (từ thiết bị đã ghép hoặc tải file `airbridge-local-ca.crt` từ PC) → chọn **Cho phép** tải hồ sơ cấu hình.
4. Vào iPhone: **Cài đặt → Đã tải về hồ sơ → Cài đặt** (nhập mật mã máy).
5. Vào **Cài đặt → Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng chỉ** → bật **Tin cậy hoàn toàn** cho *AirBridge Local CA*.
6. Truy cập `https://<IP-PC>:8766`.

---

## 3. Rủi ro thật & giới hạn chưa đo

- **Rủi ro lộ khóa riêng Local Root CA (`ca-key.pem`):** Khi người dùng bật "Tin cậy hoàn toàn" cho một Root CA trên iPhone, bất kỳ ai đánh cắp được `ca-key.pem` từ PC đều có thể ký chứng chỉ giả cho bất kỳ tên miền nào đối với chiếc iPhone đó.
  - Biện pháp giảm thiểu hiện có: quyền tệp `0600`, không bao giờ phục vụ qua API, có nút **Xóa chứng chỉ** một bấm trong `/desktop`, và người dùng có thể gỡ hồ sơ CA ngay trong Cài đặt iPhone.
  - Vì sao chưa bật `NameConstraints` IP cứng cho iOS: một số phiên bản iOS/Safari xử lý `NameConstraints` cho dải IP riêng không đồng nhất; cần đo thực tế trên iPhone trước khi siết thêm.
- **Đổi IP DHCP:** Nếu router cấp IP LAN mới cho PC, chứng chỉ máy chủ cũ sẽ không khớp IP mới (`ERR_CERT_COMMON_NAME_INVALID`). Hiện tại người dùng bấm **Tạo lại / xoay chứng chỉ LAN** trong Cài đặt.
- **Chưa đo trên Windows / iPhone thật:**
  - Việc sinh chuỗi chứng chỉ X.509v3, xác minh chữ ký bằng `crypto.X509Certificate` và bắt tay TLS thật (`https.request` với `ca: [caCertPem]`) **đã kiểm chứng tự động bằng Vitest trên Linux**.
  - Trải nghiệm cài hồ sơ `.crt` và tin cậy trên **iPhone Safari thật** và **Windows thật** hiện **CHƯA ĐO** — vì vậy AirBridge **không tuyên bố** mã hóa đầu-cuối hay HTTPS iPhone đã nghiệm thu 100%.

---

## 4. Kế hoạch kỹ thuật tiếp theo (chưa triển khai trong vòng này)

1. **Tự phát hiện đổi IP LAN & tự xoay chứng chỉ leaf (giữ nguyên Local CA):** Khi `lanIp()` thay đổi hoặc chứng chỉ leaf còn < 30 ngày, chỉ ký lại `server-cert.pem` bằng `ca-key.pem` sẵn có để iPhone không phải cài lại hồ sơ CA.
2. **mDNS tên miền `.local` ổn định (`<hostname>.local`):** Đã triển khai responder mDNS/DNS-SD thuần Node.js (0 dependency, `apps/server/src/mdns.ts`) từ v1.4.0 và đồng bộ SAN `<hostname>.local` đã chuẩn hóa trong `tls.ts` (`https://<pc-name>.local:8766`). Tuy nhiên độ ổn định phân giải `.local` trên **Windows thật** (tường lửa UDP 5353 / tương tác Bonjour) và **iPhone Safari thật** hiện **CHƯA ĐO** thực tế.
3. **Thử nghiệm thực địa iPhone iOS 17/18/19 + Windows 11:** Kiểm chứng cài hồ sơ `.crt`, độ tương thích `NameConstraints` trên iOS, kiểm chứng Web Clipboard API và PWA Service Worker trong secure context HTTPS LAN.
