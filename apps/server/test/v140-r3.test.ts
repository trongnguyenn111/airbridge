// Vòng r3 (Muse Spark): phân biệt "Đã gửi" với "Đã lưu trên PC" (receipt),
// lịch sử truyền + metadata đã lưu (gửi lại 1 chạm trong phiên ở UI),
// nhận diện Android Chrome cho tên thiết bị mặc định. Android/iPhone/Dell thật chưa đo.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendTransferHistory,
  loadTransferHistory,
  sanitizeHistoryEntries,
  type StorageLike,
} from "../../web/src/history.js";
import { defaultDeviceName, detectPhoneKind } from "../../web/src/session.js";
import { interpretSavedReceipt, sentVsSavedLabel } from "../../web/src/transfer.js";
import { makePairedApp, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("r3 — receipt: chỉ hiện Đã lưu trên PC khi server xác nhận ghi xong", () => {
  it("interpretSavedReceipt: receipt saved=true / pending / thiếu / server cũ files[]", () => {
    expect(
      interpretSavedReceipt({
        receipt: { saved: true, relativePath: "Tài liệu/2026/a.pdf", savedAt: "2026-12-24T00:00:00Z" },
        files: [{ name: "a.pdf" }],
      }),
    ).toEqual({ savedOnPc: true, savedPath: "Tài liệu/2026/a.pdf", savedAt: "2026-12-24T00:00:00Z" });
    // Chờ duyệt: đã gửi nhưng CHƯA lưu vào Hộp thư.
    expect(interpretSavedReceipt({ receipt: { saved: false, state: "pending-approval" } })).toEqual({
      savedOnPc: false,
      pendingState: "pending-approval",
    });
    // Không receipt, không files -> chưa xác nhận, không được hiện Đã lưu.
    expect(interpretSavedReceipt({})).toEqual({ savedOnPc: false });
    expect(interpretSavedReceipt(null)).toEqual({ savedOnPc: false });
    expect(interpretSavedReceipt({ files: [] })).toEqual({ savedOnPc: false });
    // Server cũ: files[] chỉ trả sau khi ghi xong -> vẫn là xác nhận (tương thích ngược).
    expect(interpretSavedReceipt({ files: [{ name: "b.txt", relativePath: "b.txt" }] })).toEqual({
      savedOnPc: true,
      savedPath: "b.txt",
    });
    // Receipt saved=false thắng cả files[] (không báo lưu giả).
    expect(
      interpretSavedReceipt({ receipt: { saved: false }, files: [{ name: "c.txt" }] }).savedOnPc,
    ).toBe(false);
  });

  it("sentVsSavedLabel: 100% chưa receipt vẫn là chờ PC xác nhận, không phải Đã lưu", () => {
    expect(sentVsSavedLabel("sending", 42)).toContain("42%");
    expect(sentVsSavedLabel("sending", 100)).toContain("chờ PC xác nhận");
    expect(sentVsSavedLabel("sending", 100)).not.toContain("Đã lưu");
    expect(sentVsSavedLabel("sent-waiting-pc")).toContain("chờ PC xác nhận đã lưu");
    expect(sentVsSavedLabel("saved-on-pc")).toContain("Đã lưu trên PC");
    expect(sentVsSavedLabel("sent-unconfirmed")).toContain("chưa có xác nhận");
  });

  it("lịch sử: chỉ giữ metadata savedOnPc/savedPath, bỏ nội dung lạ", () => {
    const storage = memoryStorage();
    appendTransferHistory(
      {
        fileName: "a.pdf",
        direction: "upload",
        size: 10,
        status: "done",
        savedOnPc: true,
        savedPath: "Tài liệu/a.pdf",
      },
      storage,
    );
    const loaded = loadTransferHistory(storage);
    expect(loaded[0]).toMatchObject({ savedOnPc: true, savedPath: "Tài liệu/a.pdf" });

    const dirty = sanitizeHistoryEntries([
      {
        fileName: "b.txt",
        direction: "upload",
        size: 1,
        at: "2026-12-24T00:00:00Z",
        status: "done",
        savedOnPc: "yes", // không phải true thật -> bỏ
        savedPath: 123,
        content: "nội dung file không được lưu",
        token: "secret",
      },
    ]);
    expect(dirty[0]).not.toHaveProperty("savedOnPc");
    expect(dirty[0]).not.toHaveProperty("savedPath");
    expect(JSON.stringify(dirty)).not.toContain("nội dung file");
    expect(JSON.stringify(dirty)).not.toContain("secret");
  });

  it("Android Chrome: nhận diện UA để đặt tên thiết bị mặc định đúng máy", () => {
    const androidUa =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
    const iphoneUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    expect(detectPhoneKind(androidUa)).toBe("android");
    expect(defaultDeviceName(androidUa)).toBe("Android");
    expect(detectPhoneKind(iphoneUa)).toBe("iphone");
    expect(defaultDeviceName(iphoneUa)).toBe("iPhone");
    expect(defaultDeviceName("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0")).toBe("Điện thoại");
  });

  it("server: /api/upload và resumable complete trả receipt saved=true kèm file thật trên đĩa", async () => {
    ctx = await makePairedApp();
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("receipt-upload"), { filename: "bien-nhan.txt" });
    expect(up.status).toBe(200);
    expect(up.body.data.receipt.saved).toBe(true);
    expect(up.body.data.receipt.relativePath).toContain("bien-nhan.txt");
    expect(up.body.data.receipt.savedAt).toBeTruthy();
    const onDisk = await fs.readFile(
      path.join(ctx.downloadDir, up.body.data.receipt.relativePath),
      "utf8",
    );
    expect(onDisk).toBe("receipt-upload");

    // Resumable: init -> chunk -> complete cũng có receipt.
    const payload = Buffer.from("receipt-resumable-payload");
    const sha = crypto.createHash("sha256").update(payload).digest("hex");
    const init = await request(ctx.app.server)
      .post("/api/uploads/init")
      .set(ctx.auth)
      .send({ filename: "noi-tiep.bin", size: payload.length, mime: "application/octet-stream" });
    expect(init.status).toBe(200);
    const uploadId = init.body.data.uploadId as string;
    const chunk = await request(ctx.app.server)
      .put(`/api/uploads/${uploadId}/chunk`)
      .set(ctx.auth)
      .set("Content-Type", "application/octet-stream")
      .set("X-Chunk-Offset", "0")
      .send(payload);
    expect(chunk.status).toBe(200);
    const complete = await request(ctx.app.server)
      .post(`/api/uploads/${uploadId}/complete`)
      .set(ctx.auth)
      .send({ expectedSha256: sha });
    expect(complete.status).toBe(200);
    expect(complete.body.data.receipt).toMatchObject({ saved: true, sha256: sha });
    expect(complete.body.data.receipt.relativePath).toContain("noi-tiep.bin");
  });

  it("server khách: chờ duyệt receipt saved=false, tự duyệt receipt saved=true", async () => {
    ctx = await makePairedApp();
    const pendingSession = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Chờ duyệt" });
    const pendingUp = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set("X-Guest-Token", pendingSession.body.data.token as string)
      .attach("file", Buffer.from("guest-pending"), { filename: "cho-duyet.txt" });
    expect(pendingUp.status).toBe(200);
    expect(pendingUp.body.data.status).toBe("pending");
    expect(pendingUp.body.data.receipt).toEqual({ saved: false, state: "pending-approval" });

    const autoSession = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Tự duyệt", requireApproval: false });
    const autoUp = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set("X-Guest-Token", autoSession.body.data.token as string)
      .attach("file", Buffer.from("guest-auto"), { filename: "tu-duyet.txt" });
    expect(autoUp.status).toBe(200);
    expect(autoUp.body.data.status).toBe("accepted");
    expect(autoUp.body.data.receipt.saved).toBe(true);
    expect(autoUp.body.data.receipt.savedAt).toBeTruthy();
  });
});
