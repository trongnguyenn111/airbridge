# AirBridge — Hướng dẫn tạo iOS Shortcuts (Phím tắt)

Tạo phím tắt trên iPhone (không jailbreak) để dùng AirBridge nhanh hơn PWA:
gửi ảnh/file từ **Share Sheet** (bảng chia sẻ), chạm mặt lưng (**Back Tap**)
để đồng bộ clipboard hai chiều, mở link trên PC và chụp ảnh gửi thẳng lên PC.

> Tên action trong app Phím tắt có thể khác đôi chút theo phiên bản iOS/ngôn ngữ máy.
> Tài liệu ghi cả **tiếng Việt + tiếng Anh**; không thấy tên tiếng Việt thì tìm tên tiếng Anh.
> **Chưa đo trên iPhone thật** — các bước dưới đây viết theo API thật của server và
> action chuẩn của iOS Shortcuts, cần kiểm chứng trên máy thật.

## Cách nhanh nhất (1 chạm sao chép trong app)

1. Trên iPhone đã ghép đôi, mở AirBridge → tab **Chép/Dán** → **Cài đặt nâng cao**
   → thẻ **Phím tắt iPhone (Share Sheet 1 chạm)**.
2. Bấm **Sao chép địa chỉ máy chủ** và **Sao chép mã ghép nối** ngay trong thẻ
   (mã không hiện dạng chữ trên màn hình, chỉ vào clipboard khi bạn bấm).
3. Bấm sao chép từng **URL** cần dùng (gửi file / clipboard / mở link / chụp gửi)
   rồi dán thẳng vào action **Lấy nội dung của URL** — khỏi tự gõ IP và đường dẫn.
4. Header `Authorization` = `Bearer ` + mã ghép nối vừa sao chép.

> Đừng chia sẻ phím tắt đã chứa mã ghép nối: ai có mã đều gửi được file/chữ
> lên PC của bạn. Lộ mã thì thu hồi thiết bị đó trên PC rồi ghép đôi lại.

## 0. Chuẩn bị

1. PC chạy AirBridge, iPhone **cùng mạng Wi-Fi** (tránh Wi-Fi khách/guest).
2. Ghép đôi iPhone bằng QR/PIN trên trang `/desktop` của PC.
3. Trong PWA AirBridge trên iPhone → tab **Chép/Dán** → **Cài đặt nâng cao**
   → thẻ **Phím tắt iPhone** → bấm **Sao chép mã ghép nối cho Phím tắt**.
   Mã là của riêng thiết bị này, đừng chia sẻ.
4. Ghi lại **địa chỉ server**, ví dụ `http://192.168.1.10:8765`
   (`192.168.1.10` chỉ là ví dụ — địa chỉ LAN thật hiện ở mục **iOS Shortcuts
   Setup** trên trang `/desktop` của PC, hoặc chạy `ipconfig` trên Windows,
   lấy dòng IPv4 Address).

Mọi phím tắt đều gửi header:

```text
Authorization: Bearer TOKEN_CỦA_BẠN
```

Trong action **Lấy nội dung của URL** (Get Contents of URL), bấm **Hiển thị thêm**
(Show More) → **Tiêu đề** (Headers) → thêm khóa `Authorization`,
giá trị `Bearer TOKEN_CỦA_BẠN`.

---

## 1. AirBridge Gửi lên PC (Share Sheet)

Gửi ảnh/file đang xem lên PC: Chia sẻ → **AirBridge Gửi lên PC**.

1. App **Phím tắt** → tab **Phím tắt** → **+** (tạo mới) → đặt tên `AirBridge Gửi lên PC`.
2. Bấm biểu tượng **ⓘ** (chi tiết) → bật **Hiển thị trong bảng chia sẻ**
   (Show in Share Sheet) → **Loại đầu vào** (Input Types): chọn **Ảnh** (Images)
   và **Tệp** (Files).
3. Thêm action **Lấy nội dung của URL** (Get Contents of URL):
   - URL: `http://192.168.1.10:8765/api/shortcuts/upload`
   - Phương thức (Method): **POST**
   - Tiêu đề (Headers): `Authorization` = `Bearer TOKEN_CỦA_BẠN`
   - Nội dung yêu cầu (Request Body): **Biểu mẫu** (Form)
     → thêm trường tên `file`, loại **Tệp** (File), giá trị là **Đầu vào phím tắt**
     (Shortcut Input).
4. (Tùy chọn) Thêm action **Hiển thị thông báo** (Show Notification):
   `Đã gửi lên PC`.
