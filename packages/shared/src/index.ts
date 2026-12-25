export { IncrementalSha256, isValidSha256Hex, sha256Hex } from "./sha256.js";

export type ChecksumStatus = "verifying" | "verified" | "mismatch" | "unverified";

export const CHECKSUM_STATUS_LABELS: Readonly<Record<ChecksumStatus, string>> = {
  verifying: "Đang kiểm tra",
  verified: "Đã xác minh",
  mismatch: "Sai checksum",
  unverified: "Chưa đối chiếu",
};

/** Giới hạn tính SHA-256 tự động phía client trên thiết bị di động (Safari iOS) để tránh nặng CPU/pin. */
export const CLIENT_SHA256_MOBILE_MAX_BYTES = 256 * 1024 * 1024;
/** Giới hạn tính SHA-256 tự động phía client trên trình duyệt máy tính. */
export const CLIENT_SHA256_DESKTOP_MAX_BYTES = 512 * 1024 * 1024;
/** Kích thước mỗi chunk mặc định cho upload nối tiếp (2 MB). */
export const DEFAULT_RESUMABLE_CHUNK_BYTES = 2 * 1024 * 1024;

/**
 * Giới hạn gửi thư mục từ web (thiết bị đã ghép đôi, vòng r4) — server là nơi ép trần thật,
 * client chỉ kiểm tra trước để báo sớm. Khách QR không dùng đường này, vẫn giữ giới hạn phiên khách cũ.
 */
/** Tối đa số file trong một lần gửi thư mục. */
export const FOLDER_UPLOAD_MAX_FILES = 500;
/** Tối đa tổng dung lượng một lần gửi thư mục (8 GiB); từng file vẫn tối đa 4 GiB như upload nối tiếp. */
export const FOLDER_UPLOAD_MAX_TOTAL_BYTES = 8 * 1024 * 1024 * 1024;
/** Tối đa số đoạn đường dẫn tương đối (gồm tên thư mục gốc và tên file), vd "Goc/a/b/file.txt" = 4. */
export const FOLDER_UPLOAD_MAX_PATH_SEGMENTS = 8;
/** Tối đa độ dài chuỗi đường dẫn tương đối (ký tự). */
export const FOLDER_UPLOAD_MAX_PATH_CHARS = 512;

/**
 * Dán ảnh từ clipboard trên web (vòng r5): ảnh dán đi đường upload nối tiếp như file thường
 * (tiến trình + receipt "Đã lưu trên PC" + vào Hộp thư, source "clipboard"), nhưng bị ép thêm
 * trần riêng vì clipboard là nguồn không tin cậy: chỉ định dạng raster phổ biến (không SVG —
 * chứa script; không HEIC/TIFF), mỗi ảnh tối đa 25 MiB, tối đa 10 ảnh mỗi lần dán.
 * Server ép thật lúc init (MIME + đuôi file khớp + dung lượng) và lúc complete (magic bytes
 * khớp định dạng đã khai); client chỉ kiểm tra trước để báo sớm. Khách QR dán ảnh vẫn qua
 * đường upload khách cũ và giữ nguyên giới hạn phiên khách (thấp hơn thì lấy giới hạn khách).
 */
export const PASTE_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const PASTE_IMAGE_MAX_COUNT = 10;
/** MIME ảnh dán được phép -> đuôi file chuẩn. */
export const PASTE_IMAGE_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
};

export type PasteImageRejectReason = "unsupported-format" | "empty" | "too-large" | "extension-mismatch";

/** Kiểm tra metadata ảnh dán (MIME + dung lượng + đuôi file nếu có). Thuần, dùng cả client/server. */
export function validatePasteImageMeta(meta: {
  mime: string;
  size: number;
  filename?: string;
  maxBytes?: number;
}): { ok: true; extension: string } | { ok: false; reason: PasteImageRejectReason } {
  const mime = (meta.mime.split(";")[0] ?? "").trim().toLowerCase();
  const extension = PASTE_IMAGE_MIME_EXTENSIONS[mime];
  if (!extension) return { ok: false, reason: "unsupported-format" };
  if (!Number.isSafeInteger(meta.size) || meta.size <= 0) return { ok: false, reason: "empty" };
  const maxBytes = meta.maxBytes ?? PASTE_IMAGE_MAX_BYTES;
  if (meta.size > maxBytes) return { ok: false, reason: "too-large" };
  if (meta.filename !== undefined) {
    const lower = meta.filename.toLowerCase();
    const extOk =
      lower.endsWith(extension) || (mime === "image/jpeg" && lower.endsWith(".jpeg"));
    if (!extOk) return { ok: false, reason: "extension-mismatch" };
  }
  return { ok: true, extension };
}

