import { useEffect, useState } from 'react';
import type { WsConnStatus } from '../ws';
import { useI18n } from './I18nProvider';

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
  const { t } = useI18n();
  const waitSec = useRetryCountdown(status.state === 'reconnecting' ? status.nextRetryAt : null);

  if (unpairedLabel) {
    return (
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-300" aria-live="polite">
        <span className="h-3 w-3 shrink-0 rounded-full bg-slate-400" />
        <span>{unpairedLabel}</span>
      </div>
    );
  }

  let dotClass = 'bg-slate-400';
  let label = t('ws.connecting');
  if (status.state === 'connected') {
    dotClass = 'dot-live bg-emerald-400';
    label = t('ws.connected');
  } else if (status.state === 'connecting') {
    dotClass = 'bg-amber-400';
    label = t('ws.connecting');
  } else if (status.state === 'reconnecting') {
    dotClass = 'bg-amber-400';
    label =
      waitSec !== null && waitSec > 0
        ? t('ws.reconnectIn', { sec: waitSec })
        : t('ws.reconnecting');
  } else if (status.state === 'offline') {
    dotClass = 'bg-rose-400';
    label = t('ws.offline');
  } else if (status.state === 'unauthorized') {
    dotClass = 'bg-rose-400';
    label = t('ws.unauthorized');
  }

  const showRetry =
    !hideRetryButton &&
    (status.state === 'reconnecting' || status.state === 'offline') &&
    Boolean(onReconnect);

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-sm font-semibold text-slate-100" aria-live="polite">
      <span className="inline-flex items-center gap-1.5">
        <span className={`h-3 w-3 shrink-0 rounded-full ${dotClass}`} />
        <span>{label}</span>
      </span>
      {showRetry && (
        <button
          type="button"
          onClick={onReconnect}
          className="min-h-[44px] rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-semibold text-sky-200 transition hover:bg-white/20 active:scale-95"
        >
          {t('ws.reconnect')}
        </button>
      )}
    </div>
  );
}
