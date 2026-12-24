// Print Pack + Weekly Goal + Guest Sender Counts.
// Export dùng allowlist: không tiêu đề gốc/đường dẫn/định danh.

import { redactSensitiveText } from './privacy-preflight.js';

export interface FocusPackItem {
  id: string;
  kind: string;
  title: string;
  text?: string;
  at: string;
  from?: string;
  source?: string;
  size?: number;
  checksumStatus?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildPrintPackHtml(items: readonly FocusPackItem[], generatedAt = new Date()): string {
  const rows = items
    .filter((item) => item.source === 'guest' || item.source === 'event' || item.kind === 'text' || item.kind === 'file')
    .slice(0, 200)
    .map((item, index) => {
      const day = Number.isFinite(Date.parse(item.at)) ? new Date(item.at).toISOString().slice(0, 10) : '—';
      const type = item.kind === 'file' ? 'File' : item.kind === 'text' ? 'Ghi chú' : item.kind === 'link' ? 'Link' : 'Mục';
      return `<tr><td>${index + 1}</td><td>${escapeHtml(type)}</td><td>${escapeHtml(day)}</td><td>${item.checksumStatus === 'verified' ? 'Đã verified' : 'Chưa verified'}</td></tr>`;
    })
    .join('');
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>AirBridge Print Pack</title><style>body{font-family:system-ui,sans-serif;color:#111;margin:32px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:8px;text-align:left}@media print{body{margin:12mm}}</style></head><body><h1>AirBridge — Print Pack</h1><p>Tạo lúc ${escapeHtml(generatedAt.toISOString())}. Chỉ loại mục/ngày/trạng thái; không tiêu đề gốc, tên người gửi hay đường dẫn PC.</p><table><thead><tr><th>#</th><th>Loại</th><th>Ngày nhận</th><th>Trạng thái</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}

export interface WeeklyGoal {
  verifiedBytes: number;
  targetBytes: number;
  percent: number;
  weekStart: Date;
}

export function summarizeWeeklyGoal(
  items: readonly FocusPackItem[],
  targetGiB: 1 | 5 | 10,
  now = new Date(),
): WeeklyGoal {
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = (weekStart.getDay() + 6) % 7; // Monday = 0
  weekStart.setDate(weekStart.getDate() - day);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);
  const seen = new Set<string>();
  let verifiedBytes = 0;
  for (const item of items) {
    if (seen.has(item.id) || item.checksumStatus !== 'verified') continue;
    seen.add(item.id);
    const time = Date.parse(item.at);
    const size = item.size ?? 0;
    if (!Number.isFinite(time) || !Number.isFinite(size) || size < 0) continue;
    if (time >= weekStart.getTime() && time < weekEnd.getTime()) verifiedBytes += size;
  }
  const targetBytes = targetGiB * 1024 ** 3;
  return {
    verifiedBytes,
    targetBytes,
    percent: Math.min(100, Math.round((verifiedBytes / targetBytes) * 100)),
    weekStart,
  };
}

export interface GuestSenderRow {
  label: string;
  count: number;
}

export function summarizeGuestSenders(items: readonly FocusPackItem[]): GuestSenderRow[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.source !== 'guest' && item.source !== 'event') continue;
    const label = redactSensitiveText((item.from ?? 'Khách').trim() || 'Khách').slice(0, 40);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function buildGuestSenderText(rows: readonly GuestSenderRow[]): string {
  return [
    'AirBridge — Số mục theo tên hiển thị khách',
    'Đây là số mục đã nhận, không phải điểm danh hay số người duy nhất.',
    '',
    ...rows.map((row) => `- ${row.label}: ${row.count} mục`),
    '',
  ].join('\n');
}