5. Bấm **Xong**. Thử: mở một ảnh → **Chia sẻ** → **AirBridge Gửi lên PC**.
   File xuất hiện trong thư mục nhận trên PC (`Downloads/AirBridge` mặc định).
   Ảnh `.heic` được tự chuyển thêm bản `.jpg` nếu công tắc HEIC đang bật trong Cài đặt.

## 2. AirBridge Clipboard lên PC (Back Tap)

Copy chữ trên iPhone → chạm mặt lưng 2 lần → chữ nằm trong clipboard của PC.

1. Tạo phím tắt mới tên `AirBridge Clipboard lên PC`.
2. Thêm action **Lấy bảng tạm** (Get Clipboard).
3. Thêm action **Từ điển** (Dictionary): khóa `text`, giá trị là biến **Bảng tạm**
   (Clipboard) của bước 2.
4. Thêm action **Lấy nội dung của URL**:
   - URL: `http://192.168.1.10:8765/api/shortcuts/clipboard`
   - Phương thức: **POST**, Tiêu đề `Authorization` như trên
   - Nội dung yêu cầu: **JSON**, chọn Từ điển ở bước 3.
5. Gán Back Tap: **Cài đặt** (Settings) → **Trợ năng** (Accessibility) →
   **Cảm ứng** (Touch) → **Chạm vào mặt sau** (Back Tap) → **Chạm hai lần**
   (Double Tap) → chọn `AirBridge Clipboard lên PC`.

## 3. AirBridge Clipboard về iPhone

Lấy clipboard hiện tại của PC về clipboard iPhone (rồi dán ở bất cứ đâu).

1. Tạo phím tắt mới tên `AirBridge Clipboard về iPhone`.
2. Thêm action **Lấy nội dung của URL**:
   - URL: `http://192.168.1.10:8765/api/shortcuts/clipboard`
   - Phương thức: **GET**, Tiêu đề `Authorization` như trên.
3. Thêm action **Lấy giá trị từ điển** (Get Dictionary Value):
   khóa `text`, từ điển là **Nội dung của URL** (Contents of URL).
4. Thêm action **Sao chép vào bảng tạm** (Copy to Clipboard):
   nội dung là **Giá trị từ điển** (Dictionary Value) ở bước 3.
5. (Tùy chọn) Gán **Chạm ba lần** (Triple Tap) trong Back Tap cho phím tắt này.

## 4. AirBridge Mở link trên PC

1. Tạo phím tắt mới tên `AirBridge Mở link trên PC`, bật **Hiển thị trong bảng chia sẻ**,
   loại đầu vào **URL**.
2. Thêm action **Từ điển**: khóa `url`, giá trị **Đầu vào phím tắt**.
3. Thêm action **Lấy nội dung của URL**:
   - URL: `http://192.168.1.10:8765/api/shortcuts/open-url`
   - Phương thức: **POST**, Tiêu đề `Authorization`, Nội dung yêu cầu: **JSON**
     (Từ điển ở bước 2).
4. Chỉ link `http://`/`https://` được mở; link khác server trả lỗi 400.

## 5. AirBridge Chụp gửi PC (Instant Camera-to-PC)

Chụp một tấm rồi gửi thẳng lên PC, không cần mở PWA.

1. Tạo phím tắt mới tên `AirBridge Chụp gửi PC`.
2. Thêm action **Chụp ảnh** (Take Photo).
3. Thêm action **Lấy nội dung của URL**:
   - URL: `http://192.168.1.10:8765/api/shortcuts/camera`
   - Phương thức: **POST**, Tiêu đề `Authorization` như trên
   - Nội dung yêu cầu: **Biểu mẫu** (Form) → trường `file`, loại **Tệp**,
     giá trị là **Ảnh** (Photo) từ bước 2.
4. (Tùy chọn) Đặt phím tắt lên màn hình chính hoặc gán Back Tap.

## Xử lý lỗi thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| Lỗi 401 | Token sai/đã bị thu hồi. Ghép đôi lại, copy token mới trong PWA. Kiểm tra header có đúng `Bearer ` + token, không thừa khoảng trắng. |
| Không kết nối được | Kiểm tra cùng Wi-Fi, đúng IP LAN của PC, AirBridge đang chạy, Windows Firewall đã cho phép TCP 8765 (xem `scripts/allow-firewall.ps1`). |
| Lỗi 400 khi mở link | Chỉ mở được link http/https. |
| Gửi file không thấy trên PC | Kiểm tra thư mục nhận trong trang Cài đặt của AirBridge trên PC. |
