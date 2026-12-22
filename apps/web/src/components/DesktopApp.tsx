import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  api, desktopWsUrl, formatTime, toVietnameseError,
  type ClipItem, type Device, type PairingCreate, type SettingsInfo, type WsEvent,
} from '../api';
import {
  appendTransferHistory, clearTransferHistory, loadTransferHistory, TRANSFER_HISTORY_KEY,
  type TransferHistoryEntry,
} from '../history';
import { DEFAULT_PIN_TTL_MS, getPairingCountdown } from '../pairing';
import { matchDesktopShortcut } from '../shortcuts';
import { matchesClipSearch } from '../transfer';
import { createReconnectingWs, type ReconnectingWsHandle, type WsConnStatus } from '../ws';
import { useToast } from './Toasts';
import TransferHistorySection from './TransferHistorySection';
import WsStatusBadge, { useRetryCountdown } from './WsStatusBadge';

function pairUrl(data: PairingCreate): string {
  const base = data.pairUrl || data.url || data.lanUrl || `${location.origin}/`;
  if (base.includes('pair=')) return base;
  return `${base}${base.includes('?') ? '&' : '?'}pair=${encodeURIComponent(data.pin)}`;
}

export default function DesktopApp() {
  const toast = useToast();
  const [serverName, setServerName] = useState('');
  const [pairing, setPairing] = useState<PairingCreate | null>(null);
  const [qr, setQr] = useState('');
  const [qrLightboxOpen, setQrLightboxOpen] = useState(false);
  const [lastPairedDevice, setLastPairedDevice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [devicesError, setDevicesError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [transferHistory, setTransferHistory] = useState<TransferHistoryEntry[]>(() => loadTransferHistory());
  const [clipText, setClipText] = useState('');
  const [clipQuery, setClipQuery] = useState('');
  const [clipItems, setClipItems] = useState<ClipItem[]>([]);
  const [settingsInfo, setSettingsInfo] = useState<SettingsInfo | null>(null);
  const [settingsError, setSettingsError] = useState('');
  const [downloadDirInput, setDownloadDirInput] = useState('');
  const [wsStatus, setWsStatus] = useState<WsConnStatus>({ state: 'connecting', attempt: 0, nextRetryAt: null });

  const wsRef = useRef<ReconnectingWsHandle | null>(null);
  const clipInputRef = useRef<HTMLTextAreaElement>(null);
  const clipSearchRef = useRef<HTMLInputElement>(null);
  const qrCloseBtnRef = useRef<HTMLButtonElement>(null);
  const downloadDirDirtyRef = useRef(false);

  const retryWaitSec = useRetryCountdown(wsStatus.state === 'reconnecting' ? wsStatus.nextRetryAt : null);

  const handleClearHistory = useCallback(() => {
    if (!window.confirm('Xóa toàn bộ lịch sử truyền gần đây trên trình duyệt này?')) return;
    clearTransferHistory();
    setTransferHistory([]);
    toast('Đã xóa lịch sử truyền', 'ok');
  }, [toast]);

  const loadSettings = useCallback(async (forceSyncInput = false) => {
    try {
      const info = await api.settings();
      setSettingsInfo(info);
      setSettingsError('');
      if (info.serverName) setServerName(info.serverName);
      if (forceSyncInput || !downloadDirDirtyRef.current) {
        setDownloadDirInput(info.settings.downloadDir);
        downloadDirDirtyRef.current = false;
      }
    } catch (e) {
      setSettingsError(
        toVietnameseError(e, 'Không tải được cài đặt (trang Cài đặt chỉ dùng trên chính máy tính).'),
      );
    }
  }, []);

  async function patchSettings(patch: Partial<SettingsInfo['settings']>, okMsg: string) {
    try {
      const info = await api.updateSettings(patch);
      setSettingsInfo((prev) => (prev ? { ...prev, ...info } : info));
      setSettingsError('');
      if ('downloadDir' in patch) {
        setDownloadDirInput(info.settings.downloadDir);
        downloadDirDirtyRef.current = false;
      }
      toast(okMsg, 'ok');
    } catch (e) {
      toast(toVietnameseError(e, 'Không lưu được cài đặt'), 'error');
      void loadSettings(true);
    }
  }

  const loadClip = useCallback(async () => {
    try { setClipItems((await api.clipboard()).items ?? []); } catch { /* giữ lịch sử cũ */ }
  }, []);

  const loadDevices = useCallback(async () => {
    try { setDevices(await api.devices()); setDevicesError(''); }
    catch (e) { setDevicesError(toVietnameseError(e, 'Không tải được danh sách thiết bị')); }
  }, []);

  const copyText = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Đã copy vào clipboard PC', 'ok');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? 'Đã copy vào clipboard PC' : 'Không copy tự động được — hãy chọn đoạn chữ rồi bấm Ctrl+C', ok ? 'ok' : 'error');
    }
  }, [toast]);

  const quickPaste = useCallback(async () => {
    if (!navigator.clipboard?.readText) {
      clipInputRef.current?.focus();
      toast('Trình duyệt không hỗ trợ đọc clipboard — hãy bấm Ctrl+V hoặc dùng “Kéo clipboard PC”', 'error');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast('Clipboard hiện đang trống', 'info');
        return;
      }
      setClipText(text);
      clipInputRef.current?.focus();
      toast('Đã dán nhanh từ clipboard', 'ok');
    } catch {
      clipInputRef.current?.focus();
      toast('Trình duyệt chặn đọc clipboard — hãy bấm Ctrl+V vào ô nhập hoặc bấm “Kéo clipboard PC”', 'error');
    }
  }, [toast]);

  useEffect(() => {
    api.status().then((s) => setServerName(s.serverName ?? '')).catch(() => {});
    void loadDevices();
    void loadClip();
    void loadSettings();
    const poll = setInterval(() => { void loadDevices(); void loadClip(); }, 8000);

    // WebSocket localhost tự nối lại với exponential backoff.
    const handle = createReconnectingWs({
      getUrl: desktopWsUrl,
      onStatus: setWsStatus,
      onOpen: ({ reconnected }) => {
        api.status().then((s) => setServerName(s.serverName ?? '')).catch(() => {});
        void loadDevices();
        void loadClip();
        void loadSettings();
        if (reconnected) {
          toast('🟢 Đã nối lại kết nối với máy chủ AirBridge', 'ok');
        }
      },
      onUnauthorized: () => {
        toast('Trang desktop chỉ hoạt động trên chính máy tính chạy AirBridge (localhost)', 'error');
      },
      onMessage: (raw) => {
        let msg: WsEvent;
        try { msg = JSON.parse(raw) as WsEvent; } catch { return; }
        if (msg.type === 'open-link' && msg.url) {
          const opened = window.open(msg.url, '_blank', 'noopener');
          if (opened) toast(`Đã mở link từ ${msg.from ?? 'iPhone'}`, 'ok');
          else toast(`Trình duyệt chặn cửa sổ mới — hãy cho phép popup cho trang này, hoặc mở tay: ${msg.url}`, 'error');
        } else if (msg.type === 'upload') {
          const name = msg.file?.name ?? '';
          toast(`📥 Nhận file: ${name} từ ${msg.from ?? 'iPhone'}`, 'ok');
          if (name) {
            setTransferHistory(appendTransferHistory({ fileName: name, direction: 'download', size: msg.file?.size ?? 0, status: 'done' }));
          }
        } else if (msg.type === 'camera') {
          const name = msg.file?.name ?? '';
          toast(`📸 Ảnh chụp mới: ${name} từ ${msg.from ?? 'iPhone'}`, 'ok');
          if (name) {
            setTransferHistory(appendTransferHistory({ fileName: name, direction: 'download', size: msg.file?.size ?? 0, status: 'done' }));
          }
        } else if (msg.type === 'pairing') {
          const deviceLabel = msg.device?.name ?? 'thiết bị mới';
          toast(`📱 Đã ghép đôi: ${deviceLabel}`, 'ok');
          setLastPairedDevice(deviceLabel);
          setPairing(null);
          setQr('');
          setQrLightboxOpen(false);
          void loadDevices();
        } else if (msg.type === 'presence' && msg.deviceId) {
          setDevices((prev) =>
            prev
              ? prev.map((d) =>
                  (d.id ?? d.deviceId) === msg.deviceId
                    ? { ...d, online: Boolean(msg.online), lastSeenAt: new Date().toISOString() }
                    : d,
                )
              : prev,
          );
        } else if (msg.type === 'revoke') {
          toast('Một thiết bị vừa hủy ghép đôi', 'info');
          void loadDevices();
        } else if (msg.type === 'settings' && msg.settings) {
          void loadSettings();
        } else if (msg.type === 'clipboard') {
          const text = msg.item?.text ?? '';
          const preview = text.length > 70 ? `${text.slice(0, 70)}…` : text;
          if (msg.item?.source === 'system') {
            toast(`📋 Đã cập nhật clipboard PC: ${preview}`, 'info');
          } else {
            const from = msg.item?.from || 'thiết bị khác';
            toast(
              `📋 Clipboard từ ${from}: ${preview}`,
              'ok',
              text ? { label: 'Copy', onClick: () => void copyText(text) } : undefined,
            );
          }
          void loadClip();
        }
      },
    });
    wsRef.current = handle;

    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      handle.close();
      wsRef.current = null;
    };
  }, [loadDevices, loadClip, loadSettings, copyText, toast]);

  // Đồng bộ lịch sử truyền nếu tab khác cùng origin cập nhật/xóa.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === TRANSFER_HISTORY_KEY || e.key === null) {
        setTransferHistory(loadTransferHistory());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Phím tắt desktop: "/" hoặc Ctrl+K focus ô tìm clipboard, Esc đóng lightbox/modal.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = matchDesktopShortcut(e, { hasOpenModal: qrLightboxOpen });
      if (action === 'close-modal') {
        e.preventDefault();
        setQrLightboxOpen(false);
      } else if (action === 'focus-clipboard-search') {
        e.preventDefault();
        clipSearchRef.current?.focus();
        clipSearchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [qrLightboxOpen]);

  // Khóa cuộn nền và focus nút đóng khi mở lightbox QR.
  useEffect(() => {
    if (!qrLightboxOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    qrCloseBtnRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [qrLightboxOpen]);

  async function createPin() {
    setCreating(true);
    try {
      const data = await api.createPairing();
      setNow(Date.now());
      setLastPairedDevice(null);
      setQrLightboxOpen(false);
      setPairing(data);
      setQr(await QRCode.toDataURL(pairUrl(data), {
        width: 560, margin: 2, color: { dark: '#0b1020', light: '#ffffff' },
      }));
      toast('Đã tạo mã PIN ghép đôi', 'ok');
    } catch (e) {
      toast(
        toVietnameseError(e, 'Không tạo được PIN (trang này chỉ dùng trên chính máy tính)'),
        'error',
      );
    } finally { setCreating(false); }
  }

  async function revoke(device: Device) {
    const id = device.id ?? device.deviceId;
    const name = device.deviceName ?? device.name ?? 'thiết bị này';
    if (!id) return;
    if (!window.confirm(`Thu hồi ghép đôi của ${name}? Thiết bị sẽ bị đăng xuất ngay.`)) return;
    try {
      await api.revokeDevice(id);
      toast(`Đã thu hồi ${name}`, 'ok');
      void loadDevices();
    } catch (e) { toast(toVietnameseError(e, 'Thu hồi thất bại'), 'error'); }
  }

  const filteredClipItems = useMemo(
    () => clipItems.filter((item) => matchesClipSearch(item, clipQuery)),
    [clipItems, clipQuery],
  );

  const countdown = useMemo(
    () => getPairingCountdown(pairing?.expiresAt, now, pairing?.ttlMs ?? DEFAULT_PIN_TTL_MS),
    [pairing?.expiresAt, pairing?.ttlMs, now],
  );
  const isPinExpired = Boolean(countdown?.isExpired);
  const isPinActive = Boolean(pairing && countdown && !countdown.isExpired);

  // Tự đóng lightbox QR nếu PIN vừa hết hạn.
  useEffect(() => {
    if (isPinExpired && qrLightboxOpen) setQrLightboxOpen(false);
  }, [isPinExpired, qrLightboxOpen]);

  const qrIsLocalhost = pairing && !pairing.pairUrl && !pairing.url && !pairing.lanUrl
    && ['localhost', '127.0.0.1'].includes(location.hostname);

  const pairingStatusBadge = isPinActive
    ? { label: '🟡 Đang chờ iPhone quét QR / nhập PIN', cls: 'border-amber-400/35 bg-amber-500/15 text-amber-100' }
    : isPinExpired
      ? { label: '🔴 Mã PIN đã hết hạn', cls: 'border-red-400/35 bg-red-500/15 text-red-100' }
      : lastPairedDevice
        ? { label: `🟢 Vừa ghép đôi: ${lastPairedDevice}`, cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-100' }
        : (devices?.length ?? 0) > 0
          ? { label: `🟢 Đã ghép đôi ${devices?.length} thiết bị`, cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-100' }
          : { label: '⚪ Chưa có thiết bị ghép đôi', cls: 'border-white/15 bg-white/8 text-slate-300' };

  const activeStep = isPinActive ? 2 : lastPairedDevice ? 3 : 1;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-12 pt-8">
      <header className="glass flex flex-wrap items-center justify-between gap-3 rounded-3xl px-5 py-4">
        <div className="flex items-center gap-3">
          <img src="/icons/icon.svg" alt="" className="h-12 w-12 rounded-2xl" />
          <div>
            <h1 className="text-xl font-bold leading-tight">AirBridge <span className="text-slate-400">· Máy tính</span></h1>
            <p className="text-sm text-slate-400">{serverName ? `Máy chủ: ${serverName}` : 'Kết nối iPhone qua mạng LAN'}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <WsStatusBadge
            status={wsStatus}
            onReconnect={() => wsRef.current?.reconnectNow()}
            hideRetryButton={wsStatus.state === 'reconnecting' || wsStatus.state === 'offline'}
          />
          <a href="/" className="btn-soft text-sm">Mở giao diện điện thoại →</a>
        </div>
      </header>

      {(wsStatus.state === 'reconnecting' || wsStatus.state === 'offline') && (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-4 py-3 text-xs text-amber-100"
        >
          <span>
            {wsStatus.state === 'offline'
              ? '⚠️ Mất kết nối mạng — sẽ tự nối lại với máy chủ AirBridge khi sẵn sàng.'
              : retryWaitSec !== null && retryWaitSec > 0
                ? `⚠️ Mất kết nối tới máy chủ AirBridge trên máy tính — tự nối lại sau ${retryWaitSec}s (lần ${wsStatus.attempt}).`
                : `⚠️ Đang thử nối lại tới máy chủ AirBridge (lần ${wsStatus.attempt})…`}
          </span>
          <button
            type="button"
            onClick={() => wsRef.current?.reconnectNow()}
            className="rounded-xl border border-amber-300/40 bg-amber-400/20 px-3 py-1 font-semibold text-amber-50 transition hover:bg-amber-400/30 active:scale-95"
          >
            Nối lại ngay
          </button>
        </div>
      )}

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <section className="glass rounded-[2rem] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold">Ghép đôi iPhone</h2>
            <span className={`rounded-full border px-3 py-1 text-xs font-medium ${pairingStatusBadge.cls}`}>
              {pairingStatusBadge.label}
            </span>
          </div>

          <ol className="mt-3 space-y-2 rounded-2xl border border-white/10 bg-white/5 p-3.5 text-xs leading-relaxed text-slate-300">
            <li className={`flex items-start gap-2.5 ${activeStep === 1 ? 'text-slate-100' : ''}`}>
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-bold ${
                activeStep > 1 ? 'bg-emerald-500/25 text-emerald-200' : 'bg-sky-500/25 text-sky-200'
              }`}>1</span>
              <span>Bấm <strong>Tạo mã PIN ghép đôi</strong> (PC và iPhone dùng chung Wi-Fi nhà).</span>
            </li>
            <li className={`flex items-start gap-2.5 ${activeStep === 2 ? 'text-slate-100' : ''}`}>
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-bold ${
                activeStep > 2 ? 'bg-emerald-500/25 text-emerald-200' : activeStep === 2 ? 'bg-amber-500/30 text-amber-100' : 'bg-white/10 text-slate-400'
              }`}>2</span>
              <span>Mở <strong>Camera iPhone</strong> quét mã QR (hoặc mở địa chỉ LAN rồi nhập 6 số PIN).</span>
            </li>
            <li className={`flex items-start gap-2.5 ${activeStep === 3 ? 'text-slate-100' : ''}`}>
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-bold ${
                activeStep === 3 ? 'bg-emerald-500/25 text-emerald-200' : 'bg-white/10 text-slate-400'
              }`}>3</span>
              <span>Bấm <strong>Ghép đôi</strong> trên iPhone — hoàn tất để gửi file &amp; clipboard hai chiều.</span>
            </li>
          </ol>

          {lastPairedDevice && !pairing && (
            <div className="mt-4 rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
              ✅ Đã ghép đôi thành công với <strong>{lastPairedDevice}</strong>! Mã PIN cũ đã tự hủy sau 1 lần dùng.
            </div>
          )}

          {!pairing ? (
            <button className="btn-primary mt-5 w-full py-4 text-base" disabled={creating} onClick={() => void createPin()}>
              {creating ? 'Đang tạo…' : lastPairedDevice ? '🔗 Tạo mã PIN ghép thêm thiết bị' : '🔗 Tạo mã PIN ghép đôi'}
            </button>
          ) : (
            <div className="mt-5 flex flex-col items-center text-center">
              {qr && (
                <div className="relative">
                  {isPinExpired ? (
                    <div className="relative">
                      <img
                        src={qr}
                        alt="Mã QR đã hết hạn"
                        className="w-56 max-w-full rounded-3xl bg-white p-2 opacity-35 grayscale shadow-2xl"
                      />
                      <span className="absolute inset-0 flex items-center justify-center">
                        <span className="rounded-xl border border-red-400/50 bg-slate-950/85 px-3.5 py-1.5 text-sm font-bold text-red-200 shadow-lg">
                          ⏰ PIN đã hết hạn
                        </span>
                      </span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setQrLightboxOpen(true)}
                      title="Bấm để phóng to mã QR (Esc để đóng)"
                      className="group relative rounded-3xl focus:outline-none focus:ring-4 focus:ring-sky-400/40"
                    >
                      <img
                        src={qr}
                        alt={`Mã QR ghép đôi, PIN ${pairing.pin}`}
                        className="w-56 max-w-full rounded-3xl bg-white p-2 shadow-2xl transition group-hover:scale-[1.02]"
                      />
                      <span className="mt-1.5 block text-[11px] text-slate-400 group-hover:text-sky-300">
                        🔍 Bấm vào QR để phóng to
                      </span>
                    </button>
                  )}
                </div>
              )}

              <p className="mt-4 text-sm text-slate-400">Mã PIN (dùng một lần)</p>
              <p className={`text-5xl font-extrabold tracking-[.3em] ${isPinExpired ? 'text-slate-500 line-through' : ''}`}>
                {pairing.pin}
              </p>

              {countdown && (
                <div className="mt-3 w-full max-w-xs">
                  {countdown.isExpired ? (
                    <div role="alert" className="rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3.5 text-left text-xs leading-relaxed text-red-100">
                      <p className="font-semibold text-red-200">
                        ⏰ Mã PIN đã hết hiệu lực (sau {countdown.totalSec} giây).
                      </p>
                      <p className="mt-1 text-red-100/90">
                        Vì bảo mật, mỗi mã chỉ sống ngắn và dùng 1 lần. Hãy bấm nút bên dưới để tạo PIN/QR mới rồi quét lại trên iPhone.
                      </p>
                      <button
                        type="button"
                        className="btn-primary mt-3 w-full py-2.5 text-sm"
                        disabled={creating}
                        onClick={() => void createPin()}
                      >
                        {creating ? 'Đang tạo…' : '↻ Tạo mã PIN mới'}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className={countdown.isUrgent ? 'text-amber-300' : 'text-sky-200'}>
                          ⏱️ Còn hiệu lực: {countdown.formatted}
                        </span>
                        <span className={countdown.isUrgent ? 'text-amber-200' : 'text-slate-400'}>
                          {countdown.remainingSec} giây
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            countdown.isUrgent
                              ? 'bg-amber-400'
                              : 'bg-gradient-to-r from-emerald-400 to-sky-400'
                          }`}
                          style={{ width: `${countdown.progressPct}%` }}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              <p className="mt-3 max-w-full break-all text-xs text-slate-500">{pairUrl(pairing)}</p>
              {qrIsLocalhost && (
                <p className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-xs leading-relaxed text-amber-100">
                  ⚠️ QR đang trỏ tới localhost vì máy chủ chưa trả địa chỉ LAN — điện thoại sẽ không mở được.
                  Hãy nhập PIN tay trên iPhone, hoặc mở trang này bằng địa chỉ IP LAN của máy tính.
                </p>
              )}
              {!isPinExpired && (
                <button className="btn-soft mt-4" disabled={creating} onClick={() => void createPin()}>
                  {creating ? 'Đang tạo…' : '↻ Tạo mã mới'}
                </button>
              )}
            </div>
          )}
        </section>

        <section className="glass rounded-[2rem] p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold">Thiết bị đã ghép đôi</h2>
            <button className="btn-soft !px-3 !py-1.5 text-sm" onClick={() => void loadDevices()}>↻ Làm mới</button>
          </div>
          {devicesError && (
            <p className="mt-4 rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">{devicesError}</p>
          )}
          {devices === null && !devicesError && <p className="mt-4 text-sm text-slate-400">Đang tải…</p>}
          {devices?.length === 0 && (
            <p className="mt-4 text-sm leading-relaxed text-slate-400">
              Chưa có thiết bị nào. Tạo mã PIN ở khung bên cạnh rồi quét QR bằng iPhone.
            </p>
          )}
          <ul className="mt-4 space-y-3">
            {devices?.map((d, i) => {
              const id = d.id ?? d.deviceId ?? String(i);
              return (
                <li key={id} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                  <span className="text-2xl">📱</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      <span className="truncate">{d.deviceName ?? d.name ?? 'Thiết bị'}</span>
                      {d.online !== undefined && (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                            d.online
                              ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                              : 'border-white/10 bg-white/5 text-slate-400'
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${d.online ? 'dot-live bg-emerald-400' : 'bg-slate-500'}`} />
                          {d.online ? 'Đang nối' : 'Ngoại tuyến'}
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-slate-400">
                      {d.createdAt ? `Ghép đôi ${formatTime(d.createdAt)}` : ''}
                      {d.lastSeenAt ? ` · Hoạt động ${formatTime(d.lastSeenAt)}` : ''}
                    </span>
                  </span>
                  <button className="btn-ghost shrink-0 !text-red-300 hover:!bg-red-500/15" onClick={() => void revoke(d)}>
                    Thu hồi
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-5 text-xs leading-relaxed text-slate-500">
            Thu hồi sẽ ngắt kết nối của thiết bị ngay lập tức. Trang máy tính này chỉ nên mở trên chính máy Windows chạy AirBridge.
          </p>
        </section>
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <section className="glass rounded-[2rem] p-6">
          <h2 className="text-xl font-bold">Clipboard hai chiều</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Văn bản iPhone gửi lên được ghi thẳng vào clipboard Windows. Gửi ngược lại: bấm Dán nhanh,
            hoặc copy trên PC rồi bấm “Kéo clipboard PC”.
          </p>
          <textarea ref={clipInputRef} className="field mt-4 resize-y" rows={3} placeholder="Nội dung gửi sang iPhone…"
            value={clipText} onChange={(e) => setClipText(e.target.value)} />
          <div className="mt-3 flex flex-wrap gap-2.5">
            <button className="btn-primary flex-1" disabled={!clipText.trim()} onClick={() => void (async () => {
              try { await api.sendClipboard(clipText); setClipText(''); toast('Đã gửi sang iPhone', 'ok'); void loadClip(); }
              catch (e) { toast(toVietnameseError(e, 'Gửi thất bại'), 'error'); }
            })()}>Gửi sang iPhone</button>
            <button className="btn-soft" onClick={() => void quickPaste()}>📋 Dán nhanh</button>
            <button className="btn-ghost" onClick={() => void (async () => {
              try { const r = await api.pullClipboard(); toast(r.changed ? 'Đã kéo clipboard PC vào lịch sử' : 'Clipboard PC chưa có gì mới', 'ok'); void loadClip(); }
              catch (e) { toast(toVietnameseError(e, 'Không đọc được clipboard PC'), 'error'); }
            })()}>⬇ Kéo clipboard PC</button>
          </div>

          <div className="mt-5 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-200">Lịch sử ({clipItems.length}/50)</h3>
            {clipQuery.trim() && (
              <span className="text-xs text-sky-300">Khớp {filteredClipItems.length}/{clipItems.length}</span>
            )}
          </div>
          <div className="relative mt-2">
            <input
              ref={clipSearchRef}
              type="search"
              aria-label="Tìm trong lịch sử clipboard"
              title="Tìm trong lịch sử clipboard (phím tắt: / hoặc Ctrl+K)"
              className="field !py-2 !pr-24 text-sm"
              placeholder="🔍 Tìm trong lịch sử clipboard…"
              value={clipQuery}
              onChange={(e) => setClipQuery(e.target.value)}
            />
            {clipQuery ? (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setClipQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg px-1.5 py-0.5 text-xs text-slate-400 hover:bg-white/10 hover:text-white"
              >
                ✕
              </button>
            ) : (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1 text-[11px] text-slate-500"
              >
                <kbd className="kbd">/</kbd>
                <span>hoặc</span>
                <kbd className="kbd">Ctrl+K</kbd>
              </span>
            )}
          </div>

          {clipItems.length === 0 && <p className="mt-3 text-sm text-slate-400">Chưa có nội dung clipboard nào.</p>}
          {clipItems.length > 0 && filteredClipItems.length === 0 && (
            <p className="mt-3 text-sm text-slate-400">Không thấy mục nào khớp “{clipQuery}”.</p>
          )}
          <ul className="mt-3 max-h-80 space-y-2.5 overflow-y-auto pr-1">
            {filteredClipItems.map((item, i) => (
              <li key={`${String(item.at)}-${i}`}>
                <button
                  type="button"
                  onClick={() => void copyText(item.text)}
                  className="w-full rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-left transition hover:bg-white/10 active:scale-[.99]"
                >
                  <span className="block whitespace-pre-wrap break-words text-sm">{item.text}</span>
                  <span className="mt-1 block text-xs text-slate-400">
                    {item.from ? `${item.from} · ` : ''}{formatTime(item.at)} · bấm để copy
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="glass rounded-[2rem] p-6">
          <h2 className="text-xl font-bold">📱 iOS Shortcuts Setup</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-300">
            <li>Ghép đôi iPhone bằng QR/PIN ở khung trên, rồi trong PWA tab Clipboard bấm “Copy Device Token”.</li>
            <li>Mở app <strong>Phím tắt</strong> trên iPhone, tạo phím tắt theo hướng dẫn từng bước trong <strong>shortcuts/README.md</strong> (Share Sheet gửi ảnh, Back Tap clipboard 2 chiều).</li>
            <li>Điền địa chỉ server{settingsInfo?.lanUrl ? <> là <strong className="break-all">{settingsInfo.lanUrl}</strong></> : ' là IP LAN của máy này, cổng 8765'}, kèm header Authorization: Bearer + token.</li>
          </ol>
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            Shortcuts gọi API gọn: POST /api/shortcuts/upload, GET/POST /api/shortcuts/clipboard,
            POST /api/shortcuts/open-url, POST /api/shortcuts/camera. Chưa đo trên iPhone thật.
          </p>
        </section>
      </div>

      <section className="glass mt-5 rounded-[2rem] p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xl font-bold">⚙️ Cài đặt</h2>
          {!settingsInfo && settingsError && (
            <button type="button" className="btn-soft !px-3 !py-1.5 text-xs" onClick={() => void loadSettings(true)}>
              ↻ Thử lại
            </button>
          )}
        </div>
        {!settingsInfo ? (
          settingsError ? (
            <p role="alert" className="mt-3 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
              {settingsError}
            </p>
          ) : (
            <p className="mt-3 text-sm text-slate-400">Đang tải cài đặt… (trang Cài đặt chỉ dùng trên chính máy tính)</p>
          )
        ) : (
          <div className="mt-4 space-y-5">
            <label className="flex items-start justify-between gap-4">
              <span>
                <span className="block font-medium">Tự chuyển HEIC → JPG khi nhận ảnh</span>
                <span className="block text-sm text-slate-400">Giữ cả file gốc; chuyển lỗi thì chỉ giữ gốc, không mất file.</span>
              </span>
              <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                checked={settingsInfo.settings.heicConvert}
                onChange={(e) => void patchSettings({ heicConvert: e.target.checked }, e.target.checked ? 'Đã bật chuyển HEIC → JPG' : 'Đã tắt chuyển HEIC → JPG')} />
            </label>
            <label className="flex items-start justify-between gap-4">
              <span>
                <span className="block font-medium">Cho phép điều khiển từ xa (âm lượng / media / khóa máy)</span>
                <span className="block text-sm text-slate-400">Mặc định TẮT. Chỉ bật khi bạn tin các thiết bị đã ghép đôi.</span>
              </span>
              <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                checked={settingsInfo.settings.remoteEnabled}
                onChange={(e) => void patchSettings({ remoteEnabled: e.target.checked }, e.target.checked ? 'Đã bật điều khiển từ xa' : 'Đã tắt điều khiển từ xa')} />
            </label>
            <div>
              <label htmlFor="download-dir" className="mb-1.5 block font-medium">Thư mục nhận file</label>
              <p className="mb-2 text-sm text-slate-400">
                Đang nhận tại: <span className="break-all text-slate-200">{settingsInfo.effectiveDownloadDir}</span>
                {' '}(để trống = mặc định Downloads/AirBridge)
              </p>
              <div className="flex flex-wrap gap-2.5">
                <input id="download-dir" className="field min-w-0 flex-1" placeholder="Ví dụ: D:\AirBridge"
                  value={downloadDirInput} onChange={(e) => {
                    downloadDirDirtyRef.current = true;
                    setDownloadDirInput(e.target.value);
                  }} />
                <button className="btn-primary" onClick={() => void patchSettings({ downloadDir: downloadDirInput.trim() }, 'Đã đổi thư mục nhận file')}>
                  Lưu thư mục
                </button>
                <button className="btn-soft" onClick={() => void (async () => {
                  try { await api.openFolder(); }
                  catch (e) { toast(toVietnameseError(e, 'Không mở được thư mục'), 'error'); }
                })()}>Mở thư mục nhận</button>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-slate-500">
              Trạng thái: AirBridge {settingsInfo.version ? `v${settingsInfo.version}` : ''} ·
              nền tảng {settingsInfo.platform ?? '—'} · máy {settingsInfo.serverName ?? '—'} ·
              {' '}{settingsInfo.devices ?? 0} thiết bị đã ghép đôi.
            </p>
          </div>
        )}
      </section>

      <TransferHistorySection
        entries={transferHistory}
        onClear={handleClearHistory}
        subtitle="Ghi nhận các file truyền trên trình duyệt này (tối đa 100 mục, chỉ lưu metadata)."
        className="mt-5"
      />

      <footer className="glass mt-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 text-xs text-slate-400">
        <span>⌨️ <strong className="text-slate-200">Phím tắt:</strong></span>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            <kbd className="kbd">/</kbd> hoặc <kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">K</kbd> tìm lịch sử clipboard
          </span>
          <span>
            <kbd className="kbd">Esc</kbd> đóng hộp thoại / lightbox
          </span>
        </span>
      </footer>

      {qrLightboxOpen && pairing && qr && !isPinExpired && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-lightbox-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQrLightboxOpen(false);
          }}
        >
          <div className="glass flex w-full max-w-md flex-col items-center rounded-3xl p-6 text-center shadow-2xl">
            <div className="flex w-full items-center justify-between gap-2">
              <h3 id="qr-lightbox-title" className="text-base font-bold">Mã QR ghép đôi</h3>
              <button
                ref={qrCloseBtnRef}
                type="button"
                onClick={() => setQrLightboxOpen(false)}
                aria-label="Đóng mã QR phóng to"
                className="rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-slate-100 transition hover:bg-white/20"
              >
                ✕ Đóng
              </button>
            </div>
            <img
              src={qr}
              alt={`Mã QR ghép đôi phóng to, PIN ${pairing.pin}`}
              className="mt-4 w-72 max-w-full rounded-3xl bg-white p-3 shadow-2xl"
            />
            <p className="mt-4 text-4xl font-extrabold tracking-[.3em]">{pairing.pin}</p>
            {countdown && (
              <p className={`mt-2 text-sm font-medium ${countdown.isUrgent ? 'text-amber-300' : 'text-sky-200'}`}>
                ⏱️ Còn hiệu lực: {countdown.formatted} ({countdown.remainingSec} giây)
              </p>
            )}
            <p className="mt-3 text-[11px] text-slate-400">
              Nhấn <kbd className="kbd">Esc</kbd> hoặc chạm nền tối để đóng
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
