// Đa ngôn ngữ UI chính (vòng 13): Tiếng Việt / English / 中文 (giản thể).
// Mặc định theo ngôn ngữ trình duyệt (navigator.languages), người dùng chọn
// tay Hệ thống/Tiếng Việt/English/中文 và lựa chọn lưu localStorage trên
// chính thiết bị/trình duyệt đó — không gửi lên server, không chứa bí mật.
// Giá trị lạ/hỏng trong storage về mặc định "system" thay vì vỡ giao diện.
// Phạm vi: UI chính (đầu trang, tab, ghép đôi, nút/hành động chính, trạng
// thái kết nối, chọn giao diện/ngôn ngữ) + toàn bộ luồng QR khách/lớp học
// (khu khách phía máy chủ, trang khách, nhãn phiên + hướng dẫn giáo viên).
// Chuỗi sâu trong từng mục nâng cao khác (thông báo lỗi chi tiết từ server
// ngoài luồng khách…) vẫn tiếng Việt và sẽ dịch dần — không tuyên bố 100%.

export type Locale = 'vi' | 'en' | 'zh-CN';
export type LanguagePreference = 'system' | Locale;

export const LANGUAGE_STORAGE_KEY = 'airbridge.language';
export const LANGUAGE_PREFERENCES: readonly LanguagePreference[] = ['system', 'vi', 'en', 'zh-CN'];
export const LOCALES: readonly Locale[] = ['vi', 'en', 'zh-CN'];

/** Nhãn bộ chọn: tên ngôn ngữ viết bằng chính ngôn ngữ đó (dễ nhận diện). */
export const LANGUAGE_LABELS: Record<LanguagePreference, string> = {
  system: '🌐',
  vi: 'Tiếng Việt',
  en: 'English',
  'zh-CN': '中文',
};

