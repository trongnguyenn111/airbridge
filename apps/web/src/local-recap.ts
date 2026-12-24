// Local Recap: thẻ tổng kết buổi chụp/chia sẻ chỉ gồm số đếm đã đo trong
// Hộp thư. Không chứa tên file, caption, đường dẫn hay dữ liệu cá nhân; không
// tự đăng/chia sẻ và không gọi dung lượng tệp là dung lượng iPhone đã trống.

import type { BurstRescueSummary } from './burst-rescue.js';
import type { CreatorPack } from './creator-pack.js';
import type { PrivacyPreflightSummary } from './privacy-preflight.js';
import type { ShootSession } from './shoot-sessions.js';

export interface LocalRecap {
  sessions: number;
  photos: number;
  videos: number;
  mediaBytes: number;
  captions: number;
  burstGroups: number;
  burstReviewCandidates: number;
  privacySignals: number;
}

export function summarizeLocalRecap(
  pack: CreatorPack,
  sessions: readonly ShootSession[],
  burst: BurstRescueSummary,
  privacy: PrivacyPreflightSummary,
): LocalRecap {
  return {
    sessions: sessions.length,
    photos: pack.media.filter((item) => item.category === 'images').length,
    videos: pack.media.filter((item) => item.category === 'videos').length,
    mediaBytes: pack.totalBytes,
    captions: pack.captions.length,
    burstGroups: burst.groupCount,
    burstReviewCandidates: burst.reviewCount,
    privacySignals: privacy.total,
  };
}

export function buildLocalRecapText(
  recap: LocalRecap,
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  return [
    'AirBridge — Tổng kết local',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `${recap.sessions} buổi chụp · ${recap.photos} ảnh · ${recap.videos} video · ${formatBytes(recap.mediaBytes)} tệp đã verified trên PC`,
    `${recap.captions} caption · ${recap.burstGroups} cụm ảnh liên tục cần rà soát (${recap.burstReviewCandidates} ảnh ứng viên)`,
    `${recap.privacySignals} dấu hiệu riêng tư cần kiểm tra trước khi chia sẻ`,
    '',
    'Thẻ này chỉ chứa số đếm, không chứa tên file/caption/đường dẫn.',
    'Dung lượng trên là tổng tệp trên PC, không phải dung lượng iPhone đã trống.',
    'AirBridge không tự đăng bài, không tự chia sẻ và không tự xoá iPhone.',
    '',
  ].join('\n');
}
