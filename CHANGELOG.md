# Changelog

Định dạng theo [Keep a Changelog](https://keepachangelog.com/). Mốc nào chưa đo
trên Windows/iPhone thật đều ghi rõ.

## [1.5.0] — Local 24/12/2026, CHƯA phát hành (chờ duyệt push)

### Added
- **Gửi nhiều thiết bị cùng lúc**: desktop chọn nhiều iPhone bằng chip (hoặc Tất cả), `POST /api/desktop/send` nhận `targetDeviceIds` (CSV, tối đa 32, khử trùng; rỗng/lệch header-query = 400, ID lạ = 404 từ chối toàn bộ, không gửi một phần). File lưu 1 lần, mỗi đích 1 InboxItem riêng (fan-out, đọc/xoá độc lập, xoá 1 đích giữ file dùng chung), WS chỉ báo đúng đích; biên nhận trả `targets[]` kèm online từng máy. Riêng tư đích danh: thiết bị chỉ thấy/tải/xoá/ZIP mục gửi cho mình hoặc mục chung — mục đích danh máy khác bị ẩn và tải trực tiếp trả 404.
- **Lịch sử/biên nhận SHA**: lịch sử lưu thêm SHA-256 + tên thiết bị phía bên kia, thẻ tóm tắt (xong/nguyên vẹn/tổng dung lượng gửi-nhận), SHA rút gọn + nút chép, xuất biên nhận `.txt` (BOM UTF-8) / `.json` (schemaVersion 1) — mặc định bỏ đường dẫn trên PC, không chứa nội dung file/token.
- **Tự cập nhật trong app (mức làm được thật)**: tuỳ chọn tự kiểm tra bản mới khi mở app (opt-in, mặc định tắt, tối đa 1 lần/ngày, lỗi im lặng); có bản mới thì tải `AirBridge.Setup.<version>.exe` ngay trong app và đối chiếu SHA-256 với `digest` của GitHub Releases API (URL allowlist chặt đúng repo/tag/asset, thiếu digest thì không mời tải, lệch digest hủy file). App **không tự chạy installer** (chưa ký số — SmartScreen vẫn có thể hiện; digest chỉ chống lỗi truyền tải, không xác thực nhà phát hành).
- **Polish đêm 25/12/2026 (Opus 5.5 High phản biện thiết kế, 13.724 token đo từ API)**: tải cập nhật chuyển sang streaming từng chunk — tiến độ byte/% thật, nút hủy, băm SHA-256 tăng dần ngay khi tải, thừa/thiếu byte dừng ngay, trần 512 MiB, fallback không-stream vẫn kiểm digest; biên nhận có **vân tay chống sửa lén** (SHA-256 dạng chuẩn, ghi rõ không phải chữ ký số) + nút **Kiểm tra biên nhận .json** trong Lịch sử (sửa lén/biên nhận cũ không vân tay đều báo rõ, không báo hợp lệ giả); tóm tắt lịch sử chỉ cộng dung lượng mục đã xong, hủy/lỗi đếm riêng.
- **Vòng giới trẻ/hiệu năng đêm 25/12/2026 (full Opus 5.5 High phản biện, 39.822 token đo từ API gồm phản biện + review)**: thẻ **Bản sao đã xác minh trên PC** trong Hộp thư — chỉ tính ảnh/video checksum-verified, khử trùng SHA, tách ảnh chụp màn hình/video lớn, loại bản chuyển mã/khách/desktop/mismatch, xuất biên nhận an toàn kèm cảnh báo Safari có thể chuyển mã + iCloud Photos + Đã xoá gần đây, không hứa dung lượng iPhone trống thêm và không tự xoá iPhone; **Tường ảnh sự kiện** mở QR khách 60 phút một chạm + lọc Tường sự kiện trong Hộp thư; chunk thích ứng 2/4/8 MiB theo dung lượng file (giảm request đo thật: file 64 MiB 34→18 request, 128 MiB 66→18 request; tốc độ loopback dao động lớn nên không khẳng định nhanh hơn); lazy-load Hộp thư/Điều khiển/Chẩn đoán trên mobile + Khách/Chẩn đoán trên desktop (JS mobile ban đầu 503.809→415.406 byte thô, −17,5% đo từ build); Hộp thư render 60 mục/lần + chỉ mục tìm không dấu; asset JS/CSS/HTML nén sẵn gzip/brotli lúc build (728.758 byte thô → gzip 219.950 / brotli 190.644), server trả `content-encoding: br` đo thật.
- **Vòng Creator Pack/hiệu năng tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện + review, 15.746 token đo từ API)**: nút **Tải gói đăng bài** trong thẻ Bản sao đã xác minh — manifest `.txt` xếp media verified cũ→mới, khử trùng SHA, gom caption/link từ Hộp thư (chỉ http/https), kèm SHA/đường dẫn PC và cảnh báo riêng tư/EXIF/bản quyền, không tự đăng, nút **Chép caption** một chạm khi có caption; tìm Hộp thư token hoá từ khoá một lần cho cả danh sách (benchmark tổng hợp 10.000 mục × 50 lượt: 1.207,3 ms → 87,2 ms trên VM, không phải số iPhone thật); HEIC→JPG single-flight theo SHA-256 nội dung + chất lượng — cùng ảnh gửi trùng đồng thời chỉ decode một lần, mỗi caller vẫn ghi file đích riêng, lỗi không cache để retry được, không cache JPEG sau khi xong; haystack tìm kiếm phía server cache bằng WeakMap theo object mục (update tự hết hạn; benchmark tổng hợp 10.000 mục × 20 lượt dựng lại 684,7 ms → cache 11,2 ms trên VM).
- **Vòng Buổi chụp/hiệu năng tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện + review, 51.437 token đo từ API)**: thẻ Bản sao đã xác minh thêm **Buổi chụp** — gom media verified theo khoảng cách nhận 90 phút, hiện 3 buổi gần nhất (tên gợi ý từ caption gần buổi hoặc nhận buổi sáng/trưa/chiều/tối, ảnh bìa gợi ý, số ảnh/video, dung lượng, caption chữ gần buổi), chép caption/tải ZIP từng buổi, chọn mục tiêu 1/5/10/20 GiB rồi tải kế hoạch `.txt` đánh dấu buổi được chọn (ít buổi nặng nhất), ghi rõ thời gian nhận không phải EXIF, không hứa iPhone trống đúng số, cảnh báo iCloud/EXIF, không tự đăng/xoá; thời gian hỏng/tương lai xa gom mục chưa xếp. Creator Pack tái dùng Safe Offload đã tính thay vì quét lại danh sách để khử trùng theo SHA lần hai (benchmark tổng hợp VM 10.000 mục × 50 lượt, trung vị 3 lần: tổng đường cũ 1.403,5 ms → tái dùng 927,7 ms; tổng gồm cả gom Buổi chụp 1.088,5 ms, không phải số iPhone thật); gắn caption vào buổi bằng hai con trỏ thay O(buổi × caption) + Date.parse lặp (benchmark cực đoan tổng hợp 2.000 buổi + 2.000 caption × 20 lượt trên VM đang tải: trung vị 84.760,2 ms → 106,7 ms).
- **Vòng Burst Rescue/Privacy/Deadline tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 8.983 token đo từ API ở lượt thành công; một lượt trước đứt stream không có usage nên không cộng đoán)**: **Rà soát ảnh chụp liên tục** gom cụm ảnh verified cùng thiết bị/nguồn, tên tuần tự liên tiếp, nhận cách nhau ≤2 phút và dung lượng gần nhau, gợi ý ảnh lớn nhất xem/giữ trước + kế hoạch `.txt`, ghi rõ không xem nội dung/không khẳng định giống nhau/không tự xoá; **Kiểm tra riêng tư trước khi chia sẻ** đếm email/SĐT/mã xác thực/dãy số dài/link token trong caption/tên file/link, tải **gói chia sẻ an toàn** ẩn giá trị tìm thấy, bỏ đường dẫn PC + query/fragment, vẫn cảnh báo EXIF/GPS/nội dung ảnh; **Tổng kết local** chỉ số đếm buổi/ảnh/video/caption/cụm/dấu hiệu riêng tư, không tên file/caption/đường dẫn; **Radar hạn việc** nhận ngày/giờ tường minh trong ghi chú chữ, hiện tối đa 6 hạn + tải lịch `.ics`, không đoán ngày tương đối/không tự thêm lịch. Benchmark tổng hợp trên VM: Burst Rescue 10.000 ảnh × 5 lượt trung vị 67,88 ms; Privacy Preflight 10.000 tên file + 20 caption trung vị 139,62 ms → 29,91 ms sau khi chỉ quét entities cho tên file có dấu hiệu SĐT/OTP/link dài. Không phải số iPhone thật.
- **Vòng Study Pack tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 5.822 token đo từ API)**: **Gói học tập** xếp tài liệu/ảnh/ghi chú theo môn Toán, Ngữ văn, Tiếng Anh, Vật lý, Hóa học, Sinh học, Lịch sử, Địa lí, Tin học, GDCD/KTPL chỉ bằng cụm mạnh trong tiêu đề/nội dung chữ (có ngữ cảnh âm chống nhầm “văn bản”, “sử dụng”, “địa chỉ”, “tin nhắn”, “sinh nhật”, “hoa”), mục nhiều môn không đếm đôi, mục chưa rõ không bị đoán, gắn hạn Radar đúng môn, tải manifest/chép tóm tắt; manifest chỉ tên file/tiêu đề đã ẩn dữ liệu nhạy cảm, không đường dẫn PC, không OCR/không xem nội dung ảnh/không tự nộp bài.
- **Vòng hiệu năng/Mùa thi/Import Guard tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 5.455 token đo từ API)**: phân loại Study Pack dùng chỉ mục token đầu + cache LRU có trần 8.192 mục, key băm nội dung + phiên bản luật, đổi nội dung cùng id không dùng kết quả cũ (benchmark tổng hợp VM đang tải nặng nên số dao động, không khẳng định tốc độ iPhone); **Mùa thi** hiện hạn quá hạn + 14 ngày tới theo môn từ Study Pack/Radar, tải checklist/chép tóm tắt, không ẩn mục/không tự thêm lịch; **Import Guard** đếm độc lập trùng SHA, SHA không khớp, chưa xác minh, nguy hiểm, cách ly, chuyển mã, video lớn ≥500 MiB, tải báo cáo chỉ tên file đã ẩn dữ liệu nhạy cảm, không tự mở/xoá/di chuyển.
- **Vòng Duplicate Rescue/Keyboard/Storage Forecast tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 8.627 token đo từ API)**: **Duplicate Rescue** chỉ nhóm SHA verified, giữ bản verified cũ nhất, hoà thời gian thì bỏ qua nhóm mơ hồ, nút chọn sẵn bản sao trùng để rà soát rồi xoá qua xác nhận hàng loạt sẵn có, dung lượng ghi rõ trên PC không phải iPhone trống thêm; **phím tắt Hộp thư** j/k chuyển thẻ, x chọn/bỏ chọn thẻ focus, / tìm kiếm, ? trợ giúp, Esc đóng, không kích hoạt khi đang gõ input/textarea/select/contenteditable hoặc phím tắt hệ thống; **Dự báo dung lượng PC** từ byte verified theo ngày, mục tiêu 1/5/10/20 GiB dạng khoảng ngày, dữ liệu ít hơn 2 ngày thì báo chưa đủ lịch sử, ghi rõ không phải dung lượng trống iPhone/không phải lời hứa.
- **Vòng Caption Bank/Burst Compare tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 8.302 token đo từ API)**: **Caption Bank** khử trùng caption theo chuẩn hoá nhẹ, trích hashtag/mention (không nhầm email/link), chép caption an toàn đã ẩn email/SĐT/OTP/link nhạy cảm tìm thấy, chép hashtag riêng, chép bản gốc có dữ liệu nhạy cảm phải bấm xác nhận lần hai, không AI viết lại/không tự đăng; **Burst Compare** mở so sánh tối đa 4 ảnh đầu cụm Burst Rescue, ảnh lazy-load, HEIC/lỗi xem trước hiện fallback rõ ràng, không tự tải/xoá.
- **Vòng Guest Recap/Transfer Diary/Rename Plan tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 4.294 token đo từ API)**: **Tổng kết Tường sự kiện** đếm file khách ảnh/video/dung lượng đã biết/khoảng thời gian, tải manifest chỉ tên file đã ẩn dữ liệu nhạy cảm, chép lời cảm ơn mẫu để tự sửa, không tự đăng/nhắn; **Nhật ký truyền file** gom theo ngày local/nguồn/loại, byte verified riêng, tải CSV chống formula injection, nguồn/loại lạ gom other; **Kế hoạch đổi tên** đề xuất tên theo ngày/môn/loại + số thứ tự, sanitize tên Windows reserved/path separator, phát hiện trùng trong kế hoạch, chỉ xuất kế hoạch không đổi tên file nào.
- **Vòng Link Vault/Checklist/Photo Diet/Recap Image tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 3.619 token đo từ API)**: **Link Vault** khử trùng link theo URL an toàn đã bỏ userinfo/query/fragment, gom domain, cảnh báo link nhạy cảm, chỉ chép link an toàn không tự mở; **Checklist ghi chú** trích `- [ ]`, TODO, việc cần làm, đếm việc đã xong, tải Markdown đã ẩn dữ liệu nhạy cảm; **File verified lớn nhất** liệt kê 5 file verified lớn nhất, chọn sẵn để rà soát qua chọn hàng loạt, dung lượng ghi rõ trên PC, không khuyến nghị xoá; **Ảnh tổng kết tuần** vẽ canvas PNG chỉ số đếm local, không tên file/caption/đường dẫn, tải khi bấm.
- **Vòng Survival Kit/Consent/Device Story/lazy desktop tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 4.989 token đo từ API)**: **Bộ cứu hộ offline** tải `.txt` hướng dẫn Cùng Wi-Fi/Khác mạng 4G/xử lý kẹt, chỉ số đếm, không PIN/token/QR; **Checklist đồng ý & riêng tư** mặt người/biển số/giấy tờ/EXIF-GPS/nhạc bản quyền, tự kiểm tra không phải AI nhận diện/tư vấn pháp lý; **Câu chuyện thiết bị** gom file theo tên hiển thị đã ẩn dữ liệu nhạy cảm, byte verified/ngày gần nhất, không serial/MAC/IP/token; desktop lazy-load SmartInbox (chunk SmartInbox 124.142 → 103.292 byte thô nhưng tách thêm chunk browser 25,40 kB, tổng không giảm tương ứng — ghi thẳng), sửa tương phản chữ trên chip sáng.
- **Vòng Inbox View tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 3.416 token đo từ API)**: nút **Thẻ thông minh** gập/mở toàn bộ thẻ Hộp thư (`aria-expanded`/`aria-controls`, nhớ lựa chọn local); preset lọc nhanh **Đã verified / File ≥100 MB / Từ khách / Cần rà soát** (predicate rẻ trên trường thô, kết hợp AND với tìm kiếm/lọc hiện có, bấm lại để bỏ preset); **sắp xếp** Mới nhất/Cũ nhất/Lớn nhất/Tên A–Z bằng bản sao mảng + tie-break id, không đổi thứ tự server; **thẻ gọn/thoáng** nhớ local. Giá trị local hỏng tự về mặc định.
- **Vòng Focus Pack tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 9.969 token đo từ API)**: **Chế độ tập trung** một chạm ẩn thẻ thông minh + thẻ gọn + preset Cần rà soát, thoát khôi phục đúng trạng thái trước đó (snapshot không lưu qua reload); **Print Pack HTML** offline CSP `default-src none`, chỉ loại mục/ngày/trạng thái verified, không tiêu đề gốc/tên người gửi/đường dẫn PC; **Mục tiêu tuần** 1/5/10 GiB verified theo tuần local thứ Hai–Chủ Nhật, khử trùng id, thanh progress accessible, không streak/thúc ép; **Số mục khách gửi** theo tên hiển thị đã ẩn dữ liệu nhạy cảm, ghi rõ không phải điểm danh/số người duy nhất. Sửa header Hộp thư tràn ngang mobile 390px (overflow 145 → -10 đo thật).
- **Vòng Memory Lane tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 2.034 token đo từ API)**: **Memory Lane** đếm file verified nhận cùng ngày tuần trước/tháng trước (giờ local, không tiêu đề); **File Type Diet** top 8 đuôi file theo byte verified trên PC + nhóm khác giữ đúng tổng; **Giờ gửi** histogram giờ nhận local, ít hơn 12 mẫu hoặc mọi giờ bằng nhau thì không gợi ý, ghi rõ không phải đo tốc độ mạng; **Backup Buddy** checklist kiểu 3-2-1 tải `.txt`, không tự tải cloud, không bảo đảm khôi phục.
- **Vòng Inbox Health tiếp nối đêm 25/12/2026 (full Opus 5.5 High phản biện, 2.258 token đo từ API; audit release-readiness 2.335 token)**: **Tóm tắt Hộp thư** hiện thành phần đếm verified/trùng/cần rà soát trước, điểm phụ `score-v1` kèm công thức minh bạch, rỗng không điểm, không gamification; **nháp release notes v1.5.0 local** ghi rõ chưa phát hành + phần chưa đo máy thật; **checklist screenshot/máy thật** mục chưa đo ghi `UNMEASURED`; vùng `aria-live` polite báo tên file đã tải cho screen reader. Audit: i18n 390 key định nghĩa, 364 key literal dùng, thiếu 0; grep `dangerouslySetInnerHTML`/`innerHTML` trong web src không có kết quả.
- Kiểm chứng: Vitest **386/386** (thêm 6 test v1.5 + 6 test polish + 3 test Safe Offload/chunk + 6 test Creator Pack/tìm kiếm/HEIC single-flight/cache haystack + 4 test Buổi chụp + 4 test Burst Rescue + 4 test Privacy Preflight + 1 test Local Recap + 3 test Deadline Radar + 4 test Study Pack + 2 test Exam Week/Import Guard + 2 test Duplicate Rescue/Storage Forecast + 1 test Caption Bank + 3 test Guest Recap/Diary/Rename Plan + 3 test Link Vault/Checklist/Photo Diet + 3 test Survival Kit/Consent/Device Story + 2 test Inbox View + 3 test Focus Pack + 3 test Memory Lane + 3 test Inbox Health), smoke HTTP thật **63/63**, typecheck + lint xanh. **Chưa đo Windows/iPhone thật, chưa push, chưa phát hành .exe v1.5.0.**