/** Magic bytes đầu file có khớp định dạng ảnh đã khai không (chặn file giả danh .png). */
export function pasteImageMagicMatches(mime: string, head: Uint8Array): boolean {
  const clean = (mime.split(";")[0] ?? "").trim().toLowerCase();
  const startsWith = (bytes: number[], offset = 0): boolean =>
    head.length >= offset + bytes.length && bytes.every((b, i) => head[offset + i] === b);
  const ascii = (text: string, offset = 0): boolean =>
    startsWith([...text].map((c) => c.charCodeAt(0)), offset);
  switch (clean) {
    case "image/png":
      return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWith([0xff, 0xd8, 0xff]);
    case "image/gif":
      return ascii("GIF87a") || ascii("GIF89a");
    case "image/webp":
      return ascii("RIFF") && ascii("WEBP", 8);
    case "image/bmp":
      return ascii("BM");
    default:
      return false;
  }
}

/** Phiên gửi thư mục server cấp: client gắn batchId + relativePath vào từng file nối tiếp. */
export interface FolderUploadBatchInfo {
  batchId: string;
  rootName: string;
  fileCount: number;
  totalBytes: number;
  expiresAt: number;
  limits: {
    maxFiles: number;
    maxTotalBytes: number;
    maxPathSegments: number;
  };
}

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  /** Thiết bị hiện đang mở kết nối WebSocket với server hay không. */
  online?: boolean;
}

export interface PairingSession {
  pin: string;
  expiresAt: number;
  ttlMs?: number;
  pairUrl: string;
}

export type InboxCategory =
  | "images"
  | "videos"
  | "documents"
  | "audio"
  | "archives"
  | "other";

export const INBOX_CATEGORIES: readonly InboxCategory[] = [
  "images",
  "videos",
  "documents",
  "audio",
  "archives",
  "other",
];

export const INBOX_CATEGORY_LABELS: Readonly<Record<InboxCategory, string>> = {
  images: "Ảnh",
  videos: "Video",
  documents: "Tài liệu",
  audio: "Âm thanh",
  archives: "File nén",
  other: "Khác",
};

export type InboxItemKind = "file" | "text" | "link";
export type InboxItemSource =
  | "upload"
  | "camera"
  | "clipboard"
  | "open-link"
  | "inbox"
  | "shortcut"
  | "guest"
  | "desktop"
  | "remote";

export type HeicStatus =
  | "original-kept"
  | "converted"
  | "converted-removed-original"
  | "failed";

export type LinkSafety = "safe" | "blocked";

export interface InboxItem {
  id: string;
  kind: InboxItemKind;
  /** Tên hiển thị (tên file, link hoặc đoạn tóm tắt văn bản). */
  title: string;
  at: string;
  from: string;
  source: InboxItemSource;
  // --- Thông tin file ---
  category?: InboxCategory;
  categoryLabel?: string;
  /** Đường dẫn tương đối bên trong thư mục AirBridge (dùng dấu '/'). */
  relativePath?: string;
  size?: number;
  mime?: string;
  sha256?: string;
  expectedSha256?: string;
  checksumStatus?: ChecksumStatus;
  quarantined?: boolean;
  guestSessionId?: string;
  targetDeviceId?: string;
  targetDeviceName?: string;
  isDuplicate?: boolean;
  /** Tên file trước đó có cùng mã SHA-256. */
  duplicateOf?: string;
  convertedFrom?: string;
  convertedTo?: string;
  heicStatus?: HeicStatus;
  conversionError?: string;
  dangerous?: boolean;
  warning?: string;
  // --- Thông tin text/link ---
  text?: string;
  url?: string;
  linkSafety?: LinkSafety;
  /** Đường dẫn tương đối sau khi người dùng lưu đoạn chữ thành .txt. */
  savedFilePath?: string;
  autoOpened?: boolean;
}

