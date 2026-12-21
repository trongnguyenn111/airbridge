# AirBridge — Hướng dẫn tạo iOS Shortcuts (Phím tắt)

Tài liệu này hướng dẫn tạo 3 phím tắt trên iPhone (không cần jailbreak) để dùng với server AirBridge chạy trên Windows trong cùng mạng LAN:

- **(a) AirBridge Gửi lên PC** — gửi ảnh/file từ Share Sheet (bảng chia sẻ) lên PC.
- **(b) AirBridge Clipboard lên PC** — chạm mặt lưng (Back Tap) để gửi clipboard của iPhone lên PC.
- **(c) AirBridge Clipboard về iPhone** — lấy clipboard của PC về clipboard của iPhone.

> Tên action trong app Phím tắt có thể khác nhau đôi chút tùy phiên bản iOS và ngôn ngữ máy. Tài liệu ghi cả **tiếng Việt + tiếng Anh**; nếu tìm không thấy tên tiếng Việt, hãy tìm theo tên tiếng Anh trong ngoặc.

---

## 0. Chuẩn bị

### 0.1. Thông tin cần có trước

| Thứ cần | Ví dụ trong tài liệu | Ghi chú |
|---|---|---|
| Địa chỉ server | `http://192.168.1.10:8765` | `192.168.1.10` chỉ là **ví dụ** — thay bằng IP LAN thật của PC Windows. |
| Device Token | `TOKEN_CỦA_BẠN` | Lấy ở bước ghép đôi mục 0.3. Không chia sẻ token cho ai. |
| Cùng một Wi‑Fi | — | iPhone và PC phải ở cùng mạng LAN. Mạng khách (guest Wi‑Fi) thường chặn thiết bị nhìn thấy nhau. |

Cách xem IP của PC: trên Windows mở Terminal/PowerShell, chạy `ipconfig`, lấy dòng **IPv4 Address** của card Wi‑Fi/Ethernet đang dùng (thường dạng `192.168.x.x`).

**IP có thể đổi** khi router cấp lại địa chỉ (DHCP). Nếu phím tắt bỗng không kết nối được, kiểm tra lại IP của PC trước tiên. Cách bền hơn: đặt **DHCP reservation** (giữ IP cố định theo địa chỉ MAC của PC) trong router, nếu router hỗ trợ.

### 0.2. API dùng trong tài liệu này

| Việc | Method + đường dẫn | Header | Body |
|---|---|---|---|
| Ghép đôi | `POST /api/pairing/verify` | `Content-Type: application/json` | JSON `{ "pin": "123456", "deviceName": "iPhone" }` |
| Gửi file | `POST /api/upload` | `Authorization: Bearer TOKEN_CỦA_BẠN` | `multipart/form-data`, field tên **`file`** |
| Gửi clipboard lên PC | `POST /api/clipboard` | `Authorization: Bearer TOKEN_CỦA_BẠN`, `Content-Type: application/json` | JSON `{ "text": "..." }` |
| Lấy clipboard từ PC | `GET /api/clipboard` | `Authorization: Bearer TOKEN_CỦA_BẠN` | — |
| Mở link trên PC (mở rộng, mục 5) | `POST /api/open-link` | `Authorization: Bearer TOKEN_CỦA_BẠN`, `Content-Type: application/json` | JSON `{ "url": "https://..." }` |

### 0.3. Ghép đôi để lấy Device Token (làm một lần)

PIN ghép đôi gồm 6 số và chỉ sống **60 giây**, nên hãy dựng sẵn phím tắt tạm dưới đây **trước**, rồi mới lấy PIN trên PC và nhập vào ở bước cuối.

1. Mở app **Phím tắt (Shortcuts)** → dấu **+** → đặt tên `AirBridge Ghép đôi (tạm)`.
2. Thêm action **Văn bản (Text)**, nhập PIN sẽ lấy ở bước 5 — tạm để trống, lát nữa quay lại điền.
3. Thêm action **Lấy nội dung của URL (Get Contents of URL)**:
   - URL: `http://192.168.1.10:8765/api/pairing/verify` (thay IP thật).
   - Bấm **Hiển thị thêm (Show More)**:
     - **Phương thức (Method):** `POST`
     - **Tiêu đề (Headers):** thêm `Content-Type` = `application/json`
     - **Nội dung yêu cầu (Request Body):** chọn **JSON**, thêm 2 trường:
       - `pin` — kiểu **Văn bản (Text)** — giá trị là biến từ action Văn bản ở bước 2 (chạm vào ô giá trị rồi chọn biến đó).
       - `deviceName` — kiểu **Văn bản (Text)** — giá trị `iPhone` (hoặc tên bạn muốn PC hiển thị).
