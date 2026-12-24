# PROGRESS — AirBridge

Cập nhật sau mỗi hạng mục qua test. Windows/iPhone/.exe thật: **chưa đo** (chỉ đo Linux/CI).

## v1.4.0 — Đã phát hành 24/12/2026 + vòng A–H sau phát hành (giữ nguyên số phiên bản)
- [x] Phát hành GitHub Release `v1.4.0` (24/12/2026): `AirBridge.Setup.1.4.0.exe` 99.161.371 byte, `AirBridge-Portable-1.4.0.exe` 88.068.372 byte; hai nút lớn Cùng Wi-Fi / Khác mạng (4G); relay Cloudflare Workers miễn phí mặc định (560 MiB/phiên, 2 giờ, nhàn 60 giây), vẫn tự host được
- [x] A: xem trước video/audio/PDF qua Range có xác thực (preload metadata, SVG/HTML chỉ tải xuống)
- [x] B: chọn nhiều file tải ZIP stream STORE+CRC32 (paired/localhost, khách 403, tối đa 300)
- [x] C: hàng đợi gửi song song tối đa 3 file (mobile+desktop), tạm dừng/hủy từng file, tổng tốc độ/ETA
- [x] D: thẻ cài PWA (iOS/Android, nhớ ẩn, ẩn khi standalone) + manifest shortcuts + đổi tên thiết bị + lưu last-seen
- [x] E: đo tốc độ LAN trong chẩn đoán (8 MiB/chiều, không ghi đĩa, hủy được, giới hạn lượt)
- [x] F: tự đồng bộ clipboard opt-in mặc định tắt (băm chống vòng lặp, trần 20.000 ký tự, không tạo mục Hộp thư)
- [x] H: Wake Lock khi truyền; tự khởi động cùng Windows mặc định tắt (Cài đặt+Tray, Linux no-op); kiểm tra bản mới trong app (chỉ mở trang release); link tải khách hết hạn (băm token, 15 phút mặc định, giới hạn lượt, thu hồi, QR, token khách/link không dùng thay nhau); Phím tắt 1 chạm (sao chép địa chỉ/URL/mã, mã không hiện chữ)
- [x] Test Vitest 302/302 + smoke HTTP thật 63/63 + typecheck/lint (Linux)
- [ ] Đo iPhone quét QR 4G thật, Dell/Windows thật, Wake Lock/clipboard/autostart máy thật (chưa đo)

## v0.1 Core Transfer
- [x] Fastify+WS+multipart+static cổng 8765, PWA `/` + `/desktop` + manifest
- [x] PIN 6 số 60s một lần, QR, token randomBytes(32) lưu băm SHA-256, tạo PIN/thu hồi chỉ localhost, revoke đóng WS 4401
- [x] Upload stream chống trùng tên/traversal, download Range, hộp văn bản lịch sử 50, open-link qua WS desktop
- [x] Baseline: build + lint + smoke 17/17 PASS (Linux, 21/12/2026)

## v0.2 Shortcuts + Clipboard
- [x] PlatformAdapter (clipboard/media/volume/lock/open URL/folder/mDNS stub unsupported rõ ràng; Windows execFile args cố định, Linux/CI không crash)
- [x] Clipboard 2 chiều + lịch sử 50 + dedup/echo, lưu atomic data/clipboard.json, poll clipboard hệ thống Windows
- [x] API Shortcuts upload/clipboard get-set/open-url (Bearer, JSON gọn)
- [x] Tab Clipboard UI + mục iOS Shortcuts Setup (mobile + desktop) + shortcuts/README.md tiếng Việt
- [x] Test Vitest+Supertest 15/15 + smoke 23/23 (Linux; iPhone/Windows thật chưa đo)

## v0.3 Smart Productivity
- [x] HEIC→JPG tự động + công tắc + lỗi giữ gốc (heic-convert ISC, libheif-js LGPL-3.0 ghi NOTICE.md; fixture HEIC thật tự tạo)
- [x] Instant Camera-to-PC UI/API/shortcut (/api/camera, /api/shortcuts/camera)
- [x] Open URL chỉ http/https qua adapter execFile không shell (chặn javascript/file/data)
- [x] Remote mini volume/media/lock, công tắc quyền mặc định TẮT, 403 khi tắt
- [x] Trang Cài đặt (HEIC, remote, thư mục nhận, trạng thái) + scripts/allow-firewall.ps1 TCP 8765 Private (chưa đo Windows)
- [x] Test Vitest+Supertest 23/23 + smoke mở rộng (Linux; Windows/iPhone thật chưa đo)

