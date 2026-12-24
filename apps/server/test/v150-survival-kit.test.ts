import { describe, expect, it } from "vitest";
import {
  buildConsentChecklist,
  buildDeviceStoryText,
  buildOfflineSurvivalKit,
  summarizeDeviceStory,
} from "../../web/src/survival-kit.js";

describe("Survival Kit / Consent / Device Story", () => {
  it("survival kit không chứa PIN/token mẫu và có hai đường kết nối", () => {
    const text = buildOfflineSurvivalKit({ items: 3, verifiedBytes: 100 }, (n) => `${n} B`);
    expect(text).toContain("CÙNG WI-FI");
    expect(text).toContain("KHÁC MẠNG");
    expect(text).toContain("không chứa PIN");
    expect(text).not.toMatch(/Bearer\s|token=[A-Za-z0-9]/);
  });

  it("consent checklist không khẳng định AI nhận diện", () => {
    const text = buildConsentChecklist([true, false]);
    expect(text).toContain("không phải AI nhận diện");
    expect(text).toContain("- [x] Mặt người");
  });

  it("device story ẩn email/SĐT trong tên hiển thị", () => {
    const rows = summarizeDeviceStory([
      { kind: "file", title: "a.jpg", at: "2026-12-25T01:00:00Z", from: "a@example.com 0900 000 000", size: 100, checksumStatus: "verified" },
    ]);
    expect(rows[0]?.label).not.toContain("a@example.com");
    expect(buildDeviceStoryText(rows, (n) => `${n} B`)).not.toContain("0900 000 000");
  });
});