4. Thêm action **Hiển thị kết quả (Show Result)** để xem phản hồi của server.
5. Trên PC, mở giao diện AirBridge để lấy **PIN 6 số**. Quay lại phím tắt, điền PIN vào action Văn bản ở bước 2 rồi bấm **▶ Chạy** ngay (PIN hết hạn sau 60 giây).
6. Server trả về **Device Token**. Sao chép token đó và lưu vào nơi an toàn của riêng bạn (ví dụ trình quản lý mật khẩu). Tên trường chứa token trong JSON phản hồi phụ thuộc vào bản server đang chạy — cứ lấy đúng chuỗi token mà giao diện/phản hồi hiển thị.
7. **Xóa phím tắt ghép đôi tạm này** (hoặc ít nhất xóa PIN trong đó) sau khi đã có token. PIN đã dùng/hết hạn thì không dùng lại được, nhưng không có lý do gì để giữ lại.

Payload mẫu của bước ghép đôi:

```json
{
  "pin": "123456",
  "deviceName": "iPhone"
}
```

### 0.4. Lưu token trong phím tắt — đọc kỹ phần này

App Phím tắt **không có kho bí mật (secret vault)** riêng. Cách thực tế nhất hiện nay là đặt token trong một action **Văn bản (Text)** ở đầu mỗi phím tắt, rồi gán vào biến. Cần hiểu rõ đánh đổi:

- Token nằm dạng **chữ thường (plaintext)** trong phím tắt. Ai cầm được iPhone đã mở khóa và mở phím tắt lên sửa đều đọc được token.
- **Đừng chia sẻ file/link phím tắt** đã chứa token cho người khác (kể cả gửi qua iCloud link). Muốn chia sẻ mẫu phím tắt thì xóa token trước.
- Nếu bật đồng bộ iCloud cho Phím tắt, phím tắt (kèm token) đồng bộ theo tài khoản Apple của bạn — tiện khi đổi máy, nhưng nghĩa là token cũng nằm trong tài khoản đó.
- Nếu token bị lộ: ghép đôi lại để lấy token mới. Việc **thu hồi (revoke) token cũ** cần server hỗ trợ; nếu bản server hiện tại chưa có chức năng thu hồi theo thiết bị thì token cũ có thể vẫn dùng được — đây là điểm cần bổ sung phía server (xem `FEASIBILITY.md`).

Mẫu 2 action đầu dùng chung cho cả 3 phím tắt:

1. **Văn bản (Text)**: `http://192.168.1.10:8765` → **Đặt biến (Set Variable)** tên `BaseURL`.
2. **Văn bản (Text)**: `TOKEN_CỦA_BẠN` → **Đặt biến (Set Variable)** tên `Token`.

Khi cần header xác thực, giá trị là: `Bearer ` + biến `Token` (chạm vào ô giá trị, gõ `Bearer ` rồi chèn biến `Token` ngay sau dấu cách).

> Cách nâng cao (tùy chọn): tạo một phím tắt riêng tên `AirBridge Cấu hình` chỉ chứa BaseURL + Token và trả về một Từ điển (Dictionary); 3 phím tắt còn lại dùng action **Chạy phím tắt (Run Shortcut)** để lấy cấu hình. Ưu điểm: đổi IP/token chỉ sửa một chỗ. Nhược điểm: dựng phức tạp hơn và token vẫn là plaintext như trên. Người mới nên dùng cách đơn giản (lặp 2 action đầu ở mỗi phím tắt) trước.

### 0.5. Quyền Mạng cục bộ (Local Network) và chuyện HTTP

