// Mùa thi: chiếu chỉ đọc từ Study Pack + Deadline Radar. Hiện hạn quá hạn
// và hạn trong 14 ngày tới theo môn; không ẩn mục, không thêm lịch, không xoá.

import type { DeadlineEntry } from './deadline-radar.js';
import { redactSensitiveText } from './privacy-preflight.js';
import { classifyStudySubjects, type StudyPackSummary } from './study-pack.js';

export interface ExamWeekEntry {
  deadline: DeadlineEntry;
  subject: string;
  state: 'overdue' | 'upcoming';
}

export interface ExamWeekSummary {
  entries: ExamWeekEntry[];
  overdueCount: number;
  upcomingCount: number;
  subjectCount: number;
}

const WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

export function summarizeExamWeek(
  studyPack: StudyPackSummary,
  deadlines: readonly DeadlineEntry[],
  now = new Date(),
): ExamWeekSummary {
  const subjectByDeadlineId = new Map<string, string>();
  for (const group of studyPack.groups) {
    for (const deadline of group.deadlines) {
      subjectByDeadlineId.set(deadline.id, group.subject);
    }
  }

  const entries: ExamWeekEntry[] = [];
  const seen = new Set<string>();
  for (const deadline of deadlines) {
    if (seen.has(deadline.id)) continue;
    seen.add(deadline.id);
    const dueMs = deadline.dueAt.getTime();
    if (!Number.isFinite(dueMs)) continue;
    if (dueMs > now.getTime() + WINDOW_MS) continue;
    const classified = classifyStudySubjects({
      id: deadline.id,
      kind: 'text',
      title: deadline.title,
    });
    const subject =
      subjectByDeadlineId.get(deadline.id) ??
      (classified.length > 1 ? 'Nhiều môn' : classified[0]) ??
      'Chưa rõ môn';
    entries.push({
      deadline,
      subject,
      state: dueMs < now.getTime() ? 'overdue' : 'upcoming',
    });
  }
  entries.sort((a, b) => a.deadline.dueAt.getTime() - b.deadline.dueAt.getTime());
  return {
    entries,
    overdueCount: entries.filter((entry) => entry.state === 'overdue').length,
    upcomingCount: entries.filter((entry) => entry.state === 'upcoming').length,
    subjectCount: new Set(entries.map((entry) => entry.subject)).size,
  };
}

export function buildExamWeekChecklist(
  summary: ExamWeekSummary,
  generatedAt = new Date(),
): string {
  const lines = [
    'AirBridge — Mùa thi (14 ngày tới)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Quá hạn: ${summary.overdueCount} · Sắp tới: ${summary.upcomingCount} · Môn: ${summary.subjectCount}`,
    'Chỉ lấy ngày/giờ ghi rõ trong ghi chú; kiểm tra lại trước khi nộp/thêm lịch.',
    '',
  ];
  for (const entry of summary.entries) {
    lines.push(
      `- [ ] ${entry.state === 'overdue' ? 'QUÁ HẠN' : 'SẮP TỚI'} · ${entry.subject} · ${entry.deadline.dueAt.toISOString()} · ${redactSensitiveText(entry.deadline.title)}`,
    );
  }
  lines.push('', 'AirBridge không tự nộp bài, không tự thêm lịch và không tự xoá mục nào.', '');
  return `${lines.join('\n')}\n`;
}

export function buildExamWeekSummaryText(summary: ExamWeekSummary): string {
  const next = summary.entries.find((entry) => entry.state === 'upcoming');
  return `AirBridge Mùa thi — quá hạn ${summary.overdueCount}, sắp tới ${summary.upcomingCount} trong 14 ngày${next ? `, gần nhất: ${next.subject} ${next.deadline.dueAt.toISOString()}` : ''}`;
}
