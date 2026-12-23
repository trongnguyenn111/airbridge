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
}

export interface NewTransferHistoryInput {
  fileName: string;
  direction: TransferDirection;
  size: number;
  status: TransferStatus;
  checksumStatus?: TransferChecksumStatus;
  savedOnPc?: boolean;
  savedPath?: string;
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
