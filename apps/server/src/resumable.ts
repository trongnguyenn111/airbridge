// Upload theo đoạn nối tiếp (Resumable Chunked Upload) + xác minh SHA-256 cuối file:
// - Lưu file dở trong data/uploads/<id>.part và metadata trong data/uploads/<id>.json (ngoài Downloads/AirBridge)
// - Đứt mạng / ngắt kết nối giữa chừng -> giữ nguyên offset đã hoàn tất, cắt phần ghi dở của chunk lỗi
// - Hoàn tất -> tính SHA-256 theo luồng stream (O(1) RAM) và đối chiếu expectedSha256
// - Sai checksum -> cách ly an toàn vào data/checksum-quarantine/, KHÔNG tự xóa, KHÔNG báo thành công giả
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { PassThrough, Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type {
  ChecksumStatus,
  ResumableUploadInitResponse,
  ResumableUploadStatusResponse,
} from "@airbridge/shared";
import { DEFAULT_RESUMABLE_CHUNK_BYTES, isValidSha256Hex } from "@airbridge/shared";
import { readJson, writeJsonAtomic } from "./store.js";

export const RESUMABLE_MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB
export const RESUMABLE_MIN_CHUNK_BYTES = 64 * 1024; // 64 KB
export const RESUMABLE_MAX_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB
export const RESUMABLE_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ
export const CHECKSUM_MISMATCH_WARNING =
  "Sai checksum SHA-256 — file có thể đã bị hỏng khi truyền; đã cách ly an toàn (không tự xóa, chưa đưa vào thư mục chính).";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResumableUploadRecord {
  id: string;
  deviceId: string;
  deviceName: string;
  filename: string;
  /** Đường dẫn tương đối khi gửi thư mục (r4): lưu trong metadata để hoàn tất đúng cấu trúc kể cả sau khi server khởi động lại. */
  relativePath?: string;
  /** Batch gửi thư mục chứa file này (chỉ để truy vết; trần batch ép lúc init). */
  folderBatchId?: string;
  size: number;
  mime: string;
  chunkSize: number;
  offset: number;
  kind: "upload" | "camera" | "paste";
  expectedSha256?: string;
  status: "uploading" | "verifying" | "done" | "mismatch" | "cancelled";
  checksumStatus?: ChecksumStatus;
  createdAt: string;
  expiresAt: number;
}

export async function hashFileStreaming(filePath: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on("data", (chunk) => hash.update(chunk as Buffer));
    stream.once("end", () => resolve());
    stream.once("error", reject);
  });
  return hash.digest("hex");
}

