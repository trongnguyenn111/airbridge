import { useEffect, useState } from 'react';
import {
  formatBytes,
  formatTime,
  type AirBridgeSettings,
  type GuestPendingItem,
  type GuestSessionCreated,
  type GuestSessionInfo,
} from '../api';
import {
  buildSchoolSessionLabel,
  SCHOOL_PURPOSES,
  schoolTeacherGuide,
  type SchoolPurpose,
} from '../school-session';

interface GuestAccessSectionProps {
  sessions: GuestSessionInfo[];
  pending: GuestPendingItem[];
  settings: AirBridgeSettings | null;
  latestCreated: GuestSessionCreated | null;
  now: number;
  creating: boolean;
  onCreateSession: (opts: { label: string; ttlMinutes: number }) => Promise<void>;
  onRevokeSession: (id: string) => Promise<void>;
  onApprovePending: (id: string) => Promise<void>;
  onRejectPending: (id: string) => Promise<void>;
  onCopyUrl: (url: string) => void;
  onDismissCreated: () => void;
  onRefresh: () => void;
  className?: string;
}

function formatLeft(expiresAt: number, now: number): string {
  const diff = expiresAt - now;
  if (diff <= 0) return '00:00';
  const sec = Math.ceil(diff / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function GuestAccessSection({
  sessions,
  pending,
  settings,
  latestCreated,
  now,
  creating,
  onCreateSession,
  onRevokeSession,
  onApprovePending,
  onRejectPending,
  onCopyUrl,
  onDismissCreated,
  onRefresh,
  className = '',
}: GuestAccessSectionProps) {
  const [label, setLabel] = useState('Khách gửi file');
  const [schoolPurpose, setSchoolPurpose] = useState<SchoolPurpose>('assignment');
  const [schoolClassName, setSchoolClassName] = useState('Buổi học hôm nay');
  const [ttlMinutes, setTtlMinutes] = useState<number>(settings?.guestDefaultTtlMinutes ?? 10);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const [confirmDangerousApproveId, setConfirmDangerousApproveId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmRevokeId && !confirmRejectId && !confirmDangerousApproveId) return;
    const t = setTimeout(() => {
      setConfirmRevokeId(null);
      setConfirmRejectId(null);
      setConfirmDangerousApproveId(null);
    }, 6000);
    return () => clearTimeout(t);
  }, [confirmRevokeId, confirmRejectId, confirmDangerousApproveId]);

  const activeSessions = sessions.filter((s) => !s.revoked && s.expiresAt > now);

  const activeCreated =
    latestCreated &&
    !sessions.find((s) => s.id === latestCreated.session.id)?.revoked &&
    latestCreated.session.expiresAt > now
      ? latestCreated
      : null;

  const activeCreatedLeftMs = activeCreated ? Math.max(0, activeCreated.session.expiresAt - now) : 0;
  const activeCreatedUrgent = activeCreatedLeftMs > 0 && activeCreatedLeftMs <= 120_000;
  const activeCreatedPct = activeCreated
    ? Math.max(0, Math.min(100, Math.round((activeCreatedLeftMs / Math.max(1, activeCreated.session.ttlMs)) * 100)))
    : 0;

  async function runBusy(id: string, fn: () => Promise<void>) {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId((cur) => (cur === id ? null : cur));
    }
  }

  return (
    <section className={`glass rounded-[2rem] p-5 sm:p-6 ${className}`.trim()}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-slate-50">🎟️ QR cho khách gửi file</h2>
            <span
              className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${
                activeSessions.length > 0
                  ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100'
                  : 'border-white/15 bg-white/8 text-slate-300'
              }`}
            >
              {activeSessions.length > 0
                ? `🟢 Đang mở (${activeSessions.length})`
                : '⚪ Đang đóng'}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-300">
            Bạn bè quét QR để gửi ảnh hoặc tài liệu vào PC mà không cần cài app — hoàn toàn không xem được file trên máy bạn.
          </p>
        </div>
        <button type="button" onClick={onRefresh} className="btn-ghost !px-3 text-sm" aria-label="Làm mới QR khách">
          ↻ Làm mới
        </button>
      </div>

      <div className="mt-4 rounded-2xl border border-cyan-400/35 bg-cyan-500/[0.08] px-4 py-3.5">
        <p className="font-semibold text-cyan-50">Tường ảnh sự kiện</p>
        <p className="mt-1 text-sm text-slate-200">Sinh nhật, lớp học, đi chơi: cả nhóm quét một QR thả ảnh/video gốc vào PC, không cài app, không xem được file của nhau. Xem lại ở Hộp thư → Thêm → Tường sự kiện.</p>
        <button type="button" disabled={creating} onClick={() => { setLabel('Tường ảnh sự kiện'); setTtlMinutes(60); void onCreateSession({ label: 'Tường ảnh sự kiện', ttlMinutes: 60 }); }} className="btn-primary mt-3 min-h-[44px] !rounded-xl !px-4 text-sm">Mở Tường ảnh sự kiện 60 phút</button>
      </div>

      <div className="mt-4 rounded-2xl border border-emerald-400/35 bg-emerald-500/[0.08] px-4 py-3.5">
        <p className="font-semibold text-emerald-50">🎓 AirBridge VN — thu bài / ảnh lớp bằng QR</p>
        <p className="mt-1 text-sm text-slate-200">
          Giáo viên mở một QR cho cả lớp: học sinh quét bằng Camera, ghi tên học sinh/nhóm rồi gửi bài, ảnh lớp hoặc tài liệu nhóm. Không cài app, không xem được file của nhau; file chờ giáo viên duyệt nếu chế độ duyệt đang bật.
        </p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-[1fr_auto]">
          <input
            type="text"
            maxLength={36}
            aria-label="Tên lớp hoặc buổi học"
            className="field text-sm"
            placeholder="Tên lớp / buổi học (vd: Toán — bài về nhà)"
            value={schoolClassName}
            onChange={(e) => setSchoolClassName(e.target.value)}
          />
          <select
            aria-label="Mục đích buổi học"
            className="field !w-full text-sm sm:!w-auto"
            value={schoolPurpose}
            onChange={(e) => setSchoolPurpose(e.target.value as SchoolPurpose)}
          >
            {SCHOOL_PURPOSES.map((purpose) => (
              <option key={purpose.id} value={purpose.id} className="bg-slate-900">{purpose.label}</option>
            ))}
          </select>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={creating}
            onClick={() => {
              const schoolLabel = buildSchoolSessionLabel(schoolPurpose, schoolClassName);
              setLabel(schoolLabel);
              setTtlMinutes(60);
              void onCreateSession({ label: schoolLabel, ttlMinutes: 60 });
            }}
            className="btn-primary min-h-[44px] !rounded-xl !px-4 text-sm"
          >
            Mở QR lớp học 60 phút
          </button>
          <button
            type="button"
            onClick={() => onCopyUrl(schoolTeacherGuide(schoolPurpose, schoolClassName))}
            className="btn-soft min-h-[44px] !rounded-xl !px-4 text-sm"
          >
            Chép hướng dẫn giáo viên
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-300">Nhãn phiên: {buildSchoolSessionLabel(schoolPurpose, schoolClassName)} · QR khách dùng cùng Wi-Fi với PC.</p>
      </div>

      {/* Khu tạo QR khách gọn gàng: 1 nút chính nổi bật nhất */}
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <input
          type="text"
          maxLength={64}
          aria-label="Ghi chú cho mã QR khách"
          className="field text-sm"
          placeholder="Ghi chú (vd: Bạn gửi ảnh)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <select
          aria-label="Thời gian mở QR khách"
          className="field !w-full text-sm sm:!w-auto"
          value={ttlMinutes}
          onChange={(e) => setTtlMinutes(Number(e.target.value))}
        >
          <option value={5} className="bg-slate-900">Mở 5 phút</option>
          <option value={10} className="bg-slate-900">Mở 10 phút (mặc định)</option>
          <option value={15} className="bg-slate-900">Mở 15 phút</option>
          <option value={30} className="bg-slate-900">Mở 30 phút</option>
          <option value={60} className="bg-slate-900">Mở 60 phút</option>
        </select>
        <button
          type="button"
          disabled={creating}
          onClick={() => void onCreateSession({ label: label.trim() || 'Khách gửi file', ttlMinutes })}
          className="btn-primary min-h-[48px] text-sm"
        >
          {creating ? 'Đang tạo…' : '✨ Bật QR cho khách'}
        </button>
      </div>

      {settings && (
        <p className="mt-2.5 text-xs text-slate-300">
          {settings.guestAutoAccept
            ? 'File khách gửi sẽ vào thẳng Hộp thư (có thể đổi trong Cài đặt nâng cao).'
            : 'Mặc định an toàn: bạn duyệt file khách gửi trước khi đưa vào thư mục chính (đổi giới hạn trong Cài đặt nâng cao).'}
        </p>
      )}

      {/* QR đang mở với đồng hồ đếm ngược lớn dễ thấy + thu hồi xác nhận 2 bước */}
      {activeCreated && (
        <div className="mt-5 rounded-3xl border border-cyan-400/40 bg-cyan-500/[0.08] p-4 sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <img
              src={activeCreated.qrDataUrl}
              alt="Mã QR cho khách gửi file"
              className="mx-auto h-48 w-48 shrink-0 rounded-2xl bg-white p-2.5 shadow-xl sm:mx-0"
            />
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-base font-bold text-slate-50">{activeCreated.session.label}</span>
                <span
                  className={`rounded-2xl border px-3.5 py-1 font-mono text-lg font-extrabold ${
                    activeCreatedUrgent
                      ? 'border-amber-400/55 bg-amber-500/20 text-amber-100'
                      : 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                  }`}
                >
                  ⏱️ {formatLeft(activeCreated.session.expiresAt, now)}
                </span>
              </div>

              <div className="h-2 overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    activeCreatedUrgent ? 'bg-amber-400' : 'bg-blue-500'
                  }`}
                  style={{ width: `${activeCreatedPct}%` }}
                />
              </div>

              <p className="text-sm text-slate-200">
                Cho khách dùng Camera điện thoại quét mã QR này (cùng Wi-Fi nhà). Mã sẽ tự đóng khi hết giờ.
              </p>

              <p className="text-xs text-amber-200">
                🔑 Vì an toàn, mã QR này chỉ hiện một lần — nếu đóng đi bạn có thể tạo mã mới.
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onCopyUrl(activeCreated.guestUrl)}
                    className="btn-soft !rounded-xl text-sm"
                  >
                    📋 Sao chép đường link
                  </button>
                  <button
                    type="button"
                    onClick={onDismissCreated}
                    className="btn-ghost !rounded-xl text-sm"
                  >
                    Ẩn QR
                  </button>
                </div>

                {/* Nút thu hồi tách riêng + xác nhận 2 bước chống bấm nhầm */}
                <div>
                  {confirmRevokeId === activeCreated.session.id ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmRevokeId(null);
                          void onRevokeSession(activeCreated.session.id);
                        }}
                        className="btn-danger !rounded-xl text-sm"
                      >
                        Xác nhận tắt QR
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeId(null)}
                        className="btn-ghost !rounded-xl text-sm"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeId(activeCreated.session.id)}
                      className="btn-warn !rounded-xl text-sm"
                    >
                      🚫 Tắt / Thu hồi QR
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hàng chờ duyệt file từ khách */}
      <div className="mt-6 border-t border-white/10 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-100">
            🛡️ Chờ bạn duyệt ({pending.length})
          </h3>
          {pending.length > 0 && (
            <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-0.5 text-xs font-medium text-amber-100">
              Chưa đưa vào thư mục chính
            </span>
          )}
        </div>

        {pending.length === 0 ? (
          <p className="mt-2.5 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-sm text-slate-300">
            Chưa có file nào từ khách. Khi khách quét mã QR và gửi sang, file sẽ nằm chờ bạn duyệt ở đây.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {pending.map((item) => {
              const isBusy = busyId === item.id;
              const askingReject = confirmRejectId === item.id;
              const askingDangerousApprove = confirmDangerousApproveId === item.id;

              return (
                <li
                  key={item.id}
                  className={`rounded-2xl border px-4 py-3.5 ${
                    item.dangerous
                      ? 'border-amber-400/50 bg-amber-500/10'
                      : 'border-white/14 bg-white/[0.05]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-slate-50">
                      {item.dangerous ? '⚠️ ' : item.kind === 'file' ? '📄 ' : '📝 '}
                      {item.title}
                    </p>
                    {item.text && item.text !== item.title && (
                      <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-sm text-slate-200">
                        {item.text}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-slate-300">
                      Từ: {item.senderName ? `${item.senderName} · ` : ''}{item.sessionLabel}
                      {item.size !== undefined ? ` · ${formatBytes(item.size)}` : ''}
                      {item.categoryLabel ? ` · ${item.categoryLabel}` : ''}
                      {' · '}
                      {formatTime(item.at)}
                    </p>
                    {item.checksumStatus === 'verified' && (
                      <span className="mt-1.5 inline-block rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-xs text-emerald-100">
                        ✅ Đã kiểm tra file nguyên vẹn
                      </span>
                    )}
                    {item.dangerous && (
                      <p className="mt-2 text-xs leading-relaxed text-amber-100">
                        ⚠️ Đây là file chương trình/chạy lệnh — chỉ duyệt nhận nếu bạn tin người gửi (AirBridge VN không bao giờ tự mở).
                      </p>
                    )}
                  </div>

                  {/* Tách rõ nút Duyệt (trái) và nút Từ chối & xóa (phải, xác nhận 2 bước) */}
                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div>
                      {item.dangerous && askingDangerousApprove ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmDangerousApproveId(null);
                              void runBusy(item.id, () => onApprovePending(item.id));
                            }}
                            className="btn-warn !rounded-xl text-sm"
                          >
                            Xác nhận vẫn nhận
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDangerousApproveId(null)}
                            className="btn-ghost !rounded-xl text-sm"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (item.dangerous) {
                              setConfirmRejectId(null);
                              setConfirmDangerousApproveId(item.id);
                            } else {
                              void runBusy(item.id, () => onApprovePending(item.id));
                            }
                          }}
                          className="btn-primary !rounded-xl text-sm"
                        >
                          ✅ Duyệt vào Hộp thư
                        </button>
                      )}
                    </div>

                    <div>
                      {askingReject ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmRejectId(null);
                              void runBusy(item.id, () => onRejectPending(item.id));
                            }}
                            className="btn-danger !rounded-xl text-sm"
                          >
                            Xác nhận xóa
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRejectId(null)}
                            className="btn-ghost !rounded-xl text-sm"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmDangerousApproveId(null);
                            setConfirmRejectId(item.id);
                          }}
                          className="btn-ghost !rounded-xl text-sm text-rose-200 hover:!bg-rose-500/15"
                        >
                          🗑️ Từ chối &amp; xóa
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Các phiên QR khách gần đây */}
      {sessions.length > 0 && (
        <div className="mt-6 border-t border-white/10 pt-5">
          <h3 className="text-sm font-semibold text-slate-200">
            Mã QR khách đã tạo ({sessions.length})
          </h3>
          <ul className="mt-2.5 max-h-60 space-y-2 overflow-y-auto pr-1">
            {sessions.slice(0, 12).map((s) => {
              const isExpired = s.expiresAt <= now;
              const isActive = !s.revoked && !isExpired;
              const askingRevoke = confirmRevokeId === s.id;
              return (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-100">{s.label}</span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          isActive
                            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                            : s.revoked
                              ? 'border-rose-400/35 bg-rose-500/15 text-rose-200'
                              : 'border-white/15 bg-white/5 text-slate-300'
                        }`}
                      >
                        {isActive
                          ? `🟢 Còn ${formatLeft(s.expiresAt, now)}`
                          : s.revoked
                            ? 'Đã tắt'
                            : 'Hết giờ'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-300">
                      {s.filesCount}/{s.limits.maxFiles} file · {formatBytes(s.totalBytes)}/{formatBytes(s.limits.maxTotalBytes)}
                    </p>
                  </div>
                  {isActive && (
                    askingRevoke ? (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRevokeId(null);
                            void onRevokeSession(s.id);
                          }}
                          className="btn-danger !rounded-xl !px-3 text-xs"
                        >
                          Xác nhận tắt
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(null)}
                          className="btn-ghost !rounded-xl !px-3 text-xs"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeId(s.id)}
                        className="btn-warn !rounded-xl !px-3.5 text-xs"
                      >
                        Thu hồi
                      </button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
