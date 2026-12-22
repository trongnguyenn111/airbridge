import { useEffect, useState } from 'react';
import type { WsConnStatus } from '../ws';

interface WsStatusBadgeProps {
  status: WsConnStatus;
  onReconnect?: () => void;
  /** Ghi đè nhãn khi chưa ghép đôi (dùng trên PWA). */
  unpairedLabel?: string;
  /** Ẩn nút "Nối lại ngay" trong badge khi bên dưới đã hiện banner có nút riêng. */
  hideRetryButton?: boolean;
}

export function useRetryCountdown(nextRetryAt: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (nextRetryAt === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [nextRetryAt]);
  if (nextRetryAt === null) return null;
  return Math.max(0, Math.ceil((nextRetryAt - now) / 1000));
}

export default function WsStatusBadge({
  status,
  onReconnect,
  unpairedLabel,
  hideRetryButton = false,
}: WsStatusBadgeProps) {
  const waitSec = useRetryCountdown(status.state === 'reconnecting' ? status.nextRetryAt : null);

  if (unpairedLabel) {
    return (
      <div className="flex items-center gap-2 text-xs text-slate-300" aria-live="polite">
        <span className="h-2.5 w-2.5 rounded-full bg-slate-500" />
        <span>{unpairedLabel}</span>
      </div>
    );
  }

  let dotClass = 'bg-slate-500';
  let label = 'Đang kết nối…';
  if (status.state === 'connected') {
    dotClass = 'dot-live bg-emerald-400';
    label = 'Đã kết nối';
  } else if (status.state === 'connecting') {
    dotClass = 'bg-amber-400';
    label = 'Đang kết nối…';
  } else if (status.state === 'reconnecting') {
    dotClass = 'bg-amber-400';
    label =
      waitSec !== null && waitSec > 0
        ? `Nối lại sau ${waitSec}s (lần ${status.attempt})`
        : `Đang nối lại (lần ${status.attempt})…`;
  } else if (status.state === 'offline') {
    dotClass = 'bg-red-400';
    label = 'Ngoại tuyến';
  } else if (status.state === 'unauthorized') {
    dotClass = 'bg-red-400';
    label = 'Không có quyền';
  }

  const showRetry =
    !hideRetryButton &&
    (status.state === 'reconnecting' || status.state === 'offline') &&
    Boolean(onReconnect);

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-slate-300" aria-live="polite">
      <span className="inline-flex items-center gap-1.5">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} />
        <span>{label}</span>
      </span>
      {showRetry && (
        <button
          type="button"
          onClick={onReconnect}
          className="rounded-lg border border-white/15 bg-white/10 px-2 py-0.5 text-[11px] font-medium text-sky-200 transition hover:bg-white/20 active:scale-95"
        >
          Nối lại ngay
        </button>
      )}
    </div>
  );
}
