// Logic thuần khôi phục trạng thái phiên và tab đang mở sau khi reload trang (PWA).
// NGUYÊN TẮC RIÊNG TƯ: chỉ lưu tên tab UI (send/files/clip/link/remote), không lưu PIN/token/clipboard.
import { isUnauthorizedError, toVietnameseError } from './errors.js';

export const ACTIVE_TAB_KEY = 'airbridge_active_tab';
export const VALID_MOBILE_TABS = ['send', 'files', 'clip', 'link', 'remote'] as const;
export type MobileTab = (typeof VALID_MOBILE_TABS)[number];

export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface BootstrapStatusLike {
  paired: boolean;
  deviceName?: string;
  serverName?: string;
  lanUrl?: string;
}

export type BootstrapResult =
  | { ok: true; status: BootstrapStatusLike }
  | { ok: false; error: unknown };

export interface BootstrapDecision {
  paired: boolean;
  clearAuth: boolean;
  /** true khi giữ nguyên phiên đã ghép đôi dù server đang tạm mất kết nối lúc reload. */
  degraded: boolean;
  status?: BootstrapStatusLike;
  notice?: string;
}

/**
 * Quyết định trạng thái sau khi tải lại trang PWA:
 * - Không có token -> màn ghép đôi.
 * - Server xác nhận paired=true -> vào app bình thường.
 * - Server xác nhận paired=false hoặc trả 401 -> xóa token cũ, về màn ghép đôi kèm lý do rõ ràng.
 * - Lỗi mạng / server tạm khởi động lại -> GIỮ phiên đã ghép đôi để WebSocket tự nối lại (không đá ra màn ghép đôi).
 */
export function decideBootstrapSession(
  hasToken: boolean,
  result: BootstrapResult,
): BootstrapDecision {
  if (!hasToken) {
    return { paired: false, clearAuth: false, degraded: false };
  }
  if (result.ok) {
    if (result.status.paired) {
      return { paired: true, clearAuth: false, degraded: false, status: result.status };
    }
    return {
      paired: false,
      clearAuth: true,
      degraded: false,
      notice: 'Phiên ghép đôi trước đó đã kết thúc hoặc bị thu hồi trên PC. Hãy ghép đôi lại bằng mã PIN mới.',
    };
  }
  if (isUnauthorizedError(result.error)) {
    return {
      paired: false,
      clearAuth: true,
      degraded: false,
      notice: toVietnameseError(
        result.error,
        'Phiên ghép đôi đã hết hạn hoặc bị thu hồi trên PC. Hãy ghép đôi lại bằng mã PIN mới.',
      ),
    };
  }
  // Lỗi mạng tạm thời khi reload (PC đang ngủ/khởi động lại/Wi-Fi đang nối lại):
  // giữ trạng thái đã ghép đôi và để WebSocket tự hồi phục.
  return { paired: true, clearAuth: false, degraded: true };
}

function resolveSessionStorage(storage?: SessionStorageLike | null): SessionStorageLike | null {
  if (storage !== undefined) return storage;
  try {
    const candidate = (globalThis as { sessionStorage?: SessionStorageLike }).sessionStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

export function loadSavedMobileTab(storage?: SessionStorageLike | null, search?: string): MobileTab {
  // Shortcut PWA (manifest) mở /?tab=clip — ưu tiên tham số này hơn tab đã lưu.
  const query = search ?? (globalThis as { location?: { search?: string } }).location?.search ?? '';
  const fromUrl = new URLSearchParams(query).get('tab');
  if (fromUrl && (VALID_MOBILE_TABS as readonly string[]).includes(fromUrl)) {
    return fromUrl as MobileTab;
  }
  const store = resolveSessionStorage(storage);
  if (!store) return 'send';
  try {
    const raw = store.getItem(ACTIVE_TAB_KEY);
    if (raw && (VALID_MOBILE_TABS as readonly string[]).includes(raw)) {
      return raw as MobileTab;
    }
  } catch {
    /* trình duyệt chặn storage */
  }
  return 'send';
}

export function saveMobileTab(tab: MobileTab, storage?: SessionStorageLike | null): void {
  const store = resolveSessionStorage(storage);
  if (!store) return;
  try {
    store.setItem(ACTIVE_TAB_KEY, tab);
  } catch {
    /* trình duyệt chặn storage */
  }
}

export type PhoneKind = 'iphone' | 'android' | 'other';

/**
 * Nhận diện loại điện thoại từ user-agent để đặt tên thiết bị mặc định và chữ hướng dẫn đúng máy.
 * Chỉ là gợi ý hiển thị — mọi luồng gửi file dùng API web chuẩn (File/XHR/fetch) chung cho
 * iOS Safari và Android Chrome; Android thật chưa đo (xem README/CHANGELOG).
 */
export function detectPhoneKind(userAgent: string): PhoneKind {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iphone';
  if (/Android/i.test(userAgent)) return 'android';
  return 'other';
}

export function defaultDeviceName(userAgent: string): string {
  const kind = detectPhoneKind(userAgent);
  if (kind === 'android') return 'Android';
  if (kind === 'iphone') return 'iPhone';
  return 'Điện thoại';
}