## v1.0 Electron + Release
- [x] apps/desktop Electron Tray (mở UI desktop, mở thư mục nhận, trạng thái, thoát; headless/CI không crash, typecheck/build Linux được, không chạy GUI)
- [x] electron-builder NSIS+Portable .exe (.exe chưa kiểm chứng trên Windows thật, CI windows-latest build khi gắn tag v*)
- [x] CI ubuntu+windows (frozen install, typecheck, lint, test, build) + release.yml tag v* (artifact + GitHub Release)
- [x] README.md (EN) + README.vi.md, CONTRIBUTING, SECURITY, CHANGELOG 0.1→1.0, NOTICE giấy phép, version 1.0.0
- [ ] Đo trên Windows thật + iPhone thật + .exe thật (chưa đo — cần máy thật)

## v1.0.1 Rà soát + vá bảo mật (22/12/2026)
- [x] Đối chiếu README/PROGRESS với code thật; sửa tài liệu lệch (ARCHITECTURE, apps/web/README, docs/SHORTCUTS gộp về shortcuts/README, FEASIBILITY ghi rõ phần lỗi thời)
- [x] Vá symlink thoát thư mục nhận (tải + upload xuyên symlink gãy), giữ chỗ file `wx` chống ghi đè song song, xóa file dở khi lỗi
- [x] Chặn CSRF/DNS rebinding (Origin cùng Host; Host localhost phải là địa chỉ của chính máy), PIN sai định dạng tính lần thử, token query chỉ cho WS/tải file
- [x] Tên file Windows/dài làm sạch (không còn 500 lộ đường dẫn), Range sai định dạng trả toàn bộ file, state JSON hỏng không sập server, ghi atomic fsync + 0600
- [x] Thiết bị tự huỷ ghép đôi (`/api/pairing/unpair`), `lanUrl` + chọn IP LAN ưu tiên mạng riêng, clipboard Windows PowerShell UTF-8 (chưa đo Windows)
- [x] UI: lỗi HEIC hiện rõ, popup mở link bị chặn báo rõ, SW không cache URL chứa PIN/token, icon PNG cho PWA
- [x] Test Vitest+Supertest 37/37 (thêm 14 test hồi quy) + smoke 27/27 + typecheck/lint/build sạch (Linux); bản deploy standalone chạy thật health/desktop/manifest/icon 200
- [ ] Đo trên Windows thật + iPhone thật + .exe thật + GitHub Actions thật (chưa đo — chưa push, cần máy thật)

## v1.2.0 — Hộp thư PC thông minh + Điều khiển PC (chưa phát hành / chưa đo Windows-iPhone thật)
- [x] Truyền file PWA nâng cao: tốc độ (`MB/s`), ETA, hàng đợi tuần tự (`Đang chờ`/`Đang gửi`/`Hoàn tất`/`Đã hủy`/`Lỗi`), hủy upload phía server dọn sạch file dở, xem trước ảnh/văn bản 64 KB (`FilePreviewModal`), lịch sử truyền cục bộ 100 mục (`TransferHistorySection`), ghép đôi đếm ngược 60s + phóng to QR, phím tắt desktop (`/` / `Ctrl+K` / `Esc`), tải nối tiếp (`HEAD`/`ETag`/`If-Range`/`Range`), WebSocket backoff + presence + khôi phục phiên sau reload, chuẩn hóa lỗi tiếng Việt (`v102`–`v104`)
- [x] Hộp thư PC thông minh (`apps/server/src/inbox.ts`, `SmartInboxSection.tsx`): tự phân loại 6 nhóm (Ảnh/Video/Tài liệu/Âm thanh/File nén/Khác), thư mục con tùy chọn theo loại/ngày, HEIC→JPG (giữ/bỏ gốc), phát hiện trùng nội dung SHA-256 không xóa file, cảnh báo & chặn mở trực tiếp file thực thi/script (`403`), thẻ text/link (chỉ `http`/`https`, lưu `.txt` vào `Văn bản`), lọc & tìm không dấu
- [x] Điều khiển PC bằng iPhone (`apps/server/src/remote.ts`, `RemoteControlSection.tsx`, `platform.ts`): touchpad + cuộn dọc, bàn phím từ xa + phím đặc biệt allowlist, trình chiếu, âm lượng/media, khóa màn hình; mặc định TẮT (`403`), rate limit 2 ngăn, audit log ẩn nội dung gõ, Windows fixed-arg + Linux mock no-op
- [x] Test Vitest 76/76 (`v105.test.ts`), smoke 35/35 (Linux)