export interface PlatformCapabilities {
  openFile: boolean;
  openFolder: boolean;
  remote: boolean;
  remoteMode: "windows" | "mock" | "unsupported";
  clipboard: boolean;
  /** Nền tảng có lệnh allowlist cố định để tắt/khởi động lại PC hay không. */
  powerControl?: boolean;
  /** Nền tảng có hỗ trợ nút Hủy tắt máy (shutdown /a trên Windows, shutdown -c trên Linux) hay không. */
  powerCancel?: boolean;
  /** Thời gian trễ dự kiến trước khi tắt/khởi động lại (giây), vd 30 trên Windows, 60 trên Linux. */
  powerDelaySec?: number;
}

export interface MdnsStatus {
  enabled: boolean;
  active: boolean;
  hostname: string;
  localUrl: string;
  httpsLocalUrl?: string;
  serviceType: string;
  serviceName: string;
  error?: string;
}

export interface TransferItem {
  name: string;
  size: number;
  mtime: string;
  /** Đường dẫn tương đối trong thư mục AirBridge (mặc định bằng name nếu ở thư mục gốc). */
  relativePath?: string;
  /** ID tương ứng trong Hộp thư PC thông minh (nếu có). */
  inboxId?: string;
  category?: InboxCategory;
  categoryLabel?: string;
  sha256?: string;
  expectedSha256?: string;
  checksumStatus?: ChecksumStatus;
  quarantined?: boolean;
  targetDeviceId?: string;
  targetDeviceName?: string;
  /** v1.5: mọi thiết bị đích khi gửi nhiều máy cùng lúc (trường đơn chỉ điền khi đúng 1 đích). */
  targetDeviceIds?: string[];
  targetDeviceNames?: string[];
  isDuplicate?: boolean;
  duplicateOf?: string;
  dangerous?: boolean;
  warning?: string;
  /** Tên file HEIC gốc nếu mục này là bản JPG đã chuyển đổi. */
  convertedFrom?: string;
  heicStatus?: HeicStatus;
  /** Lỗi chuyển đổi HEIC (file gốc vẫn được giữ nguyên). */
  conversionError?: string;
}

/**
 * Biên nhận server trả SAU KHI đã ghi file xong vào thư mục AirBridge/Hộp thư trên PC
 * (vòng r3, trường tùy chọn bổ sung — client cũ bỏ qua, không phá tương thích).
 * `saved: true` là điều kiện duy nhất để UI được hiện "Đã lưu trên PC";
 * gửi hết byte (100%) hoặc file còn chờ duyệt (`saved: false`) chưa phải đã lưu.
 */
export interface SavedReceipt {
  saved: boolean;
  /** Thời điểm server xác nhận ghi xong (ISO), chỉ có khi saved=true. */
  savedAt?: string;
  /** Đường dẫn tương đối trong thư mục AirBridge của file chính. */
  relativePath?: string;
  inboxId?: string;
  size?: number;
  sha256?: string;
  checksumStatus?: ChecksumStatus;
  /** Vì sao chưa lưu (vd "pending-approval" khi file khách chờ chủ PC duyệt). */
  state?: string;
}

export type ClipboardSource = "device" | "desktop" | "shortcut" | "system";

export interface ClipboardItem {
  text: string;
  at: string;
  from: string;
  source?: ClipboardSource;
}

