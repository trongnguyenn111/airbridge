// Phiên QR khách gửi file (Guest QR Upload):
// - Token ngẫu nhiên 32 byte (64 hex), server CHỈ lưu băm SHA-256 (không bao giờ lưu token gốc)
// - Hết hạn tự vô hiệu (mặc định 10 phút, cấu hình 1–60 phút), thu hồi tức thì
// - Giới hạn dung lượng mỗi file, tổng phiên, số file, số tin nhắn chữ và rate limit
// - Khu cách ly chờ chủ PC duyệt (data/guest-quarantine/) tách biệt hoàn toàn khỏi Downloads/AirBridge
import crypto from "node:crypto";
import type {
  AirBridgeSettings,
  ChecksumStatus,
  GuestLimits,
  GuestPendingItem,
  GuestSessionInfo,
  InboxCategory,
  InboxItemKind,
  LinkSafety,
} from "@airbridge/shared";
import { INBOX_CATEGORIES, INBOX_CATEGORY_LABELS } from "@airbridge/shared";

export const GUEST_MIN_TTL_MINUTES = 1;
export const GUEST_MAX_TTL_MINUTES = 60;
export const GUEST_MAX_FILE_MB_CEILING = 500;
export const GUEST_MAX_TOTAL_MB_CEILING = 2048;
export const GUEST_MAX_FILES_CEILING = 100;
export const GUEST_MAX_TEXT_COUNT = 20;
export const GUEST_MAX_TEXT_CHARS = 20_000;
export const MAX_STORED_GUEST_SESSIONS = 100;
export const MAX_GUEST_PENDING_ITEMS = 200;

export interface StoredGuestSession extends GuestSessionInfo {
  tokenHash: string;
}

export interface StoredGuestPendingItem extends GuestPendingItem {
  /** Đường dẫn tương đối bên trong thư mục cách ly data/guest-quarantine/ (không lộ ra khách). */
  quarantineRelPath?: string;
}

export interface GuestRateLimitConfig {
  /** Tối đa yêu cầu gửi file/chữ mỗi cửa sổ cho mỗi phiên/IP khách. */
  uploadMax: number;
  uploadWindowMs: number;
  /** Tối đa yêu cầu đọc thông tin phiên mỗi cửa sổ. */
  infoMax: number;
  infoWindowMs: number;
}

export const DEFAULT_GUEST_RATE_LIMIT: GuestRateLimitConfig = {
  uploadMax: 10,
  uploadWindowMs: 60_000,
  infoMax: 30,
  infoWindowMs: 60_000,
};

/** Tên học sinh/nhóm tự ghi: chỉ để giáo viên phân loại, không phải xác thực danh tính. */
export function sanitizeGuestSenderName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const clean = decoded
    .normalize("NFC")
    .split("")
    .map((char) => (char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127 ? char : " "))
    .join("")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48)
    .trim();
  return clean || undefined;
}

export function hashGuestToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  const rounded = Math.round(raw);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

export interface CreateGuestSessionInput {
  label?: unknown;
  ttlMinutes?: unknown;
  maxFileMb?: unknown;
  maxTotalMb?: unknown;
  maxFiles?: unknown;
  requireApproval?: unknown;
  createdBy: string;
  settings: AirBridgeSettings;
  now?: number;
}

function sanitizeStoredSession(raw: unknown): StoredGuestSession | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return null;
  if (typeof o.tokenHash !== "string" || !/^[0-9a-f]{64}$/.test(o.tokenHash)) return null;
  if (typeof o.expiresAt !== "number" || !Number.isFinite(o.expiresAt)) return null;
  const rawLimits = (o.limits ?? {}) as Record<string, unknown>;
  const maxFileBytes =
    typeof rawLimits.maxFileBytes === "number" && rawLimits.maxFileBytes > 0
      ? rawLimits.maxFileBytes
      : 50 * 1024 * 1024;
  const maxTotalBytes =
    typeof rawLimits.maxTotalBytes === "number" && rawLimits.maxTotalBytes >= maxFileBytes
      ? rawLimits.maxTotalBytes
      : Math.max(maxFileBytes, 200 * 1024 * 1024);
  const maxFiles =
    typeof rawLimits.maxFiles === "number" && rawLimits.maxFiles > 0 ? rawLimits.maxFiles : 10;
  return {
    id: o.id.slice(0, 128),
    tokenHash: o.tokenHash,
    label: typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, 64) : "Khách",
    createdAt: typeof o.createdAt === "string" ? o.createdAt : new Date(0).toISOString(),
    expiresAt: o.expiresAt,
    ttlMs: typeof o.ttlMs === "number" && o.ttlMs > 0 ? o.ttlMs : 600_000,
    revoked: o.revoked === true,
    ...(typeof o.revokedAt === "string" ? { revokedAt: o.revokedAt } : {}),
    limits: {
      maxFileBytes,
      maxTotalBytes,
      maxFiles,
      requireApproval: rawLimits.requireApproval !== false,
    },
    filesCount: typeof o.filesCount === "number" && o.filesCount >= 0 ? o.filesCount : 0,
    totalBytes: typeof o.totalBytes === "number" && o.totalBytes >= 0 ? o.totalBytes : 0,
    textCount: typeof o.textCount === "number" && o.textCount >= 0 ? o.textCount : 0,
    createdBy: typeof o.createdBy === "string" && o.createdBy ? o.createdBy.slice(0, 64) : "Máy tính",
  };
}

