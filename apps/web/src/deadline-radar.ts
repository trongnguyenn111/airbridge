// Deadline Radar: tìm ngày/giờ tường minh trong ghi chú Hộp thư để học sinh/
// giới trẻ không trôi hạn bài, lịch học hay buổi chụp. Chỉ nhận ngày dạng
// dd/mm[/yyyy] hoặc dd-mm[/yyyy] kèm giờ hh:mm tuỳ chọn; không đoán "mai",
// "tuần sau" hay ngày trong tên file. Xuất .ics local, không tự thêm lịch.

export interface DeadlineNote {
  id: string;
  kind: string;
  title: string;
  text?: string;
  at: string;
}

export interface DeadlineEntry {
  id: string;
  title: string;
  dueAt: Date;
  overdue: boolean;
}

const DATE_RE =
  /(?<![\d/.-])([0-3]?\d)[/-]([01]?\d)(?:[/-](\d{4}))?(?:\s*(?:lúc|luc|at)?\s*([0-2]?\d)[:h]([0-5]\d)?)?(?![\d/.-])/gi;
const MAX_NOTES = 300;
const MAX_TEXT_CHARS = 2_000;
const MAX_ENTRIES = 50;
const DEADLINE_CONTEXT_RE =
  /(hạn|han\b|nộp|nop\b|deadline|lịch|lich\b|họp|hop\b|thi|chụp|chup\b|submit|due|trước|truoc\b)/i;

function cleanTitle(text: string): string {
  const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? 'Hạn việc AirBridge';
  return firstLine.slice(0, 120);
}

export function findDeadlines(
  notes: readonly DeadlineNote[],
  now = new Date(),
): DeadlineEntry[] {
  const entries: DeadlineEntry[] = [];
  const seen = new Set<string>();

  for (const note of notes.slice(0, MAX_NOTES)) {
    if (note.kind !== 'text') continue;
    const text = (note.text ?? note.title).slice(0, MAX_TEXT_CHARS);
    DATE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = DATE_RE.exec(text)) !== null) {
      const day = Number(match[1]);
      const month = Number(match[2]);
      // Ngày không năm chỉ nhận khi ghi chú có ngữ cảnh hạn/lịch rõ ràng,
      // tránh nhầm phân số/tỉ số/phiên bản thành deadline.
      if (!match[3] && !DEADLINE_CONTEXT_RE.test(text)) continue;
      const year = match[3] ? Number(match[3]) : now.getFullYear();
      const hour = match[4] ? Number(match[4]) : 23;
      const minute = match[5] ? Number(match[5]) : match[4] ? 0 : 59;
      if (day < 1 || month < 1 || month > 12 || hour > 23 || minute > 59) continue;
      // Regex có thể bỏ qua giờ hỏng (25:99) và chỉ khớp ngày; nếu ngay sau
      // ngày còn token giờ mà không được tiêu thụ thì loại cả ứng viên.
      const after = text.slice(match.index + match[0].length);
      if (!match[4] && /^\s*(?:lúc|luc|at)?\s*\d{1,2}[:h]\d{0,2}\b/i.test(after)) continue;
      const dueAt = new Date(year, month - 1, day, hour, minute, 0, 0);
      // Date tự tràn 31/02 thành tháng sau; kiểm tra ngược để loại ngày không thật.
      if (
        dueAt.getFullYear() !== year ||
        dueAt.getMonth() !== month - 1 ||
        dueAt.getDate() !== day
      ) {
        continue;
      }
      const title = cleanTitle(text);
      const key = `${note.id}:${dueAt.getTime()}:${title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        id: `${note.id}-${entries.length + 1}`,
        title,
        dueAt,
        overdue: dueAt.getTime() < now.getTime(),
      });
      if (entries.length >= MAX_ENTRIES) break;
    }
    if (entries.length >= MAX_ENTRIES) break;
  }

  return entries.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}

function icsDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    'T',
    pad(date.getHours()),
    pad(date.getMinutes()),
    '00',
  ].join('');
}

function escapeIcs(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildDeadlineIcs(
  entries: readonly DeadlineEntry[],
  generatedAt = new Date(),
): string {
  const stamp = `${icsDate(generatedAt)}Z`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AirBridge//Deadline Radar//VI',
    'CALSCALE:GREGORIAN',
  ];
  entries.forEach((entry, index) => {
    const end = new Date(entry.dueAt.getTime() + 30 * 60 * 1000);
    lines.push(
      'BEGIN:VEVENT',
      `UID:airbridge-deadline-${index + 1}-${entry.dueAt.getTime()}@local`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(entry.dueAt)}`,
      `DTEND:${icsDate(end)}`,
      `SUMMARY:${escapeIcs(entry.title)}`,
      'DESCRIPTION:Tạo từ ghi chú Hộp thư AirBridge. Kiểm tra lại ngày/giờ trước khi dùng.',
      'END:VEVENT',
    );
  });
  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}
