// Test hồi quy v1.0.1: symlink, tên file Windows/dài, Range, URL, Origin/Host,
// dữ liệu state hỏng, tự hủy ghép đôi, open-link chỉ tới desktop.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  createApp,
  isLocalhostIp,
  isPathInside,
  parseHttpUrl,
  pickLanIp,
  sanitizeFilename,
} from "../src/app.js";
import { writeJsonAtomic } from "../src/store.js";
import { FakeAdapter, makeApp, makePairedApp, pairDevice, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

describe("symlink trong thư mục nhận", () => {
  it("không tải/liệt kê symlink trỏ ra ngoài; upload không ghi xuyên symlink gãy", async () => {
    ctx = await makePairedApp();
    const outside = path.join(ctx.dataDir, "..", "outside-secret.txt");
    await fs.writeFile(outside, "SECRET");
    try {
      await fs.symlink(outside, path.join(ctx.downloadDir, "link.txt"));
    } catch {
      // Windows không có quyền tạo symlink (chưa bật Developer Mode): bỏ qua phần này.
      return;
    }

    const down = await request(ctx.app.server).get("/api/files/link.txt").set(ctx.auth);
    expect(down.status).toBe(404);
    expect(down.text).not.toContain("SECRET");
    const list = await request(ctx.app.server).get("/api/files").set(ctx.auth);
    expect(list.body.data.map((f: { name: string }) => f.name)).not.toContain("link.txt");

    // Symlink gãy trỏ ra ngoài: upload cùng tên phải né sang tên khác, không ghi ra ngoài.
    const outside2 = path.join(ctx.dataDir, "..", "outside2.txt");
    await fs.symlink(outside2, path.join(ctx.downloadDir, "evil.txt")).catch(() => undefined);
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("hello"), "evil.txt");
    expect(up.status).toBe(200);
    expect(up.body.data.files[0].name).toBe("evil (1).txt");
    await expect(fs.readFile(outside2, "utf8")).rejects.toThrow();
    expect(await fs.readFile(path.join(ctx.downloadDir, "evil (1).txt"), "utf8")).toBe("hello");
  });
});

describe("tên file", () => {
  it("sanitize: tên dành riêng Windows, chấm cuối, quá dài, traversal", () => {
    expect(sanitizeFilename("CON.txt")).toBe("_CON.txt");
    expect(sanitizeFilename("nul")).toBe("_nul");
    expect(sanitizeFilename("a...")).toBe("a");
    expect(sanitizeFilename("../../evil.txt")).toBe("evil.txt");
    expect(sanitizeFilename("..")).toBe("file");
    expect(sanitizeFilename("")).toBe("file");
    const long = sanitizeFilename(`${"x".repeat(300)}.txt`);
    expect(Buffer.byteLength(long, "utf8")).toBeLessThanOrEqual(200);
    expect(long.endsWith(".txt")).toBe(true);
    const longUnicode = sanitizeFilename(`${"ả".repeat(200)}.jpg`);
    expect(Buffer.byteLength(longUnicode, "utf8")).toBeLessThanOrEqual(200);
  });

  it("upload tên quá dài không còn 500/lộ đường dẫn", async () => {
    ctx = await makePairedApp();
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("hi"), `${"y".repeat(300)}.txt`);
    expect(up.status).toBe(200);
    expect(Buffer.byteLength(up.body.data.files[0].name, "utf8")).toBeLessThanOrEqual(200);
  });

  it("isPathInside đúng cả với thư mục gốc", () => {
    expect(isPathInside("/", "/small.txt")).toBe(true);
    expect(isPathInside("/tmp/dl", "/tmp/dl/a.txt")).toBe(true);
    expect(isPathInside("/tmp/dl", "/tmp/dl")).toBe(false);
    expect(isPathInside("/tmp/dl", "/tmp/other.txt")).toBe(false);
    expect(isPathInside("/tmp/dl", "/tmp/dl/..foo.txt")).toBe(true);
  });
});

describe("Range", () => {
  it("range sai định dạng trả toàn bộ file; ngoài file trả 416 kèm Content-Range", async () => {
    ctx = await makePairedApp();
    await fs.writeFile(path.join(ctx.downloadDir, "small.txt"), "0123456789");
    for (const range of ["bytes=abc", "bytes=0-1,3-4", "items=0-1", "bytes=-"]) {
      const res = await request(ctx.app.server)
        .get("/api/files/small.txt")
        .set(ctx.auth)
        .set("Range", range);
      expect(res.status, range).toBe(200);
      expect(res.text).toBe("0123456789");
    }
    const out = await request(ctx.app.server)
      .get("/api/files/small.txt")
      .set(ctx.auth)
      .set("Range", "bytes=10-");
    expect(out.status).toBe(416);
    expect(out.headers["content-range"]).toBe("bytes */10");
  });
});

