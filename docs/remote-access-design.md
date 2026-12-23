# Thiết kế & Triển khai Gửi File Khác Mạng (AirBridge Remote Access)

> **Trạng thái (v1.4.0 — Đang phát triển, chưa phát hành): ĐÃ TRIỂN KHAI PROTOTYPE RELAY WEBSOCKET TỰ HOST MÃ HÓA ĐẦU-CUỐI (E2EE) — CHƯA ĐO TRÊN iPHONE SAFARI / DELL WINDOWS / MẠNG 4G/CGNAT THẬT.**
>
> - **Review thiết kế kiến trúc & mật mã:** Opus 5.5 (Arena Router, chi phí $0,0265).
> - **Triển khai mã nguồn:** Gemini 4 Neon XHigh (AirBridge v1.4.0 vòng 2, **0 dependency mới**).
> - **Phạm vi vòng này:** Chỉ gửi file từ xa vào **khu cách ly Hộp thư chờ chủ PC duyệt** (tương tự QR khách). **Không** vận hành relay công khai miễn phí, **không** mở cổng LAN ra Internet, **không** hỗ trợ điều khiển PC qua relay.

---

## 1. Vì sao chọn Relay WebSocket tự host + E2EE (thay vì WebRTC P2P phức tạp)?

Khi iPhone dùng 4G/5G hoặc Wi-Fi khác mạng với PC ở nhà:
1. PC ở nhà nằm sau router NAT (không port-forward cổng `8765`), iPhone thường nằm sau CGNAT di động chặt.
2. WebRTC DataChannel thuần STUN thất bại ở khoảng 20–35% phiên di động chặt và vẫn cần một máy chủ TURN tự host.
3. Thay vào đó, một **relay WebSocket tự host cực gọn** (`scripts/relay.mjs`, thuần Node.js **0 dependency**) kết hợp **mã hóa đầu-cuối tầng ứng dụng** (P-256 ECDH + HKDF-SHA256 + AES-256-GCM) giải quyết sạch cả CGNAT lẫn NAT đối xứng (vì cả PC và iPhone đều chủ động kết nối **outbound** qua `wss://` cổng 443), trong khi dự án AirBridge không gánh chi phí băng thông hay rủi ro pháp lý của relay công khai.

---

## 2. Kiến trúc đã triển khai trong v1.4.0 (Opus 5.5 Arena Review)

```
[iPhone Safari] ── HTTPS GET ──► [Origin tin cậy độc lập: GitHub Pages docs/remote.html + remote.js]
       │                                      (Đọc #fragment -> xóa ngay khỏi thanh địa chỉ)
       │
       └── WSS outbound (JOIN room + E2EE ciphertext) ──► [Self-Hosted Relay: scripts/relay.mjs]
                                                                    ▲
                                                                    │ (Chỉ chuyển binary ciphertext;
                                                                    │  KHÔNG cấp JS/HTML; KHÔNG lưu file;
                                                                    │  KHÔNG biết QR secret)
                                                                    ▼
[Windows PC AirBridge] ◄── WSS outbound (REGISTER room + registerToken) ──┘
       │
       └── Ghi tạm UUID vào data/guest-quarantine/remote/ -> kiểm manifestHash -> chờ chủ PC duyệt
```