- **Lần đầu** phím tắt gọi tới địa chỉ LAN, iOS sẽ hỏi quyền truy cập **Mạng cục bộ (Local Network)** cho app Phím tắt. Hãy bấm **Cho phép (Allow)**. Nếu lỡ bấm không cho phép: vào **Cài đặt (Settings) → Quyền riêng tư & Bảo mật (Privacy & Security) → Mạng cục bộ (Local Network)** → bật cho **Phím tắt (Shortcuts)**.
- **HTTP trong LAN qua Shortcuts:** action **Lấy nội dung của URL (Get Contents of URL)** gọi được địa chỉ `http://<IP-LAN>:8765` — đây là cách các phím tắt điều khiển thiết bị trong nhà vẫn dùng. Nói đúng sự thật: iOS có cơ chế App Transport Security (ATS) siết kết nối HTTP không mã hóa trong app, nhưng với địa chỉ IP trong mạng cục bộ và quyền Mạng cục bộ đã được cấp, Shortcuts gọi HTTP LAN được. Đổi lại, **dữ liệu (kể cả token) đi qua Wi‑Fi ở dạng không mã hóa** — chỉ dùng trên Wi‑Fi nhà/tin cậy, không dùng trên Wi‑Fi công cộng (chi tiết rủi ro ở `FEASIBILITY.md`).
- **Giới hạn của PWA qua HTTP:** trang web AirBridge mở bằng `http://<IP-PC>:8765` **không phải "secure context"** (chỉ HTTPS hoặc `localhost` mới được coi là an toàn). Hệ quả thật:
  - **Service worker không đăng ký được** → không có cache offline đầy đủ, không hoạt động kiểu app offline thật.
  - **Add to Home Screen** vẫn tạo được biểu tượng mở trang, nhưng bản chất là lối tắt mở trang web, không phải app cài đặt đầy đủ tính năng PWA.
  - Một số API trình duyệt (ví dụ Clipboard API trên web, thông báo đẩy) bị khóa trong ngữ cảnh không an toàn — vì vậy phần clipboard nên đi qua Shortcuts như tài liệu này, còn PWA chủ yếu để xem trạng thái/tải file thủ công.
  - Muốn PWA đầy đủ phải có HTTPS (chứng chỉ thật hoặc CA cục bộ cài lên iPhone) — việc này nằm ở lộ trình sau, chưa có trong bản hiện tại.

---

## 1. Phím tắt (a): Gửi ảnh/file từ Share Sheet lên PC

**Mục đích:** đang xem ảnh trong Ảnh (Photos) hoặc file trong Tệp (Files) → Chia sẻ → chọn phím tắt → file được tải lên PC.

### 1.1. Tạo phím tắt

1. App **Phím tắt** → **+** → đặt tên `AirBridge Gửi lên PC`.
2. Bật hiển thị trong bảng chia sẻ: chạm biểu tượng **ⓘ / cài đặt của phím tắt** (vị trí tùy phiên bản iOS) → bật **Hiển thị trong Bảng chia sẻ (Show in Share Sheet)**.
3. Ở mục **Loại đầu vào bảng chia sẻ (Share Sheet Types)** (nếu iOS của bạn có mục này), chọn các loại bạn muốn gửi, ví dụ **Hình ảnh (Images)**, **Tệp (Files)**, **PDF**, **Phương tiện (Media)**. Chọn càng rộng thì phím tắt càng xuất hiện ở nhiều nơi; chỉ chọn loại thật sự cần gửi file.
4. Thêm các action theo thứ tự:

| # | Action (Việt / Anh) | Cấu hình |
|---|---|---|
| 1 | **Văn bản (Text)** | `http://192.168.1.10:8765` (thay IP thật) |
| 2 | **Đặt biến (Set Variable)** | Tên biến: `BaseURL` |
| 3 | **Văn bản (Text)** | `TOKEN_CỦA_BẠN` |
| 4 | **Đặt biến (Set Variable)** | Tên biến: `Token` |
| 5 | **Lặp lại với từng mục (Repeat with Each)** | Lặp qua **Đầu vào phím tắt (Shortcut Input)** |
| 6 | **Lấy nội dung của URL (Get Contents of URL)** — đặt **bên trong** vòng lặp | Xem cấu hình chi tiết ở mục 1.2 |
| 7 | **Kết thúc lặp (End Repeat)** | (tự có khi thêm vòng lặp) |
| 8 | **Hiển thị thông báo (Show Notification)** | Nội dung: `Đã gửi xong lên PC` |

