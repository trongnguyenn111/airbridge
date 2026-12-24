import { describe, expect, it } from "vitest";
import {
  buildReleaseNotesDraft,
  buildScreenshotChecklist,
  summarizeInboxHealth,
} from "../../web/src/inbox-health.js";

describe("Inbox Health pack", () => {
  it("rỗng không điểm, công thức minh bạch", () => {
    const health = summarizeInboxHealth([]);
    expect(health.score).toBeNull();
    expect(health.formula).toContain("score-v1");
  });

  it("score kẹp 0..100 theo thành phần đếm", () => {
    const health = summarizeInboxHealth([
      { id: "1", kind: "file", title: "a", checksumStatus: "verified" },
      { id: "2", kind: "file", title: "b", duplicateOf: "1" },
    ]);
    expect(health.verifiedPercent).toBe(50);
    expect(health.score).toBe(45);
  });

  it("draft/checklist không khẳng định đã phát hành/đã đo", () => {
    const health = summarizeInboxHealth([]);
    expect(buildReleaseNotesDraft(health)).toContain("chưa phát hành");
    expect(buildScreenshotChecklist()).toContain("UNMEASURED");
  });
});