export type GuestTokenValidation =
  | { ok: true; session: StoredGuestSession }
  | { ok: false; status: 401 | 410; error: string };

export interface GuestReservationUsage {
  files: number;
  bytes: number;
  texts: number;
}

export type GuestQuotaRejectReason =
  | "NOT_FOUND"
  | "FILE_COUNT_LIMIT"
  | "TOTAL_BYTES_LIMIT"
  | "TEXT_COUNT_LIMIT";

export type GuestQuotaReserveResult =
  | { ok: true; remainingTotalBytes: number }
  | { ok: false; reason: GuestQuotaRejectReason };

interface SessionLockWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
  cleanup?: () => void;
}

interface SessionLockState {
  locked: boolean;
  queue: SessionLockWaiter[];
}

/**
 * Phiếu giữ chỗ hạn mức nguyên tử cho một request khách.
 * - Reserve đồng bộ trước await/ghi đĩa để nhiều request song song không bao giờ vượt trần.
 * - `commitFile` / `commitText` chuyển từ dự phòng sang bộ đếm chính thức.
 * - `release` (idempotent, gọi trong `finally`) hoàn trả toàn bộ phần chưa commit khi lỗi/hủy/từ chối.
 */
export class GuestQuotaReservation {
  private files = 0;
  private bytes = 0;
  private texts = 0;

  constructor(
    private readonly store: GuestSessionStore,
    readonly sessionId: string,
  ) {}

  reserveFile(): GuestQuotaReserveResult {
    const res = this.store.reserveFileSlot(this.sessionId);
    if (res.ok) this.files += 1;
    return res;
  }

  reserveBytes(chunkBytes: number): GuestQuotaReserveResult {
    const res = this.store.reserveFileBytes(this.sessionId, chunkBytes);
    if (res.ok && chunkBytes > 0) this.bytes += chunkBytes;
    return res;
  }

  reserveText(): GuestQuotaReserveResult {
    const res = this.store.reserveTextSlot(this.sessionId);
    if (res.ok) this.texts += 1;
    return res;
  }

  commitFile(fileBytes: number): void {
    const filesToCommit = Math.min(1, this.files);
    const bytesToCommit = Math.min(Math.max(0, fileBytes), this.bytes);
    this.files -= filesToCommit;
    this.bytes -= bytesToCommit;
    this.store.commitReservedFile(this.sessionId, filesToCommit, bytesToCommit);
  }

  commitText(): void {
    const textsToCommit = Math.min(1, this.texts);
    this.texts -= textsToCommit;
    this.store.commitReservedText(this.sessionId, textsToCommit);
  }

  release(): void {
    if (this.files === 0 && this.bytes === 0 && this.texts === 0) return;
    const f = this.files;
    const b = this.bytes;
    const t = this.texts;
    this.files = 0;
    this.bytes = 0;
    this.texts = 0;
    this.store.releaseReserved(this.sessionId, f, b, t);
  }
}

export class GuestSessionStore {
  private sessions: StoredGuestSession[] = [];
  private readonly reservations = new Map<string, GuestReservationUsage>();
  private readonly uploadLocks = new Map<string, SessionLockState>();

  constructor(initial: unknown = []) {
    if (Array.isArray(initial)) {
      this.sessions = initial
        .map(sanitizeStoredSession)
        .filter((x): x is StoredGuestSession => x !== null)
        .slice(0, MAX_STORED_GUEST_SESSIONS);
    }
  }

