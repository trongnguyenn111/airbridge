// Đo tốc độ LAN thật (Round E): payload giới hạn 8 MiB mỗi chiều, không ghi đĩa.
// Số Mbps tính từ byte thật đếm được và thời gian thật đo trên thiết bị này.

export const SPEED_TEST_BYTES = 8 * 1024 * 1024;
export const SPEED_TEST_MIN_BYTES = 64 * 1024;
export const SPEED_TEST_MAX_BYTES = 8 * 1024 * 1024;

export function clampSpeedTestBytes(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : NaN;
  if (!Number.isFinite(n)) return SPEED_TEST_BYTES;
  return Math.max(SPEED_TEST_MIN_BYTES, Math.min(SPEED_TEST_MAX_BYTES, Math.floor(n)));
}

/** Mbps từ byte thật / thời gian thật; 0 khi chưa đo được. */
export function mbpsFromBytes(bytes: number, elapsedMs: number): number {
  if (bytes <= 0 || elapsedMs <= 0) return 0;
  return (bytes * 8) / (elapsedMs / 1000) / 1_000_000;
}

export function formatMbps(mbps: number): string {
  if (!Number.isFinite(mbps) || mbps <= 0) return '—';
  return mbps >= 100 ? `${Math.round(mbps)} Mbps` : `${mbps.toFixed(1)} Mbps`;
}
