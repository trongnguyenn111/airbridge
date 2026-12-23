// Gửi thư mục từ web (thiết bị đã ghép đôi, vòng r4):
// - Client chọn thư mục (webkitdirectory) hoặc kéo-thả thư mục, gửi từng file qua upload nối tiếp
//   kèm relativePath ("ThuMucGoc/thu-muc-con/file.txt") + folderBatchId để giữ cấu trúc trên PC.
// - Server ép trần thật theo batch: tối đa FOLDER_UPLOAD_MAX_FILES file và
//   FOLDER_UPLOAD_MAX_TOTAL_BYTES tổng dung lượng; khai báo vượt trần bị từ chối ngay khi tạo batch,
//   từng file init phải khớp khai báo (đếm nguyên tử theo relativePath, retry cùng file không đếm đôi).
// - Đường dẫn tương đối kiểm tra chặt từng đoạn (isSafePathSegment): chặn traversal ../, đường dẫn
//   tuyệt đối, ổ đĩa Windows, backslash, ký tự cấm Windows, tên dành riêng; thư mục đích tạo qua
//   ensureSafeSubdir (lstat từng cấp, chặn symlink có sẵn trỏ ra ngoài thư mục AirBridge).
// - Khách QR KHÔNG dùng đường này: token khách bị hook onRequest chặn 403 khỏi mọi API chủ PC,
//   upload khách vẫn chặn path traversal 400 và giữ nguyên giới hạn phiên khách cũ.
// - Batch chỉ giữ trong bộ nhớ (TTL 24 giờ như phiên nối tiếp): server khởi động lại thì batch mất,
//   file đang gửi dở vẫn hoàn tất đúng cấu trúc nhờ relativePath lưu trong metadata phiên nối tiếp;
//   file chưa init sẽ nhận lỗi rõ ràng và người dùng gửi lại thư mục (batch mới).
import crypto from "node:crypto";
import {
  FOLDER_UPLOAD_MAX_FILES,
  FOLDER_UPLOAD_MAX_PATH_CHARS,
  FOLDER_UPLOAD_MAX_PATH_SEGMENTS,
  FOLDER_UPLOAD_MAX_TOTAL_BYTES,
  type FolderUploadBatchInfo,
} from "@airbridge/shared";
import { isSafePathSegment } from "./inbox.js";

export const FOLDER_BATCH_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ, khớp phiên upload nối tiếp
/** Trần byte UTF-8 cho một đoạn tên thư mục (tên file vẫn qua sanitizeFilename tối đa 200 byte). */
export const FOLDER_MAX_DIR_SEGMENT_BYTES = 120;

export interface ParsedFolderPath {
  /** Đường dẫn tương đối POSIX đã kiểm chứng, vd "Goc/a/file.txt". */
  relativePath: string;
  /** Các đoạn thư mục (không gồm tên file), vd ["Goc", "a"]. */
  dirSegments: string[];
  /** Tên file (đoạn cuối). */
  fileName: string;
}

/**
 * Kiểm chứng đường dẫn tương đối của một file trong thư mục gửi lên.
 * Bắt buộc có ít nhất 2 đoạn (thư mục gốc + tên file) và đoạn cuối phải khớp đúng filename khai báo,
 * để client không thể khai một tên rồi ghi dưới tên khác. Trả null nếu bất kỳ đoạn nào không an toàn.
 */
export function parseFolderRelativePath(raw: unknown, filename: string): ParsedFolderPath | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > FOLDER_UPLOAD_MAX_PATH_CHARS) {
    return null;
  }
  // Chỉ chấp nhận dấu '/' POSIX: backslash, NUL, đường dẫn tuyệt đối và ổ đĩa Windows đều bị chặn.
  if (raw.includes("\\") || raw.includes("\0") || raw.startsWith("/") || /^[a-zA-Z]:/.test(raw)) {
    return null;
  }
  const segments = raw.split("/");
  if (segments.length < 2 || segments.length > FOLDER_UPLOAD_MAX_PATH_SEGMENTS) return null;
  for (const seg of segments) {
    if (!isSafePathSegment(seg)) return null;
  }
  const dirSegments = segments.slice(0, -1);
  for (const seg of dirSegments) {
    if (Buffer.byteLength(seg, "utf8") > FOLDER_MAX_DIR_SEGMENT_BYTES) return null;
  }
  const fileName = segments[segments.length - 1]!;
  // Tên file quá dài sẽ bị sanitizeFilename cắt ngắn làm lệch cấu trúc khai báo: từ chối thẳng.
  if (Buffer.byteLength(fileName, "utf8") > 200) return null;
  if (fileName !== filename) return null;
  return { relativePath: segments.join("/"), dirSegments, fileName };
}

/** Tên thư mục gốc khai báo khi tạo batch phải là đúng một đoạn tên an toàn. */
export function isValidFolderRootName(raw: unknown): raw is string {
  return (
    typeof raw === "string" &&
    isSafePathSegment(raw) &&
    Buffer.byteLength(raw, "utf8") <= FOLDER_MAX_DIR_SEGMENT_BYTES
  );
}

export type FolderBatchError = { ok: false; status: number; error: string };

interface FolderBatch {
  id: string;
  deviceId: string;
  rootName: string;
  declaredFiles: number;
  declaredBytes: number;
  expiresAt: number;
  /** relativePath -> kích thước đã giữ chỗ (retry init cùng file cùng size không đếm đôi). */
  reservations: Map<string, number>;
  reservedBytes: number;
}

