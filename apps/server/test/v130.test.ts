// Test v1.3.0:
// 1) QR Khách gửi file (token chỉ lưu SHA-256, hết hạn/thu hồi, cách ly quyền 403, giới hạn + rate limit,
//    khu cách ly duyệt/từ chối xóa file, file thực thi cảnh báo không tự mở, chặn path traversal)
// 2) Đứt mạng gửi tiếp (Resumable Chunked Upload) + kiểm tra hỏng SHA-256 (verified / mismatch cách ly không xóa)
// 3) Tùy chọn HTTPS mạng nhà (Local Root CA + Leaf X.509v3 thuần Node, TLS handshake thật)
// 4) Windows tiện tay (PC -> iPhone targeted WS, guard win32 / no-op Linux, HKCU registry args, --send-file)
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { IncrementalSha256, sha256Hex } from "@airbridge/shared";
import { downloadResumable } from "../../web/src/download-resume.js";
import { ChecksumMismatchError, uploadFileResumable } from "../../web/src/upload-resume.js";
import {
  buildRegisterContextMenuCommands,
  buildUnregisterContextMenuCommand,
  HKCU_CONTEXT_MENU_KEY,
  isExplorerContextMenuRegistered,
  parseSendFileArgs,
  registerExplorerContextMenu,
  unregisterExplorerContextMenu,
  validateExePathForRegistry,
} from "../../desktop/src/windows-integration.js";
import { computeGuestDrainCap } from "../src/app.js";
import { isDangerousFilename } from "../src/inbox.js";
import { generateLocalTlsBundle, LocalTlsManager } from "../src/tls.js";
import { makeApp, makePairedApp, pairDevice, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  const current = ctx;
  ctx = null;
  await current?.cleanup();
});