## [1.4.0] — Đã phát hành 24/12/2026 (+ vòng A–H sau phát hành, giữ nguyên số phiên bản)

> **Trạng thái:** **v1.4.0 đã phát hành ngày 24/12/2026** trên GitHub Releases kèm `AirBridge.Setup.1.4.0.exe` (**99.161.371 byte**) và `AirBridge-Portable-1.4.0.exe` (**88.068.372 byte**). Màn hình chính desktop có hai nút lớn **📶 Cùng Wi-Fi** / **🌍 Khác mạng / ở xa (4G)**; gửi khác mạng dùng ngay **relay Cloudflare Workers miễn phí mặc định** của dự án (`airbridge-relay.trongnguyenn180229.workers.dev`, không cần mã đăng ký, mã hóa đầu-cuối, file vào khu cách ly chờ duyệt; giới hạn gói miễn phí: phiên tối đa 560 MiB, tối đa 2 giờ, nhàn 60 giây tự đóng) và vẫn tự host relay riêng được trong Cài đặt.
> **Vòng A–H sau phát hành** (commit local, giữ nguyên v1.4.0, chưa vào bản `.exe` mới, **0 dependency mới**): **A** xem trước video/audio/PDF qua Range có xác thực; **B** tải nhiều file dạng ZIP stream STORE+CRC32; **C** hàng đợi gửi song song tối đa 3 file + tổng tốc độ/ETA; **D** thẻ cài PWA + shortcut manifest + đổi tên thiết bị/lưu lần hoạt động cuối; **E** đo tốc độ LAN trong chẩn đoán (8 MiB/chiều, không ghi đĩa, hủy được); **F** tự đồng bộ clipboard opt-in mặc định tắt (chống vòng lặp bằng băm, trần 20.000 ký tự, không spam Hộp thư); **H** Wake Lock khi truyền, tự khởi động cùng Windows mặc định tắt (Cài đặt + Tray), kiểm tra bản mới trong app (chỉ mở trang release), link tải khách hết hạn (token lưu băm, mặc định 15 phút, giới hạn lượt, thu hồi, QR), cài Phím tắt 1 chạm.
> Kiểm thử tự động trên Linux (**Vitest 302/302**, **smoke HTTP thật 63/63**);
> **quét QR 4G bằng iPhone thật, cài/chạy trên Dell/Windows thật, Wake Lock/clipboard/autostart trên máy thật vẫn chưa đo** — không tuyên bố quá tay.

### Changed
- **QuickStartCard (v1.4.0):** Claude Opus 5.5 High qua NHubCode đã viết vòng QuickStartCard — hướng dẫn 3 bước có thể đóng (dismissible) tích hợp cả desktop và mobile, i18n `quickstart.*` cho vi/en/zh-CN, kèm tinh chỉnh CSS (nền/viền bước, override light theme, smooth scroll, scrollbar mảnh, ẩn `.aurora` khi in); giữ nguyên v1.4.0, 0 dependency mới, chưa đo trên iPhone/Windows thật.
- **Vòng giao diện Flat Design (24/12/2026, Muse Spark viết — Antigravity agy hết quota 429, giữ nguyên v1.4.0, 0 dependency mới)**: bảng màu primary `#2563EB` / accent `#D97706` / nền sáng `#F8FAFC` / chữ `#0F172A` / muted `#475569` / border `#E4ECFC`, font Poppins/Open Sans nếu máy có sẵn rồi tới system font (không tải font mạng, app chạy offline); bỏ gradient tím-hồng, kính mờ neon và emoji làm icon chính (thay bằng icon SVG inline `components/icons.tsx`, `aria-hidden`). Hai nút **Cùng Wi-Fi** / **Khác mạng (4G)** to hơn (`mode-card` ≥112px, icon chip, dấu Đang chọn kèm icon check, không chỉ dựa màu), thêm dòng hướng dẫn cho người mới, bước 1-2-3 chữ to, QR/PIN nổi bật (PIN mono rất to, `aria-label` đọc từng số), trạng thái kết nối chữ to. Hộp thư: thẻ file có icon theo loại + chip đuôi file/loại mục, tên file chữ to, trạng thái rỗng hướng dẫn 3 bước, skeleton khi tải, lỗi vẫn có nút thử lại, chọn nhiều giữ nguyên. Tab dưới điện thoại dùng icon SVG, nút ≥56px, safe-area giữ nguyên; sáng/tối đều phẳng, focus ring rõ, `prefers-reduced-motion`, vùng bấm ≥44px. Chuỗi mới đủ Việt/Anh/Trung. **Chưa đo trên iPhone/Windows thật.**
- **Đưa Gửi khác mạng / 4G lên ngay đầu màn hình chính desktop (`apps/web/src/components/DesktopApp.tsx`, `RemoteRelaySection.tsx`, `i18n.ts`)**:
  - Thêm khối chọn cách kết nối chữ to với hai nút lớn (`min-h >= 64px`, `aria-pressed`, focus ring) ngay dưới header `/desktop`: **📶 Cùng Wi-Fi** (cuộn tới ghép đôi LAN và tự tạo QR/PIN nếu chưa có mã còn hiệu lực) và **🌍 Khác mạng / ở xa (4G)** (mở panel gửi từ xa ngay trên màn hình chính thay vì chôn trong Cài đặt nâng cao).
  - Bấm **Khác mạng** khi đã cấu hình đủ (`relayUrl` + `RELAY_REGISTER_TOKEN`) sẽ tự bật tính năng nếu đang tắt và tạo QR 10 phút trong một chạm (chống bấm trùng, không tạo trùng khi phiên còn hiệu lực); nếu chưa cấu hình sẽ hiện phần thiết lập một lần bằng tiếng Việt dễ hiểu (nút **Lưu & tạo QR khác mạng** tự lưu, bật và tạo QR luôn khi đủ thông tin; chi tiết kỹ thuật gấp gọn vào mục nâng cao).
  - Hiển thị trạng thái chữ to và lỗi bền ngay trong panel kèm hướng dẫn kiểm tra tiếng Việt (không chỉ toast thoáng qua); thêm banner chờ duyệt file từ xa trên màn hình chính (tách riêng với banner QR khách), gỡ badge trùng khỏi tab Cài đặt và để lại dòng chỉ đường + nút nhảy nhanh trong Cài đặt. Giữ nguyên mọi tính năng cũ, giao thức E2EE/relay và cơ chế khu cách ly chờ duyệt; **relay vẫn là tự host (`wss://` + `RELAY_REGISTER_TOKEN`), AirBridge không có relay công khai miễn phí, mặc định tắt và cấu hình rỗng**.
  - **Giới hạn đo đạc:** Mới kiểm chứng tự động trên Linux (`pnpm typecheck`, `pnpm lint`, `pnpm test` gồm Vitest + smoke HTTP thật); **chưa đo trên máy Windows thật, iPhone thật và mạng 4G/relay WSS thật**.

### Fixed
- **Đóng gói bản phát hành Windows & tránh kẹt màn hình đen ở cửa sổ kéo-thả (`scripts/prepare-deploy-server.mjs`, `apps/desktop/package.json`, `.github/workflows/release.yml`, `apps/desktop/src/main.ts`)**:
  - **Sửa lỗi thiếu hoàn toàn `node_modules` trong gói Electron**: tách `deploy-server/node_modules` thành mục `extraResources` riêng trong `apps/desktop/package.json` (tránh bộ lọc mặc định của `electron-builder` loại bỏ thư mục `node_modules` gốc) và thêm `scripts/prepare-deploy-server.mjs` giải tham chiếu toàn bộ symlink/junction của `pnpm deploy` thành tệp/thư mục thật kèm xác minh các tệp bắt buộc (`dist/index.js`, `package.json`, `fastify`, `@airbridge/shared`) và 0 symlink còn lại.
  - **Kiểm chứng CI bản phát hành**: bổ sung bước chuẩn bị `deploy-server`, smoke chạy server đóng gói bằng `node` thuần kiểm tra `200` cho `/api/health` và `/desktop`, cùng bước kiểm chứng lại `release/win-unpacked/resources/airbridge/server` sau `electron-builder`.
  - **Không còn màn hình đen khi mở cửa sổ kéo-thả**: ghi `stdout`/`stderr` tiến trình server vào `userData/logs/server.log` (chế độ pipe), giữ mã thoát/lỗi gần nhất và cập nhật trạng thái Tray kèm đường dẫn log khi server dừng sớm; `openDropWindow` hiện trang chờ tiếng Việt ngay lập tức, chờ server sẵn sàng (tối đa 15 giây), thử tải lại có backoff và hiển thị trang lỗi tiếng Việt kèm đường dẫn `server.log`, mã thoát và hướng dẫn thử lại nếu thất bại hoặc `did-fail-load`.
- **Vòng 15 — Kiểm chứng bảo mật toàn diện auth/guest/relay/power/settings export: sửa 5 lỗi thật (Muse Spark viết, 0 dependency mới)**:
  - **[Chí tử] Qua mặt hook bảo mật bằng đường dẫn percent-encoding**: hook `onRequest` so pathname thô (`startsWith("/api/")`) trong khi Fastify/find-my-way giải mã percent-encoding trước khi khớp route — `GET /%61pi/settings/export` khớp route thật nhưng bỏ qua toàn bộ kiểm tra Origin/Host chống DNS rebinding/cách ly token khách (đã tái hiện bằng inject thật: Origin lạ đọc được file xuất cấu hình 200 thay vì 403; cùng đường này CSRF `POST /%61pi/open-folder`, `/desktop/send`, `/tls/generate` và DNS rebinding đọc/ghi cài đặt chủ PC đều lọt). Sửa: `normalizedPathname()` giải mã đúng một lớp như router (+ fail-closed khi encoding hỏng) dùng ở hook, `authDevice` (token query), `requireActiveGuest` và not-found handler.
  - **Thiết bị đã ghép đôi quản lý được phiên khách**: tạo phiên auto-accept vượt giới hạn chủ PC đặt (500 MB/file, 2 GB/phiên, 100 file, 60 phút), xem/thu hồi phiên của chủ, tự duyệt/từ chối mục cách ly khách + relay, và nhận sự kiện WS `guest-pending` chứa nội dung khách — phá mô hình "chờ chủ PC duyệt" (SECURITY.md/README) và lệch ranh giới localhost-only của cài đặt/thiết bị/relay/audit. Sửa: 6 endpoint quản lý khách (`POST/GET/DELETE /api/guest/sessions`, `GET /api/guest/pending`, approve/reject) chỉ localhost (403 cho thiết bị ghép), sự kiện `guest-pending`/`guest-session` chỉ phát cho desktop. Khách gửi file/chữ qua `/api/guest/public/*` không đổi.
  - **Relay phía PC (`remote-relay.ts`)**: khung text điều khiển từ relay không chịu trần hàng đợi inbound như khung nhị phân (relay bị xâm nhập flood PING/PEER_JOINED tới 512 KiB/khung làm phình RAM PC) — nay cùng trần `pendingInbound`/4429 + pause/resume; `FIN` ghi hàng chờ duyệt thất bại để lại file `.bin` mồ côi ăn quota cách ly mà UI không thấy — nay xóa file + báo `PENDING_SAVE_FAILED` cho điện thoại rồi đóng phiên.
  - **`GuestRateLimiter` rò bucket**: Map không bao giờ dọn bucket hết cửa sổ, phình theo số IP/phiên khách từng ghé trên server chạy dài ngày — nay dọn cơ hội khi Map > 1024 bucket.
  - **Nhập cấu hình sao lưu**: hộp xác nhận không hiện trường chuyển hướng của file lạ — nay liệt kê rõ `downloadDir`/địa chỉ relay/trang gửi sẽ bị trỏ tới đâu (`redirectSettingsInBackup`) kèm cảnh báo chỉ nhập nếu đúng máy/relay của mình (trang gửi lạ nhận fragment bí mật QR khi tạo phiên gửi từ xa; công tắc nhạy cảm vẫn bị ép tắt như r9).
  - **Rà soát không thấy lỗi phải sửa**: PIN ghép đôi 6 số/60 giây/dùng một lần/hủy sau 5 lần sai + timing-safe; token thiết bị/khách 32 byte chỉ lưu băm SHA-256, cách ly khách 403; power allowlist `execFile` cố định từng OS + rate limit toàn cục 1/60s + audit không nội dung gõ; relay E2EE P-256 ECDH + QR secret HKDF/AES-GCM counter nghiêm ngặt, QR chỉ khóa sau `PHONE_FIN` hợp lệ, REGISTER bắt buộc credential timing-safe (Node + Rust), giới hạn phòng/khung/byte/idle; xuất cấu hình allowlist localhost-only không token/secret, nhập từ chối khóa lạ + ép tắt công tắc nhạy cảm.
  - **Test vòng 15** (`apps/server/test/v140-r15.test.ts`): 8 test Vitest (chuẩn hóa pathname một lớp/fail-closed, integration đường mã hóa bị chặn Origin/Host rebinding/CSRF open-folder/token khách + đường hợp lệ vẫn 200, thiết bị ghép bị 403 cả 6 thao tác quản lý khách trong khi localhost tạo/duyệt/thu hồi bình thường, WS guest chỉ desktop, trần hàng đợi text relay + dọn `.bin` mồ côi, dọn bucket rate limiter, cảnh báo chuyển hướng nhập cấu hình + UI render) + 1 mục smoke HTTP (`%61pi` bị chặn Origin/token khách) → tổng **Vitest 257/257**, **smoke 63/63**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux; Rust relay không đổi mã nên không chạy lại `cargo test` vòng này (máy kiểm chứng không có cargo). Windows/iPhone/4G thật vẫn chưa đo.

