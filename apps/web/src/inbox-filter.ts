// Tìm/lọc Hộp thư PC phía web (vòng r8) — logic thuần, test bằng Vitest:
// tìm tên/nội dung không dấu đa từ, lọc khoảng ngày cục bộ, lọc đuôi file,
// nhận diện mục file được phép chọn xóa hàng loạt. Server áp cùng quy tắc
// ở GET /api/inbox (q/filter/from/to/ext) để hai phía không lệch nhau.

/** Kiểu cấu trúc tối thiểu (không import api.ts để test server dùng chung). */
export interface InboxFilterItem {
  id: string;
  kind: string;
  title: string;
  at: string;
  from: string;
  categoryLabel?: string;
  relativePath?: string;
  size?: number;
  text?: string;
  url?: string;
  duplicateOf?: string;
  warning?: string;
  quarantined?: boolean;
}

/** Bỏ dấu tiếng Việt + thường hóa ("Ảnh đẹp" → "anh dep", đ→d). */
export function foldVietnamese(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

/**
 * Tìm không dấu đa từ: mọi từ trong câu tìm đều phải xuất hiện (thứ tự tự
 * do) trong tên/nội dung/link/người gửi/đường dẫn/nhãn loại của mục.
 * "dep anh" và "ảnh đẹp" đều khớp file "Ảnh đẹp.jpg".
 */
export function inboxSearchHaystack(item: InboxFilterItem): string {
  return foldVietnamese([
    item.title, item.text ?? '', item.url ?? '', item.from,
    item.relativePath ?? '', item.categoryLabel ?? '', item.duplicateOf ?? '', item.warning ?? '',
  ].join('\n'));
}

/** Tách từ khoá một lần cho cả danh sách, tránh fold/split lại ở từng mục. */
export function tokenizeInboxSearch(query: string): string[] {
  return [...new Set(foldVietnamese(query).split(/\s+/).filter(Boolean))];
}

export function matchesInboxSearchTokens(tokens: readonly string[], haystack: string): boolean {
  return tokens.every((token) => haystack.includes(token));
}

export function matchesInboxSearch(item: InboxFilterItem, query: string, haystack = inboxSearchHaystack(item)): boolean {
  return matchesInboxSearchTokens(tokenizeInboxSearch(query), haystack);
}

/** Ngày cục bộ YYYY-MM-DD của mục theo giờ thiết bị đang xem; null nếu hỏng. */
export function inboxItemLocalDate(item: Pick<InboxFilterItem, 'at'>): string | null {
  const parsed = new Date(item.at);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = String(parsed.getFullYear()).padStart(4, '0');
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Lọc khoảng ngày bao gồm hai đầu; from/to rỗng = không chặn đầu đó. */
export function matchesInboxDateRange(
  item: Pick<InboxFilterItem, 'at'>,
  from: string,
  to: string,
): boolean {
  if (!from && !to) return true;
  const localDate = inboxItemLocalDate(item);
  if (!localDate) return false;
  if (from && localDate < from) return false;
  if (to && localDate > to) return false;
  return true;
}

/** Đuôi file thường hóa có dấu chấm (".pdf"); không có đuôi → "". */
export function inboxFileExtension(item: { title: string; relativePath?: string }): string {
  const name = item.relativePath?.split('/').pop() ?? item.title;
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot).toLowerCase();
}

/** Danh sách đuôi file đang có trong hộp thư (đã sắp xếp) cho ô lọc. */
export function listInboxExtensions(items: InboxFilterItem[]): string[] {
  const exts = new Set<string>();
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const ext = inboxFileExtension(item);
    if (ext) exts.add(ext);
  }
  return [...exts].sort();
}

export function matchesInboxExtension(item: InboxFilterItem, ext: string): boolean {
  if (!ext) return true;
  return item.kind === 'file' && inboxFileExtension(item) === ext.toLowerCase();
}

/**
 * Chỉ mục file thật trong hộp thư mới được chọn xóa hàng loạt: chữ/link,
 * file cách ly (checksum sai, không có relativePath) không bao giờ chọn được.
 * Server kiểm chứng lại y hệt + chống traversal khi xóa file trên đĩa.
 */
export function isBulkDeletableInboxItem(item: InboxFilterItem): boolean {
  return item.kind === 'file' && Boolean(item.relativePath) && !item.quarantined;
}

export interface InboxSelectionSummary {
  count: number;
  totalBytes: number;
  names: string[];
}

export function summarizeInboxSelection(
  items: InboxFilterItem[],
  selectedIds: ReadonlySet<string>,
): InboxSelectionSummary {
  const chosen = items.filter((item) => selectedIds.has(item.id) && isBulkDeletableInboxItem(item));
  return {
    count: chosen.length,
    totalBytes: chosen.reduce((sum, item) => sum + (item.size ?? 0), 0),
    names: chosen.map((item) => item.title),
  };
}