describe("1) QR Khách gửi file — bảo mật, cách ly, giới hạn & duyệt/từ chối", () => {
  it("token khách chỉ lưu băm SHA-256, hiển thị 1 lần; token sai/hết hạn/thu hồi đều bị chặn", async () => {
    ctx = await makePairedApp();

    // Tạo phiên khách (mặc định 10 phút)
    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Khách in tài liệu" });
    expect(created.status).toBe(200);
    const { session, token, guestUrl, qrDataUrl } = created.body.data as {
      session: { id: string; ttlMs: number; expiresAt: number; limits: { requireApproval: boolean } };
      token: string;
      guestUrl: string;
      qrDataUrl: string;
    };
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(session.ttlMs).toBe(10 * 60_000);
    expect(session.limits.requireApproval).toBe(true);
    expect(guestUrl).toContain(`/guest?token=${token}`);
    expect(qrDataUrl).toMatch(/^data:image\/png;base64,/);

    // Server CHỈ lưu băm SHA-256 trên đĩa, không bao giờ lưu token gốc hay trả lại token ở GET.
    const rawDisk = await fs.readFile(path.join(ctx.dataDir, "guest-sessions.json"), "utf8");
    expect(rawDisk).not.toContain(token);
    expect(rawDisk).toContain(crypto.createHash("sha256").update(token).digest("hex"));

    const listed = await request(ctx.app.server).get("/api/guest/sessions");
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).not.toContain(token);

    // Token hợp lệ gọi /api/guest/public/info -> 200
    const infoOk = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", token);
    expect(infoOk.status).toBe(200);
    expect(infoOk.body.data.sessionLabel).toBe("Khách in tài liệu");

    // Token sai -> 401
    const badTok = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", "0".repeat(64));
    expect(badTok.status).toBe(401);

    // Thu hồi ngay lập tức -> 401 ngay sau khi thu hồi
    const rev = await request(ctx.app.server).delete(`/api/guest/sessions/${session.id}`);
    expect(rev.status).toBe(200);
    const afterRevoke = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", token);
    expect(afterRevoke.status).toBe(401);

    // Kiểm tra hết hạn tự vô hiệu (ghi lại phiên hết hạn rồi nạp qua server mới dùng cùng dataDir)
    const created2 = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Phiên sắp hết hạn", ttlMinutes: 1 });
    const tok2 = created2.body.data.token as string;
    const diskSessions = JSON.parse(
      await fs.readFile(path.join(ctx.dataDir, "guest-sessions.json"), "utf8"),
    ) as { id: string; expiresAt: number }[];
    diskSessions[0]!.expiresAt = Date.now() - 5000;
    await fs.writeFile(path.join(ctx.dataDir, "guest-sessions.json"), JSON.stringify(diskSessions));

    // Khởi tạo instance thứ 2 đọc cùng dataDir để kiểm chứng tự vô hiệu theo expiresAt
    const { createApp } = await import("../src/app.js");
    const app2 = await createApp({
      dataDir: ctx.dataDir,
      downloadDir: ctx.downloadDir,
      clipboardPollMs: 0,
    });
    await app2.ready();
    try {
      const expiredRes = await request(app2.server)
        .get("/api/guest/public/info")
        .set("X-Guest-Token", tok2);
      expect(expiredRes.status).toBe(410);
    } finally {
      await app2.close();
    }
  });

  it("cách ly tuyệt đối: token khách gọi MỌI API chủ PC (file, inbox, clipboard, remote, devices, settings, ws) đều bị 403/401", async () => {
    ctx = await makePairedApp();
    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .set(ctx.auth)
      .send({ label: "Khách kiểm thử quyền" });
    expect(created.status).toBe(200);
    const guestToken = created.body.data.token as string;

    const ownerEndpoints: { method: "get" | "post" | "put" | "delete"; url: string; body?: object }[] = [
      { method: "get", url: "/api/files" },
      { method: "get", url: "/api/inbox" },
      { method: "post", url: "/api/inbox/text", body: { text: "hack" } },
      { method: "get", url: "/api/clipboard" },
      { method: "post", url: "/api/clipboard", body: { text: "hack" } },
      { method: "get", url: "/api/devices" },
      { method: "get", url: "/api/settings" },
      { method: "put", url: "/api/settings", body: { remoteEnabled: true } },
      { method: "post", url: "/api/remote", body: { action: "volume-up" } },
      { method: "post", url: "/api/open-link", body: { url: "https://example.com" } },
      { method: "get", url: "/api/guest/sessions" },
      { method: "get", url: "/api/guest/pending" },
      { method: "get", url: "/api/tls/status" },
      { method: "get", url: "/api/tls/ca-cert" },
    ];

    for (const ep of ownerEndpoints) {
      // Thử cả 3 cách gửi token khách: X-Guest-Token, Authorization: Bearer và Authorization: Guest
      for (const headers of [
        { "X-Guest-Token": guestToken },
        { Authorization: `Bearer ${guestToken}` },
        { Authorization: `Guest ${guestToken}` },
      ]) {
        const reqBuilder = request(ctx.app.server)[ep.method](ep.url).set(headers);
        const res = ep.body ? await reqBuilder.send(ep.body) : await reqBuilder;
        expect(
          res.status === 401 || res.status === 403,
          `${ep.method.toUpperCase()} ${ep.url} (${Object.keys(headers)[0]}) got ${res.status}`,
        ).toBe(true);
      }
    }

    // Khách thử nối WebSocket /ws bằng ?token= cũng phải bị từ chối (403 hoặc đóng 4401)
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const wsBlocked = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?token=${guestToken}`);
      ws.on("unexpected-response", (_req, res) => resolve(res.statusCode === 403 || res.statusCode === 401));
      ws.on("close", (code) => resolve(code === 4401 || code === 1006));
      ws.on("error", () => resolve(true));
      ws.on("open", () => {
        ws.close();
        resolve(false);
      });
    });
    expect(wsBlocked).toBe(true);
  });

  it("khu cách ly chờ duyệt: duyệt đưa file vào Downloads/AirBridge + Inbox, từ chối xóa sạch file cách ly; file thực thi cảnh báo không tự mở", async () => {
    ctx = await makePairedApp();
    // Bật tự mở file an toàn để chứng minh file từ khách KHÔNG BAO GIỜ tự mở
    await request(ctx.app.server).put("/api/settings").send({ inboxAutoOpenFiles: true });

    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Bạn đến chơi" });
    const guestToken = created.body.data.token as string;
    const sessionId = created.body.data.session.id as string;

    // 1. Khách gửi file ảnh -> nằm khu cách ly, CHƯA vào downloadDir hay Inbox
    const imgData = Buffer.from("fake-png-content-guest");
    const up1 = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set("X-Guest-Token", guestToken)
      .attach("file", imgData, { filename: "anh-du-lich.png", contentType: "image/png" });
    expect(up1.status).toBe(200);
    expect(up1.body.data.status).toBe("pending");
    const pendingId1 = up1.body.data.items[0].id as string;

    expect(await fs.readdir(ctx.downloadDir)).toEqual([]);
    const quarantineFiles = await fs.readdir(path.join(ctx.dataDir, "guest-quarantine", sessionId));
    expect(quarantineFiles).toEqual(["anh-du-lich.png"]);

    // 2. Khách gửi file thực thi .exe -> gắn cảnh báo dangerous=true trong hàng chờ duyệt
    const upExe = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set("X-Guest-Token", guestToken)
      .attach("file", Buffer.from("MZ-guest-exe"), "cong-cu.exe");
    expect(upExe.status).toBe(200);
    expect(upExe.body.data.items[0].dangerous).toBe(true);
    const pendingExeId = upExe.body.data.items[0].id as string;

    // 3. Chủ PC duyệt anh-du-lich.png -> chuyển sang downloadDir + vào Inbox, KHÔNG tự mở!
    const approve1 = await request(ctx.app.server)
      .post(`/api/guest/pending/${pendingId1}/approve`)
      .send({});
    expect(approve1.status).toBe(200);
    expect(approve1.body.data.item).toMatchObject({
      title: "anh-du-lich.png",
      source: "guest",
    });
    expect(await fs.readdir(ctx.downloadDir)).toEqual(["anh-du-lich.png"]);
    expect(ctx.adapter.openedFiles).toEqual([]); // File từ khách không bao giờ tự mở!

    // 4. Chủ PC từ chối cong-cu.exe -> xóa sạch khỏi khu cách ly, không vào downloadDir!
    const rejectExe = await request(ctx.app.server)
      .post(`/api/guest/pending/${pendingExeId}/reject`)
      .send({});
    expect(rejectExe.status).toBe(200);
    expect(await fs.readdir(ctx.downloadDir)).toEqual(["anh-du-lich.png"]);
    expect(await fs.readdir(path.join(ctx.dataDir, "guest-quarantine", sessionId))).toEqual([]);

    // 5. Khách gửi văn bản -> vào chờ duyệt (không chạm PC clipboard), duyệt -> vào Inbox
    const textUp = await request(ctx.app.server)
      .post("/api/guest/public/text")
      .set("X-Guest-Token", guestToken)
      .send({ text: "Ghi chú từ khách: số bàn 12" });
    expect(textUp.status).toBe(200);
    expect(textUp.body.data.status).toBe("pending");
    expect(ctx.adapter.systemClipboard).toBe("");
    const textPendingId = textUp.body.data.item.id as string;
    const approveText = await request(ctx.app.server)
      .post(`/api/guest/pending/${textPendingId}/approve`)
      .send({});
    expect(approveText.status).toBe(200);
    expect(approveText.body.data.item.source).toBe("guest");
    expect(ctx.adapter.systemClipboard).toBe("");
  });

  it("chặn vượt giới hạn dung lượng file/tổng phiên/số file, rate limit và path traversal tuyệt đối", async () => {
    ctx = await makePairedApp({
      guestRateLimit: { uploadMax: 6, uploadWindowMs: 60_000, infoMax: 20, infoWindowMs: 60_000 },
    });

    // Phiên khách giới hạn: tối đa 1 MB/file, tổng 5 MB (min setting 5 MB), tối đa 2 file
    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Giới hạn chặt", maxFileMb: 1, maxTotalMb: 5, maxFiles: 2 });
    const guestToken = created.body.data.token as string;

    // 1. Path traversal thực tế (gửi raw multipart để superagent không tự cắt basename phía client) -> chặn 400 & không tạo file!
    for (const badName of ["../../etc/passwd", "../evil.txt", "a/b.txt", "a\\b.txt", ".."]) {
      const boundary = "----GuestTravBoundary";
      const rawBody =
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${badName}"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\n` +
        `hack-payload\r\n` +
        `--${boundary}--\r\n`;
      const trav = await ctx.app.inject({
        method: "POST",
        url: "/api/guest/public/upload",
        headers: {
          "x-guest-token": guestToken,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: rawBody,
      });
      expect(trav.statusCode, badName).toBe(400);
    }
    expect(await fs.readdir(ctx.downloadDir)).toEqual([]);

    // Path traversal trên /api/uploads/init cũng bị chặn 400!
    for (const badName of ["../../etc/passwd", "../evil.bin", "sub/file.bin"]) {
      const initBad = await request(ctx.app.server)
        .post("/api/uploads/init")
        .set(ctx.auth)
        .send({ filename: badName, size: 10 });
      expect(initBad.status, badName).toBe(400);
    }

    // 2. Vượt giới hạn mỗi file (> 1 MB) -> 413
    const tooBig = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set("X-Guest-Token", guestToken)
      .attach("file", Buffer.alloc(1024 * 1024 + 512, 0x41), "qua-lon.bin");
    expect(tooBig.status).toBe(413);

    // 3. Tối đa 2 file: gửi file 1 + file 2 thành công, file thứ 3 bị chặn 413!
    // Dùng phiên mới để không vướng rate limit từ các request test phía trên.
    const created2 = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Giới hạn 2 file", maxFileMb: 1, maxTotalMb: 5, maxFiles: 2 });
    const token2 = created2.body.data.token as string;
    ctx.adapter.systemClipboard = "";

    const base2 = await makePairedApp({
      guestRateLimit: { uploadMax: 3, uploadWindowMs: 60_000, infoMax: 20, infoWindowMs: 60_000 },
    });
    try {
      const c = await request(base2.app.server)
        .post("/api/guest/sessions")
        .send({ label: "Limit+Rate", maxFileMb: 1, maxTotalMb: 5, maxFiles: 2 });
      const t = c.body.data.token as string;

      expect(
        (
          await request(base2.app.server)
            .post("/api/guest/public/upload")
            .set("X-Guest-Token", t)
            .attach("file", Buffer.from("f1"), "f1.txt")
        ).status,
      ).toBe(200);
      expect(
        (
          await request(base2.app.server)
            .post("/api/guest/public/upload")
            .set("X-Guest-Token", t)
            .attach("file", Buffer.from("f2"), "f2.txt")
        ).status,
      ).toBe(200);
      // File thứ 3 vượt maxFiles=2 -> 413
      expect(
        (
          await request(base2.app.server)
            .post("/api/guest/public/upload")
            .set("X-Guest-Token", t)
            .attach("file", Buffer.from("f3"), "f3.txt")
        ).status,
      ).toBe(413);
      // Yêu cầu thứ 4 trong cửa sổ uploadMax=3 -> bị rate limit 429 kèm Retry-After
      const rateHit = await request(base2.app.server)
        .post("/api/guest/public/text")
        .set("X-Guest-Token", t)
        .send({ text: "vuot rate" });
      expect(rateHit.status).toBe(429);
      expect(Number(rateHit.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    } finally {
      await base2.cleanup();
    }
    expect(token2).toHaveLength(64);
  });

  it("hồi quy bảo mật: 10 upload song song vượt trần maxFiles chỉ nhận đúng trần, phần thừa 413 và khu cách ly không vượt trần", async () => {
    ctx = await makePairedApp({
      guestRateLimit: { uploadMax: 60, uploadWindowMs: 60_000, infoMax: 60, infoWindowMs: 60_000 },
    });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const uploadGuestFile = async (
      guestToken: string,
      filename: string,
      data: Buffer,
    ): Promise<number> => {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(data)]), filename);
      const res = await fetch(`${baseUrl}/api/guest/public/upload`, {
        method: "POST",
        headers: { "X-Guest-Token": guestToken },
        body: form,
      });
      await res.arrayBuffer().catch(() => undefined);
      return res.status;
    };

    const sumDirStats = async (dir: string): Promise<{ count: number; totalBytes: number }> => {
      const entries = await fs.readdir(dir).catch(() => [] as string[]);
      let totalBytes = 0;
      for (const name of entries) {
        const st = await fs.stat(path.join(dir, name));
        totalBytes += st.size;
      }
      return { count: entries.length, totalBytes };
    };

    // 1. 10 upload song song vượt trần maxFiles=2 -> chỉ đúng 2 được nhận (200), 8 còn lại 413, khu cách ly đúng 2 file
    const sFiles = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Song song maxFiles", maxFileMb: 1, maxTotalMb: 5, maxFiles: 2 });
    const tokFiles = sFiles.body.data.token as string;
    const sidFiles = sFiles.body.data.session.id as string;
    const smallBuf = crypto.randomBytes(64 * 1024);

    const fileStatuses = await Promise.all(
      Array.from({ length: 10 }, (_, i) => uploadGuestFile(tokFiles, `p-${i}.bin`, smallBuf)),
    );
    expect(fileStatuses.filter((s) => s === 200)).toHaveLength(2);
    expect(fileStatuses.filter((s) => s === 413)).toHaveLength(8);

    const qFiles = await sumDirStats(path.join(ctx.dataDir, "guest-quarantine", sidFiles));
    expect(qFiles.count).toBe(2);
    expect(qFiles.totalBytes).toBe(2 * smallBuf.length);

    const infoFiles = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", tokFiles);
    expect(infoFiles.body.data.usage.filesCount).toBe(2);
    expect(infoFiles.body.data.usage.totalBytes).toBe(2 * smallBuf.length);
  });

  it("hồi quy bảo mật: upload song song vượt trần tổng dung lượng (maxTotalBytes) chỉ nhận đủ trần, đĩa/quarantine không vượt trần và hoàn trả reserve", async () => {
    ctx = await makePairedApp({
      guestRateLimit: { uploadMax: 60, uploadWindowMs: 60_000, infoMax: 60, infoWindowMs: 60_000 },
    });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const uploadGuestFile = async (
      guestToken: string,
      filename: string,
      data: Buffer,
    ): Promise<number> => {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(data)]), filename);
      const res = await fetch(`${baseUrl}/api/guest/public/upload`, {
        method: "POST",
        headers: { "X-Guest-Token": guestToken },
        body: form,
      });
      await res.arrayBuffer().catch(() => undefined);
      return res.status;
    };

    const sumDirStats = async (dir: string): Promise<{ count: number; totalBytes: number }> => {
      const entries = await fs.readdir(dir).catch(() => [] as string[]);
      let totalBytes = 0;
      for (const name of entries) {
        const st = await fs.stat(path.join(dir, name));
        totalBytes += st.size;
      }
      return { count: entries.length, totalBytes };
    };

    // 10 upload song song mỗi file 1 MB với trần tổng 5 MB (maxFiles=10) -> chỉ đúng 5 file (5 MB) được nhận, 5 bị 413
    const sTotal = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Song song maxTotal", maxFileMb: 1, maxTotalMb: 5, maxFiles: 10 });
    const tokTotal = sTotal.body.data.token as string;
    const sidTotal = sTotal.body.data.session.id as string;
    const oneMb = Buffer.alloc(1024 * 1024, 0x5a);

    const totalStatuses = await Promise.all(
      Array.from({ length: 10 }, (_, i) => uploadGuestFile(tokTotal, `mb-${i}.bin`, oneMb)),
    );
    expect(totalStatuses.filter((s) => s === 200)).toHaveLength(5);
    expect(totalStatuses.filter((s) => s === 413)).toHaveLength(5);

    const qTotal = await sumDirStats(path.join(ctx.dataDir, "guest-quarantine", sidTotal));
    expect(qTotal.count).toBe(5);
    expect(qTotal.totalBytes).toBe(5 * 1024 * 1024);

    // 6 upload song song 2 MB trên trần tổng 5 MB -> chỉ 2 file (4 MB) nhận, 4 bị 413 và hoàn trả reserve
    // sau đó gửi tiếp 1 file 512 KB vẫn thành công (tổng 4.5 MB <= 5 MB)!
    const sRefund = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Hoàn trả reserve", maxFileMb: 2, maxTotalMb: 5, maxFiles: 10 });
    const tokRefund = sRefund.body.data.token as string;
    const sidRefund = sRefund.body.data.session.id as string;
    const twoMb = Buffer.alloc(2 * 1024 * 1024, 0x33);

    const refundStatuses = await Promise.all(
      Array.from({ length: 6 }, (_, i) => uploadGuestFile(tokRefund, `two-${i}.bin`, twoMb)),
    );
    expect(refundStatuses.filter((s) => s === 200)).toHaveLength(2);
    expect(refundStatuses.filter((s) => s === 413)).toHaveLength(4);

    const qBeforeFollowup = await sumDirStats(path.join(ctx.dataDir, "guest-quarantine", sidRefund));
    expect(qBeforeFollowup.count).toBe(2);
    expect(qBeforeFollowup.totalBytes).toBe(4 * 1024 * 1024);

    const halfMb = Buffer.alloc(512 * 1024, 0x44);
    expect(await uploadGuestFile(tokRefund, "vua-du.bin", halfMb)).toBe(200);
    const qAfterFollowup = await sumDirStats(path.join(ctx.dataDir, "guest-quarantine", sidRefund));
    expect(qAfterFollowup.count).toBe(3);
    expect(qAfterFollowup.totalBytes).toBe(4 * 1024 * 1024 + 512 * 1024);
  });

  it("hồi quy bảo mật: hoàn trả reserve khi upload lỗi/hủy/từ chối và giữ chặt trần ở chế độ tự nhận + tin nhắn chữ song song", async () => {
    ctx = await makePairedApp({
      guestRateLimit: { uploadMax: 60, uploadWindowMs: 60_000, infoMax: 60, infoWindowMs: 60_000 },
    });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const uploadGuestFile = async (
      guestToken: string,
      filename: string,
      data: Buffer,
    ): Promise<number> => {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(data)]), filename);
      const res = await fetch(`${baseUrl}/api/guest/public/upload`, {
        method: "POST",
        headers: { "X-Guest-Token": guestToken },
        body: form,
      });
      await res.arrayBuffer().catch(() => undefined);
      return res.status;
    };

    const sumDirStats = async (dir: string): Promise<{ count: number; totalBytes: number }> => {
      const entries = await fs.readdir(dir).catch(() => [] as string[]);
      let totalBytes = 0;
      for (const name of entries) {
        const st = await fs.stat(path.join(dir, name));
        totalBytes += st.size;
      }
      return { count: entries.length, totalBytes };
    };

    // 1. Hoàn trả reserve khi upload bị lỗi/từ chối/hủy giữa chừng (oversize 413, sai SHA-256 422, TCP abort)
    const sAbort = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Lỗi và hủy", maxFileMb: 1, maxTotalMb: 5, maxFiles: 2 });
    const tokAbort = sAbort.body.data.token as string;
    const sidAbort = sAbort.body.data.session.id as string;

    // 1a. Quá cỡ mỗi file -> 413
    expect(await uploadGuestFile(tokAbort, "to.bin", Buffer.alloc(1024 * 1024 + 128, 1))).toBe(413);
    // 1b. Sai SHA-256 -> 422
    const badShaRes = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set({ "X-Guest-Token": tokAbort, "X-Expected-Sha256": "b".repeat(64) })
      .attach("file", Buffer.from("sai-checksum"), "bad-sha.txt");
    expect(badShaRes.status).toBe(422);
    // 1c. Hủy TCP giữa chừng khi đang ghi
    await new Promise<void>((resolve) => {
      const boundary = "----GuestAbortBoundary";
      const prefix = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="aborted.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      );
      const req = http.request({
        host: "127.0.0.1",
        port: addr.port,
        path: "/api/guest/public/upload",
        method: "POST",
        headers: {
          "X-Guest-Token": tokAbort,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": String(prefix.length + 512 * 1024),
        },
      });
      req.on("error", () => resolve());
      req.write(prefix);
      req.write(Buffer.alloc(64 * 1024, 0x22));
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 60);
    });
    await new Promise((r) => setTimeout(r, 150));

    // Sau toàn bộ lỗi/hủy: khu cách ly trống và bộ đếm về 0, gửi đủ 2 file hợp lệ vẫn thành công!
    const qAbortBefore = await sumDirStats(path.join(ctx.dataDir, "guest-quarantine", sidAbort));
    expect(qAbortBefore.count).toBe(0);
    expect(qAbortBefore.totalBytes).toBe(0);

    const infoAbortBefore = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", tokAbort);
    expect(infoAbortBefore.body.data.usage).toEqual({ filesCount: 0, totalBytes: 0, textCount: 0 });

    expect(await uploadGuestFile(tokAbort, "ok-1.txt", Buffer.from("ok1"))).toBe(200);
    expect(await uploadGuestFile(tokAbort, "ok-2.txt", Buffer.from("ok2"))).toBe(200);
    expect(await uploadGuestFile(tokAbort, "ok-3.txt", Buffer.from("ok3"))).toBe(413);

    // 2. Chế độ tự nhận (requireApproval=false): upload song song cũng không vượt trần trên downloadDir
    const sDirect = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Tự nhận song song", maxFileMb: 1, maxTotalMb: 5, maxFiles: 3, requireApproval: false });
    const tokDirect = sDirect.body.data.token as string;
    const oneMb = Buffer.alloc(1024 * 1024, 0x5b);
    const directStatuses = await Promise.all(
      Array.from({ length: 8 }, (_, i) => uploadGuestFile(tokDirect, `direct-${i}.bin`, oneMb)),
    );
    expect(directStatuses.filter((s) => s === 200)).toHaveLength(3);
    expect(directStatuses.filter((s) => s === 413)).toHaveLength(5);
    const dlStats = await sumDirStats(ctx.downloadDir);
    expect(dlStats.count).toBe(3);
    expect(dlStats.totalBytes).toBe(3 * 1024 * 1024);

    // 3. Gửi chữ song song vượt trần GUEST_MAX_TEXT_COUNT=20 -> chỉ đúng 20 nhận (200), phần thừa 429
    const sText = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Song song text" });
    const tokText = sText.body.data.token as string;
    const textStatuses = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        fetch(`${baseUrl}/api/guest/public/text`, {
          method: "POST",
          headers: {
            "X-Guest-Token": tokText,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ text: `Tin nhắn song song #${i}` }),
        }).then(async (r) => {
          await r.arrayBuffer().catch(() => undefined);
          return r.status;
        }),
      ),
    );
    expect(textStatuses.filter((s) => s === 200)).toHaveLength(20);
    expect(textStatuses.filter((s) => s === 429)).toHaveLength(5);

    const infoText = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", tokText);
    expect(infoText.body.data.usage.textCount).toBe(20);
  });

  it("hồi quy bảo mật: rate limit mặc định kết hợp upload song song chỉ nhận đủ trần, phần thừa 413/429", async () => {
    ctx = await makePairedApp(); // DEFAULT_GUEST_RATE_LIMIT: uploadMax=10/phút
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Default rate + quota", maxFileMb: 1, maxTotalMb: 5, maxFiles: 3 });
    const guestToken = created.body.data.token as string;
    const sessionId = created.body.data.session.id as string;
    const payload = Buffer.alloc(128 * 1024, 0x77);

    const statuses = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        const form = new FormData();
        form.append("file", new Blob([new Uint8Array(payload)]), `mix-${i}.bin`);
        const res = await fetch(`${baseUrl}/api/guest/public/upload`, {
          method: "POST",
          headers: { "X-Guest-Token": guestToken },
          body: form,
        });
        await res.arrayBuffer().catch(() => undefined);
        return res.status;
      }),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(3);
    expect(statuses.filter((s) => s === 413 || s === 429)).toHaveLength(9);
    expect(statuses.filter((s) => s === 429)).toHaveLength(2);
    expect(statuses.filter((s) => s === 413)).toHaveLength(7);

    const qFiles = await fs.readdir(path.join(ctx.dataDir, "guest-quarantine", sessionId));
    expect(qFiles).toHaveLength(3);
  });

  it("hồi quy Windows ECONNRESET: từ chối 413 giữa stream & trước multipart vẫn xả body có giới hạn, không reset TCP, không giữ lock, hoàn trả reserve và tôn trọng cap drain", async () => {
    ctx = await makePairedApp({
      uploadIdleTimeoutMs: 5000,
      guestRateLimit: { uploadMax: 60, uploadWindowMs: 60_000, infoMax: 60, infoWindowMs: 60_000 },
    });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const waitFor = async (
      check: () => boolean | Promise<boolean>,
      timeoutMs = 4000,
      intervalMs = 15,
    ): Promise<void> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await check()) return;
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      throw new Error(`waitFor timed out after ${timeoutMs}ms`);
    };

    const writeChunk = (stream: NodeJS.WritableStream, chunk: Buffer): Promise<void> =>
      new Promise((resolve, reject) => {
        const onErr = (err: Error): void => {
          stream.off("drain", onDrain);
          reject(err);
        };
        const onDrain = (): void => {
          stream.off("error", onErr);
          resolve();
        };
        if (stream.write(chunk)) {
          resolve();
        } else {
          stream.once("error", onErr);
          stream.once("drain", onDrain);
        }
      });

    const sumDirStats = async (dir: string): Promise<{ count: number; totalBytes: number }> => {
      const entries = await fs.readdir(dir).catch(() => [] as string[]);
      let totalBytes = 0;
      for (const name of entries) {
        const st = await fs.stat(path.join(dir, name)).catch(() => null);
        if (st) totalBytes += st.size;
      }
      return { count: entries.length, totalBytes };
    };

    // 1. Giả lập client vẫn tiếp tục ghi sau khi chạm trần maxFileBytes (4 MB trên trần 1 MB,
    // maxTotalMb=5 -> cap 6 MB) và chưa kịp đọc socket (sock.pause) — đồng bộ theo trạng thái
    // file cách ly để chắc chắn server đã vào nhánh 413/drain trước khi client gửi 2.9 MB cuối.
    const sFile = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Drain mid-stream", maxFileMb: 1, maxTotalMb: 5, maxFiles: 10 });
    const tokFile = sFile.body.data.token as string;
    const sidFile = sFile.body.data.session.id as string;
    const qDirFile = path.join(ctx.dataDir, "guest-quarantine", sidFile);

    const rawMidStream = await new Promise<{
      raw: string;
      hadErr: boolean;
      errCode?: string;
    }>((resolve, reject) => {
      const boundary = "----MidStreamDrainBound";
      const head = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="oversize-4mb.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      );
      const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
      const part0 = Buffer.alloc(512 * 1024, 0x40); // dưới 1 MB -> chắc chắn tạo file tạm
      const part1 = Buffer.alloc(700 * 1024, 0x41); // vượt trần 1 MB -> kích hoạt 413 + xóa file tạm
      const part2 = Buffer.alloc(1400 * 1024, 0x42);
      const part3 = Buffer.alloc(1500 * 1024, 0x43);
      const totalLen =
        head.length + part0.length + part1.length + part2.length + part3.length + tail.length;
      const reqHdr = Buffer.from(
        `POST /api/guest/public/upload HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${addr.port}\r\n` +
          `X-Guest-Token: ${tokFile}\r\n` +
          `Content-Type: multipart/form-data; boundary=${boundary}\r\n` +
          `Content-Length: ${totalLen}\r\n` +
          `Connection: close\r\n\r\n`,
      );

      let raw = "";
      let errCode: string | undefined;
      const sock = net.connect(addr.port, "127.0.0.1", () => {
        void (async () => {
          try {
            sock.pause();
            await writeChunk(sock, reqHdr);
            await writeChunk(sock, head);
            await writeChunk(sock, part0);
            await waitFor(async () => (await sumDirStats(qDirFile)).count === 1);
            await writeChunk(sock, part1);
            await waitFor(async () => (await sumDirStats(qDirFile)).count === 0);
            await writeChunk(sock, part2);
            await writeChunk(sock, part3);
            await new Promise<void>((doneWrite, failWrite) => {
              sock.write(tail, (err) => (err ? failWrite(err) : doneWrite()));
            });
            if (!sock.destroyed) sock.resume();
          } catch (err) {
            sock.destroy();
            reject(err);
          }
        })();
      });
      sock.on("data", (chunk) => {
        raw += chunk.toString("utf8");
      });
      sock.on("error", (err: NodeJS.ErrnoException) => {
        errCode = err.code ?? err.message;
      });
      sock.on("close", (hadErr) => {
        resolve({ raw, hadErr, ...(errCode ? { errCode } : {}) });
      });
    });

    expect(rawMidStream.hadErr).toBe(false);
    expect(rawMidStream.errCode).toBeUndefined();
    expect(rawMidStream.raw).toContain("HTTP/1.1 413");
    const midJson = JSON.parse(rawMidStream.raw.split("\r\n\r\n")[1] ?? "{}") as {
      ok: boolean;
      error: string;
    };
    expect(midJson.ok).toBe(false);
    expect(midJson.error).toContain("1 MB/file");

    const qFileAfter = await sumDirStats(qDirFile);
    expect(qFileAfter).toEqual({ count: 0, totalBytes: 0 });
    const infoFileAfter = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", tokFile);
    expect(infoFileAfter.body.data.usage).toEqual({ filesCount: 0, totalBytes: 0, textCount: 0 });

    // 2. Không giữ lock trong lúc drain chậm (đồng bộ sự kiện, không phụ thuộc độ trễ timer):
    // slowReq giữ lock (tạo file 512 KB) -> gửi tiếp 600 KB chạm 1 MB (xóa file, nhả lock, dừng
    // chờ phần thân còn lại trong drain) -> giữ lại phần thân còn lại cho tới khi fastRes (64 KB)
    // hoàn tất 200 rồi mới gửi nốt tail của slowReq và nhận 413.
    const slowBoundary = "----SlowDrainLockBound";
    const slowHead = Buffer.from(
      `--${slowBoundary}\r\nContent-Disposition: form-data; name="file"; filename="slow-2mb.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    );
    const slowTail = Buffer.from(`\r\n--${slowBoundary}--\r\n`);
    const slowPart0 = Buffer.alloc(512 * 1024, 0x50);
    const slowPart1 = Buffer.alloc(600 * 1024, 0x51);
    const slowRest = Buffer.alloc(2 * 1024 * 1024 - slowPart0.length - slowPart1.length, 0x52);
    let slowSettled = false;
    let slowReq!: http.ClientRequest;

    const slowPromise = new Promise<number>((resolve, reject) => {
      slowReq = http.request(
        {
          host: "127.0.0.1",
          port: addr.port,
          path: "/api/guest/public/upload",
          method: "POST",
          headers: {
            "X-Guest-Token": tokFile,
            "Content-Type": `multipart/form-data; boundary=${slowBoundary}`,
            "Content-Length": String(
              slowHead.length + slowPart0.length + slowPart1.length + slowRest.length + slowTail.length,
            ),
          },
        },
        (res) => {
          res.resume();
          res.once("end", () => {
            slowSettled = true;
            resolve(res.statusCode ?? 0);
          });
        },
      );
      slowReq.on("error", reject);
    });

    await writeChunk(slowReq, slowHead);
    await writeChunk(slowReq, slowPart0);
    await waitFor(async () => (await sumDirStats(qDirFile)).count === 1);
    await writeChunk(slowReq, slowPart1);
    await waitFor(async () => (await sumDirStats(qDirFile)).count === 0);
    expect(slowSettled).toBe(false);

    const fastForm = new FormData();
    fastForm.append("file", new Blob([new Uint8Array(Buffer.alloc(64 * 1024, 0x53))]), "fast-ok.bin");
    const fastRes = await fetch(`${baseUrl}/api/guest/public/upload`, {
      method: "POST",
      headers: { "X-Guest-Token": tokFile },
      body: fastForm,
    });
    await fastRes.arrayBuffer();
    expect(fastRes.status).toBe(200);
    // Chứng minh chặt: fastRes hoàn tất 200 trong khi slowReq VẪN đang ở giữa giai đoạn drain!
    expect(slowSettled).toBe(false);

    await writeChunk(slowReq, slowRest);
    slowReq.end(slowTail);
    const slowStatus = await slowPromise;
    expect(slowStatus).toBe(413);
    expect(slowSettled).toBe(true);
    expect(await sumDirStats(qDirFile)).toEqual({ count: 1, totalBytes: 64 * 1024 });

    // 3. Tái sử dụng cùng socket keep-alive sau khi chạm trần tổng (mid-stream 413) & preCheck 413:
    // tổng 5 MB (maxFileMb=3, cap = maxTotalBytes + 1 MB = 6 MB): gửi 3 MB (ok) -> gửi 3 MB
    // (chạm maxTotalBytes giữa stream -> 413, hoàn reserve) -> gửi 2 MB (ok, đầy 5 MB)
    // -> gửi 3 MB (chạm preCheck -> 413) — tất cả trên cùng 1 kết nối keep-alive!
    const sTotal = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Drain total + KA", maxFileMb: 3, maxTotalMb: 5, maxFiles: 10 });
    const tokTotal = sTotal.body.data.token as string;
    const sidTotal = sTotal.body.data.session.id as string;

    const kaAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const sendOnAgent = (
      filename: string,
      data: Buffer,
    ): Promise<{ status: number; conn: string | undefined }> =>
      new Promise((resolve, reject) => {
        const boundary = "----KaDrainBound";
        const head = Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        );
        const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
        const req = http.request(
          {
            host: "127.0.0.1",
            port: addr.port,
            path: "/api/guest/public/upload",
            method: "POST",
            agent: kaAgent,
            headers: {
              "X-Guest-Token": tokTotal,
              "Content-Type": `multipart/form-data; boundary=${boundary}`,
              "Content-Length": String(head.length + data.length + tail.length),
            },
          },
          (res) => {
            res.resume();
            res.once("end", () =>
              resolve({ status: res.statusCode ?? 0, conn: res.headers.connection }),
            );
          },
        );
        req.on("error", reject);
        req.write(head);
        req.write(data);
        req.end(tail);
      });

    try {
      const r1 = await sendOnAgent("ok-3mb.bin", Buffer.alloc(3 * 1024 * 1024, 0x11));
      const r2 = await sendOnAgent("over-total-3mb.bin", Buffer.alloc(3 * 1024 * 1024, 0x22));
      const r3 = await sendOnAgent("fill-2mb.bin", Buffer.alloc(2 * 1024 * 1024, 0x33));
      const r4 = await sendOnAgent("precheck-3mb.bin", Buffer.alloc(3 * 1024 * 1024, 0x44));
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(413);
      expect(r2.conn).not.toBe("close");
      expect(r3.status).toBe(200);
      expect(r4.status).toBe(413);
      expect(r4.conn).not.toBe("close");
    } finally {
      kaAgent.destroy();
    }

    const qTotalAfter = await sumDirStats(path.join(ctx.dataDir, "guest-quarantine", sidTotal));
    expect(qTotalAfter).toEqual({ count: 2, totalBytes: 5 * 1024 * 1024 });

    // 4. Vượt cap drain theo trần mới (maxTotalBytes + 1 MB = 6 MB cho phiên maxTotalMb=5, maxFileMb=3):
    // gửi Content-Length 8 MB (> 6 MB cap mới, dù < 16 MB cap cũ) -> trả 413 + Connection: close ngay, không đọc vô hạn.
    expect(
      computeGuestDrainCap({ maxFileBytes: 3 * 1024 * 1024, maxTotalBytes: 5 * 1024 * 1024 }),
    ).toBe(6 * 1024 * 1024);

    const overCap = await new Promise<{ status: number; conn: string | undefined }>((resolve, reject) => {
      const boundary = "----OverCapBound";
      const guard = setTimeout(() => reject(new Error("over-cap request hung")), 3000);
      guard.unref();
      const req = http.request(
        {
          host: "127.0.0.1",
          port: addr.port,
          path: "/api/guest/public/upload",
          method: "POST",
          headers: {
            "X-Guest-Token": tokTotal,
            "Content-Type": `multipart/form-data; boundary=${boundary}`,
            "Content-Length": String(8 * 1024 * 1024),
          },
        },
        (res) => {
          res.resume();
          res.once("end", () => {
            clearTimeout(guard);
            req.destroy();
            resolve({ status: res.statusCode ?? 0, conn: res.headers.connection });
          });
        },
      );
      req.on("error", () => undefined);
      req.write(Buffer.alloc(16 * 1024, 0x77));
    });
    expect(overCap.status).toBe(413);
    expect(overCap.conn).toBe("close");
  });

  it("hồi quy maxFile 50MB: tổng phiên gần đầy gửi 45MB nhận 413 đọc được không reset, đĩa không vượt trần, hoàn trả reserve và RAM/thời gian hợp lý", async () => {
    expect(
      computeGuestDrainCap({ maxFileBytes: 50 * 1024 * 1024, maxTotalBytes: 200 * 1024 * 1024 }),
    ).toBe(201 * 1024 * 1024);
    expect(
      computeGuestDrainCap({ maxFileBytes: 50 * 1024 * 1024, maxTotalBytes: 50 * 1024 * 1024 }),
    ).toBe(51 * 1024 * 1024);

    ctx = await makePairedApp({
      guestRateLimit: { uploadMax: 60, uploadWindowMs: 60_000, infoMax: 60, infoWindowMs: 60_000 },
    });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");

    const sumDirStats = async (dir: string): Promise<{ count: number; totalBytes: number }> => {
      const entries = await fs.readdir(dir).catch(() => [] as string[]);
      let totalBytes = 0;
      for (const name of entries) {
        const st = await fs.stat(path.join(dir, name)).catch(() => null);
        if (st) totalBytes += st.size;
      }
      return { count: entries.length, totalBytes };
    };

    // maxFileMb=50 (mặc định), maxTotalMb=50 (cap drain = 51 MB > 45 MB): đổ sẵn 48 MB (còn 2 MB trống)
    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Hồi quy 50MB gần đầy", maxFileMb: 50, maxTotalMb: 50, maxFiles: 10 });
    expect(created.status).toBe(200);
    const guestToken = created.body.data.token as string;
    const sessionId = created.body.data.session.id as string;
    const qDir = path.join(ctx.dataDir, "guest-quarantine", sessionId);

    const kaAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const streamGuestUpload = (
      filename: string,
      totalBytes: number,
      fillByte: number,
    ): Promise<{
      status: number;
      conn: string | undefined;
      body: string;
      peakHeapDelta: number;
      elapsedMs: number;
    }> =>
      new Promise((resolve, reject) => {
        const boundary = "----Guest50MBStreamBound";
        const head = Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        );
        const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
        const heapBefore = process.memoryUsage().heapUsed;
        let peakHeapDelta = 0;
        const startedAt = Date.now();

        const req = http.request(
          {
            host: "127.0.0.1",
            port: addr.port,
            path: "/api/guest/public/upload",
            method: "POST",
            agent: kaAgent,
            headers: {
              "X-Guest-Token": guestToken,
              "Content-Type": `multipart/form-data; boundary=${boundary}`,
              "Content-Length": String(head.length + totalBytes + tail.length),
            },
          },
          (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (d) => {
              body += d;
            });
            res.once("end", () => {
              resolve({
                status: res.statusCode ?? 0,
                conn: res.headers.connection,
                body,
                peakHeapDelta,
                elapsedMs: Date.now() - startedAt,
              });
            });
            res.once("error", reject);
          },
        );
        req.on("error", reject);

        void (async () => {
          try {
            const chunk = Buffer.alloc(256 * 1024, fillByte);
            req.write(head);
            let remaining = totalBytes;
            let iter = 0;
            while (remaining > 0) {
              const slice = remaining >= chunk.length ? chunk : chunk.subarray(0, remaining);
              remaining -= slice.length;
              if (!req.write(slice)) {
                await new Promise<void>((r) => req.once("drain", r));
              }
              iter += 1;
              if (iter % 16 === 0) {
                const delta = process.memoryUsage().heapUsed - heapBefore;
                if (delta > peakHeapDelta) peakHeapDelta = delta;
              }
            }
            req.end(tail);
          } catch (err) {
            req.destroy(err instanceof Error ? err : new Error(String(err)));
            reject(err);
          }
        })();
      });

    try {
      // 1. Nạp 48 MB hợp lệ (tổng gần đầy 48/50 MB, chỉ còn 2 MB)
      const fill48 = await streamGuestUpload("fill-48mb.bin", 48 * 1024 * 1024, 0x31);
      expect(fill48.status).toBe(200);
      expect(await sumDirStats(qDir)).toEqual({ count: 1, totalBytes: 48 * 1024 * 1024 });

      // 2. Gửi file 45 MB (<= maxFile 50 MB, > cap 32 MB cũ): chạm tổng 50 MB sau ~2 MB,
      // server xóa file dở, nhả reserve & xả sạch ~43 MB còn lại -> nhận 413 đọc được, không reset, không Connection: close!
      const reject45 = await streamGuestUpload("reject-45mb.bin", 45 * 1024 * 1024, 0x32);
      expect(reject45.status).toBe(413);
      expect(reject45.conn).not.toBe("close");
      const parsed413 = JSON.parse(reject45.body) as { ok: boolean; error: string };
      expect(parsed413.ok).toBe(false);
      expect(parsed413.error).toContain("50 MB");
      // O(1) streaming drain: heap delta thấp hơn hẳn 45 MB và thời gian hoàn tất hợp lý
      expect(reject45.peakHeapDelta).toBeLessThan(32 * 1024 * 1024);
      expect(reject45.elapsedMs).toBeLessThan(15_000);

      // Đĩa không vượt trần & reserve hoàn trả trọn vẹn về 48 MB
      expect(await sumDirStats(qDir)).toEqual({ count: 1, totalBytes: 48 * 1024 * 1024 });
      const infoAfter413 = await request(ctx.app.server)
        .get("/api/guest/public/info")
        .set("X-Guest-Token", guestToken);
      expect(infoAfter413.body.data.usage).toEqual({
        filesCount: 1,
        totalBytes: 48 * 1024 * 1024,
        textCount: 0,
      });

      // 3. Gửi tiếp 1 MB hợp lệ trên CÙNG kết nối keep-alive -> 200 (chứng minh hoàn trả reserve + socket sạch)
      const ok1 = await streamGuestUpload("followup-1mb.bin", 1 * 1024 * 1024, 0x33);
      expect(ok1.status).toBe(200);
      expect(await sumDirStats(qDir)).toEqual({ count: 2, totalBytes: 49 * 1024 * 1024 });
    } finally {
      kaAgent.destroy();
    }
  });

  it("hồi quy requireAuthDraining: 401 trên /api/upload, /api/camera, /api/shortcuts/* và PUT chunk xả có giới hạn 4 MB, không reset và cắt Connection: close khi vượt trần", async () => {
    ctx = await makePairedApp({ uploadIdleTimeoutMs: 5000 });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");

    const expectedError = "Thiết bị chưa ghép đôi hoặc token đã bị thu hồi";
    const sendRawUnauth = (opts: {
      method: "POST" | "PUT";
      path: string;
      contentType: string;
      body: Buffer;
    }): Promise<{ status: number; conn: string | undefined; json: { ok: boolean; error: string } }> =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port: addr.port,
            path: opts.path,
            method: opts.method,
            headers: {
              Authorization: "Bearer invalid-or-revoked-token",
              "Content-Type": opts.contentType,
              "Content-Length": String(opts.body.length),
              ...(opts.method === "PUT" ? { "X-Chunk-Offset": "0" } : {}),
            },
          },
          (res) => {
            let raw = "";
            res.setEncoding("utf8");
            res.on("data", (d) => {
              raw += d;
            });
            res.once("end", () => {
              resolve({
                status: res.statusCode ?? 0,
                conn: res.headers.connection,
                json: JSON.parse(raw) as { ok: boolean; error: string },
              });
            });
            res.once("error", reject);
          },
        );
        req.on("error", reject);
        req.end(opts.body);
      });

    // 1. 4 route multipart chia sẻ handleUpload: body 1 MB (<= 4 MB cap) trả 401 sạch, giữ đúng message
    const boundary = "----UnauthMultipartBound";
    const mpBody = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="unauth.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      Buffer.alloc(1024 * 1024, 0x61),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    for (const routePath of [
      "/api/upload",
      "/api/camera",
      "/api/shortcuts/upload",
      "/api/shortcuts/camera",
    ]) {
      const res = await sendRawUnauth({
        method: "POST",
        path: routePath,
        contentType: `multipart/form-data; boundary=${boundary}`,
        body: mpBody,
      });
      expect(res.status, routePath).toBe(401);
      expect(res.conn, routePath).not.toBe("close");
      expect(res.json, routePath).toEqual({ ok: false, error: expectedError });
    }
    expect(await fs.readdir(ctx.downloadDir)).toEqual([]);

    // 2. PUT /api/uploads/:id/chunk: body 2 MB (= chunk mặc định <= 4 MB cap) trả 401 sạch, không reset
    const chunkRes = await sendRawUnauth({
      method: "PUT",
      path: `/api/uploads/${crypto.randomUUID()}/chunk`,
      contentType: "application/octet-stream",
      body: Buffer.alloc(2 * 1024 * 1024, 0x62),
    });
    expect(chunkRes.status).toBe(401);
    expect(chunkRes.conn).not.toBe("close");
    expect(chunkRes.json).toEqual({ ok: false, error: expectedError });

    // 3. Quá trần chưa xác thực (> 4 MB, gửi Content-Length 10 MB) trên cả /api/upload lẫn PUT chunk -> 401 + Connection: close ngay
    for (const cfg of [
      {
        method: "POST" as const,
        path: "/api/upload",
        contentType: `multipart/form-data; boundary=${boundary}`,
      },
      {
        method: "PUT" as const,
        path: `/api/uploads/${crypto.randomUUID()}/chunk`,
        contentType: "application/octet-stream",
      },
    ]) {
      const overUnauth = await new Promise<{
        status: number;
        conn: string | undefined;
        json: { ok: boolean; error: string };
      }>((resolve, reject) => {
        const guard = setTimeout(() => reject(new Error(`${cfg.path} unauth over-cap hung`)), 3000);
        guard.unref();
        const req = http.request(
          {
            host: "127.0.0.1",
            port: addr.port,
            path: cfg.path,
            method: cfg.method,
            headers: {
              Authorization: "Bearer invalid-or-revoked-token",
              "Content-Type": cfg.contentType,
              "Content-Length": String(10 * 1024 * 1024),
              ...(cfg.method === "PUT" ? { "X-Chunk-Offset": "0" } : {}),
            },
          },
          (res) => {
            let raw = "";
            res.setEncoding("utf8");
            res.on("data", (d) => {
              raw += d;
            });
            res.once("end", () => {
              clearTimeout(guard);
              req.destroy();
              resolve({
                status: res.statusCode ?? 0,
                conn: res.headers.connection,
                json: JSON.parse(raw) as { ok: boolean; error: string },
              });
            });
          },
        );
        req.on("error", () => undefined);
        req.write(Buffer.alloc(16 * 1024, 0x63));
      });
      expect(overUnauth.status, cfg.path).toBe(401);
      expect(overUnauth.conn, cfg.path).toBe("close");
      expect(overUnauth.json, cfg.path).toEqual({ ok: false, error: expectedError });
    }
  });

  it("hồi quy bypass multipart field lớn: field không filename vượt cap bị 413/không nuốt vô hạn/usage đĩa sạch; field nhỏ hợp lệ vẫn 200 (cả khách lẫn paired /api/upload)", async () => {
    ctx = await makePairedApp({
      uploadIdleTimeoutMs: 5000,
      guestRateLimit: { uploadMax: 60, uploadWindowMs: 60_000, infoMax: 60, infoWindowMs: 60_000 },
    });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");

    const sumDirStats = async (dir: string): Promise<{ count: number; totalBytes: number }> => {
      const entries = await fs.readdir(dir).catch(() => [] as string[]);
      let totalBytes = 0;
      for (const name of entries) {
        const st = await fs.stat(path.join(dir, name)).catch(() => null);
        if (st) totalBytes += st.size;
      }
      return { count: entries.length, totalBytes };
    };

    // Ghi nhận status/Connection/bytesRead thực tế phía server để dù Winsock trên Windows có RST
    // ăn mất response ở ca over-cap (đã vượt trần), test vẫn chứng minh chặt server trả đúng
    // 413 + Connection: close và ngừng đọc quanh mốc cap (không che lỗi server).
    type ServerResponseRecord = {
      path: string;
      statusCode: number;
      connection: string | undefined;
      socketBytesRead: number;
      done: Promise<void>;
    };
    const serverResponses: ServerResponseRecord[] = [];
    const onServerRequest = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      const rec: ServerResponseRecord = {
        path: (req.url ?? "").split("?")[0] ?? "",
        statusCode: 0,
        connection: undefined,
        socketBytesRead: 0,
        done: Promise.resolve(),
      };
      const origWriteHead = res.writeHead.bind(res);
      res.writeHead = ((...args: Parameters<typeof res.writeHead>) => {
        const maybeHeaders = args.find(
          (a): a is http.OutgoingHttpHeaders =>
            typeof a === "object" && a !== null && !Array.isArray(a),
        );
        if (maybeHeaders) {
          for (const [k, v] of Object.entries(maybeHeaders)) {
            if (k.toLowerCase() === "connection") {
              rec.connection = Array.isArray(v)
                ? v.join(", ").toLowerCase()
                : String(v).toLowerCase();
            }
          }
        }
        return origWriteHead(...args);
      }) as typeof res.writeHead;
      rec.done = new Promise<void>((resolve) => {
        let recorded = false;
        const record = (): void => {
          if (recorded) return;
          recorded = true;
          rec.statusCode = res.statusCode;
          if (!rec.connection) {
            const conn = res.getHeader("connection");
            rec.connection = Array.isArray(conn)
              ? conn.join(", ").toLowerCase()
              : typeof conn === "string"
                ? conn.toLowerCase()
                : undefined;
          }
          // streamFieldPlusFile dùng agent: false (socket TCP mới hoàn toàn) -> socket.bytesRead
          // phản ánh chính xác tổng byte (kể cả gói đầu Node đã đọc trước khi emit "request").
          rec.socketBytesRead = req.socket?.bytesRead ?? 0;
          resolve();
        };
        res.once("finish", record);
        res.once("close", record);
      });
      serverResponses.push(rec);
    };
    ctx.app.server.on("request", onServerRequest);

    const takeServerResponse = async (expectedPath: string): Promise<ServerResponseRecord> => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const idx = serverResponses.findIndex((r) => r.path === expectedPath);
        if (idx >= 0) {
          const [rec] = serverResponses.splice(idx, 1);
          await rec!.done;
          return rec!;
        }
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`No server response recorded for ${expectedPath}`);
    };

    try {
      // Phiên khách maxFile=1MB, maxTotal=5MB -> cap drain = 6 MB, overhead phi-file <= 1 MB
      const created = await request(ctx.app.server)
        .post("/api/guest/sessions")
        .send({ label: "Chặn field lớn", maxFileMb: 1, maxTotalMb: 5, maxFiles: 10 });
      expect(created.status).toBe(200);
      const guestToken = created.body.data.token as string;
      const sessionId = created.body.data.session.id as string;
      const qDir = path.join(ctx.dataDir, "guest-quarantine", sessionId);

      const streamFieldPlusFile = (opts: {
        path: string;
        headers: Record<string, string>;
        fieldBytes: number;
        fileBytes: number;
        chunked: boolean;
        filename?: string;
        /**
         * Với test vượt cap: dừng bơm sau mốc byte này (giữ thân request chưa đóng) và đợi server cắt.
         */
        stopWritingAfterBytes?: number;
        /**
         * Chỉ bật cho ca cố tình vượt cap: trên Windows (Winsock IOCP), server đóng socket khi
         * recv buffer còn byte dư có thể sinh TCP RST -> ECANCELED/ECONNRESET/EPIPE ở phía client.
         * Ca trong cap TUYỆT ĐỐI không bật cờ này (bắt buộc đọc được 413/200 không reset).
         */
        allowOverCapReset?: boolean;
        /** Tạm dừng giữa chừng (sau khi gửi pauseAfterBytes) rồi đợi releasePause mới gửi phần còn lại. */
        pauseAfterBytes?: number;
        onPaused?: () => void;
        releasePause?: Promise<void>;
      }): Promise<{
        status: number;
        conn: string | undefined;
        body: string;
        bytesWrittenByClient: number;
        stoppedEarly: boolean;
        closedWithoutResponse: boolean;
        errCode?: string;
      }> =>
        new Promise((resolve, reject) => {
          const boundary = "----FieldBypassBound";
          const fieldHead = Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="note"\r\nContent-Type: text/plain\r\n\r\n`,
          );
          const fileHead = Buffer.from(
            `\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${opts.filename ?? "small.txt"}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
          );
          const fileBuf = Buffer.alloc(opts.fileBytes, 0x46);
          const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
          const totalLen =
            fieldHead.length + opts.fieldBytes + fileHead.length + fileBuf.length + tail.length;

          let settled = false;
          let stopWriting = false;
          let bytesWrittenByClient = 0;
          let stoppedEarly = false;
          let reqErrCode: string | undefined;

          const guard = setTimeout(() => {
            if (!settled) {
              settled = true;
              req.destroy();
              reject(new Error(`streamFieldPlusFile(${opts.path}) hung`));
            }
          }, 10_000);
          guard.unref();

          const req = http.request(
            {
              host: "127.0.0.1",
              port: addr.port,
              path: opts.path,
              method: "POST",
              // Chỉ dùng agent: false (socket TCP mới hoàn toàn) cho ca over-cap để đo socketBytesRead
              // chính xác; ca trong cap giữ keep-alive mặc định để kiểm chứng server KHÔNG ép Connection: close.
              ...(opts.allowOverCapReset ? { agent: false } : {}),
              headers: {
                ...opts.headers,
                "Content-Type": `multipart/form-data; boundary=${boundary}`,
                ...(opts.chunked ? {} : { "Content-Length": String(totalLen) }),
              },
            },
            (res) => {
              stopWriting = true;
              let body = "";
              res.setEncoding("utf8");
              res.on("data", (d) => {
                body += d;
              });
              res.once("end", () => {
                if (!settled) {
                  settled = true;
                  clearTimeout(guard);
                  req.destroy();
                  resolve({
                    status: res.statusCode ?? 0,
                    conn: res.headers.connection,
                    body,
                    bytesWrittenByClient,
                    stoppedEarly,
                    closedWithoutResponse: false,
                  });
                }
              });
            },
          );
          req.on("error", (err: NodeJS.ErrnoException) => {
            reqErrCode = err.code ?? err.message;
            stopWriting = true;
            stoppedEarly = true;
          });
          req.once("close", () => {
            stopWriting = true;
            if (!settled) {
              settled = true;
              clearTimeout(guard);
              if (opts.allowOverCapReset) {
                resolve({
                  status: 0,
                  conn: undefined,
                  body: "",
                  bytesWrittenByClient,
                  stoppedEarly: true,
                  closedWithoutResponse: true,
                  ...(reqErrCode ? { errCode: reqErrCode } : {}),
                });
                return;
              }
              reject(
                new Error(
                  `streamFieldPlusFile(${opts.path}) closed without response (err=${reqErrCode ?? "none"}, sent=${bytesWrittenByClient})`,
                ),
              );
            }
          });

          void (async () => {
            const chunk = Buffer.alloc(64 * 1024, 0x41);
            let didPause = false;
            const sendPiece = async (buf: Buffer): Promise<boolean> => {
              if (stopWriting || req.destroyed) {
                stoppedEarly = true;
                return false;
              }
              bytesWrittenByClient += buf.length;
              if (!req.write(buf)) {
                await new Promise<void>((r) => {
                  const done = (): void => {
                    req.off("drain", done);
                    req.off("close", done);
                    req.off("error", done);
                    r();
                  };
                  req.once("drain", done);
                  req.once("close", done);
                  req.once("error", done);
                });
              }
              if (stopWriting || req.destroyed) {
                stoppedEarly = true;
                return false;
              }
              if (
                !didPause &&
                opts.pauseAfterBytes !== undefined &&
                bytesWrittenByClient >= opts.pauseAfterBytes
              ) {
                didPause = true;
                opts.onPaused?.();
                await opts.releasePause;
              }
              return !stopWriting && !req.destroyed;
            };

            if (!(await sendPiece(fieldHead))) return;
            let rem = opts.fieldBytes;
            while (rem > 0) {
              if (
                opts.stopWritingAfterBytes !== undefined &&
                bytesWrittenByClient >= opts.stopWritingAfterBytes
              ) {
                // Giữ kết nối mở chờ server cắt theo cap (nếu server không cắt thì guard 10s sẽ báo fail).
                stoppedEarly = true;
                return;
              }
              const slice = rem >= chunk.length ? chunk : chunk.subarray(0, rem);
              rem -= slice.length;
              if (!(await sendPiece(slice))) return;
            }
            if (!(await sendPiece(fileHead))) return;
            if (!(await sendPiece(fileBuf))) return;
            if (!stopWriting && !req.destroyed) {
              bytesWrittenByClient += tail.length;
              req.end(tail);
            } else {
              stoppedEarly = true;
            }
          })();
        });

      const OVER_CAP_RESET_CODES = ["ECANCELED", "ECONNRESET", "EPIPE"];

      // 1. Guest: field 20 MB + file nhỏ với Content-Length (vượt cap 6 MB) -> chặn ngay trước khóa,
      // trả 413 + Connection: close khi client mới gửi 64 KB (không nuốt 20 MB), 0 file trên đĩa.
      serverResponses.length = 0;
      const guestFieldCL = await streamFieldPlusFile({
        path: "/api/guest/public/upload",
        headers: { "X-Guest-Token": guestToken },
        fieldBytes: 20 * 1024 * 1024,
        fileBytes: 1024,
        chunked: false,
        filename: "bypass-cl.txt",
        stopWritingAfterBytes: 64 * 1024,
        allowOverCapReset: true,
      });
      const srvGuestCL = await takeServerResponse("/api/guest/public/upload");
      expect(srvGuestCL.statusCode).toBe(413);
      expect(srvGuestCL.connection).toBe("close");
      expect(srvGuestCL.socketBytesRead).toBeLessThan(512 * 1024);
      expect(guestFieldCL.bytesWrittenByClient).toBeLessThan(256 * 1024);
      if (guestFieldCL.closedWithoutResponse) {
        expect(OVER_CAP_RESET_CODES).toContain(guestFieldCL.errCode);
      } else {
        expect(guestFieldCL.status).toBe(413);
        expect(guestFieldCL.conn).toBe("close");
        expect(JSON.parse(guestFieldCL.body)).toMatchObject({ ok: false });
      }

      // 2. Guest: field 20 MB + file nhỏ với Transfer-Encoding: chunked (không có Content-Length)
      // -> đẩy qua mốc 6 MB (6.25 MB) rồi giữ thân request mở: bộ đếm byte thô phải cắt ngay tại cap 6 MB
      // và trả 413 + Connection: close mà KHÔNG nuốt 13.75 MB còn lại (trên Windows chấp nhận
      // Winsock RST ở phía client CHỈ khi server đã xác nhận 413 + Connection: close quanh mốc 6 MB).
      serverResponses.length = 0;
      const guestFieldChunked = await streamFieldPlusFile({
        path: "/api/guest/public/upload",
        headers: { "X-Guest-Token": guestToken },
        fieldBytes: 20 * 1024 * 1024,
        fileBytes: 1024,
        chunked: true,
        filename: "bypass-chunked.txt",
        stopWritingAfterBytes: 6 * 1024 * 1024 + 256 * 1024,
        allowOverCapReset: true,
      });
      const srvGuestChunked = await takeServerResponse("/api/guest/public/upload");
      expect(srvGuestChunked.statusCode).toBe(413);
      expect(srvGuestChunked.connection).toBe("close");
      expect(srvGuestChunked.socketBytesRead).toBeGreaterThanOrEqual(6 * 1024 * 1024);
      expect(srvGuestChunked.socketBytesRead).toBeLessThan(7 * 1024 * 1024);
      expect(guestFieldChunked.bytesWrittenByClient).toBeGreaterThanOrEqual(6 * 1024 * 1024);
      expect(guestFieldChunked.bytesWrittenByClient).toBeLessThan(7 * 1024 * 1024);
      if (guestFieldChunked.closedWithoutResponse) {
        expect(OVER_CAP_RESET_CODES).toContain(guestFieldChunked.errCode);
      } else {
        expect(guestFieldChunked.status).toBe(413);
        expect(guestFieldChunked.conn).toBe("close");
        expect(JSON.parse(guestFieldChunked.body)).toMatchObject({ ok: false });
      }

      // Đĩa & usage phiên khách vẫn hoàn toàn sạch (0 file, 0 byte) sau cả 2 probe field 20 MB
      expect(await sumDirStats(qDir)).toEqual({ count: 0, totalBytes: 0 });
      const infoClean = await request(ctx.app.server)
        .get("/api/guest/public/info")
        .set("X-Guest-Token", guestToken);
      expect(infoClean.body.data.usage).toEqual({ filesCount: 0, totalBytes: 0, textCount: 0 });

      // 3 & 4. Guest: field 2.5 MB (> 1 MB overhead, <= 6 MB cap drain) tạm dừng ở 1.5 MB (lúc này server
      // đã chặn overhead 1 MB, NHẢ KHÓA và đang drain): trong lúc đang drain, upload hợp lệ có field phụ
      // nhỏ (8 KB) + file 32 KB trên CÙNG phiên phải đi qua ngay với 200 OK; sau đó gửi nốt phần còn lại
      // của field 2.5 MB -> BẮT BUỘC nhận 413 đọc được KHÔNG Connection: close và không reset!
      let resolvePaused!: () => void;
      const pausedReached = new Promise<void>((r) => {
        resolvePaused = r;
      });
      let releaseFieldDrain!: () => void;
      const releaseFieldDrainPromise = new Promise<void>((r) => {
        releaseFieldDrain = r;
      });

      const guestFieldInCapPromise = streamFieldPlusFile({
        path: "/api/guest/public/upload",
        headers: { "X-Guest-Token": guestToken },
        fieldBytes: 2560 * 1024,
        fileBytes: 1024,
        chunked: false,
        filename: "overhead-in-cap.txt",
        pauseAfterBytes: 1536 * 1024,
        onPaused: () => resolvePaused(),
        releasePause: releaseFieldDrainPromise,
      });
      await pausedReached;

      const guestValidWithField = await streamFieldPlusFile({
        path: "/api/guest/public/upload",
        headers: { "X-Guest-Token": guestToken },
        fieldBytes: 8 * 1024,
        fileBytes: 32 * 1024,
        chunked: false,
        filename: "valid-with-note.txt",
      });
      expect(guestValidWithField.status).toBe(200);
      expect(guestValidWithField.closedWithoutResponse).toBe(false);

      releaseFieldDrain();
      const guestFieldInCap = await guestFieldInCapPromise;
      expect(guestFieldInCap.closedWithoutResponse).toBe(false);
      expect(guestFieldInCap.status).toBe(413);
      expect(guestFieldInCap.conn).not.toBe("close");
      expect(guestFieldInCap.stoppedEarly).toBe(false);
      expect(JSON.parse(guestFieldInCap.body)).toMatchObject({ ok: false });

      // Đĩa & usage chỉ ghi nhận đúng file hợp lệ 32 KB
      expect(await sumDirStats(qDir)).toEqual({ count: 1, totalBytes: 32 * 1024 });
      const infoAfterValid = await request(ctx.app.server)
        .get("/api/guest/public/info")
        .set("X-Guest-Token", guestToken);
      expect(infoAfterValid.body.data.usage).toEqual({
        filesCount: 1,
        totalBytes: 32 * 1024,
        textCount: 0,
      });

      // 5. Paired /api/upload: field 25 MB chunked (> 2 MB overhead và > 16 MB drain cap), dừng bơm
      // ở 16.25 MB giữ thân mở -> server cắt ngay tại 16 MB và trả 413 + Connection: close, 0 file trên đĩa;
      // sau đó field phụ nhỏ (8 KB) + file 16 KB vẫn 200 OK!
      serverResponses.length = 0;
      const pairedFieldOver = await streamFieldPlusFile({
        path: "/api/upload",
        headers: { ...ctx.auth },
        fieldBytes: 25 * 1024 * 1024,
        fileBytes: 1024,
        chunked: true,
        filename: "paired-bypass.txt",
        stopWritingAfterBytes: 16 * 1024 * 1024 + 256 * 1024,
        allowOverCapReset: true,
      });
      const srvPairedOver = await takeServerResponse("/api/upload");
      expect(srvPairedOver.statusCode).toBe(413);
      expect(srvPairedOver.connection).toBe("close");
      expect(srvPairedOver.socketBytesRead).toBeGreaterThanOrEqual(16 * 1024 * 1024);
      expect(srvPairedOver.socketBytesRead).toBeLessThan(17 * 1024 * 1024);
      expect(pairedFieldOver.bytesWrittenByClient).toBeGreaterThanOrEqual(16 * 1024 * 1024);
      expect(pairedFieldOver.bytesWrittenByClient).toBeLessThan(17 * 1024 * 1024);
      if (pairedFieldOver.closedWithoutResponse) {
        expect(OVER_CAP_RESET_CODES).toContain(pairedFieldOver.errCode);
      } else {
        expect(pairedFieldOver.status).toBe(413);
        expect(pairedFieldOver.conn).toBe("close");
      }
      expect(await sumDirStats(ctx.downloadDir)).toEqual({ count: 0, totalBytes: 0 });

      const pairedValidWithField = await streamFieldPlusFile({
        path: "/api/upload",
        headers: { ...ctx.auth },
        fieldBytes: 8 * 1024,
        fileBytes: 16 * 1024,
        chunked: false,
        filename: "paired-ok-with-field.txt",
      });
      expect(pairedValidWithField.closedWithoutResponse).toBe(false);
      expect(pairedValidWithField.status).toBe(200);
      expect(await sumDirStats(ctx.downloadDir)).toEqual({ count: 1, totalBytes: 16 * 1024 });
    } finally {
      ctx.app.server.off("request", onServerRequest);
    }
  });

  it("hồi quy vòng đời >50 multipart field (guest & paired): trả 413/400 đọc được không treo, dọn sạch file/reserve/lock và phiên dùng lại được ngay", async () => {
    ctx = await makePairedApp({
      uploadIdleTimeoutMs: 5000,
      guestRateLimit: { uploadMax: 60, uploadWindowMs: 60_000, infoMax: 60, infoWindowMs: 60_000 },
    });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const buildManyFieldsMultipart = (
      fieldCount: number,
      fileFirst: boolean,
      filename: string,
    ): { boundary: string; body: Buffer } => {
      const boundary = "----ManyFieldsLifecycleBound";
      const chunks: string[] = [];
      const filePart =
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: text/plain\r\n\r\n` +
        `noi-dung-file-nho\r\n`;
      if (fileFirst) chunks.push(filePart);
      for (let i = 0; i < fieldCount; i += 1) {
        chunks.push(
          `--${boundary}\r\nContent-Disposition: form-data; name="f${i}"\r\n\r\nval-${i}\r\n`,
        );
      }
      if (!fileFirst) chunks.push(filePart);
      chunks.push(`--${boundary}--\r\n`);
      return { boundary, body: Buffer.from(chunks.join(""), "utf8") };
    };

    // 1. Paired /api/upload: cả (55 field + file) lẫn (file + 60 field) đều trả 400 đọc được, không reset, không file mồ côi
    for (const [count, fileFirst, name] of [
      [55, false, "orphan-after-fields.txt"],
      [60, true, "orphan-before-fields.txt"],
    ] as const) {
      const { boundary, body } = buildManyFieldsMultipart(count, fileFirst, name);
      const res = await fetch(`${baseUrl}/api/upload`, {
        method: "POST",
        headers: {
          ...ctx.auth,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
        },
        body: new Uint8Array(body),
      });
      expect(res.status, `paired ${count} fileFirst=${fileFirst}`).toBe(400);
      const json = (await res.json()) as { ok: boolean; error: string };
      expect(json.ok).toBe(false);
      expect(json.error).toBeTruthy();
    }
    expect(await fs.readdir(ctx.downloadDir)).toEqual([]);

    // Paired upload hợp lệ ngay sau đó vẫn hoạt động bình thường
    const pairedOk = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("ok-sau-55-field"), "paired-after-fields.txt");
    expect(pairedOk.status).toBe(200);
    expect(await fs.readdir(ctx.downloadDir)).toEqual(["paired-after-fields.txt"]);

    // 2. Guest /api/guest/public/upload: cả (55 field + file) lẫn (file + 60 field) đều trả 413 đọc được,
    // không file mồ côi, usage về 0, nhả khóa phiên để upload hợp lệ tiếp theo đi qua 200 ngay lập tức!
    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Vòng đời >50 field", maxFileMb: 1, maxTotalMb: 5, maxFiles: 10 });
    expect(created.status).toBe(200);
    const guestToken = created.body.data.token as string;
    const sessionId = created.body.data.session.id as string;
    const qDir = path.join(ctx.dataDir, "guest-quarantine", sessionId);

    for (const [count, fileFirst, name] of [
      [55, false, "guest-after-fields.txt"],
      [60, true, "guest-before-fields.txt"],
    ] as const) {
      const { boundary, body } = buildManyFieldsMultipart(count, fileFirst, name);
      const res = await fetch(`${baseUrl}/api/guest/public/upload`, {
        method: "POST",
        headers: {
          "X-Guest-Token": guestToken,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
        },
        body: new Uint8Array(body),
      });
      expect(res.status, `guest ${count} fileFirst=${fileFirst}`).toBe(413);
      const json = (await res.json()) as { ok: boolean; error: string };
      expect(json.ok).toBe(false);
      expect(json.error).toBeTruthy();
    }

    expect(await fs.readdir(qDir).catch(() => [])).toEqual([]);
    const infoClean = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", guestToken);
    expect(infoClean.body.data.usage).toEqual({ filesCount: 0, totalBytes: 0, textCount: 0 });

    // Phiên khách vẫn dùng lại được ngay (không kẹt lock, không kẹt filesCount)
    const okForm = new FormData();
    okForm.append("file", new Blob([Buffer.from("hop-le-sau-60-field")]), "guest-ok-after.txt");
    const guestOk = await fetch(`${baseUrl}/api/guest/public/upload`, {
      method: "POST",
      headers: { "X-Guest-Token": guestToken },
      body: okForm,
    });
    expect(guestOk.status).toBe(200);
    await guestOk.arrayBuffer();
    expect(await fs.readdir(qDir)).toEqual(["guest-ok-after.txt"]);
    const infoAfter = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", guestToken);
    expect(infoAfter.body.data.usage).toEqual({
      filesCount: 1,
      totalBytes: Buffer.byteLength("hop-le-sau-60-field"),
      textCount: 0,
    });
  });

  it("hồi quy shutdown: app.close() khi đang drain giữa chừng (guest field 2.5MB dừng ở 1.5MB & unauth 401) hoàn tất nhanh, không AVV_ERR_READY_TIMEOUT", async () => {
    // 1. app.close() khi guest upload đang ở giữa sendEarlyReject drain (idle timeout 60s để chắc chắn không ăn may nhờ idle)
    const appA = await makePairedApp({
      uploadIdleTimeoutMs: 60_000,
      guestRateLimit: { uploadMax: 60, uploadWindowMs: 60_000, infoMax: 60, infoWindowMs: 60_000 },
    });
    let danglingReqA: http.ClientRequest | null = null;
    try {
      await appA.app.listen({ port: 0, host: "127.0.0.1" });
      const addrA = appA.app.server.address();
      if (!addrA || typeof addrA === "string") throw new Error("no address");

      const created = await request(appA.app.server)
        .post("/api/guest/sessions")
        .send({ label: "Close mid-drain", maxFileMb: 1, maxTotalMb: 5, maxFiles: 10 });
      const guestToken = created.body.data.token as string;

      const boundary = "----CloseMidDrainBound";
      const fieldHead = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="note"\r\nContent-Type: text/plain\r\n\r\n`,
      );
      const fileHead = Buffer.from(
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="small.txt"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      );
      const tail = Buffer.from(`ok\r\n--${boundary}--\r\n`);
      const fieldBytes = 2560 * 1024;
      const totalLen = fieldHead.length + fieldBytes + fileHead.length + tail.length;

      danglingReqA = http.request(
        {
          host: "127.0.0.1",
          port: addrA.port,
          path: "/api/guest/public/upload",
          method: "POST",
          headers: {
            "X-Guest-Token": guestToken,
            "Content-Type": `multipart/form-data; boundary=${boundary}`,
            "Content-Length": String(totalLen),
          },
        },
        (res) => {
          res.resume();
        },
      );
      danglingReqA.on("error", () => undefined);
      danglingReqA.write(fieldHead);
      await new Promise<void>((resolve) => {
        danglingReqA!.write(Buffer.alloc(1536 * 1024, 0x41), () => resolve());
      });

      // Đồng bộ chắc chắn server đã vượt overhead 1 MB, nhả lock và đang đứng trong drainRequestBodyBounded:
      // 1 request hợp lệ cùng phiên đi qua 200 chứng minh request 2.5MB đã vào giai đoạn drain.
      const probeForm = new FormData();
      probeForm.append("file", new Blob([Buffer.from("probe")]), "probe.txt");
      const probeRes = await fetch(`http://127.0.0.1:${addrA.port}/api/guest/public/upload`, {
        method: "POST",
        headers: { "X-Guest-Token": guestToken },
        body: probeForm,
      });
      expect(probeRes.status).toBe(200);
      await probeRes.arrayBuffer();

      const tCloseA = Date.now();
      await appA.app.close();
      expect(Date.now() - tCloseA).toBeLessThan(3000);
    } finally {
      danglingReqA?.destroy();
      await appA.cleanup().catch(() => undefined);
    }

    // 2. app.close() khi requireAuthDraining (localAbort drain trên 401 /api/upload) đang đứng chờ body
    const appB = await makePairedApp({ uploadIdleTimeoutMs: 60_000 });
    let danglingReqB: http.ClientRequest | null = null;
    try {
      await appB.app.listen({ port: 0, host: "127.0.0.1" });
      const addrB = appB.app.server.address();
      if (!addrB || typeof addrB === "string") throw new Error("no address");

      const boundary = "----CloseUnauthDrainBound";
      danglingReqB = http.request(
        {
          host: "127.0.0.1",
          port: addrB.port,
          path: "/api/upload",
          method: "POST",
          headers: {
            Authorization: "Bearer revoked-token-close-test",
            "Content-Type": `multipart/form-data; boundary=${boundary}`,
            "Content-Length": String(2 * 1024 * 1024),
          },
        },
        (res) => {
          res.resume();
        },
      );
      danglingReqB.on("error", () => undefined);
      await new Promise<void>((resolve) => {
        danglingReqB!.write(Buffer.alloc(256 * 1024, 0x42), () => resolve());
      });
      // Đợi nhẹ để request vào tới requireAuthDraining -> drainRequestBodyBounded
      await new Promise((r) => setTimeout(r, 80));

      const tCloseB = Date.now();
      await appB.app.close();
      expect(Date.now() - tCloseB).toBeLessThan(3000);
    } finally {
      danglingReqB?.destroy();
      await appB.cleanup().catch(() => undefined);
    }
  });

  it("hồi quy bảo mật: file .msix và các gói/script Windows mới gắn cảnh báo, không tự mở và chặn open 403 (cả upload thường lẫn duyệt từ khách)", async () => {
    ctx = await makePairedApp();
    await request(ctx.app.server).put("/api/settings").send({ inboxAutoOpenFiles: true });

    // 0. Kiểm tra đủ 9 đuôi Windows nguy hiểm mới bổ sung
    for (const ext of [
      ".msix",
      ".appx",
      ".msixbundle",
      ".appxbundle",
      ".chm",
      ".scf",
      ".sct",
      ".application",
      ".xbap",
    ]) {
      expect(isDangerousFilename(`payload${ext}`), ext).toBe(true);
      expect(isDangerousFilename(`PAYLOAD${ext.toUpperCase()}`), ext.toUpperCase()).toBe(true);
    }

    // 1. Upload .msix trực tiếp từ thiết bị đã ghép
    const upMsix = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("PK-mock-msix"), "app-cai-dat.msix");
    expect(upMsix.status).toBe(200);
    const msixFile = upMsix.body.data.files[0] as {
      inboxId: string;
      category: string;
      dangerous?: boolean;
      warning?: string;
    };
    expect(msixFile.dangerous).toBe(true);
    expect(msixFile.warning).toBeTruthy();
    expect(msixFile.category).toBe("other");
    expect(ctx.adapter.openedFiles).toEqual([]);

    const openMsix = await request(ctx.app.server)
      .post(`/api/inbox/${msixFile.inboxId}/open`)
      .set(ctx.auth)
      .send({});
    expect(openMsix.status).toBe(403);
    expect(ctx.adapter.openedFiles).toEqual([]);

    // 2. Khách gửi .msix -> khu cách ly gắn dangerous=true, sau khi chủ PC duyệt vẫn gắn cảnh báo, không tự mở và mở thủ công bị 403
    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Khách gửi msix" });
    const guestToken = created.body.data.token as string;

    const guestMsix = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set("X-Guest-Token", guestToken)
      .attach("file", Buffer.from("PK-guest-msix"), "goi-khach.msix");
    expect(guestMsix.status).toBe(200);
    expect(guestMsix.body.data.items[0].dangerous).toBe(true);

    const pendingId = guestMsix.body.data.items[0].id as string;
    const approved = await request(ctx.app.server)
      .post(`/api/guest/pending/${pendingId}/approve`)
      .send({});
    expect(approved.status).toBe(200);
    expect(approved.body.data.item.dangerous).toBe(true);
    expect(approved.body.data.item.warning).toBeTruthy();
    expect(ctx.adapter.openedFiles).toEqual([]);

    const openApprovedMsix = await request(ctx.app.server)
      .post(`/api/inbox/${approved.body.data.item.id}/open`)
      .send({});
    expect(openApprovedMsix.status).toBe(403);
    expect(ctx.adapter.openedFiles).toEqual([]);
  });
});

