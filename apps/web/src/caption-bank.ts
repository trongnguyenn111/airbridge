// Caption Bank: gom caption từ mục chữ, khử trùng theo chuẩn hoá nhẹ,
// trích hashtag/mention, chép bản an toàn đã ẩn dữ liệu nhạy cảm hoặc bản gốc
// khi người dùng bấm rõ ràng. Không AI viết lại, không tự đăng.

import { redactSensitiveText, summarizePrivacyPreflight } from './privacy-preflight.js';
import type { CreatorPack } from './creator-pack.js';

export interface CaptionBankEntry {
  caption: string;
  safeCaption: string;
  count: number;
  hashtags: string[];
  mentions: string[];
  sensitiveCount: number;
}

export interface CaptionBankSummary {
  entries: CaptionBankEntry[];
  totalCaptions: number;
  duplicateCount: number;
  hashtagCount: number;
}

function normalizeKey(caption: string): string {
  return caption
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
}

function extractTags(caption: string, marker: '#' | '@'): string[] {
  const withoutUrls = caption.replace(/https?:\/\/\S+/gi, ' ');
  const pattern =
    marker === '#'
      ? /(?:^|\s)#([\p{L}\p{N}_]{2,50})/gu
      : /(?:^|\s)@([\p{L}\p{N}_.]{2,50})/gu;
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const match of withoutUrls.matchAll(pattern)) {
    const tag = `${marker}${match[1]}`;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export function summarizeCaptionBank(captions: readonly string[]): CaptionBankSummary {
  const byKey = new Map<string, CaptionBankEntry>();
  let duplicateCount = 0;
  for (const raw of captions) {
    const caption = raw.trim();
    if (!caption) continue;
    // Caption Bank chỉ giữ caption thật: bỏ link thuần, ghi chú hạn/ngày và
    // ghi chú học tập ngắn đã có thẻ riêng, tránh biến mọi text thành caption.
    if (/^https?:\/\/\S+$/i.test(caption)) continue;
    if (/\b\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?\b/.test(caption) && !caption.includes('#')) continue;
    const key = normalizeKey(caption);
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
      duplicateCount += 1;
      continue;
    }
    const privacy = summarizePrivacyPreflight({
      media: [],
      captions: [caption],
      links: [],
      totalBytes: 0,
      excludedCount: 0,
      omittedCaptions: 0,
      omittedLinks: 0,
    } satisfies CreatorPack);
    byKey.set(key, {
      caption,
      safeCaption: redactSensitiveText(caption),
      count: 1,
      hashtags: extractTags(caption, '#'),
      mentions: extractTags(caption, '@'),
      sensitiveCount: privacy.total,
    });
  }
  const entries = [...byKey.values()];
  return {
    entries,
    totalCaptions: entries.reduce((sum, entry) => sum + entry.count, 0),
    duplicateCount,
    hashtagCount: new Set(entries.flatMap((entry) => entry.hashtags.map((tag) => tag.toLowerCase()))).size,
  };
}
