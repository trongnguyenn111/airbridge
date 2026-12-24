import { useEffect, useRef, useState } from 'react';
import { useI18n } from './I18nProvider';
import { formatBytes, formatTime } from '../api';
import {
  buildReceiptJson,
  buildReceiptText,
  MAX_TRANSFER_HISTORY,
  shortSha256,
  summarizeTransferHistory,
  verifyReceiptJson,
  type ReceiptVerifyResult,
  type TransferHistoryEntry,
} from '../history';

interface TransferHistorySectionProps {
  entries: TransferHistoryEntry[];
  onClear: () => void;
  /** Gửi lại 1 chạm (chỉ khi File còn trong phiên mở trang — xem resendableIds). */
  onResend?: (entry: TransferHistoryEntry) => void;
  /** ID các mục còn File trong bộ nhớ phiên này nên gửi lại được ngay. */
  resendableIds?: ReadonlySet<string>;
  /** Mô tả ngắn gọn tuỳ trang (PWA hoặc desktop). */
  subtitle?: string;
  /** Gấp gọn mặc định để màn hình chính thoáng hơn. */
  collapsible?: boolean;
  className?: string;
}

export default function TransferHistorySection({
  entries,
  onClear,
  onResend,
  resendableIds,
  subtitle,
  collapsible = false,
  className = '',
}: TransferHistorySectionProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(!collapsible);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedShaId, setCopiedShaId] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<ReceiptVerifyResult | null>(null);
  const verifyInputRef = useRef<HTMLInputElement>(null);
  const summary = summarizeTransferHistory(entries);

  async function handleVerifyReceipt(file: File) {
    // Biên nhận tối đa 100 mục metadata — file lớn bất thường thì từ chối đọc.
    if (file.size > 1024 * 1024) {
      setVerifyResult({ ok: false, reason: 'invalid-schema' });
      return;
    }
    setVerifyResult(verifyReceiptJson(await file.text()));
  }

  function exportReceipt(kind: 'txt' | 'json') {
    const content = kind === 'txt' ? buildReceiptText(entries) : buildReceiptJson(entries);
    // .txt thêm BOM UTF-8 để Notepad/Excel Windows đọc đúng tiếng Việt.
    const blob = new Blob([kind === 'txt' ? '\uFEFF' + content : content], {
      type: kind === 'txt' ? 'text/plain;charset=utf-8' : 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `airbridge-bien-nhan.${kind}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copySha(item: TransferHistoryEntry) {
    if (!item.sha256) return;
    try {
      await navigator.clipboard.writeText(item.sha256);
      setCopiedShaId(item.id);
      setTimeout(() => setCopiedShaId((v) => (v === item.id ? null : v)), 2000);
    } catch {
      /* clipboard bị chặn — SHA rút gọn vẫn hiện để đối chiếu */
    }
  }

  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 5000);
    return () => clearTimeout(t);
  }, [confirmClear]);

  const body = (
    <>
      {entries.length === 0 ? (
        <p className="mt-3 text-sm leading-relaxed text-slate-300">
          Chưa có file nào trong lịch sử. Sau khi bạn gửi hoặc tải file, danh sách sẽ hiện ở đây.
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-200">
            <span className="rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-1">
              {summary.done}/{summary.total} xong · {summary.verified} nguyên vẹn SHA-256
            </span>
            <span className="rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-1">
              Đã truyền xong {formatBytes(summary.totalBytes)} (gửi {formatBytes(summary.uploadedBytes)} · nhận{' '}
              {formatBytes(summary.downloadedBytes)})
              {summary.cancelled > 0 ? ` · ${summary.cancelled} hủy` : ''}
              {summary.errors > 0 ? ` · ${summary.errors} lỗi` : ''}
            </span>
            <button type="button" onClick={() => exportReceipt('txt')} className="btn-soft !min-h-[44px] !rounded-xl !px-3 text-xs">
              Xuất biên nhận .txt
            </button>
            <button type="button" onClick={() => exportReceipt('json')} className="btn-soft !min-h-[44px] !rounded-xl !px-3 text-xs">
              .json
            </button>
            <button
              type="button"
              onClick={() => verifyInputRef.current?.click()}
              className="btn-soft !min-h-[44px] !rounded-xl !px-3 text-xs"
            >
              Kiểm tra biên nhận .json
            </button>
            <input
              ref={verifyInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              aria-label="Chọn file biên nhận JSON để kiểm tra vân tay"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleVerifyReceipt(file);
              }}
            />
          </div>
          {verifyResult && (
            <p
              role={verifyResult.ok ? 'status' : 'alert'}
              className={`mt-2 rounded-xl border px-3 py-2 text-xs ${
                verifyResult.ok
                  ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-100'
                  : 'border-rose-400/35 bg-rose-500/10 text-rose-100'
              }`}
            >
              {verifyResult.ok
                ? `✓ Biên nhận nguyên vẹn từ lúc xuất: ${verifyResult.entryCount} mục, vân tay ${shortSha256(verifyResult.fingerprint)} khớp. Vân tay chống sửa lén, không phải chữ ký số.`
                : verifyResult.reason === 'fingerprint-mismatch'
                  ? '⚠️ Vân tay không khớp — biên nhận đã bị sửa sau khi xuất hoặc file hỏng.'
                  : verifyResult.reason === 'missing-fingerprint'
                    ? '⚠️ Biên nhận này không có vân tay (bản xuất cũ) nên không kiểm chứng được.'
                    : '⚠️ File không phải biên nhận AirBridge hợp lệ.'}
            </p>
          )}
          <p className="mt-1.5 text-xs text-slate-400">
            Biên nhận xuất ra gồm tên file, thời gian, thiết bị, SHA-256 và vân tay chống sửa lén —
            không kèm đường dẫn trên PC, không kèm nội dung file. Chỉ gửi cho người bạn tin cậy.
          </p>
          <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
            {entries.map((item) => {
              const dirBadge =
                item.direction === 'upload'
                  ? { label: '⬆️ Gửi', cls: 'border-sky-400/35 bg-sky-500/15 text-sky-100' }
                  : { label: '⬇️ Nhận', cls: 'border-amber-500/35 bg-amber-500/15 text-amber-100' };
              const statusBadge =
                item.checksumStatus === 'mismatch'
                  ? { label: '⚠️ File bị lỗi', cls: 'border-amber-400/45 bg-amber-500/20 text-amber-100' }
                  : item.status === 'done' && item.direction === 'upload' && item.savedOnPc
                    ? { label: '✅ Đã lưu trên PC', cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-100' }
                    : item.status === 'done' && item.direction === 'upload'
                      ? { label: 'Đã gửi (chưa xác nhận lưu)', cls: 'border-amber-400/35 bg-amber-500/15 text-amber-100' }
                      : item.status === 'done'
                        ? { label: '✅ Xong', cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-100' }
                        : item.status === 'cancelled'
                          ? { label: 'Đã hủy', cls: 'border-amber-400/35 bg-amber-500/15 text-amber-100' }
                          : { label: 'Lỗi', cls: 'border-rose-400/35 bg-rose-500/15 text-rose-100' };
              const integrityBadge =
                item.checksumStatus === 'verified'
                  ? { label: '✓ Nguyên vẹn', cls: 'border-cyan-400/35 bg-cyan-500/15 text-cyan-100' }
                  : item.checksumStatus === 'verifying'
                    ? { label: 'Đang kiểm tra', cls: 'border-sky-400/35 bg-sky-500/15 text-sky-100' }
                    : null;

              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${dirBadge.cls}`}>
                        {dirBadge.label}
                      </span>
                      <span className="truncate text-sm font-medium text-slate-100">{item.fileName}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-300">
                      {formatBytes(item.size)} · {formatTime(item.at)}
                      {item.deviceName ? ` · ${item.deviceName}` : ''}
                      {item.savedOnPc && item.savedPath ? ` · ${item.savedPath}` : ''}
                    </p>
                    {item.sha256 && (
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                        <span className="font-mono">SHA-256 {shortSha256(item.sha256)}</span>
                        <button
                          type="button"
                          onClick={() => void copySha(item)}
                          className="min-h-[44px] rounded-lg border border-white/15 px-2 text-xs text-slate-200"
                          aria-label={`Sao chép SHA-256 của ${item.fileName}`}
                        >
                          {copiedShaId === item.id ? 'Đã chép ✓' : 'Chép SHA'}
                        </button>
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    {onResend && item.direction === 'upload' && resendableIds?.has(item.id) && (
                      <button
                        type="button"
                        onClick={() => onResend(item)}
                        className="btn-soft !min-h-[44px] !rounded-xl !px-3 text-xs"
                        aria-label={`Gửi lại ${item.fileName}`}
                      >
                        ↻ Gửi lại
                      </button>
                    )}
                    {integrityBadge && (
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${integrityBadge.cls}`}>
                        {integrityBadge.label}
                      </span>
                    )}
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusBadge.cls}`}>
                      {statusBadge.label}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-slate-400">
            Chỉ lưu tên file, thời gian, thiết bị, SHA-256 và trạng thái đã lưu trên PC (tối đa{' '}
            {MAX_TRANSFER_HISTORY} mục) — không lưu nội dung file. Nút Gửi lại chỉ hiện khi file còn
            trong phiên mở trang này; tải lại trang thì chọn lại file để gửi.
          </p>
        </>
      )}
    </>
  );

  return (
    <section className={`glass rounded-[2rem] p-4 sm:p-5 ${className}`.trim()}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 text-left"
          >
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-100 sm:text-lg">
                {t('section.history')}{' '}
                <span className="text-sm font-normal text-slate-300">({entries.length})</span>
              </h2>
              {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
            </div>
            <span className="shrink-0 rounded-xl border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-medium text-slate-200">
              {open ? '▲ Thu gọn' : '▼ Xem'}
            </span>
          </button>
        ) : (
          <div>
            <h2 className="text-lg font-bold sm:text-xl">
              {t('section.history')}{' '}
              <span className="text-sm font-normal text-slate-300">
                ({entries.length}/{MAX_TRANSFER_HISTORY})
              </span>
            </h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
          </div>
        )}

        {open && entries.length > 0 && (
          <div className="flex items-center gap-2">
            {confirmClear ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    onClear();
                  }}
                  className="btn-danger !min-h-[44px] !rounded-xl !px-3 text-xs"
                >
                  Xác nhận xóa
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="btn-ghost !min-h-[44px] !px-3 text-xs"
                >
                  Hủy
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="btn-ghost !min-h-[44px] !px-3 text-xs text-slate-300"
              >
                Xóa lịch sử
              </button>
            )}
          </div>
        )}
      </div>

      {open && body}
    </section>
  );
}
