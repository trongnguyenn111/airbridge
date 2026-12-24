// Round F: clipboard auto-sync opt-in (mặc định tắt, chống vòng lặp hash+origin,
// trần 20k, không tạo mục inbox, auth/guest chặt).
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  ClipboardSyncGuard,
  clipboardTextHash,
  CLIPBOARD_AUTO_SYNC_MAX_CHARS,
  loadClipboardAutoSync,
  saveClipboardAutoSync,
} from "../../web/src/clipboard-sync.js";
import { makePairedApp, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

describe("Round F clipboard sync guard", () => {
  it("default off; toggle persists", () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    expect(loadClipboardAutoSync(storage)).toBe(false);
    saveClipboardAutoSync(true, storage);
    expect(loadClipboardAutoSync(storage)).toBe(true);
    saveClipboardAutoSync(false, storage);
    expect(loadClipboardAutoSync(storage)).toBe(false);
  });

  it("loop prevention: received/sent text is never sent back", () => {
    const guard = new ClipboardSyncGuard();
    expect(guard.shouldSend("xin chào")).toBe(true);
    guard.markSent("xin chào");
    expect(guard.shouldSend("xin chào")).toBe(false);
    expect(guard.shouldApplyRemote("xin chào")).toBe(false);
    expect(guard.shouldApplyRemote("từ máy kia")).toBe(true);
    guard.markReceived("từ máy kia");
    // Poll đọc lại đúng chữ vừa ghi vào clipboard máy này -> không gửi ngược.
    expect(guard.shouldSend("từ máy kia")).toBe(false);
    expect(guard.shouldSend("chữ mới")).toBe(true);
  });

  it("cap and empty are rejected; hash distinguishes content", () => {
    const guard = new ClipboardSyncGuard();
    expect(guard.shouldSend("")).toBe(false);
    expect(guard.shouldSend("x".repeat(CLIPBOARD_AUTO_SYNC_MAX_CHARS + 1))).toBe(false);
    expect(guard.shouldSend("x".repeat(CLIPBOARD_AUTO_SYNC_MAX_CHARS))).toBe(true);
    expect(clipboardTextHash("abc")).not.toBe(clipboardTextHash("abd"));
    expect(clipboardTextHash("abc")).toBe(clipboardTextHash("abc"));
  });
});

describe("Round F auto-sync endpoint", () => {
  it("auto-sync writes clipboard without inbox item; manual still records inbox", async () => {
    ctx = await makePairedApp();
    const auto = await request(ctx.app.server)
      .post("/api/clipboard")
      .set(ctx.auth)
      .send({ text: "https://example.com/auto", origin: "auto-sync" });
    expect(auto.status).toBe(200);
    expect(ctx.adapter.systemClipboard).toBe("https://example.com/auto");

    const inboxAfterAuto = await request(ctx.app.server).get("/api/inbox").set(ctx.auth);
    const autoItems = (inboxAfterAuto.body.data.items as { text?: string }[]).filter(
      (i) => i.text?.includes("example.com/auto"),
    );
    expect(autoItems).toHaveLength(0);

    const manual = await request(ctx.app.server)
      .post("/api/clipboard")
      .set(ctx.auth)
      .send({ text: "gửi tay" });
    expect(manual.status).toBe(200);
    const inboxAfterManual = await request(ctx.app.server).get("/api/inbox").set(ctx.auth);
    expect(
      (inboxAfterManual.body.data.items as { text?: string }[]).some((i) => i.text === "gửi tay"),
    ).toBe(true);

    // Trùng nội dung mới nhất -> deduped, không broadcast lại.
    const dup = await request(ctx.app.server)
      .post("/api/clipboard")
      .set(ctx.auth)
      .send({ text: "gửi tay", origin: "auto-sync" });
    expect(dup.body.data.deduped).toBe(true);
  });

  it("over cap 413, bogus token 401, guest 403", async () => {
    ctx = await makePairedApp();
    const big = await request(ctx.app.server)
      .post("/api/clipboard")
      .set(ctx.auth)
      .send({ text: "x".repeat(20_001), origin: "auto-sync" });
    expect(big.status).toBe(413);

    const bogus = await request(ctx.app.server)
      .post("/api/clipboard")
      .set({ Authorization: "Bearer deadbeef" })
      .send({ text: "hi", origin: "auto-sync" });
    expect(bogus.status).toBe(401);

    const guestRes = await request(ctx.app.server).post("/api/guest/sessions").send({ label: "rf" });
    const guest = await request(ctx.app.server)
      .post("/api/clipboard")
      .set({ "x-guest-token": guestRes.body.data.token as string })
      .send({ text: "hi", origin: "auto-sync" });
    expect(guest.status).toBe(403);
  });
});
