import { describe, expect, it } from "vitest";
import { buildLocalRecapText, summarizeLocalRecap } from "../../web/src/local-recap.js";

describe("Local Recap", () => {
  it("chỉ tổng kết số đếm, không chứa tên file/caption/đường dẫn", () => {
    const recap = summarizeLocalRecap(
      {
        media: [
          {
            id: "a", kind: "file", title: "bi-mat.HEIC", at: "2026-12-25T01:00:00Z",
            from: "iPhone", source: "upload", category: "images",
            relativePath: "Riêng/bi-mat.HEIC", size: 100,
          },
          {
            id: "b", kind: "file", title: "clip.mov", at: "2026-12-25T01:01:00Z",
            from: "iPhone", source: "upload", category: "videos",
            relativePath: "Riêng/clip.mov", size: 200,
          },
        ],
        captions: ["Caption riêng"],
        links: [],
        totalBytes: 300,
        excludedCount: 0,
        omittedCaptions: 0,
        omittedLinks: 0,
      },
      [],
      { groups: [], groupCount: 2, reviewCount: 5, reviewBytes: 500 },
      { emails: 1, phones: 0, otps: 0, longNumbers: 0, sensitiveLinks: 0, total: 1 },
    );
    expect(recap).toEqual({
      sessions: 0,
      photos: 1,
      videos: 1,
      mediaBytes: 300,
      captions: 1,
      burstGroups: 2,
      burstReviewCandidates: 5,
      privacySignals: 1,
    });
    const text = buildLocalRecapText(recap, (n) => `${n} B`, new Date("2026-12-25T00:00:00Z"));
    expect(text).not.toContain("bi-mat");
    expect(text).not.toContain("Caption riêng");
    expect(text).not.toContain("Riêng/");
    expect(text).toContain("không phải dung lượng iPhone đã trống");
    expect(text).toContain("không tự đăng");
  });
});
