> Cập nhật 21/12/2026: master prompt mới chốt **Electron** cho app desktop Windows (thay hướng Tauri trong tài liệu khả thi này). Nội dung dưới giữ nguyên làm hồ sơ phân tích v0.1.
> **Đã lỗi thời ở một số điểm** (giữ làm hồ sơ, đừng đọc như trạng thái hiện tại): tải file PC → iPhone đã có (`GET /api/files/:filename` + Range), HEIC→JPG tự động đã có, remote mini + trang Cài đặt đã có, app desktop là Electron Tray (không phải Tauri), thu hồi token theo thiết bị đã có. Trạng thái thật hiện tại: `README.md`, `PROGRESS.md`, `VERDICT.md`.

# AirBridge — Đánh giá khả quan (Feasibility)

Đánh giá thật cho AirBridge: iPhone **không jailbreak** ↔ Windows qua LAN, server Node tại `http://<IP-PC>:8765`, ghép đôi bằng PIN 6 số (60 giây) để lấy Device Token, API gồm `POST /api/pairing/verify`, `POST /api/upload` (multipart, field `file`), `POST /api/clipboard`, `GET /api/clipboard`, `POST /api/open-link`, xác thực bằng header `Authorization: Bearer <token>`.

Nguyên tắc của tài liệu này: chỉ khẳng định điều chắc chắn; chỗ chưa kiểm chứng ghi rõ **chưa xác minh**; không bịa số liệu hiệu năng, giới hạn kích thước file hay số người dùng. Mọi con số vận hành (tốc độ, file tối đa, độ ổn định) phải đo trên máy thật rồi mới ghi vào.

---

## 1. Kết luận ngắn

**Khả quan cho mục tiêu v0.1**: một cầu nối LAN kích hoạt thủ công — gửi file từ Share Sheet, đẩy/lấy clipboard bằng Back Tap, mở link trên PC — không cần jailbreak, không cần đưa app lên App Store, không cần tài khoản cloud.

**Không khả quan** nếu kỳ vọng trải nghiệm kiểu AirDrop: tự phát hiện thiết bị, đồng bộ clipboard nền liên tục, nhận file khi iPhone đang khóa mà không chạm vào máy. Đó là giới hạn của iOS đối với app/phím tắt bên thứ ba, không phải lỗi thiết kế của AirBridge, và không có mẹo hợp lệ nào bỏ qua được trên máy không jailbreak.

Nói cách khác: AirBridge thắng ở **đơn giản, tự chủ, không phụ thuộc dịch vụ ngoài**; thua ở **tự động hóa nền** so với tính năng hệ thống của Apple và so với app native cài cả hai đầu.

---

## 2. Điểm mạnh

- **Không jailbreak, không App Store:** phía iPhone chỉ dùng app Phím tắt (Shortcuts) có sẵn và trình duyệt. Không cần tài khoản nhà phát triển Apple, không qua xét duyệt, không lo chứng chỉ ký app hết hạn như sideload.
- **Dữ liệu không rời khỏi nhà:** file và clipboard đi thẳng trong LAN từ iPhone tới PC. Không có máy chủ trung gian của bên thứ ba, không tài khoản, không giới hạn dung lượng của gói miễn phí nào — giới hạn thật là ổ cứng PC và Wi‑Fi nhà.
- **Kiến trúc đơn giản, dễ sửa:** một server Node + vài endpoint HTTP + 3 phím tắt. Người dùng tự đọc, tự sửa được phím tắt của mình; hỏng ở đâu nhìn thấy ở đó (xem hướng dẫn gỡ lỗi trong `SHORTCUTS.md`).
- **Ghép đôi có kiểm soát:** PIN ngắn hạn (60 giây) để cấp Device Token theo thiết bị tốt hơn hẳn kiểu "ai vào được Wi‑Fi là dùng được". Token tách theo thiết bị là nền để sau này thu hồi từng máy.
- **Windows là phía chủ động:** PC nhận file vào thư mục thật, đặt clipboard thật, mở trình duyệt thật — những việc Windows cho phép chương trình thường làm, không bị sandbox kiểu iOS.
- **PWA dùng ngay không cần cài:** mở `http://<IP-PC>:8765` trên Safari là có giao diện điều khiển/trạng thái, dù bị giới hạn service worker như mục 3.4.

---

## 3. Giới hạn thật của iOS không jailbreak

