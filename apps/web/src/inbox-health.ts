// Inbox Summary + Release Notes Draft + Screenshot Checklist.
// Điểm chỉ phụ, thành phần đếm là chính; không gamification.

export interface InboxHealthItem {
  id: string;
  kind: string;
  title: string;
  text?: string;
  checksumStatus?: string;
  duplicateOf?: string;
  dangerous?: boolean;
  quarantined?: boolean;
  linkSafety?: string;
}

export interface InboxHealth {
  total: number;
  verified: number;
  verifiedPercent: number | null;
  duplicates: number;
  needsReview: number;
  score: number | null;
  formula: string;
}

export const INBOX_HEALTH_FORMULA =
  'score-v1 = round(100 × verified/total) − 2×duplicates − 3×needsReview, kẹp 0..100; rỗng = không điểm';

export function summarizeInboxHealth(items: readonly InboxHealthItem[]): InboxHealth {
  const total = items.length;
  const verified = items.filter((item) => item.checksumStatus === 'verified').length;
  const duplicates = items.filter((item) => item.duplicateOf).length;
  const needsReview = items.filter(
    (item) =>
      item.dangerous ||
      item.quarantined ||
      item.checksumStatus === 'mismatch' ||
      item.linkSafety === 'blocked' ||
      (item.kind === 'file' && item.checksumStatus !== 'verified'),
  ).length;
  if (total === 0) {
    return { total, verified, verifiedPercent: null, duplicates, needsReview, score: null, formula: INBOX_HEALTH_FORMULA };
  }
  const verifiedPercent = Math.round((verified / total) * 100);
  const score = Math.max(0, Math.min(100, verifiedPercent - 2 * duplicates - 3 * needsReview));
  return { total, verified, verifiedPercent, duplicates, needsReview, score, formula: INBOX_HEALTH_FORMULA };
}

export function buildReleaseNotesDraft(
  health: InboxHealth,
  generatedAt = new Date(),
): string {
  return [
    'AirBridge v1.5.0 — Release Notes Draft (LOCAL, chưa phát hành)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    'Bản nháp local, không phải thông báo phát hành. Không chứa đường dẫn/IP/thông tin riêng tư.',
    '',
    'Điểm nổi bật dự kiến:',
    '- Gửi nhiều thiết bị, biên nhận SHA, tải cập nhật verified trong app.',
    '- Safe Offload, Buổi chụp, Burst Rescue, Privacy Preflight, Study Pack, Exam Week.',
    '- Caption Bank, Link Vault, Focus Mode, Print Pack, Memory Lane, Backup Buddy.',
    '- Phím tắt Hộp thư, preset lọc, sắp xếp, thẻ gọn/thoáng, gập thẻ thông minh.',
    '',
    `Hộp thư local lúc tạo nháp: ${health.total} mục · ${health.verified} verified · ${health.needsReview} cần rà soát.`,
    'Chưa đo: iPhone 4G thật, Windows/Dell thật, Wake Lock/clipboard iOS thật.',
    '',
  ].join('\n');
}

export function buildScreenshotChecklist(generatedAt = new Date()): string {
  return [
    'AirBridge — Screenshot / Real-device Checklist',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    'Mục chưa đo ghi UNMEASURED, không tự đánh dấu đạt.',
    '',
    '- [ ] Desktop 1280px — trạng thái: ____ · commit: ____ · ngày: ____',
    '- [ ] Mobile 390px giả lập — trạng thái: ____ · commit: ____ · ngày: ____',
    '- [ ] iPhone thật Safari quét QR Wi-Fi — UNMEASURED',
    '- [ ] iPhone thật 4G quét QR Khác mạng — UNMEASURED',
    '- [ ] Windows/Dell thật cài Setup — UNMEASURED',
    '- [ ] Windows Explorer kéo thả file ra — UNMEASURED',
    '- [ ] Wake Lock/clipboard iOS thật — UNMEASURED',
    '- [ ] Zoom 200% + dark mode + font scaling — UNMEASURED',
    '',
  ].join('\n');
}
