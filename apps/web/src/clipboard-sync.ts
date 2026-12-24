// Đồng bộ clipboard tự động (Round F): mặc định TẮT, người dùng tự bật trên
// từng thiết bị. Chống vòng lặp bằng băm nội dung: chữ vừa nhận từ máy kia
// hoặc vừa gửi đi sẽ không bị gửi ngược lại. Trần 20.000 ký tự mỗi lần.

export const CLIPBOARD_AUTO_SYNC_KEY = 'airbridge.clipboardAutoSync';
export const CLIPBOARD_AUTO_SYNC_MAX_CHARS = 20_000;
export const CLIPBOARD_AUTO_SYNC_ORIGIN = 'auto-sync';

/** Băm nhanh ổn định (cyrb53) — chỉ để nhận diện trùng, không phải bảo mật. */
export function clipboardTextHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16)}-${(h1 >>> 0).toString(16)}-${text.length}`;
}

export class ClipboardSyncGuard {
  private lastHash: string | null = null;

  /** Chữ này có nên gửi đi không (khác lần trước, không rỗng, trong trần)? */
  shouldSend(text: string): boolean {
    if (!text || text.length > CLIPBOARD_AUTO_SYNC_MAX_CHARS) return false;
    return clipboardTextHash(text) !== this.lastHash;
  }

  markSent(text: string): void {
    this.lastHash = clipboardTextHash(text);
  }

  /** Ghi nhớ chữ vừa nhận/ghi vào clipboard máy này để poll không gửi ngược. */
  markReceived(text: string): void {
    if (text) this.lastHash = clipboardTextHash(text);
  }

  /** Chữ đến từ máy kia có mới không (để ghi vào clipboard máy này)? */
  shouldApplyRemote(text: string): boolean {
    if (!text || text.length > CLIPBOARD_AUTO_SYNC_MAX_CHARS) return false;
    return clipboardTextHash(text) !== this.lastHash;
  }
}

export function loadClipboardAutoSync(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(CLIPBOARD_AUTO_SYNC_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveClipboardAutoSync(
  enabled: boolean,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  try {
    storage?.setItem(CLIPBOARD_AUTO_SYNC_KEY, enabled ? '1' : '0');
  } catch {
    /* trình duyệt chặn storage */
  }
}
