// Gửi thư mục từ web (vòng r4): gom file kèm đường dẫn tương đối từ
// - nút chọn thư mục (<input webkitdirectory>: File.webkitRelativePath = "Goc/con/file.txt"), hoặc
// - kéo-thả thư mục (DataTransferItem.webkitGetAsEntry duyệt cây thư mục).
// Kiểm tra trần ngay trên trình duyệt để báo sớm; server vẫn là nơi ép trần thật theo batch.
// Giới hạn trình duyệt (ghi rõ trên UI/README): thư mục rỗng không được tạo lại (API không trả
// thư mục rỗng qua webkitdirectory), symlink phía nguồn không phân biệt được với file thường.

/** Khớp FOLDER_UPLOAD_MAX_FILES trong @airbridge/shared (web không phụ thuộc package shared). */
export const FOLDER_MAX_FILES = 500;
/** Khớp FOLDER_UPLOAD_MAX_TOTAL_BYTES (8 GiB). */
export const FOLDER_MAX_TOTAL_BYTES = 8 * 1024 * 1024 * 1024;
/** Khớp FOLDER_UPLOAD_MAX_PATH_SEGMENTS (gồm thư mục gốc + tên file). */
export const FOLDER_MAX_PATH_SEGMENTS = 8;
/** Từng file vẫn tối đa 4 GiB như upload nối tiếp. */
export const FOLDER_MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;

export interface FolderFileEntry {
  file: File;
  /** Đường dẫn tương đối POSIX, vd "Goc/thu-muc-con/file.txt". */
  relativePath: string;
}

export interface FolderRejectedEntry {
  relativePath: string;
  reason: string;
}

export type FolderPlan =
  | {
      ok: true;
      rootName: string;
      entries: FolderFileEntry[];
      totalBytes: number;
      rejected: FolderRejectedEntry[];
      duplicateCount: number;
    }
  | { ok: false; error: string; rejected: FolderRejectedEntry[] };