### 1.2. Cấu hình action Lấy nội dung của URL (bước 6)

- **URL:** chèn biến `BaseURL` rồi gõ tiếp `/api/upload` → thành `http://192.168.1.10:8765/api/upload`.
- Bấm **Hiển thị thêm (Show More)**:
  - **Phương thức (Method):** `POST`
  - **Tiêu đề (Headers):** thêm một dòng:
    - Khóa: `Authorization` — Giá trị: `Bearer ` + biến `Token`
  - **Nội dung yêu cầu (Request Body):** chọn **Biểu mẫu (Form)** → **Thêm trường mới (Add new field)**:
    - Tên trường: `file` (đúng từng chữ, chữ thường)
    - Kiểu trường: **Tệp (File)** — không phải Văn bản
    - Giá trị: biến **Mục lặp lại (Repeat Item)**

> Vì sao phải lặp từng file: API `/api/upload` nhận **một field `file`** cho mỗi yêu cầu. Chọn nhiều ảnh cùng lúc thì phím tắt gửi lần lượt từng file một.

Payload tương đương (để đối chiếu khi gỡ lỗi — Shortcuts tự tạo boundary, bạn không phải gõ tay):

```http
POST /api/upload HTTP/1.1
Host: 192.168.1.10:8765
Authorization: Bearer TOKEN_CỦA_BẠN
Content-Type: multipart/form-data; boundary=----WebKitFormBoundary...

------WebKitFormBoundary...
Content-Disposition: form-data; name="file"; filename="IMG_0001.HEIC"
Content-Type: image/heic

<binary của file>
------WebKitFormBoundary...--
```

### 1.3. Cách dùng và lưu ý

1. Mở **Ảnh** → chọn một hoặc nhiều ảnh → **Chia sẻ** → cuộn xuống chọn **AirBridge Gửi lên PC**.
2. Lần đầu iOS hỏi quyền Mạng cục bộ → **Cho phép**.
3. Chờ thông báo "Đã gửi xong lên PC", rồi kiểm tra thư mục nhận file trên PC.

Lưu ý thật:

- **Đừng chỉ tin thông báo.** Thông báo ở bước 8 chạy sau khi vòng lặp kết thúc; nếu server trả lỗi (sai token, hết dung lượng…) mà Shortcuts không coi đó là lỗi dừng chương trình, thông báo vẫn có thể hiện. Cách chắc chắn: nhìn file đã xuất hiện trên PC. Muốn chặt hơn, có thể thêm **Hiển thị kết quả (Show Result)** sau action gọi URL trong vòng lặp để xem phản hồi server trong lúc thử nghiệm, rồi bỏ đi khi đã ổn định.
- **Ảnh HEIC:** iPhone chụp HEIC thì file gửi lên là HEIC; Windows có thể cần codec HEIF mới mở được. AirBridge theo đặc tả hiện tại không hứa chuyển đổi định dạng — nếu cần JPG, hãy chọn tùy chọn tương thích khi chia sẻ (nếu app nguồn có) hoặc đổi định dạng chụp trong Cài đặt Camera.
- **Live Photo / video dài / file rất lớn:** gửi được hay không, nhanh hay chậm phụ thuộc Wi‑Fi, giới hạn kích thước phía server và thời gian chờ của Shortcuts. Tài liệu này **chưa đo** các giới hạn đó — hãy thử với file thật của bạn và ghi lại kết quả trước khi tin dùng cho file quan trọng.
- Nếu đầu vào là **link/chữ** chứ không phải file, phím tắt này không phù hợp — dùng phím tắt mở link ở mục 5.

---

## 2. Phím tắt (b): Back Tap gửi clipboard iPhone lên PC

**Mục đích:** copy một đoạn chữ trên iPhone → chạm 2 (hoặc 3) lần vào mặt lưng → đoạn chữ đó xuất hiện trong clipboard của PC (qua server).

> Giới hạn nền tảng, nói thẳng: iOS **không cho** app/phím tắt tự theo dõi clipboard chạy nền. Mỗi lần muốn gửi đều phải kích hoạt phím tắt thủ công (Back Tap chỉ là cách kích hoạt nhanh hơn). Clipboard chứa **chữ** mới gửi được qua API này; ảnh/file trong clipboard không nằm trong đặc tả hiện tại.

