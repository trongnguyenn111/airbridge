// Báo cáo chẩn đoán sao chép được (vòng r10): dựng từ kết quả /api/diagnostics
// nhưng che thêm một lớp trước khi rời máy — IP chỉ giữ 2 octet đầu, tên máy
// .local bị che, mọi chuỗi trông như token/secret/mật khẩu/fragment bị cắt.
// Báo cáo không chứa tên thiết bị, đường dẫn thư mục hay địa chỉ relay.
// Kiểu cấu trúc tối thiểu (khớp ConnectionDiagnostics trong api.ts) để file
// thuần này không kéo theo lớp gọi API — test server import trực tiếp được.
export type DiagnosticStatus = 'ok' | 'warn' | 'error' | 'off' | 'unknown';

export interface DiagnosticReportInput {
  checkedAt: string;
  version: string;
  platform: string;
  checks: { status: DiagnosticStatus; title: string; detail: string; hint?: string }[];
  summary: Record<DiagnosticStatus, number>;
}

export const DIAGNOSTIC_STATUS_LABELS: Record<DiagnosticStatus, string> = {
  ok: 'Đạt',
  warn: 'Cảnh báo',
  error: 'Lỗi',
  off: 'Đang tắt',
  unknown: 'Chưa kiểm chứng',
};

export const DIAGNOSTIC_STATUS_ICONS: Record<DiagnosticStatus, string> = {
  ok: '✅',
  warn: '⚠️',
  error: '❌',
  off: '⚪',
  unknown: '❔',
};

/** Che IP trong báo cáo: 192.168.1.23 -> 192.168.x.x (đủ biết dải mạng nhà). */
export function maskIpv4ForReport(ip: string): string {
  const parts = ip.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) return ip;
  return `${parts[0]}.${parts[1]}.x.x`;
}

/**
 * Làm sạch một dòng chữ cho báo cáo sao chép: che IP, tên máy .local,
 * token/secret/mật khẩu, URL chứa thông tin đăng nhập/fragment và chuỗi
 * dài kiểu khóa. Áp cho mọi detail/hint kể cả khi server đã làm sạch.
 */
export function sanitizeReportText(text: string): string {
  return text
    .replace(/\bBearer\s+\S+/gi, 'Bearer <đã che>')
    .replace(
      /\b(token|secret|password|passwd|pin|registerToken|authorization)\b\s*[:=]\s*\S+/gi,
      '$1=<đã che>',
    )
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, '$1<đã che>@')
    .replace(/#\S+/g, '#<đã che>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => maskIpv4ForReport(ip))
    .replace(/\b[A-Za-z0-9-]+\.local\b/g, '<ten-may>.local')
    .replace(/\b[0-9a-f]{32,}\b/gi, '<đã che>')
    .replace(/\b[A-Za-z0-9+/=_-]{40,}\b/g, '<đã che>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Văn bản báo cáo chẩn đoán để sao chép gửi nhờ hỗ trợ — đã che dữ liệu nhạy cảm. */
export function buildDiagnosticReport(diag: DiagnosticReportInput): string {
  const s = diag.summary;
  const lines: string[] = [
    'AirBridge — Báo cáo chẩn đoán kết nối',
    `Thời gian: ${sanitizeReportText(diag.checkedAt)}`,
    `Phiên bản: ${sanitizeReportText(diag.version)} · Nền tảng: ${sanitizeReportText(diag.platform)}`,
    `Tổng kết: ${s.ok} đạt, ${s.warn} cảnh báo, ${s.error} lỗi, ${s.off} đang tắt, ${s.unknown} chưa kiểm chứng`,
    '',
  ];
  for (const check of diag.checks) {
    lines.push(
      `[${DIAGNOSTIC_STATUS_LABELS[check.status]}] ${sanitizeReportText(check.title)} — ${sanitizeReportText(check.detail)}`,
    );
    if (check.hint) lines.push(`  Gợi ý: ${sanitizeReportText(check.hint)}`);
  }
  lines.push(
    '',
    'Ghi chú: báo cáo đã che IP (chỉ giữ dải mạng), tên máy và mọi mã bí mật. Mục “Chưa kiểm chứng” nghĩa là cấu hình trông đủ nhưng chưa thử kết nối thật, không phải đã đạt.',
  );
  return lines.join('\n');
}
