# Thiết kế Truy cập Khác Mạng / Ra Ngoài (AirBridge Remote Access)

> **Trạng thái: NỢ THIẾT KẾ CHO KẾ HOẠCH 2.0 (CHƯA TRIỂN KHAI CODE / KHÔNG CÓ UI TÍNH NĂNG GIẢ).**
>
> Lý do để dành 2.0 và dừng ở tài liệu thiết kế: Kết nối P2P khác mạng (iPhone dùng 4G/5G hoặc Wi-Fi khác ↔ Windows PC ở nhà) cũng như AirDrop thật qua AWDL **không thể hoạt động bền vững** chỉ với code cục bộ mà không có hạ tầng signaling công khai và máy chủ chuyển tiếp TURN (cho CGNAT nhà mạng di động / tường lửa NAT đối xứng), hoặc giao thức AWDL độc quyền của Apple. AirBridge 1.2–1.3 tuyệt đối không gắn UI tính năng giả, không dùng máy chủ trung gian tự bịa và không phụ thuộc tài khoản trả phí của bên thứ ba chưa rõ quyền riêng tư.

---

## 1. Vì sao kết nối khác mạng phức tạp hơn LAN?

Trong mạng nhà (LAN), iPhone gọi thẳng `IP-PC:8765`. Khi ra ngoài:
1. **Không biết địa chỉ nhau (Signaling):** PC ở nhà nằm sau router NAT (IP động, không port-forward), iPhone ở mạng 4G/5G (CGNAT). Hai đầu cần một **máy chủ báo hiệu (Signaling Server)** có địa chỉ Internet công khai để trao đổi SDP/ICE hoặc thông tin phiên.
2. **Vượt NAT thất bại (STUN vs TURN):** WebRTC DataChannel dùng STUN miễn phí có thể đục lỗ trực tiếp trên NAT dễ (*Full-Cone / Address-Restricted*), nhưng sẽ **thất bại** khi một trong hai đầu là *Symmetric NAT* hoặc CGNAT di động chặt — ước tính thực tế khoảng 20–35% phiên di động cần **TURN relay** chuyển tiếp lưu lượng.
3. **Chi phí băng thông & rủi ro lạm dụng:** Máy chủ TURN chuyển tiếp video vài GB từ iPhone tốn băng thông trả tiền thật; một signaling/TURN công khai không có kiểm soát dễ bị kẻ xấu lợi dụng làm proxy miễn phí hoặc DDoS.

---

## 2. So sánh các lựa chọn hạ tầng & tiêu chí chọn

| Tiêu chí | Phương án A: VPN cá nhân sẵn có (WireGuard / Tailscale) | Phương án B: Tự host Signaling + TURN (WebRTC + `coturn`) | Phương án C: Hạ tầng Relay do dự án AirBridge vận hành |
|---|---|---|---|
| **Chi phí duy trì cho dự án** | **0 USD** (người dùng tự chạy mạng riêng) | 0 USD cho dự án; người dùng trả VPS ~4–6 USD/tháng + domain | Cao, tăng tuyến tính theo GB băng thông video |
| **Riêng tư dữ liệu** | Rất cao (mã hóa đầu-cuối WireGuard, không qua server AirBridge) | Cao nếu triển khai E2EE tầng ứng dụng (DTLS + xác thực khóa ngoài băng) | Trung bình–Cao (phải chứng minh E2EE để relay chỉ thấy bản mã) |
| **Độ tin cậy xuyên CGNAT 4G/5G** | Rất cao (WireGuard + DERP dự phòng nếu dùng Tailscale) | Cao (nếu có TURN TCP/443), trung bình nếu chỉ STUN | Cao (nếu có cụm TURN đa vùng) |
| **Cần cài thêm app trên iPhone?** | **Có** (cài app WireGuard hoặc Tailscale 1 lần) | Không (dùng WebRTC ngay trên Safari) | Không (dùng WebRTC ngay trên Safari) |
| **Rủi ro lạm dụng / pháp lý** | Gần như bằng 0 với dự án AirBridge | Người tự host tự kiểm soát | **Rất cao** (proxy miễn phí, spam, nội dung vi phạm, DDoS) |
| **Khả dụng ngay hôm nay?** | **Có — dùng được ngay với AirBridge hiện tại** | Chưa triển khai | Không khuyến nghị khi chưa có nguồn lực vận hành |

---

## 3. Kiến trúc đề xuất cho hai mốc rõ ràng

