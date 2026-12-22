// Logic thuần hỗ trợ UX ghép đôi: đếm ngược thời gian hiệu lực PIN và nhận diện lỗi hết hạn/bị hủy.

export const DEFAULT_PIN_TTL_MS = 60_000;

export interface PairingCountdown {
  remainingSec: number;
  totalSec: number;
  /** Phần trăm thời gian còn lại (0..100) cho thanh đếm ngược. */
  progressPct: number;
  isExpired: boolean;
  /** Sắp hết hạn (<= 15 giây) để đổi màu cảnh báo. */
  isUrgent: boolean;
  /** Định dạng mm:ss, ví dụ "01:00", "00:45", "00:00". */
  formatted: string;
}

export function formatCountdownClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getPairingCountdown(
  expiresAt: string | number | undefined,
  nowMs: number,
  ttlMs = DEFAULT_PIN_TTL_MS,
): PairingCountdown | null {
  if (expiresAt === undefined) return null;
  const expiresMs = typeof expiresAt === 'number' ? expiresAt : new Date(expiresAt).getTime();
  if (!Number.isFinite(expiresMs)) return null;

  const safeTtlMs = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_PIN_TTL_MS;
  const remainingMs = Math.max(0, expiresMs - nowMs);
  const remainingSec = remainingMs === 0 ? 0 : Math.ceil(remainingMs / 1000);
  const totalSec = Math.max(1, Math.round(safeTtlMs / 1000));
  const progressPct =
    remainingMs === 0 ? 0 : Math.min(100, Math.max(0, Math.round((remainingMs / safeTtlMs) * 100)));
  const isExpired = remainingMs <= 0;
  const isUrgent = !isExpired && remainingSec <= 15;

  return {
    remainingSec,
    totalSec,
    progressPct,
    isExpired,
    isUrgent,
    formatted: formatCountdownClock(remainingSec),
  };
}

/** Nhận diện lỗi ghép đôi do PIN hết hạn hoặc bị khóa sau nhiều lần nhập sai. */
export function isExpiredPinError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('hết hạn') ||
    lower.includes('bị hủy') ||
    lower.includes('410') ||
    lower.includes('429')
  );
}
