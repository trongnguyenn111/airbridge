// Nén ảnh tùy chọn phía iPhone/trình duyệt trước khi gửi (r7): canvas resize +
// mã hóa lại JPEG theo mức chất lượng người dùng chọn. Mặc định GIỮ GỐC — chỉ
// nén khi người dùng chủ động chọn mức nén. Ảnh nén mất EXIF (kể cả vị trí GPS)
// và độ phân giải bị giảm theo mức; bản gốc trên điện thoại không bị đụng.
// HEIC chỉ nén được khi trình duyệt tự giải mã được (iOS Safari mới); không
// giải mã được thì gửi gốc và PC vẫn tự tạo bản JPG như cũ (heic.ts phía server).
// Không dependency mới: createImageBitmap/HTMLImageElement + canvas.toBlob.

export type ImageOptimizeMode = 'original' | 'high' | 'balanced' | 'small';

export interface ImageOptimizePreset {
  mode: Exclude<ImageOptimizeMode, 'original'>;
  label: string;
  /** Cạnh dài tối đa sau khi thu nhỏ (px); ảnh nhỏ hơn giữ nguyên kích thước. */
  maxDimension: number;
  /** Chất lượng JPEG cho canvas.toBlob (0..1). */
  quality: number;
  hint: string;
}

export const IMAGE_OPTIMIZE_PRESETS: readonly ImageOptimizePreset[] = [
  { mode: 'high', label: 'Nén nhẹ', maxDimension: 2560, quality: 0.9, hint: 'cạnh dài ≤2560px · chất lượng 90' },
  { mode: 'balanced', label: 'Nén vừa', maxDimension: 1920, quality: 0.82, hint: 'cạnh dài ≤1920px · chất lượng 82' },
  { mode: 'small', label: 'Nén mạnh', maxDimension: 1280, quality: 0.72, hint: 'cạnh dài ≤1280px · chất lượng 72' },
];

export const IMAGE_OPTIMIZE_STORAGE_KEY = 'airbridge.imageOptimizeMode';

export function presetForMode(mode: ImageOptimizeMode): ImageOptimizePreset | null {
  return IMAGE_OPTIMIZE_PRESETS.find((p) => p.mode === mode) ?? null;
}

export function parseImageOptimizeMode(raw: string | null | undefined): ImageOptimizeMode {
  return raw === 'high' || raw === 'balanced' || raw === 'small' ? raw : 'original';
}

export function loadImageOptimizeMode(): ImageOptimizeMode {
  try {
    return parseImageOptimizeMode(
      typeof localStorage !== 'undefined' ? localStorage.getItem(IMAGE_OPTIMIZE_STORAGE_KEY) : null,
    );
  } catch {
    return 'original';
  }
}

export function saveImageOptimizeMode(mode: ImageOptimizeMode): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(IMAGE_OPTIMIZE_STORAGE_KEY, mode);
  } catch {
    // localStorage bị chặn (private mode): lựa chọn chỉ sống trong phiên này.
  }
}

const OPTIMIZABLE_MIME = new Set(['image/jpeg', 'image/heic', 'image/heif']);
const OPTIMIZABLE_EXT = /\.(jpe?g|heic|heif)$/i;

/**
 * Chỉ JPEG/HEIC/HEIF: PNG/GIF/WebP có thể chứa trong suốt/hoạt hình nên không
 * tự đổi sang JPEG (mất alpha/khung hình). Video và file khác luôn gửi gốc.
 */
export function isOptimizableImage(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  if (OPTIMIZABLE_MIME.has(type)) return true;
  // iOS đôi khi trả type rỗng cho HEIC chọn từ Files: dựa vào đuôi file.
  if (!type && OPTIMIZABLE_EXT.test(file.name)) return true;
  return false;
}

/** Kích thước sau resize: không phóng to, giữ tỉ lệ, cạnh dài ≤ maxDimension. */
export function planResize(
  width: number,
  height: number,
  maxDimension: number,
): { width: number; height: number; scaled: boolean } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const longest = Math.max(w, h);
  if (!Number.isFinite(longest) || longest <= maxDimension) return { width: w, height: h, scaled: false };
  const ratio = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(w * ratio)),
    height: Math.max(1, Math.round(h * ratio)),
    scaled: true,
  };
}