## v1.3.0 — Đã phát hành 23/12/2026 (QR khách + Gửi tiếp/Kiểm tra nguyên vẹn + Bảo mật LAN + Tiện tay Windows + UX)
- [x] Đã phát hành GitHub Release `v1.3.0` (23/12/2026) kèm `AirBridge.Setup.1.3.0.exe` (~92,3 MB) và `AirBridge-Portable-1.3.0.exe` (~84,5 MB)
- [x] QR Khách gửi file (`/guest`, `apps/server/src/guest.ts`, `GuestApp.tsx`, `GuestAccessSection.tsx`): hạn 1–60 phút (mặc định 10 phút), token 32 byte hiện 1 lần chỉ lưu băm SHA-256, cách ly quyền 403 toàn bộ API chủ + WS, giới hạn mặc định an toàn (50 MB/file, 200 MB/phiên, 10 file, 10 lần/phút), khu cách ly chờ duyệt (`guestAutoAccept: false`)
- [x] Đứt mạng gửi tiếp (`apps/server/src/resumable.ts`, `upload-resume.ts`, `download-resume.ts`) + kiểm tra file nguyên vẹn SHA-256 thuần JS 0 dependency (`packages/shared/src/sha256.ts`): tự đồng bộ offset & gửi tiếp, sai checksum trả `422` và giữ riêng tại `data/checksum-quarantine/` (không tự xóa)
- [x] Tùy chọn Bảo mật LAN / HTTPS cục bộ (`apps/server/src/tls.ts`, `docs/lan-https-design.md`): mặc định TẮT, Local Root CA + Leaf ECDSA P-256 X.509v3 thuần Node (0 dependency), cổng đồng hành `8766`, tải `airbridge-local-ca.crt` + hướng dẫn tin cậy iPhone (chưa đo iPhone thật)
- [x] Windows tiện tay (`apps/desktop/src/windows-integration.ts`, `DesktopSendSection.tsx`, `installer.nsh`): gửi file PC → iPhone chọn thiết bị đích, cửa sổ kéo-thả gọn (`?mode=drop`), menu chuột phải Explorer `HKCU` (guard `win32`, Linux no-op, NSIS gỡ sạch; chưa đo Windows thật)
- [x] Rà soát & sửa UX đơn giản hóa 1.2–1.3: tiếng Việt đời thường trên màn hình chính (ẩn thuật ngữ kỹ thuật vào chi tiết/Cài đặt nâng cao gấp gọn), thanh tab dưới tầm ngón cái trên iPhone, xác nhận 2 bước cho hành động nguy hiểm, đồng hồ đếm ngược QR nổi bật; đo thực tế bằng Chromium headless ở 390×844 và 1280×900 (0px tràn ngang, 100% nút ≥44px)
- [x] Test Vitest 86/86 (`v130.test.ts`), smoke HTTP thật 44/44, typecheck/lint/build PASS (Linux, 0 dependency mới)
- [ ] Đo trên Windows thật + iPhone thật + `.exe` thật + GitHub Actions thật (chưa đo — xem `docs/DEMO.md`)

