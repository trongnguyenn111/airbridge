import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useI18n } from './I18nProvider';
import {
  formatBytes,
  sendFileFromDesktop,
  toVietnameseError,
  type Device,
} from '../api';
import { useToast } from './Toasts';
import { runParallelQueue } from '../upload-queue';
import { useWakeLock } from './useWakeLock';

interface DesktopSendSectionProps {
  devices: Device[];
  compact?: boolean;
  onSent?: (fileName: string, size: number, receipt?: { sha256?: string; deviceName?: string }) => void;
  className?: string;
  /** File thả ở bất kỳ đâu trong cửa sổ desktop (DesktopApp gom rồi chuyển vào đây). */
  droppedFiles?: { files: File[]; nonce: number } | null;
  onDroppedConsumed?: () => void;
  /** Tăng số này để mở hộp chọn file (phím tắt Ctrl/Cmd+O). */
  openPickerNonce?: number;
  onOpenPickerConsumed?: () => void;
}

interface OutboundJob {
  id: number;
  name: string;
  size: number;
  pct: number;
  state: 'sending' | 'done' | 'error';
  note?: string;
}

export default function DesktopSendSection({
  devices,
  compact = false,
  onSent,
  className = '',
  droppedFiles = null,
  onDroppedConsumed,
  openPickerNonce = 0,
  onOpenPickerConsumed,
}: DesktopSendSectionProps) {
  const { t } = useI18n();
  const toast = useToast();
  // v1.5: chọn nhiều thiết bị cùng lúc. null = tất cả; Set rỗng không cho gửi.
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<ReadonlySet<string> | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [jobs, setJobs] = useState<OutboundJob[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);

  useWakeLock(jobs.some((j) => j.state === 'sending'));
  const deviceIdOf = (d: Device) => d.id ?? d.deviceId ?? '';
  const effectiveTargetIds: string[] | undefined =
    selectedDeviceIds === null
      ? undefined
      : devices.map(deviceIdOf).filter((id) => id && selectedDeviceIds.has(id));
  const effectiveTargetLabel =
    selectedDeviceIds === null
      ? devices.length === 1
        ? (devices[0]?.deviceName ?? devices[0]?.name ?? 'iPhone')
        : `Tất cả ${devices.length} thiết bị đã ghép`
      : devices
          .filter((d) => selectedDeviceIds.has(deviceIdOf(d)))
          .map((d) => d.deviceName ?? d.name ?? 'iPhone')
          .join(', ') || 'Chưa chọn thiết bị nào';

  async function handleSendFiles(list: FileList | File[]) {
    const files = [...list];
    if (files.length === 0) return;
    if (devices.length === 0) {
      toast('Chưa có iPhone nào kết nối. Hãy ghép đôi iPhone trước rồi gửi file.', 'error');
      return;
    }
    if (effectiveTargetIds !== undefined && effectiveTargetIds.length === 0) {
      toast('Chưa chọn thiết bị nhận nào — chạm chọn ít nhất một iPhone hoặc bấm Tất cả.', 'error');
      return;
    }

    // Round C: gửi song song tối đa 3 file như phía điện thoại.
    const pending = [...files];
    await runParallelQueue({
      takeNext: () => pending.shift(),
      isPaused: () => false,
      worker: async (file) => {
      const id = ++seqRef.current;
      setJobs((prev) => [{ id, name: file.name, size: file.size, pct: 0, state: 'sending' as const }, ...prev].slice(0, 20));
      try {
        const res = await sendFileFromDesktop(
          file,
          effectiveTargetIds,
          (m) => {
            setJobs((prev) => prev.map((x) => (x.id === id ? { ...x, pct: m.pct } : x)));
          },
        );
        const totalTargets = res.targets?.length ?? 0;
        const note =
          totalTargets > 1
            ? `Đã gửi tới ${res.onlineTargets}/${totalTargets} thiết bị đang mở app (${res.targetDeviceName}); máy chưa mở sẽ thấy trong Hộp thư`
            : res.onlineTargets > 0
              ? `Đã báo sang ${res.targetDeviceName} — chạm “Tải ngay” trên iPhone`
              : `Đã đưa vào Hộp thư cho ${res.targetDeviceName} — mở AirBridge trên iPhone để tải`;
        setJobs((prev) => prev.map((x) => (x.id === id ? { ...x, pct: 100, state: 'done', note } : x)));
        onSent?.(file.name, file.size, {
          sha256: res.files[0]?.sha256,
          deviceName: res.targetDeviceName,
        });
        toast(`📤 Đã lưu trên PC: ${file.name} — ${note}`, 'ok');
      } catch (err) {
        const msg = toVietnameseError(err, 'Không gửi được file sang iPhone');
        setJobs((prev) => prev.map((x) => (x.id === id ? { ...x, state: 'error', note: msg } : x)));
        toast(msg, 'error');
      }
      return 'continue' as const;
      },
    });
  }

  const handleSendFilesRef = useRef(handleSendFiles);
  handleSendFilesRef.current = handleSendFiles;
  const lastDroppedNonceRef = useRef(0);
  useEffect(() => {
    if (!droppedFiles || droppedFiles.nonce === lastDroppedNonceRef.current) return;
    lastDroppedNonceRef.current = droppedFiles.nonce;
    const files = droppedFiles.files;
    onDroppedConsumed?.();
    if (files.length > 0) void handleSendFilesRef.current(files);
  }, [droppedFiles?.nonce]);

  const lastPickerNonceRef = useRef(0);
  useEffect(() => {
    if (openPickerNonce === 0 || openPickerNonce === lastPickerNonceRef.current) return;
    lastPickerNonceRef.current = openPickerNonce;
    onOpenPickerConsumed?.(); // xóa nonce để chuyển tab quay lại không tự mở hộp chọn file
    fileInputRef.current?.click();
  }, [openPickerNonce, onOpenPickerConsumed]);

  function onDrop(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation(); // thả đúng khung này thì không để handler toàn cửa sổ gửi trùng
    setDragOver(false);
    void handleSendFiles(e.dataTransfer.files);
  }

  return (
    <section className={`glass rounded-[2rem] ${compact ? 'p-4' : 'p-5 sm:p-6'} ${className}`.trim()}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className={compact ? 'text-lg font-bold text-slate-50' : 'text-xl font-bold text-slate-50'}>
            {t('section.desktopSend')}
          </h2>
          <p className="mt-0.5 text-sm text-slate-300">
            Kéo thả file vào khung bên dưới — hoặc thả ở bất kỳ đâu trong cửa sổ này, bấm
            Ctrl+O để chọn file. iPhone đang mở AirBridge sẽ hiện nút tải ngay.
          </p>
        </div>
        {devices.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chọn thiết bị nhận file">
            <button
              type="button"
              aria-pressed={selectedDeviceIds === null}
              onClick={() => setSelectedDeviceIds(null)}
              className={`min-h-[44px] rounded-full border px-3 text-sm font-medium ${
                selectedDeviceIds === null
                  ? 'border-cyan-400/60 bg-cyan-400/20 text-slate-50'
                  : 'border-white/15 bg-white/[0.04] text-slate-200'
              }`}
            >
              Tất cả ({devices.length})
            </button>
            {devices.map((d) => {
              const id = deviceIdOf(d);
              const name = d.deviceName ?? d.name ?? 'iPhone';
              const active = selectedDeviceIds !== null && selectedDeviceIds.has(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setSelectedDeviceIds((prev) => {
                      const next = new Set(prev ?? []);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  className={`min-h-[44px] rounded-full border px-3 text-sm font-medium ${
                    active
                      ? 'border-cyan-400/60 bg-cyan-400/20 text-slate-50'
                      : 'border-white/15 bg-white/[0.04] text-slate-200'
                  }`}
                >
                  {active ? '✓ ' : ''}{name} {d.online ? '(Đang nối)' : '(Chưa mở app)'}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {devices.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-4 text-sm text-slate-300">
          Chưa có iPhone nào ghép đôi. Tạo mã QR ở mục <strong>Ghép đôi iPhone</strong> phía trên, ghép xong bạn có thể kéo thả file vào đây để gửi sang iPhone.
        </p>
      ) : (
        <>
          <div
            role="button"
            tabIndex={0}
            aria-label="Kéo thả file vào đây hoặc bấm để chọn file gửi sang iPhone"
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            className={`mt-4 cursor-pointer rounded-3xl border-2 border-dashed px-4 ${
              compact ? 'py-8' : 'py-7'
            } text-center transition ${
              dragOver
                ? 'border-cyan-400 bg-cyan-400/15 scale-[1.01]'
                : 'border-white/22 bg-white/[0.05] hover:bg-white/10'
            }`}
          >
            <div className="text-4xl">📲</div>
            <p className="mt-2 text-base font-semibold text-slate-50">
              Kéo thả file vào đây hoặc bấm để chọn
            </p>
            <p className="mt-1 text-sm text-slate-300">
              Gửi tới: <strong>{effectiveTargetLabel}</strong>
            </p>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void handleSendFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </>
      )}

      {jobs.length > 0 && (
        <ul className="mt-3 space-y-2">
          {jobs.map((j) => (
            <li key={j.id} className="rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 flex-1 truncate font-medium text-slate-100">{j.name}</span>
                <span className="shrink-0 text-xs font-semibold text-slate-200">
                  {j.state === 'sending'
                    ? j.pct >= 100
                      ? '⏳ Chờ PC xác nhận…'
                      : `${j.pct}%`
                    : j.state === 'done'
                      ? '✅ Đã lưu trên PC'
                      : '⚠️ Lỗi'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-300">
                {formatBytes(j.size)}
                {j.note ? ` · ${j.note}` : ''}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
