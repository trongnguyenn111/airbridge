// Lớp gọi API AirBridge (cùng origin, cổng 8765). Mọi response dạng { ok, data }.
import {
  downloadResumable,
  TransferCancelledError,
  type DownloadProgressInfo,
} from './download-resume';
import {
  ChecksumMismatchError,
  uploadFileResumable,
  type ResumableUploadProgress,
  type ResumableUploadResult,
  type UploadChecksumStatus,
} from './upload-resume';
import {
  ApiError,
  createNetworkError,
  httpStatusMessage,
  isNetworkError,
  isUnauthorizedError,
  toVietnameseError,
} from './errors';
import {
  decodeTextPreviewBytes,
  getPreviewImageMime,
  parseContentRangeTotal,
  TEXT_PREVIEW_MAX_BYTES,
  type DecodedTextPreview,
} from './preview';
import { interpretSavedReceipt, TransferMeter, formatBytesValue, type TransferMetrics } from './transfer';

export {
  ApiError,
  ChecksumMismatchError,
  TransferCancelledError,
  isNetworkError,
  isUnauthorizedError,
  toVietnameseError,
  type DownloadProgressInfo,
  type ResumableUploadProgress,
  type ResumableUploadResult,
  type UploadChecksumStatus,
};

const TOKEN_KEY = 'airbridge_token';
const DEVICE_ID_KEY = 'airbridge_device_id';
const DEVICE_NAME_KEY = 'airbridge_device_name';
const SERVER_NAME_KEY = 'airbridge_server_name';

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* trình duyệt chặn storage */
  }
}

function safeRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* trình duyệt chặn storage */
  }
}

export const auth = {
  get token() { return safeGet(TOKEN_KEY); },
  get deviceId() { return safeGet(DEVICE_ID_KEY); },
  get deviceName() { return safeGet(DEVICE_NAME_KEY); },
  get serverName() { return safeGet(SERVER_NAME_KEY); },
  saveServerName(name: string | undefined) {
    if (name?.trim()) safeSet(SERVER_NAME_KEY, name.trim());
  },
  save(token: string, deviceId: string, deviceName: string) {
    safeSet(TOKEN_KEY, token);
    safeSet(DEVICE_ID_KEY, deviceId);
    safeSet(DEVICE_NAME_KEY, deviceName);
  },
  clear() {
    safeRemove(TOKEN_KEY);
    safeRemove(DEVICE_ID_KEY);
    safeRemove(DEVICE_NAME_KEY);
    safeRemove(SERVER_NAME_KEY);
  },
};

export type InboxCategory = 'images' | 'videos' | 'documents' | 'audio' | 'archives' | 'other';
export type InboxItemKind = 'file' | 'text' | 'link';
export type HeicStatus = 'original-kept' | 'converted' | 'converted-removed-original' | 'failed';
export type LinkSafety = 'safe' | 'blocked';
export type ChecksumStatus = 'verifying' | 'verified' | 'mismatch' | 'unverified';

