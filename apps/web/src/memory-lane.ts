// Memory Lane + File Type Diet + Transfer Window + Backup Buddy.
// Chỉ số đếm local, không tiêu đề, không khẳng định tốc độ mạng.

export interface MemoryLaneItem {
  id: string;
  kind: string;
  title: string;
  at: string;
  size?: number;
  checksumStatus?: string;
}

export interface MemoryLane {
  lastWeekCount: number;
  lastWeekBytes: number;
  lastMonthCount: number;
  lastMonthBytes: number;
}

export function summarizeMemoryLane(items: readonly MemoryLaneItem[], now = new Date()): MemoryLane {
  const lastWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7).getTime();
  const lastWeekEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate()).getTime();
  const lastMonthEnd = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate() + 1).getTime();
  const result: MemoryLane = { lastWeekCount: 0, lastWeekBytes: 0, lastMonthCount: 0, lastMonthBytes: 0 };
  for (const item of items) {
    if (item.kind !== 'file' || item.checksumStatus !== 'verified') continue;
    const time = Date.parse(item.at);
    if (!Number.isFinite(time)) continue;
    if (time >= lastWeekStart && time < lastWeekEnd) {
      result.lastWeekCount += 1;
      result.lastWeekBytes += item.size ?? 0;
    }
    if (time >= lastMonthStart && time < lastMonthEnd) {
      result.lastMonthCount += 1;
      result.lastMonthBytes += item.size ?? 0;
    }
  }
  return result;
}

export interface FileTypeRow {
  extension: string;
  count: number;
  bytes: number;
}

export function summarizeFileTypeDiet(items: readonly MemoryLaneItem[]): FileTypeRow[] {
  const rows = new Map<string, FileTypeRow>();
  for (const item of items) {
    if (item.kind !== 'file' || item.checksumStatus !== 'verified') continue;
    const title = item.title.trim();
    const dot = title.lastIndexOf('.');
    const rawExtension = dot > 0 ? title.slice(dot + 1) : '';
    const extension = /^[A-Za-z0-9]{1,12}$/.test(rawExtension)
      ? `.${rawExtension.toLowerCase()}`
      : 'không đuôi';
    const row = rows.get(extension) ?? { extension, count: 0, bytes: 0 };
    row.count += 1;
    row.bytes += item.size ?? 0;
    rows.set(extension, row);
  }
  const sorted = [...rows.values()].sort((a, b) => b.bytes - a.bytes || a.extension.localeCompare(b.extension));
  if (sorted.length <= 8) return sorted;
  const other = sorted.slice(8).reduce(
    (acc, row) => ({ extension: 'khác', count: acc.count + row.count, bytes: acc.bytes + row.bytes }),
    { extension: 'khác', count: 0, bytes: 0 },
  );
  return [...sorted.slice(0, 8), other];
}

export interface TransferWindow {
  hours: number[];
  quietHours: number[];
  sampleCount: number;
}

export function summarizeTransferWindow(items: readonly MemoryLaneItem[]): TransferWindow {
  const hours = Array.from({ length: 24 }, () => 0);
  let sampleCount = 0;
  for (const item of items) {
    const time = Date.parse(item.at);
    if (!Number.isFinite(time)) continue;
    const hour = new Date(time).getHours();
    hours[hour] = (hours[hour] ?? 0) + 1;
    sampleCount += 1;
  }
  if (sampleCount < 12) return { hours, quietHours: [], sampleCount };
  const max = Math.max(...hours);
  const min = Math.min(...hours);
  if (max === min) return { hours, quietHours: [], sampleCount };
  const quietHours = hours
    .map((count, hour) => ({ count, hour }))
    .sort((a, b) => a.count - b.count || a.hour - b.hour)
    .slice(0, 3)
    .map((entry) => entry.hour)
    .sort((a, b) => a - b);
  return { hours, quietHours, sampleCount };
}

export function buildBackupBuddyChecklist(
  items: readonly MemoryLaneItem[],
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  const verified = items.filter((item) => item.kind === 'file' && item.checksumStatus === 'verified');
  const bytes = verified.reduce((sum, item) => sum + (item.size ?? 0), 0);
  return [
    'AirBridge — Backup Buddy checklist (kiểu 3-2-1)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Hiện có ${verified.length} file verified · ${formatBytes(bytes)} trên PC.`,
    'Đây là checklist tự kiểm tra, không phải xác minh sao lưu và không bảo đảm khôi phục.',
    'AirBridge không tự tải lên cloud.',
    '',
    '- [ ] Bản 1: file verified trên PC này, mở thử vài file quan trọng.',
    '- [ ] Bản 2: chép sang ổ cứng/USB khác, kiểm tra SHA/biên nhận.',
    '- [ ] Bản 3: một bản ngoài máy chính (ổ rời/cloud do bạn tự chọn).',
    '- [ ] Kiểm tra iCloud Photos / Đã xoá gần đây trước khi xoá iPhone.',
    '',
  ].join('\n');
}