export interface AirBridgeSettings {
  /** Tự chuyển HEIC/HEIF sang JPG khi upload. */
  heicConvert: boolean;
  /** Giữ lại file HEIC gốc sau khi chuyển JPG thành công (mặc định BẬT). */
  heicKeepOriginal: boolean;
  /** Tự phân loại file nhận vào 6 nhóm (Ảnh/Video/Tài liệu/Âm thanh/File nén/Khác). */
  inboxAutoClassify: boolean;
  /** Lưu file vào thư mục con theo loại (Ảnh, Video, ...) trong Downloads/AirBridge. */
  inboxSubfolderByCategory: boolean;
  /** Lưu file vào thư mục con theo ngày (YYYY-MM-DD) trong Downloads/AirBridge. */
  inboxSubfolderByDate: boolean;
  /** Tự mở link http/https khi nhận (mặc định TẮT). */
  inboxAutoOpenLinks: boolean;
  /** Tự mở file an toàn khi nhận (mặc định TẮT; file thực thi/script không bao giờ tự mở). */
  inboxAutoOpenFiles: boolean;
  /** Cho phép điều khiển PC từ xa bằng iPhone. Mặc định TẮT. */
  remoteEnabled: boolean;
  /** Thư mục nhận file; rỗng = mặc định ~/Downloads/AirBridge. */
  downloadDir: string;
  /** Tự nhận file/chữ khách gửi thẳng vào Hộp thư (mặc định TẮT = cách ly chờ chủ PC duyệt). */
  guestAutoAccept: boolean;
  /** Thời hạn mặc định phiên QR khách (phút, mặc định 10, phạm vi 1–60). */
  guestDefaultTtlMinutes: number;
  /** Giới hạn mỗi file khách gửi (MB, mặc định 50, phạm vi 1–500). */
  guestMaxFileMb: number;
  /** Giới hạn tổng dung lượng 1 phiên khách (MB, mặc định 200, phạm vi 5–2048). */
  guestMaxTotalMb: number;
  /** Giới hạn số file tối đa 1 phiên khách (mặc định 10, phạm vi 1–100). */
  guestMaxFiles: number;
  /** Tùy chọn HTTPS mạng nhà dùng CA cục bộ (mặc định TẮT; cần tự tin cậy chứng chỉ trên iPhone). */
  httpsEnabled: boolean;
  /** Quảng bá tên máy <ten-may>.local qua mDNS/DNS-SD trong Wi-Fi nhà (mặc định BẬT; tắt được trong Cài đặt nâng cao). */
  mdnsEnabled: boolean;
  /** Cho phép gửi file khác mạng qua relay WebSocket tự host mã hóa đầu-cuối (mặc định TẮT). */
  remoteRelayEnabled: boolean;
  /** Địa chỉ relay WebSocket tự host (wss://..., chỉ cho phép ws:// trên localhost/127.0.0.1 khi test cục bộ). */
  remoteRelayUrl: string;
  /** Origin HTTPS tin cậy độc lập relay phát trang gửi file (mặc định GitHub Pages docs/remote.html). */
  remoteRelaySenderUrl: string;
  /** Thông báo desktop khi nhận/gửi file xong (mặc định BẬT; tắt trong Cài đặt hoặc menu Tray). */
  desktopNotifications: boolean;
  /** Phím tắt toàn cục Ctrl+Alt+A mở cửa sổ kéo-thả gửi nhanh trong app Electron (mặc định BẬT). */
  globalShortcutEnabled: boolean;
  /** Tự khởi động cùng Windows trong app Electron (mặc định TẮT, chủ máy tự bật). */
  desktopAutostart: boolean;
}

/** Định danh file sao lưu cấu hình xuất từ Cài đặt (không bao giờ chứa token/secret). */
export const SETTINGS_EXPORT_KIND = "airbridge-settings";
export const SETTINGS_EXPORT_VERSION = 1;

/**
 * File sao lưu cấu hình: CHỈ các trường AirBridgeSettings theo allowlist.
 * Tuyệt đối không chứa token thiết bị/băm token, phiên khách, mã đăng ký
 * relay, khóa CA/chứng chỉ hay nội dung clipboard/hộp thư.
 */
export interface SettingsExportEnvelope {
  kind: typeof SETTINGS_EXPORT_KIND;
  version: typeof SETTINGS_EXPORT_VERSION;
  exportedAt: string;
  appVersion: string;
  settings: AirBridgeSettings;
}

export type RemoteRelaySessionState =
  | "idle"
  | "connecting"
  | "waiting_peer"
  | "handshaking"
  | "connected"
  | "receiving"
  | "completed"
  | "expired"
  | "closed"
  | "error";

export interface RemoteRelayActiveFile {
  name: string;
  size: number;
  receivedBytes: number;
  receivedChunks: number;
  totalChunks: number;
}