### Nguyên tắc bảo mật bắt buộc đã cài đặt
1. **Tách biệt origin (tránh lỗi chí tử):** Relay (`scripts/relay.mjs`) **tuyệt đối không phục vụ HTML hay JavaScript** (chỉ nhận WebSocket upgrade và `GET /health` JSON với `Content-Security-Policy: default-src 'none'`, `X-Content-Type-Options: nosniff`). Trang gửi nằm ở origin HTTPS tin cậy độc lập (`docs/remote.html` + `docs/remote.js` trên GitHub Pages, có CSP `script-src 'self'`), ngăn kịch bản relay bị chiếm quyền phát mã đánh cắp khóa.
2. **Mã QR & bí mật ngoài băng:**
   - URL: `https://trongnguyenn111.github.io/airbridge/remote.html#v=1&r=<wss-relay>&m=<room-128bit>&e=<expires-10m>&pk=<pc-P256-raw>&s=<secret-256bit>`.
   - Phần `#fragment` không bao giờ gửi trong HTTP request tới GitHub Pages và bị `remote.js` xóa ngay khỏi thanh địa chỉ (`history.replaceState`).
   - Relay chỉ biết `room` (128-bit hex), **không biết `secret` (256-bit)**. Không gửi LAN token qua relay.
3. **Không đăng ký phòng công khai:** PC gửi `REGISTER` bắt buộc kèm `RELAY_REGISTER_TOKEN` (so sánh `timingSafeEqual` trên SHA-256; lưu riêng tại `data/remote-relay-auth.json` quyền `0600`, không trả về `/api/settings`, không phát qua WS, không vào log).
4. **Bắt tay xác thực hai chiều & tách khóa HKDF:**
   - `REGISTER` / `JOIN` qua relay → `HELLO(phonePub, phoneNonce)` → `PC_HELLO(pcNonce, pcProof)` → `PHONE_FIN(phoneProof)` → `READY` (đã mã hóa AEAD).
   - Transcript chuẩn (length-prefixed): `version`, `room`, `expires`, `pcPub`, `phonePub`, `pcNonce`, `phoneNonce`.
   - `HKDF-SHA256(ikm = ECDH(P-256) || qrSecret, salt = SHA-256(transcript))` tách 5 khóa độc lập: `pcProofKey`, `phoneProofKey`, `kPhoneToPc`, `kPcToPhone`, `sessionId`.
   - **Không đốt QR sớm:** PC chỉ đánh dấu QR đã dùng và gửi `LOCK_ROOM` lên relay **sau khi `PHONE_FIN` hợp lệ** (nếu sai `PHONE_FIN`, PC gửi `REJECT_PEER` để đuổi peer sai mà vẫn giữ QR cho điện thoại thật trong hạn 10 phút).
5. **Khung dữ liệu AEAD & chống replay/sửa đổi:**
   - Định dạng khung mã hóa: `0x02 || counter(64-bit BE) || ciphertext || GCM-tag(16B)`.
   - `nonce = 0x00000000 || counter`; `AAD = "airbridge-v1-frame" || sessionId(16B) || dirByte(1B) || counter(8B)`.
   - `counter` tăng nghiêm ngặt `+1` mỗi khung ở từng chiều; sai counter (replay/đảo/nhảy) hoặc sai tag GCM lập tức đóng phiên và xóa file tạm.
6. **Giao thức truyền file & kiểm toàn vẹn manifest:**
   - `OPEN(name, size, totalChunks)` → `ACCEPT(credit=8)` → `CHUNK(index, 256 KiB)` → `ACK` → `FIN(manifestHash)` → `DONE` / `ERROR`.
   - `manifestHash = SHA-256(SHA-256(chunk_0) || SHA-256(chunk_1) || ...)`.
   - Tối đa **8 chunk chưa ACK**, backpressure theo credit + `bufferedAmount`.
   - PC ghi file tạm bằng **tên UUID ngẫu nhiên** trong `data/guest-quarantine/remote/` (không bao giờ dùng tên gửi lên làm đường dẫn), kiểm tra hạn mức file (`512 MiB`), quota khu cách ly (`1 GiB`) & dung lượng trống ổ đĩa, chỉ hoàn tất vào danh sách chờ duyệt sau khi khớp `manifestHash`.