### Added
- **Vòng 14 — Hiệu năng bundle/startup: tách chunk theo route, nạp lười HEIC, cache immutable, tsc incremental (Muse Spark viết, 0 dependency mới)**:
  - **Rà soát + đo trước (Linux, master 5150dd0)**: web là **1 chunk JS 545.319 byte (gzip 164.104)** + CSS 77.070 byte chứa cả Mobile+Desktop+Guest — điện thoại tải cả code desktop + thư viện `qrcode`, khách QR tải cả app chính; server import `heic-convert` (kéo `libheif-js` ~8,6 MB trên đĩa) ngay khi khởi động dù chưa có file HEIC; file tĩnh hash không có `Cache-Control` immutable (mặc định `send` là `max-age=0` cho mọi file); `tsc` typecheck chạy lại từ đầu mỗi lần (web ~8,0s, server ~7,8s trên VM này); Vitest 242 test chạy 40,18s (collect 35,09s); import app server trung vị 0,387s (n=5).
  - **Tách chunk theo route (`apps/web/src/App.tsx`, `vite.config.ts`)**: Mobile/Desktop/Guest qua `React.lazy` + `Suspense` (fallback `common.loading` theo ngôn ngữ đã chọn), `react`/`react-dom`/`scheduler` tách chunk `react-vendor` riêng (hash không đổi khi code app đổi nên cache immutable giữ được qua bản cập nhật), tắt `reportCompressedSize`. JS ban đầu từng route đo từ `dist` thật: **Mobile 414.041 B / gzip 131.590 (−24,1% / −19,8%)**, **Desktop 451.400 / 141.037 (−17,2% / −14,0%)**, **Guest 295.166 / 97.170 (−45,9% / −40,8%)** so với 545.319 / 164.104 trước; tổng JS mọi chunk 545.984 B (**+0,12%** chi phí tách chunk — ghi rõ, không tuyên bố tổng nhỏ hơn). CSS giữ nguyên 77.070 B.
  - **Cache file tĩnh (`staticCacheControl` trong `apps/server/src/app.ts`)**: asset có hash trong `assets/*` → `public, max-age=31536000, immutable`; `index.html`/`sw.js`/manifest/icon/fallback SPA → `no-cache` để nhận bản mới ngay. Phải tắt `cacheControl` mặc định của `@fastify/static`/`send` vì header của `send` ghi đè sau `setHeaders` (đã kiểm chứng trong source thư viện + test integration).
  - **Nạp lười HEIC (`apps/server/src/heic.ts`)**: `heic-convert` chỉ dynamic-import khi chuyển file HEIC đầu tiên, promise được nhớ lại, import lỗi thì xóa đệm để thử lại được; lỗi chuyển đổi vẫn giữ file gốc như cũ. Import app server trung vị **0,387s → 0,276s** (n=9 sau); import riêng `heic-convert` trung vị 0,173s so với `dist/heic.js` nạp lười 0,093s (≈ node rỗng 0,087s).
  - **tsc incremental chỉ cho bản noEmit** (`apps/web/tsconfig.json`, `apps/server/tsconfig.json` + `noEmit: true` tường minh cho server): cache ở `node_modules/.cache/tsconfig.tsbuildinfo`; typecheck lặp lại web **~8,0s → ~2,5s**, server **~7,8s → ~2,5s** (lần đầu vẫn đầy đủ, CI checkout sạch không hưởng — ghi rõ). Bản build emit (server/shared/desktop) **không** incremental để tránh xóa `dist` mà tsbuildinfo cũ khiến tsc bỏ qua emit.
  - **Test vòng 14** (`apps/server/test/v140-r14.test.ts`): 7 test Vitest (App lazy 3 route không import tĩnh, vite react-vendor + tắt báo cáo gzip, heic không import tĩnh, chuyển HEIC thật qua đường nạp lười 2 lần magic JPEG, `staticCacheControl` POSIX/Windows/no-cache, integration header asset immutable + index/sw/fallback no-cache, incremental chỉ ở noEmit) + 1 mục smoke HTTP (≥5 chunk gồm Desktop/Mobile/Guest/react-vendor, entry không chứa code desktop `Ctrl+Alt+A`, header cache đúng; các mục smoke r7/r11/r12/r13 nay đọc mọi chunk reachable từ entry thay vì 1 file) → tổng **Vitest 249/249** chạy **30,70s** (collect 23,53s; trước 40,18s/35,09s với 242 test — thời gian trên VM dùng chung có nhiễu, phần giảm collect khớp việc bỏ nạp libheif mỗi file test), **smoke 62/62**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux. Thời gian tải/khởi động trên iPhone Safari/Dell Windows thật vẫn chưa đo.
- **Vòng 13 — i18n UI chính Tiếng Việt/English/中文 + chọn ngôn ngữ lưu local (Muse Spark viết, 0 dependency mới)**:
  - **Rà soát trước khi làm**: giao diện cứng tiếng Việt khắp component, chưa có bộ chọn/lưu trữ ngôn ngữ nào (chỉ README 3 thứ tiếng); số test trong cả 3 README còn cũ từ vòng 2 (133/51) — đã sửa thành 242/61.
  - **Mặc định theo hệ thống + chọn tay (`apps/web/src/i18n.ts`, `components/I18nProvider.tsx`)**: bộ chọn **Hệ thống / Tiếng Việt / English / 中文** (`aria-pressed`, mỗi nút ≥ 44×44px, tên ngôn ngữ viết bằng chính ngôn ngữ đó) ở đầu trang máy tính (kể cả cửa sổ kéo-thả gọn), điện thoại và trang khách QR. Mặc định **Hệ thống** theo `navigator.languages` (`vi*` → Tiếng Việt, `zh*` → 中文 giản thể kể cả zh-TW/HK dùng tạm bản giản thể, còn lại English, danh sách rỗng về Tiếng Việt) và đổi theo sự kiện `languagechange`; chọn tay lưu `localStorage` khóa `airbridge.language` chỉ trên thiết bị/trình duyệt đó (không gửi server, không bí mật), đồng bộ giữa các tab qua sự kiện `storage`, giá trị lạ/hỏng hoặc storage bị chặn (private mode) về mặc định hệ thống không vỡ trang. Đoạn khởi tạo trong `index.html` đặt `<html lang>` + `data-language(-preference)` trước khi vẽ; meta description đổi theo ngôn ngữ đã phân giải.
  - **Phạm vi dịch — UI chính, ghi rõ chưa 100%**: đầu trang, tab Desktop/Mobile, ghép đôi (bước/PIN/nút/trạng thái), banner mất kết nối, trạng thái WebSocket, bộ chọn sáng/tối + ngôn ngữ, tiêu đề Hộp thư PC/Gửi file PC→iPhone/Lịch sử/Chẩn đoán/Cài đặt và toàn bộ bề mặt chính trang khách QR (tiêu đề, nút chọn file, trạng thái gửi, gửi chữ, chân trang). Chuỗi sâu trong các mục nâng cao (thông báo lỗi chi tiết từ server, mô tả cài đặt dài…) vẫn tiếng Việt và sẽ dịch dần theo khóa — không tuyên bố dịch toàn bộ. Từ điển 3 bản cùng một tập khóa + cùng tập `{placeholder}` từng khóa, khóa bằng test để không bản nào thiếu chuỗi.
  - **Test vòng 13** (`apps/server/test/v140-r13.test.ts`): 10 test Vitest (hệ thống/chọn tay thắng cả ba chiều, phân giải vi/zh-TW/zh-HK/en/lạ/rỗng, giá trị storage lạ về hệ thống, lưu/đọc đúng khóa + storage bị chặn không ném lỗi, 3 bản dịch đủ khóa không rỗng, placeholder khớp từng khóa, `translate` thay tham số, `applyLanguage` khớp lang/data/meta, bộ chọn có mặt Desktop/Mobile/Guest + khởi tạo trước khi vẽ cùng khóa lưu, UI chính dùng khóa dịch thay chuỗi cứng) + 1 mục smoke HTTP (HTML có khởi tạo `airbridge.language` + bundle có chuỗi cả 3 thứ tiếng) → tổng **Vitest 242/242**, **smoke 61/61**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux; chụp Chromium headless kiểm mắt Desktop + Mobile (hệ thống en-US hiện English, bộ chọn không tràn ở 390px). Hiển thị thật trên iPhone Safari/Android Chrome/Dell vẫn chưa đo.
- **Vòng 12 — Giao diện sáng/tối theo hệ thống + chọn tay lưu local, rà tương phản/nút 44px (Muse Spark viết, 0 dependency mới)**:
  - **Rà soát trước khi làm**: giao diện chỉ có nền tối cứng (`color-scheme: dark` trong `index.css`, `theme-color` cố định, ô ngày Hộp thư ép `[color-scheme:dark]`), chưa có lựa chọn sáng/tối hay lưu trữ; còn sót nút 36–40px (toast 40px, nút xóa tìm kiếm 40px, nút/summary 36px trên điện thoại).
  - **Mặc định theo hệ thống + chọn tay (`apps/web/src/theme.ts`, `components/ThemeToggle.tsx`)**: bộ chọn **Hệ thống / Sáng / Tối** (`aria-pressed`, mỗi nút ≥ 44×44px) ở đầu trang máy tính (kể cả cửa sổ kéo-thả gọn), điện thoại và trang khách QR. Mặc định **Hệ thống** theo `prefers-color-scheme` và đổi theo máy ngay khi hệ thống đổi; chọn tay lưu `localStorage` khóa `airbridge.theme` chỉ trên thiết bị/trình duyệt đó (không gửi server, không bí mật), đồng bộ giữa các tab qua sự kiện `storage`, giá trị lạ/hỏng hoặc storage bị chặn (private mode) về mặc định hệ thống không vỡ trang. Đoạn khởi tạo trong `index.html` đặt `data-theme` trước khi vẽ nên không nháy màu; `color-scheme` + `theme-color` đổi khớp giao diện đã phân giải. Trang gửi từ xa độc lập (`docs/remote.html`, tách origin nên không đọc lựa chọn tay của app chính) theo sáng/tối hệ thống bằng media query.
  - **Bảng màu sáng + tương phản đo thật**: khối `[data-theme="light"]` trong `index.css` ghi đè utility màu tối khắp component (chữ slate/nhấn sang tông đậm ≥ 4.5:1, lớp phủ trắng mờ sang slate mờ, hộp đen mờ/thanh điều hướng/modal/option khớp nền sáng; toast giữ nền tối để nổi, QR giữ nền trắng). Gradient nút chính/tab đang chọn đậm lại (sky-700/indigo-600/fuchsia-700) để chữ trắng đạt ≥ 4.5:1 ở cả hai giao diện; vòng focus `:focus-visible` rõ ở cả sáng lẫn tối.
  - **Vùng bấm 44px**: CSS khóa `button, select, [role="button"], summary` tối thiểu 44px; sửa các nút 36–40px còn sót lên 44px (toast, xóa tìm kiếm ×3, nút/summary điện thoại, link trang đầy đủ, link chân trang gửi từ xa).
  - **Test vòng 12** (`apps/server/test/v140-r12.test.ts`): 10 test Vitest (hệ thống/chọn tay thắng cả hai chiều, giá trị storage lạ về mặc định, lưu/đọc đúng khóa + storage bị chặn không ném lỗi, `applyTheme` khớp data-theme/color-scheme/theme-color, tương phản WCAG đo thật: đen/trắng = 21, chữ chính/phụ ≥ 4.5:1 trên nền + thẻ cả sáng/tối, chữ trắng trên 3 đầu gradient + chữ nhấn sáng ≥ 4.5:1, quét source không còn `min-h` nút < 44px, khởi tạo trước khi vẽ cùng khóa lưu, bộ chọn có mặt ở Desktop/Mobile/Guest) + 1 mục smoke HTTP (HTML có khởi tạo `airbridge.theme` + bundle có bộ chọn) → tổng **Vitest 232/232**, **smoke 60/60**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux; chụp Chromium headless kiểm mắt sáng/tối + bấm Tối rồi tải lại vẫn giữ lựa chọn, không nút nào < 44px trên trang điện thoại. Hiển thị thật trên iPhone Safari/Android Chrome/Dell vẫn chưa đo.
- **Vòng 11 — Phím tắt desktop toàn cục + kéo-thả toàn cửa sổ + thông báo khi nhận file xong (Muse Spark viết, 0 dependency mới)**:
  - **Rà soát trước khi làm**: vùng kéo-thả gửi PC → iPhone, kéo file lên Tray, thông báo khi gửi xong, menu chuột phải Explorer và phím tắt trong trang (`/` + `Ctrl/Cmd+K` tìm chữ, `Esc` đóng hộp thoại) đã có sẵn; vòng này bổ sung đúng phần còn thiếu thay vì làm lại.
  - **Phím tắt toàn cục `Ctrl+Alt+A` (Electron, `globalShortcut`)**: bấm ở bất kỳ đâu mở cửa sổ kéo-thả gọn gửi tới thiết bị đã ghép, đang hiện + có tiêu điểm thì ẩn. Phím bị ứng dụng khác chiếm thì menu Tray ghi rõ cảnh báo và **không tự giành lại mỗi vòng kiểm tra trạng thái** — chỉ thử lại khi tắt/bật lại công tắc hoặc khởi động lại app. Hủy đăng ký sạch khi thoát.
  - **Kéo-thả file ở bất kỳ đâu trong cửa sổ web/Electron desktop**: lớp phủ toàn cửa sổ hiện đích gửi (1 thiết bị / tất cả / chưa ghép), thả là chuyển về tab Hộp thư và gửi qua đúng luồng cũ (tiến trình + receipt); thả đúng khung gửi cũ không gửi trùng (`stopPropagation`); chỉ kéo file thật mới chặn — kéo chữ vào ô nhập giữ nguyên; `preventDefault` ở dragover/drop ngăn trình duyệt tự mở file làm mất trang. Thêm **`Ctrl/Cmd+O`** mở hộp chọn file gửi (chưa ghép thì báo rõ, modal đang mở không cướp phím).
  - **Thông báo desktop khi nhận file xong**: Electron nghe WebSocket desktop trên localhost (tự nối lại backoff khi server khởi động lại) nên báo cả khi cửa sổ đóng và app chỉ chạy ở Tray; chỉ sự kiện `upload`/`camera` mới báo (không báo trùng `inbox`, không báo file chính PC gửi đi), nhiều file dồn dập trong 1,2 giây gom thành 1 thông báo, bấm vào mở Hộp thư. Trang trình duyệt chỉ báo khi tab ẩn/mất tiêu điểm **và** đã cấp quyền Notification (bật công tắc trong Cài đặt mới xin quyền), tag cố định chống xếp chồng, cửa sổ kéo-thả không báo thêm để tránh trùng với Electron.
  - **Hai công tắc mới mặc định BẬT** (`desktopNotifications`, `globalShortcutEnabled` trong `AirBridgeSettings`): tắt/bật trong tab **Cài đặt** hoặc checkbox menu Tray (ghi qua `PUT /api/settings` localhost, server chưa sẵn sàng thì báo lỗi không đổi trạng thái giả); Electron đồng bộ theo cài đặt mỗi vòng trạng thái 15 giây; cả hai vào allowlist xuất/nhập sao lưu cấu hình (không phải công tắc nhạy cảm nên không bị ép tắt khi nhập).
  - **Test vòng 11** (`apps/server/test/v140-r11.test.ts`): 11 test Vitest (Ctrl/Cmd+O + không cướp phím khi modal/Alt, nhận diện kéo file thật vs kéo chữ, điều kiện báo web 8 tổ hợp, cắt tên file giữ đuôi + tag cố định, parse sự kiện nhận chỉ upload/camera bỏ inbox/send-to-device/rác, gom thông báo 1 file/nhiều file/nhiều người gửi, đồng bộ phím tắt đăng ký/hủy/bị chiếm không giành lại, mặc định bật + patch sai kiểu từ chối, xuất/nhập mang theo 2 công tắc, integration GET/PUT/sai kiểu 400, integration WebSocket thật trên loopback: upload từ thiết bị ghép tạo đúng 1 sự kiện parse thành thông báo) + 1 mục smoke HTTP (mặc định bật → tắt → sai kiểu 400 → bật lại + bundle web có lớp phủ/công tắc) → tổng **Vitest 222/222**, **smoke 59/59**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux. Phím tắt toàn cục, thông báo hệ điều hành và kéo-thả trên Dell/Windows thật vẫn chưa đo.