  private getOrCreateReserved(sessionId: string): GuestReservationUsage {
    let cur = this.reservations.get(sessionId);
    if (!cur) {
      cur = { files: 0, bytes: 0, texts: 0 };
      this.reservations.set(sessionId, cur);
    }
    return cur;
  }

  private cleanupReservedIfEmpty(sessionId: string, cur: GuestReservationUsage): void {
    if (cur.files <= 0 && cur.bytes <= 0 && cur.texts <= 0) {
      this.reservations.delete(sessionId);
    }
  }

  getReserved(sessionId: string): GuestReservationUsage {
    const cur = this.reservations.get(sessionId);
    return cur ? { ...cur } : { files: 0, bytes: 0, texts: 0 };
  }

  getEffectiveUsage(
    sessionId: string,
  ): { filesCount: number; totalBytes: number; textCount: number } | null {
    const session = this.get(sessionId);
    if (!session) return null;
    const cur = this.reservations.get(sessionId);
    return {
      filesCount: session.filesCount + (cur?.files ?? 0),
      totalBytes: session.totalBytes + (cur?.bytes ?? 0),
      textCount: session.textCount + (cur?.texts ?? 0),
    };
  }

  checkUploadCapacity(sessionId: string): GuestQuotaReserveResult {
    const session = this.get(sessionId);
    if (!session) return { ok: false, reason: "NOT_FOUND" };
    const cur = this.reservations.get(sessionId);
    const usedFiles = session.filesCount + (cur?.files ?? 0);
    if (usedFiles >= session.limits.maxFiles) {
      return { ok: false, reason: "FILE_COUNT_LIMIT" };
    }
    const remainingTotalBytes = session.limits.maxTotalBytes - (session.totalBytes + (cur?.bytes ?? 0));
    if (remainingTotalBytes <= 0) {
      return { ok: false, reason: "TOTAL_BYTES_LIMIT" };
    }
    return { ok: true, remainingTotalBytes };
  }

  createReservation(sessionId: string): GuestQuotaReservation {
    return new GuestQuotaReservation(this, sessionId);
  }

  /** Giữ chỗ đồng bộ 1 slot file trước khi ghi đĩa. */
  reserveFileSlot(sessionId: string): GuestQuotaReserveResult {
    const check = this.checkUploadCapacity(sessionId);
    if (!check.ok) return check;
    const cur = this.getOrCreateReserved(sessionId);
    cur.files += 1;
    return check;
  }

  /** Giữ chỗ đồng bộ số byte sắp ghi xuống đĩa (từ chối trước khi ghi nếu vượt trần tổng). */
  reserveFileBytes(sessionId: string, chunkBytes: number): GuestQuotaReserveResult {
    const session = this.get(sessionId);
    if (!session) return { ok: false, reason: "NOT_FOUND" };
    const cur = this.reservations.get(sessionId);
    const usedBytes = session.totalBytes + (cur?.bytes ?? 0);
    if (chunkBytes <= 0) {
      return { ok: true, remainingTotalBytes: Math.max(0, session.limits.maxTotalBytes - usedBytes) };
    }
    if (usedBytes + chunkBytes > session.limits.maxTotalBytes) {
      return { ok: false, reason: "TOTAL_BYTES_LIMIT" };
    }
    const target = cur ?? this.getOrCreateReserved(sessionId);
    target.bytes += chunkBytes;
    return {
      ok: true,
      remainingTotalBytes: session.limits.maxTotalBytes - (session.totalBytes + target.bytes),
    };
  }

  /** Giữ chỗ đồng bộ 1 tin nhắn chữ trước await đầu tiên. */
  reserveTextSlot(sessionId: string): GuestQuotaReserveResult {
    const session = this.get(sessionId);
    if (!session) return { ok: false, reason: "NOT_FOUND" };
    const cur = this.reservations.get(sessionId);
    const usedTexts = session.textCount + (cur?.texts ?? 0);
    if (usedTexts >= GUEST_MAX_TEXT_COUNT) {
      return { ok: false, reason: "TEXT_COUNT_LIMIT" };
    }
    const target = cur ?? this.getOrCreateReserved(sessionId);
    target.texts += 1;
    const remainingTotalBytes = Math.max(
      0,
      session.limits.maxTotalBytes - (session.totalBytes + target.bytes),
    );
    return { ok: true, remainingTotalBytes };
  }

