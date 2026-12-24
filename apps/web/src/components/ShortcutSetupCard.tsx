import { useI18n } from './I18nProvider';
import { auth } from '../api';

/**
 * Cài iOS Shortcuts 1 chạm (Round H4): hiện địa chỉ máy chủ của chính chủ máy,
 * nút sao chép từng URL endpoint + mã ghép nối để dán vào Phím tắt. Token
 * không bao giờ hiện dạng chữ trên màn hình — chỉ sao chép khi chủ máy bấm.
 */
export default function ShortcutSetupCard({
  serverUrl,
  onCopyText,
}: {
  serverUrl: string;
  onCopyText: (text: string) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const base = serverUrl.replace(/\/$/, '');
  const endpoints: { labelKey: 'shortcut.upload' | 'shortcut.clipboard' | 'shortcut.openUrl' | 'shortcut.camera'; path: string }[] = [
    { labelKey: 'shortcut.upload', path: '/api/shortcuts/upload' },
    { labelKey: 'shortcut.clipboard', path: '/api/shortcuts/clipboard' },
    { labelKey: 'shortcut.openUrl', path: '/api/shortcuts/open-url' },
    { labelKey: 'shortcut.camera', path: '/api/shortcuts/camera' },
  ];
  return (
    <div className="rounded-xl border border-white/12 bg-white/[0.03] p-3">
      <p className="text-sm font-semibold text-slate-100">📱 {t('shortcut.title')}</p>
      <p className="mt-1 text-xs leading-relaxed text-slate-300">{t('shortcut.hint')}</p>
      <p className="mt-2 break-all font-mono text-sm text-white">{base}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs leading-relaxed text-slate-300">
        <li>{t('shortcut.step1')}</li>
        <li>{t('shortcut.step2')}</li>
        <li>{t('shortcut.step3')}</li>
      </ol>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          className="btn-soft min-h-[44px] text-sm"
          onClick={() => void onCopyText(base)}
        >
          {t('shortcut.copyAddress')}
        </button>
        <button
          type="button"
          className="btn-soft min-h-[44px] text-sm"
          onClick={() => void onCopyText(auth.token ?? '')}
        >
          {t('shortcut.copyToken')}
        </button>
        {endpoints.map((e) => (
          <button
            key={e.path}
            type="button"
            className="btn-ghost min-h-[44px] text-left text-xs"
            onClick={() => void onCopyText(`${base}${e.path}`)}
          >
            📋 {t(e.labelKey)}
            <span className="block break-all font-mono text-[11px] text-slate-400">{e.path}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-amber-100">{t('shortcut.tokenWarn')}</p>
    </div>
  );
}