7. **Giới hạn chống lạm dụng:**
   - Mặc định **TẮT** (`remoteRelayEnabled: false`).
   - Giới hạn file prototype **512 MiB**, idle **60 giây**, phiên tối đa **2 giờ**, hạn QR **10 phút**.
   - Rate-limit `JOIN` sai theo IP & theo phòng (`4429`), giới hạn frame (`512 KiB`), hàng đợi (`4 MiB` / 16 khung) và tổng byte phiên (`560 MiB`), không lưu file hay log nội dung trên relay.

---

## 3. Hướng dẫn tự host máy chủ Relay (`scripts/relay.mjs`)

Yêu cầu: VPS/máy chủ bất kỳ có **Node.js ≥ 20** (không cần `npm install` — 0 dependency) và reverse proxy TLS (`wss://`) như Caddy, Nginx hoặc Cloudflare Tunnel.

```bash
# 1. Tạo mã đăng ký phòng bí mật (tối thiểu 16 ký tự, khuyến nghị 32 byte hex)
export RELAY_REGISTER_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")"

# 2. Chạy relay nghe nội bộ 127.0.0.1:8787 (đặt sau Caddy/Nginx TLS)
RELAY_HOST=127.0.0.1 RELAY_PORT=8787 RELAY_TRUST_PROXY=1 node scripts/relay.mjs
```

Ví dụ cấu hình Caddy (`Caddyfile`) cấp TLS tự động cho `wss://relay.tenmien.com/ws`:
```caddy
relay.tenmien.com {
  reverse_proxy 127.0.0.1:8787
}
```

Trên PC chạy AirBridge (`/desktop` → **Cài đặt** → **Cài đặt nâng cao** → **Gửi từ xa**):
1. Bật công tắc **Gửi từ xa qua relay tự host**.
2. Nhập địa chỉ `wss://relay.tenmien.com/ws` và dán `RELAY_REGISTER_TOKEN`, bấm **Lưu cấu hình relay**.
3. Bấm **Tạo QR gửi từ xa (10 phút)** rồi dùng Camera iPhone quét (trang mở trên GitHub Pages).
4. Sau khi iPhone gửi xong, bấm **Duyệt vào Hộp thư** (hoặc **Từ chối & xóa**) ngay trên PC.

### Tùy chọn thay thế gọn nhẹ: Relay Rust thuần `std` (`crates/airbridge-relay/`)

Ngoài bản Node `scripts/relay.mjs`, repo có thêm máy chủ relay viết bằng **Rust thuần `std` (0 crate ngoài)** tại [`crates/airbridge-relay/`](../crates/airbridge-relay/README.md) (do Gemini Neon XHigh triển khai), tương thích giao thức `REGISTER`/`JOIN`/`LOCK_ROOM`/`REJECT_PEER`, mã đóng và biến môi trường (`RELAY_HOST`, `RELAY_PORT`, `RELAY_REGISTER_TOKEN`, `RELAY_TRUST_PROXY=1`). Vì Rust `std` không có TLS, luôn chạy bản Rust sau reverse proxy TLS (Caddy/Nginx/Cloudflare) để cung cấp `wss://`.

```bash
cd crates/airbridge-relay
cargo build --release
RELAY_HOST=127.0.0.1 RELAY_PORT=8787 RELAY_TRUST_PROXY=1 \
  RELAY_REGISTER_TOKEN="<bí-mật-tối-thiểu-16-ký-tự>" \
  ./target/release/airbridge-relay
```

> **Lựa chọn thay thế 0 cần cấu hình relay:** Nếu bạn đã dùng VPN cá nhân (WireGuard / Tailscale), vẫn có thể dùng thẳng AirBridge LAN qua địa chỉ IP mạng riêng ảo (ví dụ `100.x.y.z:8765`).

---

## 4. Kết quả kiểm thử cục bộ (Linux — không gọi mạng ngoài)

