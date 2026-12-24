import { useRef, useState } from 'react';
import { useI18n } from './I18nProvider';
import { api, speedTestDownload, speedTestUpload, toVietnameseError, type ConnectionDiagnostics, type DiagnosticStatus } from '../api';
import { formatMbps, mbpsFromBytes, SPEED_TEST_BYTES } from '../speed-test';
import {
  buildDiagnosticReport,
  DIAGNOSTIC_STATUS_ICONS,
  DIAGNOSTIC_STATUS_LABELS,
} from '../diagnostics';

const STATUS_STYLES: Record<DiagnosticStatus, string> = {
  ok: 'border-emerald-400/35 bg-emerald-500/[0.08]',
  warn: 'border-amber-400/40 bg-amber-500/[0.10]',
  error: 'border-rose-400/40 bg-rose-500/[0.10]',
  off: 'border-white/12 bg-white/[0.04]',
  unknown: 'border-sky-400/35 bg-sky-500/[0.08]',
};

/**
 * Mục trợ giúp chẩn đoán kết nối (r10) dùng chung desktop + điện thoại:
 * bấm chạy mới gọi /api/diagnostics (không tự chạy nền), hiện từng mục
 * đạt/cảnh báo/lỗi/tắt/chưa kiểm chứng kèm gợi ý sửa, và sao chép báo cáo
 * đã che IP/tên máy/mã bí mật để gửi nhờ hỗ trợ.
 */
export default function DiagnosticsSection({
  onCopyText,
}: {
  onCopyText: (text: string) => void;
}) {
  const { t } = useI18n();
  const [diag, setDiag] = useState<ConnectionDiagnostics | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [speedPhase, setSpeedPhase] = useState<'idle' | 'down' | 'up'>('idle');
  const [speedPct, setSpeedPct] = useState(0);
  const [speedResult, setSpeedResult] = useState<{ down: number; up: number } | null>(null);
  const [speedError, setSpeedError] = useState('');
  const speedAbortRef = useRef<AbortController | null>(null);

  async function runSpeedTest() {
    const controller = new AbortController();
    speedAbortRef.current = controller;
    setSpeedError('');
    setSpeedResult(null);
    try {
      setSpeedPhase('down');
      setSpeedPct(0);
      const downStart = performance.now();
      const downBytes = await speedTestDownload(SPEED_TEST_BYTES, controller.signal, (received) =>
        setSpeedPct(Math.min(100, Math.round((received / SPEED_TEST_BYTES) * 100))),
      );
      const downMs = performance.now() - downStart;
      setSpeedPhase('up');
      const upStart = performance.now();
      const upBytes = await speedTestUpload(SPEED_TEST_BYTES, controller.signal);
      const upMs = performance.now() - upStart;
      setSpeedResult({
        down: mbpsFromBytes(downBytes, downMs),
        up: mbpsFromBytes(upBytes, upMs),
      });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        setSpeedError(t('speed.error'));
      }
    } finally {
      setSpeedPhase('idle');
      speedAbortRef.current = null;
    }
  }

  async function run() {
    setBusy(true);
    setError('');
    try {
      setDiag(await api.diagnostics());
    } catch (e) {
      setError(toVietnameseError(e, 'Không chạy được chẩn đoán — kiểm tra kết nối tới PC rồi thử lại'));
    } finally {
      setBusy(false);
    }
  }

  const s = diag?.summary;
  return (
    <div className="rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
      <span className="block text-sm font-semibold text-slate-100">{t('section.diagnostics')}</span>
      <span className="mt-0.5 block text-xs text-slate-300">
        Kiểm tra IP mạng nhà, địa chỉ .local (mDNS), HTTPS và gửi từ xa qua relay ngay trên máy
        tính này. Mục nào chưa thử thật sẽ ghi rõ “chưa kiểm chứng” chứ không báo đạt giả. Báo cáo
        sao chép đã che IP, tên máy và mọi mã bí mật.
      </span>
      <div className="mt-3 flex flex-wrap gap-2.5">
        <button type="button" className="btn-primary min-h-[44px] text-sm" disabled={busy}
          onClick={() => void run()}>
          {busy ? 'Đang kiểm tra…' : diag ? '↻ Kiểm tra lại' : '🩺 Chạy chẩn đoán'}
        </button>
        <button type="button" className="btn-soft min-h-[44px] text-sm" disabled={!diag || busy}
          onClick={() => diag && onCopyText(buildDiagnosticReport(diag))}>
          📋 Sao chép báo cáo
        </button>
      </div>
      <div className="mt-4 rounded-2xl border border-white/12 bg-white/[0.03] px-4 py-3">
        <span className="block text-sm font-semibold text-slate-100">{t('speed.title')}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-slate-300">{t('speed.hint')}</span>
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          {speedPhase === 'idle' ? (
            <button type="button" className="btn-primary min-h-[44px] text-sm" onClick={() => void runSpeedTest()}>
              {t('speed.run')}
            </button>
          ) : (
            <button type="button" className="btn-danger min-h-[44px] text-sm" onClick={() => speedAbortRef.current?.abort()}>
              {t('speed.cancel')}
            </button>
          )}
          {speedPhase === 'down' && (
            <span role="status" className="text-sm text-slate-200">{t('speed.downloading', { pct: String(speedPct) })}</span>
          )}
          {speedPhase === 'up' && (
            <span role="status" className="text-sm text-slate-200">{t('speed.uploading')}</span>
          )}
          {speedResult && speedPhase === 'idle' && (
            <span role="status" className="text-sm font-semibold text-slate-50">
              {t('speed.result', { down: formatMbps(speedResult.down), up: formatMbps(speedResult.up) })}
            </span>
          )}
        </div>
        {speedError && (
          <p role="alert" className="mt-2 text-sm text-amber-100">{speedError}</p>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 text-sm text-amber-100">
          {error}
        </p>
      )}
      {diag && s && (
        <div className="mt-3 space-y-2.5">
          <p className="text-xs text-slate-300">
            Lúc {new Date(diag.checkedAt).toLocaleString('vi-VN')}: {s.ok} đạt, {s.warn} cảnh báo,{' '}
            {s.error} lỗi, {s.off} đang tắt, {s.unknown} chưa kiểm chứng.
          </p>
          {diag.checks.map((check) => (
            <div key={check.id} className={`rounded-2xl border px-4 py-3 ${STATUS_STYLES[check.status]}`}>
              <p className="text-sm font-semibold text-slate-100">
                {DIAGNOSTIC_STATUS_ICONS[check.status]} {check.title}
                <span className="ml-2 text-xs font-medium text-slate-300">
                  {DIAGNOSTIC_STATUS_LABELS[check.status]}
                </span>
              </p>
              <p className="mt-1 break-words text-xs leading-relaxed text-slate-200">{check.detail}</p>
              {check.hint && (
                <p className="mt-1 break-words text-xs leading-relaxed text-slate-300">
                  💡 {check.hint}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
