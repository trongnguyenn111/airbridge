// Test cải tiến: hủy upload/dọn file dở, log lỗi có cấu trúc không lộ token/PIN,
// tìm kiếm clipboard + broadcast đúng đích, tốc độ/ETA/backoff helpers.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { redactSensitiveText, sanitizeUrlForLog, type LogStream } from "../src/logger.js";
import { computeBackoffMs } from "../../web/src/backoff.js";
import {
  formatBytesValue,
  formatEta,
  formatSpeed,
  matchesClipSearch,
  TransferMeter,
} from "../../web/src/transfer.js";
import { makeApp, makePairedApp, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

function createMemoryLogStream(): { stream: LogStream; raw: () => string; records: () => Record<string, unknown>[] } {
  const chunks: string[] = [];
  return {
    stream: {
      write(msg: string) {
        chunks.push(msg);
      },
    },
    raw: () => chunks.join(""),
    records: () =>
      chunks
        .join("")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

async function waitFor(predicate: () => Promise<boolean> | boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Hết thời gian chờ điều kiện (${timeoutMs}ms)`);
}

function buildMultipartPrefix(boundary: string, filename: string): Buffer {
  return Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
    "utf8",
  );
}

describe("hủy upload và dọn file dở", () => {
  it("hủy upload giữa chừng: ẩn khi đang chạy, xóa sạch file dở, không phát WS upload, ghi log upload.aborted không lộ token", async () => {
    const logs = createMemoryLogStream();
    ctx = await makePairedApp({ logStream: logs.stream });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const desktopWs = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    const wsEvents: string[] = [];
    desktopWs.on("message", (d) => wsEvents.push(String(d)));
    await new Promise<void>((resolve, reject) => {
      desktopWs.once("open", () => resolve());
      desktopWs.once("error", reject);
    });

    const boundary = "----AirBridgeAbortTest1234";
    const prefix = buildMultipartPrefix(boundary, "video-lon.mp4");
    const declaredBodyLen = prefix.length + 10 * 1024 * 1024;
    const partialChunk = crypto.randomBytes(256 * 1024);

    const req = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: "/api/upload",
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": String(declaredBodyLen),
      },
    });
    req.on("error", () => {
      /* expected ECONNRESET sau khi destroy */
    });

    // Gửi header + một phần file rồi tạm dừng để chắc chắn server đã tạo file trên đĩa.
    req.write(prefix);
    req.write(partialChunk);

    const dlDir = ctx.downloadDir;
    await waitFor(async () => (await fs.readdir(dlDir)).includes("video-lon.mp4"));

    // Khi đang upload dở: /api/files không được liệt kê và không tải được file dở.
    const listDuring = await request(ctx.app.server).get("/api/files").set(ctx.auth);
    expect(listDuring.status).toBe(200);
    expect(listDuring.body.data).toEqual([]);
    const downDuring = await request(ctx.app.server).get("/api/files/video-lon.mp4").set(ctx.auth);
    expect(downDuring.status).toBe(404);

    // Chủ động hủy kết nối (tương đương bấm nút Hủy -> xhr.abort()).
    req.destroy();

    await waitFor(async () => (await fs.readdir(dlDir)).length === 0);
    await waitFor(() => logs.records().some((r) => r.errEvent === "upload.aborted"));

    expect(await fs.readdir(dlDir)).toEqual([]);
    expect(wsEvents.some((e) => e.includes('"type":"upload"'))).toBe(false);

    const abortLog = logs.records().find((r) => r.errEvent === "upload.aborted");
    expect(abortLog).toMatchObject({
      errEvent: "upload.aborted",
      code: "UPLOAD_ABORTED",
      method: "POST",
      path: "/api/upload",
    });
    expect(logs.raw()).not.toContain(ctx.token);

    desktopWs.close();
  });

  it("multipart cắt cụt trước boundary đóng: server dọn sạch file dở", async () => {
    const logs = createMemoryLogStream();
    ctx = await makePairedApp({ logStream: logs.stream });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const boundary = "----AirBridgeTruncatedBoundary";
    const prefix = buildMultipartPrefix(boundary, "cut-short.bin");
    const chunk = crypto.randomBytes(64 * 1024);

    const req = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: "/api/upload",
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        // Không gửi --boundary-- cuối cùng; cắt kết nối trước khi đủ Content-Length.
        "Content-Length": String(prefix.length + chunk.length + 128),
      },
    });
    req.on("error", () => undefined);
    req.write(prefix);
    req.write(chunk);

    const dlDir = ctx.downloadDir;
    await waitFor(async () => (await fs.readdir(dlDir)).includes("cut-short.bin"));
    req.destroy();

    await waitFor(async () => (await fs.readdir(dlDir)).length === 0);
    expect(await fs.readdir(dlDir)).toEqual([]);
  });

  it("upload lại cùng tên sau khi hủy vẫn lấy đúng tên gốc và hash khớp", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const boundary = "----AirBridgeRetrySameName";
    const prefix = buildMultipartPrefix(boundary, "baocao.bin");
    const req = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: "/api/upload",
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": String(prefix.length + 2 * 1024 * 1024),
      },
    });
    req.on("error", () => undefined);
    req.write(prefix);
    req.write(crypto.randomBytes(128 * 1024));

    const dlDir = ctx.downloadDir;
    await waitFor(async () => (await fs.readdir(dlDir)).includes("baocao.bin"));
    req.destroy();
    await waitFor(async () => (await fs.readdir(dlDir)).length === 0);

    // Gửi lại đúng tên baocao.bin sau khi hủy -> không bị đổi thành baocao (1).bin.
    const cleanPayload = crypto.randomBytes(32 * 1024);
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", cleanPayload, "baocao.bin");
    expect(up.status).toBe(200);
    expect(up.body.data.files[0].name).toBe("baocao.bin");
    const saved = await fs.readFile(path.join(dlDir, "baocao.bin"));
    expect(saved.equals(cleanPayload)).toBe(true);
  });
});

describe("log lỗi có cấu trúc tối thiểu (không log token/PIN)", () => {
  it("ghi JSON có cấu trúc cho lỗi auth/PIN/Origin/Host/HEIC/adapter và không bao giờ lộ PIN hay token", async () => {
    const logs = createMemoryLogStream();
    const base = await makeApp({ logStream: logs.stream });
    ctx = { ...base, token: "", deviceId: "", auth: { Authorization: "" } };

    // 1. Tạo PIN và thử PIN sai
    const created = await request(base.app.server).post("/api/pairing/create").send({});
    const realPin = created.body.data.pin as string;
    const wrongPin = realPin === "123456" ? "654321" : "123456";
    const wrongRes = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin: wrongPin, deviceName: "Test" });
    expect(wrongRes.status).toBe(401);

    // Ghép đôi thành công để có token thật (cũng kiểm tra token thật không bị lộ)
    const okPair = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin: realPin, deviceName: "iPhone" });
    const realToken = okPair.body.data.token as string;
    const fakeToken = "f".repeat(64);

    // 2. Auth bị từ chối với Bearer token và query token
    expect(
      (await request(base.app.server).get("/api/files").set("Authorization", `Bearer ${fakeToken}`))
        .status,
    ).toBe(401);
    expect(
      (
        await base.app.inject({
          method: "GET",
          url: `/api/files?token=${realToken}`,
          remoteAddress: "192.168.1.99",
        })
      ).statusCode,
    ).toBe(401);

    // 3. CSRF Origin mismatch + DNS rebinding Host mismatch
    expect(
      (
        await base.app.inject({
          method: "POST",
          url: "/api/clipboard",
          headers: { origin: "https://attacker.example", host: "localhost:8765" },
          payload: { text: "nope" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await base.app.inject({
          method: "POST",
          url: "/api/pairing/create",
          headers: { host: "rebind.example" },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);

    // 4. Lỗi chuyển HEIC
    const badHeic = await request(base.app.server)
      .post("/api/upload")
      .set("Authorization", `Bearer ${realToken}`)
      .attach("file", Buffer.from("not-a-heic"), "broken.heic");
    expect(badHeic.status).toBe(200);

    // 5. Lỗi adapter có chứa chuỗi nhạy cảm giả lập -> phải bị redact
    base.adapter.failReadClipboardError = `PowerShell failed with Bearer ${realToken}`;
    const pullErr = await request(base.app.server)
      .post("/api/clipboard/pull")
      .set("Authorization", `Bearer ${realToken}`)
      .send({});
    expect(pullErr.status).toBe(500);

    // Mọi dòng log đều là JSON hợp lệ và có đủ các sự kiện lỗi có cấu trúc.
    const records = logs.records();
    const events = records.map((r) => r.errEvent).filter(Boolean);
    expect(events).toContain("pairing.failed");
    expect(events).toContain("auth.rejected");
    expect(events).toContain("security.origin_blocked");
    expect(events).toContain("security.host_blocked");
    expect(events).toContain("upload.heic_failed");
    expect(events).toContain("adapter.failed");

    const adapterLog = records.find((r) => r.errEvent === "adapter.failed");
    expect(adapterLog?.reason).toContain("Bearer [redacted]");

    // Kiểm tra bảo mật tuyệt đối: không PIN thật, không PIN sai, không token thật/giả trong log!
    const rawLogs = logs.raw();
    expect(rawLogs).not.toContain(realPin);
    expect(rawLogs).not.toContain(wrongPin);
    expect(rawLogs).not.toContain(realToken);
    expect(rawLogs).not.toContain(fakeToken);
  });

  it("sanitizeUrlForLog và redactSensitiveText che sạch token/pair/pin/Bearer", () => {
    expect(sanitizeUrlForLog("/ws?token=abc123&foo=1")).toBe("/ws?token=[redacted]&foo=1");
    expect(sanitizeUrlForLog("/?pair=654321")).toBe("/?pair=[redacted]");
    const hex64 = "a1b2c3d4".repeat(8);
    expect(redactSensitiveText(`Authorization: Bearer ${hex64}`)).toBe(
      "Authorization: Bearer [redacted]",
    );
    expect(redactSensitiveText(`leaked ${hex64} and ?pin=999888`)).toBe(
      "leaked [redacted-token] and ?pin=[redacted]",
    );
  });
});

describe("clipboard tìm kiếm + broadcast đúng chiều", () => {
  it("GET /api/clipboard?q= tìm không phân biệt hoa/thường và dấu tiếng Việt", async () => {
    ctx = await makePairedApp();
    await request(ctx.app.server).post("/api/clipboard").set(ctx.auth).send({ text: "Xin chào Việt Nam" });
    await request(ctx.app.server).post("/api/clipboard").send({ text: "Đồng bộ đường dẫn D:\\AirBridge" });
    await request(ctx.app.server).post("/api/clipboard").set(ctx.auth).send({ text: "https://example.com/demo" });

    const all = await request(ctx.app.server).get("/api/clipboard").set(ctx.auth);
    expect(all.status).toBe(200);
    expect(all.body.data.items).toHaveLength(3);

    const vnSearch = await request(ctx.app.server)
      .get(`/api/clipboard?q=${encodeURIComponent("xin chao")}`)
      .set(ctx.auth);
    expect(vnSearch.status).toBe(200);
    expect(vnSearch.body.data.items).toHaveLength(1);
    expect(vnSearch.body.data.items[0].text).toBe("Xin chào Việt Nam");

    const dSearch = await request(ctx.app.server)
      .get(`/api/clipboard?q=${encodeURIComponent("dong bo")}`)
      .set(ctx.auth);
    expect(dSearch.body.data.items).toHaveLength(1);
    expect(dSearch.body.data.items[0].text).toContain("Đồng bộ");

    const byDevice = await request(ctx.app.server)
      .get(`/api/clipboard?q=${encodeURIComponent("may tinh")}`)
      .set(ctx.auth);
    expect(byDevice.body.data.items).toHaveLength(1);
    expect(byDevice.body.data.items[0].from).toBe("Máy tính");
  });

  it("desktop gửi clipboard chỉ phát sang thiết bị, không tự dội toast về chính desktop", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const deviceWs = new WebSocket(`ws://127.0.0.1:${address.port}/ws?token=${ctx.token}`);
    const desktopWs = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    const deviceEvents: string[] = [];
    const desktopEvents: string[] = [];
    deviceWs.on("message", (d) => deviceEvents.push(String(d)));
    desktopWs.on("message", (d) => desktopEvents.push(String(d)));
    await Promise.all([
      new Promise<void>((resolve, reject) => {
        deviceWs.once("open", () => resolve());
        deviceWs.once("error", reject);
      }),
      new Promise<void>((resolve, reject) => {
        desktopWs.once("open", () => resolve());
        desktopWs.once("error", reject);
      }),
    ]);

    // Desktop gửi -> chỉ iPhone nhận, desktop không nhận echo
    const fromDesktop = await request(ctx.app.server)
      .post("/api/clipboard")
      .send({ text: "Từ máy tính sang iPhone" });
    expect(fromDesktop.status).toBe(200);
    await waitFor(() => deviceEvents.some((e) => e.includes("Từ máy tính sang iPhone")));
    expect(desktopEvents.some((e) => e.includes("Từ máy tính sang iPhone"))).toBe(false);

    // iPhone gửi -> desktop nhận, chính iPhone đó không nhận echo
    const fromPhone = await request(ctx.app.server)
      .post("/api/clipboard")
      .set(ctx.auth)
      .send({ text: "Từ iPhone sang PC" });
    expect(fromPhone.status).toBe(200);
    await waitFor(() => desktopEvents.some((e) => e.includes("Từ iPhone sang PC")));
    expect(deviceEvents.some((e) => e.includes("Từ iPhone sang PC"))).toBe(false);

    deviceWs.close();
    desktopWs.close();
  });
});

