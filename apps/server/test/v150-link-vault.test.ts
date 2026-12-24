import { describe, expect, it } from "vitest";
import {
  buildNoteChecklistMarkdown,
  summarizeLinkVault,
  summarizeNoteChecklist,
  summarizePhotoDiet,
} from "../../web/src/link-vault.js";

describe("Link Vault / Checklist / Photo Diet", () => {
  it("khử trùng link an toàn, bỏ query/token, cảnh báo nhạy cảm", () => {
    const summary = summarizeLinkVault([
      { id: "1", kind: "link", title: "https://Example.com/post?token=demo#x" },
      { id: "2", kind: "link", title: "https://example.com/post?token=other" },
      { id: "3", kind: "link", title: "javascript:alert(1)" },
    ]);
    expect(summary.entries).toHaveLength(1);
    expect(summary.entries[0]?.safeUrl).toBe("https://example.com/post");
    expect(summary.entries[0]?.sensitive).toBe(true);
    expect(summary.duplicateCount).toBe(1);
  });

  it("checklist chỉ lấy TODO/checkbox và ẩn SĐT", () => {
    const summary = summarizeNoteChecklist([
      { id: "1", kind: "text", title: "ghi chú", text: "- [ ] Gọi 0900 000 000\n- [x] Xong bài\nTODO: Ôn Toán\nDòng thường" },
    ]);
    expect(summary.tasks).toHaveLength(2);
    expect(summary.tasks[0]).not.toContain("0900 000 000");
    expect(summary.doneCount).toBe(1);
    expect(buildNoteChecklistMarkdown(summary)).toContain("- [ ] Ôn Toán");
  });

  it("photo diet chỉ verified có dung lượng, sắp xếp giảm dần", () => {
    const summary = summarizePhotoDiet([
      { id: "1", kind: "file", title: "a.mov", size: 100, checksumStatus: "verified" },
      { id: "2", kind: "file", title: "b.mov", size: 300, checksumStatus: "verified" },
      { id: "3", kind: "file", title: "c.mov", size: 999, checksumStatus: "unverified" },
    ]);
    expect(summary.largest.map((item) => item.id)).toEqual(["2", "1"]);
    expect(summary.totalBytes).toBe(400);
  });
});
