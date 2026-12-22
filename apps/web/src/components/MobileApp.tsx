import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  api, auth, downloadFileWithProgress, downloadUrl, formatBytes, formatTime,
  isNetworkError, isUnauthorizedError, toVietnameseError,
  TransferCancelledError, uploadCamera, uploadFile, wsUrl,
  type ClipItem, type FileItem, type RemoteAction, type Status, type WsEvent,
} from '../api';
import {
  appendTransferHistory, clearTransferHistory, loadTransferHistory, TRANSFER_HISTORY_KEY,
  type TransferDirection, type TransferHistoryEntry, type TransferStatus,
} from '../history';
import { isExpiredPinError } from '../pairing';
import { getPreviewKind } from '../preview';
import { decideBootstrapSession, loadSavedMobileTab, saveMobileTab, type MobileTab } from '../session';
import { matchDesktopShortcut } from '../shortcuts';
import { formatEta, formatSpeed, matchesClipSearch, type TransferMetrics } from '../transfer';
import { createReconnectingWs, type ReconnectingWsHandle, type WsConnStatus } from '../ws';
import FilePreviewModal from './FilePreviewModal';
import { useToast } from './Toasts';
import TransferHistorySection from './TransferHistorySection';
import WsStatusBadge, { useRetryCountdown } from './WsStatusBadge';

type Tab = MobileTab;
type UploadState = 'queued' | 'uploading' | 'done' | 'cancelled' | 'error';

