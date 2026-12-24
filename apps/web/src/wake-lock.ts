// Wake Lock (Round H1): giữ màn hình sáng khi đang gửi/tải để iOS không khóa
// máy giữa chừng. Không hỗ trợ / bị từ chối thì im lặng bỏ qua (không chặn
// truyền file), chỉ nhắc ngắn trong UI.

export interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

export interface WakeLockNavigatorLike {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export function wakeLockSupported(nav: WakeLockNavigatorLike | undefined | null): boolean {
  return typeof nav?.wakeLock?.request === 'function';
}

/** Chỉ giữ màn hình khi thật sự đang truyền và tab đang hiện. */
export function shouldHoldWakeLock(active: boolean, visibilityState: string): boolean {
  return active && visibilityState === 'visible';
}

/**
 * Xin Wake Lock; trả sentinel hoặc null khi không hỗ trợ/bị từ chối.
 * Không bao giờ ném lỗi ra ngoài.
 */
export async function requestWakeLock(
  nav: WakeLockNavigatorLike | undefined | null,
): Promise<WakeLockSentinelLike | null> {
  if (!wakeLockSupported(nav)) return null;
  try {
    return await nav!.wakeLock!.request('screen');
  } catch {
    return null;
  }
}

export async function releaseWakeLock(
  sentinel: WakeLockSentinelLike | null | undefined,
): Promise<void> {
  if (!sentinel || sentinel.released) return;
  try {
    await sentinel.release();
  } catch {
    /* đã tự nhả */
  }
}
