// Upload theo đoạn nối tiếp (Resumable Chunked Upload) + kiểm tra SHA-256 cuối file.
// - Không nạp cả file lớn vào RAM: đọc từng đoạn File.slice (mặc định 2 MB) và băm cuốn chiếu IncrementalSha256.
// - Đứt mạng giữa chừng -> backoff, hỏi server offset thực tế trên đĩa (GET /api/uploads/:id) rồi gửi tiếp.
// - Lưu metadata phiên gửi dở (chỉ fingerprint tên/size/mtime + uploadId, KHÔNG lưu dữ liệu file) để khôi phục sau reload.
// - File lớn vượt ngưỡng di động (256 MB trên iPhone Safari) bỏ qua tính SHA-256 client để tiết kiệm RAM/pin;
//   server vẫn luôn tính SHA-256 theo luồng và trả về.
import { computeBackoffMs, type BackoffOptions } from './backoff.js';
import { TransferCancelledError } from './download-resume.js';
import { ApiError, createNetworkError, httpStatusMessage, isBrowserOffline } from './errors.js';
import { getClientSha256MaxBytes, IncrementalSha256 } from './sha256.js';
import { interpretSavedReceipt, TransferMeter, type TransferMetrics } from './transfer.js';

export const RESUMABLE_STORAGE_KEY = 'airbridge_resumable_uploads';
export const DEFAULT_UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Chunk thích ứng theo dung lượng: file nhỏ giữ 2 MiB để nối tiếp mịn;
 * video lớn dùng 4–8 MiB để giảm số request + số lần fsync metadata trên PC.
 * Trần 8 MiB khớp RESUMABLE_MAX_CHUNK_BYTES phía server.
 */
export function chooseUploadChunkBytes(fileSize: number): number {
  if (!Number.isFinite(fileSize) || fileSize < 32 * 1024 * 1024) return DEFAULT_UPLOAD_CHUNK_BYTES;
  if (fileSize < 128 * 1024 * 1024) return 4 * 1024 * 1024;
  return 8 * 1024 * 1024;
}

export type UploadChecksumStatus = 'verifying' | 'verified' | 'mismatch' | 'unverified';

export interface ResumableUploadProgress extends TransferMetrics {
  phase: 'uploading' | 'verifying';
  resumedCount: number;
  statusNote?: string;
}

export class ChecksumMismatchError extends ApiError {
  readonly expectedSha256: string;
  readonly actualSha256: string;
  readonly inboxItem?: unknown;

  constructor(
    message: string,
    details: { expectedSha256: string; actualSha256: string; inboxItem?: unknown },
  ) {
    super(message, { status: 422, kind: 'http', retryable: false });
    this.name = 'ChecksumMismatchError';
    this.expectedSha256 = details.expectedSha256;
    this.actualSha256 = details.actualSha256;
    this.inboxItem = details.inboxItem;
  }
}

