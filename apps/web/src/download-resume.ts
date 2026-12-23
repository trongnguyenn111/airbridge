// Tải file có tiến độ, phát hiện đứt luồng/thiếu byte và tự động nối tiếp qua HTTP Range + If-Range
// (dùng header Authorization: Bearer, KHÔNG đưa token vào URL).
import { computeBackoffMs, type BackoffOptions } from './backoff.js';
import { ApiError, createNetworkError, httpStatusMessage, isBrowserOffline } from './errors.js';
import { IncrementalSha256, isValidSha256Hex } from './sha256.js';
import { TransferMeter, type TransferMetrics } from './transfer.js';

export class TransferCancelledError extends Error {
  constructor(message = 'Đã hủy truyền file') {
    super(message);
    this.name = 'TransferCancelledError';
  }
}

export interface ParsedContentRange {
  start: number;
  end: number;
  total: number;
}

/** Phân tích header Content-Range dạng "bytes start-end/total". Trả null nếu không khớp. */
export function parseContentRangeHeader(header: string | null): ParsedContentRange | null {
  if (!header) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim());
  if (!match || !match[1] || !match[2] || !match[3]) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(total) ||
    start > end ||
    end >= total
  ) {
    return null;
  }
  return { start, end, total };
}

export interface DownloadProgressInfo extends TransferMetrics {
  /** Số lần đã tự nối tiếp do đứt kết nối (0 = chưa phải nối lại). */
  resumeAttempt: number;
  /** Thông báo ngắn khi đang chờ tự nối tiếp, undefined khi đang tải bình thường. */
  statusNote?: string;
}

