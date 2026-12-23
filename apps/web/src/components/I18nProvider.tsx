import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  applyLanguage,
  LANGUAGE_LABELS,
  LANGUAGE_PREFERENCES,
  LANGUAGE_STORAGE_KEY,
  loadLanguagePreference,
  parseLanguagePreference,
  resolveLocale,
  saveLanguagePreference,
  translate,
  type LanguagePreference,
  type Locale,
  type MessageKey,
} from '../i18n';

export interface I18n {
  preference: LanguagePreference;
  locale: Locale;
  setPreference: (next: LanguagePreference) => void;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
}

// Mặc định tiếng Việt khi chưa bọc provider (component dùng độc lập/test).
const fallback: I18n = {
  preference: 'vi',
  locale: 'vi',
  setPreference: () => {},
  t: (key, params) => translate('vi', key, params),
};

const I18nContext = createContext<I18n>(fallback);
export const useI18n = () => useContext(I18nContext);

/**
 * Nguồn sự thật ngôn ngữ cho toàn app: mặc định theo trình duyệt, chọn tay
 * lưu localStorage (chỉ thiết bị này), đồng bộ giữa các tab qua `storage`,
 * và đổi theo hệ thống khi trình duyệt báo `languagechange` ở chế độ Hệ thống.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<LanguagePreference>(() =>
    loadLanguagePreference(),
  );
  const [systemTick, setSystemTick] = useState(0);

  useEffect(() => {
    applyLanguage(preference);
  }, [preference, systemTick]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === LANGUAGE_STORAGE_KEY) {
        setPreferenceState(parseLanguagePreference(event.newValue));
      }
    };
    const onLanguageChange = () => setSystemTick((n) => n + 1);
    window.addEventListener('storage', onStorage);
    window.addEventListener('languagechange', onLanguageChange);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('languagechange', onLanguageChange);
    };
  }, []);

  const setPreference = useCallback((next: LanguagePreference) => {
    setPreferenceState(next);
    saveLanguagePreference(next);
    applyLanguage(next);
  }, []);

  const value = useMemo<I18n>(() => {
    void systemTick; // đổi ngôn ngữ hệ thống thì tính lại locale
    const locale = resolveLocale(preference);
    return {
      preference,
      locale,
      setPreference,
      t: (key, params) => translate(locale, key, params),
    };
  }, [preference, setPreference, systemTick]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Bộ chọn Hệ thống / Tiếng Việt / English / 中文 (nút ≥ 44×44px). */
export function LanguageToggle({ className = '' }: { className?: string }) {
  const { preference, setPreference, t } = useI18n();
  return (
    <div
      role="group"
      aria-label={t('lang.groupLabel')}
      className={`flex items-center gap-1 rounded-2xl border border-white/15 bg-white/[0.06] p-1 ${className}`}
    >
      {LANGUAGE_PREFERENCES.map((option) => {
        const active = preference === option;
        const label = option === 'system' ? t('lang.system') : LANGUAGE_LABELS[option];
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            lang={option === 'system' ? undefined : option}
            onClick={() => setPreference(option)}
            className={`inline-flex min-h-[44px] min-w-[44px] flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2.5 text-sm font-semibold transition active:scale-[.98] ${
              active
                ? 'bg-gradient-to-r from-sky-700 via-indigo-600 to-fuchsia-700 text-on-accent shadow'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            {option === 'system' && <span aria-hidden="true">🌐</span>}
            {label}
          </button>
        );
      })}
    </div>
  );
}
