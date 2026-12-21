// AirBridge server: Fastify + WebSocket + multipart + static, cùng cổng 8765.
// createApp() tách khỏi listen để test bằng Vitest/Supertest/inject.
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import websocket from "@fastify/websocket";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import QRCode from "qrcode";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
  /** Chu kỳ poll clipboard hệ thống (ms); 0 = tắt. Mặc định 3000 khi adapter hỗ trợ. */
  clipboardPollMs?: number;
  port?: number;
}

interface StoredDevice extends DeviceInfo {
  tokenHash: string;
}

interface SocketLike {
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  on: (event: "close", listener: () => void) => void;
}

export function lanIp(): string {
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family === "IPv4" && !iface.internal) return iface.address;
    }
  }
  return "127.0.0.1";
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function isLocalhostIp(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

/** Chỉ http/https; chặn javascript:/file:/data: và mọi scheme khác. */
export function parseHttpUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 4096) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed;
}

export async function uniquePath(dir: string, filename: string): Promise<string> {
  // eslint-disable-next-line no-control-regex -- lọc ký tự điều khiển khỏi tên file
  const safe = path.basename(filename).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_") || "file";
  const ext = path.extname(safe);
  const base = safe.slice(0, safe.length - ext.length) || "file";
  let candidate = path.join(dir, safe);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    i += 1;
  }
  return candidate;
}

