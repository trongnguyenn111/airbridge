// AirBridge VN classroom preset: preset lớp học/cộng đồng trên nền Guest QR sẵn có.
// Chỉ tạo nhãn phiên + xuất biên nhận; không tự gửi, không tự duyệt, không bịa số liệu.
// Nhãn phiên/hướng dẫn theo locale lúc tạo (mặc định tiếng Việt như trước);
// parse nhận cả nhãn cũ tiếng Việt lẫn nhãn en/zh để biên nhận không đứt
// khi giáo viên đổi ngôn ngữ giao diện.

import { translate, type Locale, type MessageKey } from './i18n.js';

export type SchoolPurpose = 'assignment' | 'class-photos' | 'group-documents';

/** Nhãn tiếng Việt gốc — giữ nguyên cho tương thích (mặc định locale 'vi'). */
export const SCHOOL_PURPOSES: ReadonlyArray<{ id: SchoolPurpose; label: string; short: string }> = [
  { id: 'assignment', label: 'Thu bài tập', short: 'Thu bài' },
  { id: 'class-photos', label: 'Ảnh/video lớp', short: 'Ảnh lớp' },
  { id: 'group-documents', label: 'Tài liệu nhóm', short: 'Tài liệu nhóm' },
];

const PURPOSE_LABEL_KEYS: Record<SchoolPurpose, MessageKey> = {
  assignment: 'school.purposeAssignment',
  'class-photos': 'school.purposeClassPhotos',
  'group-documents': 'school.purposeGroupDocuments',
};

const PURPOSE_SHORT_KEYS: Record<SchoolPurpose, MessageKey> = {
  assignment: 'school.purposeAssignmentShort',
  'class-photos': 'school.purposeClassPhotosShort',
  'group-documents': 'school.purposeGroupDocumentsShort',
};

const ALL_LOCALES: readonly Locale[] = ['vi', 'en', 'zh-CN'];

export function schoolPurposeLabel(purpose: SchoolPurpose, locale: Locale = 'vi'): string {
  return translate(locale, PURPOSE_LABEL_KEYS[purpose]);
}

export function schoolPurposeShort(purpose: SchoolPurpose, locale: Locale = 'vi'): string {
  return translate(locale, PURPOSE_SHORT_KEYS[purpose]);
}

// Mọi tiền tố + nhãn ngắn của cả 3 ngôn ngữ đều parse được (nhãn cũ tiếng
// Việt trong Hộp thư/biên nhận vẫn nhận diện sau khi đổi ngôn ngữ).
const PURPOSE_BY_SHORT = new Map<string, SchoolPurpose>();
for (const locale of ALL_LOCALES) {
  for (const purpose of SCHOOL_PURPOSES) {
    PURPOSE_BY_SHORT.set(schoolPurposeShort(purpose.id, locale), purpose.id);
  }
}
const LABEL_PREFIXES = ALL_LOCALES.map((locale) => translate(locale, 'school.labelPrefix'));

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

export function buildSchoolSessionLabel(
  purpose: SchoolPurpose,
  className: string,
  locale: Locale = 'vi',
): string {
  const name = sanitizeSchoolText(className, 36) || translate(locale, 'school.defaultClassName');
  const prefix = translate(locale, 'school.labelPrefix');
  return `${prefix} · ${schoolPurposeShort(purpose, locale)} · ${name}`.slice(0, 64).trim();
}

export interface ParsedSchoolLabel {
  purpose: SchoolPurpose;
  className: string;
}

export function parseSchoolSessionLabel(label: string): ParsedSchoolLabel | null {
  const trimmed = label.trim();
  for (const prefix of LABEL_PREFIXES) {
    const head = `${prefix} · `;
    if (!trimmed.startsWith(head)) continue;
    const rest = trimmed.slice(head.length);
    const sep = rest.indexOf(' · ');
    if (sep < 0) return null;
    const purpose = PURPOSE_BY_SHORT.get(rest.slice(0, sep).trim());
    if (!purpose) return null;
    const className = sanitizeSchoolText(rest.slice(sep + 3), 36);
    if (!className) return null;
    return { purpose, className };
  }
  return null;
}

/**
 * Trích nhãn phiên lớp học nằm trong một chuỗi dài hơn (vd trường `from`
 * của mục Hộp thư: "Tên học sinh · Lớp học · Thu bài · Toán"). Nhận cả
 * nhãn cũ tiếng Việt lẫn en/zh; trả null khi không có nhãn hợp lệ.
 */
export function extractSchoolSessionLabel(text: string): string | null {
  let best: { index: number; label: string } | null = null;
  for (const prefix of LABEL_PREFIXES) {
    const head = `${prefix} · `;
    let from = 0;
    for (;;) {
      const index = text.indexOf(head, from);
      if (index < 0) break;
      const candidate = text.slice(index).trim();
      if (parseSchoolSessionLabel(candidate)) {
        if (!best || index < best.index) best = { index, label: candidate };
        break;
      }
      from = index + head.length;
    }
  }
  return best?.label ?? null;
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

export function schoolTeacherGuide(
  purpose: SchoolPurpose,
  className: string,
  locale: Locale = 'vi',
): string {
  const label = buildSchoolSessionLabel(purpose, className, locale);
  return [
    `AirBridge VN — ${label}`,
    translate(locale, 'school.guide1'),
    translate(locale, 'school.guide2'),
    translate(locale, 'school.guide3'),
    translate(locale, 'school.guide4'),
    translate(locale, 'school.guideNote'),
  ].join('\n');
}
