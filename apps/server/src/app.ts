// AirBridge server: Fastify + WebSocket + multipart + static, cùng cổng 8765.
// createApp() tách khỏi listen để test bằng Vitest/Supertest/inject.
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import websocket from "@fastify/websocket";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import QRCode from "qrcode";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type {
  AirBridgeSettings,
  ChecksumStatus,
  ClipboardSource,
  DeviceInfo,
  GuestPendingItem,
  GuestPublicInfo,
  InboxItem,
  InboxItemSource,
  MdnsStatus,
  RemoteRelayLimits,
  RemoteRelayStatus,
  SavedReceipt,
  TransferItem,
  WsEvent,
} from "@airbridge/shared";
import {
  AIRBRIDGE_HTTPS_PORT,
  AIRBRIDGE_PORT,
  AIRBRIDGE_VERSION,
  DEFAULT_REMOTE_SENDER_URL,
  PASTE_IMAGE_MAX_BYTES,
  getSafeInlineMime,
  isInlineQueryRequested,
  isValidSha256Hex,
  pasteImageMagicMatches,
  remoteRelayRequiresRegisterToken,
  validatePasteImageMeta,
} from "@airbridge/shared";
import { ClipboardHistory } from "./clipboard.js";
import { DownloadLinkStore } from "./download-links.js";
import { buildDiagnostics } from "./diagnostics.js";
import {
  GUEST_MAX_TEXT_CHARS,
  GUEST_MAX_TEXT_COUNT,
  GuestPendingStore,
  GuestRateLimiter,
  GuestSessionStore,
  sanitizeGuestSenderName,
  toPublicGuestPending,
  toPublicGuestSession,
  type GuestRateLimitConfig,
  type StoredGuestPendingItem,
  type StoredGuestSession,
} from "./guest.js";
import { FolderBatchStore, parseFolderRelativePath } from "./folder.js";
import { convertHeicFileToJpeg, isHeicFilename } from "./heic.js";
import {
  BLOCKED_LINK_WARNING,
  DANGEROUS_FILE_WARNING,
  InboxStore,
  MAX_INBOX_ITEMS,
  MAX_INBOX_TEXT_CHARS,
  TEXT_SAVE_FOLDER,
  classifyFile,
  computeInboxSubdirSegments,
  deleteInboxFileSafely,
  ensureSafeSubdir,
  hasBlockedUrlScheme,
  isDangerousFilename,
  parseInboxDateFilter,
  parseInboxExtFilter,
  resolveSafeRelativeFile,
  toPosixRelativePath,
} from "./inbox.js";
import { buildLoggerOptions, logStructuredError, type LogStream } from "./logger.js";
import { buildMdnsIdentity, type MdnsTransport } from "./mdns.js";
import {
  createPlatformAdapter,
  getPlatformCapabilities,
  type PlatformAdapter,
} from "./platform.js";
import {
  RemoteAuditLog,
  RemoteRateLimiter,
  parseRemoteCommand,
  type RemoteRateLimitConfig,
} from "./remote.js";
import {
  CHECKSUM_MISMATCH_WARNING,
  RESUMABLE_MAX_CHUNK_BYTES,
  RESUMABLE_MAX_FILE_BYTES,
  ResumableUploadManager,
  hashFileStreaming,
  moveFileToReserved,
} from "./resumable.js";
import { RemoteRelayManager } from "./remote-relay.js";
import {
  applySettingsPatch,
  buildSettingsExport,
  normalizeSettings,
  parseSettingsImport,
  validateRemoteRelayUrl,
  validateRemoteSenderUrl,
} from "./settings.js";
import { readJson, writeJsonAtomic } from "./store.js";
import { LocalTlsManager } from "./tls.js";
import {
  ZIP_MAX_ARCHIVE_BYTES,
  createStoreZipStream,
  dedupeZipEntryNames,
  estimateStoreZipBytes,
  type ZipStreamEntry,
} from "./zip-stream.js";

export interface AppOptions {
  dataDir: string;
  downloadDir: string;
  webDist?: string;
  adapter?: PlatformAdapter;
  pinTtlMs?: number;
  logger?: boolean;
  /** Luồng nhận log JSON (dùng trong test để kiểm chứng log có cấu trúc không lộ token/PIN). */
  logStream?: LogStream;
  /** Chu kỳ poll clipboard hệ thống (ms); 0 = tắt. Mặc định 3000 khi adapter hỗ trợ. */
  clipboardPollMs?: number;
  /** Thời gian tối đa không nhận thêm byte nào khi đang upload trước khi hủy & dọn file dở (ms); 0 = tắt. Mặc định 60000. */
  uploadIdleTimeoutMs?: number;
  /** Chu kỳ ping/pong kiểm tra WebSocket còn sống (ms); 0 = tắt. Mặc định 25000. */
  wsHeartbeatMs?: number;
  /** Tuỳ chỉnh giới hạn tần suất điều khiển từ xa (chủ yếu dùng trong test). */
  remoteRateLimit?: Partial<RemoteRateLimitConfig>;
  /** Tuỳ chỉnh giới hạn tần suất phiên khách (chủ yếu dùng trong test). */
  guestRateLimit?: Partial<GuestRateLimitConfig>;
  /** Thời hạn lưu phiên upload nối tiếp (ms, mặc định 24 giờ). */
  resumableTtlMs?: number;
  /** Bật HTTPS trực tiếp trên instance Fastify này (tùy chọn, mặc định tắt). */
  https?: { key: string; cert: string };
  /** Cổng HTTPS đồng hành (mặc định 8766). */
  httpsPort?: number;
  /** Cờ báo trạng thái HTTPS đang hoạt động thực tế. */
  httpsActive?: boolean;
  port?: number;
  /** Tự khởi chạy và đồng bộ vòng đời mDNS/DNS-SD theo settings.mdnsEnabled (mặc định false trong unit test, true trong index.ts). */
  autoStartMdns?: boolean;
  /** Tên máy dùng cho mDNS <hostname>.local (mặc định os.hostname()). */
  mdnsHostname?: string;
  /** Thời gian chờ probe mDNS (ms; chủ yếu dùng trong test). */
  mdnsProbeDelayMs?: number;
  /** Transport UDP giả/tùy biến để test vòng đời mDNS trong createApp không cần multicast thật. */
  mdnsTransportFactory?: () => MdnsTransport;
  /** Hàm lấy IP LAN dùng cho mDNS (mặc định lanIp()). */
  mdnsGetIp?: () => string;
  /** Giới hạn tùy chỉnh cho Remote Relay (chủ yếu dùng trong unit/integration test). */
  remoteRelayLimits?: Partial<RemoteRelayLimits> & {
    minFreeDiskBytes?: number;
    maxIdleKeepaliveMs?: number;
    pingIntervalMs?: number;
  };
  /** Tắt kiểm tra chứng chỉ TLS cho relay trong test cục bộ (mặc định true). */
  remoteRelayTlsRejectUnauthorized?: boolean;
}

interface StoredDevice extends DeviceInfo {
  tokenHash: string;
}

interface SocketLike {
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  ping?: () => void;
  terminate?: () => void;
  on: (event: "close" | "pong", listener: () => void) => void;
}

/**
 * Cache cho file tĩnh web: asset trong `assets/` có hash nội dung trong tên
 * (Vite) nên cache 1 năm immutable — mở lại trang không tải/kiểm tra lại JS/CSS.
 * Mọi file còn lại (index.html, sw.js, manifest, icon) là `no-cache` để bản
 * mới luôn được nhận ngay. Đường dẫn Windows dùng `\` nên chuẩn hóa trước.
 */
export function staticCacheControl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.includes("/assets/")
    ? "public, max-age=31536000, immutable"
    : "no-cache";
}

/** Ưu tiên IP LAN riêng (192.168 > 10 > 172.16/12), tránh link-local/VPN lạ khi máy nhiều card mạng. */
export function pickLanIp(addresses: string[]): string {
  const rank = (ip: string): number => {
    if (ip.startsWith("192.168.")) return 0;
    if (ip.startsWith("10.")) return 1;
    const m = /^172\.(\d+)\./.exec(ip);
    if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return 2;
    if (ip.startsWith("169.254.")) return 4; // link-local: gần như không dùng được
    return 3;
  };
  const sorted = [...addresses].sort((a, b) => rank(a) - rank(b));
  return sorted[0] ?? "127.0.0.1";
}

export function lanIp(): string {
  const addresses: string[] = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family === "IPv4" && !iface.internal) addresses.push(iface.address);
    }
  }
  return pickLanIp(addresses);
}

/** Mọi địa chỉ IP của chính máy này (để kiểm tra Host chống DNS rebinding). */
function localAddresses(extraHosts: string[] = []): Set<string> {
  const set = new Set<string>(["127.0.0.1", "::1", "localhost"]);
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) set.add(iface.address.toLowerCase());
  }
  const hostname = os.hostname().toLowerCase();
  if (hostname) {
    set.add(hostname);
    set.add(`${hostname}.local`);
  }
  for (const h of extraHosts) {
    const clean = h.trim().toLowerCase();
    if (clean) set.add(clean);
  }
  return set;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function isLocalhostIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^::ffff:/, "");
  return normalized === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized);
}

/**
 * Chuẩn hóa pathname để so khớp bảo mật GIỐNG router: Fastify/find-my-way giải
 * mã percent-encoding trước khi khớp route (vd `/%61pi/settings` khớp route
 * `/api/settings`), nên hook so trên chuỗi thô sẽ bị qua mặt toàn bộ kiểm tra
 * Origin/Host/cách ly token khách (CSRF + DNS rebinding đọc được cấu hình).
 * Giải mã đúng MỘT lớp như router; chuỗi mã hóa hỏng thì giữ nguyên chuỗi thô
 * nhưng vẫn coi là đường dẫn cần kiểm tra nếu chứa `%` (fail-closed).
 */
export function normalizedPathname(rawUrl: string): string {
  const raw = rawUrl.split("?")[0] ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Đường dẫn có thuộc bề mặt API/WS phải qua hook bảo mật không (sau chuẩn hóa). */
export function isProtectedPathname(pathname: string): boolean {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/d/") ||
    pathname === "/ws" ||
    // Percent-encoding hỏng không giải mã được: router gần như chắc chắn 404,
    // nhưng vẫn áp kiểm tra thay vì để lọt qua hook.
    pathname.includes("%")
  );
}

/** Chỉ http/https; chặn javascript:/file:/data:, URL chứa mật khẩu và ký tự điều khiển. */
export function parseHttpUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 4096) return null;
  // URL parser tự nuốt tab/xuống dòng — chặn thẳng để địa chỉ hiển thị = địa chỉ mở.
  // eslint-disable-next-line no-control-regex -- kiểm tra ký tự điều khiển trong URL
  if (/[\s\u0000-\u001f\u007f]/.test(raw)) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  // https://user:pass@host dễ gây nhầm lẫn/lộ mật khẩu; link thường không cần.
  if (parsed.username || parsed.password) return null;
  return parsed;
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const MAX_FILENAME_BYTES = 200;
/**
 * Xả (drain/discard) phần thân request còn lại khi từ chối sớm (413/429/400/401/410) để client
 * (đặc biệt Windows/Winsock + undici) đọc được nguyên vẹn HTTP status thay vì gặp TCP RST
 * (ECONNRESET): nếu server đóng socket khi client còn đang ghi body, Winsock hủy luôn response
 * đang chờ đọc. Xả KHÔNG ghi đĩa, không giữ lock/reserve phiên, RAM O(1)/kết nối.
 *
 * Trần byte (vượt trần -> ngừng đọc + Connection: close, chấp nhận client có thể thấy reset):
 * - Khách ĐÃ xác thực & đã được rate limiter cho qua: tổng byte thô trên req.raw (bao gồm cả
 *   field part không có filename, filename rỗng, header/preamble multipart + phần xả thêm) tối đa
 *   maxTotalBytes của phiên + 1 MB overhead multipart; riêng dữ liệu phi-file (overhead/field) bị
 *   chặn ngay ở 1 MB (và tối đa 50 field) để không thể nhồi field lớn giữ khóa phiên.
 *   maxTotalBytes >= maxFileBytes (guest.ts ép), nên trần này phủ mọi body có thể hợp lệ: 1 file
 *   <= maxFileBytes (GuestApp gửi tuần tự 1 file) lẫn batch nhiều file (tổng hợp lệ không thể
 *   vượt maxTotalBytes). Body lớn hơn trần chắc chắn không hợp lệ.
 *   Đánh giá lạm dụng: mỗi request tới được bước xả đã bị GuestRateLimiter đếm (mặc định
 *   10 upload/phút cho MỖI phiên VÀ MỖI IP) -> một token khách chỉ ép server đọc-bỏ tối đa
 *   ~10 x (maxTotalBytes + 1 MB)/phút (mặc định ~2 GB/phút ≈ 34 MB/s; cấu hình trần 2048 MB thì
 *   thực tế bị giới hạn bởi băng thông LAN). Đây đúng bằng lượng dữ liệu khách hợp lệ vốn được
 *   phép đẩy lên; token do chủ PC cấp, TTL <= 60 phút, thu hồi tức thì. Đánh đổi: chấp nhận đọc-bỏ
 *   tới ngần ấy byte để khách hợp lệ luôn nhận 413 đọc được thay vì ECONNRESET.
 * - Chưa xác thực (401 trên /api/upload, /api/camera, /api/shortcuts/upload, /api/shortcuts/camera,
 *   PUT /api/uploads/:id/chunk, /api/guest/public/upload), hết hạn (410), thu hồi, hoặc 429 rate
 *   limit: trần nhỏ 4 MB (EARLY_REJECT_UNAUTH_DRAIN_BYTES). Các request này KHÔNG bị rate limiter
 *   tính lượt (hoặc chưa có danh tính đáng tin) -> tuyệt đối không cấp trần lớn để tránh kẻ lạ trên
 *   LAN ép server đọc-bỏ vô hạn (như Node _dump() mặc định) hoặc đi vòng qua rate limit.
 *   Mức 4 MB vẫn phủ chunk nối tiếp mặc định (2 MB, gấp đôi) và ảnh chụp thông thường của thiết bị
 *   vừa bị thu hồi. Đánh đổi: request chưa xác thực/429/410 có body > 4 MB bị cắt ngay với
 *   Connection: close (trên Windows client có thể thấy lỗi mạng; lần gọi kế tiếp nhỏ như
 *   /api/status hay GET /api/uploads/:id vẫn nhận 401/410/429 tiếng Việt rõ ràng).
 * - Thiết bị đã ghép đôi (/api/upload, /api/camera, /api/shortcuts/upload, /api/shortcuts/camera)
 *   bị từ chối vì vượt 4 GB/20 file: xả thêm tối đa 16 MB sau thời điểm từ chối.
 * - Upload nối tiếp (PUT /api/uploads/:id/chunk) đã xác thực bị 400/403/404/409/410/413/415:
 *   tổng (đã nhận + xả) tối đa 2 x chunk tối đa (16 MB) — phủ mọi chunk hợp lệ (<= 8 MB) lẫn chunk
 *   vượt kích thước vừa phải.
 *
 * Thời gian: KHÔNG có trần tổng cố định (sẽ cắt client Wi-Fi chậm hợp lệ). Chống treo bằng 3 lớp:
 * 1) Idle timeout dùng chung với watchdog upload thường (uploadIdleTimeoutMs, mặc định 60 s).
 * 2) Hạn chót tỉ lệ theo số byte còn phải xả ở thông lượng sàn 32 KB/s (~256 kbit/s, thấp hơn
 *    Wi-Fi yếu thực tế) cộng khoảng ân hạn max(30 s, idleTimeout) (kẹp <= 2^31-1 ms tránh tràn
 *    setTimeout), khớp với biên chịu 1 lần khựng gần trọn idle rồi truyền tiếp >= 32 KB/s.
 * 3) Giám sát thông lượng sàn định kỳ (mỗi 15 s sau cùng khoảng ân hạn max(30 s, idleTimeout)):
 *    cắt sớm kiểu nhỏ giọt vài byte/phút (~75 s thay vì chờ hàng giờ với phiên maxTotalBytes lớn)
 *    nhưng không bao giờ cắt client hợp lệ truyền >= 32 KB/s kể cả sau 1 lần khựng gần trọn idle.
 */
const GUEST_MULTIPART_OVERHEAD_BYTES = 1024 * 1024;
const GUEST_MAX_MULTIPART_FIELDS = 50;
const PAIRED_MULTIPART_OVERHEAD_BYTES = 2 * 1024 * 1024;
const PAIRED_MAX_MULTIPART_FIELDS = 50;
const EARLY_REJECT_PAIRED_UPLOAD_DRAIN_BYTES = 16 * 1024 * 1024;
const EARLY_REJECT_UNAUTH_DRAIN_BYTES = 4 * 1024 * 1024;
const EARLY_REJECT_DRAIN_DEFAULT_IDLE_MS = 60_000;
const EARLY_REJECT_DRAIN_DEADLINE_BASE_MS = 30_000;
const EARLY_REJECT_DRAIN_MIN_THROUGHPUT_BYTES_PER_SEC = 32 * 1024;
const EARLY_REJECT_DRAIN_THROUGHPUT_CHECK_INTERVAL_MS = 15_000;
const EARLY_REJECT_DRAIN_MAX_TIMEOUT_MS = 2_147_483_647;
const RESUMABLE_EARLY_REJECT_DRAIN_BYTES = RESUMABLE_MAX_CHUNK_BYTES * 2;

/** Trần xả cho khách đã xác thực & đã qua rate limit: phủ mọi body có thể hợp lệ của phiên. */
export function computeGuestDrainCap(limits: { maxFileBytes: number; maxTotalBytes: number }): number {
  return Math.max(limits.maxFileBytes, limits.maxTotalBytes) + GUEST_MULTIPART_OVERHEAD_BYTES;
}

/** Làm sạch tên file nhận từ thiết bị: bỏ đường dẫn, ký tự cấm Windows, tên dành riêng, cắt độ dài. */
export function sanitizeFilename(filename: string): string {
  const safe = path
    .basename(filename)
    // eslint-disable-next-line no-control-regex -- lọc ký tự điều khiển khỏi tên file
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
    .replace(/[. ]+$/g, ""); // Windows tự cắt chấm/khoảng trắng cuối tên
  let name = safe === "" || safe === "." || safe === ".." ? "file" : safe;
  if (WINDOWS_RESERVED.test(name)) name = `_${name}`;
  if (Buffer.byteLength(name, "utf8") > MAX_FILENAME_BYTES) {
    const ext = path.extname(name);
    const extBytes = Buffer.byteLength(ext, "utf8");
    let base = name.slice(0, name.length - ext.length);
    while (base.length > 0 && Buffer.byteLength(base, "utf8") + extBytes > MAX_FILENAME_BYTES) {
      base = base.slice(0, -1);
    }
    name = `${base || "file"}${ext}`;
  }
  return name;
}

/**
 * Giữ chỗ file đích bằng cờ "wx" (tạo độc quyền): chống trùng tên khi upload
 * song song và chống symlink có sẵn trỏ ra ngoài thư mục nhận (kể cả symlink gãy).
 */
