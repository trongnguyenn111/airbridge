// Logic thuần cho phím tắt toàn cục + thông báo nhận file của Electron
// (vòng 11). Không import electron ở đây để test được bằng Vitest phía server.

/** Phím tắt toàn cục mở/ẩn cửa sổ kéo-thả gửi nhanh (Windows/Linux: Ctrl+Alt+A, macOS: Cmd+Alt+A). */
export const GLOBAL_SHORTCUT_ACCELERATOR = "CommandOrControl+Alt+A";
export const GLOBAL_SHORTCUT_LABEL = "Ctrl+Alt+A";

export interface ReceiveEvent {
  kind: "upload" | "camera";
  fileName: string;
  from: string;
}

function cleanLabel(raw: unknown, fallback: string, max: number): string {
  if (typeof raw !== "string") return fallback;
  // eslint-disable-next-line no-control-regex -- bỏ ký tự điều khiển khỏi tên file/thiết bị
  const clean = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!clean) return fallback;
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

/**
 * Nhận diện sự kiện WebSocket "đã nhận xong file/ảnh từ điện thoại".
 * Chỉ upload/camera mới báo; inbox/send-to-device/settings... bỏ qua để
 * không báo trùng (mỗi file nhận tạo cả upload lẫn inbox) và không báo
 * file chính PC gửi đi.
 */
export function parseReceiveEvent(raw: unknown): ReceiveEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const msg = raw as { type?: unknown; file?: unknown; from?: unknown };
  if (msg.type !== "upload" && msg.type !== "camera") return null;
  const file = (msg.file ?? {}) as { name?: unknown };
  return {
    kind: msg.type,
    fileName: cleanLabel(file.name, "file", 80),
    from: cleanLabel(msg.from, "iPhone", 32),
  };
}

export interface CoalescedNotification {
  title: string;
  body: string;
  count: number;
}

/**
 * Gom các file nhận dồn dập (vd gửi cả thư mục từ điện thoại) thành 1 thông
 * báo duy nhất sau cửa sổ chờ ngắn, thay vì spam từng file.
 */
export class ReceiveNotificationCoalescer {
  private pending: ReceiveEvent[] = [];

  constructor(private readonly windowMs = 1200) {}

  get delayMs(): number {
    return this.windowMs;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  add(event: ReceiveEvent): void {
    this.pending.push(event);
  }

  /** Lấy thông báo đã gom và xóa hàng chờ; null khi chưa có file nào. */
  flush(): CoalescedNotification | null {
    if (this.pending.length === 0) return null;
    const events = this.pending;
    this.pending = [];
    const first = events[0]!;
    if (events.length === 1) {
      return {
        title: first.kind === "camera" ? "AirBridge — Ảnh mới từ điện thoại" : "AirBridge — Đã nhận file",
        body: `“${first.fileName}” từ ${first.from} đã lưu trên máy tính. Bấm để mở Hộp thư.`,
        count: 1,
      };
    }
    const senders = [...new Set(events.map((e) => e.from))];
    return {
      title: "AirBridge — Đã nhận nhiều file",
      body:
        `Đã nhận ${events.length} file từ ${senders.join(", ")} ` +
        `(gồm “${first.fileName}”). Bấm để mở Hộp thư.`,
      count: events.length,
    };
  }

  clear(): void {
    this.pending = [];
  }
}

export type ShortcutSyncAction = "register" | "unregister" | "none";

/**
 * Quyết định đồng bộ phím tắt toàn cục theo cài đặt: chỉ đăng ký khi người
 * dùng bật và chưa đăng ký; tắt thì hủy đăng ký. Lần đăng ký thất bại (phím
 * bị app khác chiếm) không tự thử lại mỗi vòng poll — chỉ thử lại khi người
 * dùng tắt/bật lại hoặc khởi động lại app, tránh giành phím bất ngờ.
 */
export function shortcutSyncAction(input: {
  enabled: boolean;
  registered: boolean;
  /** Đã thử đăng ký và thất bại trong phiên này, chưa có lần tắt/bật lại nào. */
  failedThisSession: boolean;
}): ShortcutSyncAction {
  if (!input.enabled) return input.registered ? "unregister" : "none";
  if (input.registered || input.failedThisSession) return "none";
  return "register";
}
