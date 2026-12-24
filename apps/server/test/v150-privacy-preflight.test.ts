import { describe, expect, it } from "vitest";
import type { CreatorPack } from "../../web/src/creator-pack.js";
import {
  buildSafeShareManifest,
  redactSensitiveText,
  sanitizeShareLink,
  summarizePrivacyPreflight,
} from "../../web/src/privacy-preflight.js";

function pack(): CreatorPack {
  return {
    media: [
      {
        id: "a",
        kind: "file",
        title: "IMG_1001.HEIC",
        at: "2026-12-25T01:00:00.000Z",
        from: "iPhone",
        source: "upload",
        category: "images",
        relativePath: "Riêng tư/IMG_1001.HEIC",
        size: 5_000_000,
        sha256: "a".repeat(64),
        checksumStatus: "verified",
      },
    ],
    captions: [
      "Liên hệ ban@example.com hoặc 0905 023 564. Mã OTP là 123456. Số tài khoản 1234 5678 9012.",
    ],
    links: ["https://example.com/post?id=1&token=secret#private"],
    totalBytes: 5_000_000,
    excludedCount: 0,
    omittedCaptions: 0,
    omittedLinks: 0,
  };
}

describe("Privacy Preflight", () => {
  it("đếm email/SĐT/OTP/dãy số/link nhạy cảm mà không cần hiện giá trị", () => {
    expect(summarizePrivacyPreflight(pack())).toEqual({
      emails: 1,
      phones: 1,
      otps: 1,
      longNumbers: 1,
      sensitiveLinks: 1,
      total: 5,
    });
  });

  it("ẩn dữ liệu nhạy cảm nhưng giữ năm/giá tiền thường", () => {
    const redacted = redactSensitiveText(
      "Năm 2026 giá 500000, gọi 0905 023 564, mail a@example.com",
    );
    expect(redacted).toContain("Năm 2026 giá 500000");
    expect(redacted).toContain("[SĐT đã ẩn]");
    expect(redacted).toContain("[email đã ẩn]");
    expect(redacted).not.toContain("0905");
    expect(redacted).not.toContain("a@example.com");
  });

  it("link chia sẻ bỏ userinfo/query/fragment và scheme lạ bị ẩn", () => {
    expect(sanitizeShareLink("https://user:pass@example.com/a?token=x#y")).toBe(
      "https://example.com/a",
    );
    expect(sanitizeShareLink("javascript:alert(1)")).toBe("[link đã ẩn]");
  });

  it("manifest an toàn không chứa đường dẫn PC hay giá trị nhạy cảm", () => {
    const manifest = buildSafeShareManifest(
      pack(),
      (bytes) => `${bytes} B`,
      new Date("2026-12-25T00:00:00Z"),
    );
    expect(manifest).toContain("IMG_1001.HEIC");
    expect(manifest).not.toContain("Riêng tư/");
    expect(manifest).not.toContain("ban@example.com");
    expect(manifest).not.toContain("0905");
    expect(manifest).not.toContain("123456");
    expect(manifest).not.toContain("token=secret");
    expect(manifest).toContain("không bảo đảm bắt hết");
    expect(manifest).toContain("EXIF/GPS");
  });
});
