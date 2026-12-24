import { describe, expect, it } from "vitest";
import {
  buildExamWeekChecklist,
  summarizeExamWeek,
} from "../../web/src/exam-week.js";
import {
  buildImportGuardReport,
  summarizeImportGuard,
} from "../../web/src/import-guard.js";
import { summarizeStudyPack } from "../../web/src/study-pack.js";

describe("Exam Week", () => {
  it("chỉ hiện quá hạn + 14 ngày tới, gắn môn và không đoán môn", () => {
    const now = new Date("2026-12-25T00:00:00Z");
    const deadlines = [
      { id: "a", title: "Nộp bài Toán 24/12/2026", dueAt: new Date("2026-12-24T00:00:00Z"), overdue: true },
      { id: "b", title: "Thi Tiếng Anh 08/01/2027", dueAt: new Date("2027-01-08T00:00:00Z"), overdue: false },
      { id: "c", title: "Thi Vật lý 09/01/2027", dueAt: new Date("2027-01-09T00:00:01Z"), overdue: false },
      { id: "d", title: "Họp nhóm 26/12/2026", dueAt: new Date("2026-12-26T00:00:00Z"), overdue: false },
    ];
    const study = summarizeStudyPack(
      [{ id: "s", kind: "text", title: "Bài tập Toán" }],
      deadlines,
    );
    const summary = summarizeExamWeek(study, deadlines, now);
    expect(summary.entries.map((entry) => entry.deadline.id)).toEqual(["a", "d", "b"]);
    expect(summary.overdueCount).toBe(1);
    expect(summary.entries[1]?.subject).toBe("Chưa rõ môn");
    expect(buildExamWeekChecklist(summary, now)).toContain("không tự nộp bài");
  });
});

describe("Import Guard", () => {
  it("đếm độc lập, phân biệt unverified/mismatch, báo cáo không lộ đường dẫn", () => {
    const summary = summarizeImportGuard([
      { id: "1", kind: "file", title: "a.heic", category: "images", size: 10, sha256: "x", checksumStatus: "verified", relativePath: "Riêng/a.heic" },
      { id: "2", kind: "file", title: "b.heic", category: "images", size: 10, sha256: "x", checksumStatus: "verified" },
      { id: "3", kind: "file", title: "c.mov", category: "videos", size: 600 * 1024 * 1024, checksumStatus: "mismatch", quarantined: true },
      { id: "4", kind: "file", title: "d.exe", category: "other", size: 10, checksumStatus: "unverified", dangerous: true },
      { id: "5", kind: "text", title: "ghi chú" },
    ]);
    expect(summary.totalFiles).toBe(4);
    expect(summary.duplicateCount).toBe(2);
    expect(summary.mismatchCount).toBe(1);
    expect(summary.unverifiedCount).toBe(1);
    expect(summary.largeVideoCount).toBe(1);
    const report = buildImportGuardReport(summary, (n) => `${n} B`, new Date("2026-12-25T00:00:00Z"));
    expect(report).not.toContain("Riêng/");
    expect(report).toContain("Chưa xác minh không đồng nghĩa file hỏng");
  });
});
