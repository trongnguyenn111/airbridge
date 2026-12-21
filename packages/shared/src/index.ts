export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface PairingSession {
  pin: string;
  expiresAt: number;
  pairUrl: string;
}

export interface TransferItem {
  name: string;
  size: number;
  mtime: string;
}

export interface ClipboardItem {
  text: string;
  at: string;
  from: string;
}

export type WsEvent =
  | { type: "pairing"; device: DeviceInfo }
  | { type: "upload"; file: TransferItem; from: string }
  | { type: "clipboard"; item: ClipboardItem }
  | { type: "revoke"; deviceId: string }
  | { type: "open-link"; url: string; from: string };

export interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export const AIRBRIDGE_PORT = 8765;