interface UploadJob {
  id: number;
  name: string;
  size: number;
  loaded: number;
  pct: number;
  speedBps: number;
  etaSec: number | null;
  state: UploadState;
  error?: string;
  warning?: string;
  convertedName?: string;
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

const LARGE_BLOB_WARN_BYTES = 250 * 1024 * 1024;

const TABS: { id: Tab; icon: string; label: string }[] = [
  { id: 'send', icon: '📤', label: 'Gửi file' },
  { id: 'files', icon: '🗂️', label: 'File trên PC' },
  { id: 'clip', icon: '📋', label: 'Clipboard' },
  { id: 'link', icon: '🌐', label: 'Mở link' },
  { id: 'remote', icon: '🎛️', label: 'Điều khiển' },
];

export default function MobileApp() {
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
  const [paired, setPaired] = useState<boolean | null>(null); // null = đang kiểm tra
  const [sessionNotice, setSessionNotice] = useState('');
  const [wsStatus, setWsStatus] = useState<WsConnStatus>({ state: 'connecting', attempt: 0, nextRetryAt: null });
  const [tab, setTab] = useState<Tab>(() => loadSavedMobileTab());

  const [pin, setPin] = useState(() => new URLSearchParams(location.search).get('pair')?.replace(/\D/g, '').slice(0, 6) ?? '');
  const [deviceName, setDeviceName] = useState(auth.deviceName ?? 'iPhone');
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState('');

  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const [cameraUploading, setCameraUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [files, setFiles] = useState<FileItem[] | null>(null);
  const [filesError, setFilesError] = useState('');
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [downloads, setDownloads] = useState<Record<string, DownloadJob>>({});
  const [transferHistory, setTransferHistory] = useState<TransferHistoryEntry[]>(() => loadTransferHistory());
  const [clipText, setClipText] = useState('');
  const [clipQuery, setClipQuery] = useState('');
  const [clipItems, setClipItems] = useState<ClipItem[]>([]);
  const [linkUrl, setLinkUrl] = useState('');
  const [remoteError, setRemoteError] = useState('');

  const jobSeq = useRef(0);
  const jobFilesRef = useRef<Map<number, File>>(new Map());
  const pendingQueueRef = useRef<number[]>([]);
  const queueRunningRef = useRef(false);
  const queuePausedRef = useRef(false);
  const processQueueRef = useRef<() => Promise<void>>(async () => {});
  const activeUploadAbortRef = useRef<{ jobId: number; controller: AbortController } | null>(null);
  const downloadAbortsRef = useRef<Map<string, AbortController>>(new Map());
  const wsRef = useRef<ReconnectingWsHandle | null>(null);
  const pendingFocusClipSearchRef = useRef(false);

  const pinInputRef = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const clipInputRef = useRef<HTMLTextAreaElement>(null);
  const clipSearchRef = useRef<HTMLInputElement>(null);

  const retryWaitSec = useRetryCountdown(wsStatus.state === 'reconnecting' ? wsStatus.nextRetryAt : null);

  const recordTransfer = useCallback(
    (fileName: string, direction: TransferDirection, size: number, txStatus: TransferStatus) => {
      setTransferHistory(appendTransferHistory({ fileName, direction, size, status: txStatus }));
    },
    [],
  );

  const handleClearHistory = useCallback(() => {
    if (!window.confirm('Xóa toàn bộ lịch sử truyền gần đây trên trình duyệt này?')) return;
    clearTransferHistory();
    setTransferHistory([]);
    toast('Đã xóa lịch sử truyền', 'ok');
  }, [toast]);

  const handleAuthLoss = useCallback(
    (reason = 'Thiết bị đã bị thu hồi ghép đôi trên PC. Hãy ghép đôi lại bằng mã PIN mới.') => {
      activeUploadAbortRef.current?.controller.abort();
      for (const ctrl of downloadAbortsRef.current.values()) ctrl.abort();
      downloadAbortsRef.current.clear();
      pendingQueueRef.current.length = 0;
      queuePausedRef.current = false;
      setQueuePaused(false);
      setPreviewFile(null);
      auth.clear();
      setPaired(false);
      setStatus(null);
      setSessionNotice(reason);
      toast(reason, 'error');
    },
    [toast],
  );

  const loadFiles = useCallback(async () => {
    try { setFiles(await api.files()); setFilesError(''); }
    catch (e) {
      if (isUnauthorizedError(e)) {
        handleAuthLoss(toVietnameseError(e));
        return;
      }
      setFilesError(toVietnameseError(e, 'Không tải được danh sách file'));
    }
  }, [handleAuthLoss]);

  const loadClip = useCallback(async () => {
    try { setClipItems((await api.clipboard()).items ?? []); }
    catch (e) {
      if (isUnauthorizedError(e)) {
        handleAuthLoss(toVietnameseError(e));
      }
      /* giữ lịch sử cũ với lỗi mạng tạm */
    }
  }, [handleAuthLoss]);

  const copyText = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Đã copy vào clipboard', 'ok');
    } catch {
      // Safari iOS trên HTTP LAN khoá Clipboard API: dùng cách cũ, vẫn không được thì báo rõ.
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? 'Đã copy vào clipboard' : 'Safari chặn copy tự động — nhấn giữ đoạn chữ để copy tay', ok ? 'ok' : 'error');
    }
  }, [toast]);

  // Đồng bộ lịch sử truyền nếu tab khác cùng origin cập nhật/xóa.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === TRANSFER_HISTORY_KEY || e.key === null) {
        setTransferHistory(loadTransferHistory());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Phím tắt khi mở PWA trên máy tính: "/" hoặc Ctrl+K focus ô tìm clipboard, Esc đóng lightbox.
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

  // Kiểm tra phiên ghép đôi khi mở/reload app:
  // nếu PC đang tạm mất kết nối nhưng vẫn có token, giữ phiên để WebSocket tự nối lại.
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

  // Cảnh báo nếu người dùng sắp reload/đóng tab khi đang gửi hoặc tải file.
  const hasActiveTransfer = useMemo(
    () =>
      cameraUploading ||
      jobs.some((j) => j.state === 'uploading') ||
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

  // Hủy truyền file đang chạy nếu rời trang.
  useEffect(() => {
    const dlAborts = downloadAbortsRef.current;
    return () => {
      activeUploadAbortRef.current?.controller.abort();
      for (const ctrl of dlAborts.values()) ctrl.abort();
      dlAborts.clear();
    };
  }, []);

  // WebSocket: tự nối lại với exponential backoff, toast sự kiện, revoke -> về màn ghép đôi.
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
        void loadClip();
        if (reconnected) {
          toast('🟢 Đã nối lại kết nối với máy tính', 'ok');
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
            `📋 Clipboard từ ${from}: ${preview}`,
            'ok',
            text ? { label: 'Copy', onClick: () => void copyText(text) } : undefined,
          );
          if (text) {
            setClipItems((prev) => {
              if (prev[0]?.text === text) return prev;
              return [{ text, from, at: msg.item?.at ?? new Date().toISOString(), source: msg.item?.source }, ...prev].slice(0, 50);
            });
          }
          void loadClip();
        } else if (msg.type === 'upload') {
          toast(`📥 PC vừa nhận file: ${String(msg.file?.name ?? '')}`, 'ok');
          void loadFiles();
        } else if (msg.type === 'settings' && msg.settings) {
          if (msg.settings.remoteEnabled) setRemoteError('');
        } else if (msg.type === 'pairing') {
          // Server gửi xác nhận pairing cho chính thiết bị vừa mở WS: không báo toast lặp khi reload/nối lại.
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
  }, [paired, loadClip, loadFiles, copyText, handleAuthLoss, toast]);

  useEffect(() => {
    if (!paired) return;
    if (tab === 'files') void loadFiles();
    if (tab === 'clip') void loadClip();
  }, [paired, tab, loadFiles, loadClip]);

  async function onPair(e: FormEvent) {
    e.preventDefault();
    setPairError(''); setSessionNotice(''); setPairing(true);
    try {
      const { token, deviceId } = await api.pair(pin, deviceName.trim());
      auth.save(token, deviceId, deviceName.trim());
      window.history.replaceState(null, '', location.pathname); // xoá ?pair= khỏi thanh địa chỉ
      const nextStatus: Status = await api.status().catch(() => ({ paired: true, deviceName: deviceName.trim() }));
      setStatus(nextStatus);
      auth.saveServerName(nextStatus.serverName);
      setPaired(true);
      toast('Ghép đôi thành công 🎉', 'ok');
    } catch (err) {
      setPairError(toVietnameseError(err, 'Ghép đôi thất bại, kiểm tra lại PIN'));
    } finally { setPairing(false); }
  }

  const updateJobProgress = useCallback((jobId: number, m: TransferMetrics) => {
    setJobs((prev) =>
      prev.map((x) =>
        x.id === jobId
          ? { ...x, loaded: m.loaded, pct: m.pct, speedBps: m.speedBps, etaSec: m.etaSec }
          : x,
      ),
    );
  }, []);

  const processQueue = useCallback(async () => {
    if (queueRunningRef.current || queuePausedRef.current) return;
    queueRunningRef.current = true;
    try {
      while (pendingQueueRef.current.length > 0 && !queuePausedRef.current) {
        const jobId = pendingQueueRef.current.shift()!;
        const file = jobFilesRef.current.get(jobId);
        if (!file) continue;

        const controller = new AbortController();
        activeUploadAbortRef.current = { jobId, controller };

        setJobs((prev) =>
          prev.map((x) =>
            x.id === jobId
              ? { ...x, state: 'uploading', loaded: 0, pct: 0, speedBps: 0, etaSec: null, error: undefined, warning: undefined }
              : x,
          ),
        );

        try {
          const savedFiles = await uploadFile(
            file,
            (metrics) => updateJobProgress(jobId, metrics),
            controller.signal,
          );
          const convError = savedFiles.find((f) => f.conversionError)?.conversionError;
          const converted = savedFiles.find((f) => f.convertedFrom)?.name;
          jobFilesRef.current.delete(jobId);
          setJobs((prev) =>
            prev.map((x) =>
              x.id === jobId
                ? {
                    ...x,
                    loaded: x.size,
                    pct: 100,
                    etaSec: 0,
                    state: 'done',
                    warning: convError,
                    convertedName: converted,
                  }
                : x,
            ),
          );
          if (convError) {
            toast(`Đã gửi ${file.name} (chuyển JPG lỗi: ${convError})`, 'error');
          } else {
            toast(`Đã gửi ${file.name} lên PC`, 'ok');
          }
          recordTransfer(file.name, 'upload', file.size, 'done');
        } catch (err) {
          if (err instanceof TransferCancelledError) {
            setJobs((prev) =>
              prev.map((x) =>
                x.id === jobId
                  ? { ...x, state: 'cancelled', speedBps: 0, etaSec: null, error: undefined }
                  : x,
              ),
            );
            recordTransfer(file.name, 'upload', file.size, 'cancelled');
            toast(`Đã hủy gửi ${file.name} (server dọn file dở)`, 'info');
          } else if (isUnauthorizedError(err)) {
            const message = toVietnameseError(err);
            setJobs((prev) =>
              prev.map((x) =>
                x.id === jobId
                  ? { ...x, state: 'error', speedBps: 0, etaSec: null, error: message }
                  : x,
              ),
            );
            recordTransfer(file.name, 'upload', file.size, 'error');
            handleAuthLoss(message);
            break;
          } else {
            const message = toVietnameseError(err, 'Tải lên thất bại', 'upload');
            setJobs((prev) =>
              prev.map((x) =>
                x.id === jobId
                  ? { ...x, state: 'error', speedBps: 0, etaSec: null, error: message }
                  : x,
              ),
            );
            recordTransfer(file.name, 'upload', file.size, 'error');
            toast(`Gửi ${file.name} thất bại: ${message}`, 'error');
            // Mất kết nối khi còn file chờ phía sau: tạm dừng hàng đợi để tránh làm lỗi dây chuyền toàn bộ.
            if (isNetworkError(err) && pendingQueueRef.current.length > 0) {
              queuePausedRef.current = true;
              setQueuePaused(true);
              break;
            }
          }
        } finally {
          if (activeUploadAbortRef.current?.jobId === jobId) {
            activeUploadAbortRef.current = null;
          }
        }
      }
    } finally {
      queueRunningRef.current = false;
      void loadFiles();
    }
  }, [handleAuthLoss, loadFiles, recordTransfer, toast, updateJobProgress]);

  useEffect(() => {
    processQueueRef.current = processQueue;
  }, [processQueue]);

  function sendFiles(list: FileList | File[]) {
    const chosen = [...list];
    if (!chosen.length) return;
    queuePausedRef.current = false;
    setQueuePaused(false);
    const newJobs: UploadJob[] = chosen.map((f) => {
      const id = ++jobSeq.current;
      jobFilesRef.current.set(id, f);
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

  function resumePausedQueue() {
    queuePausedRef.current = false;
    setQueuePaused(false);
    void processQueue();
  }

  function retryAllFailedJobs() {
    const failedIds = jobs
      .filter((j) => j.state === 'error' && jobFilesRef.current.has(j.id))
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
    if (activeUploadAbortRef.current?.jobId === jobId) {
      activeUploadAbortRef.current.controller.abort();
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
    activeUploadAbortRef.current?.controller.abort();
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

  function clearFinishedJobs() {
    setJobs((prev) => {
      const keep: UploadJob[] = [];
      for (const j of prev) {
        if (j.state === 'queued' || j.state === 'uploading') keep.push(j);
        else jobFilesRef.current.delete(j.id);
      }
      return keep;
    });
  }

  async function startDownload(f: FileItem) {
    if (downloadAbortsRef.current.has(f.name)) return;
    const controller = new AbortController();
    downloadAbortsRef.current.set(f.name, controller);

    setDownloads((prev) => ({
      ...prev,
      [f.name]: { loaded: 0, total: f.size, pct: 0, speedBps: 0, etaSec: null, state: 'downloading' },
    }));

    try {
      const { resumedCount } = await downloadFileWithProgress(
        f.name,
        f.size,
        (m) => {
          setDownloads((prev) => ({
            ...prev,
            [f.name]: {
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
      );
      setDownloads((prev) => ({
        ...prev,
        [f.name]: {
          loaded: f.size,
          total: f.size,
          pct: 100,
          speedBps: prev[f.name]?.speedBps ?? 0,
          etaSec: 0,
          state: 'done',
          statusNote: undefined,
        },
      }));
      recordTransfer(f.name, 'download', f.size, 'done');
      toast(
        resumedCount > 0
          ? `Đã tải xong ${f.name} (tự nối tiếp thành công sau khi đứt mạng)`
          : `Đã tải xong ${f.name}`,
        'ok',
      );
    } catch (err) {
      if (err instanceof TransferCancelledError) {
        setDownloads((prev) => ({
          ...prev,
          [f.name]: {
            loaded: prev[f.name]?.loaded ?? 0,
            total: f.size,
            pct: prev[f.name]?.pct ?? 0,
            speedBps: 0,
            etaSec: null,
            state: 'cancelled',
          },
        }));
        recordTransfer(f.name, 'download', f.size, 'cancelled');
        toast(`Đã hủy tải ${f.name}`, 'info');
      } else if (isUnauthorizedError(err)) {
        handleAuthLoss(toVietnameseError(err));
      } else {
        const message = toVietnameseError(err, 'Tải xuống thất bại', 'download');
        setDownloads((prev) => ({
          ...prev,
          [f.name]: {
            loaded: prev[f.name]?.loaded ?? 0,
            total: f.size,
            pct: prev[f.name]?.pct ?? 0,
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
      downloadAbortsRef.current.delete(f.name);
    }
  }

  function cancelDownload(name: string) {
    downloadAbortsRef.current.get(name)?.abort();
  }

  function onDrop(e: DragEvent) {
    e.preventDefault(); setDragOver(false);
    sendFiles(e.dataTransfer.files);
  }

  async function pasteFromDevice() {
    if (!navigator.clipboard?.readText) {
      clipInputRef.current?.focus();
      toast('Safari iOS khoá đọc clipboard tự động trên HTTP LAN — hãy chạm giữ ô nhập bên trên rồi chọn Dán', 'error');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast('Clipboard trên máy này đang trống', 'info');
        return;
      }
      setClipText(text);
      clipInputRef.current?.focus();
      toast('Đã dán nhanh từ clipboard', 'ok');
    } catch {
      clipInputRef.current?.focus();
      toast('Safari iOS khoá đọc clipboard trên HTTP LAN — hãy nhấn giữ ô nhập bên trên rồi chọn Dán', 'error');
    }
  }

  async function onSendClip() {
    if (!clipText.trim()) return;
    try {
      await api.sendClipboard(clipText);
      setClipText(''); toast('Đã gửi văn bản sang PC', 'ok'); void loadClip();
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
      toast('Đã mở link trên PC 🌐', 'ok'); setLinkUrl('');
    } catch (err) {
      if (isUnauthorizedError(err)) { handleAuthLoss(toVietnameseError(err)); return; }
      toast(toVietnameseError(err, 'Không mở được link'), 'error');
    }
  }

  const queueStats = useMemo(() => {
    let uploading = 0; let queued = 0; let done = 0; let cancelled = 0; let error = 0;
    for (const j of jobs) {
      if (j.state === 'uploading') uploading++;
      else if (j.state === 'queued') queued++;
      else if (j.state === 'done') done++;
      else if (j.state === 'cancelled') cancelled++;
      else if (j.state === 'error') error++;
    }
    return { uploading, queued, done, cancelled, error };
  }, [jobs]);

  const filteredClipItems = useMemo(
    () => clipItems.filter((item) => matchesClipSearch(item, clipQuery)),
    [clipItems, clipQuery],
  );

  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-10 pt-[max(1rem,env(safe-area-inset-top))] sm:max-w-2xl">
      <header className="glass flex items-center justify-between gap-3 rounded-3xl px-4 py-3">
        <div className="flex items-center gap-3">
          <img src="/icons/icon.png" alt="" className="h-11 w-11 rounded-2xl" />
          <div>
            <h1 className="text-lg font-bold leading-tight">AirBridge</h1>
            <p className="text-xs text-slate-400">{status?.serverName ? `Máy tính: ${status.serverName}` : 'iPhone ↔ Windows qua LAN'}</p>
          </div>
        </div>
        <WsStatusBadge
          status={wsStatus}
          onReconnect={() => wsRef.current?.reconnectNow()}
          unpairedLabel={paired === null ? 'Đang kiểm tra…' : !paired ? 'Chưa ghép đôi' : undefined}
          hideRetryButton={Boolean(paired && (wsStatus.state === 'reconnecting' || wsStatus.state === 'offline'))}
        />
      </header>

      {paired && (wsStatus.state === 'reconnecting' || wsStatus.state === 'offline') && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-4 py-2.5 text-xs text-amber-100"
        >
          <span>
            {wsStatus.state === 'offline'
              ? '⚠️ Thiết bị đang ngoại tuyến — sẽ tự nối lại khi có Wi-Fi.'
              : retryWaitSec !== null && retryWaitSec > 0
                ? `⚠️ Mất kết nối tới PC — tự nối lại sau ${retryWaitSec}s (lần ${wsStatus.attempt}).`
                : `⚠️ Đang thử nối lại tới PC (lần ${wsStatus.attempt})…`}
          </span>
          <button
            type="button"
            onClick={() => wsRef.current?.reconnectNow()}
            className="rounded-xl border border-amber-300/40 bg-amber-400/20 px-3 py-1 font-semibold text-amber-50 transition hover:bg-amber-400/30 active:scale-95"
          >
            Nối lại ngay
          </button>
        </div>
      )}

      {paired === null && <p className="mt-10 text-center text-slate-400">Đang kiểm tra kết nối…</p>}

      {paired === false && (
        <section className="glass mt-5 rounded-[2rem] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-4xl">🔗</div>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-medium ${
                pin.length === 6
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-100'
                  : 'border-white/15 bg-white/8 text-slate-300'
              }`}
            >
              {pin.length === 6 ? '🟢 Đã có PIN 6 số — bấm Ghép đôi' : '⚪ Chưa ghép đôi với PC'}
            </span>
          </div>
          <h2 className="mt-3 text-2xl font-bold">Ghép đôi với máy tính</h2>
          {sessionNotice && (
            <div role="status" className="mt-3 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-4 py-3 text-xs leading-relaxed text-amber-100">
              ℹ️ {sessionNotice}
            </div>
          )}
          <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
            {pin
              ? 'Mã PIN đã được điền sẵn từ mã QR. Kiểm tra tên thiết bị rồi bấm Ghép đôi trước khi PIN hết hạn (60 giây).'
              : 'Chỉ mất 3 bước ngắn để kết nối iPhone với PC qua Wi-Fi nhà — không cần tài khoản:'}
          </p>

          <ol className="mt-4 space-y-2 rounded-2xl border border-white/10 bg-white/5 p-4 text-xs leading-relaxed text-slate-200">
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/25 font-bold text-sky-200">1</span>
              <span>Trên PC mở trang <strong>/desktop</strong> rồi bấm <strong>Tạo mã PIN ghép đôi</strong> (cùng mạng Wi-Fi nhà).</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/25 font-bold text-sky-200">2</span>
              <span>Quét <strong>mã QR</strong> bằng Camera iPhone, hoặc nhập 6 số PIN vào ô bên dưới.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/25 font-bold text-sky-200">3</span>
              <span>Bấm <strong>Ghép đôi</strong> (mã PIN có hiệu lực 60 giây và dùng một lần) — sẵn sàng gửi file &amp; clipboard.</span>
            </li>
          </ol>

          <form onSubmit={onPair} className="mt-5 space-y-4">
            <div>
              <label htmlFor="pin" className="mb-1.5 block text-sm font-medium text-slate-300">Mã PIN (6 chữ số)</label>
              <input ref={pinInputRef} id="pin" className="field text-center text-3xl font-bold tracking-[.45em]"
                inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                placeholder="••••••" value={pin} required
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
            </div>
            <div>
              <label htmlFor="device-name" className="mb-1.5 block text-sm font-medium text-slate-300">Tên thiết bị này</label>
              <input id="device-name" className="field" maxLength={40} required
                value={deviceName} onChange={(e) => setDeviceName(e.target.value)} />
            </div>
            {pairError && (
              <div role="alert" className="rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">
                <p>{pairError}</p>
                {isExpiredPinError(pairError) && (
                  <div className="mt-2.5 space-y-2 border-t border-red-400/25 pt-2.5 text-xs text-amber-100">
                    <p>👉 Quay lại trang <strong>/desktop</strong> trên PC, bấm <strong>Tạo mã PIN mới</strong> rồi quét lại QR hoặc nhập mã mới.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setPin('');
                        setPairError('');
                        pinInputRef.current?.focus();
                      }}
                      className="rounded-xl border border-amber-300/35 bg-amber-400/15 px-3 py-1.5 font-semibold text-amber-50 transition hover:bg-amber-400/25"
                    >
                      Xóa mã cũ để nhập PIN mới
                    </button>
                  </div>
                )}
              </div>
            )}
            <button className="btn-primary w-full py-3.5 text-base" disabled={pairing || pin.length !== 6}>
              {pairing ? 'Đang ghép đôi…' : 'Ghép đôi'}
            </button>
          </form>
          <p className="mt-4 text-center text-xs text-slate-500">Sau khi ghép đôi: Chia sẻ → “Thêm vào MH chính” để dùng như app.</p>
        </section>
      )}

      {paired && (
        <>
          <div className="glass mt-4 flex items-center justify-between gap-3 rounded-3xl px-4 py-3">
            <p className="min-w-0 text-sm">
              <strong className="block truncate">{status?.deviceName || auth.deviceName || 'Thiết bị này'}</strong>
              <span className="text-xs text-slate-400">đã ghép đôi{status?.serverName ? ` với ${status.serverName}` : ''}</span>
            </p>
            <button className="btn-ghost shrink-0" onClick={() => void (async () => {
              if (!window.confirm('Huỷ ghép đôi thiết bị này? Token sẽ mất hiệu lực ngay, muốn dùng lại phải ghép đôi bằng PIN mới.')) return;
              try {
                await api.unpair();
                toast('Đã huỷ ghép đôi', 'ok');
              } catch {
                toast('Không báo được cho PC — đã xoá token trên máy này; hãy thu hồi thiết bị trên trang desktop của PC', 'error');
              }
              auth.clear(); setPaired(false); setStatus(null);
            })()}>
              Huỷ ghép đôi
            </button>
          </div>

          <nav className="glass mt-4 grid grid-cols-5 gap-1 rounded-3xl p-1.5" role="tablist" aria-label="Tính năng">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                className={`flex flex-col items-center gap-0.5 rounded-2xl px-1 py-2.5 text-[11px] font-medium transition sm:text-xs ${
                  tab === t.id ? 'bg-gradient-to-r from-sky-500/80 to-fuchsia-500/80 text-white shadow-lg' : 'text-slate-300 hover:bg-white/10'}`}>
                <span className="text-lg leading-none">{t.icon}</span>{t.label}
              </button>
            ))}
          </nav>

          {tab === 'send' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold">Gửi file lên PC</h2>
              <div role="button" tabIndex={0} aria-label="Kéo thả file hoặc bấm để chọn"
                onClick={() => fileInput.current?.click()}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInput.current?.click(); }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)} onDrop={onDrop}
                className={`mt-4 cursor-pointer rounded-3xl border-2 border-dashed px-4 py-10 text-center transition ${
                  dragOver ? 'border-sky-400 bg-sky-400/15 scale-[1.01]' : 'border-white/20 bg-white/5 hover:bg-white/10'}`}>
                <div className="text-5xl">☁️</div>
                <p className="mt-3 font-semibold">Kéo &amp; thả nhiều file vào đây</p>
                <p className="mt-1 text-sm text-slate-400">hoặc bấm để chọn ảnh / video / file từ iPhone</p>
              </div>
              <input ref={fileInput} type="file" multiple hidden
                onChange={(e) => { if (e.target.files) sendFiles(e.target.files); e.target.value = ''; }} />
              <input ref={photoInput} type="file" accept="image/*" multiple hidden
                onChange={(e) => { if (e.target.files) sendFiles(e.target.files); e.target.value = ''; }} />
              <div className="mt-4 flex gap-3">
                <button className="btn-primary flex-1" onClick={() => fileInput.current?.click()}>Chọn file</button>
                <button className="btn-soft flex-1" onClick={() => photoInput.current?.click()}>Chọn ảnh</button>
              </div>
              <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file || cameraUploading) return;
                  setCameraUploading(true);
                  void uploadCamera(file)
                    .then((savedFiles) => {
                      const convError = savedFiles.find((f) => f.conversionError);
                      recordTransfer(file.name, 'upload', file.size, 'done');
                      toast(convError ? `📸 Đã gửi ảnh gốc, chuyển JPG lỗi: ${convError.conversionError}` : '📸 Đã chụp gửi lên PC', convError ? 'error' : 'ok');
                      void loadFiles();
                    })
                    .catch((err) => {
                      recordTransfer(file.name, 'upload', file.size, 'error');
                      if (isUnauthorizedError(err)) {
                        handleAuthLoss(toVietnameseError(err));
                        return;
                      }
                      toast(toVietnameseError(err, 'Gửi ảnh thất bại', 'upload'), 'error');
                    })
                    .finally(() => setCameraUploading(false));
                }} />
              <button className="btn-soft mt-3 w-full" disabled={cameraUploading} onClick={() => cameraInput.current?.click()}>
                {cameraUploading ? '📸 Đang gửi ảnh vừa chụp lên PC…' : '📸 Chụp gửi thẳng lên PC (Instant Camera)'}
              </button>
              <p className="mt-3 text-xs text-slate-500">
                Ảnh HEIC được tự chuyển thêm bản JPG trên PC (tắt/bật trong Cài đặt trên PC), file gốc vẫn giữ.
              </p>

              {queuePaused && queueStats.queued > 0 && (
                <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-4 py-2.5 text-xs text-amber-100">
                  <span>⏸️ Hàng đợi tạm dừng vì mất kết nối — sẽ tự tiếp tục {queueStats.queued} file đang chờ khi nối lại với PC.</span>
                  <button
                    type="button"
                    onClick={resumePausedQueue}
                    className="rounded-xl border border-amber-300/40 bg-amber-400/20 px-3 py-1 font-semibold text-amber-50 transition hover:bg-amber-400/30 active:scale-95"
                  >
                    ▶ Tiếp tục
                  </button>
                </div>
              )}

              {jobs.length > 0 && (
                <div className="mt-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span className="font-medium">
                      Hàng đợi ({jobs.length} file):
                      {queueStats.uploading > 0 && ` ${queueStats.uploading} đang gửi`}
                      {queueStats.queued > 0 && ` · ${queueStats.queued} đang chờ`}
                      {queueStats.done > 0 && ` · ${queueStats.done} xong`}
                      {queueStats.cancelled > 0 && ` · ${queueStats.cancelled} đã hủy`}
                      {queueStats.error > 0 && ` · ${queueStats.error} lỗi`}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {queueStats.error > 0 && (
                        <button
                          type="button"
                          onClick={retryAllFailedJobs}
                          className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/25"
                        >
                          ↻ Gửi lại lỗi
                        </button>
                      )}
                      {(queueStats.uploading > 0 || queueStats.queued > 0) && (
                        <button
                          type="button"
                          onClick={cancelAllUploads}
                          className="rounded-lg border border-red-400/35 bg-red-500/15 px-2.5 py-1 text-[11px] font-medium text-red-200 transition hover:bg-red-500/25"
                        >
                          Hủy tất cả
                        </button>
                      )}
                      {(queueStats.done > 0 || queueStats.cancelled > 0 || queueStats.error > 0) && (
                        <button
                          type="button"
                          onClick={clearFinishedJobs}
                          className="rounded-lg border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] text-slate-300 transition hover:bg-white/15"
                        >
                          Xóa đã xong
                        </button>
                      )}
                    </div>
                  </div>

                  <ul className="mt-3 space-y-3">
                    {jobs.map((j) => {
                      const badge =
                        j.state === 'uploading'
                          ? { text: `⬆️ Đang gửi · ${j.pct}%`, cls: 'bg-sky-500/20 text-sky-200 border-sky-400/30' }
                          : j.state === 'queued'
                            ? { text: '⏳ Đang chờ', cls: 'bg-white/10 text-slate-300 border-white/15' }
                            : j.state === 'done'
                              ? { text: '✅ Hoàn tất', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30' }
                              : j.state === 'cancelled'
                                ? { text: '🚫 Đã hủy', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/30' }
                                : { text: '❌ Lỗi', cls: 'bg-red-500/20 text-red-200 border-red-400/30' };
                      const barClass =
                        j.state === 'error'
                          ? 'bg-red-400'
                          : j.state === 'cancelled'
                            ? 'bg-amber-400/80'
                            : j.state === 'done'
                              ? 'bg-emerald-400'
                              : 'bg-gradient-to-r from-sky-400 to-fuchsia-400';

                      return (
                        <li key={j.id} className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="min-w-0 flex-1 truncate font-medium">{j.name}</span>
                            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                              {badge.text}
                            </span>
                            {(j.state === 'uploading' || j.state === 'queued') && (
                              <button
                                type="button"
                                onClick={() => cancelUploadJob(j.id)}
                                className="shrink-0 rounded-lg border border-red-400/35 bg-red-500/15 px-2.5 py-0.5 text-xs font-medium text-red-200 transition hover:bg-red-500/25 active:scale-95"
                              >
                                Hủy
                              </button>
                            )}
                            {(j.state === 'cancelled' || j.state === 'error') && jobFilesRef.current.has(j.id) && (
                              <button
                                type="button"
                                onClick={() => retryUploadJob(j.id)}
                                className="shrink-0 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 active:scale-95"
                              >
                                Gửi lại
                              </button>
                            )}
                          </div>

                          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                            <div
                              className={`h-full rounded-full transition-all duration-150 ${barClass}`}
                              style={{ width: `${j.state === 'error' ? 100 : j.pct}%` }}
                            />
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-400">
                            <span>
                              {j.state === 'uploading'
                                ? `${formatBytes(j.loaded)} / ${formatBytes(j.size)}`
                                : formatBytes(j.size)}
                            </span>
                            {j.state === 'uploading' && (
                              <span className="text-sky-200">
                                {formatSpeed(j.speedBps)} · {formatEta(j.etaSec)}
                              </span>
                            )}
                            {j.state === 'cancelled' && (
                              <span className="text-amber-200/90">Đã hủy — server tự dọn file dở</span>
                            )}
                            {j.state === 'done' && j.convertedName && (
                              <span className="text-emerald-200/90">+ bản JPG: {j.convertedName}</span>
                            )}
                          </div>

                          {j.warning && <p className="mt-1.5 text-xs text-amber-200">⚠️ Chuyển JPG lỗi: {j.warning}</p>}
                          {j.error && <p className="mt-1.5 text-xs text-red-200">{j.error}</p>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>
          )}

          {tab === 'files' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold">File trên PC</h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Bấm vào ảnh hoặc file văn bản (.txt/.md/.json/.log) để xem trước nhanh.
                  </p>
                </div>
                <button className="btn-soft !px-3 !py-1.5 text-sm" onClick={() => void loadFiles()}>↻ Làm mới</button>
              </div>
              {filesError && <p className="mt-3 rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">{filesError}</p>}
              {files === null && !filesError && <p className="mt-4 text-sm text-slate-400">Đang tải danh sách…</p>}
              {files?.length === 0 && <p className="mt-4 text-sm text-slate-400">Chưa có file nào trên PC. Gửi file ở tab đầu tiên nhé.</p>}
              <ul className="mt-4 space-y-2.5">
                {files?.map((f) => {
                  const dl = downloads[f.name];
                  const isDownloading = dl?.state === 'downloading';
                  const isVeryLarge = f.size > LARGE_BLOB_WARN_BYTES;
                  const previewKind = getPreviewKind(f.name);
                  const canPreview = previewKind !== 'none';
                  const fileIcon = previewKind === 'image' ? '🖼️' : previewKind === 'text' ? '📝' : '📄';
                  return (
                    <li key={f.name} className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                      <div className="flex items-center gap-3">
                        {canPreview ? (
                          <button
                            type="button"
                            onClick={() => setPreviewFile(f)}
                            title={previewKind === 'image' ? 'Bấm để mở lightbox xem ảnh' : 'Bấm để xem trước văn bản (tối đa 64 KB)'}
                            className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left transition hover:text-sky-200 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                          >
                            <span className="text-2xl">{fileIcon}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium group-hover:underline">{f.name}</span>
                              <span className="block text-xs text-slate-400">
                                {formatBytes(f.size)} · {formatTime(f.mtime)} ·{' '}
                                <span className="text-sky-300/90">
                                  {previewKind === 'image' ? 'Xem ảnh' : 'Xem trước'}
                                </span>
                              </span>
                            </span>
                          </button>
                        ) : (
                          <>
                            <span className="text-2xl">{fileIcon}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">{f.name}</span>
                              <span className="block text-xs text-slate-400">{formatBytes(f.size)} · {formatTime(f.mtime)}</span>
                            </span>
                          </>
                        )}
                        <div className="flex shrink-0 items-center gap-1.5">
                          {isDownloading ? (
                            <button
                              type="button"
                              onClick={() => cancelDownload(f.name)}
                              className="rounded-xl border border-red-400/35 bg-red-500/15 px-3 py-1.5 text-xs font-semibold text-red-200 transition hover:bg-red-500/25 active:scale-95"
                            >
                              Hủy
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void startDownload(f)}
                              className="rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 active:scale-95"
                            >
                              Tải ↓
                            </button>
                          )}
                          <a
                            href={downloadUrl(f.name)}
                            download={f.name}
                            title="Tải trực tiếp qua trình duyệt (hỗ trợ Range / file rất lớn)"
                            className="rounded-xl border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-white/15"
                          >
                            Trực tiếp
                          </a>
                        </div>
                      </div>

                      {isVeryLarge && !isDownloading && (
                        <p className="mt-1.5 text-[11px] text-amber-200/90">
                          File lớn (&gt;250 MB): trên iPhone nên dùng “Trực tiếp” để tránh giới hạn bộ nhớ Safari.
                        </p>
                      )}

                      {dl && (
                        <div className="mt-2.5">
                          <div className="h-2 overflow-hidden rounded-full bg-white/10">
                            <div
                              className={`h-full rounded-full transition-all duration-150 ${
                                dl.state === 'error'
                                  ? 'bg-red-400'
                                  : dl.state === 'cancelled'
                                    ? 'bg-amber-400/80'
                                    : dl.state === 'done'
                                      ? 'bg-emerald-400'
                                      : 'bg-gradient-to-r from-sky-400 to-fuchsia-400'
                              }`}
                              style={{ width: `${dl.state === 'error' ? 100 : dl.pct}%` }}
                            />
                          </div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                            <span>
                              {dl.state === 'downloading'
                                ? `${dl.pct}% · ${formatBytes(dl.loaded)} / ${formatBytes(dl.total)}`
                                : dl.state === 'done'
                                  ? '✅ Đã tải xong'
                                  : dl.state === 'cancelled'
                                    ? '🚫 Đã hủy tải xuống'
                                    : `❌ ${dl.error ?? 'Tải xuống thất bại'}`}
                            </span>
                            {dl.state === 'downloading' && (
                              <span className={dl.statusNote ? 'text-amber-200' : 'text-sky-200'}>
                                {dl.statusNote ?? `${formatSpeed(dl.speedBps)} · ${formatEta(dl.etaSec)}`}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {tab === 'clip' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold">Clipboard</h2>
              <label htmlFor="clip-text" className="mb-1.5 mt-4 block text-sm font-medium text-slate-300">Gửi văn bản sang PC</label>
              <textarea ref={clipInputRef} id="clip-text" className="field resize-y" rows={4}
                placeholder="Dán hoặc nhập nội dung cần gửi…" value={clipText}
                onChange={(e) => setClipText(e.target.value)} />
              <div className="mt-3 flex flex-wrap gap-2.5">
                <button className="btn-primary flex-1" disabled={!clipText.trim()} onClick={() => void onSendClip()}>Gửi sang PC</button>
                <button className="btn-soft" onClick={() => void pasteFromDevice()}>📋 Dán nhanh</button>
                <button className="btn-ghost" onClick={() => void loadClip()}>↻ Làm mới</button>
                <button className="btn-ghost" onClick={() => void (async () => {
                  try { const r = await api.pullClipboard(); toast(r.changed ? 'Đã kéo clipboard từ PC' : 'Clipboard PC chưa có gì mới', 'ok'); void loadClip(); }
                  catch (e) {
                    if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
                    toast(toVietnameseError(e, 'Không kéo được clipboard PC'), 'error');
                  }
                })()}>⬇ Kéo từ PC</button>
              </div>
              <p className="mt-4 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-xs leading-relaxed text-amber-100">
                ℹ️ Safari iOS khoá clipboard hệ thống trên HTTP trong mạng LAN. Văn bản gửi từ đây được ghi
                thẳng vào clipboard của PC. Muốn gửi/nhận clipboard hệ thống của iPhone tự động, hãy tạo
                phím tắt theo mục “iOS Shortcuts Setup” bên dưới.
              </p>

              <div className="mt-5 flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold">Lịch sử ({clipItems.length}/50)</h3>
                  <p className="text-xs text-slate-400">Bấm vào một mục để copy.</p>
                </div>
                {clipQuery.trim() && (
                  <span className="text-xs text-sky-300">Khớp {filteredClipItems.length}/{clipItems.length}</span>
                )}
              </div>
              <div className="relative mt-2.5">
                <input
                  ref={clipSearchRef}
                  type="search"
                  aria-label="Tìm trong lịch sử clipboard"
                  title="Tìm trong lịch sử clipboard (phím tắt máy tính: / hoặc Ctrl+K)"
                  className="field !py-2.5 !pr-14 text-sm"
                  placeholder="🔍 Tìm trong lịch sử clipboard…"
                  value={clipQuery}
                  onChange={(e) => setClipQuery(e.target.value)}
                />
                {clipQuery ? (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm kiếm"
                    onClick={() => setClipQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg px-1.5 py-0.5 text-xs text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    ✕
                  </button>
                ) : (
                  <span className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 items-center gap-1 text-[11px] text-slate-500 sm:inline-flex">
                    <kbd className="kbd">/</kbd>
                  </span>
                )}
              </div>

              {clipItems.length === 0 && <p className="mt-3 text-sm text-slate-400">Chưa có nội dung nào.</p>}
              {clipItems.length > 0 && filteredClipItems.length === 0 && (
                <p className="mt-3 text-sm text-slate-400">Không thấy mục nào khớp “{clipQuery}”.</p>
              )}
              <ul className="mt-3 space-y-2.5">
                {filteredClipItems.map((item, i) => (
                  <li key={`${String(item.at)}-${i}`}>
                    <button onClick={() => void copyText(item.text)}
                      className="w-full rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-left transition hover:bg-white/10 active:scale-[.99]">
                      <span className="block whitespace-pre-wrap break-words text-sm">{item.text}</span>
                      <span className="mt-1 block text-xs text-slate-400">
                        {item.from ? `${item.from} · ` : ''}{formatTime(item.at)} · bấm để copy
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-6 rounded-2xl border border-sky-400/30 bg-sky-400/10 px-4 py-4 text-sm leading-relaxed text-sky-50">
                <h3 className="font-semibold">📱 iOS Shortcuts Setup (Phím tắt)</h3>
                <p className="mt-1.5 text-sky-100/90">
                  Tạo 5 phím tắt trong app Phím tắt: gửi ảnh/file từ Share Sheet, chạm mặt lưng (Back Tap)
                  gửi clipboard lên PC, lấy clipboard PC về iPhone, mở link trên PC và chụp gửi thẳng lên PC.
                  Hướng dẫn từng bước: thư mục
                  <strong> shortcuts/README.md</strong> trong repo AirBridge.
                </p>
                <p className="mt-2 break-all text-xs text-sky-100/80">Địa chỉ server: {location.origin}</p>
                <button className="btn-soft mt-3" onClick={() => void copyText(auth.token ?? '')}>
                  Copy Device Token cho Shortcuts
                </button>
                <p className="mt-2 text-xs text-sky-100/70">Token chỉ của thiết bị này — đừng chia sẻ cho ai.</p>
              </div>
            </section>
          )}

          {tab === 'link' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold">Mở link trên PC</h2>
              <p className="mt-1.5 text-sm text-slate-400">Link sẽ mở trong trình duyệt mặc định trên Windows.</p>
              <form onSubmit={onOpenLink} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="link-url" className="mb-1.5 block text-sm font-medium text-slate-300">Địa chỉ web</label>
                  <input id="link-url" className="field" type="text" inputMode="url" required
                    placeholder="https://example.com" value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)} />
                </div>
                <button className="btn-primary w-full py-3.5">Mở trên PC 🌐</button>
              </form>
            </section>
          )}

          {tab === 'remote' && (
            <section className="glass mt-4 rounded-[2rem] p-5">
              <h2 className="text-xl font-bold">Điều khiển PC từ xa</h2>
              <p className="mt-1.5 text-sm text-slate-400">
                Âm lượng, media và khóa máy. Tính năng mặc định TẮT — chủ máy bật trong
                Cài đặt trên trang desktop của PC.
              </p>
              {remoteError && (
                <p role="alert" className="mt-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">{remoteError}</p>
              )}
              <div className="mt-4 grid grid-cols-3 gap-2.5">
                {([
                  ['volume-down', '🔉', 'Giảm âm'],
                  ['mute', '🔇', 'Tắt tiếng'],
                  ['volume-up', '🔊', 'Tăng âm'],
                  ['media-prev', '⏮️', 'Bài trước'],
                  ['media-play-pause', '⏯️', 'Phát/Dừng'],
                  ['media-next', '⏭️', 'Bài sau'],
                ] as [RemoteAction, string, string][]).map(([action, icon, label]) => (
                  <button key={action} className="btn-soft flex flex-col items-center gap-1 py-3.5"
                    onClick={() => void (async () => {
                      try { await api.remote(action); setRemoteError(''); }
                      catch (e) {
                        if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
                        setRemoteError(toVietnameseError(e, 'Điều khiển thất bại'));
                      }
                    })()}>
                    <span className="text-xl">{icon}</span><span className="text-xs">{label}</span>
                  </button>
                ))}
              </div>
              <button className="btn-ghost mt-3 w-full !text-red-300 hover:!bg-red-500/15"
                onClick={() => {
                  if (!window.confirm('Khóa máy tính ngay?')) return;
                  void (async () => {
                    try { await api.remote('lock'); setRemoteError(''); toast('🔒 Đã khóa máy tính', 'ok'); }
                    catch (e) {
                      if (isUnauthorizedError(e)) { handleAuthLoss(toVietnameseError(e)); return; }
                      setRemoteError(toVietnameseError(e, 'Khóa máy thất bại'));
                    }
                  })();
                }}>
                🔒 Khóa máy tính
              </button>
            </section>
          )}
          {(tab === 'send' || tab === 'files') && (
            <TransferHistorySection
              entries={transferHistory}
              onClear={handleClearHistory}
              subtitle="Lưu trên trình duyệt này sau mỗi lần gửi/nhận file."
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

      <footer className="mt-6 space-y-1 text-center text-xs text-slate-500">
        <p>AirBridge · Chỉ hoạt động trong mạng LAN của bạn</p>
        {paired && (
          <p className="hidden sm:block">
            ⌨️ Phím tắt: <kbd className="kbd">/</kbd> hoặc <kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">K</kbd> tìm clipboard · <kbd className="kbd">Esc</kbd> đóng xem trước
          </p>
        )}
      </footer>
    </div>
  );
}
