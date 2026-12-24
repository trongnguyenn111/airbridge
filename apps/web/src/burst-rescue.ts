// Burst Rescue: gợi ý rà soát ảnh chụp liên tục trong media đã verified.
// Chỉ suy luận từ tên file tuần tự + dung lượng gần nhau + thời gian nhận gần
// nhau. KHÔNG xem nội dung ảnh, không khẳng định giống nhau/mờ/đẹp hơn và
// không tự xoá iPhone; người dùng phải mở từng ảnh trước khi quyết định.

import type { SafeOffloadItem } from './safe-offload.js';

export interface BurstGroup {
  id: string;
  /** Ảnh gợi ý giữ lại để xem trước: file lớn nhất, hoà thì nhận sớm nhất. */
  keeper: SafeOffloadItem;
  /** Ảnh còn lại trong cụm, chỉ là ứng viên rà soát. */
  review: SafeOffloadItem[];
  totalBytes: number;
  reviewBytes: number;
  startAt: string;
  endAt: string;
}

export interface BurstRescueSummary {
  groups: BurstGroup[];
  groupCount: number;
  reviewCount: number;
  reviewBytes: number;
}

export const BURST_MAX_RECEIVED_GAP_MS = 2 * 60 * 1000;
export const BURST_MIN_SIZE_RATIO = 0.85;
export const BURST_MIN_GROUP_SIZE = 3;

interface ParsedName {
  prefix: string;
  sequence: number;
  extension: string;
}

const SCREENSHOT_RE = /(screenshot|screen[ _-]?shot|ảnh chụp màn hình|anh chup man hinh|chụp màn hình)/i;