describe("2) Đứt mạng gửi tiếp (Resumable Chunked Upload) + kiểm tra SHA-256", () => {
  it("IncrementalSha256 thuần JS khớp tuyệt đối với node:crypto trên các biên block và dữ liệu nhiều mảnh", () => {
    const vectors: Uint8Array[] = [
      new Uint8Array(0),
      Buffer.from("abc"),
      Buffer.alloc(55, 0x61),
      Buffer.alloc(56, 0x62),
      Buffer.alloc(64, 0x63),
      Buffer.alloc(65, 0x64),
      Buffer.alloc(128, 0x65),
      crypto.randomBytes(314_159),
    ];
    for (const v of vectors) {
      const nodeHex = crypto.createHash("sha256").update(v).digest("hex");
      expect(sha256Hex(v), `len=${v.length}`).toBe(nodeHex);
    }

    // Kiểm tra băm từng mảnh không đều (streaming) khớp Node native
    const big = crypto.randomBytes(512 * 1024 + 77);
    const inc = new IncrementalSha256();
    let pos = 0;
    for (const step of [13, 64, 1023, 65536, 100000, big.length]) {
      if (pos >= big.length) break;
      const end = Math.min(big.length, pos + step);
      inc.update(big.subarray(pos, end));
      pos = end;
    }
    expect(inc.digestHex()).toBe(crypto.createHash("sha256").update(big).digest("hex"));
  });

  it("ngắt giữa chừng khi đang gửi chunk rồi resume hoàn tất đúng từng byte + trạng thái verified", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const totalSize = 300 * 1024; // 300 KB
    const chunkSize = 100 * 1024; // 3 chunks
    const payload = crypto.randomBytes(totalSize);
    const expectedHash = crypto.createHash("sha256").update(payload).digest("hex");

    // 1. Init phiên upload nối tiếp
    const initRes = await request(ctx.app.server)
      .post("/api/uploads/init")
      .set(ctx.auth)
      .send({ filename: "video-ngat-mang.bin", size: totalSize, chunkSize });
    expect(initRes.status).toBe(200);
    const uploadId = initRes.body.data.uploadId as string;

    // 2. Gửi chunk 0 (0..100KB) thành công
    const c0 = await request(ctx.app.server)
      .put(`/api/uploads/${uploadId}/chunk`)
      .set({ ...ctx.auth, "Content-Type": "application/octet-stream", "X-Chunk-Offset": "0" })
      .send(payload.subarray(0, chunkSize));
    expect(c0.status).toBe(200);
    expect(c0.body.data.offset).toBe(chunkSize);

    // 3. Mô phỏng đứt mạng giữa chừng khi gửi chunk 1 (gửi nửa chunk rồi hủy socket TCP)
    await new Promise<void>((resolve) => {
      const req = http.request({
        host: "127.0.0.1",
        port: addr.port,
        path: `/api/uploads/${uploadId}/chunk`,
        method: "PUT",
        headers: {
          Authorization: `Bearer ${ctx!.token}`,
          "Content-Type": "application/octet-stream",
          "X-Chunk-Offset": String(chunkSize),
          "Content-Length": String(chunkSize),
        },
      });
      req.on("error", () => resolve());
      req.write(payload.subarray(chunkSize, chunkSize + 32 * 1024));
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 60);
    });
    await new Promise((r) => setTimeout(r, 150));

    // 4. Hỏi lại server -> offset vẫn sạch ở đúng ranh giới chunk 0 (100 KB), không bị rác nửa chunk!
    const statusRes = await request(ctx.app.server)
      .get(`/api/uploads/${uploadId}`)
      .set(ctx.auth);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.offset).toBe(chunkSize);

    // 5. Gửi nối tiếp chunk 1 và chunk 2 rồi complete với SHA-256 đúng
    const c1 = await request(ctx.app.server)
      .put(`/api/uploads/${uploadId}/chunk`)
      .set({ ...ctx.auth, "Content-Type": "application/octet-stream", "X-Chunk-Offset": String(chunkSize) })
      .send(payload.subarray(chunkSize, chunkSize * 2));
    expect(c1.status).toBe(200);
    expect(c1.body.data.offset).toBe(chunkSize * 2);

    const c2 = await request(ctx.app.server)
      .put(`/api/uploads/${uploadId}/chunk`)
      .set({ ...ctx.auth, "Content-Type": "application/octet-stream", "X-Chunk-Offset": String(chunkSize * 2) })
      .send(payload.subarray(chunkSize * 2));
    expect(c2.status).toBe(200);
    expect(c2.body.data.offset).toBe(totalSize);

    const doneRes = await request(ctx.app.server)
      .post(`/api/uploads/${uploadId}/complete`)
      .set(ctx.auth)
      .send({ expectedSha256: expectedHash });
    expect(doneRes.status).toBe(200);
    expect(doneRes.body.data.checksumStatus).toBe("verified");
    expect(doneRes.body.data.sha256).toBe(expectedHash);
    expect(doneRes.body.data.files[0]).toMatchObject({
      name: "video-ngat-mang.bin",
      checksumStatus: "verified",
      sha256: expectedHash,
    });

    const onDisk = await fs.readFile(path.join(ctx.downloadDir, "video-ngat-mang.bin"));
    expect(onDisk.equals(payload)).toBe(true);

    // 6. Kiểm tra luôn client uploadFileResumable tự nối tiếp khi fetch gặp lỗi mạng 1 lần
    const file2Bytes = crypto.randomBytes(220 * 1024);
    const file2 = new File([file2Bytes], "client-auto-resume.bin", { type: "application/octet-stream" });
    let chunkCalls = 0;
    const flakyFetch: typeof fetch = async (input, init) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.includes("/chunk")) {
        chunkCalls += 1;
        if (chunkCalls === 2) {
          throw new TypeError("Failed to fetch");
        }
      }
      return fetch(input, init);
    };
    const phases: string[] = [];
    const clientRes = await uploadFileResumable({
      file: file2,
      token: ctx.token,
      baseUrl,
      chunkSize: 80 * 1024,
      fetchImpl: flakyFetch,
      sleepImpl: async () => undefined,
      storage: null,
      onProgress: (p) => phases.push(p.phase),
    });
    expect(clientRes.checksumStatus).toBe("verified");
    expect(clientRes.resumedCount).toBeGreaterThanOrEqual(1);
    expect(phases).toContain("verifying");
    const onDisk2 = await fs.readFile(path.join(ctx.downloadDir, "client-auto-resume.bin"));
    expect(onDisk2.equals(file2Bytes)).toBe(true);
  });

  it("sai checksum SHA-256: trả 422, đánh dấu mismatch trong Inbox, cách ly an toàn KHÔNG tự xóa và không báo thành công giả", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const badPayload = Buffer.from("du-lieu-bi-hong-bit-tren-wifi-1234567890");
    const actualHash = crypto.createHash("sha256").update(badPayload).digest("hex");
    const wrongHash = "f".repeat(64);

    // 1. Thử qua client uploadFileResumable với expectedSha256 sai -> ném ChecksumMismatchError (422)
    const f = new File([badPayload], "file-hong.pdf", { type: "application/pdf" });
    await expect(
      uploadFileResumable({
        file: f,
        token: ctx.token,
        baseUrl,
        chunkSize: 64 * 1024,
        expectedSha256Override: wrongHash,
        storage: null,
      }),
    ).rejects.toThrow(ChecksumMismatchError);

    // File KHÔNG nằm trong downloadDir chính, NHƯNG được giữ nguyên trong data/checksum-quarantine (không tự xóa!)
    expect(await fs.readdir(ctx.downloadDir)).toEqual([]);
    const quarantinedFiles = await fs.readdir(path.join(ctx.dataDir, "checksum-quarantine"));
    expect(quarantinedFiles).toEqual(["file-hong.pdf"]);
    const qContent = await fs.readFile(path.join(ctx.dataDir, "checksum-quarantine", "file-hong.pdf"));
    expect(qContent.equals(badPayload)).toBe(true);

    // Inbox ghi nhận rõ checksumStatus="mismatch", quarantined=true, xuất hiện ở bộ lọc warnings
    const inboxWarnings = await request(ctx.app.server)
      .get("/api/inbox?filter=warnings")
      .set(ctx.auth);
    expect(inboxWarnings.status).toBe(200);
    expect(inboxWarnings.body.data.items).toHaveLength(1);
    expect(inboxWarnings.body.data.items[0]).toMatchObject({
      title: "file-hong.pdf",
      checksumStatus: "mismatch",
      quarantined: true,
      sha256: actualHash,
      expectedSha256: wrongHash,
    });

    // 2. Thử qua POST /api/upload kèm header X-Expected-Sha256 sai -> cũng trả 422 và cách ly!
    const singleWrong = await request(ctx.app.server)
      .post("/api/upload")
      .set({ ...ctx.auth, "X-Expected-Sha256": "a".repeat(64) })
      .attach("file", Buffer.from("noi-dung-khac"), "single-bad.txt");
    expect(singleWrong.status).toBe(422);
    expect(singleWrong.body.data.checksumStatus).toBe("mismatch");

    // 3. Thử downloadResumable kiểm tra SHA-256: khớp -> verified, sai -> mismatch
    const goodData = Buffer.from("noi-dung-tai-ve-chuan-sha256");
    const goodHash = crypto.createHash("sha256").update(goodData).digest("hex");
    const upGood = await request(ctx.app.server)
      .post("/api/upload")
      .set({ ...ctx.auth, "X-Expected-Sha256": goodHash })
      .attach("file", goodData, "chuan.txt");
    expect(upGood.status).toBe(200);
    expect(upGood.body.data.files[0].checksumStatus).toBe("verified");

    const dlOk = await downloadResumable({
      url: `${baseUrl}/api/files/chuan.txt`,
      token: ctx.token,
      expectedSize: goodData.length,
    });
    expect(dlOk.checksumStatus).toBe("verified");
    expect(dlOk.sha256).toBe(goodHash);

    const dlBad = await downloadResumable({
      url: `${baseUrl}/api/files/chuan.txt`,
      token: ctx.token,
      expectedSize: goodData.length,
      expectedSha256: "0".repeat(64),
    });
    expect(dlBad.checksumStatus).toBe("mismatch");
  });

  it("hồi quy chunk overflow: PUT /api/uploads/:id/chunk vượt kích thước chunk trả 413 đọc được, cắt sạch .part về offset cũ và gửi tiếp thành công", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const totalSize = 128 * 1024;
    const chunkSize = 64 * 1024;
    const payload = crypto.randomBytes(totalSize);
    const expectedHash = crypto.createHash("sha256").update(payload).digest("hex");

    const initRes = await request(ctx.app.server)
      .post("/api/uploads/init")
      .set(ctx.auth)
      .send({ filename: "chunk-overflow.bin", size: totalSize, chunkSize });
    expect(initRes.status).toBe(200);
    const uploadId = initRes.body.data.uploadId as string;

    // Gửi chunk 2 MB khi chunkSize chỉ 64 KB -> phải nhận 413 đọc được (không ECONNRESET / không treo app.close)
    const overflowRes = await fetch(`${baseUrl}/api/uploads/${uploadId}/chunk`, {
      method: "PUT",
      headers: {
        ...ctx.auth,
        "Content-Type": "application/octet-stream",
        "X-Chunk-Offset": "0",
      },
      body: new Uint8Array(Buffer.alloc(2 * 1024 * 1024, 0x55)),
    });
    expect(overflowRes.status).toBe(413);
    const overflowBody = (await overflowRes.json()) as {
      ok: boolean;
      data?: { offset: number };
    };
    expect(overflowBody.ok).toBe(false);
    expect(overflowBody.data?.offset).toBe(0);

    // Offset trên server và file .part vẫn sạch ở 0 -> gửi đủ 2 chunk hợp lệ hoàn tất verified!
    const st = await request(ctx.app.server).get(`/api/uploads/${uploadId}`).set(ctx.auth);
    expect(st.status).toBe(200);
    expect(st.body.data.offset).toBe(0);

    for (let off = 0; off < totalSize; off += chunkSize) {
      const okChunk = await fetch(`${baseUrl}/api/uploads/${uploadId}/chunk`, {
        method: "PUT",
        headers: {
          ...ctx.auth,
          "Content-Type": "application/octet-stream",
          "X-Chunk-Offset": String(off),
        },
        body: new Uint8Array(payload.subarray(off, off + chunkSize)),
      });
      expect(okChunk.status).toBe(200);
      await okChunk.arrayBuffer();
    }

    const doneRes = await request(ctx.app.server)
      .post(`/api/uploads/${uploadId}/complete`)
      .set(ctx.auth)
      .send({ expectedSha256: expectedHash });
    expect(doneRes.status).toBe(200);
    expect(doneRes.body.data.checksumStatus).toBe("verified");
    const onDisk = await fs.readFile(path.join(ctx.downloadDir, "chunk-overflow.bin"));
    expect(onDisk.equals(payload)).toBe(true);
  });
});

