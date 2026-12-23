// Logic thuần cho kéo-thả toàn cửa sổ desktop + thông báo trình duyệt khi
// nhận file xong (vòng 11). Không đụng DOM ở đây để test được bằng Vitest.

/** Kéo đang chứa file thật (không phải kéo chữ/link trong trang)? */
export function hasDraggedFiles(types: readonly string[] | null | undefined): boolean {
  if (!types) return false;
  return types.includes('Files');
}

/** Cắt tên file dài cho thông báo, giữ đuôi file để còn nhận ra loại file. */
export function truncateForNotification(name: string, max = 60): string {
  // eslint-disable-next-line no-control-regex -- bỏ ký tự điều khiển khỏi tên file
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, '').trim() || 'file';
  if (clean.length <= max) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : '';
  const head = clean.slice(0, Math.max(1, max - ext.length - 1));
  return `${head}…${ext}`;
}

export interface ReceiveNotification {
  title: string;
  body: string;
  /** Tag cố định: thông báo mới thay thông báo cũ, không xếp chồng khi nhận nhiều file. */
  tag: string;
}

/** Dựng nội dung thông báo khi nhận xong 1 file/ảnh từ điện thoại. */
export function buildReceiveNotification(input: {
  kind: 'upload' | 'camera';
  fileName: string;
  from?: string;
}): ReceiveNotification {
  const name = truncateForNotification(input.fileName);
  const from = truncateForNotification(input.from?.trim() || 'iPhone', 32);
  return {
    title: input.kind === 'camera' ? 'AirBridge — Ảnh mới từ điện thoại' : 'AirBridge — Đã nhận file',
    body: `“${name}” từ ${from} đã lưu trên máy tính.`,
    tag: 'airbridge-receive',
  };
}

/**
 * Chỉ hiện thông báo trình duyệt khi: người dùng bật trong Cài đặt, đã cấp
 * quyền Notification cho trang này, và tab đang ẩn/mất tiêu điểm (tab đang
 * xem thì toast trong trang đã đủ, tránh báo trùng). App Electron tự báo qua
 * tiến trình chính nên trang trong cửa sổ kéo-thả không cần báo thêm.
 */
export function shouldShowWebNotification(input: {
  enabled: boolean;
  permission: string | null | undefined;
  documentHidden: boolean;
  documentHasFocus: boolean;
  isDropMode: boolean;
}): boolean {
  if (!input.enabled || input.isDropMode) return false;
  if (input.permission !== 'granted') return false;
  return input.documentHidden || !input.documentHasFocus;
}