- **Vòng 10 — Chẩn đoán kết nối trong app + báo cáo sao chép đã che bí mật (Muse Spark viết, 0 dependency mới)**:
  - **Thẻ Chẩn đoán kết nối (`DiagnosticsSection.tsx`)** ở tab **Cài đặt** trên PC và **Cài đặt nâng cao** trên điện thoại đã ghép: bấm **Chạy chẩn đoán** mới gọi `GET /api/diagnostics` (không chạy nền), hiện 6 mục kèm gợi ý sửa và nút **Sao chép báo cáo**.
  - **Trạng thái trung thực từng mục (`apps/server/src/diagnostics.ts`, hàm thuần)**: máy chủ; IP mạng nhà phân loại riêng/link-local/công cộng/loopback (không IP hoặc chỉ link-local = lỗi kèm gợi ý DHCP/VPN, IP công cộng = cảnh báo, nhiều card ghi rõ địa chỉ đang chọn); mDNS tắt = `off` không phải lỗi, đang phát = đạt nhưng ghi rõ chưa chứng minh điện thoại phân giải được (AP isolation), bật chưa phát = cảnh báo kèm lỗi đã làm sạch + gợi ý UDP 5353; HTTPS tắt = `off`, bật chưa chứng chỉ/hết hạn = lỗi, bật chưa chạy/cần khởi động lại = cảnh báo, đang chạy = đạt kèm ghi rõ chưa kiểm chứng điện thoại đã tin cậy CA; relay tắt = `off`, thiếu địa chỉ/mã đăng ký = lỗi, cấu hình đủ = **`unknown` chưa kiểm chứng** vì chẩn đoán không tự kết nối ra relay/Internet (không báo đạt giả, phép thử thật là tạo QR quét bằng 4G); thiết bị đã ghép/đang online, chưa ghép = cảnh báo gợi ý quét QR.
  - **Không bí mật rời máy**: endpoint chỉ localhost/thiết bị đã ghép (token sai `401`, token khách QR `403` kể cả qua localhost), không trả token/băm token, phòng/host relay, tên thiết bị hay đường dẫn thư mục; chuỗi lỗi hệ thống được cắt token/secret/Bearer/URL chứa mật khẩu/fragment/chuỗi khóa dài trước khi hiện. Báo cáo sao chép (`apps/web/src/diagnostics.ts`) che thêm một lớp: IP chỉ giữ dải mạng (`192.168.x.x`), tên máy `.local` thành `<ten-may>.local`, cắt mọi token/secret/fragment còn sót.
  - **Test vòng 10** (`apps/server/test/v140-r10.test.ts`): 11 test Vitest (phân loại 10 dạng IP, làm sạch 6 dạng bí mật, mặc định khỏe + tổng kết, LAN 4 tình huống, mDNS off/warn không lộ lỗi bí mật, HTTPS 4 trạng thái, relay lỗi/unknown không lộ host, chưa ghép warn, báo cáo web che IP/tên máy/token, integration localhost + thiết bị ghép 200 đủ 6 mục không token/tên thiết bị, token sai `401` + khách QR `403`) + 1 mục smoke HTTP (6 mục đúng thứ tự, tổng kết = 6, không `tokenhash`) → tổng **Vitest 211/211**, **smoke 58/58**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux. Bấm chạy/sao chép báo cáo trên Dell/iPhone Safari/Android Chrome thật vẫn chưa đo.
- **Vòng 9 — Xuất/nhập cấu hình sao lưu an toàn, không token/secret (Muse Spark viết, 0 dependency mới)**:
  - **Rà soát trước khi làm**: danh sách thiết bị đã ghép + thu hồi từng thiết bị đã có sẵn từ trước (`GET /api/devices`, `DELETE /api/devices/:id` chỉ localhost, đóng WebSocket thiết bị bị thu hồi + mục **Thiết bị đã ghép** trên desktop), nên vòng này làm phần còn thiếu là sao lưu cấu hình.
  - **Xuất (`GET /api/settings/export`, chỉ localhost)**: thẻ **Sao lưu cấu hình** trong tab **Cài đặt** tải file `airbridge-settings-YYYYMMDD.json` gồm envelope `kind/version/exportedAt/appVersion` + đúng **19 trường cài đặt theo allowlist tường minh** (`EXPORTABLE_SETTING_KEYS`, test khóa khớp mọi trường `AirBridgeSettings`). Tuyệt đối không xuất token/băm token ghép đôi, phiên khách, mã đăng ký relay, khóa CA/chứng chỉ, clipboard hay nội dung Hộp thư.
  - **Nhập (`POST /api/settings/import`, chỉ localhost)**: chọn file (trần 256 KB phía client) hiện hộp xác nhận tóm tắt (số mục, thời gian/phiên bản xuất, cảnh báo công tắc nhạy cảm đang bật trong file) rồi mới gọi API. Server từ chối mọi khóa ngoài allowlist ở cả envelope lẫn `settings` (file lén chèn `tokenHash`/secret → `400`, không đổi cài đặt nào), kiểm chứng kiểu/khoảng giá trị/URL qua `applySettingsPatch`, trường thiếu về mặc định (khôi phục toàn bộ), và **ép tắt 5 công tắc nhạy cảm** (`remoteEnabled`, `inboxAutoOpenLinks`, `inboxAutoOpenFiles`, `guestAutoAccept`, `remoteRelayEnabled`) kể cả file ghi bật — chủ máy tự bật lại sau khi xem xét; kết quả báo `forcedOff`/`skipped` ngay trong thông báo. Thư mục nhận trong file không phải đường dẫn tuyệt đối của hệ điều hành này hoặc không tạo được thì giữ thư mục hiện tại + báo `skipped: ["downloadDir"]` thay vì hỏng cả lần nhập.
  - **Test vòng 9** (`apps/server/test/v140-r9.test.ts`): 10 test Vitest (allowlist đúng 19 trường + không chuỗi token/secret/password/devices/clipboard trong file xuất, allowlist khớp mặc định, khôi phục + ép tắt đủ 5 công tắc, từ chối 4 dạng khóa lạ lén chèn, sai kind/version/kiểu/vượt khoảng/URL relay chứa mật khẩu, downloadDir tương đối bị skipped, logic web parse/tóm tắt/cảnh báo/tên file/quá lớn, integration xuất→đổi→nhập khôi phục + ép tắt + file lén token `400` giữ nguyên, thư mục nhận không tạo được giữ thư mục cũ) + 1 mục smoke HTTP (xuất không token → lén `tokenHash` `400` → nhập hợp lệ ép tắt điều khiển PC) → tổng **Vitest 200/200**, **smoke 57/57**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux. Chọn file/xác nhận nhập trên Dell/iPhone thật vẫn chưa đo.
- **Vòng 8 — Tìm/lọc Hộp thư PC + xóa hàng loạt có xác nhận (Muse Spark viết, Neon/Claude Antigravity hết quota, 0 dependency mới)**:
  - **Tìm không dấu đa từ + lọc loại/đuôi/ngày (`apps/web/src/inbox-filter.ts`, `SmartInboxSection.tsx`, `apps/server/src/inbox.ts`, `app.ts`)**: ô tìm khớp tên/nội dung/link/người gửi/đường dẫn không dấu, mọi từ đều phải khớp nhưng thứ tự tự do (`dep anh` ra “Ảnh đẹp.jpg”, `đ→d`); lọc nhóm loại như cũ kèm **Từ ngày/Đến ngày** (ngày cục bộ, gồm hai đầu) và **đuôi file** (danh sách đuôi đang có trong hộp thư), nút **Xóa lọc** về tất cả. Server áp cùng quy tắc ở `GET /api/inbox?q=&filter=&from=&to=&ext=`; ngày không phải ngày lịch thật, `from > to` hoặc đuôi lạ trả `400` rõ ràng thay vì âm thầm bỏ lọc.
  - **Xóa hàng loạt 2 bước xác nhận (web mobile + desktop)**: nút **☑️ Chọn để xóa** mở chế độ tích chọn — chỉ file thật trong hộp thư có checkbox (ghi chú/link hiện dấu —, file cách ly sai checksum không chọn được), **Chọn tất cả đang hiện** theo đúng bộ lọc hiện tại, thanh chọn hiện số file + tổng dung lượng; bấm **Xóa đã chọn** mở hộp xác nhận liệt kê tối đa 5 tên file + cảnh báo xóa vĩnh viễn không khôi phục, phải bấm **Xóa vĩnh viễn N file** lần hai mới gọi API. Kết quả báo số đã xóa/bỏ qua/giữ file dùng chung ngay trong Hộp thư.
  - **Server chỉ xóa file trong hộp thư, chống traversal (`POST /api/inbox/bulk-delete`)**: bắt buộc auth ghép đôi/localhost + `confirm: true` tường minh (thiếu → `400`, không xóa gì), chỉ nhận **id mục hộp thư** (không bao giờ nhận đường dẫn từ client, tối đa 300 id, trùng id xử lý 1 lần); id lạ/mục chữ-link/file cách ly bị bỏ qua kèm lý do (`not-found`/`not-inbox-file`), file còn mục khác tham chiếu thì giữ file chỉ gỡ bản ghi (`shared-path-kept-file`), file đã mất trên đĩa gỡ bản ghi cũ (`file-already-missing`). Xóa đĩa qua `deleteInboxFileSafely`: từng đoạn tên an toàn, lstat từng cấp chặn symlink/thư mục, realpath phải strictly inside thư mục nhận — traversal `../`, symlink thư mục/file, đường dẫn tuyệt đối/backslash đều `unsafe-path` và file ngoài nguyên vẹn. Xóa xong phát WebSocket `inbox-deleted` để trang desktop/iPhone khác tự gỡ mục.
  - **Test vòng 8** (`apps/server/test/v140-r8.test.ts`): 10 test Vitest (parse ngày lịch thật/đuôi + loại traversal, `InboxStore.query` không dấu đa từ đảo thứ tự + loại/đuôi/khoảng ngày kết hợp, `deleteInboxFileSafely` xóa thật + 6 dạng unsafe giữ file ngoài, logic web tìm/ngày/đuôi/chỉ-file-chọn-được/tổng kết dung lượng, integration seed `inbox.json` thật: GET lọc kết hợp + 4 tham số sai `400`, bulk-delete thiếu xác nhận/rỗng/quá 300/id sai `400` + token sai `401` không xóa gì, xóa hỗn hợp 4 mục + bỏ qua 5 lý do + giữ file dùng chung/file ngoài nguyên vẹn) + 1 mục smoke HTTP (upload “Ảnh đẹp smoke.jpg” → tìm `dep anh smoke` + lọc loại/đuôi/ngày hôm nay → thiếu confirm `400` → confirm xóa thật khỏi hộp thư) → tổng **Vitest 190/190**, **smoke 56/56**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux. Chạm chọn/xác nhận xóa trên iPhone Safari/Android Chrome/Dell thật vẫn chưa đo.
- **Vòng 7 — Nén ảnh JPG/HEIC tùy chọn phía iPhone + dung lượng ước tính trước gửi (Muse Spark viết, Neon/Claude Antigravity hết quota, 0 dependency mới)**:
  - **Mặc định giữ gốc (`apps/web/src/image-optimize.ts`, `MobileApp.tsx`)**: tab **Gửi file** thêm chọn mức **Giữ gốc** (mặc định, chọn file gửi ngay như cũ) / **Nén nhẹ** (cạnh dài ≤2560px, chất lượng JPEG 90) / **Nén vừa** (≤1920px, 82) / **Nén mạnh** (≤1280px, 72); lựa chọn lưu localStorage, giá trị lạ tự về giữ gốc. Chỉ JPEG/HEIC/HEIF được nén — PNG/GIF/WebP (trong suốt/hoạt hình), video và file khác luôn gửi gốc; ảnh dán clipboard và gửi thư mục giữ nguyên luồng cũ.
  - **Xem ước tính trước khi gửi**: chọn mức nén thì file đã chọn (kể cả ảnh vừa chụp bằng nút Chụp) vào danh sách chờ xem lại, hiện dung lượng gốc → **ước tính** từng ảnh + tổng và % giảm, đổi mức nén tính lại ngay, bỏ từng mục/hủy toàn bộ được. Ước tính từ kích thước pixel thật (đọc bằng giải mã trên thiết bị, tuần tự từng ảnh) với sàn byte/pixel JPEG để không lạc quan quá với HEIC gọn sẵn; chưa giải mã được thì nói thẳng sẽ gửi gốc, không bịa số. Ví dụ ước tính ảnh 4032×3024: HEIC 1,8MB → nhẹ ~1.344KiB / vừa ~540KiB / mạnh ~180KiB; JPG 6MB → ~2.285 / ~1.118 / ~409KiB (ước tính, chưa đo ảnh thật trên iPhone).
  - **Nén thật trên thiết bị**: canvas thu nhỏ theo bước halving (áp hướng EXIF `imageOrientation: 'from-image'`, nền trắng) + mã hóa JPEG; bản nén **chỉ được gửi khi nhỏ hơn gốc ít nhất 2%**, lỗi giải mã/mã hóa hoặc nén không lợi đều tự gửi gốc kèm thông báo tổng kết (đã nén bao nhiêu ảnh, dung lượng trước → sau). Bản nén mất EXIF/vị trí (ghi rõ trong giao diện), ảnh gốc trên điện thoại không đổi; HEIC chỉ nén được khi trình duyệt tự giải mã được (iOS Safari mới), không thì gửi HEIC gốc và PC vẫn tự tạo bản JPG như cũ. Gửi lại từ hàng đợi/lịch sử dùng đúng bản đã nén.
  - **Test vòng 7** (`apps/server/test/v140-r7.test.ts`): 14 test Vitest (3 mức nén + mặc định giữ gốc, nhận diện JPEG/HEIC kể cả type rỗng và loại PNG/GIF/WebP/video, resize 4032×3024 từng mức + không phóng to, ước tính HEIC có sàn/JPG giảm dần theo mức/ảnh gọn báo không lợi/chưa biết kích thước trả null, tổng staging, ngưỡng 2%, tên `.jpg` giữ tiếng Việt, ngoài trình duyệt trả lỗi rõ không ném) + 1 mục smoke HTTP (bundle web server phục vụ có chọn nén + ước tính) → tổng **Vitest 180/180**, **smoke 55/55**, typecheck (shared/server/web/desktop)/lint/build xanh trên Linux. Giải mã HEIC + canvas nén + ước tính so dung lượng thật trên iPhone Safari/Android Chrome thật vẫn chưa đo.
