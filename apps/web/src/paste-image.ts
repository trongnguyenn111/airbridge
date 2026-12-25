// Dán ảnh từ clipboard trên web (vòng r5): trích file ảnh từ sự kiện paste, kiểm tra
// định dạng/dung lượng/số lượng trước khi gửi và đặt tên file rõ ràng cho ảnh chụp màn hình.
// Server vẫn là nơi ép trần thật (kind "paste" lúc init + magic bytes lúc complete);
// khách QR dán ảnh đi đường upload khách cũ nên trần hiệu lực là min(trần dán, giới hạn khách).
// Hằng số khớp PASTE_IMAGE_* trong @airbridge/shared (web không phụ thuộc package shared).

import { translate, type Locale } from './i18n.js';

export const PASTE_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const PASTE_IMAGE_MAX_COUNT = 10;

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
};

export interface PasteImagePlan {
  /** Ảnh hợp lệ, đã đổi tên chuẩn (giữ nguyên nội dung/type). */
  accepted: File[];
  /** Ảnh/file bị loại kèm lý do theo locale để báo rõ, không cắt bỏ im lặng. */
  rejected: { name: string; reason: string }[];
  /** Clipboard có chứa file nào không (kể cả file không phải ảnh). */
  sawFiles: boolean;
}

/** Phần tối thiểu của DataTransfer cần để trích file — dễ test không cần DOM. */
export interface PasteDataLike {
  files?: ArrayLike<File> | null;
  items?: ArrayLike<{ kind: string; type: string; getAsFile: () => File | null }> | null;
}

/**
 * Trích mọi file từ clipboard: ưu tiên `files` (đủ nhất trên Safari/Chrome), thiếu thì
 * duyệt `items` lấy mục kind "file". Không trùng lặp khi cả hai cùng có.
 */
export function extractPastedFiles(data: PasteDataLike | null | undefined): File[] {
  if (!data) return [];
  const fromFiles = data.files ? Array.from(data.files) : [];
  if (fromFiles.length > 0) return fromFiles;
  const out: File[] = [];
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) out.push(file);
    }
  }
  return out;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Tên file cho ảnh dán: giữ tên thật nếu có, tên chung chung ("image.png") thì đặt theo giờ dán. */
export function pasteImageFilename(originalName: string, mime: string, index: number, now: Date): string {
  const ext = MIME_EXTENSIONS[mime] ?? '.png';
  const base = originalName.replace(/\.[^.]*$/, '').trim();
  const generic = base === '' || /^(image|img|photo|picture|screenshot|clipboard|untitled|paste)$/i.test(base);
  if (!generic) return `${base}${ext}`;
  const stamp =
    `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}` +
    `-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  return `anh-dan-${stamp}${index > 0 ? `-${index + 1}` : ''}${ext}`;
}

function formatMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

/**
 * Lên kế hoạch gửi ảnh dán: chỉ nhận PNG/JPEG/GIF/WebP/BMP (không SVG/HEIC/TIFF),
 * mỗi ảnh <= maxBytes (mặc định 25 MiB; khách QR truyền giới hạn phiên khách nếu thấp hơn),
 * tối đa maxCount ảnh mỗi lần dán. File không phải ảnh bị loại kèm lý do.
 */
export function planPasteImages(
  files: File[],
  options: { maxBytes?: number; maxCount?: number; now?: Date; locale?: Locale } = {},
): PasteImagePlan {
  const maxBytes = options.maxBytes ?? PASTE_IMAGE_MAX_BYTES;
  const maxCount = options.maxCount ?? PASTE_IMAGE_MAX_COUNT;
  const locale = options.locale ?? 'vi';
  const now = options.now ?? new Date();
  const accepted: File[] = [];
  const rejected: { name: string; reason: string }[] = [];

  for (const file of files) {
    const mime = (file.type.split(';')[0] ?? '').trim().toLowerCase();
    const ext = MIME_EXTENSIONS[mime];
    if (!ext) {
      rejected.push({
        name: file.name || translate(locale, 'paste.unnamed'),
        reason: mime.startsWith('image/')
          ? translate(locale, 'paste.unsupportedFormat', { mime })
          : translate(locale, 'paste.notImage'),
      });
      continue;
    }
    if (file.size <= 0) {
      rejected.push({ name: file.name || translate(locale, 'paste.unnamed'), reason: translate(locale, 'paste.empty') });
      continue;
    }
    if (file.size > maxBytes) {
      rejected.push({
        name: file.name || translate(locale, 'paste.unnamed'),
        reason: translate(locale, 'paste.tooLarge', { size: formatMb(file.size), max: formatMb(maxBytes) }),
      });
      continue;
    }
    if (accepted.length >= maxCount) {
      rejected.push({
        name: file.name || translate(locale, 'paste.unnamed'),
        reason: translate(locale, 'paste.tooMany', { count: maxCount }),
      });
      continue;
    }
    const name = pasteImageFilename(file.name, mime, accepted.length, now);
    accepted.push(
      name === file.name && file.type === mime
        ? file
        : new File([file], name, { type: mime, lastModified: file.lastModified }),
    );
  }

  return { accepted, rejected, sawFiles: files.length > 0 };
}
