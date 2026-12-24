// Link tải cho khách hết hạn (Round H3): chủ PC tạo link token ngẫu nhiên cho
// đúng 1 file trong Hộp thư; khách tải không cần ghép đôi. Chỉ lưu BĂM token
// trên đĩa, link hết hạn + giới hạn lượt tải + thu hồi được. Token link tải
// không phải token ghép đôi và không phải token khách QR — hai hệ tách riêng.
import crypto from "node:crypto";

export const DOWNLOAD_LINK_DEFAULT_TTL_MINUTES = 15;
export const DOWNLOAD_LINK_MIN_TTL_MINUTES = 1;
export const DOWNLOAD_LINK_MAX_TTL_MINUTES = 24 * 60;
export const DOWNLOAD_LINK_DEFAULT_MAX_DOWNLOADS = 3;
export const DOWNLOAD_LINK_MAX_DOWNLOADS = 100;

export interface StoredDownloadLink {
  id: string;
  inboxId: string;
  fileName: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  maxDownloads: number;
  downloadsUsed: number;
  revoked: boolean;
}

export interface PublicDownloadLink {
  id: string;
  inboxId: string;
  fileName: string;
  createdAt: string;
  expiresAt: string;
  maxDownloads: number;
  downloadsUsed: number;
  downloadsLeft: number;
  revoked: boolean;
  expired: boolean;
}

export function hashDownloadToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function clampDownloadLinkTtlMinutes(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return DOWNLOAD_LINK_DEFAULT_TTL_MINUTES;
  return Math.max(
    DOWNLOAD_LINK_MIN_TTL_MINUTES,
    Math.min(DOWNLOAD_LINK_MAX_TTL_MINUTES, Math.floor(n)),
  );
}

export function clampDownloadLinkMaxDownloads(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return DOWNLOAD_LINK_DEFAULT_MAX_DOWNLOADS;
  return Math.max(1, Math.min(DOWNLOAD_LINK_MAX_DOWNLOADS, Math.floor(n)));
}

export class DownloadLinkStore {
  private links: StoredDownloadLink[] = [];

  constructor(initial: unknown = []) {
    this.links = (Array.isArray(initial) ? initial : []).filter(
      (l): l is StoredDownloadLink =>
        typeof l === "object" &&
        l !== null &&
        typeof (l as StoredDownloadLink).id === "string" &&
        typeof (l as StoredDownloadLink).inboxId === "string" &&
        typeof (l as StoredDownloadLink).tokenHash === "string" &&
        /^[0-9a-f]{64}$/.test((l as StoredDownloadLink).tokenHash) &&
        typeof (l as StoredDownloadLink).expiresAt === "string",
    );
    this.prune();
  }

  /** Bỏ link đã hết hạn quá 1 ngày để file lưu không phình mãi. */
  prune(now = Date.now()): void {
    this.links = this.links.filter(
      (l) => now - Date.parse(l.expiresAt) < 24 * 60 * 60 * 1000,
    );
  }

  listStored(): StoredDownloadLink[] {
    return this.links.map((l) => ({ ...l }));
  }

  create(input: {
    inboxId: string;
    fileName: string;
    ttlMinutes?: unknown;
    maxDownloads?: unknown;
    now?: number;
  }): { link: StoredDownloadLink; token: string } {
    const now = input.now ?? Date.now();
    const ttlMinutes = clampDownloadLinkTtlMinutes(input.ttlMinutes);
    const token = crypto.randomBytes(32).toString("hex");
    const link: StoredDownloadLink = {
      id: crypto.randomUUID(),
      inboxId: input.inboxId,
      fileName: input.fileName,
      tokenHash: hashDownloadToken(token),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMinutes * 60_000).toISOString(),
      maxDownloads: clampDownloadLinkMaxDownloads(input.maxDownloads),
      downloadsUsed: 0,
      revoked: false,
    };
    this.links.unshift(link);
    this.prune(now);
    return { link, token };
  }

  /** Tìm link theo token thô; null nếu không có/hết hạn/thu hồi/hết lượt. */
  resolve(token: string, now = Date.now()): StoredDownloadLink | null {
    if (!token || token.length > 128) return null;
    const hash = hashDownloadToken(token);
    const link = this.links.find(
      (l) =>
        l.tokenHash.length === hash.length &&
        crypto.timingSafeEqual(Buffer.from(l.tokenHash), Buffer.from(hash)),
    );
    if (!link || link.revoked) return null;
    if (now > Date.parse(link.expiresAt)) return null;
    if (link.downloadsUsed >= link.maxDownloads) return null;
    return link;
  }

  consume(link: StoredDownloadLink): void {
    link.downloadsUsed += 1;
  }

  revoke(id: string): boolean {
    const link = this.links.find((l) => l.id === id);
    if (!link || link.revoked) return false;
    link.revoked = true;
    return true;
  }

  listPublic(now = Date.now()): PublicDownloadLink[] {
    return this.links.map((l) => ({
      id: l.id,
      inboxId: l.inboxId,
      fileName: l.fileName,
      createdAt: l.createdAt,
      expiresAt: l.expiresAt,
      maxDownloads: l.maxDownloads,
      downloadsUsed: l.downloadsUsed,
      downloadsLeft: Math.max(0, l.maxDownloads - l.downloadsUsed),
      revoked: l.revoked,
      expired: now > Date.parse(l.expiresAt),
    }));
  }
}
