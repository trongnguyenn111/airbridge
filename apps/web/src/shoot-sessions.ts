// Buổi chụp: gom media đã verified thành từng buổi theo khoảng
// cách thời gian để giới trẻ chọn đăng/dọn theo buổi thay vì lướt từng file.
// Chỉ dùng thời gian AirBridge nhận mục (không phải EXIF), không tự xoá iPhone.

import type { CreatorPack, CreatorPackNote } from './creator-pack.js';
import type { SafeOffloadItem } from './safe-offload.js';

export interface ShootSession {
  id: string;
  startAt: string | null;
  endAt: string | null;
  media: SafeOffloadItem[];
  photos: number;
  videos: number;
  totalBytes: number;
  captions: string[];
  coverTitle: string;
  displayName: string;
}

export interface StorageGoalPlan {
  targetBytes: number;
  selected: ShootSession[];
  totalBytes: number;
  reached: boolean;
}

export const SHOOT_SESSION_GAP_MS = 90 * 60 * 1000;
const CAPTION_WINDOW_MS = 30 * 60 * 1000;
const MAX_SESSION_CAPTIONS = 5;

function timeOf(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

export function buildShootSessions(
  pack: CreatorPack,
  notes: readonly CreatorPackNote[],
  now = Date.now(),
): ShootSession[] {
  const sessions: ShootSession[] = [];
  let current: ShootSession | null = null;
  let unsorted: ShootSession | null = null;
  let lastTime = Number.NaN;

  const addTo = (session: ShootSession, item: SafeOffloadItem) => {
    session.media.push(item);
    if (item.category === 'videos') session.videos += 1;
    else session.photos += 1;
    session.totalBytes += item.size ?? 0;
    if (session.photos === 1 && item.category === 'images') session.coverTitle = item.title;
  };

  for (const item of pack.media) {
    const at = timeOf(item.at);
    // Thời gian hỏng/tương lai xa gom một mục chưa xếp, không tạo ranh giới buổi.
    if (Number.isNaN(at) || at > now + 24 * 60 * 60 * 1000) {
      unsorted ??= {
        id: 'session-unsorted', startAt: null, endAt: null, media: [], photos: 0,
        videos: 0, totalBytes: 0, captions: [], coverTitle: item.title, displayName: item.title,
      };
      addTo(unsorted, item);
      continue;
    }
    if (!current || at - lastTime > SHOOT_SESSION_GAP_MS) {
      current = {
        id: `session-${sessions.length + 1}`,
        startAt: item.at,
        endAt: item.at,
        media: [],
        photos: 0,
        videos: 0,
        totalBytes: 0,
        captions: [],
        coverTitle: item.title,
        displayName: item.title,
      };
      sessions.push(current);
    }
    addTo(current, item);
    current.endAt = item.at;
    lastTime = at;
  }
  if (unsorted) sessions.push(unsorted);

  const captionNotes = notes
    .filter((note) => note.kind === 'text' && (note.text ?? note.title)?.trim())
    .map((note) => ({ text: (note.text ?? note.title).trim().slice(0, 2_000), at: timeOf(note.at) }))
    .filter((note) => !Number.isNaN(note.at))
    .sort((a, b) => a.at - b.at);

  // Hai con trỏ: buổi và caption đều đã xếp theo thời gian, cửa sổ ±30 phút
  // không chồng nhau vì hai buổi cách nhau >90 phút. Tránh O(buổi × caption)
  // và Date.parse lặp lại trong vòng trong.
  const timedSessions = sessions
    .filter((session) => session.startAt && session.endAt)
    .map((session) => ({
      session,
      start: timeOf(session.startAt!),
      end: timeOf(session.endAt!),
    }));
  let sessionIndex = 0;
  for (const note of captionNotes) {
    while (
      sessionIndex < timedSessions.length &&
      timedSessions[sessionIndex]!.end + CAPTION_WINDOW_MS < note.at
    ) {
      sessionIndex += 1;
    }
    const candidate = timedSessions[sessionIndex];
    if (!candidate) break;
    if (note.at < candidate.start - CAPTION_WINDOW_MS) continue;
    const { session } = candidate;
    if (!session.captions.includes(note.text) && session.captions.length < MAX_SESSION_CAPTIONS) {
      session.captions.push(note.text);
    }
  }
  for (const session of sessions) {
    const caption = session.captions[0]?.split('\n')[0]?.trim();
    if (caption) {
      session.displayName = caption.slice(0, 80);
    } else if (session.startAt) {
      const hour = new Date(session.startAt).getHours();
      const part = hour < 11 ? 'sáng' : hour < 14 ? 'trưa' : hour < 18 ? 'chiều' : 'tối';
      session.displayName = `Nhận buổi ${part} · ${session.coverTitle}`;
    } else {
      session.displayName = `Chưa xếp · ${session.coverTitle}`;
    }
  }
  return sessions;
}

/** Chọn ít buổi nhất (buổi nặng nhất trước) để chạm mục tiêu dung lượng. */
export function planStorageGoal(
  sessions: readonly ShootSession[],
  targetBytes: number,
): StorageGoalPlan {
  const target = Math.max(0, Math.floor(targetBytes));
  const selected: ShootSession[] = [];
  let totalBytes = 0;
  for (const session of [...sessions].sort((a, b) => b.totalBytes - a.totalBytes)) {
    if (totalBytes >= target) break;
    selected.push(session);
    totalBytes += session.totalBytes;
  }
  selected.sort((a, b) => (a.startAt ?? '').localeCompare(b.startAt ?? ''));
  return { targetBytes: target, selected, totalBytes, reached: totalBytes >= target };
}

export function buildShootSessionPlan(
  sessions: readonly ShootSession[],
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
  targetBytes = 5 * 1024 * 1024 * 1024,
): string {
  const totalBytes = sessions.reduce((sum, session) => sum + session.totalBytes, 0);
  const goal = planStorageGoal(sessions, targetBytes);
  const targetLabel = formatBytes(goal.targetBytes);
  const lines = [
    'AirBridge — Kế hoạch Buổi chụp',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Buổi: ${sessions.length} · Media verified: ${sessions.reduce((n, s) => n + s.media.length, 0)} · Tổng tệp đã nhận: ${formatBytes(totalBytes)} (${totalBytes} byte)`,
    'Thời gian là lúc AirBridge nhận mục, không phải EXIF/thời gian chụp gốc.',
    'File này có thể chứa caption chữ từ Hộp thư — kiểm tra kỹ trước khi chia sẻ.',
    `Mục tiêu ${targetLabel}: ${goal.reached ? 'đạt' : 'chưa đạt'} với ${goal.selected.length} buổi nặng nhất (${formatBytes(goal.totalBytes)}). Đây là tổng tệp trên PC, không hứa iPhone trống đúng số này.`,
    '',
  ];
  sessions.forEach((session, index) => {
    lines.push(
      `BUỔI ${index + 1}${goal.selected.includes(session) ? ` ✓ chọn cho mục tiêu ${targetLabel}` : ''}: ${session.startAt ?? 'không rõ thời gian'} → ${session.endAt ?? 'không rõ thời gian'}`,
      `${session.photos} ảnh · ${session.videos} video · ${formatBytes(session.totalBytes)} · Tên gợi ý: ${session.displayName} · Bìa: ${session.coverTitle}`,
    );
    if (session.captions.length > 0) {
      lines.push('Caption gần buổi:');
      session.captions.forEach((caption) => lines.push(`- ${caption}`));
    }
    session.media.forEach((item, mediaIndex) => {
      lines.push(
        `  ${mediaIndex + 1}. ${item.title} · ${formatBytes(item.size ?? 0)} · SHA-256 ${item.sha256?.toLowerCase()}`,
        `     PC: ${item.relativePath}`,
      );
    });
    lines.push('');
  });
  lines.push(
    'KIỂM TRA TRƯỚC KHI ĐĂNG/XOÁ:',
    '- Mở bản trên PC trước; kiểm tra riêng tư, EXIF/GPS, người xuất hiện và bản quyền nhạc.',
    '- Nếu bật iCloud Photos, xoá trên iPhone có thể xoá lan sang thiết bị khác.',
    '- AirBridge không tự đăng bài và không tự xoá iPhone.',
    '',
  );
  return `${lines.join('\n')}\n`;
}