describe("3) Tùy chọn HTTPS mạng nhà (Local Root CA + Leaf X.509v3 thuần Node)", () => {
  it("sinh bộ CA + Leaf hợp lệ, verify chữ ký/SAN/hạn <=398 ngày và bắt tay HTTPS thật", async () => {
    const bundle = generateLocalTlsBundle({
      hostname: "airbridge-pc",
      sanIps: ["127.0.0.1", "192.168.1.42"],
      sanDns: ["localhost", "airbridge-pc.local"],
    });
    const caX509 = new crypto.X509Certificate(bundle.caCertPem);
    const leafX509 = new crypto.X509Certificate(bundle.serverCertPem);

    expect(caX509.ca).toBe(true);
    expect(leafX509.ca).toBe(false);
    expect(leafX509.verify(caX509.publicKey)).toBe(true);
    expect(leafX509.checkIP("127.0.0.1")).toBe("127.0.0.1");
    expect(leafX509.checkIP("192.168.1.42")).toBe("192.168.1.42");
    expect(leafX509.checkHost("localhost")).toBe("localhost");
    expect(leafX509.checkHost("airbridge-pc.local")).toBe("airbridge-pc.local");

    // Hạn chứng chỉ máy chủ <= 398 ngày (yêu cầu Apple ATS)
    const leafDurationDays =
      (new Date(leafX509.validTo).getTime() - new Date(leafX509.validFrom).getTime()) /
      (24 * 60 * 60 * 1000);
    expect(leafDurationDays).toBeLessThanOrEqual(398);

    // Chạy thật 1 server Fastify HTTPS bằng bộ cert vừa sinh và gọi https.request xác thực qua CA cục bộ!
    const base = await makeApp({
      https: { key: bundle.serverKeyPem, cert: bundle.serverCertPem },
    });
    try {
      await base.app.listen({ port: 0, host: "127.0.0.1" });
      const addr = base.app.server.address();
      if (!addr || typeof addr === "string") throw new Error("no address");

      const body = await new Promise<{ status: number; json: { ok: boolean; data: { name: string } } }>(
        (resolve, reject) => {
          const req = https.get(
            {
              host: "127.0.0.1",
              port: addr.port,
              path: "/api/health",
              ca: [bundle.caCertPem],
              rejectUnauthorized: true,
              agent: false,
            },
            (res) => {
              let raw = "";
              res.setEncoding("utf8");
              res.on("data", (d) => {
                raw += d;
              });
              res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(raw) }));
            },
          );
          req.on("error", reject);
        },
      );
      expect(body.status).toBe(200);
      expect(body.json).toMatchObject({ ok: true, data: { name: "AirBridge" } });

      // Kiểm tra API /api/tls/generate + /api/tls/ca-cert không lộ private key
      const mgr = new LocalTlsManager(base.dataDir);
      await mgr.generateOrRotate(["192.168.1.42"]);
      const caKeyStat = await fs.stat(mgr.caKeyPath);
      if (process.platform !== "win32") {
        expect(caKeyStat.mode & 0o777).toBe(0o600);
      }
    } finally {
      await base.cleanup();
    }
  });
});