export interface ResumableDownloadOptions {
  url: string;
  token?: string | null;
  expectedSize: number;
  /** Mã SHA-256 kỳ vọng (nếu đã biết từ danh sách file; server cũng có thể gửi qua header X-AirBridge-SHA256). */
  expectedSha256?: string;
  onProgress?: (info: DownloadProgressInfo) => void;
  signal?: AbortSignal;
  maxResumeAttempts?: number;
  backoff?: BackoffOptions;
  /** Cho phép inject fetch/sleep giả trong unit test. */
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface ResumableDownloadResult {
  chunks: Uint8Array[];
  totalBytes: number;
  contentType: string;
  resumedCount: number;
  sha256: string;
  expectedSha256?: string;
  checksumStatus: 'verified' | 'mismatch' | 'unverified';
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new TransferCancelledError('Đã hủy tải xuống'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new TransferCancelledError('Đã hủy tải xuống'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbortLike(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof TransferCancelledError) return true;
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Tải file theo từng đoạn stream. Nếu mất kết nối giữa chừng hoặc luồng kết thúc sớm (thiếu byte),
 * tự động thử nối tiếp với Range + If-Range (ETag) kèm exponential backoff; nếu file trên PC đã đổi
 * (server trả 200 thay vì 206) thì tự tải lại sạch từ byte 0.
 */
export async function downloadResumable(
  options: ResumableDownloadOptions,
): Promise<ResumableDownloadResult> {
  const {
    url,
    token,
    expectedSize,
    expectedSha256: initialExpectedSha256,
    onProgress,
    signal,
    maxResumeAttempts = 5,
    backoff = { baseMs: 800, maxMs: 8000 },
    fetchImpl = fetch,
    sleepImpl = defaultSleep,
  } = options;

  if (signal?.aborted) {
    throw new TransferCancelledError('Đã hủy tải xuống');
  }

  let meter = new TransferMeter(expectedSize);
  let hasher = new IncrementalSha256();
  let expectedSha256 = isValidSha256Hex(initialExpectedSha256)
    ? initialExpectedSha256.toLowerCase()
    : undefined;
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let total = Math.max(0, expectedSize);
  let contentType = 'application/octet-stream';
  let etag: string | null = null;
  let resumeAttempt = 0;
  let totalResumed = 0;
  let lastEmit = 0;

  const finalizeChecksum = (): {
    sha256: string;
    expectedSha256?: string;
    checksumStatus: 'verified' | 'mismatch' | 'unverified';
  } => {
    const actual = hasher.digestHex();
    if (!expectedSha256) {
      return { sha256: actual, checksumStatus: 'unverified' };
    }
    return {
      sha256: actual,
      expectedSha256,
      checksumStatus: actual === expectedSha256 ? 'verified' : 'mismatch',
    };
  };

  const emitProgress = (metrics: TransferMetrics, statusNote?: string) => {
    onProgress?.({ ...metrics, resumeAttempt, ...(statusNote ? { statusNote } : {}) });
  };

  emitProgress(meter.update(0, expectedSize));

  try {
    while (true) {
      if (signal?.aborted) throw new TransferCancelledError('Đã hủy tải xuống');

      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (loaded > 0) {
        headers.Range = `bytes=${loaded}-`;
        if (etag) headers['If-Range'] = etag;
      }

      let res: Response;
      try {
        res = await fetchImpl(url, { headers, ...(signal ? { signal } : {}) });
      } catch (err) {
        if (isAbortLike(err, signal)) {
          throw new TransferCancelledError('Đã hủy tải xuống');
        }
        if (resumeAttempt < maxResumeAttempts) {
          resumeAttempt += 1;
          totalResumed += 1;
          const waitMs = computeBackoffMs(resumeAttempt, backoff);
          emitProgress(
            meter.update(loaded, total),
            `Mất kết nối — đang nối lại (lần ${resumeAttempt}/${maxResumeAttempts})…`,
          );
          await sleepImpl(waitMs, signal);
          continue;
        }
        throw createNetworkError('download', isBrowserOffline());
      }

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
        const msg = httpStatusMessage(res.status, body?.error ?? body?.message);
        const apiErr = new ApiError(msg, { status: res.status });
        if (apiErr.retryable && resumeAttempt < maxResumeAttempts) {
          resumeAttempt += 1;
          totalResumed += 1;
          const waitMs = computeBackoffMs(resumeAttempt, backoff);
          emitProgress(
            meter.update(loaded, total),
            `Máy chủ tạm bận — thử nối tiếp (lần ${resumeAttempt}/${maxResumeAttempts})…`,
          );
          await sleepImpl(waitMs, signal);
          continue;
        }
        throw apiErr;
      }

      const respEtag = res.headers.get('ETag');
      const respType = res.headers.get('Content-Type');
      const respSha = res.headers.get('X-AirBridge-SHA256');
      if (respType) contentType = respType;
      if (!expectedSha256 && isValidSha256Hex(respSha)) {
        expectedSha256 = respSha.toLowerCase();
      }

      if (loaded > 0 && res.status === 206) {
        const parsedRange = parseContentRangeHeader(res.headers.get('Content-Range'));
        if (!parsedRange || parsedRange.start !== loaded) {
          throw new ApiError('Máy chủ trả phạm vi nối tiếp không khớp, vui lòng tải lại từ đầu.', {
            status: 416,
            retryable: false,
          });
        }
        total = parsedRange.total;
        if (respEtag) etag = respEtag;
      } else {
        // Phản hồi 200 OK (lần đầu, hoặc file trên PC vừa đổi khiến If-Range không khớp -> tải lại sạch từ đầu).
        if (loaded > 0) {
          chunks.length = 0;
          loaded = 0;
          meter = new TransferMeter(expectedSize);
          hasher = new IncrementalSha256();
          if (isValidSha256Hex(respSha)) {
            expectedSha256 = respSha.toLowerCase();
          }
        }
        const headerLen = Number(res.headers.get('Content-Length') ?? 0);
        if (Number.isFinite(headerLen) && headerLen >= 0) {
          total = headerLen > 0 ? headerLen : res.headers.has('Content-Length') ? 0 : expectedSize;
        }
        if (respEtag) etag = respEtag;
      }

      if (!res.body) {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > 0) {
          chunks.push(buf);
          hasher.update(buf);
          loaded += buf.byteLength;
        }
        if (total > 0 && loaded < total) {
          if (resumeAttempt < maxResumeAttempts) {
            resumeAttempt += 1;
            totalResumed += 1;
            const waitMs = computeBackoffMs(resumeAttempt, backoff);
            emitProgress(
              meter.update(loaded, total),
              `Luồng bị cắt sớm — đang nối tiếp (lần ${resumeAttempt}/${maxResumeAttempts})…`,
            );
            await sleepImpl(waitMs, signal);
            continue;
          }
          throw createNetworkError('download', false);
        }
        emitProgress(meter.finish());
        return {
          chunks,
          totalBytes: loaded,
          contentType,
          resumedCount: totalResumed,
          ...finalizeChecksum(),
        };
      }

      const reader = res.body.getReader();
      let streamInterrupted = false;
      let bytesInSegment = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            chunks.push(value);
            hasher.update(value);
            loaded += value.byteLength;
            bytesInSegment += value.byteLength;
            // Khi đã nhận thêm dữ liệu mới sau khi nối lại, reset đếm lỗi liên tiếp.
            if (resumeAttempt > 0 && bytesInSegment > 0) {
              resumeAttempt = 0;
            }
            const now = Date.now();
            if (now - lastEmit >= 80 || (total > 0 && loaded >= total)) {
              lastEmit = now;
              emitProgress(meter.update(loaded, total, now));
            }
          }
        }
      } catch (err) {
        await reader.cancel().catch(() => undefined);
        if (isAbortLike(err, signal)) {
          throw new TransferCancelledError('Đã hủy tải xuống');
        }
        streamInterrupted = true;
      } finally {
        reader.releaseLock();
      }

      const incomplete = total > 0 && loaded < total;
      if (streamInterrupted || incomplete) {
        if (resumeAttempt < maxResumeAttempts) {
          resumeAttempt += 1;
          totalResumed += 1;
          const waitMs = computeBackoffMs(resumeAttempt, backoff);
          emitProgress(
            meter.update(loaded, total),
            loaded > 0
              ? `Đứt kết nối — đang nối tiếp từ ${Math.round((loaded / Math.max(1, total)) * 100)}% (lần ${resumeAttempt}/${maxResumeAttempts})…`
              : `Mất kết nối — đang thử lại (lần ${resumeAttempt}/${maxResumeAttempts})…`,
          );
          await sleepImpl(waitMs, signal);
          continue;
        }
        throw createNetworkError('download', isBrowserOffline());
      }

      emitProgress(meter.finish());
      return {
        chunks,
        totalBytes: loaded,
        contentType,
        resumedCount: totalResumed,
        ...finalizeChecksum(),
      };
    }
  } catch (err) {
    // Giải phóng bộ nhớ các mảnh đã tải ngay lập tức khi hủy hoặc lỗi.
    chunks.length = 0;
    throw err;
  }
}
