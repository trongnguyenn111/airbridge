// Tạo luồng ZIP thuần Node (phương thức STORE = 0, CRC32 chuẩn PKZIP, UTF-8 bit 11 + data descriptor bit 3).
// Dùng cho tải nhiều file từ Hộp thư PC dưới dạng một file .zip, 0 dependency ngoài.
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** Tính CRC-32 (IEEE 802.3) tăng dần theo từng đoạn Buffer/Uint8Array. */
export function crc32(data: Uint8Array, previousCrc = 0): number {
  let c = (previousCrc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i += 1) {
    c = CRC32_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Chuyển Date sang cặp DOS time/date của định dạng ZIP (kẹp năm tối thiểu 1980). */
export function toDosDateTime(mtime: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, mtime.getFullYear()));
  const month = mtime.getMonth() + 1;
  const day = mtime.getDate();
  const hours = mtime.getHours();
  const minutes = mtime.getMinutes();
  const seconds = Math.floor(mtime.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/** Làm sạch tên mục trong ZIP: chỉ giữ tên file an toàn (không path traversal / Zip Slip). */
export function sanitizeZipEntryName(rawName: string): string {
  const normalized = rawName.replace(/\\/g, "/");
  const base = path.posix.basename(normalized).replace(/\0/g, "");
  // eslint-disable-next-line no-control-regex -- chặn ký tự điều khiển trong tên file ZIP
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "_").replace(/^\.+/, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "file";
  }
  return cleaned.slice(0, 200);
}

/**
 * Khử trùng tên file trong cùng một file ZIP (không phân biệt hoa/thường để an toàn
 * cho Windows/macOS): "a.jpg", "a.jpg", "A.jpg" -> "a.jpg", "a (1).jpg", "A (2).jpg".
 */
export function dedupeZipEntryNames(rawNames: readonly string[]): string[] {
  const usedLower = new Set<string>();
  const result: string[] = [];
  for (const raw of rawNames) {
    const safe = sanitizeZipEntryName(raw);
    const dot = safe.lastIndexOf(".");
    const hasExt = dot > 0 && dot < safe.length - 1;
    const stem = hasExt ? safe.slice(0, dot) : safe;
    const ext = hasExt ? safe.slice(dot) : "";
    let candidate = safe;
    let index = 1;
    while (usedLower.has(candidate.toLowerCase())) {
      candidate = `${stem} (${index})${ext}`;
      index += 1;
    }
    usedLower.add(candidate.toLowerCase());
    result.push(candidate);
  }
  return result;
}

export interface ZipStreamEntry {
  name: string;
  filePath: string;
  mtime: Date;
  size: number;
}

export const ZIP_MAX_ARCHIVE_BYTES = 0xffffffff;
// Bit 3 (data descriptor) + Bit 11 (UTF-8 filename encoding)
const ZIP_FLAGS_UTF8_DATA_DESC = 0x0808;

/** Ước lượng kích thước ZIP tối đa (phương thức STORE) để kiểm tra trần 4 GiB trước khi stream. */
export function estimateStoreZipBytes(entries: readonly { name: string; size: number }[]): number {
  let total = 22; // End of central directory
  for (const entry of entries) {
    const nameLen = Buffer.byteLength(entry.name, "utf8");
    // Local header (30 + name) + file size + Data descriptor (16) + Central dir (46 + name)
    total += 30 + nameLen + entry.size + 16 + 46 + nameLen;
  }
  return total;
}

/**
 * Stream file ZIP (phương thức STORE, CRC-32 chính xác) với bộ nhớ O(1) cho từng file:
 * - Local file header (bit 3 + bit 11 UTF-8)
 * - Dữ liệu file đọc tuần tự từng chunk 256 KiB
 * - Data descriptor (0x08074B50 + CRC32 + sizes)
 * - Central Directory + End of Central Directory
 */
export function createStoreZipStream(entries: readonly ZipStreamEntry[]): Readable {
  async function* generate(): AsyncGenerator<Buffer> {
    const centralHeaders: Buffer[] = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBuf = Buffer.from(entry.name, "utf8");
      const { dosTime, dosDate } = toDosDateTime(entry.mtime);
      const localHeaderOffset = offset;

      const localHeader = Buffer.allocUnsafe(30 + nameBuf.length);
      localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
      localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
      localHeader.writeUInt16LE(ZIP_FLAGS_UTF8_DATA_DESC, 6);
      localHeader.writeUInt16LE(0, 8); // Compression method: 0 = STORE
      localHeader.writeUInt16LE(dosTime, 10);
      localHeader.writeUInt16LE(dosDate, 12);
      localHeader.writeUInt32LE(0, 14); // CRC-32 (in data descriptor)
      localHeader.writeUInt32LE(0, 18); // Compressed size (in data descriptor)
      localHeader.writeUInt32LE(0, 22); // Uncompressed size (in data descriptor)
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28); // Extra field length
      nameBuf.copy(localHeader, 30);

      yield localHeader;
      offset += localHeader.length;

      let fileCrc = 0;
      let written = 0;
      const fileStream = fs.createReadStream(entry.filePath, { highWaterMark: 256 * 1024 });
      try {
        for await (const rawChunk of fileStream) {
          const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as Uint8Array);
          fileCrc = crc32(chunk, fileCrc);
          written += chunk.length;
          offset += chunk.length;
          yield chunk;
        }
      } finally {
        if (!fileStream.destroyed) {
          fileStream.destroy();
        }
      }

      const dataDesc = Buffer.allocUnsafe(16);
      dataDesc.writeUInt32LE(0x08074b50, 0); // Data descriptor signature
      dataDesc.writeUInt32LE(fileCrc >>> 0, 4);
      dataDesc.writeUInt32LE(written >>> 0, 8);
      dataDesc.writeUInt32LE(written >>> 0, 12);
      yield dataDesc;
      offset += dataDesc.length;

      const centralHeader = Buffer.allocUnsafe(46 + nameBuf.length);
      centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory header signature
      centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Version made by (UNIX + 2.0)
      centralHeader.writeUInt16LE(20, 6); // Version needed to extract
      centralHeader.writeUInt16LE(ZIP_FLAGS_UTF8_DATA_DESC, 8);
      centralHeader.writeUInt16LE(0, 10); // Compression method: 0 = STORE
      centralHeader.writeUInt16LE(dosTime, 12);
      centralHeader.writeUInt16LE(dosDate, 14);
      centralHeader.writeUInt32LE(fileCrc >>> 0, 16);
      centralHeader.writeUInt32LE(written >>> 0, 20);
      centralHeader.writeUInt32LE(written >>> 0, 24);
      centralHeader.writeUInt16LE(nameBuf.length, 28);
      centralHeader.writeUInt16LE(0, 30); // Extra field length
      centralHeader.writeUInt16LE(0, 32); // File comment length
      centralHeader.writeUInt16LE(0, 34); // Disk number start
      centralHeader.writeUInt16LE(0, 36); // Internal file attributes
      centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // External file attributes
      centralHeader.writeUInt32LE(localHeaderOffset >>> 0, 42);
      nameBuf.copy(centralHeader, 46);
      centralHeaders.push(centralHeader);
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const cd of centralHeaders) {
      yield cd;
      centralSize += cd.length;
    }

    const eocd = Buffer.allocUnsafe(22);
    eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
    eocd.writeUInt16LE(0, 4); // Number of this disk
    eocd.writeUInt16LE(0, 6); // Disk where central directory starts
    eocd.writeUInt16LE(centralHeaders.length, 8);
    eocd.writeUInt16LE(centralHeaders.length, 10);
    eocd.writeUInt32LE(centralSize >>> 0, 12);
    eocd.writeUInt32LE(centralOffset >>> 0, 16);
    eocd.writeUInt16LE(0, 20); // Comment length
    yield eocd;
  }

  return Readable.from(generate());
}