describe("4) Windows tiện tay — PC gửi sang iPhone chọn thiết bị & guard HKCU win32", () => {
  it("POST /api/desktop/send gửi đích danh thiết bị iPhone qua WebSocket và chặn LAN/khách", async () => {
    ctx = await makePairedApp();
    const device2 = await pairDevice(ctx.app, "iPhone 16 Pro");

    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");

    const ws1Events: { type: string; file?: { name: string } }[] = [];
    const ws2Events: { type: string; file?: { name: string } }[] = [];
    const ws1 = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?token=${ctx.token}`);
    const ws2 = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?token=${device2.token}`);
    ws1.on("message", (d) => ws1Events.push(JSON.parse(String(d))));
    ws2.on("message", (d) => ws2Events.push(JSON.parse(String(d))));
    await Promise.all([
      new Promise<void>((r) => ws1.once("open", () => r())),
      new Promise<void>((r) => ws2.once("open", () => r())),
    ]);

    try {
      // Gửi đích danh tới device2 -> chỉ ws2 nhận send-to-device, ws1 không nhận!
      const sendRes = await request(ctx.app.server)
        .post(`/api/desktop/send?targetDeviceId=${encodeURIComponent(device2.deviceId)}`)
        .attach("file", Buffer.from("tai-lieu-tu-windows"), "gui-sang-iphone.pdf");
      expect(sendRes.status).toBe(200);
      expect(sendRes.body.data.targetDeviceName).toBe("iPhone 16 Pro");

      await new Promise((r) => setTimeout(r, 120));
      expect(ws2Events.some((e) => e.type === "send-to-device" && e.file?.name === "gui-sang-iphone.pdf")).toBe(true);
      expect(ws1Events.some((e) => e.type === "send-to-device")).toBe(false);

      // Thiết bị ngoài LAN gọi /api/desktop/send -> bị chặn 403
      const lanAttempt = await ctx.app.inject({
        method: "POST",
        url: "/api/desktop/send",
        remoteAddress: "192.168.1.99",
      });
      expect(lanAttempt.statusCode).toBe(403);
    } finally {
      ws1.close();
      ws2.close();
    }
  });

  it("guard win32 cho Explorer context menu HKCU (no-op trên Linux/macOS, đúng lệnh reg.exe trên win32, validate path & --send-file)", async () => {
    // 1. Parse --send-file args
    expect(
      parseSendFileArgs(["AirBridge.exe", "--send-file", "C:\\Users\\A\\photo.jpg", "--send-file=C:\\doc.pdf"]),
    ).toEqual(["C:\\Users\\A\\photo.jpg", "C:\\doc.pdf"]);
    expect(parseSendFileArgs(["AirBridge.exe", "--send-file", ""])).toEqual([]);

    // 2. Validate đường dẫn exe an toàn
    expect(validateExePathForRegistry("C:\\Program Files\\AirBridge\\AirBridge.exe").ok).toBe(true);
    expect(validateExePathForRegistry('C:\\bad"quote\\AirBridge.exe').ok).toBe(false);
    expect(validateExePathForRegistry("relative\\AirBridge.exe").ok).toBe(false);

    // 3. Guard non-win32 -> no-op an toàn, KHÔNG gọi reg.exe
    let calledOnLinux = 0;
    const mockRunner = async () => {
      calledOnLinux += 1;
      return { stdout: "", stderr: "" };
    };
    const linuxReg = await registerExplorerContextMenu("/usr/bin/airbridge", {
      platform: "linux",
      runner: mockRunner,
    });
    expect(linuxReg.ok).toBe(false);
    expect(linuxReg.unsupported).toBe(true);
    const linuxUnreg = await unregisterExplorerContextMenu({ platform: "darwin", runner: mockRunner });
    expect(linuxUnreg.ok).toBe(false);
    expect(linuxUnreg.unsupported).toBe(true);
    expect(await isExplorerContextMenuRegistered({ platform: "linux", runner: mockRunner })).toBe(false);
    expect(calledOnLinux).toBe(0);

    // 4. Mô phỏng win32 -> đúng khóa HKCU (không đụng HKLM), đúng cờ --send-file "%1" và gỡ sạch!
    const recorded: { file: string; args: string[] }[] = [];
    const winRunner = async (file: string, args: string[]) => {
      recorded.push({ file, args });
      return { stdout: "", stderr: "" };
    };
    const exe = "C:\\Users\\User\\AppData\\Local\\Programs\\AirBridge\\AirBridge.exe";
    const expectedCmds = buildRegisterContextMenuCommands(exe);
    expect(expectedCmds).toHaveLength(3);
    expect(expectedCmds.every((c) => c.file === "reg.exe" && c.args[1]?.startsWith("HKCU\\"))).toBe(true);

    const winReg = await registerExplorerContextMenu(exe, { platform: "win32", runner: winRunner });
    expect(winReg.ok).toBe(true);
    expect(recorded).toHaveLength(3);
    expect(recorded[2]?.args).toContain(`"${exe}" --send-file "%1"`);

    const winUnreg = await unregisterExplorerContextMenu({ platform: "win32", runner: winRunner });
    expect(winUnreg.ok).toBe(true);
    expect(recorded[3]).toEqual(buildUnregisterContextMenuCommand());
    expect(recorded[3]?.args).toEqual(["delete", HKCU_CONTEXT_MENU_KEY, "/f"]);
  });
});