export interface PlatformCapabilities {
  openFile: boolean;
  openFolder: boolean;
  remote: boolean;
  remoteMode: 'windows' | 'mock' | 'unsupported';
  clipboard: boolean;
  powerControl?: boolean;
  powerCancel?: boolean;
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

export interface InboxItem {
  id: string;
  kind: InboxItemKind;
  title: string;
  at: string;
  from: string;
  source: 'upload' | 'camera' | 'clipboard' | 'open-link' | 'inbox' | 'shortcut' | 'guest' | 'desktop' | 'remote';
  category?: InboxCategory;
  categoryLabel?: string;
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
  duplicateOf?: string;
  convertedFrom?: string;
  convertedTo?: string;
  heicStatus?: HeicStatus;
  conversionError?: string;
  dangerous?: boolean;
  warning?: string;
  text?: string;
  url?: string;
  linkSafety?: LinkSafety;
  savedFilePath?: string;
  autoOpened?: boolean;
}

export interface InboxResponse {
  items: InboxItem[];
  total: number;
  capabilities: PlatformCapabilities;
  settings: AirBridgeSettings;
}

export interface InboxBulkDeleteResult {
  /** Id đã gỡ khỏi hộp thư (file trên đĩa đã xóa, trừ khi có ghi chú ở notes). */
  deleted: string[];
  /** Id bị bỏ qua, không xóa: not-found / not-inbox-file / unsafe-path / delete-failed. */
  skipped: { id: string; reason: string }[];
  /** Ghi chú cho id đã gỡ: shared-path-kept-file / file-already-missing. */
  notes: { id: string; reason: string }[];
  total: number;
}

export interface CreatedDownloadLink {
  id: string;
  inboxId: string;
  fileName: string;
  expiresAt: string;
  maxDownloads: number;
  downloadsLeft: number;
  url: string;
  path: string;
}
export interface PublicDownloadLink {
  id: string;
  inboxId: string;
  fileName: string;
  createdAt: string;
  expiresAt: string;
  maxDownloads: number;
  downloadsUsed: number;
  downloadsLeft: number;
  revoked: boolean;
  expired: boolean;
}

export interface Status {
  paired: boolean;
  deviceId?: string;
  deviceName?: string;
  lastSeenAt?: string;
  serverName?: string;
  lanUrl?: string;
  localUrl?: string;
  mdns?: MdnsStatus;
}
export interface FileItem {
  name: string;
  size: number;
  mtime: string | number;
  relativePath?: string;
  inboxId?: string;
  category?: InboxCategory;
  categoryLabel?: string;
  sha256?: string;
  expectedSha256?: string;
  checksumStatus?: ChecksumStatus;
  quarantined?: boolean;
  targetDeviceId?: string;
  targetDeviceName?: string;
  targetDeviceIds?: string[];
  targetDeviceNames?: string[];
  isDuplicate?: boolean;
  duplicateOf?: string;
  dangerous?: boolean;
  warning?: string;
  convertedFrom?: string;
  heicStatus?: HeicStatus;
  conversionError?: string;
}
export type ClipboardSource = 'device' | 'desktop' | 'shortcut' | 'system';
export interface ClipItem { text: string; at: string | number; from?: string; source?: ClipboardSource }
export interface Device {
  id?: string; deviceId?: string; deviceName?: string; name?: string;
  createdAt?: string; lastSeenAt?: string; online?: boolean;
}
export interface AirBridgeSettings {
  heicConvert: boolean;
  heicKeepOriginal: boolean;
  inboxAutoClassify: boolean;
  inboxSubfolderByCategory: boolean;
  inboxSubfolderByDate: boolean;
  inboxAutoOpenLinks: boolean;
  inboxAutoOpenFiles: boolean;
  remoteEnabled: boolean;
  downloadDir: string;
  guestAutoAccept: boolean;
  guestDefaultTtlMinutes: number;
  guestMaxFileMb: number;
  guestMaxTotalMb: number;
  guestMaxFiles: number;
  httpsEnabled: boolean;
  mdnsEnabled: boolean;
  remoteRelayEnabled: boolean;
  remoteRelayUrl: string;
  remoteRelaySenderUrl: string;
  desktopNotifications: boolean;
  globalShortcutEnabled: boolean;
  desktopAutostart: boolean;
}

export type RemoteRelaySessionState =
  | 'idle'
  | 'connecting'
  | 'waiting_peer'
  | 'handshaking'
  | 'connected'
  | 'receiving'
  | 'completed'
  | 'expired'
  | 'closed'
  | 'error';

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

/** Khớp DEFAULT_REMOTE_RELAY_URL trong @airbridge/shared (web không phụ thuộc package shared). */
export const DEFAULT_REMOTE_RELAY_URL =
  'wss://airbridge-relay.trongnguyen180229.workers.dev/ws';

const DEFAULT_REMOTE_RELAY_PARSED = new URL(DEFAULT_REMOTE_RELAY_URL);

/** Khớp isDefaultRemoteRelayUrl trong @airbridge/shared (web không phụ thuộc package shared). */
export function isDefaultRemoteRelayUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'wss:') return false;
    if (parsed.hostname !== DEFAULT_REMOTE_RELAY_PARSED.hostname) return false;
    if (parsed.port !== DEFAULT_REMOTE_RELAY_PARSED.port) return false;
    if (parsed.username || parsed.password) return false;
    return parsed.pathname === '/ws' || parsed.pathname === '/ws/';
  } catch {
    return false;
  }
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
  token: string;
  guestUrl: string;
  qrDataUrl: string;
}

