import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { formatBytes, toVietnameseError, type ChecksumStatus, type GuestPublicInfo } from '../api';
import { ApiError, httpStatusMessage } from '../errors';
import { extractPastedFiles, planPasteImages, PASTE_IMAGE_MAX_BYTES, PASTE_IMAGE_MAX_COUNT } from '../paste-image';
import { getClientSha256MaxBytes, hashBlobIncremental } from '../sha256';
import { LanguageToggle, useI18n } from './I18nProvider';
import ThemeToggle from './ThemeToggle';
import { useToast } from './Toasts';

const GUEST_SESSION_STORAGE_KEY = 'airbridge_guest_token';

interface GuestUploadEntry {
  id: number;
  name: string;
  size: number;
  pct: number;
  state: 'preparing' | 'uploading' | 'pending' | 'accepted' | 'mismatch' | 'error';
  checksumStatus?: ChecksumStatus;
  dangerous?: boolean;
  note?: string;
}

function readInitialGuestToken(): string {
  const fromUrl = new URLSearchParams(location.search).get('token')?.trim() ?? '';
  if (fromUrl) {
    try {
      sessionStorage.setItem(GUEST_SESSION_STORAGE_KEY, fromUrl);
    } catch {
      /* trình duyệt chặn storage */
    }
    window.history.replaceState(null, '', '/guest');
    return fromUrl;
  }
  try {
    return sessionStorage.getItem(GUEST_SESSION_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function clearGuestToken(): void {
  try {
    sessionStorage.removeItem(GUEST_SESSION_STORAGE_KEY);
  } catch {
    /* bỏ qua */
  }
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return '00:00';
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function GuestApp() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [token] = useState<string>(() => readInitialGuestToken());
  const [info, setInfo] = useState<GuestPublicInfo | null>(null);
  const [initialDurationMs, setInitialDurationMs] = useState<number>(600_000);
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [senderName, setSenderName] = useState(() => {
    try { return sessionStorage.getItem('airbridge_guest_sender_name') ?? ''; } catch { return ''; }
  });
  const [textInput, setTextInput] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [uploads, setUploads] = useState<GuestUploadEntry[]>([]);

  const seqRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  // Lỗi từ server là tiếng Việt: locale vi giữ nguyên thông điệp server như
  // trước; en/zh dịch theo mã trạng thái (mất chi tiết server, không lẫn chữ).
  const guestErrorMessage = useCallback(
    (status: number, serverMessage?: string | null): string => {
      if (locale === 'vi') return httpStatusMessage(status, serverMessage);
      if (status === 401) return t('guest.errInvalidSession');
      if (status === 410) return t('guest.errExpiredSession');
      if (status === 413) return t('guest.errTooLarge');
      if (status === 429) return t('guest.errRateLimit');
      return t('guest.errGeneric', { status });
    },
    [locale, t],
  );

  const loadInfo = useCallback(async () => {
    if (!token) {
      setFatalError(t('guest.incompleteQr'));
      setLoading(false);
      return;
    }
    try {
      const res = await fetch('/api/guest/public/info', {
        headers: { 'X-Guest-Token': token },
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        data?: GuestPublicInfo;
        error?: string;
      } | null;
      if (!res.ok || !body?.ok || !body.data) {
        if (res.status === 401 || res.status === 410) {
          clearGuestToken();
        }
        setFatalError(guestErrorMessage(res.status, body?.error));
        setInfo(null);
      } else {
        setInfo(body.data);
        setInitialDurationMs((prev) => Math.max(prev, body.data?.remainingMs ?? 600_000));
        setFatalError('');
      }
    } catch {
      setFatalError(t('guest.connectFailed'));
    } finally {
      setLoading(false);
    }
  }, [token, t, guestErrorMessage]);

  useEffect(() => {
    void loadInfo();
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, [loadInfo]);

  const remainingMs = info ? Math.max(0, info.expiresAt - now) : 0;
  const expired = Boolean(info && remainingMs <= 0);
  const isUrgent = Boolean(info && remainingMs > 0 && remainingMs <= 120_000);
  const progressPct = info
    ? Math.max(0, Math.min(100, Math.round((remainingMs / Math.max(1, initialDurationMs)) * 100)))
    : 0;

  async function sendOneFile(file: File): Promise<void> {
    if (!token || !info || expired) return;
    const id = ++seqRef.current;
    const hashCap = getClientSha256MaxBytes();

    setUploads((prev) => [
      { id, name: file.name, size: file.size, pct: 0, state: file.size <= hashCap ? 'preparing' : 'uploading' },
      ...prev,
    ]);

    let expectedSha256: string | undefined;
    if (file.size <= hashCap) {
      try {
        expectedSha256 = await hashBlobIncremental(file, {
          onProgress: (hashed, total) => {
            const pct = total > 0 ? Math.min(20, Math.round((hashed / total) * 20)) : 20;
            setUploads((prev) => prev.map((x) => (x.id === id ? { ...x, pct, state: 'preparing' } : x)));
          },
        });
      } catch {
        expectedSha256 = undefined;
      }
    }

    setUploads((prev) => prev.map((x) => (x.id === id ? { ...x, state: 'uploading' } : x)));

    await new Promise<void>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/guest/public/upload');
      xhr.setRequestHeader('X-Guest-Token', token);
      if (senderName.trim()) xhr.setRequestHeader('X-Guest-Sender', encodeURIComponent(senderName.trim().slice(0, 48)));
      if (expectedSha256) xhr.setRequestHeader('X-Expected-Sha256', expectedSha256);

      xhr.upload.onprogress = (e) => {
        const total = e.lengthComputable && e.total > 0 ? e.total : file.size;
        const pct = total > 0 ? Math.min(99, Math.round((e.loaded / total) * 100)) : 50;
        setUploads((prev) => prev.map((x) => (x.id === id ? { ...x, pct } : x)));
      };

      xhr.onload = () => {
        let body: {
          ok?: boolean;
          error?: string;
          data?: {
            status?: 'pending' | 'accepted';
            note?: string;
            checksumStatus?: ChecksumStatus;
            items?: { checksumStatus?: ChecksumStatus; dangerous?: boolean }[];
            files?: { checksumStatus?: ChecksumStatus }[];
          };
        } | null = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          /* không phải JSON */
        }

        if (xhr.status === 401 || xhr.status === 410) {
          clearGuestToken();
          setFatalError(guestErrorMessage(xhr.status, body?.error));
          setUploads((prev) =>
            prev.map((x) =>
              x.id === id ? { ...x, state: 'error', note: guestErrorMessage(xhr.status, body?.error) } : x,
            ),
          );
          resolve();
          return;
        }

        if (xhr.status === 422 && body?.data?.checksumStatus === 'mismatch') {
          setUploads((prev) =>
            prev.map((x) =>
              x.id === id
                ? {
                    ...x,
                    pct: 100,
                    state: 'mismatch',
                    checksumStatus: 'mismatch',
                    note: t('guest.mismatchNote'),
                  }
                : x,
            ),
          );
          toast(t('guest.mismatchToast', { name: file.name }), 'error');
          resolve();
          return;
        }

        if (xhr.status >= 200 && xhr.status < 300 && body?.ok && body.data) {
          const isPending = body.data.status === 'pending';
          const firstItem = body.data.items?.[0];
          const firstFile = body.data.files?.[0];
          const cs = firstItem?.checksumStatus ?? firstFile?.checksumStatus ?? (expectedSha256 ? 'verified' : 'unverified');
          setUploads((prev) =>
            prev.map((x) =>
              x.id === id
                ? {
                    ...x,
                    pct: 100,
                    state: isPending ? 'pending' : 'accepted',
                    checksumStatus: cs,
                    dangerous: firstItem?.dangerous,
                    note: isPending ? t('guest.pendingNote') : t('guest.acceptedNote'),
                  }
                : x,
            ),
          );
          toast(
            isPending
              ? t('guest.pendingToast', { name: file.name })
              : t('guest.acceptedToast', { name: file.name }),
            'ok',
          );
          void loadInfo();
          resolve();
          return;
        }

        const errMsg = guestErrorMessage(xhr.status, body?.error);
        setUploads((prev) => prev.map((x) => (x.id === id ? { ...x, state: 'error', note: errMsg } : x)));
        toast(errMsg, 'error');
        resolve();
      };

      xhr.onerror = () => {
        const msg = t('guest.wifiLost');
        setUploads((prev) => prev.map((x) => (x.id === id ? { ...x, state: 'error', note: msg } : x)));
        toast(msg, 'error');
        resolve();
      };

      const form = new FormData();
      form.append('file', file);
      xhr.send(form);
    });
  }

  // Dán ảnh từ clipboard (r5): đi đường upload khách cũ nên giữ nguyên giới hạn phiên
  // (số file/tổng dung lượng/duyệt của chủ PC); trần hiệu lực là min(trần ảnh dán, giới hạn khách).
  useEffect(() => {
    if (!info || expired || fatalError) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = extractPastedFiles(e.clipboardData);
      if (files.length === 0) return;
      e.preventDefault();
      const remainingFiles = Math.max(0, info.limits.maxFiles - info.usage.filesCount);
      if (remainingFiles === 0) {
        toast(t('guest.pasteFull'), 'error');
        return;
      }
      const plan = planPasteImages(files, {
        maxBytes: Math.min(PASTE_IMAGE_MAX_BYTES, info.limits.maxFileBytes),
        maxCount: Math.min(PASTE_IMAGE_MAX_COUNT, remainingFiles),
        locale,
      });
      if (plan.rejected.length > 0) {
        const first = plan.rejected[0]!;
        toast(
          t('guest.pasteRejected', { name: first.name, reason: first.reason }) +
            (plan.rejected.length > 1
              ? t('guest.pasteRejectedMore', { count: plan.rejected.length - 1 })
              : ''),
          'error',
        );
      }
      if (plan.accepted.length > 0) {
        toast(t('guest.pasteSending', { count: plan.accepted.length }), 'info');
        void (async () => {
          for (const file of plan.accepted) await sendOneFile(file);
        })();
      }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
    // sendOneFile dùng info/token hiện tại; đăng ký lại khi info đổi (sau mỗi lần gửi).
  }, [info, expired, fatalError, toast, t, locale]);

  async function handleFilesChosen(list: FileList | null) {
    if (!list || list.length === 0) return;
    for (const file of [...list]) {
      await sendOneFile(file);
    }
  }

  async function handleSendText(e: FormEvent) {
    e.preventDefault();
    const trimmed = textInput.trim();
    if (!trimmed || !token || sendingText || expired) return;
    setSendingText(true);
    try {
      const res = await fetch('/api/guest/public/text', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Guest-Token': token,
        },
        body: JSON.stringify({ text: textInput, senderName: senderName.trim().slice(0, 48) || undefined }),
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        data?: { status?: string; note?: string };
      } | null;
      if (!res.ok || !body?.ok) {
        if (res.status === 401 || res.status === 410) {
          clearGuestToken();
          setFatalError(guestErrorMessage(res.status, body?.error));
        }
        throw new ApiError(guestErrorMessage(res.status, body?.error), { status: res.status });
      }
      setTextInput('');
      toast(
        body.data?.status === 'pending' ? t('guest.textPendingToast') : t('guest.textAcceptedToast'),
        'ok',
      );
      void loadInfo();
    } catch (err) {
      toast(
        locale === 'vi'
          ? toVietnameseError(err, t('guest.textSendFailed'))
          : err instanceof ApiError
            ? err.message
            : t('guest.textSendFailed'),
        'error',
      );
    } finally {
      setSendingText(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 pb-12 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="glass rounded-3xl px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <img src="/icons/icon.png" alt="" className="h-10 w-10 shrink-0 rounded-2xl" />
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold leading-tight text-slate-50">
                AirBridge VN <span className="text-cyan-300">{t('guest.titleSuffix')}</span>
              </h1>
              <p className="truncate text-xs text-slate-300">
                {info ? t('guest.sendTo', { name: info.serverName }) : t('guest.noApp')}
              </p>
            </div>
          </div>
          {info && !expired && (
            <div
              className={`shrink-0 rounded-2xl border px-3 py-1.5 text-center font-mono ${
                isUrgent
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                  : 'border-cyan-400/45 bg-cyan-500/15 text-cyan-100'
              }`}
              aria-label={t('guest.remainingLabel', { time: formatCountdown(remainingMs) })}
            >
              <span className="block text-[10px] font-sans uppercase tracking-wide opacity-85">{t('guest.remaining')}</span>
              <span className="text-base font-extrabold leading-none">{formatCountdown(remainingMs)}</span>
            </div>
          )}
        </div>

        {info && !expired && (
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                isUrgent ? 'bg-amber-400' : 'bg-blue-500'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
        <ThemeToggle className="mt-3" />
        <LanguageToggle className="mt-3" />
      </header>

      {loading && (
        <p className="mt-10 text-center text-sm text-slate-300">{t('guest.opening')}</p>
      )}

      {!loading && (fatalError || expired) && (
        <section role="alert" className="glass mt-5 rounded-[2rem] border-amber-400/40 p-6 text-center">
          <div className="text-4xl">⏰</div>
          <h2 className="mt-3 text-lg font-bold text-slate-50">
            {expired ? t('guest.expiredTitle') : t('guest.invalidTitle')}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-200">
            {expired
              ? t('guest.expiredBody')
              : fatalError}
          </p>
        </section>
      )}

      {!loading && info && !fatalError && !expired && (
        <>
          <section className="glass mt-4 rounded-[2rem] p-5">
            <h2 className="text-lg font-bold text-slate-50">{t('guest.sendFileTitle')}</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-300">
              {info.limits.requireApproval
                ? t('guest.sendFileApproval')
                : t('guest.sendFileDirect')}
            </p>
            <p className="mt-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-50">
              {t('guest.sessionPrefix')} <strong>{info.sessionLabel}</strong>
            </p>
            <label className="mt-3 block text-sm font-medium text-slate-100">
              {t('guest.senderLabel')}
              <input
                type="text"
                maxLength={48}
                className="field mt-1.5 text-sm"
                placeholder={t('guest.senderPlaceholder')}
                value={senderName}
                onChange={(e) => {
                  setSenderName(e.target.value);
                  try { sessionStorage.setItem('airbridge_guest_sender_name', e.target.value); } catch { /* bỏ qua */ }
                }}
              />
            </label>
            <p className="mt-1.5 text-xs text-slate-300">{t('guest.senderHint')}</p>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                void handleFilesChosen(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              hidden
              onChange={(e) => {
                void handleFilesChosen(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-primary mt-4 min-h-[52px] w-full text-base"
            >
              {t('guest.chooseFile')}
            </button>
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="btn-soft mt-2.5 w-full text-sm"
            >
              {t('guest.chooseLibrary')}
            </button>

            <p className="mt-3 text-xs text-slate-300">
              {t('guest.usage', { sent: info.usage.filesCount, max: info.limits.maxFiles, size: formatBytes(info.limits.maxFileBytes) })}
            </p>
            <p className="mt-1 text-xs text-cyan-200">
              {t('guest.pasteHint')}
            </p>

            {uploads.length > 0 && (
              <ul className="mt-4 space-y-2.5">
                {uploads.map((u) => (
                  <li key={u.id} className="rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate font-medium text-slate-100">{u.name}</span>
                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                          u.state === 'accepted'
                            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                            : u.state === 'pending'
                              ? 'border-amber-400/40 bg-amber-500/15 text-amber-100'
                              : u.state === 'mismatch' || u.state === 'error'
                                ? 'border-rose-400/45 bg-rose-500/15 text-rose-100'
                                : 'border-sky-400/40 bg-sky-500/15 text-sky-100'
                        }`}
                      >
                        {u.state === 'preparing'
                          ? t('guest.statePreparing')
                          : u.state === 'uploading'
                            ? `⬆️ ${u.pct}%`
                            : u.state === 'pending'
                              ? t('guest.statePending')
                              : u.state === 'accepted'
                                ? t('guest.stateAccepted')
                                : u.state === 'mismatch'
                                  ? t('guest.stateMismatch')
                                  : t('guest.stateError')}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full rounded-full transition-all ${
                          u.state === 'error' || u.state === 'mismatch'
                            ? 'bg-rose-400'
                            : u.state === 'pending'
                              ? 'bg-amber-400'
                              : u.state === 'accepted'
                                ? 'bg-emerald-400'
                                : 'bg-blue-500'
                        }`}
                        style={{ width: `${u.state === 'error' ? 100 : u.pct}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-300">
                      {formatBytes(u.size)}
                      {u.checksumStatus === 'verified' && ` · ${t('guest.verified')}`}
                      {u.note ? ` · ${u.note}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="glass mt-4 rounded-[2rem] p-5">
            <h2 className="text-lg font-bold text-slate-50">{t('guest.sendTextTitle')}</h2>
            <form onSubmit={(e) => void handleSendText(e)} className="mt-3 space-y-3">
              <textarea
                rows={3}
                maxLength={20000}
                className="field resize-y text-sm"
                placeholder={t('guest.textPlaceholder')}
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
              />
              <button
                type="submit"
                disabled={!textInput.trim() || sendingText}
                className="btn-soft w-full font-semibold"
              >
                {sendingText ? t('guest.sending') : t('guest.sendText')}
              </button>
            </form>
          </section>
        </>
      )}

      <footer className="mt-6 space-y-1.5 text-center text-xs leading-relaxed text-slate-400">
        <p>{t('guest.footerLock')}</p>
        <p>{t('guest.footerWifi')}</p>
      </footer>
    </div>
  );
}
