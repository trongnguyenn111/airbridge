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
  onSent?: (fileName: string, size: number) => void;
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
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [dragOver, setDragOver] = useState(false);
  const [jobs, setJobs] = useState<OutboundJob[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);

  useWakeLock(jobs.some((j) => j.state === 'sending'));
  const effectiveTargetId =
    devices.length === 1
      ? (devices[0]?.id ?? devices[0]?.deviceId ?? '')
      : selectedDeviceId;

  async function handleSendFiles(list: FileList | File[]) {
    const files = [...list];
    if (files.length === 0) return;
    if (devices.length === 0) {
      toast('Chưa có iPhone nào kết nối. Hãy ghép đôi iPhone trước rồi gửi file.', 'error');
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
          effectiveTargetId || undefined,
          (m) => {
            setJobs((prev) => prev.map((x) => (x.id === id ? { ...x, pct: m.pct } : x)));
          },
        );
        const note =
          res.onlineTargets > 0
            ? `Đã báo sang ${res.targetDeviceName} — chạm “Tải ngay” trên iPhone`
            : `Đã đưa vào Hộp thư cho ${res.targetDeviceName} — mở AirBridge trên iPhone để tải`;
        setJobs((prev) => prev.map((x) => (x.id === id ? { ...x, pct: 100, state: 'done', note } : x)));
        onSent?.(file.name, file.size);
        toast(`📤 Đã lưu trên PC: ${file.name} — ${res.onlineTargets > 0 ? `đã báo sang ${res.targetDeviceName}` : `${res.targetDeviceName} chưa trực tuyến, mở AirBridge để tải`}`, 'ok');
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
          <select
            aria-label="Chọn iPhone nhận file"
            className="field !w-auto text-sm"
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
          >
            <option value="" className="bg-slate-900">Tất cả thiết bị ({devices.length})</option>
            {devices.map((d) => {
              const id = d.id ?? d.deviceId ?? '';
              const name = d.deviceName ?? d.name ?? 'iPhone';
              return (
                <option key={id} value={id} className="bg-slate-900">
                  {name} {d.online ? '(Đang nối)' : '(Chưa mở app)'}
                </option>
              );
            })}
          </select>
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
              Gửi tới:{' '}
              <strong>
                {devices.length === 1
                  ? (devices[0]?.deviceName ?? devices[0]?.name ?? 'iPhone')
                  : effectiveTargetId
                    ? (devices.find((d) => (d.id ?? d.deviceId) === effectiveTargetId)?.name ?? 'iPhone đã chọn')
                    : `Tất cả ${devices.length} thiết bị đã ghép`}
              </strong>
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
