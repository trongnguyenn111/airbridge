// Gói đăng bài (Creator Pack): biến media đã checksum-verified trên PC thành
// danh sách đăng theo thứ tự thời gian + caption lấy từ mục chữ/link trong
// Hộp thư. Không tự đăng, không sửa file, không hứa nền tảng sẽ giữ chất lượng.

import {
  summarizeSafeOffload,
  type SafeOffloadItem,
  type SafeOffloadSummary,
} from './safe-offload.js';

export interface CreatorPackNote {
  id: string;
  kind: string;
  title: string;
  at: string;
  text?: string;
  url?: string;
}

export interface CreatorPack {
  media: SafeOffloadItem[];
  captions: string[];
  links: string[];
  totalBytes: number;
  excludedCount: number;
  omittedCaptions: number;
  omittedLinks: number;
}

const MAX_CAPTIONS = 20;
const MAX_CAPTION_CHARS = 2_000;

function cleanNote(value: string | undefined): string {
  return (value ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_CAPTION_CHARS);
}

export function buildCreatorPack(
  items: readonly (SafeOffloadItem & CreatorPackNote)[],
  precomputedOffload?: SafeOffloadSummary,
): CreatorPack {
  // SmartInbox đã tính Safe Offload cho thẻ tóm tắt; tái dùng để không quét/
  // khử trùng SHA toàn bộ Hộp thư lần hai trên iPhone yếu.
  const offload = precomputedOffload ?? summarizeSafeOffload(items);
  const media = [...offload.items].sort((a, b) => {
    const byTime = Date.parse(a.at) - Date.parse(b.at);
    return Number.isNaN(byTime) || byTime === 0 ? a.title.localeCompare(b.title) : byTime;
  });

  const captions: string[] = [];
  const links: string[] = [];
  const seenCaptions = new Set<string>();
  const seenLinks = new Set<string>();
  let omittedCaptions = 0;
  let omittedLinks = 0;
  const notes = items
    .filter((item) => item.kind === 'text' || item.kind === 'link')
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const note of notes) {
    const text = cleanNote(note.text ?? (note.kind === 'text' ? note.title : ''));
    if (text && !seenCaptions.has(text)) {
      seenCaptions.add(text);
      if (captions.length < MAX_CAPTIONS) captions.push(text); else omittedCaptions += 1;
    }
    const url = cleanNote(note.url ?? (note.kind === 'link' ? note.title : ''));
    if (/^https?:\/\//i.test(url) && !seenLinks.has(url)) {
      seenLinks.add(url);
      if (links.length < MAX_CAPTIONS) links.push(url); else omittedLinks += 1;
    }
  }

  return {
    media,
    captions,
    links,
    totalBytes: media.reduce((sum, item) => sum + (item.size ?? 0), 0),
    excludedCount: offload.excludedCount + offload.duplicateCopies.count,
    omittedCaptions,
    omittedLinks,
  };
}

export function buildCreatorPackManifest(
  pack: CreatorPack,
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  const lines = [
    'AirBridge — Gói đăng bài (Creator Pack)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Media đã verified trên PC: ${pack.media.length} · Tổng ${formatBytes(pack.totalBytes)} (${pack.totalBytes} byte)`,
    `Mục bị loại khỏi gói (trùng/chưa verified/không an toàn): ${pack.excludedCount}`,
    `Caption/link bị bỏ vì vượt trần ${MAX_CAPTIONS}: ${pack.omittedCaptions}/${pack.omittedLinks}`,
    'Manifest này KHÔNG chứa file media; file gốc trên PC có thể còn EXIF/GPS.',
    '',
    'THỨ TỰ ĐĂNG GỢI Ý (cũ → mới, tự đổi theo ý bạn):',
  ];
  pack.media.forEach((item, index) => {
    lines.push(
      `${index + 1}. ${item.title} · ${formatBytes(item.size ?? 0)} · SHA-256 ${item.sha256?.toLowerCase()}`,
      `   PC: ${item.relativePath}`,
    );
  });
  lines.push('', 'CAPTION TỪ HỘP THƯ:');
  if (pack.captions.length === 0) lines.push('(chưa có mục chữ nào trong Hộp thư)');
  else pack.captions.forEach((caption, index) => lines.push(`${index + 1}. ${caption}`));
  if (pack.links.length > 0) {
    lines.push('', 'LINK KÈM THEO:');
    pack.links.forEach((link, index) => lines.push(`${index + 1}. ${link}`));
  }
  lines.push(
    '',
    'KIỂM TRA TRƯỚC KHI ĐĂNG:',
    '- Mở từng file trên PC, kiểm tra quyền riêng tư/người xuất hiện và nhạc/bản quyền.',
    '- Ảnh gốc có thể chứa EXIF/vị trí; tự xoá metadata nếu không muốn lộ nơi chụp.',
    '- AirBridge không tự đăng bài và không bảo đảm nền tảng giữ nguyên chất lượng.',
    '',
  );
  return `${lines.join('\n')}\n`;
}