  commitReservedFile(sessionId: string, files: number, bytes: number): void {
    const cur = this.reservations.get(sessionId);
    if (cur) {
      cur.files = Math.max(0, cur.files - files);
      cur.bytes = Math.max(0, cur.bytes - bytes);
      this.cleanupReservedIfEmpty(sessionId, cur);
    }
    const session = this.get(sessionId);
    if (session) {
      session.filesCount += files;
      session.totalBytes += bytes;
    }
  }

  commitReservedText(sessionId: string, texts: number): void {
    const cur = this.reservations.get(sessionId);
    if (cur) {
      cur.texts = Math.max(0, cur.texts - texts);
      this.cleanupReservedIfEmpty(sessionId, cur);
    }
    const session = this.get(sessionId);
    if (session) {
      session.textCount += texts;
    }
  }

  releaseReserved(sessionId: string, files: number, bytes: number, texts: number): void {
    const cur = this.reservations.get(sessionId);
    if (!cur) return;
    cur.files = Math.max(0, cur.files - files);
    cur.bytes = Math.max(0, cur.bytes - bytes);
    cur.texts = Math.max(0, cur.texts - texts);
    this.cleanupReservedIfEmpty(sessionId, cur);
  }

  /**
   * Khóa tuần tự theo phiên khách cho luồng upload file:
   * - Request đầu tiên nhận khóa đồng bộ (trước mọi await).
   * - Các request song song cùng phiên xếp hàng FIFO; nếu hủy khi đang chờ sẽ rời hàng ngay.
   */
  acquireUploadLock(sessionId: string, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(new Error("UPLOAD_ABORTED"));
    }
    let state = this.uploadLocks.get(sessionId);
    if (!state) {
      state = { locked: false, queue: [] };
      this.uploadLocks.set(sessionId, state);
    }
    const lockState = state;
    const makeRelease = (): (() => void) => {
      let done = false;
      return () => {
        if (done) return;
        done = true;
        const next = lockState.queue.shift();
        if (next) {
          next.cleanup?.();
          next.resolve();
        } else {
          lockState.locked = false;
          this.uploadLocks.delete(sessionId);
        }
      };
    };