### 2.1. Tạo phím tắt

1. App **Phím tắt** → **+** → đặt tên `AirBridge Clipboard lên PC`. **Không** cần bật Show in Share Sheet.
2. Thêm các action:

| # | Action (Việt / Anh) | Cấu hình |
|---|---|---|
| 1 | **Văn bản (Text)** | `http://192.168.1.10:8765` → **Đặt biến** `BaseURL` |
| 2 | **Văn bản (Text)** | `TOKEN_CỦA_BẠN` → **Đặt biến** `Token` |
| 3 | **Lấy Clipboard (Get Clipboard)** | Không cấu hình thêm |
| 4 | **Nếu (If)** | Điều kiện: biến Clipboard **có bất kỳ giá trị nào (has any value)** |
| 5 | **Lấy nội dung của URL (Get Contents of URL)** — trong nhánh Nếu | Xem mục 2.2 |
| 6 | **Hiển thị thông báo (Show Notification)** — trong nhánh Nếu | `Đã gửi clipboard lên PC` |
| 7 | **Ngược lại (Otherwise)** | |
| 8 | **Hiển thị thông báo (Show Notification)** — trong nhánh Ngược lại | `Clipboard đang trống` |
| 9 | **Kết thúc Nếu (End If)** | (tự có) |

### 2.2. Cấu hình action Lấy nội dung của URL (bước 5)

- **URL:** biến `BaseURL` + `/api/clipboard`
- **Hiển thị thêm (Show More)**:
  - **Phương thức (Method):** `POST`
  - **Tiêu đề (Headers):**
    - `Authorization` = `Bearer ` + biến `Token`
    - `Content-Type` = `application/json`
  - **Nội dung yêu cầu (Request Body):** chọn **JSON** → thêm trường:
    - `text` — kiểu **Văn bản (Text)** — giá trị: biến **Clipboard** (kết quả của action Lấy Clipboard)

Payload mẫu:

```http
POST /api/clipboard HTTP/1.1
Host: 192.168.1.10:8765
Authorization: Bearer TOKEN_CỦA_BẠN
Content-Type: application/json

{ "text": "Nội dung bạn vừa copy trên iPhone" }
```

### 2.3. Gán Back Tap

1. **Cài đặt (Settings) → Trợ năng (Accessibility) → Cảm ứng (Touch) → Chạm vào mặt lưng (Back Tap)**.
2. Chọn **Chạm hai lần (Double Tap)** hoặc **Chạm ba lần (Triple Tap)** → cuộn xuống mục Phím tắt → chọn **AirBridge Clipboard lên PC**.
3. Thử: copy một đoạn chữ bất kỳ → chạm mặt lưng đúng số lần đã gán → dán thử trên PC (Ctrl+V).

Lưu ý thật:

- Back Tap chỉ có **hai** khe (chạm hai lần / chạm ba lần) cho toàn máy — gán cho AirBridge nghĩa là không dùng khe đó cho việc khác được nữa. Ốp lưng dày có thể làm giảm độ nhạy; chạm nhầm khi cầm máy cũng có thể kích hoạt.
- iOS có thể hỏi **quyền dán (Paste)** khi phím tắt đọc clipboard lấy từ app khác. Nếu hộp thoại hiện lên, chọn cho phép nếu bạn muốn dùng thường xuyên; muốn kiểm soát chặt thì để hỏi mỗi lần. (Tùy phiên bản iOS, có thể chỉnh lại trong Cài đặt của app Phím tắt, mục dán từ ứng dụng khác — tên mục có thể khác nhau.)
- **Cẩn thận nội dung nhạy cảm:** mật khẩu, mã OTP, khóa khôi phục vừa copy mà chạm Back Tap là gửi thẳng lên PC qua HTTP không mã hóa trong LAN. Chỉ kích hoạt khi bạn chắc chắn clipboard đang chứa thứ muốn gửi.
- Nếu máy đang khóa, phím tắt có thể yêu cầu mở khóa trước khi chạy hết — hãy thử trên máy của bạn để biết hành vi thật.

---

## 3. Phím tắt (c): Lấy clipboard PC về iPhone