export interface GuestPendingItem {
  id: string;
  sessionId: string;
  sessionLabel: string;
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
export type DiagnosticStatus = 'ok' | 'warn' | 'error' | 'off' | 'unknown';
export type DiagnosticCheckId = 'server' | 'lan-ip' | 'mdns' | 'https' | 'relay' | 'devices';
export interface DiagnosticCheck {
  id: DiagnosticCheckId;
  status: DiagnosticStatus;
  title: string;
  detail: string;
  hint?: string;
}
export interface ConnectionDiagnostics {
  checkedAt: string;
  version: string;
  platform: string;
  checks: DiagnosticCheck[];
  summary: Record<DiagnosticStatus, number>;
}

export interface SettingsBackup {
  kind: 'airbridge-settings';
  version: 1;
  exportedAt: string;
  appVersion: string;
  settings: AirBridgeSettings;
}
export interface SettingsImportResult extends SettingsInfo {
  forcedOff: string[];
  skipped: string[];
}
export interface SettingsInfo {
  settings: AirBridgeSettings;
  effectiveDownloadDir: string;
  capabilities?: PlatformCapabilities;
  version?: string;
  platform?: string;
  serverName?: string;
  devices?: number;
  lanUrl?: string;
  localUrl?: string;
  mdns?: MdnsStatus;
}

export type RemotePowerAction =
  | 'power-shutdown'
  | 'power-restart'
  | 'power-cancel-shutdown';

export type RemoteSimpleAction =
  | 'volume-up'
  | 'volume-down'
  | 'mute'
  | 'media-play-pause'
  | 'media-next'
  | 'media-prev'
  | 'present-prev'
  | 'present-next'
  | 'mouse-click'
  | 'mouse-right-click'
  | 'lock'
  | RemotePowerAction;

export type RemoteAction =
  | RemoteSimpleAction
  | 'mouse-move'
  | 'mouse-scroll'
  | 'keyboard-text'
  | 'keyboard-key';

export type RemoteSpecialKey =
  | 'Enter' | 'Backspace' | 'Tab' | 'Escape' | 'Space'
  | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
  | 'Home' | 'End' | 'PageUp' | 'PageDown'
  | 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8' | 'F9' | 'F10' | 'F11' | 'F12';

export type RemoteCommand =
  | { action: RemoteSimpleAction }
  | { action: 'mouse-move'; dx: number; dy: number }
  | { action: 'mouse-scroll'; dy: number }
  | { action: 'keyboard-text'; text: string }
  | { action: 'keyboard-key'; key: RemoteSpecialKey };

export interface RemoteResult {
  action: RemoteAction;
  simulated?: boolean;
  delaySec?: number;
  cancellable?: boolean;
  note?: string;
}

export interface RemoteAuditEntry {
  at: string;
  deviceId: string;
  deviceName: string;
  action: RemoteAction;
  ok: boolean;
  simulated?: boolean;
}

export interface PairingCreate {
  pin: string; expiresAt?: string | number; ttlMs?: number;
  url?: string; pairUrl?: string; pairingUrl?: string; lanUrl?: string;
  localUrl?: string; localPairUrl?: string;
}
export type WsEvent =
  | { type: 'pairing'; device?: { id?: string; name?: string } }
  | { type: 'presence'; deviceId?: string; online?: boolean }
  | { type: 'upload'; file?: FileItem; from?: string }
  | { type: 'inbox'; item?: InboxItem }
  | { type: 'inbox-deleted'; ids?: string[] }
  | { type: 'clipboard'; item?: { text?: string; from?: string; at?: string; source?: ClipboardSource } }
  | { type: 'open-link'; url?: string; from?: string }
  | { type: 'revoke'; deviceId?: string }
  | { type: 'camera'; file?: FileItem; from?: string }
  | { type: 'settings'; settings?: AirBridgeSettings }
  | { type: 'guest-session'; sessionId?: string; action?: 'created' | 'revoked' | 'updated' }
  | { type: 'guest-pending'; action?: 'added' | 'approved' | 'rejected'; item?: GuestPendingItem; id?: string }
  | {
      type: 'send-to-device';
      file?: FileItem;
      inboxItem?: InboxItem;
      targetDeviceId?: string;
      targetDeviceName?: string;
      from?: string;
    }
  | {
      type: 'remote-relay';
      session?: RemoteRelaySessionInfo | null;
    };

interface Envelope<T> { ok: boolean; data: T; error?: string; message?: string }

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (auth.token) headers.set('Authorization', `Bearer ${auth.token}`);
  if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw createNetworkError('general', offline);
  }
  const body = (await res.json().catch(() => null)) as Envelope<T> | T | null;
  if (!res.ok || (body && typeof body === 'object' && 'ok' in body && !(body as Envelope<T>).ok)) {
    const rawMsg = (body as Envelope<T> | null)?.error || (body as Envelope<T> | null)?.message;
    throw new ApiError(httpStatusMessage(res.status, rawMsg), { status: res.status });
  }
  if (body && typeof body === 'object' && 'ok' in body) return (body as Envelope<T>).data;
  return body as T;
}

