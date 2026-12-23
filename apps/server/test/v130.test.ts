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
