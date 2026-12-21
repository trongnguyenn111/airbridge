// Cài đặt AirBridge, lưu atomic tại data/settings.json (không commit data/).
import path from "node:path";
import type { AirBridgeSettings } from "@airbridge/shared";

export const DEFAULT_SETTINGS: AirBridgeSettings = {
  heicConvert: true,
  remoteEnabled: false, // điều khiển từ xa mặc định TẮT, chủ máy tự bật
  downloadDir: "",
};

export function normalizeSettings(raw: unknown): AirBridgeSettings {
  const obj = (raw ?? {}) as Partial<Record<keyof AirBridgeSettings, unknown>>;
  return {
    heicConvert: typeof obj.heicConvert === "boolean" ? obj.heicConvert : DEFAULT_SETTINGS.heicConvert,
    remoteEnabled:
      typeof obj.remoteEnabled === "boolean" ? obj.remoteEnabled : DEFAULT_SETTINGS.remoteEnabled,
    // Chỉ nhận đường dẫn tuyệt đối từ file cài đặt; tương đối coi như chưa đặt.
    downloadDir:
      typeof obj.downloadDir === "string" && path.isAbsolute(obj.downloadDir.trim())
        ? obj.downloadDir.trim()
        : "",
  };
}

export type SettingsPatchResult =
  | { ok: true; settings: AirBridgeSettings }
  | { ok: false; error: string };

/** Validate patch từ client; thư mục nhận phải là đường dẫn tuyệt đối (hoặc rỗng = mặc định). */
export function applySettingsPatch(
  current: AirBridgeSettings,
  patch: unknown,
): SettingsPatchResult {
  if (!patch || typeof patch !== "object") return { ok: false, error: "Dữ liệu cài đặt không hợp lệ" };
  const obj = patch as Record<string, unknown>;
  const next = { ...current };
  if ("heicConvert" in obj) {
    if (typeof obj.heicConvert !== "boolean") return { ok: false, error: "heicConvert phải là true/false" };
    next.heicConvert = obj.heicConvert;
  }
  if ("remoteEnabled" in obj) {
    if (typeof obj.remoteEnabled !== "boolean")
      return { ok: false, error: "remoteEnabled phải là true/false" };
    next.remoteEnabled = obj.remoteEnabled;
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
