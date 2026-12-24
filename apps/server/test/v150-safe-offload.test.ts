import { describe, expect, it } from "vitest";
import {
  buildSafeOffloadReceipt,
  isSafeOffloadItem,
  summarizeSafeOffload,
  type SafeOffloadItem,
} from "../../web/src/safe-offload.js";
import { chooseUploadChunkBytes } from "../../web/src/upload-resume.js";

const sha = (c: string) => c.repeat(64);
function item(patch: Partial<SafeOffloadItem>): SafeOffloadItem {
  return {
    id: "1",
    kind: "file",
    title: "IMG_0001.HEIC",
    at: "2026-12-25T00:00:00.000Z",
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

describe("Safe Offload — Giải phóng iPhone an toàn", () => {
  it("chỉ tính media verified duy nhất SHA, tách screenshot/video lớn/trùng", () => {
    const summary = summarizeSafeOffload([
      item({ id: "shot", title: "Screenshot 2026.png", size: 2_000_000, sha256: sha("b") }),
      item({ id: "video", title: "clip.mov", category: "videos", size: 150_000_000, sha256: sha("c") }),
      item({ id: "dup", title: "copy.heic", size: 5_000_000, sha256: sha("a") }),
      item({ id: "base" }),
      item({ id: "bad", title: "bad.mov", category: "videos", size: 900_000_000, sha256: sha("d"), checksumStatus: "mismatch" }),
      item({ id: "guest", title: "guest.jpg", size: 9_000_000, sha256: sha("e"), source: "guest" }),
      item({ id: "desktop", title: "pc.jpg", size: 9_000_000, sha256: sha("f"), source: "desktop" }),
      item({ id: "target", title: "to-phone.jpg", size: 9_000_000, sha256: sha("1"), targetDeviceId: "phone" }),
      item({ id: "doc", title: "bai.pdf", category: "documents", size: 9_000_000, sha256: sha("2") }),
    ]);
    expect(summary.count).toBe(3);
    expect(summary.reclaimableBytes).toBe(157_000_000);
    expect(summary.screenshots).toEqual({ count: 1, bytes: 2_000_000 });
    expect(summary.largeVideos).toEqual({ count: 1, bytes: 150_000_000 });
    expect(summary.duplicateCopies).toEqual({ count: 1, bytes: 5_000_000 });
    expect(summary.excludedCount).toBe(4);
    expect(isSafeOffloadItem(item({ quarantined: true }))).toBe(false);
    expect(isSafeOffloadItem(item({ sha256: "not-a-sha" }))).toBe(false);
    const noSource = item({}); delete noSource.source; expect(isSafeOffloadItem(noSource)).toBe(false);
    expect(isSafeOffloadItem(item({ source: "Guest" }))).toBe(false);
    expect(isSafeOffloadItem(item({ convertedFrom: "IMG_0001.HEIC" }))).toBe(false);
  });

  it("biên nhận ghi rõ chỉ xoá sau khi kiểm tra PC, kèm SHA + đường dẫn", () => {
    const summary = summarizeSafeOffload([item({})]);
    const receipt = buildSafeOffloadReceipt(summary, (n) => `${n} B`, new Date("2026-12-25T00:00:00Z"));
    expect(receipt).toContain("CHỈ xoá trên iPhone sau khi mở/kiểm tra bản trên PC");
    expect(receipt).toContain(sha("a"));
    expect(receipt).toContain("Ảnh/IMG_0001.HEIC");
    expect(receipt).toContain("5000000 byte");
  });
});

describe("chunk thích ứng theo dung lượng", () => {
  it("file nhỏ 2 MiB, video vừa 4 MiB, video lớn 8 MiB", () => {
    expect(chooseUploadChunkBytes(0)).toBe(2 * 1024 * 1024);
    expect(chooseUploadChunkBytes(31 * 1024 * 1024)).toBe(2 * 1024 * 1024);
    expect(chooseUploadChunkBytes(32 * 1024 * 1024)).toBe(4 * 1024 * 1024);
    expect(chooseUploadChunkBytes(127 * 1024 * 1024)).toBe(4 * 1024 * 1024);
    expect(chooseUploadChunkBytes(128 * 1024 * 1024)).toBe(8 * 1024 * 1024);
    expect(chooseUploadChunkBytes(Number.NaN)).toBe(2 * 1024 * 1024);
  });
});
