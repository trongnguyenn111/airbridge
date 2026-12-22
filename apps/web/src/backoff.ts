// Thuật toán exponential backoff + jitter thuần (không phụ thuộc DOM để dễ kiểm thử đơn vị).

export interface BackoffOptions {
  baseMs?: number;
  maxMs?: number;
  factor?: number;
  jitterRatio?: number;
  random?: () => number;
}

/** Tính thời gian chờ backoff theo cấp số nhân (mặc định 1s → 2s → 4s → … tối đa 30s) kèm jitter. */
export function computeBackoffMs(attempt: number, opts: BackoffOptions = {}): number {
  const baseMs = opts.baseMs ?? 1000;
  const maxMs = opts.maxMs ?? 30_000;
  const factor = opts.factor ?? 2;
  const jitterRatio = opts.jitterRatio ?? 0.2;
  const rand = opts.random ?? Math.random;
  const step = Math.max(0, attempt - 1);
  const raw = Math.min(maxMs, baseMs * Math.pow(factor, step));
  const jitter = raw * jitterRatio * (rand() * 2 - 1);
  return Math.max(baseMs, Math.min(maxMs, Math.round(raw + jitter)));
}