    if (!lockState.locked) {
      lockState.locked = true;
      return Promise.resolve(makeRelease());
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: SessionLockWaiter = {
        resolve: () => resolve(makeRelease()),
        reject,
      };
      if (signal) {
        const onAbort = (): void => {
          const idx = lockState.queue.indexOf(waiter);
          if (idx >= 0) {
            lockState.queue.splice(idx, 1);
            reject(new Error("UPLOAD_ABORTED"));
          }
        };
        signal.addEventListener("abort", onAbort, { once: true });
        waiter.cleanup = () => signal.removeEventListener("abort", onAbort);
      }
      lockState.queue.push(waiter);
    });
  }

  create(input: CreateGuestSessionInput): { session: StoredGuestSession; token: string } {
    const now = input.now ?? Date.now();
    const ttlMinutes = clampInt(
      input.ttlMinutes,
      input.settings.guestDefaultTtlMinutes,
      GUEST_MIN_TTL_MINUTES,
      GUEST_MAX_TTL_MINUTES,
    );
    const maxFileMb = clampInt(
      input.maxFileMb,
      input.settings.guestMaxFileMb,
      1,
      GUEST_MAX_FILE_MB_CEILING,
    );
    const maxTotalMb = Math.max(
      maxFileMb,
      clampInt(input.maxTotalMb, input.settings.guestMaxTotalMb, 5, GUEST_MAX_TOTAL_MB_CEILING),
    );
    const maxFiles = clampInt(
      input.maxFiles,
      input.settings.guestMaxFiles,
      1,
      GUEST_MAX_FILES_CEILING,
    );
    const requireApproval =
      typeof input.requireApproval === "boolean"
        ? input.requireApproval
        : !input.settings.guestAutoAccept;

    const rawLabel = typeof input.label === "string" ? input.label.trim() : "";
    const label = rawLabel ? rawLabel.slice(0, 64) : "Khách gửi file";
    const ttlMs = ttlMinutes * 60_000;
    const token = crypto.randomBytes(32).toString("hex");
    const session: StoredGuestSession = {
      id: crypto.randomUUID(),
      tokenHash: hashGuestToken(token),
      label,
      createdAt: new Date(now).toISOString(),
      expiresAt: now + ttlMs,
      ttlMs,
      revoked: false,
      limits: {
        maxFileBytes: maxFileMb * 1024 * 1024,
        maxTotalBytes: maxTotalMb * 1024 * 1024,
        maxFiles,
        requireApproval,
      },
      filesCount: 0,
      totalBytes: 0,
      textCount: 0,
      createdBy: input.createdBy.slice(0, 64) || "Máy tính",
    };
    this.sessions.unshift(session);
    if (this.sessions.length > MAX_STORED_GUEST_SESSIONS) {
      this.sessions.splice(MAX_STORED_GUEST_SESSIONS);
    }
    return { session, token };
  }

  /** Tìm bất kỳ phiên nào (kể cả đã hết hạn/thu hồi) để chặn token khách gọi nhầm API chủ PC. */
  findAnyByToken(token: string): StoredGuestSession | null {
    if (!token || token.length > 128) return null;
    const hash = hashGuestToken(token);
    const hashBuf = Buffer.from(hash);
    for (const s of this.sessions) {
      if (s.tokenHash.length === hash.length && crypto.timingSafeEqual(Buffer.from(s.tokenHash), hashBuf)) {
        return s;
      }
    }
    return null;
  }

  validateActive(token: string | undefined, now = Date.now()): GuestTokenValidation {
    if (!token || token.length > 128) {
      return { ok: false, status: 401, error: "Thiếu hoặc sai mã phiên khách" };
    }
    const session = this.findAnyByToken(token);
    if (!session) {
      return { ok: false, status: 401, error: "Phiên khách không tồn tại hoặc mã không hợp lệ" };
    }
    if (session.revoked) {
      return { ok: false, status: 401, error: "Phiên khách đã bị chủ PC thu hồi" };
    }
    if (now > session.expiresAt) {
      return { ok: false, status: 410, error: "Phiên khách đã hết hạn — nhờ chủ PC tạo QR mới" };
    }
    return { ok: true, session };
  }

  get(id: string): StoredGuestSession | null {
    return this.sessions.find((s) => s.id === id) ?? null;
  }

  revoke(id: string, now = Date.now()): StoredGuestSession | null {
    const session = this.get(id);
    if (!session) return null;
    if (!session.revoked) {
      session.revoked = true;
      session.revokedAt = new Date(now).toISOString();
    }
    return session;
  }

  listStored(): StoredGuestSession[] {
    return [...this.sessions];
  }

  listPublic(): GuestSessionInfo[] {
    return this.sessions.map((s) => toPublicGuestSession(s));
  }
}

export function toPublicGuestSession(s: StoredGuestSession): GuestSessionInfo {
  const { tokenHash: _ignored, ...rest } = s;
  void _ignored;
  return { ...rest, limits: { ...rest.limits } };
}

const VALID_KINDS: ReadonlySet<string> = new Set(["file", "text", "link"]);
const VALID_CHECKSUM: ReadonlySet<string> = new Set([
  "verifying",
  "verified",
  "mismatch",
  "unverified",
]);

function sanitizeStoredPending(raw: unknown): StoredGuestPendingItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return null;
  if (typeof o.sessionId !== "string" || !o.sessionId) return null;
  if (typeof o.kind !== "string" || !VALID_KINDS.has(o.kind)) return null;
  if (typeof o.title !== "string" || !o.title) return null;

  const item: StoredGuestPendingItem = {
    id: o.id.slice(0, 128),
    sessionId: o.sessionId.slice(0, 128),
    sessionLabel:
      typeof o.sessionLabel === "string" && o.sessionLabel ? o.sessionLabel.slice(0, 64) : "Khách",
    kind: o.kind as InboxItemKind,
    title: o.title.slice(0, 500),
    at: typeof o.at === "string" ? o.at : new Date(0).toISOString(),
  };

  const senderName = sanitizeGuestSenderName(o.senderName);
  if (senderName) item.senderName = senderName;
  if (typeof o.size === "number" && Number.isFinite(o.size) && o.size >= 0) item.size = o.size;
  if (typeof o.mime === "string" && o.mime) item.mime = o.mime.slice(0, 128);
  if (typeof o.category === "string" && (INBOX_CATEGORIES as readonly string[]).includes(o.category)) {
    item.category = o.category as InboxCategory;
    item.categoryLabel = INBOX_CATEGORY_LABELS[item.category];
  }
  if (typeof o.sha256 === "string" && /^[0-9a-f]{64}$/.test(o.sha256)) item.sha256 = o.sha256;
  if (typeof o.expectedSha256 === "string" && /^[0-9a-f]{64}$/.test(o.expectedSha256)) {
    item.expectedSha256 = o.expectedSha256;
  }
  if (typeof o.checksumStatus === "string" && VALID_CHECKSUM.has(o.checksumStatus)) {
    item.checksumStatus = o.checksumStatus as ChecksumStatus;
  }
  if (o.dangerous === true) item.dangerous = true;
  if (typeof o.warning === "string" && o.warning) item.warning = o.warning.slice(0, 300);
  if (typeof o.text === "string") item.text = o.text.slice(0, GUEST_MAX_TEXT_CHARS);
  if (typeof o.url === "string" && o.url.length <= 4096) item.url = o.url;
  if (o.linkSafety === "safe" || o.linkSafety === "blocked") {
    item.linkSafety = o.linkSafety as LinkSafety;
  }
  if (typeof o.quarantineRelPath === "string" && o.quarantineRelPath && !o.quarantineRelPath.includes("\0")) {
    item.quarantineRelPath = o.quarantineRelPath;
  }
  return item;
}

