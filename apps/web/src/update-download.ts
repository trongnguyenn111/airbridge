// Tải bản cập nhật theo dòng (streaming) + kiểm chứng SHA-256 tăng dần.
// Không nạp toàn bộ file vào một ArrayBuffer duy nhất như response.blob():
// đọc từng chunk, băm ngay, báo tiến độ thật, hủy được, chặn kích thước bất thường.
// Blob chỉ được ghép sau khi kích thước + digest khớp; lệch là hủy toàn bộ.

import { IncrementalSha256 } from './sha256.js';
import type { ReleaseAsset } from './update-check.js';

/** Trần an toàn cho Setup .exe tải trong app (bản hiện tại ~99 MB). */
export const MAX_UPDATE_DOWNLOAD_BYTES = 512 * 1024 * 1024;

export type UpdateDownloadErrorCode =
  | 'http'
  | 'too-large'
  | 'size-mismatch'
  | 'digest-mismatch'
  | 'aborted'
  | 'network';

export class UpdateDownloadError extends Error {
  readonly code: UpdateDownloadErrorCode;
  constructor(code: UpdateDownloadErrorCode, message: string) {
    super(message);
    this.name = 'UpdateDownloadError';
    this.code = code;
  }
}

export interface UpdateDownloadProgress {
  receivedBytes: number;
  /** Kích thước kỳ vọng từ GitHub API; 0 khi API không báo. */
  totalBytes: number;
  /** 0..100 khi biết totalBytes, null khi chưa biết. */
  percent: number | null;
}

interface ReaderLike {
  read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
  cancel?(reason?: unknown): Promise<void>;
  releaseLock?(): void;
}

export interface UpdateResponseLike {
  ok: boolean;
  status: number;
  body?: { getReader(): ReaderLike } | null;
  blob(): Promise<Blob>;
}

export type UpdateFetchLike = (
  url: string,
  init: { signal?: AbortSignal | undefined },
) => Promise<UpdateResponseLike>;

function progressOf(receivedBytes: number, totalBytes: number): UpdateDownloadProgress {
  return {
    receivedBytes,
    totalBytes,
    percent:
      totalBytes > 0 ? Math.min(100, Math.floor((receivedBytes / totalBytes) * 100)) : null,
  };
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Tải + kiểm chứng một asset Setup.
 * - asset.size > 0: nhận thừa/thiếu byte đều là lỗi, dừng ngay khi thừa.
 * - asset.size = 0: vẫn chặn trần MAX_UPDATE_DOWNLOAD_BYTES.
 * - Trình duyệt không có ReadableStream: fallback blob() nhưng vẫn kiểm
 *   kích thước + băm tăng dần theo lát Blob.
 */
export async function downloadVerifiedUpdate(
  asset: ReleaseAsset,
  options: {
    fetchFn?: UpdateFetchLike;
    signal?: AbortSignal;
    onProgress?: (progress: UpdateDownloadProgress) => void;
    maxBytes?: number;
  } = {},
): Promise<Blob> {
  const maxBytes = options.maxBytes ?? MAX_UPDATE_DOWNLOAD_BYTES;
  if (asset.size > maxBytes) {
    throw new UpdateDownloadError('too-large', 'File cập nhật vượt trần an toàn');
  }
  const fetchFn: UpdateFetchLike =
    options.fetchFn ??
    ((url, init) =>
      fetch(url, init.signal ? { signal: init.signal } : {}) as Promise<UpdateResponseLike>);

  let res: UpdateResponseLike;
  try {
    res = await fetchFn(asset.url, { signal: options.signal });
  } catch (err) {
    if (isAbortError(err) || options.signal?.aborted) {
      throw new UpdateDownloadError('aborted', 'Đã hủy tải bản cập nhật');
    }
    throw new UpdateDownloadError('network', 'Không tải được bản cập nhật');
  }
  if (!res.ok) {
    throw new UpdateDownloadError('http', `Máy chủ tải trả lỗi ${res.status}`);
  }

  const hasher = new IncrementalSha256();
  const parts: Uint8Array[] = [];
  let received = 0;

  const accept = (chunk: Uint8Array): void => {
    received += chunk.byteLength;
    if (received > maxBytes) {
      throw new UpdateDownloadError('too-large', 'File cập nhật vượt trần an toàn');
    }
    if (asset.size > 0 && received > asset.size) {
      throw new UpdateDownloadError('size-mismatch', 'Kích thước file tải về không khớp GitHub');
    }
    hasher.update(chunk);
    parts.push(chunk);
    options.onProgress?.(progressOf(received, asset.size));
  };

  try {
    const reader = res.body?.getReader();
    if (reader) {
      const onAbort = () => void reader.cancel?.().catch(() => undefined);
      options.signal?.addEventListener('abort', onAbort, { once: true });
      try {
      for (;;) {
        if (options.signal?.aborted) {
          await reader.cancel?.().catch(() => undefined);
          throw new UpdateDownloadError('aborted', 'Đã hủy tải bản cập nhật');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) accept(value);
      }
      } finally {
        options.signal?.removeEventListener('abort', onAbort);
        try { reader.releaseLock?.(); } catch { /* reader đã đóng */ }
      }
    } else {
      // Fallback: không có stream — vẫn băm theo lát để UI nhận tiến độ.
      const blob = await res.blob();
      const sliceSize = 1024 * 1024;
      for (let offset = 0; offset < blob.size; offset += sliceSize) {
        if (options.signal?.aborted) {
          throw new UpdateDownloadError('aborted', 'Đã hủy tải bản cập nhật');
        }
        const buf = new Uint8Array(
          await blob.slice(offset, Math.min(blob.size, offset + sliceSize)).arrayBuffer(),
        );
        accept(buf);
      }
      if (blob.size === 0) options.onProgress?.(progressOf(0, asset.size));
    }
  } catch (err) {
    if (err instanceof UpdateDownloadError) throw err;
    if (isAbortError(err) || options.signal?.aborted) {
      throw new UpdateDownloadError('aborted', 'Đã hủy tải bản cập nhật');
    }
    throw new UpdateDownloadError('network', 'Mất kết nối khi tải bản cập nhật');
  }

  if (asset.size > 0 && received !== asset.size) {
    throw new UpdateDownloadError('size-mismatch', 'Kích thước file tải về không khớp GitHub');
  }
  if (hasher.digestHex() !== asset.sha256.toLowerCase()) {
    throw new UpdateDownloadError('digest-mismatch', 'SHA-256 không khớp GitHub');
  }
  options.onProgress?.(progressOf(received, asset.size));
  return new Blob(parts as never[], { type: 'application/octet-stream' });
}
