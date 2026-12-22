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

export interface TransferItem {
  name: string;
  size: number;
  mtime: string;
  /** Tên file HEIC gốc nếu mục này là bản JPG đã chuyển đổi. */
  convertedFrom?: string;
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
  /** Tự chuyển HEIC/HEIF sang JPG khi upload (giữ cả file gốc). */
  heicConvert: boolean;
  /** Cho phép điều khiển từ xa mini (âm lượng/media/khóa máy). Mặc định TẮT. */
  remoteEnabled: boolean;
  /** Thư mục nhận file; rỗng = mặc định ~/Downloads/AirBridge. */
  downloadDir: string;
}

export type RemoteAction =
  | "volume-up"
  | "volume-down"
  | "mute"
  | "media-play-pause"
  | "media-next"
  | "media-prev"
  | "lock";

export const REMOTE_ACTIONS: readonly RemoteAction[] = [
  "volume-up",
  "volume-down",
  "mute",
  "media-play-pause",
  "media-next",
  "media-prev",
  "lock",
];

export type WsEvent =
  | { type: "pairing"; device: DeviceInfo }
  | { type: "presence"; deviceId: string; online: boolean }
  | { type: "upload"; file: TransferItem; from: string }
  | { type: "camera"; file: TransferItem; from: string }
  | { type: "clipboard"; item: ClipboardItem }
  | { type: "revoke"; deviceId: string }
  | { type: "open-link"; url: string; from: string }
  | { type: "settings"; settings: AirBridgeSettings };

export interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export const AIRBRIDGE_PORT = 8765;
export const AIRBRIDGE_VERSION = "1.0.1";