// Mỗi khóa: [Tiếng Việt, English, 中文]. {name} là chỗ thay số/tên khi chạy;
// cả 3 bản phải giữ cùng tập placeholder (test khóa điều này).
const RAW = {
  'lang.groupLabel': ['Ngôn ngữ giao diện', 'Interface language', '界面语言'],
  'lang.system': ['Hệ thống', 'System', '跟随系统'],
  'theme.groupLabel': ['Chế độ giao diện sáng tối', 'Light or dark appearance', '浅色或深色外观'],
  'theme.system': ['Hệ thống', 'System', '跟随系统'],
  'theme.light': ['Sáng', 'Light', '浅色'],
  'theme.dark': ['Tối', 'Dark', '深色'],
  'meta.description': [
    'Kết nối điện thoại (iPhone/Android) với Windows qua mạng LAN — gửi file, clipboard và mở link.',
    'Connect your phone (iPhone/Android) to Windows over your LAN — send files, clipboard text and open links.',
    '通过局域网连接手机（iPhone/Android）与 Windows——发送文件、剪贴板文本并打开链接。',
  ],

  'ws.connecting': ['Đang kết nối…', 'Connecting…', '正在连接…'],
  'ws.connected': ['Đã kết nối', 'Connected', '已连接'],
  'ws.reconnectIn': ['Nối lại sau {sec}s', 'Reconnecting in {sec}s', '{sec} 秒后重连'],
  'ws.reconnecting': ['Đang nối lại…', 'Reconnecting…', '正在重连…'],
  'ws.offline': ['Mất mạng', 'Offline', '网络已断开'],
  'ws.unauthorized': ['Cần ghép đôi lại', 'Pair again needed', '需要重新配对'],
  'ws.reconnect': ['Nối lại', 'Reconnect', '重新连接'],
  'ws.reconnectNow': ['Nối lại ngay', 'Reconnect now', '立即重连'],

  'common.copy': ['📋 Sao chép', '📋 Copy', '📋 复制'],
  'common.copied': ['Đã sao chép', 'Copied', '已复制'],
  'common.copyFailed': [
    'Không tự sao chép được — hãy bôi đen chữ rồi bấm Ctrl+C',
    'Could not copy automatically — select the text and press Ctrl+C',
    '无法自动复制——请选中文本后按 Ctrl+C',
  ],
  'common.close': ['Đóng', 'Close', '关闭'],
  'common.cancel': ['Hủy', 'Cancel', '取消'],
  'common.retry': ['↻ Thử lại', '↻ Retry', '↻ 重试'],
  'common.loading': ['Đang tải…', 'Loading…', '正在加载…'],
  'common.searchClear': ['Xóa từ khóa tìm kiếm', 'Clear search', '清除搜索'],
  'common.pendingCount': ['{count} chờ', '{count} waiting', '{count} 个待处理'],

  'tab.send': ['Gửi file', 'Send files', '发送文件'],
  'tab.inbox': ['Hộp thư', 'Inbox', '收件箱'],
  'tab.clip': ['Chép/Dán', 'Clipboard', '剪贴板'],
  'tab.link': ['Mở link', 'Open link', '打开链接'],
  'tab.remote': ['Điều khiển', 'Remote', '遥控'],
  'tab.mainFeatures': ['Tính năng chính', 'Main features', '主要功能'],
  'tab.desktopInboxSend': ['📥 Hộp thư & Gửi file', '📥 Inbox & send files', '📥 收件箱与发送文件'],
  'tab.desktopGuest': ['🎟️ QR khách', '🎟️ Guest QR', '🎟️ 访客二维码'],
  'tab.desktopClip': ['📋 Chép & dán', '📋 Clipboard', '📋 剪贴板'],
  'tab.desktopSettings': ['⚙️ Cài đặt', '⚙️ Settings', '⚙️ 设置'],
  'tab.desktopWorkspace': ['Khu làm việc trên máy tính', 'Computer workspace', '电脑工作区'],
  'tab.guestOpen': ['Đang mở', 'Open', '已开启'],

  'desktop.titleSuffix': ['· Máy tính', '· Computer', '· 电脑'],
  'desktop.subtitleNamed': ['Máy: {name} · Dùng trong Wi-Fi nhà', 'Computer: {name} · Home Wi-Fi only', '电脑：{name} · 仅限家庭 Wi-Fi'],
  'desktop.subtitle': ['Gửi file & điều khiển PC qua Wi-Fi nhà', 'Send files & control your PC over home Wi-Fi', '通过家庭 Wi-Fi 发送文件并控制电脑'],
  'desktop.phoneVersion': ['Bản điện thoại →', 'Phone version →', '手机版 →'],
  'desktop.openFull': ['Mở giao diện AirBridge đầy đủ →', 'Open the full AirBridge interface →', '打开完整 AirBridge 界面 →'],
  'desktop.dropTitle': ['Thả file để gửi sang iPhone', 'Drop files to send to iPhone', '松开以发送到 iPhone'],
  'desktop.dropNoDevice': ['Chưa có iPhone nào ghép đôi — ghép đôi trước đã nhé', 'No iPhone paired yet — pair one first', '尚未配对 iPhone——请先配对'],
  'desktop.dropOne': ['Gửi tới {name}', 'Send to {name}', '发送到 {name}'],
  'desktop.dropAll': [
    'Gửi tới tất cả {count} thiết bị đã ghép (hoặc chọn đích trong khung gửi)',
    'Send to all {count} paired devices (or pick a target in the send panel)',
    '发送到全部 {count} 台已配对设备（或在发送面板中选择目标）',
  ],
  'desktop.offlineBanner': [
    '⚠️ Mất kết nối mạng — sẽ tự nối lại với AirBridge khi sẵn sàng.',
    '⚠️ Network connection lost — will reconnect to AirBridge when ready.',
    '⚠️ 网络连接已断开——准备好后将自动重新连接 AirBridge。',
  ],
  'desktop.reconnectBanner': [
    '⚠️ Mất kết nối tới AirBridge trên máy tính — tự nối lại sau {sec}s.',
    '⚠️ Lost connection to AirBridge on this computer — reconnecting in {sec}s.',
    '⚠️ 与本机 AirBridge 的连接已断开——{sec} 秒后重连。',
  ],
  'desktop.reconnectingBanner': ['⚠️ Đang thử nối lại tới máy chủ AirBridge…', '⚠️ Trying to reconnect to the AirBridge server…', '⚠️ 正在尝试重新连接 AirBridge 服务器…'],
  'desktop.guestPending': [
    '🎟️ Có {count} mục do khách gửi đang chờ bạn duyệt nhận.',
    '🎟️ {count} guest item(s) are waiting for your approval.',
    '🎟️ 有 {count} 个访客项目等待您批准。',
  ],
  'desktop.guestReview': ['Xem & duyệt ngay →', 'Review & approve →', '查看并批准 →'],
  'desktop.remotePending': [
    '🌍 Có {count} file gửi từ xa (khác mạng) đang ở khu cách ly chờ bạn duyệt nhận.',
    '🌍 {count} remote file(s) are waiting in quarantine for your approval.',
    '🌍 有 {count} 个远程文件在隔离区等待您批准。',
  ],
  'desktop.remoteReview': ['Mở & duyệt ngay →', 'Open & review →', '打开并批准 →'],
  'desktop.remoteMovedHint': [
    '🌍 Gửi từ xa (khác mạng / 4G) đã được đưa lên ngay đầu màn hình chính để bạn mở nhanh 1 chạm.',
    '🌍 Remote Send (other network / 4G) now lives right at the top of the main screen for one-tap access.',
    '🌍 跨网远程发送（4G）已移至主页面顶部，方便一键打开。',
  ],
  'desktop.remoteMovedBtn': ['Mở Gửi khác mạng ↑', 'Open Remote Send ↑', '打开跨网发送 ↑'],

  'connect.title': ['Chọn cách kết nối', 'Choose how to connect', '选择连接方式'],
  'connect.lanTitle': ['Cùng Wi-Fi', 'Same Wi-Fi', '同一 Wi-Fi'],
  'connect.lanDesc': [
    'iPhone và máy tính cùng một mạng Wi-Fi, nhanh nhất.',
    'iPhone and computer on the same Wi-Fi network — fastest.',
    'iPhone 与电脑连接同一 Wi-Fi，速度最快。',
  ],
  'connect.remoteTitle': ['Khác mạng / ở xa (4G)', 'Other network / remote (4G)', '跨网络 / 远程（4G）'],
  'connect.remoteDesc': [
    'iPhone dùng 4G/5G hoặc Wi-Fi khác, quét QR để gửi file về máy này.',
    'iPhone on 4G/5G or another Wi-Fi — scan QR to send files to this PC.',
    'iPhone 使用 4G/5G 或其他 Wi-Fi，扫码发送文件到此电脑。',
  ],
  'connect.selected': ['Đang chọn', 'Selected', '当前已选'],
  'connect.hint': [
    'Chạm một cách ở dưới, rồi làm theo 3 bước — không cần cài app trên iPhone.',
    'Pick one option below, then follow the 3 steps — no app to install on iPhone.',
    '选择下面的方式，然后按 3 步操作——iPhone 无需安装应用。',
  ],
  'quickstart.title': ['Bắt đầu nhanh trong 3 bước', 'Quick start in 3 steps', '3 步快速开始'],
  'quickstart.dismiss': ['Đóng hướng dẫn', 'Dismiss guide', '关闭引导'],
  'quickstart.desktopStep1': [
    'Chọn Cùng Wi-Fi nếu iPhone cùng mạng, hoặc Khác mạng / ở xa (4G) nếu ở xa.',
    'Choose Same Wi-Fi if the iPhone is on this network, or Other network / remote (4G) if it is away.',
    'iPhone 在同一网络时选择同一 Wi-Fi，远程时选择跨网络 / 远程（4G）。',
  ],
  'quickstart.desktopStep2': [
    'Dùng camera iPhone quét mã QR hiện ra, hoặc nhập mã PIN.',
    'Scan the QR code with the iPhone camera, or enter the PIN.',
    '用 iPhone 相机扫描二维码，或输入 PIN 码。',
  ],
  'quickstart.desktopStep3': [
    'File gửi tới hiện ngay trong Hộp thư để xem trước và tải về.',
    'Incoming files appear right in the Inbox to preview and download.',
    '收到的文件会立即显示在收件箱中，可预览和下载。',
  ],
  'quickstart.mobileStep1': [
    'Nhập mã PIN hiện trên máy tính, hoặc quét mã QR.',
    'Enter the PIN shown on the computer, or scan the QR code.',
    '输入电脑上显示的 PIN 码，或扫描二维码。',
  ],
  'quickstart.mobileStep2': [
    'Chọn file hoặc ảnh, rồi bấm Gửi.',
    'Pick a file or photo, then tap Send.',
    '选择文件或照片，然后点发送。',
  ],
  'quickstart.mobileStep3': [
    'Theo dõi tiến trình gửi và biên nhận Đã lưu trên PC.',
    'Track sending progress and the Saved on PC receipt.',
    '查看发送进度和已保存到电脑的回执。',
  ],
  'inbox.emptyTitle': ['Hộp thư đang trống', 'Your inbox is empty', '收件箱是空的'],
  'inbox.emptyStep1': ['Kết nối iPhone bằng QR hoặc PIN ở trên.', 'Connect iPhone with the QR code or PIN above.', '使用上方二维码或 PIN 连接 iPhone。'],
  'inbox.emptyStep2': ['Chọn file hoặc ảnh trên iPhone rồi bấm Gửi.', 'Pick a file or photo on iPhone, then tap Send.', '在 iPhone 上选择文件或照片，然后点发送。'],
  'inbox.emptyStep3': ['File hiện ngay tại đây để xem trước và tải về.', 'Files appear right here to preview and download.', '文件会立即显示在这里，可预览和下载。'],
  'inbox.kindFile': ['File', 'File', '文件'],
  'inbox.kindText': ['Chữ', 'Text', '文本'],
  'inbox.kindLink': ['Liên kết', 'Link', '链接'],
  'inbox.loading': ['Đang tải Hộp thư PC…', 'Loading PC Inbox…', '正在加载电脑收件箱…'],

  'remote.panelTitle': ['🌍 Gửi file khác mạng / ở xa (4G)', '🌍 Cross-network / remote send (4G)', '🌍 跨网络 / 远程发送（4G）'],
  'remote.collapse': ['Thu gọn', 'Collapse', '收起'],
  'remote.refreshLabel': ['Làm mới trạng thái gửi từ xa', 'Refresh remote send status', '刷新远程发送状态'],
  'remote.loadingStatus': ['⏳ Đang kiểm tra cấu hình gửi khác mạng…', '⏳ Checking remote send setup…', '⏳ 正在检查跨网发送配置…'],
  'remote.statusConnecting': ['⏳ Đang kết nối tới máy chủ relay của bạn…', '⏳ Connecting to your relay server…', '⏳ 正在连接您的中继服务器…'],
  'remote.statusSaving': ['⏳ Đang lưu cấu hình máy chủ relay…', '⏳ Saving relay server configuration…', '⏳ 正在保存中继服务器配置…'],
  'remote.statusReadyQr': ['🟡 Đã sẵn sàng — quét QR bằng Camera iPhone', '🟡 Ready — scan the QR code with iPhone Camera', '🟡 已就绪——请用 iPhone 相机扫描二维码'],
  'remote.statusHandshaking': ['🔐 Đang xác thực mã hóa với iPhone…', '🔐 Verifying encryption with iPhone…', '🔐 正在与 iPhone 进行加密握手…'],
  'remote.statusConnected': ['🟢 Đã kết nối với iPhone', '🟢 Connected to iPhone', '🟢 已连接到 iPhone'],
  'remote.statusReceiving': ['📥 Đang nhận file mã hóa từ iPhone…', '📥 Receiving encrypted file from iPhone…', '📥 正在从 iPhone 接收加密文件…'],
  'remote.statusCompleted': ['✅ Đã nhận xong file từ xa', '✅ Remote file transfer completed', '✅ 远程文件接收完成'],
  'remote.statusExpired': ['⏰ Mã QR gửi từ xa đã hết hạn', '⏰ Remote QR code has expired', '⏰ 远程二维码已过期'],
  'remote.statusError': ['❌ Chưa kết nối được máy chủ relay', '❌ Could not connect to the relay server', '❌ 无法连接到中继服务器'],
  'remote.statusNeedsSetup': ['🛠️ Thiết lập 1 lần để gửi khác mạng', '🛠️ One-time setup for remote sending', '🛠️ 首次设置跨网发送'],
  'remote.statusIdle': ['⚪ Sẵn sàng tạo mã QR khác mạng', '⚪ Ready to create a remote QR code', '⚪ 可以生成跨网二维码'],
  'remote.setupWhyTitle': ['Vì sao cần “máy chủ trung gian (relay) của bạn”?', 'Why do you need “your own relay server”?', '为什么需要“您自己的中继服务器”？'],
  'remote.setupWhyBody': [
    'Khi iPhone dùng 4G/5G hoặc Wi-Fi khác, hai máy không cùng mạng nên không nối thẳng được. AirBridge không chạy máy chủ công khai — bạn dùng máy chủ trung gian (relay) của riêng mình để chuyển file mã hóa về máy tính này.',
    'When your iPhone is on 4G/5G or another Wi-Fi, the two devices cannot connect directly. AirBridge does not run a public server — you use your own relay server to forward encrypted files to this PC.',
    '当 iPhone 使用 4G/5G 或其他 Wi-Fi 时，两台设备不在同一网络无法直连。AirBridge 不运营公共服务器——您需要用自己的中继服务器把加密文件转发到此电脑。',
  ],
  'remote.setupStep1': [
    'Chuẩn bị sẵn địa chỉ máy chủ relay (bắt đầu bằng wss://) và mã đăng ký phòng của bạn.',
    'Have your relay server address (starting with wss://) and room register token ready.',
    '准备好您的中继服务器地址（以 wss:// 开头）与房间注册密钥。',
  ],
  'remote.setupStep2': [
    'Dán địa chỉ relay và mã đăng ký vào 2 ô bên dưới.',
    'Paste the relay address and register token into the two fields below.',
    '将中继地址和注册密钥粘贴到下方两个输入框。',
  ],
  'remote.setupStep3': [
    'Bấm Lưu & tạo QR khác mạng — những lần sau chỉ cần bấm 1 chạm là ra QR ngay.',
    'Click Save & create remote QR — next time it takes just one tap.',
    '点击“保存并生成跨网二维码”——之后每次只需一键生成。',
  ],
  'remote.saveAndCreateBtn': ['💾 Lưu & tạo QR khác mạng', '💾 Save & create remote QR', '💾 保存并生成跨网二维码'],
  'remote.createQrBtn': ['🌍 Tạo QR khác mạng (10 phút)', '🌍 Create remote QR (10 min)', '🌍 生成跨网二维码（10 分钟）'],
  'remote.retryQrBtn': ['↻ Thử tạo QR lại', '↻ Retry creating QR', '↻ 重试生成二维码'],
  'remote.openConfigBtn': ['🔧 Kiểm tra cấu hình relay', '🔧 Check relay settings', '🔧 检查中继配置'],
  'remote.troubleshootTitle': ['Cách kiểm tra & sửa nhanh:', 'Quick troubleshooting checklist:', '快速排查与解决方法：'],
  'remote.troubleshoot1': [
    'Kiểm tra máy chủ relay tự host của bạn còn đang chạy không.',
    'Check that your self-hosted relay server is running.',
    '检查您自托管的中继服务器是否正在运行。',
  ],
  'remote.troubleshoot2': [
    'Kiểm tra địa chỉ máy chủ có đúng dạng wss://... (không dùng http:// và không thừa dấu cách).',
    'Check that the relay URL starts with wss://... (not http:// and no extra spaces).',
    '检查中继地址是否为正确的 wss://... 格式（不要用 http:// 或多余空格）。',
  ],
  'remote.troubleshoot3': [
    'Kiểm tra lại mã đăng ký phòng (RELAY_REGISTER_TOKEN) đã khớp với máy chủ relay chưa.',
    'Verify that the register token (RELAY_REGISTER_TOKEN) matches your relay server.',
    '核对注册密钥（RELAY_REGISTER_TOKEN）是否与中继服务器一致。',
  ],
  'remote.troubleshoot4': [
    'Kiểm tra máy tính này đang có mạng Internet bình thường (Wi-Fi trường học/công ty đôi khi chặn kết nối WebSocket ra ngoài).',
    'Verify this PC has normal Internet access (school/office Wi-Fi can sometimes block outbound WebSockets).',
    '检查此电脑是否正常联网（校园/公司 Wi-Fi 有时会拦截外发 WebSocket）。',
  ],
  'remote.missingSetupFields': [
    'Vui lòng nhập đầy đủ địa chỉ máy chủ relay (wss://...) và mã đăng ký phòng (tối thiểu 16 ký tự) rồi thử lại.',
    'Please enter both the relay address (wss://...) and the register token (at least 16 characters), then try again.',
    '请填写完整的中继地址（wss://...）和注册密钥（至少 16 个字符）后再试。',
  ],
  'remote.qrExpiresIn': ['⏱️ Mã QR còn hiệu lực: {time}', '⏱️ QR code valid for: {time}', '⏱️ 二维码剩余有效期：{time}'],
  'remote.advancedSummary': ['⚙️ Cấu hình máy chủ relay, bảo mật & tùy chọn nâng cao', '⚙️ Relay settings, security & advanced options', '⚙️ 中继配置、安全说明与高级选项'],
  'remote.techSummary': ['🔍 Xem chi tiết kỹ thuật, bảo mật & tùy chọn nâng cao', '🔍 View technical details, security & advanced options', '🔍 查看技术细节、安全说明与高级选项'],
  'remote.pendingTitle': [
    '🛡️ File nhận từ xa đang ở khu cách ly chờ bạn duyệt ({count})',
    '🛡️ Remote files in quarantine awaiting your approval ({count})',
    '🛡️ 隔离区中有 {count} 个远程文件等待您批准',
  ],

  'pair.desktopTitle': ['🔗 Ghép đôi iPhone', '🔗 Pair iPhone', '🔗 配对 iPhone'],
  'pair.devicesPaired': ['🟢 {count} thiết bị đã ghép', '🟢 {count} device(s) paired', '🟢 已配对 {count} 台设备'],
  'pair.noIphone': ['⚪ Chưa ghép iPhone', '⚪ No iPhone paired', '⚪ 未配对 iPhone'],
  'pair.desktopStep1': ['Bấm Tạo mã QR ghép đôi (cùng Wi-Fi nhà).', 'Click Create pairing QR code (same home Wi-Fi).', '点击“创建配对二维码”（同一家庭 Wi-Fi）。'],
  'pair.desktopStep2': ['Dùng Camera iPhone quét mã QR hoặc nhập 6 số PIN.', 'Scan the QR code with the iPhone Camera or enter the 6-digit PIN.', '用 iPhone 相机扫描二维码，或输入 6 位 PIN 码。'],
  'pair.desktopStep3': ['Gửi file từ iPhone và xem ngay trong Hộp thư PC bên dưới.', 'Send files from iPhone and see them in the PC Inbox below.', '从 iPhone 发送文件，即可在下方电脑收件箱中查看。'],
  'pair.createQr': ['🔗 Tạo mã QR ghép đôi', '🔗 Create pairing QR code', '🔗 创建配对二维码'],
  'pair.creatingQr': ['Đang tạo mã…', 'Creating code…', '正在创建…'],
  'pair.newCode': ['Tạo mã mới', 'Create a new code', '创建新代码'],
  'pair.mobileTitle': ['🔗 Kết nối với máy tính', '🔗 Connect to computer', '🔗 连接电脑'],
  'pair.ready': ['🟢 Sẵn sàng ghép đôi', '🟢 Ready to pair', '🟢 可以配对'],
  'pair.threeSteps': ['3 bước nhanh', '3 quick steps', '3 个快速步骤'],
  'pair.mobileStep1': ['Trên PC mở AirBridge → bấm Tạo mã QR ghép đôi (cùng Wi-Fi nhà).', 'On the PC, open AirBridge → click Create pairing QR code (same home Wi-Fi).', '在电脑上打开 AirBridge → 点击“创建配对二维码”（同一家庭 Wi-Fi）。'],
  'pair.mobileStep2': ['Quét mã QR bằng camera điện thoại (iPhone/Android), hoặc nhập 6 số vào ô bên dưới.', 'Scan the QR code with your phone camera (iPhone/Android), or enter the 6 digits below.', '用手机相机（iPhone/Android）扫描二维码，或在下方输入 6 位数字。'],
  'pair.mobileStep3': ['Bấm Ghép đôi → gửi file sang PC và xem Hộp thư ngay.', 'Tap Pair → send files to the PC and view the Inbox right away.', '点击“配对”→ 向电脑发送文件并立即查看收件箱。'],
  'pair.pinLabel': ['Mã PIN 6 số trên máy tính', '6-digit PIN on the computer', '电脑上的 6 位 PIN 码'],
  'pair.deviceNameLabel': ['Tên điện thoại này', 'This phone’s name', '此手机的名称'],
  'pair.expiredHint': ['👉 Trên máy tính bấm Tạo mã mới rồi quét lại QR hoặc nhập 6 số mới.', '👉 On the computer, click Create a new code, then scan again or enter the new 6 digits.', '👉 在电脑上点击“创建新代码”，然后重新扫描或输入新的 6 位数字。'],
  'pair.clearPin': ['Xóa mã cũ để nhập lại', 'Clear old code to re-enter', '清除旧代码重新输入'],
  'pair.pairing': ['Đang ghép đôi…', 'Pairing…', '正在配对…'],
  'pair.pairNow': ['🔗 Ghép đôi ngay', '🔗 Pair now', '🔗 立即配对'],
  'pair.tip': ['Mẹo: Sau khi ghép đôi, bấm Chia sẻ → Thêm vào MH chính để mở như app.', 'Tip: After pairing, tap Share → Add to Home Screen to open it like an app.', '提示：配对后，点击“分享 → 添加到主屏幕”，即可像 App 一样打开。'],

  'pair.createQrMore': ['🔗 Tạo mã QR ghép thêm máy', '🔗 Create QR to pair another device', '🔗 创建二维码配对另一台设备'],
  'pair.creatingShort': ['Đang tạo…', 'Creating…', '正在创建…'],
  'pair.qrExpiredAlt': ['Mã QR đã hết giờ', 'Expired QR code', '已过期的二维码'],
  'pair.qrExpired': ['⏰ Đã hết giờ', '⏰ Expired', '⏰ 已过期'],
  'pair.qrZoomTitle': ['Bấm để phóng to mã QR', 'Click to enlarge the QR code', '点击放大二维码'],
  'pair.qrZoom': ['🔍 Bấm vào mã QR để phóng to', '🔍 Click the QR code to enlarge', '🔍 点击二维码放大'],
  'pair.pinOnce': ['Mã PIN (dùng 1 lần)', 'PIN code (single use)', 'PIN 码（仅用一次）'],
  'pair.expiredTitle': ['⏰ Mã ghép đôi đã hết giờ.', '⏰ Pairing code has expired.', '⏰ 配对码已过期。'],
  'pair.expiredBody': ['Bấm nút bên dưới để tạo mã mới rồi quét lại trên iPhone.', 'Click the button below to create a new code, then scan again on iPhone.', '点击下方按钮创建新代码，然后在 iPhone 上重新扫描。'],
  'pair.newCodeBtn': ['↻ Tạo mã mới', '↻ Create a new code', '↻ 创建新代码'],
  'pair.timeLeft': ['⏱️ Còn {time}', '⏱️ {time} left', '⏱️ 剩余 {time}'],
  'pair.seconds': ['{sec} giây', '{sec} seconds', '{sec} 秒'],
  'pair.devicesTitle': ['📱 Thiết bị đã ghép', '📱 Paired devices', '📱 已配对设备'],
  'pair.refreshDevices': ['Làm mới danh sách thiết bị', 'Refresh device list', '刷新设备列表'],
  'pair.noDeviceYet': ['Chưa có iPhone nào kết nối. Bấm Tạo mã QR ghép đôi ở khung bên cạnh rồi dùng Camera iPhone quét.', 'No iPhone connected yet. Click Create pairing QR code in the panel beside this, then scan with the iPhone Camera.', '尚无 iPhone 连接。点击旁边面板中的“创建配对二维码”，然后用 iPhone 相机扫描。'],
  'pair.success': ['✅ Đã ghép đôi thành công với {name}! Bạn có thể bắt đầu gửi file ngay.', '✅ Paired successfully with {name}! You can start sending files now.', '✅ 已成功与 {name} 配对！现在可以开始发送文件。'],
  'mobile.subtitle': ['Kết nối iPhone ↔ PC', 'Connect iPhone ↔ PC', '连接 iPhone ↔ 电脑'],
  'mobile.checking': ['Đang kiểm tra…', 'Checking…', '正在检查…'],
  'mobile.notPaired': ['Chưa ghép đôi', 'Not paired', '未配对'],
  'mobile.unpair': ['Ngắt nối', 'Unpair', '解除配对'],
  'mobile.unpairTitle': ['Ngắt ghép đôi với máy tính này?', 'Unpair from this computer?', '解除与此电脑的配对？'],
  'mobile.unpairBody': [
    'Mã ghép nối sẽ hết hiệu lực ngay. Muốn dùng lại bạn chỉ cần quét mã QR mới trên PC.',
    'The pairing code stops working immediately. To use it again, just scan a new QR code on the PC.',
    '配对码将立即失效。如需再次使用，只需扫描电脑上的新二维码。',
  ],
  'mobile.unpairConfirm': ['Xác nhận ngắt nối', 'Confirm unpair', '确认解除配对'],
  'mobile.keep': ['Giữ lại', 'Keep paired', '保留配对'],
  'mobile.offlineBanner': ['⚠️ Điện thoại đang mất Wi-Fi — sẽ tự nối lại khi có mạng.', '⚠️ Phone has no Wi-Fi — will reconnect when back online.', '⚠️ 手机 Wi-Fi 已断开——恢复网络后将自动重连。'],
  'mobile.reconnectBanner': ['⚠️ Mất kết nối tới PC — tự nối lại sau {sec}s.', '⚠️ Lost connection to the PC — reconnecting in {sec}s.', '⚠️ 与电脑的连接已断开——{sec} 秒后重连。'],
  'mobile.reconnectingBanner': ['⚠️ Đang thử nối lại tới PC…', '⚠️ Trying to reconnect to the PC…', '⚠️ 正在尝试重新连接电脑…'],
  'mobile.checkingConnection': ['Đang kiểm tra kết nối…', 'Checking connection…', '正在检查连接…'],
  'mobile.incomingTitle': ['📤 PC vừa gửi file cho bạn', '📤 PC just sent you a file', '📤 电脑刚给您发送了文件'],
  'mobile.footer': ['AirBridge · Dùng trong Wi-Fi nhà tin cậy', 'AirBridge · Trusted home Wi-Fi only', 'AirBridge · 仅限可信家庭 Wi-Fi'],
  'mobile.sendTitle': ['📤 Gửi file lên PC', '📤 Send files to PC', '📤 发送文件到电脑'],
  'mobile.clipTitle': ['📋 Chép & dán chữ', '📋 Clipboard text', '📋 剪贴板文本'],
  'mobile.linkTitle': ['🌐 Mở link trên PC', '🌐 Open link on PC', '🌐 在电脑上打开链接'],
  'mobile.openOnPc': ['🌐 Mở trên trình duyệt PC', '🌐 Open in PC browser', '🌐 在电脑浏览器中打开'],

  'guest.titleSuffix': ['· Gửi nhanh', '· Quick send', '· 快速发送'],
  'guest.sendTo': ['Gửi sang máy {name}', 'Send to {name}', '发送到 {name}'],
  'guest.noApp': ['Không cần cài app', 'No app install needed', '无需安装 App'],
  'guest.remaining': ['Còn lại', 'Time left', '剩余时间'],
  'guest.remainingLabel': ['Thời gian còn lại {time}', 'Time remaining {time}', '剩余时间 {time}'],
  'guest.opening': ['Đang mở phiên gửi nhanh…', 'Opening quick-send session…', '正在打开快速发送会话…'],
  'guest.expiredTitle': ['Mã QR này đã hết giờ', 'This QR code has expired', '此二维码已过期'],
  'guest.invalidTitle': ['Mã QR không còn hiệu lực', 'QR code no longer valid', '二维码已失效'],
  'guest.expiredBody': [
    'Phiên gửi tạm đã tự đóng để bảo vệ máy tính. Bạn hãy nhờ chủ máy tạo mã QR mới rồi quét lại.',
    'The temporary send session closed itself to protect the computer. Ask the owner to create a new QR code and scan again.',
    '临时发送会话已自动关闭以保护电脑。请让机主创建新的二维码后重新扫描。',
  ],
  'guest.sendFileTitle': ['📤 Gửi file sang máy tính', '📤 Send files to the computer', '📤 发送文件到电脑'],
  'guest.sendFileApproval': ['Chọn ảnh hoặc file cần gửi. Chủ máy tính sẽ bấm duyệt để nhận.', 'Choose photos or files to send. The computer owner will approve to receive them.', '选择要发送的照片或文件。电脑机主将批准接收。'],
  'guest.sendFileDirect': ['Chọn ảnh hoặc file cần gửi — file sẽ vào thẳng Hộp thư PC.', 'Choose photos or files to send — they go straight to the PC Inbox.', '选择要发送的照片或文件——将直接进入电脑收件箱。'],
  'guest.chooseFile': ['📁 Chọn file hoặc ảnh để gửi', '📁 Choose files or photos to send', '📁 选择要发送的文件或照片'],
  'guest.chooseLibrary': ['🖼️ Chọn nhanh từ thư viện Ảnh / Video', '🖼️ Pick from Photos / Videos library', '🖼️ 从照片/视频库中选择'],
  'guest.usage': ['Đã gửi {sent}/{max} file · tối đa {size} mỗi file.', 'Sent {sent}/{max} files · up to {size} per file.', '已发送 {sent}/{max} 个文件 · 每个文件最大 {size}。'],
  'guest.pasteHint': [
    '🖼️ Hoặc sao chép ảnh rồi dán (Ctrl+V / chạm giữ → Dán) — ảnh gửi như file thường, vẫn theo giới hạn phiên khách ở trên.',
    '🖼️ Or copy an image and paste it (Ctrl+V / long-press → Paste) — it sends like a regular file, within the guest limits above.',
    '🖼️ 或复制图片后粘贴（Ctrl+V / 长按 → 粘贴）——将作为普通文件发送，仍受上述访客限制。',
  ],
  'guest.statePreparing': ['🔍 Đang chuẩn bị…', '🔍 Preparing…', '🔍 正在准备…'],
  'guest.statePending': ['⏳ Chờ chủ PC duyệt', '⏳ Waiting for PC owner approval', '⏳ 等待电脑机主批准'],
  'guest.stateAccepted': ['✅ Đã lưu trên PC', '✅ Saved on PC', '✅ 已保存到电脑'],
  'guest.stateMismatch': ['⚠️ File bị lỗi', '⚠️ File corrupted', '⚠️ 文件损坏'],
  'guest.stateError': ['⚠️ Gửi lỗi', '⚠️ Send failed', '⚠️ 发送失败'],
  'guest.verified': ['✅ Đã kiểm tra file nguyên vẹn', '✅ File integrity verified', '✅ 文件完整性已验证'],
  'guest.sendTextTitle': ['📝 Gửi chữ hoặc đường link', '📝 Send text or a link', '📝 发送文本或链接'],
  'guest.textPlaceholder': ['Nhập đoạn chữ hoặc dán link muốn gửi lên PC…', 'Type text or paste a link to send to the PC…', '输入文本或粘贴要发送到电脑的链接…'],
  'guest.sending': ['Đang gửi…', 'Sending…', '正在发送…'],
  'guest.sendText': ['📨 Gửi chữ lên PC', '📨 Send text to PC', '📨 发送文本到电脑'],
  'guest.footerLock': [
    '🔒 Chế độ gửi tạm của AirBridge: chỉ gửi file và chữ sang PC, không xem được dữ liệu trên máy tính.',
    '🔒 AirBridge temporary send mode: only sends files and text to the PC; computer data cannot be viewed.',
    '🔒 AirBridge 临时发送模式：仅向电脑发送文件和文本，无法查看电脑上的数据。',
  ],
  'guest.footerWifi': ['📶 Chỉ hoạt động khi điện thoại và máy tính dùng chung Wi-Fi nhà.', '📶 Works only when phone and computer share the same home Wi-Fi.', '📶 仅当手机与电脑使用同一家庭 Wi-Fi 时可用。'],
  'guest.sessionPrefix': ['Phiên:', 'Session:', '会话：'],
  'guest.senderLabel': ['Tên học sinh / nhóm', 'Student / group name', '学生 / 小组名称'],
  'guest.senderPlaceholder': ['Ví dụ: Nhóm 3 hoặc tên của bạn', 'Example: Group 3 or your name', '例如：第 3 组或您的名字'],
  'guest.senderHint': [
    'Tên này chỉ giúp giáo viên/người tổ chức phân loại bài gửi; bạn không xem được file của người khác.',
    'This name only helps the teacher/organizer sort submissions; you cannot see anyone else’s files.',
    '此名称仅帮助老师/组织者分类提交内容；您无法查看他人的文件。',
  ],
  'guest.incompleteQr': [
    'Mã QR này chưa đầy đủ. Hãy nhờ chủ máy tính mở mã QR khách và quét lại.',
    'This QR code is incomplete. Ask the computer owner to open a guest QR code and scan again.',
    '此二维码不完整。请让电脑机主打开访客二维码后重新扫描。',
  ],
  'guest.connectFailed': [
    'Không kết nối được tới máy tính. Kiểm tra điện thoại có đang dùng cùng Wi-Fi nhà với máy tính không.',
    'Could not connect to the computer. Check that your phone is on the same home Wi-Fi as the computer.',
    '无法连接电脑。请检查手机是否与电脑使用同一家庭 Wi-Fi。',
  ],
  'guest.mismatchNote': [
    'File bị lỗi trong lúc gửi — hãy chọn gửi lại file này.',
    'The file was corrupted while sending — please send this file again.',
    '文件在发送过程中损坏——请重新发送此文件。',
  ],
  'guest.mismatchToast': [
    '⚠️ {name} bị lỗi khi gửi — hãy thử gửi lại',
    '⚠️ {name} failed to send — please try again',
    '⚠️ {name} 发送失败——请重试',
  ],
  'guest.pendingNote': [
    'Đã gửi sang PC — chờ chủ máy bấm Duyệt (chưa vào Hộp thư)',
    'Sent to the PC — waiting for the owner to approve (not in the Inbox yet)',
    '已发送到电脑——等待机主批准（尚未进入收件箱）',
  ],
  'guest.acceptedNote': ['Đã lưu trên PC (Hộp thư)', 'Saved on the PC (Inbox)', '已保存到电脑（收件箱）'],
  'guest.pendingToast': [
    '⏳ Đã gửi {name} — chờ chủ PC bấm duyệt (chưa vào Hộp thư)',
    '⏳ Sent {name} — waiting for the PC owner to approve (not in the Inbox yet)',
    '⏳ 已发送 {name}——等待电脑机主批准（尚未进入收件箱）',
  ],
  'guest.acceptedToast': [
    '✅ Đã lưu trên PC: {name} (Hộp thư)',
    '✅ Saved on the PC: {name} (Inbox)',
    '✅ 已保存到电脑：{name}（收件箱）',
  ],
  'guest.wifiLost': [
    'Mất kết nối Wi-Fi tới máy tính — hãy thử chọn gửi lại.',
    'Wi-Fi connection to the computer was lost — please try sending again.',
    '与电脑的 Wi-Fi 连接已断开——请重新发送。',
  ],
  'guest.pasteFull': [
    'Phiên khách đã đủ số file — hãy nhờ chủ máy tạo mã QR mới',
    'This guest session has reached its file limit — ask the owner to create a new QR code',
    '此访客会话已达到文件数量上限——请让机主创建新的二维码',
  ],
  'guest.pasteRejected': ['Không dán được {name}: {reason}', 'Could not paste {name}: {reason}', '无法粘贴 {name}：{reason}'],
  'guest.pasteRejectedMore': [' (và {count} mục nữa)', ' (and {count} more item(s))', '（另有 {count} 项）'],
  'guest.pasteSending': [
    '🖼️ Đang gửi {count} ảnh vừa dán sang PC…',
    '🖼️ Sending {count} pasted image(s) to the PC…',
    '🖼️ 正在将 {count} 张粘贴的图片发送到电脑…',
  ],
  'guest.textPendingToast': [
    '⏳ Đã gửi chữ sang PC — chờ chủ máy bấm duyệt',
    '⏳ Text sent to the PC — waiting for the owner to approve',
    '⏳ 文本已发送到电脑——等待机主批准',
  ],
  'guest.textAcceptedToast': [
    '✅ Đã gửi chữ vào Hộp thư PC',
    '✅ Text sent to the PC Inbox',
    '✅ 文本已发送到电脑收件箱',
  ],
  'guest.textSendFailed': ['Không gửi được văn bản', 'Could not send the text', '无法发送文本'],
  // Lỗi server ở luồng khách: bản vi giữ nguyên thông điệp server (xem GuestApp);
  // en/zh dùng các khóa này theo mã trạng thái để không lẫn tiếng Việt.
  'guest.errInvalidSession': [
    'Phiên khách không còn hiệu lực — nhờ chủ PC tạo QR mới.',
    'This guest session is no longer valid — ask the PC owner to create a new QR code.',
    '此访客会话已失效——请让电脑机主创建新的二维码。',
  ],
  'guest.errExpiredSession': [
    'Phiên khách đã hết hạn — nhờ chủ PC tạo QR mới.',
    'This guest session has expired — ask the PC owner to create a new QR code.',
    '此访客会话已过期——请让电脑机主创建新的二维码。',
  ],
  'guest.errTooLarge': [
    'File vượt quá giới hạn dung lượng cho phép.',
    'The file exceeds the allowed size limit.',
    '文件超过允许的大小上限。',
  ],
  'guest.errRateLimit': [
    'Khách gửi quá nhanh, vui lòng đợi một lát rồi thử lại.',
    'Sending too quickly — please wait a moment and try again.',
    '发送太快，请稍等片刻后重试。',
  ],
  'guest.errGeneric': ['Máy chủ trả lỗi ({status}).', 'The server returned an error ({status}).', '服务器返回错误（{status}）。'],

  'paste.unsupportedFormat': [
    'định dạng {mime} chưa hỗ trợ dán (chỉ PNG/JPEG/GIF/WebP/BMP)',
    'format {mime} cannot be pasted (PNG/JPEG/GIF/WebP/BMP only)',
    '不支持粘贴 {mime} 格式（仅 PNG/JPEG/GIF/WebP/BMP）',
  ],
  'paste.notImage': [
    'không phải ảnh — hãy dùng nút Chọn file để gửi',
    'not an image — use the Choose files button to send it',
    '不是图片——请使用“选择文件”按钮发送',
  ],
  'paste.empty': ['ảnh trống (0 byte)', 'empty image (0 bytes)', '空图片（0 字节）'],
  'paste.tooLarge': [
    'ảnh {size} vượt giới hạn {max} mỗi ảnh dán',
    'image {size} exceeds the {max} limit per pasted image',
    '图片 {size} 超过每张粘贴图片 {max} 的上限',
  ],
  'paste.tooMany': [
    'mỗi lần dán tối đa {count} ảnh — hãy dán tiếp phần còn lại',
    'at most {count} images per paste — paste the rest next',
    '每次最多粘贴 {count} 张图片——请再粘贴其余部分',
  ],
  'paste.unnamed': ['(không tên)', '(unnamed)', '（无名称）'],

  // Khu QR khách phía máy chủ (GuestAccessSection) + preset lớp học.
  'guestAccess.title': ['🎟️ QR cho khách gửi file', '🎟️ Guest QR for sending files', '🎟️ 访客扫码发送文件'],
  'guestAccess.openCount': ['🟢 Đang mở ({count})', '🟢 Open ({count})', '🟢 已开启（{count}）'],
  'guestAccess.closed': ['⚪ Đang đóng', '⚪ Closed', '⚪ 已关闭'],
  'guestAccess.intro': [
    'Bạn bè quét QR để gửi ảnh hoặc tài liệu vào PC mà không cần cài app — hoàn toàn không xem được file trên máy bạn.',
    'Friends scan the QR code to send photos or documents to this PC with no app to install — they cannot see any files on your computer.',
    '朋友扫描二维码即可向此电脑发送照片或文档，无需安装应用——他们无法查看您电脑上的任何文件。',
  ],
  'guestAccess.refresh': ['↻ Làm mới', '↻ Refresh', '↻ 刷新'],
  'guestAccess.refreshLabel': ['Làm mới QR khách', 'Refresh guest QR', '刷新访客二维码'],
  'guestAccess.eventWallTitle': ['Tường ảnh sự kiện', 'Event photo wall', '活动照片墙'],
  'guestAccess.eventWallBody': [
    'Sinh nhật, lớp học, đi chơi: cả nhóm quét một QR thả ảnh/video gốc vào PC, không cài app, không xem được file của nhau. Xem lại ở Hộp thư → Thêm → Tường sự kiện.',
    'Birthdays, classes, trips: the whole group scans one QR code to drop original photos/videos onto the PC — no app, and nobody can see each other’s files. Review them in Inbox → More → Guest wall.',
    '生日、课堂、出游：全组扫描同一个二维码即可将原图/视频放入电脑——无需应用，也看不到彼此的文件。可在收件箱 → 更多 → 活动墙中查看。',
  ],
  'guestAccess.eventWallOpen': [
    'Mở Tường ảnh sự kiện 60 phút',
    'Open event photo wall for 60 minutes',
    '开启活动照片墙 60 分钟',
  ],
  'guestAccess.schoolTitle': [
    '🎓 AirBridge VN — thu bài / ảnh lớp bằng QR',
    '🎓 AirBridge VN — collect assignments / class photos by QR',
    '🎓 AirBridge VN — 扫码收作业 / 班级照片',
  ],
  'guestAccess.schoolBody': [
    'Giáo viên mở một QR cho cả lớp: học sinh quét bằng Camera, ghi tên học sinh/nhóm rồi gửi bài, ảnh lớp hoặc tài liệu nhóm. Không cài app, không xem được file của nhau; file chờ giáo viên duyệt nếu chế độ duyệt đang bật.',
    'The teacher opens one QR code for the whole class: students scan it with the Camera, enter their student/group name, then send assignments, class photos or group documents. No app to install, nobody can see each other’s files, and files wait for teacher approval when approval mode is on.',
    '老师为全班开启一个二维码：学生用相机扫描，填写学生/小组名称，然后发送作业、班级照片或小组资料。无需安装应用，彼此看不到对方文件；开启审批模式时，文件会等待老师批准。',
  ],
  'guestAccess.classNameLabel': ['Tên lớp hoặc buổi học', 'Class or session name', '班级或课堂名称'],
  'guestAccess.classNamePlaceholder': [
    'Tên lớp / buổi học (vd: Toán — bài về nhà)',
    'Class / session name (e.g. Math — homework)',
    '班级 / 课堂名称（例如：数学——家庭作业）',
  ],
  'guestAccess.purposeLabel': ['Mục đích buổi học', 'Class session purpose', '课堂用途'],
  'guestAccess.schoolOpen': ['Mở QR lớp học 60 phút', 'Open classroom QR for 60 minutes', '开启课堂二维码 60 分钟'],
  'guestAccess.copyTeacherGuide': ['Chép hướng dẫn giáo viên', 'Copy teacher guide', '复制教师指南'],
  'guestAccess.sessionLabelLine': [
    'Nhãn phiên: {label} · QR khách dùng cùng Wi-Fi với PC.',
    'Session label: {label} · The guest QR uses the same Wi-Fi as the PC.',
    '会话标签：{label} · 访客二维码与电脑使用同一 Wi-Fi。',
  ],
  'guestAccess.defaultLabel': ['Khách gửi file', 'Guest file send', '访客发送文件'],
  'guestAccess.defaultClassName': ['Buổi học hôm nay', "Today's class session", '今天的课堂活动'],
  'guestAccess.noteLabel': ['Ghi chú cho mã QR khách', 'Note for the guest QR code', '访客二维码备注'],
  'guestAccess.notePlaceholder': ['Ghi chú (vd: Bạn gửi ảnh)', 'Note (e.g. Friend sending photos)', '备注（例如：朋友发送照片）'],
  'guestAccess.ttlLabel': ['Thời gian mở QR khách', 'How long the guest QR stays open', '访客二维码开启时长'],
  'guestAccess.ttlMinutes': ['Mở {minutes} phút', 'Open for {minutes} minutes', '开启 {minutes} 分钟'],
  'guestAccess.ttlDefault': [
    'Mở {minutes} phút (mặc định)',
    'Open for {minutes} minutes (default)',
    '开启 {minutes} 分钟（默认）',
  ],
  'guestAccess.enableQr': ['✨ Bật QR cho khách', '✨ Turn on guest QR', '✨ 开启访客二维码'],
  'guestAccess.autoAcceptHint': [
    'File khách gửi sẽ vào thẳng Hộp thư (có thể đổi trong Cài đặt nâng cao).',
    'Guest files go straight into the Inbox (change this in Advanced settings).',
    '访客文件将直接进入收件箱（可在高级设置中更改）。',
  ],
  'guestAccess.approvalHint': [
    'Mặc định an toàn: bạn duyệt file khách gửi trước khi đưa vào thư mục chính (đổi giới hạn trong Cài đặt nâng cao).',
    'Safe default: you approve guest files before they enter the main folder (change limits in Advanced settings).',
    '安全默认：访客文件进入主文件夹前需经您批准（可在高级设置中更改限制）。',
  ],
  'guestAccess.qrAlt': ['Mã QR cho khách gửi file', 'QR code for guests to send files', '访客发送文件二维码'],
  'guestAccess.scanHint': [
    'Cho khách dùng Camera điện thoại quét mã QR này (cùng Wi-Fi nhà). Mã sẽ tự đóng khi hết giờ.',
    'Have guests scan this QR code with their phone Camera (same home Wi-Fi). It closes automatically when time runs out.',
    '请访客用手机相机扫描此二维码（同一家庭 Wi-Fi）。到期后将自动关闭。',
  ],
  'guestAccess.qrOnceHint': [
    '🔑 Vì an toàn, mã QR này chỉ hiện một lần — nếu đóng đi bạn có thể tạo mã mới.',
    '🔑 For safety, this QR code is shown only once — if you close it, you can create a new one.',
    '🔑 出于安全，此二维码仅显示一次——关闭后可重新创建。',
  ],
  'guestAccess.copyLink': ['📋 Sao chép đường link', '📋 Copy link', '📋 复制链接'],
  'guestAccess.hideQr': ['Ẩn QR', 'Hide QR', '隐藏二维码'],
  'guestAccess.confirmTurnOffQr': ['Xác nhận tắt QR', 'Confirm turning off QR', '确认关闭二维码'],
  'guestAccess.confirmTurnOff': ['Xác nhận tắt', 'Confirm turn off', '确认关闭'],
  'guestAccess.turnOffQr': ['🚫 Tắt / Thu hồi QR', '🚫 Turn off / revoke QR', '🚫 关闭 / 撤销二维码'],
  'guestAccess.pendingTitle': ['🛡️ Chờ bạn duyệt ({count})', '🛡️ Waiting for your approval ({count})', '🛡️ 等待您批准（{count}）'],
  'guestAccess.pendingNotInMain': ['Chưa đưa vào thư mục chính', 'Not in the main folder yet', '尚未进入主文件夹'],
  'guestAccess.pendingEmpty': [
    'Chưa có file nào từ khách. Khi khách quét mã QR và gửi sang, file sẽ nằm chờ bạn duyệt ở đây.',
    'No guest files yet. When guests scan the QR code and send files, they will wait here for your approval.',
    '暂无访客文件。访客扫描二维码发送后，文件会在此处等待您批准。',
  ],
  'guestAccess.from': ['Từ: {detail}', 'From: {detail}', '来自：{detail}'],
  'guestAccess.dangerousWarn': [
    '⚠️ Đây là file chương trình/chạy lệnh — chỉ duyệt nhận nếu bạn tin người gửi (AirBridge VN không bao giờ tự mở).',
    '⚠️ This is a program/script file — only approve it if you trust the sender (AirBridge VN never opens it automatically).',
    '⚠️ 这是程序/脚本文件——仅在信任发送者时才批准（AirBridge VN 绝不会自动打开）。',
  ],
  'guestAccess.confirmAcceptAnyway': ['Xác nhận vẫn nhận', 'Confirm accept anyway', '确认仍要接收'],
  'guestAccess.approve': ['✅ Duyệt vào Hộp thư', '✅ Approve into Inbox', '✅ 批准进入收件箱'],
  'guestAccess.confirmDelete': ['Xác nhận xóa', 'Confirm delete', '确认删除'],
  'guestAccess.rejectDelete': ['🗑️ Từ chối & xóa', '🗑️ Reject & delete', '🗑️ 拒绝并删除'],
  'guestAccess.sessionsTitle': ['Mã QR khách đã tạo ({count})', 'Guest QR codes created ({count})', '已创建的访客二维码（{count}）'],
  'guestAccess.sessionLeft': ['🟢 Còn {time}', '🟢 {time} left', '🟢 剩余 {time}'],
  'guestAccess.sessionOff': ['Đã tắt', 'Turned off', '已关闭'],
  'guestAccess.sessionExpired': ['Hết giờ', 'Expired', '已过期'],
  'guestAccess.sessionUsage': [
    '{files}/{maxFiles} file · {used}/{maxTotal}',
    '{files}/{maxFiles} files · {used}/{maxTotal}',
    '{files}/{maxFiles} 个文件 · {used}/{maxTotal}',
  ],
  'guestAccess.revoke': ['Thu hồi', 'Revoke', '撤销'],
  'guestAccess.categoryImages': ['Ảnh', 'Photos', '照片'],
  'guestAccess.categoryVideos': ['Video', 'Videos', '视频'],
  'guestAccess.categoryDocuments': ['Tài liệu', 'Documents', '文档'],
  'guestAccess.categoryAudio': ['Âm thanh', 'Audio', '音频'],
  'guestAccess.categoryArchives': ['File nén', 'Archives', '压缩文件'],
  'guestAccess.categoryOther': ['Khác', 'Other', '其他'],
  'guestAccess.toastOpened': [
    'Đã mở mã QR cho khách — cho khách quét mã ngay nhé',
    'Guest QR code is open — have guests scan it now',
    '访客二维码已开启——请访客立即扫码',
  ],
  'guestAccess.toastCreateFailed': ['Không tạo được mã QR khách', 'Could not create the guest QR code', '无法创建访客二维码'],
  'guestAccess.toastRevoked': ['Đã tắt mã QR khách ngay lập tức', 'Guest QR code turned off immediately', '访客二维码已立即关闭'],
  'guestAccess.toastRevokeFailed': ['Không tắt được mã QR khách', 'Could not turn off the guest QR code', '无法关闭访客二维码'],
  'guestAccess.toastApproved': [
    'Đã nhận file của khách vào Hộp thư PC ✅',
    'Guest file received into the PC Inbox ✅',
    '访客文件已进入电脑收件箱 ✅',
  ],
  'guestAccess.toastApproveFailed': ['Không duyệt được file này', 'Could not approve this file', '无法批准此文件'],
  'guestAccess.toastRejected': ['Đã từ chối và xóa file tạm 🗑️', 'Rejected and deleted the temporary file 🗑️', '已拒绝并删除临时文件 🗑️'],
  'guestAccess.toastRejectFailed': ['Không xóa được file này', 'Could not delete this file', '无法删除此文件'],
  'guestAccess.toastJustSent': [
    '🎟️ Khách vừa gửi “{title}” — chờ bạn duyệt',
    '🎟️ A guest just sent “{title}” — waiting for your approval',
    '🎟️ 访客刚发送了“{title}”——等待您批准',
  ],
  'guestAccess.toastViewNow': ['Xem ngay', 'View now', '立即查看'],

  // Nhãn phiên lớp học + hướng dẫn giáo viên (school-session.ts).
  // Nhãn cũ tiếng Việt vẫn parse được; nhãn mới theo locale lúc tạo phiên.
  'school.labelPrefix': ['Lớp học', 'Classroom', '课堂'],
  'school.defaultClassName': ['Buổi học', 'Class session', '课堂活动'],
  'school.purposeAssignment': ['Thu bài tập', 'Collect assignments', '收作业'],
  'school.purposeAssignmentShort': ['Thu bài', 'Assignments', '作业'],
  'school.purposeClassPhotos': ['Ảnh/video lớp', 'Class photos/videos', '班级照片/视频'],
  'school.purposeClassPhotosShort': ['Ảnh lớp', 'Class photos', '班级照片'],
  'school.purposeGroupDocuments': ['Tài liệu nhóm', 'Group documents', '小组资料'],
  'school.purposeGroupDocumentsShort': ['Tài liệu nhóm', 'Group docs', '小组资料'],
  'school.guide1': [
    '1. Giáo viên/người tổ chức mở QR trên PC và chiếu hoặc gửi link trong lớp.',
    '1. The teacher/organizer opens the QR code on the PC and projects it or shares the link with the class.',
    '1. 老师/组织者在电脑上打开二维码，投屏或将链接发给全班。',
  ],
  'school.guide2': [
    '2. Học sinh quét QR bằng Camera, ghi tên học sinh/nhóm rồi chọn file để gửi. Không cần cài app.',
    '2. Students scan the QR code with the Camera, enter their student/group name, then choose files to send. No app to install.',
    '2. 学生用相机扫描二维码，填写学生/小组名称，然后选择文件发送。无需安装应用。',
  ],
  'school.guide3': [
    '3. Học sinh chỉ gửi file vào hàng chờ; không xem được file của bạn khác hay file trên PC.',
    '3. Students only send files into the approval queue; they cannot see classmates’ files or files on the PC.',
    '3. 学生只能将文件发送到等待队列；无法查看同学的文件或电脑上的文件。',
  ],
  'school.guide4': [
    '4. Giáo viên duyệt file trong AirBridge VN rồi xuất danh sách biên nhận khi kết thúc buổi.',
    '4. The teacher approves files in AirBridge VN, then exports the receipt list at the end of the session.',
    '4. 老师在 AirBridge VN 中批准文件，课程结束时导出回执清单。',
  ],
  'school.guideNote': [
    'Lưu ý: QR khách dùng cùng Wi-Fi với PC và tự hết hạn theo thời gian đã chọn.',
    'Note: the guest QR uses the same Wi-Fi as the PC and expires automatically after the selected time.',
    '注意：访客二维码与电脑使用同一 Wi-Fi，并会在所选时间后自动过期。',
  ],
  'inbox.schoolReceipts': [
    '🎓 Biên nhận lớp học ({count}) CSV',
    '🎓 Classroom receipts ({count}) CSV',
    '🎓 课堂回执（{count}）CSV',
  ],

  'section.inboxPc': ['📥 Hộp thư PC', '📥 PC Inbox', '📥 电脑收件箱'],
  'section.desktopSend': ['📤 Gửi file từ PC sang iPhone', '📤 Send files from PC to iPhone', '📤 从电脑发送文件到 iPhone'],
  'section.history': ['🕒 Lịch sử gần đây', '🕒 Recent history', '🕒 最近记录'],
  'section.diagnostics': ['🩺 Chẩn đoán kết nối', '🩺 Connection diagnostics', '🩺 连接诊断'],
  'section.settings': ['⚙️ Cài đặt', '⚙️ Settings', '⚙️ 设置'],
  'section.clipDesktopHint': [
    'Chữ iPhone gửi lên sẽ tự nằm sẵn trong bộ nhớ tạm Windows (bấm Ctrl+V để dán). Muốn gửi ngược sang iPhone, nhập bên dưới rồi bấm gửi.',
    'Text sent from iPhone lands in the Windows clipboard automatically (press Ctrl+V to paste). To send back to iPhone, type below and send.',
    'iPhone 发送的文本会自动进入 Windows 剪贴板（按 Ctrl+V 粘贴）。如需发回 iPhone，在下方输入后发送。',
  ],

  'shortcut.title': ['Phím tắt iPhone (Share Sheet 1 chạm)', 'iPhone Shortcuts (one-tap Share Sheet)', 'iPhone 快捷指令（一键分享菜单）'],
  'shortcut.hint': [
    'Tạo phím tắt để Chia sẻ → AirBridge gửi thẳng lên PC, không cần mở trang này. Sao chép địa chỉ + mã ghép nối ở dưới rồi dán vào Phím tắt theo hướng dẫn shortcuts/README.md.',
    'Create a shortcut so Share → AirBridge sends straight to the PC without opening this page. Copy the address + pairing code below into Shortcuts following shortcuts/README.md.',
    '创建快捷指令后，分享 → AirBridge 即可直达电脑，无需打开此页面。将下方地址和配对码复制到快捷指令中，步骤见 shortcuts/README.md。',
  ],
  'shortcut.step1': [
    'App Phím tắt → + → đặt tên “AirBridge Gửi lên PC”, bật Hiển thị trong bảng chia sẻ (Ảnh + Tệp).',
    'Shortcuts app → + → name it “AirBridge Send to PC”, enable Show in Share Sheet (Images + Files).',
    '快捷指令 App → + → 命名为“AirBridge 发送到电脑”，开启在分享菜单中显示（图像 + 文件）。',
  ],
  'shortcut.step2': [
    'Thêm action Lấy nội dung của URL: dán URL gửi file ở dưới, POST, Biểu mẫu trường file = Đầu vào phím tắt.',
    'Add Get Contents of URL: paste the upload URL below, POST, Form field file = Shortcut Input.',
    '添加“获取 URL 内容”：粘贴下方上传 URL，POST，表单字段 file = 快捷指令输入。',
  ],
  'shortcut.step3': [
    'Tiêu đề (Headers): Authorization = Bearer + mã ghép nối (bấm sao chép ở dưới, dán ngay sau chữ Bearer và một khoảng trắng).',
    'Headers: Authorization = Bearer + pairing code (copy below, paste right after “Bearer ”).',
    '标头：Authorization = Bearer + 配对码（复制下方内容，粘贴在“Bearer ”之后）。',
  ],
  'shortcut.copyAddress': ['📋 Sao chép địa chỉ máy chủ', '📋 Copy server address', '📋 复制服务器地址'],
  'shortcut.copyToken': ['📋 Sao chép mã ghép nối cho Phím tắt', '📋 Copy pairing code for Shortcuts', '📋 复制快捷指令配对码'],
  'shortcut.upload': ['URL gửi file/ảnh (Share Sheet)', 'Upload file/photo URL (Share Sheet)', '上传文件/照片 URL（分享菜单）'],
  'shortcut.clipboard': ['URL clipboard hai chiều', 'Two-way clipboard URL', '双向剪贴板 URL'],
  'shortcut.openUrl': ['URL mở link trên PC', 'Open link on PC URL', '在电脑打开链接 URL'],
  'shortcut.camera': ['URL chụp gửi thẳng lên PC', 'Camera-to-PC URL', '拍照直达电脑 URL'],
  'shortcut.tokenWarn': [
    'Giữ bí mật mã ghép nối — ai có mã này đều gửi được file/chữ lên PC của bạn. Lộ mã thì thu hồi thiết bị trên PC rồi ghép đôi lại.',
    'Keep the pairing code secret — anyone with it can send files/text to your PC. If it leaks, revoke this device on the PC and pair again.',
    '请保密配对码——任何持有它的人都能向您的电脑发送文件/文本。如泄露，请在电脑上撤销此设备并重新配对。',
  ],
  'dlLink.title': ['🔗 Link tải cho khách (hết hạn)', '🔗 Guest download link (expiring)', '🔗 访客下载链接（会过期）'],
  'dlLink.hint': [
    'Khách cầm link/QR tải đúng file này trong Wi-Fi nhà, không cần ghép đôi và không xem được gì khác. Link tự hết hạn, giới hạn lượt tải, thu hồi được bất cứ lúc nào.',
    'Anyone with the link/QR can download only this file over home Wi-Fi — no pairing, nothing else visible. The link expires, limits downloads, and can be revoked anytime.',
    '持有链接/二维码的人只能通过家庭 Wi-Fi 下载这一个文件——无需配对，看不到其他内容。链接会过期、限制下载次数，可随时撤销。',
  ],
  'dlLink.ttl': ['Hết hạn sau (phút)', 'Expires after (minutes)', '过期时间（分钟）'],
  'dlLink.maxDownloads': ['Số lượt tải tối đa', 'Max downloads', '最多下载次数'],
  'dlLink.create': ['Tạo link tải', 'Create download link', '创建下载链接'],
  'dlLink.revoke': ['Thu hồi link', 'Revoke link', '撤销链接'],
  'dlLink.qrAlt': ['Mã QR link tải cho khách', 'QR code for guest download link', '访客下载链接二维码'],
  'dlLink.expires': [
    'Hết hạn lúc {time} · tối đa {count} lượt tải',
    'Expires at {time} · up to {count} downloads',
    '{time} 过期 · 最多下载 {count} 次',
  ],
  'dlLink.active': [
    'Link đang hoạt động: hết hạn {time} · còn {left} lượt',
    'Active link: expires {time} · {left} downloads left',
    '有效链接：{time} 过期 · 还可下载 {left} 次',
  ],
  'dlLink.button': ['🔗 Link tải khách', '🔗 Guest link', '🔗 访客链接'],
  'dlLink.error': ['Chưa tạo được link tải — thử lại.', 'Could not create the download link — retry.', '无法创建下载链接——请重试。'],
  'wakeLock.active': [
    '🔆 Đang giữ màn hình sáng trong lúc truyền file — đừng khóa máy.',
    '🔆 Keeping the screen awake while transferring — please do not lock the device.',
    '🔆 传输期间保持屏幕常亮——请勿锁屏。',
  ],
  'wakeLock.hint': [
    'Giữ AirBridge mở trên màn hình trong lúc gửi/tải để tránh khóa máy giữa chừng.',
    'Keep AirBridge open on screen while sending/downloading to avoid the device locking mid-transfer.',
    '发送/下载时请保持 AirBridge 在屏幕上打开，避免中途锁屏。',
  ],
  'autostart.title': ['🚀 Tự khởi động cùng Windows', '🚀 Start automatically with Windows', '🚀 随 Windows 自动启动'],
  'autostart.hint': [
    'Mặc định TẮT. Bật thì app AirBridge trên máy tính tự chạy khi đăng nhập Windows (chỉ app desktop; mở trang web này không tự khởi động được).',
    'Off by default. When on, the AirBridge desktop app starts when you sign in to Windows (desktop app only; this web page cannot start itself).',
    '默认关闭。开启后，AirBridge 桌面应用会在登录 Windows 时自动启动（仅桌面应用；此网页无法自启动）。',
  ],
  'update.title': ['🔄 Kiểm tra bản mới', '🔄 Check for updates', '🔄 检查更新'],
  'update.hint': [
    'Mặc định chỉ kiểm tra khi bạn bấm (gọi GitHub Releases); có thể bật tự kiểm tra 1 lần/ngày ở dưới. Có bản mới, app tải Setup và đối chiếu SHA-256 rồi bạn tự mở file cài — AirBridge không tự chạy cài đặt.',
    'By default only checks when you tap (calls GitHub Releases); optional auto-check once a day below. When a newer version exists, the app downloads Setup and verifies its SHA-256, then you open the installer yourself — AirBridge never runs it.',
    '默认仅在您点击时检查（调用 GitHub Releases）；可在下方开启每天自动检查一次。有新版时，应用会下载 Setup 并核对 SHA-256，然后由您自行打开安装——AirBridge 不会自动运行安装程序。',
  ],
  'update.checking': ['Đang kiểm tra…', 'Checking…', '正在检查…'],
  'update.latest': ['Bạn đang dùng bản mới nhất (v{version}).', 'You are on the latest version (v{version}).', '您已使用最新版本（v{version}）。'],
  'update.available': [
    'Đã có bản v{latest} (bạn đang dùng v{current}).',
    'Version v{latest} is available (you are on v{current}).',
    '已有 v{latest} 版本（您正在使用 v{current}）。',
  ],
  'update.openRelease': ['Mở trang tải về', 'Open download page', '打开下载页面'],
  'update.error': [
    'Chưa kiểm tra được bản mới (mạng/GitHub không phản hồi) — thử lại khi có mạng.',
    'Could not check for updates (network/GitHub unreachable) — retry when online.',
    '无法检查更新（网络/GitHub 无响应）——请联网后重试。',
  ],
  'clipSync.title': ['Tự đồng bộ clipboard hai máy', 'Auto-sync clipboard between devices', '在设备间自动同步剪贴板'],
  'clipSync.hint': [
    'Mặc định tắt. Bật ở cả điện thoại và PC: sao chép ở máy này sẽ tự sang máy kia (tối đa 20.000 ký tự). Trên iPhone chỉ đồng bộ khi AirBridge đang mở và hiện trên màn hình — iOS không cho đọc clipboard khi tab ẩn.',
    'Off by default. Enable on both phone and PC: copying on one device syncs to the other (max 20,000 characters). On iPhone it only syncs while AirBridge is open and visible — iOS blocks clipboard reads from hidden tabs.',
    '默认关闭。在手机和电脑上都开启后，在一台设备复制会自动同步到另一台（最多 20,000 字符）。在 iPhone 上仅当 AirBridge 打开且可见时同步——iOS 不允许隐藏标签页读取剪贴板。',
  ],
  'clipSync.blocked': [
    'Trình duyệt chưa cho đọc/ghi clipboard tự động — chạm vào trang rồi thử lại, hoặc kiểm tra quyền clipboard trong cài đặt trình duyệt.',
    'The browser has not allowed automatic clipboard access yet — tap the page and retry, or check clipboard permission in browser settings.',
    '浏览器尚未允许自动访问剪贴板——请点按页面后重试，或在浏览器设置中检查剪贴板权限。',
  ],
  'speed.title': ['Đo tốc độ mạng nhà (LAN)', 'Home network (LAN) speed test', '家庭网络（LAN）测速'],
  'speed.hint': [
    'Đo thật trên thiết bị và mạng này với payload 8 MiB mỗi chiều, không ghi đĩa. Kết quả chỉ đúng cho lúc đo.',
    'Measured for real on this device and network with an 8 MiB payload each way, nothing written to disk. Results reflect this moment only.',
    '在本设备与当前网络上实测，每方向 8 MiB，不写入磁盘。结果仅代表测量时刻。',
  ],
  'speed.run': ['🚀 Đo tốc độ', '🚀 Run speed test', '🚀 开始测速'],
  'speed.cancel': ['Hủy đo', 'Cancel test', '取消测速'],
  'speed.downloading': ['Đang đo tải xuống… {pct}%', 'Measuring download… {pct}%', '正在测下载… {pct}%'],
  'speed.uploading': ['Đang đo tải lên…', 'Measuring upload…', '正在测上传…'],
  'speed.result': [
    '⬇ Tải xuống {down} · ⬆ Tải lên {up} (đo trên thiết bị/mạng này)',
    '⬇ Download {down} · ⬆ Upload {up} (measured on this device/network)',
    '⬇ 下载 {down} · ⬆ 上传 {up}（在本设备/网络上实测）',
  ],
  'speed.error': ['Đo tốc độ thất bại — kiểm tra kết nối tới PC rồi thử lại.', 'Speed test failed — check the connection to the PC and retry.', '测速失败——请检查与电脑的连接后重试。'],
  'route.title': ['Tự chọn đường nhanh nhất', 'Auto fastest route', '自动选择最快线路'],
  'route.hint': ['Đo thật tốc độ mạng nhà (LAN) và độ trễ relay khác mạng, rồi gợi ý đường nhanh hơn. Không suy ra tốc độ relay từ độ trễ.', 'Measures real home-network (LAN) speed and remote-relay latency, then recommends the faster route. Relay throughput is never guessed from latency.', '实测家庭网络（LAN）速度与远程中继延迟，再推荐更快线路。不会由延迟推测中继吞吐。'],
  'route.run': ['🧭 Đo và chọn đường', '🧭 Measure and choose route', '🧭 测速并选线路'],
  'route.measuring': ['Đang đo LAN + relay…', 'Measuring LAN + relay…', '正在测 LAN + 中继…'],
  'route.lan': ['Cùng Wi-Fi (LAN): {value}', 'Same Wi-Fi (LAN): {value}', '同一 Wi-Fi（LAN）：{value}'],
  'route.relay': ['Khác mạng (relay): độ trễ {value}', 'Remote (relay): latency {value}', '异地（中继）：延迟 {value}'],
  'route.unreachable': ['không tới được', 'unreachable', '无法到达'],
  'route.recommendLan': ['✅ Nên dùng Cùng Wi-Fi — nhanh và trực tiếp nhất lúc này.', '✅ Use Same Wi-Fi — fastest and most direct right now.', '✅ 建议用同一 Wi-Fi——当前最快最直接。'],
  'route.recommendRemote': ['✅ Nên dùng Khác mạng (4G) — LAN lúc này yếu/không tới được, relay phản hồi tốt.', '✅ Use Remote (4G) — LAN is weak/unreachable now and the relay responds well.', '✅ 建议用异地（4G）——当前 LAN 弱/不可达，中继响应良好。'],
  'route.applyLan': ['Chuyển sang Cùng Wi-Fi', 'Switch to Same Wi-Fi', '切换到同一 Wi-Fi'],
  'route.applyRemote': ['Chuyển sang Khác mạng (4G)', 'Switch to Remote (4G)', '切换到异地（4G）'],
  'inbox.dragOutHint': ['Kéo thẻ file này thả vào Explorer/app Windows khác để lấy file.', 'Drag this file card into Explorer or another Windows app to get the file.', '将此文件卡片拖到资源管理器或其他 Windows 应用即可获取文件。'],
  'install.title': ['Cài AirBridge lên màn hình chính', 'Add AirBridge to your Home Screen', '将 AirBridge 添加到主屏幕'],
  'install.androidHint': [
    'Cài như một ứng dụng để mở nhanh, không cần tìm lại địa chỉ mỗi lần.',
    'Install it like an app for quick access, no need to find the address again.',
    '像应用一样安装，快速打开，无需每次重新查找地址。',
  ],
  'install.iosSteps': [
    'Trong Safari: chạm nút Chia sẻ ⬆️ ở thanh dưới, rồi chọn “Thêm vào Màn hình chính”.',
    'In Safari: tap the Share button ⬆️ in the bottom bar, then choose “Add to Home Screen”.',
    '在 Safari 中：点按底部工具栏的分享按钮 ⬆️，然后选择“添加到主屏幕”。',
  ],
  'install.button': ['📲 Cài ngay', '📲 Install now', '📲 立即安装'],
  'install.dismiss': ['Ẩn gợi ý cài đặt', 'Dismiss install suggestion', '隐藏安装提示'],
  'device.rename': ['✏️ Đổi tên', '✏️ Rename', '✏️ 重命名'],
  'device.renameSave': ['Lưu tên', 'Save name', '保存名称'],
  'device.renameLabel': ['Tên thiết bị mới', 'New device name', '新设备名称'],
  'device.lastSeen': ['Hoạt động {time}', 'Last seen {time}', '最近活动 {time}'],
  'queue.aggregate': [
    'Đang gửi {count} file cùng lúc · tổng tốc độ {speed} · còn khoảng {eta}',
    'Sending {count} files at once · total {speed} · about {eta} left',
    '正在同时发送 {count} 个文件 · 总速度 {speed} · 约还需 {eta}',
  ],
  'preview.btnImage': ['👁️ Xem ảnh', '👁️ View image', '👁️ 查看图片'],
  'preview.btnVideo': ['▶️ Xem video', '▶️ Play video', '▶️ 播放视频'],
  'preview.btnAudio': ['🎵 Nghe', '🎵 Play audio', '🎵 播放音频'],
  'preview.btnPdf': ['📄 Xem PDF', '📄 View PDF', '📄 预览 PDF'],
  'preview.btnText': ['👁️ Xem trước', '👁️ Preview', '👁️ 预览'],
  'preview.download': ['⬇ Tải', '⬇ Download', '⬇ 下载'],
  'preview.closeLabel': ['Đóng xem trước', 'Close preview', '关闭预览'],
  'preview.closeBtn': ['✕ Đóng', '✕ Close', '✕ 关闭'],
  'preview.loading': ['Đang mở xem trước…', 'Loading preview…', '正在加载预览…'],
  'preview.errorFallback': [
    'Bạn vẫn có thể bấm ⬇ Tải ở góc trên để lưu file về máy.',
    'You can still click ⬇ Download above to save the file.',
    '您仍可点击上方 ⬇ 下载 将文件保存到设备。',
  ],
  'preview.mediaError': [
    'Trình duyệt không phát được định dạng này (hoặc kết nối bị ngắt). Hãy thử bấm Tải về máy.',
    'This browser cannot play this media format (or the connection dropped). Try downloading the file.',
    '浏览器无法播放此格式（或连接已中断），请尝试下载文件。',
  ],
  'preview.largeMediaWarn': [
    'File lớn ({size}) — chỉ nạp thông tin đầu (metadata) qua Range, chưa tải cả file cho đến khi bạn bấm phát.',
    'Large file ({size}) — only metadata is loaded via HTTP Range; the full file is not preloaded until playback.',
    '大文件（{size}）——仅通过 Range 加载元数据，不会预先下载整个文件。',
  ],
  'preview.largePdfWarn': [
    'PDF lớn ({size}) — chưa tự tải để tiết kiệm băng thông Wi-Fi. Bạn có thể bấm Mở xem PDF hoặc Tải về máy.',
    'Large PDF ({size}) — not preloaded automatically to save bandwidth. Open PDF preview or Download instead.',
    '大号 PDF（{size}）——为节省流量未自动加载。您可以点击打开 PDF 预览或直接下载。',
  ],
  'preview.loadPdfBtn': ['📄 Mở xem PDF ({size})', '📄 Load PDF preview ({size})', '📄 加载 PDF 预览（{size}）'],
  'preview.pdfOpenTab': ['↗ Mở PDF ở tab mới', '↗ Open PDF in new tab', '↗ 在新标签页打开 PDF'],
  'preview.pdfMobileHint': [
    'Mẹo: nếu trình duyệt chỉ hiện trang đầu PDF, hãy bấm “Mở PDF ở tab mới” hoặc Tải về máy.',
    'Tip: if your browser only renders the first page inline, tap “Open PDF in new tab” or Download.',
    '提示：若浏览器内嵌仅显示第一页，请点击“在新标签页打开 PDF”或下载查看。',
  ],
  'preview.footerLan': ['Xem trước trực tiếp trong Wi-Fi nhà', 'Direct preview over home Wi-Fi', '通过家庭 Wi-Fi 直接预览'],
  'preview.footerEsc': ['Nhấn Esc hoặc chạm nền tối để đóng', 'Press Esc or tap backdrop to close', '按 Esc 或点击背景关闭'],

  'inbox.selectBtn': ['☑️ Chọn nhiều', '☑️ Select', '☑️ 多选'],
  'inbox.downloadZip': ['📦 Tải ZIP ({count})', '📦 Download ZIP ({count})', '📦 打包下载 ZIP ({count})'],
  'inbox.zipping': ['⏳ Đang nén ZIP…', '⏳ Creating ZIP…', '⏳ 正在打包 ZIP…'],
  'inbox.zipDone': ['Đã tạo & tải {name} ({count} file)', 'Downloaded {name} ({count} files)', '已打包下载 {name}（{count} 个文件）'],
  'inbox.zipDoneSkipped': [
    'Đã tạo & tải {name} ({count} file, bỏ qua {skipped} mục không tải được)',
    'Downloaded {name} ({count} files, skipped {skipped} unavailable item(s))',
    '已打包下载 {name}（{count} 个文件，已跳过 {skipped} 个不可用项目）',
  ],
  'inbox.zipError': [
    'Không tạo được file ZIP — hãy kiểm tra kết nối rồi thử lại',
    'Could not create ZIP archive — check your connection and retry',
    '无法创建 ZIP 压缩包——请检查连接后重试',
  ],
  'inbox.offloadTitle': ['Bản sao đã xác minh trên PC', 'Verified copy on PC', '已在电脑上验证的副本'],
  'inbox.offloadBody': [
    '{count} ảnh/video đã verified trên PC · tổng tệp đã nhận {size}. Không phải dung lượng iPhone chắc chắn trống thêm.',
    '{count} verified photos/videos are on this PC · received files total {size}. This is not guaranteed extra free iPhone space.',
    '{count} 张已验证照片/视频已在电脑上 · 已接收文件共 {size}。这不保证 iPhone 实际新增可用空间。',
  ],
  'inbox.offloadDetail': [
    'Ảnh chụp màn hình: {shots} · Video lớn: {videos} · Bản trùng không cộng dồn: {dupes}. Safari có thể đã chuyển mã khi chọn ảnh; chỉ xoá sau khi kiểm tra bản PC và iCloud Photos. AirBridge không tự xoá iPhone.',
    'Screenshots: {shots} · Large videos: {videos} · Duplicate copies not double-counted: {dupes}. Delete only after checking the PC copies; AirBridge never deletes from iPhone.',
    '截图：{shots} · 大视频：{videos} · 重复副本不重复计算：{dupes}。请先检查电脑副本再删除；AirBridge 不会自动删除 iPhone 文件。',
  ],
  'inbox.offloadReceipt': ['Tải biên nhận an toàn', 'Download safety receipt', '下载安全回执'],
  'inbox.creatorPack': ['Tải gói đăng bài', 'Download creator pack', '下载发布素材包'],
  'inbox.copyCaption': ['Chép caption', 'Copy caption', '复制文案'],
  'inbox.shootSessions': [
    'Buổi chụp ({count} buổi, hiện 3 buổi gần nhất)',
    'Shoot sessions ({count} sessions, showing latest 3)',
    '拍摄场次（共 {count} 场，显示最近 3 场）',
  ],
  'inbox.shootSessionSummary': [
    '{photos} ảnh · {videos} video · {size}',
    '{photos} photos · {videos} videos · {size}',
    '{photos} 张照片 · {videos} 个视频 · {size}',
  ],
  'inbox.storageGoal': ['Mục tiêu', 'Goal', '目标'],
  'inbox.copySessionCaption': ['Chép caption buổi này', 'Copy this session caption', '复制本场文案'],
  'inbox.downloadSessionZip': ['Tải ZIP buổi này', 'Download this session ZIP', '下载本场 ZIP'],
  'inbox.shootPlan': ['Tải kế hoạch buổi chụp', 'Download shoot-session plan', '下载拍摄场次计划'],
  'inbox.burstTitle': [
    'Rà soát ảnh chụp liên tục ({groups} cụm · {count} ảnh ứng viên · {size})',
    'Review burst photos ({groups} groups · {count} candidates · {size})',
    '检查连拍照片（{groups} 组 · {count} 张候选 · {size}）',
  ],
  'inbox.burstBody': [
    'Gợi ý từ tên file tuần tự, dung lượng và thời gian nhận gần nhau — AirBridge không xem nội dung ảnh, không khẳng định ảnh giống nhau. Mở từng ảnh trước khi xoá.',
    'Suggested from sequential filenames, similar sizes and close received times — AirBridge does not inspect image contents or claim photos are duplicates. Open each photo before deleting.',
    '仅根据连续文件名、相近大小和接收时间推测——AirBridge 不查看图片内容，也不声称照片重复。删除前请逐张打开检查。',
  ],
  'inbox.burstKeeper': [
    'Gợi ý xem/giữ trước: {name} · rà soát {count} ảnh ({size})',
    'Suggested keeper to review first: {name} · review {count} photos ({size})',
    '建议先查看/保留：{name} · 检查 {count} 张（{size}）',
  ],
  'inbox.burstPlan': ['Tải kế hoạch rà soát ảnh liên tục', 'Download burst-review plan', '下载连拍检查计划'],
  'inbox.privacyTitle': [
    'Kiểm tra riêng tư trước khi chia sẻ: {count} dấu hiệu nhạy cảm',
    'Privacy check before sharing: {count} sensitive signals',
    '分享前隐私检查：{count} 个敏感信号',
  ],
  'inbox.privacyBody': [
    'Caption/tên file/link có thể chứa email, SĐT, mã xác thực, dãy số dài hoặc token trong link. Bản chia sẻ an toàn ẩn các giá trị tìm thấy, bỏ đường dẫn PC và query/fragment; vẫn phải kiểm tra nội dung ảnh/video và EXIF/GPS.',
    'Captions, filenames or links may contain email, phone, verification codes, long numbers or link tokens. The safe-share version hides found values and removes PC paths and query/fragments; still check image/video contents and EXIF/GPS.',
    '文案、文件名或链接可能包含邮箱、电话、验证码、长数字或链接令牌。安全分享版会隐藏已发现的值并移除电脑路径与查询/片段；仍需检查图片/视频内容和 EXIF/GPS。',
  ],
  'inbox.safeSharePack': ['Tải gói chia sẻ an toàn', 'Download safe-share pack', '下载安全分享包'],
  'inbox.localRecap': [
    'Tổng kết local: {sessions} buổi · {photos} ảnh · {videos} video · {size}',
    'Local recap: {sessions} sessions · {photos} photos · {videos} videos · {size}',
    '本地总结：{sessions} 场 · {photos} 张照片 · {videos} 个视频 · {size}',
  ],
  'inbox.downloadLocalRecap': ['Tải tổng kết local', 'Download local recap', '下载本地总结'],
  'inbox.deadlineTitle': [
    'Radar hạn việc ({count} hạn từ ghi chú)',
    'Deadline radar ({count} deadlines from notes)',
    '截止日期雷达（笔记中有 {count} 个期限）',
  ],
  'inbox.deadlineBody': [
    'Chỉ nhận ngày/giờ ghi rõ trong ghi chú chữ; kiểm tra lại trước khi thêm vào lịch. AirBridge không tự thêm lịch.',
    'Only explicit dates/times in text notes are detected; check them before adding to your calendar. AirBridge does not add calendar events automatically.',
    '仅识别文字笔记中明确写出的日期/时间；加入日历前请核对。AirBridge 不会自动添加日历事件。',
  ],
  'inbox.deadlineOverdue': ['Đã quá hạn', 'Overdue', '已逾期'],
  'inbox.downloadDeadlineIcs': ['Tải lịch .ics', 'Download .ics calendar', '下载 .ics 日历'],
  'inbox.studyTitle': [
    'Gói học tập ({count} mục đã xếp môn · {unknown} chưa rõ)',
    'Study pack ({count} classified items · {unknown} unknown)',
    '学习包（已分类 {count} 项 · 未知 {unknown} 项）',
  ],
  'inbox.studyBody': [
    'Chỉ xếp theo tiêu đề/nội dung chữ tường minh, không OCR và không xem nội dung ảnh. Mục chưa rõ môn không bị đoán.',
    'Classified only from explicit titles/text, with no OCR or image-content inspection. Unknown items are not guessed.',
    '仅根据明确的标题/文字分类，不使用 OCR，也不查看图片内容。未知项目不会被猜测。',
  ],
  'inbox.studyGroup': [
    '{subject}: {count} mục · {size} · {deadlines} hạn',
    '{subject}: {count} items · {size} · {deadlines} deadlines',
    '{subject}：{count} 项 · {size} · {deadlines} 个期限',
  ],
  'inbox.downloadStudyPack': ['Tải gói học tập', 'Download study pack', '下载学习包'],
  'inbox.copyStudySummary': ['Chép tóm tắt học tập', 'Copy study summary', '复制学习摘要'],
  'inbox.examTitle': [
    'Mùa thi ({overdue} quá hạn · {upcoming} sắp tới trong 14 ngày)',
    'Exam week ({overdue} overdue · {upcoming} upcoming in 14 days)',
    '考试周（逾期 {overdue} · 14 天内 {upcoming}）',
  ],
  'inbox.examBody': [
    'Chỉ từ hạn ghi rõ trong ghi chú, xếp theo môn khi tiêu đề đủ rõ. Không ẩn mục, không tự thêm lịch.',
    'Only from explicit note deadlines, grouped by subject when clear. Nothing is hidden and no calendar is written.',
    '仅来自笔记中明确的期限，科目明确时才分组。不隐藏项目，也不写入日历。',
  ],
  'inbox.downloadExamChecklist': ['Tải checklist mùa thi', 'Download exam checklist', '下载考试清单'],
  'inbox.copyExamSummary': ['Chép tóm tắt mùa thi', 'Copy exam summary', '复制考试摘要'],
  'inbox.importGuardTitle': [
    'Import Guard ({flagged} file cần xem lại / {total} file)',
    'Import Guard ({flagged} files to review / {total} files)',
    'Import Guard（需查看 {flagged} / {total} 个文件）',
  ],
  'inbox.importGuardBody': [
    'Trùng {duplicate} · SHA không khớp {mismatch} · chưa xác minh {unverified} · nguy hiểm {dangerous} · cách ly {quarantined} · video lớn {largeVideo}. Chỉ báo cáo, không tự mở/xoá.',
    'Duplicates {duplicate} · SHA mismatch {mismatch} · unverified {unverified} · dangerous {dangerous} · quarantined {quarantined} · large videos {largeVideo}. Report only; nothing is opened or deleted.',
    '重复 {duplicate} · SHA 不符 {mismatch} · 未验证 {unverified} · 危险 {dangerous} · 隔离 {quarantined} · 大视频 {largeVideo}。仅报告，不打开/删除。',
  ],
  'inbox.downloadImportGuard': ['Tải báo cáo Import Guard', 'Download Import Guard report', '下载 Import Guard 报告'],
  'inbox.selectDuplicateCopies': [
    'Chọn {count} bản sao trùng ({size} trên PC)',
    'Select {count} duplicate copies ({size} on PC)',
    '选择 {count} 个重复副本（PC 上 {size}）',
  ],
  'inbox.duplicateRescueNote': [
    'Giữ bản verified cũ nhất; chỉ chọn sẵn để rà soát, xoá vẫn qua xác nhận hàng loạt. Dung lượng là trên PC, không phải iPhone trống thêm.',
    'Keeps the oldest verified original; only preselects for review, deletion still uses bulk confirmation. Bytes are on PC, not iPhone free space.',
    '保留最早的已验证原件；仅预选供查看，删除仍需批量确认。容量是 PC 上的，不是 iPhone 可用空间。',
  ],
  'inbox.storageForecastTitle': [
    'Dự báo dung lượng PC ({size} verified · {span} ngày quan sát)',
    'PC storage forecast ({size} verified · {span} observed days)',
    'PC 容量预测（已验证 {size} · 观察 {span} 天）',
  ],
  'inbox.storageForecastBody': [
    'Ước lượng từ file verified đã nhận trên PC, không phải dung lượng trống iPhone và không phải lời hứa.',
    'Estimated from verified files received on PC, not iPhone free space and not a promise.',
    '根据 PC 上已接收的已验证文件估算，不是 iPhone 可用空间，也不是承诺。',
  ],
  'inbox.storageForecastInsufficient': [
    'Chưa đủ lịch sử (cần ít nhất 2 ngày có file verified) nên chưa ước lượng ngày đạt mục tiêu.',
    'Not enough history (need verified files on at least 2 days), so no target-date estimate yet.',
    '历史不足（至少需要 2 天有已验证文件），暂不估算达标日期。',
  ],
  'inbox.storageGoalReached': ['{goal} GiB: đã đạt', '{goal} GiB: reached', '{goal} GiB：已达到'],
  'inbox.storageGoalDays': [
    '{goal} GiB: khoảng {min}–{max} ngày',
    '{goal} GiB: about {min}–{max} days',
    '{goal} GiB：约 {min}–{max} 天',
  ],
  'inbox.shortcutsTitle': ['Phím tắt Hộp thư', 'Inbox shortcuts', '收件箱快捷键'],
  'inbox.captionBankTitle': [
    'Caption Bank ({count} caption · {duplicates} trùng · {hashtags} hashtag)',
    'Caption Bank ({count} captions · {duplicates} duplicates · {hashtags} hashtags)',
    'Caption Bank（{count} 条 · 重复 {duplicates} · 标签 {hashtags}）',
  ],
  'inbox.captionBankBody': [
    'Khử trùng caption, trích hashtag/mention. Bản an toàn ẩn email/SĐT/OTP/link nhạy cảm tìm thấy; hashtag vẫn có thể lộ người/nơi chốn.',
    'Deduped captions with hashtags/mentions. Safe copy redacts detected email/phone/OTP/sensitive links; hashtags may still identify people/places.',
    '去重文案并提取标签/提及。安全复制会隐藏检测到的邮箱/电话/OTP/敏感链接；标签仍可能暴露人物/地点。',
  ],
  'inbox.copySafeCaption': ['Chép caption an toàn', 'Copy safe caption', '复制安全文案'],
  'inbox.copyOriginalCaption': ['Chép bản gốc', 'Copy original', '复制原文'],
  'inbox.confirmOriginalCaption': ['Bấm nữa để chép bản gốc', 'Click again to copy original', '再点一次复制原文'],
  'inbox.copyHashtags': ['Chép hashtag', 'Copy hashtags', '复制标签'],
  'inbox.burstCompare': ['So sánh ảnh', 'Compare photos', '对比照片'],
  'inbox.burstCompareTitle': ['So sánh ảnh chụp liên tục', 'Compare burst photos', '对比连拍照片'],
  'inbox.burstCompareBody': [
    'Hiện tối đa 4 ảnh đầu cụm. HEIC có thể không xem trước được trên trình duyệt này; AirBridge không tự tải/xoá.',
    'Showing up to the first 4 cluster photos. HEIC may not preview in this browser; AirBridge does not auto-download/delete.',
    '最多显示该组前 4 张。HEIC 可能无法在此浏览器预览；AirBridge 不会自动下载/删除。',
  ],
  'inbox.previewUnavailable': ['Không xem trước được', 'Preview unavailable', '无法预览'],
  'inbox.close': ['Đóng', 'Close', '关闭'],
  'inbox.guestRecapTitle': [
    'Tường sự kiện ({total} file khách · {photos} ảnh · {videos} video)',
    'Guest wall ({total} guest files · {photos} photos · {videos} videos)',
    '活动墙（访客文件 {total} · 照片 {photos} · 视频 {videos}）',
  ],
  'inbox.downloadGuestRecap': ['Tải tổng kết tường sự kiện', 'Download guest recap', '下载活动墙总结'],
  'inbox.copyGuestThanks': ['Chép lời cảm ơn mẫu', 'Copy thank-you template', '复制感谢模板'],
  'inbox.diaryTitle': [
    'Nhật ký truyền file ({rows} dòng theo ngày/nguồn/loại)',
    'Transfer diary ({rows} rows by day/source/category)',
    '传输日记（按天/来源/类型 {rows} 行）',
  ],
  'inbox.downloadDiary': ['Tải nhật ký CSV', 'Download diary CSV', '下载日记 CSV'],
  'inbox.renamePlanTitle': [
    'Kế hoạch đổi tên ({count} file · {collisions} trùng trong kế hoạch)',
    'Rename plan ({count} files · {collisions} plan collisions)',
    '重命名计划（{count} 个文件 · 计划内重名 {collisions}）',
  ],
  'inbox.renamePlanBody': [
    'Chỉ xuất kế hoạch tên mới theo ngày/môn/loại; AirBridge không đổi tên file nào.',
    'Exports a proposed-name plan by date/subject/category only; AirBridge renames nothing.',
    '仅导出按日期/科目/类型的新名称计划；AirBridge 不会重命名任何文件。',
  ],
  'inbox.downloadRenamePlan': ['Tải kế hoạch đổi tên', 'Download rename plan', '下载重命名计划'],
  'inbox.linkVaultTitle': [
    'Link Vault ({count} link · {domains} domain · {sensitive} nhạy cảm)',
    'Link Vault ({count} links · {domains} domains · {sensitive} sensitive)',
    'Link Vault（{count} 个链接 · {domains} 个域名 · 敏感 {sensitive}）',
  ],
  'inbox.copySafeLink': ['Chép link an toàn', 'Copy safe link', '复制安全链接'],
  'inbox.checklistTitle': [
    'Checklist ghi chú ({count} việc chưa xong · {done} đã xong)',
    'Note checklist ({count} open · {done} done)',
    '笔记清单（未完成 {count} · 已完成 {done}）',
  ],
  'inbox.downloadChecklist': ['Tải checklist .md', 'Download checklist .md', '下载清单 .md'],
  'inbox.photoDietTitle': [
    'File verified lớn nhất ({size} trên PC)',
    'Largest verified files ({size} on PC)',
    '最大的已验证文件（PC 上 {size}）',
  ],
  'inbox.selectLargest': ['Chọn các file này để rà soát', 'Select these for review', '选择这些文件查看'],
  'inbox.weeklyRecapImage': ['Tải ảnh tổng kết tuần', 'Download weekly recap image', '下载每周总结图片'],
  'inbox.survivalTitle': ['Bộ cứu hộ offline', 'Offline survival kit', '离线救援包'],
  'inbox.downloadSurvival': ['Tải bộ cứu hộ .txt', 'Download survival kit .txt', '下载救援包 .txt'],
  'inbox.consentTitle': ['Checklist đồng ý & riêng tư', 'Consent & privacy checklist', '同意与隐私清单'],
  'inbox.downloadConsent': ['Tải checklist đồng ý', 'Download consent checklist', '下载同意清单'],
  'inbox.deviceStoryTitle': ['Câu chuyện thiết bị ({count} nguồn)', 'Device story ({count} sources)', '设备故事（{count} 个来源）'],
  'inbox.downloadDeviceStory': ['Tải câu chuyện thiết bị', 'Download device story', '下载设备故事'],
  'inbox.intelligenceToggle': ['Thẻ thông minh', 'Smart cards', '智能卡片'],
  'inbox.sortLabel': ['Sắp xếp', 'Sort', '排序'],
  'inbox.sortNewest': ['Mới nhất', 'Newest', '最新'],
  'inbox.sortOldest': ['Cũ nhất', 'Oldest', '最旧'],
  'inbox.sortLargest': ['Lớn nhất', 'Largest', '最大'],
  'inbox.sortName': ['Tên A–Z', 'Name A–Z', '名称 A–Z'],
  'inbox.presetVerified': ['Đã verified', 'Verified', '已验证'],
  'inbox.presetLarge': ['File ≥100 MB', 'Files ≥100 MB', '文件 ≥100 MB'],
  'inbox.presetGuest': ['Từ khách', 'From guests', '来自访客'],
  'inbox.presetReview': ['Cần rà soát', 'Needs review', '需要检查'],
  'inbox.densityCompact': ['Thẻ gọn', 'Compact cards', '紧凑卡片'],
  'inbox.densityComfortable': ['Thẻ thoáng', 'Comfortable cards', '宽松卡片'],
  'inbox.focusMode': ['Chế độ tập trung', 'Focus mode', '专注模式'],
  'inbox.exitFocusMode': ['Thoát tập trung', 'Exit focus', '退出专注'],
  'inbox.printPackTitle': ['Print Pack / Mục tiêu tuần / Khách gửi', 'Print pack / Weekly goal / Guest senders', '打印包 / 本周目标 / 访客发送'],
  'inbox.downloadPrintPack': ['Tải Print Pack HTML', 'Download print pack HTML', '下载打印包 HTML'],
  'inbox.downloadGuestSenders': ['Tải số mục khách gửi', 'Download guest sender counts', '下载访客发送统计'],
  'inbox.weeklyGoal': ['Tuần này: {size} verified / mục tiêu {target} GiB ({percent}%)', 'This week: {size} verified / {target} GiB goal ({percent}%)', '本周：{size} 已验证 / 目标 {target} GiB（{percent}%）'],
  'inbox.memoryLaneTitle': ['Memory Lane / Loại file / Giờ gửi', 'Memory lane / File types / Transfer hours', '回忆 / 文件类型 / 传输时段'],
  'inbox.memoryLaneBody': ['Tuần trước cùng ngày: {weekCount} file verified ({weekSize}) · Tháng trước: {monthCount} file ({monthSize})', 'Same day last week: {weekCount} verified files ({weekSize}) · Last month: {monthCount} files ({monthSize})', '上周同日：{weekCount} 个已验证文件（{weekSize}）· 上月：{monthCount} 个（{monthSize}）'],
  'inbox.downloadBackupBuddy': ['Tải Backup Buddy checklist', 'Download backup buddy checklist', '下载备份清单'],
  'inbox.quietHours': ['Giờ ít mục nhận nhất trong Hộp thư của bạn: {hours} (không phải đo tốc độ mạng)', 'Quietest received hours in your inbox: {hours} (not a network speed measurement)', '收件箱最安静时段：{hours}（不是网速测量）'],
  'inbox.healthTitle': ['Tóm tắt Hộp thư', 'Inbox summary', '收件箱摘要'],
  'inbox.healthBody': ['{verified}/{total} verified ({percent}%) · {dupes} trùng · {review} cần rà soát · điểm phụ {score}/100', '{verified}/{total} verified ({percent}%) · {dupes} duplicates · {review} needs review · secondary score {score}/100', '{verified}/{total} 已验证（{percent}%）· {dupes} 重复 · {review} 需检查 · 辅助分 {score}/100'],
  'inbox.downloadReleaseDraft': ['Tải nháp release notes', 'Download release notes draft', '下载发布说明草稿'],
  'inbox.downloadScreenshotChecklist': ['Tải checklist screenshot/máy thật', 'Download screenshot/real-device checklist', '下载截图/真机清单'],
  'inbox.presetPinned': ['Đã ghim', 'Pinned', '已固定'],
  'inbox.pinItem': ['Ghim mục này', 'Pin this item', '固定此项'],
  'inbox.unpinItem': ['Bỏ ghim mục này', 'Unpin this item', '取消固定'],
  'inbox.saveView': ['Lưu view hiện tại', 'Save current view', '保存当前视图'],
  'inbox.savedViews': ['View đã lưu (chỉ trong trình duyệt này)', 'Saved views (this browser only)', '已保存视图（仅此浏览器）'],
  'inbox.clearLocalData': ['Xóa dữ liệu local Hộp thư', 'Clear inbox local data', '清除收件箱本地数据'],
  'inbox.clearLocalConfirm': ['Xóa ghim/view/tùy chọn local? Không xóa file trên PC.', 'Clear local pins/views/preferences? PC files are not deleted.', '清除本地固定/视图/偏好？不会删除 PC 文件。'],
  'inbox.emptyPinned': ['Chưa ghim mục nào — bấm ☆ trên thẻ file để ghim.', 'No pinned items yet — tap ☆ on a file card to pin it.', '尚无固定项 — 点击文件卡上的 ☆ 固定。'],
  'inbox.shortcutsBody': [
    'j/k: thẻ tiếp/trước · x: chọn/bỏ chọn · p: ghim/bỏ ghim · g: gập/mở thẻ thông minh · /: tìm kiếm · ?: trợ giúp · Esc: đóng',
    'j/k: next/previous card · x: toggle selection · p: pin/unpin · g: toggle smart cards · /: search · ?: help · Esc: close',
    'j/k：下一/上一卡片 · x：选择/取消 · p：固定/取消固定 · g：折叠/展开智能卡片 · /：搜索 · ?：帮助 · Esc：关闭',
  ],
} as const;

