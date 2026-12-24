import { describe, expect, it } from "vitest";
import {
  buildBackupBuddyChecklist,
  summarizeFileTypeDiet,
  summarizeMemoryLane,
  summarizeTransferWindow,
} from "../../web/src/memory-lane.js";

describe("Memory Lane pack", () => {
  it("memory lane đếm đúng ngày tuần trước/tháng trước, verified only", () => {
    const now = new Date(2026, 11, 25, 12);
    const lane = summarizeMemoryLane([
      { id: "1", kind: "file", title: "a.jpg", at: new Date(2026, 11, 18, 9).toISOString(), size: 100, checksumStatus: "verified" },
      { id: "2", kind: "file", title: "b.jpg", at: new Date(2026, 10, 25, 9).toISOString(), size: 200, checksumStatus: "verified" },
      { id: "3", kind: "file", title: "c.jpg", at: new Date(2026, 11, 18, 9).toISOString(), size: 300 },
    ], now);
    expect(lane).toEqual({ lastWeekCount: 1, lastWeekBytes: 100, lastMonthCount: 1, lastMonthBytes: 200 });
  });

  it("file type diet gom đuôi, other bucket giữ tổng", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      id: String(i), kind: "file", title: `f${i}.EXT${i}`, at: "2026-12-25T01:00:00Z", size: 100 - i, checksumStatus: "verified",
    }));
    const rows = summarizeFileTypeDiet(items);
    expect(rows).toHaveLength(9);
    expect(rows.reduce((sum, row) => sum + row.bytes, 0)).toBe(955);
    expect(rows.at(-1)?.extension).toBe("khác");
  });

  it("transfer window ít mẫu thì không gợi ý; backup buddy có disclaimer", () => {
    expect(summarizeTransferWindow([]).quietHours).toEqual([]);
    const text = buildBackupBuddyChecklist([], (n) => `${n} B`);
    expect(text).toContain("không bảo đảm khôi phục");
    expect(text).toContain("không tự tải lên cloud");
  });
});
