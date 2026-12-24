import { useEffect, useRef, useState } from 'react';
import { useI18n } from './I18nProvider';
import { api } from '../api';
import {
  ClipboardSyncGuard,
  loadClipboardAutoSync,
  saveClipboardAutoSync,
} from '../clipboard-sync';

/**
 * Tự đồng bộ clipboard (Round F, mặc định tắt): khi bật, cứ 3 giây đọc
 * clipboard máy này (chỉ khi tab đang hiện và có tiêu điểm — iOS không cho
 * đọc clipboard khi tab ẩn) và gửi chữ mới sang máy kia; chữ đến từ máy kia
 * được ghi vào clipboard máy này. Chống vòng lặp bằng băm nội dung.
 * Hook chạy ở cấp app (mọi tab), thẻ bật/tắt chỉ hiện ở tab Chép/Dán.
 */
export function useClipboardAutoSync(incomingText?: string) {
  const [enabled, setEnabled] = useState(() =>
    typeof localStorage !== 'undefined' ? loadClipboardAutoSync(localStorage) : false,
  );
  const [blocked, setBlocked] = useState(false);
  const guardRef = useRef(new ClipboardSyncGuard());
  const firstIncomingRef = useRef(true);

  useEffect(() => {
    if (!enabled || !incomingText) return;
    if (firstIncomingRef.current) {
      firstIncomingRef.current = false;
      guardRef.current.markReceived(incomingText);
      return;
    }
    if (!guardRef.current.shouldApplyRemote(incomingText)) return;
    guardRef.current.markReceived(incomingText);
    navigator.clipboard?.writeText(incomingText).catch(() => setBlocked(true));
  }, [enabled, incomingText]);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    const poll = async () => {
      if (stopped || document.visibilityState !== 'visible' || !document.hasFocus()) return;
      if (!navigator.clipboard?.readText) {
        setBlocked(true);
        return;
      }
      try {
        const text = await navigator.clipboard.readText();
        setBlocked(false);
        if (!stopped && guardRef.current.shouldSend(text)) {
          guardRef.current.markSent(text);
          await api.sendClipboardAutoSync(text);
        }
      } catch {
        if (!stopped) setBlocked(true);
      }
    };
    const timer = setInterval(() => void poll(), 3000);
    void poll();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [enabled]);

  function toggle(next: boolean) {
    setEnabled(next);
    setBlocked(false);
    firstIncomingRef.current = true;
    saveClipboardAutoSync(next, typeof localStorage !== 'undefined' ? localStorage : null);
  }

  return { enabled, blocked, toggle };
}

export function ClipboardAutoSyncCard({
  enabled,
  blocked,
  toggle,
}: ReturnType<typeof useClipboardAutoSync>) {
  const { t } = useI18n();
  return (
    <div className="mt-4 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
      <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-slate-100">{t('clipSync.title')}</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-slate-300">{t('clipSync.hint')}</span>
        </span>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
          aria-label={t('clipSync.title')}
          className="h-6 w-6 shrink-0 accent-cyan-400"
        />
      </label>
      {enabled && blocked && (
        <p role="status" className="mt-2 text-xs leading-relaxed text-amber-100">
          {t('clipSync.blocked')}
        </p>
      )}
    </div>
  );
}
