// Giải phóng iPhone an toàn (Safe Offload): chỉ tính media đã có bản
// checksum-verified trên PC. Không tự xoá iPhone, không tính file cách ly,
// sai checksum, file khách/desktop gửi ngược, hay bản trùng SHA hai lần.

export interface SafeOffloadItem {
  id: string;
  kind: string;
  title: string;
  at: string;
  from: string;
  source?: string;
  category?: string;
  relativePath?: string;
  size?: number;
  sha256?: string;
  checksumStatus?: string;
  quarantined?: boolean;
  dangerous?: boolean;
  isDuplicate?: boolean;
  targetDeviceId?: string;
  convertedFrom?: string;
  heicStatus?: string;
}

export interface SafeOffloadGroup {
  count: number;
  bytes: number;
}

export interface SafeOffloadSummary {
  /** File đủ điều kiện, đã khử trùng SHA-256. */
  items: SafeOffloadItem[];
  count: number;
  /** Dung lượng duy nhất có thể giải phóng nếu xoá đúng các file này trên iPhone. */
  reclaimableBytes: number;
  screenshots: SafeOffloadGroup;
  largeVideos: SafeOffloadGroup;
  /** Bản gửi trùng SHA bị loại khỏi tổng để không thổi số. */
  duplicateCopies: SafeOffloadGroup;
  /** Media nhìn giống đủ điều kiện nhưng bị loại vì chưa verified/an toàn. */
  excludedCount: number;
}

export const LARGE_VIDEO_BYTES = 100 * 1024 * 1024;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const SCREENSHOT_RE = /(screenshot|screen[ _-]?shot|ảnh chụp màn hình|anh chup man hinh|chụp màn hình)/i;

export function isSafeOffloadItem(item: SafeOffloadItem): boolean {
  return Boolean(
    item.kind === 'file' &&
      (item.category === 'images' || item.category === 'videos') &&
      item.relativePath &&
      typeof item.size === 'number' &&
      Number.isFinite(item.size) &&
      item.size > 0 &&
      item.checksumStatus === 'verified' &&
      item.sha256 &&
      SHA256_RE.test(item.sha256) &&
      !item.quarantined &&
      !item.dangerous &&
      !item.targetDeviceId &&
      !item.convertedFrom &&
      !(item.heicStatus && item.heicStatus.startsWith('converted')) &&
      (item.source === 'upload' || item.source === 'camera' || item.source === 'remote'),
  );
}

function addGroup(group: SafeOffloadGroup, bytes: number): void {
  group.count += 1;
  group.bytes += bytes;
}

export function summarizeSafeOffload(items: readonly SafeOffloadItem[]): SafeOffloadSummary {
  const seenSha = new Set<string>();
  const summary: SafeOffloadSummary = {
    items: [],
    count: 0,
    reclaimableBytes: 0,
    screenshots: { count: 0, bytes: 0 },
    largeVideos: { count: 0, bytes: 0 },
    duplicateCopies: { count: 0, bytes: 0 },
    excludedCount: 0,
  };

  const ordered = [...items].sort((a, b) => Number(Boolean(a.isDuplicate)) - Number(Boolean(b.isDuplicate)));
  for (const item of ordered) {
    const looksLikeMedia =
      item.kind === 'file' && (item.category === 'images' || item.category === 'videos');
    if (!isSafeOffloadItem(item)) {
      if (looksLikeMedia) summary.excludedCount += 1;
      continue;
    }
    const sha = item.sha256!.toLowerCase();
    const bytes = item.size!;
    if (seenSha.has(sha)) {
      addGroup(summary.duplicateCopies, bytes);
      continue;
    }
    seenSha.add(sha);
    summary.items.push(item);
    summary.count += 1;
    summary.reclaimableBytes += bytes;
    if (item.category === 'images' && SCREENSHOT_RE.test(item.title)) {
      addGroup(summary.screenshots, bytes);
    }
    if (item.category === 'videos' && bytes >= LARGE_VIDEO_BYTES) {
      addGroup(summary.largeVideos, bytes);
    }
  }
  summary.items.sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  return summary;
}

export function buildSafeOffloadReceipt(
  summary: SafeOffloadSummary,
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  const lines = [
    'AirBridge — Biên nhận Giải phóng iPhone an toàn',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `File media đã verified trên PC: ${summary.count}`,
    `Dung lượng duy nhất có thể giải phóng: ${formatBytes(summary.reclaimableBytes)} (${summary.reclaimableBytes} byte)`,
    '',
    'CHỈ xoá trên iPhone sau khi mở/kiểm tra bản trên PC. AirBridge không tự xoá iPhone.',
    'Số byte trên là tệp AirBridge nhận; không phải dung lượng iPhone chắc chắn trống thêm. Safari có thể đã chuyển mã khi chọn ảnh.',
    'Nếu bật iCloud Photos, xoá trên iPhone có thể xoá lan sang thiết bị khác. Kiểm tra kỹ trước khi xoá.',
    'Sau khi xoá, nhớ dọn mục Đã xoá gần đây trong Ảnh nếu muốn trống dung lượng ngay.',
    '',
  ];
  for (const item of summary.items) {
    lines.push(
      `- ${item.title} · ${formatBytes(item.size ?? 0)} · SHA-256 ${item.sha256?.toLowerCase()}`,
      `  PC: ${item.relativePath}`,
    );
  }
  return `${lines.join('\n')}\n`;
}