- **Vòng 6 — Thẻ link/SĐT/OTP trong Hộp thư thông minh (Muse Spark viết, Neon/Claude Antigravity hết quota, 0 dependency mới)**:
  - **Trích xuất thuần phía web (`apps/web/src/smart-text.ts`, `SmartInboxSection.tsx`)**: ghi chú chữ trong Hộp thư hiện thẻ bấm được (nút ≥44px) cho link, số điện thoại và mã OTP; tối đa **12 thẻ/mục**, quét **20.000 ký tự đầu**, bỏ trùng, theo thứ tự xuất hiện. Mục link thuần giữ nút **Mở trên PC** cũ (không hiện thẻ trùng URL), mục bị chặn scheme không hiện thẻ nào.
  - **Link an toàn**: chỉ nhận `http://`/`https://` viết tường minh, kiểm chứng bằng URL parser (host có dấu chấm/localhost/IP, không `user:pass@`, không ký tự điều khiển), bỏ dấu câu đuôi và ngoặc không cân bằng; thẻ hiện **tên miền** trước khi mở, nút **Mở link** mở tab mới `rel="noopener noreferrer"` + `referrerPolicy="no-referrer"`, kèm **Sao chép**. Chặn `javascript:`/`data:`/`vbscript:`/`file:`/`blob:` (kể cả `https://` lồng trong payload), link tương đối `//host`, `www.` trần và scheme lạ — không bao giờ thành thẻ mở được; href được kiểm chứng lại ngay trước khi render.
  - **Số điện thoại hợp lệ**: di động VN `03/05/07/08/09` (10 số), cố định `02x` (11 số), tổng đài `1800/1900`, dạng `+84`/`0084`/`84` và dấu ngăn cách cách/chấm/gạch/ngoặc mã vùng đều chuẩn hóa E.164 `+84...`; quốc tế E.164 `+...` 7–15 chữ số, `+1` kiểm mã vùng/đầu số NANP. Nút **Gọi** (`tel:+84...`) + **Sao chép** số chuẩn. Không cắt số con từ dãy số dài/dính chữ, số trong link/email không thành SĐT.
  - **Mã OTP-like theo ngữ cảnh**: mã 4–8 ký tự (số, nhóm `123-456`, chữ+số in hoa) chỉ trích khi có từ khóa OTP/mã xác thực/mã xác nhận/verification code... gần mã (trước hoặc sau dạng "123456 là mã xác thực"), nên năm/giá/số đơn không bị nhầm thành mã; thẻ chỉ có **Sao chép mã** kèm cảnh báo đừng chia sẻ.
  - **Không tự hành động**: trích xuất không tự mở/gọi/sao chép; text hỗn hợp chứa link vẫn lưu dạng `text` và không tự mở kể cả khi bật `inboxAutoOpenLinks` (chỉ link thuần mới theo cài đặt đó như cũ); text thuần `javascript:`/`data:` vẫn gắn nhãn `blocked` và bấm mở bị `400`.
  - **Test vòng 6** (`apps/server/test/v140-r6.test.ts`): 12 test Vitest (link trong câu/ngoặc/host, chặn 10 dạng scheme/link xấu, localhost/IP + số trong link/email, di động VN 7 định dạng + 5 đầu số, cố định/tổng đài/quốc tế/NANP, số sai/dãy dài không bị cắt, SĐT sau dãy số + dedupe, OTP có dấu/không dấu/Anh/nhóm/alnum, không ngữ cảnh không nhầm năm/giá/đơn, hỗn hợp thứ tự + trần 12 thẻ, integration text hỗn hợp không tự mở khi bật tự mở link thuần, `javascript:`/`data:` blocked + mở `400`) + 1 mục smoke HTTP (text hỗn hợp vào Hộp thư dạng `text`, `autoOpened` không có) → tổng **Vitest 166/166**, **smoke 54/54**, typecheck/lint/build xanh trên Linux. Bấm gọi/mở link/sao chép mã trên iPhone Safari/Android Chrome/Dell thật vẫn chưa đo.
- **Vòng 5 — Dán ảnh từ clipboard vào Hộp thư PC (Muse Spark viết, Neon/Claude Antigravity hết quota, 0 dependency mới)**:
  - **Paste event trên web (`apps/web/src/paste-image.ts`, `MobileApp.tsx`, `GuestApp.tsx`)**: dán (Ctrl+V / chạm giữ → Dán) ở bất kỳ tab nào trên trang đã ghép đôi hoặc trang khách QR; chỉ chặn sự kiện paste khi clipboard có file nên dán chữ vào ô nhập giữ nguyên. Ảnh hợp lệ vào hàng đợi gửi thường (tiến trình + receipt **Đã lưu trên PC**, nguồn Hộp thư `clipboard`, tự đặt tên `anh-dan-<giờ>` khi tên clipboard chung chung, giữ tên thật nếu có); ảnh bị loại báo rõ lý do, không cắt bỏ im lặng. Gửi lại từ hàng đợi vẫn giữ `kind: "paste"` nên vẫn bị ép trần ảnh dán.
  - **Trần ép ở server (`@airbridge/shared` `validatePasteImageMeta`/`pasteImageMagicMatches`, `app.ts`, `resumable.ts`)**: upload nối tiếp thêm `kind: "paste"`; init chỉ nhận **PNG/JPEG/GIF/WebP/BMP** (loại SVG chứa script, HEIC/TIFF), đuôi file phải khớp MIME, tối đa **25 MiB/ảnh** (`413`/`415` rõ ràng, kèm cấu trúc thư mục `400`); complete kiểm tra **magic bytes** khớp định dạng đã khai, file giả danh `.png` bị `415` và xóa file tạm, không vào Hộp thư. Client kiểm tra trước tối đa **10 ảnh/lần dán**; upload thường không bị trần này.
  - **Khách QR giữ giới hạn cũ**: dán ảnh đi đường `/api/guest/public/upload` cũ nên nguyên giới hạn phiên khách (duyệt của chủ PC, số file, dung lượng/file + tổng); trần hiệu lực phía client là min(25 MiB, giới hạn khách) và số ảnh còn lại của phiên.
  - **Test vòng 5** (`apps/server/test/v140-r5.test.ts`): 9 test Vitest (hằng số web khớp shared, trích file từ `files`/`items` + dán chữ không file, đặt tên `anh-dan-<giờ>`, plan loại SVG/HEIC/file thường/rỗng/quá cỡ/quá 10 ảnh kèm lý do, validate + magic bytes 5 định dạng, integration ảnh dán vào Hộp thư source `clipboard` + receipt + file thật trên đĩa, init `415`/`413`/`400` + upload thường không bị trần, complete chặn giả danh `415` không vào Hộp thư, khách QR 1 MB/file vẫn ép giới hạn cũ) + 1 mục smoke HTTP (kind paste → receipt, SVG `415`) → tổng **Vitest 154/154**, **smoke 53/53**, lint/typecheck/build xanh trên Linux. Dán ảnh clipboard trên iPhone Safari/Android Chrome/Dell thật vẫn chưa đo.
- **Vòng 4 — Gửi thư mục từ web giữ cấu trúc (Muse Spark viết, Neon/Claude Antigravity hết quota, 0 dependency mới)**:
  - **Chọn/kéo-thả thư mục (`apps/web/src/folder.ts`, `MobileApp.tsx`)**: nút **📂 Chọn thư mục** (`webkitdirectory`, tự nhận trình duyệt không hỗ trợ) + kéo-thả thư mục duyệt cây bằng `webkitGetAsEntry`/`readEntries` theo lô; client kiểm tra trước và báo rõ file bị loại kèm lý do (tên dành riêng Windows, lồng quá sâu, trùng đúng đường dẫn), vượt trần thì từ chối cả thư mục, không cắt bớt im lặng. Từng file vào hàng đợi cũ: tiến trình riêng + receipt **Đã lưu trên PC** kèm đường dẫn tương đối; fingerprint nối tiếp gồm đường dẫn nên cùng tên file ở hai thư mục con không lẫn phiên.
  - **Batch ép trần ở server (`apps/server/src/folder.ts`, `app.ts`, `@airbridge/shared`)**: `POST /api/folder-uploads` khai thư mục gốc/số file/tổng dung lượng, trần cứng **500 file / tổng 8 GB / sâu 8 cấp** (từng file vẫn tối đa 4 GB); init từng file giữ chỗ nguyên tử theo `relativePath` (retry cùng file không đếm đôi, xung đột kích thước `409`, ngoài thư mục gốc `400`, batch thiết bị khác `403`, batch mất sau khi server khởi động lại `404` rõ ràng). Batch chỉ trong bộ nhớ TTL 24 giờ; `relativePath` lưu trong metadata phiên nối tiếp nên file đang gửi dở vẫn hoàn tất đúng cấu trúc sau khi server khởi động lại.
  - **Giữ cấu trúc an toàn**: đường dẫn tương đối kiểm chứng từng đoạn (chặn traversal `../`, đường dẫn tuyệt đối, ổ đĩa Windows, backslash, ký tự cấm/tên dành riêng Windows), thư mục đích tạo qua `ensureSafeSubdir` lstat từng cấp nên symlink có sẵn ở bất kỳ cấp nào bị chặn `409` và không ghi thoát khỏi `Downloads/AirBridge` (file tạm giữ nguyên, gỡ symlink gửi lại được); không rải file theo thư mục loại/ngày, không tự mở hàng loạt file trên PC, trùng file có sẵn thêm hậu tố `(1)` không ghi đè. Danh sách `/api/files` duyệt sâu 8 cấp để thấy file trong thư mục con sâu.
  - **Giới hạn ghi rõ**: thư mục rỗng không tạo lại được (API trình duyệt không trả thư mục rỗng), symlink phía nguồn trình duyệt không phân biệt được với file thường, gửi lại từ lịch sử truyền là gửi file lẻ (không khôi phục cấu trúc). **Khách QR không gửi được thư mục**: token khách bị `403` khỏi `/api/folder-uploads`, upload khách traversal vẫn `400`, giới hạn phiên khách mặc định không đổi (50 MB/file, 200 MB/phiên, 10 file/phiên).
  - **Test vòng 4** (`apps/server/test/v140-r4.test.ts`): 12 test Vitest (parse đường dẫn traversal/tên cấm/độ sâu, plan phía web trần 500 file/8 GB/dedupe/loại kèm lý do, duyệt cây kéo-thả theo lô, fingerprint theo đường dẫn, integration thư mục lồng nhau + trùng tên khác thư mục con + không rải loại/ngày + receipt từng file + trùng file có sẵn `(1)`, trần batch `413`/`409`/`403`/`404`, init traversal `400`, symlink đích `409` không ghi ra ngoài rồi gửi lại thành công, khách QR `403`/`400`/giới hạn cũ) + 1 mục smoke HTTP (batch → file lồng thư mục con → receipt đúng cấu trúc) → tổng **Vitest 145/145**, **smoke 52/52**, lint/typecheck/build xanh trên Linux. Chọn/kéo-thả thư mục trên iPhone Safari/Android Chrome/Dell thật vẫn chưa đo.
- **Vòng 3 — Phân biệt “Đã gửi” với “Đã lưu trên PC” + lịch sử gửi lại 1 chạm + rà Android Chrome (Muse Spark viết, 0 dependency mới)**:
  - **Biên nhận server (`receipt`, trường bổ sung tùy chọn — client cũ bỏ qua, không phá tương thích)**: `SavedReceipt` trong `@airbridge/shared`; server chỉ trả `receipt.saved: true` (+ `savedAt`, `relativePath`, `inboxId`, `size`, `sha256`, `checksumStatus`) SAU KHI file đã ghi xong và vào Hộp thư — áp cho `/api/upload`, `/api/camera`, `/api/uploads/:id/complete`, duyệt file khách và gửi từ PC (`/api/desktop/send`). File khách chờ duyệt trả `receipt: { saved: false, state: "pending-approval" }` (đã gửi ≠ đã vào Hộp thư); khách tự duyệt trả `saved: true`.
  - **UI trung thực (`transfer.ts` `interpretSavedReceipt`/`sentVsSavedLabel`, `MobileApp.tsx`, `GuestApp.tsx`, `DesktopSendSection.tsx`)**: đạt 100% byte chỉ hiện “Đã gửi hết — chờ PC xác nhận đã lưu…”; chỉ khi có receipt mới hiện “✅ Đã lưu trên PC” kèm đường dẫn; thiếu xác nhận hiện cảnh báo “chưa có xác nhận đã lưu trên PC”. Server cũ chưa có receipt vẫn được hiểu qua `files[]` (chỉ trả sau khi ghi xong) để tương thích ngược.
  - **Lịch sử truyền + gửi lại 1 chạm (`history.ts`, `TransferHistorySection.tsx`, `MobileApp.tsx`)**: lịch sử localStorage vẫn chỉ metadata (thêm `savedOnPc`/`savedPath`, sanitize allow-list, không nội dung/token), badge phân biệt “Đã lưu trên PC” với “Đã gửi (chưa xác nhận lưu)”. Nút **↻ Gửi lại** hiện khi File còn trong phiên mở trang (giữ tham chiếu trong bộ nhớ, trần 20 file, không lưu nội dung); tải lại trang nút tự ẩn vì trình duyệt không cho đọc lại file cũ — ghi rõ trên UI.
  - **Android Chrome (rà UI/docs trung thực)**: luồng gửi dùng API web chuẩn chung iOS Safari/Android Chrome; tên thiết bị mặc định tự nhận “Android” theo user-agent (`detectPhoneKind`/`defaultDeviceName`), chữ hướng dẫn quét QR/HEIC/mô tả PWA bỏ mặc định iPhone, README 3 ngôn ngữ thêm hàng Android ghi rõ **chưa đo máy Android thật** (tính năng riêng iOS như Phím tắt/Back Tap không áp dụng).
  - **Test vòng 3** (`apps/server/test/v140-r3.test.ts`): 6 test Vitest (interpret receipt saved/pending/thiếu/server-cũ, nhãn 100% chưa receipt, sanitize lịch sử metadata, UA Android/iPhone, integration `/api/upload` + resumable complete receipt kèm file thật trên đĩa, khách chờ duyệt `saved:false`/tự duyệt `saved:true`) + 1 mục smoke HTTP (receipt upload) → tổng **Vitest 133/133**, **smoke 51/51**. Dell/iPhone/Android thật vẫn chưa đo.