function parseSequenceName(title: string): ParsedName | null {
  const base = title.split(/[\\/]/).pop() ?? title;
  const match = /^(.*?)(\d{3,})\.([a-z0-9]{2,5})$/i.exec(base.trim());
  if (!match) return null;
  const prefix = match[1]!
    .toLowerCase()
    .replace(/[\s_-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!prefix || SCREENSHOT_RE.test(base)) return null;
  const sequence = Number(match[2]);
  if (!Number.isSafeInteger(sequence)) return null;
  return { prefix, sequence, extension: match[3]!.toLowerCase() };
}

function receivedAt(item: SafeOffloadItem): number {
  return Date.parse(item.at);
}

function canContinueBurst(
  previous: { item: SafeOffloadItem; parsed: ParsedName; at: number },
  next: { item: SafeOffloadItem; parsed: ParsedName; at: number },
): boolean {
  if (previous.parsed.prefix !== next.parsed.prefix) return false;
  if (previous.parsed.extension !== next.parsed.extension) return false;
  // Cùng tên tuần tự vẫn có thể đến từ hai iPhone/nguồn khác nhau.
  if (previous.item.from !== next.item.from || previous.item.source !== next.item.source) return false;
  const sequenceGap = next.parsed.sequence - previous.parsed.sequence;
  if (sequenceGap !== 1) return false;
  const receivedGap = next.at - previous.at;
  if (!Number.isFinite(receivedGap) || receivedGap < 0 || receivedGap > BURST_MAX_RECEIVED_GAP_MS) {
    return false;
  }
  const previousSize = previous.item.size ?? 0;
  const nextSize = next.item.size ?? 0;
  if (previousSize <= 0 || nextSize <= 0) return false;
  return Math.min(previousSize, nextSize) / Math.max(previousSize, nextSize) >= BURST_MIN_SIZE_RATIO;
}

export function summarizeBurstRescue(
  media: readonly SafeOffloadItem[],
): BurstRescueSummary {
  // Parse mỗi tên đúng một lần; sort theo prefix/sequence giúp thuật toán
  // tuyến tính sau sort, tránh so sánh mọi cặp khi Hộp thư có 10.000 mục.
  const candidates = media
    .filter((item) => item.category === 'images')
    .map((item) => ({ item, parsed: parseSequenceName(item.title), at: receivedAt(item) }))
    .filter(
      (entry): entry is { item: SafeOffloadItem; parsed: ParsedName; at: number } =>
        entry.parsed !== null && Number.isFinite(entry.at),
    )
    .sort((a, b) => {
      const byPrefix = a.parsed.prefix.localeCompare(b.parsed.prefix);
      if (byPrefix !== 0) return byPrefix;
      const byExtension = a.parsed.extension.localeCompare(b.parsed.extension);
      if (byExtension !== 0) return byExtension;
      return a.parsed.sequence - b.parsed.sequence || a.at - b.at;
    });

  const groups: BurstGroup[] = [];
  let chain: typeof candidates = [];

  const flush = () => {
    const sizes = chain.map((entry) => entry.item.size ?? 0);
    const sizeRangeRatio = sizes.length
      ? Math.min(...sizes) / Math.max(...sizes)
      : 0;
    if (chain.length >= BURST_MIN_GROUP_SIZE && sizeRangeRatio >= 0.75) {
      const orderedByReceived = [...chain].sort((a, b) => a.at - b.at);
      const keeperEntry = [...chain].sort((a, b) => {
        const bySize = (b.item.size ?? 0) - (a.item.size ?? 0);
        return bySize !== 0 ? bySize : a.at - b.at;
      })[0]!;
      const review = orderedByReceived
        .filter((entry) => entry.item.id !== keeperEntry.item.id)
        .map((entry) => entry.item);
      groups.push({
        id: `burst-${groups.length + 1}`,
        keeper: keeperEntry.item,
        review,
        totalBytes: chain.reduce((sum, entry) => sum + (entry.item.size ?? 0), 0),
        reviewBytes: review.reduce((sum, item) => sum + (item.size ?? 0), 0),
        startAt: orderedByReceived[0]!.item.at,
        endAt: orderedByReceived[orderedByReceived.length - 1]!.item.at,
      });
    }
    chain = [];
  };

  for (const entry of candidates) {
    const previous = chain[chain.length - 1];
    if (!previous || canContinueBurst(previous, entry)) {
      chain.push(entry);
    } else {
      flush();
      chain = [entry];
    }
  }
  flush();

  groups.sort((a, b) => Date.parse(b.endAt) - Date.parse(a.endAt));
  return {
    groups,
    groupCount: groups.length,
    reviewCount: groups.reduce((sum, group) => sum + group.review.length, 0),
    reviewBytes: groups.reduce((sum, group) => sum + group.reviewBytes, 0),
  };
}

export function buildBurstRescuePlan(
  summary: BurstRescueSummary,
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  const lines = [
    'AirBridge — Kế hoạch rà soát ảnh chụp liên tục (Burst Rescue)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Cụm gợi ý rà soát: ${summary.groupCount} · Ảnh ứng viên: ${summary.reviewCount} · Tổng tệp ứng viên: ${formatBytes(summary.reviewBytes)} (${summary.reviewBytes} byte)`,
    'Đây chỉ là gợi ý từ tên file tuần tự, dung lượng gần nhau và thời gian AirBridge nhận gần nhau.',
    'AirBridge không xem nội dung ảnh, không khẳng định các ảnh giống nhau, mờ hay kém đẹp hơn.',
    'Không xoá theo danh sách này khi chưa mở từng ảnh trên PC và kiểm tra iCloud Photos.',
    '',
  ];

  summary.groups.forEach((group, index) => {
    lines.push(
      `CỤM ${index + 1}: ${group.startAt} → ${group.endAt} · ${group.review.length + 1} ảnh · ${formatBytes(group.totalBytes)}`,
      `  Gợi ý xem/giữ trước: ${group.keeper.title} · ${formatBytes(group.keeper.size ?? 0)} · SHA-256 ${group.keeper.sha256?.toLowerCase()}`,
      `    PC: ${group.keeper.relativePath}`,
      '  Ứng viên rà soát:',
    );
    group.review.forEach((item) => {
      lines.push(
        `  - ${item.title} · ${formatBytes(item.size ?? 0)} · SHA-256 ${item.sha256?.toLowerCase()}`,
        `    PC: ${item.relativePath}`,
      );
    });
    lines.push('');
  });

  lines.push(
    'KIỂM TRA TRƯỚC KHI XOÁ:',
    '- Mở ảnh gợi ý giữ và từng ảnh ứng viên; ảnh lớn nhất chưa chắc đẹp/nét nhất.',
    '- Kiểm tra người, khoảnh khắc, EXIF/GPS và bản quyền trước khi đăng/chia sẻ kế hoạch này.',
    '- Nếu bật iCloud Photos, xoá trên iPhone có thể xoá lan sang thiết bị khác.',
    '- AirBridge không tự xoá iPhone và không hứa dung lượng trống thêm đúng số trên.',
    '',
  );
  return `${lines.join('\n')}\n`;
}
