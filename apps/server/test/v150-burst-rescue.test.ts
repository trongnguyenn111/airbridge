import { describe, expect, it } from "vitest";
import {
  buildBurstRescuePlan,
  summarizeBurstRescue,
} from "../../web/src/burst-rescue.js";
import type { SafeOffloadItem } from "../../web/src/safe-offload.js";

const sha = (c: string) => c.repeat(64);
function photo(patch: Partial<SafeOffloadItem>): SafeOffloadItem {
  return {
    id: "1",
    kind: "file",
    title: "IMG_1001.HEIC",
    at: "2026-12-25T01:00:00.000Z",
    from: "iPhone",
    source: "upload",
    category: "images",
    relativePath: "Ảnh/IMG_1001.HEIC",
    size: 5_000_000,
    sha256: sha("a"),
    checksumStatus: "verified",
    ...patch,
  };
}

describe("Burst Rescue", () => {
  it("gom cụm tên tuần tự/dung lượng/thời gian gần nhau và gợi ý keeper lớn nhất", () => {
    const summary = summarizeBurstRescue([
      photo({ id: "a" }),
      photo({
        id: "b",
        title: "IMG_1002.HEIC",
        at: "2026-12-25T01:00:20.000Z",
        size: 5_400_000,
        sha256: sha("b"),
        relativePath: "Ảnh/IMG_1002.HEIC",
      }),
      photo({
        id: "c",
        title: "IMG_1003.HEIC",
        at: "2026-12-25T01:00:40.000Z",
        size: 4_900_000,
        sha256: sha("c"),
        relativePath: "Ảnh/IMG_1003.HEIC",
      }),
    ]);

    expect(summary.groupCount).toBe(1);
    expect(summary.reviewCount).toBe(2);
    expect(summary.reviewBytes).toBe(9_900_000);
    expect(summary.groups[0]?.keeper.id).toBe("b");
    expect(summary.groups[0]?.review.map((item) => item.id)).toEqual(["a", "c"]);
  });

  it("không gom cặp đôi, screenshot, video, lệch dung lượng hoặc nhận cách xa", () => {
    const summary = summarizeBurstRescue([
      photo({ id: "pair-a" }),
      photo({ id: "pair-b", title: "IMG_1002.HEIC", sha256: sha("b") }),
      photo({ id: "shot-a", title: "Screenshot 1001.png", sha256: sha("c") }),
      photo({ id: "shot-b", title: "Screenshot 1002.png", sha256: sha("d") }),
      photo({ id: "shot-c", title: "Screenshot 1003.png", sha256: sha("e") }),
      photo({ id: "video-a", title: "IMG_2001.MOV", category: "videos", sha256: sha("f") }),
      photo({ id: "video-b", title: "IMG_2002.MOV", category: "videos", sha256: sha("1") }),
      photo({ id: "video-c", title: "IMG_2003.MOV", category: "videos", sha256: sha("2") }),
      photo({ id: "size-a", title: "DSC_3001.JPG", size: 10_000_000, sha256: sha("3") }),
      photo({ id: "size-b", title: "DSC_3002.JPG", size: 5_000_000, sha256: sha("4") }),
      photo({ id: "size-c", title: "DSC_3003.JPG", size: 10_000_000, sha256: sha("5") }),
      photo({ id: "time-a", title: "PXL_4001.JPG", sha256: sha("6") }),
      photo({
        id: "time-b",
        title: "PXL_4002.JPG",
        at: "2026-12-25T01:10:00.000Z",
        sha256: sha("7"),
      }),
      photo({
        id: "time-c",
        title: "PXL_4003.JPG",
        at: "2026-12-25T01:20:00.000Z",
        sha256: sha("8"),
      }),
    ]);

    expect(summary).toMatchObject({ groupCount: 0, reviewCount: 0, reviewBytes: 0 });
  });

  it("kế hoạch ghi rõ chỉ gợi ý, không xem nội dung/không tự xoá/iCloud", () => {
    const summary = summarizeBurstRescue([
      photo({ id: "a" }),
      photo({ id: "b", title: "IMG_1002.HEIC", sha256: sha("b") }),
      photo({ id: "c", title: "IMG_1003.HEIC", sha256: sha("c") }),
    ]);
    const plan = buildBurstRescuePlan(
      summary,
      (bytes) => `${bytes} B`,
      new Date("2026-12-25T00:00:00Z"),
    );
    expect(plan).toContain("không xem nội dung ảnh");
    expect(plan).toContain("không khẳng định các ảnh giống nhau");
    expect(plan).toContain("iCloud Photos");
    expect(plan).toContain("không tự xoá iPhone");
    expect(plan).toContain("ảnh lớn nhất chưa chắc đẹp/nét nhất");
  });
});

describe("Burst Rescue — chống dương tính giả", () => {
  it("không gom khác thiết bị/nguồn, thiếu số tuần tự hoặc dung lượng trôi xa", () => {
    const summary = summarizeBurstRescue([
      photo({ id: "dev-a" }),
      photo({ id: "dev-b", title: "IMG_1002.HEIC", from: "iPhone khác", sha256: sha("b") }),
      photo({ id: "dev-c", title: "IMG_1003.HEIC", sha256: sha("c") }),
      photo({ id: "gap-a", title: "DSC_2001.JPG", sha256: sha("d") }),
      photo({ id: "gap-b", title: "DSC_2003.JPG", sha256: sha("e") }),
      photo({ id: "gap-c", title: "DSC_2004.JPG", sha256: sha("f") }),
      photo({ id: "drift-a", title: "PXL_3001.JPG", size: 10_000_000, sha256: sha("1") }),
      photo({ id: "drift-b", title: "PXL_3002.JPG", size: 8_600_000, sha256: sha("2") }),
      photo({ id: "drift-c", title: "PXL_3003.JPG", size: 7_400_000, sha256: sha("3") }),
    ]);
    expect(summary.groupCount).toBe(0);
  });
});