### Mốc 1 (Khuyến nghị thực dụng hiện tại — 0 chi phí, không thêm hạ tầng)
- **Dùng AirBridge chạy qua mạng VPN cá nhân** (WireGuard tự cài trên router nhà, hoặc Tailscale/ZeroTier).
- Luồng hoạt động: PC và iPhone cùng nằm trong mạng riêng ảo (ví dụ `100.x.y.z`), mở `http://100.x.y.z:8765` trên iPhone; toàn bộ lưu lượng được mã hóa đầu-cuối ở tầng WireGuard mà không cần mở cổng 8765 ra Internet công khai.
- Việc cần làm (tương lai): thêm hướng dẫn chi tiết cài WireGuard/Tailscale và cho phép chọn giao diện mạng ưu tiên trong `/desktop` (hiện `pickLanIp` ưu tiên `192.168`/`10`/`172.16-31`).

### Mốc 2 (Kiến trúc WebRTC DataChannel tự host — chỉ triển khai khi đủ điều kiện)
```
[iPhone Safari PWA] ◄── HTTPS/WSS Signaling (chỉ SDP/ICE đã mã hóa) ──► [Self-hosted Signaling Server]
        │                                                                            ▲
        │                                                                            │
        └──────── WebRTC DataChannel (DTLS + E2EE PAKE/SAS xác thực bằng QR) ───────►│
                  (Trực tiếp P2P qua STUN, fallback qua TURN tự host khi CGNAT)      │
                                                                             [Windows PC AirBridge]
```

Các yêu cầu kiến trúc bắt buộc cho Mốc 2:
1. **Signaling tối giản, không lưu trạng thái lâu dài:** Chỉ ghép phòng theo mã phiên sống ngắn (60–120 giây), không lưu file, không lưu clipboard, không lưu danh sách thiết bị.
2. **Xác thực khóa đầu-cuối (chống MITM từ signaling server):** Mã QR ghép đôi ban đầu chứa khóa công khai ngắn / fingerprint (ECDH + HKDF hoặc SPAKE2); dữ liệu file và lệnh điều khiển phải xác thực fingerprint DTLS hoặc mã hóa thêm lớp ứng dụng trước khi gửi qua DataChannel.
3. **Phân mảnh & nối tiếp trên DataChannel:** SCTP DataChannel trên Safari có giới hạn kích thước thông điệp (~16–64 KB) và dễ đầy `bufferedAmount`; cần backpressure theo `bufferedAmountLowThreshold`, chia chunk + xác minh SHA-256 cuối file (tái dùng thiết kế chia đoạn/kiểm tra SHA-256 từ bản v1.3.0).
4. **TURN có xác thực ngắn hạn (RFC 8489 / ephemeral HMAC credentials):** Tuyệt đối không mở TURN công khai không mật khẩu; cấp credential hết hạn sau 10 phút, gắn giới hạn băng thông và tốc độ theo phòng.

---

## 4. Rủi ro lạm dụng & biện pháp kiểm soát (bắt buộc nếu có Signaling/TURN)

- **Dò mã phòng / chiếm phiên:** Mã phòng ≥ 128 bit (trong QR) hoặc giới hạn 5 lần thử sai + khóa tạm IP.
- **Lạm dụng TURN làm proxy miễn phí:** Credential HMAC theo thời gian thực + chỉ cho phép peer tới đúng IP/phiên đã báo hiệu + giới hạn băng thông tối đa mỗi phiên.
- **Điều khiển PC từ xa qua Internet:** Khi chạy khác mạng, **BẮT BUỘC** giữ mặc định TẮT `remoteEnabled` và cân nhắc thêm xác nhận hai bước trên PC (không cho điều khiển PC qua Internet một cách âm thầm).
- **Quyền riêng tư nhật ký:** Signaling server không log nội dung SDP/IP lâu dài (chỉ bộ đếm tổng hợp chống DDoS), không có tài khoản/tracking.

---

## 5. Tiêu chí nghiệm thu (Acceptance Criteria) trước khi gắn UI thật

Chỉ được phép gỡ trạng thái "nợ thiết kế" và thêm giao diện "Khác mạng" khi đạt đủ **100%** tiêu chí sau trên thiết bị thật:
- [ ] Truyền thành công file 100 MB từ iPhone dùng 4G/5G (khác mạng hoàn toàn với Wi-Fi nhà) tới Windows PC, xác minh SHA-256 khớp.
- [ ] Ngắt sóng 4G giữa chừng và bật lại: truyền tự nối tiếp hoặc báo lỗi sạch không hỏng dữ liệu.
- [ ] Kiểm thử rõ trường hợp CGNAT chặt: đo tỷ lệ nối trực tiếp P2P so với phải qua TURN.
- [ ] Kiểm chứng bảo mật: signaling server giả mạo/bị nghe lén **không** đọc được nội dung file/clipboard và **không** chèn được thiết bị lạ (kiểm tra fingerprint/E2EE).
- [ ] Chi phí hạ tầng, chính sách riêng tư và giới hạn dung lượng được công bố rõ ràng bằng số liệu đo thật.
