// Chuyển HEIC/HEIF -> JPG bằng heic-convert (ISC; kéo libheif-js LGPL-3.0,
// jpeg-js BSD-3-Clause, pngjs MIT — xem NOTICE.md).
// Lỗi chuyển đổi: giữ nguyên file gốc, không mất file.
import crypto from "node:crypto";
import fs from "node:fs/promises";

// Nạp lười: heic-convert kéo libheif-js (~8,6 MB trên đĩa) — chỉ import khi
// thật sự có file HEIC cần chuyển, để khởi động server/test không phải trả
// chi phí nạp thư viện này. Promise được nhớ lại cho các lần chuyển sau;
// import lỗi thì xóa bộ nhớ đệm để lần sau thử lại được.
type HeicConvert = typeof import("heic-convert").default;
let convertPromise: Promise<HeicConvert> | null = null;
function loadConvert(): Promise<HeicConvert> {
  convertPromise ??= import("heic-convert").then(
    (mod) => mod.default,
    (err: unknown) => {
      convertPromise = null;
      throw err;
    },
  );
  return convertPromise;
}

/** heic-convert cần nạp file vào RAM; giới hạn để tránh phình bộ nhớ với file lạ. */
export const MAX_HEIC_BYTES = 64 * 1024 * 1024;
export const HEIC_JPEG_QUALITY = 0.92;
export const HEIC_CONVERTER_VERSION = "heic-convert-2.1.0";

export function isHeicFilename(filename: string): boolean {
  return /\.(heic|heif)$/i.test(filename);
}

export type HeicBufferConverter = (buffer: Buffer) => Promise<Uint8Array>;

// Single-flight theo SHA-256 nội dung + chất lượng: cùng một ảnh HEIC được
// gửi trùng đồng thời (retry/event/fan-out) chỉ giải mã một lần; mỗi caller
// vẫn tự ghi file đích đã reserve riêng. Chỉ giữ Promise khi đang chạy,
// không cache JPEG trên đĩa/RAM sau khi xong, lỗi thì xoá để retry được.
const inFlightConversions = new Map<string, Promise<Buffer>>();

export function heicConversionKey(buffer: Buffer, quality = HEIC_JPEG_QUALITY): string {
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return `${sha256}:JPEG:${quality}:${HEIC_CONVERTER_VERSION}`;
}

export async function convertHeicBufferToJpeg(
  buffer: Buffer,
  converter?: HeicBufferConverter,
): Promise<Buffer> {
  const key = heicConversionKey(buffer);
  const existing = inFlightConversions.get(key);
  if (existing) return existing;

  const run = (async () => {
    const convert = converter ?? (async (input: Buffer) => {
      const loaded = await loadConvert();
      const output = await loaded({ buffer: input, format: "JPEG", quality: HEIC_JPEG_QUALITY });
      return output instanceof ArrayBuffer ? new Uint8Array(output) : output;
    });
    const jpeg = Buffer.from(await convert(buffer));
    if (jpeg.length < 3 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) {
      throw new Error("Kết quả chuyển đổi không phải JPEG hợp lệ");
    }
    return jpeg;
  })();
  inFlightConversions.set(key, run);
  try {
    return await run;
  } finally {
    if (inFlightConversions.get(key) === run) inFlightConversions.delete(key);
  }
}

export async function convertHeicFileToJpeg(srcPath: string, destPath: string): Promise<number> {
  const stat = await fs.stat(srcPath);
  if (stat.size > MAX_HEIC_BYTES) {
    throw new Error(`File HEIC quá lớn để chuyển đổi (${stat.size} byte)`);
  }
  const buffer = await fs.readFile(srcPath);
  const jpeg = await convertHeicBufferToJpeg(buffer);
  await fs.writeFile(destPath, jpeg);
  return jpeg.length;
}
