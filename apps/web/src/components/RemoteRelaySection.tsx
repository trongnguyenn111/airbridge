import { useEffect, useState } from 'react';
import {
  formatBytes,
  formatTime,
  isDefaultRemoteRelayUrl,
  type GuestPendingItem,
  type RemoteRelaySessionCreated,
  type RemoteRelaySessionInfo,
  type RemoteRelayStatus,
} from '../api';
import { useI18n } from './I18nProvider';

export type RemoteRelayActionKind = 'idle' | 'saving' | 'enabling' | 'creating' | 'closing';

export interface RemoteRelayConfigPayload {
  enabled?: boolean;
  relayUrl?: string;
  senderUrl?: string;
  registerToken?: string;
  clearRegisterToken?: boolean;
}

export interface RemoteRelayActionResult {
  ok: boolean;
  saved?: boolean;
  status?: RemoteRelayStatus;
  created?: RemoteRelaySessionCreated;
  error?: string;
}

export function isRemoteRelayConfigured(status: RemoteRelayStatus | null | undefined): boolean {
  if (!status) return false;
  const url = status.relayUrl.trim();
  if (url.length === 0) return false;
  return (
    status.hasRegisterToken ||
    status.requiresRegisterToken === false ||
    isDefaultRemoteRelayUrl(url)
  );
}

export function isRemoteRelaySessionValid(
  session: RemoteRelaySessionInfo | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!session) return false;
  if (
    session.state === 'connecting' ||
    session.state === 'handshaking' ||
    session.state === 'connected' ||
    session.state === 'receiving'
  ) {
    return true;
  }
  if (session.state === 'waiting_peer') {
    return !session.used && session.expiresAt > nowMs;
  }
  return false;
}

interface RemoteRelaySectionProps {
  status: RemoteRelayStatus | null;
  loaded: boolean;
  latestCreated: RemoteRelaySessionCreated | null;
  pendingRemote: GuestPendingItem[];
  now: number;
  busy: boolean;
  busyAction: RemoteRelayActionKind;
  errorMessage: string;
  onSetError: (message: string) => void;
  onSaveConfig: (payload: RemoteRelayConfigPayload) => Promise<RemoteRelayActionResult>;
  onSaveAndCreate: (
    payload: RemoteRelayConfigPayload,
    sessionLabel?: string,
  ) => Promise<RemoteRelayActionResult>;
  onCreateSession: (payload: { label?: string; ttlMinutes?: number }) => Promise<RemoteRelayActionResult>;
  onEnableAndCreate: (label?: string) => Promise<RemoteRelayActionResult>;
  onCloseSession: () => Promise<RemoteRelayActionResult>;
  onApprovePending: (id: string) => Promise<void>;
  onRejectPending: (id: string) => Promise<void>;
  onCopyUrl: (url: string) => void;
  onRefresh: () => void;
  onCollapse?: () => void;
}

