// Test v1.5.0: gửi nhiều thiết bị cùng lúc (fan-out + riêng tư đích danh),
// lịch sử/biên nhận SHA, tự cập nhật trong app (opt-in + asset digest).
import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import WebSocket from "ws";
import { makePairedApp, pairDevice, type TestContext } from "./helpers.js";
import {
  buildReceiptJson,
  buildReceiptText,
  normalizeSha256,
  prependHistoryEntry,
  sanitizeHistoryEntries,
  shortSha256,
  summarizeTransferHistory,
} from "../../web/src/history.js";
import {
  evaluateReleaseV15,
  isTrustedReleaseAssetUrl,
  pickSetupAsset,
  setAutoUpdateCheckEnabled,
  shouldAutoCheckForUpdate,
} from "../../web/src/update-check.js";

let ctx: (TestContext & { token: string; deviceId: string; auth: { Authorization: string } }) | null =
  null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

describe("v1.5 gửi nhiều thiết bị cùng lúc", () => {
  it("fan-out: 2 đích nhận WS + mỗi đích 1 InboxItem, máy thứ ba không thấy/không tải được", async () => {
    ctx = await makePairedApp();
    const device2 = await pairDevice(ctx.app, "iPhone 16 Pro");
    const device3 = await pairDevice(ctx.app, "iPad của bạn");

    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const events = new Map<string, { type: string; file?: { name: string } }[]>();
    const sockets: WebSocket[] = [];
    for (const [key, token] of [
      ["d1", ctx.token],
      ["d2", device2.token],
      ["d3", device3.token],
    ] as const) {
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?token=${encodeURIComponent(token)}`);
      events.set(key, []);
      ws.on("message", (d) => events.get(key)!.push(JSON.parse(String(d))));
      sockets.push(ws);
    }
    await Promise.all(sockets.map((ws) => new Promise<void>((r) => ws.once("open", () => r()))));

    try {
      const res = await request(ctx.app.server)
        .post(
          `/api/desktop/send?targetDeviceIds=${encodeURIComponent(`${ctx.deviceId},${device2.deviceId},${ctx.deviceId}`)}`,
        )
        .attach("file", Buffer.from("gui-nhieu-may"), "bai-tap.pdf");
      expect(res.status).toBe(200);
      expect(res.body.data.targetDeviceIds).toEqual([ctx.deviceId, device2.deviceId]);
      expect(res.body.data.targets).toHaveLength(2);
      expect(res.body.data.onlineTargets).toBe(2);
      expect(res.body.data.files[0].targetDeviceIds).toEqual([ctx.deviceId, device2.deviceId]);
      expect(res.body.data.files[0].sha256).toMatch(/^[0-9a-f]{64}$/);

      await new Promise((r) => setTimeout(r, 150));
      expect(events.get("d1")!.some((e) => e.type === "send-to-device")).toBe(true);
      expect(events.get("d2")!.some((e) => e.type === "send-to-device")).toBe(true);
      expect(events.get("d3")!.some((e) => e.type === "send-to-device")).toBe(false);
      expect(events.get("d3")!.some((e) => e.type === "inbox")).toBe(false);

      // Inbox: mỗi đích thấy đúng mục của mình; máy thứ ba không thấy mục đích danh.
      const inbox1 = await request(ctx.app.server).get("/api/inbox").set(ctx.auth);
      const mine1 = inbox1.body.data.items.filter(
        (i: { title: string }) => i.title === "bai-tap.pdf",
      );
      expect(mine1).toHaveLength(1);
      expect(mine1[0].targetDeviceId).toBe(ctx.deviceId);

      const inbox3 = await request(ctx.app.server).get("/api/inbox").set(device3.auth);
      expect(
        inbox3.body.data.items.some((i: { title: string }) => i.title === "bai-tap.pdf"),
      ).toBe(false);

      // Máy thứ ba biết ID cũng không tải được (404), đích thật tải được.
      const stolen = await request(ctx.app.server)
        .get(`/api/inbox/${mine1[0].id}/download`)
        .set(device3.auth);
      expect(stolen.status).toBe(404);
      const own = await request(ctx.app.server)
        .get(`/api/inbox/${mine1[0].id}/download`)
        .set(ctx.auth);
      expect(own.status).toBe(200);
      expect(Buffer.from(own.body as Buffer).toString()).toBe("gui-nhieu-may");

      // Desktop thấy cả 2 mục fan-out.
      const inboxDesktop = await request(ctx.app.server).get("/api/inbox");
      expect(
        inboxDesktop.body.data.items.filter((i: { title: string }) => i.title === "bai-tap.pdf"),
      ).toHaveLength(2);
    } finally {
      for (const ws of sockets) ws.close();
    }
  });

  it("ngữ nghĩa chặt: rỗng=400, header/query lệch=400, ID lạ=404 không gửi một phần, đơn cũ vẫn chạy", async () => {
    ctx = await makePairedApp();
    const device2 = await pairDevice(ctx.app, "iPhone 16 Pro");

    const empty = await request(ctx.app.server)
      .post("/api/desktop/send?targetDeviceIds=,,")
      .attach("file", Buffer.from("x"), "a.txt");
    expect(empty.status).toBe(400);

    const mismatch = await request(ctx.app.server)
      .post(`/api/desktop/send?targetDeviceIds=${encodeURIComponent(device2.deviceId)}`)
      .set("X-Target-Device-Ids", ctx.deviceId)
      .attach("file", Buffer.from("x"), "a.txt");
    expect(mismatch.status).toBe(400);

    const unknown = await request(ctx.app.server)
      .post(
        `/api/desktop/send?targetDeviceIds=${encodeURIComponent(`${ctx.deviceId},khong-ton-tai`)}`,
      )
      .attach("file", Buffer.from("x"), "a.txt");
    expect(unknown.status).toBe(404);

    const inboxAfterReject = await request(ctx.app.server).get("/api/inbox");
    expect(
      inboxAfterReject.body.data.items.some((i: { title: string }) => i.title === "a.txt"),
    ).toBe(false);

    const legacy = await request(ctx.app.server)
      .post(`/api/desktop/send?targetDeviceId=${encodeURIComponent(device2.deviceId)}`)
      .attach("file", Buffer.from("cu"), "legacy.txt");
    expect(legacy.status).toBe(200);
    expect(legacy.body.data.targetDeviceName).toBe("iPhone 16 Pro");
    expect(legacy.body.data.targets).toEqual([
      { id: device2.deviceId, name: "iPhone 16 Pro", online: false },
    ]);
  });
});

describe("v1.5 lịch sử/biên nhận SHA", () => {
  const sha = "a".repeat(64);
  it("lưu sha256 + deviceName, sai dạng bị bỏ, tóm tắt cộng đúng", () => {
    const entries = prependHistoryEntry([], {
      fileName: "video.mp4",
      direction: "upload",
      size: 1000,
      status: "done",
      checksumStatus: "verified",
      sha256: sha.toUpperCase(),
      deviceName: "iPhone 16 Pro",
      savedPath: "AirBridge/video.mp4",
    });
    expect(entries[0]!.sha256).toBe(sha);
    expect(entries[0]!.deviceName).toBe("iPhone 16 Pro");
    expect(normalizeSha256("xyz")).toBeUndefined();
    expect(shortSha256(sha)).toBe("aaaaaaaa…aaaaaaaa");

    const dirty = sanitizeHistoryEntries([
      { fileName: "x", direction: "upload", size: 5, at: "2026-12-24T00:00:00Z", status: "done", sha256: "bad", evil: "drop" },
    ]);
    expect(dirty[0]!.sha256).toBeUndefined();
    expect("evil" in dirty[0]!).toBe(false);

    const summary = summarizeTransferHistory(entries);
    expect(summary).toEqual({
      total: 1,
      done: 1,
      verified: 1,
      totalBytes: 1000,
      uploadedBytes: 1000,
      downloadedBytes: 0,
      cancelled: 0,
      errors: 0,
      attemptedBytes: 1000,
    });
  });

  it("biên nhận txt/json có SHA đầy đủ, mặc định bỏ savedPath", () => {
    const entries = prependHistoryEntry([], {
      fileName: "bai-tap.pdf",
      direction: "download",
      size: 42,
      status: "done",
      checksumStatus: "verified",
      sha256: sha,
      deviceName: "Máy tính",
      savedPath: "AirBridge/bai-tap.pdf",
    });
    const txt = buildReceiptText(entries, { exportedAt: "2026-12-24T16:00:00.000Z" });
    expect(txt).toContain(`SHA-256: ${sha}`);
    expect(txt).not.toContain("AirBridge/bai-tap.pdf");
    const json = JSON.parse(buildReceiptJson(entries)) as {
      schemaVersion: number;
      entries: Record<string, unknown>[];
    };
    expect(json.schemaVersion).toBe(1);
    expect(json.entries[0]!.sha256).toBe(sha);
    expect("savedPath" in json.entries[0]!).toBe(false);
  });
});

describe("v1.5 tự cập nhật trong app", () => {
  const digest = `sha256:${"b".repeat(64)}`;
  const payload = {
    tag_name: "v1.5.0",
    html_url: "https://github.com/trongnguyenn111/airbridge/releases/tag/v1.5.0",
    assets: [
      {
        name: "AirBridge.Setup.1.5.0.exe",
        browser_download_url:
          "https://github.com/trongnguyenn111/airbridge/releases/download/v1.5.0/AirBridge.Setup.1.5.0.exe",
        size: 99_000_000,
        digest,
      },
      {
        name: "AirBridge-Portable-1.5.0.exe",
        browser_download_url:
          "https://github.com/trongnguyenn111/airbridge/releases/download/v1.5.0/AirBridge-Portable-1.5.0.exe",
        size: 88_000_000,
        digest,
      },
    ],
  };

  it("chọn đúng Setup + digest; URL giả/thiếu digest bị từ chối", () => {
    const result = evaluateReleaseV15("1.4.0", payload);
    expect(result?.hasUpdate).toBe(true);
    expect(result?.setupAsset?.name).toBe("AirBridge.Setup.1.5.0.exe");
    expect(result?.setupAsset?.sha256).toBe("b".repeat(64));

    expect(isTrustedReleaseAssetUrl(payload.assets[0]!.browser_download_url)).toBe(true);
    expect(isTrustedReleaseAssetUrl("https://github.com.evil.example/trongnguyenn111/airbridge/releases/download/v1.5.0/AirBridge.Setup.1.5.0.exe")).toBe(false);
    expect(isTrustedReleaseAssetUrl("https://github.com/trongnguyenn111/airbridge/releases/download/v1.5.0/x.exe?token=1")).toBe(false);
    expect(isTrustedReleaseAssetUrl("http://github.com/trongnguyenn111/airbridge/releases/download/v1.5.0/x.exe")).toBe(false);

    const noDigest = { assets: [{ ...payload.assets[0], digest: undefined }] };
    expect(pickSetupAsset(noDigest)).toBeNull();
    // Đang ở bản mới nhất thì không mời tải.
    expect(evaluateReleaseV15("1.5.0", payload)?.setupAsset).toBeNull();
  });

  it("tự kiểm tra: mặc định tắt, bật rồi tối đa 1 lần/ngày", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const now = Date.UTC(2026, 11, 24, 16, 0, 0);
    expect(shouldAutoCheckForUpdate(storage, now)).toBe(false);
    setAutoUpdateCheckEnabled(storage, true);
    expect(shouldAutoCheckForUpdate(storage, now)).toBe(true);
    store.set("airbridge_update_last_check", String(now));
    expect(shouldAutoCheckForUpdate(storage, now + 60_000)).toBe(false);
    expect(shouldAutoCheckForUpdate(storage, now + 24 * 60 * 60 * 1000)).toBe(true);
  });
});
