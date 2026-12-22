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
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type {
  AirBridgeSettings,
  ClipboardSource,
  DeviceInfo,
  RemoteAction,
  TransferItem,
  WsEvent,
} from "@airbridge/shared";
import { AIRBRIDGE_PORT, AIRBRIDGE_VERSION, REMOTE_ACTIONS } from "@airbridge/shared";
import { ClipboardHistory } from "./clipboard.js";
import { convertHeicFileToJpeg, isHeicFilename } from "./heic.js";
import { buildLoggerOptions, logStructuredError, type LogStream } from "./logger.js";
import { applySettingsPatch, normalizeSettings } from "./settings.js";
import { createPlatformAdapter, type PlatformAdapter } from "./platform.js";
import { readJson, writeJsonAtomic } from "./store.js";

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
  port?: number;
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
function localAddresses(): Set<string> {
  const set = new Set<string>(["127.0.0.1", "::1", "localhost"]);
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) set.add(iface.address.toLowerCase());
  }
  const hostname = os.hostname().toLowerCase();
  if (hostname) {
    set.add(hostname);
    set.add(`${hostname}.local`);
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
  const devicesFile = path.join(options.dataDir, "devices.json");
  const clipboardFile = path.join(options.dataDir, "clipboard.json");
  const settingsFile = path.join(options.dataDir, "settings.json");
  let downloadDir = options.downloadDir;

  const app = Fastify({
    logger: buildLoggerOptions(Boolean(options.logger), options.logStream),
    bodyLimit: 1024 * 1024,
    // Không áp trần tổng thời gian request 5 phút mặc định của Node để upload/download file lớn
    // nhiều GB qua Wi-Fi không bị cắt ngang; vẫn giữ headersTimeout chống slowloris và có
    // watchdog uploadIdleTimeoutMs riêng khi kết nối đứng im.
    requestTimeout: 0,
  });
  app.server.headersTimeout = 60_000;
  await app.register(websocket);
  await app.register(multipart, { limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 20 } });

  // Chống trang web lạ gọi vào AirBridge trên máy này (CSRF / DNS rebinding):
  // - Origin (trình duyệt luôn gửi khi POST/WebSocket) phải cùng Host.
  // - Request từ localhost (được hưởng quyền chủ máy) phải mang Host là địa chỉ
  //   của chính máy này, không phải tên miền lạ trỏ về 127.0.0.1.
  // Shortcuts/app native không gửi Origin nên không bị ảnh hưởng.
  const ownHosts = localAddresses();
  app.addHook("onRequest", async (req, reply) => {
    const pathname = req.url.split("?")[0] ?? "";
    if (!pathname.startsWith("/api/") && pathname !== "/ws") return;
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

  await fsp.mkdir(options.dataDir, { recursive: true });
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

  function isLocalhost(req: FastifyRequest): boolean {
    return isLocalhostIp(req.ip);
  }

  function authDevice(req: FastifyRequest): StoredDevice | null {
    const header = req.headers.authorization;
    const query = req.query as { token?: string } | undefined;
    // Token qua query chỉ cho WebSocket và tải file (thẻ <a> không gửi được header).
    const pathname = req.url.split("?")[0] ?? "";
    const allowQuery = pathname === "/ws" || pathname.startsWith("/api/files/");
    const token =
      header?.startsWith("Bearer ") ? header.slice(7) : allowQuery ? query?.token : undefined;
    if (!token || token.length > 128) return null;
    const hash = hashToken(token);
    const device = devices.find(
      (d) =>
        d.tokenHash.length === hash.length &&
        crypto.timingSafeEqual(Buffer.from(d.tokenHash), Buffer.from(hash)),
    );
    if (device) device.lastSeenAt = new Date().toISOString();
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
  });
  app.addHook("onClose", async () => {
    if (pollTimer) clearInterval(pollTimer);
    if (wsHeartbeatTimer) clearInterval(wsHeartbeatTimer);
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
    const qrDataUrl = await QRCode.toDataURL(pairUrl, { width: 320, margin: 1 });
    return {
      ok: true,
      data: { pin, expiresAt: pairing.expiresAt, ttlMs: pinTtlMs, pairUrl, qrDataUrl },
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
        },
      };
    }
    const device = requireAuth(req, reply);
    if (!device) return reply;
    return {
      ok: true,
      data: {
        paired: true,
        deviceName: device.name,
        serverName: os.hostname(),
        downloadDir,
        version: AIRBRIDGE_VERSION,
        platform: adapter.platform,
        lanUrl: `http://${lanIp()}:${port}`,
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

  interface UploadOutcome {
    files: TransferItem[];
  }

  async function handleUpload(
    req: FastifyRequest,
    reply: FastifyReply,
    device: StoredDevice,
    kind: "upload" | "camera",
  ): Promise<UploadOutcome | null> {
    const targetDir = downloadDir;
    const saved: TransferItem[] = [];
    const writtenDests: string[] = [];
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
      const copy = writtenDests.splice(0, writtenDests.length);
      for (const dest of copy) {
        await closeAndRemove(dest);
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

    try {
      for await (const part of req.files()) {
        armIdleTimer();
        if (abortController.signal.aborted || req.raw.aborted) {
          part.file.resume();
          throw new Error("UPLOAD_ABORTED");
        }
        if (!part.filename) {
          // Bắt buộc xả luồng part rỗng để busboy không bị treo khi bỏ qua.
          part.file.resume();
          continue;
        }
        const { filePath: dest, handle } = await reserveUniquePath(targetDir, part.filename);
        activeUploads.add(dest);
        writtenDests.push(dest);
        const writeStream = handle.createWriteStream({ highWaterMark: 256 * 1024 });
        const idleTap = new Transform({
          highWaterMark: 256 * 1024,
          transform(chunk, _encoding, callback) {
            armIdleTimer();
            callback(null, chunk);
          },
        });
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
        } catch (err) {
          // Hủy upload / mất kết nối giữa chừng / lỗi đĩa: đóng handle và xóa file dở.
          await closeAndRemove(dest, handle, writeStream);
          const idx = writtenDests.indexOf(dest);
          if (idx >= 0) writtenDests.splice(idx, 1);
          throw err;
        }
        if (abortController.signal.aborted || req.raw.aborted) {
          await cleanupAllWritten();
          throw new Error("UPLOAD_ABORTED");
        }
        if (part.file.truncated) {
          await cleanupAllWritten();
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
          void reply
            .code(413)
            .send({ ok: false, error: `File ${part.filename} vượt giới hạn dung lượng` });
          return null;
        }
      }

      // Kiểm tra lần cuối sau khi busboy kết thúc toàn bộ multipart boundary.
      if (abortController.signal.aborted || req.raw.aborted) {
        await cleanupAllWritten();
        throw new Error("UPLOAD_ABORTED");
      }

      // Đã nhận trọn dữ liệu upload; tắt watchdog trước bước chuyển HEIC (CPU).
      clearIdleTimer();

      for (const dest of writtenDests) {
        activeUploads.delete(dest);
        const stat = await fsp.stat(dest);
        const item: TransferItem = {
          name: path.basename(dest),
          size: stat.size,
          mtime: stat.mtime.toISOString(),
        };
        saved.push(item);
        broadcast(
          kind === "camera"
            ? { type: "camera", file: item, from: device.name }
            : { type: "upload", file: item, from: device.name },
          device.id,
        );
        // HEIC/HEIF -> JPG tự động (giữ cả gốc; lỗi thì giữ gốc + ghi conversionError).
        if (settings.heicConvert && isHeicFilename(item.name)) {
          const jpgName = item.name.replace(/\.(heic|heif)$/i, ".jpg");
          const reserved = await reserveUniquePath(targetDir, jpgName);
          await reserved.handle.close();
          try {
            const size = await convertHeicFileToJpeg(dest, reserved.filePath);
            const jpgStat = await fsp.stat(reserved.filePath);
            const jpgItem: TransferItem = {
              name: path.basename(reserved.filePath),
              size,
              mtime: jpgStat.mtime.toISOString(),
              convertedFrom: item.name,
            };
            saved.push(jpgItem);
            broadcast({ type: "upload", file: jpgItem, from: device.name }, device.id);
          } catch (err) {
            await fsp.rm(reserved.filePath, { force: true });
            item.conversionError = err instanceof Error ? err.message : String(err);
            logStructuredError(
              req.log,
              {
                event: "upload.heic_failed",
                code: "HEIC_CONVERT_ERROR",
                method: req.method,
                path: req.url,
                reqId: req.id,
                reason: item.conversionError,
              },
              "warn",
            );
          }
        }
      }
      writtenDests.length = 0;
    } catch (err) {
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
        }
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
        }
        return null;
      }
      if (reply.sent) return null;
      const code = (err as { code?: string }).code ?? "";
      if (code === "FST_REQ_FILE_TOO_LARGE") {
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
        void reply.code(413).send({ ok: false, error: "File vượt giới hạn dung lượng" });
      } else if (code === "FST_FILES_LIMIT" || code === "FST_PARTS_LIMIT") {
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
        void reply.code(400).send({ ok: false, error: "Gửi quá nhiều file trong một lần (tối đa 20)" });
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

  app.post("/api/upload", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const outcome = await handleUpload(req, reply, device, "upload");
    if (!outcome) return reply;
    return { ok: true, data: { files: outcome.files } };
  });

  app.get("/api/files", async (req, reply) => {
    if (!requireAuth(req, reply)) return reply;
    const names = await fsp.readdir(downloadDir).catch(() => [] as string[]);
    const items: TransferItem[] = [];
    for (const name of names) {
      const fullPath = path.join(downloadDir, name);
      if (activeUploads.has(fullPath)) continue;
      // lstat: không liệt kê symlink (có thể trỏ ra ngoài thư mục nhận).
      const stat = await fsp.lstat(fullPath).catch(() => null);
      if (stat?.isFile()) items.push({ name, size: stat.size, mtime: stat.mtime.toISOString() });
    }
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
      if (activeUploads.has(filePath)) {
        return reply.code(404).send({ ok: false, error: "Không thấy file" });
      }
      // lstat + realpath: symlink trong thư mục nhận không được trỏ ra ngoài.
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

      void reply.header(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(safe)}`,
      );
      void reply.header("X-Content-Type-Options", "nosniff");
      void reply.header("Accept-Ranges", "bytes");
      void reply.header("ETag", etag);
      void reply.header("Last-Modified", lastModified);
      void reply.header("Cache-Control", "private, no-cache");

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
          void reply.code(206);
          void reply.header("Content-Range", `bytes ${start}-${end}/${stat.size}`);
          void reply.header("Content-Length", String(end - start + 1));
          if (req.method === "HEAD") return reply.send(null);
          return sendDownloadStream(reply, filePath, { start, end });
        }
      }
      void reply.header("Content-Length", String(stat.size));
      if (req.method === "HEAD") return reply.send(null);
      return sendDownloadStream(reply, filePath);
    },
  });

  async function pushClipboard(
    text: string,
    from: string,
    source: ClipboardSource,
    exceptDeviceId?: string,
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
    }
    return { item, deduped, system };
  }

  app.post<{ Body: { text?: string } }>("/api/clipboard", async (req, reply) => {
    const device = authDevice(req);
    if (!device && !isLocalhost(req)) {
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
    const result = await pushClipboard(
      text,
      device?.name ?? "Máy tính",
      device ? "device" : "desktop",
      device ? device.id : "__desktop__",
    );
    return { ok: true, data: { ...result.item, deduped: result.deduped, systemClipboard: result.system } };
  });

  app.get<{ Querystring: { q?: string } }>("/api/clipboard", async (req, reply) => {
    if (!authDevice(req) && !isLocalhost(req)) {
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
    if (!authDevice(req) && !isLocalhost(req)) {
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
    return {
      ok: true,
      data: {
        url: result.url,
        openedVia: result.openedVia,
        note:
          result.openedVia === "system"
            ? "Đã mở trên máy tính"
            : "Đã gửi tới trang desktop để mở",
      },
    };
  });

  // Instant Camera-to-PC: chụp trên iPhone gửi thẳng lên PC.
  app.post("/api/camera", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const outcome = await handleUpload(req, reply, device, "camera");
    if (!outcome) return reply;
    return { ok: true, data: { files: outcome.files } };
  });

  // ---- Cài đặt: xem cần auth/localhost, sửa chỉ localhost (chủ máy) ----
  app.get("/api/settings", async (req, reply) => {
    if (!authDevice(req) && !isLocalhost(req)) {
      return reply
        .code(401)
        .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
    }
    return {
      ok: true,
      data: {
        settings,
        effectiveDownloadDir: downloadDir,
        version: AIRBRIDGE_VERSION,
        platform: adapter.platform,
        serverName: os.hostname(),
        devices: devices.length,
        lanUrl: `http://${lanIp()}:${port}`,
      },
    };
  });

  app.put<{ Body: unknown }>("/api/settings", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ sửa cài đặt từ máy chủ" });
    }
    const result = applySettingsPatch(settings, req.body);
    if (!result.ok) return reply.code(400).send({ ok: false, error: result.error });
    const nextDir = path.resolve(result.settings.downloadDir || options.downloadDir);
    try {
      await fsp.mkdir(nextDir, { recursive: true });
    } catch {
      return reply.code(400).send({ ok: false, error: "Không tạo được thư mục nhận đã chọn" });
    }
    settings = result.settings;
    downloadDir = nextDir;
    await saveSettings();
    broadcast({ type: "settings", settings });
    return { ok: true, data: { settings, effectiveDownloadDir: downloadDir } };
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

  // ---- Remote mini: âm lượng/media/khóa máy, công tắc quyền mặc định TẮT ----
  app.post<{ Body: { action?: string } }>("/api/remote", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const action = req.body?.action;
    if (!action || !REMOTE_ACTIONS.includes(action as RemoteAction)) {
      return reply.code(400).send({ ok: false, error: "Hành động điều khiển không hợp lệ" });
    }
    if (!settings.remoteEnabled) {
      return reply
        .code(403)
        .send({ ok: false, error: "Điều khiển từ xa đang tắt. Bật trong Cài đặt trên PC." });
    }
    const result = await adapter.remote(action as RemoteAction);
    if (!result.ok) {
      if (!result.unsupported) {
        logStructuredError(
          req.log,
          {
            event: "adapter.failed",
            code: "REMOTE_ERROR",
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
        .send({ ok: false, error: result.error ?? "Điều khiển thất bại", unsupported: Boolean(result.unsupported) });
    }
    return { ok: true, data: { action } };
  });

  // ---- API cho iOS Shortcuts: Bearer token, JSON gọn (không bọc data) ----
  app.post("/api/shortcuts/upload", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const outcome = await handleUpload(req, reply, device, "upload");
    if (!outcome) return reply;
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
    return { ok: true, url: result.url, openedVia: result.openedVia };
  });

  app.post("/api/shortcuts/camera", async (req, reply) => {
    const device = requireAuth(req, reply);
    if (!device) return reply;
    const outcome = await handleUpload(req, reply, device, "camera");
    if (!outcome) return reply;
    const first = outcome.files[0];
    return { ok: true, file: first?.name ?? "", size: first?.size ?? 0, files: outcome.files };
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
    await app.register(fastifyStatic, { root: options.webDist, prefix: "/" });
  } else {
    app.get("/", async () => ({
      ok: true,
      data: { name: "AirBridge API", note: "Chưa build web. Chạy pnpm --filter @airbridge/web build" },
    }));
  }
  app.setNotFoundHandler(async (req, reply) => {
    const pathname = req.url.split("?")[0] ?? "";
    if (pathname.startsWith("/api/") || pathname === "/ws" || !hasWebDist) {
      return reply.code(404).send({ ok: false, error: "Không thấy đường dẫn" });
    }
    return reply.sendFile("index.html");
  });

  // Cho phép tầng trên (settings v0.3) đổi thư mục nhận an toàn.
  app.decorate("airbridge", {
    adapter,
    getDownloadDir: () => downloadDir,
    getSettings: () => settings,
    setDownloadDir: async (dir: string) => {
      const resolved = path.resolve(dir);
      await fsp.mkdir(resolved, { recursive: true });
      downloadDir = resolved;
    },
  });

  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    airbridge: {
      adapter: PlatformAdapter;
      getDownloadDir: () => string;
      getSettings: () => AirBridgeSettings;
      setDownloadDir: (dir: string) => Promise<void>;
    };
  }
}
