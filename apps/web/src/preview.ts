// Logic thuần cho xem trước file trên client: phân loại ảnh/video/audio/PDF/văn bản,
// giới hạn văn bản ~64KB, giải mã UTF-8 an toàn, ngưỡng cảnh báo file media lớn.

export const TEXT_PREVIEW_MAX_BYTES = 64 * 1024;
export const MEDIA_PREVIEW_WARN_BYTES = 50 * 1024 * 1024;

export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'none';

/**
 * Chỉ xem trước ảnh bitmap an toàn cho thẻ <img>.
 * Cố ý không xem trước .svg/.html (tránh thực thi script — luôn chỉ tải về)
 * và .heic (trình duyệt Windows không giải mã trực tiếp; AirBridge đã tạo bản .jpg song song).
 */
const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
};

export const VIDEO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

export const AUDIO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
};

export const PDF_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
};

export const SAFE_INLINE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ...IMAGE_MIME_BY_EXT,
  ...VIDEO_MIME_BY_EXT,
  ...AUDIO_MIME_BY_EXT,
  ...PDF_MIME_BY_EXT,
};

const TEXT_PREVIEW_EXTS: ReadonlySet<string> = new Set(['.txt', '.md', '.json', '.log']);

/** Lấy phần mở rộng viết thường kèm dấu chấm (ví dụ ".jpg"), trả "" nếu không có. */
export function getFileExtension(name: string): string {
  const trimmed = name.trim();
  const lastSlash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  const base = lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot).toLowerCase();
}

/** Phân loại file có hỗ trợ xem trước ảnh, video, âm thanh, PDF, văn bản hay chỉ tải xuống. */
export function getPreviewKind(name: string): PreviewKind {
  const ext = getFileExtension(name);
  if (!ext) return 'none';
  if (ext in IMAGE_MIME_BY_EXT) return 'image';
  if (ext in VIDEO_MIME_BY_EXT) return 'video';
  if (ext in AUDIO_MIME_BY_EXT) return 'audio';
  if (ext in PDF_MIME_BY_EXT) return 'pdf';
  if (TEXT_PREVIEW_EXTS.has(ext)) return 'text';
  return 'none';
}

/** Trả về MIME ảnh bitmap an toàn theo tên file, hoặc null nếu không phải ảnh xem trước. */
export function getPreviewImageMime(name: string): string | null {
  const ext = getFileExtension(name);
  return IMAGE_MIME_BY_EXT[ext] ?? null;
}

/** Trả về MIME xem trước inline an toàn (ảnh bitmap, video, audio, PDF), hoặc null nếu chỉ cho tải xuống. */
export function getPreviewInlineMime(name: string): string | null {
  const ext = getFileExtension(name);
  return SAFE_INLINE_MIME_BY_EXT[ext] ?? null;
}

/** Cảnh báo trước khi mở media/PDF lớn để tránh tải toàn bộ file nặng qua Wi-Fi. */
export function shouldWarnLargeMediaPreview(kind: PreviewKind, sizeBytes: number): boolean {
  if (kind !== 'video' && kind !== 'audio' && kind !== 'pdf') return false;
  return Number.isFinite(sizeBytes) && sizeBytes >= MEDIA_PREVIEW_WARN_BYTES;
}

/** Trích tổng kích thước file từ header Content-Range (ví dụ "bytes 0-65535/120000" -> 120000). */
export function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const match = /^bytes\s+(?:\d+-\d+|\*)\/(\d+)$/i.exec(header.trim());
  if (!match || !match[1]) return null;
  const total = Number(match[1]);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

export interface DecodedTextPreview {
  text: string;
  shownBytes: number;
  totalBytes: number;
  truncated: boolean;
}

/**
 * Giải mã tối đa maxBytes (mặc định 64KB) sang UTF-8.
 * Nếu bị cắt giữa ký tự UTF-8 nhiều byte (ví dụ tiếng Việt), loại bỏ ký tự thay thế U+FFFD ở cuối.
 */
export function decodeTextPreviewBytes(
  bytes: Uint8Array,
  totalSizeHint?: number | null,
  maxBytes = TEXT_PREVIEW_MAX_BYTES,
): DecodedTextPreview {
  const limit = Math.max(1, maxBytes);
  const capped = bytes.byteLength > limit ? bytes.subarray(0, limit) : bytes;
  const shownBytes = capped.byteLength;
  const hintedTotal =
    typeof totalSizeHint === 'number' && Number.isFinite(totalSizeHint) && totalSizeHint >= 0
      ? Math.floor(totalSizeHint)
      : bytes.byteLength;
  const totalBytes = Math.max(shownBytes, hintedTotal);
  const truncated = bytes.byteLength > limit || totalBytes > shownBytes;

  let text = new TextDecoder('utf-8', { fatal: false }).decode(capped);
  if (truncated && text.endsWith('\uFFFD')) {
    text = text.replace(/\uFFFD+$/, '');
  }

  return { text, shownBytes, totalBytes, truncated };
}
