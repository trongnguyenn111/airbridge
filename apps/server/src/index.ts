import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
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
import { fileURLToPath } from "node:url";
import type { ClipboardItem, DeviceInfo, TransferItem, WsEvent } from "@airbridge/shared";
import { AIRBRIDGE_PORT } from "@airbridge/shared";

const PORT = Number(process.env.AIRBRIDGE_PORT ?? AIRBRIDGE_PORT);
const HOST = process.env.AIRBRIDGE_HOST ?? "0.0.0.0";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DATA_DIR = process.env.AIRBRIDGE_DATA_DIR ?? path.join(ROOT, "data");
const DEVICES_FILE = path.join(DATA_DIR, "devices.json");
const DOWNLOAD_DIR =
  process.env.AIRBRIDGE_DOWNLOAD_DIR ?? path.join(os.homedir(), "Downloads", "AirBridge");
const WEB_DIST = path.join(ROOT, "apps", "web", "dist");
const PIN_TTL_MS = 60_000;
const MAX_CLIPBOARD = 50;

interface StoredDevice extends DeviceInfo {
  tokenHash: string;
}

const app = Fastify({
  logger: {
    redact: ["req.headers.authorization"],
    serializers: {
      req(req: { method: string; url: string }) {
        return { method: req.method, url: req.url.replace(/([?&](?:token|pair)=)[^&]+/g, "$1[redacted]") };
      },
    },
  },
  bodyLimit: 1024 * 1024,
});
await app.register(websocket);
await app.register(multipart, { limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 20 } });

await fsp.mkdir(DATA_DIR, { recursive: true });
await fsp.mkdir(DOWNLOAD_DIR, { recursive: true });

let devices: StoredDevice[] = [];
try {
  devices = JSON.parse(await fsp.readFile(DEVICES_FILE, "utf8")) as StoredDevice[];
} catch {
  devices = [];
}
let pairing: { pin: string; expiresAt: number; attempts: number } | null = null;
const clipboard: ClipboardItem[] = [];
const sockets = new Map<string, Set<{ send: (data: string) => void; close: () => void }>>();

async function saveDevices(): Promise<void> {
  const tmp = `${DEVICES_FILE}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(devices, null, 2));
  await fsp.rename(tmp, DEVICES_FILE);
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function lanIp(): string {
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family === "IPv4" && !iface.internal) return iface.address;
    }
  }
  return "127.0.0.1";
}

function isLocalhost(req: FastifyRequest): boolean {
  const ip = req.ip;
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function authDevice(req: FastifyRequest): StoredDevice | null {
  const header = req.headers.authorization;
  const query = req.query as { token?: string } | undefined;
  const allowQuery = req.url.startsWith("/ws") || /^\/api\/files\//.test(req.url);
  const token = header?.startsWith("Bearer ") ? header.slice(7) : allowQuery ? query?.token : undefined;
  if (!token) return null;
  const hash = hashToken(token);
  const device = devices.find((d) => d.tokenHash.length === hash.length && crypto.timingSafeEqual(Buffer.from(d.tokenHash), Buffer.from(hash)));
  if (device) device.lastSeenAt = new Date().toISOString();
  return device ?? null;
}

function requireAuth(req: FastifyRequest, reply: FastifyReply): StoredDevice | null {
  const device = authDevice(req);
  if (!device) {
    void reply.code(401).send({ ok: false, error: "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi" });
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

async function uniquePath(dir: string, filename: string): Promise<string> {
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

app.get("/api/health", async () => ({ ok: true, data: { name: "AirBridge", version: "0.1.0", port: PORT } }));

app.post("/api/pairing/create", async (req, reply) => {
  if (!isLocalhost(req)) return reply.code(403).send({ ok: false, error: "Chỉ tạo PIN từ máy chủ" });
  const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  pairing = { pin, expiresAt: Date.now() + PIN_TTL_MS, attempts: 0 };
  const pairUrl = `http://${lanIp()}:${PORT}/?pair=${pin}`;
  const qrDataUrl = await QRCode.toDataURL(pairUrl, { width: 320, margin: 1 });
  return { ok: true, data: { pin, expiresAt: pairing.expiresAt, pairUrl, qrDataUrl } };
});

