import { useState } from 'react';
import { useI18n } from './I18nProvider';
import { WifiIcon, GlobeIcon, SendIcon, InboxIcon, CheckIcon } from './icons';

const STORAGE_KEY = 'airbridge.quickstart.dismissed.v1';

type QuickStartCardProps = {
  variant: 'desktop' | 'mobile';
};

export default function QuickStartCard({ variant }: QuickStartCardProps) {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (dismissed) return null;

  const headingId = `quickstart-title-${variant}`;
  const steps =
    variant === 'desktop'
      ? ([
          { Icon: WifiIcon, labelKey: 'quickstart.desktopStep1' },
          { Icon: GlobeIcon, labelKey: 'quickstart.desktopStep2' },
          { Icon: InboxIcon, labelKey: 'quickstart.desktopStep3' },
        ] as const)
      : ([
          { Icon: GlobeIcon, labelKey: 'quickstart.mobileStep1' },
          { Icon: SendIcon, labelKey: 'quickstart.mobileStep2' },
          { Icon: CheckIcon, labelKey: 'quickstart.mobileStep3' },
        ] as const);

  function handleDismiss() {
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // Ignore storage failures; dismiss for this session only.
    }
    setDismissed(true);
  }

  return (
    <section className="glass quickstart-card mt-4 rounded-3xl p-4 sm:p-5" aria-labelledby={headingId}>
      <div className="flex items-start justify-between gap-3">
        <h2 id={headingId} className="text-lg font-bold text-slate-50">
          {t('quickstart.title')}
        </h2>
        <button
          type="button"
          className="btn-ghost text-xs"
          onClick={handleDismiss}
          aria-label={t('quickstart.dismiss')}
        >
          {t('quickstart.dismiss')}
        </button>
      </div>
      <ol className="mt-3 grid gap-2.5 sm:grid-cols-3">
        {steps.map(({ Icon, labelKey }, index) => (
          <li key={labelKey} className="quickstart-step flex items-start gap-3 rounded-2xl p-3 text-sm leading-relaxed text-slate-200">
            <span className="step-badge shrink-0 bg-blue-600 text-on-accent" aria-hidden="true">
              {index + 1}
            </span>
            <span className="min-w-0">
              <Icon className="mb-1.5 h-5 w-5 text-blue-300" />
              <span className="block">{t(labelKey)}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
