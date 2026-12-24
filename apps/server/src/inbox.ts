// Hộp thư PC thông minh (Smart PC Inbox):
// - Phân loại 6 nhóm file theo đuôi + MIME (Ảnh/Video/Tài liệu/Âm thanh/File nén/Khác)
// - Nhận diện file thực thi/script nguy hiểm (không bao giờ tự mở/chạy)
// - Xây dựng và kiểm chứng an toàn thư mục con (theo loại / theo ngày YYYY-MM-DD / Văn bản)
// - Lưu trữ và tìm kiếm không dấu cho mục file + text/link
import fsp from "node:fs/promises";
import path from "node:path";
import type {
  ChecksumStatus,
  HeicStatus,
  InboxCategory,
  InboxItem,
  InboxItemKind,
  InboxItemSource,
  LinkSafety,
} from "@airbridge/shared";
import { INBOX_CATEGORIES, INBOX_CATEGORY_LABELS } from "@airbridge/shared";

export const MAX_INBOX_ITEMS = 300;
export const MAX_INBOX_TEXT_CHARS = 100_000;
export const TEXT_SAVE_FOLDER = "Văn bản";

export const CATEGORY_FOLDERS: Readonly<Record<InboxCategory, string>> = {
  images: "Ảnh",
  videos: "Video",
  documents: "Tài liệu",
  audio: "Âm thanh",
  archives: "File nén",
  other: "Khác",
};

export const DANGEROUS_EXTENSIONS: ReadonlySet<string> = new Set([
  ".exe",
  ".msi",
  ".msix",
  ".msixbundle",
  ".appx",
  ".appxbundle",
  ".msp",
  ".msu",
  ".bat",
  ".cmd",
  ".com",
  ".pif",
  ".ps1",
  ".psm1",
  ".psd1",
  ".sh",
  ".bash",
  ".zsh",
  ".csh",
  ".ksh",
  ".js",
  ".mjs",
  ".cjs",
  ".jse",
  ".vbs",
  ".vbe",
  ".wsf",
  ".wsh",
  ".scr",
  ".cpl",
  ".hta",
  ".chm",
  ".scf",
  ".sct",
  ".application",
  ".xbap",
  ".inf",
  ".reg",
  ".lnk",
  ".url",
  ".jar",
  ".jnlp",
  ".app",
  ".command",
  ".apk",
  ".dll",
  ".sys",
  ".drv",
  ".ocx",
  ".py",
  ".rb",
  ".pl",
  ".php",
]);

const IMAGE_EXTS: ReadonlySet<string> = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".heic",
  ".heif",
  ".bmp",
  ".avif",
  ".ico",
  ".svg",
  ".tif",
  ".tiff",
  ".raw",
  ".dng",
  ".cr2",
  ".nef",
  ".arw",
]);

const VIDEO_EXTS: ReadonlySet<string> = new Set([
  ".mp4",
  ".mov",
  ".m4v",
  ".mkv",
  ".avi",
  ".webm",
  ".wmv",
  ".flv",
  ".3gp",
  ".mpeg",
  ".mpg",
  ".ts",
]);

const DOCUMENT_EXTS: ReadonlySet<string> = new Set([
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".txt",
  ".md",
  ".csv",
  ".rtf",
  ".odt",
  ".ods",
  ".odp",
  ".epub",
  ".pages",
  ".numbers",
  ".key",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".log",
]);

const AUDIO_EXTS: ReadonlySet<string> = new Set([
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".flac",
  ".ogg",
  ".oga",
  ".opus",
  ".wma",
  ".aiff",
  ".aif",
  ".mid",
  ".midi",
  ".amr",
]);

const ARCHIVE_EXTS: ReadonlySet<string> = new Set([
  ".zip",
  ".rar",
  ".7z",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
  ".zst",
  ".cab",
  ".iso",
  ".dmg",
]);

const DOCUMENT_MIMES: ReadonlySet<string> = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/msword",
  "application/rtf",
  "text/rtf",
  "application/epub+zip",
  "application/json",
  "application/xml",
  "text/xml",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
]);

const ARCHIVE_MIMES: ReadonlySet<string> = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/x-rar-compressed",
  "application/vnd.rar",
  "application/x-7z-compressed",
  "application/x-tar",
  "application/gzip",
  "application/x-gzip",
  "application/x-bzip2",
  "application/x-xz",
  "application/zstd",
]);

