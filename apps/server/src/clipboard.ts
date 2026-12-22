// Lịch sử clipboard: tối đa 50 mục, chống lặp (dedup) và chống echo
// (nội dung vừa ghi ra clipboard hệ thống không bị poll đọc ngược thành mục mới).
import crypto from "node:crypto";
import type { ClipboardItem, ClipboardSource } from "@airbridge/shared";

export const MAX_CLIPBOARD_ITEMS = 50;
export const MAX_CLIPBOARD_CHARS = 100_000;

export interface PushResult {
  item: ClipboardItem;
  /** true nếu nội dung trùng mục mới nhất nên không thêm/broadcast lại. */
  deduped: boolean;
}

function normalizeForSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase();
}

export class ClipboardHistory {
  private items: ClipboardItem[] = [];
  private lastWrittenHash: string | null = null;

  constructor(initial: unknown = []) {
    // Dữ liệu trên đĩa có thể hỏng/sửa tay: chỉ nhận mục đúng hình dạng.
    this.items = (Array.isArray(initial) ? initial : [])
      .filter(
        (i): i is ClipboardItem =>
          typeof i === "object" &&
          i !== null &&
          typeof (i as ClipboardItem).text === "string" &&
          (i as ClipboardItem).text.length > 0,
      )
      .map((i) => ({
        text: i.text.slice(0, MAX_CLIPBOARD_CHARS),
        at: typeof i.at === "string" ? i.at : new Date(0).toISOString(),
        from: typeof i.from === "string" ? i.from : "Máy tính",
        ...(i.source ? { source: i.source } : {}),
      }))
      .slice(0, MAX_CLIPBOARD_ITEMS);
  }

  list(): ClipboardItem[] {
    return [...this.items];
  }

  /** Tìm kiếm trong lịch sử theo nội dung hoặc tên thiết bị gửi (không phân biệt hoa/thường/dấu). */
  search(query: string): ClipboardItem[] {
    const trimmed = query.trim();
    if (!trimmed) return this.list();
    const rawNeedle = trimmed.toLowerCase();
    const foldedNeedle = normalizeForSearch(trimmed);
    return this.items.filter((item) => {
      const textLower = item.text.toLowerCase();
      const fromLower = item.from.toLowerCase();
      if (textLower.includes(rawNeedle) || fromLower.includes(rawNeedle)) return true;
      return (
        normalizeForSearch(item.text).includes(foldedNeedle) ||
        normalizeForSearch(item.from).includes(foldedNeedle)
      );
    });
  }

  latest(): ClipboardItem | null {
    return this.items[0] ?? null;
  }

  private static hash(text: string): string {
    return crypto.createHash("sha256").update(text).digest("hex");
  }

  /** Ghi nhớ nội dung vừa ghi ra clipboard hệ thống để poll không echo lại. */
  markWrittenToSystem(text: string): void {
    this.lastWrittenHash = ClipboardHistory.hash(text);
  }

  push(text: string, from: string, source: ClipboardSource): PushResult {
    const clipped = text.slice(0, MAX_CLIPBOARD_CHARS);
    const latest = this.items[0];
    if (latest && latest.text === clipped) {
      return { item: latest, deduped: true };
    }
    const item: ClipboardItem = { text: clipped, at: new Date().toISOString(), from, source };
    this.items.unshift(item);
    this.items.splice(MAX_CLIPBOARD_ITEMS);
    return { item, deduped: false };
  }

  /**
   * Nhận nội dung đọc từ clipboard hệ thống (poll/pull).
   * Trả null nếu rỗng, trùng mục mới nhất, hoặc là echo của lần ghi gần nhất.
   */
  ingestSystem(text: string): PushResult | null {
    if (!text) return null;
    const clipped = text.slice(0, MAX_CLIPBOARD_CHARS);
    if (this.lastWrittenHash === ClipboardHistory.hash(clipped) && this.items[0]?.text === clipped) {
      return null;
    }
    const result = this.push(clipped, "Máy tính", "system");
    return result.deduped ? null : result;
  }
}