export class GuestPendingStore {
  private items: StoredGuestPendingItem[] = [];

  constructor(initial: unknown = []) {
    if (Array.isArray(initial)) {
      this.items = initial
        .map(sanitizeStoredPending)
        .filter((x): x is StoredGuestPendingItem => x !== null)
        .slice(0, MAX_GUEST_PENDING_ITEMS);
    }
  }

  add(item: StoredGuestPendingItem): StoredGuestPendingItem {
    this.items.unshift(item);
    if (this.items.length > MAX_GUEST_PENDING_ITEMS) {
      this.items.splice(MAX_GUEST_PENDING_ITEMS);
    }
    return item;
  }

  get(id: string): StoredGuestPendingItem | null {
    return this.items.find((x) => x.id === id) ?? null;
  }

  remove(id: string): StoredGuestPendingItem | null {
    const idx = this.items.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    const [removed] = this.items.splice(idx, 1);
    return removed ?? null;
  }

  listStored(): StoredGuestPendingItem[] {
    return [...this.items];
  }

  listPublic(): GuestPendingItem[] {
    return this.items.map((x) => toPublicGuestPending(x));
  }
}

export function toPublicGuestPending(item: StoredGuestPendingItem): GuestPendingItem {
  const { quarantineRelPath: _ignored, ...rest } = item;
  void _ignored;
  return rest;
}

export type GuestRateDecision = { allowed: true } | { allowed: false; retryAfterMs: number };

export class GuestRateLimiter {
  private readonly cfg: GuestRateLimitConfig;
  private readonly buckets = new Map<string, number[]>();

  constructor(config: Partial<GuestRateLimitConfig> = {}) {
    this.cfg = { ...DEFAULT_GUEST_RATE_LIMIT, ...config };
  }

  check(key: string, kind: "upload" | "info", now = Date.now()): GuestRateDecision {
    const max = kind === "upload" ? this.cfg.uploadMax : this.cfg.infoMax;
    const windowMs = kind === "upload" ? this.cfg.uploadWindowMs : this.cfg.infoWindowMs;
    const bucketKey = `${kind}:${key}`;
    // Dọn cơ hội các bucket đã hết cửa sổ để Map không phình vô hạn theo số
    // IP/phiên khách từng ghé (server chạy dài ngày trên PC chủ).
    if (this.buckets.size > 1024) {
      const sweepCutoff = now - Math.max(this.cfg.uploadWindowMs, this.cfg.infoWindowMs);
      for (const [k, v] of this.buckets) {
        while (v.length > 0 && v[0]! <= sweepCutoff) v.shift();
        if (v.length === 0) this.buckets.delete(k);
      }
    }
    const list = this.buckets.get(bucketKey) ?? [];
    const cutoff = now - windowMs;
    while (list.length > 0 && list[0]! <= cutoff) {
      list.shift();
    }
    if (list.length >= max) {
      const oldest = list[0] ?? now;
      this.buckets.set(bucketKey, list);
      return { allowed: false, retryAfterMs: Math.max(50, oldest + windowMs - now) };
    }
    list.push(now);
    this.buckets.set(bucketKey, list);
    return { allowed: true };
  }
}

export function formatGuestLimitsSummary(limits: GuestLimits): string {
  const mb = (n: number) => `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;
  return `Tối đa ${limits.maxFiles} file · ${mb(limits.maxFileBytes)}/file · tổng ${mb(limits.maxTotalBytes)}`;
}
