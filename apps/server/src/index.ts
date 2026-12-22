// Điểm khởi động AirBridge server (bản chạy thật trên PC).
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIRBRIDGE_PORT } from "@airbridge/shared";
import { createApp, lanIp } from "./app.js";
import { createPlatformAdapter } from "./platform.js";

const parsedPort = Number(process.env.AIRBRIDGE_PORT ?? AIRBRIDGE_PORT);
const PORT =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? parsedPort
    : AIRBRIDGE_PORT;
const HOST = process.env.AIRBRIDGE_HOST ?? "0.0.0.0";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DATA_DIR = process.env.AIRBRIDGE_DATA_DIR ?? path.join(ROOT, "data");
const DOWNLOAD_DIR =
  process.env.AIRBRIDGE_DOWNLOAD_DIR ?? path.join(os.homedir(), "Downloads", "AirBridge");
const WEB_DIST = process.env.AIRBRIDGE_WEB_DIST ?? path.join(ROOT, "apps", "web", "dist");

const adapter = createPlatformAdapter();
const app = await createApp({
  dataDir: DATA_DIR,
  downloadDir: DOWNLOAD_DIR,
  webDist: WEB_DIST,
  adapter,
  logger: true,
  port: PORT,
});

const mdns = await adapter.startMdns(PORT);
if (!mdns.ok) {
  app.log.info(`mDNS chưa bật (${mdns.error ?? "không hỗ trợ"}) — dùng địa chỉ IP LAN/QR để kết nối`);
}

await app.listen({ port: PORT, host: HOST });
app.log.info(
  `AirBridge chạy tại http://${lanIp()}:${PORT} (desktop: /desktop) — file nhận tại ${app.airbridge.getDownloadDir()}`,
);

// Tắt gọn khi nhận SIGINT/SIGTERM (Ctrl+C hoặc Electron Tray thoát): hủy upload dở và dọn file tạm.
let shuttingDown = false;
const shutdown = (signal: string): void => {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`Nhận tín hiệu ${signal}, đang dừng AirBridge và dọn phiên truyền dở…`);
  const forceExit = setTimeout(() => process.exit(1), 5000);
  forceExit.unref();
  void app
    .close()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
};
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
