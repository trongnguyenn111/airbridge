// Hộp thư thông minh (vòng r6): trích link http/https, số điện thoại VN/quốc tế
// và mã OTP-like từ nội dung chữ thành thẻ bấm mở/gọi/sao chép.
// Nguyên tắc an toàn:
// - Chỉ nhận link có scheme http:// hoặc https:// viết tường minh, kiểm chứng bằng
//   URL parser (chặn javascript:/data:/vbscript:/file:/blob:, link tương đối
//   //host, link chứa user:pass@, host rỗng/không có dấu chấm trừ localhost/IP).
// - Số điện thoại phải khớp định dạng VN (di động 03/05/07/08/09, cố định 02x,
//   tổng đài 1800/1900, +84/0084) hoặc E.164 quốc tế (+..., 7–15 chữ số, +1 kiểm
//   tra mã vùng/tổng đài NANP). Không cắt số con từ dãy số dài hơn.
// - Mã OTP chỉ nhận khi có ngữ cảnh rõ (OTP/mã xác thực/verification code...),
//   tránh nhầm năm/giá tiền/số thứ tự thành mã.
// - Trích xuất thuần túy, không tự mở/gọi/sao chép gì; UI chỉ hành động khi người
//   dùng bấm thẻ. Quét tối đa SMART_TEXT_MAX_SCAN_CHARS ký tự đầu để tránh tốn CPU
//   với ghi chú rất dài, tối đa SMART_TEXT_MAX_ENTITIES thẻ mỗi mục.

export const SMART_TEXT_MAX_SCAN_CHARS = 20_000;
export const SMART_TEXT_MAX_ENTITIES = 12;

export type SmartTextEntityKind = 'link' | 'phone' | 'otp';

export interface SmartTextEntity {
  kind: SmartTextEntityKind;
  /** Giá trị sao chép: URL đã chuẩn hóa / số E.164 (+84...) / mã OTP. */
  value: string;
  /** Chữ hiển thị trên thẻ. */
  display: string;
  /** Chỉ link/phone: href đã kiểm chứng (https://... hoặc tel:+...). */
  href?: string;
  /** Chỉ link: tên miền để người dùng nhận diện trước khi mở. */
  host?: string;
  /** Vị trí trong text gốc (theo ký tự đã quét). */
  start: number;
  end: number;
}

/**
 * Kiểm chứng một URL ứng viên: chỉ http/https, có host thật (có dấu chấm,
 * localhost hoặc IP), không chứa thông tin đăng nhập nhúng (user:pass@).
 * Trả URL đã chuẩn hóa hoặc null. UI dùng lại hàm này trước khi gắn href.
 */
export function validateSmartLink(raw: string): string | null {
  if (!raw || raw.length > 4096) return null;
  // URL parser tự nuốt tab/xuống dòng — chặn thẳng để địa chỉ hiện = địa chỉ mở.
  // eslint-disable-next-line no-control-regex -- kiểm tra ký tự điều khiển trong URL
  if (/[\s\u0000-\u001f\u007f]/.test(raw)) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
  if (!isIp && host !== 'localhost' && !host.includes('.')) return null;
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return null;
  return parsed.toString();
}

function trimLinkTail(candidate: string): string {
  let out = candidate;
  for (;;) {
    if (!out) return out;
    const last = out[out.length - 1]!;
    if ('.,;:!?…'.includes(last)) {
      out = out.slice(0, -1);
      continue;
    }
    if (last === ')' || last === ']' || last === '}') {
      const open = last === ')' ? '(' : last === ']' ? '[' : '{';
      const opens = out.split(open).length - 1;
      const closes = out.split(last).length - 1;
      if (closes > opens) {
        out = out.slice(0, -1);
        continue;
      }
    }
    return out;
  }
}

interface PhoneInfo {
  /** Số chuẩn E.164 (+84...) hoặc tổng đài 1800/1900 giữ nguyên. */
  value: string;
  display: string;
  href: string;
}

