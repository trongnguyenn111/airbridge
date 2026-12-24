// Privacy Preflight: rà soát caption/link/tên file trước khi chia sẻ gói đăng
// bài. Chỉ đếm loại dữ liệu nhạy cảm, không hiện giá trị trong cảnh báo.
// Bản chia sẻ an toàn ẩn email/SĐT/OTP/dãy số dài, bỏ query/fragment của link
// và chỉ giữ tên file (không đường dẫn PC). Đây là lớp giảm rủi ro, không bảo
// đảm phát hiện mọi thông tin riêng tư trong ảnh/video/caption.

import type { CreatorPack } from './creator-pack.js';
import { extractSmartTextEntities } from './smart-text.js';

export interface PrivacyPreflightSummary {
  emails: number;
  phones: number;
  otps: number;
  longNumbers: number;
  sensitiveLinks: number;
  total: number;
}

const EMAIL_RE = /[^\s<>"'@]+@[^\s<>"'@]+\.[^\s<>"'@]+/g;
const LONG_NUMBER_RE = /(?<![\p{L}\p{N}])(?:\d[ -]?){8,18}\d(?![\p{L}\p{N}])/gu;
const SENSITIVE_QUERY_RE =
  /^(?:access_?token|auth|code|key|password|secret|session|sig|signature|token)$/i;

function countMatches(text: string, pattern: RegExp): number {
  pattern.lastIndex = 0;
  return [...text.matchAll(pattern)].length;
}

export function sanitizeShareLink(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '[link đã ẩn]';
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return '[link đã ẩn]';
  }
}

function hasSensitiveLinkParts(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hash) return true;
    return [...url.searchParams.keys()].some((key) => SENSITIVE_QUERY_RE.test(key));
  } catch {
    return true;
  }
}

export function redactSensitiveText(text: string): string {
  let out = text.replace(/https?:\/\/[^\s<>"']+/gi, (raw) => sanitizeShareLink(raw));
  out = out.replace(EMAIL_RE, '[email đã ẩn]');

  // Dùng bộ trích xuất đã kiểm chứng SĐT/OTP để tránh ẩn nhầm năm/giá tiền.
  const entities = extractSmartTextEntities(out, 100)
    .filter((entity) => entity.kind === 'phone' || entity.kind === 'otp')
    .sort((a, b) => b.start - a.start);
  for (const entity of entities) {
    const label = entity.kind === 'phone' ? '[SĐT đã ẩn]' : '[mã xác thực đã ẩn]';
    out = `${out.slice(0, entity.start)}${label}${out.slice(entity.end)}`;
  }

  out = out.replace(LONG_NUMBER_RE, (candidate) => {
    const digits = candidate.replace(/\D/g, '');
    return digits.length >= 9 && digits.length <= 19 ? '[dãy số đã ẩn]' : candidate;
  });
  return out;
}

export function summarizePrivacyPreflight(pack: CreatorPack): PrivacyPreflightSummary {
  // Caption quét đầy đủ. Tên file chỉ quét entities khi có dấu hiệu SĐT/OTP
  // thật (IMG_10001 không cần chạy bộ trích xuất cho từng mục trong 10.000 mục).
  const texts = [
    ...pack.captions,
    ...pack.media
      .map((item) => item.title)
      .filter(
        (title) =>
          title.includes('@') ||
          /(?:\+84|0[35789])[\s.-]?\d/.test(title) ||
          /(?:otp|mã xác thực|verification code)/i.test(title) ||
          /(?:\d[ -]?){8,}\d/.test(title),
      ),
  ];
  let emails = 0;
  let phones = 0;
  let otps = 0;
  let longNumbers = 0;

  for (const text of texts) {
    emails += countMatches(text, EMAIL_RE);
    const withoutEmails = text.replace(EMAIL_RE, ' ');
    const entities = extractSmartTextEntities(withoutEmails, 100);
    phones += entities.filter((entity) => entity.kind === 'phone').length;
    otps += entities.filter((entity) => entity.kind === 'otp').length;
    const redacted = redactSensitiveText(withoutEmails);
    longNumbers += countMatches(redacted, /\[dãy số đã ẩn\]/g);
  }

  const sensitiveLinks = pack.links.filter(hasSensitiveLinkParts).length;
  const total = emails + phones + otps + longNumbers + sensitiveLinks;
  return { emails, phones, otps, longNumbers, sensitiveLinks, total };
}

export function buildSafeShareManifest(
  pack: CreatorPack,
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  const preflight = summarizePrivacyPreflight(pack);
  const lines = [
    'AirBridge — Gói chia sẻ an toàn (Privacy Preflight)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Media đã verified: ${pack.media.length} · Tổng ${formatBytes(pack.totalBytes)} (${pack.totalBytes} byte)`,
    `Đã ẩn/gỡ trong bản này: ${preflight.emails} email · ${preflight.phones} SĐT · ${preflight.otps} mã xác thực · ${preflight.longNumbers} dãy số dài · ${preflight.sensitiveLinks} link có phần nhạy cảm`,
    'Bản này không chứa đường dẫn PC, query/fragment của link hay giá trị email/SĐT/mã xác thực tìm thấy trong caption/tên file.',
    'Vẫn phải tự kiểm tra nội dung ảnh/video, người xuất hiện, EXIF/GPS và caption; bộ lọc không bảo đảm bắt hết thông tin riêng tư.',
    '',
    'MEDIA (chỉ tên file):',
  ];

  pack.media.forEach((item, index) => {
    lines.push(
      `${index + 1}. ${redactSensitiveText(item.title)} · ${formatBytes(item.size ?? 0)} · SHA-256 ${item.sha256?.toLowerCase()}`,
    );
  });

  lines.push('', 'CAPTION ĐÃ ẨN DỮ LIỆU NHẠY CẢM:');
  if (pack.captions.length === 0) lines.push('(chưa có caption)');
  else pack.captions.forEach((caption, index) => {
    lines.push(`${index + 1}. ${redactSensitiveText(caption)}`);
  });

  if (pack.links.length > 0) {
    lines.push('', 'LINK ĐÃ BỎ QUERY/FRAGMENT:');
    pack.links.forEach((link, index) => lines.push(`${index + 1}. ${sanitizeShareLink(link)}`));
  }

  lines.push(
    '',
    'KIỂM TRA TRƯỚC KHI CHIA SẺ:',
    '- Mở từng ảnh/video, kiểm tra mặt người, biển số, giấy tờ, màn hình và vị trí.',
    '- Ảnh gốc có thể chứa EXIF/GPS; manifest an toàn không làm sạch metadata trong file media.',
    '- AirBridge không tự đăng bài và không bảo đảm nền tảng giữ nguyên chất lượng.',
    '',
  );
  return `${lines.join('\n')}\n`;
}
