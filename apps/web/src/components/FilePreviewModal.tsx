import { useEffect, useMemo, useRef, useState } from 'react';
import {
  downloadUrl,
  fetchImagePreviewUrl,
  fetchTextPreview,
  formatBytes,
  formatTime,
  isUnauthorizedError,
  toVietnameseError,
  type FileItem,
} from '../api';
import {
  getFileExtension,
  getPreviewKind,
  TEXT_PREVIEW_MAX_BYTES,
  type DecodedTextPreview,
} from '../preview';

interface FilePreviewModalProps {
  file: FileItem | null;
  onClose: () => void;
  onDownload?: (file: FileItem) => void;
  onCopyText?: (text: string) => void;
  onUnauthorized?: (message: string) => void;
}

export default function FilePreviewModal({
  file,
  onClose,
  onDownload,
  onCopyText,
  onUnauthorized,
}: FilePreviewModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<DecodedTextPreview | null>(null);
  const [formatJson, setFormatJson] = useState(false);

  const kind = file ? getPreviewKind(file.name) : 'none';
  const isJsonFile = file ? getFileExtension(file.name) === '.json' : false;

  useEffect(() => {
    if (!file) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [file, onClose]);

  useEffect(() => {
    if (!file || kind === 'none') {
      setImageUrl(null);
      setTextPreview(null);
      setError('');
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let createdObjectUrl: string | null = null;
    setLoading(true);
    setError('');
    setImageUrl(null);
    setTextPreview(null);
    setFormatJson(false);

    if (kind === 'image') {
      void fetchImagePreviewUrl(file, controller.signal)
        .then((url) => {
          if (controller.signal.aborted) {
            URL.revokeObjectURL(url);
            return;
          }
          createdObjectUrl = url;
          setImageUrl(url);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          const msg = toVietnameseError(err, 'Không mở xem trước được ảnh này', 'download');
          if (isUnauthorizedError(err)) {
            onClose();
            onUnauthorized?.(msg);
            return;
          }
          setError(msg);
          setLoading(false);
        });
    } else if (kind === 'text') {
      void fetchTextPreview(file, file.size, controller.signal)
        .then((decoded) => {
          if (controller.signal.aborted) return;
          setTextPreview(decoded);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          const msg = toVietnameseError(err, 'Không đọc được nội dung file này', 'download');
          if (isUnauthorizedError(err)) {
            onClose();
            onUnauthorized?.(msg);
            return;
          }
          setError(msg);
          setLoading(false);
        });
    }

    return () => {
      controller.abort();
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [file, kind, onClose, onUnauthorized]);

  const prettyJson = useMemo(() => {
    if (!isJsonFile || !textPreview || textPreview.truncated) return null;
    try {
      return JSON.stringify(JSON.parse(textPreview.text), null, 2);
    } catch {
      return null;
    }
  }, [isJsonFile, textPreview]);

  if (!file || kind === 'none') return null;

  const displayedText = formatJson && prettyJson !== null ? prettyJson : (textPreview?.text ?? '');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 backdrop-blur-md sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl shadow-2xl">
        <header className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <h3 id="preview-modal-title" className="truncate text-sm font-semibold text-slate-50 sm:text-base">
              {kind === 'image' ? '🖼️' : '📝'} {file.name}
            </h3>
            <p className="text-xs text-slate-300">
              {formatBytes(file.size)} · {formatTime(file.mtime)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onDownload ? (
              <button
                type="button"
                onClick={() => onDownload(file)}
                className="min-h-[44px] rounded-xl border border-sky-400/40 bg-sky-500/20 px-3.5 text-sm font-semibold text-sky-100 transition hover:bg-sky-500/30 active:scale-95"
              >
                ⬇ Tải
              </button>
            ) : (
              <a
                href={downloadUrl(file)}
                download={file.name}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-sky-400/40 bg-sky-500/20 px-3.5 text-sm font-semibold text-sky-100 transition hover:bg-sky-500/30"
              >
                ⬇ Tải
              </a>
            )}
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Đóng xem trước"
              className="min-h-[44px] rounded-xl border border-white/18 bg-white/10 px-3.5 text-sm font-semibold text-slate-100 transition hover:bg-white/20 active:scale-95"
            >
              ✕ Đóng
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-5">
          {loading && (
            <div className="flex min-h-[14rem] items-center justify-center text-sm text-slate-200">
              Đang mở xem trước…
            </div>
          )}

          {!loading && error && (
            <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 px-4 py-4 text-sm text-rose-100">
              <p className="font-medium">{error}</p>
              <p className="mt-1.5 text-sm text-rose-100/85">
                Bạn vẫn có thể bấm <strong>⬇ Tải</strong> ở góc trên để lưu file về máy.
              </p>
            </div>
          )}

          {!loading && !error && kind === 'image' && imageUrl && (
            <div className="flex flex-col items-center justify-center">
              <img
                src={imageUrl}
                alt={file.name}
                onError={() => setError('Trình duyệt không hiển thị được định dạng ảnh này.')}
                className="max-h-[68dvh] max-w-full rounded-2xl bg-black/30 object-contain shadow-xl"
              />
            </div>
          )}

          {!loading && !error && kind === 'text' && textPreview && (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-300">
                  {textPreview.truncated ? (
                    <span className="inline-block rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1 text-amber-100">
                      Chỉ xem trước {formatBytes(textPreview.shownBytes)} đầu tiên (giới hạn {formatBytes(TEXT_PREVIEW_MAX_BYTES)}) / tổng {formatBytes(textPreview.totalBytes)}. Bấm Tải để xem đủ.
                    </span>
                  ) : (
                    <span>Hiển thị toàn bộ ({formatBytes(textPreview.shownBytes)})</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {prettyJson !== null && (
                    <button
                      type="button"
                      onClick={() => setFormatJson((v) => !v)}
                      className="btn-soft !min-h-[44px] !rounded-xl !px-3 text-sm"
                    >
                      {formatJson ? 'Xem gốc' : 'Sắp gọn'}
                    </button>
                  )}
                  {onCopyText && displayedText.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onCopyText(displayedText)}
                      className="btn-soft !min-h-[44px] !rounded-xl !px-3 text-sm"
                    >
                      📋 Sao chép
                    </button>
                  )}
                </div>
              </div>

              {displayedText.length === 0 ? (
                <p className="rounded-2xl border border-white/10 bg-black/25 px-4 py-6 text-center text-sm text-slate-300">
                  File này không có nội dung (trống).
                </p>
              ) : (
                <pre className="max-h-[60dvh] overflow-auto rounded-2xl border border-white/10 bg-slate-950/70 p-4 font-mono text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-100">
                  {displayedText}
                </pre>
              )}
            </div>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-4 py-2.5 text-xs text-slate-300 sm:px-5">
          <span>Xem trước trực tiếp trong Wi-Fi nhà</span>
          <span>
            Nhấn <kbd className="kbd">Esc</kbd> hoặc chạm nền tối để đóng
          </span>
        </footer>
      </div>
    </div>
  );
}
