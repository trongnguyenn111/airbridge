import { useEffect, useState } from 'react';
import { useI18n } from './I18nProvider';
import {
  isIosDevice,
  isStandaloneDisplay,
  loadInstallDismissed,
  saveInstallDismissed,
  shouldShowInstallCard,
} from '../pwa-install';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Thẻ cài lên màn hình chính: Android dùng prompt thật, iOS hướng dẫn tay. */
export default function InstallCard() {
  const { t } = useI18n();
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(() =>
    typeof localStorage !== 'undefined' ? loadInstallDismissed(localStorage) : false,
  );
  const standalone =
    typeof window !== 'undefined' &&
    isStandaloneDisplay(
      (q) => window.matchMedia(q),
      navigator as Navigator & { standalone?: boolean },
    );
  const ios =
    typeof navigator !== 'undefined' &&
    isIosDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setPromptEvent(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (
    !shouldShowInstallCard({
      standalone,
      dismissed,
      hasNativePrompt: promptEvent !== null,
      isIos: ios,
    })
  ) {
    return null;
  }

  function dismiss() {
    saveInstallDismissed(typeof localStorage !== 'undefined' ? localStorage : null);
    setDismissed(true);
  }

  async function install() {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice.catch(() => null);
    setPromptEvent(null);
    if (choice?.outcome === 'dismissed') dismiss();
  }

  return (
    <section className="glass mt-4 rounded-3xl px-4 py-4" aria-label={t('install.title')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-50">📲 {t('install.title')}</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-300">
            {promptEvent ? t('install.androidHint') : t('install.iosSteps')}
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t('install.dismiss')}
          className="btn-ghost min-h-[44px] shrink-0 !px-3 text-sm"
        >
          ✕
        </button>
      </div>
      {promptEvent && (
        <button
          type="button"
          onClick={() => void install()}
          className="btn-primary mt-3 min-h-[48px] w-full text-sm"
        >
          {t('install.button')}
        </button>
      )}
    </section>
  );
}
