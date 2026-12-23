// Bảo mật và kiểm chứng điều khiển PC từ xa:
// - Allowlist hành động + phím đặc biệt chặt chẽ (tuyệt đối không nhận lệnh shell tùy ý)
// - Kiểm tra giới hạn delta chuột, cuộn và độ dài văn bản
// - Rate limit hai ngăn riêng theo từng thiết bị (mượt touchpad, chống flood)
// - Audit log tối thiểu (thời gian, thiết bị, loại action; KHÔNG log nội dung chữ gõ)
import type {
  RemoteAction,
  RemoteAuditEntry,
  RemoteCommand,
  RemotePowerAction,
  RemoteSimpleAction,
  RemoteSpecialKey,
} from "@airbridge/shared";
import {
  REMOTE_ACTIONS,
  REMOTE_MAX_DELTA,
  REMOTE_MAX_SCROLL,
  REMOTE_MAX_TEXT_LENGTH,
  REMOTE_POWER_ACTIONS,
  REMOTE_SIMPLE_ACTIONS,
  REMOTE_SPECIAL_KEYS,
} from "@airbridge/shared";

const SIMPLE_SET: ReadonlySet<string> = new Set(REMOTE_SIMPLE_ACTIONS);
const ACTION_SET: ReadonlySet<string> = new Set(REMOTE_ACTIONS);
const SPECIAL_KEY_SET: ReadonlySet<string> = new Set(REMOTE_SPECIAL_KEYS);
const POWER_SET: ReadonlySet<string> = new Set(REMOTE_POWER_ACTIONS);

export function isRemotePowerAction(action: RemoteAction): action is RemotePowerAction {
  return POWER_SET.has(action);
}

export function isDestructivePowerAction(action: RemoteAction): boolean {
  return action === "power-shutdown" || action === "power-restart";
}

// Chặn ký tự điều khiển nguy hiểm (NUL, ESC, BELL...) nhưng cho phép xuống dòng và Tab.
// eslint-disable-next-line no-control-regex -- lọc ký tự điều khiển khỏi văn bản bàn phím
const DISALLOWED_TEXT_CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export type RemoteParseResult =
  | { ok: true; command: RemoteCommand }
  | { ok: false; error: string };

/** Validate schema lệnh điều khiển từ xa theo allowlist cứng. */
export function parseRemoteCommand(raw: unknown): RemoteParseResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Dữ liệu lệnh điều khiển không hợp lệ" };
  }
  const obj = raw as Record<string, unknown>;
  const action = obj.action;
  if (typeof action !== "string" || !ACTION_SET.has(action)) {
    return { ok: false, error: "Hành động điều khiển không hợp lệ" };
  }

  if (SIMPLE_SET.has(action)) {
    if (POWER_SET.has(action)) {
      // Lệnh nguồn (tắt/khởi động lại/hủy tắt máy) TUYỆT ĐỐI không nhận thêm tham số nào từ client.
      for (const key of Object.keys(obj)) {
        if (key !== "action") {
          return { ok: false, error: "Lệnh nguồn không chấp nhận tham số bổ sung từ thiết bị" };
        }
      }
    }
    return { ok: true, command: { action: action as RemoteSimpleAction } };
  }

  if (action === "mouse-move") {
    const { dx, dy } = obj;
    if (
      typeof dx !== "number" ||
      typeof dy !== "number" ||
      !Number.isFinite(dx) ||
      !Number.isFinite(dy)
    ) {
      return { ok: false, error: "Tọa độ di chuyển chuột (dx, dy) phải là số hợp lệ" };
    }
    if (Math.abs(dx) > REMOTE_MAX_DELTA || Math.abs(dy) > REMOTE_MAX_DELTA) {
      return {
        ok: false,
        error: `Bước di chuyển chuột vượt giới hạn (±${REMOTE_MAX_DELTA})`,
      };
    }
    return {
      ok: true,
      command: { action: "mouse-move", dx: Math.round(dx), dy: Math.round(dy) },
    };
  }

  if (action === "mouse-scroll") {
    const { dy } = obj;
    if (typeof dy !== "number" || !Number.isFinite(dy)) {
      return { ok: false, error: "Giá trị cuộn dọc (dy) phải là số hợp lệ" };
    }
    if (Math.abs(dy) > REMOTE_MAX_SCROLL) {
      return {
        ok: false,
        error: `Giá trị cuộn vượt giới hạn (±${REMOTE_MAX_SCROLL})`,
      };
    }
    return { ok: true, command: { action: "mouse-scroll", dy: Math.round(dy) } };
  }

  if (action === "keyboard-text") {
    const { text } = obj;
    if (typeof text !== "string" || text.length === 0) {
      return { ok: false, error: "Thiếu nội dung chữ cần gõ" };
    }
    if (text.length > REMOTE_MAX_TEXT_LENGTH) {
      return {
        ok: false,
        error: `Đoạn chữ gửi vượt quá giới hạn ${REMOTE_MAX_TEXT_LENGTH} ký tự`,
      };
    }
    if (DISALLOWED_TEXT_CTRL_RE.test(text)) {
      return { ok: false, error: "Nội dung chữ chứa ký tự điều khiển không hợp lệ" };
    }
    return { ok: true, command: { action: "keyboard-text", text } };
  }

  if (action === "keyboard-key") {
    const { key } = obj;
    if (typeof key !== "string" || !SPECIAL_KEY_SET.has(key)) {
      return { ok: false, error: "Phím đặc biệt không nằm trong danh sách cho phép" };
    }
    return { ok: true, command: { action: "keyboard-key", key: key as RemoteSpecialKey } };
  }

  return { ok: false, error: "Hành động điều khiển không hợp lệ" };
}

