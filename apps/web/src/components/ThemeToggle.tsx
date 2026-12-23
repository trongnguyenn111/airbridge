import { useEffect, useState } from 'react';
import { useI18n } from './I18nProvider';
import type { MessageKey } from '../i18n';
import {
  applyTheme,
  loadThemePreference,
  parseThemePreference,
  saveThemePreference,
  systemPrefersDark,
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from '../theme';

const THEME_LABEL_KEYS: Record<ThemePreference, MessageKey> = {
  system: 'theme.system',
  light: 'theme.light',
  dark: 'theme.dark',
};

const THEME_ICONS: Record<ThemePreference, string> = {
  system: '🖥️',
  light: '☀️',
  dark: '🌙',
};

/**
 * Chọn giao diện Hệ thống/Sáng/Tối. Mặc định theo hệ thống; chọn tay được
 * lưu localStorage (chỉ trên thiết bị này). Khi ở "Hệ thống", đổi sáng/tối
 * của máy là giao diện đổi theo ngay; tab khác đổi lựa chọn cũng đồng bộ.
 */
export default function ThemeToggle({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  const [preference, setPreference] = useState<ThemePreference>(() => loadThemePreference());

  useEffect(() => {
    applyTheme(preference);
    if (preference !== 'system' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system', media.matches);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, [preference]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) setPreference(parseThemePreference(event.newValue));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const choose = (next: ThemePreference) => {
    setPreference(next);
    saveThemePreference(next);
    applyTheme(next, systemPrefersDark());
  };

  return (
    <div
      role="group"
      aria-label={t('theme.groupLabel')}
      className={`flex items-center gap-1 rounded-2xl border border-white/15 bg-white/[0.06] p-1 ${className}`}
    >
      {THEME_PREFERENCES.map((option) => {
        const active = preference === option;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => choose(option)}
            className={`inline-flex min-h-[44px] min-w-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition active:scale-[.98] ${
              active
                ? 'bg-gradient-to-r from-sky-700 via-indigo-600 to-fuchsia-700 text-on-accent shadow'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            <span aria-hidden="true">{THEME_ICONS[option]}</span>
            {t(THEME_LABEL_KEYS[option])}
          </button>
        );
      })}
    </div>
  );
}
