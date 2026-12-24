import { useEffect, useRef, useState } from 'react';
import {
  releaseWakeLock,
  requestWakeLock,
  shouldHoldWakeLock,
  wakeLockSupported,
  type WakeLockNavigatorLike,
  type WakeLockSentinelLike,
} from '../wake-lock';

/**
 * Giữ màn hình sáng trong lúc `active` (đang gửi/tải). Tab ẩn thì hệ thống tự
 * nhả; quay lại tab mà vẫn đang truyền thì xin lại. Trả về true khi đang giữ.
 */
export function useWakeLock(active: boolean): boolean {
  const [held, setHeld] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const nav = navigator as unknown as WakeLockNavigatorLike;
    if (!wakeLockSupported(nav)) return;

    async function acquire() {
      if (stopped || sentinelRef.current) return;
      if (!shouldHoldWakeLock(true, document.visibilityState)) return;
      const sentinel = await requestWakeLock(nav);
      if (stopped) {
        void releaseWakeLock(sentinel);
        return;
      }
      sentinelRef.current = sentinel;
      setHeld(Boolean(sentinel));
      sentinel?.addEventListener?.('release', () => {
        if (sentinelRef.current === sentinel) sentinelRef.current = null;
        setHeld(false);
      });
    }
    function onVisibility() {
      if (document.visibilityState === 'visible') void acquire();
    }
    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      setHeld(false);
      void releaseWakeLock(sentinel);
    };
  }, [active]);

  return held;
}
