// Offline Survival Kit + Consent Checklist + Device Story.
// Không chứa PIN/token/QR, không AI nhận diện, không định danh thiết bị.

import { redactSensitiveText } from './privacy-preflight.js';

export function buildOfflineSurvivalKit(counts: {
  items: number;
  verifiedBytes: number;
}, formatBytes: (bytes: number) => string, generatedAt = new Date()): string {
  return [
    'AirBridge — Bộ cứu hộ offline',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Hộp thư hiện có ${counts.items} mục · ${formatBytes(counts.verifiedBytes)} verified trên PC.`,
    'File này không chứa PIN, token, QR ghép đôi hay mật khẩu.',
    '',
    'CÙNG WI-FI (nhanh nhất):',
    '1. Mở AirBridge trên PC, chọn Cùng Wi-Fi.',
    '2. iPhone quét QR bằng Camera hoặc nhập PIN hiện trên PC.',
    '3. Chọn ảnh/video/file trên iPhone, chờ biên nhận Đã lưu trên PC.',
    '',
    'KHÁC MẠNG / 4G:',
    '1. Trên PC chọn Khác mạng / ở xa (4G), tạo QR gửi từ xa.',
    '2. iPhone quét QR, gửi file; file vào khu cách ly chờ chủ PC duyệt.',
    '3. Mạng yếu thì giữ trang gửi mở, AirBridge tự gửi tiếp khi có mạng.',
    '',
    'KHI KẸT:',
    '- QR LAN không mở bằng 4G: dùng nút Khác mạng, đừng quét lại QR Wi-Fi.',
    '- File chưa verified: gửi lại, kiểm tra SHA trong Hộp thư.',
    '- Ảnh HEIC không xem trước: tải bản gốc hoặc bật chuyển JPG trong Cài đặt.',
    '- Không xoá iPhone trước khi mở file trên PC và kiểm tra iCloud Photos.',
    '',
  ].join('\n');
}

export const CONSENT_CHECKS = [
  'Mặt người: đã hỏi/được phép đăng chưa?',
  'Biển số, giấy tờ, màn hình, mã QR riêng đã che chưa?',
  'Vị trí/EXIF/GPS trong ảnh gốc đã kiểm tra chưa?',
  'Nhạc/bản quyền video đã có quyền dùng chưa?',
  'Caption/link không chứa SĐT, email, OTP, token chưa?',
  'Người xuất hiện là trẻ em/người lạ đã cân nhắc riêng tư chưa?',
] as const;

export function buildConsentChecklist(checked: readonly boolean[], generatedAt = new Date()): string {
  return [
    'AirBridge — Checklist đồng ý & riêng tư trước khi chia sẻ',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    'Đây là tự kiểm tra của người dùng, không phải AI nhận diện và không phải tư vấn pháp lý.',
    '',
    ...CONSENT_CHECKS.map((check, index) => `- [${checked[index] ? 'x' : ' '}] ${check}`),
    '',
    'AirBridge không tự đăng và không bảo đảm đã phát hiện mọi rủi ro riêng tư.',
    '',
  ].join('\n');
}

export interface DeviceStoryItem {
  kind: string;
  title: string;
  at: string;
  from?: string;
  source?: string;
  size?: number;
  checksumStatus?: string;
}

export interface DeviceStoryRow {
  label: string;
  count: number;
  verifiedBytes: number;
  lastSeenDay: string;
}

export function summarizeDeviceStory(items: readonly DeviceStoryItem[]): DeviceStoryRow[] {
  const rows = new Map<string, DeviceStoryRow>();
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const rawLabel = (item.from ?? item.source ?? 'Không rõ').trim() || 'Không rõ';
    // Chỉ giữ tên hiển thị ngắn đã có trong Hộp thư, ẩn email/SĐT/link nếu lọt vào.
    const label = redactSensitiveText(rawLabel).slice(0, 40);
    const time = Date.parse(item.at);
    const day = Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : '—';
    const row = rows.get(label) ?? { label, count: 0, verifiedBytes: 0, lastSeenDay: day };
    row.count += 1;
    if (item.checksumStatus === 'verified') row.verifiedBytes += item.size ?? 0;
    if (day > row.lastSeenDay) row.lastSeenDay = day;
    rows.set(label, row);
  }
  return [...rows.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function buildDeviceStoryText(
  rows: readonly DeviceStoryRow[],
  formatBytes: (bytes: number) => string,
): string {
  return [
    'AirBridge — Câu chuyện thiết bị (chỉ từ Hộp thư)',
    'Tên hiển thị đã ẩn dữ liệu nhạy cảm tìm thấy; không serial/MAC/IP/token.',
    '',
    ...rows.map((row) => `- ${row.label}: ${row.count} file · ${formatBytes(row.verifiedBytes)} verified · gần nhất ${row.lastSeenDay}`),
    '',
  ].join('\n');
}