### 3.1. Không chạy nền theo nghĩa "luôn sẵn sàng"

- Shortcuts không phải daemon. Phím tắt chỉ chạy khi có kích hoạt: Share Sheet, Back Tap, biểu tượng Màn hình chính, Siri, hoặc automation theo điều kiện (giờ, NFC, vị trí, mở app…). Một số automation vẫn hỏi xác nhận trước khi chạy tùy loại và phiên bản iOS.
- Hệ quả: iPhone không thể "nghe" PC gửi file tới bất cứ lúc nào. Chiều PC → iPhone luôn cần người dùng chủ động chạy phím tắt kéo dữ liệu về (pull), không có đẩy tức thì (push) thật sự. Thông báo đẩy qua web cũng không khả thi trong điều kiện HTTP LAN hiện tại (mục 3.4).
- PC gửi file sang iPhone hiện **chưa có trong đặc tả API**: mới có upload iPhone → PC và clipboard hai chiều. Muốn tải file về iPhone cần thêm endpoint tải xuống + bước lưu vào Tệp (Files)/Ảnh trong phím tắt — làm được, nhưng phải thiết kế thêm, và người dùng vẫn phải kích hoạt thủ công.

### 3.2. Clipboard: chỉ đọc/ghi khi kích hoạt, chỉ chữ

- iOS không cho app/phím tắt bên thứ ba **theo dõi clipboard tự động** hay đồng bộ nền. Mỗi lần gửi/lấy đều là một lần chạy phím tắt.
- iOS có cơ chế quyền dán: đọc clipboard lấy từ app khác có thể bị hỏi xác nhận. Đây là tính năng chống đọc lén clipboard của Apple, không tắt triệt để được từ phía AirBridge.
- API hiện tại chỉ truyền **text**. Ảnh/file trong clipboard iPhone không đi qua `/api/clipboard`; muốn gửi ảnh phải dùng đường upload file.
- Phím tắt ghi vào clipboard iPhone được, nhưng **không tự dán** vào app đang mở. Người dùng vẫn chạm giữ → Dán.

### 3.3. Không điều khiển hệ thống iPhone

Phím tắt không có quyền: đọc toàn bộ hệ thống file, truy cập thư viện ảnh ngoài phần người dùng chọn chia sẻ, thay đổi cài đặt hệ thống tùy tiện, hay giả lập giao thức AirDrop/Bluetooth của Apple. AirBridge chỉ nên hứa đúng những gì Share Sheet + HTTP làm được.

### 3.4. HTTP LAN, ATS và PWA

- Shortcuts gọi được `http://<IP-LAN>:8765` sau khi người dùng cấp quyền **Mạng cục bộ (Local Network)**. Đây là đường chính thức cho thiết bị trong nhà, nhưng dữ liệu **không mã hóa**.
- PWA mở qua HTTP theo IP **không phải secure context** (chỉ HTTPS hoặc `localhost` mới tính): service worker không đăng ký được, không offline đầy đủ, một số API trình duyệt (Clipboard API trên web, thông báo đẩy) bị khóa. Add to Home Screen chỉ tạo lối tắt mở trang.
- Muốn HTTPS trong LAN phải giải quyết chứng chỉ mà iOS tin: chứng chỉ tự ký sẽ bị cảnh báo; cài CA cục bộ lên iPhone thì được nhưng thêm bước cài profile và rủi ro nếu CA đó bị lộ; chứng chỉ công cộng cần tên miền thật. Đây là bài toán trải nghiệm + bảo mật, không phải chỉ bật một cờ trong Node.

### 3.5. Các giới hạn thực tế khác

- **IP thay đổi:** DHCP cấp IP mới cho PC là phím tắt hỏng cho tới khi sửa `BaseURL`, trừ khi đặt DHCP reservation hoặc cơ chế tìm server theo tên (mDNS/Bonjour từ Windows không phải lúc nào cũng ổn định — **chưa xác minh** trên môi trường đích).
- **Mạng khách / AP isolation:** nhiều router tách thiết bị Wi‑Fi khỏi nhau; khi đó iPhone không thấy PC dù cùng tên mạng khách. Không sửa được từ phía AirBridge.
- **Tường lửa Windows:** lần đầu chạy server, Windows hỏi quyền mạng; người dùng bấm nhầm "chặn" là iPhone không kết nối được. Tài liệu/cài đặt phải hướng dẫn rõ bước này.
- **File lớn và định dạng:** giới hạn kích thước, thời gian chờ của Shortcuts, hành vi với video dài/nhiều file cùng lúc đều **chưa đo** trên máy thật. Ảnh HEIC gửi nguyên trạng có thể không mở được trên Windows thiếu codec.
- **Token plaintext trong phím tắt:** Shortcuts không có kho bí mật; token nằm dạng chữ thường trong phím tắt và đồng bộ theo iCloud nếu bật. Chi tiết ở `SHORTCUTS.md` mục 0.4.