export type MessageKey = keyof typeof RAW;
export const MESSAGE_KEYS = Object.keys(RAW) as MessageKey[];

const LOCALE_INDEX: Record<Locale, 0 | 1 | 2> = { vi: 0, en: 1, 'zh-CN': 2 };

export function translate(
  locale: Locale,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  let text: string = RAW[key][LOCALE_INDEX[locale]];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}

/** Toàn bộ chuỗi của một ngôn ngữ (test kiểm đủ khóa/placeholder). */
export function messagesFor(locale: Locale): Record<MessageKey, string> {
  const out = {} as Record<MessageKey, string>;
  for (const key of MESSAGE_KEYS) out[key] = RAW[key][LOCALE_INDEX[locale]];
  return out;
}

export function parseLanguagePreference(raw: unknown): LanguagePreference {
  return raw === 'vi' || raw === 'en' || raw === 'zh-CN' || raw === 'system' ? raw : 'system';
}

/**
 * Ngôn ngữ hệ thống từ danh sách ưu tiên của trình duyệt: vi* → Tiếng Việt,
 * zh* → 中文 (bản dịch giản thể; zh-TW/HK cũng dùng tạm bản này), còn lại
 * English. Danh sách rỗng/lạ → Tiếng Việt (mặc định gốc của AirBridge).
 */