/**
 * Sổ batch gửi thư mục trong bộ nhớ. Mọi thao tác đồng bộ (không await giữa kiểm tra và giữ chỗ)
 * nên request song song không thể vượt trần số file/tổng dung lượng đã khai báo.
 */
export class FolderBatchStore {
  private readonly batches = new Map<string, FolderBatch>();
  private readonly ttlMs: number;

  constructor(options: { ttlMs?: number } = {}) {
    this.ttlMs = options.ttlMs ?? FOLDER_BATCH_TTL_MS;
  }

  create(params: {
    deviceId: string;
    rootName: unknown;
    fileCount: unknown;
    totalBytes: unknown;
    now?: number;
  }): { ok: true; data: FolderUploadBatchInfo } | FolderBatchError {
    const now = params.now ?? Date.now();
    this.sweepExpired(now);
    if (!isValidFolderRootName(params.rootName)) {
      return { ok: false, status: 400, error: "Tên thư mục gốc không hợp lệ" };
    }
    if (
      typeof params.fileCount !== "number" ||
      !Number.isSafeInteger(params.fileCount) ||
      params.fileCount < 1
    ) {
      return { ok: false, status: 400, error: "Số file trong thư mục không hợp lệ" };
    }
    if (params.fileCount > FOLDER_UPLOAD_MAX_FILES) {
      return {
        ok: false,
        status: 413,
        error: `Thư mục có quá nhiều file (tối đa ${FOLDER_UPLOAD_MAX_FILES} file mỗi lần gửi)`,
      };
    }
    if (
      typeof params.totalBytes !== "number" ||
      !Number.isSafeInteger(params.totalBytes) ||
      params.totalBytes < 0
    ) {
      return { ok: false, status: 400, error: "Tổng dung lượng thư mục không hợp lệ" };
    }
    if (params.totalBytes > FOLDER_UPLOAD_MAX_TOTAL_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Thư mục vượt tổng dung lượng tối đa ${Math.round(FOLDER_UPLOAD_MAX_TOTAL_BYTES / (1024 * 1024 * 1024))} GB mỗi lần gửi`,
      };
    }
    const batch: FolderBatch = {
      id: crypto.randomUUID(),
      deviceId: params.deviceId,
      rootName: params.rootName,
      declaredFiles: params.fileCount,
      declaredBytes: params.totalBytes,
      expiresAt: now + this.ttlMs,
      reservations: new Map(),
      reservedBytes: 0,
    };
    this.batches.set(batch.id, batch);
    return {
      ok: true,
      data: {
        batchId: batch.id,
        rootName: batch.rootName,
        fileCount: batch.declaredFiles,
        totalBytes: batch.declaredBytes,
        expiresAt: batch.expiresAt,
        limits: {
          maxFiles: FOLDER_UPLOAD_MAX_FILES,
          maxTotalBytes: FOLDER_UPLOAD_MAX_TOTAL_BYTES,
          maxPathSegments: FOLDER_UPLOAD_MAX_PATH_SEGMENTS,
        },
      },
    };
  }

  /**
   * Giữ chỗ cho một file trong batch trước khi tạo phiên nối tiếp.
   * Cùng relativePath + cùng kích thước = retry, không đếm đôi; cùng đường dẫn khác kích thước = xung đột.
   */
  reserve(params: {
    batchId: unknown;
    deviceId: string;
    relativePath: string;
    size: number;
    now?: number;
  }): { ok: true } | FolderBatchError {
    const now = params.now ?? Date.now();
    if (typeof params.batchId !== "string" || !params.batchId) {
      return { ok: false, status: 400, error: "Thiếu mã phiên gửi thư mục" };
    }
    const batch = this.batches.get(params.batchId);
    if (!batch) {
      return {
        ok: false,
        status: 404,
        error: "Phiên gửi thư mục không tồn tại (PC có thể vừa khởi động lại) — hãy gửi lại thư mục",
      };
    }
    if (batch.deviceId !== params.deviceId) {
      return { ok: false, status: 403, error: "Phiên gửi thư mục này thuộc về thiết bị khác" };
    }
    if (now > batch.expiresAt) {
      this.batches.delete(batch.id);
      return { ok: false, status: 410, error: "Phiên gửi thư mục đã hết hạn — hãy gửi lại thư mục" };
    }
    const rootSegment = params.relativePath.split("/")[0];
    if (rootSegment !== batch.rootName) {
      return {
        ok: false,
        status: 400,
        error: "File không thuộc thư mục gốc đã khai báo của phiên gửi này",
      };
    }
    const existing = batch.reservations.get(params.relativePath);
    if (existing !== undefined) {
      if (existing !== params.size) {
        return {
          ok: false,
          status: 409,
          error: "Đường dẫn file trong thư mục bị trùng với kích thước khác",
        };
      }
      return { ok: true };
    }
    if (batch.reservations.size + 1 > batch.declaredFiles) {
      return {
        ok: false,
        status: 413,
        error: `Vượt số file đã khai báo của thư mục (tối đa ${batch.declaredFiles} file)`,
      };
    }
    if (batch.reservedBytes + params.size > batch.declaredBytes) {
      return {
        ok: false,
        status: 413,
        error: "Vượt tổng dung lượng đã khai báo của thư mục",
      };
    }
    batch.reservations.set(params.relativePath, params.size);
    batch.reservedBytes += params.size;
    return { ok: true };
  }

  sweepExpired(now = Date.now()): number {
    let removed = 0;
    for (const [id, batch] of this.batches) {
      if (now > batch.expiresAt) {
        this.batches.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}
