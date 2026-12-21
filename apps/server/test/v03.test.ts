import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { makePairedApp, type TestContext } from "./helpers.js";

const HEIC_FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "sample.heic");

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

describe("HEIC -> JPG", () => {
  it("upload .heic thật: giữ gốc + tạo JPG magic ffd8ff", async () => {
    ctx = await makePairedApp();
    const heic = await fs.readFile(HEIC_FIXTURE);
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", heic, "IMG_0001.HEIC");
    expect(up.status).toBe(200);
    const files = up.body.data.files as { name: string; convertedFrom?: string }[];
    expect(files).toHaveLength(2);
    expect(files[0]?.name).toBe("IMG_0001.HEIC");
    expect(files[1]?.name).toBe("IMG_0001.jpg");
    expect(files[1]?.convertedFrom).toBe("IMG_0001.HEIC");

    const jpg = await fs.readFile(path.join(ctx.downloadDir, "IMG_0001.jpg"));
    expect(jpg.length).toBeGreaterThan(100);
    expect(jpg.subarray(0, 3).toString("hex")).toBe("ffd8ff");
    const original = await fs.readFile(path.join(ctx.downloadDir, "IMG_0001.HEIC"));
    expect(original.equals(heic)).toBe(true);
  });

  it("công tắc HEIC tắt: chỉ giữ gốc, không tạo JPG", async () => {
    ctx = await makePairedApp();
    const put = await request(ctx.app.server)
      .put("/api/settings")
      .send({ heicConvert: false });
    expect(put.status).toBe(200);
    const heic = await fs.readFile(HEIC_FIXTURE);
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", heic, "IMG_0002.heic");
    expect(up.body.data.files).toHaveLength(1);
    const onDisk = await fs.readdir(ctx.downloadDir);
    expect(onDisk).toEqual(["IMG_0002.heic"]);
  });

  it("HEIC hỏng: giữ gốc, ghi conversionError, không mất file", async () => {
    ctx = await makePairedApp();
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("khong phai heic"), "hong.heic");
    expect(up.status).toBe(200);
    expect(up.body.data.files).toHaveLength(1);
    expect(up.body.data.files[0].conversionError).toBeTruthy();
    const onDisk = await fs.readdir(ctx.downloadDir);
    expect(onDisk).toEqual(["hong.heic"]);
  });
});

describe("cài đặt", () => {
  it("mặc định remote TẮT, HEIC bật; settings.json ghi atomic", async () => {
    ctx = await makePairedApp();
    const get = await request(ctx.app.server).get("/api/settings").set(ctx.auth);
    expect(get.status).toBe(200);
    expect(get.body.data.settings).toMatchObject({ heicConvert: true, remoteEnabled: false });
    expect(get.body.data.effectiveDownloadDir).toBe(ctx.downloadDir);

    const put = await request(ctx.app.server).put("/api/settings").send({ remoteEnabled: true });
    expect(put.status).toBe(200);
    const raw = JSON.parse(
      await fs.readFile(path.join(ctx.dataDir, "settings.json"), "utf8"),
    ) as { remoteEnabled: boolean };
    expect(raw.remoteEnabled).toBe(true);
    const leftovers = (await fs.readdir(ctx.dataDir)).filter((n) => n.includes(".tmp-"));
    expect(leftovers).toEqual([]);
  });

  it("sửa cài đặt từ máy khác bị 403, dữ liệu sai bị 400", async () => {
    ctx = await makePairedApp();
    const remotePut = await ctx.app.inject({
      method: "PUT",
      url: "/api/settings",
      remoteAddress: "192.168.1.50",
      headers: ctx.auth,
      payload: { remoteEnabled: true },
    });
    expect(remotePut.statusCode).toBe(403);

    const badType = await request(ctx.app.server)
      .put("/api/settings")
      .send({ remoteEnabled: "yes" });
    expect(badType.status).toBe(400);
    const relativeDir = await request(ctx.app.server)
      .put("/api/settings")
      .send({ downloadDir: "thu-muc-tuong-doi" });
    expect(relativeDir.status).toBe(400);
    const noAuth = await ctx.app.inject({
      method: "GET",
      url: "/api/settings",
      remoteAddress: "192.168.1.50",
    });
    expect(noAuth.statusCode).toBe(401);
  });

  it("đổi thư mục nhận: upload sau đó vào thư mục mới", async () => {
    ctx = await makePairedApp();
    const newDir = path.join(ctx.dataDir, "..", "nhan-file-moi");
    const put = await request(ctx.app.server)
      .put("/api/settings")
      .send({ downloadDir: newDir });
    expect(put.status).toBe(200);
    expect(put.body.data.effectiveDownloadDir).toBe(newDir);
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("hi"), "moi.txt");
    expect(up.status).toBe(200);
    expect(await fs.readdir(newDir)).toContain("moi.txt");
  });
});

describe("remote mini", () => {
  it("tắt: 403; bật: gọi adapter; action sai 400; không token 401", async () => {
    ctx = await makePairedApp();
    const off = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "volume-up" });
    expect(off.status).toBe(403);
    expect(ctx.adapter.remoteActions).toEqual([]);

    await request(ctx.app.server).put("/api/settings").send({ remoteEnabled: true });
    const on = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "volume-up" });
    expect(on.status).toBe(200);
    const lock = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "lock" });
    expect(lock.status).toBe(200);
    expect(ctx.adapter.remoteActions).toEqual(["volume-up", "lock"]);

    const bad = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "shutdown; rm -rf" });
    expect(bad.status).toBe(400);
    const noAuth = await request(ctx.app.server).post("/api/remote").send({ action: "mute" });
    expect(noAuth.status).toBe(401);
  });
});

describe("instant camera", () => {
  it("/api/camera và /api/shortcuts/camera lưu ảnh, cần auth", async () => {
    ctx = await makePairedApp();
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const cam = await request(ctx.app.server)
      .post("/api/camera")
      .set(ctx.auth)
      .attach("file", jpeg, "chup.jpg");
    expect(cam.status).toBe(200);
    expect(cam.body.data.files[0].name).toBe("chup.jpg");

    const shortcut = await request(ctx.app.server)
      .post("/api/shortcuts/camera")
      .set(ctx.auth)
      .attach("file", jpeg, "chup2.jpg");
    expect(shortcut.status).toBe(200);
    expect(shortcut.body).toMatchObject({ ok: true, file: "chup2.jpg" });

    const noAuth = await request(ctx.app.server)
      .post("/api/camera")
      .attach("file", jpeg, "x.jpg");
    expect(noAuth.status).toBe(401);
    expect((await fs.readdir(ctx.downloadDir)).sort()).toEqual(["chup.jpg", "chup2.jpg"]);
  });
});
