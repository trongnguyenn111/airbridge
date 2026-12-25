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
  schoolPurposeLabel,
  schoolTeacherGuide,
  type SchoolPurpose,
} from '../school-session';
import type { MessageKey } from '../i18n';
import { useI18n } from './I18nProvider';

const CATEGORY_LABEL_KEYS: Record<NonNullable<GuestPendingItem['category']>, MessageKey> = {
  images: 'guestAccess.categoryImages',
  videos: 'guestAccess.categoryVideos',
  documents: 'guestAccess.categoryDocuments',
  audio: 'guestAccess.categoryAudio',
  archives: 'guestAccess.categoryArchives',
  other: 'guestAccess.categoryOther',
};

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
  const { t, locale } = useI18n();
  // null = chưa sửa tay: hiện mặc định theo locale hiện tại (đổi ngôn ngữ là
  // mặc định đổi theo); người dùng đã gõ thì giữ nguyên chữ của họ.
  const [labelInput, setLabelInput] = useState<string | null>(null);
  const label = labelInput ?? t('guestAccess.defaultLabel');
  const [schoolPurpose, setSchoolPurpose] = useState<SchoolPurpose>('assignment');
  const [schoolClassNameInput, setSchoolClassNameInput] = useState<string | null>(null);
  const schoolClassName = schoolClassNameInput ?? t('guestAccess.defaultClassName');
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
            <h2 className="text-xl font-bold text-slate-50">{t('guestAccess.title')}</h2>
            <span
              className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${
                activeSessions.length > 0
                  ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100'
                  : 'border-white/15 bg-white/8 text-slate-300'
              }`}
            >
              {activeSessions.length > 0
                ? t('guestAccess.openCount', { count: activeSessions.length })
                : t('guestAccess.closed')}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-300">
            {t('guestAccess.intro')}
          </p>
        </div>
        <button type="button" onClick={onRefresh} className="btn-ghost !px-3 text-sm" aria-label={t('guestAccess.refreshLabel')}>
          {t('guestAccess.refresh')}
        </button>
      </div>

      <div className="mt-4 rounded-2xl border border-cyan-400/35 bg-cyan-500/[0.08] px-4 py-3.5">
        <p className="font-semibold text-cyan-50">{t('guestAccess.eventWallTitle')}</p>
        <p className="mt-1 text-sm text-slate-200">{t('guestAccess.eventWallBody')}</p>
        <button type="button" disabled={creating} onClick={() => { const wallLabel = t('guestAccess.eventWallTitle'); setLabelInput(wallLabel); setTtlMinutes(60); void onCreateSession({ label: wallLabel, ttlMinutes: 60 }); }} className="btn-primary mt-3 min-h-[44px] !rounded-xl !px-4 text-sm">{t('guestAccess.eventWallOpen')}</button>
      </div>

      <div className="mt-4 rounded-2xl border border-emerald-400/35 bg-emerald-500/[0.08] px-4 py-3.5">
        <p className="font-semibold text-emerald-50">{t('guestAccess.schoolTitle')}</p>
        <p className="mt-1 text-sm text-slate-200">
          {t('guestAccess.schoolBody')}
        </p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-[1fr_auto]">
          <input
            type="text"
            maxLength={36}
            aria-label={t('guestAccess.classNameLabel')}
            className="field text-sm"
            placeholder={t('guestAccess.classNamePlaceholder')}
            value={schoolClassName}
            onChange={(e) => setSchoolClassNameInput(e.target.value)}
          />
          <select
            aria-label={t('guestAccess.purposeLabel')}
            className="field !w-full text-sm sm:!w-auto"
            value={schoolPurpose}
            onChange={(e) => setSchoolPurpose(e.target.value as SchoolPurpose)}
          >
            {SCHOOL_PURPOSES.map((purpose) => (
              <option key={purpose.id} value={purpose.id} className="bg-slate-900">{schoolPurposeLabel(purpose.id, locale)}</option>
            ))}
          </select>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={creating}
            onClick={() => {
              const schoolLabel = buildSchoolSessionLabel(schoolPurpose, schoolClassName, locale);
              setLabelInput(schoolLabel);
              setTtlMinutes(60);
              void onCreateSession({ label: schoolLabel, ttlMinutes: 60 });
            }}
            className="btn-primary min-h-[44px] !rounded-xl !px-4 text-sm"
          >
            {t('guestAccess.schoolOpen')}
          </button>
          <button
            type="button"
            onClick={() => onCopyUrl(schoolTeacherGuide(schoolPurpose, schoolClassName, locale))}
            className="btn-soft min-h-[44px] !rounded-xl !px-4 text-sm"
          >
            {t('guestAccess.copyTeacherGuide')}
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-300">{t('guestAccess.sessionLabelLine', { label: buildSchoolSessionLabel(schoolPurpose, schoolClassName, locale) })}</p>
      </div>

      {/* Khu tạo QR khách gọn gàng: 1 nút chính nổi bật nhất */}
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <input
          type="text"
          maxLength={64}
          aria-label={t('guestAccess.noteLabel')}
          className="field text-sm"
          placeholder={t('guestAccess.notePlaceholder')}
          value={label}
          onChange={(e) => setLabelInput(e.target.value)}
        />
        <select
          aria-label={t('guestAccess.ttlLabel')}
          className="field !w-full text-sm sm:!w-auto"
          value={ttlMinutes}
          onChange={(e) => setTtlMinutes(Number(e.target.value))}
        >
          <option value={5} className="bg-slate-900">{t('guestAccess.ttlMinutes', { minutes: 5 })}</option>
          <option value={10} className="bg-slate-900">{t('guestAccess.ttlDefault', { minutes: 10 })}</option>
          <option value={15} className="bg-slate-900">{t('guestAccess.ttlMinutes', { minutes: 15 })}</option>
          <option value={30} className="bg-slate-900">{t('guestAccess.ttlMinutes', { minutes: 30 })}</option>
          <option value={60} className="bg-slate-900">{t('guestAccess.ttlMinutes', { minutes: 60 })}</option>
        </select>
        <button
          type="button"
          disabled={creating}
          onClick={() => void onCreateSession({ label: label.trim() || t('guestAccess.defaultLabel'), ttlMinutes })}
          className="btn-primary min-h-[48px] text-sm"
        >
          {creating ? t('pair.creatingShort') : t('guestAccess.enableQr')}
        </button>
      </div>

      {settings && (
        <p className="mt-2.5 text-xs text-slate-300">
          {settings.guestAutoAccept
            ? t('guestAccess.autoAcceptHint')
            : t('guestAccess.approvalHint')}
        </p>
      )}

      {/* QR đang mở với đồng hồ đếm ngược lớn dễ thấy + thu hồi xác nhận 2 bước */}
      {activeCreated && (
        <div className="mt-5 rounded-3xl border border-cyan-400/40 bg-cyan-500/[0.08] p-4 sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <img
              src={activeCreated.qrDataUrl}
              alt={t('guestAccess.qrAlt')}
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
                {t('guestAccess.scanHint')}
              </p>

              <p className="text-xs text-amber-200">
                {t('guestAccess.qrOnceHint')}
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onCopyUrl(activeCreated.guestUrl)}
                    className="btn-soft !rounded-xl text-sm"
                  >
                    {t('guestAccess.copyLink')}
                  </button>
                  <button
                    type="button"
                    onClick={onDismissCreated}
                    className="btn-ghost !rounded-xl text-sm"
                  >
                    {t('guestAccess.hideQr')}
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
                        {t('guestAccess.confirmTurnOffQr')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeId(null)}
                        className="btn-ghost !rounded-xl text-sm"
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeId(activeCreated.session.id)}
                      className="btn-warn !rounded-xl text-sm"
                    >
                      {t('guestAccess.turnOffQr')}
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
            {t('guestAccess.pendingTitle', { count: pending.length })}
          </h3>
          {pending.length > 0 && (
            <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-0.5 text-xs font-medium text-amber-100">
              {t('guestAccess.pendingNotInMain')}
            </span>
          )}
        </div>

        {pending.length === 0 ? (
          <p className="mt-2.5 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-sm text-slate-300">
            {t('guestAccess.pendingEmpty')}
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
                      {t('guestAccess.from', {
                        detail: `${item.senderName ? `${item.senderName} · ` : ''}${item.sessionLabel}`,
                      })}
                      {item.size !== undefined ? ` · ${formatBytes(item.size)}` : ''}
                      {item.category
                        ? ` · ${t(CATEGORY_LABEL_KEYS[item.category])}`
                        : item.categoryLabel
                          ? ` · ${item.categoryLabel}`
                          : ''}
                      {' · '}
                      {formatTime(item.at)}
                    </p>
                    {item.checksumStatus === 'verified' && (
                      <span className="mt-1.5 inline-block rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-xs text-emerald-100">
                        {t('guest.verified')}
                      </span>
                    )}
                    {item.dangerous && (
                      <p className="mt-2 text-xs leading-relaxed text-amber-100">
                        {t('guestAccess.dangerousWarn')}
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
                            {t('guestAccess.confirmAcceptAnyway')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDangerousApproveId(null)}
                            className="btn-ghost !rounded-xl text-sm"
                          >
                            {t('common.cancel')}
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
                          {t('guestAccess.approve')}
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
                            {t('guestAccess.confirmDelete')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRejectId(null)}
                            className="btn-ghost !rounded-xl text-sm"
                          >
                            {t('common.cancel')}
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
                          {t('guestAccess.rejectDelete')}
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
            {t('guestAccess.sessionsTitle', { count: sessions.length })}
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
                          ? t('guestAccess.sessionLeft', { time: formatLeft(s.expiresAt, now) })
                          : s.revoked
                            ? t('guestAccess.sessionOff')
                            : t('guestAccess.sessionExpired')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-300">
                      {t('guestAccess.sessionUsage', {
                        files: s.filesCount,
                        maxFiles: s.limits.maxFiles,
                        used: formatBytes(s.totalBytes),
                        maxTotal: formatBytes(s.limits.maxTotalBytes),
                      })}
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
                          {t('guestAccess.confirmTurnOff')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(null)}
                          className="btn-ghost !rounded-xl !px-3 text-xs"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeId(s.id)}
                        className="btn-warn !rounded-xl !px-3.5 text-xs"
                      >
                        {t('guestAccess.revoke')}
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