- **Vòng 2 — Gửi file khác mạng qua Relay WebSocket tự host mã hóa đầu-cuối (E2EE, 0 dependency mới)**:
  - **Máy chủ relay độc lập tự host (`scripts/relay.mjs`)**: viết thuần Node.js (`node:http`/`https`/`crypto`, chuẩn RFC 6455, 0 dependency — chạy thẳng bằng `node scripts/relay.mjs` đặt sau Caddy/Nginx/Cloudflare TLS). Tuyệt đối **không phục vụ HTML/JavaScript** (chỉ WebSocket & `GET /health` JSON với `CSP: default-src 'none'`), bắt buộc credential `RELAY_REGISTER_TOKEN` khi PC `REGISTER` (không mở đăng ký công khai), áp trần tổng kết nối (`maxConnections=256`, khớp `max_sockets=256` của Rust relay `crates/airbridge-relay`, trả `503`) và trần theo IP (`maxConnectionsPerIp=32`, trả `429`) chống flood hello, giới hạn tốc độ `JOIN` sai theo IP & phòng (`4429`), giới hạn frame (`512 KiB`), hàng đợi/backpressure (`4 MiB` / 16 khung), tổng byte phiên (`560 MiB`), idle **60 giây**, tối đa **2 giờ**, không lưu file và không log nội dung/bí mật.
  - **Mật mã đầu-cuối & client PC (`apps/server/src/remote-crypto.ts`, `ws-minimal.ts`, `remote-relay.ts`, `app.ts`, `settings.ts`)**:
    - Mặc định **TẮT** (`remoteRelayEnabled: false`), chủ PC tự bật, nhập địa chỉ relay tự host (`wss://...`, chỉ cho `ws://` trên loopback test cục bộ) + `RELAY_REGISTER_TOKEN` (lưu riêng tại `data/remote-relay-auth.json` quyền `0600`, không trả về `/api/settings` hay WS/log). Toàn bộ API `/api/remote-relay/*` giới hạn **chỉ localhost** (`403` cho khách/máy ngoài). Không mở cổng LAN ra Internet và không cho điều khiển PC qua relay.
    - Tuần tự hóa `createSession` / `closeActiveSession` bằng mutex hàng đợi (`sessionOpLock`) để nhiều yêu cầu tạo phiên đồng thời không bao giờ tạo phòng mồ côi trên relay.
    - Mã QR trỏ về origin HTTPS tin cậy độc lập relay (`https://trongnguyenn111.github.io/airbridge/remote.html`) kèm `#fragment` gồm `v=1`, URL `wss://` relay, `room` 128-bit, hạn `expires` (10 phút), khóa công khai P-256 tạm thời của PC (raw 65 byte) và `secret` ngẫu nhiên 256-bit (relay không biết `secret`, không gửi LAN token).
    - Bắt tay xác thực 2 chiều: `REGISTER`/`JOIN` → `HELLO(phonePub, phoneNonce)` → `PC_HELLO(pcNonce, pcProof)` → `PHONE_FIN(phoneProof)` → `READY` (mã hóa). `HKDF-SHA256` từ `ECDH(P-256) || qrSecret` với salt `SHA-256(transcript chuẩn)` tách riêng khóa proof & AEAD 2 hướng + `sessionId`. **Chỉ đánh dấu QR đã dùng & khóa phòng sau `PHONE_FIN` hợp lệ** (sai `PHONE_FIN` chỉ đuổi peer sai mà không đốt QR).
    - Keepalive `PING`/`PONG` định kỳ hai đầu phone + PC (kèm `sendLock` tuần tự hóa bộ đếm AEAD phía PC): giữ phiên QR đã khóa không bị idle 60s cắt khi người dùng chọn ảnh/video >60s trên điện thoại, đồng thời vẫn giới hạn trần keepalive không truyền file (10 phút) và đóng phiên sau 60s nếu peer thật sự ngắt/im lặng.
    - Truyền file mã hóa AES-256-GCM: `OPEN` → `ACCEPT(credit=8)` → `CHUNK(256 KiB)` → `ACK` → `FIN(manifestHash = SHA-256 dãy hash chunk)` → `DONE`/`ERROR`. Mỗi khung dùng counter 64-bit tăng nghiêm ngặt, nonce `0x00000000 || counter`, AAD gắn `sessionId + direction + counter`; sai counter hoặc tag lập tức đóng phiên và xóa file tạm.
    - PC ghi file tạm bằng tên UUID ngẫu nhiên vào khu cách ly (`data/guest-quarantine/remote/`) qua vòng lặp ghi đủ chống partial write (`writeAllToHandle`) và chỉ băm SHA-256/manifest trên đúng lát byte đã ghi; kiểm tra hạn mức file (`512 MiB`), quota khu cách ly (`1 GiB`) & dung lượng trống đĩa, chỉ đưa vào hàng chờ chủ PC duyệt sau khi khớp `manifestHash` (duyệt vào Hộp thư gắn nhãn `source: "remote"`, không bao giờ tự mở file).
  - **Trang gửi tin cậy trên GitHub Pages (`docs/remote.html`, `docs/remote.js`)**: vanilla JS + WebCrypto 0 dependency bản production sạch (không chứa hook test), CSP `script-src 'self'`, đọc `#fragment` rồi xóa ngay khỏi thanh địa chỉ (`history.replaceState`), tự gửi `PING`/`PONG` giữ phiên khi chọn file, chọn file gửi từng khối 256 KiB có backpressure, hiển thị tiến độ/tốc độ/lỗi tiếng Việt trung thực.
  - **Giao diện Desktop (`apps/web/src/components/RemoteRelaySection.tsx`, `DesktopApp.tsx`, `SmartInboxSection.tsx`, `api.ts`)**: mục **Gửi từ xa (khác mạng — relay tự host E2EE)** trong **Cài đặt nâng cao** trên `/desktop` (công tắc bật/tắt, cấu hình relay & token, tạo QR 10 phút kèm đếm ngược, trạng thái phiên thời gian thực, danh sách file từ xa chờ duyệt và cảnh báo bảo mật tiếng Việt rõ ràng).
- **Vòng 1 — mDNS / DNS-SD `.local` thuần Node — 0 dependency (`apps/server/src/mdns.ts`, `platform.ts`, `app.ts`, `index.ts`)**:
  - Tự viết DNS wire-format parser/builder và responder mDNS/DNS-SD thuần Node.js (`node:dgram`, UDP multicast `224.0.0.251:5353`):
    - Chuẩn hóa tên máy an toàn (`sanitizeMdnsHostLabel`: bỏ dấu tiếng Việt, lọc ký tự lạ, giới hạn ≤63 byte RFC 1123) thành `<ten-may>.local`.
    - Quảng bá dịch vụ `_airbridge._tcp.local` (kèm `_services._dns-sd._udp.local`) với TXT `txtvers=1`, `version=1.4.0`, `port=<port>`, `path=/`.
    - Trả lời query `A` cho `<ten-may>.local` (không phát `127.0.0.1`), `PTR` cho `_airbridge._tcp.local` (kèm `SRV`/`TXT`/`A` ở phần `additionals`), `SRV`/`TXT` cho instance, hỗ trợ `QU` unicast & legacy unicast (TTL ≤ 10s, **chỉ trả lời địa chỉ LAN/private** chống DNS amplification), rate-limit phản hồi (RFC 6762 §6 + trần unicast theo IP), known-answer suppression (RFC 6762 §7.1), và thăm dò probe + phát hiện xung đột tự đổi hậu tố `-2` an toàn.
    - Phòng thủ gói malformed: giới hạn kích thước ≤ 9000 byte, chống vòng lặp/tràn buffer compression pointer, giới hạn tổng số bản ghi — không bao giờ làm crash server.
    - Tắt sạch & trạng thái trung thực: gửi gói goodbye `TTL=0`, `dropMembership` và đóng socket khi tắt; lỗi bind cổng 5353 hoặc lỗi gửi UDP multicast (`EPERM`/`EACCES`/socket error) đều lập tức hạ `mdnsActive = false`, ghi nhận lỗi và tự rơi về IP LAN trên API/UI (không báo "đang phát" giả và không làm sập app).
  - Bổ sung cài đặt `mdnsEnabled` (mặc định **BẬT** để mở nhanh trên iPhone; tắt/bật tức thì trong **Cài đặt nâng cao** trên `/desktop` kèm ghi chú rõ ràng về quyền riêng tư khi quảng bá tên máy trên Wi-Fi dùng chung).
  - API `/api/status`, `/api/settings`, `/api/pairing/create`, `/api/guest/sessions` giữ nguyên toàn bộ trường cũ và bổ sung `localUrl` + đối tượng `mdns` (trạng thái bật/chạy/lỗi); `localAddresses()` và SAN chứng chỉ HTTPS cục bộ (`tls.ts`) đồng bộ hóa theo `<ten-may>.local` đã sanitize.
  - Giao diện `/desktop` và `/` (Cài đặt nâng cao) hiển thị địa chỉ `http://<ten-may>.local:8765` kèm nút sao chép để người dùng mở trên iPhone không cần gõ IP, kèm địa chỉ IP LAN dự phòng.
- **Tắt / khởi động lại PC từ xa + Hủy tắt máy trong Điều khiển PC (`platform.ts`, `remote.ts`, `app.ts`, `RemoteControlSection.tsx`)**:
  - Bổ sung 3 lệnh allowlist cố định trong `@airbridge/shared`: `power-shutdown`, `power-restart`, `power-cancel-shutdown`.
  - Bảo mật cứng: chỉ hoạt động khi `remoteEnabled` đã BẬT (mặc định TẮT → `403`) + thiết bị đã ghép (`401` nếu chưa ghép, `403` với token khách); từ chối `400` mọi tham số bổ sung hoặc lệnh shell tùy ý; thực thi qua `execFile` với mảng tham số cố định theo từng hệ điều hành:
    - **Windows (`win32`)**: `shutdown.exe /s /t 30`, `shutdown.exe /r /t 30`, kèm nút hủy `shutdown.exe /a` (nhận diện mã lỗi 1116 khi chưa có lịch tắt).
    - **Linux (`linux`)**: chỉ dùng `shutdown -h +1`, `shutdown -r +1`, kèm hủy `shutdown -c` (bỏ fallback `systemctl poweroff`/`reboot` tức thì để không tắt máy ngay không thể hủy trái với đếm ngược trên UI; trả `501 unsupported` trung thực khi thiếu lệnh `shutdown`).
    - **macOS (`darwin`)**: `osascript` với tham số cố định cho tắt/khởi động lại (`delaySec: 0, cancellable: false`); hủy tắt máy trả `501 unsupported` trung thực.
    - Trả lỗi trung thực khi nền tảng không hỗ trợ (`501`) hoặc thiếu quyền hệ thống (`403`).
  - Rate limit chặt: tối đa **1 lần / 60 giây** trên toàn máy cho `power-shutdown` & `power-restart` (`429` + `Retry-After`), tách ngăn riêng cho `power-cancel-shutdown` để người dùng luôn hủy kịp nếu đổi ý, và **hoàn lượt (không tính)** nếu lệnh thất bại do thiếu quyền (`403`) hoặc không hỗ trợ (`501`). Audit log chỉ ghi thời gian/thiết bị/loại hành động, không lộ dữ liệu nhạy cảm.
  - Giao diện `RemoteControlSection.tsx`: tách riêng nhóm Khóa & Nguồn PC, bắt buộc **xác nhận 2 bước** nêu rõ hậu quả (mất file chưa lưu, ngắt kết nối) cho Tắt máy / Khởi động lại, chỉ hiển thị banner đếm ngược & nút **Hủy tắt máy ngay** khi server trả về `delaySec > 0` và `cancellable: true` (mọi nút chạm ≥44px).
- **Test v1.4.0**:
  - Vòng 1 (`apps/server/test/v140.test.ts`): 13 test Vitest (sanitize hostname, codec DNS + compression pointer, fuzz malformed packets, responder transport giả, vòng đời `mdnsEnabled`, lỗi gửi multicast `EPERM` lúc khởi động & runtime hạ `mdnsActive=false`, probe/conflict đổi hậu tố `-2`/`-3`, rate-limit phản hồi + known-answer suppression + legacy unicast chỉ IP LAN/private, allowlist `execFile` tắt/khởi động lại/hủy trên win32/linux/darwin bằng mock runner, auth/guest/remote-off/injection/rate-limit 1/60s không tính lỗi thiếu quyền/audit log) + 4 mục smoke HTTP.
  - Vòng 2 (`apps/server/test/v140-relay.test.ts`): 16 test Vitest (unit test P-256 ECDH/HKDF/HMAC/AES-256-GCM/replay/reorder/reflection/tamper/manifest/QR + xác minh `docs/remote.js` sạch không chứa hook test, unit test `writeAllToHandle` vòng lặp partial write & hash trên byte đã ghi, unit test relay `scripts/relay.mjs` không cấp JS/auth `REGISTER`/rate-limit `JOIN`/byte cap/CLI + trần tổng kết nối `maxConnections` & theo IP `maxConnectionsPerIp` chống flood hello, bảo mật API PC, mutex `createSession` đồng thời không tạo phòng mồ côi, `PING` định kỳ phone+PC giữ phiên qua `idleTimeoutMs` & vẫn đóng khi bỏ phiên, integration test thật `scripts/relay.mjs` + `apps/server` + chính `docs/remote.js` kiểm chứng zero-plaintext trên toàn bộ frame & log relay, QR hết hạn/không đốt QR khi sai `PHONE_FIN`/khóa sau `PHONE_FIN`, sai manifest/replay/tamper qua injection chỉ trong test xóa sạch file tạm, chặn lệnh ngoài truyền file + thông báo ngắt phiên, kết nối `wss://` TLS thật qua CA tự sinh, đo throughput cục bộ file **10 MiB** đạt **6,1 MiB/s** / 1648 ms khi chạy song song Vitest trên loopback Linux) + 2 mục smoke HTTP.
  - Rust relay tùy chọn (`crates/airbridge-relay`): **26/26** `cargo test` (16 unit + 10 integration, 0 crate ngoài).
  - Tổng cộng toàn repo sau vòng 2: **Vitest 127/127**, **smoke HTTP thật 50/50**, **Rust `cargo test` 26/26**, **0 dependency mới** (vòng 3 nâng lên 133/133 + 51/51, xem mục vòng 3).

---

## [1.3.0] — 2026-12-23

> **Trạng thái:** Đã phát hành chính thức trên GitHub Releases (`v1.3.0`, ngày **23/12/2026**) kèm bản Windows x64 `AirBridge.Setup.1.3.0.exe` (~92,3 MB) và `AirBridge-Portable-1.3.0.exe` (~84,5 MB).
> Kiểm thử tự động chạy trên Linux (**Vitest 98/98** tại mốc tag `v1.3.0` sau các bản vá ổn định stream/Winsock, **smoke HTTP thật 44/44**, đo UI 390px + 1280px bằng Chromium headless);
> **Windows thật (Dell) và iPhone thật vẫn chưa đo trực tiếp** (không khẳng định 100%).
> Khác mạng Internet (nay có prototype tự host ở v1.4.0 đang phát triển) và AirDrop thật (AWDL) không gắn tính năng giả trong v1.3.0.

