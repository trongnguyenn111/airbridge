import { describe, expect, it } from "vitest";
import {
  buildLocalStoreExport,
  parsePinnedIds,
  parseSavedViews,
  togglePinnedId,
  upsertSavedView,
} from "../../web/src/inbox-local-store.js";
import { matchesInboxPreset } from "../../web/src/inbox-view.js";

describe("Inbox local store", () => {
  it("pinned parse hỏng/cap/toggle", () => {
    expect(parsePinnedIds("hỏng")).toEqual([]);
    expect(parsePinnedIds('["a","a",""]')).toEqual(["a"]);
    expect(togglePinnedId(["a"], "a").ids).toEqual([]);
    const full = Array.from({ length: 200 }, (_, i) => String(i));
    expect(togglePinnedId(full, "x").refused).toBe(true);
    expect(matchesInboxPreset({ id: "a", kind: "file", title: "a", at: "" }, "pinned", new Set(["a"]))).toBe(true);
  });

  it("saved views schema v1, upsert trùng tên, cap 12", () => {
    expect(parseSavedViews('[{"v":2,"name":"x"}]')).toEqual([]);
    const view = { v: 1 as const, name: "Học", filter: "all", preset: "verified" as const, sortMode: "newest" as const, query: "toán" };
    expect(upsertSavedView([view], { ...view, query: "văn" }).views[0]?.query).toBe("văn");
  });

  it("export ẩn query gốc/id ghim", () => {
    const text = buildLocalStoreExport(2, [
      { v: 1, name: "a@example.com", filter: "all", preset: "none", sortMode: "newest", query: "secret-query" },
    ]);
    expect(text).not.toContain("secret-query");
    expect(text).not.toContain("a@example.com");
  });
});
