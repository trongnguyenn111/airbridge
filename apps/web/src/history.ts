// Lịch sử truyền file lưu trong localStorage phía client (giới hạn 100 mục).
// NGUYÊN TẮC RIÊNG TƯ: chỉ lưu metadata (tên file, hướng gửi/nhận, kích thước, thời gian, trạng thái);
// KHÔNG BAO GIỜ lưu nội dung file, nội dung xem trước, clipboard hay token.

export const TRANSFER_HISTORY_KEY = 'airbridge_transfer_history';
export const MAX_TRANSFER_HISTORY = 100;
const MAX_FILENAME_LEN = 260;

export type TransferDirection = 'upload' | 'download';
export type TransferStatus = 'done' | 'cancelled' | 'error';
export type TransferChecksumStatus = 'verifying' | 'verified' | 'mismatch' | 'unverified';

export interface TransferHistoryEntry {
  id: string;
  fileName: string;
  direction: TransferDirection;
  size: number;
  at: string;
  status: TransferStatus;
  checksumStatus?: TransferChecksumStatus;
  /** Chỉ true khi server đã xác nhận ghi xong (receipt) — phân biệt "Đã gửi" với "Đã lưu trên PC". */
  savedOnPc?: boolean;
  /** Đường dẫn tương đối trên PC do server báo (metadata, không phải nội dung file). */
  savedPath?: string;
  /** v1.5: SHA-256 hex (64 ký tự) server/client đã tính — biên nhận nguyên vẹn. */
  sha256?: string;
  /** v1.5: thiết bị phía bên kia (gửi tới / nhận từ), chỉ tên hiển thị. */
  deviceName?: string;
}