export const api = {
  unpair: () => request<unknown>('/api/pairing/unpair', { method: 'POST', body: '{}' }),
  pair: (pin: string, deviceName: string) =>
    request<{ token: string; deviceId: string }>('/api/pairing/verify', {
      method: 'POST', body: JSON.stringify({ pin, deviceName }),
    }),
  status: () => request<Status>('/api/status'),
  files: () => request<FileItem[]>('/api/files'),
  inbox: (params?: { filter?: string; q?: string; from?: string; to?: string; ext?: string }) => {
    const qs = new URLSearchParams();
    if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter);
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.ext) qs.set('ext', params.ext);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<InboxResponse>(`/api/inbox${suffix}`);
  },
  // Xóa hàng loạt file trong Hộp thư (r8): chỉ gửi id mục + xác nhận tường
  // minh, không bao giờ gửi đường dẫn — server tự tra mục và chống traversal.
  bulkDeleteInbox: (ids: string[]) =>
    request<InboxBulkDeleteResult>('/api/inbox/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids, confirm: true }),
    }),
  downloadInboxZip: (ids: string[]) => downloadInboxZipArchive(ids),
  sendInboxText: (payload: { text?: string; url?: string }) =>
    request<InboxItem>('/api/inbox/text', { method: 'POST', body: JSON.stringify(payload) }),
  saveInboxText: (id: string) =>
    request<{ item: InboxItem; file: { name: string; relativePath: string; size: number } }>(
      `/api/inbox/${encodeURIComponent(id)}/save-text`,
      { method: 'POST', body: '{}' },
    ),
  openInboxItem: (id: string) =>
    request<{ opened: 'file' | 'link'; url?: string; openedVia?: string; relativePath?: string }>(
      `/api/inbox/${encodeURIComponent(id)}/open`,
      { method: 'POST', body: '{}' },
    ),
  openInboxFolder: (id: string) =>
    request<{ dir: string; relativePath: string }>(
      `/api/inbox/${encodeURIComponent(id)}/open-folder`,
      { method: 'POST', body: '{}' },
    ),
  clipboard: (q?: string) =>
    request<{ items: ClipItem[] }>(q?.trim() ? `/api/clipboard?q=${encodeURIComponent(q.trim())}` : '/api/clipboard'),
  sendClipboard: (text: string) =>
    request<unknown>('/api/clipboard', { method: 'POST', body: JSON.stringify({ text }) }),
  sendClipboardAutoSync: (text: string) =>
    request<unknown>('/api/clipboard', {
      method: 'POST',
      body: JSON.stringify({ text, origin: 'auto-sync' }),
    }),
  pullClipboard: () =>
    request<{ text: string; changed: boolean }>('/api/clipboard/pull', { method: 'POST', body: '{}' }),
  openLink: (url: string) =>
    request<unknown>('/api/open-link', { method: 'POST', body: JSON.stringify({ url }) }),
  createPairing: () => request<PairingCreate>('/api/pairing/create', { method: 'POST', body: '{}' }),
  devices: async (): Promise<Device[]> => {
    const data = await request<Device[] | { devices: Device[] }>('/api/devices');
    return Array.isArray(data) ? data : (data?.devices ?? []);
  },
  revokeDevice: (id: string) =>
    request<unknown>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createDownloadLink: (inboxId: string, ttlMinutes: number, maxDownloads: number) =>
    request<CreatedDownloadLink>('/api/download-links', {
      method: 'POST',
      body: JSON.stringify({ inboxId, ttlMinutes, maxDownloads }),
    }),
  downloadLinks: async (): Promise<PublicDownloadLink[]> =>
    (await request<{ links: PublicDownloadLink[] }>('/api/download-links')).links ?? [],
  revokeDownloadLink: (id: string) =>
    request<unknown>(`/api/download-links/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  renameDevice: (id: string, name: string) =>
    request<Device>(`/api/devices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  settings: () => request<SettingsInfo>('/api/settings'),
  updateSettings: (patch: Partial<AirBridgeSettings>) =>
    request<SettingsInfo>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  exportSettings: () => request<SettingsBackup>('/api/settings/export'),
  importSettings: (backup: unknown) =>
    request<SettingsImportResult>('/api/settings/import', {
      method: 'POST',
      body: JSON.stringify(backup),
    }),
  remote: (cmd: RemoteAction | RemoteCommand) => {
    const payload = typeof cmd === 'string' ? { action: cmd } : cmd;
    return request<RemoteResult>('/api/remote', { method: 'POST', body: JSON.stringify(payload) });
  },
  remoteAudit: () => request<{ entries: RemoteAuditEntry[] }>('/api/remote/audit'),
  openFolder: () => request<{ dir: string }>('/api/open-folder', { method: 'POST', body: '{}' }),
  // ---- QR Khách gửi file (chủ PC quản lý) ----
  guestSessions: () =>
    request<{ sessions: GuestSessionInfo[]; pending: GuestPendingItem[]; settings: AirBridgeSettings }>(
      '/api/guest/sessions',
    ),
  createGuestSession: (payload?: {
    label?: string;
    ttlMinutes?: number;
    maxFileMb?: number;
    maxTotalMb?: number;
    maxFiles?: number;
    requireApproval?: boolean;
  }) =>
    request<GuestSessionCreated>('/api/guest/sessions', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  revokeGuestSession: (id: string) =>
    request<{ session: GuestSessionInfo }>(`/api/guest/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  approveGuestPending: (id: string) =>
    request<{ item?: InboxItem; files?: FileItem[] }>(
      `/api/guest/pending/${encodeURIComponent(id)}/approve`,
      { method: 'POST', body: '{}' },
    ),
  rejectGuestPending: (id: string) =>
    request<{ rejected: string }>(`/api/guest/pending/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: '{}',
    }),
  // ---- Chẩn đoán kết nối (r10): chỉ đọc trạng thái, không chứa bí mật ----
  diagnostics: () => request<ConnectionDiagnostics>('/api/diagnostics'),
  // ---- HTTPS cục bộ (tùy chọn) ----
  tlsStatus: () => request<LocalTlsStatus>('/api/tls/status'),
  generateTlsCert: () => request<LocalTlsStatus>('/api/tls/generate', { method: 'POST', body: '{}' }),
  deleteTlsCert: () => request<LocalTlsStatus>('/api/tls/cert', { method: 'DELETE' }),
  // ---- Gửi từ xa (khác mạng — relay tự host E2EE) ----
  remoteRelayStatus: () => request<RemoteRelayStatus>('/api/remote-relay/status'),
  updateRemoteRelayConfig: (payload: {
    enabled?: boolean;
    relayUrl?: string;
    senderUrl?: string;
    registerToken?: string;
    clearRegisterToken?: boolean;
  }) =>
    request<RemoteRelayStatus>('/api/remote-relay/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  createRemoteRelaySession: (payload?: { label?: string; ttlMinutes?: number }) =>
    request<RemoteRelaySessionCreated>('/api/remote-relay/sessions', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  closeRemoteRelaySession: () =>
    request<{ closed: RemoteRelaySessionInfo | null; status: RemoteRelayStatus }>(
      '/api/remote-relay/sessions',
      { method: 'DELETE' },
    ),
};

export interface FileTargetRef {
  name: string;
  relativePath?: string;
  inboxId?: string;
}

export function resolveFileEndpoint(target: string | FileTargetRef): { url: string; downloadName: string } {
  if (typeof target === 'string') {
    return { url: `/api/files/${encodeURIComponent(target)}`, downloadName: target };
  }
  if (target.inboxId) {
    return {
      url: `/api/inbox/${encodeURIComponent(target.inboxId)}/download`,
      downloadName: target.name,
    };
  }
  return { url: `/api/files/${encodeURIComponent(target.name)}`, downloadName: target.name };
}

/** Upload 1 file bằng XHR để có tiến độ, tốc độ, ETA và hủy chủ động (AbortSignal). Field multipart: "file". */
/** Đo tốc độ tải xuống LAN: đếm byte thật nhận được, hủy được qua AbortSignal. */
export async function speedTestDownload(
  bytes: number,
  signal: AbortSignal,
  onBytes?: (received: number) => void,
): Promise<number> {
  const res = await fetch(`/api/diagnostics/speed/download?bytes=${bytes}`, {
    headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : {},
    signal,
    cache: 'no-store',
  });
  if (!res.ok || !res.body) throw new Error(`Đo tốc độ tải xuống thất bại (${res.status})`);
  const reader = res.body.getReader();
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value?.byteLength ?? 0;
    onBytes?.(received);
  }
  return received;
}

/** Đo tốc độ tải lên LAN: gửi payload 0, server đếm rồi bỏ, không ghi đĩa. */
export async function speedTestUpload(bytes: number, signal: AbortSignal): Promise<number> {
  const payload = new Uint8Array(bytes);
  const res = await fetch('/api/diagnostics/speed/upload', {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
    },
    body: payload,
    signal,
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Đo tốc độ tải lên thất bại (${res.status})`);
  const data = (await res.json()) as { data?: { receivedBytes?: number } };
  return data.data?.receivedBytes ?? 0;
}

export function uploadFile(
  file: File,
  onProgress: (metrics: TransferMetrics) => void,
  signal?: AbortSignal,
): Promise<FileItem[]> {
  if (signal?.aborted) {
    return Promise.reject(new TransferCancelledError('Đã hủy tải lên'));
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const meter = new TransferMeter(file.size);
    let lastEmit = 0;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      xhr.abort();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.open('POST', '/api/upload');
    if (auth.token) xhr.setRequestHeader('Authorization', `Bearer ${auth.token}`);

    onProgress(meter.update(0, file.size));

    xhr.upload.onprogress = (e) => {
      const now = Date.now();
      const total = e.lengthComputable && e.total > 0 ? e.total : file.size;
      if (now - lastEmit >= 80 || e.loaded >= total) {
        lastEmit = now;
        onProgress(meter.update(e.loaded, total, now));
      }
    };
    xhr.onabort = () => {
      cleanup();
      reject(new TransferCancelledError('Đã hủy tải lên'));
    };
    xhr.onload = () => {
      cleanup();
      let body: Envelope<{ files?: FileItem[] }> | null = null;
      try { body = JSON.parse(xhr.responseText) as Envelope<{ files?: FileItem[] }>; } catch { /* không phải JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && body?.ok !== false) {
        onProgress(meter.finish());
        resolve(body?.data?.files ?? []);
      } else {
        const msg = httpStatusMessage(xhr.status, body?.error || body?.message);
        reject(new ApiError(msg, { status: xhr.status }));
      }
    };
    xhr.onerror = () => {
      cleanup();
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      reject(createNetworkError('upload', offline));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(
        new ApiError('Quá thời gian gửi file lên máy tính — hãy kiểm tra Wi-Fi rồi bấm Gửi lại.', {
          status: 408,
          kind: 'timeout',
          retryable: true,
        }),
      );
    };
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Chờ đủ lâu để Safari iOS chuyển Blob sang trình tải của hệ thống trước khi thu hồi URL.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

async function downloadInboxZipArchive(
  ids: string[],
): Promise<{ filename: string; included: number; skipped: number }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  let res: Response;
  try {
    res = await fetch('/api/inbox/zip', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ids }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw createNetworkError('download', offline);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Envelope<unknown> | null;
    throw new ApiError(httpStatusMessage(res.status, body?.error || body?.message), { status: res.status });
  }
  const cd = res.headers.get('Content-Disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(cd);
  const filename = match?.[1] ?? 'airbridge-files.zip';
  const included = Number(res.headers.get('X-AirBridge-Zip-Included') ?? ids.length) || ids.length;
  const skipped = Number(res.headers.get('X-AirBridge-Zip-Skipped') ?? 0) || 0;
  const blob = await res.blob();
  triggerBlobDownload(blob, filename);
  return { filename, included, skipped };
}

/** Upload 1 file theo từng đoạn nối tiếp kèm kiểm tra SHA-256 cuối file (tự nối tiếp khi đứt mạng). */
export function uploadFileWithResume(
  file: File,
  onProgress: (metrics: ResumableUploadProgress) => void,
  signal?: AbortSignal,
  folder?: { relativePath: string; folderBatchId: string },
  kind?: 'upload' | 'camera' | 'paste',
): Promise<ResumableUploadResult<FileItem>> {
  return uploadFileResumable<FileItem>({
    file,
    ...(kind ? { kind } : {}),
    ...(folder ? { relativePath: folder.relativePath, folderBatchId: folder.folderBatchId } : {}),
    token: auth.token,
    onProgress,
    signal,
  });
}

export interface FolderBatchCreated {
  batchId: string;
  rootName: string;
  fileCount: number;
  totalBytes: number;
  expiresAt: number;
  limits: { maxFiles: number; maxTotalBytes: number; maxPathSegments: number };
}

/** Khai báo một lần gửi thư mục để server cấp batch + ép trần số file/tổng dung lượng (r4). */
export function createFolderBatch(input: {
  rootName: string;
  fileCount: number;
  totalBytes: number;
}): Promise<FolderBatchCreated> {
  return request<FolderBatchCreated>('/api/folder-uploads', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** Gửi file từ máy tính chủ (/desktop hoặc Electron) sang iPhone đã ghép. */
export interface DesktopSendResult {
  files: FileItem[];
  targetDeviceName: string;
  onlineTargets: number;
  /** v1.5: biên nhận từng đích — online=false nghĩa là file đã vào Hộp thư của máy đó, chưa báo trực tiếp. */
  targets?: { id: string; name: string; online: boolean }[];
  targetDeviceIds?: string[];
}

export async function sendFileFromDesktop(
  file: File,
  targetDeviceId?: string | string[],
  onProgress?: (metrics: TransferMetrics) => void,
  signal?: AbortSignal,
): Promise<DesktopSendResult> {
  if (signal?.aborted) throw new TransferCancelledError('Đã hủy gửi file');
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const meter = new TransferMeter(file.size);
    let lastEmit = 0;
    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const cleanup = () => signal?.removeEventListener('abort', onAbort);

    const targetIds = (Array.isArray(targetDeviceId) ? targetDeviceId : targetDeviceId ? [targetDeviceId] : [])
      .map((x) => x.trim())
      .filter(Boolean);
    const qs = targetIds.length > 0 ? `?targetDeviceIds=${encodeURIComponent(targetIds.join(','))}` : '';
    xhr.open('POST', `/api/desktop/send${qs}`);
    if (targetIds.length > 0) xhr.setRequestHeader('X-Target-Device-Ids', targetIds.join(','));
    onProgress?.(meter.update(0, file.size));
    xhr.upload.onprogress = (e) => {
      const now = Date.now();
      const total = e.lengthComputable && e.total > 0 ? e.total : file.size;
      if (now - lastEmit >= 80 || e.loaded >= total) {
        lastEmit = now;
        onProgress?.(meter.update(e.loaded, total, now));
      }
    };
    xhr.onabort = () => {
      cleanup();
      reject(new TransferCancelledError('Đã hủy gửi file'));
    };
    xhr.onload = () => {
      cleanup();
      let body: Envelope<DesktopSendResult> | null = null;
      try {
        body = JSON.parse(xhr.responseText) as Envelope<DesktopSendResult>;
      } catch {
        /* không phải JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && body?.ok && body.data) {
        onProgress?.(meter.finish());
        resolve(body.data);
      } else {
        reject(new ApiError(httpStatusMessage(xhr.status, body?.error), { status: xhr.status }));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(createNetworkError('upload', typeof navigator !== 'undefined' && navigator.onLine === false));
    };
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

/**
 * Tải file từ PC qua fetch + ReadableStream kèm tự động nối tiếp (Range + If-Range) khi đứt mạng,
 * kiểm tra SHA-256 khi server/file có hash, hiển thị tiến độ, tốc độ, ETA và cho phép hủy.
 */
export async function downloadFileWithProgress(
  target: string | FileTargetRef,
  expectedSize: number,
  onProgress: (metrics: DownloadProgressInfo) => void,
  signal?: AbortSignal,
  expectedSha256?: string,
): Promise<{ resumedCount: number; checksumStatus: 'verified' | 'mismatch' | 'unverified'; sha256: string }> {
  const { url, downloadName } = resolveFileEndpoint(target);
  const result = await downloadResumable({
    url,
    token: auth.token,
    expectedSize,
    expectedSha256,
    onProgress,
    signal,
  });
  if (result.checksumStatus === 'mismatch') {
    result.chunks.length = 0;
    throw new ChecksumMismatchError(
      'File tải về bị lỗi khi truyền qua Wi-Fi — hãy bấm Tải lại.',
      {
        expectedSha256: result.expectedSha256 ?? expectedSha256 ?? '',
        actualSha256: result.sha256,
      },
    );
  }
  const blob = new Blob(result.chunks as BlobPart[], { type: result.contentType });
  result.chunks.length = 0;
  triggerBlobDownload(blob, downloadName);
  return {
    resumedCount: result.resumedCount,
    checksumStatus: result.checksumStatus,
    sha256: result.sha256,
  };
}

/**
 * Tải ảnh xem trước kèm header Authorization: Bearer
 * (KHÔNG đưa token vào URL/log) rồi tạo Object URL trong bộ nhớ. Người gọi phải tự revokeObjectURL.
 */
export async function fetchImagePreviewUrl(
  target: string | FileTargetRef,
  signal?: AbortSignal,
): Promise<string> {
  const { url, downloadName } = resolveFileEndpoint(target);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : undefined,
      signal,
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw createNetworkError('download', offline);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Envelope<unknown> | null;
    throw new ApiError(httpStatusMessage(res.status, body?.error || body?.message), { status: res.status });
  }
  const rawBlob = await res.blob();
  const mime = getPreviewImageMime(downloadName);
  const typedBlob = mime ? new Blob([rawBlob], { type: mime }) : rawBlob;
  return URL.createObjectURL(typedBlob);
}

/**
 * Đọc tối đa ~64KB đầu của file văn bản kèm header Authorization: Bearer
 * và header Range (KHÔNG đưa token vào URL/log, không tải cả file lớn vào RAM).
 */
export async function fetchTextPreview(
  target: string | FileTargetRef,
  expectedSize: number,
  signal?: AbortSignal,
): Promise<DecodedTextPreview> {
  const { url } = resolveFileEndpoint(target);
  const headers: Record<string, string> = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (expectedSize > 0) {
    headers.Range = `bytes=0-${TEXT_PREVIEW_MAX_BYTES - 1}`;
  }

  let res: Response;
  try {
    res = await fetch(url, { headers, signal });
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw createNetworkError('download', offline);
  }
  if (res.status === 416) {
    const totalFromRange = parseContentRangeTotal(res.headers.get('Content-Range'));
    if (totalFromRange === 0) {
      return decodeTextPreviewBytes(new Uint8Array(0), 0);
    }
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Envelope<unknown> | null;
    throw new ApiError(httpStatusMessage(res.status, body?.error || body?.message), { status: res.status });
  }

  const rangeTotal = parseContentRangeTotal(res.headers.get('Content-Range'));
  const contentLen = Number(res.headers.get('Content-Length') ?? NaN);
  const totalHint =
    rangeTotal ?? (Number.isFinite(contentLen) && contentLen >= 0 ? contentLen : expectedSize);

  const maxRead = TEXT_PREVIEW_MAX_BYTES + 1;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return decodeTextPreviewBytes(buf, totalHint, TEXT_PREVIEW_MAX_BYTES);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (received < maxRead) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxRead - received;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        received += remaining;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      received += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }
  return decodeTextPreviewBytes(combined, totalHint, TEXT_PREVIEW_MAX_BYTES);
}

/** Instant Camera-to-PC: gửi ảnh vừa chụp lên PC. savedOnPc chỉ true khi server xác nhận ghi xong. */
export async function uploadCamera(
  file: File,
): Promise<{ files: FileItem[]; savedOnPc: boolean; savedPath?: string }> {
  const form = new FormData();
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch('/api/camera', {
      method: 'POST',
      headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : undefined,
      body: form,
    });
  } catch {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw createNetworkError('upload', offline);
  }
  const body = (await res.json().catch(() => null)) as Envelope<{ files?: FileItem[] }> | null;
  if (!res.ok || body?.ok === false) {
    throw new ApiError(httpStatusMessage(res.status, body?.error || body?.message), { status: res.status });
  }
  const verdict = interpretSavedReceipt(body?.data);
  return {
    files: body?.data?.files ?? [],
    savedOnPc: verdict.savedOnPc,
    ...(verdict.savedPath ? { savedPath: verdict.savedPath } : {}),
  };
}

/** Thẻ <a> không gửi được header nên token đi qua query (dự phòng cho file rất lớn / tải trực tiếp). */
export function downloadUrl(target: string | FileTargetRef): string {
  const { url } = resolveFileEndpoint(target);
  return auth.token ? `${url}?token=${encodeURIComponent(auth.token)}` : url;
}

/** URL phát/xem nội tuyến (video/audio/PDF) dùng Range endpoint đã xác thực. */
export function inlinePreviewUrl(target: string | FileTargetRef): string {
  const { url } = resolveFileEndpoint(target);
  const params = new URLSearchParams({ inline: '1' });
  if (auth.token) params.set('token', auth.token);
  return `${url}?${params.toString()}`;
}

export function wsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws?token=${encodeURIComponent(auth.token ?? '')}`;
}

export function desktopWsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

export function formatBytes(n: number): string {
  return formatBytesValue(n);
}

export function formatTime(t: string | number | undefined): string {
  if (t == null) return '';
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? String(t) : d.toLocaleString('vi-VN');
}