### Added
- **QR Khách gửi file (`apps/server/src/guest.ts`, `GuestApp.tsx`, `GuestAccessSection.tsx`)**:
  - Chủ PC (từ `/desktop` hoặc thiết bị đã ghép) tạo phiên QR khách với thời hạn cấu hình `1–60` phút (mặc định **10 phút**);
    token ngẫu nhiên `crypto.randomBytes(32)` chỉ hiển thị **một lần** lúc tạo, server chỉ lưu băm SHA-256 trong
    `data/guest-sessions.json` (`0600`), thu hồi tức thì (`DELETE /api/guest/sessions/:id`) và tự vô hiệu khi hết hạn (`410`).
  - Trang khách tối giản tiếng Việt nền đen `/guest` (không cần cài app, xóa `?token=` khỏi thanh địa chỉ ngay khi mở):
    CHỈ cho phép gửi file và văn bản vào Hộp thư. Hook `onRequest` chặn `403` mọi yêu cầu mang token khách gọi tới API chủ PC
    (`/api/files`, `/api/inbox`, `/api/clipboard`, `/api/remote`, `/api/devices`, `/api/settings`, `/api/tls/*`, `/ws`, …).
  - Giới hạn mặc định an toàn (cấu hình trong Cài đặt nâng cao): tối đa **50 MB/file**, **200 MB/phiên**, **10 file/phiên**,
    giới hạn tốc độ **10 lần gửi/phút** (`429` + `Retry-After`). Mặc định chế độ **chờ chủ PC duyệt** (`guestAutoAccept: false`):
    file khách nằm tại `data/guest-quarantine/<sessionId>/` ngoài `Downloads/AirBridge` cho tới khi bấm **Duyệt vào Hộp thư**
    hoặc **Từ chối & xóa** (xóa sạch file tạm). File chương trình/script luôn gắn cảnh báo và không bao giờ tự mở;
    path traversal trên tên file khách bị chặn thẳng `400`.
- **Đứt mạng gửi tiếp + kiểm tra file nguyên vẹn SHA-256 (`apps/server/src/resumable.ts`, `apps/web/src/upload-resume.ts`, `sha256.ts`, `packages/shared/src/sha256.ts`)**:
  - Upload theo đoạn nối tiếp (`/api/uploads/init`, `GET /api/uploads/:id`, `PUT /api/uploads/:id/chunk`,
    `POST /api/uploads/:id/complete`, `DELETE /api/uploads/:id`): lưu `.part` tạm tại `data/uploads/`, ngắt giữa đoạn
    tự cắt về mốc offset an toàn gần nhất để gửi tiếp chính xác; client tự đồng bộ vị trí và gửi tiếp khi rớt mạng hoặc sau reload.
  - Thuật toán `IncrementalSha256` (FIPS 180-4) thuần TypeScript 0 dependency, O(1) RAM — chạy được cả trên HTTP LAN nơi
    `crypto.subtle` bị khóa; giới hạn tự tính phía client **256 MB trên di động/Safari** và **512 MB trên máy tính**
    (server luôn tính SHA-256 theo luồng stream cho mọi kích thước file). Download nối tiếp (`download-resume.ts`) bổ sung
    kiểm chứng đối chiếu `X-AirBridge-SHA256` theo luồng.
  - Hiển thị trạng thái kiểm tra nguyên vẹn rõ ràng (`đang kiểm tra` / `đã kiểm tra file nguyên vẹn` / `file bị lỗi khi gửi`)
    trong API, hàng đợi, Hộp thư và lịch sử truyền. File sai mã kiểm tra trả `422` (không báo thành công giả), gắn nhãn rõ
    và giữ riêng an toàn tại `data/checksum-quarantine/`, tuyệt đối không tự xóa.
- **Tùy chọn Bảo mật LAN / HTTPS cục bộ (`apps/server/src/tls.ts`, `docs/lan-https-design.md`)**:
  - Giữ HTTP mặc định kèm ghi chú Wi-Fi nhà; thêm tùy chọn bật/tắt `httpsEnabled` (mặc định TẮT) trong **Cài đặt nâng cao** trên `/desktop`.
    Sinh bộ Local Root CA + chứng chỉ máy chủ ECDSA P-256 X.509v3 (hạn 365 ngày ≤ 398 ngày ATS, SAN IP/localhost) thuần `node:crypto`
    + ASN.1 DER (0 dependency, chạy cả Windows & Linux không cần OpenSSL CLI), mở cổng HTTPS đồng hành `8766` khi bật, cung cấp tải
    `airbridge-local-ca.crt` + hướng dẫn tin cậy từng bước tiếng Việt và cảnh báo giới hạn/rủi ro (chưa đo iPhone thật).
- **Windows tiện tay (`apps/desktop/src/windows-integration.ts`, `apps/desktop/src/main.ts`, `apps/desktop/build/installer.nsh`, `DesktopSendSection.tsx`)**:
  - Thêm API localhost `POST /api/desktop/send` và sự kiện WebSocket `send-to-device` gửi file từ PC sang iPhone đã ghép
    (chọn đích thiết bị khi có nhiều iPhone, thông báo nút **Tải ngay** trên PWA).
  - Electron bổ sung cửa sổ kéo-thả gọn (`?mode=drop`) từ Tray, hỗ trợ `--send-file`, và tùy chọn menu chuột phải Explorer
    **“Gửi sang iPhone (AirBridge)”** qua `HKCU` registry (không cần admin, guard `process.platform === "win32"`, Linux/dev no-op,
    gỡ cài đặt NSIS tự xóa khóa registry qua `customUnInstall`). *Chưa test trên Windows thật.*
- **Tài liệu thiết kế Khác mạng — kế hoạch 2.0 (`docs/remote-access-design.md`)**:
  - Dừng trung thực ở tài liệu thiết kế (nợ cho kế hoạch 2.0 cùng AirDrop thật AWDL, không gắn UI giả, không relay tự bịa):
    phân tích WebRTC/STUN/TURN/CGNAT, so sánh VPN cá nhân (WireGuard/Tailscale) vs tự host Signaling+TURN vs relay dự án,
    chi phí, riêng tư, rủi ro lạm dụng và tiêu chí nghiệm thu.
- **Test v1.3.0**: thêm 10 test Vitest (`apps/server/test/v130.test.ts`: vòng đời/băm SHA-256/hết hạn/thu hồi token khách,
  cách ly quyền 403 trên toàn bộ API chủ + WS, khu cách ly duyệt/từ chối xóa + file thực thi không tự mở, giới hạn dung lượng/số file/rate limit/path traversal thô,
  `IncrementalSha256` khớp `node:crypto`, ngắt giữa chunk + resume + `verified`, sai checksum 422 + cách ly không xóa + download checksum,
  sinh CA/Leaf X.509v3 + bắt tay HTTPS thật, PC→iPhone targeted WS, guard `win32`/HKCU/`--send-file`) và 9 mục smoke HTTP thật →
  tổng Vitest **86/86**, smoke **44/44**.

### Changed
- **Đơn giản hóa & chuẩn hóa UX toàn diện (1.2–1.3)**:
  - Tiếng Việt đời thường trên toàn bộ màn hình chính (bỏ thuật ngữ kỹ thuật như `checksum`, `SHA-256`, `token`, `allowlist`, `rate limit`, `Bearer` khỏi màn hình chính; chỉ để chi tiết kỹ thuật trong phần gấp gọn / **Cài đặt nâng cao**).
  - Gấp gọn các mục nâng cao (quy tắc phân loại Hộp thư chi tiết, giới hạn QR khách, HTTPS cục bộ, nhật ký điều khiển PC/Audit, Phím tắt iOS Shortcuts) vào **Cài đặt nâng cao** trên `/desktop`; mặc định an toàn dùng được ngay.
  - Tổ chức lại `/desktop` gọn gàng (hàng trên: Ghép đôi 3 bước + Thiết bị & nút bật/tắt Điều khiển PC rõ ràng; phía dưới: 4 tab `Hộp thư & Gửi file`, `QR khách`, `Chép & dán`, `Cài đặt`).
  - Tối ưu dùng một tay trên iPhone 390px: thanh điều hướng dưới cùng vừa tầm ngón cái (`min-h-[52px]`), mỗi màn hình một nút chính rõ nhất, điều khiển PC chia 3 chế độ (`Chuột`, `Gõ chữ`, `Slide/Loa`), đồng hồ đếm ngược QR khách nổi bật, xác nhận 2 bước chống bấm nhầm cho hành động nguy hiểm (khóa màn hình PC, tắt/thu hồi QR khách, từ chối/xóa file khách, mở thư mục file chương trình, ngắt ghép đôi).
  - Kiểm chứng bằng Chromium headless ở **390×844** và **1280×900**: 0px tràn ngang, 100% nút chạm ≥44px, chữ chính ≥14px, 0 thuật ngữ kỹ thuật ngoài phần gấp gọn.

---

## [1.2.0] — Chưa phát hành (Unreleased)

> **Trạng thái:** Đã hoàn thiện trong working tree (gộp cùng bản đích 1.3.0 trước khi phát hành);
> mọi kiểm thử tự động chạy trên Linux (**Vitest 76/76** tại mốc này, **smoke 35/35**), **Windows/iPhone thật chưa đo**.