export interface NewTransferHistoryInput {
  fileName: string;
  direction: TransferDirection;
  size: number;
  status: TransferStatus;
  checksumStatus?: TransferChecksumStatus;
  savedOnPc?: boolean;
  savedPath?: string;
  sha256?: string;
  deviceName?: string;
  at?: string;
  id?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function isValidDirection(v: unknown): v is TransferDirection {
  return v === 'upload' || v === 'download';
}

function isValidStatus(v: unknown): v is TransferStatus {
  return v === 'done' || v === 'cancelled' || v === 'error';
}

function isValidChecksumStatus(v: unknown): v is TransferChecksumStatus {
  return v === 'verifying' || v === 'verified' || v === 'mismatch' || v === 'unverified';
}

function normalizeFileName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'file';
  return trimmed.length > MAX_FILENAME_LEN ? trimmed.slice(0, MAX_FILENAME_LEN) : trimmed;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

/** Chỉ nhận đúng SHA-256 hex 64 ký tự (thường hoá chữ thường); sai dạng thì bỏ. */
export function normalizeSha256(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  return SHA256_HEX_RE.test(v) ? v : undefined;
}

/** SHA rút gọn cho UI: 8 ký tự đầu … 8 ký tự cuối. */
export function shortSha256(sha256: string): string {
  const v = normalizeSha256(sha256);
  if (!v) return '';
  return `${v.slice(0, 8)}…${v.slice(-8)}`;
}

function normalizeSize(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.floor(raw);
}

let entrySeq = 0;

function makeId(atIso: string): string {
  entrySeq += 1;
  return `${atIso}-${entrySeq}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Lọc dữ liệu đọc từ localStorage: bỏ bản ghi hỏng, chỉ giữ đúng 6 trường metadata được phép,
 * cắt tối đa maxItems (100) mục mới nhất.
 */
export function sanitizeHistoryEntries(
  raw: unknown,
  maxItems = MAX_TRANSFER_HISTORY,
): TransferHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const cap = Math.max(0, Math.floor(maxItems));
  const out: TransferHistoryEntry[] = [];
  for (const item of raw) {
    if (out.length >= cap) break;
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.fileName !== 'string' || !rec.fileName.trim()) continue;
    if (!isValidDirection(rec.direction)) continue;
    if (!isValidStatus(rec.status)) continue;
    const size = typeof rec.size === 'number' ? normalizeSize(rec.size) : 0;
    const at = typeof rec.at === 'string' && rec.at.trim() ? rec.at : new Date(0).toISOString();
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id : makeId(at);
    // Chỉ sao chép trường metadata allow-list — không bao giờ mang theo nội dung file/clipboard.
    out.push({
      id,
      fileName: normalizeFileName(rec.fileName),
      direction: rec.direction,
      size,
      at,
      status: rec.status,
      ...(isValidChecksumStatus(rec.checksumStatus) ? { checksumStatus: rec.checksumStatus } : {}),
      ...(rec.savedOnPc === true ? { savedOnPc: true } : {}),
      ...(typeof rec.savedPath === 'string' && rec.savedPath.trim()
        ? { savedPath: rec.savedPath.slice(0, 500) }
        : {}),
      ...(normalizeSha256(rec.sha256) !== undefined
        ? { sha256: normalizeSha256(rec.sha256) as string }
        : {}),
      ...(typeof rec.deviceName === 'string' && rec.deviceName.trim()
        ? { deviceName: rec.deviceName.trim().slice(0, 64) }
        : {}),
    });
  }
  return out;
}

/** Thêm 1 mục lịch sử mới lên đầu danh sách và giữ tối đa maxItems (mặc định 100) mục. */
export function prependHistoryEntry(
  existing: readonly TransferHistoryEntry[],
  input: NewTransferHistoryInput,
  maxItems = MAX_TRANSFER_HISTORY,
): TransferHistoryEntry[] {
  const cap = Math.max(1, Math.floor(maxItems));
  const at = input.at ?? new Date().toISOString();
  const entry: TransferHistoryEntry = {
    id: input.id ?? makeId(at),
    fileName: normalizeFileName(input.fileName),
    direction: input.direction,
    size: normalizeSize(input.size),
    at,
    status: input.status,
    ...(isValidChecksumStatus(input.checksumStatus) ? { checksumStatus: input.checksumStatus } : {}),
    ...(input.savedOnPc === true ? { savedOnPc: true } : {}),
    ...(input.savedPath?.trim() ? { savedPath: input.savedPath.slice(0, 500) } : {}),
    ...(normalizeSha256(input.sha256) !== undefined
      ? { sha256: normalizeSha256(input.sha256) as string }
      : {}),
    ...(input.deviceName?.trim() ? { deviceName: input.deviceName.trim().slice(0, 64) } : {}),
  };
  return [entry, ...existing].slice(0, cap);
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

export function loadTransferHistory(storage?: StorageLike | null): TransferHistoryEntry[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(TRANSFER_HISTORY_KEY);
    if (!raw) return [];
    return sanitizeHistoryEntries(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveTransferHistory(
  entries: readonly TransferHistoryEntry[],
  storage?: StorageLike | null,
): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    const clean = sanitizeHistoryEntries(entries, MAX_TRANSFER_HISTORY);
    store.setItem(TRANSFER_HISTORY_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function appendTransferHistory(
  input: NewTransferHistoryInput,
  storage?: StorageLike | null,
): TransferHistoryEntry[] {
  const current = loadTransferHistory(storage);
  const next = prependHistoryEntry(current, input, MAX_TRANSFER_HISTORY);
  saveTransferHistory(next, storage);
  return next;
}

export function clearTransferHistory(storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(TRANSFER_HISTORY_KEY);
  } catch {
    /* trình duyệt chặn storage */
  }
}

export interface TransferHistorySummary {
  total: number;
  done: number;
  verified: number;
  totalBytes: number;
  uploadedBytes: number;
  downloadedBytes: number;
}

/** Tóm tắt lịch sử cho thẻ biên nhận — chỉ cộng số thật từ các mục đã lưu. */
export function summarizeTransferHistory(
  entries: readonly TransferHistoryEntry[],
): TransferHistorySummary {
  const out: TransferHistorySummary = {
    total: entries.length,
    done: 0,
    verified: 0,
    totalBytes: 0,
    uploadedBytes: 0,
    downloadedBytes: 0,
  };
  for (const e of entries) {
    if (e.status === 'done') out.done += 1;
    if (e.checksumStatus === 'verified' && e.sha256) out.verified += 1;
    out.totalBytes += e.size;
    if (e.direction === 'upload') out.uploadedBytes += e.size;
    else out.downloadedBytes += e.size;
  }
  return out;
}

export interface ReceiptExportOptions {
  /** Mặc định BỎ savedPath khi xuất (đường dẫn trên PC là thông tin riêng). */
  includeSavedPath?: boolean;
  exportedAt?: string;
}

/**
 * Biên nhận dạng văn bản để lưu/gửi kèm: tên file, hướng, dung lượng, thời gian,
 * thiết bị, trạng thái và SHA-256 đầy đủ. Không chứa nội dung file/token.
 */
export function buildReceiptText(
  entries: readonly TransferHistoryEntry[],
  options: ReceiptExportOptions = {},
): string {
  const exportedAt = options.exportedAt ?? new Date().toISOString();
  const lines: string[] = [
    'AirBridge — Biên nhận truyền file',
    `Xuất lúc: ${exportedAt}`,
    `Số mục: ${entries.length}`,
    '',
  ];
  for (const e of entries) {
    lines.push(`- ${e.fileName}`);
    lines.push(
      `  ${e.direction === 'upload' ? 'Gửi' : 'Nhận'} · ${e.size} byte · ${e.at} · ${e.status}` +
        (e.deviceName ? ` · ${e.deviceName}` : ''),
    );
    if (e.sha256) lines.push(`  SHA-256: ${e.sha256} (${e.checksumStatus ?? 'unverified'})`);
    if (options.includeSavedPath && e.savedPath) lines.push(`  Đã lưu: ${e.savedPath}`);
  }
  return lines.join('\n') + '\n';
}

/** Biên nhận JSON (schemaVersion 1) — cùng nguyên tắc bỏ savedPath mặc định. */
export function buildReceiptJson(
  entries: readonly TransferHistoryEntry[],
  options: ReceiptExportOptions = {},
): string {
  const exportedAt = options.exportedAt ?? new Date().toISOString();
  const clean = sanitizeHistoryEntries(entries, MAX_TRANSFER_HISTORY).map((e) => {
    if (options.includeSavedPath) return e;
    const copy: TransferHistoryEntry = { ...e };
    delete copy.savedPath;
    return copy;
  });
  return JSON.stringify({ app: 'AirBridge', schemaVersion: 1, exportedAt, entries: clean }, null, 2);
}
