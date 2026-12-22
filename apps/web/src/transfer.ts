// Bộ đo tốc độ truyền file, ước tính thời gian còn lại (ETA) và tìm kiếm clipboard không dấu.

export interface TransferMetrics {
  loaded: number;
  total: number;
  pct: number;
  /** Tốc độ tức thời/trượt (byte/giây). */
  speedBps: number;
  /** Thời gian còn lại ước tính (giây), null nếu chưa đủ mẫu để tính. */
  etaSec: number | null;
}

interface Sample {
  t: number;
  loaded: number;
}

/**
 * Đo tốc độ bằng cửa sổ trượt 2 giây (tránh nhảy loạn như tức thời và nhanh nhạy hơn trung bình toàn cục).
 */
export class TransferMeter {
  private total: number;
  private readonly startTime: number;
  private readonly windowMs: number;
  private readonly samples: Sample[];
  private lastLoaded = 0;

  constructor(total: number, startTimeMs = Date.now(), windowMs = 2000) {
    this.total = Math.max(0, total);
    this.startTime = startTimeMs;
    this.windowMs = windowMs;
    this.samples = [{ t: startTimeMs, loaded: 0 }];
  }

  update(loaded: number, totalOverride?: number, nowMs = Date.now()): TransferMetrics {
    if (totalOverride !== undefined && totalOverride > 0) {
      this.total = totalOverride;
    }
    const safeLoaded = Math.max(this.lastLoaded, Math.max(0, loaded));
    this.lastLoaded = safeLoaded;

    const last = this.samples[this.samples.length - 1];
    if (!last || nowMs > last.t) {
      this.samples.push({ t: nowMs, loaded: safeLoaded });
    } else {
      last.loaded = safeLoaded;
    }

    // Giữ lại ít nhất 1 mẫu mốc nằm sát đầu cửa sổ trượt để delta luôn mượt.
    const cutoff = nowMs - this.windowMs;
    while (this.samples.length > 2 && (this.samples[1]?.t ?? Infinity) <= cutoff) {
      this.samples.shift();
    }

    const base = this.samples[0] ?? { t: this.startTime, loaded: 0 };
    const dtSec = (nowMs - base.t) / 1000;
    const dBytes = safeLoaded - base.loaded;

    let speedBps = 0;
    if (dtSec >= 0.15 && dBytes > 0) {
      speedBps = dBytes / dtSec;
    } else {
      const totalElapsedSec = (nowMs - this.startTime) / 1000;
      if (totalElapsedSec >= 0.15 && safeLoaded > 0) {
        speedBps = safeLoaded / totalElapsedSec;
      }
    }

    const pct = this.total > 0 ? Math.min(100, Math.round((safeLoaded / this.total) * 100)) : 0;
    const remaining = Math.max(0, this.total - safeLoaded);
    const etaSec = speedBps > 0 && this.total > 0 ? remaining / speedBps : null;

    return {
      loaded: safeLoaded,
      total: this.total,
      pct,
      speedBps,
      etaSec,
    };
  }

  finish(nowMs = Date.now()): TransferMetrics {
    const finalBytes = Math.max(this.total, this.lastLoaded);
    const totalElapsedSec = Math.max(0.001, (nowMs - this.startTime) / 1000);
    return {
      loaded: finalBytes,
      total: finalBytes,
      pct: 100,
      speedBps: finalBytes > 0 ? finalBytes / totalElapsedSec : 0,
      etaSec: 0,
    };
  }
}

export function formatBytesValue(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '—';
  return `${formatBytesValue(bps)}/s`;
}

export function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec < 0) return 'Đang ước tính…';
  if (sec === 0) return 'Xong';
  if (sec < 1) return 'còn < 1 giây';
  const totalSec = Math.ceil(sec);
  if (totalSec < 60) return `còn ${totalSec} giây`;
  const mins = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (mins < 60) return remSec > 0 ? `còn ${mins} phút ${remSec} giây` : `còn ${mins} phút`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `còn ${hours} giờ ${remMins} phút` : `còn ${hours} giờ`;
}

function normalizeVietnamese(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

/** Khớp tìm kiếm lịch sử clipboard theo nội dung hoặc thiết bị gửi (không phân biệt hoa/thường/dấu). */
export function matchesClipSearch(item: { text: string; from?: string }, query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const raw = trimmed.toLowerCase();
  const from = item.from ?? '';
  if (item.text.toLowerCase().includes(raw) || from.toLowerCase().includes(raw)) return true;
  const folded = normalizeVietnamese(trimmed);
  return normalizeVietnamese(item.text).includes(folded) || normalizeVietnamese(from).includes(folded);
}
