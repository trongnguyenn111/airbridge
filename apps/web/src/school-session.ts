// AirBridge VN classroom preset: preset lớp học/cộng đồng trên nền Guest QR sẵn có.
// Chỉ tạo nhãn phiên + xuất biên nhận; không tự gửi, không tự duyệt, không bịa số liệu.

export type SchoolPurpose = 'assignment' | 'class-photos' | 'group-documents';

export const SCHOOL_PURPOSES: ReadonlyArray<{ id: SchoolPurpose; label: string; short: string }> = [
  { id: 'assignment', label: 'Thu bài tập', short: 'Thu bài' },
  { id: 'class-photos', label: 'Ảnh/video lớp', short: 'Ảnh lớp' },
  { id: 'group-documents', label: 'Tài liệu nhóm', short: 'Tài liệu nhóm' },
];

const PURPOSE_BY_SHORT = new Map(SCHOOL_PURPOSES.map((p) => [p.short, p.id]));

export function sanitizeSchoolText(raw: string, maxLength = 40): string {
  return raw
    .normalize('NFC')
    .split('')
    .map((char) => (char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127 ? char : ' '))
    .join('')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

export function buildSchoolSessionLabel(purpose: SchoolPurpose, className: string): string {
  const meta = SCHOOL_PURPOSES.find((p) => p.id === purpose) ?? SCHOOL_PURPOSES[0]!;
  const name = sanitizeSchoolText(className, 36) || 'Buổi học';
  return `Lớp học · ${meta.short} · ${name}`.slice(0, 64).trim();
}

export interface ParsedSchoolLabel {
  purpose: SchoolPurpose;
  className: string;
}

export function parseSchoolSessionLabel(label: string): ParsedSchoolLabel | null {
  const match = /^Lớp học · ([^·]+) · (.+)$/.exec(label.trim());
  if (!match) return null;
  const purpose = PURPOSE_BY_SHORT.get(match[1]!.trim());
  if (!purpose) return null;
  return { purpose, className: sanitizeSchoolText(match[2]!, 36) };
}

export interface SchoolReceiptItem {
  title: string;
  at: string;
  from?: string;
  size?: number;
  checksumStatus?: string;
  guestSessionId?: string;
  sessionLabel?: string;
}

function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildSchoolReceiptCsv(items: readonly SchoolReceiptItem[]): string {
  const lines = ['received_at,session,sender_or_source,file_name,size_bytes,checksum_status'];
  for (const item of items) {
    const session = item.sessionLabel ?? '';
    const sender = item.from ?? '';
    lines.push([
      item.at,
      session,
      sender,
      item.title.split(/[\\/]/).pop() ?? item.title,
      typeof item.size === 'number' ? item.size : '',
      item.checksumStatus ?? '',
    ].map(csvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function schoolTeacherGuide(purpose: SchoolPurpose, className: string): string {
  const label = buildSchoolSessionLabel(purpose, className);
  return [
    `AirBridge VN — ${label}`,
    '1. Giáo viên/người tổ chức mở QR trên PC và chiếu hoặc gửi link trong lớp.',
    '2. Học sinh quét QR bằng Camera, ghi tên học sinh/nhóm rồi chọn file để gửi. Không cần cài app.',
    '3. Học sinh chỉ gửi file vào hàng chờ; không xem được file của bạn khác hay file trên PC.',
    '4. Giáo viên duyệt file trong AirBridge VN rồi xuất danh sách biên nhận khi kết thúc buổi.',
    'Lưu ý: QR khách dùng cùng Wi-Fi với PC và tự hết hạn theo thời gian đã chọn.',
  ].join('\n');
}
