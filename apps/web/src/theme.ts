// Chế độ giao diện sáng/tối (vòng 12): mặc định theo hệ thống
// (prefers-color-scheme), người dùng chọn tay Hệ thống/Sáng/Tối và lựa chọn
// được lưu localStorage trên chính thiết bị/trình duyệt đó — không gửi lên
// server, không chứa bí mật. Giá trị lạ/hỏng trong storage về mặc định
// "system" thay vì làm vỡ giao diện.

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'airbridge.theme';
export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

export const THEME_LABELS: Record<ThemePreference, string> = {
  system: 'Hệ thống',
  light: 'Sáng',
  dark: 'Tối',
};

/** Màu nền thanh trạng thái/trình duyệt theo giao diện đã phân giải. */
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#f8fafc',
  dark: '#0b1020',
};

/**
 * Cặp màu chữ/nền chính dùng để khóa tương phản bằng test (WCAG 2.x):
 * chữ chính và chữ phụ phải đạt ≥ 4.5:1 trên nền trang lẫn thẻ kính.
 * Giá trị khớp bảng màu trong index.css.
 */
export const THEME_TEXT_PAIRS: Record<
  ResolvedTheme,
  { background: string; surface: string; text: string; muted: string }
> = {
  light: { background: '#f8fafc', surface: '#ffffff', text: '#0f172a', muted: '#475569' },
  dark: { background: '#0b1020', surface: '#111827', text: '#f8fafc', muted: '#cbd5e1' },
};

export function parseThemePreference(raw: unknown): ThemePreference {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemPrefersDark ? 'dark' : 'light';
}

interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): ThemeStorage | null {
  try {
    // Qua globalThis để module dùng được cả trong test Node (không DOM lib).
    return (globalThis as { localStorage?: ThemeStorage }).localStorage ?? null;
  } catch {
    return null; // Safari private mode / storage bị chặn: dùng mặc định hệ thống.
  }
}

export function loadThemePreference(storage: ThemeStorage | null = defaultStorage()): ThemePreference {
  try {
    return parseThemePreference(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

/** Lưu lựa chọn; trả false khi storage bị chặn (giao diện vẫn đổi ngay). */
export function saveThemePreference(
  preference: ThemePreference,
  storage: ThemeStorage | null = defaultStorage(),
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(THEME_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

export function systemPrefersDark(): boolean {
  const win = (globalThis as { window?: { matchMedia?: (q: string) => { matches: boolean } } }).window;
  return typeof win?.matchMedia === 'function' && win.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Phần Document tối thiểu applyTheme cần (kiểu cấu trúc, test Node dùng được). */
export interface ThemeDocumentLike {
  documentElement: {
    dataset: Record<string, string | undefined>;
    style: { colorScheme: string };
  };
  querySelector(selector: string): { setAttribute(name: string, value: string): void } | null;
}

/**
 * Áp giao diện lên <html>: data-theme (CSS), data-theme-preference (lựa chọn
 * gốc), color-scheme (thanh cuộn/ô nhập gốc của trình duyệt) và theme-color.
 */
export function applyTheme(
  preference: ThemePreference,
  prefersDark: boolean = systemPrefersDark(),
  doc: ThemeDocumentLike | undefined = (globalThis as { document?: ThemeDocumentLike }).document,
): ResolvedTheme {
  const resolved = resolveTheme(preference, prefersDark);
  if (doc) {
    doc.documentElement.dataset.theme = resolved;
    doc.documentElement.dataset.themePreference = preference;
    doc.documentElement.style.colorScheme = resolved;
    doc
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', THEME_COLORS[resolved]);
  }
  return resolved;
}

/** Tỉ lệ tương phản WCAG giữa hai màu hex (#rgb hoặc #rrggbb). */
export function contrastRatio(foreground: string, background: string): number {
  const luminance = (hex: string): number => {
    const raw = hex.replace('#', '');
    const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
    const channel = (i: number): number => {
      const v = parseInt(full.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  };
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