export interface RemoteRelaySessionInfo {
  id: string;
  room: string;
  label: string;
  state: RemoteRelaySessionState;
  createdAt: string;
  expiresAt: number;
  ttlMs: number;
  /** Chỉ đánh dấu true sau khi nhận PHONE_FIN hợp lệ (theo thiết kế chống đốt QR sớm). */
  used: boolean;
  relayUrl: string;
  senderUrl: string;
  receivedFiles: number;
  receivedBytes: number;
  currentFile?: RemoteRelayActiveFile;
  lastError?: string;
  connectedAt?: string;
  closedAt?: string;
}

export interface RemoteRelaySessionCreated {
  session: RemoteRelaySessionInfo;
  /** Link trang gửi tin cậy chứa fragment bí mật (#v=1&r=...&m=...&e=...&pk=...&s=...) — chỉ hiển thị lúc tạo. */
  remoteUrl: string;
  qrDataUrl: string;
}

export interface RemoteRelayLimits {
  maxFileBytes: number;
  maxQuotaBytes: number;
  chunkBytes: number;
  maxInflight: number;
  idleTimeoutMs: number;
  maxSessionMs: number;
  qrTtlMs: number;
}

export interface RemoteRelayStatus {
  enabled: boolean;
  relayUrl: string;
  senderUrl: string;
  hasRegisterToken: boolean;
  requiresRegisterToken: boolean;
  activeSession: RemoteRelaySessionInfo | null;
  recentSessions: RemoteRelaySessionInfo[];
  limits: RemoteRelayLimits;
}

export const DEFAULT_REMOTE_SENDER_URL =
  "https://trongnguyenn111.github.io/airbridge/remote.html";

// Relay công khai miễn phí của dự án (Cloudflare Workers Free, zero-knowledge:
// chỉ chuyển ciphertext E2EE). Người dùng đổi được trong Cài đặt → Khác mạng.
export const DEFAULT_REMOTE_RELAY_URL =
  "wss://airbridge-relay.trongnguyen180229.workers.dev/ws";

interface ParsedUrlLike {
  readonly protocol: string;
  readonly hostname: string;
  readonly port: string;
  readonly username: string;
  readonly password: string;
  readonly pathname: string;
}

function parseUrl(input: string): ParsedUrlLike {
  const UrlCtor = (globalThis as unknown as { URL: new (url: string) => ParsedUrlLike }).URL;
  return new UrlCtor(input);
}

const DEFAULT_REMOTE_RELAY_PARSED = parseUrl(DEFAULT_REMOTE_RELAY_URL);

/** Kiểm tra URL có trỏ đúng relay công khai mặc định của dự án (không dùng mã đăng ký). */
export function isDefaultRemoteRelayUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = parseUrl(trimmed);
    if (parsed.protocol !== "wss:") return false;
    if (parsed.hostname !== DEFAULT_REMOTE_RELAY_PARSED.hostname) return false;
    if (parsed.port !== DEFAULT_REMOTE_RELAY_PARSED.port) return false;
    if (parsed.username || parsed.password) return false;
    return parsed.pathname === "/ws" || parsed.pathname === "/ws/";
  } catch {
    return false;
  }
}

/** Relay tự host bắt buộc mã đăng ký phòng (RELAY_REGISTER_TOKEN); relay mặc định công khai không cần. */
export function remoteRelayRequiresRegisterToken(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  return !isDefaultRemoteRelayUrl(trimmed);
}

export interface GuestLimits {
  maxFileBytes: number;
  maxTotalBytes: number;
  maxFiles: number;
  requireApproval: boolean;
}

export interface GuestSessionInfo {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: number;
  ttlMs: number;
  revoked: boolean;
  revokedAt?: string;
  limits: GuestLimits;
  filesCount: number;
  totalBytes: number;
  textCount: number;
  createdBy: string;
}

export interface GuestSessionCreated {
  session: GuestSessionInfo;
  /** Token chỉ hiển thị đúng 1 lần khi tạo phiên (server chỉ lưu băm SHA-256). */
  token: string;
  guestUrl: string;
  qrDataUrl: string;
}

