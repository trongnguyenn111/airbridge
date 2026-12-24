import { describe, expect, it } from "vitest";
import {
  buildStudyPackManifest,
  clearStudyClassificationCache,
  studyClassificationCacheSize,
  buildStudyPackSummaryText,
  classifyStudySubjects,
  summarizeStudyPack,
} from "../../web/src/study-pack.js";

describe("Study Pack", () => {
  it("xếp môn bằng cụm mạnh có dấu/không dấu, nhiều môn không đếm đôi", () => {
    const summary = summarizeStudyPack([
      { id: "a", kind: "file", title: "Bài tập Toán chương 3.pdf", category: "documents", size: 100 },
      { id: "b", kind: "text", title: "On tieng anh unit 5" },
      { id: "c", kind: "text", title: "Ôn Toán và Vật lý trước thi" },
      { id: "d", kind: "file", title: "IMG_1001.HEIC", category: "images", size: 200 },
    ]);
    expect(summary.classifiedCount).toBe(3);
    expect(summary.unknownCount).toBe(1);
    expect(summary.multiCount).toBe(1);
    expect(summary.groups.map((group) => group.subject)).toContain("Nhiều môn");
    expect(summary.totalBytes).toBe(100);
  });

  it("không nhầm ngữ cảnh âm tiếng Việt thành môn học", () => {
    const titles = [
      "Đơn xin chuyển văn phòng",
      "Hướng dẫn sử dụng địa chỉ mới",
      "Tin nhắn sinh nhật anh trai",
      "Hoa hướng dương.jpg",
      "Văn bản hành chính.pdf",
    ];
    for (const title of titles) {
      expect(classifyStudySubjects({ id: title, kind: "text", title })).toEqual([]);
    }
  });

  it("cache phân loại có trần và đổi nội dung cùng id không dùng kết quả cũ", () => {
    clearStudyClassificationCache();
    expect(classifyStudySubjects({ id: "same", kind: "text", title: "Bài tập Toán" })).toEqual(["Toán"]);
    expect(classifyStudySubjects({ id: "same", kind: "text", title: "Ôn Tiếng Anh" })).toEqual(["Tiếng Anh"]);
    for (let i = 0; i < 9000; i += 1) {
      classifyStudySubjects({ id: `x-${i}`, kind: "text", title: `Bài tập Toán ${i}` });
    }
    expect(studyClassificationCacheSize()).toBeLessThanOrEqual(8192);
    clearStudyClassificationCache();
  });

  it("gắn deadline đúng môn và manifest không chứa đường dẫn PC", () => {
    const summary = summarizeStudyPack(
      [
        {
          id: "a",
          kind: "file",
          title: "Đề Toán cuối kỳ.pdf",
          category: "documents",
          size: 100,
          relativePath: "Riêng tư/Đề Toán cuối kỳ.pdf",
        },
      ],
      [
        {
          id: "d1",
          title: "Nộp bài Toán 26/12/2026",
          dueAt: new Date("2026-12-26T12:30:00Z"),
          overdue: false,
        },
      ],
    );
    expect(summary.groups[0]?.deadlines).toHaveLength(1);
    const manifest = buildStudyPackManifest(summary, (n) => `${n} B`, new Date("2026-12-25T00:00:00Z"));
    expect(manifest).toContain("Đề Toán cuối kỳ.pdf");
    expect(manifest).not.toContain("Riêng tư/");
    expect(manifest).toContain("không OCR");
    expect(buildStudyPackSummaryText(summary, (n) => `${n} B`)).toContain("Toán: 1 mục");
  });
});