export async function reserveUniquePath(
  dir: string,
  filename: string,
): Promise<{ filePath: string; handle: fsp.FileHandle }> {
  const safe = sanitizeFilename(filename);
  const ext = path.extname(safe);
  const base = safe.slice(0, safe.length - ext.length) || "file";
  for (let i = 0; ; i += 1) {
    const candidate = path.join(dir, i === 0 ? safe : `${base} (${i})${ext}`);
    // Windows: open "wx" vẫn đi xuyên symlink gãy và tạo file ở đích ngoài
    // thư mục nhận. lstat thấy bất kỳ mục nào (kể cả symlink) thì bỏ qua tên.
    if (await fsp.lstat(candidate).catch(() => null)) continue;
    try {
      const handle = await fsp.open(candidate, "wx");
      return { filePath: candidate, handle };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

/** filePath có nằm trong dir không (đã resolve; đúng cả khi dir là gốc "/"). */
export function isPathInside(dir: string, filePath: string): boolean {
  const relative = path.relative(path.resolve(dir), path.resolve(filePath));
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  const adapter = options.adapter ?? createPlatformAdapter();
  const pinTtlMs = options.pinTtlMs ?? 60_000;
  const uploadIdleTimeoutMs = options.uploadIdleTimeoutMs ?? 60_000;
  const wsHeartbeatMs = options.wsHeartbeatMs ?? 25_000;
  const port = options.port ?? AIRBRIDGE_PORT;
  const httpsPort = options.httpsPort ?? AIRBRIDGE_HTTPS_PORT;
  let httpsActive = Boolean(options.https || options.httpsActive);
  let mdnsIdentity = buildMdnsIdentity(options.mdnsHostname ?? os.hostname());
  const mdnsManaged = Boolean(options.autoStartMdns || options.mdnsTransportFactory);
  let activeMdnsStop: (() => Promise<void>) | null = null;
  let mdnsActive = false;
  let mdnsError: string | undefined;
  const devicesFile = path.join(options.dataDir, "devices.json");
  const clipboardFile = path.join(options.dataDir, "clipboard.json");
  const settingsFile = path.join(options.dataDir, "settings.json");
  const inboxFile = path.join(options.dataDir, "inbox.json");
  const guestSessionsFile = path.join(options.dataDir, "guest-sessions.json");
  const downloadLinksFile = path.join(options.dataDir, "download-links.json");
  const guestPendingFile = path.join(options.dataDir, "guest-pending.json");
  const remoteRelayAuthFile = path.join(options.dataDir, "remote-relay-auth.json");
  const guestQuarantineDir = path.join(options.dataDir, "guest-quarantine");
  let downloadDir = options.downloadDir;

  const app = Fastify({
    logger: buildLoggerOptions(Boolean(options.logger), options.logStream),
    bodyLimit: 1024 * 1024,
    // Không áp trần tổng thời gian request 5 phút mặc định của Node để upload/download file lớn
    // nhiều GB qua Wi-Fi không bị cắt ngang; vẫn giữ headersTimeout chống slowloris và có
    // watchdog uploadIdleTimeoutMs riêng khi kết nối đứng im.
    requestTimeout: 0,
    // Đóng ngay socket HTTP keep-alive rỗi khi server tắt (tránh treo app.close() hoặc tắt app Electron).
    forceCloseConnections: "idle",
    ...(options.https ? { https: options.https } : {}),
  });
  app.server.headersTimeout = 60_000;
  await app.register(websocket);
  await app.register(multipart, { limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 20 } });
  // Truyền thẳng luồng nhị phân cho upload nối tiếp theo chunk (không nạp RAM).
  app.addContentTypeParser("application/octet-stream", (_req, payload, done) => {
    done(null, payload);
  });

  // Khởi tạo guestSessions trước hook bảo mật onRequest để chặn mọi token khách gọi API chủ PC.
  await fsp.mkdir(options.dataDir, { recursive: true });
  const guestSessions = new GuestSessionStore(await readJson(guestSessionsFile, []));
  const guestPending = new GuestPendingStore(await readJson(guestPendingFile, []));
  const guestRateLimiter = new GuestRateLimiter(options.guestRateLimit);
  const resumableUploads = new ResumableUploadManager(options.dataDir, {
    ...(options.resumableTtlMs !== undefined ? { ttlMs: options.resumableTtlMs } : {}),
  });
  const tlsManager = new LocalTlsManager(options.dataDir);
  // Batch gửi thư mục (r4) chỉ trong bộ nhớ: trần số file/tổng dung lượng ép lúc init từng file.
  const folderBatches = new FolderBatchStore();
  void resumableUploads.sweepExpired().catch(() => undefined);

  // Chống trang web lạ gọi vào AirBridge trên máy này (CSRF / DNS rebinding):
  // - Origin (trình duyệt luôn gửi khi POST/WebSocket) phải cùng Host.
  // - Request từ localhost (được hưởng quyền chủ máy) phải mang Host là địa chỉ
  //   của chính máy này, không phải tên miền lạ trỏ về 127.0.0.1.
  // - Cách ly tuyệt đối token khách: MỌI API ngoài /api/guest/public/* và /api/health
  //   đều từ chối 403 nếu mang token khách (kể cả qua localhost).
  // Shortcuts/app native không gửi Origin nên không bị ảnh hưởng.
  const ownHosts = localAddresses([mdnsIdentity.label, mdnsIdentity.hostname]);
  app.addHook("onRequest", async (req, reply) => {
    const pathname = normalizedPathname(req.url);
    if (!isProtectedPathname(pathname)) return;
    const host = (req.headers.host ?? "").toLowerCase();
    const origin = req.headers.origin;
    if (origin) {
      let originHost = "";
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        originHost = "";
      }
      if (!originHost || originHost !== host) {
        logStructuredError(
          req.log,
          {
            event: "security.origin_blocked",
            code: "ORIGIN_MISMATCH",
            statusCode: 403,
            method: req.method,
            path: req.url,
            reqId: req.id,
          },
          "warn",
        );
        return reply.code(403).send({ ok: false, error: "Nguồn yêu cầu không hợp lệ" });
      }
    }
    if (isLocalhostIp(req.ip)) {
      const hostname = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
      if (!ownHosts.has(hostname)) {
        logStructuredError(
          req.log,
          {
            event: "security.host_blocked",
            code: "HOST_MISMATCH",
            statusCode: 403,
            method: req.method,
            path: req.url,
            reqId: req.id,
          },
          "warn",
        );
        return reply.code(403).send({ ok: false, error: "Tên máy chủ không hợp lệ" });
      }
    }

    const isGuestPublicRoute =
      pathname === "/api/guest/public/info" ||
      pathname === "/api/guest/public/upload" ||
      pathname === "/api/guest/public/text";
    if (!isGuestPublicRoute && pathname !== "/api/health") {
      const rawGuestHeader = req.headers["x-guest-token"];
      const authHeader = req.headers.authorization;
      const query = req.query as { token?: string } | undefined;
      const explicitGuest =
        Boolean(rawGuestHeader) || Boolean(authHeader?.startsWith("Guest "));
      const candidateToken =
        typeof rawGuestHeader === "string"
          ? rawGuestHeader
          : authHeader?.startsWith("Guest ")
            ? authHeader.slice(6)
            : authHeader?.startsWith("Bearer ")
              ? authHeader.slice(7)
              : typeof query?.token === "string"
                ? query.token
                : "";
      if (explicitGuest || (candidateToken && guestSessions.findAnyByToken(candidateToken))) {
        logStructuredError(
          req.log,
          {
            event: "security.guest_scope_blocked",
            code: "GUEST_FORBIDDEN",
            statusCode: 403,
            method: req.method,
            path: req.url,
            reqId: req.id,
          },
          "warn",
        );
        return reply
          .code(403)
          .send({ ok: false, error: "Token khách chỉ được phép gửi file hoặc chữ vào Hộp thư" });
      }
    }
  });

  // Lỗi không lộ đường dẫn/thông tin nội bộ ra client; chi tiết có cấu trúc vào log máy chủ.
  app.setErrorHandler((err, req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    const code = (err as { code?: string }).code;
    logStructuredError(
      req.log,
      {
        event: "http.error",
        code: code ?? `HTTP_${status}`,
        statusCode: status,
        method: req.method,
        path: req.url,
        reqId: req.id,
        reason: err instanceof Error ? err.message : String(err),
      },
      status >= 500 ? "error" : "warn",
    );
    const messages: Record<number, string> = {
      400: "Yêu cầu không hợp lệ",
      401: "Chưa xác thực",
      403: "Không có quyền",
      404: "Không thấy đường dẫn",
      413: "Nội dung gửi quá lớn",
      415: "Định dạng nội dung không được hỗ trợ",
      429: "Quá nhiều yêu cầu",
    };
    void reply
      .code(status >= 400 && status < 600 ? status : 500)
      .send({ ok: false, error: messages[status] ?? "Lỗi máy chủ nội bộ" });
  });

  let settings: AirBridgeSettings = normalizeSettings(await readJson(settingsFile, {}));
  downloadDir = path.resolve(settings.downloadDir || options.downloadDir);
  await fsp.mkdir(downloadDir, { recursive: true }).catch(async (err: unknown) => {
    // Thư mục đã lưu không tạo được (ổ đĩa rút ra...): quay về mặc định, không crash.
    logStructuredError(
      app.log,
      {
        event: "settings.download_dir_fallback",
        code: (err as { code?: string })?.code ?? "DOWNLOAD_DIR_UNAVAILABLE",
        reason: err instanceof Error ? err.message : String(err),
      },
      "warn",
    );
    downloadDir = path.resolve(options.downloadDir);
    settings = { ...settings, downloadDir: "" };
    await fsp.mkdir(downloadDir, { recursive: true });
  });

  // Lọc bỏ bản ghi thiết bị hỏng/sửa tay để một dòng lỗi không làm sập xác thực.
  const rawDevices: unknown = await readJson(devicesFile, []);
  let devices: StoredDevice[] = (Array.isArray(rawDevices) ? rawDevices : []).filter(
    (d): d is StoredDevice =>
      typeof d === "object" &&
      d !== null &&
      typeof (d as StoredDevice).id === "string" &&
      typeof (d as StoredDevice).name === "string" &&
      typeof (d as StoredDevice).tokenHash === "string" &&
      /^[0-9a-f]{64}$/.test((d as StoredDevice).tokenHash),
  );
  for (const d of devices) {
    if (typeof d.createdAt !== "string") d.createdAt = new Date(0).toISOString();
    if (typeof d.lastSeenAt !== "string") d.lastSeenAt = d.createdAt;
  }
  const clipboard = new ClipboardHistory(await readJson(clipboardFile, []));
  const inbox = new InboxStore(await readJson(inboxFile, []));
  const downloadLinks = new DownloadLinkStore(await readJson(downloadLinksFile, []));
  const remoteRateLimiter = new RemoteRateLimiter(options.remoteRateLimit);
  const remoteAudit = new RemoteAuditLog();
  let pairing: { pin: string; expiresAt: number; attempts: number } | null = null;
  const sockets = new Map<string, Set<SocketLike>>();
  // Danh sách đường dẫn file đang ghi dở để ẩn khỏi /api/files và dọn sạch khi hủy.
  const activeUploads = new Set<string>();
  // Theo dõi các phiên upload đang chạy để hủy và dọn sạch file dở khi server tắt.
  const activeUploadTasks = new Map<symbol, { abort: () => void; done: Promise<void> }>();
  const socketAlive = new WeakMap<SocketLike, boolean>();

  const saveDevices = (): Promise<void> => writeJsonAtomic(devicesFile, devices);
  const saveSettings = (): Promise<void> => writeJsonAtomic(settingsFile, settings);
  const saveClipboard = (): Promise<void> => writeJsonAtomic(clipboardFile, clipboard.list());
  const saveInbox = (): Promise<void> => writeJsonAtomic(inboxFile, inbox.list());
  const saveDownloadLinks = (): Promise<void> =>
    writeJsonAtomic(downloadLinksFile, downloadLinks.listStored());
  const saveGuestSessions = (): Promise<void> =>
    writeJsonAtomic(guestSessionsFile, guestSessions.listStored());
  const saveGuestPending = (): Promise<void> =>
    writeJsonAtomic(guestPendingFile, guestPending.listStored());

  // Lưu mã đăng ký phòng của relay tự host ở tệp riêng (0600), tuyệt đối không phát qua /api/settings hay WS.
  const rawRelayAuth: unknown = await readJson(remoteRelayAuthFile, {});
  let remoteRelayRegisterToken =
    rawRelayAuth &&
    typeof rawRelayAuth === "object" &&
    typeof (rawRelayAuth as { registerToken?: unknown }).registerToken === "string"
      ? (rawRelayAuth as { registerToken: string }).registerToken.trim()
      : "";
  const saveRemoteRelayAuth = (): Promise<void> =>
    writeJsonAtomic(remoteRelayAuthFile, { registerToken: remoteRelayRegisterToken });

  const remoteRelay = new RemoteRelayManager({
    guestQuarantineDir,
    sanitizeFilename,
    serverName: os.hostname(),
    ...(options.remoteRelayLimits ? { limits: options.remoteRelayLimits } : {}),
    ...(options.remoteRelayTlsRejectUnauthorized !== undefined
      ? { tlsRejectUnauthorized: options.remoteRelayTlsRejectUnauthorized }
      : {}),
    onSessionUpdate: (session) => {
      broadcastToDesktop({ type: "remote-relay", session });
    },
    onFileReceived: async (event) => {
      const pendingRec: StoredGuestPendingItem = {
        id: crypto.randomUUID(),
        sessionId: event.sessionId,
        sessionLabel: event.sessionLabel,
        kind: "file",
        title: event.displayName,
        at: new Date().toISOString(),
        size: event.size,
        ...(event.mime ? { mime: event.mime } : {}),
        category: event.category,
        categoryLabel: event.categoryLabel,
        sha256: event.sha256,
        expectedSha256: event.sha256,
        checksumStatus: "verified",
        ...(event.dangerous ? { dangerous: true, warning: event.warning } : {}),
        quarantineRelPath: event.quarantineRelPath,
      };
      guestPending.add(pendingRec);
      await saveGuestPending();
      const pubItem = toPublicGuestPending(pendingRec);
      broadcastToDesktop({ type: "guest-pending", action: "added", item: pubItem });
      return { pendingId: pendingRec.id };
    },
    onLog: (event, detail) => {
      logStructuredError(
        app.log,
        {
          event,
          reason: detail,
        },
        "warn",
      );
    },
  });

  function getRemoteRelayStatus(): RemoteRelayStatus {
    return {
      enabled: settings.remoteRelayEnabled,
      relayUrl: settings.remoteRelayUrl,
      senderUrl: settings.remoteRelaySenderUrl || DEFAULT_REMOTE_SENDER_URL,
      hasRegisterToken: remoteRelayRegisterToken.length >= 16,
      requiresRegisterToken: remoteRelayRequiresRegisterToken(settings.remoteRelayUrl),
      activeSession: remoteRelay.getActiveSession(),
      recentSessions: remoteRelay.getRecentSessions(),
      limits: remoteRelay.getLimits(),
    };
  }

  function getMdnsStatus(): MdnsStatus {
    const localUrl = `http://${mdnsIdentity.hostname}:${port}`;
    return {
      enabled: settings.mdnsEnabled,
      active: mdnsActive,
      hostname: mdnsIdentity.hostname,
      localUrl,
      ...(settings.httpsEnabled || httpsActive
        ? { httpsLocalUrl: `https://${mdnsIdentity.hostname}:${httpsPort}` }
        : {}),
      serviceType: mdnsIdentity.serviceType,
      serviceName: mdnsIdentity.serviceName,
      ...(mdnsError ? { error: mdnsError } : {}),
    };
  }

  async function stopMdns(): Promise<void> {
    const stop = activeMdnsStop;
    activeMdnsStop = null;
    mdnsActive = false;
    mdnsError = undefined;
    if (stop) {
      await stop().catch(() => undefined);
    }
  }

  function updateMdnsIdentity(hostname?: string, serviceName?: string): void {
    if (!hostname) return;
    const cleanHost = hostname.trim().toLowerCase();
    if (!cleanHost) return;
    const cleanLabel = cleanHost.replace(/\.local$/i, "");
    mdnsIdentity = {
      ...mdnsIdentity,
      label: cleanLabel || mdnsIdentity.label,
      hostname: cleanHost,
      ...(serviceName ? { serviceName } : {}),
    };
    if (cleanLabel) ownHosts.add(cleanLabel);
    ownHosts.add(cleanHost);
  }

  async function syncMdnsState(): Promise<void> {
    if (!mdnsManaged) {
      if (!settings.mdnsEnabled) {
        mdnsActive = false;
        mdnsError = undefined;
      }
      return;
    }
    if (!settings.mdnsEnabled) {
      await stopMdns();
      return;
    }
    if (mdnsActive) return;
    try {
      const res = await adapter.startMdns(port, {
        ...(options.mdnsHostname !== undefined ? { hostname: options.mdnsHostname } : {}),
        version: AIRBRIDGE_VERSION,
        getIp: options.mdnsGetIp ?? lanIp,
        ...(options.mdnsProbeDelayMs !== undefined ? { probeDelayMs: options.mdnsProbeDelayMs } : {}),
        ...(options.mdnsTransportFactory
          ? {
              transportFactory: options.mdnsTransportFactory,
              membershipInterfaces: [],
              announceDelayMs: 0,
            }
          : {}),
        onError: (err) => {
          logStructuredError(
            app.log,
            {
              event: "mdns.socket_error",
              code: (err as { code?: string }).code ?? "MDNS_SOCKET_ERROR",
              reason: err.message,
            },
            "warn",
          );
        },
        onStateChange: (state) => {
          updateMdnsIdentity(state.hostname, state.serviceName);
          mdnsActive = state.active;
          mdnsError = state.error;
          if (!state.active) {
            activeMdnsStop = null;
            if (state.error) {
              logStructuredError(
                app.log,
                {
                  event: "mdns.degraded",
                  code: "MDNS_RUNTIME_ERROR",
                  reason: state.error,
                },
                "warn",
              );
            }
          }
        },
      });
      updateMdnsIdentity(res.hostname, res.serviceName);
      if (res.ok) {
        mdnsActive = true;
        mdnsError = undefined;
        activeMdnsStop = res.stop ?? null;
      } else {
        mdnsActive = false;
        mdnsError = res.error ?? "Không khởi động được mDNS";
        activeMdnsStop = null;
        logStructuredError(
          app.log,
          {
            event: "mdns.start_failed",
            code: "MDNS_START_FAILED",
            reason: mdnsError,
          },
          "warn",
        );
      }
    } catch (err) {
      mdnsActive = false;
      mdnsError = err instanceof Error ? err.message : String(err);
      activeMdnsStop = null;
      logStructuredError(
        app.log,
        {
          event: "mdns.start_failed",
          code: "MDNS_START_ERROR",
          reason: mdnsError,
        },
        "warn",
      );
    }
  }

  await syncMdnsState();

  interface DrainResult {
    drained: boolean;
    aborted: boolean;
    drainedBytes: number;
    exceededCap: boolean;
    timedOut: boolean;
  }

  /**
   * Tiêu thụ & vứt bỏ phần body còn lại của request một cách có giới hạn (byte cap + idle/total timeout).
   * - Không ghi đĩa, không giữ lock phiên, không cho phép client ép server đọc vô hạn.
   * - Nếu vượt cap (tính từ Content-Length còn lại hoặc đếm thực tế trên stream) hoặc quá hạn:
   *   dừng đọc ngay để caller gắn Connection: close theo RFC 9112 §9.6.
   */
  async function drainRequestBodyBounded(
    req: FastifyRequest,
    opts: {
      maxBytes: number;
      alreadyReadBytes?: number;
      alreadyExceededCap?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<DrainResult> {
    const raw = req.raw;
    if (raw.complete || raw.readableEnded) {
      return { drained: true, aborted: false, drainedBytes: 0, exceededCap: false, timedOut: false };
    }
    if (raw.destroyed || raw.aborted || opts.signal?.aborted) {
      return { drained: false, aborted: true, drainedBytes: 0, exceededCap: false, timedOut: false };
    }
    if (opts.alreadyExceededCap) {
      raw.unpipe();
      raw.pause();
      return { drained: false, aborted: false, drainedBytes: 0, exceededCap: true, timedOut: false };
    }

    const maxBytes = Math.max(0, opts.maxBytes);
    const alreadyReadBytes = Math.max(0, opts.alreadyReadBytes ?? 0);
    const rawContentLength = req.headers["content-length"];
    const declaredLength =
      typeof rawContentLength === "string" && /^\d+$/.test(rawContentLength.trim())
        ? Number(rawContentLength.trim())
        : null;
    if (
      declaredLength !== null &&
      (!Number.isSafeInteger(declaredLength) || declaredLength - alreadyReadBytes > maxBytes)
    ) {
      raw.unpipe();
      raw.pause();
      return { drained: false, aborted: false, drainedBytes: 0, exceededCap: true, timedOut: false };
    }

    // Idle timeout dùng chung hợp đồng với watchdog upload thường; hạn chót tỉ lệ và kiểm tra
    // thông lượng định kỳ cùng dùng khoảng ân hạn throughputGraceMs = max(30 s, drainIdleMs)
    // để khớp biên chịu 1 lần khựng gần trọn idle rồi truyền tiếp >= 32 KB/s.
    const drainIdleMs =
      uploadIdleTimeoutMs > 0 ? uploadIdleTimeoutMs : EARLY_REJECT_DRAIN_DEFAULT_IDLE_MS;
    const expectedDrainBytes =
      declaredLength !== null && Number.isSafeInteger(declaredLength)
        ? Math.max(0, declaredLength - alreadyReadBytes)
        : maxBytes;
    const throughputGraceMs = Math.max(EARLY_REJECT_DRAIN_DEADLINE_BASE_MS, drainIdleMs);
    const drainTotalMs = Math.min(
      EARLY_REJECT_DRAIN_MAX_TIMEOUT_MS,
      throughputGraceMs +
        Math.ceil((expectedDrainBytes / EARLY_REJECT_DRAIN_MIN_THROUGHPUT_BYTES_PER_SEC) * 1000),
    );
    const drainStartMs = Date.now();

    raw.unpipe();
    return await new Promise<DrainResult>((resolve) => {
      let settled = false;
      let drainedBytes = 0;
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      let totalTimer: ReturnType<typeof setTimeout> | null = null;
      let throughputTimer: ReturnType<typeof setInterval> | null = null;

      const finish = (result: DrainResult): void => {
        if (settled) return;
        settled = true;
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        if (totalTimer) {
          clearTimeout(totalTimer);
          totalTimer = null;
        }
        if (throughputTimer) {
          clearInterval(throughputTimer);
          throughputTimer = null;
        }
        raw.off("data", onData);
        raw.off("end", onEnd);
        raw.off("aborted", onAborted);
        raw.off("close", onClose);
        raw.off("error", onError);
        opts.signal?.removeEventListener("abort", onSignalAbort);
        if (!result.drained && !raw.destroyed) {
          raw.pause();
        }
        resolve(result);
      };

      const armIdle = (): void => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          finish({
            drained: false,
            aborted: false,
            drainedBytes,
            exceededCap: false,
            timedOut: true,
          });
        }, drainIdleMs);
        idleTimer.unref();
      };

      const onData = (chunk: Buffer | string): void => {
        const len = typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
        drainedBytes += len;
        if (drainedBytes > maxBytes) {
          finish({
            drained: false,
            aborted: false,
            drainedBytes,
            exceededCap: true,
            timedOut: false,
          });
          return;
        }
        armIdle();
      };

      const onEnd = (): void => {
        finish({
          drained: true,
          aborted: false,
          drainedBytes,
          exceededCap: false,
          timedOut: false,
        });
      };

      const onAborted = (): void => {
        finish({
          drained: false,
          aborted: true,
          drainedBytes,
          exceededCap: false,
          timedOut: false,
        });
      };

      const onClose = (): void => {
        if (raw.complete || raw.readableEnded) {
          onEnd();
        } else {
          onAborted();
        }
      };

      const onError = (): void => {
        onAborted();
      };

      const onSignalAbort = (): void => {
        onAborted();
      };

      totalTimer = setTimeout(() => {
        finish({
          drained: false,
          aborted: false,
          drainedBytes,
          exceededCap: false,
          timedOut: true,
        });
      }, drainTotalMs);
      totalTimer.unref();
      if (drainTotalMs > throughputGraceMs + EARLY_REJECT_DRAIN_THROUGHPUT_CHECK_INTERVAL_MS) {
        throughputTimer = setInterval(() => {
          const elapsedMs = Date.now() - drainStartMs;
          if (elapsedMs <= throughputGraceMs) return;
          const minRequiredBytes = Math.floor(
            ((elapsedMs - throughputGraceMs) / 1000) * EARLY_REJECT_DRAIN_MIN_THROUGHPUT_BYTES_PER_SEC,
          );
          if (drainedBytes < minRequiredBytes) {
            finish({
              drained: false,
              aborted: false,
              drainedBytes,
              exceededCap: false,
              timedOut: true,
            });
          }
        }, EARLY_REJECT_DRAIN_THROUGHPUT_CHECK_INTERVAL_MS);
        throughputTimer.unref();
      }
      armIdle();

      raw.on("data", onData);
      raw.once("end", onEnd);
      raw.once("aborted", onAborted);
      raw.once("close", onClose);
      raw.once("error", onError);
      opts.signal?.addEventListener("abort", onSignalAbort, { once: true });

      if (raw.complete || raw.readableEnded) {
        onEnd();
        return;
      }
      raw.resume();
    });
  }

  function finalizeAbortedReply(reply: FastifyReply): void {
    if (!reply.sent) {
      reply.hijack();
      if (!reply.raw.destroyed && !reply.raw.writableEnded) {
        reply.raw.destroy();
      }
    }
  }

  function createAbortPromise(signal: AbortSignal): {
    promise: Promise<never>;
    cleanup: () => void;
  } {
    let onAbort: (() => void) | null = null;
    const promise = new Promise<never>((_resolve, reject) => {
      const fail = (): void => {
        reject(new Error("UPLOAD_ABORTED"));
      };
      if (signal.aborted) {
        fail();
        return;
      }
      onAbort = fail;
      signal.addEventListener("abort", fail, { once: true });
    });
    promise.catch(() => undefined);
    return {
      promise,
      cleanup: () => {
        if (onAbort) {
          signal.removeEventListener("abort", onAbort);
          onAbort = null;
        }
      },
    };
  }

  /**
   * Trả lỗi từ chối sớm cho endpoint upload: xả phần body còn lại trong trần cho phép trước khi
   * gửi HTTP error để tránh TCP RST/ECONNRESET trên Windows; chỉ gắn Connection: close khi vượt
   * trần xả / quá hạn / kết nối bị cắt.
   * Trả Promise<void> (không trả thenable FastifyReply) để khi raw bị hủy lúc app.close() không
   * bao giờ treo ở Reply.prototype.then -> kẹt finally/preClose (AVV_ERR_READY_TIMEOUT).
   */
  async function sendEarlyReject(
    req: FastifyRequest,
    reply: FastifyReply,
    opts: {
      status: number;
      payload: Record<string, unknown>;
      maxDrainBytes: number;
      alreadyReadBytes?: number;
      alreadyExceededCap?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<void> {
    if (reply.sent) return;

    let localCleanup: (() => void) | null = null;
    let drainSignal = opts.signal;

    if (!drainSignal) {
      const localAbort = new AbortController();
      drainSignal = localAbort.signal;
      const localTaskId = Symbol("early-reject-drain");
      let resolveLocalDone!: () => void;
      const localDone = new Promise<void>((resolve) => {
        resolveLocalDone = resolve;
      });
      activeUploadTasks.set(localTaskId, {
        abort: () => {
          if (!localAbort.signal.aborted) {
            localAbort.abort(new Error("SERVER_CLOSING"));
          }
          if (!req.raw.destroyed) {
            req.raw.destroy();
          }
        },
        done: localDone,
      });
      localCleanup = () => {
        activeUploadTasks.delete(localTaskId);
        resolveLocalDone();
      };
    }

    let drain: DrainResult;
    try {
      drain = await drainRequestBodyBounded(req, {
        maxBytes: opts.maxDrainBytes,
        ...(opts.alreadyReadBytes !== undefined ? { alreadyReadBytes: opts.alreadyReadBytes } : {}),
        ...(opts.alreadyExceededCap ? { alreadyExceededCap: true } : {}),
        signal: drainSignal,
      });
    } finally {
      localCleanup?.();
    }

    if (reply.sent) return;
    if (!drain.drained) {
      // RFC 9112 §9.6: body chưa đọc hết -> buộc đóng kết nối để tránh lệch khung HTTP/1.1
      // keep-alive hoặc treo app.close().
      req.raw.unpipe();
      if (!req.raw.destroyed) {
        req.raw.pause();
      }
      void reply.header("Connection", "close");
      if (
        req.raw.destroyed ||
        req.raw.aborted ||
        reply.raw.destroyed ||
        reply.raw.writableEnded ||
        drainSignal.aborted
      ) {
        finalizeAbortedReply(reply);
        return;
      }
    }
    void reply.code(opts.status).send(opts.payload);
  }

  function extractGuestToken(req: FastifyRequest): string | undefined {
    const rawHeader = req.headers["x-guest-token"];
    if (typeof rawHeader === "string" && rawHeader.trim()) return rawHeader.trim();
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith("Guest ")) return authHeader.slice(6).trim();
    if (authHeader?.startsWith("Bearer ")) return authHeader.slice(7).trim();
    return undefined;
  }

  async function requireActiveGuest(
    req: FastifyRequest,
    reply: FastifyReply,
    rateKind: "upload" | "info",
  ): Promise<StoredGuestSession | null> {
    const pathname = normalizedPathname(req.url);
    const shouldDrainBody =
      pathname === "/api/guest/public/upload" ||
      Boolean(req.headers["content-type"]?.toLowerCase().includes("multipart/form-data"));
    const token = extractGuestToken(req);
    const check = guestSessions.validateActive(token);
    if (!check.ok) {
      logStructuredError(
        req.log,
        {
          event: "guest.auth_rejected",
          code: check.status === 410 ? "GUEST_EXPIRED" : "GUEST_UNAUTHORIZED",
          statusCode: check.status,
          method: req.method,
          path: req.url,
          reqId: req.id,
        },
        "warn",
      );
      if (shouldDrainBody) {
        await sendEarlyReject(req, reply, {
          status: check.status,
          payload: { ok: false, error: check.error },
          maxDrainBytes: EARLY_REJECT_UNAUTH_DRAIN_BYTES,
        });
      } else {
        void reply.code(check.status).send({ ok: false, error: check.error });
      }
      return null;
    }
    const sessionLimit = guestRateLimiter.check(`s:${check.session.id}`, rateKind);
    const ipLimit = guestRateLimiter.check(`ip:${req.ip}`, rateKind);
    if (!sessionLimit.allowed || !ipLimit.allowed) {
      const waitMs = !sessionLimit.allowed
        ? sessionLimit.retryAfterMs
        : !ipLimit.allowed
          ? ipLimit.retryAfterMs
          : 1000;
      void reply.header("Retry-After", String(Math.max(1, Math.ceil(waitMs / 1000))));
      logStructuredError(
        req.log,
        {
          event: "guest.rate_limited",
          code: "GUEST_RATE_LIMITED",
          statusCode: 429,
          method: req.method,
          path: req.url,
          reqId: req.id,
        },
        "warn",
      );
      if (shouldDrainBody) {
        await sendEarlyReject(req, reply, {
          status: 429,
          payload: {
            ok: false,
            error: "Khách gửi quá nhanh, vui lòng đợi một lát rồi thử lại",
          },
          // 429 không bị rate limiter tính lượt -> chỉ dùng trần nhỏ, tránh thành đường vòng qua rate limit.
          maxDrainBytes: EARLY_REJECT_UNAUTH_DRAIN_BYTES,
        });
      } else {
        void reply.code(429).send({
          ok: false,
          error: "Khách gửi quá nhanh, vui lòng đợi một lát rồi thử lại",
        });
      }
      return null;
    }
    return check.session;
  }

  function hasPathTraversalChars(rawName: string): boolean {
    return (
      !rawName ||
      rawName === "." ||
      rawName === ".." ||
      rawName.includes("..") ||
      rawName.includes("/") ||
      rawName.includes("\\") ||
      rawName.includes("\0")
    );
  }

  function broadcastToDevice(deviceId: string, event: WsEvent): void {
    const payload = JSON.stringify(event);
    for (const socket of sockets.get(deviceId) ?? []) {
      try {
        socket.send(payload);
      } catch {
        /* socket đã đóng */
      }
    }
  }

  function isLocalhost(req: FastifyRequest): boolean {
    return isLocalhostIp(req.ip);
  }

  function authDevice(req: FastifyRequest): StoredDevice | null {
    const header = req.headers.authorization;
    const query = req.query as { token?: string } | undefined;
    // Token qua query chỉ cho WebSocket và tải file (thẻ <a> không gửi được header).
    const pathname = normalizedPathname(req.url);
    const allowQuery =
      pathname === "/ws" ||
      pathname.startsWith("/api/files/") ||
      ((req.method === "GET" || req.method === "HEAD") &&
        /^\/api\/inbox\/[^/]+\/download$/.test(pathname));
    const token =
      header?.startsWith("Bearer ") ? header.slice(7) : allowQuery ? query?.token : undefined;
    if (!token || token.length > 128) return null;
    const hash = hashToken(token);
    const device = devices.find(
      (d) =>
        d.tokenHash.length === hash.length &&
        crypto.timingSafeEqual(Buffer.from(d.tokenHash), Buffer.from(hash)),
    );
    if (device) {
      const now = Date.now();
      const prev = Date.parse(device.lastSeenAt);
      device.lastSeenAt = new Date(now).toISOString();
      // Ghi đĩa tối đa 1 lần/phút/thiết bị để last-seen còn đúng sau khởi động lại.
      if (!Number.isFinite(prev) || now - prev > 60_000) {
        void saveDevices().catch(() => {});
      }
    }
    return device ?? null;
  }

  function requireAuth(req: FastifyRequest, reply: FastifyReply): StoredDevice | null {
    const device = authDevice(req);
    if (!device) {
      logStructuredError(
        req.log,
        {
          event: "auth.rejected",
          code: "UNAUTHORIZED",
          statusCode: 401,
          method: req.method,
          path: req.url,
          reqId: req.id,
        },
        "warn",
      );
      void reply
        .code(401)
        .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
      return null;
    }
    return device;
  }

  /**
   * Biến thể requireAuth dành cho các route upload mang thân stream (multipart / octet-stream):
   * giữ nguyên kiểm tra auth, log sự kiện, mã 401 và thông điệp lỗi nhưng xả phần thân còn lại
   * có giới hạn (mặc định EARLY_REJECT_UNAUTH_DRAIN_BYTES = 4 MB) qua sendEarlyReject trước khi
   * trả 401 để thiết bị bị thu hồi đọc được 401 trên Windows mà không bị TCP RST, đồng thời ngăn
   * kẻ lạ trên LAN (chưa xác thực, không qua rate limit) ép server đọc-bỏ vô hạn như Node _dump().
   */
  async function requireAuthDraining(
    req: FastifyRequest,
    reply: FastifyReply,
    maxDrainBytes = EARLY_REJECT_UNAUTH_DRAIN_BYTES,
  ): Promise<StoredDevice | null> {
    const device = authDevice(req);
    if (!device) {
      logStructuredError(
        req.log,
        {
          event: "auth.rejected",
          code: "UNAUTHORIZED",
          statusCode: 401,
          method: req.method,
          path: req.url,
          reqId: req.id,
        },
        "warn",
      );
      await sendEarlyReject(req, reply, {
        status: 401,
        payload: { ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" },
        maxDrainBytes,
      });
      return null;
    }
    return device;
  }

  /**
   * Cho phép thiết bị đã ghép đôi (Bearer token hợp lệ) hoặc chính máy tính chủ (localhost
   * không mang header Authorization sai/đã thu hồi). Thiết bị lạ trên LAN luôn nhận 401.
   */
  function requireAuthOrLocalhost(
    req: FastifyRequest,
    reply: FastifyReply,
  ): { device: StoredDevice | null; isDesktop: boolean } | null {
    const device = authDevice(req);
    if (device) return { device, isDesktop: false };
    if (!req.headers.authorization && isLocalhost(req)) {
      return { device: null, isDesktop: true };
    }
    logStructuredError(
      req.log,
      {
        event: "auth.rejected",
        code: "UNAUTHORIZED",
        statusCode: 401,
        method: req.method,
        path: req.url,
        reqId: req.id,
      },
      "warn",
    );
    void reply
      .code(401)
      .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
    return null;
  }

  /** v1.5: mục gửi đích danh chỉ đích đó (hoặc desktop) mới xem/tải/xoá được. */
  function canAccessInboxItem(
    caller: { device: StoredDevice | null; isDesktop: boolean },
    item: InboxItem,
  ): boolean {
    if (caller.isDesktop || !item.targetDeviceId) return true;
    return caller.device?.id === item.targetDeviceId;
  }

  async function findExistingDuplicateName(
    rootDir: string,
    sha256: string,
    excludeRelPath: string,
  ): Promise<string | undefined> {
    const matches = inbox.findFilesByHash(sha256, excludeRelPath);
    for (const match of matches) {
      if (!match.relativePath) continue;
      const existing = await resolveSafeRelativeFile(rootDir, match.relativePath);
      if (existing) return match.title;
    }
    return undefined;
  }

  async function quarantineChecksumMismatch(params: {
    srcPath: string;
    originalName: string;
    mime: string;
    size: number;
    actualSha256: string;
    expectedSha256: string;
    from: string;
    source: InboxItemSource;
    exceptDeviceId?: string;
    guestSessionId?: string;
  }): Promise<{ inboxItem: InboxItem; quarantinePath: string }> {
    await fsp.mkdir(resumableUploads.quarantineDir, { recursive: true });
    const { filePath: quarantinePath, handle } = await reserveUniquePath(
      resumableUploads.quarantineDir,
      params.originalName,
    );
    await moveFileToReserved(params.srcPath, quarantinePath, handle);
    const cls = classifyFile(params.originalName, params.mime, settings.inboxAutoClassify);
    const inboxItem: InboxItem = {
      id: crypto.randomUUID(),
      kind: "file",
      title: params.originalName,
      at: new Date().toISOString(),
      from: params.from,
      source: params.source,
      category: cls.category,
      categoryLabel: cls.categoryLabel,
      size: params.size,
      ...(params.mime ? { mime: params.mime } : {}),
      sha256: params.actualSha256,
      expectedSha256: params.expectedSha256,
      checksumStatus: "mismatch",
      quarantined: true,
      ...(params.guestSessionId ? { guestSessionId: params.guestSessionId } : {}),
      ...(cls.dangerous ? { dangerous: true } : {}),
      warning: cls.dangerous
        ? `${CHECKSUM_MISMATCH_WARNING} ${DANGEROUS_FILE_WARNING}`
        : CHECKSUM_MISMATCH_WARNING,
    };
    inbox.add(inboxItem);
    await saveInbox();
    broadcast({ type: "inbox", item: inboxItem }, params.exceptDeviceId);
    return { inboxItem, quarantinePath };
  }

  async function ingestCommittedFile(params: {
    dest: string;
    destDir: string;
    uploadRootDir: string;
    uploadSettings: AirBridgeSettings;
    mime: string;
    sha256: string;
    expectedSha256?: string;
    checksumStatus: ChecksumStatus;
    from: string;
    source: InboxItemSource;
    exceptDeviceId?: string;
    allowAutoOpen: boolean;
    guestSessionId?: string;
    targetDeviceId?: string;
    targetDeviceName?: string;
    /** v1.5: gửi nhiều thiết bị cùng lúc — mỗi đích 1 InboxItem riêng (fan-out). */
    targetDevices?: { id: string; name: string }[];
    req?: FastifyRequest;
  }): Promise<{ files: TransferItem[]; inboxItems: InboxItem[] }> {
    const stat = await fsp.stat(params.dest);
    const baseName = path.basename(params.dest);
    const relPath = toPosixRelativePath(params.uploadRootDir, params.dest);
    const classification = classifyFile(
      baseName,
      params.mime,
      params.uploadSettings.inboxAutoClassify,
    );
    const duplicateOf = await findExistingDuplicateName(params.uploadRootDir, params.sha256, relPath);
    const isHeic = isHeicFilename(baseName);
    const saved: TransferItem[] = [];
    const createdInbox: InboxItem[] = [];

    const baseTransfer: TransferItem = {
      name: baseName,
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      relativePath: relPath,
      category: classification.category,
      categoryLabel: classification.categoryLabel,
      sha256: params.sha256,
      ...(params.expectedSha256 ? { expectedSha256: params.expectedSha256 } : {}),
      checksumStatus: params.checksumStatus,
      ...(params.targetDeviceId ? { targetDeviceId: params.targetDeviceId } : {}),
      ...(params.targetDeviceName ? { targetDeviceName: params.targetDeviceName } : {}),
      ...(params.targetDevices && params.targetDevices.length > 0
        ? {
            targetDeviceIds: params.targetDevices.map((d) => d.id),
            targetDeviceNames: params.targetDevices.map((d) => d.name),
          }
        : {}),
      ...(duplicateOf ? { isDuplicate: true, duplicateOf } : {}),
      ...(classification.dangerous ? { dangerous: true, warning: classification.warning } : {}),
    };

    const emitFileEvent = (
      fileItem: TransferItem,
      inboxItem: InboxItem,
      isCam: boolean,
      targetOverride?: { id: string; name: string },
    ): void => {
      if (params.source === "desktop") {
        const targetId = targetOverride?.id ?? params.targetDeviceId;
        const targetName = targetOverride?.name ?? params.targetDeviceName;
        const evt: WsEvent = {
          type: "send-to-device",
          file: fileItem,
          inboxItem,
          ...(targetId ? { targetDeviceId: targetId } : {}),
          ...(targetName ? { targetDeviceName: targetName } : {}),
          from: params.from,
        };
        if (targetId) {
          broadcastToDevice(targetId, evt);
          broadcastToDevice(targetId, { type: "inbox", item: inboxItem });
          broadcastToDesktop({ type: "inbox", item: inboxItem });
        } else {
          broadcast(evt, "__desktop__");
          broadcast({ type: "inbox", item: inboxItem });
        }
        return;
      }
      broadcast(
        isCam
          ? { type: "camera", file: fileItem, from: params.from }
          : { type: "upload", file: fileItem, from: params.from },
        params.exceptDeviceId,
      );
      broadcast({ type: "inbox", item: inboxItem }, params.exceptDeviceId);
    };

    if (params.uploadSettings.heicConvert && isHeic && !classification.dangerous && params.source !== "desktop") {
      const jpgName = baseName.replace(/\.(heic|heif)$/i, ".jpg");
      const reserved = await reserveUniquePath(params.destDir, jpgName);
      await reserved.handle.close();
      try {
        const jpgSize = await convertHeicFileToJpeg(params.dest, reserved.filePath);
        const jpgStat = await fsp.stat(reserved.filePath);
        const jpgBaseName = path.basename(reserved.filePath);
        const jpgRelPath = toPosixRelativePath(params.uploadRootDir, reserved.filePath);
        const jpgSha256 = await hashFileStreaming(reserved.filePath);
        const jpgDupOf = await findExistingDuplicateName(params.uploadRootDir, jpgSha256, jpgRelPath);

        if (params.uploadSettings.heicKeepOriginal) {
          const origInboxId = crypto.randomUUID();
          baseTransfer.inboxId = origInboxId;
          baseTransfer.heicStatus = "original-kept";
          saved.push(baseTransfer);

          const origInboxItem: InboxItem = {
            id: origInboxId,
            kind: "file",
            title: baseName,
            at: baseTransfer.mtime,
            from: params.from,
            source: params.source,
            category: classification.category,
            categoryLabel: classification.categoryLabel,
            relativePath: relPath,
            size: stat.size,
            ...(params.mime ? { mime: params.mime } : {}),
            sha256: params.sha256,
            ...(params.expectedSha256 ? { expectedSha256: params.expectedSha256 } : {}),
            checksumStatus: params.checksumStatus,
            ...(params.guestSessionId ? { guestSessionId: params.guestSessionId } : {}),
            ...(duplicateOf ? { isDuplicate: true, duplicateOf } : {}),
            convertedTo: jpgBaseName,
            heicStatus: "original-kept",
          };
          inbox.add(origInboxItem);
          createdInbox.push(origInboxItem);
          emitFileEvent(baseTransfer, origInboxItem, params.source === "camera");
        } else {
          await fsp.rm(params.dest, { force: true }).catch(() => undefined);
        }

        const jpgInboxId = crypto.randomUUID();
        const jpgHeicStatus = params.uploadSettings.heicKeepOriginal
          ? "converted"
          : "converted-removed-original";
        const jpgItem: TransferItem = {
          name: jpgBaseName,
          size: jpgSize,
          mtime: jpgStat.mtime.toISOString(),
          relativePath: jpgRelPath,
          inboxId: jpgInboxId,
          category: classification.category,
          categoryLabel: classification.categoryLabel,
          sha256: jpgSha256,
          checksumStatus: params.checksumStatus,
          ...(jpgDupOf ? { isDuplicate: true, duplicateOf: jpgDupOf } : {}),
          convertedFrom: baseName,
          heicStatus: jpgHeicStatus,
        };
        let jpgAutoOpened = false;
        if (params.allowAutoOpen && params.uploadSettings.inboxAutoOpenFiles && adapter.supportsOpenFile) {
          const opened = await adapter.openFile(reserved.filePath);
          jpgAutoOpened = opened.ok;
        }
        const jpgInboxItem: InboxItem = {
          id: jpgInboxId,
          kind: "file",
          title: jpgBaseName,
          at: jpgItem.mtime,
          from: params.from,
          source: params.source,
          category: classification.category,
          categoryLabel: classification.categoryLabel,
          relativePath: jpgRelPath,
          size: jpgSize,
          mime: "image/jpeg",
          sha256: jpgSha256,
          checksumStatus: params.checksumStatus,
          ...(params.guestSessionId ? { guestSessionId: params.guestSessionId } : {}),
          ...(jpgDupOf ? { isDuplicate: true, duplicateOf: jpgDupOf } : {}),
          convertedFrom: baseName,
          heicStatus: jpgHeicStatus,
          ...(jpgAutoOpened ? { autoOpened: true } : {}),
        };
        saved.push(jpgItem);
        inbox.add(jpgInboxItem);
        createdInbox.push(jpgInboxItem);
        emitFileEvent(
          jpgItem,
          jpgInboxItem,
          !params.uploadSettings.heicKeepOriginal && params.source === "camera",
        );
      } catch (err) {
        await fsp.rm(reserved.filePath, { force: true });
        const errMsg = err instanceof Error ? err.message : String(err);
        const origInboxId = crypto.randomUUID();
        baseTransfer.inboxId = origInboxId;
        baseTransfer.conversionError = errMsg;
        baseTransfer.heicStatus = "failed";
        saved.push(baseTransfer);
        const failedInboxItem: InboxItem = {
          id: origInboxId,
          kind: "file",
          title: baseName,
          at: baseTransfer.mtime,
          from: params.from,
          source: params.source,
          category: classification.category,
          categoryLabel: classification.categoryLabel,
          relativePath: relPath,
          size: stat.size,
          ...(params.mime ? { mime: params.mime } : {}),
          sha256: params.sha256,
          ...(params.expectedSha256 ? { expectedSha256: params.expectedSha256 } : {}),
          checksumStatus: params.checksumStatus,
          ...(params.guestSessionId ? { guestSessionId: params.guestSessionId } : {}),
          ...(duplicateOf ? { isDuplicate: true, duplicateOf } : {}),
          heicStatus: "failed",
          conversionError: errMsg,
        };
        inbox.add(failedInboxItem);
        createdInbox.push(failedInboxItem);
        emitFileEvent(baseTransfer, failedInboxItem, params.source === "camera");
        if (params.req) {
          logStructuredError(
            params.req.log,
            {
              event: "upload.heic_failed",
              code: "HEIC_CONVERT_ERROR",
              method: params.req.method,
              path: params.req.url,
              reqId: params.req.id,
              reason: errMsg,
            },
            "warn",
          );
        }
      }
    } else {
      const fileInboxId = crypto.randomUUID();
      baseTransfer.inboxId = fileInboxId;
      let autoOpened = false;
      if (
        params.allowAutoOpen &&
        params.uploadSettings.inboxAutoOpenFiles &&
        !classification.dangerous &&
        adapter.supportsOpenFile
      ) {
        const opened = await adapter.openFile(params.dest);
        autoOpened = opened.ok;
      }
      // v1.5 fan-out: gửi nhiều đích thì mỗi đích 1 InboxItem riêng (đọc/xoá độc lập,
      // client cũ vẫn hiểu trường đơn targetDeviceId). Không đích = 1 item broadcast như cũ.
      const fanoutTargets =
        params.targetDevices && params.targetDevices.length > 0 ? params.targetDevices : [undefined];
      saved.push(baseTransfer);
      for (const target of fanoutTargets) {
        const inboxItem: InboxItem = {
          id: target === fanoutTargets[0] ? fileInboxId : crypto.randomUUID(),
          kind: "file",
          title: baseName,
          at: baseTransfer.mtime,
          from: params.from,
          source: params.source,
          category: classification.category,
          categoryLabel: classification.categoryLabel,
          relativePath: relPath,
          size: stat.size,
          ...(params.mime ? { mime: params.mime } : {}),
          sha256: params.sha256,
          ...(params.expectedSha256 ? { expectedSha256: params.expectedSha256 } : {}),
          checksumStatus: params.checksumStatus,
          ...(params.guestSessionId ? { guestSessionId: params.guestSessionId } : {}),
          ...(target
            ? { targetDeviceId: target.id, targetDeviceName: target.name }
            : {
                ...(params.targetDeviceId ? { targetDeviceId: params.targetDeviceId } : {}),
                ...(params.targetDeviceName ? { targetDeviceName: params.targetDeviceName } : {}),
              }),
          ...(duplicateOf ? { isDuplicate: true, duplicateOf } : {}),
          ...(classification.dangerous ? { dangerous: true, warning: classification.warning } : {}),
          ...(autoOpened ? { autoOpened: true } : {}),
        };
        inbox.add(inboxItem);
        createdInbox.push(inboxItem);
        emitFileEvent(baseTransfer, inboxItem, params.source === "camera", target);
      }
    }

    await saveInbox();
    return { files: saved, inboxItems: createdInbox };
  }

  function broadcast(event: WsEvent, exceptDeviceId?: string): void {
    const payload = JSON.stringify(event);
    for (const [deviceId, set] of sockets) {
      if (deviceId === exceptDeviceId) continue;
      for (const socket of set) {
        try {
          socket.send(payload);
        } catch {
          /* socket đã đóng */
        }
      }
    }
  }

  /** Sự kiện chỉ dành cho trang desktop trên PC (vd mở link dự phòng). */
  function broadcastToDesktop(event: WsEvent): void {
    const payload = JSON.stringify(event);
    for (const socket of sockets.get("__desktop__") ?? []) {
      try {
        socket.send(payload);
      } catch {
        /* socket đã đóng */
      }
    }
  }

  function publicDevice(d: StoredDevice): DeviceInfo {
    return {
      id: d.id,
      name: d.name,
      createdAt: d.createdAt,
      lastSeenAt: d.lastSeenAt,
      online: (sockets.get(d.id)?.size ?? 0) > 0,
    };
  }

  // Ping/pong định kỳ để phát hiện WebSocket mất mạng im lặng (nửa mở), tránh giữ trạng thái online ảo.
  let wsHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
  if (wsHeartbeatMs > 0) {
    wsHeartbeatTimer = setInterval(() => {
      for (const set of sockets.values()) {
        for (const ws of set) {
          if (socketAlive.get(ws) === false) {
            try {
              if (ws.terminate) ws.terminate();
              else ws.close(1001, "heartbeat timeout");
            } catch {
              /* socket đã đóng */
            }
            continue;
          }
          socketAlive.set(ws, false);
          try {
            ws.ping?.();
          } catch {
            /* socket đã đóng */
          }
        }
      }
    }, wsHeartbeatMs);
    wsHeartbeatTimer.unref();
  }

  // Poll clipboard hệ thống (Windows) để đồng bộ PC -> iPhone, dedup/echo trong ClipboardHistory.
  const pollMs = options.clipboardPollMs ?? (adapter.supportsClipboard ? 3000 : 0);
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  if (pollMs > 0 && adapter.supportsClipboard) {
    pollTimer = setInterval(() => {
      void (async () => {
        const read = await adapter.readClipboard();
        if (!read.ok || read.text === undefined) return;
        const ingested = clipboard.ingestSystem(read.text);
        if (ingested) {
          await saveClipboard();
          broadcast({ type: "clipboard", item: ingested.item });
        }
      })();
    }, pollMs);
    pollTimer.unref();
  }
  app.addHook("preClose", async () => {
    const tasks = [...activeUploadTasks.values()];
    for (const task of tasks) {
      task.abort();
    }
    for (const set of sockets.values()) {
      for (const ws of set) {
        try {
          ws.close(1001, "server closing");
        } catch {
          /* đã đóng */
        }
      }
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks.map((t) => t.done));
    }
    // Đóng ngay các socket HTTP keep-alive đã rỗi và quét lại sau 25ms phòng trường hợp
    // stream vừa kết thúc chuyển sang idle ngay sau khi server.close() bắt đầu.
    app.server.closeIdleConnections?.();
    setTimeout(() => {
      app.server.closeIdleConnections?.();
    }, 25).unref();
  });
  app.addHook("onClose", async () => {
    if (pollTimer) clearInterval(pollTimer);
    if (wsHeartbeatTimer) clearInterval(wsHeartbeatTimer);
    await remoteRelay.closeActiveSession("server_closing").catch(() => undefined);
    await stopMdns();
  });

  app.get("/api/health", async () => ({
    ok: true,
    data: { name: "AirBridge", version: AIRBRIDGE_VERSION, port, platform: adapter.platform },
  }));

  app.post("/api/pairing/create", async (req, reply) => {
    if (!isLocalhost(req)) {
      logStructuredError(
        req.log,
        {
          event: "security.localhost_only",
          code: "LOCALHOST_ONLY",
          statusCode: 403,
          method: req.method,
          path: req.url,
          reqId: req.id,
        },
        "warn",
      );
      return reply.code(403).send({ ok: false, error: "Chỉ tạo PIN từ máy chủ" });
    }
    const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    pairing = { pin, expiresAt: Date.now() + pinTtlMs, attempts: 0 };
    const pairUrl = `http://${lanIp()}:${port}/?pair=${pin}`;
    const mdnsStatus = getMdnsStatus();
    const qrDataUrl = await QRCode.toDataURL(pairUrl, { width: 320, margin: 1 });
    return {
      ok: true,
      data: {
        pin,
        expiresAt: pairing.expiresAt,
        ttlMs: pinTtlMs,
        pairUrl,
        qrDataUrl,
        ...(mdnsStatus.active
          ? {
              localUrl: mdnsStatus.localUrl,
              localPairUrl: `${mdnsStatus.localUrl}/?pair=${pin}`,
            }
          : {}),
      },
    };
  });

  app.post<{ Body: { pin?: string; deviceName?: string } }>(
    "/api/pairing/verify",
    async (req, reply) => {
      const { pin, deviceName } = req.body ?? {};
      if (deviceName !== undefined && typeof deviceName !== "string") {
        return reply.code(400).send({ ok: false, error: "Tên thiết bị không hợp lệ" });
      }
      if (!pairing || Date.now() > pairing.expiresAt) {
        pairing = null;
        return reply.code(410).send({ ok: false, error: "PIN đã hết hạn, tạo PIN mới trên PC" });
      }
      const pinOk =
        typeof pin === "string" &&
        /^\d{6}$/.test(pin) &&
        crypto.timingSafeEqual(Buffer.from(pin), Buffer.from(pairing.pin));
      if (!pinOk) {
        pairing.attempts += 1;
        if (pairing.attempts >= 5) {
          pairing = null;
          logStructuredError(
            req.log,
            {
              event: "pairing.locked",
              code: "PIN_LOCKED",
              statusCode: 429,
              method: req.method,
              path: req.url,
              reqId: req.id,
              reason: "Sai PIN quá 5 lần, PIN đã bị hủy",
            },
            "warn",
          );
          return reply
            .code(429)
            .send({ ok: false, error: "Sai PIN quá 5 lần, PIN đã bị hủy. Tạo PIN mới trên PC" });
        }
        logStructuredError(
          req.log,
          {
            event: "pairing.failed",
            code: "INVALID_PIN",
            statusCode: 401,
            method: req.method,
            path: req.url,
            reqId: req.id,
          },
          "warn",
        );
        return reply.code(401).send({ ok: false, error: "PIN không đúng" });
      }
      pairing = null; // PIN dùng một lần
      const token = crypto.randomBytes(32).toString("hex");
      const device: StoredDevice = {
        id: crypto.randomUUID(),
        name: (deviceName ?? "iPhone").slice(0, 64) || "iPhone",
        createdAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
        tokenHash: hashToken(token),
      };
      devices.push(device);
      await saveDevices();
      broadcast({ type: "pairing", device: publicDevice(device) });
      return { ok: true, data: { token, deviceId: device.id, deviceName: device.name } };
    },
  );

  // Thiết bị tự hủy ghép đôi của chính mình (token mất hiệu lực ngay).
  app.post("/api/pairing/unpair", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    devices = devices.filter((d) => d.id !== device.id);
    await saveDevices();
    for (const socket of sockets.get(device.id) ?? []) {
      try {
        socket.close(4401, "unpaired");
      } catch {
        /* đã đóng */
      }
    }
    sockets.delete(device.id);
    broadcastToDesktop({ type: "revoke", deviceId: device.id });
    return { ok: true, data: { unpaired: device.id } };
  });

  app.get("/api/status", async (req, reply) => {
    const mdnsStatus = getMdnsStatus();
    // Trang desktop localhost xem trạng thái không cần token.
    if (isLocalhost(req) && !authDevice(req)) {
      return {
        ok: true,
        data: {
          paired: false,
          serverName: os.hostname(),
          downloadDir,
          version: AIRBRIDGE_VERSION,
          platform: adapter.platform,
          devices: devices.length,
          lanUrl: `http://${lanIp()}:${port}`,
          ...(mdnsStatus.active ? { localUrl: mdnsStatus.localUrl } : {}),
          mdns: mdnsStatus,
        },
      };
    }
    const device = requireAuth(req, reply);
    if (!device) return reply;
    return {
      ok: true,
      data: {
        paired: true,
        deviceId: device.id,
        deviceName: device.name,
        lastSeenAt: device.lastSeenAt,
        serverName: os.hostname(),
        downloadDir,
        version: AIRBRIDGE_VERSION,
        platform: adapter.platform,
        lanUrl: `http://${lanIp()}:${port}`,
        ...(mdnsStatus.active ? { localUrl: mdnsStatus.localUrl } : {}),
        mdns: mdnsStatus,
      },
    };
  });

  app.get("/api/devices", async (req, reply) => {
    if (!isLocalhost(req))
      return reply.code(403).send({ ok: false, error: "Chỉ xem thiết bị từ máy chủ" });
    return { ok: true, data: devices.map(publicDevice) };
  });

  app.delete<{ Params: { id: string } }>("/api/devices/:id", async (req, reply) => {
    if (!isLocalhost(req))
      return reply.code(403).send({ ok: false, error: "Chỉ thu hồi từ máy chủ" });
    const before = devices.length;
    devices = devices.filter((d) => d.id !== req.params.id);
    if (devices.length === before)
      return reply.code(404).send({ ok: false, error: "Không thấy thiết bị" });
    await saveDevices();
    for (const socket of sockets.get(req.params.id) ?? []) {
      try {
        socket.send(JSON.stringify({ type: "revoke", deviceId: req.params.id } satisfies WsEvent));
        socket.close(4401, "revoked");
      } catch {
        /* đã đóng */
      }
    }
    sockets.delete(req.params.id);
    return { ok: true, data: { revoked: req.params.id } };
  });

  // Đổi tên thiết bị đã ghép (Round D): máy chủ localhost hoặc chính thiết bị đó.
  // Thiết bị khác / khách QR / chưa ghép đôi đều bị từ chối.
  app.patch<{ Params: { id: string }; Body: { name?: unknown } }>(
    "/api/devices/:id",
    async (req, reply) => {
      const target = devices.find((d) => d.id === req.params.id);
      const caller = authDevice(req);
      const allowed = isLocalhost(req) && !req.headers.authorization
        ? true
        : caller !== null && caller.id === req.params.id;
      if (!allowed) {
        return reply
          .code(caller || req.headers.authorization ? 403 : 401)
          .send({ ok: false, error: "Chỉ máy chủ hoặc chính thiết bị mới đổi được tên" });
      }
      if (!target) return reply.code(404).send({ ok: false, error: "Không thấy thiết bị" });
      const raw = req.body?.name;
      if (typeof raw !== "string") {
        return reply.code(400).send({ ok: false, error: "Tên thiết bị không hợp lệ" });
      }
      const name = raw.trim();
      const hasControlChar = [...name].some((ch) => {
        const code = ch.charCodeAt(0);
        return code < 0x20 || code === 0x7f;
      });
      if (name.length < 1 || name.length > 64 || hasControlChar) {
        return reply
          .code(400)
          .send({ ok: false, error: "Tên thiết bị phải từ 1 đến 64 ký tự, không chứa ký tự điều khiển" });
      }
      target.name = name;
      await saveDevices();
      broadcast({ type: "pairing", device: publicDevice(target) });
      return { ok: true, data: publicDevice(target) };
    },
  );

  interface UploadOutcome {
    files: TransferItem[];
  }

  interface WrittenUpload {
    dest: string;
    destDir: string;
    mime: string;
    sha256: string;
    classification: ReturnType<typeof classifyFile>;
  }

  async function handleUpload(
    req: FastifyRequest,
    reply: FastifyReply,
    device: StoredDevice,
    kind: "upload" | "camera",
  ): Promise<UploadOutcome | null> {
    const uploadRootDir = downloadDir;
    const uploadSettings = { ...settings };
    const saved: TransferItem[] = [];
    const writtenEntries: WrittenUpload[] = [];
    const abortController = new AbortController();
    const taskId = Symbol("upload");
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    let reqEnded = false;
    let timedOut = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const clearIdleTimer = (): void => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const armIdleTimer = (): void => {
      if (uploadIdleTimeoutMs <= 0) return;
      clearIdleTimer();
      idleTimer = setTimeout(() => {
        timedOut = true;
        if (!abortController.signal.aborted) {
          abortController.abort(new Error("UPLOAD_IDLE_TIMEOUT"));
        }
        if (!req.raw.destroyed) {
          req.raw.destroy();
        }
      }, uploadIdleTimeoutMs);
      idleTimer.unref();
    };

    const closeAndRemove = async (
      dest: string,
      handle?: fsp.FileHandle | null,
      stream?: fs.WriteStream | null,
    ): Promise<void> => {
      if (stream) {
        if (!stream.destroyed) stream.destroy();
        await new Promise<void>((resolve) => {
          if (stream.closed) resolve();
          else {
            stream.once("close", () => resolve());
            setTimeout(resolve, 250).unref();
          }
        });
      }
      if (handle) {
        await handle.close().catch(() => undefined);
      }
      activeUploads.delete(dest);
      await fsp.rm(dest, { force: true, maxRetries: 5, retryDelay: 50 }).catch(() => undefined);
    };

    const cleanupAllWritten = async (): Promise<void> => {
      const copy = writtenEntries.splice(0, writtenEntries.length);
      for (const entry of copy) {
        await closeAndRemove(entry.dest);
      }
    };

    const markAborted = (): void => {
      if (!abortController.signal.aborted) {
        abortController.abort(new Error("UPLOAD_ABORTED"));
      }
    };
    const abortForShutdown = (): void => {
      markAborted();
      if (!req.raw.destroyed) {
        req.raw.destroy();
      }
    };
    const onRawEnd = (): void => {
      reqEnded = true;
    };
    const onRawClose = (): void => {
      if (!req.raw.complete && !reqEnded) markAborted();
    };
    req.raw.on("end", onRawEnd);
    req.raw.on("aborted", markAborted);
    req.raw.on("close", onRawClose);
    if (req.raw.aborted || (req.raw.destroyed && !req.raw.complete && !req.raw.readableEnded)) {
      markAborted();
    }
    activeUploadTasks.set(taskId, { abort: abortForShutdown, done: donePromise });
    armIdleTimer();

    const isAbortedError = (err: unknown): boolean => {
      if (abortController.signal.aborted || req.raw.aborted) return true;
      const e = err as { name?: string; code?: string; message?: string } | null;
      if (!e) return false;
      if (e.name === "AbortError" || e.code === "ABORT_ERR" || e.code === "ERR_STREAM_PREMATURE_CLOSE" || e.code === "ECONNRESET") {
        return true;
      }
      return typeof e.message === "string" && /unexpected end of form|premature close|aborted/i.test(e.message);
    };

    // Đếm byte thô trực tiếp trên req.raw để chặn bypass qua multipart field lớn hoặc part không tên
    // file (busboy discard-read). writableHighWaterMark 64 KB trên idleTap giữ độ trễ ống nhỏ hơn
    // rất nhiều so với PAIRED_MULTIPART_OVERHEAD_BYTES (2 MB).
    let rawBytesRead = 0;
    let fileBytesRead = 0;
    let rawOverheadExceeded = false;
    let activePartFile: Readable | null = null;
    const rawLimitError = new Error("PAIRED_MULTIPART_OVERHEAD_LIMIT");
    let rejectRawLimit: ((err: Error) => void) | null = null;
    const rawLimitPromise = new Promise<never>((_resolve, reject) => {
      rejectRawLimit = reject;
    });
    rawLimitPromise.catch(() => undefined);

    const onRawData = (chunk: Buffer | string): void => {
      armIdleTimer();
      const len = typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
      rawBytesRead += len;
      if (rawBytesRead - fileBytesRead > PAIRED_MULTIPART_OVERHEAD_BYTES) {
        rawOverheadExceeded = true;
        req.raw.off("data", onRawData);
        req.raw.unpipe();
        if (!req.raw.destroyed) req.raw.pause();
        if (activePartFile && !activePartFile.destroyed) {
          activePartFile.destroy(rawLimitError);
        }
        rejectRawLimit?.(rawLimitError);
      }
    };
    const detachRawMonitor = (): void => {
      req.raw.off("data", onRawData);
    };
    const abortRace = createAbortPromise(abortController.signal);
    let sawPrematureDestroyedPart = false;

    try {
      const filesIter = req.files({
        limits: {
          fields: PAIRED_MAX_MULTIPART_FIELDS,
          parts: 20 + PAIRED_MAX_MULTIPART_FIELDS,
        },
      });
      let nextPartPromise = filesIter.next();
      nextPartPromise.catch(() => undefined);
      req.raw.on("data", onRawData);

      while (true) {
        const step = await Promise.race([nextPartPromise, rawLimitPromise, abortRace.promise]);
        if (step.done) break;
        const part = step.value;
        armIdleTimer();
        if (abortController.signal.aborted || req.raw.aborted) {
          part.file.resume();
          throw new Error("UPLOAD_ABORTED");
        }
        if (part.file.destroyed && !part.file.readableEnded) {
          // @fastify/multipart (fieldsLimit/partsLimit/filesLimit hoặc đóng sớm) đã hủy FileStream
          // trước khi đọc: KHÔNG gọi pipeline() (treo trên Node 24) và KHÔNG tạo file mồ côi;
          // bước next() kế tiếp sẽ lấy đúng lỗi FST_*_LIMIT trong hàng đợi.
          sawPrematureDestroyedPart = true;
          nextPartPromise = filesIter.next();
          nextPartPromise.catch(() => undefined);
          continue;
        }
        if (!part.filename) {
          // Bắt buộc xả luồng part rỗng để busboy không bị treo khi bỏ qua; onRawData vẫn chặn
          // nếu tổng byte phi-file vượt PAIRED_MULTIPART_OVERHEAD_BYTES.
          part.file.resume();
          nextPartPromise = filesIter.next();
          nextPartPromise.catch(() => undefined);
          continue;
        }
        const safeName = sanitizeFilename(part.filename);
        const classification = classifyFile(
          safeName,
          part.mimetype,
          uploadSettings.inboxAutoClassify,
        );
        const subdirSegments = computeInboxSubdirSegments(classification.category, {
          autoClassify: uploadSettings.inboxAutoClassify,
          byCategory: uploadSettings.inboxSubfolderByCategory,
          byDate: uploadSettings.inboxSubfolderByDate,
        });
        const destDir = await ensureSafeSubdir(uploadRootDir, subdirSegments);
        if (rawOverheadExceeded) {
          throw rawLimitError;
        }
        if (part.file.destroyed && !part.file.readableEnded) {
          sawPrematureDestroyedPart = true;
          nextPartPromise = filesIter.next();
          nextPartPromise.catch(() => undefined);
          continue;
        }
        const { filePath: dest, handle } = await reserveUniquePath(destDir, safeName);
        if (part.file.destroyed && !part.file.readableEnded) {
          await closeAndRemove(dest, handle);
          sawPrematureDestroyedPart = true;
          nextPartPromise = filesIter.next();
          nextPartPromise.catch(() => undefined);
          continue;
        }
        activeUploads.add(dest);
        const entry: WrittenUpload = {
          dest,
          destDir,
          mime: part.mimetype ?? "",
          sha256: "",
          classification,
        };
        writtenEntries.push(entry);
        const writeStream = handle.createWriteStream({ highWaterMark: 256 * 1024 });
        const hasher = crypto.createHash("sha256");
        const idleTap = new Transform({
          writableHighWaterMark: 64 * 1024,
          readableHighWaterMark: 256 * 1024,
          transform(chunk, _encoding, callback) {
            armIdleTimer();
            const buf = chunk as Buffer;
            fileBytesRead += buf.length;
            hasher.update(buf);
            callback(null, chunk);
          },
        });
        activePartFile = part.file;
        try {
          await pipeline(part.file, idleTap, writeStream, { signal: abortController.signal });
          await new Promise<void>((resolve) => {
            if (writeStream.closed) resolve();
            else {
              writeStream.once("close", () => resolve());
              setTimeout(resolve, 250).unref();
            }
          });
          await handle.close().catch(() => undefined);
          entry.sha256 = hasher.digest("hex");
        } catch (err) {
          // Hủy upload / mất kết nối giữa chừng / lỗi đĩa: đóng handle và xóa file dở.
          await closeAndRemove(dest, handle, writeStream);
          const idx = writtenEntries.indexOf(entry);
          if (idx >= 0) writtenEntries.splice(idx, 1);
          if (
            !rawOverheadExceeded &&
            !abortController.signal.aborted &&
            !req.raw.aborted &&
            (err as { code?: string } | null)?.code === "ERR_STREAM_PREMATURE_CLOSE"
          ) {
            const peek = filesIter.next();
            peek.catch(() => undefined);
            await Promise.race([peek, rawLimitPromise, abortRace.promise]);
          }
          throw err;
        } finally {
          activePartFile = null;
        }
        if (rawOverheadExceeded) {
          await cleanupAllWritten();
          throw rawLimitError;
        }
        if (abortController.signal.aborted || req.raw.aborted) {
          await cleanupAllWritten();
          throw new Error("UPLOAD_ABORTED");
        }
        if (part.file.truncated) {
          detachRawMonitor();
          req.raw.unpipe();
          await cleanupAllWritten();
          clearIdleTimer();
          logStructuredError(
            req.log,
            {
              event: "upload.too_large",
              code: "FST_REQ_FILE_TOO_LARGE",
              statusCode: 413,
              method: req.method,
              path: req.url,
              reqId: req.id,
            },
            "warn",
          );
          await sendEarlyReject(req, reply, {
            status: 413,
            payload: { ok: false, error: `File ${part.filename} vượt giới hạn dung lượng` },
            maxDrainBytes: EARLY_REJECT_PAIRED_UPLOAD_DRAIN_BYTES,
            alreadyReadBytes: rawBytesRead,
            signal: abortController.signal,
          });
          return null;
        }
        nextPartPromise = filesIter.next();
        nextPartPromise.catch(() => undefined);
      }

      detachRawMonitor();

      // Kiểm tra lần cuối sau khi busboy kết thúc toàn bộ multipart boundary.
      if (sawPrematureDestroyedPart || abortController.signal.aborted || req.raw.aborted) {
        await cleanupAllWritten();
        throw new Error("UPLOAD_ABORTED");
      }

      // Đã nhận trọn dữ liệu upload; tắt watchdog trước bước xác minh/chuyển HEIC (CPU).
      clearIdleTimer();

      const rawExpectedHeader = req.headers["x-expected-sha256"];
      let expectedSha256Header: string | undefined;
      if (typeof rawExpectedHeader === "string" && rawExpectedHeader.trim() !== "") {
        if (!isValidSha256Hex(rawExpectedHeader.trim())) {
          await cleanupAllWritten();
          void reply.code(400).send({ ok: false, error: "Header X-Expected-Sha256 không hợp lệ" });
          return null;
        }
        expectedSha256Header = rawExpectedHeader.trim().toLowerCase();
      }

      for (const entry of writtenEntries) {
        activeUploads.delete(entry.dest);
        const stat = await fsp.stat(entry.dest);
        const baseName = path.basename(entry.dest);
        const expectedForEntry = writtenEntries.length === 1 ? expectedSha256Header : undefined;
        let checksumStatus: ChecksumStatus = "unverified";
        if (expectedForEntry) {
          const matched =
            entry.sha256.length === expectedForEntry.length &&
            crypto.timingSafeEqual(Buffer.from(entry.sha256), Buffer.from(expectedForEntry));
          checksumStatus = matched ? "verified" : "mismatch";
        }

        if (checksumStatus === "mismatch" && expectedForEntry) {
          const { inboxItem } = await quarantineChecksumMismatch({
            srcPath: entry.dest,
            originalName: baseName,
            mime: entry.mime,
            size: stat.size,
            actualSha256: entry.sha256,
            expectedSha256: expectedForEntry,
            from: device.name,
            source: kind,
            exceptDeviceId: device.id,
          });
          writtenEntries.length = 0;
          void reply.code(422).send({
            ok: false,
            error: CHECKSUM_MISMATCH_WARNING,
            data: {
              checksumStatus: "mismatch",
              expectedSha256: expectedForEntry,
              actualSha256: entry.sha256,
              inboxItem,
            },
          });
          return null;
        }

        const ingested = await ingestCommittedFile({
          dest: entry.dest,
          destDir: entry.destDir,
          uploadRootDir,
          uploadSettings,
          mime: entry.mime,
          sha256: entry.sha256,
          ...(expectedForEntry ? { expectedSha256: expectedForEntry } : {}),
          checksumStatus,
          from: device.name,
          source: kind,
          exceptDeviceId: device.id,
          allowAutoOpen: true,
          req,
        });
        saved.push(...ingested.files);
      }
      writtenEntries.length = 0;
    } catch (err) {
      detachRawMonitor();
      await cleanupAllWritten();
      if (timedOut) {
        logStructuredError(
          req.log,
          {
            event: "upload.timeout",
            code: "UPLOAD_TIMEOUT",
            statusCode: 408,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: "Quá thời gian chờ dữ liệu tải lên; đã dọn file dở",
          },
          "warn",
        );
        if (!reply.sent && !req.raw.destroyed) {
          void reply.code(408).send({ ok: false, error: "Quá thời gian chờ dữ liệu tải lên; đã dọn file dở" });
        } else {
          finalizeAbortedReply(reply);
        }
        return null;
      }
      if (rawOverheadExceeded) {
        req.raw.unpipe();
        if (!req.raw.destroyed) req.raw.pause();
        clearIdleTimer();
        logStructuredError(
          req.log,
          {
            event: "upload.too_large",
            code: "MULTIPART_OVERHEAD_LIMIT",
            statusCode: 413,
            method: req.method,
            path: req.url,
            reqId: req.id,
          },
          "warn",
        );
        await sendEarlyReject(req, reply, {
          status: 413,
          payload: { ok: false, error: "Phần dữ liệu phụ của yêu cầu tải lên vượt giới hạn dung lượng" },
          maxDrainBytes: Math.max(0, EARLY_REJECT_PAIRED_UPLOAD_DRAIN_BYTES - rawBytesRead),
          alreadyReadBytes: rawBytesRead,
          ...(rawBytesRead > EARLY_REJECT_PAIRED_UPLOAD_DRAIN_BYTES
            ? { alreadyExceededCap: true }
            : {}),
          signal: abortController.signal,
        });
        return null;
      }
      if (isAbortedError(err)) {
        logStructuredError(
          req.log,
          {
            event: "upload.aborted",
            code: "UPLOAD_ABORTED",
            statusCode: 499,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: "Client hủy tải lên; đã dọn file dở",
          },
          "warn",
        );
        if (!reply.sent && !req.raw.destroyed) {
          void reply.code(499).send({ ok: false, error: "Đã hủy tải lên" });
        } else {
          finalizeAbortedReply(reply);
        }
        return null;
      }
      if (reply.sent) return null;
      const code = (err as { code?: string }).code ?? "";
      if (code === "FST_REQ_FILE_TOO_LARGE") {
        req.raw.unpipe();
        clearIdleTimer();
        logStructuredError(
          req.log,
          {
            event: "upload.too_large",
            code,
            statusCode: 413,
            method: req.method,
            path: req.url,
            reqId: req.id,
          },
          "warn",
        );
        await sendEarlyReject(req, reply, {
          status: 413,
          payload: { ok: false, error: "File vượt giới hạn dung lượng" },
          maxDrainBytes: EARLY_REJECT_PAIRED_UPLOAD_DRAIN_BYTES,
          alreadyReadBytes: rawBytesRead,
          signal: abortController.signal,
        });
      } else if (
        code === "FST_FILES_LIMIT" ||
        code === "FST_PARTS_LIMIT" ||
        code === "FST_FIELDS_LIMIT"
      ) {
        req.raw.unpipe();
        clearIdleTimer();
        logStructuredError(
          req.log,
          {
            event: "upload.too_many_files",
            code,
            statusCode: 400,
            method: req.method,
            path: req.url,
            reqId: req.id,
          },
          "warn",
        );
        await sendEarlyReject(req, reply, {
          status: 400,
          payload: {
            ok: false,
            error:
              code === "FST_FIELDS_LIMIT"
                ? `Gửi quá nhiều trường dữ liệu trong một lần (tối đa ${PAIRED_MAX_MULTIPART_FIELDS})`
                : "Gửi quá nhiều file trong một lần (tối đa 20)",
          },
          maxDrainBytes: Math.max(0, EARLY_REJECT_PAIRED_UPLOAD_DRAIN_BYTES - rawBytesRead),
          alreadyReadBytes: rawBytesRead,
          ...(rawBytesRead > EARLY_REJECT_PAIRED_UPLOAD_DRAIN_BYTES
            ? { alreadyExceededCap: true }
            : {}),
          signal: abortController.signal,
        });
      } else {
        logStructuredError(
          req.log,
          {
            event: "upload.failed",
            code: code || "UPLOAD_ERROR",
            statusCode: 500,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: err instanceof Error ? err.message : String(err),
          },
          "error",
        );
        void reply.code(500).send({ ok: false, error: "Không lưu được file lên máy tính" });
      }
      return null;
    } finally {
      abortRace.cleanup();
      detachRawMonitor();
      clearIdleTimer();
      req.raw.off("end", onRawEnd);
      req.raw.off("aborted", markAborted);
      req.raw.off("close", onRawClose);
      activeUploadTasks.delete(taskId);
      resolveDone();
    }
    if (saved.length === 0) {
      void reply.code(400).send({ ok: false, error: "Không có file nào được gửi" });
      return null;
    }
    return { files: saved };
  }

  /**
   * Biên nhận "đã lưu trên PC" (r3): chỉ tạo từ danh sách file ĐÃ ghi xong + đã vào Hộp thư
   * (ingestCommittedFile đã chạy xong trước khi tới đây). Trường bổ sung tùy chọn,
   * client cũ bỏ qua nên không phá tương thích.
   */
  function savedReceipt(files: TransferItem[]): SavedReceipt {
    const first = files[0];
    if (!first) return { saved: false, state: "no-file" };
    return {
      saved: true,
      savedAt: new Date().toISOString(),
      relativePath: first.relativePath ?? first.name,
      ...(first.inboxId ? { inboxId: first.inboxId } : {}),
      size: first.size,
      ...(first.sha256 ? { sha256: first.sha256 } : {}),
      ...(first.checksumStatus ? { checksumStatus: first.checksumStatus } : {}),
    };
  }

  app.post("/api/upload", async (req, reply) => {
    const device = await requireAuthDraining(req, reply);
    if (!device) return;
    const outcome = await handleUpload(req, reply, device, "upload");
    if (!outcome) return;
    return { ok: true, data: { files: outcome.files, receipt: savedReceipt(outcome.files) } };
  });

  async function collectFilesRecursive(
    rootDir: string,
    currentDir: string,
    depth: number,
    out: TransferItem[],
  ): Promise<void> {
    // Sâu tối đa 8 cấp để file trong thư mục gửi lên (r4, tối đa 8 đoạn đường dẫn) vẫn hiện trong danh sách.
    if (depth > 8) return;
    const names = await fsp.readdir(currentDir).catch(() => [] as string[]);
    for (const name of names) {
      const fullPath = path.join(currentDir, name);
      if (activeUploads.has(fullPath)) continue;
      // lstat: không liệt kê symlink (có thể trỏ ra ngoài thư mục nhận).
      const stat = await fsp.lstat(fullPath).catch(() => null);
      if (!stat || stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        await collectFilesRecursive(rootDir, fullPath, depth + 1, out);
      } else if (stat.isFile()) {
        const relPath = toPosixRelativePath(rootDir, fullPath);
        const meta = inbox.findByRelativePath(relPath);
        const cls = classifyFile(name, meta?.mime, settings.inboxAutoClassify);
        out.push({
          name,
          size: stat.size,
          mtime: stat.mtime.toISOString(),
          relativePath: relPath,
          ...(meta ? { inboxId: meta.id } : {}),
          category: meta?.category ?? cls.category,
          categoryLabel: meta?.categoryLabel ?? cls.categoryLabel,
          ...(meta?.sha256 ? { sha256: meta.sha256 } : {}),
          ...(meta?.expectedSha256 ? { expectedSha256: meta.expectedSha256 } : {}),
          ...(meta?.checksumStatus ? { checksumStatus: meta.checksumStatus } : {}),
          ...(meta?.targetDeviceId ? { targetDeviceId: meta.targetDeviceId } : {}),
          ...(meta?.targetDeviceName ? { targetDeviceName: meta.targetDeviceName } : {}),
          ...(meta?.isDuplicate ? { isDuplicate: true, duplicateOf: meta.duplicateOf } : {}),
          ...(meta?.dangerous || cls.dangerous
            ? { dangerous: true, warning: meta?.warning ?? cls.warning }
            : {}),
          ...(meta?.convertedFrom ? { convertedFrom: meta.convertedFrom } : {}),
          ...(meta?.heicStatus ? { heicStatus: meta.heicStatus } : {}),
          ...(meta?.conversionError ? { conversionError: meta.conversionError } : {}),
        });
      }
    }
  }

  app.get("/api/files", async (req, reply) => {
    if (!requireAuth(req, reply)) return reply;
    const items: TransferItem[] = [];
    await collectFilesRecursive(downloadDir, downloadDir, 0, items);
    items.sort((a, b) => b.mtime.localeCompare(a.mtime));
    return { ok: true, data: items };
  });

  function sendDownloadStream(
    reply: FastifyReply,
    filePath: string,
    bounds?: { start: number; end: number },
  ): FastifyReply {
    const stream = fs.createReadStream(filePath, {
      highWaterMark: 256 * 1024,
      ...(bounds ?? {}),
    });
    const onClose = (): void => {
      if (!reply.raw.writableEnded && !stream.destroyed) {
        stream.destroy();
      }
    };
    reply.raw.once("close", onClose);
    stream.once("close", () => reply.raw.off("close", onClose));
    return reply.send(stream);
  }

  async function serveValidatedFile(
    req: FastifyRequest,
    reply: FastifyReply,
    filePath: string,
    downloadName: string,
  ): Promise<FastifyReply> {
    if (activeUploads.has(filePath)) {
      return reply.code(404).send({ ok: false, error: "Không thấy file" });
    }
    const stat = await fsp.lstat(filePath).catch(() => null);
    if (!stat?.isFile()) return reply.code(404).send({ ok: false, error: "Không thấy file" });
    const [realDir, realFile] = await Promise.all([
      fsp.realpath(downloadDir).catch(() => downloadDir),
      fsp.realpath(filePath).catch(() => filePath),
    ]);
    if (!isPathInside(realDir, realFile)) {
      return reply.code(404).send({ ok: false, error: "Không thấy file" });
    }
    const etag = `"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
    const lastModified = stat.mtime.toUTCString();
    const range = req.headers.range;
    const ifRangeRaw = req.headers["if-range"];
    const ifRange = typeof ifRangeRaw === "string" ? ifRangeRaw.trim() : "";
    // RFC 9110 §13.1.5: chỉ nối tiếp 206 khi If-Range khớp mạnh với ETag hoặc Last-Modified hiện tại.
    const rangeAllowed = !ifRange || ifRange === etag || ifRange === lastModified;

    const inlineRequested = isInlineQueryRequested(req.query);
    const safeInlineMime = getSafeInlineMime(downloadName);
    const serveInline = inlineRequested && safeInlineMime !== null;
    const disposition = serveInline ? "inline" : "attachment";
    const extLower = path.extname(downloadName).toLowerCase();
    const isWebExecutable =
      extLower === ".svg" ||
      extLower === ".svgz" ||
      extLower === ".html" ||
      extLower === ".htm" ||
      extLower === ".xhtml" ||
      extLower === ".xml" ||
      extLower === ".js" ||
      extLower === ".mjs" ||
      extLower === ".hta";
    const responseContentType = serveInline
      ? safeInlineMime
      : inlineRequested || isWebExecutable
        ? "application/octet-stream"
        : safeInlineMime;

    const applyMediaHeaders = (): void => {
      if (responseContentType) {
        void reply.header("Content-Type", responseContentType);
      }
      void reply.header(
        "Content-Disposition",
        `${disposition}; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      );
      void reply.header("X-Content-Type-Options", "nosniff");
      if (serveInline) {
        void reply.header("X-Frame-Options", "SAMEORIGIN");
        void reply.header("Content-Security-Policy", "frame-ancestors 'self'");
      }
    };

    void reply.header("Accept-Ranges", "bytes");
    void reply.header("ETag", etag);
    void reply.header("Last-Modified", lastModified);
    void reply.header("Cache-Control", "private, no-cache");
    const relForMeta = (() => {
      try {
        return toPosixRelativePath(downloadDir, filePath);
      } catch {
        return null;
      }
    })();
    const fileMeta = relForMeta ? inbox.findByRelativePath(relForMeta) : null;
    if (fileMeta?.sha256) {
      void reply.header("X-AirBridge-SHA256", fileMeta.sha256);
    }
    if (fileMeta?.checksumStatus) {
      void reply.header("X-AirBridge-Checksum-Status", fileMeta.checksumStatus);
    }

    if (range && rangeAllowed) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      // Range sai định dạng/nhiều đoạn: bỏ qua, trả toàn bộ file (RFC 9110).
      if (match && (match[1] || match[2])) {
        const rawStart = match[1] ? Number(match[1]) : null;
        const rawEnd = match[2] ? Number(match[2]) : null;
        if (
          (rawStart !== null && !Number.isSafeInteger(rawStart)) ||
          (rawEnd !== null && !Number.isSafeInteger(rawEnd))
        ) {
          void reply.header("Content-Range", `bytes */${stat.size}`);
          return reply.code(416).send({ ok: false, error: "Range ngoài file" });
        }
        const start = rawStart !== null ? rawStart : Math.max(0, stat.size - (rawEnd ?? 0));
        const end =
          rawStart !== null && rawEnd !== null ? Math.min(rawEnd, stat.size - 1) : stat.size - 1;
        if (start > end || start >= stat.size || (rawStart === null && rawEnd === 0)) {
          void reply.header("Content-Range", `bytes */${stat.size}`);
          return reply.code(416).send({ ok: false, error: "Range ngoài file" });
        }
        applyMediaHeaders();
        void reply.code(206);
        void reply.header("Content-Range", `bytes ${start}-${end}/${stat.size}`);
        void reply.header("Content-Length", String(end - start + 1));
        if (req.method === "HEAD") return reply.send(null);
        return sendDownloadStream(reply, filePath, { start, end });
      }
    }
    applyMediaHeaders();
    void reply.header("Content-Length", String(stat.size));
    if (req.method === "HEAD") return reply.send(null);
    return sendDownloadStream(reply, filePath);
  }

  app.route<{ Params: { filename: string } }>({
    method: ["GET", "HEAD"],
    url: "/api/files/:filename",
    handler: async (req, reply) => {
      if (!requireAuth(req, reply)) return reply;
      const rawFilename = req.params.filename;
      const safe = path.basename(rawFilename);
      if (
        !rawFilename ||
        rawFilename !== safe ||
        safe === "." ||
        safe === ".." ||
        rawFilename.includes("/") ||
        rawFilename.includes("\\") ||
        rawFilename.includes("\0")
      ) {
        return reply.code(400).send({ ok: false, error: "Tên file không hợp lệ" });
      }
      const filePath = path.join(downloadDir, safe);
      if (!isPathInside(downloadDir, filePath)) {
        return reply.code(400).send({ ok: false, error: "Tên file không hợp lệ" });
      }
      return serveValidatedFile(req, reply, filePath, safe);
    },
  });

  async function recordTextOrLinkToInbox(
    rawText: string,
    from: string,
    source: InboxItemSource,
    options: { allowAutoOpen: boolean; exceptDeviceId?: string },
  ): Promise<InboxItem> {
    const clipped = rawText.slice(0, MAX_INBOX_TEXT_CHARS);
    const trimmed = clipped.trim();
    const parsedUrl = parseHttpUrl(trimmed);
    const blockedScheme = !parsedUrl && hasBlockedUrlScheme(trimmed);

    const firstLine = trimmed.split(/\r?\n/)[0] ?? trimmed;
    const title = firstLine.length > 120 ? `${firstLine.slice(0, 120)}…` : firstLine || "Văn bản";

    let autoOpened = false;
    if (parsedUrl && options.allowAutoOpen && settings.inboxAutoOpenLinks) {
      const urlStr = parsedUrl.toString();
      const opened = await adapter.openUrl(urlStr);
      if (opened.ok) {
        autoOpened = true;
      } else {
        broadcastToDesktop({ type: "open-link", url: urlStr, from });
        autoOpened = true;
      }
    }

    const item: InboxItem = {
      id: crypto.randomUUID(),
      kind: parsedUrl ? "link" : "text",
      title: parsedUrl ? parsedUrl.toString() : title,
      at: new Date().toISOString(),
      from,
      source,
      text: clipped,
      ...(parsedUrl ? { url: parsedUrl.toString(), linkSafety: "safe" as const } : {}),
      ...(blockedScheme
        ? { linkSafety: "blocked" as const, warning: BLOCKED_LINK_WARNING }
        : {}),
      ...(autoOpened ? { autoOpened: true } : {}),
    };
    inbox.add(item);
    await saveInbox();
    broadcast({ type: "inbox", item }, options.exceptDeviceId);
    return item;
  }

  async function pushClipboard(
    text: string,
    from: string,
    source: ClipboardSource,
    exceptDeviceId?: string,
    opts?: { recordInbox?: boolean },
  ): Promise<{ item: ReturnType<ClipboardHistory["latest"]>; deduped: boolean; system: boolean }> {
    const { item, deduped } = clipboard.push(text, from, source);
    let system = false;
    if (!deduped) {
      await saveClipboard();
      broadcast({ type: "clipboard", item }, exceptDeviceId);
      // Ghi vào clipboard hệ thống của PC (Windows). Nền tảng khác: unsupported, lịch sử vẫn lưu.
      const written = await adapter.writeClipboard(item.text);
      system = written.ok;
      if (written.ok) clipboard.markWrittenToSystem(item.text);
      if (source !== "system" && opts?.recordInbox !== false) {
        await recordTextOrLinkToInbox(item.text, from, source === "shortcut" ? "shortcut" : "clipboard", {
          allowAutoOpen: source !== "desktop",
          ...(exceptDeviceId ? { exceptDeviceId } : {}),
        });
      }
    }
    return { item, deduped, system };
  }

  app.post<{ Body: { text?: string; origin?: string } }>("/api/clipboard", async (req, reply) => {
    const device = authDevice(req);
    // Token sai/đã thu hồi bị từ chối kể cả từ localhost (không hạ xuống desktop).
    if (!device && (!isLocalhost(req) || req.headers.authorization)) {
      logStructuredError(
        req.log,
        {
          event: "auth.rejected",
          code: "UNAUTHORIZED",
          statusCode: 401,
          method: req.method,
          path: req.url,
          reqId: req.id,
        },
        "warn",
      );
      return reply
        .code(401)
        .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
    }
    const text = req.body?.text;
    if (typeof text !== "string" || text.length === 0) {
      return reply.code(400).send({ ok: false, error: "Thiếu nội dung văn bản" });
    }
    // Round F auto-sync: trần riêng, không tạo mục Hộp thư / không tự mở link
    // cho mỗi lần sao chép — chỉ đồng bộ clipboard hai máy.
    const autoSync = req.body?.origin === "auto-sync";
    if (autoSync && text.length > 20_000) {
      return reply
        .code(413)
        .send({ ok: false, error: "Tự đồng bộ clipboard tối đa 20.000 ký tự mỗi lần" });
    }
    const result = await pushClipboard(
      text,
      device?.name ?? "Máy tính",
      device ? "device" : "desktop",
      device ? device.id : "__desktop__",
      autoSync ? { recordInbox: false } : undefined,
    );
    return { ok: true, data: { ...result.item, deduped: result.deduped, systemClipboard: result.system } };
  });

  app.get<{ Querystring: { q?: string } }>("/api/clipboard", async (req, reply) => {
    if (!authDevice(req) && (!isLocalhost(req) || req.headers.authorization)) {
      logStructuredError(
        req.log,
        {
          event: "auth.rejected",
          code: "UNAUTHORIZED",
          statusCode: 401,
          method: req.method,
          path: req.url,
          reqId: req.id,
        },
        "warn",
      );
      return reply
        .code(401)
        .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
    }
    const q = typeof req.query?.q === "string" ? req.query.q : "";
    const items = q.trim() ? clipboard.search(q) : clipboard.list();
    return {
      ok: true,
      data: { items, text: clipboard.latest()?.text ?? "" },
    };
  });

  // Kéo clipboard hệ thống của PC vào lịch sử (PC -> iPhone theo yêu cầu).
  app.post("/api/clipboard/pull", async (req, reply) => {
    if (!authDevice(req) && (!isLocalhost(req) || req.headers.authorization)) {
      logStructuredError(
        req.log,
        {
          event: "auth.rejected",
          code: "UNAUTHORIZED",
          statusCode: 401,
          method: req.method,
          path: req.url,
          reqId: req.id,
        },
        "warn",
      );
      return reply
        .code(401)
        .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
    }
    const read = await adapter.readClipboard();
    if (!read.ok) {
      if (!read.unsupported) {
        logStructuredError(
          req.log,
          {
            event: "adapter.failed",
            code: "CLIPBOARD_READ_ERROR",
            statusCode: 500,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: read.error,
          },
          "error",
        );
      }
      return reply
        .code(read.unsupported ? 501 : 500)
        .send({ ok: false, error: read.error ?? "Không đọc được clipboard hệ thống", unsupported: Boolean(read.unsupported) });
    }
    const ingested = read.text ? clipboard.ingestSystem(read.text) : null;
    if (ingested) {
      await saveClipboard();
      broadcast({ type: "clipboard", item: ingested.item });
    }
    return {
      ok: true,
      data: { text: clipboard.latest()?.text ?? "", changed: Boolean(ingested) },
    };
  });

  async function openLink(
    rawUrl: unknown,
    from: string,
    reply: FastifyReply,
  ): Promise<{ url: string; openedVia: "system" | "desktop" } | null> {
    const parsed = parseHttpUrl(rawUrl);
    if (!parsed) {
      void reply.code(400).send({ ok: false, error: "Chỉ mở link http/https hợp lệ" });
      return null;
    }
    const url = parsed.toString();
    const opened = await adapter.openUrl(url);
    if (opened.ok) return { url, openedVia: "system" };
    // Adapter không mở được (vd Linux/CI không có xdg-open): chỉ phát cho trang
    // desktop trên PC mở, không phát cho các thiết bị khác.
    broadcastToDesktop({ type: "open-link", url, from });
    return { url, openedVia: "desktop" };
  }

  app.post<{ Body: { url?: string } }>("/api/open-link", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const result = await openLink(req.body?.url, device.name, reply);
    if (!result) return reply;
    const inboxItem: InboxItem = {
      id: crypto.randomUUID(),
      kind: "link",
      title: result.url,
      at: new Date().toISOString(),
      from: device.name,
      source: "open-link",
      text: result.url,
      url: result.url,
      linkSafety: "safe",
      autoOpened: true,
    };
    inbox.add(inboxItem);
    await saveInbox();
    // Chỉ gửi sang desktop (không dội ngược về thiết bị gọi hay thiết bị khác).
    broadcastToDesktop({ type: "inbox", item: inboxItem });
    return {
      ok: true,
      data: {
        url: result.url,
        openedVia: result.openedVia,
        inboxId: inboxItem.id,
        note:
          result.openedVia === "system"
            ? "Đã mở trên máy tính"
            : "Đã gửi tới trang desktop để mở",
      },
    };
  });

  // ---- Hộp thư PC thông minh (Smart PC Inbox) ----
  // Tìm không dấu đa từ (q) + lọc loại (filter) + đuôi file (ext) + khoảng
  // ngày cục bộ bao gồm hai đầu (from/to=YYYY-MM-DD). Tham số ngày/đuôi sai
  // dạng trả 400 rõ ràng thay vì âm thầm bỏ lọc (vòng r8).
  app.get<{
    Querystring: { filter?: string; q?: string; from?: string; to?: string; ext?: string };
  }>("/api/inbox", async (req, reply) => {
    const caller = requireAuthOrLocalhost(req, reply);
    if (!caller) return reply;
    const rawFrom = typeof req.query?.from === "string" ? req.query.from.trim() : "";
    const rawTo = typeof req.query?.to === "string" ? req.query.to.trim() : "";
    const rawExt = typeof req.query?.ext === "string" ? req.query.ext.trim() : "";
    const from = rawFrom ? parseInboxDateFilter(rawFrom) : null;
    const to = rawTo ? parseInboxDateFilter(rawTo) : null;
    const ext = rawExt ? parseInboxExtFilter(rawExt) : null;
    if ((rawFrom && !from) || (rawTo && !to)) {
      return reply
        .code(400)
        .send({ ok: false, error: "Ngày lọc phải dạng YYYY-MM-DD và là ngày thật" });
    }
    if (from && to && from > to) {
      return reply.code(400).send({ ok: false, error: "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc" });
    }
    if (rawExt && !ext) {
      return reply.code(400).send({ ok: false, error: "Đuôi file lọc không hợp lệ (vd pdf hoặc .pdf)" });
    }
    const queried = inbox.query({
      ...(typeof req.query?.filter === "string" ? { filter: req.query.filter } : {}),
      ...(typeof req.query?.q === "string" ? { q: req.query.q } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(ext ? { ext } : {}),
    });
    // v1.5 riêng tư đích danh: thiết bị chỉ thấy mục gửi cho mình hoặc mục chung
    // (không targetDeviceId); mục gửi đích danh máy khác bị ẩn. Desktop thấy tất cả.
    const items = caller.device
      ? queried.filter((it) => !it.targetDeviceId || it.targetDeviceId === caller.device!.id)
      : queried;
    return {
      ok: true,
      data: {
        items,
        total: inbox.list().length,
        capabilities: getPlatformCapabilities(adapter),
        settings,
      },
    };
  });

  app.post<{ Body: { text?: string; url?: string } }>("/api/inbox/text", async (req, reply) => {
    const caller = requireAuthOrLocalhost(req, reply);
    if (!caller) return reply;
    const from = caller.device?.name ?? "Máy tính";
    const exceptDeviceId = caller.device ? caller.device.id : "__desktop__";
    const body = req.body ?? {};

    if ("url" in body && body.url !== undefined) {
      const parsed = parseHttpUrl(body.url);
      if (!parsed) {
        return reply.code(400).send({ ok: false, error: "Chỉ chấp nhận link http/https hợp lệ" });
      }
      const item = await recordTextOrLinkToInbox(parsed.toString(), from, "inbox", {
        allowAutoOpen: Boolean(caller.device),
        exceptDeviceId,
      });
      return { ok: true, data: item };
    }

    if (typeof body.text !== "string" || body.text.trim().length === 0) {
      return reply.code(400).send({ ok: false, error: "Thiếu nội dung văn bản hoặc liên kết" });
    }
    if (body.text.length > MAX_INBOX_TEXT_CHARS) {
      return reply
        .code(400)
        .send({ ok: false, error: `Văn bản vượt quá giới hạn ${MAX_INBOX_TEXT_CHARS} ký tự` });
    }
    const item = await recordTextOrLinkToInbox(body.text, from, "inbox", {
      allowAutoOpen: Boolean(caller.device),
      exceptDeviceId,
    });
    return { ok: true, data: item };
  });

  app.post<{ Params: { id: string } }>("/api/inbox/:id/save-text", async (req, reply) => {
    const caller = requireAuthOrLocalhost(req, reply);
    if (!caller) return reply;
    const item = inbox.get(req.params.id);
    if (!item) return reply.code(404).send({ ok: false, error: "Không thấy mục trong hộp thư" });
    if ((item.kind !== "text" && item.kind !== "link") || typeof item.text !== "string") {
      return reply.code(400).send({ ok: false, error: "Chỉ lưu được mục văn bản hoặc liên kết thành file .txt" });
    }

    const textDir = await ensureSafeSubdir(downloadDir, [TEXT_SAVE_FOLDER]);
    const now = new Date();
    const stamp = [
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
      "-",
      String(now.getHours()).padStart(2, "0"),
      String(now.getMinutes()).padStart(2, "0"),
      String(now.getSeconds()).padStart(2, "0"),
    ].join("");
    const { filePath, handle } = await reserveUniquePath(textDir, `van-ban-${stamp}.txt`);
    try {
      await handle.writeFile(item.text, "utf8");
      await handle.sync();
    } finally {
      await handle.close().catch(() => undefined);
    }

    const stat = await fsp.stat(filePath);
    const relPath = toPosixRelativePath(downloadDir, filePath);
    const sha256 = crypto.createHash("sha256").update(item.text, "utf8").digest("hex");
    const updated = inbox.update(item.id, { savedFilePath: relPath }) ?? item;
    await saveInbox();
    const exceptDeviceId = caller.device ? caller.device.id : "__desktop__";
    broadcast({ type: "inbox", item: updated }, exceptDeviceId);

    return {
      ok: true,
      data: {
        item: updated,
        file: {
          name: path.basename(filePath),
          relativePath: relPath,
          size: stat.size,
          mtime: stat.mtime.toISOString(),
          sha256,
        },
      },
    };
  });

  app.post<{ Params: { id: string } }>("/api/inbox/:id/open", async (req, reply) => {
    const caller = requireAuthOrLocalhost(req, reply);
    if (!caller) return reply;
    const item = inbox.get(req.params.id);
    if (!item) return reply.code(404).send({ ok: false, error: "Không thấy mục trong hộp thư" });

    if (item.kind === "link" || item.linkSafety === "blocked") {
      if (item.linkSafety === "blocked" || !item.url || !parseHttpUrl(item.url)) {
        return reply.code(400).send({ ok: false, error: "Chỉ mở được liên kết http/https hợp lệ" });
      }
      const result = await openLink(item.url, caller.device?.name ?? "Máy tính", reply);
      if (!result) return reply;
      return { ok: true, data: { opened: "link", url: result.url, openedVia: result.openedVia } };
    }

    const relPath = item.kind === "file" ? item.relativePath : item.savedFilePath;
    if (!relPath) {
      return reply.code(400).send({ ok: false, error: "Mục này chưa có file trên PC để mở" });
    }
    if (item.dangerous || isDangerousFilename(item.title) || isDangerousFilename(relPath)) {
      return reply.code(403).send({
        ok: false,
        error: "Không mở trực tiếp file thực thi/script vì an toàn. Hãy mở thư mục để tự kiểm tra.",
      });
    }
    const resolved = await resolveSafeRelativeFile(downloadDir, relPath);
    if (!resolved) {
      return reply.code(404).send({ ok: false, error: "Không thấy file hợp lệ trong thư mục AirBridge" });
    }
    const opened = await adapter.openFile(resolved.filePath);
    if (!opened.ok) {
      if (!opened.unsupported) {
        logStructuredError(
          req.log,
          {
            event: "adapter.failed",
            code: "OPEN_FILE_ERROR",
            statusCode: 500,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: opened.error,
          },
          "error",
        );
      }
      return reply.code(opened.unsupported ? 501 : 500).send({
        ok: false,
        error: opened.error ?? "Không mở được file trên PC",
        unsupported: Boolean(opened.unsupported),
      });
    }
    return { ok: true, data: { opened: "file", relativePath: relPath } };
  });

  app.post<{ Params: { id: string } }>("/api/inbox/:id/open-folder", async (req, reply) => {
    if (!requireAuthOrLocalhost(req, reply)) return reply;
    const item = inbox.get(req.params.id);
    if (!item) return reply.code(404).send({ ok: false, error: "Không thấy mục trong hộp thư" });
    const relPath = item.kind === "file" ? item.relativePath : item.savedFilePath;
    if (!relPath) {
      return reply.code(400).send({ ok: false, error: "Mục này chưa có file trên PC để mở thư mục" });
    }
    const resolved = await resolveSafeRelativeFile(downloadDir, relPath);
    if (!resolved) {
      return reply.code(404).send({ ok: false, error: "Không thấy file hợp lệ trong thư mục AirBridge" });
    }
    const opened = await adapter.openFolder(resolved.dirPath);
    if (!opened.ok) {
      if (!opened.unsupported) {
        logStructuredError(
          req.log,
          {
            event: "adapter.failed",
            code: "OPEN_FOLDER_ERROR",
            statusCode: 500,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: opened.error,
          },
          "error",
        );
      }
      return reply.code(opened.unsupported ? 501 : 500).send({
        ok: false,
        error: opened.error ?? "Không mở được thư mục trên PC",
        unsupported: Boolean(opened.unsupported),
      });
    }
    return { ok: true, data: { dir: resolved.dirPath, relativePath: relPath } };
  });

  app.route<{ Params: { id: string } }>({
    method: ["GET", "HEAD"],
    url: "/api/inbox/:id/download",
    handler: async (req, reply) => {
      const caller = requireAuthOrLocalhost(req, reply);
      if (!caller) return reply;
      const item = inbox.get(req.params.id);
      if (!item || !canAccessInboxItem(caller, item))
        return reply.code(404).send({ ok: false, error: "Không thấy mục trong hộp thư" });
      const relPath = item.kind === "file" ? item.relativePath : item.savedFilePath;
      if (!relPath) {
        return reply.code(404).send({ ok: false, error: "Mục này không có file để tải" });
      }
      const resolved = await resolveSafeRelativeFile(downloadDir, relPath);
      if (!resolved) {
        return reply.code(404).send({ ok: false, error: "Không thấy file" });
      }
      return serveValidatedFile(req, reply, resolved.filePath, resolved.baseName);
    },
  });

  // ---- Link tải cho khách hết hạn (Round H3): chỉ chủ PC (localhost) tạo/
  // thu hồi; khách cầm link tải đúng 1 file, không ghép đôi, không quyền khác.
  app.post<{ Body: { inboxId?: unknown; ttlMinutes?: unknown; maxDownloads?: unknown } }>(
    "/api/download-links",
    async (req, reply) => {
      if (!isLocalhost(req) || req.headers.authorization) {
        return reply
          .code(403)
          .send({ ok: false, error: "Chỉ chủ máy tính mới tạo được link tải cho khách" });
      }
      const inboxId = typeof req.body?.inboxId === "string" ? req.body.inboxId : "";
      const item = inbox.get(inboxId);
      if (!item) return reply.code(404).send({ ok: false, error: "Không thấy mục trong hộp thư" });
      const relPath = item.kind === "file" ? item.relativePath : item.savedFilePath;
      if (!relPath) {
        return reply.code(400).send({ ok: false, error: "Mục này không có file để tạo link tải" });
      }
      const resolved = await resolveSafeRelativeFile(downloadDir, relPath);
      if (!resolved) return reply.code(404).send({ ok: false, error: "Không thấy file" });
      const { link, token } = downloadLinks.create({
        inboxId: item.id,
        fileName: resolved.baseName,
        ttlMinutes: req.body?.ttlMinutes,
        maxDownloads: req.body?.maxDownloads,
      });
      await saveDownloadLinks();
      const lan = `http://${lanIp()}:${port}`;
      return {
        ok: true,
        data: {
          id: link.id,
          inboxId: link.inboxId,
          fileName: link.fileName,
          expiresAt: link.expiresAt,
          maxDownloads: link.maxDownloads,
          downloadsLeft: link.maxDownloads,
          url: `${lan}/d/${token}`,
          path: `/d/${token}`,
        },
      };
    },
  );

  app.get("/api/download-links", async (req, reply) => {
    if (!isLocalhost(req) || req.headers.authorization) {
      return reply
        .code(403)
        .send({ ok: false, error: "Chỉ chủ máy tính mới xem được link tải cho khách" });
    }
    return { ok: true, data: { links: downloadLinks.listPublic() } };
  });

  app.delete<{ Params: { id: string } }>("/api/download-links/:id", async (req, reply) => {
    if (!isLocalhost(req) || req.headers.authorization) {
      return reply
        .code(403)
        .send({ ok: false, error: "Chỉ chủ máy tính mới thu hồi được link tải" });
    }
    if (!downloadLinks.revoke(req.params.id)) {
      return reply.code(404).send({ ok: false, error: "Không thấy link tải đang hoạt động" });
    }
    await saveDownloadLinks();
    return { ok: true, data: { revoked: req.params.id } };
  });

  const downloadLinkHits = new Map<string, number[]>();
  app.route<{ Params: { token: string } }>({
    method: ["GET", "HEAD"],
    url: "/d/:token",
    handler: async (req, reply) => {
      const now = Date.now();
      const hits = (downloadLinkHits.get(req.ip) ?? []).filter((t) => now - t < 60_000);
      if (hits.length >= 60) {
        return reply.code(429).send({ ok: false, error: "Quá nhiều yêu cầu, chờ một phút" });
      }
      hits.push(now);
      downloadLinkHits.set(req.ip, hits);
      const link = downloadLinks.resolve(req.params.token);
      if (!link) {
        return reply
          .code(404)
          .send({ ok: false, error: "Link tải không còn hiệu lực (hết hạn, hết lượt hoặc đã thu hồi)" });
      }
      const item = inbox.get(link.inboxId);
      const relPath = item ? (item.kind === "file" ? item.relativePath : item.savedFilePath) : undefined;
      if (!item || !relPath) {
        return reply.code(404).send({ ok: false, error: "File không còn trong hộp thư" });
      }
      const resolved = await resolveSafeRelativeFile(downloadDir, relPath);
      if (!resolved) return reply.code(404).send({ ok: false, error: "Không thấy file" });
      // Đếm lượt cho GET bắt đầu tải (không đếm HEAD và Range nối tiếp từ giữa file).
      const range = req.headers.range;
      const isResumeRange = typeof range === "string" && /^bytes=[1-9]\d*-/.test(range.trim());
      if (req.method === "GET" && !isResumeRange) {
        downloadLinks.consume(link);
        await saveDownloadLinks();
      }
      reply.header("cache-control", "private, no-store");
      reply.header("x-robots-tag", "noindex");
      return serveValidatedFile(req, reply, resolved.filePath, resolved.baseName);
    },
  });

  // Xóa hàng loạt file trong Hộp thư (vòng r8). An toàn nhiều lớp:
  // - Bắt buộc xác nhận tường minh { confirm: true } (thiếu → 400, không xóa gì).
  // - Chỉ nhận id của mục đang có trong hộp thư, KHÔNG nhận đường dẫn từ client:
  //   mục chữ/link, id lạ, file cách ly (không có relativePath) đều bị bỏ qua.
  // - File thật chỉ xóa qua deleteInboxFileSafely: chặn traversal/symlink,
  //   chỉ file thường strictly inside thư mục nhận hiện tại.
  // - Đường dẫn còn được mục khác (không bị chọn) tham chiếu thì giữ file,
  //   chỉ gỡ bản ghi đã chọn. File đã mất trên đĩa → gỡ bản ghi cũ.
  app.post<{ Body: { ids?: unknown; confirm?: unknown } }>(
    "/api/inbox/bulk-delete",
    async (req, reply) => {
      const caller = requireAuthOrLocalhost(req, reply);
      if (!caller) return reply;
      const body = req.body ?? {};
      if (body.confirm !== true) {
        return reply.code(400).send({
          ok: false,
          error: "Cần xác nhận xóa (confirm: true) — chưa xóa mục nào",
        });
      }
      if (!Array.isArray(body.ids) || body.ids.length === 0) {
        return reply.code(400).send({ ok: false, error: "Chưa chọn mục nào để xóa" });
      }
      if (body.ids.length > MAX_INBOX_ITEMS) {
        return reply
          .code(400)
          .send({ ok: false, error: `Tối đa ${MAX_INBOX_ITEMS} mục mỗi lần xóa` });
      }
      const ids: string[] = [];
      for (const raw of body.ids) {
        if (typeof raw !== "string" || !raw || raw.length > 128) {
          return reply.code(400).send({ ok: false, error: "Danh sách mục xóa không hợp lệ" });
        }
        if (!ids.includes(raw)) ids.push(raw);
      }

      const selected = new Set(ids);
      const deleted: string[] = [];
      const skipped: { id: string; reason: string }[] = [];
      const notes: { id: string; reason: string }[] = [];
      for (const id of ids) {
        const item = inbox.get(id);
        if (!item || !canAccessInboxItem(caller, item)) {
          skipped.push({ id, reason: "not-found" });
          continue;
        }
        if (item.kind !== "file" || !item.relativePath || item.quarantined) {
          skipped.push({ id, reason: "not-inbox-file" });
          continue;
        }
        const stillReferenced = inbox
          .list()
          .some(
            (other) =>
              other.id !== id &&
              !selected.has(other.id) &&
              other.kind === "file" &&
              other.relativePath === item.relativePath,
          );
        if (stillReferenced) {
          inbox.remove(id);
          deleted.push(id);
          notes.push({ id, reason: "shared-path-kept-file" });
          continue;
        }
        let status: Awaited<ReturnType<typeof deleteInboxFileSafely>>;
        try {
          status = await deleteInboxFileSafely(downloadDir, item.relativePath);
        } catch (err) {
          logStructuredError(
            req.log,
            {
              event: "inbox.bulk-delete",
              code: "INBOX_DELETE_ERROR",
              statusCode: 500,
              method: req.method,
              path: req.url,
              reqId: req.id,
              reason: err instanceof Error ? err.message : String(err),
            },
            "error",
          );
          skipped.push({ id, reason: "delete-failed" });
          continue;
        }
        if (status === "unsafe") {
          skipped.push({ id, reason: "unsafe-path" });
          continue;
        }
        inbox.remove(id);
        deleted.push(id);
        if (status === "missing") notes.push({ id, reason: "file-already-missing" });
      }

      if (deleted.length > 0) {
        await saveInbox();
        broadcast({ type: "inbox-deleted", ids: deleted });
      }
      return {
        ok: true,
        data: { deleted, skipped, notes, total: inbox.list().length },
      };
    },
  );

  // Tải nhiều file đã chọn trong Hộp thư thành một file ZIP (Round B):
  // - Paired/localhost only (khách QR bị 403 bởi hook bảo mật).
  // - Chỉ nhận id mục trong Hộp thư (tối đa 300, không nhận đường dẫn client).
  // - Dùng lại đúng kiểm tra traversal/symlink/realpath của resolveSafeRelativeFile.
  // - Stream phương thức STORE thuần Node + CRC32, khử trùng tên file trong ZIP.
  app.post<{ Body: { ids?: unknown } }>("/api/inbox/zip", async (req, reply) => {
    const caller = requireAuthOrLocalhost(req, reply);
    if (!caller) return reply;
    const body = req.body ?? {};
    if (!Array.isArray(body.ids) || body.ids.length === 0) {
      return reply.code(400).send({ ok: false, error: "Chưa chọn mục nào để tải ZIP" });
    }
    if (body.ids.length > MAX_INBOX_ITEMS) {
      return reply
        .code(400)
        .send({ ok: false, error: `Tối đa ${MAX_INBOX_ITEMS} mục mỗi lần tải ZIP` });
    }
    const ids: string[] = [];
    for (const raw of body.ids) {
      if (typeof raw !== "string" || !raw || raw.length > 128) {
        return reply.code(400).send({ ok: false, error: "Danh sách mục tải ZIP không hợp lệ" });
      }
      if (!ids.includes(raw)) ids.push(raw);
    }

    const skipped: { id: string; reason: string }[] = [];
    const candidates: { baseName: string; filePath: string; mtime: Date; size: number }[] = [];

    for (const id of ids) {
      const item = inbox.get(id);
      if (!item || !canAccessInboxItem(caller, item)) {
        skipped.push({ id, reason: "not-found" });
        continue;
      }
      if (item.kind !== "file" || !item.relativePath || item.quarantined) {
        skipped.push({ id, reason: "not-inbox-file" });
        continue;
      }
      const resolved = await resolveSafeRelativeFile(downloadDir, item.relativePath);
      if (!resolved) {
        skipped.push({ id, reason: "unsafe-or-missing" });
        continue;
      }
      if (activeUploads.has(resolved.filePath)) {
        skipped.push({ id, reason: "uploading" });
        continue;
      }
      const stat = await fsp.lstat(resolved.filePath).catch(() => null);
      if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
        skipped.push({ id, reason: "unsafe-or-missing" });
        continue;
      }
      if (stat.size > ZIP_MAX_ARCHIVE_BYTES) {
        return reply
          .code(413)
          .send({ ok: false, error: `File ${resolved.baseName} vượt giới hạn 4 GB của định dạng ZIP` });
      }
      candidates.push({
        baseName: resolved.baseName,
        filePath: resolved.filePath,
        mtime: stat.mtime,
        size: stat.size,
      });
    }

    if (candidates.length === 0) {
      return reply.code(404).send({
        ok: false,
        error: "Không có file hợp lệ nào trong các mục đã chọn để tạo file ZIP",
        skipped,
      });
    }

    const uniqueNames = dedupeZipEntryNames(candidates.map((c) => c.baseName));
    const entries: ZipStreamEntry[] = candidates.map((c, idx) => ({
      name: uniqueNames[idx]!,
      filePath: c.filePath,
      mtime: c.mtime,
      size: c.size,
    }));

    const estimatedBytes = estimateStoreZipBytes(entries);
    if (estimatedBytes > ZIP_MAX_ARCHIVE_BYTES) {
      return reply.code(413).send({
        ok: false,
        error: "Tổng dung lượng các file vượt giới hạn 4 GB của file ZIP — hãy bỏ bớt file rồi thử lại",
      });
    }

    const now = new Date();
    const stamp = [
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
      "-",
      String(now.getHours()).padStart(2, "0"),
      String(now.getMinutes()).padStart(2, "0"),
    ].join("");
    const zipFilename = `airbridge-files-${stamp}.zip`;

    void reply.header("Content-Type", "application/zip");
    void reply.header(
      "Content-Disposition",
      `attachment; filename="${zipFilename}"; filename*=UTF-8''${encodeURIComponent(zipFilename)}`,
    );
    void reply.header("X-Content-Type-Options", "nosniff");
    void reply.header("Cache-Control", "private, no-cache");
    void reply.header("X-AirBridge-Zip-Included", String(entries.length));
    void reply.header("X-AirBridge-Zip-Skipped", String(skipped.length));

    const zipStream = createStoreZipStream(entries);
    const onClose = (): void => {
      if (!reply.raw.writableEnded && !zipStream.destroyed) {
        zipStream.destroy();
      }
    };
    reply.raw.once("close", onClose);
    zipStream.once("close", () => reply.raw.off("close", onClose));
    return reply.send(zipStream);
  });

  // Instant Camera-to-PC: chụp trên iPhone gửi thẳng lên PC.
  app.post("/api/camera", async (req, reply) => {
    const device = await requireAuthDraining(req, reply);
    if (!device) return;
    const outcome = await handleUpload(req, reply, device, "camera");
    if (!outcome) return;
    return { ok: true, data: { files: outcome.files, receipt: savedReceipt(outcome.files) } };
  });

  // ---- Cài đặt: xem cần auth/localhost, sửa chỉ localhost (chủ máy) ----
  app.get("/api/settings", async (req, reply) => {
    if (!authDevice(req) && !isLocalhost(req)) {
      return reply
        .code(401)
        .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
    }
    const mdnsStatus = getMdnsStatus();
    return {
      ok: true,
      data: {
        settings,
        effectiveDownloadDir: downloadDir,
        capabilities: getPlatformCapabilities(adapter),
        version: AIRBRIDGE_VERSION,
        platform: adapter.platform,
        serverName: os.hostname(),
        devices: devices.length,
        lanUrl: `http://${lanIp()}:${port}`,
        ...(mdnsStatus.active ? { localUrl: mdnsStatus.localUrl } : {}),
        mdns: mdnsStatus,
      },
    };
  });

  // Áp cài đặt mới + lưu + đồng bộ mDNS/relay + phát WS (dùng chung PUT/nhập file).
  // Trả null khi không tạo được thư mục nhận (chưa đổi gì).
  const persistSettings = async (next: AirBridgeSettings) => {
    const nextDir = path.resolve(next.downloadDir || options.downloadDir);
    try {
      await fsp.mkdir(nextDir, { recursive: true });
    } catch {
      return null;
    }
    const prevMdnsEnabled = settings.mdnsEnabled;
    const prevRemoteRelayEnabled = settings.remoteRelayEnabled;
    settings = next;
    downloadDir = nextDir;
    await saveSettings();
    if (prevMdnsEnabled !== settings.mdnsEnabled) {
      await syncMdnsState();
    }
    if (prevRemoteRelayEnabled && !settings.remoteRelayEnabled) {
      await remoteRelay.closeActiveSession("disabled_by_owner").catch(() => undefined);
    }
    broadcast({ type: "settings", settings });
    const mdnsStatus = getMdnsStatus();
    return {
      settings,
      effectiveDownloadDir: downloadDir,
      capabilities: getPlatformCapabilities(adapter),
      ...(mdnsStatus.active ? { localUrl: mdnsStatus.localUrl } : {}),
      mdns: mdnsStatus,
    };
  };

  app.put<{ Body: unknown }>("/api/settings", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ sửa cài đặt từ máy chủ" });
    }
    const result = applySettingsPatch(settings, req.body);
    if (!result.ok) return reply.code(400).send({ ok: false, error: result.error });
    const data = await persistSettings(result.settings);
    if (!data) {
      return reply.code(400).send({ ok: false, error: "Không tạo được thư mục nhận đã chọn" });
    }
    return { ok: true, data };
  });

  // Xuất cấu hình sao lưu: CHỈ localhost (file chứa đường dẫn thư mục nhận +
  // địa chỉ relay), và chỉ trường allowlist — không token/secret nào rời máy.
  app.get("/api/settings/export", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ xuất cấu hình từ máy chủ" });
    }
    return { ok: true, data: buildSettingsExport(settings, AIRBRIDGE_VERSION) };
  });

  // Nhập cấu hình sao lưu: CHỈ localhost. Khóa lạ (kể cả token/secret lén
  // chèn) bị từ chối; công tắc nhạy cảm bị ép tắt; thư mục nhận không tạo
  // được trên máy này thì giữ thư mục hiện tại và báo trong skipped.
  app.post<{ Body: unknown }>("/api/settings/import", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ nhập cấu hình từ máy chủ" });
    }
    const parsed = parseSettingsImport(req.body);
    if (!parsed.ok) return reply.code(400).send({ ok: false, error: parsed.error });
    const skipped = [...parsed.skipped];
    let data = await persistSettings(parsed.settings);
    if (!data && parsed.settings.downloadDir !== settings.downloadDir) {
      skipped.push("downloadDir");
      data = await persistSettings({ ...parsed.settings, downloadDir: settings.downloadDir });
    }
    if (!data) {
      return reply.code(400).send({ ok: false, error: "Không tạo được thư mục nhận đã chọn" });
    }
    return { ok: true, data: { ...data, forcedOff: parsed.forcedOff, skipped } };
  });

  app.post("/api/open-folder", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ mở thư mục từ máy chủ" });
    }
    const result = await adapter.openFolder(downloadDir);
    if (!result.ok) {
      if (!result.unsupported) {
        logStructuredError(
          req.log,
          {
            event: "adapter.failed",
            code: "OPEN_FOLDER_ERROR",
            statusCode: 500,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: result.error,
          },
          "error",
        );
      }
      return reply
        .code(result.unsupported ? 501 : 500)
        .send({ ok: false, error: result.error ?? "Không mở được thư mục", unsupported: Boolean(result.unsupported) });
    }
    return { ok: true, data: { dir: downloadDir } };
  });

  // ---- Điều khiển PC từ xa: allowlist cứng + rate limit riêng + audit log tối thiểu ----
  app.post<{ Body: unknown }>("/api/remote", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const parsed = parseRemoteCommand(req.body);
    if (!parsed.ok) {
      return reply.code(400).send({ ok: false, error: parsed.error });
    }
    if (!settings.remoteEnabled) {
      return reply
        .code(403)
        .send({ ok: false, error: "Điều khiển từ xa đang tắt. Bật trong Cài đặt trên PC." });
    }
    const decision = remoteRateLimiter.check(device.id, parsed.command.action);
    if (!decision.allowed) {
      const retrySec = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
      void reply.header("Retry-After", String(retrySec));
      logStructuredError(
        req.log,
        {
          event: "remote.rate_limited",
          code: "REMOTE_RATE_LIMITED",
          statusCode: 429,
          method: req.method,
          path: req.url,
          reqId: req.id,
          reason: `device=${device.id} action=${parsed.command.action} bucket=${decision.bucket}`,
        },
        "warn",
      );
      const errMsg =
        decision.bucket === "pwr"
          ? `Lệnh tắt/khởi động lại PC giới hạn tối đa 1 lần mỗi 60 giây, vui lòng đợi ${retrySec} giây`
          : "Thao tác điều khiển quá nhanh, vui lòng thử lại sau giây lát";
      return reply.code(429).send({ ok: false, error: errMsg });
    }

    const result = await adapter.remote(parsed.command);
    // Lệnh tắt/khởi động lại thất bại do thiếu quyền OS (403) hoặc không hỗ trợ (501)
    // không làm tiêu hao giới hạn 1 lần/60s (vẫn bị chặn spam mức thường nếu gọi dồn dập).
    if (
      !result.ok &&
      decision.bucket === "pwr" &&
      (result.permissionDenied || result.unsupported)
    ) {
      remoteRateLimiter.refund(decision.key, decision.timestamp);
    }
    const at = new Date().toISOString();
    // Audit log tối thiểu: CHỈ ghi thời gian, thiết bị, loại action; tuyệt đối KHÔNG log nội dung chữ gõ/dữ liệu nhạy cảm.
    remoteAudit.record({
      at,
      deviceId: device.id,
      deviceName: device.name,
      action: parsed.command.action,
      ok: result.ok,
      ...(result.simulated ? { simulated: true } : {}),
    });
    req.log.info(
      {
        auditEvent: "remote.action",
        at,
        deviceId: device.id,
        deviceName: device.name,
        action: parsed.command.action,
        ok: result.ok,
        ...(result.simulated ? { simulated: true } : {}),
      },
      "remote.action",
    );

    if (!result.ok) {
      const errStatus = result.unsupported ? 501 : result.permissionDenied ? 403 : 500;
      if (!result.unsupported && !result.permissionDenied) {
        logStructuredError(
          req.log,
          {
            event: "adapter.failed",
            code: "REMOTE_ERROR",
            statusCode: errStatus,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: result.error,
          },
          "error",
        );
      }
      return reply.code(errStatus).send({
        ok: false,
        error: result.error ?? "Điều khiển thất bại",
        ...(result.unsupported ? { unsupported: true } : {}),
        ...(result.permissionDenied ? { permissionDenied: true } : {}),
      });
    }
    return {
      ok: true,
      data: {
        action: parsed.command.action,
        ...(result.simulated ? { simulated: true } : {}),
        ...(result.delaySec !== undefined ? { delaySec: result.delaySec } : {}),
        ...(result.cancellable !== undefined ? { cancellable: result.cancellable } : {}),
        ...(result.note ? { note: result.note } : {}),
      },
    };
  });

  app.get("/api/remote/audit", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ xem nhật ký điều khiển từ máy chủ" });
    }
    return { ok: true, data: { entries: remoteAudit.list() } };
  });

  // ---- API cho iOS Shortcuts: Bearer token, JSON gọn (không bọc data) ----
  app.post("/api/shortcuts/upload", async (req, reply) => {
    const device = await requireAuthDraining(req, reply);
    if (!device) return;
    const outcome = await handleUpload(req, reply, device, "upload");
    if (!outcome) return;
    const first = outcome.files[0];
    return { ok: true, file: first?.name ?? "", size: first?.size ?? 0, files: outcome.files };
  });

  app.get("/api/shortcuts/clipboard", async (req, reply) => {
    if (!requireAuth(req, reply)) return reply;
    // Kéo clipboard hệ thống mới nhất trước khi trả (nếu nền tảng hỗ trợ).
    if (adapter.supportsClipboard) {
      const read = await adapter.readClipboard();
      if (read.ok && read.text) {
        const ingested = clipboard.ingestSystem(read.text);
        if (ingested) {
          await saveClipboard();
          broadcast({ type: "clipboard", item: ingested.item });
        }
      }
    }
    const latest = clipboard.latest();
    return { ok: true, text: latest?.text ?? "", at: latest?.at ?? null, from: latest?.from ?? null };
  });

  app.post<{ Body: { text?: string } }>("/api/shortcuts/clipboard", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const text = req.body?.text;
    if (typeof text !== "string" || text.length === 0) {
      return reply.code(400).send({ ok: false, error: "Thiếu nội dung văn bản (trường text)" });
    }
    const result = await pushClipboard(text, device.name, "shortcut", device.id);
    return { ok: true, text: result.item?.text ?? "", deduped: result.deduped, systemClipboard: result.system };
  });

  app.post<{ Body: { url?: string } }>("/api/shortcuts/open-url", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const result = await openLink(req.body?.url, device.name, reply);
    if (!result) return reply;
    const inboxItem: InboxItem = {
      id: crypto.randomUUID(),
      kind: "link",
      title: result.url,
      at: new Date().toISOString(),
      from: device.name,
      source: "shortcut",
      text: result.url,
      url: result.url,
      linkSafety: "safe",
      autoOpened: true,
    };
    inbox.add(inboxItem);
    await saveInbox();
    broadcastToDesktop({ type: "inbox", item: inboxItem });
    return { ok: true, url: result.url, openedVia: result.openedVia };
  });

  app.post("/api/shortcuts/camera", async (req, reply) => {
    const device = await requireAuthDraining(req, reply);
    if (!device) return;
    const outcome = await handleUpload(req, reply, device, "camera");
    if (!outcome) return;
    const first = outcome.files[0];
    return { ok: true, file: first?.name ?? "", size: first?.size ?? 0, files: outcome.files };
  });

  // ---- Gửi thư mục từ web (r4): tạo batch khai báo trần trước, từng file đi đường nối tiếp ----
  // Chỉ thiết bị đã ghép đôi; token khách QR bị hook onRequest chặn 403 khỏi API này như mọi API chủ PC,
  // khách vẫn gửi file lẻ với giới hạn phiên khách cũ, không giữ được cấu trúc thư mục.
  app.post<{
    Body: { rootName?: string; fileCount?: number; totalBytes?: number };
  }>("/api/folder-uploads", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const body = req.body ?? {};
    const created = folderBatches.create({
      deviceId: device.id,
      rootName: body.rootName,
      fileCount: body.fileCount,
      totalBytes: body.totalBytes,
    });
    if (!created.ok) {
      return reply.code(created.status).send({ ok: false, error: created.error });
    }
    return { ok: true, data: created.data };
  });

  // ---- Upload theo đoạn nối tiếp + xác minh SHA-256 cuối file ----
  app.post<{
    Body: {
      filename?: string;
      relativePath?: string;
      folderBatchId?: string;
      size?: number;
      mime?: string;
      chunkSize?: number;
      expectedSha256?: string;
      kind?: "upload" | "camera" | "paste";
    };
  }>("/api/uploads/init", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const body = req.body ?? {};
    if (typeof body.filename !== "string" || hasPathTraversalChars(body.filename)) {
      return reply.code(400).send({ ok: false, error: "Tên file không hợp lệ" });
    }
    if (
      typeof body.size !== "number" ||
      !Number.isSafeInteger(body.size) ||
      body.size < 0 ||
      body.size > RESUMABLE_MAX_FILE_BYTES
    ) {
      return reply.code(400).send({ ok: false, error: "Kích thước file không hợp lệ (tối đa 4 GB)" });
    }
    // Dán ảnh từ clipboard (r5): ép trần riêng ngay lúc init — chỉ PNG/JPEG/GIF/WebP/BMP,
    // đuôi file khớp MIME, tối đa 25 MiB. Magic bytes kiểm lại lúc complete.
    if (body.kind === "paste") {
      const verdict = validatePasteImageMeta({
        mime: typeof body.mime === "string" ? body.mime : "",
        size: body.size,
        filename: body.filename,
      });
      if (!verdict.ok) {
        const status = verdict.reason === "too-large" ? 413 : 415;
        const error =
          verdict.reason === "too-large"
            ? `Ảnh dán vượt giới hạn ${Math.round(PASTE_IMAGE_MAX_BYTES / (1024 * 1024))} MB mỗi ảnh`
            : verdict.reason === "empty"
              ? "Ảnh dán trống (0 byte)"
              : "Ảnh dán chỉ nhận định dạng PNG/JPEG/GIF/WebP/BMP với đuôi file khớp";
        return reply.code(status).send({ ok: false, error });
      }
    }
    if (body.expectedSha256 !== undefined && body.expectedSha256 !== "" && !isValidSha256Hex(body.expectedSha256)) {
      return reply.code(400).send({ ok: false, error: "Mã SHA-256 kỳ vọng không hợp lệ" });
    }
    // Gửi thư mục: relativePath + folderBatchId phải đi cùng nhau, kiểm chứng từng đoạn đường dẫn
    // và giữ chỗ trong batch (trần số file/tổng dung lượng) trước khi tạo phiên nối tiếp.
    let folderPath: ReturnType<typeof parseFolderRelativePath> = null;
    if (body.relativePath !== undefined || body.folderBatchId !== undefined) {
      if (body.kind === "camera" || body.kind === "paste") {
        return reply.code(400).send({ ok: false, error: "Ảnh chụp/dán không gửi kèm cấu trúc thư mục" });
      }
      folderPath = parseFolderRelativePath(body.relativePath, body.filename);
      if (!folderPath) {
        return reply.code(400).send({
          ok: false,
          error: "Đường dẫn file trong thư mục không hợp lệ hoặc quá sâu (tối đa 8 cấp)",
        });
      }
      const reserved = folderBatches.reserve({
        batchId: body.folderBatchId,
        deviceId: device.id,
        relativePath: folderPath.relativePath,
        size: body.size,
      });
      if (!reserved.ok) {
        return reply.code(reserved.status).send({ ok: false, error: reserved.error });
      }
    }
    const safeName = sanitizeFilename(body.filename);
    const created = await resumableUploads.init({
      deviceId: device.id,
      deviceName: device.name,
      filename: safeName,
      ...(folderPath
        ? { relativePath: folderPath.relativePath, folderBatchId: body.folderBatchId }
        : {}),
      size: body.size,
      ...(typeof body.mime === "string" ? { mime: body.mime.slice(0, 128) } : {}),
      ...(typeof body.chunkSize === "number" ? { chunkSize: body.chunkSize } : {}),
      ...(typeof body.expectedSha256 === "string" && body.expectedSha256
        ? { expectedSha256: body.expectedSha256 }
        : {}),
      kind: body.kind === "camera" || body.kind === "paste" ? body.kind : "upload",
    });
    return { ok: true, data: created };
  });

  app.get<{ Params: { id: string } }>("/api/uploads/:id", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const res = await resumableUploads.getStatus(req.params.id, device.id);
    if (!res.ok) return reply.code(res.status).send({ ok: false, error: res.error });
    return { ok: true, data: res.data };
  });

  app.put<{ Params: { id: string }; Querystring: { offset?: string } }>(
    "/api/uploads/:id/chunk",
    async (req, reply) => {
      // 401 chưa xác thực (không qua rate limit) chỉ xả tối đa EARLY_REJECT_UNAUTH_DRAIN_BYTES (4 MB):
      // phủ chunk mặc định 2 MB để thiết bị bị thu hồi đọc được 401 trên Windows, đồng thời chặn
      // kẻ lạ trên LAN ép server đọc-bỏ vô hạn như Node _dump() mặc định.
      const device = await requireAuthDraining(req, reply, EARLY_REJECT_UNAUTH_DRAIN_BYTES);
      if (!device) return;
      const rawOffset = req.headers["x-chunk-offset"] ?? req.query?.offset;
      const offsetStr = Array.isArray(rawOffset) ? rawOffset[0] : rawOffset;
      const offset = typeof offsetStr === "string" && /^\d+$/.test(offsetStr) ? Number(offsetStr) : NaN;
      if (!Number.isSafeInteger(offset)) {
        await sendEarlyReject(req, reply, {
          status: 400,
          payload: { ok: false, error: "Thiếu hoặc sai vị trí X-Chunk-Offset" },
          maxDrainBytes: RESUMABLE_EARLY_REJECT_DRAIN_BYTES,
        });
        return;
      }
      const stream = req.body as Readable | undefined;
      if (!stream || typeof stream.pipe !== "function") {
        await sendEarlyReject(req, reply, {
          status: 415,
          payload: { ok: false, error: "Đoạn chunk phải gửi với Content-Type: application/octet-stream" },
          maxDrainBytes: RESUMABLE_EARLY_REJECT_DRAIN_BYTES,
        });
        return;
      }
      const abortController = new AbortController();
      const taskId = Symbol("resumable-chunk");
      let resolveDone!: () => void;
      const donePromise = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      let reqEnded = false;
      const onAbort = (): void => {
        if (!abortController.signal.aborted) abortController.abort(new Error("CHUNK_ABORTED"));
      };
      const abortForShutdown = (): void => {
        onAbort();
        if (!req.raw.destroyed) {
          req.raw.destroy();
        }
      };
      const onRawEnd = (): void => {
        reqEnded = true;
      };
      const onRawClose = (): void => {
        if (!req.raw.complete && !reqEnded) onAbort();
      };
      req.raw.on("end", onRawEnd);
      req.raw.on("aborted", onAbort);
      req.raw.on("close", onRawClose);
      activeUploadTasks.set(taskId, { abort: abortForShutdown, done: donePromise });
      try {
        const result = await resumableUploads.appendChunk(
          req.params.id,
          device.id,
          offset,
          stream,
          abortController.signal,
        );
        if (!result.ok) {
          const alreadyRead = result.receivedBytes ?? 0;
          await sendEarlyReject(req, reply, {
            status: result.status,
            payload: {
              ok: false,
              error: result.error,
              ...(result.offset !== undefined ? { data: { offset: result.offset } } : {}),
            },
            maxDrainBytes: Math.max(0, RESUMABLE_EARLY_REJECT_DRAIN_BYTES - alreadyRead),
            ...(result.receivedBytes !== undefined ? { alreadyReadBytes: result.receivedBytes } : {}),
            signal: abortController.signal,
          });
          return;
        }
        return {
          ok: true,
          data: {
            uploadId: req.params.id,
            offset: result.offset,
            received: result.received,
            remaining: result.remaining,
          },
        };
      } catch (err) {
        if (abortController.signal.aborted || req.raw.aborted) {
          if (!reply.sent && !req.raw.destroyed) {
            void reply.code(499).send({ ok: false, error: "Đoạn gửi bị ngắt giữa chừng — có thể nối tiếp" });
          } else {
            finalizeAbortedReply(reply);
          }
          return;
        }
        logStructuredError(
          req.log,
          {
            event: "resumable.chunk_failed",
            code: "CHUNK_WRITE_ERROR",
            statusCode: 500,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: err instanceof Error ? err.message : String(err),
          },
          "error",
        );
        return reply.code(500).send({ ok: false, error: "Không ghi được đoạn dữ liệu lên PC" });
      } finally {
        req.raw.off("end", onRawEnd);
        req.raw.off("aborted", onAbort);
        req.raw.off("close", onRawClose);
        activeUploadTasks.delete(taskId);
        resolveDone();
      }
    },
  );

  app.post<{ Params: { id: string }; Body?: { expectedSha256?: string } }>(
    "/api/uploads/:id/complete",
    async (req, reply) => {
      const device = requireAuth(req, reply);
      if (!device) return reply;
      const expected = typeof req.body?.expectedSha256 === "string" ? req.body.expectedSha256.trim() : undefined;
      const verified = await resumableUploads.verifyAndExtract(req.params.id, device.id, expected);
      if (!verified.ok) {
        return reply.code(verified.status).send({
          ok: false,
          error: verified.error,
          ...(verified.offset !== undefined ? { data: { offset: verified.offset } } : {}),
        });
      }

      const { record, partPath, actualSha256, expectedSha256, checksumStatus } = verified;
      // Ảnh dán (r5): magic bytes phải khớp định dạng đã khai lúc init — file giả danh
      // .png không vào Hộp thư; file tạm bị xóa, không để lại rác chờ TTL.
      if (record.kind === "paste") {
        const head = Buffer.alloc(16);
        const handle = await fsp.open(partPath, "r");
        try {
          await handle.read(head, 0, head.length, 0);
        } finally {
          await handle.close().catch(() => undefined);
        }
        if (!pasteImageMagicMatches(record.mime, head)) {
          await resumableUploads.cleanupRecord(record.id);
          return reply.code(415).send({
            ok: false,
            error: "Nội dung ảnh dán không khớp định dạng đã khai (PNG/JPEG/GIF/WebP/BMP) — đã từ chối, không lưu vào Hộp thư",
          });
        }
      }
      const inboxSource: InboxItemSource = record.kind === "paste" ? "clipboard" : record.kind;
      if (checksumStatus === "mismatch" && expectedSha256) {
        const { inboxItem } = await quarantineChecksumMismatch({
          srcPath: partPath,
          originalName: record.filename,
          mime: record.mime,
          size: record.size,
          actualSha256,
          expectedSha256,
          from: device.name,
          source: inboxSource,
          exceptDeviceId: device.id,
        });
        await resumableUploads.cleanupMetadataOnly(record.id);
        return reply.code(422).send({
          ok: false,
          error: CHECKSUM_MISMATCH_WARNING,
          data: {
            checksumStatus: "mismatch",
            expectedSha256,
            actualSha256,
            inboxItem,
          },
        });
      }

      const uploadRootDir = downloadDir;
      const uploadSettings = { ...settings };
      // Gửi thư mục (r4): ghi đúng cấu trúc tương đối đã kiểm chứng lúc init, KHÔNG rải theo
      // thư mục loại/ngày (sẽ xé cấu trúc). ensureSafeSubdir lstat từng cấp nên symlink có sẵn
      // ở bất kỳ cấp nào cũng bị chặn, không ghi thoát khỏi thư mục AirBridge.
      const folderPath = record.relativePath
        ? parseFolderRelativePath(record.relativePath, record.filename)
        : null;
      if (record.relativePath && !folderPath) {
        return reply.code(400).send({
          ok: false,
          error: "Đường dẫn thư mục lưu trong phiên gửi không hợp lệ — file tạm vẫn được giữ trên PC",
        });
      }
      const cls = classifyFile(record.filename, record.mime, uploadSettings.inboxAutoClassify);
      const subdirSegments = folderPath
        ? folderPath.dirSegments
        : computeInboxSubdirSegments(cls.category, {
            autoClassify: uploadSettings.inboxAutoClassify,
            byCategory: uploadSettings.inboxSubfolderByCategory,
            byDate: uploadSettings.inboxSubfolderByDate,
          });
      let destDir: string;
      try {
        destDir = await ensureSafeSubdir(uploadRootDir, subdirSegments);
      } catch (err) {
        if (!folderPath) throw err;
        // Đích bị symlink/file trùng tên chặn: giữ nguyên file tạm + metadata để xử lý xong gọi lại complete.
        logStructuredError(
          req.log,
          {
            event: "folder.dest_blocked",
            code: "FOLDER_DEST_BLOCKED",
            statusCode: 409,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: err instanceof Error ? err.message : String(err),
          },
          "warn",
        );
        return reply.code(409).send({
          ok: false,
          error:
            "Thư mục đích trên PC bị chặn bởi liên kết tượng trưng (symlink) hoặc file trùng tên — hãy xử lý trên PC rồi gửi lại file này",
        });
      }
      const { filePath: dest, handle } = await reserveUniquePath(destDir, record.filename);
      await moveFileToReserved(partPath, dest, handle);
      await resumableUploads.cleanupMetadataOnly(record.id);

      const ingested = await ingestCommittedFile({
        dest,
        destDir,
        uploadRootDir,
        uploadSettings,
        mime: record.mime,
        sha256: actualSha256,
        ...(expectedSha256 ? { expectedSha256 } : {}),
        checksumStatus,
        from: device.name,
        source: inboxSource,
        exceptDeviceId: device.id,
        // Gửi cả thư mục không tự mở từng file trên PC (tránh mở hàng loạt cửa sổ).
        allowAutoOpen: !folderPath,
        req,
      });
      return {
        ok: true,
        data: {
          files: ingested.files,
          sha256: actualSha256,
          checksumStatus,
          receipt: savedReceipt(ingested.files),
        },
      };
    },
  );

  app.delete<{ Params: { id: string } }>("/api/uploads/:id", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const res = await resumableUploads.cancel(req.params.id, device.id);
    if (!res.ok) return reply.code(res.status).send({ ok: false, error: res.error });
    return { ok: true, data: { cancelled: req.params.id } };
  });

  // ---- QR Khách gửi file (CHỈ chủ PC trên localhost quản lý + Khách chỉ gửi vào khu cách ly) ----
  // Thiết bị đã ghép đôi KHÔNG được tạo/thu hồi phiên khách hay duyệt mục chờ:
  // nếu không, điện thoại (token bị lộ/mất máy) có thể tự tạo phiên khách
  // auto-accept vượt giới hạn chủ PC đã đặt, thu hồi phiên của chủ PC, hoặc tự
  // duyệt file khách/relay khỏi khu cách ly — phá vỡ mô hình "chờ chủ PC duyệt"
  // (cùng ranh giới localhost-only với cài đặt/thiết bị/relay/audit).
  app.post<{
    Body?: {
      label?: string;
      ttlMinutes?: number;
      maxFileMb?: number;
      maxTotalMb?: number;
      maxFiles?: number;
      requireApproval?: boolean;
    };
  }>("/api/guest/sessions", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ tạo phiên khách từ máy chủ PC" });
    }
    const body = req.body ?? {};
    const createdBy = "Máy tính";
    const { session, token } = guestSessions.create({
      label: body.label,
      ttlMinutes: body.ttlMinutes,
      maxFileMb: body.maxFileMb,
      maxTotalMb: body.maxTotalMb,
      maxFiles: body.maxFiles,
      requireApproval: body.requireApproval,
      createdBy,
      settings,
    });
    await saveGuestSessions();
    const scheme = options.https ? "https" : "http";
    const guestUrl = `${scheme}://${lanIp()}:${port}/guest?token=${token}`;
    const localGuestUrl = mdnsActive
      ? `${scheme}://${mdnsIdentity.hostname}:${port}/guest?token=${token}`
      : undefined;
    const qrDataUrl = await QRCode.toDataURL(guestUrl, { width: 320, margin: 1 });
    broadcastToDesktop({ type: "guest-session", sessionId: session.id, action: "created" });
    return {
      ok: true,
      data: {
        session: toPublicGuestSession(session),
        token,
        guestUrl,
        ...(localGuestUrl ? { localGuestUrl } : {}),
        qrDataUrl,
      },
    };
  });

  app.get("/api/guest/sessions", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ xem phiên khách từ máy chủ PC" });
    }
    return {
      ok: true,
      data: {
        sessions: guestSessions.listPublic(),
        pending: guestPending.listPublic(),
        settings,
      },
    };
  });

  app.delete<{ Params: { id: string } }>("/api/guest/sessions/:id", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ thu hồi phiên khách từ máy chủ PC" });
    }
    const revoked = guestSessions.revoke(req.params.id);
    if (!revoked) {
      return reply.code(404).send({ ok: false, error: "Không thấy phiên khách" });
    }
    await saveGuestSessions();
    broadcastToDesktop({ type: "guest-session", sessionId: revoked.id, action: "revoked" });
    return { ok: true, data: { session: toPublicGuestSession(revoked) } };
  });

  app.get("/api/guest/pending", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ xem mục chờ duyệt từ máy chủ PC" });
    }
    return { ok: true, data: { items: guestPending.listPublic() } };
  });

  app.post<{ Params: { id: string } }>("/api/guest/pending/:id/approve", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ duyệt mục chờ từ máy chủ PC" });
    }
    const pendingItem = guestPending.get(req.params.id);
    if (!pendingItem) {
      return reply.code(404).send({ ok: false, error: "Không thấy mục chờ duyệt" });
    }
    const exceptDeviceId = "__desktop__";
    const isRemoteItem = pendingItem.sessionId.startsWith("remote:");
    const itemSource: InboxItemSource = isRemoteItem ? "remote" : "guest";
    const fromLabel = isRemoteItem
      ? pendingItem.sessionLabel
      : `Khách${pendingItem.senderName ? ` · ${pendingItem.senderName}` : ""} · ${pendingItem.sessionLabel}`;

    if (pendingItem.kind === "text" || pendingItem.kind === "link") {
      guestPending.remove(pendingItem.id);
      await saveGuestPending();
      const textContent = pendingItem.text ?? pendingItem.url ?? pendingItem.title;
      // File/link từ khách/từ xa TUYỆT ĐỐI không tự mở ngay cả khi chủ PC bật inboxAutoOpenLinks.
      const inboxItem = await recordTextOrLinkToInbox(textContent, fromLabel, itemSource, {
        allowAutoOpen: false,
        exceptDeviceId,
      });
      inbox.update(inboxItem.id, { guestSessionId: pendingItem.sessionId });
      await saveInbox();
      broadcastToDesktop({ type: "guest-pending", action: "approved", id: pendingItem.id });
      return { ok: true, data: { item: inbox.get(inboxItem.id) ?? inboxItem } };
    }

    if (!pendingItem.quarantineRelPath) {
      return reply.code(404).send({ ok: false, error: "Không thấy file trong khu cách ly" });
    }
    const resolved = await resolveSafeRelativeFile(guestQuarantineDir, pendingItem.quarantineRelPath);
    if (!resolved) {
      return reply.code(404).send({ ok: false, error: "File cách ly không còn tồn tại hoặc không hợp lệ" });
    }

    const uploadRootDir = downloadDir;
    const uploadSettings = { ...settings };
    const cls = classifyFile(pendingItem.title, pendingItem.mime, uploadSettings.inboxAutoClassify);
    const subdirSegments = computeInboxSubdirSegments(cls.category, {
      autoClassify: uploadSettings.inboxAutoClassify,
      byCategory: uploadSettings.inboxSubfolderByCategory,
      byDate: uploadSettings.inboxSubfolderByDate,
    });
    const destDir = await ensureSafeSubdir(uploadRootDir, subdirSegments);
    const { filePath: dest, handle } = await reserveUniquePath(destDir, pendingItem.title);
    await moveFileToReserved(resolved.filePath, dest, handle);

    const sha256 = pendingItem.sha256 ?? (await hashFileStreaming(dest));
    const ingested = await ingestCommittedFile({
      dest,
      destDir,
      uploadRootDir,
      uploadSettings,
      mime: pendingItem.mime ?? "",
      sha256,
      ...(pendingItem.expectedSha256 ? { expectedSha256: pendingItem.expectedSha256 } : {}),
      checksumStatus: pendingItem.checksumStatus ?? "unverified",
      from: fromLabel,
      source: itemSource,
      exceptDeviceId,
      allowAutoOpen: false, // File từ khách / gửi từ xa KHÔNG BAO GIỜ tự mở/chạy
      guestSessionId: pendingItem.sessionId,
      req,
    });

    guestPending.remove(pendingItem.id);
    await saveGuestPending();
    broadcastToDesktop({ type: "guest-pending", action: "approved", id: pendingItem.id });
    return {
      ok: true,
      data: {
        files: ingested.files,
        item: ingested.inboxItems[0],
        receipt: savedReceipt(ingested.files),
      },
    };
  });

  app.post<{ Params: { id: string } }>("/api/guest/pending/:id/reject", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ từ chối mục chờ từ máy chủ PC" });
    }
    const pendingItem = guestPending.remove(req.params.id);
    if (!pendingItem) {
      return reply.code(404).send({ ok: false, error: "Không thấy mục chờ duyệt" });
    }
    if (pendingItem.quarantineRelPath) {
      const resolved = await resolveSafeRelativeFile(guestQuarantineDir, pendingItem.quarantineRelPath);
      if (resolved) {
        await fsp.rm(resolved.filePath, { force: true }).catch(() => undefined);
      }
    }
    await saveGuestPending();
    broadcastToDesktop({ type: "guest-pending", action: "rejected", id: pendingItem.id });
    return { ok: true, data: { rejected: pendingItem.id } };
  });

  // ---- API công khai CHỈ dành cho khách (phạm vi tối thiểu: info + gửi file/chữ) ----
  app.get("/api/guest/public/info", async (req, reply) => {
    const session = await requireActiveGuest(req, reply, "info");
    if (!session) return;
    const usage = guestSessions.getEffectiveUsage(session.id) ?? {
      filesCount: session.filesCount,
      totalBytes: session.totalBytes,
      textCount: session.textCount,
    };
    const info: GuestPublicInfo = {
      serverName: os.hostname(),
      sessionLabel: session.label,
      expiresAt: session.expiresAt,
      remainingMs: Math.max(0, session.expiresAt - Date.now()),
      limits: { ...session.limits },
      usage,
    };
    return { ok: true, data: info };
  });

  app.post<{ Body: { text?: string; senderName?: string } }>("/api/guest/public/text", async (req, reply) => {
    const session = await requireActiveGuest(req, reply, "upload");
    if (!session) return;
    const senderName = sanitizeGuestSenderName(req.body?.senderName ?? req.headers["x-guest-sender"]);
    const rawText = req.body?.text;
    if (typeof rawText !== "string" || rawText.trim().length === 0) {
      return reply.code(400).send({ ok: false, error: "Thiếu nội dung văn bản" });
    }
    if (rawText.length > GUEST_MAX_TEXT_CHARS) {
      return reply.code(413).send({
        ok: false,
        error: `Văn bản khách gửi vượt giới hạn ${GUEST_MAX_TEXT_CHARS} ký tự`,
      });
    }
    // Giữ chỗ nguyên tử trước await đầu tiên để request song song không vượt trần GUEST_MAX_TEXT_COUNT.
    const reservation = guestSessions.createReservation(session.id);
    const reserved = reservation.reserveText();
    if (!reserved.ok) {
      return reply.code(429).send({
        ok: false,
        error: `Đã đạt giới hạn ${GUEST_MAX_TEXT_COUNT} tin nhắn chữ trong phiên khách này`,
      });
    }

    try {
      const clipped = rawText.slice(0, GUEST_MAX_TEXT_CHARS);
      const trimmed = clipped.trim();
      const parsedUrl = parseHttpUrl(trimmed);
      const blockedScheme = !parsedUrl && hasBlockedUrlScheme(trimmed);
      const firstLine = trimmed.split(/\r?\n/)[0] ?? trimmed;
      const title = parsedUrl
        ? parsedUrl.toString()
        : firstLine.length > 120
          ? `${firstLine.slice(0, 120)}…`
          : firstLine || "Văn bản từ khách";

      if (session.limits.requireApproval) {
        const pendingRec: StoredGuestPendingItem = {
          id: crypto.randomUUID(),
          sessionId: session.id,
          sessionLabel: session.label,
          ...(senderName ? { senderName } : {}),
          kind: parsedUrl ? "link" : "text",
          title,
          at: new Date().toISOString(),
          text: clipped,
          ...(parsedUrl ? { url: parsedUrl.toString(), linkSafety: "safe" as const } : {}),
          ...(blockedScheme
            ? { linkSafety: "blocked" as const, warning: BLOCKED_LINK_WARNING }
            : {}),
        };
        guestPending.add(pendingRec);
        reservation.commitText();
        await Promise.all([saveGuestSessions(), saveGuestPending()]);
        const pubItem: GuestPendingItem = toPublicGuestPending(pendingRec);
        broadcastToDesktop({ type: "guest-pending", action: "added", item: pubItem });
        return {
          ok: true,
          data: {
            status: "pending",
            note: "Đã gửi tới PC — đang chờ chủ máy duyệt vào Hộp thư",
            item: pubItem,
          },
        };
      }

      const fromLabel = `Khách${senderName ? ` · ${senderName}` : ""} · ${session.label}`;
      const item = await recordTextOrLinkToInbox(clipped, fromLabel, "guest", {
        allowAutoOpen: false,
      });
      inbox.update(item.id, { guestSessionId: session.id });
      reservation.commitText();
      await Promise.all([saveInbox(), saveGuestSessions()]);
      return {
        ok: true,
        data: {
          status: "accepted",
          note: "Đã gửi vào Hộp thư PC",
          item: { id: item.id, title: item.title, kind: item.kind },
        },
      };
    } finally {
      reservation.release();
    }
  });

  app.post("/api/guest/public/upload", async (req, reply) => {
    const session = await requireActiveGuest(req, reply, "upload");
    if (!session) return;

    const maxGuestBodyCap = computeGuestDrainCap(session.limits);
    // Đếm byte thô trực tiếp trên req.raw (bao gồm cả field part, filename rỗng, header/preamble)
    // để ngăn bypass qua multipart field lớn và giữ tổng (đã đọc + xả) <= maxGuestBodyCap.
    let rawBytesRead = 0;
    let fileBytesRead = 0;

    const replyEarlyReject = (
      status: number,
      error: string,
      signal?: AbortSignal,
    ): Promise<void> =>
      sendEarlyReject(req, reply, {
        status,
        payload: { ok: false, error },
        // Giữ tổng (byte thô đã đọc + xả thêm) không vượt maxGuestBodyCap = maxTotalBytes + 1 MB.
        maxDrainBytes: Math.max(0, maxGuestBodyCap - rawBytesRead),
        alreadyReadBytes: rawBytesRead,
        ...(rawBytesRead > maxGuestBodyCap ? { alreadyExceededCap: true } : {}),
        ...(signal ? { signal } : {}),
      });

    const rawExpectedHeader = req.headers["x-expected-sha256"];
    let expectedSha256Header: string | undefined;
    if (typeof rawExpectedHeader === "string" && rawExpectedHeader.trim() !== "") {
      if (!isValidSha256Hex(rawExpectedHeader.trim())) {
        await replyEarlyReject(400, "Header X-Expected-Sha256 không hợp lệ");
        return;
      }
      expectedSha256Header = rawExpectedHeader.trim().toLowerCase();
    }

    // Chặn sớm theo Content-Length trước khi xếp hàng khóa: thân request lớn hơn
    // maxTotalBytes + 1 MB chắc chắn không thể hợp lệ (kể cả khi nhồi field không có filename).
    const rawContentLengthHeader = req.headers["content-length"];
    const declaredBodyLength =
      typeof rawContentLengthHeader === "string" && /^\d+$/.test(rawContentLengthHeader.trim())
        ? Number(rawContentLengthHeader.trim())
        : null;
    if (
      declaredBodyLength !== null &&
      (!Number.isSafeInteger(declaredBodyLength) || declaredBodyLength > maxGuestBodyCap)
    ) {
      await replyEarlyReject(
        413,
        `Vượt tổng dung lượng ${Math.round(session.limits.maxTotalBytes / (1024 * 1024))} MB của phiên khách`,
      );
      return;
    }

    const replyCapacityRejected = (
      reason: "NOT_FOUND" | "FILE_COUNT_LIMIT" | "TOTAL_BYTES_LIMIT" | "TEXT_COUNT_LIMIT",
      signal?: AbortSignal,
    ): Promise<void> => {
      if (reason === "FILE_COUNT_LIMIT") {
        return replyEarlyReject(
          413,
          `Vượt giới hạn tối đa ${session.limits.maxFiles} file cho phiên khách này`,
          signal,
        );
      }
      if (reason === "TOTAL_BYTES_LIMIT") {
        return replyEarlyReject(
          413,
          `Vượt tổng dung lượng ${Math.round(session.limits.maxTotalBytes / (1024 * 1024))} MB của phiên khách`,
          signal,
        );
      }
      return replyEarlyReject(401, "Phiên khách không tồn tại hoặc mã không hợp lệ", signal);
    };

    // Từ chối sớm trước khi xếp hàng khóa nếu hạn mức phiên đã đầy (không giữ lock trong lúc drain).
    const preCheck = guestSessions.checkUploadCapacity(session.id);
    if (!preCheck.ok) {
      await replyCapacityRejected(preCheck.reason);
      return;
    }

    const abortController = new AbortController();
    const taskId = Symbol("guest-upload");
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    let reqEnded = false;
    let timedOut = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const clearIdleTimer = (): void => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const armIdleTimer = (): void => {
      if (uploadIdleTimeoutMs <= 0) return;
      clearIdleTimer();
      idleTimer = setTimeout(() => {
        timedOut = true;
        if (!abortController.signal.aborted) {
          abortController.abort(new Error("UPLOAD_IDLE_TIMEOUT"));
        }
        if (!req.raw.destroyed) {
          req.raw.destroy();
        }
      }, uploadIdleTimeoutMs);
      idleTimer.unref();
    };

    const markAborted = (): void => {
      if (!abortController.signal.aborted) {
        abortController.abort(new Error("UPLOAD_ABORTED"));
      }
    };
    const abortForShutdown = (): void => {
      markAborted();
      if (!req.raw.destroyed) {
        req.raw.destroy();
      }
    };
    const onRawEnd = (): void => {
      reqEnded = true;
    };
    const onRawClose = (): void => {
      if (!req.raw.complete && !reqEnded) markAborted();
    };
    req.raw.on("end", onRawEnd);
    req.raw.on("aborted", markAborted);
    req.raw.on("close", onRawClose);
    if (req.raw.aborted || (req.raw.destroyed && !req.raw.complete && !req.raw.readableEnded)) {
      markAborted();
    }
    activeUploadTasks.set(taskId, { abort: abortForShutdown, done: donePromise });

    const isAbortedError = (err: unknown): boolean => {
      if (abortController.signal.aborted || req.raw.aborted) return true;
      const e = err as { name?: string; code?: string; message?: string } | null;
      if (!e) return false;
      if (
        e.name === "AbortError" ||
        e.code === "ABORT_ERR" ||
        e.code === "ERR_STREAM_PREMATURE_CLOSE" ||
        e.code === "ECONNRESET"
      ) {
        return true;
      }
      return (
        typeof e.message === "string" &&
        /unexpected end of form|premature close|aborted/i.test(e.message)
      );
    };

    const uploadRootDir = downloadDir;
    const uploadSettings = { ...settings };
    const requireApproval = session.limits.requireApproval;
    const written: {
      dest: string;
      destDir: string;
      baseName: string;
      mime: string;
      size: number;
      sha256: string;
      classification: ReturnType<typeof classifyFile>;
    }[] = [];

    const closeAndRemove = async (
      dest: string,
      handle?: fsp.FileHandle | null,
      stream?: fs.WriteStream | null,
    ): Promise<void> => {
      if (stream) {
        if (!stream.destroyed) stream.destroy();
        await new Promise<void>((resolve) => {
          if (stream.closed) resolve();
          else {
            stream.once("close", () => resolve());
            setTimeout(resolve, 250).unref();
          }
        });
      }
      if (handle) {
        await handle.close().catch(() => undefined);
      }
      activeUploads.delete(dest);
      await fsp.rm(dest, { force: true, maxRetries: 5, retryDelay: 50 }).catch(() => undefined);
    };

    const cleanupBatch = async (): Promise<void> => {
      for (const w of written.splice(0, written.length)) {
        await closeAndRemove(w.dest);
      }
    };

    let releaseLock: (() => void) | null = null;
    const reservation = guestSessions.createReservation(session.id);
    let committedCount = 0;
    let rawLimitReason: "BODY_CAP" | "OVERHEAD_CAP" | null = null;
    let activePartFile: Readable | null = null;
    const rawLimitError = new Error("GUEST_RAW_BODY_LIMIT");
    let rejectRawLimit: ((err: Error) => void) | null = null;
    const rawLimitPromise = new Promise<never>((_resolve, reject) => {
      rejectRawLimit = reject;
    });
    rawLimitPromise.catch(() => undefined);

    const onRawData = (chunk: Buffer | string): void => {
      armIdleTimer();
      const len = typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
      rawBytesRead += len;
      if (rawBytesRead > maxGuestBodyCap) {
        rawLimitReason = "BODY_CAP";
      } else if (rawBytesRead - fileBytesRead > GUEST_MULTIPART_OVERHEAD_BYTES) {
        rawLimitReason = "OVERHEAD_CAP";
      }
      if (rawLimitReason) {
        req.raw.off("data", onRawData);
        req.raw.unpipe();
        if (!req.raw.destroyed) req.raw.pause();
        if (activePartFile && !activePartFile.destroyed) {
          activePartFile.destroy(rawLimitError);
        }
        rejectRawLimit?.(rawLimitError);
      }
    };
    const detachRawMonitor = (): void => {
      req.raw.off("data", onRawData);
    };
    const abortRace = createAbortPromise(abortController.signal);
    let sawPrematureDestroyedPart = false;

    // Nhả lock + reserve + idle timer + bộ đếm raw trước khi xả phần body dư (tránh giữ lock/reserve trong lúc drain).
    const releaseLockAndReservation = (): void => {
      detachRawMonitor();
      clearIdleTimer();
      reservation.release();
      if (releaseLock) {
        const rel = releaseLock;
        releaseLock = null;
        rel();
      }
    };

    try {
      // Khóa tuần tự theo phiên khách + giữ chỗ nguyên tử đồng bộ trước khi ghi:
      // chống mở nhiều request song song vượt trần tổng dung lượng / số file trên đĩa và khu cách ly.
      releaseLock = await guestSessions.acquireUploadLock(session.id, abortController.signal);
      if (abortController.signal.aborted || req.raw.aborted) {
        throw new Error("UPLOAD_ABORTED");
      }

      if (session.revoked) {
        releaseLockAndReservation();
        await replyEarlyReject(
          401,
          "Phiên khách đã bị chủ PC thu hồi",
          abortController.signal,
        );
        return;
      }
      if (Date.now() > session.expiresAt) {
        releaseLockAndReservation();
        await replyEarlyReject(
          410,
          "Phiên khách đã hết hạn — nhờ chủ PC tạo QR mới",
          abortController.signal,
        );
        return;
      }

      const lockedCap = guestSessions.checkUploadCapacity(session.id);
      if (!lockedCap.ok) {
        releaseLockAndReservation();
        await replyCapacityRejected(lockedCap.reason, abortController.signal);
        return;
      }

      armIdleTimer();

      // preservePath: true để phát hiện & chặn thẳng 400 mọi tên file chứa ../ hoặc / hoặc \ từ khách.
      // Đọc từng phần kèm đua với rawLimitPromise & abortRace để cắt ngay khi field/preamble vượt
      // trần hoặc kết nối/server hủy mà không treo vòng lặp.
      const filesIter = req.files({
        preservePath: true,
        limits: {
          fields: GUEST_MAX_MULTIPART_FIELDS,
          parts: session.limits.maxFiles + GUEST_MAX_MULTIPART_FIELDS,
        },
      });
      let nextPartPromise = filesIter.next();
      nextPartPromise.catch(() => undefined);
      req.raw.on("data", onRawData);

      while (true) {
        const step = await Promise.race([nextPartPromise, rawLimitPromise, abortRace.promise]);
        if (step.done) break;
        const part = step.value;
        armIdleTimer();
        if (abortController.signal.aborted || req.raw.aborted) {
          part.file.resume();
          throw new Error("UPLOAD_ABORTED");
        }
        if (part.file.destroyed && !part.file.readableEnded) {
          // @fastify/multipart (fieldsLimit/partsLimit/filesLimit hoặc đóng sớm) đã hủy FileStream
          // trước khi đọc: KHÔNG gọi pipeline() (treo trên Node 24) và KHÔNG giữ chỗ/tạo file;
          // bước next() kế tiếp sẽ lấy đúng lỗi FST_*_LIMIT trong hàng đợi.
          sawPrematureDestroyedPart = true;
          nextPartPromise = filesIter.next();
          nextPartPromise.catch(() => undefined);
          continue;
        }
        if (!part.filename) {
          // onRawData tiếp tục giám sát tổng byte phi-file để part filename rỗng không thể vượt trần.
          part.file.resume();
          nextPartPromise = filesIter.next();
          nextPartPromise.catch(() => undefined);
          continue;
        }
        // Chặn tuyệt đối path traversal ngay trên tên file khách gửi.
        if (hasPathTraversalChars(part.filename)) {
          detachRawMonitor();
          req.raw.unpipe();
          await cleanupBatch();
          releaseLockAndReservation();
          await replyEarlyReject(
            400,
            "Tên file chứa ký tự đường dẫn không hợp lệ (chặn path traversal)",
            abortController.signal,
          );
          return;
        }

        // Giữ chỗ nguyên tử 1 slot file đồng bộ trước bất kỳ await/ghi đĩa nào.
        const fileReserved = reservation.reserveFile();
        if (!fileReserved.ok) {
          detachRawMonitor();
          req.raw.unpipe();
          await cleanupBatch();
          releaseLockAndReservation();
          await replyCapacityRejected(fileReserved.reason, abortController.signal);
          return;
        }

        const safeName = sanitizeFilename(part.filename);
        const classification = classifyFile(safeName, part.mimetype, uploadSettings.inboxAutoClassify);

        const destDir = requireApproval
          ? await ensureSafeSubdir(guestQuarantineDir, [session.id])
          : await ensureSafeSubdir(
              uploadRootDir,
              computeInboxSubdirSegments(classification.category, {
                autoClassify: uploadSettings.inboxAutoClassify,
                byCategory: uploadSettings.inboxSubfolderByCategory,
                byDate: uploadSettings.inboxSubfolderByDate,
              }),
            );
        if (rawLimitReason) {
          await cleanupBatch();
          throw rawLimitError;
        }
        if (abortController.signal.aborted || req.raw.aborted) {
          await cleanupBatch();
          throw new Error("UPLOAD_ABORTED");
        }
        if (part.file.destroyed && !part.file.readableEnded) {
          sawPrematureDestroyedPart = true;
          nextPartPromise = filesIter.next();
          nextPartPromise.catch(() => undefined);
          continue;
        }
        const { filePath: dest, handle } = await reserveUniquePath(destDir, safeName);
        if (part.file.destroyed && !part.file.readableEnded) {
          await closeAndRemove(dest, handle);
          sawPrematureDestroyedPart = true;
          nextPartPromise = filesIter.next();
          nextPartPromise.catch(() => undefined);
          continue;
        }
        activeUploads.add(dest);

        const writeStream = handle.createWriteStream({ highWaterMark: 256 * 1024 });
        const hasher = crypto.createHash("sha256");
        let partBytes = 0;
        let limitError: "FILE_LIMIT" | "TOTAL_LIMIT" | null = null;
        const maxFileBytes = session.limits.maxFileBytes;

        const guardTransform = new Transform({
          writableHighWaterMark: 64 * 1024,
          readableHighWaterMark: 256 * 1024,
          transform(chunk: Buffer, _enc, cb) {
            armIdleTimer();
            const len = chunk.length;
            fileBytesRead += len;
            if (partBytes + len > maxFileBytes) {
              limitError = "FILE_LIMIT";
              detachRawMonitor();
              req.raw.unpipe();
              if (!req.raw.destroyed) req.raw.pause();
              cb(new Error("GUEST_FILE_LIMIT"));
              return;
            }
            const bytesReserved = reservation.reserveBytes(len);
            if (!bytesReserved.ok) {
              limitError = "TOTAL_LIMIT";
              detachRawMonitor();
              req.raw.unpipe();
              if (!req.raw.destroyed) req.raw.pause();
              cb(new Error("GUEST_TOTAL_LIMIT"));
              return;
            }
            partBytes += len;
            hasher.update(chunk);
            cb(null, chunk);
          },
        });

        activePartFile = part.file;
        try {
          await pipeline(part.file, guardTransform, writeStream, { signal: abortController.signal });
          await new Promise<void>((resolve) => {
            if (writeStream.closed) resolve();
            else {
              writeStream.once("close", () => resolve());
              setTimeout(resolve, 250).unref();
            }
          });
          await handle.close().catch(() => undefined);
        } catch (err) {
          if (limitError === "FILE_LIMIT" || limitError === "TOTAL_LIMIT") {
            // Ngắt busboy khỏi req.raw trước khi dọn file/xả body để req.raw còn nguyên vẹn cho bước drain.
            detachRawMonitor();
            req.raw.unpipe();
            if (!req.raw.destroyed) req.raw.pause();
          }
          await closeAndRemove(dest, handle, writeStream);
          await cleanupBatch();
          if (limitError === "FILE_LIMIT") {
            releaseLockAndReservation();
            await replyEarlyReject(
              413,
              `File vượt giới hạn ${Math.round(maxFileBytes / (1024 * 1024))} MB/file của phiên khách`,
              abortController.signal,
            );
            return;
          }
          if (limitError === "TOTAL_LIMIT") {
            releaseLockAndReservation();
            await replyEarlyReject(
              413,
              `Vượt tổng dung lượng ${Math.round(session.limits.maxTotalBytes / (1024 * 1024))} MB của phiên khách`,
              abortController.signal,
            );
            return;
          }
          if (
            !rawLimitReason &&
            !abortController.signal.aborted &&
            !req.raw.aborted &&
            (err as { code?: string } | null)?.code === "ERR_STREAM_PREMATURE_CLOSE"
          ) {
            const peek = filesIter.next();
            peek.catch(() => undefined);
            await Promise.race([peek, rawLimitPromise, abortRace.promise]);
          }
          throw err;
        } finally {
          activePartFile = null;
        }

        if (rawLimitReason) {
          await closeAndRemove(dest);
          await cleanupBatch();
          throw rawLimitError;
        }
        if (abortController.signal.aborted || req.raw.aborted) {
          await closeAndRemove(dest);
          await cleanupBatch();
          throw new Error("UPLOAD_ABORTED");
        }
        if (part.file.truncated) {
          detachRawMonitor();
          req.raw.unpipe();
          await closeAndRemove(dest);
          await cleanupBatch();
          releaseLockAndReservation();
          await replyEarlyReject(
            413,
            `File vượt giới hạn ${Math.round(maxFileBytes / (1024 * 1024))} MB/file của phiên khách`,
            abortController.signal,
          );
          return;
        }

        written.push({
          dest,
          destDir,
          baseName: path.basename(dest),
          mime: part.mimetype ?? "",
          size: partBytes,
          sha256: hasher.digest("hex"),
          classification,
        });
        nextPartPromise = filesIter.next();
        nextPartPromise.catch(() => undefined);
      }

      detachRawMonitor();

      if (sawPrematureDestroyedPart || abortController.signal.aborted || req.raw.aborted) {
        await cleanupBatch();
        throw new Error("UPLOAD_ABORTED");
      }

      clearIdleTimer();

      if (written.length === 0) {
        return reply.code(400).send({ ok: false, error: "Không có file nào được gửi" });
      }

      const senderName = sanitizeGuestSenderName(req.headers["x-guest-sender"]);
      const fromLabel = `Khách${senderName ? ` · ${senderName}` : ""} · ${session.label}`;
      const pendingResults: GuestPendingItem[] = [];
      const acceptedResults: { name: string; size: number; checksumStatus: ChecksumStatus }[] = [];
      const totalWritten = written.length;

      while (written.length > 0) {
        const w = written.shift()!;
        activeUploads.delete(w.dest);
        const expectedForEntry = totalWritten === 1 ? expectedSha256Header : undefined;
        let checksumStatus: ChecksumStatus = "unverified";
        if (expectedForEntry) {
          const matched =
            w.sha256.length === expectedForEntry.length &&
            crypto.timingSafeEqual(Buffer.from(w.sha256), Buffer.from(expectedForEntry));
          checksumStatus = matched ? "verified" : "mismatch";
        }

        if (checksumStatus === "mismatch" && expectedForEntry) {
          const { inboxItem } = await quarantineChecksumMismatch({
            srcPath: w.dest,
            originalName: w.baseName,
            mime: w.mime,
            size: w.size,
            actualSha256: w.sha256,
            expectedSha256: expectedForEntry,
            from: fromLabel,
            source: "guest",
            guestSessionId: session.id,
          });
          return reply.code(422).send({
            ok: false,
            error: CHECKSUM_MISMATCH_WARNING,
            data: {
              checksumStatus: "mismatch",
              expectedSha256: expectedForEntry,
              actualSha256: w.sha256,
              inboxId: inboxItem.id,
            },
          });
        }

        if (requireApproval) {
          const qRel = toPosixRelativePath(guestQuarantineDir, w.dest);
          const pendingRec: StoredGuestPendingItem = {
            id: crypto.randomUUID(),
            sessionId: session.id,
            sessionLabel: session.label,
            ...(senderName ? { senderName } : {}),
            kind: "file",
            title: w.baseName,
            at: new Date().toISOString(),
            size: w.size,
            ...(w.mime ? { mime: w.mime } : {}),
            category: w.classification.category,
            categoryLabel: w.classification.categoryLabel,
            sha256: w.sha256,
            ...(expectedForEntry ? { expectedSha256: expectedForEntry } : {}),
            checksumStatus,
            ...(w.classification.dangerous
              ? { dangerous: true, warning: w.classification.warning }
              : {}),
            quarantineRelPath: qRel,
          };
          guestPending.add(pendingRec);
          reservation.commitFile(w.size);
          committedCount += 1;
          const pubItem = toPublicGuestPending(pendingRec);
          pendingResults.push(pubItem);
          broadcastToDesktop({ type: "guest-pending", action: "added", item: pubItem });
        } else {
          let ingested: { files: TransferItem[]; inboxItems: InboxItem[] };
          try {
            ingested = await ingestCommittedFile({
              dest: w.dest,
              destDir: w.destDir,
              uploadRootDir,
              uploadSettings,
              mime: w.mime,
              sha256: w.sha256,
              ...(expectedForEntry ? { expectedSha256: expectedForEntry } : {}),
              checksumStatus,
              from: fromLabel,
              source: "guest",
              allowAutoOpen: false, // File từ khách KHÔNG BAO GIỜ tự mở/chạy
              guestSessionId: session.id,
              req,
            });
          } catch (err) {
            await closeAndRemove(w.dest);
            throw err;
          }
          reservation.commitFile(w.size);
          committedCount += 1;
          for (const f of ingested.files) {
            acceptedResults.push({
              name: f.name,
              size: f.size,
              checksumStatus: f.checksumStatus ?? checksumStatus,
            });
          }
        }
      }

      await saveGuestSessions();
      if (requireApproval) await saveGuestPending();
      broadcastToDesktop({ type: "guest-session", sessionId: session.id, action: "updated" });

      return {
        ok: true,
        data: requireApproval
          ? {
              status: "pending",
              receipt: { saved: false, state: "pending-approval" } satisfies SavedReceipt,
              note: "Đã gửi file vào khu cách ly — đang chờ chủ PC duyệt",
              items: pendingResults.map((p) => ({
                id: p.id,
                title: p.title,
                size: p.size,
                checksumStatus: p.checksumStatus,
                dangerous: p.dangerous,
              })),
            }
          : {
              status: "accepted",
              receipt: {
                saved: acceptedResults.length > 0,
                savedAt: new Date().toISOString(),
                ...(acceptedResults[0] ? { size: acceptedResults[0].size } : {}),
              } satisfies SavedReceipt,
              note: "Đã lưu trên PC (Hộp thư)",
              files: acceptedResults,
            },
      };
    } catch (err) {
      detachRawMonitor();
      await cleanupBatch();
      if (committedCount > 0) {
        await saveGuestSessions().catch(() => undefined);
        if (requireApproval) await saveGuestPending().catch(() => undefined);
      }
      if (reply.sent) return;
      if (timedOut) {
        logStructuredError(
          req.log,
          {
            event: "guest.upload_timeout",
            code: "UPLOAD_TIMEOUT",
            statusCode: 408,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: "Quá thời gian chờ dữ liệu khách gửi; đã dọn file dở",
          },
          "warn",
        );
        if (!req.raw.destroyed) {
          void reply
            .code(408)
            .send({ ok: false, error: "Quá thời gian chờ dữ liệu tải lên; đã dọn file dở" });
        } else {
          finalizeAbortedReply(reply);
        }
        return;
      }
      if (rawLimitReason) {
        req.raw.unpipe();
        if (!req.raw.destroyed) req.raw.pause();
        releaseLockAndReservation();
        await replyEarlyReject(
          413,
          rawLimitReason === "OVERHEAD_CAP"
            ? "Phần dữ liệu phụ của yêu cầu tải lên vượt giới hạn của phiên khách"
            : `Vượt tổng dung lượng ${Math.round(session.limits.maxTotalBytes / (1024 * 1024))} MB của phiên khách`,
          abortController.signal,
        );
        return;
      }
      if (isAbortedError(err)) {
        logStructuredError(
          req.log,
          {
            event: "guest.upload_aborted",
            code: "UPLOAD_ABORTED",
            statusCode: 499,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: "Khách hủy tải lên; đã dọn file dở",
          },
          "warn",
        );
        if (!req.raw.destroyed) {
          void reply.code(499).send({ ok: false, error: "Đã hủy tải lên" });
        } else {
          finalizeAbortedReply(reply);
        }
        return;
      }
      const code = (err as { code?: string }).code ?? "";
      if (code === "FST_REQ_FILE_TOO_LARGE") {
        req.raw.unpipe();
        releaseLockAndReservation();
        await replyEarlyReject(
          413,
          `File vượt giới hạn ${Math.round(session.limits.maxFileBytes / (1024 * 1024))} MB/file của phiên khách`,
          abortController.signal,
        );
        return;
      }
      if (
        code === "FST_FILES_LIMIT" ||
        code === "FST_PARTS_LIMIT" ||
        code === "FST_FIELDS_LIMIT"
      ) {
        req.raw.unpipe();
        releaseLockAndReservation();
        await replyEarlyReject(
          413,
          code === "FST_FIELDS_LIMIT"
            ? `Yêu cầu chứa quá nhiều trường dữ liệu (tối đa ${GUEST_MAX_MULTIPART_FIELDS})`
            : `Vượt giới hạn tối đa ${session.limits.maxFiles} file cho phiên khách này`,
          abortController.signal,
        );
        return;
      }
      logStructuredError(
        req.log,
        {
          event: "guest.upload_failed",
          code: code || "GUEST_UPLOAD_ERROR",
          statusCode: 500,
          method: req.method,
          path: req.url,
          reqId: req.id,
          reason: err instanceof Error ? err.message : String(err),
        },
        "error",
      );
      void reply.code(500).send({ ok: false, error: "Không lưu được file khách gửi" });
      return;
    } finally {
      abortRace.cleanup();
      releaseLockAndReservation();
      req.raw.off("end", onRawEnd);
      req.raw.off("aborted", markAborted);
      req.raw.off("close", onRawClose);
      activeUploadTasks.delete(taskId);
      resolveDone();
    }
  });

  // ---- Chẩn đoán kết nối (r10): localhost/thiết bị đã ghép; khách QR bị
  // chặn bởi hook cách ly token khách. Chỉ đọc trạng thái sẵn có — không tự
  // kết nối ra relay/Internet, không trả token/secret/phòng relay/tên thiết bị.
  app.get("/api/diagnostics", async (req, reply) => {
    if (!requireAuthOrLocalhost(req, reply)) return reply;
    const lanAddresses: { name: string; address: string }[] = [];
    for (const [name, ifaces] of Object.entries(os.networkInterfaces())) {
      for (const iface of ifaces ?? []) {
        if (iface.family === "IPv4" && !iface.internal) {
          lanAddresses.push({ name, address: iface.address });
        }
      }
    }
    const tlsStatus = await tlsManager.getStatus({
      enabled: settings.httpsEnabled,
      active: httpsActive,
      lanIpAddress: lanIp(),
      httpsPort,
    });
    const relayStatus = getRemoteRelayStatus();
    const mdnsStatus = getMdnsStatus();
    return {
      ok: true,
      data: buildDiagnostics({
        version: AIRBRIDGE_VERSION,
        platform: adapter.platform,
        port,
        httpsPort,
        lanAddresses,
        chosenLanIp: lanIp(),
        mdns: {
          enabled: mdnsStatus.enabled,
          active: mdnsStatus.active,
          hostname: mdnsStatus.hostname,
          ...(mdnsStatus.error ? { error: mdnsStatus.error } : {}),
        },
        https: {
          enabled: tlsStatus.enabled,
          active: tlsStatus.active,
          hasCert: tlsStatus.hasCert,
          ...(tlsStatus.validTo ? { validTo: tlsStatus.validTo } : {}),
          ...(tlsStatus.restartRequired !== undefined
            ? { restartRequired: tlsStatus.restartRequired }
            : {}),
        },
        relay: {
          enabled: relayStatus.enabled,
          relayUrl: relayStatus.relayUrl,
          senderUrl: relayStatus.senderUrl,
          hasRegisterToken: relayStatus.hasRegisterToken,
          requiresRegisterToken: relayStatus.requiresRegisterToken,
          activeSessionState: relayStatus.activeSession?.state ?? null,
          ...(relayStatus.recentSessions[0]?.lastError
            ? { lastError: relayStatus.recentSessions[0].lastError }
            : {}),
        },
        devices: {
          paired: devices.length,
          online: devices.filter((d) => (sockets.get(d.id)?.size ?? 0) > 0).length,
        },
      }),
    };
  });

  // ---- Đo tốc độ LAN (Round E): paired/localhost, payload trần 8 MiB mỗi
  // chiều, không ghi đĩa, giới hạn lượt để không thành đường xả băng thông.
  const SPEED_TEST_MAX_BYTES = 8 * 1024 * 1024;
  const speedTestHits = new Map<string, number[]>();
  function speedTestRateOk(key: string): boolean {
    const now = Date.now();
    const hits = (speedTestHits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (hits.length >= 12) {
      speedTestHits.set(key, hits);
      return false;
    }
    hits.push(now);
    speedTestHits.set(key, hits);
    return true;
  }
  function clampSpeedBytes(raw: unknown): number {
    const n = typeof raw === "string" ? Number(raw) : NaN;
    if (!Number.isFinite(n)) return SPEED_TEST_MAX_BYTES;
    return Math.max(64 * 1024, Math.min(SPEED_TEST_MAX_BYTES, Math.floor(n)));
  }

  app.get<{ Querystring: { bytes?: string } }>(
    "/api/diagnostics/speed/download",
    async (req, reply) => {
      const auth = requireAuthOrLocalhost(req, reply);
      if (!auth) return reply;
      if (!speedTestRateOk(auth.device?.id ?? req.ip)) {
        return reply.code(429).send({ ok: false, error: "Đo tốc độ quá nhiều lần, chờ một phút rồi thử lại" });
      }
      const total = clampSpeedBytes(req.query?.bytes);
      const chunk = Buffer.alloc(64 * 1024);
      reply.header("content-type", "application/octet-stream");
      reply.header("content-length", String(total));
      reply.header("cache-control", "no-store");
      reply.header("x-content-type-options", "nosniff");
      let sent = 0;
      const stream = new Readable({
        read() {
          if (sent >= total) {
            this.push(null);
            return;
          }
          const n = Math.min(chunk.length, total - sent);
          sent += n;
          this.push(n === chunk.length ? chunk : chunk.subarray(0, n));
        },
      });
      return reply.send(stream);
    },
  );

  app.post("/api/diagnostics/speed/upload", async (req, reply) => {
    const auth = requireAuthOrLocalhost(req, reply);
    if (!auth) return reply;
    // Từ chối sớm (429/413) phải xả body có giới hạn trước khi trả status:
    // đóng socket khi client còn ghi body khiến Windows/Winsock hủy response
    // (ECANCELED/ECONNRESET) thay vì đọc được 413. Đã xác thực + qua rate
    // limit 12 lượt/phút nên trần xả 2x payload tối đa là an toàn.
    if (!speedTestRateOk(auth.device?.id ?? req.ip)) {
      await sendEarlyReject(req, reply, {
        status: 429,
        payload: { ok: false, error: "Đo tốc độ quá nhiều lần, chờ một phút rồi thử lại" },
        maxDrainBytes: SPEED_TEST_MAX_BYTES * 2,
      });
      return reply;
    }
    const declared = Number(req.headers["content-length"] ?? NaN);
    if (Number.isFinite(declared) && declared > SPEED_TEST_MAX_BYTES) {
      await sendEarlyReject(req, reply, {
        status: 413,
        payload: { ok: false, error: "Payload đo tốc độ tối đa 8 MiB" },
        maxDrainBytes: SPEED_TEST_MAX_BYTES * 2,
      });
      return reply;
    }
    let received = 0;
    const body = req.body as AsyncIterable<Buffer> | undefined;
    if (body && typeof body[Symbol.asyncIterator] === "function") {
      for await (const part of body) {
        received += (part as Buffer).length;
        if (received > SPEED_TEST_MAX_BYTES) {
          await sendEarlyReject(req, reply, {
            status: 413,
            payload: { ok: false, error: "Payload đo tốc độ tối đa 8 MiB" },
            maxDrainBytes: SPEED_TEST_MAX_BYTES,
            alreadyReadBytes: received,
          });
          return reply;
        }
      }
    }
    return { ok: true, data: { receivedBytes: received } };
  });

  // ---- Tùy chọn HTTPS mạng nhà (CA cục bộ, mặc định TẮT) ----
  app.get("/api/tls/status", async (req, reply) => {
    if (!requireAuthOrLocalhost(req, reply)) return reply;
    const status = await tlsManager.getStatus({
      enabled: settings.httpsEnabled,
      active: httpsActive,
      lanIpAddress: lanIp(),
      httpsPort,
    });
    return { ok: true, data: status };
  });

  app.post("/api/tls/generate", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ tạo chứng chỉ HTTPS từ máy chủ PC" });
    }
    await tlsManager.generateOrRotate([lanIp()]);
    const status = await tlsManager.getStatus({
      enabled: settings.httpsEnabled,
      active: httpsActive,
      lanIpAddress: lanIp(),
      httpsPort,
    });
    return { ok: true, data: status };
  });

  app.delete("/api/tls/cert", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ xóa chứng chỉ HTTPS từ máy chủ PC" });
    }
    await tlsManager.removeAll();
    if (settings.httpsEnabled) {
      settings = { ...settings, httpsEnabled: false };
      await saveSettings();
      broadcast({ type: "settings", settings });
    }
    const status = await tlsManager.getStatus({
      enabled: settings.httpsEnabled,
      active: httpsActive,
      lanIpAddress: lanIp(),
      httpsPort,
    });
    return { ok: true, data: status };
  });

  app.get("/api/tls/ca-cert", async (req, reply) => {
    if (!requireAuthOrLocalhost(req, reply)) return reply;
    const pem = await tlsManager.readCaCertPem();
    if (!pem) {
      return reply
        .code(404)
        .send({ ok: false, error: "Chưa tạo chứng chỉ CA cục bộ — hãy tạo trong Cài đặt trên PC" });
    }
    void reply.header("Content-Type", "application/x-x509-ca-cert");
    void reply.header("Content-Disposition", 'attachment; filename="airbridge-local-ca.crt"');
    void reply.header("X-Content-Type-Options", "nosniff");
    void reply.header("Cache-Control", "no-store");
    return reply.send(pem);
  });

  // ---- Gửi file khác mạng qua Relay WebSocket tự host mã hóa đầu-cuối (mặc định TẮT, chỉ localhost) ----
  app.get("/api/remote-relay/status", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply
        .code(403)
        .send({ ok: false, error: "Chỉ quản lý tính năng Gửi từ xa ngay trên máy tính chủ" });
    }
    return { ok: true, data: getRemoteRelayStatus() };
  });

  app.put<{
    Body: {
      enabled?: unknown;
      relayUrl?: unknown;
      senderUrl?: unknown;
      registerToken?: unknown;
      clearRegisterToken?: unknown;
    };
  }>("/api/remote-relay/config", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply
        .code(403)
        .send({ ok: false, error: "Chỉ thay đổi cấu hình relay từ xa trên máy tính chủ" });
    }
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return reply.code(400).send({ ok: false, error: "Dữ liệu cấu hình relay không hợp lệ" });
    }
    const nextSettings: AirBridgeSettings = { ...settings };
    if ("enabled" in body) {
      if (typeof body.enabled !== "boolean") {
        return reply.code(400).send({ ok: false, error: "enabled phải là true/false" });
      }
      nextSettings.remoteRelayEnabled = body.enabled;
    }
    if ("relayUrl" in body) {
      if (typeof body.relayUrl !== "string") {
        return reply.code(400).send({ ok: false, error: "Địa chỉ relay phải là chuỗi" });
      }
      const checked = validateRemoteRelayUrl(body.relayUrl);
      if (!checked.ok) return reply.code(400).send({ ok: false, error: checked.error });
      nextSettings.remoteRelayUrl = checked.url;
    }
    if ("senderUrl" in body) {
      if (typeof body.senderUrl !== "string") {
        return reply.code(400).send({ ok: false, error: "Địa chỉ trang gửi phải là chuỗi" });
      }
      const checked = validateRemoteSenderUrl(body.senderUrl);
      if (!checked.ok) return reply.code(400).send({ ok: false, error: checked.error });
      nextSettings.remoteRelaySenderUrl = checked.url;
    }

    let tokenChanged = false;
    if (body.clearRegisterToken === true) {
      remoteRelayRegisterToken = "";
      tokenChanged = true;
    } else if ("registerToken" in body && body.registerToken !== undefined) {
      if (typeof body.registerToken !== "string") {
        return reply.code(400).send({ ok: false, error: "Mã đăng ký relay phải là chuỗi" });
      }
      const trimmed = body.registerToken.trim();
      if (trimmed.length > 0) {
        // eslint-disable-next-line no-control-regex -- kiểm tra ký tự điều khiển trong mã đăng ký
        if (trimmed.length < 16 || trimmed.length > 512 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
          return reply.code(400).send({
            ok: false,
            error: "Mã đăng ký phòng của relay phải dài từ 16 đến 512 ký tự",
          });
        }
        remoteRelayRegisterToken = trimmed;
        tokenChanged = true;
      }
    }

    const wasEnabled = settings.remoteRelayEnabled;
    settings = nextSettings;
    await saveSettings();
    if (tokenChanged) {
      await saveRemoteRelayAuth();
    }
    if (wasEnabled && !settings.remoteRelayEnabled) {
      await remoteRelay.closeActiveSession("disabled_by_owner").catch(() => undefined);
    }
    broadcast({ type: "settings", settings });
    return { ok: true, data: getRemoteRelayStatus() };
  });

  app.post<{ Body?: { label?: unknown; ttlMinutes?: unknown; ttlMs?: unknown } }>(
    "/api/remote-relay/sessions",
    async (req, reply) => {
      if (!isLocalhost(req)) {
        return reply
          .code(403)
          .send({ ok: false, error: "Chỉ tạo phiên QR gửi từ xa trên máy tính chủ" });
      }
      if (!settings.remoteRelayEnabled) {
        return reply.code(403).send({
          ok: false,
          error: "Tính năng Gửi từ xa (khác mạng) đang TẮT — hãy bật trong Cài đặt nâng cao",
        });
      }
      const checkedRelay = validateRemoteRelayUrl(settings.remoteRelayUrl);
      if (!checkedRelay.ok || !checkedRelay.url) {
        return reply.code(400).send({
          ok: false,
          error: "Chưa cấu hình địa chỉ máy chủ relay tự host (wss://...)",
        });
      }
      const requiresToken = remoteRelayRequiresRegisterToken(checkedRelay.url);
      if (requiresToken && remoteRelayRegisterToken.length < 16) {
        return reply.code(400).send({
          ok: false,
          error: "Chưa nhập mã đăng ký phòng (RELAY_REGISTER_TOKEN) của máy chủ relay tự host",
        });
      }
      const checkedSender = validateRemoteSenderUrl(settings.remoteRelaySenderUrl);
      const senderUrl = checkedSender.ok ? checkedSender.url : DEFAULT_REMOTE_SENDER_URL;
      const body = (req.body ?? {}) as { label?: unknown; ttlMinutes?: unknown; ttlMs?: unknown };
      const label = typeof body.label === "string" ? body.label.trim().slice(0, 48) : undefined;
      let ttlMs: number | undefined;
      if (typeof body.ttlMs === "number" && Number.isFinite(body.ttlMs)) {
        ttlMs = Math.max(200, Math.min(15 * 60 * 1000, Math.round(body.ttlMs)));
      } else if (typeof body.ttlMinutes === "number" && Number.isFinite(body.ttlMinutes)) {
        const mins = Math.max(1, Math.min(15, Math.round(body.ttlMinutes)));
        ttlMs = mins * 60 * 1000;
      }

      try {
        const created = await remoteRelay.createSession({
          relayUrl: checkedRelay.url,
          senderUrl,
          // Không bao giờ gửi mã đăng ký tự host đã lưu sang relay công khai mặc định.
          registerToken: requiresToken ? remoteRelayRegisterToken : "",
          ...(label ? { label } : {}),
          ...(ttlMs !== undefined ? { ttlMs } : {}),
        });
        return { ok: true, data: created };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Không kết nối được tới relay tự host";
        logStructuredError(
          req.log,
          {
            event: "remote_relay.create_failed",
            code: "RELAY_CONNECT_FAILED",
            statusCode: 502,
            method: req.method,
            path: req.url,
            reqId: req.id,
            reason: msg,
          },
          "warn",
        );
        return reply.code(502).send({ ok: false, error: msg });
      }
    },
  );

  app.delete("/api/remote-relay/sessions", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply
        .code(403)
        .send({ ok: false, error: "Chỉ đóng phiên gửi từ xa trên máy tính chủ" });
    }
    const closed = await remoteRelay.closeActiveSession("closed_by_owner");
    return { ok: true, data: { closed, status: getRemoteRelayStatus() } };
  });

  // ---- Gửi file từ PC sang iPhone đã ghép (kéo-thả cửa sổ Desktop / Electron / Explorer) ----
  app.post<{
    Querystring: { targetDeviceId?: string; targetDeviceIds?: string };
  }>("/api/desktop/send", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ gửi file từ máy chủ PC" });
    }
    // v1.5 gửi nhiều thiết bị cùng lúc. Ngữ nghĩa chặt (không rơi về broadcast khi sai):
    // - Không gửi đích nào = tất cả thiết bị đã ghép (hành vi cũ).
    // - targetDeviceIds (CSV, header X-Target-Device-Ids hoặc query) = tập đích cụ thể;
    //   rỗng/toàn dấu phẩy = 400; header và query khác nhau = 400; trùng ID tự khử;
    //   tối đa 32 đích; ID không tồn tại = từ chối toàn bộ (404), không gửi một phần.
    // - targetDeviceId đơn (client cũ) vẫn chạy như tập 1 đích.
    const parseIdList = (raw: string): string[] =>
      [...new Set(raw.split(",").map((x) => x.trim()).filter(Boolean))];
    const headerIds =
      typeof req.headers["x-target-device-ids"] === "string"
        ? parseIdList(req.headers["x-target-device-ids"])
        : null;
    const queryIds =
      typeof req.query?.targetDeviceIds === "string" ? parseIdList(req.query.targetDeviceIds) : null;
    const headerSingle =
      typeof req.headers["x-target-device-id"] === "string"
        ? req.headers["x-target-device-id"].trim()
        : "";
    const querySingle =
      typeof req.query?.targetDeviceId === "string" ? req.query.targetDeviceId.trim() : "";
    const singleIds = parseIdList([headerSingle, querySingle].filter(Boolean).join(","));
    if (headerSingle && querySingle && headerSingle !== querySingle) {
      return reply.code(400).send({ ok: false, error: "Thiết bị đích ở header và query không khớp" });
    }
    if (
      headerIds !== null &&
      queryIds !== null &&
      (headerIds.length !== queryIds.length || headerIds.some((id, i) => id !== queryIds[i]))
    ) {
      return reply.code(400).send({ ok: false, error: "Danh sách thiết bị đích ở header và query không khớp" });
    }
    const explicitList = headerIds ?? queryIds;
    if (explicitList !== null && explicitList.length === 0) {
      return reply.code(400).send({ ok: false, error: "Danh sách thiết bị đích rỗng" });
    }
    if (explicitList !== null && singleIds.length > 0 && explicitList.join(",") !== singleIds.join(",")) {
      return reply.code(400).send({ ok: false, error: "Thiết bị đích đơn và danh sách đích không khớp" });
    }
    const requestedIds = explicitList ?? singleIds;
    if (requestedIds.length > 32) {
      return reply.code(400).send({ ok: false, error: "Tối đa 32 thiết bị đích mỗi lần gửi" });
    }
    // Snapshot tập đích trước khi ghi file: thiết bị bị xoá giữa chừng chỉ là no-op WS.
    const targetDevices: StoredDevice[] = [];
    for (const id of requestedIds) {
      const found = devices.find((d) => d.id === id);
      if (!found) {
        return reply.code(404).send({ ok: false, error: "Không tìm thấy thiết bị iPhone đã chọn" });
      }
      targetDevices.push(found);
    }
    const targetDevice = targetDevices.length === 1 ? targetDevices[0] : undefined;

    const uploadRootDir = downloadDir;
    const uploadSettings = { ...settings };
    const saved: TransferItem[] = [];
    for await (const part of req.files()) {
      if (!part.filename) {
        part.file.resume();
        continue;
      }
      const safeName = sanitizeFilename(part.filename);
      const cls = classifyFile(safeName, part.mimetype, uploadSettings.inboxAutoClassify);
      const subdirSegments = computeInboxSubdirSegments(cls.category, {
        autoClassify: uploadSettings.inboxAutoClassify,
        byCategory: uploadSettings.inboxSubfolderByCategory,
        byDate: uploadSettings.inboxSubfolderByDate,
      });
      const destDir = await ensureSafeSubdir(uploadRootDir, subdirSegments);
      const { filePath: dest, handle } = await reserveUniquePath(destDir, safeName);
      activeUploads.add(dest);
      const writeStream = handle.createWriteStream({ highWaterMark: 256 * 1024 });
      const hasher = crypto.createHash("sha256");
      const tap = new Transform({
        highWaterMark: 256 * 1024,
        transform(chunk: Buffer, _enc, cb) {
          hasher.update(chunk);
          cb(null, chunk);
        },
      });
      try {
        await pipeline(part.file, tap, writeStream);
        await new Promise<void>((resolve) => {
          if (writeStream.closed) resolve();
          else {
            writeStream.once("close", () => resolve());
            setTimeout(resolve, 250).unref();
          }
        });
        await handle.close().catch(() => undefined);
      } catch (err) {
        if (!writeStream.destroyed) writeStream.destroy();
        await handle.close().catch(() => undefined);
        activeUploads.delete(dest);
        await fsp.rm(dest, { force: true }).catch(() => undefined);
        throw err;
      }
      activeUploads.delete(dest);
      const ingested = await ingestCommittedFile({
        dest,
        destDir,
        uploadRootDir,
        uploadSettings,
        mime: part.mimetype ?? "",
        sha256: hasher.digest("hex"),
        checksumStatus: "verified",
        from: "Máy tính",
        source: "desktop",
        allowAutoOpen: false,
        ...(targetDevices.length > 0
          ? {
              targetDevices: targetDevices.map((d) => ({ id: d.id, name: d.name })),
              ...(targetDevice
                ? { targetDeviceId: targetDevice.id, targetDeviceName: targetDevice.name }
                : {}),
            }
          : {}),
        req,
      });
      saved.push(...ingested.files);
    }

    if (saved.length === 0) {
      return reply.code(400).send({ ok: false, error: "Chưa chọn file nào để gửi sang iPhone" });
    }
    const effectiveTargets = targetDevices.length > 0 ? targetDevices : devices;
    const targets = effectiveTargets.map((d) => ({
      id: d.id,
      name: d.name,
      online: (sockets.get(d.id)?.size ?? 0) > 0,
    }));
    return {
      ok: true,
      data: {
        files: saved,
        receipt: savedReceipt(saved),
        targetDeviceId: targetDevice?.id ?? null,
        targetDeviceIds: targets.map((t) => t.id),
        targetDeviceName:
          targetDevices.length === 0
            ? "Tất cả thiết bị đã ghép"
            : targetDevices.map((d) => d.name).join(", "),
        targets,
        onlineTargets: targets.filter((t) => t.online).length,
      },
    };
  });

  app.get("/ws", { websocket: true }, (socket, req) => {
    const device = authDevice(req);
    const ws = socket as unknown as SocketLike;
    socketAlive.set(ws, true);
    ws.on("pong", () => socketAlive.set(ws, true));

    if (!device && isLocalhost(req)) {
      const set = sockets.get("__desktop__") ?? new Set<SocketLike>();
      set.add(ws);
      sockets.set("__desktop__", set);
      ws.on("close", () => set.delete(ws));
      return;
    }
    if (!device) {
      ws.close(4401, "unauthorized");
      return;
    }
    const set = sockets.get(device.id) ?? new Set<SocketLike>();
    const wasOnline = set.size > 0;
    set.add(ws);
    sockets.set(device.id, set);
    ws.send(JSON.stringify({ type: "pairing", device: publicDevice(device) } satisfies WsEvent));
    if (!wasOnline) {
      broadcastToDesktop({ type: "presence", deviceId: device.id, online: true });
    }
    ws.on("close", () => {
      set.delete(ws);
      if (set.size === 0) {
        sockets.delete(device.id);
        broadcastToDesktop({ type: "presence", deviceId: device.id, online: false });
      }
    });
  });

  const hasWebDist = Boolean(options.webDist && fs.existsSync(options.webDist));
  if (hasWebDist && options.webDist) {
    await app.register(fastifyStatic, {
      root: options.webDist,
      prefix: "/",
      // Tắt Cache-Control mặc định của `send` (max-age=0 cho mọi file) để
      // setHeaders bên dưới là nguồn duy nhất — nếu không, header của `send`
      // ghi đè sau setHeaders. Xem staticCacheControl.
      cacheControl: false,
      preCompressed: true,
      setHeaders: (res, filePath) => {
        res.setHeader("Cache-Control", staticCacheControl(filePath));
      },
    });
  } else {
    app.get("/", async () => ({
      ok: true,
      data: { name: "AirBridge API", note: "Chưa build web. Chạy pnpm --filter @airbridge/web build" },
    }));
  }
  app.setNotFoundHandler(async (req, reply) => {
    const pathname = normalizedPathname(req.url);
    if (pathname.startsWith("/api/") || pathname === "/ws" || !hasWebDist) {
      return reply.code(404).send({ ok: false, error: "Không thấy đường dẫn" });
    }
    return reply.sendFile("index.html");
  });

  // Cho phép tầng trên (settings v0.3, HTTPS đồng hành, mDNS) tương tác an toàn.
  app.decorate("airbridge", {
    adapter,
    tlsManager,
    remoteRelay,
    getDownloadDir: () => downloadDir,
    getSettings: () => settings,
    getMdnsStatus: () => getMdnsStatus(),
    setDownloadDir: async (dir: string) => {
      const resolved = path.resolve(dir);
      await fsp.mkdir(resolved, { recursive: true });
      downloadDir = resolved;
    },
    setHttpsActive: (active: boolean) => {
      httpsActive = active;
    },
  });

  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    airbridge: {
      adapter: PlatformAdapter;
      tlsManager: LocalTlsManager;
      remoteRelay: RemoteRelayManager;
      getDownloadDir: () => string;
      getSettings: () => AirBridgeSettings;
      getMdnsStatus: () => MdnsStatus;
      setDownloadDir: (dir: string) => Promise<void>;
      setHttpsActive: (active: boolean) => void;
    };
  }
}
