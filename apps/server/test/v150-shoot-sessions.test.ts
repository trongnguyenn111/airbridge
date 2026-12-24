import { describe, expect, it } from "vitest";
import { buildCreatorPack } from "../../web/src/creator-pack.js";
import { summarizeSafeOffload, type SafeOffloadItem } from "../../web/src/safe-offload.js";
import {
  buildShootSessionPlan,
  buildShootSessions,
  planStorageGoal,
} from "../../web/src/shoot-sessions.js";

const sha = (c: string) => c.repeat(64);
function media(patch: Partial<SafeOffloadItem>): SafeOffloadItem & { text?: string } {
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

describe("Buổi chụp", () => {
  it("gom theo khoảng cách 90 phút, gắn caption gần buổi, khử trùng SHA", () => {
    const items = [
      media({ id: "a" }),
      media({ id: "b", title: "clip.mov", category: "videos", at: "2026-12-25T02:00:00.000Z", size: 50_000_000, sha256: sha("b") }),
      media({ id: "dup", title: "copy.heic", at: "2026-12-25T02:05:00.000Z" }),
      media({ id: "c", title: "IMG_2.HEIC", at: "2026-12-25T05:00:00.000Z", size: 6_000_000, sha256: sha("c") }),
      { id: "cap1", kind: "text", title: "Caption", at: "2026-12-25T02:20:00.000Z", from: "iPhone", source: "inbox", text: "Dump cuối tuần" },
      { id: "cap2", kind: "text", title: "Caption", at: "2026-12-25T03:45:00.000Z", from: "iPhone", source: "inbox", text: "Xa quá không gắn" },
    ];
    const sessions = buildShootSessions(buildCreatorPack(items), items, Date.parse("2026-12-25T12:00:00.000Z"));
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ photos: 1, videos: 1, totalBytes: 55_000_000 });
    expect(sessions[0]?.captions).toEqual(["Dump cuối tuần"]);
    expect(sessions[1]?.captions).toEqual([]);
    expect(sessions[0]?.coverTitle).toBe("IMG_0001.HEIC");
    expect(sessions[0]?.displayName).toBe("Dump cuối tuần");
  });

  it("thời gian hỏng tách buổi riêng, kế hoạch ghi rõ không phải EXIF/iCloud", () => {
    const items = [
      media({ id: "ok" }),
      media({ id: "bad-time", title: "unknown.jpg", at: "không-phải-ngày", sha256: sha("d") }),
    ];
    const sessions = buildShootSessions(
      buildCreatorPack(items),
      items,
      Date.parse("2026-12-25T12:00:00.000Z"),
    );
    expect(sessions).toHaveLength(2);
    expect(sessions[1]?.startAt).toBeNull();
    const plan = buildShootSessionPlan(sessions, (n) => `${n} B`, new Date("2026-12-25T00:00:00Z"));
    expect(plan).toContain("không phải EXIF");
    expect(plan).toContain("iCloud Photos");
    expect(plan).toContain("không hứa iPhone trống đúng số này");
  });

  it("mục tiêu dung lượng chọn ít buổi nặng nhất trước", () => {
    const items = [
      media({ id: "small", size: 1_000_000_000 }),
      media({ id: "big", title: "big.mov", category: "videos", at: "2026-12-25T05:00:00.000Z", size: 4_000_000_000, sha256: sha("b") }),
      media({ id: "mid", title: "mid.mov", category: "videos", at: "2026-12-25T09:00:00.000Z", size: 2_000_000_000, sha256: sha("c") }),
    ];
    const sessions = buildShootSessions(buildCreatorPack(items), items, Date.parse("2026-12-25T12:00:00.000Z"));
    const goal = planStorageGoal(sessions, 5_000_000_000);
    expect(goal.reached).toBe(true);
    expect(goal.selected.map((s) => s.media[0]?.id)).toEqual(["big", "mid"]);
    expect(goal.totalBytes).toBe(6_000_000_000);
    const plan = buildShootSessionPlan(
      sessions,
      (n) => `${n} B`,
      new Date("2026-12-25T00:00:00Z"),
      5_000_000_000,
    );
    expect(plan).toContain("Mục tiêu 5000000000 B: đạt");
    expect(plan).toContain("✓ chọn cho mục tiêu 5000000000 B");
  });

  it("Creator Pack tái dùng Safe Offload cho kết quả y hệt đường tự tính", () => {
    const items = [
      media({ id: "a" }),
      media({ id: "dup", title: "copy.heic", at: "2026-12-25T02:00:00.000Z" }),
      { id: "cap", kind: "text", title: "Caption", at: "2026-12-25T01:30:00.000Z", from: "iPhone", source: "inbox", text: "Caption" },
    ];
    expect(buildCreatorPack(items, summarizeSafeOffload(items))).toEqual(buildCreatorPack(items));
  });
});