function formatLeft(expiresAt: number, now: number): string {
  const diff = expiresAt - now;
  if (diff <= 0) return '00:00';
  const sec = Math.ceil(diff / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function RemoteRelaySection({
  status,
  loaded,
  latestCreated,
  pendingRemote,
  now,
  busy,
  busyAction,
  errorMessage,
  onSetError,
  onSaveConfig,
  onSaveAndCreate,
  onCreateSession,
  onEnableAndCreate,
  onCloseSession,
  onApprovePending,
  onRejectPending,
  onCopyUrl,
  onRefresh,
  onCollapse,
}: RemoteRelaySectionProps) {
  const { t } = useI18n();
  const [relayUrl, setRelayUrl] = useState(status?.relayUrl ?? '');
  const [senderUrl, setSenderUrl] = useState(status?.senderUrl ?? '');
  const [registerToken, setRegisterToken] = useState('');
  const [sessionLabel, setSessionLabel] = useState('Gửi từ xa');
  const [configOpen, setConfigOpen] = useState(false);
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const [confirmDangerId, setConfirmDangerId] = useState<string | null>(null);

  useEffect(() => {
    if (!status) return;
    setRelayUrl(status.relayUrl);
    setSenderUrl(status.senderUrl);
  }, [status?.relayUrl, status?.senderUrl]);

  useEffect(() => {
    if (!confirmRejectId && !confirmDangerId) return;
    const timer = setTimeout(() => {
      setConfirmRejectId(null);
      setConfirmDangerId(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [confirmRejectId, confirmDangerId]);

  const activeSession = status?.activeSession ?? null;
  const isConfigured = isRemoteRelayConfigured(status);
  const isEnteredDefaultRelay = isDefaultRemoteRelayUrl(relayUrl);
  const isSessionValid = isRemoteRelaySessionValid(activeSession, now);
  const isSessionExpired = Boolean(
    activeSession &&
      (activeSession.state === 'expired' ||
        (activeSession.state === 'waiting_peer' && activeSession.expiresAt <= now)),
  );
  const showQr = Boolean(
    latestCreated &&
      activeSession &&
      latestCreated.session.id === activeSession.id &&
      !activeSession.used &&
      activeSession.expiresAt > now,
  );
  const displayError = errorMessage || activeSession?.lastError || '';
  const maxFileMb = Math.round((status?.limits.maxFileBytes ?? 512 * 1024 * 1024) / (1024 * 1024));

  function getStatusBanner(): { title: string; subtitle: string; boxCls: string; titleCls: string } {
    if (busy && (busyAction === 'enabling' || busyAction === 'creating')) {
      return {
        title: t('remote.statusConnecting'),
        subtitle: 'Đang mở phòng bảo mật và tạo mã QR cho iPhone…',
        boxCls: 'border-sky-400/45 bg-sky-500/12',
        titleCls: 'text-sky-100',
      };
    }
    if (busy && busyAction === 'saving') {
      return {
        title: t('remote.statusSaving'),
        subtitle: 'Đang kiểm tra và lưu địa chỉ relay của bạn.',
        boxCls: 'border-sky-400/45 bg-sky-500/12',
        titleCls: 'text-sky-100',
      };
    }
    if (activeSession?.state === 'connecting') {
      return {
        title: t('remote.statusConnecting'),
        subtitle: 'Đang chờ máy chủ relay phản hồi.',
        boxCls: 'border-sky-400/45 bg-sky-500/12',
        titleCls: 'text-sky-100',
      };
    }
    if (displayError || activeSession?.state === 'error') {
      return {
        title: t('remote.statusError'),
        subtitle: 'Xem chi tiết lỗi và cách kiểm tra nhanh ngay bên dưới.',
        boxCls: 'border-rose-400/50 bg-rose-500/12',
        titleCls: 'text-rose-100',
      };
    }
    if (!isConfigured) {
      return {
        title: t('remote.statusNeedsSetup'),
        subtitle: 'Chỉ nhập 1 lần — các lần sau bấm “Khác mạng” là tự tạo QR ngay.',
        boxCls: 'border-fuchsia-400/40 bg-fuchsia-500/10',
        titleCls: 'text-fuchsia-100',
      };
    }
    if (activeSession?.state === 'receiving') {
      return {
        title: t('remote.statusReceiving'),
        subtitle: 'Giữ trang này mở cho tới khi nhận xong file vào khu cách ly.',
        boxCls: 'border-cyan-400/50 bg-cyan-500/12',
        titleCls: 'text-cyan-100',
      };
    }
    if (activeSession?.state === 'connected') {
      return {
        title: t('remote.statusConnected'),
        subtitle: 'Trên iPhone hãy chọn ảnh hoặc file cần gửi về máy tính này.',
        boxCls: 'border-emerald-400/50 bg-emerald-500/12',
        titleCls: 'text-emerald-100',
      };
    }
    if (activeSession?.state === 'handshaking') {
      return {
        title: t('remote.statusHandshaking'),
        subtitle: 'Đang kiểm tra khóa mã hóa đầu-cuối giữa iPhone và máy tính.',
        boxCls: 'border-sky-400/45 bg-sky-500/12',
        titleCls: 'text-sky-100',
      };
    }
    if (activeSession?.state === 'waiting_peer' && activeSession.expiresAt > now) {
      return {
        title: t('remote.statusReadyQr'),
        subtitle: showQr
          ? `Mở Camera trên iPhone (4G/5G hoặc Wi-Fi khác) quét mã QR bên dưới · còn ${formatLeft(activeSession.expiresAt, now)}.`
          : `Đang có phiên chờ quét còn ${formatLeft(activeSession.expiresAt, now)} — bạn có thể tạo mã QR mới ngay bên dưới.`,
        boxCls: 'border-amber-400/45 bg-amber-500/12',
        titleCls: 'text-amber-100',
      };
    }
    if (activeSession?.state === 'completed') {
      return {
        title: t('remote.statusCompleted'),
        subtitle:
          pendingRemote.length > 0
            ? 'File đã vào khu cách ly bên dưới — bấm duyệt để lưu vào Hộp thư PC.'
            : 'Bạn có thể tạo mã QR mới bất cứ lúc nào khi cần gửi thêm.',
        boxCls: 'border-emerald-400/45 bg-emerald-500/12',
        titleCls: 'text-emerald-100',
      };
    }
    if (isSessionExpired) {
      return {
        title: t('remote.statusExpired'),
        subtitle: 'Bấm nút bên dưới để tạo mã QR mới (hạn 10 phút).',
        boxCls: 'border-amber-400/45 bg-amber-500/12',
        titleCls: 'text-amber-100',
      };
    }
    return {
      title: t('remote.statusIdle'),
      subtitle: 'Máy chủ relay của bạn đã lưu sẵn — bấm 1 chạm để mở mã QR 10 phút.',
      boxCls: 'border-white/15 bg-white/[0.05]',
      titleCls: 'text-slate-50',
    };
  }

  async function handleSaveSetup() {
    const trimmedUrl = relayUrl.trim();
    const trimmedToken = registerToken.trim();
    const needsToken = !isDefaultRemoteRelayUrl(trimmedUrl);
    if (!trimmedUrl || (needsToken && !trimmedToken && !status?.hasRegisterToken)) {
      onSetError(t('remote.missingSetupFields'));
      return;
    }
    const payload: RemoteRelayConfigPayload = {
      relayUrl: trimmedUrl,
      senderUrl: senderUrl.trim(),
      enabled: true,
    };
    if (trimmedToken) {
      payload.registerToken = trimmedToken;
    }
    const res = await onSaveAndCreate(payload, sessionLabel.trim() || 'Gửi từ xa');
    if (res.ok || res.saved) {
      setRegisterToken('');
    }
  }

  async function handleSaveAdvanced() {
    const trimmedUrl = relayUrl.trim();
    const trimmedToken = registerToken.trim();
    const willBeComplete = Boolean(
      trimmedUrl &&
        (trimmedToken || status?.hasRegisterToken || isDefaultRemoteRelayUrl(trimmedUrl)),
    );
    const payload: RemoteRelayConfigPayload = {
      relayUrl: trimmedUrl,
      senderUrl: senderUrl.trim(),
    };
    if (trimmedToken) {
      payload.registerToken = trimmedToken;
    }

    if (willBeComplete && !isSessionValid) {
      payload.enabled = true;
      const res = await onSaveAndCreate(payload, sessionLabel.trim() || 'Gửi từ xa');
      if (res.ok || res.saved) {
        setRegisterToken('');
      }
      if (res.ok) {
        setConfigOpen(false);
      }
      return;
    }

    const res = await onSaveConfig(payload);
    if (res.ok) {
      setRegisterToken('');
    }
  }

  const securityNoticeBlock = (
    <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-100">
      <p className="font-semibold">⚠️ Lưu ý bảo mật &amp; tự chạy máy chủ relay:</p>
      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-amber-100">
        <li>
          AirBridge <strong>không vận hành relay công khai miễn phí</strong> — bạn tự chạy máy chủ
          relay của riêng mình (<code>node scripts/relay.mjs</code> đặt sau HTTPS/WSS như Caddy,
          Nginx hoặc Cloudflare Tunnel).
        </li>
        <li>
          File được <strong>mã hóa đầu-cuối (P-256 ECDH + AES-256-GCM)</strong> ngay trên điện thoại
          trước khi qua relay; relay chỉ chuyển bản mã, không đọc được nội dung và không cấp
          JavaScript cho iPhone (trang gửi mở độc lập trên GitHub Pages).
        </li>
        <li>
          <strong>Không mở cổng LAN 8765 ra Internet</strong> và{' '}
          <strong>không cho điều khiển PC qua relay</strong>. Mọi file nhận từ xa đều vào{' '}
          <strong>khu cách ly chờ bạn duyệt</strong> (tối đa {maxFileMb} MB/file).
        </li>
      </ul>
    </div>
  );

  const errorBlock = displayError ? (
    <div
      role="alert"
      className="space-y-3 rounded-2xl border border-rose-400/50 bg-rose-500/12 p-4 text-sm text-rose-100"
    >
      <div>
        <p className="font-bold">⚠️ {displayError}</p>
        <p className="mt-2 text-xs font-semibold text-slate-100">{t('remote.troubleshootTitle')}</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-200">
          <li>{t('remote.troubleshoot1')}</li>
          <li>{t('remote.troubleshoot2')}</li>
          <li>{t('remote.troubleshoot3')}</li>
          <li>{t('remote.troubleshoot4')}</li>
        </ul>
      </div>
      {isConfigured && (
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onEnableAndCreate(sessionLabel.trim() || 'Gửi từ xa')}
            className="btn-primary !rounded-xl text-sm"
          >
            {busy ? t('remote.statusConnecting') : t('remote.retryQrBtn')}
          </button>
          <button
            type="button"
            onClick={() => setConfigOpen(true)}
            className="btn-soft !rounded-xl text-sm"
          >
            {t('remote.openConfigBtn')}
          </button>
        </div>
      )}
    </div>
  ) : null;

  const pendingBlock =
    pendingRemote.length > 0 ? (
      <div className="space-y-2.5 rounded-2xl border border-amber-400/45 bg-amber-500/[0.08] p-4">
        <p className="text-sm font-bold text-amber-100">
          {t('remote.pendingTitle', { count: pendingRemote.length })}
        </p>
        <ul className="space-y-2">
          {pendingRemote.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/40 px-3.5 py-3 text-xs"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-50">
                  {item.dangerous ? '⚠️ ' : '📄 '}
                  {item.title}
                </p>
                <p className="mt-0.5 text-slate-300">
                  {formatBytes(item.size ?? 0)} · {item.sessionLabel} · {formatTime(item.at)}
                  {item.checksumStatus === 'verified' ? ' · ✅ Khớp manifest' : ''}
                </p>
                {item.dangerous && item.warning && (
                  <p className="mt-1 text-amber-200">{item.warning}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {item.dangerous && confirmDangerId !== item.id ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDangerId(item.id)}
                    className="btn-warn !rounded-xl !px-3 text-xs"
                  >
                    Duyệt file chương trình…
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDangerId(null);
                      void onApprovePending(item.id);
                    }}
                    className="btn-primary !rounded-xl !px-3.5 text-xs"
                  >
                    ✅ Duyệt vào Hộp thư
                  </button>
                )}

                {confirmRejectId === item.id ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmRejectId(null);
                        void onRejectPending(item.id);
                      }}
                      className="btn-danger !rounded-xl !px-3 text-xs"
                    >
                      Xác nhận xóa
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRejectId(null)}
                      className="btn-ghost !rounded-xl !px-2.5 text-xs"
                    >
                      {t('common.cancel')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRejectId(item.id)}
                    className="btn-ghost !rounded-xl !px-3 text-xs text-rose-200"
                  >
                    Từ chối &amp; xóa
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  const headerBar = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold text-slate-50">{t('remote.panelTitle')}</h2>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onRefresh}
          disabled={busy}
          className="btn-ghost !rounded-xl !px-3 text-sm"
          aria-label={t('remote.refreshLabel')}
        >
          ↻
        </button>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className="btn-soft !rounded-xl !px-3 text-xs"
          >
            {t('remote.collapse')}
          </button>
        )}
      </div>
    </div>
  );

  if (!loaded && !status) {
    return (
      <div className="space-y-4">
        {headerBar}
        <div
          role="status"
          className="rounded-2xl border border-sky-400/40 bg-sky-500/12 px-4 py-4 text-base font-semibold text-sky-100"
        >
          {t('remote.loadingStatus')}
        </div>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="space-y-4">
        {headerBar}
        <div
          role="alert"
          className="space-y-3 rounded-2xl border border-rose-400/50 bg-rose-500/12 p-4 text-sm text-rose-100"
        >
          <p className="text-lg font-bold">{t('remote.statusError')}</p>
          <p className="break-words">
            {errorMessage || 'Chỉ quản lý tính năng Gửi từ xa ngay trên máy tính chủ.'}
          </p>
          <button type="button" onClick={onRefresh} className="btn-soft !rounded-xl text-sm">
            {t('common.retry')}
          </button>
        </div>
        {pendingBlock}
      </div>
    );
  }

  const banner = getStatusBanner();

  return (
    <div className="space-y-4">
      {headerBar}

      {/* Trạng thái chữ to, rõ ràng ngay đầu panel */}
      <div
        role="status"
        aria-live="polite"
        className={`rounded-2xl border px-4 py-3.5 ${banner.boxCls}`}
      >
        <p className={`text-lg font-bold leading-snug sm:text-xl ${banner.titleCls}`}>
          {banner.title}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-slate-200">{banner.subtitle}</p>
      </div>

      {/* Khu cách ly file chờ duyệt luôn nổi bật ngay trên cùng */}
      {pendingBlock}

      {/* Chưa cấu hình -> Hiện ngay phần thiết lập 1 lần dễ hiểu */}
      {!isConfigured ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/12 bg-white/[0.04] p-4 text-sm leading-relaxed text-slate-200">
            <p className="font-bold text-slate-50">{t('remote.setupWhyTitle')}</p>
            <p className="mt-1 text-slate-200">{t('remote.setupWhyBody')}</p>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-slate-200">
              <li>{t('remote.setupStep1')}</li>
              <li>{t('remote.setupStep2')}</li>
              <li>{t('remote.setupStep3')}</li>
            </ol>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-100">
              Địa chỉ máy chủ relay (<code>wss://...</code>)
              <input
                type="url"
                className="field mt-1.5 text-sm"
                placeholder="wss://relay.tenmien.com/ws"
                value={relayUrl}
                onChange={(e) => setRelayUrl(e.target.value)}
              />
            </label>

            <label className="text-sm font-medium text-slate-100">
              Mã đăng ký phòng (<code>RELAY_REGISTER_TOKEN</code>)
              <div className="mt-1.5 flex gap-2">
                <input
                  type="password"
                  className="field min-w-0 flex-1 text-sm"
                  placeholder={
                    status.hasRegisterToken
                      ? '•••••••• (đã lưu — nhập mới để thay)'
                      : isEnteredDefaultRelay
                        ? 'Relay mặc định của dự án — không cần mã'
                        : 'Tối thiểu 16 ký tự từ máy chủ relay'
                  }
                  value={registerToken}
                  onChange={(e) => setRegisterToken(e.target.value)}
                />
                {status.hasRegisterToken && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onSaveConfig({ clearRegisterToken: true })}
                    className="btn-ghost shrink-0 !rounded-xl !px-3 text-xs text-rose-200"
                  >
                    Xóa mã
                  </button>
                )}
              </div>
            </label>
          </div>

          {errorBlock}

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSaveSetup()}
            className="btn-primary min-h-[56px] w-full text-base sm:text-lg"
          >
            {busy
              ? busyAction === 'creating'
                ? t('remote.statusConnecting')
                : t('remote.statusSaving')
              : t('remote.saveAndCreateBtn')}
          </button>

          <details className="rounded-2xl border border-white/12 bg-black/30 px-4 py-2.5 text-xs text-slate-300">
            <summary className="cursor-pointer font-semibold text-slate-100">
              {t('remote.techSummary')}
            </summary>
            <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
              {securityNoticeBlock}
              <label className="block text-xs text-slate-200">
                Nhãn phiên gửi (tùy chọn)
                <input
                  type="text"
                  maxLength={48}
                  className="field mt-1 text-sm"
                  placeholder="vd: Gửi từ 4G"
                  value={sessionLabel}
                  onChange={(e) => setSessionLabel(e.target.value)}
                />
              </label>
              <label className="block text-xs text-slate-200">
                URL trang gửi HTTPS tin cậy (<code>docs/remote.html</code>, mặc định GitHub Pages)
                <input
                  type="url"
                  className="field mt-1 text-sm"
                  placeholder="https://trongnguyenn111.github.io/airbridge/remote.html"
                  value={senderUrl}
                  onChange={(e) => setSenderUrl(e.target.value)}
                />
              </label>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Không trỏ về cùng tên miền với relay tự host nếu bạn muốn tách biệt hoàn toàn nguồn
                phát mã JavaScript và máy chủ chuyển tiếp.
              </p>
            </div>
          </details>
        </div>
      ) : (
        /* Đã cấu hình đủ -> Hiển thị lỗi bền / QR / nút tạo QR 1 chạm + cài đặt gấp gọn */
        <div className="space-y-4">
          {errorBlock}

          {activeSession && activeSession.state !== 'idle' && (
            <div className="space-y-3.5 rounded-2xl border border-fuchsia-400/35 bg-fuchsia-500/[0.07] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold text-slate-50">
                    Phiên hiện tại: {activeSession.label}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-300">
                    Phòng <code>{activeSession.room.slice(0, 8)}…</code> · Đã nhận{' '}
                    <strong>{activeSession.receivedFiles}</strong> file (
                    {formatBytes(activeSession.receivedBytes)})
                    {activeSession.used ? ' · QR đã dùng & khóa phòng' : ''}
                  </p>
                </div>
                {isSessionValid && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onCloseSession()}
                    className="btn-danger shrink-0 !rounded-xl !px-3.5 text-xs"
                  >
                    Đóng phiên ngay
                  </button>
                )}
              </div>

              {activeSession.currentFile && (
                <div className="rounded-xl border border-white/10 bg-black/40 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2 text-slate-100">
                    <span className="truncate font-semibold">
                      📥 {activeSession.currentFile.name}
                    </span>
                    <span className="shrink-0 font-bold">
                      {activeSession.currentFile.size > 0
                        ? Math.round(
                            (activeSession.currentFile.receivedBytes /
                              activeSession.currentFile.size) *
                              100,
                          )
                        : 100}
                      %
                    </span>
                  </div>
                  <p className="mt-1 text-slate-300">
                    {formatBytes(activeSession.currentFile.receivedBytes)} /{' '}
                    {formatBytes(activeSession.currentFile.size)} (
                    {activeSession.currentFile.receivedChunks}/
                    {activeSession.currentFile.totalChunks} khối 256 KiB)
                  </p>
                </div>
              )}

              {showQr && latestCreated && (
                <div className="flex flex-col items-center gap-4 rounded-2xl border border-white/12 bg-black/35 p-4 text-center sm:flex-row sm:text-left">
                  <img
                    src={latestCreated.qrDataUrl}
                    alt="Mã QR gửi file từ xa mã hóa đầu-cuối"
                    className="h-48 w-48 max-w-full shrink-0 rounded-2xl bg-white p-2.5 shadow-xl"
                  />
                  <div className="min-w-0 flex-1 space-y-2.5 text-sm text-slate-200">
                    <p className="text-base font-bold text-cyan-200">
                      {t('remote.qrExpiresIn', { time: formatLeft(activeSession.expiresAt, now) })}
                    </p>
                    <p className="leading-relaxed">
                      Dùng <strong>Camera iPhone</strong> (4G/5G hoặc Wi-Fi khác) quét mã này để mở
                      trang gửi bảo mật và chọn file gửi về máy tính. Mã QR chỉ dùng 1 lần sau khi
                      xác thực xong.
                    </p>
                    <button
                      type="button"
                      onClick={() => onCopyUrl(latestCreated.remoteUrl)}
                      className="btn-soft !rounded-xl !px-4 text-sm"
                    >
                      📋 Sao chép liên kết gửi từ xa
                    </button>
                  </div>
                </div>
              )}

              {activeSession.state === 'waiting_peer' &&
                activeSession.expiresAt > now &&
                !showQr && (
                  <div className="space-y-2.5 rounded-2xl border border-white/12 bg-black/35 p-4 text-sm text-slate-200">
                    <p>
                      Phiên cũ đang chờ quét từ trước khi tải lại trang (vì bảo mật, bí mật QR
                      không lưu lại sau khi tải lại). Bấm nút bên dưới để tạo mã QR mới ngay.
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void onCreateSession({
                          label: sessionLabel.trim() || 'Gửi từ xa',
                          ttlMinutes: 10,
                        })
                      }
                      className="btn-primary !rounded-xl text-sm"
                    >
                      {busy ? t('remote.statusConnecting') : t('remote.createQrBtn')}
                    </button>
                  </div>
                )}
            </div>
          )}

          {!isSessionValid && !displayError && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onEnableAndCreate(sessionLabel.trim() || 'Gửi từ xa')}
              className="btn-primary min-h-[56px] w-full text-base sm:text-lg"
            >
              {busy ? t('remote.statusConnecting') : t('remote.createQrBtn')}
            </button>
          )}

          <details
            open={configOpen}
            onToggle={(e) => setConfigOpen(e.currentTarget.open)}
            className="rounded-2xl border border-white/12 bg-black/30 px-4 py-2.5 text-xs text-slate-300"
          >
            <summary className="cursor-pointer font-semibold text-slate-100">
              {t('remote.advancedSummary')}
            </summary>
            <div className="mt-3 space-y-4 border-t border-white/10 pt-3">
              <label className="flex min-h-[48px] items-start justify-between gap-4">
                <span>
                  <span className="block text-sm font-medium text-slate-100">
                    Bật tính năng Gửi từ xa qua relay tự host (mặc định TẮT)
                  </span>
                  <span className="block text-xs text-slate-300">
                    Chỉ kết nối ra ngoài (outbound) tới relay khi tạo mã QR gửi từ xa. Tắt đi sẽ
                    đóng ngay phiên đang mở.
                  </span>
                </span>
                <input
                  type="checkbox"
                  className="mt-1 h-6 w-6 shrink-0 accent-fuchsia-400"
                  checked={status.enabled}
                  disabled={busy}
                  onChange={(e) => void onSaveConfig({ enabled: e.target.checked })}
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-slate-200">
                  Địa chỉ máy chủ relay của bạn (<code>wss://...</code>)
                  <input
                    type="url"
                    className="field mt-1 text-sm"
                    placeholder="wss://relay.tenmien.com/ws"
                    value={relayUrl}
                    onChange={(e) => setRelayUrl(e.target.value)}
                  />
                </label>

                <label className="text-xs text-slate-200">
                  Mã đăng ký phòng (<code>RELAY_REGISTER_TOKEN</code>)
                  <div className="mt-1 flex gap-2">
                    <input
                      type="password"
                      className="field min-w-0 flex-1 text-sm"
                      placeholder={
                        status.hasRegisterToken
                          ? '•••••••• (đã lưu — nhập mới để thay)'
                          : isEnteredDefaultRelay
                            ? 'Relay mặc định của dự án — không cần mã'
                            : 'Tối thiểu 16 ký tự từ máy chủ relay'
                      }
                      value={registerToken}
                      onChange={(e) => setRegisterToken(e.target.value)}
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onSaveConfig({ clearRegisterToken: true })}
                      className="btn-ghost shrink-0 !rounded-xl !px-3 text-xs text-rose-200"
                    >
                      Xóa mã
                    </button>
                  </div>
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-slate-200">
                  Nhãn phiên gửi
                  <input
                    type="text"
                    maxLength={48}
                    className="field mt-1 text-sm"
                    placeholder="vd: Gửi từ 4G"
                    value={sessionLabel}
                    onChange={(e) => setSessionLabel(e.target.value)}
                  />
                </label>

                <label className="text-xs text-slate-200">
                  URL trang gửi HTTPS (<code>docs/remote.html</code>)
                  <input
                    type="url"
                    className="field mt-1 text-sm"
                    placeholder="https://trongnguyenn111.github.io/airbridge/remote.html"
                    value={senderUrl}
                    onChange={(e) => setSenderUrl(e.target.value)}
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveAdvanced()}
                  className="btn-soft !rounded-xl text-sm"
                >
                  {!isSessionValid && relayUrl.trim()
                    ? t('remote.saveAndCreateBtn')
                    : '💾 Lưu cấu hình relay'}
                </button>
              </div>

              {securityNoticeBlock}
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
