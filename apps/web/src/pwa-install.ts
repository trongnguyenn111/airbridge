// Cài AirBridge lên màn hình chính (Round D): logic thuần để test được.
// iOS Safari không có beforeinstallprompt — chỉ hướng dẫn tay; Android/Chrome
// có prompt thật thì hiện nút cài. Đã chạy standalone hoặc đã bấm ẩn thì thôi.

export const INSTALL_DISMISS_KEY = 'airbridge.installDismissed';

export function isStandaloneDisplay(matchMediaFn?: (q: string) => { matches: boolean }, nav?: { standalone?: boolean }): boolean {
  if (nav?.standalone === true) return true;
  try {
    return Boolean(matchMediaFn?.('(display-mode: standalone)').matches);
  } catch {
    return false;
  }
}

export function isIosDevice(userAgent: string, platform = '', maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  // iPadOS mới báo là Macintosh nhưng có cảm ứng đa điểm.
  return /Macintosh/i.test(userAgent) && platform === 'MacIntel' && maxTouchPoints > 1;
}

export interface InstallVisibility {
  standalone: boolean;
  dismissed: boolean;
  hasNativePrompt: boolean;
  isIos: boolean;
}

export function shouldShowInstallCard(v: InstallVisibility): boolean {
  if (v.standalone || v.dismissed) return false;
  return v.hasNativePrompt || v.isIos;
}

export function loadInstallDismissed(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(INSTALL_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveInstallDismissed(storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    storage?.setItem(INSTALL_DISMISS_KEY, '1');
  } catch {
    /* trình duyệt chặn storage */
  }
}