export interface GuestPendingItem {
  id: string;
  sessionId: string;
  sessionLabel: string;
  /** Tên học sinh/nhóm/khách tự ghi khi gửi (không phải danh tính đã xác thực). */
  senderName?: string;
  kind: InboxItemKind;
  title: string;
  at: string;
  size?: number;
  mime?: string;
  category?: InboxCategory;
  categoryLabel?: string;
  sha256?: string;
  expectedSha256?: string;
  checksumStatus?: ChecksumStatus;
  dangerous?: boolean;
  warning?: string;
  text?: string;
  url?: string;
  linkSafety?: LinkSafety;
}

export interface GuestPublicInfo {
  serverName: string;
  sessionLabel: string;
  expiresAt: number;
  remainingMs: number;
  limits: GuestLimits;
  usage: {
    filesCount: number;
    totalBytes: number;
    textCount: number;
  };
}

export interface ResumableUploadInitResponse {
  uploadId: string;
  chunkSize: number;
  offset: number;
  size: number;
  expiresAt: number;
}

export interface ResumableUploadStatusResponse {
  uploadId: string;
  filename: string;
  /** Đường dẫn tương đối trong thư mục gửi lên (chỉ có khi gửi thư mục, vòng r4). */
  relativePath?: string;
  size: number;
  offset: number;
  chunkSize: number;
  status: "uploading" | "verifying" | "done" | "mismatch" | "cancelled";
  checksumStatus?: ChecksumStatus;
  expiresAt: number;
}

export interface LocalTlsStatus {
  enabled: boolean;
  active: boolean;
  httpsPort: number;
  httpsUrl?: string;
  hasCert: boolean;
  caFingerprint?: string;
  leafFingerprint?: string;
  validFrom?: string;
  validTo?: string;
  sanIps?: string[];
  sanDns?: string[];
  restartRequired?: boolean;
}

/**
 * Chẩn đoán kết nối trong app (vòng r10): từng mục báo trạng thái trung thực —
 * "off" là tính năng đang tắt theo cài đặt (không phải lỗi), "unknown" là cấu
 * hình trông đủ nhưng chưa kiểm chứng thật (vd chưa kết nối thử tới relay),
 * tuyệt đối không báo "ok" cho thứ chưa đo.
 */
export type DiagnosticStatus = "ok" | "warn" | "error" | "off" | "unknown";

export type DiagnosticCheckId = "server" | "lan-ip" | "mdns" | "https" | "relay" | "devices";

export interface DiagnosticCheck {
  id: DiagnosticCheckId;
  status: DiagnosticStatus;
  title: string;
  /** Kết quả cụ thể đo được trên máy chủ lúc chạy chẩn đoán. */
  detail: string;
  /** Gợi ý sửa khi mục chưa đạt; rỗng khi không cần làm gì. */
  hint?: string;
}

export interface ConnectionDiagnostics {
  checkedAt: string;
  version: string;
  platform: string;
  checks: DiagnosticCheck[];
  summary: Record<DiagnosticStatus, number>;
}

export type RemotePowerAction =
  | "power-shutdown"
  | "power-restart"
  | "power-cancel-shutdown";

export const REMOTE_POWER_ACTIONS: readonly RemotePowerAction[] = [
  "power-shutdown",
  "power-restart",
  "power-cancel-shutdown",
];

export type RemoteSimpleAction =
  | "volume-up"
  | "volume-down"
  | "mute"
  | "media-play-pause"
  | "media-next"
  | "media-prev"
  | "present-prev"
  | "present-next"
  | "mouse-click"
  | "mouse-right-click"
  | "lock"
  | RemotePowerAction;

export type RemoteAction =
  | RemoteSimpleAction
  | "mouse-move"
  | "mouse-scroll"
  | "keyboard-text"
  | "keyboard-key";

export const REMOTE_SIMPLE_ACTIONS: readonly RemoteSimpleAction[] = [
  "volume-up",
  "volume-down",
  "mute",
  "media-play-pause",
  "media-next",
  "media-prev",
  "present-prev",
  "present-next",
  "mouse-click",
  "mouse-right-click",
  "lock",
  ...REMOTE_POWER_ACTIONS,
];