export const DANGEROUS_FILE_WARNING =
  "File thực thi/script — kiểm tra kỹ trước khi mở; AirBridge không bao giờ tự chạy hoặc mở trực tiếp";

export const BLOCKED_LINK_WARNING =
  "Liên kết có giao thức không được phép (chỉ chấp nhận http/https)";

export interface FileClassification {
  category: InboxCategory;
  categoryLabel: string;
  dangerous: boolean;
  warning?: string;
}

export function isDangerousFilename(filename: string): boolean {
  const normalized = path.basename(filename).replace(/[. ]+$/g, "");
  const ext = path.extname(normalized).toLowerCase();
  return ext !== "" && DANGEROUS_EXTENSIONS.has(ext);
}

/**
 * Phân loại file vào 6 nhóm (Ảnh/Video/Tài liệu/Âm thanh/File nén/Khác) theo đuôi + MIME.
 * File thực thi/script luôn bị gắn cờ dangerous=true và xếp vào nhóm "other" (Khác).
 */
export function classifyFile(
  filename: string,
  mime?: string,
  autoClassify = true,
): FileClassification {
  const dangerous = isDangerousFilename(filename);
  const warning = dangerous ? DANGEROUS_FILE_WARNING : undefined;

  if (dangerous || !autoClassify) {
    return {
      category: "other",
      categoryLabel: INBOX_CATEGORY_LABELS.other,
      dangerous,
      ...(warning ? { warning } : {}),
    };
  }

  const ext = path.extname(path.basename(filename)).toLowerCase();
  let category: InboxCategory | null = null;

  if (IMAGE_EXTS.has(ext)) category = "images";
  else if (VIDEO_EXTS.has(ext)) category = "videos";
  else if (DOCUMENT_EXTS.has(ext)) category = "documents";
  else if (AUDIO_EXTS.has(ext)) category = "audio";
  else if (ARCHIVE_EXTS.has(ext)) category = "archives";

  if (!category && mime) {
    const cleanMime = (mime.split(";")[0] ?? "").trim().toLowerCase();
    if (cleanMime.startsWith("image/")) category = "images";
    else if (cleanMime.startsWith("video/")) category = "videos";
    else if (cleanMime.startsWith("audio/")) category = "audio";
    else if (
      DOCUMENT_MIMES.has(cleanMime) ||
      cleanMime.startsWith("application/vnd.openxmlformats-officedocument.") ||
      cleanMime.startsWith("application/vnd.oasis.opendocument.")
    ) {
      category = "documents";
    } else if (ARCHIVE_MIMES.has(cleanMime)) {
      category = "archives";
    }
  }

  const finalCategory: InboxCategory = category ?? "other";
  return {
    category: finalCategory,
    categoryLabel: INBOX_CATEGORY_LABELS[finalCategory],
    dangerous: false,
  };
}

