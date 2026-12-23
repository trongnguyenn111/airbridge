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
  | "desktop";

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
  | "lock";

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
    };

export const AIRBRIDGE_HTTPS_PORT = 8766;

export interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export const AIRBRIDGE_PORT = 8765;
export const AIRBRIDGE_VERSION = "1.3.0";
