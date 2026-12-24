// Cài đặt AirBridge, lưu atomic tại data/settings.json (không commit data/).
import path from "node:path";
import {
  DEFAULT_REMOTE_RELAY_URL,
  DEFAULT_REMOTE_SENDER_URL,
  SETTINGS_EXPORT_KIND,
  SETTINGS_EXPORT_VERSION,
  type AirBridgeSettings,
  type SettingsExportEnvelope,
} from "@airbridge/shared";

function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

/** Validate địa chỉ relay tự host: bắt buộc wss:// (chỉ cho ws:// khi loopback 127.0.0.1/localhost). */
export function validateRemoteRelayUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, url: "" };
  // eslint-disable-next-line no-control-regex -- kiểm tra ký tự điều khiển trong URL
  if (trimmed.length > 512 || /[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, error: "Địa chỉ relay không hợp lệ" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Địa chỉ relay không đúng định dạng URL (vd: wss://relay.example.com/ws)" };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "Địa chỉ relay thiếu tên máy chủ" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Không đặt mật khẩu trực tiếp trong URL relay" };
  }
  if (parsed.hash) {
    return { ok: false, error: "Địa chỉ relay không được chứa fragment (#)" };
  }
  if (parsed.protocol === "wss:") {
    return { ok: true, url: parsed.toString() };
  }
  if (parsed.protocol === "ws:" && isLoopbackHostname(parsed.hostname)) {
    return { ok: true, url: parsed.toString() };
  }
  return {
    ok: false,
    error: "Địa chỉ relay phải dùng wss:// (TLS) — chỉ cho phép ws:// trên localhost/127.0.0.1 để thử nghiệm cục bộ",
  };
}

/** Validate URL trang gửi tin cậy (độc lập relay): bắt buộc https:// (không chứa fragment/credentials). */
export function validateRemoteSenderUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, url: DEFAULT_REMOTE_SENDER_URL };
  // eslint-disable-next-line no-control-regex -- kiểm tra ký tự điều khiển trong URL
  if (trimmed.length > 512 || /[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, error: "Địa chỉ trang gửi không hợp lệ" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Địa chỉ trang gửi không đúng định dạng HTTPS" };
  }
  if (parsed.protocol !== "https:" || !parsed.hostname) {
    return {
      ok: false,
      error: "Trang gửi file từ xa bắt buộc chạy trên origin HTTPS tin cậy (độc lập relay)",
    };
  }
  if (parsed.username || parsed.password || parsed.hash) {
    return { ok: false, error: "Địa chỉ trang gửi không được chứa thông tin đăng nhập hoặc fragment (#)" };
  }
  return { ok: true, url: parsed.toString() };
}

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
  mdnsEnabled: true, // mặc định BẬT: quảng bá <ten-may>.local qua mDNS trong Wi-Fi nhà (tắt được trong Cài đặt nâng cao)
  remoteRelayEnabled: false, // mặc định TẮT: chủ máy bấm Khác mạng mới bật phiên relay
  remoteRelayUrl: DEFAULT_REMOTE_RELAY_URL, // relay công khai miễn phí của dự án, đổi được trong Cài đặt
  remoteRelaySenderUrl: DEFAULT_REMOTE_SENDER_URL,
  desktopNotifications: true, // mặc định BẬT: báo khi nhận file xong, tắt được trong Cài đặt/Tray
  globalShortcutEnabled: true, // mặc định BẬT: Ctrl+Alt+A mở cửa sổ kéo-thả (Electron), tắt được nếu trùng phím app khác
  desktopAutostart: false, // mặc định TẮT: không tự chạy cùng Windows khi chưa được chủ máy bật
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
  | "mdnsEnabled"
  | "remoteRelayEnabled"
  | "desktopNotifications"
  | "globalShortcutEnabled"
  | "desktopAutostart"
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
  "mdnsEnabled",
  "remoteRelayEnabled",
  "desktopNotifications",
  "globalShortcutEnabled",
  "desktopAutostart",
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
  if (typeof obj.remoteRelayUrl === "string") {
    const checked = validateRemoteRelayUrl(obj.remoteRelayUrl);
    // Rỗng (cài đặt cũ chưa cấu hình) → relay mặc định của dự án.
    if (checked.ok) next.remoteRelayUrl = checked.url || DEFAULT_REMOTE_RELAY_URL;
  }
  if (typeof obj.remoteRelaySenderUrl === "string") {
    const checked = validateRemoteSenderUrl(obj.remoteRelaySenderUrl);
    if (checked.ok) next.remoteRelaySenderUrl = checked.url;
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
  if ("remoteRelayUrl" in obj) {
    if (typeof obj.remoteRelayUrl !== "string") {
      return { ok: false, error: "remoteRelayUrl phải là chuỗi" };
    }
    const checked = validateRemoteRelayUrl(obj.remoteRelayUrl);
    if (!checked.ok) return { ok: false, error: checked.error };
    next.remoteRelayUrl = checked.url;
  }
  if ("remoteRelaySenderUrl" in obj) {
    if (typeof obj.remoteRelaySenderUrl !== "string") {
      return { ok: false, error: "remoteRelaySenderUrl phải là chuỗi" };
    }
    const checked = validateRemoteSenderUrl(obj.remoteRelaySenderUrl);
    if (!checked.ok) return { ok: false, error: checked.error };
    next.remoteRelaySenderUrl = checked.url;
  }
  return { ok: true, settings: next };
}

// ---- Xuất/nhập cấu hình an toàn (r9) ----
// File sao lưu CHỈ chứa các trường AirBridgeSettings theo allowlist tường minh
// dưới đây. Token thiết bị/băm token, phiên khách, mã đăng ký relay, khóa
// CA/chứng chỉ, clipboard/hộp thư không bao giờ được xuất. Nhập file lạ cũng
// không thể lén đưa các trường đó vào: khóa ngoài allowlist bị từ chối thẳng.

