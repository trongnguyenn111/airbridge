// Round A: Xem trước video (mp4/webm/mov), audio (mp3/wav/m4a/ogg) và PDF
// nội tuyến qua endpoint Range đã xác thực, giữ SVG/HTML luôn tải về
// (attachment + octet-stream + nosniff) để không thực thi script.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  getSafeInlineMime,
  isInlineQueryRequested,
  MEDIA_PREVIEW_WARN_BYTES as SHARED_MEDIA_WARN_BYTES,
  SAFE_INLINE_MIME_BY_EXT as SHARED_SAFE_INLINE_MIME,
} from "@airbridge/shared";
import {
  getPreviewInlineMime,
  getPreviewKind,
  MEDIA_PREVIEW_WARN_BYTES,
  SAFE_INLINE_MIME_BY_EXT,
  shouldWarnLargeMediaPreview,
} from "../../web/src/preview.js";
import { makePairedApp, type TestContext } from "./helpers.js";

const webSrc = join(dirname(fileURLToPath(import.meta.url)), "../../web/src");
let ctx: TestContext | null = null;

afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

describe("Round A: MIME & inline allowlist", () => {
  it("shared và web khớp chính xác bảng MIME cho phép inline + ngưỡng cảnh báo file lớn", () => {
    expect(SAFE_INLINE_MIME_BY_EXT).toEqual(SHARED_SAFE_INLINE_MIME);
    expect(MEDIA_PREVIEW_WARN_BYTES).toBe(SHARED_MEDIA_WARN_BYTES);
    expect(MEDIA_PREVIEW_WARN_BYTES).toBe(50 * 1024 * 1024);
  });

  it("phân loại đúng video, audio, PDF, ảnh bitmap và chặn tuyệt đối SVG/HTML", () => {
    expect(getPreviewKind("clip.mp4")).toBe("video");
    expect(getPreviewKind("clip.WEBM")).toBe("video");
    expect(getPreviewKind("iphone.MOV")).toBe("video");
    expect(getSafeInlineMime("clip.mp4")).toBe("video/mp4");
    expect(getSafeInlineMime("clip.webm")).toBe("video/webm");
    expect(getSafeInlineMime("iphone.mov")).toBe("video/quicktime");

    expect(getPreviewKind("song.mp3")).toBe("audio");
    expect(getPreviewKind("voice.wav")).toBe("audio");
    expect(getPreviewKind("memo.m4a")).toBe("audio");
    expect(getPreviewKind("track.ogg")).toBe("audio");
    expect(getSafeInlineMime("song.mp3")).toBe("audio/mpeg");
    expect(getSafeInlineMime("voice.wav")).toBe("audio/wav");
    expect(getSafeInlineMime("memo.m4a")).toBe("audio/mp4");
    expect(getSafeInlineMime("track.ogg")).toBe("audio/ogg");

    expect(getPreviewKind("doc.pdf")).toBe("pdf");
    expect(getSafeInlineMime("doc.pdf")).toBe("application/pdf");
    expect(getPreviewInlineMime("doc.pdf")).toBe("application/pdf");

    expect(getPreviewKind("photo.png")).toBe("image");
    expect(getPreviewKind("notes.txt")).toBe("text");
    expect(getSafeInlineMime("notes.txt")).toBeNull();

    for (const unsafe of [
      "evil.svg",
      "icon.SVGZ",
      "xss.html",
      "page.htm",
      "doc.xhtml",
      "feed.xml",
      "app.js",
      "mod.mjs",
      "macro.hta",
      "run.exe",
      "evil.mp4.html",
    ]) {
      expect(getPreviewKind(unsafe), unsafe).toBe("none");
      expect(getSafeInlineMime(unsafe), unsafe).toBeNull();
      expect(getPreviewInlineMime(unsafe), unsafe).toBeNull();
    }
  });

  it("isInlineQueryRequested và shouldWarnLargeMediaPreview hoạt động đúng ngưỡng", () => {
    expect(isInlineQueryRequested({ inline: "1" })).toBe(true);
    expect(isInlineQueryRequested({ inline: "true" })).toBe(true);
    expect(isInlineQueryRequested({ inline: "0" })).toBe(false);
    expect(isInlineQueryRequested({})).toBe(false);
    expect(isInlineQueryRequested(null)).toBe(false);

    expect(shouldWarnLargeMediaPreview("video", MEDIA_PREVIEW_WARN_BYTES - 1)).toBe(false);
    expect(shouldWarnLargeMediaPreview("video", MEDIA_PREVIEW_WARN_BYTES)).toBe(true);
    expect(shouldWarnLargeMediaPreview("audio", MEDIA_PREVIEW_WARN_BYTES + 10)).toBe(true);
    expect(shouldWarnLargeMediaPreview("pdf", MEDIA_PREVIEW_WARN_BYTES)).toBe(true);
    expect(shouldWarnLargeMediaPreview("image", MEDIA_PREVIEW_WARN_BYTES * 2)).toBe(false);
    expect(shouldWarnLargeMediaPreview("text", MEDIA_PREVIEW_WARN_BYTES * 2)).toBe(false);
  });
});

