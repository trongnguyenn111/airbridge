import { describe, expect, it } from "vitest";
import {
  buildGuestRecapManifest,
  buildRenamePlan,
  buildTransferDiaryCsv,
  sanitizeRenameBase,
  summarizeGuestRecap,
  summarizeTransferDiary,
} from "../../web/src/guest-recap.js";

describe("Guest Recap / Diary / Rename Plan", () => {
  it("guest recap chỉ source guest/event, manifest không đường dẫn", () => {
    const summary = summarizeGuestRecap([
      { id: "1", kind: "file", title: "a.jpg", at: "2026-12-25T01:00:00Z", source: "guest", category: "images", size: 100, relativePath: "Riêng/a.jpg" },
      { id: "2", kind: "file", title: "b.mov", at: "2026-12-25T02:00:00Z", source: "event", category: "videos", size: 200 },
      { id: "3", kind: "file", title: "c.jpg", at: "2026-12-25T03:00:00Z", source: "upload", category: "images", size: 300 },
    ]);
    expect(summary.total).toBe(2);
    expect(summary.photos).toBe(1);
    expect(buildGuestRecapManifest(summary, (n) => `${n} B`)).not.toContain("Riêng/");
  });

  it("diary gom ngày/nguồn/loại và CSV chống formula injection", () => {
    const rows = summarizeTransferDiary([
      { id: "1", kind: "file", title: "a.jpg", at: "2026-12-25T01:00:00Z", source: "=cmd", category: "images", size: 100, checksumStatus: "verified" },
      { id: "2", kind: "file", title: "b.jpg", at: "2026-12-25T02:00:00Z", source: "guest", category: "images", size: 50, checksumStatus: "unverified" },
    ]);
    expect(rows).toHaveLength(2);
    expect(buildTransferDiaryCsv(rows)).toContain('"other"');
    expect(buildTransferDiaryCsv(rows)).not.toContain("=cmd");
  });

  it("rename plan sanitize reserved/path và không đổi tên thật", () => {
    expect(sanitizeRenameBase("CON")).toBe("CON-file");
    expect(sanitizeRenameBase("../Bài tập Toán")).not.toContain("/");
    const rows = buildRenamePlan(
      [{ id: "1", kind: "file", title: "IMG_1001.HEIC", at: "2026-12-25T01:00:00Z", relativePath: "Ảnh/IMG_1001.HEIC" }],
      () => "Buổi chụp cuối tuần",
    );
    expect(rows[0]?.newName).toContain("2026-12-25-");
    expect(rows[0]?.newName.endsWith(".heic")).toBe(true);
    expect(rows[0]?.status).toBe("ok");
  });
});