/** Mọi trường được phép xuất/nhập — thêm trường cài đặt mới phải thêm vào đây. */
export const EXPORTABLE_SETTING_KEYS: readonly (keyof AirBridgeSettings)[] = [
  "heicConvert",
  "heicKeepOriginal",
  "inboxAutoClassify",
  "inboxSubfolderByCategory",
  "inboxSubfolderByDate",
  "inboxAutoOpenLinks",
  "inboxAutoOpenFiles",
  "remoteEnabled",
  "downloadDir",
  "guestAutoAccept",
  "guestDefaultTtlMinutes",
  "guestMaxFileMb",
  "guestMaxTotalMb",
  "guestMaxFiles",
  "httpsEnabled",
  "mdnsEnabled",
  "remoteRelayEnabled",
  "remoteRelayUrl",
  "remoteRelaySenderUrl",
  "desktopNotifications",
  "globalShortcutEnabled",
  "desktopAutostart",
];

/**
 * Công tắc nhạy cảm bị ÉP TẮT khi nhập, kể cả file ghi bật: file sao lưu có
 * thể đến từ máy/người khác, không được tự mở điều khiển PC, tự mở link/file,
 * tự nhận file khách hay bật relay. Chủ máy tự bật lại sau khi đã xem xét.
 */
export const IMPORT_FORCED_OFF_KEYS: readonly (keyof AirBridgeSettings)[] = [
  "remoteEnabled",
  "inboxAutoOpenLinks",
  "inboxAutoOpenFiles",
  "guestAutoAccept",
  "remoteRelayEnabled",
  "desktopAutostart",
];

/** Dựng file sao lưu từ cài đặt hiện tại (sao chép từng trường allowlist). */
export function buildSettingsExport(
  settings: AirBridgeSettings,
  appVersion: string,
  now = new Date(),
): SettingsExportEnvelope {
  const copy = {} as Record<keyof AirBridgeSettings, unknown>;
  for (const key of EXPORTABLE_SETTING_KEYS) copy[key] = settings[key];
  return {
    kind: SETTINGS_EXPORT_KIND,
    version: SETTINGS_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    appVersion,
    settings: copy as AirBridgeSettings,
  };
}

export type SettingsImportResult =
  | {
      ok: true;
      settings: AirBridgeSettings;
      /** Công tắc nhạy cảm trong file đang bật, đã ép tắt khi nhập. */
      forcedOff: string[];
      /** Trường bị bỏ qua (vd downloadDir của hệ điều hành khác). */
      skipped: string[];
    }
  | { ok: false; error: string };

const ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  "kind",
  "version",
  "exportedAt",
  "appVersion",
  "settings",
]);

/**
 * Kiểm chứng + chuẩn hóa file nhập. Ngữ nghĩa khôi phục toàn bộ: trường
 * thiếu lấy mặc định (không giữ cài đặt hiện tại), trường lạ bị từ chối,
 * giá trị sai kiểu/vượt khoảng/URL xấu bị từ chối qua applySettingsPatch.
 * Riêng downloadDir không phải đường dẫn tuyệt đối của hệ điều hành này
 * (vd đường dẫn Windows nhập trên Linux) thì bỏ qua thay vì hỏng cả file.
 */
export function parseSettingsImport(raw: unknown): SettingsImportResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "File cấu hình không hợp lệ" };
  }
  const envelope = raw as Record<string, unknown>;
  for (const key of Object.keys(envelope)) {
    if (!ENVELOPE_KEYS.has(key)) {
      return { ok: false, error: `File cấu hình chứa trường không được phép: ${key}` };
    }
  }
  if (envelope.kind !== SETTINGS_EXPORT_KIND) {
    return { ok: false, error: "Đây không phải file sao lưu cấu hình AirBridge" };
  }
  if (envelope.version !== SETTINGS_EXPORT_VERSION) {
    return {
      ok: false,
      error: `Phiên bản file cấu hình chưa được hỗ trợ (chỉ hỗ trợ bản ${SETTINGS_EXPORT_VERSION})`,
    };
  }
  for (const key of ["exportedAt", "appVersion"] as const) {
    const val = envelope[key];
    if (val !== undefined && (typeof val !== "string" || val.length > 64)) {
      return { ok: false, error: `Trường ${key} trong file cấu hình không hợp lệ` };
    }
  }
  const rawSettings = envelope.settings;
  if (!rawSettings || typeof rawSettings !== "object" || Array.isArray(rawSettings)) {
    return { ok: false, error: "File cấu hình thiếu mục settings" };
  }
  const allowed = new Set<string>(EXPORTABLE_SETTING_KEYS);
  const patch: Record<string, unknown> = {};
  const skipped: string[] = [];
  for (const [key, val] of Object.entries(rawSettings as Record<string, unknown>)) {
    if (!allowed.has(key)) {
      return { ok: false, error: `File cấu hình chứa trường không được phép: ${key}` };
    }
    if (
      key === "downloadDir" &&
      typeof val === "string" &&
      val.trim() !== "" &&
      !path.isAbsolute(val.trim())
    ) {
      skipped.push("downloadDir");
      continue;
    }
    patch[key] = val;
  }
  const applied = applySettingsPatch(DEFAULT_SETTINGS, patch);
  if (!applied.ok) return { ok: false, error: applied.error };
  const next = applied.settings;
  const forcedOff: string[] = [];
  for (const key of IMPORT_FORCED_OFF_KEYS) {
    if (next[key] === true) {
      (next as unknown as Record<string, unknown>)[key] = false;
      forcedOff.push(key);
    }
  }
  return { ok: true, settings: next, forcedOff, skipped };
}
