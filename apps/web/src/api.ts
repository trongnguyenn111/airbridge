// Lớp gọi API AirBridge (cùng origin, cổng 8765). Mọi response dạng { ok, data }.
import {
  downloadResumable,
  TransferCancelledError,
  type DownloadProgressInfo,
} from './download-resume';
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
import { TransferMeter, formatBytesValue, type TransferMetrics } from './transfer';

export {
  ApiError,
  TransferCancelledError,
  isNetworkError,
  isUnauthorizedError,
  toVietnameseError,
  type DownloadProgressInfo,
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

export interface Status { paired: boolean; deviceName?: string; serverName?: string; lanUrl?: string }
export interface FileItem { name: string; size: number; mtime: string | number; convertedFrom?: string; conversionError?: string }
export type ClipboardSource = 'device' | 'desktop' | 'shortcut' | 'system';
export interface ClipItem { text: string; at: string | number; from?: string; source?: ClipboardSource }
export interface Device {
  id?: string; deviceId?: string; deviceName?: string; name?: string;
  createdAt?: string; lastSeenAt?: string; online?: boolean;
}
export interface AirBridgeSettings { heicConvert: boolean; remoteEnabled: boolean; downloadDir: string }
export interface SettingsInfo {
  settings: AirBridgeSettings; effectiveDownloadDir: string;
  version?: string; platform?: string; serverName?: string; devices?: number; lanUrl?: string;
}
export type RemoteAction = 'volume-up' | 'volume-down' | 'mute' | 'media-play-pause' | 'media-next' | 'media-prev' | 'lock';
export interface PairingCreate {
  pin: string; expiresAt?: string | number; ttlMs?: number;
  url?: string; pairUrl?: string; pairingUrl?: string; lanUrl?: string;
}
export type WsEvent =
  | { type: 'pairing'; device?: { id?: string; name?: string } }
  | { type: 'presence'; deviceId?: string; online?: boolean }
  | { type: 'upload'; file?: { name?: string; size?: number }; from?: string }
  | { type: 'clipboard'; item?: { text?: string; from?: string; at?: string; source?: ClipboardSource } }
  | { type: 'open-link'; url?: string; from?: string }
  | { type: 'revoke'; deviceId?: string }
  | { type: 'camera'; file?: { name?: string; size?: number }; from?: string }
  | { type: 'settings'; settings?: AirBridgeSettings };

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
  clipboard: (q?: string) =>
    request<{ items: ClipItem[] }>(q?.trim() ? `/api/clipboard?q=${encodeURIComponent(q.trim())}` : '/api/clipboard'),
  sendClipboard: (text: string) =>
    request<unknown>('/api/clipboard', { method: 'POST', body: JSON.stringify({ text }) }),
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
  settings: () => request<SettingsInfo>('/api/settings'),
  updateSettings: (patch: Partial<AirBridgeSettings>) =>
    request<SettingsInfo>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  remote: (action: RemoteAction) =>
    request<{ action: RemoteAction }>('/api/remote', { method: 'POST', body: JSON.stringify({ action }) }),
  openFolder: () => request<{ dir: string }>('/api/open-folder', { method: 'POST', body: '{}' }),
};

/** Upload 1 file bằng XHR để có tiến độ, tốc độ, ETA và hủy chủ động (AbortSignal). Field multipart: "file". */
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

/**
 * Tải file từ PC qua fetch + ReadableStream kèm tự động nối tiếp (Range + If-Range) khi đứt mạng,
 * hiển thị tiến độ, tốc độ, ETA và cho phép hủy.
 * (Với file quá lớn trên thiết bị ít RAM, PWA vẫn giữ liên kết tải trực tiếp của trình duyệt.)
 */
export async function downloadFileWithProgress(
  name: string,
  expectedSize: number,
  onProgress: (metrics: DownloadProgressInfo) => void,
  signal?: AbortSignal,
): Promise<{ resumedCount: number }> {
  const result = await downloadResumable({
    url: `/api/files/${encodeURIComponent(name)}`,
    token: auth.token,
    expectedSize,
    onProgress,
    signal,
  });
  const blob = new Blob(result.chunks as BlobPart[], { type: result.contentType });
  result.chunks.length = 0;
  triggerBlobDownload(blob, name);
  return { resumedCount: result.resumedCount };
}

/**
 * Tải ảnh xem trước qua endpoint /api/files/:filename kèm header Authorization: Bearer
 * (KHÔNG đưa token vào URL/log) rồi tạo Object URL trong bộ nhớ. Người gọi phải tự revokeObjectURL.
 */
export async function fetchImagePreviewUrl(name: string, signal?: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`/api/files/${encodeURIComponent(name)}`, {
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
  const mime = getPreviewImageMime(name);
  const typedBlob = mime ? new Blob([rawBlob], { type: mime }) : rawBlob;
  return URL.createObjectURL(typedBlob);
}

/**
 * Đọc tối đa ~64KB đầu của file văn bản qua endpoint /api/files/:filename kèm header Authorization: Bearer
 * và header Range (KHÔNG đưa token vào URL/log, không tải cả file lớn vào RAM).
 */
export async function fetchTextPreview(
  name: string,
  expectedSize: number,
  signal?: AbortSignal,
): Promise<DecodedTextPreview> {
  const headers: Record<string, string> = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (expectedSize > 0) {
    headers.Range = `bytes=0-${TEXT_PREVIEW_MAX_BYTES - 1}`;
  }

  let res: Response;
  try {
    res = await fetch(`/api/files/${encodeURIComponent(name)}`, { headers, signal });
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

/** Instant Camera-to-PC: gửi ảnh vừa chụp lên PC. */
export async function uploadCamera(file: File): Promise<FileItem[]> {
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
  return body?.data?.files ?? [];
}

/** Thẻ <a> không gửi được header nên token đi qua query (dự phòng cho file rất lớn / tải trực tiếp). */
export function downloadUrl(name: string): string {
  return `/api/files/${encodeURIComponent(name)}?token=${encodeURIComponent(auth.token ?? '')}`;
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