export const REMOTE_ACTIONS: readonly RemoteAction[] = [
  ...REMOTE_SIMPLE_ACTIONS,
  "mouse-move",
  "mouse-scroll",
  "keyboard-text",
  "keyboard-key",
];

export type RemoteSpecialKey =
  | "Enter"
  | "Backspace"
  | "Tab"
  | "Escape"
  | "Space"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown"
  | "F1"
  | "F2"
  | "F3"
  | "F4"
  | "F5"
  | "F6"
  | "F7"
  | "F8"
  | "F9"
  | "F10"
  | "F11"
  | "F12";

export const REMOTE_SPECIAL_KEYS: readonly RemoteSpecialKey[] = [
  "Enter",
  "Backspace",
  "Tab",
  "Escape",
  "Space",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
];

export type RemoteCommand =
  | { action: RemoteSimpleAction }
  | { action: "mouse-move"; dx: number; dy: number }
  | { action: "mouse-scroll"; dy: number }
  | { action: "keyboard-text"; text: string }
  | { action: "keyboard-key"; key: RemoteSpecialKey };

export const REMOTE_MAX_DELTA = 500;
export const REMOTE_MAX_SCROLL = 2000;
export const REMOTE_MAX_TEXT_LENGTH = 500;

export interface RemoteAuditEntry {
  at: string;
  deviceId: string;
  deviceName: string;
  action: RemoteAction;
  ok: boolean;
  simulated?: boolean;
}

export type WsEvent =
  | { type: "pairing"; device: DeviceInfo }
  | { type: "presence"; deviceId: string; online: boolean }
  | { type: "upload"; file: TransferItem; from: string }
  | { type: "camera"; file: TransferItem; from: string }
  | { type: "inbox"; item: InboxItem }
  | { type: "inbox-deleted"; ids: string[] }
  | { type: "clipboard"; item: ClipboardItem }
  | { type: "revoke"; deviceId: string }
  | { type: "open-link"; url: string; from: string }
  | { type: "settings"; settings: AirBridgeSettings }
  | { type: "guest-session"; sessionId?: string; action: "created" | "revoked" | "updated" }
  | {
      type: "guest-pending";
      action: "added" | "approved" | "rejected";
      item?: GuestPendingItem;
      id?: string;
    }
  | {
      type: "send-to-device";
      file: TransferItem;
      inboxItem: InboxItem;
      targetDeviceId?: string;
      targetDeviceName?: string;
      from: string;
    }
  | {
      type: "remote-relay";
      session: RemoteRelaySessionInfo | null;
    };

export const AIRBRIDGE_HTTPS_PORT = 8766;

export interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export const AIRBRIDGE_PORT = 8765;
export const AIRBRIDGE_VERSION = "1.5.0";

/**
 * Danh sách cho phép xem trước nội tuyến (inline) an toàn (Vòng A):
 * chỉ ảnh bitmap an toàn, video (mp4/webm/mov), audio (mp3/wav/m4a/ogg) và PDF.
 * TUYỆT ĐỐI không cho phép SVG, HTML, XHTML, XML hay script chạy inline —
 * những định dạng đó luôn tải về dạng attachment + application/octet-stream + nosniff.
 */
export const INLINE_IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
};

export const INLINE_VIDEO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

export const INLINE_AUDIO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
};

export const INLINE_PDF_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
};

export const SAFE_INLINE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ...INLINE_IMAGE_MIME_BY_EXT,
  ...INLINE_VIDEO_MIME_BY_EXT,
  ...INLINE_AUDIO_MIME_BY_EXT,
  ...INLINE_PDF_MIME_BY_EXT,
};

export const MEDIA_PREVIEW_WARN_BYTES = 50 * 1024 * 1024;

export function getSafeInlineMime(filename: string): string | null {
  const trimmed = filename.trim();
  const lastSlash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const base = lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot).toLowerCase();
  return SAFE_INLINE_MIME_BY_EXT[ext] ?? null;
}

export function isInlineQueryRequested(query: unknown): boolean {
  if (!query || typeof query !== "object") return false;
  const raw = (query as { inline?: unknown }).inline;
  if (typeof raw !== "string") return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}