describe("Round A: HTTP inline streaming + Range + bảo mật SVG/HTML/Auth", () => {
  async function uploadNamed(filename: string, data: Buffer): Promise<string> {
    if (!ctx) throw new Error("missing ctx");
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", data, filename);
    expect(up.status).toBe(200);
    return up.body.data.files[0].inboxId as string;
  }

  it("phục vụ video/audio/PDF với inline MIME đúng + nosniff + Range 206/416, ép SVG/HTML tải về", async () => {
    ctx = await makePairedApp();

    const mp4Bytes = Buffer.from("0123456789abcdefMP4_PAYLOAD_DATA_STREAM");
    const oggBytes = Buffer.from("OggS-audio-sample-bytes-1234567890");
    const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const htmlBytes = Buffer.from("<!doctype html><script>alert(document.cookie)</script>");

    const mp4Id = await uploadNamed("demo.mp4", mp4Bytes);
    const webmId = await uploadNamed("demo.webm", Buffer.from("WEBM_SAMPLE_BYTES"));
    const movId = await uploadNamed("iphone.mov", Buffer.from("MOV_SAMPLE_BYTES"));
    const mp3Id = await uploadNamed("song.mp3", Buffer.from("ID3_MP3_SAMPLE"));
    const wavId = await uploadNamed("voice.wav", Buffer.from("RIFF_WAV_SAMPLE"));
    const m4aId = await uploadNamed("memo.m4a", Buffer.from("M4A_SAMPLE_BYTES"));
    const oggId = await uploadNamed("track.ogg", oggBytes);
    const pdfId = await uploadNamed("guide.pdf", pdfBytes);
    const svgId = await uploadNamed("evil.svg", svgBytes);
    const htmlId = await uploadNamed("xss.html", htmlBytes);

    const inlineExpectations: Array<[string, string]> = [
      [mp4Id, "video/mp4"],
      [webmId, "video/webm"],
      [movId, "video/quicktime"],
      [mp3Id, "audio/mpeg"],
      [wavId, "audio/wav"],
      [m4aId, "audio/mp4"],
      [oggId, "audio/ogg"],
      [pdfId, "application/pdf"],
    ];

    for (const [id, expectedMime] of inlineExpectations) {
      const res = await request(ctx.app.server)
        .get(`/api/inbox/${id}/download?inline=1`)
        .set(ctx.auth)
        .responseType("arraybuffer");
      expect(res.status, expectedMime).toBe(200);
      expect(res.headers["content-type"]).toContain(expectedMime);
      expect(res.headers["content-disposition"]).toMatch(/^inline;\s*filename\*=UTF-8''/);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
      expect(res.headers["content-security-policy"]).toBe("frame-ancestors 'self'");
      expect(res.headers["accept-ranges"]).toBe("bytes");
    }

    // Không có ?inline=1 -> luôn attachment (tải về bình thường)
    const plainDl = await request(ctx.app.server)
      .get(`/api/inbox/${pdfId}/download`)
      .set(ctx.auth)
      .responseType("arraybuffer");
    expect(plainDl.status).toBe(200);
    expect(plainDl.headers["content-disposition"]).toMatch(/^attachment;/);

    // Localhost desktop (không token) cũng xem trước được PDF/video qua /api/inbox/:id/download?inline=1
    const desktopLocal = await ctx.app.inject({
      method: "GET",
      url: `/api/inbox/${pdfId}/download?inline=1`,
      remoteAddress: "127.0.0.1",
    });
    expect(desktopLocal.statusCode).toBe(200);
    expect(desktopLocal.headers["content-type"]).toContain("application/pdf");
    expect(String(desktopLocal.headers["content-disposition"])).toMatch(/^inline;/);

    // SVG và HTML tuyệt đối không bao giờ được phép inline hay trả image/svg+xml / text/html!
    for (const unsafeId of [svgId, htmlId]) {
      const res = await request(ctx.app.server)
        .get(`/api/inbox/${unsafeId}/download?inline=1`)
        .set(ctx.auth)
        .responseType("arraybuffer");
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("application/octet-stream");
      expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
    }

    // Range 206 với ?inline=1&token=... (giống <video>/<audio>/<iframe> trên điện thoại)
    const rangeRes = await ctx.app.inject({
      method: "GET",
      url: `/api/inbox/${mp4Id}/download?inline=1&token=${encodeURIComponent(ctx.token)}`,
      remoteAddress: "192.168.1.45",
      headers: { range: "bytes=4-15" },
    });
    expect(rangeRes.statusCode).toBe(206);
    expect(rangeRes.headers["content-type"]).toContain("video/mp4");
    expect(String(rangeRes.headers["content-disposition"])).toMatch(/^inline;/);
    expect(rangeRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(rangeRes.headers["content-range"]).toBe(`bytes 4-15/${mp4Bytes.length}`);
    expect(rangeRes.headers["content-length"]).toBe("12");
    expect(rangeRes.rawPayload.equals(mp4Bytes.subarray(4, 16))).toBe(true);

    // Suffix range trên audio OGG
    const suffixRes = await request(ctx.app.server)
      .get(`/api/inbox/${oggId}/download?inline=1`)
      .set(ctx.auth)
      .set("Range", "bytes=-10")
      .responseType("arraybuffer");
    expect(suffixRes.status).toBe(206);
    expect(suffixRes.headers["content-type"]).toContain("audio/ogg");
    expect((suffixRes.body as Buffer).equals(oggBytes.subarray(oggBytes.length - 10))).toBe(true);

    // HEAD + Range ngoài giới hạn 416 + If-Range không khớp trả 200
    const headRes = await request(ctx.app.server)
      .head(`/api/inbox/${mp4Id}/download?inline=1`)
      .set(ctx.auth);
    expect(headRes.status).toBe(200);
    expect(headRes.headers["content-type"]).toContain("video/mp4");
    expect(headRes.headers["content-length"]).toBe(String(mp4Bytes.length));

    const badRange = await request(ctx.app.server)
      .get(`/api/inbox/${mp4Id}/download?inline=1`)
      .set(ctx.auth)
      .set("Range", "bytes=999999-");
    expect(badRange.status).toBe(416);

    const badIfRange = await request(ctx.app.server)
      .get(`/api/inbox/${mp4Id}/download?inline=1`)
      .set(ctx.auth)
      .set("Range", "bytes=0-3")
      .set("If-Range", '"stale-etag"')
      .responseType("arraybuffer");
    expect(badIfRange.status).toBe(200);
    expect((badIfRange.body as Buffer).equals(mp4Bytes)).toBe(true);
  });

  it("chặn thiết bị chưa ghép (401) và token khách QR (403) khi gọi inline preview", async () => {
    ctx = await makePairedApp();
    const pdfId = await uploadNamed("secret.pdf", Buffer.from("%PDF-1.4\n%%EOF"));

    const guestCreated = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "guest" });
    expect(guestCreated.status).toBe(200);
    const guestToken = guestCreated.body.data.token as string;

    const unauth = await ctx.app.inject({
      method: "GET",
      url: `/api/inbox/${pdfId}/download?inline=1`,
      remoteAddress: "192.168.1.99",
    });
    expect(unauth.statusCode).toBe(401);

    const guestRes = await ctx.app.inject({
      method: "GET",
      url: `/api/inbox/${pdfId}/download?inline=1`,
      remoteAddress: "192.168.1.99",
      headers: { "x-guest-token": guestToken },
    });
    expect(guestRes.statusCode).toBe(403);
  });

  it("FilePreviewModal dùng preload=metadata, ngưỡng cảnh báo file lớn và api.ts hỗ trợ desktop lẫn mobile", () => {
    const modal = readFileSync(join(webSrc, "components/FilePreviewModal.tsx"), "utf8");
    expect(modal).toContain('preload="metadata"');
    expect(modal).toContain("shouldWarnLargeMediaPreview");
    expect(modal).toContain("inlinePreviewUrl");
    expect(modal).toContain("<video");
    expect(modal).toContain("<audio");
    expect(modal).toContain("<iframe");

    const desktop = readFileSync(join(webSrc, "components/DesktopApp.tsx"), "utf8");
    expect(desktop).toContain("<FilePreviewModal");
    expect(desktop).toContain("onPreviewFile");
  });
});
