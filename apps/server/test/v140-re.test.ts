// Round E: đo tốc độ LAN trong chẩn đoán (paired/localhost, trần 8 MiB,
// không ghi đĩa, giới hạn lượt, khách QR bị chặn).
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  clampSpeedTestBytes,
  formatMbps,
  mbpsFromBytes,
  SPEED_TEST_MAX_BYTES,
} from "../../web/src/speed-test.js";
import { makeApp, makePairedApp, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
let bare: Awaited<ReturnType<typeof makeApp>> | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  await bare?.cleanup();
  ctx = null;
  bare = null;
});

describe("Round E speed-test math", () => {
  it("clamps payload and computes Mbps from real bytes/time", () => {
    expect(clampSpeedTestBytes("1024")).toBe(64 * 1024);
    expect(clampSpeedTestBytes(String(100 * 1024 * 1024))).toBe(SPEED_TEST_MAX_BYTES);
    expect(clampSpeedTestBytes("bogus")).toBe(SPEED_TEST_MAX_BYTES);
    expect(clampSpeedTestBytes(undefined)).toBe(SPEED_TEST_MAX_BYTES);
    // 8 MiB trong 1 giây = 67.108864 Mbps
    expect(mbpsFromBytes(8 * 1024 * 1024, 1000)).toBeCloseTo(67.108864);
    expect(mbpsFromBytes(0, 1000)).toBe(0);
    expect(mbpsFromBytes(1000, 0)).toBe(0);
    expect(formatMbps(67.108864)).toBe("67.1 Mbps");
    expect(formatMbps(0)).toBe("—");
  });
});

describe("Round E speed-test endpoints", () => {
  it("paired download serves exact clamped bytes; upload discards and counts", async () => {
    ctx = await makePairedApp();
    const down = await request(ctx.app.server)
      .get("/api/diagnostics/speed/download?bytes=131072")
      .set(ctx.auth)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(down.status).toBe(200);
    expect((down.body as Buffer).length).toBe(131072);
    expect(down.headers["cache-control"]).toBe("no-store");

    const up = await request(ctx.app.server)
      .post("/api/diagnostics/speed/upload")
      .set(ctx.auth)
      .set("content-type", "application/octet-stream")
      .send(Buffer.alloc(200_000));
    expect(up.status).toBe(200);
    expect(up.body.data.receivedBytes).toBe(200_000);
  });

  it("upload over 8 MiB is 413; bogus token 401; guest QR 403", async () => {
    ctx = await makePairedApp();
    const tooBig = await request(ctx.app.server)
      .post("/api/diagnostics/speed/upload")
      .set(ctx.auth)
      .set("content-type", "application/octet-stream")
      .send(Buffer.alloc(SPEED_TEST_MAX_BYTES + 1));
    expect(tooBig.status).toBe(413);

    const bogus = await request(ctx.app.server)
      .get("/api/diagnostics/speed/download?bytes=65536")
      .set({ Authorization: "Bearer deadbeef" });
    expect(bogus.status).toBe(401);

    const guestRes = await request(ctx.app.server).post("/api/guest/sessions").send({ label: "re" });
    const guest = await request(ctx.app.server)
      .get("/api/diagnostics/speed/download?bytes=65536")
      .set({ "x-guest-token": guestRes.body.data.token as string });
    expect(guest.status).toBe(403);
  });

  it("localhost without pairing may measure (desktop), rate limit kicks in", async () => {
    bare = await makeApp();
    for (let i = 0; i < 12; i += 1) {
      const res = await request(bare.app.server)
        .get("/api/diagnostics/speed/download?bytes=65536")
        .buffer(true)
        .parse((res2, cb) => {
          res2.on("data", () => {});
          res2.on("end", () => cb(null, null));
        });
      expect(res.status).toBe(200);
    }
    const limited = await request(bare.app.server).get(
      "/api/diagnostics/speed/download?bytes=65536",
    );
    expect(limited.status).toBe(429);
  });
});