- Bộ test `apps/server/test/v140-relay.test.ts`: **13/13 PASS** (unit test mật mã P-256/HKDF/HMAC/AES-GCM/replay/tamper/manifest/QR + unit test `scripts/relay.mjs` không phục vụ JS, auth `REGISTER`, rate-limit `JOIN`, byte cap, CLI + integration test thật `scripts/relay.mjs` + `apps/server` + chính mã `docs/remote.js` kiểm tra zero-plaintext trên toàn bộ frame/log relay + test kết nối `wss://` TLS thật).
- Đo thực tế file **10,0 MiB** (40 khối × 256 KiB, cửa sổ 8 chunk chưa ACK, mã hóa AES-256-GCM + kiểm manifest SHA-256 + ghi khu cách ly + duyệt vào Hộp thư) qua relay loopback Linux: **10,1 MiB/s** (`988 ms` khi chạy độc lập `v140-relay.test.ts`; có thể thấp hơn khi chạy song song toàn bộ 10 file test cùng lúc do chia CPU).
- **Relay Rust thuần `std` (`crates/airbridge-relay/`):** `cargo test` **26/26 PASS** (16 unit + 10 integration), binary release **561 KiB** (`574.288` byte, Linux x86-64, 0 crate ngoài). Đo thực tế trên cùng máy Linux x86-64 loopback (4 vCPU AMD EPYC, Node v24.22.1, 10,0 MiB = 40 × 256 KiB, xác minh SHA-256, trung vị 3 lượt):
  - **Chuyển tiếp WS thô (`ws` client trong repo):** Rust **82,2 MiB/s** (RSS nhàn rỗi `2,6 MiB`, đỉnh `VmHWM` `8,1 MiB`) so với Node `scripts/relay.mjs` **51,3 MiB/s** (RSS nhàn rỗi `64,1 MiB`, đỉnh `137,4 MiB`).
  - **Đủ chuỗi E2EE AirBridge (`apps/server/dist/remote-relay.js` + `docs/remote.js`, tiến trình relay tách rời):** Rust **27,9 MiB/s** (đỉnh RSS `4,6 MiB`) so với Node **24,1 MiB/s** (đỉnh RSS `139,7 MiB`). Chưa đo bản build Windows cho relay Rust.

---

## 5. Tiêu chí nghiệm thu còn thiếu (chưa hoàn tất trước khi coi là production-ready)

- [x] Kiểm chứng bảo mật tự động cục bộ: relay không cấp JS/HTML, không đọc được chuỗi bí mật hay tên file trong mọi khung/log, chống replay/tamper/MITM/QR hết hạn/dùng lại/manifest sai, không điều khiển PC qua relay.
- [x] Truyền thành công file 10 MiB cục bộ qua `scripts/relay.mjs` + `apps/server` + `docs/remote.js` (WebCrypto) và xác minh SHA-256 khớp tuyệt đối.
- [ ] **Đo thực tế trên iPhone Safari thật (iOS) mở `docs/remote.html` từ GitHub Pages** (kiểm tra WebCrypto P-256/HKDF/AES-GCM, `File.slice` với file lớn 100–512 MB, hành vi Safari khi khóa màn hình/chuyển app).
- [ ] **Đo thực tế trên Windows thật (Dell) chạy bản `.exe` / Node Windows** kết nối outbound tới relay `wss://` trên VPS công khai.
- [ ] **Đo thực tế mạng 4G/5G & CGNAT thật** (gửi file 100 MB từ iPhone 4G về PC Wi-Fi nhà qua relay VPS `wss://`, xác minh SHA-256, đo tốc độ thật và mức chịu rớt mạng/chuyển trạm sóng).
- [ ] **Nối tiếp sau đứt kết nối (resumable over relay):** Prototype v1.4.0 hiện dừng sạch và xóa file tạm nếu đứt sóng 4G giữa chừng (chưa có resume chunk giữa 2 phiên relay — để dành cải tiến sau nếu cần).
- [ ] **Chưa triển khai AirDrop thật qua AWDL** (vẫn là nợ nghiên cứu dài hạn v2.0).
