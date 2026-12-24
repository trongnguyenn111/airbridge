import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  api, auth, ChecksumMismatchError, createFolderBatch, downloadFileWithProgress, formatBytes, formatTime,
  isNetworkError, isUnauthorizedError, toVietnameseError,
  TransferCancelledError, uploadCamera, uploadFileWithResume, wsUrl,
  type AirBridgeSettings, type ChecksumStatus, type ClipItem, type FileItem, type InboxItem,
  type PlatformCapabilities, type ResumableUploadProgress, type Status, type WsEvent,
} from '../api';
import {
  appendTransferHistory, clearTransferHistory, loadTransferHistory, TRANSFER_HISTORY_KEY,
  type TransferChecksumStatus, type TransferDirection, type TransferHistoryEntry, type TransferStatus,
} from '../history';
import {
  collectDroppedEntries, entriesFromFolderInput, planFolderUpload, supportsFolderPicker,
  type FolderFileEntry,
} from '../folder';
import {
  estimateOptimizedBytes, IMAGE_OPTIMIZE_PRESETS, isOptimizableImage, loadImageOptimizeMode,
  optimizeImageFile, presetForMode, probeImageDimensions, saveImageOptimizeMode, summarizeEstimates,
  type ImageOptimizeMode,
} from '../image-optimize';
import { isExpiredPinError } from '../pairing';
import { extractPastedFiles, planPasteImages } from '../paste-image';
import { decideBootstrapSession, defaultDeviceName, loadSavedMobileTab, saveMobileTab, type MobileTab } from '../session';
import { matchDesktopShortcut } from '../shortcuts';
import { formatEta, formatSpeed, matchesClipSearch, sentVsSavedLabel } from '../transfer';
import { createReconnectingWs, type ReconnectingWsHandle, type WsConnStatus } from '../ws';
import { aggregateTransfer, runParallelQueue, type QueueWorkerResult } from '../upload-queue';
import InstallCard from './InstallCard';
import QuickStartCard from './QuickStartCard';
import { ClipboardAutoSyncCard, useClipboardAutoSync } from './ClipboardAutoSync';
import { useWakeLock } from './useWakeLock';
import ShortcutSetupCard from './ShortcutSetupCard';
import FilePreviewModal from './FilePreviewModal';
import { LanguageToggle, useI18n } from './I18nProvider';
import type { MessageKey } from '../i18n';
import ThemeToggle from './ThemeToggle';
import { useToast } from './Toasts';
import TransferHistorySection from './TransferHistorySection';
import WsStatusBadge, { useRetryCountdown } from './WsStatusBadge';
import { ClipboardIcon, InboxIcon, LinkIcon, RemoteIcon, SendIcon } from './icons';
import type { ComponentType } from 'react';

const DiagnosticsSection = lazy(() => import('./DiagnosticsSection'));
const RemoteControlSection = lazy(() => import('./RemoteControlSection'));
const SmartInboxSection = lazy(() => import('./SmartInboxSection'));

type Tab = MobileTab;
type UploadState = 'queued' | 'uploading' | 'verifying' | 'done' | 'mismatch' | 'cancelled' | 'error';

interface UploadJob {
  id: number;
  name: string;
  size: number;
  loaded: number;
  pct: number;
  speedBps: number;
  etaSec: number | null;
  state: UploadState;
  checksumStatus?: ChecksumStatus;
  statusNote?: string;
  resumedCount?: number;
  error?: string;
  warning?: string;
  /** Chỉ true khi server xác nhận ghi xong (receipt) — mới hiện "Đã lưu trên PC". */
  savedOnPc?: boolean;
  savedPath?: string;
  convertedName?: string;
  duplicateOf?: string;
  dangerous?: boolean;
  /** Đường dẫn trong thư mục gửi lên (r4), hiển thị để thấy cấu trúc từng file. */
  relativePath?: string;
}

interface StagedFile {
  id: number;
  file: File;
  /** Ảnh chụp bằng nút Chụp: gửi qua /api/camera như cũ sau khi nén (nếu nén được). */
  camera?: boolean;
  /** Kích thước pixel gốc; undefined = đang đọc, null = trình duyệt không giải mã được. */
  dims?: { width: number; height: number } | null;
}

interface DownloadJob {
  loaded: number;
  total: number;
  pct: number;
  speedBps: number;
  etaSec: number | null;
  state: 'downloading' | 'done' | 'cancelled' | 'error';
  error?: string;
  statusNote?: string;
}

const TABS: { id: Tab; Icon: ComponentType<{ className?: string }>; labelKey: MessageKey }[] = [
  { id: 'send', Icon: SendIcon, labelKey: 'tab.send' },
  { id: 'files', Icon: InboxIcon, labelKey: 'tab.inbox' },
  { id: 'clip', Icon: ClipboardIcon, labelKey: 'tab.clip' },
  { id: 'link', Icon: LinkIcon, labelKey: 'tab.link' },
  { id: 'remote', Icon: RemoteIcon, labelKey: 'tab.remote' },
];

