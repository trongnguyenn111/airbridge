import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import {
  api,
  isUnauthorizedError,
  toVietnameseError,
  type PlatformCapabilities,
  type RemoteCommand,
  type RemoteResult,
  type RemoteSimpleAction,
  type RemoteSpecialKey,
} from '../api';

interface RemoteControlSectionProps {
  remoteEnabled: boolean | null;
  capabilities: PlatformCapabilities | null;
  canToggleRemote?: boolean;
  onToggleRemote?: (enabled: boolean) => Promise<void>;
  onRefreshStatus?: () => void;
  onAuthLoss: (msg: string) => void;
  onToast: (msg: string, kind?: 'ok' | 'error' | 'info') => void;
}

type RemoteSubTab = 'mouse' | 'keyboard' | 'media';
type DangerConfirmAction = 'lock' | 'power-shutdown' | 'power-restart';

const PRIMARY_KEYS: { key: RemoteSpecialKey; label: string }[] = [
  { key: 'Enter', label: '↵ Enter' },
  { key: 'Backspace', label: '⌫ Xóa' },
  { key: 'Space', label: '␣ Cách' },
  { key: 'Tab', label: '⇥ Tab' },
  { key: 'Escape', label: 'Esc' },
];

const NAV_KEYS: { key: RemoteSpecialKey; label: string }[] = [
  { key: 'ArrowLeft', label: '←' },
  { key: 'ArrowUp', label: '↑' },
  { key: 'ArrowDown', label: '↓' },
  { key: 'ArrowRight', label: '→' },
  { key: 'Home', label: 'Đầu dòng' },
  { key: 'End', label: 'Cuối dòng' },
  { key: 'PageUp', label: 'Trang lên' },
  { key: 'PageDown', label: 'Trang xuống' },
];

const FUNCTION_KEYS: RemoteSpecialKey[] = [
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
];

const MEDIA_BUTTONS: [RemoteSimpleAction, string, string][] = [
  ['volume-down', '🔉', 'Giảm âm'],
  ['mute', '🔇', 'Tắt tiếng'],
  ['volume-up', '🔊', 'Tăng âm'],
  ['media-prev', '⏮️', 'Bài trước'],
  ['media-play-pause', '⏯️', 'Phát / Dừng'],
  ['media-next', '⏭️', 'Bài sau'],
];

const MAX_REMOTE_TEXT = 500;
const MOVE_FLUSH_MS = 48;
const SCROLL_FLUSH_MS = 65;

function clamp(v: number, max: number): number {
  return Math.max(-max, Math.min(max, Math.round(v)));
}