**Mục đích:** copy chữ trên PC → chạy phím tắt trên iPhone → chữ nằm trong clipboard iPhone, sẵn sàng dán vào app bất kỳ.

### 3.1. Tạo phím tắt

1. App **Phím tắt** → **+** → đặt tên `AirBridge Clipboard về iPhone`.
2. Thêm các action:

| # | Action (Việt / Anh) | Cấu hình |
|---|---|---|
| 1 | **Văn bản (Text)** | `http://192.168.1.10:8765` → **Đặt biến** `BaseURL` |
| 2 | **Văn bản (Text)** | `TOKEN_CỦA_BẠN` → **Đặt biến** `Token` |
| 3 | **Lấy nội dung của URL (Get Contents of URL)** | Xem mục 3.2 |
| 4 | **Lấy giá trị từ điển (Get Dictionary Value)** | Khóa: `text` — đầu vào là kết quả bước 3 (xem lưu ý về định dạng phản hồi ở mục 3.3) |
| 5 | **Sao chép vào Clipboard (Copy to Clipboard)** | Nội dung: kết quả bước 4 |
| 6 | **Hiển thị thông báo (Show Notification)** | `Đã sao chép clipboard từ PC` |

### 3.2. Cấu hình action Lấy nội dung của URL (bước 3)

- **URL:** biến `BaseURL` + `/api/clipboard`
- **Hiển thị thêm (Show More)**:
  - **Phương thức (Method):** `GET`
  - **Tiêu đề (Headers):** `Authorization` = `Bearer ` + biến `Token`
  - **Nội dung yêu cầu:** để trống (GET không có body)

Yêu cầu mẫu:

```http
GET /api/clipboard HTTP/1.1
Host: 192.168.1.10:8765
Authorization: Bearer TOKEN_CỦA_BẠN
```

### 3.3. Định dạng phản hồi — kiểm tra trước khi dùng bước 4

Đặc tả API hiện tại **chưa ghi rõ** `GET /api/clipboard` trả về JSON hay chữ thuần. Đừng đoán — kiểm tra một lần:

1. Tạm thêm **Hiển thị kết quả (Show Result)** ngay sau bước 3 rồi chạy phím tắt.
2. Nếu kết quả dạng JSON như `{ "text": "nội dung..." }` → giữ bước 4 (Lấy giá trị từ điển, khóa `text`) như bảng trên.
3. Nếu kết quả là **chữ thuần** (chỉ nội dung, không có ngoặc JSON) → **bỏ bước 4**, cho action Sao chép vào Clipboard lấy thẳng kết quả của bước 3.
4. Kiểm tra xong thì xóa action Hiển thị kết quả tạm.

### 3.4. Cách kích hoạt và lưu ý

- Gán phím tắt này vào khe Back Tap còn lại (ví dụ: chạm hai lần = gửi lên, chạm ba lần = lấy về), hoặc thêm biểu tượng ra Màn hình chính (trong Phím tắt: chạm giữ phím tắt → **Chia sẻ → Thêm vào Màn hình chính**), hoặc gọi bằng Siri theo tên phím tắt.
- Sau khi chạy, bạn **tự dán** (chạm giữ → Dán) trong app đích. iOS không cho phím tắt tự dán vào app khác hay tự điền vào ô đang mở.
- Thông báo ở bước 6 cố ý **không** hiển thị nội dung clipboard — tránh lộ nội dung trên màn hình khóa/thông báo. Đừng sửa thành hiển thị nội dung nếu clipboard hay chứa thông tin nhạy cảm.
- Clipboard lấy về sẽ **ghi đè** clipboard hiện tại của iPhone. Nếu đang giữ đoạn chữ quan trọng trong clipboard iPhone, hãy dán/lưu nó trước.

---

## 4. Gỡ lỗi thường gặp

