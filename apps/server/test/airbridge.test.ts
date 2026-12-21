import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { makeApp, makePairedApp, pairDevice, type TestContext } from "./helpers.js";

const WEB_DIST = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../web/dist",
);

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

describe("ghép đôi PIN", () => {
  it("tạo PIN chỉ localhost, sai PIN 401, đúng PIN lấy token, dùng lại 410", async () => {
    const base = await makeApp();
    ctx = { ...base, token: "", deviceId: "", auth: { Authorization: "" } };

    const remoteCreate = await base.app.inject({
      method: "POST",
      url: "/api/pairing/create",
      remoteAddress: "192.168.1.50",
      payload: {},
    });
    expect(remoteCreate.statusCode).toBe(403);

    const created = await request(base.app.server).post("/api/pairing/create").send({});
    expect(created.status).toBe(200);
    const pin = created.body.data.pin as string;
    expect(pin).toMatch(/^\d{6}$/);

    const wrongPin = pin === "000000" ? "000001" : "000000";
    const wrong = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin: wrongPin, deviceName: "Kẻ lạ" });
    expect(wrong.status).toBe(401);

    const paired = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin, deviceName: "iPhone test" });
    expect(paired.status).toBe(200);
    expect(paired.body.data.token).toHaveLength(64);

    const reuse = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin, deviceName: "Dùng lại" });
    expect(reuse.status).toBe(410);

    // devices.json chỉ lưu băm, không lưu token gốc
    const raw = await fs.readFile(path.join(base.dataDir, "devices.json"), "utf8");
    expect(raw).not.toContain(paired.body.data.token);
    expect(raw).toContain(
      crypto.createHash("sha256").update(paired.body.data.token).digest("hex"),
    );
  });

  it("PIN hết hạn trả 410", async () => {
    const base = await makeApp({ pinTtlMs: 10 });
    ctx = { ...base, token: "", deviceId: "", auth: { Authorization: "" } };
    const created = await request(base.app.server).post("/api/pairing/create").send({});
    const pin = created.body.data.pin as string;
    await new Promise((r) => setTimeout(r, 30));
    const res = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin, deviceName: "Muộn" });
    expect(res.status).toBe(410);
  });

  it("sai PIN 5 lần bị hủy (429), PIN đúng sau đó 410", async () => {
    const base = await makeApp();
    ctx = { ...base, token: "", deviceId: "", auth: { Authorization: "" } };
    const created = await request(base.app.server).post("/api/pairing/create").send({});
    const pin = created.body.data.pin as string;
    const wrongPin = pin === "000000" ? "000001" : "000000";
    let lastStatus = 0;
    for (let i = 0; i < 5; i += 1) {
      const res = await request(base.app.server)
        .post("/api/pairing/verify")
        .send({ pin: wrongPin, deviceName: "Đoán PIN" });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
    const after = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin, deviceName: "Đúng nhưng muộn" });
    expect(after.status).toBe(410);
  });

  it("không token bị 401, token sai bị 401", async () => {
    ctx = await makePairedApp();
    expect((await request(ctx.app.server).get("/api/files")).status).toBe(401);
    expect(
      (await request(ctx.app.server).get("/api/files").set("Authorization", "Bearer sai")).status,
    ).toBe(401);
    expect((await request(ctx.app.server).get("/api/health")).status).toBe(200);
  });

  it("revoke: token bị 401 và WebSocket đóng mã 4401", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?token=${ctx.token}`);
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    const closeCode = new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));

    const revoked = await request(ctx.app.server).delete(`/api/devices/${ctx.deviceId}`);
    expect(revoked.status).toBe(200);
    expect(await closeCode).toBe(4401);
    expect((await request(ctx.app.server).get("/api/files").set(ctx.auth)).status).toBe(401);

  });
});

describe("truyền file", () => {
  it("upload SHA-256 khớp khi tải về, Range 206, trùng tên đổi hậu tố", async () => {
    ctx = await makePairedApp();
    const payload = crypto.randomBytes(1024 * 512);
    const hash = crypto.createHash("sha256").update(payload).digest("hex");

    const up1 = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", payload, "anh goc.bin");
    expect(up1.status).toBe(200);
    expect(up1.body.data.files[0].size).toBe(payload.length);
    const name1 = up1.body.data.files[0].name as string;

    const up2 = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", payload, "anh goc.bin");
    expect(up2.body.data.files[0].name).not.toBe(name1);
    expect(up2.body.data.files[0].name).toContain("(1)");

    const down = await request(ctx.app.server)
      .get(`/api/files/${encodeURIComponent(name1)}`)
      .set(ctx.auth)
      .responseType("arraybuffer");
    expect(down.status).toBe(200);
    expect(crypto.createHash("sha256").update(down.body as Buffer).digest("hex")).toBe(hash);

    const range = await request(ctx.app.server)
      .get(`/api/files/${encodeURIComponent(name1)}`)
      .set(ctx.auth)
      .set("Range", "bytes=0-99")
      .responseType("arraybuffer");
    expect(range.status).toBe(206);
    expect((range.body as Buffer).length).toBe(100);
    expect((range.body as Buffer).equals(payload.subarray(0, 100))).toBe(true);

    const suffix = await request(ctx.app.server)
      .get(`/api/files/${encodeURIComponent(name1)}`)
      .set(ctx.auth)
      .set("Range", "bytes=-50")
      .responseType("arraybuffer");
    expect(suffix.status).toBe(206);
    expect((suffix.body as Buffer).equals(payload.subarray(payload.length - 50))).toBe(true);
  });

  it("path traversal bị chặn khi tải và khi upload", async () => {
    ctx = await makePairedApp();
    const traversal = await request(ctx.app.server)
      .get(`/api/files/${encodeURIComponent("../../etc/passwd")}`)
      .set(ctx.auth);
    expect([400, 404]).toContain(traversal.status);

    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("x"), "../../evil.txt");
    expect(up.status).toBe(200);
    const savedName = up.body.data.files[0].name as string;
    expect(savedName).not.toContain("/");
    const onDisk = await fs.readdir(ctx.downloadDir);
    expect(onDisk).toContain(savedName);
  });
});

describe("clipboard 2 chiều", () => {
  it("gửi từ iPhone ghi vào clipboard hệ thống, dedup không thêm mục lặp", async () => {
    ctx = await makePairedApp();
    const sent = await request(ctx.app.server)
      .post("/api/clipboard")
      .set(ctx.auth)
      .send({ text: "Xin chào từ iPhone" });
    expect(sent.status).toBe(200);
    expect(sent.body.data.systemClipboard).toBe(true);
    expect(ctx.adapter.systemClipboard).toBe("Xin chào từ iPhone");

    const again = await request(ctx.app.server)
      .post("/api/clipboard")
      .set(ctx.auth)
      .send({ text: "Xin chào từ iPhone" });
    expect(again.body.data.deduped).toBe(true);

    const history = await request(ctx.app.server).get("/api/clipboard").set(ctx.auth);
    expect(history.body.data.items).toHaveLength(1);
    expect(history.body.data.text).toBe("Xin chào từ iPhone");
  });

  it("lịch sử giữ tối đa 50 mục, mới nhất trước", async () => {
    ctx = await makePairedApp();
    for (let i = 0; i < 55; i += 1) {
      const res = await request(ctx.app.server)
        .post("/api/clipboard")
        .set(ctx.auth)
        .send({ text: `muc-${i}` });
      expect(res.status).toBe(200);
    }
    const history = await request(ctx.app.server).get("/api/clipboard").set(ctx.auth);
    expect(history.body.data.items).toHaveLength(50);
    expect(history.body.data.items[0].text).toBe("muc-54");
    expect(history.body.data.items[49].text).toBe("muc-5");
    // clipboard.json được ghi atomic trên đĩa
    const raw = JSON.parse(
      await fs.readFile(path.join(ctx.dataDir, "clipboard.json"), "utf8"),
    ) as unknown[];
    expect(raw).toHaveLength(50);
  });

  it("pull clipboard hệ thống PC vào lịch sử, echo bị chặn", async () => {
    ctx = await makePairedApp();
    ctx.adapter.systemClipboard = "Copy trên PC";
    const pulled = await request(ctx.app.server).post("/api/clipboard/pull").set(ctx.auth).send({});
    expect(pulled.status).toBe(200);
    expect(pulled.body.data).toEqual({ text: "Copy trên PC", changed: true });

    const pulledAgain = await request(ctx.app.server)
      .post("/api/clipboard/pull")
      .set(ctx.auth)
      .send({});
    expect(pulledAgain.body.data.changed).toBe(false);

    // iPhone gửi -> ghi hệ thống -> pull lại không tạo mục echo
    await request(ctx.app.server).post("/api/clipboard").set(ctx.auth).send({ text: "Từ iPhone" });
    const echo = await request(ctx.app.server).post("/api/clipboard/pull").set(ctx.auth).send({});
    expect(echo.body.data.changed).toBe(false);
    const history = await request(ctx.app.server).get("/api/clipboard").set(ctx.auth);
    expect(history.body.data.items).toHaveLength(2);
  });
});

describe("API Shortcuts", () => {
  it("auth Bearer bắt buộc, JSON gọn cho clipboard get/set", async () => {
    ctx = await makePairedApp();
    expect((await request(ctx.app.server).get("/api/shortcuts/clipboard")).status).toBe(401);
    expect(
      (await request(ctx.app.server).post("/api/shortcuts/clipboard").send({ text: "x" })).status,
    ).toBe(401);

    const set = await request(ctx.app.server)
      .post("/api/shortcuts/clipboard")
      .set(ctx.auth)
      .send({ text: "Back Tap gửi lên" });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ ok: true, text: "Back Tap gửi lên" });
    expect(ctx.adapter.systemClipboard).toBe("Back Tap gửi lên");

    const get = await request(ctx.app.server).get("/api/shortcuts/clipboard").set(ctx.auth);
    expect(get.body).toMatchObject({ ok: true, text: "Back Tap gửi lên" });

    const invalid = await request(ctx.app.server)
      .post("/api/shortcuts/clipboard")
      .set(ctx.auth)
      .send({ text: "" });
    expect(invalid.status).toBe(400);
    const missing = await request(ctx.app.server)
      .post("/api/shortcuts/clipboard")
      .set(ctx.auth)
      .send({});
    expect(missing.status).toBe(400);
  });

  it("shortcuts upload + open-url validation", async () => {
    ctx = await makePairedApp();
    const up = await request(ctx.app.server)
      .post("/api/shortcuts/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("hello"), "shortcut.txt");
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ ok: true, file: "shortcut.txt", size: 5 });

    const opened = await request(ctx.app.server)
      .post("/api/shortcuts/open-url")
      .set(ctx.auth)
      .send({ url: "https://example.com/trang" });
    expect(opened.status).toBe(200);
    expect(ctx.adapter.openedUrls).toEqual(["https://example.com/trang"]);

    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "khong-phai-url"]) {
      const res = await request(ctx.app.server)
        .post("/api/shortcuts/open-url")
        .set(ctx.auth)
        .send({ url: bad });
      expect(res.status).toBe(400);
    }
    expect(ctx.adapter.openedUrls).toHaveLength(1);
  });

  it("open-link cũ vẫn tương thích và chặn scheme xấu", async () => {
    ctx = await makePairedApp();
    const ok = await request(ctx.app.server)
      .post("/api/open-link")
      .set(ctx.auth)
      .send({ url: "https://example.com" });
    expect(ok.status).toBe(200);
    const bad = await request(ctx.app.server)
      .post("/api/open-link")
      .set(ctx.auth)
      .send({ url: "file:///etc/passwd" });
    expect(bad.status).toBe(400);
  });
});

describe("production static", () => {
  it("/, /desktop, /manifest.json, /api/health trả 200", async () => {
    ctx = await makePairedApp({ webDist: WEB_DIST });
    for (const p of ["/", "/desktop", "/manifest.json", "/api/health"]) {
      const res = await request(ctx.app.server).get(p);
      expect(res.status, p).toBe(200);
    }
    const health = await request(ctx.app.server).get("/api/health");
    expect(health.body.data.name).toBe("AirBridge");
  });
});

describe("pairDevice helper", () => {
  it("ghép thêm thiết bị thứ hai được", async () => {
    ctx = await makePairedApp();
    const second = await pairDevice(ctx.app, "iPad");
    expect(second.token).not.toBe(ctx.token);
    const devices = await request(ctx.app.server).get("/api/devices");
    expect(devices.body.data).toHaveLength(2);
  });
});
