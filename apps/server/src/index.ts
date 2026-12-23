// Điểm khởi động AirBridge server (bản chạy thật trên PC).
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIRBRIDGE_HTTPS_PORT, AIRBRIDGE_PORT } from "@airbridge/shared";
import { createApp, lanIp } from "./app.js";
import { createPlatformAdapter } from "./platform.js";

const parsedPort = Number(process.env.AIRBRIDGE_PORT ?? AIRBRIDGE_PORT);
const PORT =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? parsedPort
    : AIRBRIDGE_PORT;
const parsedHttpsPort = Number(process.env.AIRBRIDGE_HTTPS_PORT ?? AIRBRIDGE_HTTPS_PORT);
const HTTPS_PORT =
  Number.isInteger(parsedHttpsPort) && parsedHttpsPort >= 1 && parsedHttpsPort <= 65535
    ? parsedHttpsPort
    : AIRBRIDGE_HTTPS_PORT;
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
  httpsPort: HTTPS_PORT,
  autoStartMdns: true,
});

const mdnsStatus = app.airbridge.getMdnsStatus();
if (mdnsStatus.active) {
  app.log.info(
    `mDNS đang quảng bá ${mdnsStatus.localUrl} (${mdnsStatus.serviceType}) — iPhone có thể mở bằng tên .local`,
  );
} else if (!mdnsStatus.enabled) {
  app.log.info("mDNS đang tắt trong Cài đặt nâng cao — dùng địa chỉ IP LAN/QR để kết nối");
} else {
  app.log.warn(
    `mDNS chưa bật được (${mdnsStatus.error ?? "không rõ lý do"}) — tiếp tục chạy bằng địa chỉ IP LAN/QR`,
  );
}

await app.listen({ port: PORT, host: HOST });
app.log.info(
  `AirBridge chạy tại http://${lanIp()}:${PORT}${mdnsStatus.active ? ` hoặc ${mdnsStatus.localUrl}` : ""} (desktop: /desktop) — file nhận tại ${app.airbridge.getDownloadDir()}`,
);

// Tùy chọn HTTPS mạng nhà (mặc định TẮT): khi chủ PC chủ động bật, mở thêm cổng HTTPS đồng hành
// dùng chung hoàn toàn trạng thái Fastify/WS, vẫn giữ http://localhost:8765/desktop để không bao giờ bị khóa ngoài.
let httpsServer: https.Server | null = null;
if (app.airbridge.getSettings().httpsEnabled) {
  try {
    let creds = await app.airbridge.tlsManager.loadServerCredentials();
    if (!creds) {
      await app.airbridge.tlsManager.generateOrRotate([lanIp()]);
      creds = await app.airbridge.tlsManager.loadServerCredentials();
    }
    if (creds) {
      httpsServer = https.createServer({ key: creds.key, cert: creds.cert });
      httpsServer.on("request", (req, res) => {
        app.server.emit("request", req, res);
      });
      httpsServer.on("upgrade", (req, socket, head) => {
        app.server.emit("upgrade", req, socket, head);
      });
      await new Promise<void>((resolve, reject) => {
        httpsServer!.once("error", reject);
        httpsServer!.listen(HTTPS_PORT, HOST, () => resolve());
      });
      app.airbridge.setHttpsActive(true);
      app.log.info(
        `HTTPS cục bộ (thử nghiệm) đang mở tại https://${lanIp()}:${HTTPS_PORT} — cần cài & tin cậy CA cục bộ trên iPhone`,
      );
    }
  } catch (err) {
    app.log.warn(
      `Không bật được cổng HTTPS cục bộ (${err instanceof Error ? err.message : String(err)}) — vẫn chạy HTTP bình thường`,
    );
  }
}

// Tắt gọn khi nhận SIGINT/SIGTERM (Ctrl+C hoặc Electron Tray thoát): hủy upload dở và dọn file tạm.
let shuttingDown = false;
const shutdown = (signal: string): void => {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`Nhận tín hiệu ${signal}, đang dừng AirBridge và dọn phiên truyền dở…`);
  const forceExit = setTimeout(() => process.exit(1), 5000);
  forceExit.unref();
  if (httpsServer) {
    httpsServer.close();
    httpsServer = null;
  }
  void app
    .close()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
};
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
