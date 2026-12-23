// Bảo mật và kiểm chứng điều khiển PC từ xa:
// - Allowlist hành động + phím đặc biệt chặt chẽ (tuyệt đối không nhận lệnh shell tùy ý)
// - Kiểm tra giới hạn delta chuột, cuộn và độ dài văn bản
// - Rate limit hai ngăn riêng theo từng thiết bị (mượt touchpad, chống flood)
// - Audit log tối thiểu (thời gian, thiết bị, loại action; KHÔNG log nội dung chữ gõ)
import type {
  RemoteAction,
  RemoteAuditEntry,
  RemoteCommand,
  RemoteSimpleAction,
  RemoteSpecialKey,
} from "@airbridge/shared";
import {
  REMOTE_ACTIONS,
  REMOTE_MAX_DELTA,
  REMOTE_MAX_SCROLL,
  REMOTE_MAX_TEXT_LENGTH,
  REMOTE_SIMPLE_ACTIONS,
  REMOTE_SPECIAL_KEYS,
} from "@airbridge/shared";

const SIMPLE_SET: ReadonlySet<string> = new Set(REMOTE_SIMPLE_ACTIONS);
const ACTION_SET: ReadonlySet<string> = new Set(REMOTE_ACTIONS);
const SPECIAL_KEY_SET: ReadonlySet<string> = new Set(REMOTE_SPECIAL_KEYS);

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
}

export const DEFAULT_REMOTE_RATE_LIMIT: RemoteRateLimitConfig = {
  pointerMax: 60,
  pointerWindowMs: 1_000,
  actionMax: 20,
  actionWindowMs: 2_000,
};

export type RateLimitDecision =
  | { allowed: true }
  | { allowed: false; retryAfterMs: number };

export class RemoteRateLimiter {
  private readonly cfg: RemoteRateLimitConfig;
  private readonly buckets = new Map<string, number[]>();

  constructor(config: Partial<RemoteRateLimitConfig> = {}) {
    this.cfg = { ...DEFAULT_REMOTE_RATE_LIMIT, ...config };
  }

  check(deviceId: string, action: RemoteAction, now = Date.now()): RateLimitDecision {
    const isPointer = action === "mouse-move" || action === "mouse-scroll";
    const max = isPointer ? this.cfg.pointerMax : this.cfg.actionMax;
    const windowMs = isPointer ? this.cfg.pointerWindowMs : this.cfg.actionWindowMs;
    const key = `${deviceId}:${isPointer ? "ptr" : "act"}`;

    const list = this.buckets.get(key) ?? [];
    const cutoff = now - windowMs;
    while (list.length > 0 && list[0]! <= cutoff) {
      list.shift();
    }

    if (list.length >= max) {
      const oldest = list[0] ?? now;
      const retryAfterMs = Math.max(50, oldest + windowMs - now);
      this.buckets.set(key, list);
      return { allowed: false, retryAfterMs };
    }

    list.push(now);
    this.buckets.set(key, list);
    return { allowed: true };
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
