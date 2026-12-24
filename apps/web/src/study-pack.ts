// Study Pack: gom tài liệu/ảnh/ghi chú học tập theo môn từ tiêu đề/nội dung
// chữ tường minh. Chỉ khớp cụm mạnh sau khi bỏ dấu, có danh sách ngữ cảnh âm
// để tránh "văn bản", "sử dụng", "địa chỉ", "tin nhắn", "sinh nhật", "hoa".
// Không OCR, không xem nội dung ảnh, không đoán môn từ file không có dấu hiệu.

import type { DeadlineEntry } from './deadline-radar.js';
import { foldVietnamese } from './inbox-filter.js';
import { redactSensitiveText } from './privacy-preflight.js';

export interface StudyItem {
  id: string;
  kind: string;
  title: string;
  text?: string;
  category?: string;
  size?: number;
  relativePath?: string;
}

export interface StudySubjectGroup {
  subject: string;
  items: StudyItem[];
  totalBytes: number;
  deadlines: DeadlineEntry[];
}

export interface StudyPackSummary {
  groups: StudySubjectGroup[];
  classifiedCount: number;
  unknownCount: number;
  multiCount: number;
  totalBytes: number;
}

const SUBJECT_ALIASES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Toán', ['mon toan', 'bai tap toan', 'de toan', 'toan hoc', 'hinh hoc', 'dai so', 'kiem tra toan', 'on toan', 'bai toan', 'nop toan']],
  ['Ngữ văn', ['ngu van', 'mon van', 'bai van', 'van hoc', 'phan tich tac pham', 'kiem tra van', 'on van']],
  ['Tiếng Anh', ['tieng anh', 'anh van', 'mon anh', 'english', 'kiem tra anh', 'on anh']],
  ['Vật lý', ['vat ly', 'mon ly', 'bai tap ly', 'de ly', 'kiem tra ly', 'on ly', 'bai ly', 'nop ly']],
  ['Hóa học', ['hoa hoc', 'mon hoa', 'bai tap hoa', 'de hoa', 'kiem tra hoa', 'on hoa', 'bai hoa', 'nop hoa']],
  ['Sinh học', ['sinh hoc', 'mon sinh', 'bai tap sinh', 'de sinh', 'kiem tra sinh', 'on sinh', 'bai sinh', 'nop sinh']],
  ['Lịch sử', ['lich su', 'mon su', 'bai tap su', 'de su', 'kiem tra su', 'on su', 'bai su', 'nop su']],
  ['Địa lí', ['dia ly', 'dia li', 'mon dia', 'bai tap dia', 'de dia', 'kiem tra dia', 'on dia', 'bai dia', 'nop dia']],
  ['Tin học', ['tin hoc', 'mon tin', 'bai tap tin', 'de tin', 'lap trinh', 'kiem tra tin', 'on tin', 'bai tin', 'nop tin']],
  ['GDCD/KTPL', ['gdcd', 'ktpl', 'giao duc cong dan', 'kinh te phap luat']],
];

const NEGATIVE_PHRASES = new Set([
  'van ban',
  'van phong',
  'su dung',
  'dia chi',
  'dia diem',
  'tin nhan',
  'sinh nhat',
  'hoa huong duong',
  'anh trai',
  'anh chi',
]);

const ALIASES_BY_FIRST_TOKEN = new Map<string, Array<{ tokens: string[]; subject: string }>>();
for (const [subject, aliases] of SUBJECT_ALIASES) {
  for (const alias of aliases) {
    const tokens = alias.split(' ');
    const list = ALIASES_BY_FIRST_TOKEN.get(tokens[0]!) ?? [];
    list.push({ tokens, subject });
    ALIASES_BY_FIRST_TOKEN.set(tokens[0]!, list);
  }
}
const NEGATIVES_BY_FIRST_TOKEN = new Map<string, string[][]>();
for (const phrase of NEGATIVE_PHRASES) {
  const tokens = phrase.split(' ');
  const list = NEGATIVES_BY_FIRST_TOKEN.get(tokens[0]!) ?? [];
  list.push(tokens);
  NEGATIVES_BY_FIRST_TOKEN.set(tokens[0]!, list);
}
function matchesAt(tokens: readonly string[], start: number, phrase: readonly string[]): boolean {
  if (start + phrase.length > tokens.length) return false;
  for (let i = 0; i < phrase.length; i += 1) {
    if (tokens[start + i] !== phrase[i]) return false;
  }
  return true;
}
const SUBJECT_ORDER = new Map(SUBJECT_ALIASES.map(([subject], index) => [subject, index]));

// Cache phân loại có trần: key là băm nội dung + phiên bản luật, không lưu
// tiêu đề/nội dung thô. Đổi nội dung cùng id sẽ đổi key nên không dùng kết quả cũ.
const CLASSIFY_CACHE_LIMIT = 8192;
const CLASSIFY_RULES_VERSION = 2;
const classifyCache = new Map<string, readonly string[]>();

function contentHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}.${(h2 >>> 0).toString(36)}.${text.length}`;
}

export function clearStudyClassificationCache(): void {
  classifyCache.clear();
}

export function studyClassificationCacheSize(): number {
  return classifyCache.size;
}

function classifyUncached(item: StudyItem): string[] {
  const tokens = foldVietnamese(`${item.title}\n${item.text ?? ''}`)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const found = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const negatives = NEGATIVES_BY_FIRST_TOKEN.get(tokens[i]!);
    if (negatives?.some((phrase) => matchesAt(tokens, i, phrase))) continue;
    const candidates = ALIASES_BY_FIRST_TOKEN.get(tokens[i]!);
    if (!candidates) continue;
    for (const candidate of candidates) {
      if (matchesAt(tokens, i, candidate.tokens)) found.add(candidate.subject);
    }
  }
  return [...found].sort(
    (a, b) => (SUBJECT_ORDER.get(a) ?? 0) - (SUBJECT_ORDER.get(b) ?? 0),
  );
}

export function classifyStudySubjects(item: StudyItem): string[] {
  const key = `${CLASSIFY_RULES_VERSION}:${item.id}:${contentHash(`${item.title}\n${item.text ?? ''}`)}`;
  const cached = classifyCache.get(key);
  if (cached) {
    // LRU: chạm lại để mục hay dùng không bị đẩy ra trước.
    classifyCache.delete(key);
    classifyCache.set(key, cached);
    return [...cached];
  }
  const result = classifyUncached(item);
  classifyCache.set(key, result);
  if (classifyCache.size > CLASSIFY_CACHE_LIMIT) {
    const oldest = classifyCache.keys().next().value;
    if (oldest) classifyCache.delete(oldest);
  }
  return [...result];
}

function isStudyCandidate(item: StudyItem): boolean {
  return (
    item.kind === 'text' ||
    (item.kind === 'file' && (item.category === 'documents' || item.category === 'images'))
  );
}

export function summarizeStudyPack(
  items: readonly StudyItem[],
  deadlines: readonly DeadlineEntry[] = [],
): StudyPackSummary {
  const bySubject = new Map<string, StudySubjectGroup>();
  let unknownCount = 0;
  let multiCount = 0;
  let classifiedCount = 0;
  let totalBytes = 0;

  for (const item of items) {
    if (!isStudyCandidate(item)) continue;
    const subjects = classifyStudySubjects(item);
    if (subjects.length === 0) {
      unknownCount += 1;
      continue;
    }
    classifiedCount += 1;
    totalBytes += item.size ?? 0;
    const subject = subjects.length > 1 ? 'Nhiều môn' : subjects[0]!;
    if (subjects.length > 1) multiCount += 1;
    const group = bySubject.get(subject) ?? {
      subject,
      items: [],
      totalBytes: 0,
      deadlines: [],
    };
    group.items.push(item);
    group.totalBytes += item.size ?? 0;
    bySubject.set(subject, group);
  }

  for (const deadline of deadlines) {
    const subjects = classifyStudySubjects({
      id: deadline.id,
      kind: 'text',
      title: deadline.title,
    });
    const subject = subjects.length > 1 ? 'Nhiều môn' : subjects[0];
    if (!subject) continue;
    const group = bySubject.get(subject);
    if (group) group.deadlines.push(deadline);
  }

  const groups = [...bySubject.values()].sort(
    (a, b) => b.items.length - a.items.length || a.subject.localeCompare(b.subject),
  );
  return { groups, classifiedCount, unknownCount, multiCount, totalBytes };
}

export function buildStudyPackManifest(
  summary: StudyPackSummary,
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  const lines = [
    'AirBridge — Gói học tập (Study Pack)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Mục đã xếp môn: ${summary.classifiedCount} · Chưa rõ môn: ${summary.unknownCount} · Nhiều môn: ${summary.multiCount} · Tổng tệp đã xếp: ${formatBytes(summary.totalBytes)}`,
    'Chỉ xếp theo tiêu đề/nội dung chữ tường minh; AirBridge không OCR và không xem nội dung ảnh.',
    'Manifest chỉ giữ tên file/tiêu đề đã ẩn dữ liệu nhạy cảm tìm thấy, không chứa đường dẫn PC.',
    '',
  ];

  for (const group of summary.groups) {
    lines.push(
      `${group.subject.toUpperCase()}: ${group.items.length} mục · ${formatBytes(group.totalBytes)}`,
    );
    group.deadlines.forEach((deadline) => {
      lines.push(`  Hạn: ${deadline.dueAt.toISOString()} · ${redactSensitiveText(deadline.title)}`);
    });
    group.items.forEach((item, index) => {
      const name = item.relativePath?.split(/[\\/]/).pop() ?? item.title;
      lines.push(
        `  ${index + 1}. ${redactSensitiveText(name)}${item.size ? ` · ${formatBytes(item.size)}` : ''}`,
      );
    });
    lines.push('');
  }

  lines.push(
    'KIỂM TRA TRƯỚC KHI NỘP/CHIA SẺ:',
    '- Mở từng tài liệu/ảnh, kiểm tra đúng môn, đúng bài và hạn nộp.',
    '- Mục chưa rõ môn không bị đoán; tự xếp lại nếu tiêu đề chưa rõ.',
    '- AirBridge không tự nộp bài, không tự thêm lịch và không tự xoá iPhone.',
    '',
  );
  return `${lines.join('\n')}\n`;
}

export function buildStudyPackSummaryText(
  summary: StudyPackSummary,
  formatBytes: (bytes: number) => string,
): string {
  const parts = summary.groups.map(
    (group) => `${group.subject}: ${group.items.length} mục (${formatBytes(group.totalBytes)})`,
  );
  return `AirBridge Study Pack — ${parts.join(' · ') || 'chưa xếp được môn nào'} · chưa rõ môn: ${summary.unknownCount}`;
}