const WINDOWS_RESERVED_SEG = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Một đoạn tên có an toàn phía Windows/server không (soi gương isSafePathSegment phía server). */
export function isSafeFolderSegment(segment: string): boolean {
  if (!segment || segment === '.' || segment === '..') return false;
  if (segment.includes('/') || segment.includes('\\') || segment.includes('\0')) return false;
  // eslint-disable-next-line no-control-regex -- chặn ký tự điều khiển và ký tự cấm Windows
  if (/[<>:"|?*\u0000-\u001f\u007f]/.test(segment)) return false;
  if (/[. ]$/.test(segment)) return false;
  if (WINDOWS_RESERVED_SEG.test(segment)) return false;
  return true;
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Lý do một đường dẫn tương đối bị loại, hoặc null nếu hợp lệ để gửi. */
export function folderPathProblem(relativePath: string, fileName: string): string | null {
  if (!relativePath || relativePath.length > 512) return 'đường dẫn quá dài';
  if (relativePath.includes('\\') || relativePath.startsWith('/')) return 'đường dẫn không hợp lệ';
  const segments = relativePath.split('/');
  if (segments.length < 2) return 'không nằm trong thư mục';
  if (segments.length > FOLDER_MAX_PATH_SEGMENTS) {
    return `thư mục lồng quá sâu (tối đa ${FOLDER_MAX_PATH_SEGMENTS} cấp)`;
  }
  for (const seg of segments) {
    if (!isSafeFolderSegment(seg)) return `tên "${seg}" không hợp lệ trên Windows`;
  }
  for (const seg of segments.slice(0, -1)) {
    if (utf8Bytes(seg) > 120) return 'tên thư mục con quá dài';
  }
  if (utf8Bytes(segments[segments.length - 1]!) > 200) return 'tên file quá dài';
  if (segments[segments.length - 1] !== fileName) return 'tên file không khớp đường dẫn';
  return null;
}

/**
 * Lập kế hoạch gửi một thư mục: loại file có đường dẫn không an toàn (báo rõ từng file),
 * bỏ trùng đúng đường dẫn (giữ bản đầu), và từ chối cả thư mục nếu vượt trần số file/tổng
 * dung lượng — không bao giờ cắt bớt im lặng.
 */
export function planFolderUpload(rawEntries: FolderFileEntry[]): FolderPlan {
  const rejected: FolderRejectedEntry[] = [];
  const seen = new Set<string>();
  const entries: FolderFileEntry[] = [];
  let duplicateCount = 0;
  let totalBytes = 0;

  for (const entry of rawEntries) {
    const problem = folderPathProblem(entry.relativePath, entry.file.name);
    if (problem) {
      rejected.push({ relativePath: entry.relativePath || entry.file.name, reason: problem });
      continue;
    }
    if (entry.file.size > FOLDER_MAX_FILE_BYTES) {
      rejected.push({ relativePath: entry.relativePath, reason: 'file vượt 4 GB' });
      continue;
    }
    if (seen.has(entry.relativePath)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(entry.relativePath);
    entries.push(entry);
    totalBytes += entry.file.size;
  }

  if (entries.length === 0) {
    return {
      ok: false,
      error:
        rejected.length > 0
          ? 'Không có file nào trong thư mục gửi được (xem lý do bị loại)'
          : 'Thư mục trống hoặc trình duyệt không đọc được file nào trong thư mục',
      rejected,
    };
  }
  const rootName = entries[0]!.relativePath.split('/')[0]!;
  if (entries.some((e) => e.relativePath.split('/')[0] !== rootName)) {
    return {
      ok: false,
      error: 'Hãy gửi từng thư mục một (đang có nhiều thư mục gốc khác nhau)',
      rejected,
    };
  }
  if (entries.length > FOLDER_MAX_FILES) {
    return {
      ok: false,
      error: `Thư mục có ${entries.length} file — vượt tối đa ${FOLDER_MAX_FILES} file mỗi lần gửi. Hãy chia nhỏ thư mục.`,
      rejected,
    };
  }
  if (totalBytes > FOLDER_MAX_TOTAL_BYTES) {
    return {
      ok: false,
      error: 'Thư mục vượt tổng dung lượng tối đa 8 GB mỗi lần gửi. Hãy chia nhỏ thư mục.',
      rejected,
    };
  }
  return { ok: true, rootName, entries, totalBytes, rejected, duplicateCount };
}

/** File từ <input webkitdirectory>: đường dẫn tương đối nằm ở webkitRelativePath. */
export function entriesFromFolderInput(files: ArrayLike<File>): FolderFileEntry[] {
  return Array.from(files).map((file) => ({
    file,
    relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
  }));
}

/** Trình duyệt có hỗ trợ chọn thư mục không (Safari iOS cũ có thể không). */
export function supportsFolderPicker(): boolean {
  try {
    const doc = (globalThis as { document?: { createElement: (tag: string) => object } }).document;
    return Boolean(doc) && 'webkitdirectory' in doc!.createElement('input');
  } catch {
    return false;
  }
}

// --- Kéo-thả thư mục: duyệt FileSystemEntry (webkitGetAsEntry) ---
interface FsEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (ok: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (ok: (entries: FsEntryLike[]) => void, err?: (e: unknown) => void) => void;
  };
}

async function walkEntry(
  entry: FsEntryLike,
  out: FolderFileEntry[],
  state: { visited: number; truncated: boolean },
): Promise<void> {
  // Trần duyệt cây để thư mục khổng lồ không treo trang: vượt trần thì đánh dấu truncated,
  // planFolderUpload sẽ từ chối vì quá số file thay vì gửi thiếu im lặng.
  if (state.visited > FOLDER_MAX_FILES + 100) {
    state.truncated = true;
    return;
  }
  state.visited += 1;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file!(
        (f) => resolve(f),
        () => resolve(null),
      );
    });
    if (file) {
      out.push({ file, relativePath: entry.fullPath.replace(/^\//, '') || file.name });
    }
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries trả theo lô, phải gọi lặp tới khi lô rỗng mới đủ.
    for (;;) {
      const batch = await new Promise<FsEntryLike[]>((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      });
      if (batch.length === 0) break;
      for (const child of batch) {
        await walkEntry(child, out, state);
      }
    }
  }
}

export interface DroppedFolderResult {
  entries: FolderFileEntry[];
  /** true nếu cây thư mục quá lớn, việc duyệt đã dừng sớm (không gửi thiếu im lặng). */
  truncated: boolean;
  /** true nếu có ít nhất một thư mục được kéo-thả (không phải chỉ file lẻ). */
  sawDirectory: boolean;
}

/** Hình dạng tối thiểu của DataTransfer (tránh phụ thuộc lib DOM khi test phía server import file này). */
export interface DataTransferLike {
  items?: ArrayLike<{ webkitGetAsEntry?: () => FsEntryLike | null }> | null;
  files: ArrayLike<File>;
}

/**
 * Đọc nội dung kéo-thả: ưu tiên webkitGetAsEntry để giữ cấu trúc thư mục;
 * trình duyệt không hỗ trợ thì rơi về dataTransfer.files (chỉ file lẻ, mất cấu trúc).
 */
export async function collectDroppedEntries(
  dataTransfer: DataTransferLike,
): Promise<DroppedFolderResult> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: FolderFileEntry[] = [];
  const state = { visited: 0, truncated: false };
  let sawDirectory = false;
  let usedEntryApi = false;

  for (const item of items) {
    const getEntry = item.webkitGetAsEntry;
    const entry = typeof getEntry === 'function' ? getEntry.call(item) : null;
    if (!entry) continue;
    usedEntryApi = true;
    if (entry.isDirectory) sawDirectory = true;
    await walkEntry(entry, entries, state);
  }

  if (!usedEntryApi) {
    return {
      entries: Array.from(dataTransfer.files).map((file) => ({ file, relativePath: file.name })),
      truncated: false,
      sawDirectory: false,
    };
  }
  return { entries, truncated: state.truncated, sawDirectory };
}