### Added
- **Hộp thư PC thông minh (`apps/server/src/inbox.ts`, `SmartInboxSection.tsx`)**:
  - Tự phân loại file nhận vào 6 nhóm (`Ảnh`, `Video`, `Tài liệu`, `Âm thanh`, `File nén`, `Khác`)
    theo đuôi + MIME; tuỳ chọn tạo thư mục con theo loại và/hoặc theo ngày (`YYYY-MM-DD`) trong
    `Downloads/AirBridge` (mặc định tắt thư mục con để giữ nguyên đường dẫn phẳng cũ); chống path
    traversal và symlink ở mọi cấp đường dẫn (kể cả tên loại/ngày do server sinh).
  - Tùy chọn giữ hoặc bỏ file HEIC gốc sau khi chuyển JPG thành công (`heicKeepOriginal`, mặc định BẬT;
    lỗi chuyển đổi luôn giữ bản gốc), hiển thị trạng thái chuyển đổi trong Hộp thư.
  - Phát hiện trùng file bằng SHA-256 tính theo luồng stream trong lúc ghi (không nạp file lớn vào RAM),
    gắn nhãn "trùng với `<tên file>`", tuyệt đối không tự xóa hay ghi đè file người dùng.
  - Nhận diện file thực thi/script (`.exe`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.sh`, `.js`, `.vbs`,
    `.scr`, `.jar`…): gắn nhãn cảnh báo rõ, KHÔNG BAO GIỜ tự mở và chặn mở trực tiếp qua API (`403`),
    chỉ cho mở thư mục để người dùng tự kiểm tra.
  - Text/link nhận được hiển thị thành thẻ hành động trong Hộp thư: sao chép, mở link (chỉ `http`/`https`;
    `javascript:`/`file:`/`data:` bị từ chối hoặc gắn nhãn chặn), lưu đoạn chữ thành `.txt` vào thư mục
    `Văn bản` khi người dùng bấm. Tự mở link/file **mặc định TẮT**.
  - API Inbox (`/api/inbox`, `/api/inbox/text`, `/api/inbox/:id/save-text`, `/api/inbox/:id/open`,
    `/api/inbox/:id/open-folder`, `/api/inbox/:id/download`) yêu cầu thiết bị đã ghép (hoặc localhost PC),
    kiểm chứng đường dẫn trong thư mục AirBridge và kiểm tra khả năng nền tảng (`PlatformAdapter.openFile`).
  - Giao diện Hộp thư tiếng Việt mobile-first nền đen/Liquid Glass đồng nhất trên cả PWA và `/desktop`:
    lọc theo loại, tìm không dấu, badge trạng thái, khu cài đặt quy tắc, vùng chạm `>=44px`.
  - *Nợ kỹ thuật*: OCR ảnh chụp màn hình chưa làm (không giả lập OCR vì thiếu công cụ nhẹ offline/giấy phép rõ).
- **Điều khiển PC bằng iPhone (`apps/server/src/remote.ts`, `RemoteControlSection.tsx`, `platform.ts`)**:
  - Nâng cấp `POST /api/remote` với schema allowlist cứng trong `@airbridge/shared`: touchpad
    (`mouse-move`, `mouse-click`, `mouse-right-click`, `mouse-scroll`), bàn phím (`keyboard-text` ≤500 ký tự,
    `keyboard-key` allowlist gồm `Enter`, `Backspace`, `Tab`, `Escape`, `Space`, mũi tên, `Home`/`End`/`PageUp`/`PageDown`,
    `F1`–`F12`), trình chiếu (`present-prev`, `present-next`), âm lượng/media và khóa màn hình (`lock`).
  - Bảo mật cứng: tuyệt đối không nhận lệnh shell tuỳ ý, validate chặt giới hạn `dx`/`dy`/cuộn/độ dài chữ,
    chỉ thiết bị đã ghép (`401`) + công tắc `remoteEnabled` mặc định TẮT (`403`), rate limit riêng hai ngăn
    (touchpad 60/s mượt mà, lệnh rời rạc 20/2s chống flood → `429`), audit log tối thiểu (`GET /api/remote/audit`
    localhost-only + structured log ghi thời gian/thiết bị/loại action, tuyệt đối KHÔNG log nội dung chữ gõ/clipboard).
  - `WindowsAdapter` tái dùng cơ chế `execFile` + `user32.dll` args cố định/stdin UTF-8 (chưa đo Windows thật);
    `PosixAdapter` trên Linux/dev dùng chế độ mock/no-op có ghi loại lệnh để kiểm thử logic và UI.
  - Giao diện Điều khiển mobile-first (`RemoteControlSection.tsx`): vùng touchpad lớn + thanh cuộn dọc đặt
    `touch-action: none`, nút click trái/phải/cuộn, ô gửi chữ + phím đặc biệt + F1–F12, trình chiếu/media/khóa máy.
  - *Nợ kỹ thuật*: tắt/khởi động lại PC chưa bật để tránh rủi ro mất dữ liệu và chưa kiểm chứng Windows thật.
- **Test mới vòng này**: thêm 10 test Vitest (`apps/server/test/v105.test.ts`: đủ 6 loại file, thư mục con theo loại/ngày,
  HEIC giữ/bỏ gốc, trùng SHA-256 không xóa file, link `http`/`https` vs `javascript:`/`file:`, lưu `.txt` vào `Văn bản`,
  path traversal + symlink thư mục phân loại, file thực thi cảnh báo + chặn mở trực tiếp, remote allowlist/auth/validate/rate-limit/audit
  không lộ chữ gõ, Linux mock adapter) và 5 mục smoke HTTP thật (`scripts/smoke-test.mjs`) → tổng Vitest **76/76**, smoke **35/35**.
- **Truyền file nâng cao trên PWA**: hiển thị tốc độ truyền (`MB/s` theo cửa sổ trượt)
  và thời gian còn lại ước tính (ETA) khi upload và download; hàng đợi nhiều file
  tuần tự rõ trạng thái từng file (`Đang chờ`, `Đang gửi`, `Hoàn tất`, `Đã hủy`,
  `Lỗi`) kèm tóm tắt hàng đợi, nút **Hủy** từng file / **Hủy tất cả** / **Gửi lại**
  và nút **Trực tiếp** dự phòng cho file rất lớn (>250 MB trên Safari iOS).
- **Hủy upload phía server & dọn file dở**: phát hiện hủy kết nối/multipart cắt cụt,
  hủy `pipeline` qua `AbortSignal`, đóng handle trước khi xóa file dở trên đĩa, ẩn
  file đang upload dở khỏi `GET /api/files` và không phát sự kiện WebSocket `upload`.
- **Clipboard nâng cao**: nút **Dán nhanh** trên cả PWA và trang `/desktop` (giữ nguyên
  hướng dẫn trung thực về giới hạn Safari HTTP LAN), toast thông báo kèm tên thiết bị
  + nội dung xem trước + nút **Copy** nhanh khi nhận từ máy kia, và tìm kiếm lịch sử
  clipboard tiếng Việt không phân biệt hoa/thường/dấu (cả trên UI và `GET /api/clipboard?q=`).
- **Độ ổn định WebSocket & log lỗi có cấu trúc**: WebSocket phía PWA và `/desktop`
  tự kết nối lại với exponential backoff + jitter (1s → 30s), tự nối lại khi có mạng
  hoặc mở lại tab, hiển thị rõ trạng thái kết nối + đếm ngược + nút **Nối lại ngay**;
  server ghi log lỗi JSON có cấu trúc tối thiểu (`apps/server/src/logger.ts`) với
  redaction chặt (không bao giờ log token, PIN, header Authorization hay query `?token=`/`?pair=`).
- **Tài liệu demo**: thêm [`docs/DEMO.md`](docs/DEMO.md) gồm kịch bản quay video demo
  2 phút và checklist kiểm thử Windows/iPhone/`.exe` thật còn nợ.
- **Xem trước file trong PWA**: bấm vào ảnh bitmap (`.jpg`/`.jpeg`/`.png`/`.gif`/`.webp`/`.bmp`/`.avif`/`.ico`)
  trong danh sách *File trên PC* mở lightbox (`FilePreviewModal`), hoặc bấm file văn bản
  (`.txt`/`.md`/`.json`/`.log`) xem trước tối đa 64 KB (có định dạng JSON tuỳ chọn và nút Copy).
  Tải dữ liệu qua endpoint `/api/files/:filename` hiện có bằng header `Authorization: Bearer`
  (không đưa token vào URL/log) + `Range` + `X-Content-Type-Options: nosniff`; đóng bằng nút Đóng,
  phím `Esc` hoặc chạm nền tối; file khác (kể cả `.svg`/`.heic`/video/zip) giữ nút tải.
- **Lịch sử truyền gần đây (`localStorage`)**: component dùng chung `TransferHistorySection`
  hiển thị lịch sử gần đây trên PWA và `/desktop`, giới hạn 100 mục, kèm nút **Xóa lịch sử**;
  chỉ lưu metadata (`fileName`, hướng gửi/nhận, kích thước, thời gian, trạng thái xong/hủy/lỗi),
  tuyệt đối không lưu nội dung file hay clipboard.
- **UX ghép đôi rõ hơn cho người mới**: hiển thị quy trình 3 bước ngắn tiếng Việt và nhãn trạng
  thái ghép đôi trực tiếp trên cả `/desktop` và PWA; đồng hồ + thanh đếm ngược thời gian PIN còn
  hiệu lực (`POST /api/pairing/create` trả thêm `ttlMs`), hết hạn làm mờ QR kèm hướng dẫn và nút
  **Tạo mã PIN mới**, ghép đôi xong tự hủy PIN cũ trên UI; hỗ trợ bấm phóng to mã QR thành lightbox.
- **Phím tắt desktop**: `/` (không cướp phím khi đang gõ trong ô nhập) hoặc `Ctrl+K` (`Cmd+K`)
  focus ô tìm lịch sử clipboard, `Esc` đóng lightbox/modal; hiển thị rõ ghi chú phím tắt trong
  giao diện (tooltip, nhãn `<kbd>` và thanh ghi chú).
- **Độ ổn định truyền file lớn & tải nối lại**:
  - Server bỏ trần `requestTimeout` 5 phút của Node (`requestTimeout: 0`, vẫn giữ `headersTimeout: 60s`),
    thêm watchdog không hoạt động `uploadIdleTimeoutMs` (60s) để phát hiện kết nối nửa mở và dọn sạch file
    dở (ghi log `upload.timeout` không lộ token), bổ sung hook `preClose` + xử lý `SIGINT`/`SIGTERM` để hủy
    upload dở và dọn sạch file khi dừng server, xả luồng part rỗng tránh treo busboy, cố định thư mục nhận
    trong suốt phiên upload.
  - Endpoint `GET`/`HEAD /api/files/:filename` bổ sung `ETag`, `Last-Modified`, `Cache-Control: private, no-cache`,
    kiểm tra mạnh `If-Range` theo RFC 9110, đóng `fs.ReadStream` ngay khi client hủy tải giữa chừng và chặn chặt
    tên file traversal (`../file` trả 400).
  - Client `download-resume.ts` tự phát hiện đứt luồng hoặc kết thúc sớm thiếu byte để nối tiếp tự động qua
    `Range` + `If-Range` (dùng header `Authorization: Bearer`, không đưa token vào URL) với exponential backoff,
    tự reset tải sạch từ byte 0 nếu file trên PC thay đổi, và giải phóng bộ nhớ đệm ngay khi hủy/lỗi.
- **UX kết nối, lỗi tiếng Việt & khôi phục sau reload**:
  - Chuẩn hóa toàn bộ lỗi mạng và mã HTTP sang tiếng Việt dễ hiểu (`errors.ts`, không còn hiện lỗi trình duyệt
    tiếng Anh kiểu `Failed to fetch` / `Load failed`).
  - Khôi phục phiên sau reload (`session.ts`): nếu server đang tạm khởi động lại/mất mạng lúc tải lại trang PWA
    mà vẫn có token, giữ nguyên phiên đã ghép đôi (cùng tên máy chủ & tab đang mở) để WebSocket tự nối lại thay
    vì đá nhầm về màn hình ghép đôi; chỉ đăng xuất khi server xác nhận `401` hoặc `paired: false`.
  - Hàng đợi upload tự tạm dừng các file đang chờ khi mất mạng (tránh lỗi dây chuyền), thêm nút **Gửi lại lỗi**,
    cảnh báo `beforeunload` khi đang truyền file, hiển thị trạng thái đang gửi cho Instant Camera, và bỏ toast
    ghép đôi lặp mỗi khi reload/reconnect.
  - Trang `/desktop` thêm banner kết nối lại đồng nhất, cập nhật cài đặt/thu hồi theo thời gian thực qua WS,
    hiển thị trạng thái `Đang nối` / `Ngoại tuyến` theo thời gian thực cho từng thiết bị (qua sự kiện WS `presence`
    và ping/pong heartbeat phía server), không ghi đè ô nhập thư mục nhận khi người dùng đang gõ.
- **Test mới**: thêm 10 test Vitest (`apps/server/test/v102.test.ts`), 8 test Vitest (`apps/server/test/v103.test.ts`),
  11 test Vitest (`apps/server/test/v104.test.ts`: streaming 64 MB loopback + kiểm chứng SHA-256 & giới hạn JS heap,
  watchdog `uploadIdleTimeoutMs`, `app.close` dọn file dở, hủy upload nhiều file dọn sạch cả 2 file, part rỗng không
  treo, `HEAD`/`ETag`/`If-Range`/ngắt tải giữa chừng/chặn `../file`, `downloadResumable` nối tiếp + đổi file + abort
  + không thử lại 401, WS `presence`/`revoke`, khôi phục phiên/tab sau reload, chuẩn hóa lỗi tiếng Việt) và 3 mục
  smoke HTTP thật (`scripts/smoke-test.mjs`, gồm `HEAD + ETag` và `Range 206 + If-Range`) → tổng Vitest 66/66,
  smoke 30/30.

### Fixed
- Đóng ngay kết nối HTTP keep-alive rỗi khi dừng server (`forceCloseConnections: "idle"`), tránh treo khi thoát app hoặc chạy test.
- Cấu hình ESLint bổ sung `globals.browser` cho `docs/**/*.js` để `pnpm lint` sạch toàn repo.
- Trang `/desktop` gửi clipboard không còn tự nhận lại sự kiện WebSocket `clipboard`
  của chính mình (tránh hiện toast nhầm như nhận từ iPhone).
- Hiển thị rõ cảnh báo lỗi chuyển đổi HEIC (`conversionError`) ngay trên thẻ file
  trong hàng đợi upload của PWA.
- Electron Tray (`apps/desktop/src/main.ts`) dùng backoff tăng dần khi thử kiểm tra
  trạng thái server lúc mới khởi động.
- Service Worker (`apps/web/public/sw.js`) chỉ fallback về `/` với yêu cầu điều hướng
  (`mode === 'navigate'`) thay vì trả HTML cho asset JS/CSS bị thiếu khi ngoại tuyến.

## [1.0.1] — 2026-12-22

Rà soát toàn diện đối chiếu tài liệu với code + kiểm tra bảo mật; mọi mục dưới
đây đo trên Linux, Windows/iPhone/.exe thật vẫn **chưa đo**.

### Fixed
- Đóng gói `.exe`: server trong `extraResources` chuyển sang bản standalone tạo
  bằng `pnpm --filter @airbridge/server deploy --prod --legacy deploy-server`
  (kiểm chứng độc lập: copy thẳng `apps/server/node_modules` dạng symlink pnpm
  làm server đóng gói lỗi `ERR_MODULE_NOT_FOUND @airbridge/shared`; bản deploy
  chạy standalone trả `/api/health` + `/desktop` 200 trên Linux. `.exe` trên
  Windows thật vẫn **chưa đo**).
- **Symlink thoát thư mục nhận**: symlink trong thư mục nhận trước đây tải
  được file ở ngoài thư mục, và upload trùng tên symlink gãy ghi xuyên ra
  ngoài. Nay upload giữ chỗ file đích độc quyền (`wx`), symlink không được
  liệt kê/tải xuống, upload song song cùng tên không ghi đè nhau, lỗi giữa
  chừng xóa file dở.
- **CSRF/DNS rebinding**: trang web lạ gọi vào `localhost:8765` (Origin khác,
  hoặc tên miền lạ trỏ về 127.0.0.1) trước đây đọc được cài đặt/tạo được PIN
  nhờ quyền localhost. Nay bị chặn 403; Shortcuts (không gửi Origin) không
  bị ảnh hưởng.
- Tên file quá dài trước đây trả 500 kèm đường dẫn tuyệt đối của máy chủ;
  nay làm sạch tên (tên dành riêng Windows `CON`/`NUL`…, chấm cuối, giới hạn
  200 byte) và lỗi 500 không lộ thông tin nội bộ.
- Dữ liệu state hỏng (`clipboard.json` sai hình dạng, thiết bị thiếu
  `tokenHash`, `downloadDir` tương đối trong settings) trước đây làm sập
  server/500; nay lọc bỏ khi khởi động. Ghi JSON atomic thêm fsync, xếp hàng
  theo file, quyền 0600 trên POSIX.
- Range sai định dạng/nhiều đoạn trả toàn bộ file thay vì 416; 416 kèm
  `Content-Range: bytes */<size>`. Thư mục nhận là gốc `/` tải file được.
- Open-URL chặn thêm link chứa mật khẩu và ký tự điều khiển; sự kiện mở link
  dự phòng chỉ gửi tới trang desktop, không phát cho thiết bị khác.
- PIN sai định dạng tính là lần thử sai; token qua query chỉ còn dùng cho
  WebSocket + tải file.
- Clipboard Windows chuyển từ `clip.exe` sang PowerShell
  `Get-Clipboard`/`Set-Clipboard` ép UTF-8 (tránh hỏng dấu tiếng Việt theo
  codepage; **chưa đo Windows thật**).
- UI: bỏ tên thiết bị mặc định hardcode, lỗi chuyển HEIC hiện rõ trong thông
  báo, popup mở link bị chặn thì báo thay vì nói đã mở, trang desktop hiện
  địa chỉ LAN cho Shortcuts Setup, service worker không cache URL chứa
  `?pair=`/`?token=`, manifest/apple-touch-icon thêm PNG 256.
- `pnpm test` tự build shared+server+web trước (clone mới chạy thẳng được);
  CI chạy typecheck → lint → test → build trên ubuntu+windows, quyền tối
  thiểu + timeout; release kiểm tra tag khớp `version` trong package.json.
  GitHub Actions thật **chưa đo** (chưa push).

### Added
- Thiết bị tự huỷ ghép đôi: `POST /api/pairing/unpair` + nút trong PWA
  (token mất hiệu lực ngay).
- `lanUrl` trong `/api/status` + `/api/settings`; chọn IP LAN ưu tiên
  192.168/10/172.16-31 khi máy nhiều card mạng.
- 14 test hồi quy mới (`apps/server/test/v101.test.ts`): tổng Vitest 37/37,
  smoke HTTP thật 27/27 (Linux).

## [1.0.0] — 2026-12-21

### Added
- `apps/desktop`: Electron System Tray cho Windows (mở UI desktop, mở thư mục nhận,
  trạng thái, thoát), tự khởi động server; không crash khi headless/CI.
- electron-builder: NSIS installer + Portable `.exe` (**chưa kiểm chứng trên Windows
  thật**, CI `windows-latest` build khi gắn tag `v*`).
- `.github/workflows/ci.yml` (ubuntu + windows: frozen install, typecheck, lint,
  build, test) và `release.yml` (tag `v*` → build `.exe` → artifact + GitHub Release).
- README.md (English) + README.vi.md, CONTRIBUTING.md, SECURITY.md, NOTICE.md.

### Changed
- Chốt **Electron** cho app desktop (thay Tauri nhắc trong VERDICT v0.1).
- Version toàn bộ gói lên 1.0.0.

## [0.3.0] — 2026-12-21

### Added
- HEIC/HEIF → JPG tự động khi upload (heic-convert ISC, libheif-js LGPL-3.0 — xem
  NOTICE.md), giữ file gốc, lỗi chuyển đổi giữ gốc + `conversionError`, công tắc Cài đặt.
- Instant Camera-to-PC: UI chụp gửi thẳng, `POST /api/camera`, `POST /api/shortcuts/camera`.
- Remote mini âm lượng/media/khóa máy (`POST /api/remote`), công tắc quyền trong
  Cài đặt **mặc định TẮT**, API trả 403 khi tắt.
- Trang Cài đặt trên desktop: HEIC, remote, thư mục nhận (hiển thị/đổi an toàn),
  trạng thái; `data/settings.json` ghi atomic; sửa cài đặt chỉ localhost.
- `scripts/allow-firewall.ps1` mở TCP 8765 profile Private (**chưa đo Windows**).
- Tab Điều khiển trên mobile; test Vitest+Supertest lên 23, smoke 27/27.

## [0.2.0] — 2026-12-21

### Added
- `PlatformAdapter` (clipboard đọc/ghi, media/volume/lock, mở URL, mở thư mục,
  mDNS stub `unsupported` rõ ràng). Windows dùng `execFile` args cố định
  (`clip.exe`/`Get-Clipboard`, `rundll32` lock, PowerShell `keybd_event`);
  Linux/CI fallback không crash.
- Clipboard hai chiều + lịch sử 50 + dedup/echo, lưu atomic `data/clipboard.json`,
  poll clipboard hệ thống Windows, `POST /api/clipboard/pull`.
- API Shortcuts JSON gọn (Bearer): `POST /api/shortcuts/upload`,
  `GET/POST /api/shortcuts/clipboard`, `POST /api/shortcuts/open-url`.
- Tab Clipboard UI cập nhật + mục iOS Shortcuts Setup (mobile + desktop),
  `shortcuts/README.md` từng bước Share Sheet/Back Tap tiếng Việt.
- Test Vitest + Supertest (15 test) + smoke tự spawn server 23/23.
- Server tách `createApp()` để test; revoke đóng WebSocket mã 4401.

## [0.1.0] — 2026-12-21

### Added
- Core Transfer: Fastify + WebSocket + multipart + static cổng 8765,
  PWA mobile `/` + desktop `/desktop` + manifest.
- Ghép đôi PIN 6 số 60 giây một lần + QR, token `randomBytes(32)` lưu băm SHA-256,
  tạo PIN/thu hồi chỉ localhost.
- Upload stream chống trùng tên/traversal, download Range, hộp văn bản lịch sử 50,
  open-link qua WebSocket desktop. Smoke HTTP thật 17/17 (Linux).