export default function RemoteControlSection({
  remoteEnabled,
  capabilities,
  canToggleRemote = false,
  onToggleRemote,
  onRefreshStatus,
  onAuthLoss,
  onToast,
}: RemoteControlSectionProps) {
  const [subTab, setSubTab] = useState<RemoteSubTab>('mouse');
  const [error, setError] = useState('');
  const [lastActionNote, setLastActionNote] = useState('');
  const [textInput, setTextInput] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [showFnKeys, setShowFnKeys] = useState(false);
  const [confirmAction, setConfirmAction] = useState<DangerConfirmAction | null>(null);
  const [powerBusy, setPowerBusy] = useState(false);
  const [scheduledPower, setScheduledPower] = useState<{
    kind: 'shutdown' | 'restart';
    endsAt: number;
  } | null>(null);
  const [powerCountdownSec, setPowerCountdownSec] = useState(0);

  const padRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    movedPx: number;
    downAt: number;
  } | null>(null);
  const moveQueueRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const moveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moveInFlightRef = useRef(false);

  const scrollRef = useRef<{ pointerId: number; lastY: number } | null>(null);
  const scrollAccRef = useRef(0);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (remoteEnabled) setError('');
  }, [remoteEnabled]);

  useEffect(() => {
    if (!confirmAction) return;
    const t = setTimeout(() => setConfirmAction(null), 10_000);
    return () => clearTimeout(t);
  }, [confirmAction]);

  useEffect(() => {
    if (!scheduledPower) {
      setPowerCountdownSec(0);
      return;
    }
    const updateLeft = () => {
      const left = Math.max(0, Math.ceil((scheduledPower.endsAt - Date.now()) / 1000));
      setPowerCountdownSec(left);
      if (left <= 0) setScheduledPower(null);
    };
    updateLeft();
    const timer = setInterval(updateLeft, 1000);
    return () => clearInterval(timer);
  }, [scheduledPower]);

  useEffect(() => {
    return () => {
      if (moveTimerRef.current) clearTimeout(moveTimerRef.current);
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const sendCommand = useCallback(
    async (cmd: RemoteCommand, successToast?: string): Promise<RemoteResult | null> => {
      try {
        const res = await api.remote(cmd);
        setError('');
        if (res.simulated) {
          setLastActionNote('Đã gửi lệnh (máy chủ Linux đang chạy chế độ thử nghiệm)');
        } else if (res.note) {
          setLastActionNote(res.note);
        } else {
          setLastActionNote('');
        }
        if (successToast) onToast(res.note ?? successToast, 'ok');
        return res;
      } catch (e) {
        if (isUnauthorizedError(e)) {
          onAuthLoss(toVietnameseError(e));
          return null;
        }
        setError(toVietnameseError(e, 'Không gửi được lệnh điều khiển. Kiểm tra PC đã bật điều khiển từ xa chưa.'));
        return null;
      }
    },
    [onAuthLoss, onToast],
  );

  const runPowerCommand = useCallback(
    async (action: 'power-shutdown' | 'power-restart' | 'power-cancel-shutdown') => {
      setConfirmAction(null);
      setPowerBusy(true);
      try {
        const defaultMsg =
          action === 'power-shutdown'
            ? '⏻ Đã gửi lệnh tắt máy tính'
            : action === 'power-restart'
              ? '🔄 Đã gửi lệnh khởi động lại máy tính'
              : '🛑 Đã hủy lịch tắt / khởi động lại máy tính';
        const res = await sendCommand({ action }, defaultMsg);
        if (res) {
          if (action === 'power-cancel-shutdown') {
            setScheduledPower(null);
          } else {
            // Chỉ hiện đếm ngược & nút Hủy khi máy chủ thực sự xác nhận lệnh hẹn giờ có thể hủy.
            const actualDelaySec = res.delaySec ?? capabilities?.powerDelaySec ?? 0;
            const actualCancellable =
              res.cancellable !== undefined ? res.cancellable : capabilities?.powerCancel === true;
            if (actualDelaySec > 0 && actualCancellable) {
              setScheduledPower({
                kind: action === 'power-restart' ? 'restart' : 'shutdown',
                endsAt: Date.now() + actualDelaySec * 1000,
              });
            } else {
              setScheduledPower(null);
            }
          }
        }
      } finally {
        setPowerBusy(false);
      }
    },
    [capabilities?.powerCancel, capabilities?.powerDelaySec, sendCommand],
  );

  const flushMove = useCallback(() => {
    moveTimerRef.current = null;
    if (moveInFlightRef.current) return;
    const dx = clamp(moveQueueRef.current.dx, 500);
    const dy = clamp(moveQueueRef.current.dy, 500);
    if (dx === 0 && dy === 0) return;
    moveQueueRef.current.dx = 0;
    moveQueueRef.current.dy = 0;
    moveInFlightRef.current = true;
    void sendCommand({ action: 'mouse-move', dx, dy }).finally(() => {
      moveInFlightRef.current = false;
      if (
        (Math.abs(moveQueueRef.current.dx) >= 1 || Math.abs(moveQueueRef.current.dy) >= 1) &&
        !moveTimerRef.current
      ) {
        moveTimerRef.current = setTimeout(flushMove, MOVE_FLUSH_MS);
      }
    });
  }, [sendCommand]);

  const flushScroll = useCallback(() => {
    scrollTimerRef.current = null;
    const dy = clamp(scrollAccRef.current, 2000);
    scrollAccRef.current = 0;
    if (dy === 0) return;
    void sendCommand({ action: 'mouse-scroll', dy });
  }, [sendCommand]);

  function onPadDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    padRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      movedPx: 0,
      downAt: Date.now(),
    };
  }

  function onPadMove(e: PointerEvent<HTMLDivElement>) {
    const state = padRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    e.preventDefault();
    const rawDx = e.clientX - state.lastX;
    const rawDy = e.clientY - state.lastY;
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    state.movedPx += Math.hypot(rawDx, rawDy);

    moveQueueRef.current.dx += rawDx * 1.6;
    moveQueueRef.current.dy += rawDy * 1.6;
    if (!moveTimerRef.current) {
      moveTimerRef.current = setTimeout(flushMove, MOVE_FLUSH_MS);
    }
  }

  function onPadUp(e: PointerEvent<HTMLDivElement>) {
    const state = padRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    padRef.current = null;
    const elapsed = Date.now() - state.downAt;
    if (state.movedPx < 10 && elapsed < 260) {
      moveQueueRef.current.dx = 0;
      moveQueueRef.current.dy = 0;
      void sendCommand({ action: 'mouse-click' });
    } else if (Math.abs(moveQueueRef.current.dx) >= 1 || Math.abs(moveQueueRef.current.dy) >= 1) {
      if (moveTimerRef.current) {
        clearTimeout(moveTimerRef.current);
        moveTimerRef.current = null;
      }
      flushMove();
    }
  }

  function onScrollDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrollRef.current = { pointerId: e.pointerId, lastY: e.clientY };
  }

  function onScrollMove(e: PointerEvent<HTMLDivElement>) {
    const state = scrollRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    e.preventDefault();
    const deltaY = e.clientY - state.lastY;
    state.lastY = e.clientY;
    scrollAccRef.current += deltaY * 6;
    if (!scrollTimerRef.current) {
      scrollTimerRef.current = setTimeout(flushScroll, SCROLL_FLUSH_MS);
    }
  }

  function onScrollUp(e: PointerEvent<HTMLDivElement>) {
    if (scrollRef.current?.pointerId === e.pointerId) {
      scrollRef.current = null;
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      flushScroll();
    }
  }

  async function onSendTextSubmit(e: FormEvent) {
    e.preventDefault();
    if (!textInput || sendingText) return;
    setSendingText(true);
    try {
      const res = await sendCommand({ action: 'keyboard-text', text: textInput });
      if (res) setTextInput('');
    } finally {
      setSendingText(false);
    }
  }

  const disabledControls = remoteEnabled === false;

  return (
    <section className="glass mt-4 rounded-[2rem] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-50 sm:text-xl">🎛️ Điều khiển PC</h2>
          <p className="mt-0.5 text-sm text-slate-300">
            Di chuột, gõ chữ, chuyển slide và chỉnh loa ngay trên điện thoại.
          </p>
        </div>
        {canToggleRemote && onToggleRemote && remoteEnabled !== null ? (
          <button
            type="button"
            role="switch"
            aria-checked={remoteEnabled}
            onClick={() => void onToggleRemote(!remoteEnabled)}
            className={`min-h-[44px] shrink-0 rounded-full border px-4 text-sm font-semibold transition active:scale-95 ${
              remoteEnabled
                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                : 'border-white/20 bg-white/10 text-slate-200'
            }`}
          >
            {remoteEnabled ? '🟢 Đang bật' : '⚪ Đang tắt — Bấm để bật'}
          </button>
        ) : (
          <span
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${
              remoteEnabled === false
                ? 'border-amber-400/45 bg-amber-500/15 text-amber-100'
                : capabilities?.remoteMode === 'mock'
                  ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-100'
                  : 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100'
            }`}
          >
            {remoteEnabled === false
              ? '🔒 Đang tắt'
              : capabilities?.remoteMode === 'mock'
                ? '🧪 Chế độ thử'
                : '🟢 Đang bật'}
          </span>
        )}
      </div>

      {remoteEnabled === false && (
        <div
          role="status"
          className="mt-4 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-sm leading-relaxed text-amber-100"
        >
          <p className="font-semibold">Điều khiển PC đang tắt để bảo vệ máy tính.</p>
          <p className="mt-1 text-amber-100/90">
            {canToggleRemote
              ? 'Bấm nút Đang tắt ở phía trên để bật ngay.'
              : (
                <>
                  Hãy mở trang <strong>AirBridge trên máy tính</strong> → bật công tắc{' '}
                  <strong>Điều khiển PC bằng iPhone</strong>, rồi quay lại bấm nút bên dưới.
                </>
              )}
          </p>
          {onRefreshStatus && !canToggleRemote && (
            <button
              type="button"
              onClick={onRefreshStatus}
              className="btn-soft mt-3 text-sm"
            >
              ↻ Kiểm tra lại
            </button>
          )}
        </div>
      )}

      {remoteEnabled !== false && capabilities?.remoteMode === 'mock' && (
        <div
          role="status"
          className="mt-3 rounded-2xl border border-cyan-400/35 bg-cyan-500/10 px-4 py-3 text-xs leading-relaxed text-cyan-100"
        >
          🧪 Máy chủ hiện chạy trên Linux (chế độ thử nghiệm). Thao tác chuột và phím thật hoạt động trên máy Windows.
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-2xl border border-rose-400/45 bg-rose-500/15 px-4 py-3 text-sm text-rose-100">
          ⚠️ {error}
        </p>
      )}

      {lastActionNote && !error && (
        <p className="mt-2.5 text-xs text-cyan-200">✓ {lastActionNote}</p>
      )}

      {/* Chuyển nhanh 3 chế độ cho gọn màn hình 1 tay */}
      <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl border border-white/12 bg-white/[0.04] p-1.5" role="tablist" aria-label="Chế độ điều khiển">
        {(
          [
            ['mouse', '🖱️ Chuột'],
            ['keyboard', '⌨️ Gõ chữ'],
            ['media', '📽️ Slide/Loa'],
          ] as [RemoteSubTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={subTab === id}
            onClick={() => {
              setSubTab(id);
              setConfirmAction(null);
            }}
            className={`min-h-[44px] whitespace-nowrap rounded-xl px-2 text-xs font-semibold transition sm:text-sm ${
              subTab === id
                ? 'bg-gradient-to-r from-sky-500/80 to-indigo-500/80 text-white shadow'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. Chuột & Cuộn */}
      {subTab === 'mouse' && (
        <div className="mt-4">
          <div className="flex gap-2.5">
            <div
              role="application"
              aria-label="Vùng cảm ứng di chuột"
              onPointerDown={onPadDown}
              onPointerMove={onPadMove}
              onPointerUp={onPadUp}
              onPointerCancel={onPadUp}
              style={{ touchAction: 'none' }}
              className={`relative flex h-56 min-w-0 flex-1 select-none flex-col items-center justify-center rounded-3xl border border-cyan-400/35 bg-gradient-to-br from-cyan-500/[0.09] via-indigo-500/[0.07] to-fuchsia-500/[0.09] p-4 text-center transition active:border-cyan-300/65 ${
                disabledControls ? 'opacity-45' : ''
              }`}
            >
              <div className="pointer-events-none flex flex-col items-center gap-1.5 text-slate-200">
                <span className="text-3xl">👆</span>
                <span className="text-sm font-medium">Vuốt để di chuột</span>
                <span className="text-xs text-slate-300">Chạm nhẹ để bấm chuột trái</span>
              </div>
            </div>

            <div
              role="slider"
              aria-label="Thanh vuốt cuộn trang"
              aria-valuemin={-2000}
              aria-valuemax={2000}
              aria-valuenow={0}
              tabIndex={0}
              onPointerDown={onScrollDown}
              onPointerMove={onScrollMove}
              onPointerUp={onScrollUp}
              onPointerCancel={onScrollUp}
              style={{ touchAction: 'none' }}
              className={`flex h-56 w-14 shrink-0 select-none flex-col items-center justify-between rounded-3xl border border-white/18 bg-white/[0.07] py-4 text-xs text-slate-200 ${
                disabledControls ? 'opacity-45' : ''
              }`}
            >
              <span>▲</span>
              <span className="text-xs font-semibold">Cuộn</span>
              <span>▼</span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={disabledControls}
              onClick={() => void sendCommand({ action: 'mouse-click' })}
              className="btn-primary min-h-[52px] text-sm"
            >
              Chuột trái
            </button>
            <button
              type="button"
              disabled={disabledControls}
              onClick={() => void sendCommand({ action: 'mouse-right-click' })}
              className="btn-soft min-h-[52px] text-sm"
            >
              Chuột phải
            </button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={disabledControls}
              onClick={() => void sendCommand({ action: 'mouse-scroll', dy: 240 })}
              className="btn-soft min-h-[44px] text-sm"
            >
              ⬆️ Cuộn lên
            </button>
            <button
              type="button"
              disabled={disabledControls}
              onClick={() => void sendCommand({ action: 'mouse-scroll', dy: -240 })}
              className="btn-soft min-h-[44px] text-sm"
            >
              ⬇️ Cuộn xuống
            </button>
          </div>
        </div>
      )}

      {/* 2. Bàn phím từ xa */}
      {subTab === 'keyboard' && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-300">
            <span className="text-sm font-semibold text-slate-100">Gõ chữ gửi sang PC</span>
            <span>{textInput.length}/{MAX_REMOTE_TEXT}</span>
          </div>
          <form onSubmit={(e) => void onSendTextSubmit(e)} className="flex gap-2">
            <input
              type="text"
              aria-label="Nhập đoạn chữ gửi sang PC"
              maxLength={MAX_REMOTE_TEXT}
              disabled={disabledControls}
              placeholder="Nhập chữ rồi bấm Gửi…"
              className="field min-w-0 flex-1 text-sm"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
            />
            <button
              type="submit"
              disabled={disabledControls || !textInput || sendingText}
              className="btn-primary shrink-0 !px-5 text-sm"
            >
              {sendingText ? 'Đang gửi…' : 'Gửi'}
            </button>
          </form>

          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
            {PRIMARY_KEYS.map((k) => (
              <button
                key={k.key}
                type="button"
                disabled={disabledControls}
                onClick={() => void sendCommand({ action: 'keyboard-key', key: k.key })}
                className="btn-soft !rounded-xl !px-2 text-sm"
              >
                {k.label}
              </button>
            ))}
          </div>

          <div className="mt-2.5 grid grid-cols-4 gap-2">
            {NAV_KEYS.map((k) => (
              <button
                key={k.key}
                type="button"
                disabled={disabledControls}
                onClick={() => void sendCommand({ action: 'keyboard-key', key: k.key })}
                className="btn-soft !rounded-xl !px-2 text-xs sm:text-sm"
              >
                {k.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowFnKeys((v) => !v)}
            aria-expanded={showFnKeys}
            className="btn-ghost mt-3 w-full border border-white/12 text-sm"
          >
            {showFnKeys ? '▲ Ẩn phím F1–F12' : '▼ Mở thêm phím F1–F12'}
          </button>

          {showFnKeys && (
            <div className="mt-2.5 grid grid-cols-4 gap-2">
              {FUNCTION_KEYS.map((fnKey) => (
                <button
                  key={fnKey}
                  type="button"
                  disabled={disabledControls}
                  onClick={() => void sendCommand({ action: 'keyboard-key', key: fnKey })}
                  className="btn-soft !rounded-xl !px-2 font-mono text-sm"
                >
                  {fnKey}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. Trình chiếu, Loa & Khóa màn hình (tách riêng vùng nguy hiểm) */}
      {subTab === 'media' && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold text-slate-100">Chuyển slide trình chiếu</p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={disabledControls}
              onClick={() => void sendCommand({ action: 'present-prev' })}
              className="btn-soft min-h-[52px] text-sm font-semibold"
            >
              ◀ Slide trước
            </button>
            <button
              type="button"
              disabled={disabledControls}
              onClick={() => void sendCommand({ action: 'present-next' })}
              className="btn-primary min-h-[52px] text-sm font-semibold"
            >
              Slide sau ▶
            </button>
          </div>

          <p className="mb-2 mt-5 text-sm font-semibold text-slate-100">Âm lượng &amp; Nhạc</p>
          <div className="grid grid-cols-3 gap-2">
            {MEDIA_BUTTONS.map(([action, icon, label]) => (
              <button
                key={action}
                type="button"
                disabled={disabledControls}
                onClick={() => void sendCommand({ action })}
                className="btn-soft flex min-h-[60px] flex-col items-center justify-center gap-1 !px-2 !py-2.5"
              >
                <span className="text-xl leading-none">{icon}</span>
                <span className="text-xs font-medium">{label}</span>
              </button>
            ))}
          </div>

          {/* Tách riêng xa nút thường + xác nhận 2 bước chống bấm nhầm */}
          <div className="mt-7 border-t border-white/12 pt-5">
            <p className="mb-2.5 text-xs font-semibold text-slate-300">
              🔒 Khóa &amp; Nguồn máy tính (xác nhận 2 bước, tránh bấm nhầm):
            </p>

            {scheduledPower && capabilities?.powerCancel !== false && (
              <div
                role="status"
                className="mb-3 rounded-2xl border border-rose-400/55 bg-rose-500/15 p-3.5 text-sm text-rose-100"
              >
                <p className="font-bold">
                  ⏳ PC đang hẹn {scheduledPower.kind === 'restart' ? 'khởi động lại' : 'tắt máy'}
                  {powerCountdownSec > 0 ? ` (còn khoảng ${powerCountdownSec} giây)` : '…'}
                </p>
                <p className="mt-1 text-xs text-rose-100/90">
                  Nếu còn tài liệu chưa lưu, bấm nút bên dưới ngay để hủy.
                </p>
                <button
                  type="button"
                  disabled={disabledControls || powerBusy}
                  onClick={() => void runPowerCommand('power-cancel-shutdown')}
                  className="btn-primary mt-3 min-h-[48px] w-full text-sm font-bold"
                >
                  🛑 Hủy tắt máy ngay
                </button>
              </div>
            )}

            {confirmAction === 'lock' && (
              <div role="alertdialog" aria-label="Xác nhận khóa màn hình PC" className="mb-3 rounded-2xl border border-amber-400/45 bg-amber-500/12 p-4">
                <p className="text-sm font-semibold text-amber-100">
                  Khóa màn hình máy tính ngay bây giờ?
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-100/90">
                  Bạn sẽ cần nhập mật khẩu trên máy tính để mở khóa lại.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={disabledControls}
                    className="btn-warn min-h-[44px]"
                    onClick={() => {
                      setConfirmAction(null);
                      void sendCommand({ action: 'lock' }, '🔒 Đã khóa màn hình máy tính');
                    }}
                  >
                    🔒 Xác nhận khóa
                  </button>
                  <button
                    type="button"
                    className="btn-soft min-h-[44px]"
                    onClick={() => setConfirmAction(null)}
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}

            {(confirmAction === 'power-shutdown' || confirmAction === 'power-restart') && (
              <div
                role="alertdialog"
                aria-label={confirmAction === 'power-shutdown' ? 'Xác nhận tắt máy tính' : 'Xác nhận khởi động lại máy tính'}
                className="mb-3 rounded-2xl border border-rose-400/55 bg-rose-500/15 p-4"
              >
                <p className="text-sm font-bold text-rose-100">
                  {confirmAction === 'power-shutdown'
                    ? '⚠️ Xác nhận tắt nguồn máy tính từ xa?'
                    : '⚠️ Xác nhận khởi động lại máy tính từ xa?'}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-rose-100/90">
                  {capabilities?.powerDelaySec === 30
                    ? `Máy tính Windows sẽ ${confirmAction === 'power-shutdown' ? 'tắt nguồn' : 'khởi động lại'} sau 30 giây. Mọi tài liệu chưa lưu trên PC có thể bị mất và kết nối AirBridge sẽ ngắt. Bạn có thể bấm Hủy tắt máy trong 30 giây đầu.`
                    : capabilities?.powerDelaySec === 60
                      ? `Máy tính Linux sẽ hẹn ${confirmAction === 'power-shutdown' ? 'tắt nguồn' : 'khởi động lại'} sau 1 phút qua lệnh shutdown (yêu cầu máy chủ có quyền hệ thống và lệnh shutdown; không tắt tức thì nếu thiếu lệnh này). Bạn có thể bấm Hủy tắt máy trong 1 phút đầu.`
                      : `Máy tính sẽ ${confirmAction === 'power-shutdown' ? 'tắt nguồn' : 'khởi động lại'} ngay (không có đếm ngược/hủy tự động, nếu hệ thống cấp quyền). Mọi tài liệu chưa lưu có thể bị mất.`}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={disabledControls || powerBusy}
                    className="btn-danger min-h-[48px]"
                    onClick={() => void runPowerCommand(confirmAction)}
                  >
                    {confirmAction === 'power-shutdown' ? '⏻ Xác nhận tắt máy' : '🔄 Xác nhận khởi động lại'}
                  </button>
                  <button
                    type="button"
                    className="btn-soft min-h-[48px]"
                    onClick={() => setConfirmAction(null)}
                  >
                    Hủy bỏ
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={disabledControls}
                className="btn-warn min-h-[48px] w-full"
                onClick={() => setConfirmAction('lock')}
              >
                🔒 Khóa màn hình PC
              </button>

              {capabilities?.powerControl === false ? (
                <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-400">
                  Tắt / khởi động lại PC từ xa chưa được hỗ trợ trên hệ điều hành của máy chủ hiện tại.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={disabledControls || powerBusy}
                      className="btn-danger min-h-[48px] text-sm"
                      onClick={() => setConfirmAction('power-shutdown')}
                    >
                      ⏻ Tắt máy tính
                    </button>
                    <button
                      type="button"
                      disabled={disabledControls || powerBusy}
                      className="btn-warn min-h-[48px] text-sm"
                      onClick={() => setConfirmAction('power-restart')}
                    >
                      🔄 Khởi động lại
                    </button>
                  </div>

                  {capabilities?.powerCancel !== false && (
                    <button
                      type="button"
                      disabled={disabledControls || powerBusy}
                      className="btn-soft min-h-[44px] w-full text-sm"
                      onClick={() => void runPowerCommand('power-cancel-shutdown')}
                    >
                      🛑 Hủy tắt / khởi động lại PC
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <p className="mt-5 text-xs leading-relaxed text-slate-400">
        Chỉ hỗ trợ các thao tác cho phép sẵn (tuyệt đối không chạy lệnh tùy ý), không lưu nội dung bạn gõ. Lệnh tắt/khởi động lại PC yêu cầu xác nhận 2 bước và giới hạn 1 lần mỗi 60 giây.
      </p>
    </section>
  );
}