| Triệu chứng | Nguyên nhân hay gặp | Cách xử lý |
|---|---|---|
| "Không thể kết nối" / quay mãi rồi lỗi | Khác Wi‑Fi; IP PC đã đổi; server chưa chạy; server chỉ nghe ở `localhost` thay vì LAN; tường lửa Windows chặn | Kiểm tra cùng Wi‑Fi → kiểm tra lại IP bằng `ipconfig` → chắc chắn server đang chạy và lắng nghe trên địa chỉ LAN (không chỉ `127.0.0.1`) → khi Windows hỏi quyền tường lửa cho Node/AirBridge, cho phép trên mạng **Riêng tư (Private)**; nếu đã lỡ chặn, vào Windows Defender Firewall → Allow an app để mở lại, hoặc tạo rule cho cổng `8765` trên mạng Private |
| iOS không hỏi quyền Mạng cục bộ, phím tắt lỗi ngay | Quyền đã bị từ chối trước đó | Cài đặt → Quyền riêng tư & Bảo mật → Mạng cục bộ → bật cho Phím tắt |
| Server trả `401` | Token sai/thiếu; header thiếu chữ `Bearer ` hoặc thừa khoảng trắng | So lại token trong action Văn bản; header phải đúng dạng `Authorization: Bearer TOKEN` |
| Server trả `400` khi gửi file | Tên field không phải `file`; kiểu trường để Văn bản thay vì Tệp | Sửa field thành `file`, kiểu **Tệp (File)**, giá trị là **Mục lặp lại (Repeat Item)** |
| Ghép đôi thất bại | PIN hết hạn 60 giây; gõ sai PIN; `pin` gửi dạng số thay vì chữ | Lấy PIN mới trên PC, nhập và chạy ngay; giữ `pin` là kiểu Văn bản trong JSON |
| Gửi ảnh xong nhưng PC không mở được | File HEIC, Windows thiếu codec | Xem lưu ý HEIC ở mục 1.3 |
| Back Tap không chạy | Gán nhầm khe; ốp dày; chạm chưa đủ lực/nhịp | Kiểm tra lại mục Chạm vào mặt lưng; thử chạm rõ nhịp hơn, thử bỏ ốp để đối chiếu |
| Clipboard về iPhone trống/lạ | Sai định dạng phản hồi (JSON vs chữ thuần); clipboard PC đang chứa ảnh/file chứ không phải chữ | Làm lại bước kiểm tra ở mục 3.3; copy chữ thuần trên PC rồi thử lại |
| Đang dùng tốt, qua hôm sau hỏng | Router cấp IP mới cho PC | Cập nhật `BaseURL` trong cả 3 phím tắt; cân nhắc DHCP reservation (mục 0.1) |

Mẹo gỡ lỗi chung: tạm thêm **Hiển thị kết quả (Show Result)** sau action gọi URL để xem nguyên văn phản hồi/lỗi của server, sửa xong thì xóa đi.

---

## 5. Mở rộng tùy chọn: Mở link trên PC

Ngoài 3 phím tắt chính, API còn có `POST /api/open-link` để mở một URL trên PC. Mẫu dựng nhanh (không bắt buộc):

1. Bật **Hiển thị trong Bảng chia sẻ**, loại đầu vào: **URL**.
2. Hai action cấu hình `BaseURL`/`Token` như thường lệ.
3. **Lấy nội dung của URL**: `POST` tới `BaseURL` + `/api/open-link`, header `Authorization: Bearer ...` và `Content-Type: application/json`, body JSON trường `url` = **Đầu vào phím tắt (Shortcut Input)**.

Payload mẫu: `{ "url": "https://example.com" }`

Cảnh báo: chỉ gửi link bạn tin cậy. Phía server nên chỉ cho phép `http://`/`https://` và hỏi xác nhận trên PC trước khi mở — nếu bản server hiện tại chưa có các lớp chặn này, đừng để người khác trong mạng dùng token của bạn để mở link tùy tiện.

---

## 6. Tóm tắt giới hạn (để không kỳ vọng sai)

- Mọi thao tác đều **kích hoạt thủ công** (Share Sheet / Back Tap / biểu tượng / Siri). Không có đồng bộ nền tự động như AirDrop hay app native có quyền hệ thống.
- Chỉ hoạt động khi iPhone và PC **cùng LAN** và server đang chạy; ra khỏi nhà là không dùng được theo cách này.
- Kết nối **HTTP không mã hóa** trong LAN: tiện và chạy được qua Shortcuts, nhưng không an toàn trên mạng lạ. PWA qua HTTP không có service worker/offline đầy đủ (mục 0.5).
- Token nằm plaintext trong phím tắt — bảo vệ iPhone đã mở khóa và không chia sẻ phím tắt chứa token.