describe("tiện ích PWA: tốc độ/ETA, backoff và tìm kiếm clipboard", () => {
  it("TransferMeter tính đúng tốc độ, phần trăm và ETA", () => {
    const total = 10 * 1024 * 1024; // 10 MB
    const meter = new TransferMeter(total, 1000, 2000);
    const m0 = meter.update(0, total, 1000);
    expect(m0.pct).toBe(0);
    expect(m0.speedBps).toBe(0);
    expect(m0.etaSec).toBeNull();

    // Sau 1 giây truyền được 2 MB -> tốc độ 2 MB/s, còn 8 MB -> ETA = 4 giây
    const m1 = meter.update(2 * 1024 * 1024, total, 2000);
    expect(m1.pct).toBe(20);
    expect(m1.speedBps).toBeCloseTo(2 * 1024 * 1024, -2);
    expect(m1.etaSec).toBeCloseTo(4, 1);

    const done = meter.finish(5000);
    expect(done.pct).toBe(100);
    expect(done.etaSec).toBe(0);

    expect(formatBytesValue(1536)).toBe("1.5 KB");
    expect(formatSpeed(2 * 1024 * 1024)).toBe("2.0 MB/s");
    expect(formatEta(null)).toBe("Đang ước tính…");
    expect(formatEta(0.4)).toBe("còn < 1 giây");
    expect(formatEta(45)).toBe("còn 45 giây");
    expect(formatEta(125)).toBe("còn 2 phút 5 giây");
  });

  it("computeBackoffMs tăng theo lũy thừa, có trần maxMs và nằm trong biên jitter", () => {
    // random = 0.5 -> jitter = 0
    expect(computeBackoffMs(1, { random: () => 0.5 })).toBe(1000);
    expect(computeBackoffMs(2, { random: () => 0.5 })).toBe(2000);
    expect(computeBackoffMs(3, { random: () => 0.5 })).toBe(4000);
    expect(computeBackoffMs(4, { random: () => 0.5 })).toBe(8000);
    expect(computeBackoffMs(5, { random: () => 0.5 })).toBe(16000);
    expect(computeBackoffMs(6, { random: () => 0.5 })).toBe(30000);
    expect(computeBackoffMs(12, { random: () => 0.5 })).toBe(30000);

    // Biên jitter ±20% bị chặn bởi [baseMs, maxMs]
    expect(computeBackoffMs(3, { random: () => 0 })).toBe(3200);
    expect(computeBackoffMs(3, { random: () => 1 })).toBe(4800);
    expect(computeBackoffMs(1, { random: () => 0 })).toBe(1000);
    expect(computeBackoffMs(10, { random: () => 1 })).toBe(30000);
  });

  it("matchesClipSearch hỗ trợ tìm tiếng Việt có/không dấu và tên thiết bị", () => {
    expect(matchesClipSearch({ text: "Đường dẫn tệp tin", from: "Máy tính" }, "duong dan")).toBe(true);
    expect(matchesClipSearch({ text: "Hello World", from: "iPhone 15" }, "iphone")).toBe(true);
    expect(matchesClipSearch({ text: "Hello World", from: "iPhone 15" }, "khong-khop")).toBe(false);
    expect(matchesClipSearch({ text: "Bất kỳ" }, "   ")).toBe(true);
  });
});