/** Di chuyển file an toàn sang vị trí đích đã reserve (hỗ trợ cả rename khác ổ đĩa EXDEV). */
export async function moveFileToReserved(
  srcPath: string,
  destPath: string,
  destHandle: fsp.FileHandle,
): Promise<void> {
  await destHandle.close().catch(() => undefined);
  try {
    await fsp.rename(srcPath, destPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    await pipeline(
      fs.createReadStream(srcPath, { highWaterMark: 256 * 1024 }),
      fs.createWriteStream(destPath, { highWaterMark: 256 * 1024 }),
    );
    await fsp.rm(srcPath, { force: true }).catch(() => undefined);
  }
}

export function isValidUploadId(id: string): boolean {
  return UUID_RE.test(id);
}

export type ChunkWriteResult =
  | { ok: true; offset: number; received: number; remaining: number }
  | { ok: false; status: number; error: string; offset?: number; receivedBytes?: number };

export class ResumableUploadManager {
  readonly uploadsDir: string;
  readonly quarantineDir: string;
  private readonly records = new Map<string, ResumableUploadRecord>();
  private readonly locks = new Map<string, Promise<void>>();
  private readonly ttlMs: number;

  constructor(dataDir: string, options: { ttlMs?: number } = {}) {
    this.uploadsDir = path.join(dataDir, "uploads");
    this.quarantineDir = path.join(dataDir, "checksum-quarantine");
    this.ttlMs = options.ttlMs ?? RESUMABLE_TTL_MS;
  }

  private metaPath(id: string): string {
    return path.join(this.uploadsDir, `${id}.json`);
  }

  partPath(id: string): string {
    return path.join(this.uploadsDir, `${id}.part`);
  }

  private async withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const chained = prev.catch(() => undefined).then(() => gate);
    this.locks.set(id, chained);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(id) === chained) {
        this.locks.delete(id);
      }
    }
  }

  async init(params: {
    deviceId: string;
    deviceName: string;
    filename: string;
    relativePath?: string;
    folderBatchId?: string;
    size: number;
    mime?: string;
    chunkSize?: number;
    expectedSha256?: string;
    kind?: "upload" | "camera" | "paste";
    now?: number;
  }): Promise<ResumableUploadInitResponse> {
    await fsp.mkdir(this.uploadsDir, { recursive: true });
    const now = params.now ?? Date.now();
    const id = crypto.randomUUID();
    const rawChunk = params.chunkSize ?? DEFAULT_RESUMABLE_CHUNK_BYTES;
    const chunkSize = Math.min(
      RESUMABLE_MAX_CHUNK_BYTES,
      Math.max(RESUMABLE_MIN_CHUNK_BYTES, Math.round(rawChunk)),
    );
    const expected =
      params.expectedSha256 && isValidSha256Hex(params.expectedSha256)
        ? params.expectedSha256.toLowerCase()
        : undefined;

    const record: ResumableUploadRecord = {
      id,
      deviceId: params.deviceId,
      deviceName: params.deviceName,
      filename: params.filename,
      ...(params.relativePath ? { relativePath: params.relativePath } : {}),
      ...(params.folderBatchId ? { folderBatchId: params.folderBatchId } : {}),
      size: params.size,
      mime: params.mime ?? "application/octet-stream",
      chunkSize,
      offset: 0,
      kind: params.kind ?? "upload",
      ...(expected ? { expectedSha256: expected } : {}),
      status: "uploading",
      createdAt: new Date(now).toISOString(),
      expiresAt: now + this.ttlMs,
    };

    const handle = await fsp.open(this.partPath(id), "wx", 0o600);
    await handle.close();
    this.records.set(id, record);
    await writeJsonAtomic(this.metaPath(id), record);

    return {
      uploadId: id,
      chunkSize,
      offset: 0,
      size: record.size,
      expiresAt: record.expiresAt,
    };
  }

  async load(id: string): Promise<ResumableUploadRecord | null> {
    if (!isValidUploadId(id)) return null;
    const cached = this.records.get(id);
    if (cached) return cached;
    const disk = await readJson<ResumableUploadRecord | null>(this.metaPath(id), null);
    if (!disk || typeof disk !== "object" || disk.id !== id) return null;
    this.records.set(id, disk);
    return disk;
  }

  async getStatus(
    id: string,
    deviceId: string,
    now = Date.now(),
  ): Promise<{ ok: true; data: ResumableUploadStatusResponse } | { ok: false; status: number; error: string }> {
    const rec = await this.load(id);
    if (!rec) return { ok: false, status: 404, error: "Không tìm thấy phiên gửi nối tiếp" };
    if (rec.deviceId !== deviceId) {
      return { ok: false, status: 403, error: "Phiên gửi này thuộc về thiết bị khác" };
    }
    if (now > rec.expiresAt) {
      await this.cleanupRecord(id);
      return { ok: false, status: 410, error: "Phiên gửi nối tiếp đã hết hạn, vui lòng gửi lại" };
    }
    // Đối chiếu kích thước thật trên đĩa để offset không bao giờ vượt dữ liệu đã ghi.
    const stat = await fsp.stat(this.partPath(id)).catch(() => null);
    const diskOffset = stat ? Math.min(rec.offset, stat.size) : 0;
    if (diskOffset !== rec.offset) {
      rec.offset = diskOffset;
      await writeJsonAtomic(this.metaPath(id), rec);
    }
    return {
      ok: true,
      data: {
        uploadId: rec.id,
        filename: rec.filename,
        ...(rec.relativePath ? { relativePath: rec.relativePath } : {}),
        size: rec.size,
        offset: rec.offset,
        chunkSize: rec.chunkSize,
        status: rec.status,
        ...(rec.checksumStatus ? { checksumStatus: rec.checksumStatus } : {}),
        expiresAt: rec.expiresAt,
      },
    };
  }

  async appendChunk(
    id: string,
    deviceId: string,
    expectedOffset: number,
    stream: Readable,
    signal?: AbortSignal,
    now = Date.now(),
  ): Promise<ChunkWriteResult> {
    if (!isValidUploadId(id)) {
      return { ok: false, status: 404, error: "Mã phiên gửi không hợp lệ" };
    }
    return this.withLock(id, async () => {
      const rec = await this.load(id);
      if (!rec) {
        return { ok: false, status: 404, error: "Không tìm thấy phiên gửi nối tiếp" };
      }
      if (rec.deviceId !== deviceId) {
        return { ok: false, status: 403, error: "Phiên gửi này thuộc về thiết bị khác" };
      }
      if (now > rec.expiresAt) {
        await this.cleanupRecord(id);
        return { ok: false, status: 410, error: "Phiên gửi nối tiếp đã hết hạn" };
      }
      if (rec.status !== "uploading") {
        return { ok: false, status: 409, error: "Phiên gửi không ở trạng thái nhận dữ liệu", offset: rec.offset };
      }
      if (!Number.isSafeInteger(expectedOffset) || expectedOffset < 0 || expectedOffset !== rec.offset) {
        return {
          ok: false,
          status: 409,
          error: `Vị trí nối tiếp không khớp (server đang ở byte ${rec.offset})`,
          offset: rec.offset,
        };
      }

      const maxAllowed = Math.min(rec.chunkSize, rec.size - rec.offset);
      const pPath = this.partPath(id);
      let written = 0;
      let overflow = false;

      const handle = await fsp.open(pPath, "r+");
      const writeStream = handle.createWriteStream({
        start: rec.offset,
        highWaterMark: 256 * 1024,
      });
      // Đẩy qua PassThrough trung gian để khi CHUNK_OVERFLOW có thể ngắt ống (unpipe)
      // mà KHÔNG hủy req.raw — tầng HTTP tiếp tục xả phần body dư có giới hạn rồi mới trả 413.
      const bridge = new PassThrough({ highWaterMark: 256 * 1024 });
      const onStreamError = (err: Error): void => {
        if (!bridge.destroyed) bridge.destroy(err);
      };
      const onStreamAborted = (): void => {
        if (!bridge.destroyed) bridge.destroy(new Error("CHUNK_ABORTED"));
      };
      const onStreamClose = (): void => {
        if (!stream.readableEnded && !bridge.destroyed) {
          bridge.destroy(new Error("CHUNK_ABORTED"));
        }
      };
      stream.once("error", onStreamError);
      stream.once("aborted", onStreamAborted);
      stream.once("close", onStreamClose);
      if (stream.readableEnded) {
        bridge.end();
      } else {
        stream.pipe(bridge);
      }

      const limiter = new Transform({
        highWaterMark: 256 * 1024,
        transform(chunk: Buffer, _enc, cb) {
          if (written + chunk.length > maxAllowed) {
            overflow = true;
            stream.unpipe(bridge);
            stream.pause();
            cb(new Error("CHUNK_OVERFLOW"));
            return;
          }
          written += chunk.length;
          cb(null, chunk);
        },
      });

      try {
        await pipeline(bridge, limiter, writeStream, ...(signal ? [{ signal }] : []));
        await new Promise<void>((resolve) => {
          if (writeStream.closed) resolve();
          else {
            writeStream.once("close", () => resolve());
            setTimeout(resolve, 250).unref();
          }
        });
        await handle.sync().catch(() => undefined);
        await handle.close().catch(() => undefined);
      } catch (err) {
        stream.unpipe(bridge);
        if (!writeStream.destroyed) writeStream.destroy();
        await handle.close().catch(() => undefined);
        // Cắt file .part về đúng mốc offset đã xác nhận trước chunk lỗi -> nối tiếp an toàn tuyệt đối!
        await fsp.truncate(pPath, rec.offset).catch(() => undefined);
        if (overflow) {
          return {
            ok: false,
            status: 413,
            error: "Đoạn dữ liệu vượt quá kích thước chunk hoặc dung lượng file khai báo",
            offset: rec.offset,
            receivedBytes: written,
          };
        }
        throw err;
      } finally {
        stream.unpipe(bridge);
        stream.off("error", onStreamError);
        stream.off("aborted", onStreamAborted);
        stream.off("close", onStreamClose);
      }

      rec.offset += written;
      await writeJsonAtomic(this.metaPath(id), rec);
      return {
        ok: true,
        offset: rec.offset,
        received: written,
        remaining: Math.max(0, rec.size - rec.offset),
      };
    });
  }

  async verifyAndExtract(
    id: string,
    deviceId: string,
    expectedSha256Override?: string,
    now = Date.now(),
  ): Promise<
    | {
        ok: true;
        record: ResumableUploadRecord;
        partPath: string;
        actualSha256: string;
        expectedSha256?: string;
        checksumStatus: ChecksumStatus;
      }
    | { ok: false; status: number; error: string; offset?: number }
  > {
    if (!isValidUploadId(id)) {
      return { ok: false, status: 404, error: "Mã phiên gửi không hợp lệ" };
    }
    return this.withLock(id, async () => {
      const rec = await this.load(id);
      if (!rec) return { ok: false, status: 404, error: "Không tìm thấy phiên gửi nối tiếp" };
      if (rec.deviceId !== deviceId) {
        return { ok: false, status: 403, error: "Phiên gửi này thuộc về thiết bị khác" };
      }
      if (now > rec.expiresAt) {
        await this.cleanupRecord(id);
        return { ok: false, status: 410, error: "Phiên gửi nối tiếp đã hết hạn" };
      }
      if (rec.offset !== rec.size) {
        return {
          ok: false,
          status: 409,
          error: `File chưa đủ byte (${rec.offset}/${rec.size}) — hãy gửi tiếp phần còn lại`,
          offset: rec.offset,
        };
      }

      if (expectedSha256Override !== undefined && expectedSha256Override !== "") {
        if (!isValidSha256Hex(expectedSha256Override)) {
          return { ok: false, status: 400, error: "Mã SHA-256 kỳ vọng không hợp lệ (cần 64 ký tự hex)" };
        }
        rec.expectedSha256 = expectedSha256Override.toLowerCase();
      }

      rec.status = "verifying";
      rec.checksumStatus = "verifying";
      await writeJsonAtomic(this.metaPath(id), rec);

      const pPath = this.partPath(id);
      const stat = await fsp.stat(pPath).catch(() => null);
      if (!stat || stat.size !== rec.size) {
        return {
          ok: false,
          status: 409,
          error: "Dữ liệu tạm trên đĩa không khớp kích thước file, vui lòng gửi lại",
          offset: stat?.size ?? 0,
        };
      }

      const actualSha256 = await hashFileStreaming(pPath);
      let checksumStatus: ChecksumStatus = "unverified";
      if (rec.expectedSha256) {
        const matched =
          actualSha256.length === rec.expectedSha256.length &&
          crypto.timingSafeEqual(Buffer.from(actualSha256), Buffer.from(rec.expectedSha256));
        checksumStatus = matched ? "verified" : "mismatch";
      }
      rec.checksumStatus = checksumStatus;
      rec.status = checksumStatus === "mismatch" ? "mismatch" : "done";

      return {
        ok: true,
        record: rec,
        partPath: pPath,
        actualSha256,
        ...(rec.expectedSha256 ? { expectedSha256: rec.expectedSha256 } : {}),
        checksumStatus,
      };
    });
  }

  async cleanupMetadataOnly(id: string): Promise<void> {
    this.records.delete(id);
    await fsp.rm(this.metaPath(id), { force: true }).catch(() => undefined);
  }

  async cleanupRecord(id: string): Promise<void> {
    this.records.delete(id);
    await fsp.rm(this.metaPath(id), { force: true }).catch(() => undefined);
    await fsp.rm(this.partPath(id), { force: true }).catch(() => undefined);
  }

  async cancel(
    id: string,
    deviceId: string,
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    if (!isValidUploadId(id)) {
      return { ok: false, status: 404, error: "Mã phiên gửi không hợp lệ" };
    }
    return this.withLock(id, async () => {
      const rec = await this.load(id);
      if (!rec) return { ok: false, status: 404, error: "Không tìm thấy phiên gửi" };
      if (rec.deviceId !== deviceId) {
        return { ok: false, status: 403, error: "Phiên gửi này thuộc về thiết bị khác" };
      }
      await this.cleanupRecord(id);
      return { ok: true };
    });
  }

  async sweepExpired(now = Date.now()): Promise<number> {
    const names = await fsp.readdir(this.uploadsDir).catch(() => [] as string[]);
    let removed = 0;
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -5);
      if (!isValidUploadId(id)) continue;
      const rec = await this.load(id);
      if (!rec || now > rec.expiresAt) {
        await this.cleanupRecord(id);
        removed += 1;
      }
    }
    return removed;
  }
}