---

## 4. So sánh với LocalSend / AirDrop / KDE Connect

Chỉ ghi điều chắc chắn ở mức tính năng nền tảng; chi tiết theo phiên bản của từng sản phẩm có thể thay đổi và phần ghi **chưa xác minh** cần kiểm tra lại trước khi dùng để quảng bá.

| Tiêu chí | AirBridge (thiết kế hiện tại) | AirDrop | LocalSend | KDE Connect |
|---|---|---|---|---|
| Nền tảng | iPhone (Shortcuts/PWA) ↔ Windows (server tự chạy) | Chỉ thiết bị Apple; không có bản Windows chính thức | Đa nền tảng gồm iOS và Windows (app cài cả hai đầu) | Mạnh nhất ở Android/Linux/Windows; có ứng dụng iOS nhưng mức đầy đủ tính năng trên iOS **chưa xác minh** |
| Cần cài app trên iPhone | Không (dùng Shortcuts có sẵn) | Không (tích hợp hệ thống) | Có | Có (nếu dùng bản iOS) |
| Cần cài trên Windows | Có (server Node; sau này app Tauri) | Không áp dụng | Có | Có |
| Phát hiện thiết bị | Thủ công theo IP; chưa có tự phát hiện | Tự động, tích hợp hệ thống | Tự phát hiện trong LAN theo thiết kế của app | Ghép đôi thiết bị trong LAN |
| Gửi file iPhone → Windows | Có, qua Share Sheet, kích hoạt thủ công | Không (không có phía Windows) | Có, qua app | Tùy nền tảng; trên iOS **chưa xác minh** |
| Gửi file Windows → iPhone | Chưa có trong đặc tả hiện tại | Không | Có, qua app (iPhone phải mở app/nhận) | **Chưa xác minh** trên iOS |
| Clipboard hai chiều | Có, thủ công từng lần (Back Tap) | Không phải tính năng clipboard dùng chung với Windows | Không phải trọng tâm; mức hỗ trợ clipboard **chưa xác minh** | Là tính năng nổi bật trên Android/desktop; trên iOS bị giới hạn nền của hệ điều hành, mức cụ thể **chưa xác minh** |
| Chạy nền / tự đồng bộ | Không (giới hạn iOS) | Có, ở cấp hệ thống Apple | Giới hạn bởi iOS khi app không mở | Giới hạn bởi iOS; đầy đủ hơn trên Android |
| Internet/cloud | Không cần | Không cần cho truyền trực tiếp | Không cần (LAN) | Không cần (LAN) |
| Mã nguồn / tự sửa | Tự chủ hoàn toàn (code của dự án) | Đóng, của Apple | Mã nguồn mở | Mã nguồn mở |
| Chi phí | Tự chạy, không phí dịch vụ | Kèm thiết bị Apple | Miễn phí | Miễn phí |

Kết luận so sánh, nói thẳng:

- Nếu người dùng chỉ cần **gửi file hai chiều giữa iPhone và Windows** và chấp nhận cài app cả hai đầu, LocalSend là đối thủ trực tiếp và trưởng thành hơn ở mảng đó. AirBridge không nên cạnh tranh bằng cách sao chép nguyên xi.
- AirDrop không phải đối thủ trực tiếp vì không có phía Windows, nhưng là **chuẩn kỳ vọng** người dùng mang theo: AirBridge sẽ luôn kém mượt hơn ở khâu phát hiện/tự động, và tài liệu nên nói rõ điều này từ đầu.
- KDE Connect cho thấy mô hình "ghép đôi + clipboard + mở link + điều khiển từ xa" rất hợp với desktop, nhưng chính nó cũng bị iOS giới hạn — bằng chứng nữa rằng giới hạn nền/clipboard là của nền tảng, không phải do AirBridge làm chưa tới.
- **Chỗ đứng hợp lý của AirBridge:** không cài app trên iPhone, clipboard + mở link + upload gộp trong phím tắt Back Tap/Share Sheet, server tự chủ sửa được, và hướng tới app Windows gọn nhẹ (Tauri). Giá trị nằm ở tùy biến và kiểm soát, không nằm ở việc "hơn LocalSend mọi mặt".