export function localeFromSystemLanguages(languages: readonly string[] | undefined | null): Locale {
  if (!languages) return 'vi';
  for (const raw of languages) {
    const tag = String(raw).toLowerCase();
    if (tag.startsWith('vi')) return 'vi';
    if (tag.startsWith('zh')) return 'zh-CN';
    if (tag.startsWith('en')) return 'en';
    if (tag) return 'en';
  }
  return 'vi';
}

export function systemLanguages(): string[] {
  const nav = (globalThis as { navigator?: { languages?: readonly string[]; language?: string } })
    .navigator;
  if (nav?.languages && nav.languages.length > 0) return [...nav.languages];
  return nav?.language ? [nav.language] : [];
}

export function resolveLocale(
  preference: LanguagePreference,
  languages: readonly string[] = systemLanguages(),
): Locale {
  return preference === 'system' ? localeFromSystemLanguages(languages) : preference;
}

interface LanguageStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): LanguageStorage | null {
  try {
    return (globalThis as { localStorage?: LanguageStorage }).localStorage ?? null;
  } catch {
    return null; // Safari private mode / storage bị chặn: theo hệ thống.
  }
}

export function loadLanguagePreference(
  storage: LanguageStorage | null = defaultStorage(),
): LanguagePreference {
  try {
    return parseLanguagePreference(storage?.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

/** Lưu lựa chọn; trả false khi storage bị chặn (giao diện vẫn đổi ngay). */
export function saveLanguagePreference(
  preference: LanguagePreference,
  storage: LanguageStorage | null = defaultStorage(),
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(LANGUAGE_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

/** Phần Document tối thiểu applyLanguage cần (kiểu cấu trúc, test Node dùng được). */
export interface LanguageDocumentLike {
  documentElement: { lang: string; dataset: Record<string, string | undefined> };
  querySelector(selector: string): { setAttribute(name: string, value: string): void } | null;
}

/** Áp ngôn ngữ lên <html lang>, data-language(-preference) và meta description. */
export function applyLanguage(
  preference: LanguagePreference,
  languages: readonly string[] = systemLanguages(),
  doc: LanguageDocumentLike | undefined = (globalThis as { document?: LanguageDocumentLike }).document,
): Locale {
  const locale = resolveLocale(preference, languages);
  if (doc) {
    doc.documentElement.lang = locale;
    doc.documentElement.dataset.language = locale;
    doc.documentElement.dataset.languagePreference = preference;
    doc
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', translate(locale, 'meta.description'));
  }
  return locale;
}
