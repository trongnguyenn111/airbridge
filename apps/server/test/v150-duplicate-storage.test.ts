import { describe, expect, it } from "vitest";
import { summarizeDuplicateRescue } from "../../web/src/duplicate-rescue.js";
import { summarizeStorageForecast } from "../../web/src/storage-forecast.js";

describe("Duplicate Rescue", () => {
  it("giữ bản verified cũ nhất, chỉ chọn bản sao, hoà giờ thì bỏ qua", () => {
    const summary = summarizeDuplicateRescue([
      { id: "new", kind: "file", title: "b.heic", at: "2026-12-25T02:00:00Z", size: 100, sha256: "x", checksumStatus: "verified" },
      { id: "old", kind: "file", title: "a.heic", at: "2026-12-25T01:00:00Z", size: 100, sha256: "x", checksumStatus: "verified" },
      { id: "unv", kind: "file", title: "c.heic", at: "2026-12-25T03:00:00Z", size: 100, sha256: "x", checksumStatus: "unverified" },
      { id: "t1", kind: "file", title: "d.heic", at: "2026-12-25T01:00:00Z", size: 50, sha256: "y", checksumStatus: "verified" },
      { id: "t2", kind: "file", title: "e.heic", at: "2026-12-25T01:00:00Z", size: 50, sha256: "y", checksumStatus: "verified" },
    ]);
    expect(summary.originalIds).toEqual(["old"]);
    expect(summary.copyIds).toEqual(["new"]);
    expect(summary.copyBytes).toBe(100);
    expect(summary.skippedAmbiguousGroups).toBe(1);
  });
});

describe("Storage Forecast", () => {
  it("dữ liệu ít thì chưa đủ, đủ ngày thì cho khoảng ngày", () => {
    const sparse = summarizeStorageForecast([
      { kind: "file", at: "2026-12-25T01:00:00Z", size: 100, checksumStatus: "verified" },
    ]);
    expect(sparse.sufficient).toBe(false);
    expect(sparse.goals[0]?.minDays).toBeNull();

    const summary = summarizeStorageForecast([
      { kind: "file", at: "2026-12-20T01:00:00Z", size: 512 * 1024 * 1024, checksumStatus: "verified" },
      { kind: "file", at: "2026-12-25T01:00:00Z", size: 512 * 1024 * 1024, checksumStatus: "verified" },
      { kind: "file", at: "2026-12-25T02:00:00Z", size: 999, checksumStatus: "unverified" },
    ]);
    expect(summary.sufficient).toBe(true);
    expect(summary.goals[0]?.reached).toBe(true);
    expect(summary.goals[1]?.minDays).toBeLessThan(summary.goals[1]?.maxDays ?? 0);
  });
});