---

## 5. Rủi ro bảo mật trong LAN

LAN nhà không đồng nghĩa an toàn tuyệt đối. Các rủi ro dưới đây xếp theo mức cần xử lý sớm:

1. **HTTP không mã hóa:** bất kỳ ai bắt được lưu lượng Wi‑Fi (mạng dùng chung, mật khẩu Wi‑Fi bị chia sẻ rộng, thiết bị lạ trong mạng) đều có thể đọc nội dung file/clipboard và **token Bearer** để dùng lại. Giảm thiểu trước mắt: chỉ dùng trên Wi‑Fi tin cậy, không dùng Wi‑Fi công cộng/quán xá; về lâu dài cần HTTPS hoặc đường hầm mã hóa (mục 6).
2. **Dò PIN ghép đôi:** PIN 6 số trong 60 giây vẫn cần chống dò: giới hạn số lần thử sai, PIN dùng một lần, hết hạn là hủy, và ghi log lần ghép đôi. Đặc tả hiện tại chưa nói các lớp này đã có hay chưa — **cần xác minh trong code server** trước khi coi là an toàn.
3. **Token bị lộ = toàn quyền API:** token trong phím tắt là plaintext; mất iPhone đã mở khóa, chia sẻ nhầm phím tắt, hay lộ token qua HTTP đều dẫn tới người khác upload file/ghi clipboard/mở link trên PC. Cần: token đủ dài/ngẫu nhiên, lưu phía server dạng băm (hash) thay vì chữ thường, có hạn dùng và **thu hồi theo thiết bị**.
4. **File tải lên độc hại / trùng tên / đường dẫn:** server phải làm sạch tên file (chống `../` thoát thư mục nhận), giới hạn kích thước và số file, không tự mở/chạy file vừa nhận. File nhận về nên nằm trong thư mục riêng để người dùng tự kiểm tra.
5. **`/api/open-link` bị lạm dụng:** mở URL tùy tiện trên PC có thể dẫn tới trang lừa đảo hoặc giao thức nguy hiểm. Server nên chỉ cho phép `http://`/`https://`, chặn giao thức khác, và lý tưởng là hỏi xác nhận trên PC trước khi mở.
6. **Clipboard là dữ liệu nhạy cảm:** mật khẩu, OTP, khóa khôi phục có thể đi qua API này. Server không nên ghi log nội dung clipboard, không lưu lịch sử clipboard lâu hơn cần thiết; tài liệu người dùng phải cảnh báo rõ (đã ghi trong `SHORTCUTS.md`).
7. **Trang web lạ gọi vào LAN:** một trang web người dùng đang mở trên PC/iPhone có thể thử gọi tới địa chỉ LAN của AirBridge. Token Bearer là lớp chặn chính; ngoài ra server nên kiểm tra header `Host`/nguồn yêu cầu hợp lý và không bật CORS mở toang (`*`) cho API có xác thực.
8. **Phơi server ra Internet:** tuyệt đối không port-forward `8765` ra ngoài với HTTP + token hiện tại. Muốn dùng ngoài nhà phải đi qua VPN (ví dụ WireGuard/Tailscale) hoặc HTTPS kèm xác thực mạnh — đó là tính năng riêng, không phải "mở thêm một cổng".
9. **Mạng dùng chung nhiều người (ký túc xá, văn phòng, nhà trọ):** mọi rủi ro trên tăng mạnh vì "trong LAN" gồm cả người lạ. Với môi trường đó, AirBridge bản HTTP chỉ nên dùng khi hiểu rõ và chấp nhận rủi ro, hoặc chờ bản có mã hóa.

---

## 6. Lộ trình v0.1 → v1.0 (hướng Tauri cho Windows)

Lộ trình dưới đây là đề xuất thứ tự làm, không phải cam kết thời gian. Mỗi mốc chỉ coi là xong khi đã thử trên iPhone + PC thật, không chỉ chạy trên máy phát triển.

### v0.1 — Chạy được, thủ công, trung thực về giới hạn

