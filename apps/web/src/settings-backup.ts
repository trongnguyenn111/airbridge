// Xuất/nhập cấu hình sao lưu phía web (r9).
// Kiểm tra ở đây chỉ để báo lỗi sớm + hiện tóm tắt xác nhận; server vẫn kiểm
// chứng lại toàn bộ (allowlist, kiểu, khoảng giá trị, ép tắt công tắc nhạy
// cảm). File sao lưu không bao giờ chứa token/secret — xem settings.ts server.

export const SETTINGS_BACKUP_KIND = 'airbridge-settings';
export const SETTINGS_BACKUP_VERSION = 1;
/** Trần kích thước file nhập phía client (server bodyLimit 1 MB vẫn là trần cứng). */
export const SETTINGS_BACKUP_MAX_BYTES = 256 * 1024;

export interface SettingsBackupEnvelope {
  kind: typeof SETTINGS_BACKUP_KIND;
  version: typeof SETTINGS_BACKUP_VERSION;
  exportedAt?: string;
  appVersion?: string;
  settings: Record<string, unknown>;
}

export type SettingsBackupParse =
  | { ok: true; envelope: SettingsBackupEnvelope }
  | { ok: false; error: string };

/** Đọc + kiểm tra sơ bộ nội dung file người dùng chọn. */
export function parseSettingsBackupText(text: string): SettingsBackupParse {
  if (new TextEncoder().encode(text).length > SETTINGS_BACKUP_MAX_BYTES) {
    return { ok: false, error: 'File cấu hình quá lớn (tối đa 256 KB)' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'File không phải JSON hợp lệ' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'File cấu hình không hợp lệ' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== SETTINGS_BACKUP_KIND) {
    return { ok: false, error: 'Đây không phải file sao lưu cấu hình AirBridge' };
  }
  if (obj.version !== SETTINGS_BACKUP_VERSION) {
    return { ok: false, error: 'Phiên bản file cấu hình chưa được hỗ trợ' };
  }
  if (!obj.settings || typeof obj.settings !== 'object' || Array.isArray(obj.settings)) {
    return { ok: false, error: 'File cấu hình thiếu mục settings' };
  }
  return {
    ok: true,
    envelope: {
      kind: SETTINGS_BACKUP_KIND,
      version: SETTINGS_BACKUP_VERSION,
      ...(typeof obj.exportedAt === 'string' ? { exportedAt: obj.exportedAt } : {}),
      ...(typeof obj.appVersion === 'string' ? { appVersion: obj.appVersion } : {}),
      settings: obj.settings as Record<string, unknown>,
    },
  };
}

/** Tên file tải xuống khi xuất, vd airbridge-settings-20261224.json. */
export function settingsBackupFilename(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `airbridge-settings-${y}${m}${d}.json`;
}

/** Nhãn tiếng Việt cho công tắc nhạy cảm bị ép tắt khi nhập. */
export const FORCED_OFF_LABELS: Readonly<Record<string, string>> = {
  remoteEnabled: 'Điều khiển PC bằng iPhone',
  inboxAutoOpenLinks: 'Tự mở link',
  inboxAutoOpenFiles: 'Tự mở file',
  guestAutoAccept: 'Tự nhận file khách',
  remoteRelayEnabled: 'Gửi từ xa qua relay',
};

/** Công tắc nhạy cảm đang bật trong file (sẽ bị ép tắt) — để cảnh báo trước. */
export function sensitiveEnabledInBackup(envelope: SettingsBackupEnvelope): string[] {
  return Object.keys(FORCED_OFF_LABELS).filter((key) => envelope.settings[key] === true);
}

/**
 * Trường "chuyển hướng" trong file: thư mục nhận + địa chỉ relay/trang gửi.
 * Các trường này được khôi phục nguyên vẹn (không ép tắt như công tắc nhạy
 * cảm), nên hộp xác nhận phải hiện rõ giá trị để chủ PC nhận ra file lạ đang
 * trỏ thư mục nhận/relay/trang gửi sang nơi khác trước khi bấm nhập — trang
 * gửi lạ sẽ nhận fragment bí mật của QR gửi từ xa khi chủ PC tạo phiên.
 */
export function redirectSettingsInBackup(
  envelope: SettingsBackupEnvelope,
): { key: string; label: string; value: string }[] {
  const fields: { key: string; label: string }[] = [
    { key: 'downloadDir', label: 'Thư mục nhận file' },
    { key: 'remoteRelayUrl', label: 'Địa chỉ relay gửi từ xa' },
    { key: 'remoteRelaySenderUrl', label: 'Trang gửi từ xa' },
  ];
  const out: { key: string; label: string; value: string }[] = [];
  for (const { key, label } of fields) {
    const value = envelope.settings[key];
    if (typeof value === 'string' && value.trim() !== '') {
      out.push({ key, label, value: value.trim().slice(0, 200) });
    }
  }
  return out;
}

/** Tóm tắt 1 dòng cho hộp xác nhận nhập. */
export function summarizeSettingsBackup(envelope: SettingsBackupEnvelope): string {
  const count = Object.keys(envelope.settings).length;
  const when = envelope.exportedAt
    ? new Date(envelope.exportedAt).toLocaleString('vi-VN')
    : 'không rõ thời gian';
  const ver = envelope.appVersion ? `, AirBridge ${envelope.appVersion}` : '';
  return `${count} mục cài đặt, xuất lúc ${when}${ver}`;
}