describe("open-url validation", () => {
  it("chặn URL chứa mật khẩu/ký tự điều khiển, nhận http/https thường", () => {
    expect(parseHttpUrl("https://user:pass@example.com/")).toBeNull();
    expect(parseHttpUrl("http://exa\tmple.com/")).toBeNull();
    expect(parseHttpUrl(" javascript:alert(1)")).toBeNull();
    expect(parseHttpUrl("https://example.com/trang")).not.toBeNull();
    expect(parseHttpUrl("http://192.168.1.10:8765/")).not.toBeNull();
  });
});

describe("Origin/Host chống trang lạ", () => {
  it("cross-origin bị 403, DNS rebinding (Host lạ) bị 403, cùng origin được", async () => {
    const base = await makeApp();
    ctx = { ...base, token: "", deviceId: "", auth: { Authorization: "" } };

    const cross = await base.app.inject({
      method: "POST",
      url: "/api/clipboard",
      headers: { origin: "https://evil.example", host: "localhost:8765" },
      payload: { text: "driveby" },
    });
    expect(cross.statusCode).toBe(403);

    const rebinding = await base.app.inject({
      method: "POST",
      url: "/api/pairing/create",
      headers: { origin: "http://evil.example", host: "evil.example" },
      payload: {},
    });
    expect(rebinding.statusCode).toBe(403);

    const sameOrigin = await base.app.inject({
      method: "POST",
      url: "/api/pairing/create",
      headers: { origin: "http://localhost:8765", host: "localhost:8765" },
      payload: {},
    });
    expect(sameOrigin.statusCode).toBe(200);

    const noOrigin = await base.app.inject({
      method: "POST",
      url: "/api/pairing/create",
      payload: {},
    });
    expect(noOrigin.statusCode).toBe(200);
  });

  it("token qua query chỉ dùng cho tải file/WebSocket, không cho API khác", async () => {
    ctx = await makePairedApp();
    const lan = "192.168.1.50";
    const list = await ctx.app.inject({
      method: "GET",
      url: `/api/files?token=${ctx.token}`,
      remoteAddress: lan,
    });
    expect(list.statusCode).toBe(401);
    const clip = await ctx.app.inject({
      method: "GET",
      url: `/api/clipboard?token=${ctx.token}`,
      remoteAddress: lan,
    });
    expect(clip.statusCode).toBe(401);
    await fs.writeFile(path.join(ctx.downloadDir, "a.txt"), "hi");
    const down = await ctx.app.inject({
      method: "GET",
      url: `/api/files/a.txt?token=${ctx.token}`,
      remoteAddress: lan,
    });
    expect(down.statusCode).toBe(200);
  });
});