- Server Node: `/api/pairing/verify`, `/api/upload`, `/api/clipboard` (POST/GET), `/api/open-link` đúng đặc tả; lắng nghe trên LAN, in rõ địa chỉ `http://<IP>:8765` khi khởi động.
- PWA/trang web tối thiểu: hiển thị PIN ghép đôi, trạng thái server, thư mục nhận file; ghi rõ giới hạn HTTP (không service worker đầy đủ).
- 3 phím tắt theo `SHORTCUTS.md`; hướng dẫn tường lửa Windows + quyền Mạng cục bộ.
- An toàn tối thiểu ngay từ v0.1: PIN một lần + giới hạn thử sai, làm sạch tên file, giới hạn kích thước upload, chỉ cho `http/https` ở open-link, không log nội dung clipboard.
- Nghiệm thu bằng checklist máy thật (mục 7), ghi lại kết quả đo thay vì đoán.

### v0.2 — Bền hơn trong LAN nhà

- Quản lý thiết bị: xem danh sách token đã cấp, thu hồi từng thiết bị, đặt hạn token.
- Thêm chiều **PC → iPhone cho file**: endpoint tải xuống + phím tắt lưu vào Tệp/Ảnh; vẫn kích hoạt thủ công, nói rõ như vậy.
- Hiển thị mã QR chứa **địa chỉ server** (không chứa token) để mở trang ghép đôi nhanh; PIN vẫn nhập tay.
- Tự nhận diện IP LAN của PC và cảnh báo khi IP đổi; hướng dẫn DHCP reservation ngay trong giao diện.
- Lịch sử truyền file gần đây (tên file, thời gian, thiết bị) — không lưu nội dung clipboard.
- Tải lên nhiều file, báo lỗi rõ ràng phía server để phím tắt hiển thị được nguyên nhân.

### v0.3 — Đóng gói app Windows bằng Tauri

- Bọc server vào app Tauri: biểu tượng khay hệ thống (system tray), mở giao diện quản lý, chọn thư mục nhận file, bật/tắt khởi động cùng Windows, thông báo Windows khi nhận file/clipboard.
- Quyết định kiến trúc sớm: chạy Node như tiến trình phụ (sidecar) cho nhanh ra bản, hay viết lại backend bằng Rust trong Tauri để gọn một khối. Sidecar nhanh hơn nhưng gói cài đặt nặng và phức tạp hơn; viết lại sạch hơn nhưng tốn công kiểm chứng lại toàn bộ API. **Chưa chọn** — cần thử nghiệm đóng gói thật rồi mới quyết.
- Trình cài đặt Windows tử tế: xử lý quyền tường lửa (mạng Private) trong lúc cài/chạy lần đầu, gỡ cài đặt sạch.
- Lưu ý thực tế: app chưa ký số (code signing) dễ bị Windows SmartScreen cảnh báo; chi phí và thủ tục ký số **chưa xác minh** trong tài liệu này, cần tìm hiểu riêng trước khi hứa phát hành rộng.

### v0.5 — Mã hóa và độ tin cậy

- HTTPS trong LAN theo một trong các hướng, chọn sau khi thử trải nghiệm thật: CA cục bộ cài lên iPhone, hoặc chứng chỉ cho tên miền riêng trỏ về IP LAN, hoặc khuyến nghị dùng VPN overlay (WireGuard/Tailscale) cho người dùng nâng cao. Mục tiêu: PWA thành secure context (service worker, clipboard web) và token không còn đi dạng chữ thường.
- Upload file lớn đáng tin cậy hơn: chia khúc (chunk)/tiếp tục khi đứt mạng nếu đo thực tế cho thấy cần; hiển thị tiến trình phía PC.
- Nhiều thiết bị, nhiều PC: chọn đích đến rõ ràng trong phím tắt thay vì sửa `BaseURL` tay.

### v1.0 — Phát hành cho người dùng ngoài

- Cài đặt một chạm trên Windows (kèm ký số nếu khả thi), cập nhật tự động an toàn, tài liệu người dùng đầy đủ tiếng Việt (và tiếng Anh nếu hướng ra ngoài).
- Kiểm thử trên nhiều phiên bản iOS/Windows và nhiều loại router; công bố rõ giới hạn đã đo (kích thước file, hành vi mạng khách…) bằng số liệu đo thật.
- Rà soát bảo mật độc lập ở mức phù hợp: dò PIN, thu hồi token, path traversal, open-link, CORS/Host, log không chứa dữ liệu nhạy cảm.
- Chỉ quảng bá những tính năng đã nghiệm thu; không hứa đồng bộ nền/tự động kiểu AirDrop.

