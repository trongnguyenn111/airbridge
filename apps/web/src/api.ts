// Lớp gọi API AirBridge (cùng origin, cổng 8765). Mọi response dạng { ok, data }.
import {
  decodeTextPreviewBytes,
  getPreviewImageMime,
  parseContentRangeTotal,
  TEXT_PREVIEW_MAX_BYTES,
  type DecodedTextPreview,
} from './preview';
import { TransferMeter, formatBytesValue, type TransferMetrics } from './transfer';

const TOKEN_KEY = 'airbridge_token';
const DEVICE_ID_KEY = 'airbridge_device_id';
const DEVICE_NAME_KEY = 'airbridge_device_name';

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  get deviceId() { return localStorage.getItem(DEVICE_ID_KEY); },
  get deviceName() { return localStorage.getItem(DEVICE_NAME_KEY); },
  save(token: string, deviceId: string, deviceName: string) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(DEVICE_ID_KEY, deviceId);
    localStorage.setItem(DEVICE_NAME_KEY, deviceName);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(DEVICE_ID_KEY);
    localStorage.removeItem(DEVICE_NAME_KEY);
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
  | { type: 'pairing'; device?: { name?: string } }
  | { type: 'upload'; file?: { name?: string; size?: number }; from?: string }
  | { type: 'clipboard'; item?: { text?: string; from?: string; at?: string; source?: ClipboardSource } }
  | { type: 'open-link'; url?: string; from?: string }
  | { type: 'revoke'; deviceId?: string }
  | { type: 'camera'; file?: { name?: string; size?: number }; from?: string }
  | { type: 'settings'; settings?: AirBridgeSettings };

interface Envelope<T> { ok: boolean; data: T; error?: string; message?: string }

export class TransferCancelledError extends Error {
  constructor(message = 'Đã hủy truyền file') {
    super(message);
    this.name = 'TransferCancelledError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (auth.token) headers.set('Authorization', `Bearer ${auth.token}`);
  if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  const res = await fetch(path, { ...init, headers });
  const body = (await res.json().catch(() => null)) as Envelope<T> | T | null;
  if (!res.ok || (body && typeof body === 'object' && 'ok' in body && !(body as Envelope<T>).ok)) {
    const msg = (body as Envelope<T> | null)?.error || (body as Envelope<T> | null)?.message;
    throw new Error(msg || `Máy chủ trả lỗi ${res.status}`);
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
        reject(new Error(body?.error || body?.message || `Tải lên thất bại (${xhr.status})`));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error('Mất kết nối tới máy tính'));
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
 * Tải file từ PC qua fetch + ReadableStream để hiển thị tiến độ, tốc độ, ETA và cho phép hủy.
 * (Với file quá lớn trên thiết bị ít RAM, PWA vẫn giữ liên kết tải trực tiếp của trình duyệt.)
 */
export async function downloadFileWithProgress(
  name: string,
  expectedSize: number,
  onProgress: (metrics: TransferMetrics) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw new TransferCancelledError('Đã hủy tải xuống');
  const meter = new TransferMeter(expectedSize);
  onProgress(meter.update(0, expectedSize));

  let res: Response;
  try {
    res = await fetch(`/api/files/${encodeURIComponent(name)}`, {
      headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : undefined,
      signal,
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new TransferCancelledError('Đã hủy tải xuống');
    }
    throw new Error('Mất kết nối tới máy tính');
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Envelope<unknown> | null;
    throw new Error(body?.error || body?.message || `Tải xuống thất bại (${res.status})`);
  }

  const headerLen = Number(res.headers.get('Content-Length') ?? 0);
  const total = headerLen > 0 ? headerLen : expectedSize;
  const contentType = res.headers.get('Content-Type') ?? 'application/octet-stream';

  if (!res.body) {
    const blob = await res.blob();
    onProgress(meter.finish());
    triggerBlobDownload(blob, name);
    return;
  }

  const reader = res.body.getReader();
  const chunks: BlobPart[] = [];
  let loaded = 0;
  let lastEmit = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        const now = Date.now();
        if (now - lastEmit >= 80 || loaded >= total) {
          lastEmit = now;
          onProgress(meter.update(loaded, total, now));
        }
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new TransferCancelledError('Đã hủy tải xuống');
    }
    throw new Error('Mất kết nối khi đang tải file');
  }

  const blob = new Blob(chunks, { type: contentType });
  onProgress(meter.finish());
  triggerBlobDownload(blob, name);
}

/**
 * Tải ảnh xem trước qua endpoint /api/files/:filename kèm header Authorization: Bearer
 * (KHÔNG đưa token vào URL/log) rồi tạo Object URL trong bộ nhớ. Người gọi phải tự revokeObjectURL.
 */
export async function fetchImagePreviewUrl(name: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`/api/files/${encodeURIComponent(name)}`, {
    headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : undefined,
    signal,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Envelope<unknown> | null;
    throw new Error(body?.error || body?.message || `Không mở được ảnh (${res.status})`);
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

  const res = await fetch(`/api/files/${encodeURIComponent(name)}`, { headers, signal });
  if (res.status === 416) {
    const totalFromRange = parseContentRangeTotal(res.headers.get('Content-Range'));
    if (totalFromRange === 0) {
      return decodeTextPreviewBytes(new Uint8Array(0), 0);
    }
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Envelope<unknown> | null;
    throw new Error(body?.error || body?.message || `Không đọc được file (${res.status})`);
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
  const res = await fetch('/api/camera', {
    method: 'POST',
    headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : undefined,
    body: form,
  });
  const body = (await res.json().catch(() => null)) as Envelope<{ files?: FileItem[] }> | null;
  if (!res.ok || body?.ok === false) throw new Error(body?.error || `Gửi ảnh thất bại (${res.status})`);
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
