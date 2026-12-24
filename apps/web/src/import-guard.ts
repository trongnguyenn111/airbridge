// Import Guard: báo cáo sức khỏe Hộp thư chỉ đọc. Đếm các dấu hiệu độc lập
// (trùng SHA, mismatch, chưa xác minh, nguy hiểm, cách ly, chuyển mã, video lớn),
// xuất báo cáo chỉ tên file đã ẩn dữ liệu nhạy cảm. Không tự mở/xoá/di chuyển.

import { redactSensitiveText } from './privacy-preflight.js';

export interface ImportGuardItem {
  id: string;
  kind: string;
  title: string;
  category?: string;
  size?: number;
  sha256?: string;
  checksumStatus?: string;
  dangerous?: boolean;
  quarantined?: boolean;
  convertedFrom?: string;
  isDuplicate?: boolean;
  relativePath?: string;
}

export interface ImportGuardSummary {
  totalFiles: number;
  duplicateCount: number;
  mismatchCount: number;
  unverifiedCount: number;
  dangerousCount: number;
  quarantinedCount: number;
  convertedCount: number;
  largeVideoCount: number;
  largeVideoBytes: number;
  flagged: ImportGuardItem[];
}

export const LARGE_VIDEO_BYTES = 500 * 1024 * 1024;

export function summarizeImportGuard(
  items: readonly ImportGuardItem[],
): ImportGuardSummary {
  const files = items.filter((item) => item.kind === 'file');
  const shaCounts = new Map<string, number>();
  for (const item of files) {
    if (item.sha256) shaCounts.set(item.sha256, (shaCounts.get(item.sha256) ?? 0) + 1);
  }
  const isDuplicate = (item: ImportGuardItem) =>
    Boolean(item.isDuplicate) || Boolean(item.sha256 && (shaCounts.get(item.sha256) ?? 0) > 1);
  const isLargeVideo = (item: ImportGuardItem) =>
    item.category === 'videos' && (item.size ?? 0) >= LARGE_VIDEO_BYTES;

  const flagged = files.filter(
    (item) =>
      isDuplicate(item) ||
      item.checksumStatus === 'mismatch' ||
      item.checksumStatus === 'unverified' ||
      item.dangerous ||
      item.quarantined ||
      item.convertedFrom ||
      isLargeVideo(item),
  );

  return {
    totalFiles: files.length,
    duplicateCount: files.filter(isDuplicate).length,
    mismatchCount: files.filter((item) => item.checksumStatus === 'mismatch').length,
    unverifiedCount: files.filter((item) => item.checksumStatus === 'unverified').length,
    dangerousCount: files.filter((item) => item.dangerous).length,
    quarantinedCount: files.filter((item) => item.quarantined).length,
    convertedCount: files.filter((item) => item.convertedFrom).length,
    largeVideoCount: files.filter(isLargeVideo).length,
    largeVideoBytes: files
      .filter(isLargeVideo)
      .reduce((sum, item) => sum + (item.size ?? 0), 0),
    flagged,
  };
}

function flagsFor(item: ImportGuardItem, summary: ImportGuardSummary): string[] {
  const flags: string[] = [];
  if (item.isDuplicate) flags.push('trùng nội dung');
  if (item.checksumStatus === 'mismatch') flags.push('SHA không khớp');
  if (item.checksumStatus === 'unverified') flags.push('chưa xác minh SHA');
  if (item.dangerous) flags.push('file nguy hiểm');
  if (item.quarantined) flags.push('đang cách ly');
  if (item.convertedFrom) flags.push(`bản chuyển mã từ ${item.convertedFrom}`);
  if (item.category === 'videos' && (item.size ?? 0) >= LARGE_VIDEO_BYTES) {
    flags.push('video lớn');
  }
  void summary;
  return flags;
}

export function buildImportGuardReport(
  summary: ImportGuardSummary,
  formatBytes: (bytes: number) => string,
  generatedAt = new Date(),
): string {
  const lines = [
    'AirBridge — Import Guard (kiểm tra Hộp thư)',
    `Tạo lúc: ${generatedAt.toISOString()}`,
    `Tổng file: ${summary.totalFiles} · Trùng nội dung: ${summary.duplicateCount} · SHA không khớp: ${summary.mismatchCount} · Chưa xác minh: ${summary.unverifiedCount}`,
    `Nguy hiểm: ${summary.dangerousCount} · Cách ly: ${summary.quarantinedCount} · Chuyển mã: ${summary.convertedCount} · Video lớn: ${summary.largeVideoCount} (${formatBytes(summary.largeVideoBytes)})`,
    'Các số đếm độc lập, một file có thể thuộc nhiều nhóm. Báo cáo chỉ giữ tên file đã ẩn dữ liệu nhạy cảm tìm thấy, không đường dẫn PC/không SHA đầy đủ.',
    '',
  ];
  summary.flagged.slice(0, 200).forEach((item, index) => {
    const name = item.relativePath?.split(/[\\/]/).pop() ?? item.title;
    lines.push(
      `${index + 1}. ${redactSensitiveText(name)}${item.size ? ` · ${formatBytes(item.size)}` : ''} · ${flagsFor(item, summary).join(', ') || 'cần xem lại'}`,
    );
  });
  if (summary.flagged.length > 200) {
    lines.push(`… còn ${summary.flagged.length - 200} mục nữa chưa liệt kê.`);
  }
  lines.push(
    '',
    'AirBridge không tự mở, không tự xoá, không tự di chuyển và không tự bỏ cách ly file nào.',
    'Chưa xác minh không đồng nghĩa file hỏng; SHA không khớp mới là dấu hiệu cần kiểm tra ngay.',
    '',
  );
  return `${lines.join('\n')}\n`;
}
