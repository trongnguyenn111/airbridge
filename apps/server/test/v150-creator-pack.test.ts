import { describe, expect, it } from "vitest";
import { buildCreatorPack, buildCreatorPackManifest } from "../../web/src/creator-pack.js";
import {
  inboxSearchHaystack,
  matchesInboxSearch,
  matchesInboxSearchTokens,
  tokenizeInboxSearch,
} from "../../web/src/inbox-filter.js";
import type { SafeOffloadItem } from "../../web/src/safe-offload.js";
import { convertHeicBufferToJpeg, heicConversionKey } from "../src/heic.js";
import { InboxStore } from "../src/inbox.js";

const sha = (c: string) => c.repeat(64);
function media(patch: Partial<SafeOffloadItem>): SafeOffloadItem & { text?: string; url?: string } {
  return {
    id: "1",
    kind: "file",
    title: "IMG_0001.HEIC",
    at: "2026-12-25T01:00:00.000Z",
    from: "iPhone",
    source: "upload",
    category: "images",
    relativePath: "Ảnh/IMG_0001.HEIC",
    size: 5_000_000,
    sha256: sha("a"),
    checksumStatus: "verified",
    ...patch,
  };
}

describe("Creator Pack — gói đăng bài từ media verified", () => {
  it("xếp cũ→mới, khử trùng SHA, loại chưa verified/khách, gom caption/link", () => {
    const pack = buildCreatorPack([
      media({ id: "new", title: "clip.mov", category: "videos", at: "2026-12-25T03:00:00.000Z", size: 20_000_000, sha256: sha("b") }),
      media({ id: "old" }),
      media({ id: "dup", title: "copy.heic", at: "2026-12-25T02:00:00.000Z" }),
      media({ id: "bad", title: "bad.jpg", checksumStatus: "mismatch", sha256: sha("c") }),
      media({ id: "guest", title: "guest.jpg", source: "guest", sha256: sha("d") }),
      { id: "cap", kind: "text", title: "Caption", at: "2026-12-25T01:30:00.000Z", from: "iPhone", source: "inbox", text: "  Đi chơi cuối tuần  " },
      { id: "link", kind: "link", title: "https://example.com/post", at: "2026-12-25T01:31:00.000Z", from: "iPhone", source: "inbox", url: "https://example.com/post" },
      { id: "evil", kind: "link", title: "javascript:alert(1)", at: "2026-12-25T01:32:00.000Z", from: "iPhone", source: "inbox", url: "javascript:alert(1)" },
    ]);
    expect(pack.media.map((item) => item.id)).toEqual(["old", "new"]);
    expect(pack.totalBytes).toBe(25_000_000);
    expect(pack.captions).toEqual(["Đi chơi cuối tuần"]);
    expect(pack.links).toEqual(["https://example.com/post"]);
    expect(pack.excludedCount).toBe(3);
  });

  it("manifest ghi thứ tự, SHA, caption và cảnh báo riêng tư/EXIF", () => {
    const pack = buildCreatorPack([media({})]);
    const manifest = buildCreatorPackManifest(pack, (n) => `${n} B`, new Date("2026-12-25T00:00:00Z"));
    expect(manifest).toContain("1. IMG_0001.HEIC");
    expect(manifest).toContain(sha("a"));
    expect(manifest).toContain("EXIF/vị trí");
    expect(manifest).toContain("không tự đăng bài");
  });
});

describe("tìm Hộp thư token hoá một lần", () => {
  it("kết quả y hệt đường cũ, kể cả không dấu/đa từ", () => {
    const item = {
      id: "1", kind: "file", title: "Ảnh đẹp sinh nhật.jpg", at: "2026-12-25T00:00:00Z", from: "iPhone",
    };
    const haystack = inboxSearchHaystack(item);
    for (const query of ["ảnh đẹp", "dep anh", "sinh nhat", "anh pdf", ""]) {
      expect(matchesInboxSearchTokens(tokenizeInboxSearch(query), haystack)).toBe(
        matchesInboxSearch(item, query, haystack),
      );
    }
    expect(tokenizeInboxSearch("  Ảnh   ĐẸP ảnh ")).toEqual(["anh", "dep"]);
  });
});

describe("HEIC single-flight theo SHA nội dung", () => {
  it("cùng buffer đồng thời chỉ decode một lần, khác buffer decode riêng", async () => {
    let calls = 0;
    const converter = async (buffer: Buffer) => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Uint8Array([0xff, 0xd8, 0xff, buffer[0] ?? 0]);
    };
    const same = Buffer.from([7, 7, 7]);
    const [a, b, c] = await Promise.all([
      convertHeicBufferToJpeg(same, converter),
      convertHeicBufferToJpeg(Buffer.from([7, 7, 7]), converter),
      convertHeicBufferToJpeg(Buffer.from([8, 8, 8]), converter),
    ]);
    expect(calls).toBe(2);
    expect(a).toEqual(b);
    expect(c[3]).toBe(8);
    expect(heicConversionKey(same)).toMatch(/^[0-9a-f]{64}:JPEG:0\.92:heic-convert-2\.1\.0$/);
  });

  it("lỗi không bị cache, lần sau retry được", async () => {
    let calls = 0;
    const converter = async () => {
      calls += 1;
      if (calls === 1) throw new Error("decode fail");
      return new Uint8Array([0xff, 0xd8, 0xff, 1]);
    };
    await expect(convertHeicBufferToJpeg(Buffer.from([9]), converter)).rejects.toThrow("decode fail");
    await expect(convertHeicBufferToJpeg(Buffer.from([9]), converter)).resolves.toHaveLength(4);
    expect(calls).toBe(2);
  });
});

describe("cache haystack tìm kiếm phía server", () => {
  it("query lặp lại đúng kết quả và update làm cache hết hạn", () => {
    const store = new InboxStore([
      { id: "1", kind: "file", title: "Ảnh đẹp.jpg", at: "2026-12-25T00:00:00.000Z", from: "iPhone", source: "upload", category: "images", relativePath: "Ảnh đẹp.jpg" },
    ]);
    expect(store.query({ q: "anh dep" })).toHaveLength(1);
    expect(store.query({ q: "anh dep" })).toHaveLength(1);
    store.update("1", { title: "Video mới.mov", relativePath: "Video mới.mov" });
    expect(store.query({ q: "anh dep" })).toHaveLength(0);
    expect(store.query({ q: "video moi" })).toHaveLength(1);
  });
});