export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  const adapter = options.adapter ?? createPlatformAdapter();
  const pinTtlMs = options.pinTtlMs ?? 60_000;
  const port = options.port ?? AIRBRIDGE_PORT;
  const devicesFile = path.join(options.dataDir, "devices.json");
  const clipboardFile = path.join(options.dataDir, "clipboard.json");
  const settingsFile = path.join(options.dataDir, "settings.json");
  let downloadDir = options.downloadDir;

  const app = Fastify({
    logger: options.logger
      ? {
          redact: ["req.headers.authorization"],
          serializers: {
            req(req: { method: string; url: string }) {
              return {
                method: req.method,
                url: req.url.replace(/([?&](?:token|pair)=)[^&]+/g, "$1[redacted]"),
              };
            },
          },
        }
      : false,
    bodyLimit: 1024 * 1024,
  });
  await app.register(websocket);
  await app.register(multipart, { limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 20 } });

  await fsp.mkdir(options.dataDir, { recursive: true });
  let settings: AirBridgeSettings = normalizeSettings(await readJson(settingsFile, {}));
  if (settings.downloadDir) downloadDir = settings.downloadDir;
  await fsp.mkdir(downloadDir, { recursive: true }).catch(async () => {
    // Thư mục đã lưu không tạo được (ổ đĩa rút ra...): quay về mặc định, không crash.
    downloadDir = options.downloadDir;
    settings = { ...settings, downloadDir: "" };
    await fsp.mkdir(downloadDir, { recursive: true });
  });

  let devices: StoredDevice[] = await readJson<StoredDevice[]>(devicesFile, []);
  if (!Array.isArray(devices)) devices = [];
  const clipboard = new ClipboardHistory(await readJson(clipboardFile, []));
  let pairing: { pin: string; expiresAt: number; attempts: number } | null = null;
  const sockets = new Map<string, Set<SocketLike>>();

  const saveDevices = (): Promise<void> => writeJsonAtomic(devicesFile, devices);
  const saveSettings = (): Promise<void> => writeJsonAtomic(settingsFile, settings);
  const saveClipboard = (): Promise<void> => writeJsonAtomic(clipboardFile, clipboard.list());

  function isLocalhost(req: FastifyRequest): boolean {
    return isLocalhostIp(req.ip);
  }

  function authDevice(req: FastifyRequest): StoredDevice | null {
    const header = req.headers.authorization;
    const query = req.query as { token?: string } | undefined;
    const allowQuery = req.url.startsWith("/ws") || /^\/api\/files\//.test(req.url);
    const token =
      header?.startsWith("Bearer ") ? header.slice(7) : allowQuery ? query?.token : undefined;
    if (!token) return null;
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

  function publicDevice(d: StoredDevice): DeviceInfo {
    return { id: d.id, name: d.name, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt };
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
  app.addHook("onClose", async () => {
    if (pollTimer) clearInterval(pollTimer);
  });

  app.get("/api/health", async () => ({
    ok: true,
    data: { name: "AirBridge", version: AIRBRIDGE_VERSION, port, platform: adapter.platform },
  }));

  app.post("/api/pairing/create", async (req, reply) => {
    if (!isLocalhost(req))
      return reply.code(403).send({ ok: false, error: "Chỉ tạo PIN từ máy chủ" });
    const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    pairing = { pin, expiresAt: Date.now() + pinTtlMs, attempts: 0 };
    const pairUrl = `http://${lanIp()}:${port}/?pair=${pin}`;
    const qrDataUrl = await QRCode.toDataURL(pairUrl, { width: 320, margin: 1 });
    return { ok: true, data: { pin, expiresAt: pairing.expiresAt, pairUrl, qrDataUrl } };
  });

  app.post<{ Body: { pin?: string; deviceName?: string } }>(
    "/api/pairing/verify",
    async (req, reply) => {
      const { pin, deviceName } = req.body ?? {};
      if (!pairing || Date.now() > pairing.expiresAt) {
        pairing = null;
        return reply.code(410).send({ ok: false, error: "PIN đã hết hạn, tạo PIN mới trên PC" });
      }
      if (!pin || pin !== pairing.pin) {
        pairing.attempts += 1;
        if (pairing.attempts >= 5) {
          pairing = null;
          return reply
            .code(429)
            .send({ ok: false, error: "Sai PIN quá 5 lần, PIN đã bị hủy. Tạo PIN mới trên PC" });
        }
        return reply.code(401).send({ ok: false, error: "PIN không đúng" });
      }
      if (deviceName !== undefined && typeof deviceName !== "string") {
        return reply.code(400).send({ ok: false, error: "Tên thiết bị không hợp lệ" });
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
    const saved: TransferItem[] = [];
    for await (const part of req.files()) {
      const dest = await uniquePath(downloadDir, part.filename);
      await pipeline(part.file, fs.createWriteStream(dest));
      if (part.file.truncated) {
        await fsp.rm(dest, { force: true });
        void reply
          .code(413)
          .send({ ok: false, error: `File ${part.filename} vượt giới hạn dung lượng` });
        return null;
      }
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
        const jpgDest = await uniquePath(downloadDir, jpgName);
        try {
          const size = await convertHeicFileToJpeg(dest, jpgDest);
          const jpgStat = await fsp.stat(jpgDest);
          const jpgItem: TransferItem = {
            name: path.basename(jpgDest),
            size,
            mtime: jpgStat.mtime.toISOString(),
            convertedFrom: item.name,
          };
          saved.push(jpgItem);
          broadcast({ type: "upload", file: jpgItem, from: device.name }, device.id);
        } catch (err) {
          await fsp.rm(jpgDest, { force: true });
          item.conversionError = err instanceof Error ? err.message : String(err);
        }
      }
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
      const stat = await fsp.stat(path.join(downloadDir, name)).catch(() => null);
      if (stat?.isFile()) items.push({ name, size: stat.size, mtime: stat.mtime.toISOString() });
    }
    items.sort((a, b) => b.mtime.localeCompare(a.mtime));
    return { ok: true, data: items };
  });

  app.get<{ Params: { filename: string } }>("/api/files/:filename", async (req, reply) => {
    if (!requireAuth(req, reply)) return reply;
    const safe = path.basename(req.params.filename);
    const filePath = path.join(downloadDir, safe);
    if (!filePath.startsWith(downloadDir + path.sep)) {
      return reply.code(400).send({ ok: false, error: "Tên file không hợp lệ" });
    }
    const stat = await fsp.stat(filePath).catch(() => null);
    if (!stat?.isFile()) return reply.code(404).send({ ok: false, error: "Không thấy file" });
    const range = req.headers.range;
    void reply.header(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(safe)}`,
    );
    void reply.header("Accept-Ranges", "bytes");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) return reply.code(416).send({ ok: false, error: "Range không hợp lệ" });
      const start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2] || 0));
      const end =
        match[1] && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start > end || start >= stat.size)
        return reply.code(416).send({ ok: false, error: "Range ngoài file" });
      void reply.code(206);
      void reply.header("Content-Range", `bytes ${start}-${end}/${stat.size}`);
      void reply.header("Content-Length", String(end - start + 1));
      return reply.send(fs.createReadStream(filePath, { start, end }));
    }
    void reply.header("Content-Length", String(stat.size));
    return reply.send(fs.createReadStream(filePath));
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
      device?.id,
    );
    return { ok: true, data: { ...result.item, deduped: result.deduped, systemClipboard: result.system } };
  });

  app.get("/api/clipboard", async (req, reply) => {
    if (!authDevice(req) && !isLocalhost(req)) {
      return reply
        .code(401)
        .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
    }
    return {
      ok: true,
      data: { items: clipboard.list(), text: clipboard.latest()?.text ?? "" },
    };
  });

  // Kéo clipboard hệ thống của PC vào lịch sử (PC -> iPhone theo yêu cầu).
  app.post("/api/clipboard/pull", async (req, reply) => {
    if (!authDevice(req) && !isLocalhost(req)) {
      return reply
        .code(401)
        .send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
    }
    const read = await adapter.readClipboard();
    if (!read.ok) {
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
    // Adapter không mở được (vd Linux/CI không có xdg-open): phát cho trang desktop mở.
    broadcast({ type: "open-link", url, from });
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
      },
    };
  });

  app.put<{ Body: unknown }>("/api/settings", async (req, reply) => {
    if (!isLocalhost(req)) {
      return reply.code(403).send({ ok: false, error: "Chỉ sửa cài đặt từ máy chủ" });
    }
    const result = applySettingsPatch(settings, req.body);
    if (!result.ok) return reply.code(400).send({ ok: false, error: result.error });
    const nextDir = result.settings.downloadDir || options.downloadDir;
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
    set.add(ws);
    sockets.set(device.id, set);
    ws.send(JSON.stringify({ type: "pairing", device: publicDevice(device) } satisfies WsEvent));
    ws.on("close", () => set.delete(ws));
  });

  if (options.webDist && fs.existsSync(options.webDist)) {
    await app.register(fastifyStatic, { root: options.webDist, prefix: "/" });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/ws")) {
        return reply.code(404).send({ ok: false, error: "Không thấy đường dẫn" });
      }
      return reply.sendFile("index.html");
    });
  } else {
    app.get("/", async () => ({
      ok: true,
      data: { name: "AirBridge API", note: "Chưa build web. Chạy pnpm --filter @airbridge/web build" },
    }));
  }

  // Cho phép tầng trên (settings v0.3) đổi thư mục nhận an toàn.
  app.decorate("airbridge", {
    adapter,
    getDownloadDir: () => downloadDir,
    getSettings: () => settings,
    setDownloadDir: async (dir: string) => {
      await fsp.mkdir(dir, { recursive: true });
      downloadDir = dir;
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