---

## 7. Câu hỏi mở cần chốt bằng kiểm chứng

Các điểm sau chưa có đáp án trong đặc tả hiện tại; không nên đoán khi viết code/tài liệu tiếp:

1. `GET /api/clipboard` trả JSON `{ "text": ... }` hay chữ thuần? `POST /api/pairing/verify` trả token ở trường nào? (Tài liệu Shortcuts đã hướng dẫn người dùng tự kiểm tra, nhưng server nên chốt một định dạng và ghi vào đặc tả.)
2. Token có hạn dùng, thu hồi được không? PIN có giới hạn số lần thử sai không?
3. Giới hạn kích thước file, số file đồng thời, thư mục lưu mặc định, xử lý trùng tên file?
4. Clipboard phía PC: ghi đè ngay khi nhận, có giữ lịch sử không, bao lâu thì xóa?
5. `/api/open-link` có hỏi xác nhận trên PC và chặn giao thức ngoài `http/https` không?
6. Phiên bản iOS tối thiểu nhắm tới, và hành vi thật của Back Tap khi máy khóa trên máy đích?
7. Đo thật: thời gian gửi ảnh/video mẫu qua Wi‑Fi nhà, điểm gãy khi file lớn, hành vi khi mất Wi‑Fi giữa chừng. Ghi số đo kèm điều kiện đo, không suy diễn thành cam kết chung.

### Checklist nghiệm thu tối thiểu trên máy thật

- [ ] Ghép đôi bằng PIN trong 60 giây; PIN sai/hết hạn bị từ chối.
- [ ] Gửi 1 ảnh, nhiều ảnh, 1 file PDF từ Share Sheet; file xuất hiện đúng thư mục trên PC.
- [ ] Back Tap gửi clipboard chữ lên PC; dán được trên PC.
- [ ] Lấy clipboard PC về iPhone; dán được vào app khác.
- [ ] Sai token → server từ chối; tắt quyền Mạng cục bộ → hiểu và khôi phục được theo tài liệu.
- [ ] Đổi IP PC (hoặc mô phỏng) → tài liệu gỡ lỗi dẫn tới đúng cách sửa.
- [ ] Mở link `https://` trên PC; thử giao thức lạ để xác nhận bị chặn (nếu đã triển khai chặn).

---

## 8. Rủi ro dự án và cách giảm

| Rủi ro | Ảnh hưởng | Giảm thiểu |
|---|---|---|
| Người dùng kỳ vọng như AirDrop | Thất vọng, đánh giá thấp dù tính năng chạy đúng | Nói rõ giới hạn thủ công ngay ở trang giới thiệu và tài liệu; đặt tên/mô tả đúng bản chất "cầu nối LAN bằng phím tắt" |
| So sánh trực tiếp với LocalSend ở mảng gửi file | Thua về độ trưởng thành | Tập trung khác biệt: không cài app iPhone, clipboard/open-link bằng Back Tap, tự chủ server |
| Token/HTTP bị khai thác trong mạng dùng chung | Lộ dữ liệu, mở link/upload trái phép | Cảnh báo phạm vi Wi‑Fi tin cậy; thu hồi token; lộ trình HTTPS/VPN ở v0.5 |
| IP đổi, tường lửa, AP isolation làm "không kết nối được" | Người dùng bỏ cuộc ở lần đầu | Hướng dẫn gỡ lỗi từng bước; giao diện server in rõ địa chỉ; DHCP reservation; app Tauri xử lý tường lửa |
| Đóng gói Tauri + sidecar phức tạp hơn dự tính | Chậm mốc v0.3 | Thử đóng gói sớm với bản tối thiểu trước khi viết thêm tính năng; giữ bản Node chạy trực tiếp làm đường lui |
| iOS thay đổi hành vi Shortcuts/ quyền riêng tư | Phím tắt hỏng sau cập nhật | Kiểm thử lại sau mỗi bản iOS lớn; tài liệu ghi cả tên action tiếng Anh để tự tìm lại |

**Quyết định đề xuất:** tiếp tục v0.1 theo đúng phạm vi thủ công trong LAN nhà, đầu tư sớm vào an toàn ghép đôi/token và tài liệu gỡ lỗi, và chỉ mở rộng (Tauri, HTTPS, PC → iPhone) khi vòng lặp cơ bản đã được đo và dùng thật ổn định.