app.post<{ Body: { pin?: string; deviceName?: string } }>("/api/pairing/verify", async (req, reply) => {
  const { pin, deviceName } = req.body ?? {};
  if (!pairing || Date.now() > pairing.expiresAt) {
    pairing = null;
    return reply.code(410).send({ ok: false, error: "PIN đã hết hạn, tạo PIN mới trên PC" });
  }
  if (!pin || pin !== pairing.pin) {
    pairing.attempts += 1;
    if (pairing.attempts >= 5) {
      pairing = null;
      return reply.code(429).send({ ok: false, error: "Sai PIN quá 5 lần, PIN đã bị hủy. Tạo PIN mới trên PC" });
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
});

app.get("/api/status", async (req, reply) => {
  const device = requireAuth(req, reply);
  if (!device) return reply;
  return {
    ok: true,
    data: { paired: true, deviceName: device.name, serverName: os.hostname(), downloadDir: DOWNLOAD_DIR },
  };
});

app.get("/api/devices", async (req, reply) => {
  if (!isLocalhost(req)) return reply.code(403).send({ ok: false, error: "Chỉ xem thiết bị từ máy chủ" });
  return { ok: true, data: devices.map(publicDevice) };
});

app.delete<{ Params: { id: string } }>("/api/devices/:id", async (req, reply) => {
  if (!isLocalhost(req)) return reply.code(403).send({ ok: false, error: "Chỉ thu hồi từ máy chủ" });
  const before = devices.length;
  devices = devices.filter((d) => d.id !== req.params.id);
  if (devices.length === before) return reply.code(404).send({ ok: false, error: "Không thấy thiết bị" });
  await saveDevices();
  for (const socket of sockets.get(req.params.id) ?? []) {
    try {
      socket.send(JSON.stringify({ type: "revoke", deviceId: req.params.id } satisfies WsEvent));
      socket.close();
    } catch {
      /* đã đóng */
    }
  }
  sockets.delete(req.params.id);
  return { ok: true, data: { revoked: req.params.id } };
});

app.post("/api/upload", async (req, reply) => {
  const device = requireAuth(req, reply);
  if (!device) return reply;
  const saved: TransferItem[] = [];
  for await (const part of req.files()) {
    const dest = await uniquePath(DOWNLOAD_DIR, part.filename);
    await pipeline(part.file, fs.createWriteStream(dest));
    if (part.file.truncated) {
      await fsp.rm(dest, { force: true });
      return reply.code(413).send({ ok: false, error: `File ${part.filename} vượt giới hạn dung lượng` });
    }
    const stat = await fsp.stat(dest);
    const item: TransferItem = { name: path.basename(dest), size: stat.size, mtime: stat.mtime.toISOString() };
    saved.push(item);
    broadcast({ type: "upload", file: item, from: device.name }, device.id);
  }
  if (saved.length === 0) return reply.code(400).send({ ok: false, error: "Không có file nào được gửi" });
  return { ok: true, data: { files: saved } };
});

app.get("/api/files", async (req, reply) => {
  if (!requireAuth(req, reply)) return reply;
  const names = await fsp.readdir(DOWNLOAD_DIR).catch(() => [] as string[]);
  const items: TransferItem[] = [];
  for (const name of names) {
    const stat = await fsp.stat(path.join(DOWNLOAD_DIR, name)).catch(() => null);
    if (stat?.isFile()) items.push({ name, size: stat.size, mtime: stat.mtime.toISOString() });
  }
  items.sort((a, b) => b.mtime.localeCompare(a.mtime));
  return { ok: true, data: items };
});

app.get<{ Params: { filename: string } }>("/api/files/:filename", async (req, reply) => {
  if (!requireAuth(req, reply)) return reply;
  const safe = path.basename(req.params.filename);
  const filePath = path.join(DOWNLOAD_DIR, safe);
  if (!filePath.startsWith(DOWNLOAD_DIR + path.sep)) {
    return reply.code(400).send({ ok: false, error: "Tên file không hợp lệ" });
  }
  const stat = await fsp.stat(filePath).catch(() => null);
  if (!stat?.isFile()) return reply.code(404).send({ ok: false, error: "Không thấy file" });
  const range = req.headers.range;
  void reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(safe)}`);
  void reply.header("Accept-Ranges", "bytes");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) return reply.code(416).send({ ok: false, error: "Range không hợp lệ" });
    const start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2] || 0));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) return reply.code(416).send({ ok: false, error: "Range ngoài file" });
    void reply.code(206);
    void reply.header("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    void reply.header("Content-Length", String(end - start + 1));
    return reply.send(fs.createReadStream(filePath, { start, end }));
  }
  void reply.header("Content-Length", String(stat.size));
  return reply.send(fs.createReadStream(filePath));
});

app.post<{ Body: { text?: string } }>("/api/clipboard", async (req, reply) => {
  const device = requireAuth(req, reply);
  if (!device) return reply;
  const text = req.body?.text;
  if (typeof text !== "string" || text.length === 0) {
    return reply.code(400).send({ ok: false, error: "Thiếu nội dung văn bản" });
  }
  const item: ClipboardItem = { text: text.slice(0, 100_000), at: new Date().toISOString(), from: device.name };
  clipboard.unshift(item);
  clipboard.splice(MAX_CLIPBOARD);
  broadcast({ type: "clipboard", item }, device.id);
  return { ok: true, data: item };
});

app.get("/api/clipboard", async (req, reply) => {
  if (!requireAuth(req, reply)) return reply;
  return { ok: true, data: { items: clipboard, text: clipboard[0]?.text ?? "" } };
});

app.post<{ Body: { url?: string } }>("/api/open-link", async (req, reply) => {
  const device = requireAuth(req, reply);
  if (!device) return reply;
  const url = req.body?.url ?? "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return reply.code(400).send({ ok: false, error: "Link không hợp lệ" });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return reply.code(400).send({ ok: false, error: "Chỉ mở link http/https" });
  }
  // v0.1: phát sự kiện cho trang desktop mở link; mở trực tiếp trên Windows thuộc v1.0 Tauri.
  broadcast({ type: "open-link", url: parsed.toString(), from: device.name });
  return { ok: true, data: { url: parsed.toString(), note: "Đã gửi tới trang desktop để mở" } };
});

app.get("/ws", { websocket: true }, (socket, req) => {
  const device = authDevice(req);
  if (!device && isLocalhost(req)) {
    // Trang desktop trên chính máy chủ: nhận sự kiện (mở link, file mới) không cần token.
    const set = sockets.get("__desktop__") ?? new Set();
    set.add(socket);
    sockets.set("__desktop__", set);
    socket.on("close", () => set.delete(socket));
    return;
  }
  if (!device) {
    socket.close(4401, "unauthorized");
    return;
  }
  const set = sockets.get(device.id) ?? new Set();
  set.add(socket);
  sockets.set(device.id, set);
  socket.send(JSON.stringify({ type: "pairing", device: publicDevice(device) } satisfies WsEvent));
  socket.on("close", () => set.delete(socket));
});

if (fs.existsSync(WEB_DIST)) {
  await app.register(fastifyStatic, { root: WEB_DIST, prefix: "/" });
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

await app.listen({ port: PORT, host: HOST });
app.log.info(`AirBridge chạy tại http://${lanIp()}:${PORT} (desktop: /desktop) — file nhận tại ${DOWNLOAD_DIR}`);