export interface RemoteRateLimitConfig {
  /** Giới hạn cho touchpad (mouse-move, mouse-scroll): mượt mà nhưng vẫn chống flood. */
  pointerMax: number;
  pointerWindowMs: number;
  /** Giới hạn cho lệnh rời rạc (click, phím, media, trình chiếu, khóa máy). */
  actionMax: number;
  actionWindowMs: number;
  /** Giới hạn chặt cho lệnh tắt/khởi động lại PC (mặc định 1 lần / 60 giây trên toàn máy). */
  powerMax: number;
  powerWindowMs: number;
  /** Giới hạn riêng cho nút Hủy tắt máy (không bị kẹt ngay sau khi vừa hẹn tắt máy). */
  powerCancelMax: number;
  powerCancelWindowMs: number;
}

export const DEFAULT_REMOTE_RATE_LIMIT: RemoteRateLimitConfig = {
  pointerMax: 60,
  pointerWindowMs: 1_000,
  actionMax: 20,
  actionWindowMs: 2_000,
  powerMax: 1,
  powerWindowMs: 60_000,
  powerCancelMax: 5,
  powerCancelWindowMs: 60_000,
};

export type RateLimitDecision =
  | {
      allowed: true;
      bucket: "ptr" | "act" | "pwr" | "pwr-cancel";
      key: string;
      timestamp: number;
    }
  | { allowed: false; retryAfterMs: number; bucket: "ptr" | "act" | "pwr" | "pwr-cancel" };

export class RemoteRateLimiter {
  private readonly cfg: RemoteRateLimitConfig;
  private readonly buckets = new Map<string, number[]>();

  constructor(config: Partial<RemoteRateLimitConfig> = {}) {
    this.cfg = { ...DEFAULT_REMOTE_RATE_LIMIT, ...config };
  }

  check(deviceId: string, action: RemoteAction, now = Date.now()): RateLimitDecision {
    let bucket: "ptr" | "act" | "pwr" | "pwr-cancel";
    let max: number;
    let windowMs: number;
    let key: string;

    if (action === "power-shutdown" || action === "power-restart") {
      bucket = "pwr";
      max = this.cfg.powerMax;
      windowMs = this.cfg.powerWindowMs;
      // Áp dụng toàn cục cho PC để nhiều thiết bị cũng không spam lệnh tắt/khởi động lại.
      key = "__global__:pwr";
    } else if (action === "power-cancel-shutdown") {
      bucket = "pwr-cancel";
      max = this.cfg.powerCancelMax;
      windowMs = this.cfg.powerCancelWindowMs;
      key = `${deviceId}:pwr-cancel`;
    } else if (action === "mouse-move" || action === "mouse-scroll") {
      bucket = "ptr";
      max = this.cfg.pointerMax;
      windowMs = this.cfg.pointerWindowMs;
      key = `${deviceId}:ptr`;
    } else {
      bucket = "act";
      max = this.cfg.actionMax;
      windowMs = this.cfg.actionWindowMs;
      key = `${deviceId}:act`;
    }

    const list = this.buckets.get(key) ?? [];
    const cutoff = now - windowMs;
    while (list.length > 0 && list[0]! <= cutoff) {
      list.shift();
    }

    if (list.length >= max) {
      const oldest = list[0] ?? now;
      const retryAfterMs = Math.max(50, oldest + windowMs - now);
      this.buckets.set(key, list);
      return { allowed: false, retryAfterMs, bucket };
    }

    list.push(now);
    this.buckets.set(key, list);
    return { allowed: true, bucket, key, timestamp: now };
  }

  /** Hoàn trả 1 lượt đã giữ chỗ (vd khi lệnh nguồn thất bại do thiếu quyền OS / không hỗ trợ). */
  refund(key: string, timestamp: number): void {
    const list = this.buckets.get(key);
    if (!list) return;
    const idx = list.lastIndexOf(timestamp);
    if (idx >= 0) {
      list.splice(idx, 1);
      if (list.length === 0) this.buckets.delete(key);
    }
  }
}

export const MAX_REMOTE_AUDIT_ENTRIES = 100;

export class RemoteAuditLog {
  private readonly entries: RemoteAuditEntry[] = [];

  record(entry: RemoteAuditEntry): void {
    // Chỉ giữ metadata allowlist: tuyệt đối không lưu nội dung phím/văn bản.
    this.entries.unshift({
      at: entry.at,
      deviceId: entry.deviceId,
      deviceName: entry.deviceName,
      action: entry.action,
      ok: entry.ok,
      ...(entry.simulated ? { simulated: true } : {}),
    });
    if (this.entries.length > MAX_REMOTE_AUDIT_ENTRIES) {
      this.entries.splice(MAX_REMOTE_AUDIT_ENTRIES);
    }
  }

  list(): RemoteAuditEntry[] {
    return [...this.entries];
  }
}