const WINDOWS_RESERVED_SEG = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Kiểm tra một đoạn tên thư mục/file tương đối: tuyệt đối không chứa traversal hay ký tự điều khiển. */
export function isSafePathSegment(segment: string): boolean {
  if (!segment || segment === "." || segment === "..") return false;
  if (segment.includes("/") || segment.includes("\\") || segment.includes("\0")) return false;
  // eslint-disable-next-line no-control-regex -- chặn ký tự điều khiển và ký tự cấm Windows
  if (/[<>:"|?*\u0000-\u001f\u007f]/.test(segment)) return false;
  if (/[. ]$/.test(segment)) return false;
  if (WINDOWS_RESERVED_SEG.test(segment)) return false;
  return true;
}

/** Định dạng ngày cục bộ YYYY-MM-DD, kiểm tra chặt bằng regex. */
export function formatLocalDateFolder(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const formatted = `${year}-${month}-${day}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
    throw new Error("Không tạo được tên thư mục ngày hợp lệ");
  }
  return formatted;
}

/** Tính danh sách thư mục con an toàn theo cài đặt (loại và/hoặc ngày). */
export function computeInboxSubdirSegments(
  category: InboxCategory,
  options: { autoClassify: boolean; byCategory: boolean; byDate: boolean; now?: Date },
): string[] {
  const segments: string[] = [];
  if (options.autoClassify && options.byCategory) {
    const folder = CATEGORY_FOLDERS[category];
    if (!folder || !isSafePathSegment(folder)) {
      throw new Error("Tên thư mục phân loại không hợp lệ");
    }
    segments.push(folder);
  }
  if (options.byDate) {
    const dateFolder = formatLocalDateFolder(options.now);
    if (!isSafePathSegment(dateFolder)) {
      throw new Error("Tên thư mục ngày không hợp lệ");
    }
    segments.push(dateFolder);
  }
  return segments;
}

function isInsideOrEqual(baseDir: string, targetPath: string): boolean {
  const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function isStrictlyInside(baseDir: string, targetPath: string): boolean {
  const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Tạo và kiểm chứng chuỗi thư mục con bên trong baseDir:
 * - Chặn path traversal trên từng đoạn tên
 * - Chặn symlink có sẵn ở bất kỳ cấp nào (không bao giờ ghi thoát ra ngoài baseDir)
 */
export async function ensureSafeSubdir(baseDir: string, segments: string[]): Promise<string> {
  const root = path.resolve(baseDir);
  await fsp.mkdir(root, { recursive: true });
  const realRoot = await fsp.realpath(root);
  let current = root;

  for (const seg of segments) {
    if (!isSafePathSegment(seg)) {
      throw new Error(`Tên thư mục con không an toàn: ${seg}`);
    }
    const next = path.join(current, seg);
    if (!isStrictlyInside(root, next)) {
      throw new Error("Thư mục đích nằm ngoài thư mục AirBridge");
    }
    const existing = await fsp.lstat(next).catch(() => null);
    if (existing) {
      if (existing.isSymbolicLink() || !existing.isDirectory()) {
        throw new Error("Thư mục con bị trùng symlink hoặc file không hợp lệ");
      }
    } else {
      await fsp.mkdir(next).catch(async (err: unknown) => {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      });
      const created = await fsp.lstat(next);
      if (created.isSymbolicLink() || !created.isDirectory()) {
        throw new Error("Thư mục con không hợp lệ sau khi tạo");
      }
    }
    current = next;
  }

  const realTarget = await fsp.realpath(current);
  if (!isInsideOrEqual(realRoot, realTarget)) {
    throw new Error("Đường dẫn thật thoát khỏi thư mục AirBridge");
  }
  return current;
}

/**
 * Chuyển đổi đường dẫn tương đối POSIX (vd "Ảnh/2026-12-23/pic.jpg") sang đường dẫn tuyệt đối an toàn
 * bên trong baseDir. Kiểm tra từng đoạn tên, lstat từng cấp (chặn symlink) và realpath.
 */
export async function resolveSafeRelativeFile(
  baseDir: string,
  relativePosixPath: string,
): Promise<{ filePath: string; dirPath: string; baseName: string } | null> {
  if (
    !relativePosixPath ||
    relativePosixPath.startsWith("/") ||
    relativePosixPath.includes("\\") ||
    relativePosixPath.includes("\0")
  ) {
    return null;
  }
  const segments = relativePosixPath.split("/");
  if (segments.length === 0 || segments.length > 8) return null;
  for (const seg of segments) {
    if (!isSafePathSegment(seg)) return null;
  }

  const root = path.resolve(baseDir);
  const realRoot = await fsp.realpath(root).catch(() => root);
  let current = root;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    current = path.join(current, seg);
    if (!isStrictlyInside(root, current)) return null;
    const st = await fsp.lstat(current).catch(() => null);
    if (!st || st.isSymbolicLink()) return null;
    if (i < segments.length - 1) {
      if (!st.isDirectory()) return null;
    } else {
      if (!st.isFile()) return null;
    }
  }

  const realFile = await fsp.realpath(current).catch(() => null);
  if (!realFile || !isStrictlyInside(realRoot, realFile)) return null;

  const dirPath = path.dirname(current);
  const realDir = await fsp.realpath(dirPath).catch(() => null);
  if (!realDir || !isInsideOrEqual(realRoot, realDir)) return null;

  return { filePath: current, dirPath, baseName: segments[segments.length - 1]! };
}

/** Chuẩn hóa đường dẫn tương đối bên trong baseDir sang dạng POSIX '/'. */
export function toPosixRelativePath(baseDir: string, fullPath: string): string {
  const rel = path.relative(path.resolve(baseDir), path.resolve(fullPath));
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error("Đường dẫn nằm ngoài thư mục AirBridge");
  }
  return rel.split(path.sep).join("/");
}

/** Kiểm tra chuỗi có mang giao thức URI không phải http/https (vd javascript:, file:, data:, vbscript:). */
export function hasBlockedUrlScheme(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  // Ít nhất 2 chữ cái trước dấu ':' để không nhầm ổ đĩa Windows kiểu C:\file.txt hay giờ 12:30.
  const match = /^([a-z][a-z0-9+.-]+):/i.exec(trimmed);
  if (!match) return false;
  const scheme = match[1]!.toLowerCase();
  return scheme !== "http" && scheme !== "https";
}

/** Bỏ dấu tiếng Việt + thường hóa để tìm không dấu ("anh dep" khớp "Ảnh đẹp", đ→d). */
export function foldVietnameseText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase();
}

const normalizeVietnamese = foldVietnameseText;

/**
 * Kiểm tra chặt ngày lọc YYYY-MM-DD là ngày lịch thật (2026-02-30 bị loại).
 * Trả chuỗi chuẩn hóa hoặc null nếu không hợp lệ.
 */
export function parseInboxDateFilter(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

/** Chuẩn hóa lọc đuôi file: "pdf"/".PDF" → ".pdf"; lạ/quá dài → null. */
export function parseInboxExtFilter(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!/^\.?[a-z0-9]{1,16}$/.test(trimmed)) return null;
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

/** Ngày cục bộ (theo giờ máy chủ) của một mục, dạng YYYY-MM-DD; null nếu `at` hỏng. */
export function inboxItemLocalDate(at: string): string | null {
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatLocalDateFolder(parsed);
}

export type InboxFileDeleteStatus = "deleted" | "missing" | "unsafe";

/**
 * Xóa đúng 1 file bên trong baseDir theo đường dẫn tương đối POSIX đã lưu
 * trong hộp thư. Chống traversal nhiều lớp: từng đoạn tên phải an toàn,
 * lstat từng cấp chặn symlink/thư mục, realpath phải nằm strictly inside
 * realpath của baseDir. Không bao giờ xóa thư mục hay file ngoài baseDir.
 * - "deleted": đã xóa file thật.
 * - "missing": đường dẫn hợp lệ nhưng file/thư mục cha không còn (bản ghi cũ).
 * - "unsafe": traversal/symlink/không phải file thường → không đụng gì.
 */
export async function deleteInboxFileSafely(
  baseDir: string,
  relativePosixPath: string,
): Promise<InboxFileDeleteStatus> {
  if (
    !relativePosixPath ||
    relativePosixPath.startsWith("/") ||
    relativePosixPath.includes("\\") ||
    relativePosixPath.includes("\0")
  ) {
    return "unsafe";
  }
  const segments = relativePosixPath.split("/");
  if (segments.length === 0 || segments.length > 8) return "unsafe";
  for (const seg of segments) {
    if (!isSafePathSegment(seg)) return "unsafe";
  }

  const root = path.resolve(baseDir);
  const realRoot = await fsp.realpath(root).catch(() => null);
  if (!realRoot) return "missing";
  let current = root;
  for (let i = 0; i < segments.length; i += 1) {
    current = path.join(current, segments[i]!);
    if (!isStrictlyInside(root, current)) return "unsafe";
    const st = await fsp.lstat(current).catch((err: unknown) => {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    });
    if (!st) return "missing";
    if (st.isSymbolicLink()) return "unsafe";
    if (i < segments.length - 1) {
      if (!st.isDirectory()) return "unsafe";
    } else if (!st.isFile()) {
      return "unsafe";
    }
  }

  const realFile = await fsp.realpath(current).catch(() => null);
  if (!realFile || !isStrictlyInside(realRoot, realFile)) return "unsafe";
  try {
    await fsp.unlink(current);
    return "deleted";
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw err;
  }
}

export type InboxFilter =
  | "all"
  | InboxCategory
  | "text"
  | "link"
  | "warnings"
  | "duplicates";

const VALID_KINDS: ReadonlySet<string> = new Set(["file", "text", "link"]);
const VALID_SOURCES: ReadonlySet<string> = new Set([
  "upload",
  "camera",
  "clipboard",
  "open-link",
  "inbox",
  "shortcut",
  "guest",
  "desktop",
  "remote",
]);
const VALID_CHECKSUM_STATUS: ReadonlySet<string> = new Set([
  "verifying",
  "verified",
  "mismatch",
  "unverified",
]);
const VALID_HEIC_STATUS: ReadonlySet<string> = new Set([
  "original-kept",
  "converted",
  "converted-removed-original",
  "failed",
]);

function sanitizeStoredItem(raw: unknown): InboxItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return null;
  if (typeof o.kind !== "string" || !VALID_KINDS.has(o.kind)) return null;
  if (typeof o.title !== "string" || !o.title) return null;

  const item: InboxItem = {
    id: o.id.slice(0, 128),
    kind: o.kind as InboxItemKind,
    title: o.title.slice(0, 500),
    at: typeof o.at === "string" ? o.at : new Date(0).toISOString(),
    from: typeof o.from === "string" ? o.from.slice(0, 64) : "Thiết bị",
    source:
      typeof o.source === "string" && VALID_SOURCES.has(o.source)
        ? (o.source as InboxItemSource)
        : "inbox",
  };

  if (typeof o.category === "string" && (INBOX_CATEGORIES as readonly string[]).includes(o.category)) {
    item.category = o.category as InboxCategory;
    item.categoryLabel = INBOX_CATEGORY_LABELS[item.category];
  }
  if (typeof o.relativePath === "string" && o.relativePath.length > 0 && !o.relativePath.includes("\0")) {
    item.relativePath = o.relativePath;
  }
  if (typeof o.size === "number" && Number.isFinite(o.size) && o.size >= 0) {
    item.size = o.size;
  }
  if (typeof o.mime === "string" && o.mime) item.mime = o.mime.slice(0, 128);
  if (typeof o.sha256 === "string" && /^[0-9a-f]{64}$/.test(o.sha256)) item.sha256 = o.sha256;
  if (typeof o.expectedSha256 === "string" && /^[0-9a-f]{64}$/.test(o.expectedSha256)) {
    item.expectedSha256 = o.expectedSha256;
  }
  if (typeof o.checksumStatus === "string" && VALID_CHECKSUM_STATUS.has(o.checksumStatus)) {
    item.checksumStatus = o.checksumStatus as ChecksumStatus;
  }
  if (o.quarantined === true) item.quarantined = true;
  if (typeof o.guestSessionId === "string" && o.guestSessionId) {
    item.guestSessionId = o.guestSessionId.slice(0, 128);
  }
  if (typeof o.targetDeviceId === "string" && o.targetDeviceId) {
    item.targetDeviceId = o.targetDeviceId.slice(0, 128);
  }
  if (typeof o.targetDeviceName === "string" && o.targetDeviceName) {
    item.targetDeviceName = o.targetDeviceName.slice(0, 64);
  }
  if (o.isDuplicate === true) item.isDuplicate = true;
  if (typeof o.duplicateOf === "string" && o.duplicateOf) item.duplicateOf = o.duplicateOf.slice(0, 300);
  if (typeof o.convertedFrom === "string" && o.convertedFrom) item.convertedFrom = o.convertedFrom.slice(0, 300);
  if (typeof o.convertedTo === "string" && o.convertedTo) item.convertedTo = o.convertedTo.slice(0, 300);
  if (typeof o.heicStatus === "string" && VALID_HEIC_STATUS.has(o.heicStatus)) {
    item.heicStatus = o.heicStatus as HeicStatus;
  }
  if (typeof o.conversionError === "string" && o.conversionError) {
    item.conversionError = o.conversionError.slice(0, 300);
  }
  if (o.dangerous === true) item.dangerous = true;
  if (typeof o.warning === "string" && o.warning) item.warning = o.warning.slice(0, 300);
  if (typeof o.text === "string") item.text = o.text.slice(0, MAX_INBOX_TEXT_CHARS);
  if (typeof o.url === "string" && o.url.length <= 4096) item.url = o.url;
  if (o.linkSafety === "safe" || o.linkSafety === "blocked") {
    item.linkSafety = o.linkSafety as LinkSafety;
  }
  if (typeof o.savedFilePath === "string" && o.savedFilePath) {
    item.savedFilePath = o.savedFilePath.slice(0, 500);
  }
  if (o.autoOpened === true) item.autoOpened = true;
  return item;
}

export class InboxStore {
  private items: InboxItem[] = [];
  // Cache haystack tìm kiếm theo object: update() tạo object mới nên tự hết hạn,
  // WeakMap không giữ mục đã xoá. Tránh fold lại toàn bộ Hộp thư mỗi query.
  private searchHaystackCache = new WeakMap<InboxItem, string>();

  constructor(initial: unknown = []) {
    if (Array.isArray(initial)) {
      this.items = initial
        .map(sanitizeStoredItem)
        .filter((x): x is InboxItem => x !== null)
        .slice(0, MAX_INBOX_ITEMS);
    }
  }

  list(): InboxItem[] {
    return [...this.items];
  }

  get(id: string): InboxItem | null {
    return this.items.find((x) => x.id === id) ?? null;
  }

  findByRelativePath(relativePath: string): InboxItem | null {
    return this.items.find((x) => x.kind === "file" && x.relativePath === relativePath) ?? null;
  }

  /** Tìm các file đã nhận trước đó có cùng mã SHA-256 (mới nhất trước). */
  findFilesByHash(sha256: string, excludeRelativePath?: string): InboxItem[] {
    return this.items.filter(
      (x) =>
        x.kind === "file" &&
        x.sha256 === sha256 &&
        x.relativePath !== undefined &&
        x.relativePath !== excludeRelativePath,
    );
  }

  add(item: InboxItem): InboxItem {
    this.items.unshift(item);
    if (this.items.length > MAX_INBOX_ITEMS) {
      this.items.splice(MAX_INBOX_ITEMS);
    }
    return item;
  }

  update(id: string, patch: Partial<InboxItem>): InboxItem | null {
    const idx = this.items.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    const updated: InboxItem = { ...this.items[idx]!, ...patch, id };
    this.items[idx] = updated;
    return updated;
  }

  remove(id: string): boolean {
    const idx = this.items.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    this.items.splice(idx, 1);
    return true;
  }

  /**
   * Tìm/lọc hộp thư (vòng r8): tên/nội dung không dấu đa từ (mọi từ đều phải
   * khớp, thứ tự tự do), loại file (filter theo nhóm/kind), đuôi file (ext),
   * khoảng ngày cục bộ bao gồm hai đầu (from/to dạng YYYY-MM-DD đã kiểm chứng
   * ở route; giá trị hỏng ở đây bị bỏ qua thay vì lọc sai).
   */
  query(
    options: { filter?: string; q?: string; from?: string; to?: string; ext?: string } = {},
  ): InboxItem[] {
    const filter = (options.filter ?? "all").trim().toLowerCase();
    const tokens = foldVietnameseText(options.q ?? "")
      .split(/\s+/)
      .filter(Boolean);
    const from = options.from ? parseInboxDateFilter(options.from) : null;
    const to = options.to ? parseInboxDateFilter(options.to) : null;
    const ext = options.ext ? parseInboxExtFilter(options.ext) : null;

    return this.items.filter((item) => {
      if (filter && filter !== "all") {
        if (filter === "text") {
          if (item.kind !== "text") return false;
        } else if (filter === "link") {
          if (item.kind !== "link") return false;
        } else if (filter === "warnings") {
          if (
            !item.dangerous &&
            item.linkSafety !== "blocked" &&
            !item.conversionError &&
            item.checksumStatus !== "mismatch"
          ) {
            return false;
          }
        } else if (filter === "duplicates") {
          if (!item.isDuplicate) return false;
        } else if ((INBOX_CATEGORIES as readonly string[]).includes(filter)) {
          if (item.kind !== "file" || item.category !== filter) return false;
        }
      }

      if (ext) {
        if (item.kind !== "file") return false;
        const nameExt = path.extname(item.title).toLowerCase();
        const pathExt = item.relativePath
          ? path.posix.extname(item.relativePath).toLowerCase()
          : "";
        if (nameExt !== ext && pathExt !== ext) return false;
      }

      if (from || to) {
        const localDate = inboxItemLocalDate(item.at);
        if (!localDate) return false;
        if (from && localDate < from) return false;
        if (to && localDate > to) return false;
      }

      if (tokens.length === 0) return true;
      let haystack = this.searchHaystackCache.get(item);
      if (!haystack) {
        haystack = normalizeVietnamese(
          [
            item.title,
            item.text ?? "",
            item.url ?? "",
            item.from,
            item.relativePath ?? "",
            item.categoryLabel ?? "",
            item.duplicateOf ?? "",
            item.warning ?? "",
          ].join("\n"),
        );
        this.searchHaystackCache.set(item, haystack);
      }
      return tokens.every((token) => haystack.includes(token));
    });
  }
}