describe("dữ liệu state hỏng không làm sập server", () => {
  it("clipboard.json dạng object, devices thiếu tokenHash, settings đường dẫn tương đối", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-v101-"));
    const dataDir = path.join(root, "data");
    const downloadDir = path.join(root, "downloads");
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(path.join(dataDir, "clipboard.json"), "{}");
    await fs.writeFile(
      path.join(dataDir, "devices.json"),
      JSON.stringify([{ id: "x", name: "hỏng" }, null, "rác"]),
    );
    await fs.writeFile(
      path.join(dataDir, "settings.json"),
      JSON.stringify({ downloadDir: "tuong-doi/path", remoteEnabled: true }),
    );
    const app = await createApp({
      dataDir,
      downloadDir,
      adapter: new FakeAdapter(),
      clipboardPollMs: 0,
    });
    await app.ready();
    ctx = {
      app,
      adapter: new FakeAdapter(),
      dataDir,
      downloadDir,
      token: "",
      deviceId: "",
      auth: { Authorization: "" },
      cleanup: async () => {
        await app.close();
        await fs.rm(root, { recursive: true, force: true });
      },
    };
    const authProbe = await request(app.server)
      .get("/api/files")
      .set("Authorization", "Bearer bat-ky");
    expect(authProbe.status).toBe(401);
    const settings = await request(app.server).get("/api/settings");
    expect(settings.status).toBe(200);
    expect(settings.body.data.effectiveDownloadDir).toBe(downloadDir);
    const clip = await request(app.server).get("/api/clipboard");
    expect(clip.status).toBe(200);
    expect(clip.body.data.items).toEqual([]);
    // Ghép đôi mới vẫn hoạt động sau khi lọc dữ liệu hỏng.
    const paired = await pairDevice(app);
    expect(paired.token).toHaveLength(64);
  });

  it("writeJsonAtomic: ghi song song không hỏng file, quyền 0600 trên POSIX", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-store-"));
    try {
      const file = path.join(root, "state.json");
      await Promise.all(
        Array.from({ length: 20 }, (_, i) => writeJsonAtomic(file, { i })),
      );
      const parsed = JSON.parse(await fs.readFile(file, "utf8")) as { i: number };
      expect(parsed.i).toBe(19);
      const leftovers = (await fs.readdir(root)).filter((n) => n.includes(".tmp-"));
      expect(leftovers).toEqual([]);
      if (process.platform !== "win32") {
        expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
      }
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe("tự hủy ghép đôi + PIN", () => {
  it("unpair: token mất hiệu lực, thiết bị khác không ảnh hưởng", async () => {
    ctx = await makePairedApp();
    const second = await pairDevice(ctx.app, "iPad");
    const res = await request(ctx.app.server).post("/api/pairing/unpair").set(ctx.auth).send({});
    expect(res.status).toBe(200);
    expect((await request(ctx.app.server).get("/api/files").set(ctx.auth)).status).toBe(401);
    expect((await request(ctx.app.server).get("/api/files").set(second.auth)).status).toBe(200);
    const noAuth = await request(ctx.app.server).post("/api/pairing/unpair").send({});
    expect(noAuth.status).toBe(401);
  });

  it("PIN sai định dạng tính là lần thử sai; deviceName sai kiểu bị 400", async () => {
    const base = await makeApp();
    ctx = { ...base, token: "", deviceId: "", auth: { Authorization: "" } };
    const created = await request(base.app.server).post("/api/pairing/create").send({});
    const pin = created.body.data.pin as string;
    for (let i = 0; i < 4; i += 1) {
      const res = await request(base.app.server)
        .post("/api/pairing/verify")
        .send({ pin: "abc", deviceName: "x" });
      expect(res.status).toBe(401);
    }
    const fifth = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin: 123456, deviceName: "x" });
    expect(fifth.status).toBe(429);
    const after = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin, deviceName: "x" });
    expect(after.status).toBe(410);

    const created2 = await request(base.app.server).post("/api/pairing/create").send({});
    const badName = await request(base.app.server)
      .post("/api/pairing/verify")
      .send({ pin: created2.body.data.pin, deviceName: { x: 1 } });
    expect(badName.status).toBe(400);
  });
});

describe("open-link dự phòng chỉ tới desktop", () => {
  it("thiết bị khác không nhận sự kiện open-link, desktop localhost nhận", async () => {
    ctx = await makePairedApp();
    ctx.adapter.failOpenUrl = true;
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
    const res = await request(ctx.app.server)
      .post("/api/open-link")
      .set(ctx.auth)
      .send({ url: "https://example.com/rieng-tu" });
    expect(res.status).toBe(200);
    expect(res.body.data.openedVia).toBe("desktop");
    await new Promise((r) => setTimeout(r, 200));
    expect(desktopEvents.some((e) => e.includes("open-link"))).toBe(true);
    expect(deviceEvents.some((e) => e.includes("open-link"))).toBe(false);
    deviceWs.close();
    desktopWs.close();
  });
});

describe("tiện ích mạng", () => {
  it("pickLanIp ưu tiên 192.168, tránh link-local; isLocalhostIp nhận 127/8", () => {
    expect(pickLanIp(["169.254.1.2", "10.0.0.5", "192.168.1.10"])).toBe("192.168.1.10");
    expect(pickLanIp(["172.20.0.3", "10.0.0.5"])).toBe("10.0.0.5");
    expect(pickLanIp([])).toBe("127.0.0.1");
    expect(isLocalhostIp("127.0.0.2")).toBe(true);
    expect(isLocalhostIp("::ffff:127.0.0.1")).toBe(true);
    expect(isLocalhostIp("192.168.1.10")).toBe(false);
  });
});
