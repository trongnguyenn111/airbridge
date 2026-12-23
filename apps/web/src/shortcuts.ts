// Logic thuần nhận diện phím tắt desktop: "/" hoặc Ctrl/Cmd+K focus ô tìm clipboard,
// Ctrl/Cmd+O mở hộp chọn file gửi sang thiết bị đã ghép, Esc đóng lightbox/modal.

export type DesktopShortcutAction = 'focus-clipboard-search' | 'close-modal' | 'open-send-picker';

export interface KeyEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: unknown;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** Trả true nếu phím đang gõ bên trong ô nhập liệu (tránh phím "/" cướp ký tự khi người dùng đang gõ). */
export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    closest?: (selector: string) => unknown;
  };
  if (el.isContentEditable === true) return true;
  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }
  if (typeof el.closest === 'function') {
    try {
      if (el.closest('[contenteditable="true"], [contenteditable=""]')) return true;
    } catch {
      /* bỏ qua nếu target không hỗ trợ selector */
    }
  }
  return false;
}

export function matchDesktopShortcut(
  event: KeyEventLike,
  options: { hasOpenModal: boolean },
): DesktopShortcutAction | null {
  if (event.key === 'Escape') {
    return options.hasOpenModal ? 'close-modal' : null;
  }

  // Khi lightbox/modal đang mở, không cướp phím tắt nền phía sau.
  if (options.hasOpenModal) return null;

  const keyLower = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && !event.altKey && keyLower === 'k') {
    return 'focus-clipboard-search';
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && keyLower === 'o') {
    return 'open-send-picker';
  }

  if (
    event.key === '/' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !isEditableTarget(event.target)
  ) {
    return 'focus-clipboard-search';
  }

  return null;
}