export default function MobileApp() {
  const { t } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(() =>
    auth.token
      ? {
          paired: true,
          deviceName: auth.deviceName ?? undefined,
          serverName: auth.serverName ?? undefined,
        }
      : null,
  );
  const [paired, setPaired] = useState<boolean | null>(null);
  const [sessionNotice, setSessionNotice] = useState('');
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [wsStatus, setWsStatus] = useState<WsConnStatus>({ state: 'connecting', attempt: 0, nextRetryAt: null });
  const [tab, setTab] = useState<Tab>(() => loadSavedMobileTab());

  const [pin, setPin] = useState(() => new URLSearchParams(location.search).get('pair')?.replace(/\D/g, '').slice(0, 6) ?? '');
  const [deviceName, setDeviceName] = useState(
    auth.deviceName ?? defaultDeviceName(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
  );
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState('');

  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const [cameraUploading, setCameraUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [files, setFiles] = useState<FileItem[] | null>(null);
  const [inboxItems, setInboxItems] = useState<InboxItem[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxError, setInboxError] = useState('');
  const [capabilities, setCapabilities] = useState<PlatformCapabilities | null>(null);
  const [serverSettings, setServerSettings] = useState<AirBridgeSettings | null>(null);
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [downloads, setDownloads] = useState<Record<string, DownloadJob>>({});
  const [transferHistory, setTransferHistory] = useState<TransferHistoryEntry[]>(() => loadTransferHistory());
  const [clipText, setClipText] = useState('');
  const [clipQuery, setClipQuery] = useState('');
  const [clipItems, setClipItems] = useState<ClipItem[]>([]);
  const clipboardAutoSync = useClipboardAutoSync(clipItems[0]?.text);
  const [linkUrl, setLinkUrl] = useState('');
  const [incomingFromPc, setIncomingFromPc] = useState<FileItem | null>(null);
  // Nén ảnh tùy chọn (r7): mặc định giữ gốc; chọn mức nén thì file chờ ở staging
  // để xem dung lượng ước tính trước khi bấm gửi.
  const [imageMode, setImageMode] = useState<ImageOptimizeMode>(() => loadImageOptimizeMode());
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [optimizing, setOptimizing] = useState(false);

  const isLocalhostHost =
    typeof location !== 'undefined' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

  const jobSeq = useRef(0);
  const jobFilesRef = useRef<Map<number, File>>(new Map());
  // File thuộc lần gửi thư mục nào (r4): giữ tới khi gửi xong để Gửi lại vẫn đúng cấu trúc.
  const jobFolderRef = useRef<Map<number, { relativePath: string; folderBatchId: string }>>(new Map());
  // Ảnh dán từ clipboard (r5): giữ kind tới khi gửi xong để Gửi lại vẫn bị ép trần ảnh dán.
  const jobKindRef = useRef<Map<number, 'paste'>>(new Map());
  // Gửi lại 1 chạm từ lịch sử: chỉ giữ tham chiếu File trong phiên này (không lưu nội dung,
  // không qua localStorage). Tải lại trang là trình duyệt không cho đọc lại file cũ -> nút tự ẩn.
  const historyFilesRef = useRef<Map<string, File>>(new Map());
  const [resendableHistoryIds, setResendableHistoryIds] = useState<ReadonlySet<string>>(new Set());
  const pendingQueueRef = useRef<number[]>([]);
  const queueRunningRef = useRef(false);
  const queuePausedRef = useRef(false);
  const processQueueRef = useRef<() => Promise<void>>(async () => {});
  const activeUploadAbortsRef = useRef<Map<number, AbortController>>(new Map());
  const downloadAbortsRef = useRef<Map<string, AbortController>>(new Map());
  const wsRef = useRef<ReconnectingWsHandle | null>(null);
  const pendingFocusClipSearchRef = useRef(false);

  const pinInputRef = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const clipInputRef = useRef<HTMLTextAreaElement>(null);
  const clipSearchRef = useRef<HTMLInputElement>(null);

  const retryWaitSec = useRetryCountdown(wsStatus.state === 'reconnecting' ? wsStatus.nextRetryAt : null);

  useEffect(() => {
    if (!confirmUnpair) return;
    const t = setTimeout(() => setConfirmUnpair(false), 8000);
    return () => clearTimeout(t);
  }, [confirmUnpair]);

  const recordTransfer = useCallback(
    (
      fileName: string,
      direction: TransferDirection,
      size: number,
      txStatus: TransferStatus,
      checksumStatus?: TransferChecksumStatus,
      opts?: { savedOnPc?: boolean; savedPath?: string; file?: File; sha256?: string; deviceName?: string },
    ) => {
      const next = appendTransferHistory({
        fileName,
        direction,
        size,
        status: txStatus,
        ...(checksumStatus ? { checksumStatus } : {}),
        ...(opts?.savedOnPc ? { savedOnPc: true } : {}),
        ...(opts?.savedPath ? { savedPath: opts.savedPath } : {}),
        ...(opts?.sha256 ? { sha256: opts.sha256 } : {}),
        ...(opts?.deviceName ? { deviceName: opts.deviceName } : {}),
      });
      setTransferHistory(next);
      const entryId = next[0]?.id;
      if (entryId && direction === 'upload' && opts?.file) {
        const cache = historyFilesRef.current;
        cache.set(entryId, opts.file);
        // Trần 20 file giữ trong phiên để không phình bộ nhớ trên điện thoại.
        while (cache.size > 20) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          cache.delete(oldest);
        }
        setResendableHistoryIds(new Set(cache.keys()));
      }
    },
    [],
  );

  const handleClearHistory = useCallback(() => {
    clearTransferHistory();
    historyFilesRef.current.clear();
    setResendableHistoryIds(new Set());
    setTransferHistory([]);
    toast('Đã xóa lịch sử truyền', 'ok');
  }, [toast]);

  const handleAuthLoss = useCallback(
    (reason = 'Thiết bị đã bị ngắt ghép đôi trên PC. Hãy quét lại mã QR hoặc nhập PIN mới.') => {
      for (const ctrl of activeUploadAbortsRef.current.values()) ctrl.abort();
      activeUploadAbortsRef.current.clear();
      for (const ctrl of downloadAbortsRef.current.values()) ctrl.abort();
      downloadAbortsRef.current.clear();
      pendingQueueRef.current.length = 0;
      queuePausedRef.current = false;
      setQueuePaused(false);
      setPreviewFile(null);
      setConfirmUnpair(false);
      auth.clear();
      setPaired(false);
      setStatus(null);
      setSessionNotice(reason);
      toast(reason, 'error');
    },
    [toast],
  );

  const loadFiles = useCallback(async () => {
    try { setFiles(await api.files()); }
    catch (e) {
      if (isUnauthorizedError(e)) {
        handleAuthLoss(toVietnameseError(e));
      }
    }
  }, [handleAuthLoss]);

  const loadInbox = useCallback(async () => {
    setInboxLoading(true);
    try {
      const res = await api.inbox();
      setInboxItems(res.items ?? []);
      setCapabilities(res.capabilities ?? null);
      setServerSettings(res.settings ?? null);
      setInboxError('');
    } catch (e) {
      if (isUnauthorizedError(e)) {
        handleAuthLoss(toVietnameseError(e));
        return;
      }
      setInboxError(toVietnameseError(e, 'Không tải được Hộp thư PC. Kiểm tra Wi-Fi rồi bấm Thử tải lại.'));
    } finally {
      setInboxLoading(false);
    }
  }, [handleAuthLoss]);

  const loadSettingsState = useCallback(async () => {
    try {
      const info = await api.settings();
      setServerSettings(info.settings);
      if (info.capabilities) setCapabilities(info.capabilities);
    } catch (e) {
      if (isUnauthorizedError(e)) {
        handleAuthLoss(toVietnameseError(e));
      }
    }
  }, [handleAuthLoss]);

  const loadClip = useCallback(async () => {
    try { setClipItems((await api.clipboard()).items ?? []); }
    catch (e) {
      if (isUnauthorizedError(e)) {
        handleAuthLoss(toVietnameseError(e));
      }
    }
  }, [handleAuthLoss]);

  const copyText = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Đã sao chép', 'ok');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? 'Đã sao chép' : 'Trình duyệt chặn tự sao chép — hãy chạm giữ đoạn chữ để sao chép tay', ok ? 'ok' : 'error');
    }
  }, [toast]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === TRANSFER_HISTORY_KEY || e.key === null) {
        setTransferHistory(loadTransferHistory());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = matchDesktopShortcut(e, { hasOpenModal: Boolean(previewFile) });
      if (action === 'close-modal') {
        e.preventDefault();
        setPreviewFile(null);
      } else if (action === 'focus-clipboard-search' && paired) {
        e.preventDefault();
        if (tab === 'clip') {
          clipSearchRef.current?.focus();
          clipSearchRef.current?.select();
        } else {
          pendingFocusClipSearchRef.current = true;
          setTab('clip');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paired, previewFile, tab]);

  useEffect(() => {
    saveMobileTab(tab);
    if (tab === 'clip' && pendingFocusClipSearchRef.current) {
      pendingFocusClipSearchRef.current = false;
      clipSearchRef.current?.focus();
      clipSearchRef.current?.select();
    }
  }, [tab]);

  useEffect(() => {
    const hasToken = Boolean(auth.token);
    if (!hasToken) { setPaired(false); return; }
    let cancelled = false;
    api.status()
      .then((s) => {
        if (cancelled) return;
        const decision = decideBootstrapSession(true, { ok: true, status: s });
        if (decision.clearAuth) auth.clear();
        if (decision.status) {
          setStatus(decision.status);
          auth.saveServerName(decision.status.serverName);
        } else {
          setStatus(null);
        }
        if (decision.notice) setSessionNotice(decision.notice);
        setPaired(decision.paired);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const decision = decideBootstrapSession(true, { ok: false, error: err });
        if (decision.clearAuth) {
          auth.clear();
          setStatus(null);
        }
        if (decision.notice) setSessionNotice(decision.notice);
        setPaired(decision.paired);
      });
    return () => { cancelled = true; };
  }, []);

  const hasActiveTransfer = useMemo(
    () =>
      cameraUploading ||
      jobs.some((j) => j.state === 'uploading' || j.state === 'verifying') ||
      Object.values(downloads).some((d) => d.state === 'downloading'),
    [cameraUploading, jobs, downloads],
  );
  useEffect(() => {
    if (!hasActiveTransfer) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasActiveTransfer]);

  useEffect(() => {
    const dlAborts = downloadAbortsRef.current;
    return () => {
      for (const ctrl of activeUploadAbortsRef.current.values()) ctrl.abort();
      activeUploadAbortsRef.current.clear();
      for (const ctrl of dlAborts.values()) ctrl.abort();
      dlAborts.clear();
    };
  }, []);

  useEffect(() => {
    if (!paired) return;
    const handle = createReconnectingWs({
      getUrl: wsUrl,
      onStatus: setWsStatus,
      onOpen: ({ reconnected }) => {
        api.status()
          .then((s) => {
            if (!s.paired) {
              handleAuthLoss('Phiên ghép đôi đã bị thu hồi trên PC. Hãy ghép đôi lại bằng mã PIN mới.');
              return;
            }
            setStatus(s);
            auth.saveServerName(s.serverName);
          })
          .catch((err: unknown) => {
            if (isUnauthorizedError(err)) handleAuthLoss(toVietnameseError(err));
          });
        void loadFiles();
        void loadInbox();
        void loadClip();
        void loadSettingsState();
        if (reconnected) {
          toast('🟢 Đã nối lại với máy tính', 'ok');
          if (queuePausedRef.current && pendingQueueRef.current.length > 0) {
            queuePausedRef.current = false;
            setQueuePaused(false);
            void processQueueRef.current();
          }
        }
      },
      onUnauthorized: () => {
        handleAuthLoss('Thiết bị đã bị thu hồi ghép đôi trên PC. Hãy ghép đôi lại bằng mã PIN mới.');
      },
      onMessage: (raw) => {
        let msg: WsEvent;
        try { msg = JSON.parse(raw) as WsEvent; } catch { return; }
        if (msg.type === 'revoke') {
          handleAuthLoss('Thiết bị đã bị thu hồi ghép đôi trên PC. Hãy ghép đôi lại bằng mã PIN mới.');
        } else if (msg.type === 'clipboard') {
          const text = String(msg.item?.text ?? '');
          const from = msg.item?.from ? String(msg.item.from) : 'máy tính';
          const preview = text.length > 70 ? `${text.slice(0, 70)}…` : text;
          toast(
            `📋 Chữ mới từ ${from}: ${preview}`,
            'ok',
            text ? { label: 'Sao chép', onClick: () => void copyText(text) } : undefined,
          );
          if (text) {
            setClipItems((prev) => {
              if (prev[0]?.text === text) return prev;
              return [{ text, from, at: msg.item?.at ?? new Date().toISOString(), source: msg.item?.source }, ...prev].slice(0, 50);
            });
          }
          void loadClip();
        } else if (msg.type === 'inbox-deleted' && msg.ids) {
          const gone = new Set(msg.ids);
          setInboxItems((prev) => prev.filter((x) => !gone.has(x.id)));
          void loadFiles();
        } else if (msg.type === 'inbox' && msg.item) {
          const incoming = msg.item;
          setInboxItems((prev) => {
            const idx = prev.findIndex((x) => x.id === incoming.id);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = incoming;
              return copy;
            }
            return [incoming, ...prev].slice(0, 300);
          });
        } else if (msg.type === 'upload') {
          toast(`📥 PC đã nhận: ${String(msg.file?.name ?? '')}`, 'ok');
          void loadFiles();
          void loadInbox();
        } else if (msg.type === 'send-to-device' && msg.file) {
          const sentFile = msg.file;
          setIncomingFromPc(sentFile);
          toast(`📤 PC vừa gửi: ${sentFile.name} (${formatBytes(sentFile.size)})`, 'ok');
          void loadFiles();
          void loadInbox();
        } else if (msg.type === 'settings' && msg.settings) {
          setServerSettings(msg.settings);
        } else if (msg.type === 'pairing') {
          if (msg.device?.id && msg.device.id === auth.deviceId) return;
          toast(`🔗 Thiết bị mới vừa ghép đôi: ${msg.device?.name ?? 'thiết bị khác'}`, 'ok');
        }
      },
    });
    wsRef.current = handle;
    return () => {
      handle.close();
      wsRef.current = null;
    };
  }, [paired, loadClip, loadFiles, loadInbox, loadSettingsState, copyText, handleAuthLoss, toast]);

  useEffect(() => {
    if (!paired) return;
    if (tab === 'files') {
      void loadInbox();
      void loadFiles();
    }
    if (tab === 'clip') void loadClip();
    if (tab === 'remote') void loadSettingsState();
  }, [paired, tab, loadFiles, loadInbox, loadClip, loadSettingsState]);

  async function onPair(e: FormEvent) {
    e.preventDefault();
    setPairError(''); setSessionNotice(''); setPairing(true);
    try {
      const { token, deviceId } = await api.pair(pin, deviceName.trim());
      auth.save(token, deviceId, deviceName.trim());
      window.history.replaceState(null, '', location.pathname);
      const nextStatus: Status = await api.status().catch(() => ({ paired: true, deviceName: deviceName.trim() }));
      setStatus(nextStatus);
      auth.saveServerName(nextStatus.serverName);
      setPaired(true);
      toast('Ghép đôi thành công! Bạn có thể gửi file ngay 🎉', 'ok');
    } catch (err) {
      setPairError(toVietnameseError(err, 'Ghép đôi chưa thành công — hãy kiểm tra lại 6 số PIN trên PC.'));
    } finally { setPairing(false); }
  }

  const updateJobProgress = useCallback((jobId: number, m: ResumableUploadProgress) => {
    setJobs((prev) =>
      prev.map((x) =>
        x.id === jobId
          ? {
              ...x,
              state: m.phase === 'verifying' ? 'verifying' : 'uploading',
              checksumStatus: m.phase === 'verifying' ? 'verifying' : x.checksumStatus,
              loaded: m.loaded,
              pct: m.pct,
              speedBps: m.speedBps,
              etaSec: m.etaSec,
              resumedCount: m.resumedCount,
              statusNote: m.statusNote,
            }
          : x,
      ),
    );
  }, []);

  // Round C: tối đa 3 file gửi song song, mỗi file giữ nguyên resumable riêng.
  const uploadOne = useCallback(async (jobId: number): Promise<QueueWorkerResult> => {
        const file = jobFilesRef.current.get(jobId);
        if (!file) return 'continue';
        const folder = jobFolderRef.current.get(jobId);
        const jobKind = jobKindRef.current.get(jobId);
        const displayName = folder?.relativePath ?? file.name;

        const controller = new AbortController();
        activeUploadAbortsRef.current.set(jobId, controller);

        setJobs((prev) =>
          prev.map((x) =>
            x.id === jobId
              ? {
                  ...x,
                  state: 'uploading',
                  checksumStatus: undefined,
                  statusNote: undefined,
                  loaded: 0,
                  pct: 0,
                  speedBps: 0,
                  etaSec: null,
                  error: undefined,
                  warning: undefined,
                }
              : x,
          ),
        );

        try {
          const result = await uploadFileWithResume(
            file,
            (metrics) => updateJobProgress(jobId, metrics),
            controller.signal,
            folder,
            jobKind,
          );
          const savedFiles = result.files;
          const convError = savedFiles.find((f) => f.conversionError)?.conversionError;
          const converted = savedFiles.find((f) => f.convertedFrom)?.name;
          const dupOf = savedFiles.find((f) => f.isDuplicate && f.duplicateOf)?.duplicateOf;
          const isDangerous = savedFiles.some((f) => f.dangerous);
          jobFilesRef.current.delete(jobId);
          jobFolderRef.current.delete(jobId);
          jobKindRef.current.delete(jobId);
          setJobs((prev) =>
            prev.map((x) =>
              x.id === jobId
                ? {
                    ...x,
                    loaded: x.size,
                    pct: 100,
                    etaSec: 0,
                    state: 'done',
                    savedOnPc: result.savedOnPc,
                    savedPath: result.savedPath,
                    checksumStatus: result.checksumStatus,
                    resumedCount: result.resumedCount,
                    statusNote: result.clientHashSkipped
                      ? 'File rất lớn: bỏ qua kiểm tra trên điện thoại để tiết kiệm pin (PC vẫn kiểm tra)'
                      : undefined,
                    warning: convError,
                    convertedName: converted,
                    duplicateOf: dupOf,
                    dangerous: isDangerous,
                  }
                : x,
            ),
          );
          // Chỉ nói "Đã lưu trên PC" khi server xác nhận ghi xong (receipt); chưa có xác nhận
          // thì nói thẳng là đã gửi nhưng chưa xác nhận, không báo thành công quá tay.
          if (!result.savedOnPc) {
            toast(`Đã gửi ${displayName} — chưa có xác nhận đã lưu trên PC, hãy kiểm tra Hộp thư PC`, 'info');
          } else if (convError) {
            toast(`Đã lưu trên PC: ${displayName} (chưa đổi sang JPG được, ảnh gốc vẫn giữ nguyên)`, 'info');
          } else if (dupOf) {
            toast(`Đã lưu trên PC: ${displayName} (trùng nội dung với ${dupOf} — vẫn giữ cả 2 bản)`, 'info');
          } else if (result.resumedCount > 0) {
            toast(
              `Đã lưu trên PC: ${displayName} (tự gửi tiếp sau khi rớt mạng${result.checksumStatus === 'verified' ? ' · file nguyên vẹn' : ''})`,
              'ok',
            );
          } else {
            toast(
              `Đã lưu trên PC: ${displayName}${result.checksumStatus === 'verified' ? ' · đã kiểm tra file nguyên vẹn' : ''}`,
              'ok',
            );
          }
          recordTransfer(displayName, 'upload', file.size, 'done', result.checksumStatus, {
            savedOnPc: result.savedOnPc,
            savedPath: result.savedPath,
            file,
            sha256: result.sha256,
            deviceName: 'Máy tính',
          });
        } catch (err) {
          if (err instanceof TransferCancelledError) {
            setJobs((prev) =>
              prev.map((x) =>
                x.id === jobId
                  ? { ...x, state: 'cancelled', speedBps: 0, etaSec: null, statusNote: undefined, error: undefined }
                  : x,
              ),
            );
            recordTransfer(displayName, 'upload', file.size, 'cancelled', undefined, { file });
            toast(`Đã hủy gửi ${displayName}`, 'info');
          } else if (err instanceof ChecksumMismatchError) {
            setJobs((prev) =>
              prev.map((x) =>
                x.id === jobId
                  ? {
                      ...x,
                      state: 'mismatch',
                      checksumStatus: 'mismatch',
                      speedBps: 0,
                      etaSec: null,
                      statusNote: undefined,
                      error: 'File bị lỗi khi gửi — PC đã giữ riêng (không xóa). Hãy bấm Gửi lại.',
                    }
                  : x,
              ),
            );
            recordTransfer(displayName, 'upload', file.size, 'error', 'mismatch', { file });
            toast(`⚠️ ${displayName} bị lỗi khi gửi — hãy bấm Gửi lại`, 'error');
          } else if (isUnauthorizedError(err)) {
            const message = toVietnameseError(err);
            setJobs((prev) =>
              prev.map((x) =>
                x.id === jobId
                  ? { ...x, state: 'error', speedBps: 0, etaSec: null, statusNote: undefined, error: message }
                  : x,
              ),
            );
            recordTransfer(displayName, 'upload', file.size, 'error', undefined, { file });
            handleAuthLoss(message);
            return 'stop';
          } else {
            const message = toVietnameseError(err, 'Gửi file chưa thành công — hãy bấm Gửi lại.', 'upload');
            setJobs((prev) =>
              prev.map((x) =>
                x.id === jobId
                  ? { ...x, state: 'error', speedBps: 0, etaSec: null, statusNote: undefined, error: message }
                  : x,
              ),
            );
            recordTransfer(displayName, 'upload', file.size, 'error', undefined, { file });
            toast(`Gửi ${displayName} thất bại: ${message}`, 'error');
            if (isNetworkError(err) && pendingQueueRef.current.length > 0) {
              queuePausedRef.current = true;
              setQueuePaused(true);
              return 'pause';
            }
          }
        } finally {
          activeUploadAbortsRef.current.delete(jobId);
        }
    return 'continue';
  }, [handleAuthLoss, recordTransfer, toast, updateJobProgress]);

  const processQueue = useCallback(async () => {
    if (queueRunningRef.current || queuePausedRef.current) return;
    queueRunningRef.current = true;
    try {
      await runParallelQueue({
        takeNext: () => pendingQueueRef.current.shift(),
        isPaused: () => queuePausedRef.current,
        worker: uploadOne,
      });
    } finally {
      queueRunningRef.current = false;
      void loadFiles();
      void loadInbox();
      // File xếp hàng đúng lúc hàng đợi vừa rỗng: chạy tiếp, không để kẹt.
      if (pendingQueueRef.current.length > 0 && !queuePausedRef.current) {
        void processQueueRef.current();
      }
    }
  }, [loadFiles, loadInbox, uploadOne]);

  useEffect(() => {
    processQueueRef.current = processQueue;
  }, [processQueue]);

  function sendFiles(list: FileList | File[], kind?: 'paste') {
    const chosen = [...list];
    if (!chosen.length) return;
    // Chọn mức nén (không phải ảnh dán): giữ ở staging để xem ước tính trước gửi.
    // Giữ gốc (mặc định) và ảnh dán vẫn gửi ngay như cũ.
    if (kind !== 'paste' && imageMode !== 'original') {
      stageFiles(chosen);
      return;
    }
    enqueueFiles(chosen, kind);
  }

  function stageFiles(chosen: File[], camera = false) {
    const items: StagedFile[] = chosen.map((file) => ({ id: ++jobSeq.current, file, ...(camera ? { camera: true } : {}) }));
    setStaged((prev) => [...prev, ...items]);
    // Đọc kích thước từng ảnh tuần tự để ước tính, tránh giải mã nhiều ảnh lớn cùng lúc.
    void (async () => {
      for (const item of items) {
        const dims = isOptimizableImage(item.file) ? await probeImageDimensions(item.file) : null;
        setStaged((prev) => prev.map((x) => (x.id === item.id ? { ...x, dims } : x)));
      }
    })();
  }

  async function confirmStaged() {
    if (!staged.length || optimizing) return;
    const preset = presetForMode(imageMode);
    const items = staged;
    setStaged([]);
    if (!preset) {
      enqueueFiles(items.filter((i) => !i.camera).map((i) => i.file));
      for (const item of items.filter((i) => i.camera)) void sendCameraFile(item.file);
      return;
    }
    setOptimizing(true);
    try {
      const ready: File[] = [];
      let compressed = 0;
      let keptOriginal = 0;
      let beforeBytes = 0;
      let afterBytes = 0;
      for (const item of items) {
        let finalFile = item.file;
        if (isOptimizableImage(item.file)) {
          const result = await optimizeImageFile(item.file, preset);
          if (result.ok) {
            finalFile = result.file;
            compressed++;
            beforeBytes += item.file.size;
            afterBytes += result.file.size;
          } else {
            keptOriginal++;
          }
        }
        if (item.camera) void sendCameraFile(finalFile);
        else ready.push(finalFile);
      }
      if (ready.length) enqueueFiles(ready);
      if (compressed > 0) {
        toast(
          `🗜️ Đã nén ${compressed} ảnh: ${formatBytes(beforeBytes)} → ${formatBytes(afterBytes)}` +
            (keptOriginal > 0 ? ` · ${keptOriginal} ảnh giữ gốc (nén không nhỏ hơn hoặc trình duyệt chưa đọc được)` : ''),
          'ok',
        );
      } else if (keptOriginal > 0) {
        toast('Ảnh giữ nguyên bản gốc (nén không nhỏ hơn hoặc trình duyệt chưa đọc được định dạng này)', 'info');
      }
    } finally {
      setOptimizing(false);
    }
  }

  function enqueueFiles(chosen: File[], kind?: 'paste') {
    queuePausedRef.current = false;
    setQueuePaused(false);
    const newJobs: UploadJob[] = chosen.map((f) => {
      const id = ++jobSeq.current;
      jobFilesRef.current.set(id, f);
      if (kind) jobKindRef.current.set(id, kind);
      pendingQueueRef.current.push(id);
      return {
        id,
        name: f.name,
        size: f.size,
        loaded: 0,
        pct: 0,
        speedBps: 0,
        etaSec: null,
        state: 'queued',
      };
    });
    setJobs((j) => [...newJobs, ...j]);
    void processQueue();
  }

  async function sendCameraFile(file: File) {
    if (cameraUploading) return;
    setCameraUploading(true);
    try {
      const { files: savedFiles, savedOnPc, savedPath } = await uploadCamera(file);
      const convError = savedFiles.find((f) => f.conversionError);
      recordTransfer(file.name, 'upload', file.size, 'done', savedFiles[0]?.checksumStatus, {
        savedOnPc,
        savedPath,
        file,
        sha256: savedFiles[0]?.sha256,
        deviceName: 'Máy tính',
      });
      toast(
        !savedOnPc
          ? '📸 Đã gửi ảnh — chưa có xác nhận đã lưu trên PC'
          : convError
            ? '📸 Đã lưu ảnh gốc trên PC (chưa đổi sang JPG được)'
            : '📸 Đã lưu ảnh vừa chụp trên PC',
        convError || !savedOnPc ? 'info' : 'ok',
      );
      void loadFiles();
      void loadInbox();
    } catch (err) {
      recordTransfer(file.name, 'upload', file.size, 'error', undefined, { file });
      if (isUnauthorizedError(err)) {
        handleAuthLoss(toVietnameseError(err));
        return;
      }
      toast(toVietnameseError(err, 'Chưa gửi được ảnh vừa chụp — hãy thử lại', 'upload'), 'error');
    } finally {
      setCameraUploading(false);
    }
  }

  // Gửi cả thư mục giữ cấu trúc (r4): kiểm tra trần tại trình duyệt, khai batch để server ép trần,
  // rồi xếp hàng từng file như gửi lẻ (tiến trình + receipt "Đã lưu trên PC" theo từng file).
  async function sendFolder(rawEntries: FolderFileEntry[], truncated = false) {
    if (truncated) {
      toast('Thư mục quá nhiều file (tối đa 500 file mỗi lần gửi) — hãy chia nhỏ thư mục', 'error');
      return;
    }
    const plan = planFolderUpload(rawEntries);
    if (!plan.ok) {
      toast(plan.error, 'error');
      if (plan.rejected.length > 0) {
        const first = plan.rejected[0]!;
        toast(`Bị loại: ${first.relativePath} (${first.reason})${plan.rejected.length > 1 ? ` và ${plan.rejected.length - 1} file nữa` : ''}`, 'info');
      }
      return;
    }
    let batchId: string;
    try {
      const batch = await createFolderBatch({
        rootName: plan.rootName,
        fileCount: plan.entries.length,
        totalBytes: plan.totalBytes,
      });
      batchId = batch.batchId;
    } catch (err) {
      if (isUnauthorizedError(err)) {
        handleAuthLoss(toVietnameseError(err));
        return;
      }
      toast(toVietnameseError(err, 'PC chưa nhận khai báo thư mục — hãy thử lại', 'upload'), 'error');
      return;
    }
    queuePausedRef.current = false;
    setQueuePaused(false);
    const newJobs: UploadJob[] = plan.entries.map((entry) => {
      const id = ++jobSeq.current;
      jobFilesRef.current.set(id, entry.file);
      jobFolderRef.current.set(id, { relativePath: entry.relativePath, folderBatchId: batchId });
      pendingQueueRef.current.push(id);
      return {
        id,
        name: entry.file.name,
        relativePath: entry.relativePath,
        size: entry.file.size,
        loaded: 0,
        pct: 0,
        speedBps: 0,
        etaSec: null,
        state: 'queued',
      };
    });
    setJobs((j) => [...newJobs, ...j]);
    toast(
      `📂 Đang gửi thư mục ${plan.rootName}: ${plan.entries.length} file · ${formatBytes(plan.totalBytes)} — giữ nguyên cấu trúc trên PC`,
      'info',
    );
    if (plan.rejected.length > 0) {
      const first = plan.rejected[0]!;
      toast(
        `Bỏ qua ${plan.rejected.length} file không gửi được, vd ${first.relativePath} (${first.reason})`,
        'info',
      );
    }
    if (plan.duplicateCount > 0) {
      toast(`Bỏ qua ${plan.duplicateCount} file trùng đúng đường dẫn trong thư mục`, 'info');
    }
    void processQueue();
  }

  function resumePausedQueue() {
    queuePausedRef.current = false;
    setQueuePaused(false);
    void processQueue();
  }

  function retryAllFailedJobs() {
    const failedIds = jobs
      .filter((j) => (j.state === 'error' || j.state === 'mismatch') && jobFilesRef.current.has(j.id))
      .map((j) => j.id);
    if (failedIds.length === 0) return;
    queuePausedRef.current = false;
    setQueuePaused(false);
    for (const id of failedIds) {
      if (!pendingQueueRef.current.includes(id)) pendingQueueRef.current.push(id);
    }
    const idSet = new Set(failedIds);
    setJobs((prev) =>
      prev.map((x) =>
        idSet.has(x.id)
          ? { ...x, state: 'queued', loaded: 0, pct: 0, speedBps: 0, etaSec: null, error: undefined, warning: undefined }
          : x,
      ),
    );
    void processQueue();
  }

  function cancelUploadJob(jobId: number) {
    const active = activeUploadAbortsRef.current.get(jobId);
    if (active) {
      active.abort();
      return;
    }
    const idx = pendingQueueRef.current.indexOf(jobId);
    if (idx >= 0) {
      pendingQueueRef.current.splice(idx, 1);
      const queuedFile = jobFilesRef.current.get(jobId);
      if (queuedFile) recordTransfer(queuedFile.name, 'upload', queuedFile.size, 'cancelled');
    }
    if (pendingQueueRef.current.length === 0) {
      queuePausedRef.current = false;
      setQueuePaused(false);
    }
    setJobs((prev) =>
      prev.map((x) =>
        x.id === jobId && x.state === 'queued'
          ? { ...x, state: 'cancelled', speedBps: 0, etaSec: null }
          : x,
      ),
    );
  }

  function cancelAllUploads() {
    queuePausedRef.current = false;
    setQueuePaused(false);
    const queuedIds = new Set(pendingQueueRef.current.splice(0, pendingQueueRef.current.length));
    for (const id of queuedIds) {
      const queuedFile = jobFilesRef.current.get(id);
      if (queuedFile) recordTransfer(queuedFile.name, 'upload', queuedFile.size, 'cancelled');
    }
    setJobs((prev) =>
      prev.map((x) =>
        queuedIds.has(x.id) ? { ...x, state: 'cancelled', speedBps: 0, etaSec: null } : x,
      ),
    );
    for (const ctrl of activeUploadAbortsRef.current.values()) ctrl.abort();
  }

  function retryUploadJob(jobId: number) {
    if (!jobFilesRef.current.has(jobId)) return;
    queuePausedRef.current = false;
    setQueuePaused(false);
    if (!pendingQueueRef.current.includes(jobId)) pendingQueueRef.current.push(jobId);
    setJobs((prev) =>
      prev.map((x) =>
        x.id === jobId
          ? { ...x, state: 'queued', loaded: 0, pct: 0, speedBps: 0, etaSec: null, error: undefined, warning: undefined }
          : x,
      ),
    );
    void processQueue();
  }

  function resendFromHistory(entry: TransferHistoryEntry) {
    const file = historyFilesRef.current.get(entry.id);
    if (!file) {
      toast('File này không còn trong phiên mở trang — hãy chọn lại file để gửi', 'info');
      return;
    }
    sendFiles([file]);
    toast(`Đang gửi lại ${entry.fileName}…`, 'info');
  }

  function clearFinishedJobs() {
    setJobs((prev) => {
      const keep: UploadJob[] = [];
      for (const j of prev) {
        if (j.state === 'queued' || j.state === 'uploading' || j.state === 'verifying') keep.push(j);
        else {
          jobFilesRef.current.delete(j.id);
          jobFolderRef.current.delete(j.id);
          jobKindRef.current.delete(j.id);
        }
      }
      return keep;
    });
  }

  async function startDownload(f: FileItem) {
    const dlKey = f.relativePath ?? f.name;
    if (downloadAbortsRef.current.has(dlKey)) return;
    const controller = new AbortController();
    downloadAbortsRef.current.set(dlKey, controller);

    setDownloads((prev) => ({
      ...prev,
      [dlKey]: { loaded: 0, total: f.size, pct: 0, speedBps: 0, etaSec: null, state: 'downloading' },
    }));

    try {
      const { resumedCount, checksumStatus } = await downloadFileWithProgress(
        f,
        f.size,
        (m) => {
          setDownloads((prev) => ({
            ...prev,
            [dlKey]: {
              loaded: m.loaded,
              total: m.total,
              pct: m.pct,
              speedBps: m.speedBps,
              etaSec: m.etaSec,
              state: 'downloading',
              statusNote: m.statusNote,
            },
          }));
        },
        controller.signal,
        f.sha256,
      );
      setDownloads((prev) => ({
        ...prev,
        [dlKey]: {
          loaded: f.size,
          total: f.size,
          pct: 100,
          speedBps: prev[dlKey]?.speedBps ?? 0,
          etaSec: 0,
          state: 'done',
          statusNote: checksumStatus === 'verified' ? '✅ Đã kiểm tra file nguyên vẹn' : undefined,
        },
      }));
      recordTransfer(f.name, 'download', f.size, 'done', checksumStatus, {
        sha256: f.sha256,
        deviceName: 'Máy tính',
      });
      toast(
        resumedCount > 0
          ? `Đã tải xong ${f.name} (tự tải tiếp thành công${checksumStatus === 'verified' ? ' · file nguyên vẹn' : ''})`
          : `Đã tải xong ${f.name}${checksumStatus === 'verified' ? ' · file nguyên vẹn' : ''}`,
        'ok',
      );
    } catch (err) {
      if (err instanceof TransferCancelledError) {
        setDownloads((prev) => ({
          ...prev,
          [dlKey]: {
            loaded: prev[dlKey]?.loaded ?? 0,
            total: f.size,
            pct: prev[dlKey]?.pct ?? 0,
            speedBps: 0,
            etaSec: null,
            state: 'cancelled',
          },
        }));
        recordTransfer(f.name, 'download', f.size, 'cancelled');
        toast(`Đã hủy tải ${f.name}`, 'info');
      } else if (err instanceof ChecksumMismatchError) {
        setDownloads((prev) => ({
          ...prev,
          [dlKey]: {
            loaded: prev[dlKey]?.loaded ?? 0,
            total: f.size,
            pct: 100,
            speedBps: 0,
            etaSec: null,
            state: 'error',
            error: 'File tải về bị lỗi — hãy bấm Tải về máy lại.',
          },
        }));
        recordTransfer(f.name, 'download', f.size, 'error', 'mismatch');
        toast(`⚠️ ${f.name} bị lỗi khi tải — hãy bấm tải lại`, 'error');
      } else if (isUnauthorizedError(err)) {
        handleAuthLoss(toVietnameseError(err));
      } else {
        const message = toVietnameseError(err, 'Tải xuống chưa thành công — hãy thử lại.', 'download');
        setDownloads((prev) => ({
          ...prev,
          [dlKey]: {
            loaded: prev[dlKey]?.loaded ?? 0,
            total: f.size,
            pct: prev[dlKey]?.pct ?? 0,
            speedBps: 0,
            etaSec: null,
            state: 'error',
            error: message,
          },
        }));
        recordTransfer(f.name, 'download', f.size, 'error');
        toast(`Tải ${f.name} thất bại: ${message}`, 'error');
      }
    } finally {
      downloadAbortsRef.current.delete(dlKey);
    }
  }

  function cancelDownload(key: string) {
    downloadAbortsRef.current.get(key)?.abort();
  }

  async function handleSendInboxText(text: string) {
    try {
      const created = await api.sendInboxText({ text });
      setInboxItems((prev) => [created, ...prev.filter((x) => x.id !== created.id)].slice(0, 300));
      toast(
        created.linkSafety === 'blocked'
          ? 'Đã lưu ghi chú (liên kết không an toàn đã bị chặn mở)'
          : created.kind === 'link'
            ? 'Đã thêm liên kết vào Hộp thư PC'
            : 'Đã thêm ghi chú vào Hộp thư PC',
        created.linkSafety === 'blocked' ? 'info' : 'ok',
      );
    } catch (e) {
      if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
      toast(toVietnameseError(e, 'Không lưu được vào Hộp thư'), 'error');
    }
  }

  async function handleOpenInboxItem(item: InboxItem) {
    try {
      const res = await api.openInboxItem(item.id);
      toast(res.opened === 'link' ? 'Đã mở link trên PC 🌐' : 'Đã mở file trên PC 🖥️', 'ok');
    } catch (e) {
      if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
      toast(toVietnameseError(e, 'Không mở được trên PC'), 'error');
    }
  }

  async function handleOpenInboxFolder(item: InboxItem) {
    try {
      await api.openInboxFolder(item.id);
      toast('Đã mở thư mục chứa file trên PC 📂', 'ok');
    } catch (e) {
      if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
      toast(toVietnameseError(e, 'Không mở được thư mục trên PC'), 'error');
    }
  }

  async function handleBulkDeleteInbox(ids: string[]) {
    try {
      const result = await api.bulkDeleteInbox(ids);
      const gone = new Set(result.deleted);
      setInboxItems((prev) => prev.filter((x) => !gone.has(x.id)));
      void loadInbox();
      void loadFiles();
      return result;
    } catch (e) {
      if (isUnauthorizedError(e)) handleAuthLoss(toVietnameseError(e));
      throw new Error(toVietnameseError(e, 'Không xóa được file đã chọn'));
    }
  }

  async function handleBulkDownloadZip(ids: string[]) {
    try {
      return await api.downloadInboxZip(ids);
    } catch (e) {
      if (isUnauthorizedError(e)) handleAuthLoss(toVietnameseError(e));
      throw new Error(toVietnameseError(e, 'Không tạo được file ZIP'));
    }
  }

  async function handleSaveInboxText(item: InboxItem) {
    try {
      const res = await api.saveInboxText(item.id);
      setInboxItems((prev) => prev.map((x) => (x.id === item.id ? res.item : x)));
      toast(`Đã lưu thành file ${res.file.relativePath}`, 'ok');
      void loadFiles();
    } catch (e) {
      if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
      toast(toVietnameseError(e, 'Không lưu được file văn bản'), 'error');
    }
  }

  async function handleToggleRemote(enabled: boolean) {
    try {
      const info = await api.updateSettings({ remoteEnabled: enabled });
      setServerSettings(info.settings);
      if (info.capabilities) setCapabilities(info.capabilities);
      toast(enabled ? 'Đã bật điều khiển PC bằng iPhone' : 'Đã tắt điều khiển PC', 'ok');
    } catch (e) {
      toast(toVietnameseError(e, 'Không đổi được cài đặt'), 'error');
    }
  }

  async function doUnpair() {
    setConfirmUnpair(false);
    try {
      await api.unpair();
      toast('Đã ngắt ghép đôi với máy tính', 'ok');
    } catch {
      toast('Đã ngắt kết nối trên máy này — nếu cần hãy thu hồi thêm trên máy tính', 'info');
    }
    auth.clear();
    setPaired(false);
    setStatus(null);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault(); setDragOver(false);
    const dt = e.dataTransfer;
    void collectDroppedEntries(dt)
      .then(({ entries, truncated, sawDirectory }) => {
        if (sawDirectory || entries.some((en) => en.relativePath.includes('/'))) {
          void sendFolder(entries, truncated);
        } else {
          sendFiles(entries.map((en) => en.file));
        }
      })
      .catch(() => sendFiles(dt.files));
  }

  // Dán ảnh từ clipboard (r5): chỉ chặn sự kiện paste khi clipboard có file; dán chữ
  // vào ô nhập vẫn hoạt động như cũ. Ảnh hợp lệ vào hàng đợi gửi thường (tiến trình +
  // receipt "Đã lưu trên PC"), server ép trần 25 MB + định dạng PNG/JPEG/GIF/WebP/BMP.
  useEffect(() => {
    if (!paired) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = extractPastedFiles(e.clipboardData);
      if (files.length === 0) return;
      e.preventDefault();
      const plan = planPasteImages(files);
      if (plan.rejected.length > 0) {
        const first = plan.rejected[0]!;
        toast(
          `Không dán được ${first.name}: ${first.reason}${plan.rejected.length > 1 ? ` (và ${plan.rejected.length - 1} mục nữa)` : ''}`,
          'error',
        );
      }
      if (plan.accepted.length > 0) {
        setTab('send');
        sendFiles(plan.accepted, 'paste');
        toast(`🖼️ Đang gửi ${plan.accepted.length} ảnh vừa dán vào Hộp thư PC…`, 'info');
      }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
    // sendFiles dùng ref/setState ổn định; đăng ký lại khi trạng thái ghép đôi đổi.
  }, [paired, toast]);

  async function pasteFromDevice() {
    if (!navigator.clipboard?.readText) {
      clipInputRef.current?.focus();
      toast('Trên iPhone, hãy chạm giữ vào ô nhập phía trên rồi chọn Dán', 'info');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast('Bộ nhớ tạm trên máy này đang trống', 'info');
        return;
      }
      setClipText(text);
      clipInputRef.current?.focus();
      toast('Đã dán vào ô nhập', 'ok');
    } catch {
      clipInputRef.current?.focus();
      toast('Hãy chạm giữ vào ô nhập phía trên rồi chọn Dán', 'info');
    }
  }

  async function onSendClip() {
    if (!clipText.trim()) return;
    try {
      await api.sendClipboard(clipText);
      setClipText(''); toast('Đã gửi chữ sang PC — bạn bấm Ctrl+V trên PC để dán', 'ok'); void loadClip();
    } catch (e) {
      if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
      toast(toVietnameseError(e, 'Gửi thất bại'), 'error');
    }
  }

  async function onOpenLink(e: FormEvent) {
    e.preventDefault();
    const url = /^https?:\/\//i.test(linkUrl.trim()) ? linkUrl.trim() : `https://${linkUrl.trim()}`;
    try {
      await api.openLink(url);
      toast('Đã mở link trên trình duyệt PC 🌐', 'ok'); setLinkUrl('');
    } catch (err) {
      if (isUnauthorizedError(err)) { handleAuthLoss(toVietnameseError(err)); return; }
      toast(toVietnameseError(err, 'Không mở được link — kiểm tra lại địa chỉ web'), 'error');
    }
  }

  const queueAggregate = useMemo(() => aggregateTransfer(jobs), [jobs]);
  const transferActive =
    jobs.some((j) => j.state === 'uploading' || j.state === 'verifying') ||
    Object.values(downloads).some((d) => d.state === 'downloading');
  const wakeLockHeld = useWakeLock(transferActive);
  const queueStats = useMemo(() => {
    let uploading = 0; let queued = 0; let done = 0; let cancelled = 0; let error = 0;
    for (const j of jobs) {
      if (j.state === 'uploading' || j.state === 'verifying') uploading++;
      else if (j.state === 'queued') queued++;
      else if (j.state === 'done') done++;
      else if (j.state === 'cancelled') cancelled++;
      else if (j.state === 'error' || j.state === 'mismatch') error++;
    }
    return { uploading, queued, done, cancelled, error };
  }, [jobs]);

  // Ước tính staging (r7): tính lại khi đổi mức nén, không cần chọn file lại.
  const stagedEstimates = useMemo(() => {
    const preset = presetForMode(imageMode);
    return staged.map((item) => {
      if (!preset || !isOptimizableImage(item.file) || !item.dims) return null;
      return estimateOptimizedBytes({
        originalBytes: item.file.size, width: item.dims.width, height: item.dims.height, preset,
      });
    });
  }, [staged, imageMode]);
  const stagedSummary = useMemo(
    () => summarizeEstimates(staged.map((item, i) => ({
      originalBytes: item.file.size,
      estimatedBytes: stagedEstimates[i]?.estimatedBytes ?? null,
    }))),
    [staged, stagedEstimates],
  );

  const filteredClipItems = useMemo(
    () => clipItems.filter((item) => matchesClipSearch(item, clipQuery)),
    [clipItems, clipQuery],
  );

  return (
    <div className={`mx-auto w-full max-w-xl px-4 pt-[max(1rem,env(safe-area-inset-top))] sm:max-w-2xl ${paired ? 'pb-28' : 'pb-10'}`}>
      <header className="glass flex flex-wrap items-center justify-between gap-2 rounded-3xl px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <img src="/icons/icon.png" alt="" className="h-10 w-10 shrink-0 rounded-2xl" />
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold leading-tight text-slate-50">AirBridge</h1>
            <p className="truncate text-xs text-slate-300">
              {paired && status?.serverName ? `PC: ${status.serverName}` : t('mobile.subtitle')}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <WsStatusBadge
            status={wsStatus}
            onReconnect={() => wsRef.current?.reconnectNow()}
            unpairedLabel={paired === null ? t('mobile.checking') : !paired ? t('mobile.notPaired') : undefined}
            hideRetryButton={Boolean(paired && (wsStatus.state === 'reconnecting' || wsStatus.state === 'offline'))}
          />
          {paired && (
            <button
              type="button"
              onClick={() => setConfirmUnpair((v) => !v)}
              aria-expanded={confirmUnpair}
              className="btn-ghost !min-h-[44px] !px-2.5 text-xs text-slate-300"
            >
              {t('mobile.unpair')}
            </button>
          )}
        </div>
        <ThemeToggle className="basis-full" />
        <LanguageToggle className="basis-full" />
      </header>

      <InstallCard />

      <QuickStartCard variant="mobile" />

      {paired && confirmUnpair && (
        <div role="alert" className="mt-3 rounded-2xl border border-amber-400/45 bg-amber-500/12 p-4 text-sm text-amber-100">
          <p className="font-semibold">{t('mobile.unpairTitle')}</p>
          <p className="mt-1 text-xs text-amber-100/90">
            {t('mobile.unpairBody')}
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => void doUnpair()} className="btn-warn flex-1 text-sm">
              {t('mobile.unpairConfirm')}
            </button>
            <button type="button" onClick={() => setConfirmUnpair(false)} className="btn-soft flex-1 text-sm">
              {t('mobile.keep')}
            </button>
          </div>
        </div>
      )}

      {paired && (wsStatus.state === 'reconnecting' || wsStatus.state === 'offline') && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 text-sm text-amber-100"
        >
          <span>
            {wsStatus.state === 'offline'
              ? t('mobile.offlineBanner')
              : retryWaitSec !== null && retryWaitSec > 0
                ? t('mobile.reconnectBanner', { sec: retryWaitSec })
                : t('mobile.reconnectingBanner')}
          </span>
          <button
            type="button"
            onClick={() => wsRef.current?.reconnectNow()}
            className="btn-warn !rounded-xl !px-3.5 text-sm"
          >
            {t('ws.reconnectNow')}
          </button>
        </div>
      )}

      {paired === null && <p className="mt-10 text-center text-sm text-slate-300">{t('mobile.checkingConnection')}</p>}

      {paired === false && (
        <section className="glass mt-5 rounded-[2rem] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold text-slate-50">{t('pair.mobileTitle')}</h2>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                pin.length === 6
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                  : 'border-white/15 bg-white/8 text-slate-200'
              }`}
            >
              {pin.length === 6 ? t('pair.ready') : t('pair.threeSteps')}
            </span>
          </div>

          {sessionNotice && (
            <div role="status" className="mt-3 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 text-sm leading-relaxed text-amber-100">
              ℹ️ {sessionNotice}
            </div>
          )}

          <ol className="mt-4 space-y-2.5 rounded-2xl border border-white/12 bg-white/[0.04] p-4 text-sm leading-relaxed text-slate-200">
            <li className="flex items-start gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500/25 text-xs font-bold text-sky-100">1</span>
              <span>{t('pair.mobileStep1')}</span>
            </li>
            <li className="flex items-start gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500/25 text-xs font-bold text-sky-100">2</span>
              <span>{t('pair.mobileStep2')}</span>
            </li>
            <li className="flex items-start gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500/25 text-xs font-bold text-sky-100">3</span>
              <span>{t('pair.mobileStep3')}</span>
            </li>
          </ol>

          <form onSubmit={onPair} className="mt-5 space-y-4">
            <div>
              <label htmlFor="pin" className="mb-1.5 block text-sm font-medium text-slate-200">{t('pair.pinLabel')}</label>
              <input ref={pinInputRef} id="pin" className="field text-center text-3xl font-bold tracking-[.4em]"
                inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                placeholder="••••••" value={pin} required
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
            </div>
            <div>
              <label htmlFor="device-name" className="mb-1.5 block text-sm font-medium text-slate-200">{t('pair.deviceNameLabel')}</label>
              <input id="device-name" className="field text-base" maxLength={40} required
                value={deviceName} onChange={(e) => setDeviceName(e.target.value)} />
            </div>
            {pairError && (
              <div role="alert" className="rounded-2xl border border-rose-400/45 bg-rose-500/12 px-4 py-3.5 text-sm text-rose-100">
                <p>{pairError}</p>
                {isExpiredPinError(pairError) && (
                  <div className="mt-2.5 space-y-2 border-t border-rose-400/25 pt-2.5 text-sm text-amber-100">
                    <p>{t('pair.expiredHint')}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setPin('');
                        setPairError('');
                        pinInputRef.current?.focus();
                      }}
                      className="btn-warn !rounded-xl text-sm"
                    >
                      {t('pair.clearPin')}
                    </button>
                  </div>
                )}
              </div>
            )}
            <button className="btn-primary min-h-[52px] w-full text-base" disabled={pairing || pin.length !== 6}>
              {pairing ? t('pair.pairing') : t('pair.pairNow')}
            </button>
          </form>
          <p className="mt-4 text-center text-xs text-slate-300">
            {t('pair.tip')}
          </p>
        </section>
      )}

      {paired && (
        <>
          {incomingFromPc && (
            <div
              role="status"
              className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-cyan-400/45 bg-cyan-500/15 px-4 py-3 text-sm text-cyan-50"
            >
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t('mobile.incomingTitle')}</p>
                <p className="truncate text-xs text-cyan-100">
                  {incomingFromPc.name} ({formatBytes(incomingFromPc.size)})
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = incomingFromPc;
                    setIncomingFromPc(null);
                    setTab('files');
                    void startDownload(target);
                  }}
                  className="min-h-[44px] rounded-xl bg-cyan-400 px-3.5 text-sm font-semibold text-black transition hover:bg-cyan-300"
                >
                  ⬇ Tải ngay
                </button>
                <button
                  type="button"
                  aria-label="Đóng thông báo file mới"
                  onClick={() => setIncomingFromPc(null)}
                  className="btn-ghost !min-h-[44px] !px-3 text-sm"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {tab === 'send' && (
            <section
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              className={`glass mt-4 rounded-[2rem] p-5 transition ${dragOver ? 'border-sky-400 bg-sky-500/10' : ''}`}
            >
              <h2 className="text-xl font-bold text-slate-50">{t('mobile.sendTitle')}</h2>
              <p className="mt-1 text-sm text-slate-300">
                Gửi ảnh gốc, video hoặc tài liệu thẳng sang thư mục máy tính. Đứt mạng tự gửi tiếp.
              </p>

              <input ref={fileInput} type="file" multiple hidden
                onChange={(e) => { if (e.target.files) sendFiles(e.target.files); e.target.value = ''; }} />
              <input
                ref={(el) => {
                  folderInput.current = el;
                  // webkitdirectory chưa có trong type React chuẩn: gắn thuộc tính trực tiếp.
                  el?.setAttribute('webkitdirectory', '');
                }}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files) void sendFolder(entriesFromFolderInput(e.target.files));
                  e.target.value = '';
                }}
              />
              <input ref={photoInput} type="file" accept="image/*,video/*" multiple hidden
                onChange={(e) => { if (e.target.files) sendFiles(e.target.files); e.target.value = ''; }} />
              <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file || cameraUploading) return;
                  // Chọn mức nén: chụp xong xem ước tính rồi mới gửi; giữ gốc: gửi ngay như cũ.
                  if (imageMode !== 'original') stageFiles([file], true);
                  else void sendCameraFile(file);
                }} />

              {/* Nén ảnh tùy chọn (r7): mặc định giữ gốc, gửi ngay như cũ */}
              <div className="mt-4">
                <p className="text-sm font-semibold text-slate-100">🗜️ Ảnh JPG/HEIC khi gửi</p>
                <div className="mt-2 grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Mức nén ảnh khi gửi">
                  {([{ mode: 'original' as const, label: 'Giữ gốc' }, ...IMAGE_OPTIMIZE_PRESETS]).map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      role="radio"
                      aria-checked={imageMode === opt.mode}
                      onClick={() => { setImageMode(opt.mode); saveImageOptimizeMode(opt.mode); }}
                      className={`min-h-[44px] rounded-xl border px-1 text-xs font-semibold transition ${
                        imageMode === opt.mode
                          ? 'border-sky-400 bg-sky-500/25 text-sky-50'
                          : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  {imageMode === 'original'
                    ? 'Giữ nguyên ảnh gốc (mặc định) — chọn file là gửi ngay.'
                    : `${presetForMode(imageMode)?.hint} · chọn ảnh xong xem dung lượng ước tính rồi mới gửi. ` +
                      'Bản nén là JPG, mất thông tin EXIF/vị trí; ảnh gốc trên điện thoại không đổi. ' +
                      'Video, PNG và file khác vẫn gửi gốc.'}
                </p>
              </div>

              {/* Một hành động chính rõ nhất */}
              <button
                type="button"
                className="btn-primary mt-5 min-h-[56px] w-full text-base"
                onClick={() => fileInput.current?.click()}
              >
                📁 Chọn file hoặc ảnh để gửi
              </button>

              {/* Ba nút phụ gọn bên dưới */}
              <div className="mt-3 grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  className="btn-soft min-h-[48px] text-sm"
                  onClick={() => photoInput.current?.click()}
                >
                  🖼️ Thư viện ảnh
                </button>
                <button
                  type="button"
                  className="btn-soft min-h-[48px] text-sm"
                  onClick={() => {
                    if (!supportsFolderPicker()) {
                      toast('Trình duyệt này chưa hỗ trợ chọn thư mục — hãy kéo-thả thư mục vào khung này hoặc chọn từng file', 'info');
                      return;
                    }
                    folderInput.current?.click();
                  }}
                >
                  📂 Chọn thư mục
                </button>
                <button
                  type="button"
                  className="btn-soft min-h-[48px] text-sm"
                  disabled={cameraUploading}
                  onClick={() => cameraInput.current?.click()}
                >
                  {cameraUploading ? '📸 Đang gửi…' : '📸 Chụp gửi ngay'}
                </button>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-slate-300">
                Gửi thư mục giữ nguyên cấu trúc thư mục con trên PC (kéo-thả thư mục vào khung này cũng được):
                tối đa 500 file, tổng 8 GB, sâu tối đa 8 cấp mỗi lần gửi; thư mục rỗng không được tạo lại.
                Ảnh HEIC (thường từ iPhone) tự tạo thêm bản JPG trên PC để mở dễ hơn, ảnh gốc vẫn giữ nguyên.
              </p>

              {staged.length > 0 && (
                <div className="mt-4 rounded-2xl border border-sky-400/40 bg-sky-500/10 px-4 py-3">
                  <p className="text-sm font-semibold text-sky-50">
                    Chờ gửi ({staged.length} file): {formatBytes(stagedSummary.originalBytes)}
                    {stagedSummary.savedBytes > 0 &&
                      ` → ước tính ${formatBytes(stagedSummary.estimatedBytes)} (giảm ~${stagedSummary.savedPct}%)`}
                  </p>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-200">
                    {staged.map((item, i) => {
                      const est = stagedEstimates[i];
                      const optimizable = isOptimizableImage(item.file);
                      return (
                        <li key={item.id} className="flex items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate">
                            {item.camera ? '📸 ' : ''}{item.file.name} · {formatBytes(item.file.size)}
                            {optimizable && item.dims === undefined && ' · đang đọc kích thước…'}
                            {optimizable && item.dims === null && ' · trình duyệt chưa đọc được, sẽ gửi gốc'}
                            {est && (est.likelySmaller
                              ? ` → ~${formatBytes(est.estimatedBytes)} (${est.width}×${est.height})`
                              : ' · nén có thể không nhỏ hơn, sẽ giữ gốc nếu vậy')}
                            {!optimizable && ' · gửi gốc'}
                          </span>
                          <button
                            type="button"
                            aria-label={`Bỏ ${item.file.name} khỏi danh sách chờ gửi`}
                            onClick={() => setStaged((prev) => prev.filter((x) => x.id !== item.id))}
                            className="btn-ghost !min-h-[44px] shrink-0 !px-2.5 text-xs"
                          >
                            ✕
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 text-xs text-slate-400">
                    Dung lượng nén là ước tính; bản nén chỉ được gửi khi thật sự nhỏ hơn gốc, không thì tự gửi gốc.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      disabled={optimizing}
                      onClick={() => void confirmStaged()}
                      className="btn-primary min-h-[48px] flex-1 text-sm"
                    >
                      {optimizing ? '🗜️ Đang nén ảnh…' : `📤 Gửi ${staged.length} file`}
                    </button>
                    <button
                      type="button"
                      disabled={optimizing}
                      onClick={() => setStaged([])}
                      className="btn-ghost min-h-[48px] px-4 text-sm"
                    >
                      Hủy
                    </button>
                  </div>
                </div>
              )}

              {queuePaused && queueStats.queued > 0 && (
                <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 text-sm text-amber-100">
                  <span>⏸️ Tạm dừng do mất mạng — còn {queueStats.queued} file đang chờ, sẽ tự gửi tiếp khi nối lại.</span>
                  <button
                    type="button"
                    onClick={resumePausedQueue}
                    className="btn-warn !rounded-xl text-sm"
                  >
                    ▶ Tiếp tục
                  </button>
                </div>
              )}

              {jobs.length > 0 && (
                <div className="mt-5 border-t border-white/10 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-200">
                    <span className="font-semibold">
                      Đang xử lý ({jobs.length} file)
                      {queueStats.done > 0 && ` · ${queueStats.done} xong`}
                      {queueStats.error > 0 && ` · ${queueStats.error} lỗi`}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {queueStats.error > 0 && (
                        <button
                          type="button"
                          onClick={retryAllFailedJobs}
                          className="btn-soft !rounded-xl !px-3 text-xs"
                        >
                          ↻ Gửi lại lỗi
                        </button>
                      )}
                      {(queueStats.uploading > 0 || queueStats.queued > 0) && (
                        <button
                          type="button"
                          onClick={cancelAllUploads}
                          className="btn-danger !rounded-xl !px-3 text-xs"
                        >
                          Hủy tất cả
                        </button>
                      )}
                      {(queueStats.done > 0 || queueStats.cancelled > 0 || queueStats.error > 0) && (
                        <button
                          type="button"
                          onClick={clearFinishedJobs}
                          className="btn-ghost !rounded-xl !px-3 text-xs"
                        >
                          Dọn danh sách
                        </button>
                      )}
                    </div>
                  </div>

                  {transferActive && (
                    <p role="status" className="mt-2 text-xs text-slate-300">
                      {wakeLockHeld ? t('wakeLock.active') : t('wakeLock.hint')}
                    </p>
                  )}
                  {queueAggregate.activeCount > 0 && (
                    <p role="status" className="mt-2 text-xs text-slate-300">
                      {t('queue.aggregate', {
                        count: String(queueAggregate.activeCount),
                        speed: formatSpeed(queueAggregate.speedBps),
                        eta: queueAggregate.etaSec === null ? '…' : formatEta(queueAggregate.etaSec),
                      })}
                    </p>
                  )}

                  <ul className="mt-3 space-y-3">
                    {jobs.map((j) => {
                      const badge =
                        j.state === 'uploading'
                          ? {
                              text: j.pct >= 100 ? `⏳ ${sentVsSavedLabel('sent-waiting-pc')}` : `⬆️ ${j.pct}%`,
                              cls: 'bg-sky-500/20 text-sky-100 border-sky-400/35',
                            }
                          : j.state === 'verifying'
                            ? { text: `⏳ ${sentVsSavedLabel('sent-waiting-pc')}`, cls: 'bg-cyan-500/20 text-cyan-100 border-cyan-400/35' }
                            : j.state === 'queued'
                              ? { text: '⏳ Đang chờ', cls: 'bg-white/10 text-slate-200 border-white/15' }
                              : j.state === 'done'
                                ? j.savedOnPc
                                  ? {
                                      text:
                                        j.checksumStatus === 'verified'
                                          ? '✅ Đã lưu trên PC · Nguyên vẹn'
                                          : sentVsSavedLabel('saved-on-pc'),
                                      cls: 'bg-emerald-500/20 text-emerald-100 border-emerald-400/35',
                                    }
                                  : {
                                      text: `⚠️ ${sentVsSavedLabel('sent-unconfirmed')}`,
                                      cls: 'bg-amber-500/20 text-amber-100 border-amber-400/45',
                                    }
                                : j.state === 'mismatch'
                                  ? { text: '⚠️ File bị lỗi', cls: 'bg-amber-500/20 text-amber-100 border-amber-400/45' }
                                  : j.state === 'cancelled'
                                    ? { text: 'Đã hủy', cls: 'bg-amber-500/15 text-amber-100 border-amber-400/35' }
                                    : { text: '⚠️ Gửi lỗi', cls: 'bg-rose-500/20 text-rose-100 border-rose-400/40' };
                      const barClass =
                        j.state === 'error' || j.state === 'mismatch'
                          ? 'bg-amber-400'
                          : j.state === 'cancelled'
                            ? 'bg-amber-400/75'
                            : j.state === 'done'
                              ? 'bg-emerald-400'
                              : j.state === 'verifying'
                                ? 'bg-cyan-400'
                                : 'bg-blue-500';

                      return (
                        <li key={j.id} className="rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span className="min-w-0 flex-1 truncate font-medium text-slate-50" title={j.relativePath ?? j.name}>
                              {j.relativePath ? `📂 ${j.relativePath}` : j.name}
                            </span>
                            <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge.cls}`}>
                              {badge.text}
                            </span>
                          </div>

                          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                            <div
                              className={`h-full rounded-full transition-all duration-150 ${barClass}`}
                              style={{ width: `${j.state === 'error' || j.state === 'mismatch' ? 100 : j.pct}%` }}
                            />
                          </div>

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                            <span>
                              {j.state === 'uploading'
                                ? `${formatBytes(j.loaded)} / ${formatBytes(j.size)}`
                                : formatBytes(j.size)}
                              {j.state === 'done' && j.checksumStatus === 'verified' ? ' · Đã kiểm tra file nguyên vẹn' : ''}
                              {j.state === 'done' && j.savedOnPc && j.savedPath ? ` · ${j.savedPath}` : ''}
                            </span>
                            {j.state === 'uploading' && (
                              <span className={j.statusNote ? 'text-amber-200' : 'text-sky-200'}>
                                {j.statusNote ?? `${formatSpeed(j.speedBps)} · ${formatEta(j.etaSec)}`}
                              </span>
                            )}
                            {j.state === 'verifying' && (
                              <span className="text-cyan-200">Đã gửi hết — PC đang kiểm tra và ghi file…</span>
                            )}
                            {j.state === 'done' && j.convertedName && (
                              <span className="text-emerald-200">+ bản JPG: {j.convertedName}</span>
                            )}
                            {j.state === 'done' && j.duplicateOf && (
                              <span className="text-amber-200">♻️ Trùng nội dung với {j.duplicateOf}</span>
                            )}
                          </div>

                          {j.state === 'done' && j.statusNote && (
                            <p className="mt-1.5 text-xs text-slate-300">{j.statusNote}</p>
                          )}
                          {j.dangerous && (
                            <p className="mt-1.5 text-xs text-amber-200">
                              ⚠️ File chương trình — đã gắn cảnh báo an toàn trong Hộp thư PC.
                            </p>
                          )}
                          {j.warning && <p className="mt-1.5 text-xs text-amber-200">⚠️ Chưa đổi sang JPG được (vẫn giữ ảnh gốc).</p>}
                          {j.error && <p className="mt-1.5 text-xs text-rose-200">{j.error}</p>}

                          {((j.state === 'uploading' || j.state === 'verifying' || j.state === 'queued') ||
                            ((j.state === 'cancelled' || j.state === 'error' || j.state === 'mismatch') && jobFilesRef.current.has(j.id))) && (
                            <div className="mt-2.5 flex justify-end">
                              {(j.state === 'uploading' || j.state === 'verifying' || j.state === 'queued') && (
                                <button
                                  type="button"
                                  onClick={() => cancelUploadJob(j.id)}
                                  className="btn-danger !rounded-xl !px-3.5 text-sm"
                                >
                                  ✕ Hủy gửi
                                </button>
                              )}
                              {(j.state === 'cancelled' || j.state === 'error' || j.state === 'mismatch') && jobFilesRef.current.has(j.id) && (
                                <button
                                  type="button"
                                  onClick={() => retryUploadJob(j.id)}
                                  className="btn-soft !rounded-xl !px-4 text-sm"
                                >
                                  ↻ Gửi lại
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>
          )}

          {tab === 'files' && (
            <Suspense fallback={<p role="status" className="mt-4 text-sm text-slate-300">{t('common.loading')}</p>}>
            <SmartInboxSection
              mode="mobile"
              className="mt-4"
              items={inboxItems}
              loading={inboxLoading}
              error={inboxError}
              capabilities={capabilities}
              settings={serverSettings}
              canEditSettings={isLocalhostHost}
              onRefresh={() => {
                void loadInbox();
                void loadFiles();
              }}
              onGoToSend={() => setTab('send')}
              onSendText={handleSendInboxText}
              onCopyText={(t) => void copyText(t)}
              onOpenItem={handleOpenInboxItem}
              onOpenFolder={handleOpenInboxFolder}
              onSaveText={handleSaveInboxText}
              onBulkDelete={handleBulkDeleteInbox}
              onBulkDownloadZip={handleBulkDownloadZip}
              onPreviewFile={(f) => setPreviewFile(f)}
              onDownloadFile={(f) => void startDownload(f)}
              onCancelDownload={cancelDownload}
              downloads={downloads}
              fallbackFiles={files}
            />
            </Suspense>
          )}

          {tab === 'clip' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold text-slate-50">{t('mobile.clipTitle')}</h2>
              <p className="mt-1 text-sm text-slate-300">
                Gửi đoạn chữ sang PC để dán ngay bằng Ctrl+V, hoặc lấy chữ vừa sao chép trên PC về iPhone.
              </p>
              <p className="mt-1 text-sm text-cyan-200">
                🖼️ Dán ảnh cũng được: sao chép ảnh rồi dán (Ctrl+V / chạm giữ → Dán) ở bất kỳ tab nào — ảnh vào Hộp thư PC như file ảnh (PNG/JPEG/GIF/WebP/BMP, tối đa 25 MB/ảnh, 10 ảnh/lần).
              </p>

              <ClipboardAutoSyncCard {...clipboardAutoSync} />

              <label htmlFor="clip-text" className="mb-1.5 mt-4 block text-sm font-medium text-slate-200">
                Nội dung gửi sang PC
              </label>
              <textarea ref={clipInputRef} id="clip-text" className="field resize-y text-sm" rows={3}
                placeholder="Nhập hoặc dán chữ cần gửi sang máy tính…" value={clipText}
                onChange={(e) => setClipText(e.target.value)} />

              <button
                type="button"
                className="btn-primary mt-3 min-h-[48px] w-full text-base"
                disabled={!clipText.trim()}
                onClick={() => void onSendClip()}
              >
                📤 Gửi chữ sang PC
              </button>

              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <button type="button" className="btn-soft text-sm" onClick={() => void pasteFromDevice()}>
                  📋 Dán nhanh
                </button>
                <button type="button" className="btn-soft text-sm" onClick={() => void (async () => {
                  try { const r = await api.pullClipboard(); toast(r.changed ? 'Đã lấy chữ mới từ PC — chạm vào mục bên dưới để sao chép' : 'PC chưa có chữ mới', 'ok'); void loadClip(); }
                  catch (e) {
                    if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
                    toast(toVietnameseError(e, 'Không lấy được chữ từ PC'), 'error');
                  }
                })()}>
                  ⬇ Lấy từ PC
                </button>
              </div>

              <div className="mt-5 flex items-center justify-between gap-2 border-t border-white/10 pt-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-100">Gần đây ({clipItems.length})</h3>
                  <p className="text-xs text-slate-300">Chạm vào một mục để sao chép ngay.</p>
                </div>
                <button type="button" className="btn-ghost !px-3 text-sm" onClick={() => void loadClip()} aria-label="Làm mới danh sách chữ">
                  ↻
                </button>
              </div>

              {clipItems.length > 0 && (
                <div className="relative mt-2.5">
                  <input
                    ref={clipSearchRef}
                    type="search"
                    aria-label="Tìm đoạn chữ gần đây"
                    className="field !py-2.5 !pr-12 text-sm"
                    placeholder="🔍 Tìm nhanh (không cần dấu)…"
                    value={clipQuery}
                    onChange={(e) => setClipQuery(e.target.value)}
                  />
                  {clipQuery && (
                    <button
                      type="button"
                      aria-label="Xóa từ khóa tìm kiếm"
                      onClick={() => setClipQuery('')}
                      className="absolute right-1.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-sm text-slate-300 hover:bg-white/10 hover:text-white"
                    >
                      ✕
                    </button>
                  )}
                </div>
              )}

              {clipItems.length === 0 && (
                <p className="mt-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-sm text-slate-300">
                  Chưa có chữ nào được đồng bộ. Nhập chữ ở trên rồi bấm <strong>Gửi chữ sang PC</strong>, hoặc bấm <strong>Lấy từ PC</strong>.
                </p>
              )}
              {clipItems.length > 0 && filteredClipItems.length === 0 && (
                <p className="mt-3 text-sm text-slate-300">Không thấy mục nào khớp “{clipQuery}”.</p>
              )}
              <ul className="mt-3 space-y-2.5">
                {filteredClipItems.map((item, i) => (
                  <li key={`${String(item.at)}-${i}`}>
                    <button onClick={() => void copyText(item.text)}
                      className="min-h-[52px] w-full rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3 text-left transition hover:bg-white/10 active:scale-[.99]">
                      <span className="block whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-100">{item.text}</span>
                      <span className="mt-1 block text-xs text-slate-300">
                        {item.from ? `${item.from} · ` : ''}{formatTime(item.at)} · chạm để sao chép
                      </span>
                    </button>
                  </li>
                ))}
              </ul>

              {/* Phím tắt iPhone & thông số kỹ thuật gấp gọn trong Cài đặt nâng cao */}
              <details className="mt-5 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3 text-sm text-slate-200">
                <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold text-slate-100">
                  ⚙️ Cài đặt nâng cao: Địa chỉ .local, Phím tắt iPhone &amp; Chẩn đoán kết nối
                </summary>
                <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-300">
                  {status?.mdns?.active && status?.localUrl ? (
                    <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/[0.08] p-3 text-xs">
                      <p className="font-semibold text-cyan-100">📡 Địa chỉ .local (không cần nhớ IP)</p>
                      <p className="mt-1 break-all font-mono text-sm text-white">{status.localUrl}</p>
                      <p className="mt-1 text-slate-300">
                        Lưu địa chỉ này trên Safari để mở lại AirBridge ngay cả khi Wi-Fi nhà đổi IP máy tính.
                      </p>
                      <button
                        type="button"
                        className="btn-soft mt-2.5 w-full text-xs"
                        onClick={() => void copyText(status.localUrl!)}
                      >
                        📋 Sao chép địa chỉ .local
                      </button>
                    </div>
                  ) : status?.mdns?.enabled && status?.mdns?.error ? (
                    <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-100">
                      <p className="font-semibold">⚠️ Địa chỉ .local chưa hoạt động trên máy tính này</p>
                      <p className="mt-1 text-amber-100/90">
                        {status.mdns.error}. Hãy tiếp tục mở bằng địa chỉ IP LAN{' '}
                        <span className="font-mono">{status.lanUrl ?? location.origin}</span>.
                      </p>
                    </div>
                  ) : null}
                  <ShortcutSetupCard
                    serverUrl={status?.localUrl ?? status?.lanUrl ?? location.origin}
                    onCopyText={copyText}
                  />
                  <Suspense fallback={<p role="status" className="text-sm text-slate-300">{t('common.loading')}</p>}><DiagnosticsSection onCopyText={(t) => void copyText(t)} /></Suspense>
                </div>
              </details>
            </section>
          )}

          {tab === 'link' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold text-slate-50">{t('mobile.linkTitle')}</h2>
              <p className="mt-1 text-sm text-slate-300">
                Dán đường link web vào đây — trang sẽ mở ngay trên trình duyệt máy tính.
              </p>
              <form onSubmit={onOpenLink} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="link-url" className="mb-1.5 block text-sm font-medium text-slate-200">Đường link trang web</label>
                  <input id="link-url" className="field text-base" type="text" inputMode="url" required
                    placeholder="https://example.com" value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)} />
                </div>
                <button className="btn-primary min-h-[52px] w-full text-base">{t('mobile.openOnPc')}</button>
              </form>
            </section>
          )}

          {tab === 'remote' && (
            <Suspense fallback={<p role="status" className="mt-4 text-sm text-slate-300">{t('common.loading')}</p>}>
            <RemoteControlSection
              remoteEnabled={serverSettings ? serverSettings.remoteEnabled : null}
              capabilities={capabilities}
              canToggleRemote={isLocalhostHost}
              onToggleRemote={isLocalhostHost ? handleToggleRemote : undefined}
              onRefreshStatus={() => void loadSettingsState()}
              onAuthLoss={handleAuthLoss}
              onToast={toast}
            />
            </Suspense>
          )}

          {(tab === 'send' || tab === 'files') && (
            <TransferHistorySection
              entries={transferHistory}
              onClear={handleClearHistory}
              onResend={resendFromHistory}
              resendableIds={resendableHistoryIds}
              collapsible
              subtitle="Lưu các file bạn vừa gửi hoặc tải trên máy này."
              className="mt-4"
            />
          )}
        </>
      )}

      <FilePreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onDownload={(f) => {
          setPreviewFile(null);
          void startDownload(f);
        }}
        onCopyText={(t) => void copyText(t)}
        onUnauthorized={(msg) => handleAuthLoss(msg)}
      />

      <footer className="mt-6 space-y-1 text-center text-xs text-slate-400">
        <p>{t('mobile.footer')}</p>
      </footer>

      {/* Thanh điều hướng dưới cùng: vừa tầm ngón cái khi dùng một tay trên iPhone */}
      {paired && (
        <nav
          className="fixed inset-x-0 bottom-0 z-40 border-t border-white/15 bg-black/92"
          role="tablist"
          aria-label={t('tab.mainFeatures')}
        >
          <div className="mx-auto grid max-w-xl grid-cols-5 gap-1 px-2 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))]">
            {TABS.map((tabDef) => {
              const active = tab === tabDef.id;
              return (
                <button
                  key={tabDef.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(tabDef.id)}
                  className={`relative flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-xs font-semibold transition duration-200 ${
                    active
                      ? 'bg-blue-600 text-on-accent shadow-lg'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <tabDef.Icon className="h-6 w-6" />
                  <span className="max-w-full truncate">{t(tabDef.labelKey)}</span>
                  {tabDef.id === 'files' && inboxItems.length > 0 && !active && (
                    <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-cyan-400" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
