// Vòng r5 (Muse Spark viết; Neon/Claude Antigravity hết quota): dán ảnh từ clipboard
// trên web (paste event) gửi vào Hộp thư PC như file ảnh có receipt, trần 25 MiB +
// định dạng PNG/JPEG/GIF/WebP/BMP ép ở server (init + magic bytes lúc complete),
// khách QR dán ảnh qua đường upload khách cũ giữ nguyên giới hạn phiên.
// Máy thật (Dell/iPhone/Android) chưa đo.
import fs from "node:fs/promises";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  PASTE_IMAGE_MAX_BYTES as SHARED_MAX_BYTES,
  PASTE_IMAGE_MAX_COUNT as SHARED_MAX_COUNT,
  pasteImageMagicMatches,
  validatePasteImageMeta,
} from "@airbridge/shared";
import {
  extractPastedFiles,
  pasteImageFilename,
  planPasteImages,
  PASTE_IMAGE_MAX_BYTES,
  PASTE_IMAGE_MAX_COUNT,
} from "../../web/src/paste-image.js";
import { makePairedApp, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function pngBytes(extra = 64): Buffer {
  return Buffer.concat([PNG_HEAD, Buffer.alloc(extra, 7)]);
}

async function pasteUpload(
  c: TestContext,
  filename: string,
  mime: string,
  payload: Buffer,
) {
  const init = await request(c.app.server)
    .post("/api/uploads/init")
    .set(c.auth)
    .send({ filename, size: payload.length, mime, kind: "paste" });
  if (init.status !== 200) return { init, complete: null };
  const uploadId = init.body.data.uploadId as string;
  const chunk = await request(c.app.server)
    .put(`/api/uploads/${uploadId}/chunk?offset=0`)
    .set(c.auth)
    .set("Content-Type", "application/octet-stream")
    .send(payload);
  expect(chunk.status).toBe(200);
  const complete = await request(c.app.server)
    .post(`/api/uploads/${uploadId}/complete`)
    .set(c.auth)
    .send({});
  return { init, complete };
}

describe("r5 dán ảnh clipboard — plan phía web", () => {
  it("hằng số web khớp shared", () => {
    expect(PASTE_IMAGE_MAX_BYTES).toBe(SHARED_MAX_BYTES);
    expect(PASTE_IMAGE_MAX_COUNT).toBe(SHARED_MAX_COUNT);
    expect(PASTE_IMAGE_MAX_BYTES).toBe(25 * 1024 * 1024);
    expect(PASTE_IMAGE_MAX_COUNT).toBe(10);
  });

  it("trích file từ files, thiếu thì từ items; không file -> rỗng (dán chữ không bị chặn)", () => {
    const img = new File([pngBytes()], "image.png", { type: "image/png" });
    expect(extractPastedFiles({ files: [img] })).toEqual([img]);
    expect(
      extractPastedFiles({
        files: [],
        items: [
          { kind: "string", type: "text/plain", getAsFile: () => null },
          { kind: "file", type: "image/png", getAsFile: () => img },
        ],
      }),
    ).toEqual([img]);
    expect(extractPastedFiles({ files: [], items: [] })).toEqual([]);
    expect(extractPastedFiles(null)).toEqual([]);
  });

  it("đặt tên anh-dan-<giờ> cho tên chung chung, giữ tên thật + sửa đuôi theo MIME", () => {
    const now = new Date(2026, 11, 24, 1, 46, 15);
    expect(pasteImageFilename("image.png", "image/png", 0, now)).toBe("anh-dan-20261224-014615.png");
    expect(pasteImageFilename("", "image/jpeg", 1, now)).toBe("anh-dan-20261224-014615-2.jpg");
    expect(pasteImageFilename("bang-gia.png", "image/jpeg", 0, now)).toBe("bang-gia.jpg");
  });

  it("plan: nhận ảnh hợp lệ, loại SVG/HEIC/file thường/rỗng/quá cỡ/quá số lượng kèm lý do", () => {
    const now = new Date(2026, 11, 24, 1, 46, 15);
    const plan = planPasteImages(
      [
        new File([pngBytes()], "image.png", { type: "image/png" }),
        new File(["<svg/>"], "hinh.svg", { type: "image/svg+xml" }),
        new File([pngBytes()], "anh.heic", { type: "image/heic" }),
        new File(["hello"], "ghi-chu.txt", { type: "text/plain" }),
        new File([], "rong.png", { type: "image/png" }),
        new File([Buffer.alloc(2048)], "to.png", { type: "image/png" }),
      ],
      { maxBytes: 1024, now },
    );
    expect(plan.accepted.map((f) => f.name)).toEqual(["anh-dan-20261224-014615.png"]);
    expect(plan.rejected).toHaveLength(5);
    expect(plan.rejected.map((r) => r.reason).join(" ")).toContain("chưa hỗ trợ dán");
    expect(plan.rejected.map((r) => r.reason).join(" ")).toContain("vượt giới hạn");

    const many = planPasteImages(
      Array.from({ length: 12 }, (_, i) => new File([pngBytes()], `image${i}.png`, { type: "image/png" })),
      { now },
    );
    expect(many.accepted).toHaveLength(10);
    expect(many.rejected).toHaveLength(2);
    expect(new Set(many.accepted.map((f) => f.name)).size).toBe(10);
  });

  it("validate + magic bytes dùng chung: định dạng/đuôi/dung lượng và chữ ký file", () => {
    expect(validatePasteImageMeta({ mime: "image/png", size: 10, filename: "a.png" }).ok).toBe(true);
    expect(validatePasteImageMeta({ mime: "image/jpeg", size: 10, filename: "a.jpeg" }).ok).toBe(true);
    expect(validatePasteImageMeta({ mime: "image/svg+xml", size: 10, filename: "a.svg" })).toEqual({
      ok: false,
      reason: "unsupported-format",
    });
    expect(validatePasteImageMeta({ mime: "image/png", size: 10, filename: "a.jpg" })).toEqual({
      ok: false,
      reason: "extension-mismatch",
    });
    expect(
      validatePasteImageMeta({ mime: "image/png", size: PASTE_IMAGE_MAX_BYTES + 1, filename: "a.png" }),
    ).toEqual({ ok: false, reason: "too-large" });
    expect(validatePasteImageMeta({ mime: "image/png", size: 0, filename: "a.png" })).toEqual({
      ok: false,
      reason: "empty",
    });

    expect(pasteImageMagicMatches("image/png", pngBytes())).toBe(true);
    expect(pasteImageMagicMatches("image/png", Buffer.from("MZ...."))).toBe(false);
    expect(pasteImageMagicMatches("image/jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(pasteImageMagicMatches("image/gif", Buffer.from("GIF89a"))).toBe(true);
    expect(pasteImageMagicMatches("image/webp", Buffer.from("RIFF\0\0\0\0WEBP"))).toBe(true);
    expect(pasteImageMagicMatches("image/bmp", Buffer.from("BM"))).toBe(true);
    expect(pasteImageMagicMatches("image/svg+xml", Buffer.from("<svg"))).toBe(false);
  });
});

describe("r5 dán ảnh clipboard — server", () => {
  it("ảnh dán hợp lệ: vào Hộp thư source clipboard + receipt đã lưu + file thật trên đĩa", async () => {
    ctx = await makePairedApp();
    const payload = pngBytes(128);
    const { complete } = await pasteUpload(ctx, "anh-dan-20261224-014615.png", "image/png", payload);
    expect(complete!.status).toBe(200);
    expect(complete!.body.data.receipt.saved).toBe(true);
    expect(complete!.body.data.receipt.relativePath).toContain("anh-dan-20261224-014615.png");
    expect(complete!.body.data.checksumStatus).toBeTruthy();

    const inbox = await request(ctx.app.server).get("/api/inbox").set(ctx.auth);
    const item = (inbox.body.data.items as { title: string; source: string; category?: string }[]).find(
      (i) => i.title === "anh-dan-20261224-014615.png",
    );
    expect(item).toBeTruthy();
    expect(item!.source).toBe("clipboard");
    expect(item!.category).toBe("images");

    const rel = complete!.body.data.receipt.relativePath as string;
    const onDisk = await fs.readFile(path.join(ctx.downloadDir, ...rel.split("/")));
    expect(onDisk.equals(payload)).toBe(true);
  });

  it("init ép trần: SVG 415, đuôi lệch MIME 415, quá 25 MiB 413, rỗng 415, kèm thư mục 400", async () => {
    ctx = await makePairedApp();
    const init = (body: Record<string, unknown>) =>
      request(ctx!.app.server).post("/api/uploads/init").set(ctx!.auth).send(body);

    expect((await init({ filename: "a.svg", size: 10, mime: "image/svg+xml", kind: "paste" })).status).toBe(415);
    expect((await init({ filename: "a.jpg", size: 10, mime: "image/png", kind: "paste" })).status).toBe(415);
    expect(
      (await init({ filename: "a.png", size: PASTE_IMAGE_MAX_BYTES + 1, mime: "image/png", kind: "paste" })).status,
    ).toBe(413);
    expect((await init({ filename: "a.png", size: 0, mime: "image/png", kind: "paste" })).status).toBe(415);
    expect(
      (
        await init({
          filename: "a.png",
          size: 10,
          mime: "image/png",
          kind: "paste",
          relativePath: "Goc/a.png",
          folderBatchId: "x",
        })
      ).status,
    ).toBe(400);
    // Upload thường không bị trần ảnh dán (file lớn/định dạng khác vẫn như cũ).
    expect(
      (await init({ filename: "a.svg", size: 10, mime: "image/svg+xml", kind: "upload" })).status,
    ).toBe(200);
  });

  it("complete chặn file giả danh .png (magic bytes sai) 415, không vào Hộp thư", async () => {
    ctx = await makePairedApp();
    const fake = Buffer.from("MZ this is not a png at all........");
    const { complete } = await pasteUpload(ctx, "gia-danh.png", "image/png", fake);
    expect(complete!.status).toBe(415);
    const inbox = await request(ctx.app.server).get("/api/inbox").set(ctx.auth);
    const titles = (inbox.body.data.items as { title: string }[]).map((i) => i.title);
    expect(titles).not.toContain("gia-danh.png");
  });

  it("khách QR dán ảnh: qua upload khách cũ, giới hạn phiên khách vẫn ép (1 MB/file)", async () => {
    ctx = await makePairedApp();
    const session = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Khách dán ảnh", requireApproval: false, maxFileMb: 1, maxFiles: 2 });
    expect(session.status).toBe(200);
    const guestToken = session.body.data.token as string;

    const ok = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set("X-Guest-Token", guestToken)
      .attach("file", pngBytes(128), { filename: "anh-dan-khach.png", contentType: "image/png" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe("accepted");
    expect(ok.body.data.receipt.saved).toBe(true);

    // Ảnh 2 MiB < trần dán 25 MiB nhưng > giới hạn khách 1 MB -> vẫn bị từ chối như cũ.
    const tooBig = await request(ctx.app.server)
      .post("/api/guest/public/upload")
      .set("X-Guest-Token", guestToken)
      .attach("file", pngBytes(2 * 1024 * 1024), { filename: "anh-to.png", contentType: "image/png" });
    expect(tooBig.status).toBe(413);

    const info = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", guestToken);
    expect(info.body.data.limits.maxFileBytes).toBe(1024 * 1024);
    expect(info.body.data.limits.maxFiles).toBe(2);
    expect(info.body.data.usage.filesCount).toBe(1);
  });
});
