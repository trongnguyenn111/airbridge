import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useI18n } from './I18nProvider';
import {
  api,
  toVietnameseError,
  type CreatedDownloadLink,
  type PublicDownloadLink,
} from '../api';

/**
 * Link tải cho khách (Round H3, chỉ desktop/chủ PC): tạo link hết hạn cho
 * đúng file này, copy/QR để gửi khách, thu hồi bất cứ lúc nào.
 */
export default function DownloadLinkPanel({
  inboxId,
  onCopyText,
}: {
  inboxId: string;
  onCopyText: (text: string) => void;
}) {
  const { t } = useI18n();
  const [ttl, setTtl] = useState(15);
  const [maxDownloads, setMaxDownloads] = useState(3);
  const [created, setCreated] = useState<CreatedDownloadLink | null>(null);
  const [qr, setQr] = useState('');
  const [links, setLinks] = useState<PublicDownloadLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function refresh() {
    try {
      const all = await api.downloadLinks();
      setLinks(all.filter((l) => l.inboxId === inboxId && !l.revoked && !l.expired));
    } catch {
      /* panel phụ, lỗi tải danh sách không chặn việc khác */
    }
  }

  useEffect(() => {
    void refresh();
  }, [inboxId]);

  async function create() {
    setBusy(true);
    setError('');
    try {
      const link = await api.createDownloadLink(inboxId, ttl, maxDownloads);
      setCreated(link);
      setQr(await QRCode.toDataURL(link.url, { width: 220, margin: 1 }).catch(() => ''));
      await refresh();
    } catch (e) {
      setError(toVietnameseError(e, t('dlLink.error')));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    try {
      await api.revokeDownloadLink(id);
      if (created?.id === id) {
        setCreated(null);
        setQr('');
      }
      await refresh();
    } catch (e) {
      setError(toVietnameseError(e, t('dlLink.error')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-2xl border border-cyan-400/30 bg-cyan-500/[0.06] px-4 py-3">
      <span className="block text-sm font-semibold text-slate-100">{t('dlLink.title')}</span>
      <span className="mt-0.5 block text-xs leading-relaxed text-slate-300">{t('dlLink.hint')}</span>
      <div className="mt-3 flex flex-wrap items-end gap-2.5">
        <label className="text-xs text-slate-300">
          {t('dlLink.ttl')}
          <select
            className="field mt-1 min-h-[44px] text-sm"
            value={ttl}
            onChange={(e) => setTtl(Number(e.target.value))}
          >
            <option value={5}>5</option>
            <option value={15}>15</option>
            <option value={60}>60</option>
            <option value={360}>360</option>
            <option value={1440}>1440</option>
          </select>
        </label>
        <label className="text-xs text-slate-300">
          {t('dlLink.maxDownloads')}
          <select
            className="field mt-1 min-h-[44px] text-sm"
            value={maxDownloads}
            onChange={(e) => setMaxDownloads(Number(e.target.value))}
          >
            <option value={1}>1</option>
            <option value={3}>3</option>
            <option value={5}>5</option>
            <option value={10}>10</option>
          </select>
        </label>
        <button
          type="button"
          className="btn-primary min-h-[44px] text-sm"
          disabled={busy}
          onClick={() => void create()}
        >
          {t('dlLink.create')}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-amber-100">
          {error}
        </p>
      )}
      {created && (
        <div className="mt-3 flex flex-wrap items-start gap-3">
          {qr && <img src={qr} alt={t('dlLink.qrAlt')} className="h-28 w-28 rounded-xl bg-white p-1" />}
          <div className="min-w-0 flex-1">
            <p className="break-all text-xs text-cyan-100">{created.url}</p>
            <p className="mt-1 text-xs text-slate-300">
              {t('dlLink.expires', {
                time: new Date(created.expiresAt).toLocaleTimeString(),
                count: String(created.maxDownloads),
              })}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-soft min-h-[44px] !px-3.5 text-sm"
                onClick={() => onCopyText(created.url)}
              >
                {t('common.copy')}
              </button>
              <button
                type="button"
                className="btn-danger min-h-[44px] !px-3.5 text-sm"
                disabled={busy}
                onClick={() => void revoke(created.id)}
              >
                {t('dlLink.revoke')}
              </button>
            </div>
          </div>
        </div>
      )}
      {links.length > 0 && (
        <ul className="mt-3 space-y-1.5 text-xs text-slate-300">
          {links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {t('dlLink.active', {
                  time: new Date(l.expiresAt).toLocaleTimeString(),
                  left: String(l.downloadsLeft),
                })}
              </span>
              <button
                type="button"
                className="btn-ghost min-h-[44px] !px-3 text-xs text-rose-200"
                disabled={busy}
                onClick={() => void revoke(l.id)}
              >
                {t('dlLink.revoke')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
