// Cài đặt AirBridge, lưu atomic tại data/settings.json (không commit data/).
import path from "node:path";
import type { AirBridgeSettings } from "@airbridge/shared";

export const DEFAULT_SETTINGS: AirBridgeSettings = {
  heicConvert: true,
  heicKeepOriginal: true,
  inboxAutoClassify: true,
  inboxSubfolderByCategory: false, // mặc định tắt để không phá đường dẫn cũ
  inboxSubfolderByDate: false, // mặc định tắt, chủ máy bật khi muốn gom theo YYYY-MM-DD
  inboxAutoOpenLinks: false, // tự mở link mặc định TẮT
  inboxAutoOpenFiles: false, // tự mở file mặc định TẮT (file thực thi không bao giờ tự mở)
  remoteEnabled: false, // điều khiển từ xa mặc định TẮT, chủ máy tự bật
  downloadDir: "",
  guestAutoAccept: false, // mặc định TẮT: file/chữ từ khách vào khu cách ly chờ chủ PC duyệt
  guestDefaultTtlMinutes: 10, // mặc định 10 phút
  guestMaxFileMb: 50, // tối đa 50 MB mỗi file khách
  guestMaxTotalMb: 200, // tối đa 200 MB mỗi phiên khách
  guestMaxFiles: 10, // tối đa 10 file mỗi phiên khách
  httpsEnabled: false, // mặc định TẮT: HTTPS cục bộ cần tự tin cậy CA trên iPhone
};

const BOOLEAN_KEYS: readonly (
  | "heicConvert"
  | "heicKeepOriginal"
  | "inboxAutoClassify"
  | "inboxSubfolderByCategory"
  | "inboxSubfolderByDate"
  | "inboxAutoOpenLinks"
  | "inboxAutoOpenFiles"
  | "remoteEnabled"
  | "guestAutoAccept"
  | "httpsEnabled"
)[] = [
  "heicConvert",
  "heicKeepOriginal",
  "inboxAutoClassify",
  "inboxSubfolderByCategory",
  "inboxSubfolderByDate",
  "inboxAutoOpenLinks",
  "inboxAutoOpenFiles",
  "remoteEnabled",
  "guestAutoAccept",
  "httpsEnabled",
];

type NumericSettingKey =
  | "guestDefaultTtlMinutes"
  | "guestMaxFileMb"
  | "guestMaxTotalMb"
  | "guestMaxFiles";

const NUMERIC_BOUNDS: Readonly<
  Record<NumericSettingKey, { min: number; max: number; label: string }>
> = {
  guestDefaultTtlMinutes: { min: 1, max: 60, label: "Thời hạn phiên khách (1–60 phút)" },
  guestMaxFileMb: { min: 1, max: 500, label: "Giới hạn mỗi file khách (1–500 MB)" },
  guestMaxTotalMb: { min: 5, max: 2048, label: "Giới hạn tổng phiên khách (5–2048 MB)" },
  guestMaxFiles: { min: 1, max: 100, label: "Số file tối đa phiên khách (1–100)" },
};

const NUMERIC_KEYS: readonly NumericSettingKey[] = [
  "guestDefaultTtlMinutes",
  "guestMaxFileMb",
  "guestMaxTotalMb",
  "guestMaxFiles",
];

export function normalizeSettings(raw: unknown): AirBridgeSettings {
  const obj = (raw ?? {}) as Partial<Record<keyof AirBridgeSettings, unknown>>;
  const next: AirBridgeSettings = {
    ...DEFAULT_SETTINGS,
    // Chỉ nhận đường dẫn tuyệt đối từ file cài đặt; tương đối coi như chưa đặt.
    downloadDir:
      typeof obj.downloadDir === "string" && path.isAbsolute(obj.downloadDir.trim())
        ? obj.downloadDir.trim()
        : "",
  };
  for (const key of BOOLEAN_KEYS) {
    if (typeof obj[key] === "boolean") {
      next[key] = obj[key];
    }
  }
  for (const key of NUMERIC_KEYS) {
    const val = obj[key];
    const bounds = NUMERIC_BOUNDS[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      const clamped = Math.round(val);
      if (clamped >= bounds.min && clamped <= bounds.max) {
        next[key] = clamped;
      }
    }
  }
  if (next.guestMaxTotalMb < next.guestMaxFileMb) {
    next.guestMaxTotalMb = next.guestMaxFileMb;
  }
  return next;
}

export type SettingsPatchResult =
  | { ok: true; settings: AirBridgeSettings }
  | { ok: false; error: string };

/** Validate patch từ client; thư mục nhận phải là đường dẫn tuyệt đối (hoặc rỗng = mặc định). */
export function applySettingsPatch(
  current: AirBridgeSettings,
  patch: unknown,
): SettingsPatchResult {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return { ok: false, error: "Dữ liệu cài đặt không hợp lệ" };
  }
  const obj = patch as Record<string, unknown>;
  const next: AirBridgeSettings = { ...current };
  for (const key of BOOLEAN_KEYS) {
    if (key in obj) {
      if (typeof obj[key] !== "boolean") {
        return { ok: false, error: `${key} phải là true/false` };
      }
      next[key] = obj[key];
    }
  }
  for (const key of NUMERIC_KEYS) {
    if (key in obj) {
      const val = obj[key];
      const bounds = NUMERIC_BOUNDS[key];
      if (typeof val !== "number" || !Number.isFinite(val) || !Number.isInteger(val)) {
        return { ok: false, error: `${bounds.label} phải là số nguyên` };
      }
      if (val < bounds.min || val > bounds.max) {
        return { ok: false, error: `${bounds.label} phải nằm trong khoảng ${bounds.min}–${bounds.max}` };
      }
      next[key] = val;
    }
  }
  if (next.guestMaxTotalMb < next.guestMaxFileMb) {
    return {
      ok: false,
      error: "Tổng dung lượng phiên khách phải lớn hơn hoặc bằng dung lượng tối đa mỗi file",
    };
  }
  if ("downloadDir" in obj) {
    if (typeof obj.downloadDir !== "string") return { ok: false, error: "downloadDir phải là chuỗi" };
    const dir = obj.downloadDir.trim();
    if (dir !== "" && !path.isAbsolute(dir)) {
      return { ok: false, error: "Thư mục nhận phải là đường dẫn tuyệt đối" };
    }
    if (dir.includes("\u0000")) return { ok: false, error: "Thư mục nhận không hợp lệ" };
    next.downloadDir = dir;
  }
  return { ok: true, settings: next };
}
