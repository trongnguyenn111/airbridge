import { describe, expect, it } from "vitest";
import { buildDeadlineIcs, findDeadlines } from "../../web/src/deadline-radar.js";

const now = new Date(2026, 11, 25, 1, 0, 0);

describe("Deadline Radar", () => {
  it("nhận ngày/giờ tường minh, sắp xếp và đánh dấu quá hạn", () => {
    const entries = findDeadlines(
      [
        { id: "a", kind: "text", title: "Nộp bài Toán 26/12/2026 lúc 19:30", at: now.toISOString() },
        { id: "b", kind: "text", title: "Họp nhóm 24/12/2026 08:00", at: now.toISOString() },
        { id: "c", kind: "file", title: "IMG_26122026.HEIC", at: now.toISOString() },
      ],
      now,
    );
    expect(entries.map((entry) => entry.title)).toEqual([
      "Họp nhóm 24/12/2026 08:00",
      "Nộp bài Toán 26/12/2026 lúc 19:30",
    ]);
    expect(entries[0]?.overdue).toBe(true);
    expect(entries[1]?.dueAt.getHours()).toBe(19);
    expect(entries[1]?.dueAt.getMinutes()).toBe(30);
  });

  it("không đoán ngày tương đối và loại ngày không thật/giờ hỏng", () => {
    const entries = findDeadlines(
      [
        { id: "a", kind: "text", title: "Mai nộp bài", at: now.toISOString() },
        { id: "b", kind: "text", title: "Hạn 31/02/2027", at: now.toISOString() },
        { id: "c", kind: "text", title: "Hạn 27/12/2026 25:99", at: now.toISOString() },
      ],
      now,
    );
    expect(entries).toEqual([]);
  });

  it("xuất ICS escape tiêu đề và ghi rõ kiểm tra lại", () => {
    const entries = findDeadlines(
      [{ id: "a", kind: "text", title: "Nộp bài; Toán, Lý 26/12/2026 19:30", at: now.toISOString() }],
      now,
    );
    const ics = buildDeadlineIcs(entries, now);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("DTSTART:20261226T193000");
    expect(ics).toContain("SUMMARY:Nộp bài\\; Toán\\, Lý 26/12/2026 19:30");
    expect(ics).toContain("Kiểm tra lại ngày/giờ");
    expect(ics.endsWith("\r\n")).toBe(true);
  });
});
