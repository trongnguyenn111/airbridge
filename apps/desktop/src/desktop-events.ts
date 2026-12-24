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

export const DROP_WINDOW_BG_COLOR = "#0b1020";

/** Thoát ký tự HTML để hiển thị an toàn đường dẫn/thông báo lỗi trong trang data: URL. */
export function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function toHtmlDataUrl(html: string): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** Trang chờ hiển thị ngay khi mở cửa sổ kéo-thả, tránh màn hình đen trong lúc server khởi động. */
export function buildDropLoadingDataUrl(): string {
  const html = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<title>Đang khởi động AirBridge…</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: radial-gradient(circle at top, #131c36 0%, ${DROP_WINDOW_BG_COLOR} 55%, #000 100%);
    color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    padding: 24px;
  }
  .card {
    width: 100%; max-width: 360px; text-align: center; padding: 28px 24px; border-radius: 20px;
    background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.14);
  }
  .spinner {
    width: 36px; height: 36px; margin: 0 auto 16px; border-radius: 50%;
    border: 3px solid rgba(56, 189, 248, 0.25); border-top-color: #38bdf8;
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
  p { margin: 0; font-size: 13px; line-height: 1.5; color: #94a3b8; }
</style>
</head>
<body>
  <div class="card">
    <div class="spinner" aria-hidden="true"></div>
    <h1>Đang khởi động AirBridge…</h1>
    <p>Đang chờ máy chủ cục bộ sẵn sàng. Cửa sổ sẽ tự tải giao diện trong giây lát.</p>
  </div>
</body>
</html>`;
  return toHtmlDataUrl(html);
}

export interface DropErrorPageOptions {
  logPath: string;
  exitCode?: number | null | undefined;
  signal?: string | null | undefined;
  errorDetail?: string | null | undefined;
}

/** Trang lỗi hiển thị khi máy chủ AirBridge không khởi động được hoặc không tải được giao diện. */
export function buildDropErrorDataUrl(opts: DropErrorPageOptions): string {
  const safeLogPath = escapeHtml(opts.logPath);
  const exitParts: string[] = [];
  if (typeof opts.exitCode === "number") {
    exitParts.push(`Mã thoát máy chủ: ${opts.exitCode}`);
  } else if (opts.signal) {
    exitParts.push(`Tín hiệu dừng: ${opts.signal}`);
  }
  if (opts.errorDetail && opts.errorDetail.trim()) {
    exitParts.push(opts.errorDetail.trim());
  }
  const detailBlock =
    exitParts.length > 0
      ? `<div class="meta">${exitParts.map((line) => `<div>${escapeHtml(line)}</div>`).join("")}</div>`
      : "";
  const html = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<title>AirBridge — Không thể khởi động máy chủ</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: radial-gradient(circle at top, #1f1426 0%, ${DROP_WINDOW_BG_COLOR} 55%, #000 100%);
    color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    padding: 20px;
  }
  .card {
    width: 100%; max-width: 410px; padding: 24px 22px; border-radius: 20px;
    background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(248, 113, 113, 0.35);
  }
  h1 { margin: 0 0 10px; font-size: 17px; font-weight: 600; color: #fca5a5; }
  p { margin: 0 0 12px; font-size: 13px; line-height: 1.55; color: #cbd5e1; }
  .meta {
    margin: 0 0 12px; padding: 10px 12px; border-radius: 12px; font-size: 12px; line-height: 1.5;
    background: rgba(248, 113, 113, 0.12); color: #fecaca; word-break: break-word;
  }
  .label { font-size: 12px; color: #94a3b8; margin-bottom: 6px; }
  code {
    display: block; padding: 10px 12px; border-radius: 12px; font-size: 11.5px; line-height: 1.45;
    background: rgba(0, 0, 0, 0.45); border: 1px solid rgba(255, 255, 255, 0.12);
    color: #e2e8f0; word-break: break-all; user-select: all; margin-bottom: 14px;
  }
  .hint { margin: 0; font-size: 12.5px; line-height: 1.55; color: #94a3b8; }
</style>
</head>
<body>
  <div class="card">
    <h1>Không thể khởi động máy chủ AirBridge</h1>
    <p>Máy chủ cục bộ AirBridge chưa khởi động được hoặc không phản hồi, nên chưa thể mở giao diện kéo-thả.</p>
    ${detailBlock}
    <div class="label">Tệp nhật ký lỗi (server.log):</div>
    <code>${safeLogPath}</code>
    <p class="hint">
      <strong>Cách thử lại:</strong> Đóng cửa sổ này rồi mở lại từ biểu tượng AirBridge trên khay hệ thống
      (hoặc nhấn ${escapeHtml(GLOBAL_SHORTCUT_LABEL)}), đồng thời kiểm tra mục trạng thái trong menu khay hệ thống.
    </p>
  </div>
</body>
</html>`;
  return toHtmlDataUrl(html);
}

/** Chuỗi trạng thái hiển thị trên menu Tray khi tiến trình server thoát. */
export function formatServerExitStatus(opts: {
  code: number | null;
  signal: string | null;
  exitedEarly: boolean;
  logPath: string;
}): string {
  const reason = opts.code !== null ? String(opts.code) : (opts.signal ?? "?");
  const prefix = opts.exitedEarly ? "Trạng thái: server dừng sớm" : "Trạng thái: server đã dừng";
  return `${prefix} (mã ${reason}) · log: ${opts.logPath}`;
}
