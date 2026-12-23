// Chuyển HEIC/HEIF -> JPG bằng heic-convert (ISC; kéo libheif-js LGPL-3.0,
// jpeg-js BSD-3-Clause, pngjs MIT — xem NOTICE.md).
// Lỗi chuyển đổi: giữ nguyên file gốc, không mất file.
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

export function isHeicFilename(filename: string): boolean {
  return /\.(heic|heif)$/i.test(filename);
}

export async function convertHeicFileToJpeg(srcPath: string, destPath: string): Promise<number> {
  const stat = await fs.stat(srcPath);
  if (stat.size > MAX_HEIC_BYTES) {
    throw new Error(`File HEIC quá lớn để chuyển đổi (${stat.size} byte)`);
  }
  const buffer = await fs.readFile(srcPath);
  const convert = await loadConvert();
  const output = await convert({ buffer, format: "JPEG", quality: 0.92 });
  const jpeg = Buffer.from(output);
  if (jpeg.length < 3 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) {
    throw new Error("Kết quả chuyển đổi không phải JPEG hợp lệ");
  }
  await fs.writeFile(destPath, jpeg);
  return jpeg.length;
}