## v1.4.0 — Vòng 1 (mDNS `.local` + nguồn từ xa) & Vòng 2 (Gửi khác mạng E2EE qua relay tự host) — chưa phát hành
- [x] Vòng 1: Responder mDNS/DNS-SD thuần Node 0 dependency (`apps/server/src/mdns.ts`): UDP multicast `224.0.0.251:5353`, sanitize hostname `<ten-may>.local`, dịch vụ `_airbridge._tcp.local` (PTR/SRV/TXT `version`/`port`), phòng thủ packet malformed (≤9000 byte, chống pointer loop), probe & đổi hậu tố `-2` khi trùng tên, rate-limit phản hồi + known-answer suppression, legacy unicast chỉ trả lời IP LAN/private, goodbye TTL=0 khi tắt sạch, lỗi bind/gửi multicast (`EPERM`) hạ `mdnsActive=false` trung thực và rơi về IP LAN
- [x] Vòng 1: Cài đặt bật/tắt `mdnsEnabled` (mặc định BẬT, tắt được trong Cài đặt nâng cao kèm ghi chú riêng tư), hiển thị địa chỉ `.local` + nút sao chép trên `/desktop` và `/` (hoặc hiện lỗi mDNS + fallback IP LAN trung thực), đồng bộ `Host` localhost & SAN HTTPS cục bộ (`tls.ts`)
- [x] Vòng 1: Điều khiển nguồn PC từ xa (`power-shutdown`, `power-restart`, `power-cancel-shutdown`): allowlist cố định qua `execFile` theo platform (Windows `shutdown.exe /s /t 30`, `/r /t 30`, `/a`; Linux chỉ dùng `shutdown -h +1`, `-r +1`, `-c` hẹn giờ, bỏ fallback `systemctl` tức thì; macOS `osascript` + hủy trả `501`), auth + `remoteEnabled` mặc định TẮT, xác nhận 2 bước ở UI chỉ hiện đếm ngược/nút hủy khi lệnh thực sự hẹn giờ hủy được, rate limit 1 lần/60s (tách bucket nút hủy, hoàn lượt khi thất bại thiếu quyền `403`/không hỗ trợ `501`), audit log không lộ dữ liệu nhạy cảm
- [x] Vòng 2 (thiết kế Opus 5.5 Arena review, code & bản vá kiểm chứng độc lập bởi Gemini 4 Neon XHigh, 0 dependency mới): Máy chủ relay WebSocket độc lập tự host (`scripts/relay.mjs`, RFC 6455 thuần Node, không cấp HTML/JS, bắt buộc `RELAY_REGISTER_TOKEN`, trần tổng kết nối `maxConnections=256` & theo IP `maxConnectionsPerIp=32` chống flood hello, rate-limit JOIN theo IP/phòng, giới hạn frame/queue/byte, idle 60s, max 2h) + tùy chọn Rust thuần `std` (`crates/airbridge-relay`, `cargo test` 26/26)
- [x] Vòng 2: Mật mã E2EE & client phía PC (`apps/server/src/remote-crypto.ts`, `ws-minimal.ts`, `remote-relay.ts`, `app.ts`): mutex tuần tự hóa `createSession`/`closeActiveSession` chống phòng mồ côi, `PING`/`PONG` định kỳ hai đầu phone+PC (giữ phiên chọn file >60s, vẫn bảo vệ idle khi bỏ phiên), vòng lặp partial write `writeAllToHandle` + hash trên byte đã ghi, P-256 ECDH + 256-bit QR secret + HKDF-SHA256 tách khóa + HMAC transcript (`HELLO`→`PC_HELLO`→`PHONE_FIN`→`READY` mã hóa, chỉ khóa QR sau `PHONE_FIN` hợp lệ) + AES-256-GCM counter 64-bit (`nonce=0x00000000||counter`, AAD session/dir/counter) + chunk 256 KiB (window 8) + `manifestHash` + lưu khu cách ly UUID chờ duyệt; mặc định TẮT, chỉ localhost, không điều khiển PC qua relay
- [x] Vòng 2: Trang gửi tin cậy độc lập relay trên GitHub Pages (`docs/remote.html`, `docs/remote.js` — WebCrypto thuần bản production sạch không chứa hook test, CSP `script-src 'self'`, xóa `#fragment` ngay khi đọc) + mục **Gửi từ xa (khác mạng)** trong Cài đặt nâng cao trên `/desktop` (`RemoteRelaySection.tsx`)
- [x] Test Vitest **127/127** (`v140.test.ts` 13 + `v140-relay.test.ts` 16, gồm mutex đồng thời, PING giữ phiên/idle bảo vệ, mDNS EPERM/conflict `-2`/rate-limit/known-answer/LAN-only, flood hello, partial write, zero-plaintext, `wss://` TLS thật & benchmark 10 MiB local), smoke HTTP thật **50/50**, Rust relay `cargo test` **26/26**, typecheck/lint/build PASS (Linux, 0 dependency mới)
- [ ] Đo thực tế trên Windows thật (Dell) + iPhone thật (iOS Safari `.local`, `docs/remote.html`, 4G/CGNAT qua VPS relay `wss://`, tường lửa UDP 5353 & `shutdown.exe` thật)

