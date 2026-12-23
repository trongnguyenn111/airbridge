import { useEffect, useState } from 'react';
import {
  formatBytes,
  formatTime,
  type GuestPendingItem,
  type RemoteRelaySessionCreated,
  type RemoteRelaySessionInfo,
  type RemoteRelayStatus,
} from '../api';

interface RemoteRelaySectionProps {
  status: RemoteRelayStatus | null;
  latestCreated: RemoteRelaySessionCreated | null;
  pendingRemote: GuestPendingItem[];
  now: number;
  busy: boolean;
  onSaveConfig: (payload: {
    enabled?: boolean;
    relayUrl?: string;
    senderUrl?: string;
    registerToken?: string;
    clearRegisterToken?: boolean;
  }) => Promise<void>;
  onCreateSession: (payload: { label?: string; ttlMinutes?: number }) => Promise<void>;
  onCloseSession: () => Promise<void>;
  onApprovePending: (id: string) => Promise<void>;
  onRejectPending: (id: string) => Promise<void>;
  onCopyUrl: (url: string) => void;
  onRefresh: () => void;
}

function formatLeft(expiresAt: number, now: number): string {
  const diff = expiresAt - now;
  if (diff <= 0) return '00:00';
  const sec = Math.ceil(diff / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function sessionStateMeta(session: RemoteRelaySessionInfo | null): { label: string; cls: string } {
  if (!session) {
    return { label: '⚪ Chưa mở phiên', cls: 'border-white/15 bg-white/5 text-slate-300' };
  }
  switch (session.state) {
    case 'waiting_peer':
      return {
        label: '🟡 Đang chờ iPhone quét QR',
        cls: 'border-amber-400/40 bg-amber-500/15 text-amber-100',
      };
    case 'handshaking':
      return {
        label: '🔐 Đang bắt tay mã hóa E2EE',
        cls: 'border-sky-400/45 bg-sky-500/15 text-sky-100',
      };
    case 'connected':
      return {
        label: '🔒 Đã kết nối E2EE',
        cls: 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100',
      };
    case 'receiving':
      return {
        label: '📥 Đang nhận file mã hóa',
        cls: 'border-cyan-400/45 bg-cyan-500/15 text-cyan-100',
      };
    case 'completed':
      return {
        label: '✅ Đã hoàn tất',
        cls: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100',
      };
    case 'expired':
      return {
        label: '⏰ QR đã hết hạn',
        cls: 'border-amber-400/40 bg-amber-500/15 text-amber-100',
      };
    case 'error':
      return {
        label: '❌ Lỗi phiên',
        cls: 'border-rose-400/45 bg-rose-500/15 text-rose-100',
      };
    default:
      return {
        label: '⚪ Đã đóng phiên',
        cls: 'border-white/15 bg-white/5 text-slate-300',
      };
  }
}

export default function RemoteRelaySection({
  status,
  latestCreated,
  pendingRemote,
  now,
  busy,
  onSaveConfig,
  onCreateSession,
  onCloseSession,
  onApprovePending,
  onRejectPending,
  onCopyUrl,
  onRefresh,
}: RemoteRelaySectionProps) {
  const [relayUrl, setRelayUrl] = useState(status?.relayUrl ?? '');
  const [senderUrl, setSenderUrl] = useState(status?.senderUrl ?? '');
  const [registerToken, setRegisterToken] = useState('');
  const [sessionLabel, setSessionLabel] = useState('Gửi từ xa');
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const [confirmDangerId, setConfirmDangerId] = useState<string | null>(null);

  useEffect(() => {
    if (!status) return;
    setRelayUrl(status.relayUrl);
    setSenderUrl(status.senderUrl);
  }, [status?.relayUrl, status?.senderUrl]);

  useEffect(() => {
    if (!confirmRejectId && !confirmDangerId) return;
    const t = setTimeout(() => {
      setConfirmRejectId(null);
      setConfirmDangerId(null);
    }, 6000);
    return () => clearTimeout(t);
  }, [confirmRejectId, confirmDangerId]);

  const activeSession = status?.activeSession ?? null;
  const activeBadge = sessionStateMeta(activeSession);
  const showQr =
    latestCreated &&
    activeSession &&
    latestCreated.session.id === activeSession.id &&
    !activeSession.used &&
    activeSession.expiresAt > now;

  const canCreate = Boolean(
    status?.enabled &&
      status.relayUrl.trim().length > 0 &&
      status.hasRegisterToken &&
      !busy,
  );

  async function handleSave() {
    const payload: {
      relayUrl: string;
      senderUrl: string;
      registerToken?: string;
    } = {
      relayUrl: relayUrl.trim(),
      senderUrl: senderUrl.trim(),
    };
    if (registerToken.trim()) {
      payload.registerToken = registerToken.trim();
    }
    await onSaveConfig(payload);
    setRegisterToken('');
  }

  return (
    <div className="space-y-4 border-t border-white/10 pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-fuchsia-200">
          🌍 Gửi từ xa (khác mạng — relay tự host E2EE)
        </h3>
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${
              status?.enabled ? activeBadge.cls : 'border-white/15 bg-white/5 text-slate-300'
            }`}
          >
            {status?.enabled ? activeBadge.label : '⚪ Đang tắt (mặc định)'}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="btn-ghost !rounded-xl !px-2.5 text-xs"
            aria-label="Làm mới trạng thái gửi từ xa"
          >
            ↻
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-100">
        <p className="font-semibold">⚠️ Cảnh báo bảo mật &amp; yêu cầu tự chạy relay:</p>
        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-amber-100/95">
          <li>
            AirBridge <strong>không vận hành relay công khai miễn phí</strong> — bạn cần tự chạy máy
            chủ relay của riêng mình (<code>node scripts/relay.mjs</code> đặt sau HTTPS/WSS như
            Caddy, Nginx hoặc Cloudflare Tunnel).
          </li>
          <li>
            File được <strong>mã hóa đầu-cuối (P-256 ECDH + AES-256-GCM)</strong> ngay trên điện
            thoại trước khi qua relay; relay chỉ chuyển bản mã, không đọc được nội dung và không cấp
            JavaScript cho iPhone (trang gửi mở độc lập trên GitHub Pages).
          </li>
          <li>
            <strong>Không mở cổng LAN 8765 ra Internet</strong> và <strong>không cho điều khiển PC qua relay</strong>.
            Mọi file nhận từ xa đều vào <strong>khu cách ly chờ bạn duyệt</strong> (tối đa{' '}
            {Math.round((status?.limits.maxFileBytes ?? 512 * 1024 * 1024) / (1024 * 1024))} MB/file).
          </li>
        </ul>
      </div>

      <label className="flex min-h-[48px] items-start justify-between gap-4">
        <span>
          <span className="block text-sm font-medium text-slate-100">
            Bật tính năng Gửi từ xa qua relay tự host (mặc định TẮT)
          </span>
          <span className="block text-xs text-slate-300">
            Chỉ kết nối ra ngoài (outbound) tới relay khi bạn bấm Tạo mã QR gửi từ xa.
          </span>
        </span>
        <input
          type="checkbox"
          className="mt-1 h-6 w-6 shrink-0 accent-fuchsia-400"
          checked={Boolean(status?.enabled)}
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
                status?.hasRegisterToken
                  ? '•••••••• (đã lưu — nhập mới để thay)'
                  : 'Tối thiểu 16 ký tự từ máy chủ relay'
              }
              value={registerToken}
              onChange={(e) => setRegisterToken(e.target.value)}
            />
            {status?.hasRegisterToken && (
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

      <details className="rounded-xl border border-white/10 bg-black/30 px-3.5 py-2 text-xs text-slate-300">
        <summary className="cursor-pointer font-medium text-slate-200">
          🔧 Origin trang gửi tin cậy (mặc định GitHub Pages, độc lập relay)
        </summary>
        <label className="mt-2 block text-xs text-slate-200">
          URL trang gửi HTTPS (<code>docs/remote.html</code>)
          <input
            type="url"
            className="field mt-1 text-sm"
            placeholder="https://trongnguyenn111.github.io/airbridge/remote.html"
            value={senderUrl}
            onChange={(e) => setSenderUrl(e.target.value)}
          />
        </label>
        <p className="mt-1.5 text-[11px] text-slate-400">
          Không trỏ về cùng tên miền với relay tự host nếu bạn muốn tách biệt hoàn toàn nguồn phát mã
          JavaScript và máy chủ chuyển tiếp.
        </p>
      </details>

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSave()}
          className="btn-soft !rounded-xl text-sm"
        >
          💾 Lưu cấu hình relay
        </button>

        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <input
            type="text"
            maxLength={48}
            className="field min-w-[140px] flex-1 !py-2 text-sm"
            placeholder="Nhãn phiên (vd: Gửi từ 4G)"
            value={sessionLabel}
            onChange={(e) => setSessionLabel(e.target.value)}
          />
          <button
            type="button"
            disabled={!canCreate}
            onClick={() => void onCreateSession({ label: sessionLabel.trim() || 'Gửi từ xa', ttlMinutes: 10 })}
            className="btn-primary !rounded-xl text-sm"
          >
            {busy ? 'Đang kết nối…' : '🌍 Tạo QR gửi từ xa (10 phút)'}
          </button>
        </div>
      </div>

      {status?.enabled && (!status.relayUrl || !status.hasRegisterToken) && (
        <p className="text-xs text-amber-200">
          Hãy nhập địa chỉ <code>wss://</code> của relay tự host và <code>RELAY_REGISTER_TOKEN</code> rồi
          bấm <strong>Lưu cấu hình relay</strong> trước khi tạo QR.
        </p>
      )}

      {activeSession && (
        <div className="space-y-3 rounded-2xl border border-fuchsia-400/35 bg-fuchsia-500/[0.07] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-slate-50">
                Phiên hiện tại: {activeSession.label}
              </p>
              <p className="text-xs text-slate-300">
                Phòng <code>{activeSession.room.slice(0, 8)}…</code> · Đã nhận{' '}
                <strong>{activeSession.receivedFiles}</strong> file ({formatBytes(activeSession.receivedBytes)})
                {activeSession.used ? ' · QR đã dùng & khóa phòng' : ''}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onCloseSession()}
              className="btn-danger !rounded-xl !px-3.5 text-xs"
            >
              Đóng phiên ngay
            </button>
          </div>

          {activeSession.currentFile && (
            <div className="rounded-xl border border-white/10 bg-black/40 p-3 text-xs">
              <div className="flex items-center justify-between gap-2 text-slate-100">
                <span className="truncate font-semibold">📥 {activeSession.currentFile.name}</span>
                <span>
                  {activeSession.currentFile.size > 0
                    ? Math.round(
                        (activeSession.currentFile.receivedBytes / activeSession.currentFile.size) * 100,
                      )
                    : 100}
                  %
                </span>
              </div>
              <p className="mt-1 text-slate-300">
                {formatBytes(activeSession.currentFile.receivedBytes)} /{' '}
                {formatBytes(activeSession.currentFile.size)} ({activeSession.currentFile.receivedChunks}/
                {activeSession.currentFile.totalChunks} khối 256 KiB)
              </p>
            </div>
          )}

          {activeSession.lastError && (
            <p className="rounded-xl border border-rose-400/40 bg-rose-500/12 px-3 py-2 text-xs text-rose-100">
              ⚠️ {activeSession.lastError}
            </p>
          )}

          {showQr && latestCreated && (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-black/35 p-4 text-center sm:flex-row sm:text-left">
              <img
                src={latestCreated.qrDataUrl}
                alt="Mã QR gửi file từ xa mã hóa đầu-cuối"
                className="h-44 w-44 shrink-0 rounded-2xl bg-white p-2 shadow-xl"
              />
              <div className="min-w-0 flex-1 space-y-2 text-xs text-slate-200">
                <p className="text-sm font-bold text-cyan-200">
                  ⏱️ Mã QR còn hiệu lực: {formatLeft(activeSession.expiresAt, now)}
                </p>
                <p>
                  Dùng <strong>Camera iPhone</strong> (4G/5G hoặc Wi-Fi khác) quét mã này để mở trang
                  gửi tin cậy trên GitHub Pages. Mã QR chỉ dùng 1 lần sau khi xác thực E2EE thành công.
                </p>
                <button
                  type="button"
                  onClick={() => onCopyUrl(latestCreated.remoteUrl)}
                  className="btn-soft !rounded-xl !px-3.5 text-xs"
                >
                  📋 Sao chép liên kết gửi từ xa
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {pendingRemote.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-amber-400/35 bg-amber-500/[0.08] p-4">
          <p className="text-xs font-bold text-amber-100">
            🛡️ File nhận từ xa đang ở khu cách ly chờ bạn duyệt ({pendingRemote.length})
          </p>
          <ul className="space-y-2">
            {pendingRemote.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-slate-50">
                    {item.dangerous ? '⚠️ ' : '📄 '}
                    {item.title}
                  </p>
                  <p className="text-slate-300">
                    {formatBytes(item.size ?? 0)} · {item.sessionLabel} · {formatTime(item.at)}
                    {item.checksumStatus === 'verified' ? ' · ✅ Khớp manifest' : ''}
                  </p>
                  {item.dangerous && item.warning && (
                    <p className="mt-0.5 text-amber-200">{item.warning}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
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
                      className="btn-primary !rounded-xl !px-3 text-xs"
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
                        Hủy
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
      )}
    </div>
  );
}
