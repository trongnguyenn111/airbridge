import { formatBytes, formatTime } from '../api';
import { MAX_TRANSFER_HISTORY, type TransferHistoryEntry } from '../history';

interface TransferHistorySectionProps {
  entries: TransferHistoryEntry[];
  onClear: () => void;
  /** Mô tả ngắn gọn tuỳ trang (PWA hoặc desktop). */
  subtitle?: string;
  className?: string;
}

export default function TransferHistorySection({
  entries,
  onClear,
  subtitle,
  className = '',
}: TransferHistorySectionProps) {
  return (
    <section className={`glass rounded-[2rem] p-5 sm:p-6 ${className}`.trim()}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold sm:text-xl">
            🕒 Lịch sử gần đây{' '}
            <span className="text-sm font-normal text-slate-400">
              ({entries.length}/{MAX_TRANSFER_HISTORY})
            </span>
          </h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
        </div>
        {entries.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-200 transition hover:bg-red-500/20 active:scale-95"
          >
            Xóa lịch sử
          </button>
        )}
      </div>

      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">
          Chưa có lịch sử truyền nào. Lịch sử chỉ lưu tên file, hướng gửi/nhận, kích thước, thời gian và trạng thái trên trình duyệt này (tối đa {MAX_TRANSFER_HISTORY} mục, không lưu nội dung file/clipboard).
        </p>
      ) : (
        <>
          <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
            {entries.map((item) => {
              const dirBadge =
                item.direction === 'upload'
                  ? { label: '⬆️ Gửi', cls: 'border-sky-400/30 bg-sky-500/15 text-sky-200' }
                  : { label: '⬇️ Nhận', cls: 'border-fuchsia-400/30 bg-fuchsia-500/15 text-fuchsia-200' };
              const statusBadge =
                item.status === 'done'
                  ? { label: '✅ Xong', cls: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200' }
                  : item.status === 'cancelled'
                    ? { label: '🚫 Hủy', cls: 'border-amber-400/30 bg-amber-500/15 text-amber-200' }
                    : { label: '❌ Lỗi', cls: 'border-red-400/30 bg-red-500/15 text-red-200' };

              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/5 px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${dirBadge.cls}`}>
                        {dirBadge.label}
                      </span>
                      <span className="truncate text-sm font-medium text-slate-100">{item.fileName}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {formatBytes(item.size)} · {formatTime(item.at)}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusBadge.cls}`}>
                    {statusBadge.label}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[11px] text-slate-500">
            Lưu cục bộ trên trình duyệt (tối đa {MAX_TRANSFER_HISTORY} mục). Không lưu nội dung file hay clipboard.
          </p>
        </>
      )}
    </section>
  );
}
