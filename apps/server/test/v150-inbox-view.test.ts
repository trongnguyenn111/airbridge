import { describe, expect, it } from "vitest";
import {
  matchesInboxPreset,
  parseInboxPreset,
  parseInboxSortMode,
  sortInboxItems,
} from "../../web/src/inbox-view.js";

const items = [
  { id: "b", kind: "file", title: "IMG_10.jpg", at: "2026-12-25T02:00:00Z", size: 10, checksumStatus: "verified" },
  { id: "a", kind: "file", title: "IMG_2.jpg", at: "2026-12-25T01:00:00Z", size: 200 * 1024 * 1024, source: "guest" },
  { id: "c", kind: "text", title: "Ghi chú", at: "bad-date" },
];

describe("Inbox view sort/preset", () => {
  it("sort không mutate mảng gốc và tie-break ổn định", () => {
    const before = items.map((item) => item.id);
    expect(sortInboxItems(items, "newest").map((item) => item.id)).toEqual(["b", "a", "c"]);
    expect(sortInboxItems(items, "largest")[0]?.id).toBe("a");
    expect(sortInboxItems(items, "name").map((item) => item.id)).toEqual(["c", "a", "b"]);
    expect(items.map((item) => item.id)).toEqual(before);
  });

  it("preset verified/large/guest/needs-review đúng ngưỡng", () => {
    expect(matchesInboxPreset(items[0]!, "verified")).toBe(true);
    expect(matchesInboxPreset(items[1]!, "large")).toBe(true);
    expect(matchesInboxPreset(items[1]!, "guest")).toBe(true);
    expect(matchesInboxPreset(items[1]!, "needs-review")).toBe(true);
    expect(parseInboxSortMode("hỏng")).toBe("newest");
    expect(parseInboxPreset("hỏng")).toBe("none");
  });
});