## v1.4.0 — Vòng 3–15 (đêm 23–24/12/2026, Muse Spark viết, 0 dependency mới) — chưa tag/release, chờ duyệt
- [x] Vòng 3 (`fa3908e`): phân biệt “Đã gửi” ≠ “Đã lưu trên PC” bằng biên nhận server (`receipt.saved`) + lịch sử truyền chỉ metadata, gửi lại 1 chạm + trau chuốt web Android (ghi rõ chưa đo Android thật) — Vitest 133/133, smoke 51/51
- [x] Vòng 4 (`c2a09f0`): gửi cả thư mục từ web giữ cấu trúc (`webkitdirectory` + kéo-thả), trần server 500 file/8 GB/8 cấp, chặn traversal/symlink/tên cấm Windows, biên nhận từng file; khách QR giữ giới hạn cũ — Vitest 145/145, smoke 52/52
- [x] Vòng 5 (`3b69d6c`): dán ảnh clipboard thẳng vào Hộp thư PC (kể cả khách QR qua đường upload cũ), chỉ PNG/JPEG/GIF/WebP/BMP, ≤25 MB/ảnh, ≤10 ảnh/lần dán, kiểm magic bytes phía server — Vitest 154/154, smoke 53/53
- [x] Vòng 6 (`b78c1f3`): thẻ link `http`/`https`/SĐT hợp lệ/mã OTP có ngữ cảnh trong Hộp thư, bấm mới mở/gọi/sao chép, chặn `javascript:`/`data:`/scheme lạ — Vitest 166/166, smoke 54/54
- [x] Vòng 7 (`61d9325`): nén ảnh JPG/HEIC tùy chọn trên điện thoại (Giữ gốc mặc định; nhẹ/vừa/mạnh), hiện dung lượng ước tính từng ảnh + tổng trước khi gửi, chỉ gửi bản nén khi nhỏ hơn gốc ≥2% — Vitest 180/180, smoke 55/55
- [x] Vòng 8 (`0c28918`): tìm Hộp thư không dấu đa từ + lọc loại/khoảng ngày/đuôi file + xóa hàng loạt xác nhận 2 bước, chỉ file thật trong Hộp thư, server chặn traversal/symlink — Vitest 190/190, smoke 56/56
- [x] Vòng 9 (`175747c`): xuất/nhập cấu hình sao lưu chỉ allowlist, không token/secret, localhost-only, nhập ép tắt công tắc nhạy cảm + xác nhận 2 bước — Vitest 200/200, smoke 57/57
- [x] Vòng 10 (`eb55a8f`): chẩn đoán kết nối trong app (server/LAN IP/mDNS `.local`/HTTPS LAN/relay/thiết bị đã ghép) trạng thái trung thực đạt/cảnh báo/lỗi/tắt/chưa xác minh + sao chép báo cáo đã che IP/tên máy/secret — Vitest 211/211, smoke 58/58
- [x] Vòng 11 (`a03e005`): phím tắt toàn cục `Ctrl+Alt+A` + `Ctrl+O`, kéo-thả toàn cửa sổ desktop, thông báo nhận file xong (Electron tray + web khi tab ẩn), mặc định BẬT tắt được — Vitest 222/222, smoke 59/59
- [x] Vòng 12 (`770cfa4`): giao diện sáng/tối theo hệ thống + chọn tay lưu `localStorage`, tương phản WCAG ≥4.5:1 khóa bằng test, nút ≥44px — Vitest 232/232, smoke 60/60
- [x] Vòng 13 (`5150dd0`): i18n giao diện chính Việt/Anh/Trung theo ngôn ngữ trình duyệt + chọn tay lưu `localStorage`, 3 từ điển khóa cùng khóa/placeholder bằng test (chuỗi sâu nâng cao còn tiếng Việt, chưa tuyên bố dịch 100%) — Vitest 242/242, smoke 61/61
- [x] Vòng 14 (`9143474`): tách chunk web theo route + `react-vendor`, cache immutable cho asset có hash, nạp lười `heic-convert`, `tsc` incremental — đo trước/sau trên Linux (JS ban đầu Mobile −24,1%, Desktop −17,2%, Guest −45,9%; chi tiết CHANGELOG) — Vitest 249/249, smoke 62/62
- [x] Vòng 15 (`770d78c`): kiểm chứng bảo mật auth/guest/relay/power/settings — sửa qua mặt hook bằng percent-encoding (`/%61pi/...`), quản lý phiên khách chỉ localhost, trần flood khung text relay + dọn file cách ly mồ côi, dọn bucket rate limiter, cảnh báo chuyển hướng khi nhập cấu hình — Vitest **257/257**, smoke **63/63**
- [x] Tổng mới nhất trên `master` `770d78c` (CI xanh): Vitest **257/257**, smoke HTTP thật **63/63**, Rust relay `cargo test` **26/26** (không đổi mã Rust vòng 3–15), typecheck/lint/build PASS trên Linux, 0 dependency mới; README 3 ngôn ngữ/CHANGELOG/PROGRESS đã đồng bộ vòng 1–15, link nội bộ 0 hỏng
- [ ] **v1.4.0 chưa gắn tag, chưa release — chờ duyệt**; chưa đo Dell/Windows thật, iPhone thật, Android thật, 4G/CGNAT thật qua relay WSS công khai (không tuyên bố 100%)

## Kế hoạch dài hạn (nợ thiết kế — chưa triển khai)
- [ ] Gửi tiếp khi đứt sóng 4G giữa phiên relay (resumable over relay) & kiểm chứng 4G/CGNAT thật (xem `docs/remote-access-design.md`)
- [ ] AirDrop thật qua AWDL (nghiên cứu dài hạn; không gắn tính năng giả)
