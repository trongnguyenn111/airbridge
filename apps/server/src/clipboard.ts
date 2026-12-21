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

export class ClipboardHistory {
  private items: ClipboardItem[] = [];
  private lastWrittenHash: string | null = null;

  constructor(initial: ClipboardItem[] = []) {
    this.items = initial
      .filter((i) => typeof i?.text === "string" && i.text.length > 0)
      .slice(0, MAX_CLIPBOARD_ITEMS);
  }

  list(): ClipboardItem[] {
    return [...this.items];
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