function formatVnMobile(domestic: string): string {
  return `${domestic.slice(0, 4)} ${domestic.slice(4, 7)} ${domestic.slice(7)}`;
}

function formatVnLandline(domestic: string): string {
  const areaLen = domestic.startsWith('024') || domestic.startsWith('028') ? 3 : 4;
  const area = domestic.slice(0, areaLen);
  const rest = domestic.slice(areaLen);
  const mid = Math.ceil(rest.length / 2);
  return `${area} ${rest.slice(0, mid)} ${rest.slice(mid)}`;
}

/**
 * Kiểm chứng một ứng viên số điện thoại (có thể chứa khoảng trắng/./-/ngoặc).
 * Trả thông tin chuẩn hóa hoặc null nếu không phải số VN/quốc tế hợp lệ.
 */
export function validateSmartPhone(raw: string): PhoneInfo | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 24) return null;
  if (!/^\+?[\d\s.\-()]+$/.test(trimmed)) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  const vnFromSubscriber = (subscriber: string): PhoneInfo | null => {
    // subscriber: phần sau +84 (không có số 0 đầu).
    if (/^[35789]\d{8}$/.test(subscriber)) {
      const domestic = `0${subscriber}`;
      return { value: `+84${subscriber}`, display: formatVnMobile(domestic), href: `tel:+84${subscriber}` };
    }
    if (/^2\d{9}$/.test(subscriber)) {
      const domestic = `0${subscriber}`;
      return { value: `+84${subscriber}`, display: formatVnLandline(domestic), href: `tel:+84${subscriber}` };
    }
    return null;
  };

  if (hasPlus) {
    if (digits.startsWith('84')) return vnFromSubscriber(digits.slice(2));
    // E.164: mã quốc gia không bắt đầu bằng 0, tổng 7–15 chữ số.
    if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
    if (digits.startsWith('1')) {
      // NANP (+1): đúng 11 chữ số, mã vùng và đầu số đều bắt đầu 2–9.
      if (!/^1[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return null;
    }
    return { value: `+${digits}`, display: trimmed.replace(/\s+/g, ' '), href: `tel:+${digits}` };
  }

  if (digits.startsWith('0084')) return vnFromSubscriber(digits.slice(4));
  if (/^84[35789]\d{8}$/.test(digits) || /^842\d{9}$/.test(digits)) {
    return vnFromSubscriber(digits.slice(2));
  }
  if (/^0[35789]\d{8}$/.test(digits)) {
    return { value: `+84${digits.slice(1)}`, display: formatVnMobile(digits), href: `tel:+84${digits.slice(1)}` };
  }
  if (/^02\d{9}$/.test(digits)) {
    return { value: `+84${digits.slice(1)}`, display: formatVnLandline(digits), href: `tel:+84${digits.slice(1)}` };
  }
  if (/^1[89]00\d{4}$/.test(digits)) {
    return {
      value: digits,
      display: `${digits.slice(0, 4)} ${digits.slice(4)}`,
      href: `tel:${digits}`,
    };
  }
  return null;
}

const LINK_RE = /https?:\/\/[^\s<>"'`]+/gi;
// Ứng viên số: các nhóm chữ số ngăn bởi một dấu cách/./-, hoặc dãy số liền,
// hoặc +quốc tế, hoặc (mã vùng). Kiểm chứng chặt ở validateSmartPhone.
const PHONE_CANDIDATE_RE =
  /(?:\+\d{1,3}|\(\d{2,4}\)|\d{2,4})(?:[ .-](?:\(\d{2,4}\)|\d{2,4})){1,5}|\+\d{7,15}|\d{7,15}/g;
const DANGEROUS_SCHEME_RE = /\b(?:javascript|data|vbscript|file|blob|about|chrome|view-source):[^\s<>"']*/gi;
const EMAIL_RE = /[^\s<>"'@]+@[^\s<>"'@]+\.[^\s<>"'@]+/g;
const OTP_KEYWORD_RE =
  /(?:otp|mã xác thực|ma xac thuc|mã xác nhận|ma xac nhan|mã đăng nhập|ma dang nhap|mã của bạn|ma cua ban|verification code|security code|confirmation code|your code|code is|mã là|ma la)/gi;
const OTP_CODE_RE = /\d{3}[ -]\d{3}|\d{4,8}|(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,8}/g;

function isAlnum(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

function maskRanges(text: string, ranges: { start: number; end: number }[]): string {
  if (ranges.length === 0) return text;
  const chars = text.split('');
  for (const r of ranges) {
    for (let i = r.start; i < r.end && i < chars.length; i += 1) chars[i] = ' ';
  }
  return chars.join('');
}

/** Trích mọi thẻ thông minh (link/SĐT/OTP) từ text, theo thứ tự xuất hiện. */
export function extractSmartTextEntities(
  text: string,
  maxEntities: number = SMART_TEXT_MAX_ENTITIES,
): SmartTextEntity[] {
  if (!text || maxEntities <= 0) return [];
  const scan = text.slice(0, SMART_TEXT_MAX_SCAN_CHARS);
  const entities: SmartTextEntity[] = [];
  const occupied: { start: number; end: number }[] = [];

  // Span scheme nguy hiểm (javascript:/data:/blob:...): không trích bất cứ gì
  // bên trong, kể cả https:// lồng trong payload (vd blob:https://...).
  const dangerousRanges = [...scan.matchAll(DANGEROUS_SCHEME_RE)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));

  // 1) Link http/https tường minh.
  for (const match of scan.matchAll(LINK_RE)) {
    const raw = trimLinkTail(match[0].replace(/&amp;/gi, '&'));
    if (!raw) continue;
    const href = validateSmartLink(raw);
    if (!href) continue;
    const start = match.index;
    const end = start + raw.length;
    if (dangerousRanges.some((r) => start < r.end && end > r.start)) continue;
    entities.push({
      kind: 'link',
      value: href,
      display: href,
      href,
      host: new URL(href).hostname,
      start,
      end,
    });
    occupied.push({ start, end });
  }

  // Che link + scheme nguy hiểm + email để số bên trong không bị trích thành SĐT/OTP.
  const maskedForPhone = maskRanges(scan, [
    ...occupied,
    ...dangerousRanges,
    ...[...scan.matchAll(EMAIL_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length })),
  ]);

  // 2) Số điện thoại VN/quốc tế.
  PHONE_CANDIDATE_RE.lastIndex = 0;
  let phoneMatch: RegExpExecArray | null;
  while ((phoneMatch = PHONE_CANDIDATE_RE.exec(maskedForPhone)) !== null) {
    const candidate = phoneMatch[0];
    const candStart = phoneMatch.index;
    const candEnd = candStart + candidate.length;
    // Không cắt số con dính liền chữ/số khác (vd mã đơn hàng, dãy số dài).
    // Quét lại từ ký tự kế tiếp để không nuốt mất SĐT đứng sau một dãy số khác
    // (vd "123456 0905 023 564": ứng viên đầu dính số trước, SĐT vẫn phải thấy).
    if (
      isAlnum(maskedForPhone[candStart - 1]) ||
      maskedForPhone[candStart - 1] === '+' ||
      isAlnum(maskedForPhone[candEnd])
    ) {
      PHONE_CANDIDATE_RE.lastIndex = candStart + 1;
      continue;
    }

    // Thử toàn bộ ứng viên, rồi các đoạn con căn theo ranh giới nhóm
    // (vd "2026 0905 023 564" hoặc "0905 023 564 2026" vẫn lấy đúng SĐT).
    const groupBounds: number[] = [0];
    for (let i = 0; i < candidate.length; i += 1) {
      if (' .-'.includes(candidate[i]!) && i + 1 < candidate.length) groupBounds.push(i + 1);
    }
    groupBounds.push(candidate.length);
    let found: { info: PhoneInfo; start: number; end: number } | null = null;
    outer: for (let s = 0; s < groupBounds.length - 1; s += 1) {
      for (let e = groupBounds.length - 1; e > s; e -= 1) {
        const subStart = groupBounds[s]!;
        const subEnd = groupBounds[e]!;
        const sub = candidate.slice(subStart, subEnd).trim();
        if (!sub) continue;
        const info = validateSmartPhone(sub);
        if (info) {
          found = { info, start: candStart + subStart, end: candStart + subEnd };
          break outer;
        }
      }
    }
    if (!found) continue;
    entities.push({
      kind: 'phone',
      value: found.info.value,
      display: found.info.display,
      href: found.info.href,
      start: found.start,
      end: found.end,
    });
    occupied.push({ start: found.start, end: found.end });
    PHONE_CANDIDATE_RE.lastIndex = found.end;
  }

  // 3) Mã OTP-like: chỉ khi có từ khóa ngữ cảnh gần mã (trước hoặc sau).
  const maskedForOtp = maskRanges(maskedForPhone, occupied);
  const otpRanges: { start: number; end: number }[] = [];
  const considerOtpWindow = (
    windowText: string,
    windowStart: number,
    keywordEnd: number,
    beforeKeyword = false,
  ) => {
    OTP_CODE_RE.lastIndex = 0;
    let codeMatch: RegExpExecArray | null;
    while ((codeMatch = OTP_CODE_RE.exec(windowText)) !== null) {
      const rawCode = codeMatch[0];
      const start = windowStart + codeMatch.index;
      const end = start + rawCode.length;
      if (isAlnum(maskedForOtp[start - 1]) || isAlnum(maskedForOtp[end])) continue;
      // Mã đứng trước từ khóa chỉ nhận dạng "123456 là mã xác thực" /
      // "123456 is your verification code", tránh nhầm số đơn hàng đứng gần.
      if (beforeKeyword && !/^\s*(?:là|la|is|:|-)?\s*$/i.test(maskedForOtp.slice(end, keywordEnd))) {
        continue;
      }
      if (otpRanges.some((r) => start < r.end && end > r.start)) continue;
      const value = rawCode.replace(/[ -]/g, '');
      // Mã 4 số trông như năm (19xx/20xx) chỉ nhận khi đứng ngay sau dấu :/= hoặc "là/is".
      if (/^(?:19|20)\d{2}$/.test(value)) {
        const between = maskedForOtp.slice(keywordEnd, start);
        if (!/[:=]|\b(?:là|la|is)\b/i.test(between)) continue;
      }
      entities.push({ kind: 'otp', value, display: value, start, end });
      otpRanges.push({ start, end });
      return; // mỗi từ khóa lấy mã gần nhất một mã
    }
  };
  for (const kw of maskedForOtp.matchAll(OTP_KEYWORD_RE)) {
    const kwStart = kw.index;
    const kwEnd = kwStart + kw[0].length;
    // Mã nằm sau từ khóa (thường gặp nhất): "Mã OTP của bạn là 123456".
    considerOtpWindow(maskedForOtp.slice(kwEnd, kwEnd + 48), kwEnd, kwEnd);
    // Mã nằm trước từ khóa: "123456 là mã xác thực của bạn".
    const beforeStart = Math.max(0, kwStart - 32);
    considerOtpWindow(maskedForOtp.slice(beforeStart, kwStart), beforeStart, kwStart, true);
  }

  // Sắp theo vị trí, bỏ trùng kind+value, cắt trần số thẻ.
  entities.sort((a, b) => a.start - b.start || a.end - b.end);
  const seen = new Set<string>();
  const out: SmartTextEntity[] = [];
  for (const entity of entities) {
    const key = `${entity.kind}:${entity.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entity);
    if (out.length >= maxEntities) break;
  }
  return out;
}