// Sàn byte/pixel của JPEG ảnh chụp thật theo chất lượng: HEIC gốc rất gọn nên
// nhân tỉ lệ pixel từ dung lượng gốc sẽ ước tính thấp hơn thực tế nhiều; sàn
// này giữ ước tính không lạc quan quá. Đây là ước tính hiển thị trước khi gửi,
// dung lượng thật chỉ biết sau khi mã hóa (và bản nén chỉ được dùng khi thật
// sự nhỏ hơn gốc — xem shouldUseOptimized).
function jpegBytesPerPixelFloor(quality: number): number {
  if (quality >= 0.9) return 0.28;
  if (quality >= 0.82) return 0.2;
  return 0.15;
}

export interface ImageSizeEstimate {
  /** Dung lượng ước tính sau nén (byte), có thể ≥ gốc nếu nén không lợi. */
  estimatedBytes: number;
  width: number;
  height: number;
  /** true khi ước tính nhỏ hơn gốc ít nhất 2%. */
  likelySmaller: boolean;
}

/**
 * Ước tính dung lượng sau nén từ kích thước pixel gốc. Trả null khi chưa biết
 * kích thước ảnh (chưa giải mã được) để UI nói thẳng "chưa ước tính được"
 * thay vì bịa số.
 */
export function estimateOptimizedBytes(input: {
  originalBytes: number;
  width: number;
  height: number;
  preset: ImageOptimizePreset;
}): ImageSizeEstimate | null {
  const { originalBytes, width, height, preset } = input;
  if (!(originalBytes > 0) || !(width > 0) || !(height > 0)) return null;
  const target = planResize(width, height, preset.maxDimension);
  const pixelRatio = (target.width * target.height) / (width * height);
  // Hệ số chất lượng so với JPEG gốc giả định ~92: nén lại cùng kích thước
  // vẫn giảm dung lượng, nhưng không giảm tuyến tính theo quality.
  const qualityFactor = Math.min(1, Math.max(0.35, Math.pow(preset.quality / 0.92, 1.5)));
  const scaled = originalBytes * pixelRatio * qualityFactor;
  const floor = target.width * target.height * jpegBytesPerPixelFloor(preset.quality);
  const estimatedBytes = Math.round(Math.max(scaled, floor));
  return {
    estimatedBytes,
    width: target.width,
    height: target.height,
    likelySmaller: estimatedBytes < originalBytes * 0.98,
  };
}

/** Chỉ dùng bản nén khi nhỏ hơn gốc ít nhất 2% — không đánh đổi chất lượng lấy vài KB. */
export function shouldUseOptimized(originalBytes: number, optimizedBytes: number): boolean {
  return optimizedBytes > 0 && optimizedBytes < originalBytes * 0.98;
}

/** Tên file bản nén: luôn .jpg, giữ phần tên gốc (kể cả dấu tiếng Việt). */
export function optimizedFileName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').trim() || 'anh';
  return `${base}.jpg`;
}

export interface EstimateSummary {
  count: number;
  originalBytes: number;
  /** Tổng ước tính: file không nén/không ước tính được tính bằng dung lượng gốc. */
  estimatedBytes: number;
  savedBytes: number;
  savedPct: number;
}

export function summarizeEstimates(
  items: readonly { originalBytes: number; estimatedBytes: number | null }[],
): EstimateSummary {
  let originalBytes = 0;
  let estimatedBytes = 0;
  for (const item of items) {
    originalBytes += item.originalBytes;
    // Ước tính ≥ gốc thì khi gửi thật sẽ giữ gốc, nên tổng không vượt gốc.
    estimatedBytes += item.estimatedBytes === null
      ? item.originalBytes
      : Math.min(item.estimatedBytes, item.originalBytes);
  }
  const savedBytes = Math.max(0, originalBytes - estimatedBytes);
  return {
    count: items.length,
    originalBytes,
    estimatedBytes,
    savedBytes,
    savedPct: originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 100) : 0,
  };
}

// --- Phần trình duyệt: giải mã + canvas. Mọi lỗi đều trả kết quả rõ ràng để
// nơi gọi gửi bản gốc thay vì làm hỏng lượt gửi.

export type OptimizeResult =
  | { ok: true; file: File; width: number; height: number }
  | { ok: false; reason: 'unsupported' | 'decode' | 'encode' | 'not-smaller' };

