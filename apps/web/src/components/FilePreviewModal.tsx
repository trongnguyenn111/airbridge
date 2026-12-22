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

  // Khóa cuộn nền, focus nút đóng và cho phép nhấn Esc để đóng.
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

  // Tải ảnh (Blob URL qua Authorization Bearer) hoặc tối đa 64KB văn bản qua Range + Bearer.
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
      void fetchImagePreviewUrl(file.name, controller.signal)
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
          const msg = toVietnameseError(err, 'Không tải được ảnh xem trước', 'download');
          if (isUnauthorizedError(err)) {
            onClose();
            onUnauthorized?.(msg);
            return;
          }
          setError(msg);
          setLoading(false);
        });
    } else if (kind === 'text') {
      void fetchTextPreview(file.name, file.size, controller.signal)
        .then((decoded) => {
          if (controller.signal.aborted) return;
          setTextPreview(decoded);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          const msg = toVietnameseError(err, 'Không đọc được nội dung văn bản', 'download');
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-md sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <h3 id="preview-modal-title" className="truncate text-sm font-semibold text-slate-100 sm:text-base">
              {kind === 'image' ? '🖼️' : '📝'} {file.name}
            </h3>
            <p className="text-xs text-slate-400">
              {formatBytes(file.size)} · {formatTime(file.mtime)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onDownload ? (
              <button
                type="button"
                onClick={() => onDownload(file)}
                className="rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 active:scale-95"
              >
                Tải ↓
              </button>
            ) : (
              <a
                href={downloadUrl(file.name)}
                download={file.name}
                className="rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25"
              >
                Tải ↓
              </a>
            )}
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Đóng xem trước"
              className="rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-slate-100 transition hover:bg-white/20 active:scale-95"
            >
              ✕ Đóng
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-5">
          {loading && (
            <div className="flex min-h-[14rem] items-center justify-center text-sm text-slate-300">
              Đang tải bản xem trước…
            </div>
          )}

          {!loading && error && (
            <div className="rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-4 text-sm text-red-100">
              <p>{error}</p>
              <p className="mt-1.5 text-xs text-red-200/80">
                Bạn vẫn có thể bấm <strong>Tải ↓</strong> ở góc trên để lưu file về máy.
              </p>
            </div>
          )}

          {!loading && !error && kind === 'image' && imageUrl && (
            <div className="flex flex-col items-center justify-center">
              <img
                src={imageUrl}
                alt={file.name}
                onError={() => setError('Trình duyệt không giải mã được ảnh này.')}
                className="max-h-[68dvh] max-w-full rounded-2xl bg-black/30 object-contain shadow-xl"
              />
            </div>
          )}

          {!loading && !error && kind === 'text' && textPreview && (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-400">
                  {textPreview.truncated ? (
                    <span className="rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1 text-amber-100">
                      ⚠️ Hiển thị {formatBytes(textPreview.shownBytes)} đầu tiên (giới hạn xem trước {formatBytes(TEXT_PREVIEW_MAX_BYTES)}) / tổng {formatBytes(textPreview.totalBytes)}
                    </span>
                  ) : (
                    <span>Hiển thị toàn bộ ({formatBytes(textPreview.shownBytes)})</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {prettyJson !== null && (
                    <button
                      type="button"
                      onClick={() => setFormatJson((v) => !v)}
                      className="rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-xs text-slate-200 transition hover:bg-white/15"
                    >
                      {formatJson ? 'Xem nguyên bản' : 'Định dạng JSON'}
                    </button>
                  )}
                  {onCopyText && displayedText.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onCopyText(displayedText)}
                      className="rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-xs text-slate-200 transition hover:bg-white/15"
                    >
                      📋 Copy
                    </button>
                  )}
                </div>
              </div>

              {displayedText.length === 0 ? (
                <p className="rounded-2xl border border-white/10 bg-black/25 px-4 py-6 text-center text-sm text-slate-400">
                  (File văn bản trống — 0 byte)
                </p>
              ) : (
                <pre className="max-h-[60dvh] overflow-auto rounded-2xl border border-white/10 bg-slate-950/70 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-slate-100">
                  {displayedText}
                </pre>
              )}
            </div>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-4 py-2.5 text-[11px] text-slate-400 sm:px-5">
          <span>Xác thực qua header Bearer · không đưa token vào URL</span>
          <span>
            Nhấn <kbd className="kbd">Esc</kbd> hoặc chạm vùng tối bên ngoài để đóng
          </span>
        </footer>
      </div>
    </div>
  );
}