interface StoredResumeEntry {
  uploadId: string;
  chunkSize: number;
  expiresAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getStorage(custom?: StorageLike | null): StorageLike | null {
  if (custom !== undefined) return custom;
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function fileResumeFingerprint(
  file: { name: string; size: number; lastModified?: number },
  relativePath?: string,
): string {
  // File cùng tên/size/mtime ở hai thư mục con khác nhau phải là hai phiên nối tiếp riêng.
  return relativePath
    ? `${relativePath}:${file.size}:${file.lastModified ?? 0}`
    : `${file.name}:${file.size}:${file.lastModified ?? 0}`;
}

function loadResumeMap(storage?: StorageLike | null): Record<string, StoredResumeEntry> {
  const store = getStorage(storage);
  if (!store) return {};
  try {
    const raw = store.getItem(RESUMABLE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, StoredResumeEntry>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const clean: Record<string, StoredResumeEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.uploadId === 'string' && typeof v.expiresAt === 'number' && v.expiresAt > now) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function saveResumeEntry(
  fingerprint: string,
  entry: StoredResumeEntry | null,
  storage?: StorageLike | null,
): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    const map = loadResumeMap(store);
    if (entry === null) {
      delete map[fingerprint];
    } else {
      map[fingerprint] = entry;
      const keys = Object.keys(map);
      if (keys.length > 30) {
        delete map[keys[0]!];
      }
    }
    store.setItem(RESUMABLE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* bỏ qua khi trình duyệt chặn storage */
  }
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new TransferCancelledError('Đã hủy tải lên'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new TransferCancelledError('Đã hủy tải lên'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function waitForOnline(signal?: AbortSignal, timeoutMs = 120_000): Promise<void> {
  const w = globalThis as { navigator?: { onLine?: boolean }; addEventListener?: (type: string, listener: () => void) => void; removeEventListener?: (type: string, listener: () => void) => void };
  if (w.navigator?.onLine !== false || !w.addEventListener) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => { cleanup(); resolve(); };
    const timer = setTimeout(done, timeoutMs);
    const onAbort = () => { cleanup(); reject(new TransferCancelledError('Đã hủy tải lên')); };
    const cleanup = () => { clearTimeout(timer); w.removeEventListener?.('online', done); signal?.removeEventListener('abort', onAbort); };
    w.addEventListener?.('online', done);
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

export interface ResumableUploadOptions {
  file: File;
  /** Đường dẫn tương đối khi gửi thư mục (r4), vd "Goc/con/file.txt". */
  relativePath?: string;
  /** Batch gửi thư mục server cấp (bắt buộc đi cùng relativePath). */
  folderBatchId?: string;
  token?: string | null;
  baseUrl?: string;
  chunkSize?: number;
  kind?: 'upload' | 'camera' | 'paste';
  /** Ngưỡng tối đa tính SHA-256 trên client (mặc định 256 MB mobile / 512 MB desktop). */
  maxClientHashBytes?: number;
  /** Cho phép truyền trước hash (chủ yếu dùng trong test sai checksum). */
  expectedSha256Override?: string;
  onProgress?: (info: ResumableUploadProgress) => void;
  signal?: AbortSignal;
  maxResumeAttempts?: number;
  backoff?: BackoffOptions;
  storage?: StorageLike | null;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface ResumableUploadResult<TFile = unknown> {
  files: TFile[];
  sha256: string;
  checksumStatus: UploadChecksumStatus;
  resumedCount: number;
  clientHashSkipped: boolean;
  /** true chỉ khi server xác nhận đã ghi xong (receipt) — UI mới được hiện "Đã lưu trên PC". */
  savedOnPc: boolean;
  savedPath?: string;
}

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export async function uploadFileResumable<TFile = unknown>(
  options: ResumableUploadOptions,
): Promise<ResumableUploadResult<TFile>> {
  const {
    file,
    relativePath,
    folderBatchId,
    token,
    baseUrl = '',
    chunkSize: requestedChunkSize = chooseUploadChunkBytes(file.size),
    kind = 'upload',
    maxClientHashBytes = getClientSha256MaxBytes(),
    expectedSha256Override,
    onProgress,
    signal,
    maxResumeAttempts = 30,
    backoff = { baseMs: 800, maxMs: 15000 },
    storage,
    fetchImpl = fetch,
    sleepImpl = defaultSleep,
  } = options;

  if (signal?.aborted) throw new TransferCancelledError('Đã hủy tải lên');

  const authHeaders: Record<string, string> = {};
  if (token) authHeaders.Authorization = `Bearer ${token}`;

  const fingerprint = fileResumeFingerprint(file, relativePath);
  const meter = new TransferMeter(file.size);
  let uploadId = '';
  let chunkSize = requestedChunkSize;
  let offset = 0;
  let resumeAttempt = 0;
  let totalResumed = 0;

  const emit = (
    loaded: number,
    phase: 'uploading' | 'verifying' = 'uploading',
    statusNote?: string,
  ) => {
    const metrics = meter.update(loaded, file.size);
    onProgress?.({
      ...metrics,
      phase,
      resumedCount: totalResumed,
      ...(statusNote ? { statusNote } : {}),
    });
  };

  emit(0, 'uploading');

  // 1. Thử khôi phục phiên gửi dở trước đó (nếu còn hiệu lực trên server).
  const savedMap = loadResumeMap(storage);
  const existing = savedMap[fingerprint];
  if (existing) {
    try {
      const checkRes = await fetchImpl(`${baseUrl}/api/uploads/${encodeURIComponent(existing.uploadId)}`, {
        headers: authHeaders,
        ...(signal ? { signal } : {}),
      });
      if (checkRes.ok) {
        const body = (await checkRes.json()) as Envelope<{
          uploadId: string;
          offset: number;
          size: number;
          chunkSize: number;
          status: string;
          expiresAt: number;
          relativePath?: string;
        }>;
        if (
          body.ok &&
          body.data &&
          body.data.status === 'uploading' &&
          body.data.size === file.size &&
          // Phiên cũ phải cùng đích thư mục; lệch đường dẫn thì tạo phiên mới thay vì ghi nhầm chỗ.
          (body.data.relativePath ?? undefined) === (relativePath ?? undefined)
        ) {
          uploadId = body.data.uploadId;
          offset = Math.min(file.size, Math.max(0, body.data.offset));
          chunkSize = body.data.chunkSize || requestedChunkSize;
          if (offset > 0) {
            totalResumed += 1;
            emit(offset, 'uploading', `Khôi phục gửi tiếp từ ${Math.round((offset / Math.max(1, file.size)) * 100)}%…`);
          }
        }
      } else if (checkRes.status === 404 || checkRes.status === 410) {
        saveResumeEntry(fingerprint, null, storage);
      }
    } catch (err) {
      if (isAbortLike(err, signal)) throw new TransferCancelledError('Đã hủy tải lên');
    }
  }

  // 2. Nếu chưa có phiên cũ hợp lệ -> khởi tạo phiên mới.
  if (!uploadId) {
    let initRes: Response | null = null;
    for (let attempt = 0; attempt <= maxResumeAttempts && !initRes; attempt += 1) {
    try {
      initRes = await fetchImpl(`${baseUrl}/api/uploads/init`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          ...(relativePath ? { relativePath, folderBatchId } : {}),
          size: file.size,
          mime: file.type || 'application/octet-stream',
          chunkSize: requestedChunkSize,
          kind,
        }),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      if (isAbortLike(err, signal)) throw new TransferCancelledError('Đã hủy tải lên');
      if (attempt >= maxResumeAttempts) throw createNetworkError('upload', isBrowserOffline());
      emit(0, 'uploading', `Đứt mạng — đang thử kết nối lại (lần ${attempt + 1}/${maxResumeAttempts})…`);
      await waitForOnline(signal);
      await sleepImpl(computeBackoffMs(attempt + 1, backoff), signal);
    }
    }
    if (!initRes) throw createNetworkError('upload', isBrowserOffline());
    const initBody = (await initRes.json().catch(() => null)) as Envelope<{
      uploadId: string;
      chunkSize: number;
      offset: number;
      expiresAt: number;
    }> | null;
    if (!initRes.ok || !initBody?.ok || !initBody.data) {
      throw new ApiError(httpStatusMessage(initRes.status, initBody?.error), { status: initRes.status });
    }
    uploadId = initBody.data.uploadId;
    chunkSize = initBody.data.chunkSize;
    offset = initBody.data.offset;
    saveResumeEntry(fingerprint, { uploadId, chunkSize, expiresAt: initBody.data.expiresAt }, storage);
  }

  // 3. Chuẩn bị băm SHA-256 cuốn chiếu (chỉ khi file <= giới hạn client để tránh đơ Safari với file nhiều GB).
  const shouldHashOnClient = !expectedSha256Override && file.size <= maxClientHashBytes;
  const clientHashSkipped = !expectedSha256Override && !shouldHashOnClient;
  const hasher = shouldHashOnClient ? new IncrementalSha256() : null;
  let hashedUpTo = 0;

  async function ensureHashedUpTo(targetByte: number): Promise<void> {
    if (!hasher || hashedUpTo >= targetByte) return;
    const step = 1024 * 1024;
    while (hashedUpTo < targetByte) {
      if (signal?.aborted) throw new TransferCancelledError('Đã hủy tải lên');
      const end = Math.min(targetByte, hashedUpTo + step);
      const buf = new Uint8Array(await file.slice(hashedUpTo, end).arrayBuffer());
      hasher.update(buf);
      hashedUpTo = end;
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }

  try {
    // Nếu nối tiếp từ phiên trước (offset > 0), băm phần đầu đã lên server theo từng mảnh 1 MB.
    if (offset > 0 && hasher) {
      await ensureHashedUpTo(offset);
    }

    // 4. Gửi tuần tự từng chunk, tự đồng bộ offset & nối tiếp khi mất mạng.
    while (offset < file.size) {
      if (signal?.aborted) throw new TransferCancelledError('Đã hủy tải lên');
      const end = Math.min(file.size, offset + chunkSize);
      const chunkBytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());

      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}/api/uploads/${encodeURIComponent(uploadId)}/chunk`, {
          method: 'PUT',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/octet-stream',
            'X-Chunk-Offset': String(offset),
          },
          body: chunkBytes,
          ...(signal ? { signal } : {}),
        });
      } catch (err) {
        if (isAbortLike(err, signal)) throw new TransferCancelledError('Đã hủy tải lên');
        if (resumeAttempt < maxResumeAttempts) {
          resumeAttempt += 1;
          totalResumed += 1;
          const waitMs = computeBackoffMs(resumeAttempt, backoff);
          emit(
            offset,
            'uploading',
            `Đứt mạng — đang nối tiếp từ ${Math.round((offset / Math.max(1, file.size)) * 100)}% (lần ${resumeAttempt}/${maxResumeAttempts})…`,
          );
          await waitForOnline(signal);
          await sleepImpl(waitMs, signal);
          // Hỏi lại server offset thực tế trên đĩa trước khi gửi tiếp.
          try {
            const syncRes = await fetchImpl(`${baseUrl}/api/uploads/${encodeURIComponent(uploadId)}`, {
              headers: authHeaders,
              ...(signal ? { signal } : {}),
            });
            if (syncRes.ok) {
              const syncBody = (await syncRes.json()) as Envelope<{ offset: number }>;
              if (syncBody.ok && syncBody.data && typeof syncBody.data.offset === 'number') {
                offset = syncBody.data.offset;
              }
            }
          } catch {
            /* sẽ thử lại ở vòng sau */
          }
          continue;
        }
        throw createNetworkError('upload', isBrowserOffline());
      }

      const body = (await res.json().catch(() => null)) as Envelope<{ offset?: number }> | null;

      if (res.status === 409 && typeof body?.data?.offset === 'number') {
        offset = body.data.offset;
        emit(offset, 'uploading', 'Đang đồng bộ vị trí nối tiếp với PC…');
        continue;
      }

      if (!res.ok || body?.ok === false) {
        const apiErr = new ApiError(httpStatusMessage(res.status, body?.error), { status: res.status });
        if (apiErr.retryable && resumeAttempt < maxResumeAttempts) {
          resumeAttempt += 1;
          totalResumed += 1;
          const waitMs = computeBackoffMs(resumeAttempt, backoff);
          emit(
            offset,
            'uploading',
            `Máy chủ tạm bận — thử nối tiếp (lần ${resumeAttempt}/${maxResumeAttempts})…`,
          );
          await sleepImpl(waitMs, signal);
          continue;
        }
        throw apiErr;
      }

      // Chỉ cập nhật hasher khi chunk đã ghi thành công và khớp đúng mốc nối tiếp.
      if (hasher && hashedUpTo === offset) {
        hasher.update(chunkBytes);
        hashedUpTo = end;
      }
      offset = body?.data?.offset ?? end;
      resumeAttempt = 0;
      emit(offset, 'uploading');
    }

    // 5. Giai đoạn kiểm tra file nguyên vẹn cuối file.
    emit(file.size, 'verifying', '🔍 Đang kiểm tra file nguyên vẹn…');
    if (hasher && hashedUpTo < file.size) {
      await ensureHashedUpTo(file.size);
    }
    const expectedSha256 = expectedSha256Override ?? (hasher ? hasher.digestHex() : undefined);

    let completeRes: Response | null = null;
    let completeNetworkFailed = false;
    for (let attempt = 0; attempt <= 5 && !completeRes; attempt += 1) {
    try {
      completeRes = await fetchImpl(`${baseUrl}/api/uploads/${encodeURIComponent(uploadId)}/complete`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(expectedSha256 ? { expectedSha256 } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      if (isAbortLike(err, signal)) throw new TransferCancelledError('Đã hủy tải lên');
      completeNetworkFailed = true;
      if (attempt >= 5) throw createNetworkError('upload', isBrowserOffline());
      emit(file.size, 'verifying', `Đứt mạng lúc chốt file — đang thử lại (lần ${attempt + 1}/5)…`);
      await waitForOnline(signal);
      await sleepImpl(computeBackoffMs(attempt + 1, backoff), signal);
    }
    }
    if (!completeRes) throw createNetworkError('upload', isBrowserOffline());
    // Complete không idempotent: đứt mạng rồi 404/410 nghĩa là lần trước có thể đã chốt xong.
    // Không báo thành công giả — báo kiểm tra Hộp thư.
    if (completeNetworkFailed && (completeRes.status === 404 || completeRes.status === 410)) {
      saveResumeEntry(fingerprint, null, storage);
      throw new ApiError('Mất mạng lúc chốt file — file có thể đã lưu trên PC, hãy kiểm tra Hộp thư trước khi gửi lại.', { status: completeRes.status });
    }

    const completeBody = (await completeRes.json().catch(() => null)) as Envelope<{
      files?: TFile[];
      sha256?: string;
      checksumStatus?: UploadChecksumStatus;
      expectedSha256?: string;
      actualSha256?: string;
      inboxItem?: unknown;
    }> | null;

    saveResumeEntry(fingerprint, null, storage);

    if (completeRes.status === 422 && completeBody?.data?.checksumStatus === 'mismatch') {
      throw new ChecksumMismatchError(
        completeBody.error || 'File bị lỗi khi gửi — máy tính đã giữ riêng để bạn kiểm tra (không tự xóa).',
        {
          expectedSha256: completeBody.data.expectedSha256 ?? expectedSha256 ?? '',
          actualSha256: completeBody.data.actualSha256 ?? '',
          inboxItem: completeBody.data.inboxItem,
        },
      );
    }

    if (!completeRes.ok || !completeBody?.ok || !completeBody.data) {
      throw new ApiError(httpStatusMessage(completeRes.status, completeBody?.error), {
        status: completeRes.status,
      });
    }

    onProgress?.({
      ...meter.finish(),
      phase: 'verifying',
      resumedCount: totalResumed,
    });

    const verdict = interpretSavedReceipt(completeBody.data);
    return {
      files: completeBody.data.files ?? [],
      sha256: completeBody.data.sha256 ?? expectedSha256 ?? '',
      checksumStatus: completeBody.data.checksumStatus ?? (expectedSha256 ? 'verified' : 'unverified'),
      resumedCount: totalResumed,
      clientHashSkipped,
      savedOnPc: verdict.savedOnPc,
      ...(verdict.savedPath ? { savedPath: verdict.savedPath } : {}),
    };
  } catch (err) {
    if (err instanceof TransferCancelledError && uploadId) {
      saveResumeEntry(fingerprint, null, storage);
      void fetchImpl(`${baseUrl}/api/uploads/${encodeURIComponent(uploadId)}`, {
        method: 'DELETE',
        headers: authHeaders,
      }).catch(() => undefined);
    }
    throw err;
  }
}
