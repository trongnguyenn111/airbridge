import { describe, expect, it } from "vitest";
import {
  buildSchoolReceiptCsv,
  buildSchoolSessionLabel,
  extractSchoolSessionLabel,
  parseSchoolSessionLabel,
  sanitizeSchoolText,
  schoolPurposeLabel,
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

  it("builds English/Chinese labels and still parses legacy Vietnamese labels", () => {
    expect(buildSchoolSessionLabel("assignment", "Math homework", "en")).toBe(
      "Classroom · Assignments · Math homework",
    );
    expect(parseSchoolSessionLabel("Classroom · Assignments · Math homework")).toEqual({
      purpose: "assignment",
      className: "Math homework",
    });
    expect(buildSchoolSessionLabel("class-photos", "", "en")).toBe(
      "Classroom · Class photos · Class session",
    );
    expect(parseSchoolSessionLabel(buildSchoolSessionLabel("group-documents", "小组", "zh-CN"))).toEqual({
      purpose: "group-documents",
      className: "小组",
    });
    // Nhãn cũ tiếng Việt (trước khi có i18n) vẫn parse/extract được.
    expect(parseSchoolSessionLabel("Lớp học · Thu bài · Toán")).toEqual({
      purpose: "assignment",
      className: "Toán",
    });
    expect(extractSchoolSessionLabel("Nhóm 3 · Lớp học · Ảnh lớp · Kỷ yếu")).toBe(
      "Lớp học · Ảnh lớp · Kỷ yếu",
    );
    expect(extractSchoolSessionLabel("Group 3 · Classroom · Assignments · Math")).toBe(
      "Classroom · Assignments · Math",
    );
    expect(extractSchoolSessionLabel("Khách gửi file")).toBeNull();
    expect(schoolPurposeLabel("assignment", "en")).toBe("Collect assignments");
    expect(schoolPurposeLabel("assignment")).toBe("Thu bài tập");
  });

  it("teacher guide follows locale (English for Cosmo video)", () => {
    const guide = schoolTeacherGuide("assignment", "Math homework", "en");
    expect(guide).toContain("AirBridge VN — Classroom · Assignments · Math homework");
    expect(guide).toContain("No app to install");
    expect(guide).toContain("same Wi-Fi");
    expect(guide).not.toContain("Giáo viên");
  });

  it("teacher guide is honest about Wi-Fi, approval, and guest privacy", () => {
    const guide = schoolTeacherGuide("class-photos", "Ảnh kỷ yếu");
    expect(guide).toContain("Không cần cài app");
    expect(guide).toContain("không xem được file của bạn khác");
    expect(guide).toContain("cùng Wi-Fi");
  });
});