// Kiểu cấu trúc tối thiểu thay cho lib DOM: module này được test phía server
// import (tsconfig server không có lib DOM), nên không dùng tên kiểu DOM trực
// tiếp. Trên trình duyệt các đối tượng thật khớp cấu trúc này.
interface BitmapLike {
  width: number;
  height: number;
  close: () => void;
}
interface ImgLike {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  decode: () => Promise<void>;
}
interface CtxLike {
  fillStyle: string;
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: string;
  fillRect: (x: number, y: number, w: number, h: number) => void;
  drawImage: (source: unknown, x: number, y: number, w: number, h: number) => void;
}
interface CanvasLike {
  width: number;
  height: number;
  getContext: (kind: '2d') => CtxLike | null;
  toBlob: (cb: (blob: Blob | null) => void, type: string, quality: number) => void;
}
interface BrowserLike {
  createImageBitmap?: (file: File, options?: { imageOrientation: string }) => Promise<BitmapLike>;
  document?: { createElement: (tag: 'canvas') => CanvasLike };
  Image?: new () => ImgLike;
  URL?: { createObjectURL: (file: File) => string; revokeObjectURL: (url: string) => void };
}
const browser = (): BrowserLike => globalThis as BrowserLike;

interface DecodedImage {
  source: unknown;
  width: number;
  height: number;
  close: () => void;
}

async function decodeImage(file: File): Promise<DecodedImage | null> {
  const env = browser();
  if (typeof env.createImageBitmap === 'function') {
    try {
      // from-image: áp hướng EXIF để ảnh dọc iPhone không bị xoay ngang.
      const bitmap = await env.createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Rơi xuống đường <img> bên dưới (một số Safari cũ không nhận options).
    }
  }
  if (!env.document || !env.URL || !env.Image) return null;
  const url = env.URL.createObjectURL(file);
  try {
    const img = new env.Image();
    img.src = url;
    await img.decode();
    if (!(img.naturalWidth > 0)) return null;
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => env.URL!.revokeObjectURL(url),
    };
  } catch {
    env.URL.revokeObjectURL(url);
    return null;
  }
}

/** Đọc kích thước pixel để ước tính trước khi gửi; null nếu trình duyệt không giải mã được. */
export async function probeImageDimensions(
  file: File,
): Promise<{ width: number; height: number } | null> {
  const decoded = await decodeImage(file);
  if (!decoded) return null;
  const dims = { width: decoded.width, height: decoded.height };
  decoded.close();
  return dims;
}

function canvasToJpeg(canvas: CanvasLike, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Resize bằng canvas (thu nhỏ theo bước halving khi tỉ lệ lớn để đỡ răng cưa)
 * rồi mã hóa JPEG. Trả 'not-smaller' khi bản nén không nhỏ hơn gốc đáng kể —
 * nơi gọi gửi gốc. Không bao giờ ném lỗi ra ngoài.
 */
export async function optimizeImageFile(file: File, preset: ImageOptimizePreset): Promise<OptimizeResult> {
  if (!isOptimizableImage(file)) return { ok: false, reason: 'unsupported' };
  const env = browser();
  if (!env.document) return { ok: false, reason: 'decode' };
  const decoded = await decodeImage(file);
  if (!decoded) return { ok: false, reason: 'decode' };
  try {
    const target = planResize(decoded.width, decoded.height, preset.maxDimension);
    let source: unknown = decoded.source;
    let sourceW = decoded.width;
    let sourceH = decoded.height;
    // Halving: mỗi bước giảm tối đa một nửa cho tới khi gần kích thước đích.
    while (sourceW > target.width * 2 && sourceH > target.height * 2) {
      const stepW = Math.max(target.width, Math.round(sourceW / 2));
      const stepH = Math.max(target.height, Math.round(sourceH / 2));
      const step = env.document.createElement('canvas');
      step.width = stepW;
      step.height = stepH;
      const stepCtx = step.getContext('2d');
      if (!stepCtx) return { ok: false, reason: 'encode' };
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = 'high';
      stepCtx.drawImage(source, 0, 0, stepW, stepH);
      source = step;
      sourceW = stepW;
      sourceH = stepH;
    }
    const canvas = env.document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ok: false, reason: 'encode' };
    // JPEG không có trong suốt: nền trắng thay vì đen ở vùng alpha (nếu có).
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, target.width, target.height);
    const blob = await canvasToJpeg(canvas, preset.quality);
    if (!blob) return { ok: false, reason: 'encode' };
    if (!shouldUseOptimized(file.size, blob.size)) return { ok: false, reason: 'not-smaller' };
    return {
      ok: true,
      file: new File([blob], optimizedFileName(file.name), {
        type: 'image/jpeg',
        lastModified: file.lastModified,
      }),
      width: target.width,
      height: target.height,
    };
  } catch {
    return { ok: false, reason: 'encode' };
  } finally {
    decoded.close();
  }
}
