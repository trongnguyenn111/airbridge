import { describe, expect, it } from "vitest";
import {
  buildSchoolReceiptCsv,
  buildSchoolSessionLabel,
  parseSchoolSessionLabel,
  sanitizeSchoolText,
  schoolTeacherGuide,
} from "../../web/src/school-session.js";
import { sanitizeGuestSenderName } from "../src/guest.js";

describe("AirBridge VN classroom preset (Cosmo)", () => {
  it("builds and parses structured classroom session labels", () => {
    const label = buildSchoolSessionLabel("assignment", "Toán — bài về nhà");
    expect(label).toBe("Lớp học · Thu bài · Toán — bài về nhà");
    expect(parseSchoolSessionLabel(label)).toEqual({
      purpose: "assignment",
      className: "Toán — bài về nhà",
    });
    expect(parseSchoolSessionLabel("Khách gửi file")).toBeNull();
  });

  it("sanitizes school and sender text without inventing identity", () => {
    expect(sanitizeSchoolText("  Lớp\n<script>  ")).toBe("Lớp script");
    expect(sanitizeGuestSenderName(encodeURIComponent("Nhóm 3"))).toBe("Nhóm 3");
    expect(sanitizeGuestSenderName("  ")).toBeUndefined();
    expect(sanitizeGuestSenderName("<b>An</b>")).toBe("bAn/b");
  });

  it("exports teacher receipts without PC paths and blocks CSV formulas", () => {
    const csv = buildSchoolReceiptCsv([
      {
        title: "Riêng/bai-tap.pdf",
        at: "2026-12-25T16:00:00.000Z",
        from: "=cmd",
        sessionLabel: "Lớp học · Thu bài · Toán",
        size: 123,
        checksumStatus: "verified",
      },
    ]);
    expect(csv).toContain('"bai-tap.pdf"');
    expect(csv).not.toContain("Riêng/");
    expect(csv).toContain("\"'=cmd\"");
  });

  it("teacher guide is honest about Wi-Fi, approval, and guest privacy", () => {
    const guide = schoolTeacherGuide("class-photos", "Ảnh kỷ yếu");
    expect(guide).toContain("Không cần cài app");
    expect(guide).toContain("không xem được file của bạn khác");
    expect(guide).toContain("cùng Wi-Fi");
  });
});
