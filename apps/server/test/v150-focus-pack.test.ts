import { describe, expect, it } from "vitest";
import {
  buildGuestSenderText,
  buildPrintPackHtml,
  summarizeGuestSenders,
  summarizeWeeklyGoal,
} from "../../web/src/focus-pack.js";

describe("Focus Pack", () => {
  it("print pack không chứa tiêu đề gốc/đường dẫn/script", () => {
    const html = buildPrintPackHtml([
      { id: "1", kind: "file", title: "<script>secret</script> C:\\Users\\x", at: "2026-12-25T01:00:00Z", checksumStatus: "verified" },
    ]);
    expect(html).toContain("Content-Security-Policy");
    expect(html).not.toContain("<script>secret");
    expect(html).not.toContain("C:\\Users");
  });

  it("weekly goal tính verified trong tuần local, khử trùng id", () => {
    const now = new Date(2026, 11, 25, 12); // Friday local
    const goal = summarizeWeeklyGoal([
      { id: "1", kind: "file", title: "a", at: new Date(2026, 11, 21, 1).toISOString(), size: 100, checksumStatus: "verified" },
      { id: "1", kind: "file", title: "a", at: new Date(2026, 11, 21, 1).toISOString(), size: 100, checksumStatus: "verified" },
      { id: "2", kind: "file", title: "b", at: new Date(2026, 11, 14, 1).toISOString(), size: 100, checksumStatus: "verified" },
    ], 1, now);
    expect(goal.verifiedBytes).toBe(100);
  });

  it("guest sender counts không khẳng định điểm danh", () => {
    const rows = summarizeGuestSenders([
      { id: "1", kind: "file", title: "a", at: "2026-12-25T01:00:00Z", from: "a@example.com", source: "guest" },
    ]);
    expect(rows[0]?.label).not.toContain("a@example.com");
    expect(buildGuestSenderText(rows)).toContain("không phải điểm danh");
  });
});
