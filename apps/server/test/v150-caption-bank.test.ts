import { describe, expect, it } from "vitest";
import { summarizeCaptionBank } from "../../web/src/caption-bank.js";

describe("Caption Bank", () => {
  it("khử trùng chuẩn hoá nhẹ, trích hashtag/mention, bản an toàn ẩn SĐT", () => {
    const summary = summarizeCaptionBank([
      "Dump cuối tuần #AirBridge #airbridge @ban_than liên hệ 0900 000 000",
      "Dump cuối tuần  #AirBridge #airbridge @ban_than liên hệ 0900 000 000",
      "Email a@example.com không phải mention, link https://example.com/#tag",
    ]);
    expect(summary.totalCaptions).toBe(3);
    expect(summary.duplicateCount).toBe(1);
    expect(summary.entries).toHaveLength(2);
    expect(summary.entries[0]?.hashtags).toEqual(["#AirBridge"]);
    expect(summary.entries[0]?.mentions).toEqual(["@ban_than"]);
    expect(summary.entries[0]?.safeCaption).not.toContain("0900 000 000");
    expect(summary.entries[1]?.mentions).toEqual([]);
    expect(summary.entries[1]?.hashtags).toEqual([]);
  });
});
