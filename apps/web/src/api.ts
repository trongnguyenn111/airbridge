// Lớp gọi API AirBridge (cùng origin, cổng 8765). Mọi response dạng { ok, data }.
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
export interface ClipItem { text: string; at: string | number; from?: string }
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
  pin: string; expiresAt?: string | number;
  url?: string; pairUrl?: string; pairingUrl?: string; lanUrl?: string;
}
export type WsEvent =
  | { type: 'pairing'; device?: { name?: string } }
  | { type: 'upload'; file?: { name?: string }; from?: string }
  | { type: 'clipboard'; item?: { text?: string; from?: string } }
  | { type: 'open-link'; url?: string; from?: string }
  | { type: 'revoke'; deviceId?: string }
  | { type: 'camera'; file?: { name?: string }; from?: string }
  | { type: 'settings'; settings?: AirBridgeSettings };

interface Envelope<T> { ok: boolean; data: T; error?: string; message?: string }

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
  clipboard: () => request<{ items: ClipItem[] }>('/api/clipboard'),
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

/** Upload 1 file bằng XHR để có progress thật. Field multipart: "file". */
export function uploadFile(file: File, onProgress: (pct: number) => void): Promise<FileItem[]> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    if (auth.token) xhr.setRequestHeader('Authorization', `Bearer ${auth.token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body: Envelope<{ files?: FileItem[] }> | null = null;
      try { body = JSON.parse(xhr.responseText) as Envelope<{ files?: FileItem[] }>; } catch { /* không phải JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && body?.ok !== false) { onProgress(100); resolve(body?.data?.files ?? []); }
      else reject(new Error(body?.error || body?.message || `Tải lên thất bại (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Mất kết nối tới máy tính'));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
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

/** Thẻ <a> không gửi được header nên token đi qua query. */
export function downloadUrl(name: string): string {
  return `/api/files/${encodeURIComponent(name)}?token=${encodeURIComponent(auth.token ?? '')}`;
}

export function wsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws?token=${encodeURIComponent(auth.token ?? '')}`;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024; let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export function formatTime(t: string | number | undefined): string {
  if (t == null) return '';
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? String(t) : d.toLocaleString('vi-VN');
}
