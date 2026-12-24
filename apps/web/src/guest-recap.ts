// Guest Wall Recap + Transfer Diary + Smart Rename Plan: chỉ đọc/đề xuất.
// Không tự đăng, nhắn tin, đổi tên hay xoá file.

import { redactSensitiveText } from './privacy-preflight.js';

export interface RecapItem {
  id: string;
  kind: string;
  title: string;
  at: string;
  source?: string;
  category?: string;
  size?: number;
  checksumStatus?: string;
  relativePath?: string;
}

export interface GuestRecapSummary {
  total: number;
  photos: number;
  videos: number;
  other: number;
  knownBytes: number;
  knownSizeCount: number;
  startAt: string | null;
  endAt: string | null;
  items: RecapItem[];
}

export function summarizeGuestRecap(items: readonly RecapItem[]): GuestRecapSummary {
  const guest = items.filter(
    (item) => item.kind === 'file' && (item.source === 'guest' || item.source === 'event'),
  );
  const times = guest
    .map((item) => ({ item, time: Date.parse(item.at) }))
    .filter((entry) => Number.isFinite(entry.time))
    .sort((a, b) => a.time - b.time);
  return {
    total: guest.length,
    photos: guest.filter((item) => item.category === 'images').length,
    videos: guest.filter((item) => item.category === 'videos').length,
    other: guest.filter((item) => item.category !== 'images' && item.category !== 'videos').length,
    knownBytes: guest.reduce((sum, item) => sum + (item.size ?? 0), 0),
    knownSizeCount: guest.filter((item) => typeof item.size === 'number').length,
    startAt: times[0]?.item.at ?? null,
    endAt: times[times.length - 1]?.item.at ?? null,
    items: guest,
  };
}

export function buildGuestRecapManifest(
  summary: GuestRecapSummary,
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  const lines = [
    'AirBridge — Tổng kết Tường sự kiện (Guest Wall Recap)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Tổng file khách: ${summary.total} · Ảnh: ${summary.photos} · Video: ${summary.videos} · Khác: ${summary.other}`,
    `Dung lượng đã biết: ${formatBytes(summary.knownBytes)} (${summary.knownSizeCount}/${summary.total} file có dung lượng)`,
    `Khoảng thời gian nhận: ${summary.startAt ?? '—'} → ${summary.endAt ?? '—'}`,
    'Manifest chỉ tên file đã ẩn dữ liệu nhạy cảm tìm thấy, không đường dẫn PC.',
    '',
  ];
  summary.items.forEach((item, index) => {
    const name = item.relativePath?.split(/[\\/]/).pop() ?? item.title;
    lines.push(`${index + 1}. ${redactSensitiveText(name)}${item.size ? ` · ${formatBytes(item.size)}` : ''} · ${item.at}`);
  });
  lines.push('', 'AirBridge không tự đăng, không tự nhắn tin cảm ơn và không tự xoá file khách.', '');
  return `${lines.join('\n')}\n`;
}

export function buildGuestThankYouText(summary: GuestRecapSummary): string {
  return `Cảm ơn mọi người đã gửi ${summary.photos} ảnh và ${summary.videos} video cho Tường sự kiện! AirBridge đã nhận ${summary.total} file trên PC. (Sửa lại theo ý bạn trước khi gửi — AirBridge không tự nhắn.)`;
}

export interface DiaryRow {
  day: string;
  source: string;
  category: string;
  count: number;
  verifiedBytes: number;
  unverifiedCount: number;
}

const KNOWN_SOURCES = new Set(['upload', 'guest', 'event', 'desktop', 'inbox', 'text', 'clipboard', 'remote']);
const KNOWN_CATEGORIES = new Set(['images', 'videos', 'documents', 'audio', 'archives', 'other']);

export function summarizeTransferDiary(items: readonly RecapItem[]): DiaryRow[] {
  const rows = new Map<string, DiaryRow>();
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const time = Date.parse(item.at);
    if (!Number.isFinite(time)) continue;
    const date = new Date(time);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const source = item.source && KNOWN_SOURCES.has(item.source) ? item.source : 'other';
    const category = item.category && KNOWN_CATEGORIES.has(item.category) ? item.category : 'other';
    const key = `${day}|${source}|${category}`;
    const row = rows.get(key) ?? { day, source, category, count: 0, verifiedBytes: 0, unverifiedCount: 0 };
    row.count += 1;
    if (item.checksumStatus === 'verified') row.verifiedBytes += item.size ?? 0;
    else row.unverifiedCount += 1;
    rows.set(key, row);
  }
  return [...rows.values()].sort(
    (a, b) => b.day.localeCompare(a.day) || a.source.localeCompare(b.source) || a.category.localeCompare(b.category),
  );
}

function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildTransferDiaryCsv(rows: readonly DiaryRow[]): string {
  const lines = ['day,source,category,count,verified_bytes,unverified_count'];
  for (const row of rows) {
    lines.push([row.day, row.source, row.category, row.count, row.verifiedBytes, row.unverifiedCount].map(csvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export interface RenamePlanRow {
  oldName: string;
  newName: string;
  status: 'ok' | 'collision';
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitizeRenameBase(raw: string): string {
  let base = raw
    .normalize('NFC')
    .replace(/[\\/:*?"<>|]/g, '-')
    .split('')
    .filter((char) => char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127)
    .join('')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80);
  if (!base) base = 'untitled';
  if (WINDOWS_RESERVED.test(base)) base = `${base}-file`;
  return base;
}

export function buildRenamePlan(
  items: readonly RecapItem[],
  labelFor: (item: RecapItem) => string,
): RenamePlanRow[] {
  const files = items.filter((item) => item.kind === 'file');
  const proposed = files.map((item, index) => {
    const oldName = item.relativePath?.split(/[\\/]/).pop() ?? item.title;
    const extMatch = /\.([a-z0-9]{2,5})$/i.exec(oldName);
    const ext = extMatch ? `.${extMatch[1]!.toLowerCase()}` : '';
    const date = Number.isFinite(Date.parse(item.at))
      ? new Date(item.at).toISOString().slice(0, 10)
      : 'undated';
    const seq = String(index + 1).padStart(3, '0');
    const newName = `${date}-${sanitizeRenameBase(labelFor(item))}-${seq}${ext}`;
    return { oldName: redactSensitiveText(oldName), newName };
  });
  const counts = new Map<string, number>();
  for (const row of proposed) {
    const key = row.newName.normalize('NFC').toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return proposed.map((row) => ({
    ...row,
    status: (counts.get(row.newName.normalize('NFC').toLowerCase()) ?? 0) > 1 ? 'collision' : 'ok',
  }));
}

export function buildRenamePlanText(rows: readonly RenamePlanRow[], generatedAt = new Date()): string {
  const lines = [
    'AirBridge — Kế hoạch đổi tên (Smart Rename Plan)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    'Chỉ là kế hoạch: AirBridge KHÔNG đổi tên file nào. Kiểm tra trùng tên trong cùng thư mục trước khi tự đổi.',
    '',
    ...rows.map((row) => `${row.oldName} -> ${row.newName}${row.status === 'collision' ? ' [TRÙNG TÊN TRONG KẾ HOẠCH]' : ''}`),
    '',
  ];
  return `${lines.join('\n')}\n`;
}
