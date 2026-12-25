import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  api, desktopWsUrl, formatBytes, formatTime, toVietnameseError,
  type ClipItem, type Device, type FileItem, type GuestPendingItem, type GuestSessionCreated,
  type GuestSessionInfo, type InboxItem, type LocalTlsStatus, type PairingCreate,
  type PlatformCapabilities, type RemoteAuditEntry, type RemoteRelaySessionCreated,
  type RemoteRelayStatus, type SettingsInfo, type WsEvent,
} from '../api';
import {
  appendTransferHistory, clearTransferHistory, loadTransferHistory, TRANSFER_HISTORY_KEY,
  type TransferHistoryEntry,
} from '../history';
import { DEFAULT_PIN_TTL_MS, getPairingCountdown } from '../pairing';
import {
  buildReceiveNotification, hasDraggedFiles, shouldShowWebNotification,
} from '../desktop-notify';
import { matchDesktopShortcut } from '../shortcuts';
import {
  FORCED_OFF_LABELS, parseSettingsBackupText, redirectSettingsInBackup, sensitiveEnabledInBackup,
  settingsBackupFilename, summarizeSettingsBackup, type SettingsBackupEnvelope,
} from '../settings-backup';
import { matchesClipSearch } from '../transfer';
import { createReconnectingWs, type ReconnectingWsHandle, type WsConnStatus } from '../ws';
import DesktopSendSection from './DesktopSendSection';
import { ClipboardAutoSyncCard, useClipboardAutoSync } from './ClipboardAutoSync';
import {
  evaluateReleaseV15,
  isAutoUpdateCheckEnabled,
  markUpdateChecked,
  RELEASES_API_URL,
  setAutoUpdateCheckEnabled,
  shouldAutoCheckForUpdate,
  type UpdateCheckResultV15,
} from '../update-check';
import {
  downloadVerifiedUpdate,
  UpdateDownloadError,
  type UpdateDownloadProgress,
} from '../update-download';
import FilePreviewModal from './FilePreviewModal';
import RemoteRelaySection, {
  isRemoteRelayConfigured,
  isRemoteRelaySessionValid,
  type RemoteRelayActionKind,
  type RemoteRelayActionResult,
  type RemoteRelayConfigPayload,
} from './RemoteRelaySection';
import { useToast } from './Toasts';
import { LanguageToggle, useI18n } from './I18nProvider';
import { CheckIcon, GlobeIcon, WifiIcon } from './icons';
import ThemeToggle from './ThemeToggle';
import TransferHistorySection from './TransferHistorySection';
import WsStatusBadge, { useRetryCountdown } from './WsStatusBadge';
import QuickStartCard from './QuickStartCard';

const DiagnosticsSection = lazy(() => import('./DiagnosticsSection'));
const GuestAccessSection = lazy(() => import('./GuestAccessSection'));
const SmartInboxSection = lazy(() => import('./SmartInboxSection'));

type DesktopTab = 'inbox' | 'guest' | 'clip' | 'settings';
type ConnectionMode = 'lan' | 'remote';

function pairUrl(data: PairingCreate): string {
  const base = data.pairUrl || data.url || data.lanUrl || `${location.origin}/`;
  if (base.includes('pair=')) return base;
  return `${base}${base.includes('?') ? '&' : '?'}pair=${encodeURIComponent(data.pin)}`;
}

const REMOTE_ACTION_LABELS: Record<string, string> = {
  'mouse-move': 'Di chuột',
  'mouse-click': 'Chuột trái',
  'mouse-right-click': 'Chuột phải',
  'mouse-scroll': 'Cuộn trang',
  'keyboard-text': 'Gõ chữ (ẩn nội dung)',
  'keyboard-key': 'Bấm phím',
  'present-prev': 'Slide trước',
  'present-next': 'Slide sau',
  'volume-up': 'Tăng âm',
  'volume-down': 'Giảm âm',
  mute: 'Tắt tiếng',
  'media-play-pause': 'Phát / Dừng',
  'media-next': 'Bài sau',
  'media-prev': 'Bài trước',
  lock: 'Khóa màn hình',
  'power-shutdown': 'Tắt máy tính (hẹn giờ)',
  'power-restart': 'Khởi động lại PC (hẹn giờ)',
  'power-cancel-shutdown': 'Hủy tắt / khởi động lại PC',
};

export default function DesktopApp() {
  const { t, locale } = useI18n();
  // Ref để toast trong effect WebSocket/copyText luôn theo ngôn ngữ hiện tại
  // mà không buộc effect nối lại WebSocket mỗi lần đổi ngôn ngữ.
  const tRef = useRef(t);
  tRef.current = t;
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<DesktopTab>('inbox');
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('lan');
  const [scrollRequest, setScrollRequest] = useState<{ target: ConnectionMode; nonce: number } | null>(null);
  const [serverName, setServerName] = useState('');
  const [pairing, setPairing] = useState<PairingCreate | null>(null);
  const [qr, setQr] = useState('');
  const [qrLightboxOpen, setQrLightboxOpen] = useState(false);
  const [lastPairedDevice, setLastPairedDevice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [devicesError, setDevicesError] = useState('');
  const [confirmRevokeDeviceId, setConfirmRevokeDeviceId] = useState<string | null>(null);
  const [renamingDeviceId, setRenamingDeviceId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [now, setNow] = useState(Date.now());
  const [transferHistory, setTransferHistory] = useState<TransferHistoryEntry[]>(() => loadTransferHistory());
  const [clipText, setClipText] = useState('');
  const [clipQuery, setClipQuery] = useState('');
  const [clipItems, setClipItems] = useState<ClipItem[]>([]);
  const clipboardAutoSync = useClipboardAutoSync(clipItems[0]?.text);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResultV15 | null>(null);
  const [updateError, setUpdateError] = useState('');
  const [updateAutoCheck, setUpdateAutoCheck] = useState<boolean>(() =>
    isAutoUpdateCheckEnabled(typeof localStorage !== 'undefined' ? localStorage : null),
  );
  const [updateDownloadState, setUpdateDownloadState] = useState<
    'idle' | 'downloading' | 'verified' | 'mismatch' | 'failed' | 'cancelled'
  >('idle');
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null);
  const updateAbortRef = useRef<AbortController | null>(null);
  const autoUpdateCheckedRef = useRef(false);
  const [inboxItems, setInboxItems] = useState<InboxItem[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxError, setInboxError] = useState('');
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [capabilities, setCapabilities] = useState<PlatformCapabilities | null>(null);
  const [settingsInfo, setSettingsInfo] = useState<SettingsInfo | null>(null);
  const [settingsError, setSettingsError] = useState('');
  const [downloadDirInput, setDownloadDirInput] = useState('');
  const [guestSessions, setGuestSessions] = useState<GuestSessionInfo[]>([]);
  const [guestPending, setGuestPending] = useState<GuestPendingItem[]>([]);
  const [guestCreating, setGuestCreating] = useState(false);
  const [latestGuestCreated, setLatestGuestCreated] = useState<GuestSessionCreated | null>(null);
  const [tlsStatus, setTlsStatus] = useState<LocalTlsStatus | null>(null);
  const [tlsBusy, setTlsBusy] = useState(false);
  const [confirmDeleteCert, setConfirmDeleteCert] = useState(false);
  const [remoteRelayStatus, setRemoteRelayStatus] = useState<RemoteRelayStatus | null>(null);
  const [remoteRelayLoaded, setRemoteRelayLoaded] = useState(false);
  const [remoteRelayBusy, setRemoteRelayBusy] = useState(false);
  const [remoteRelayAction, setRemoteRelayAction] = useState<RemoteRelayActionKind>('idle');
  const [remoteRelayError, setRemoteRelayError] = useState('');
  const [latestRemoteRelayCreated, setLatestRemoteRelayCreated] =
    useState<RemoteRelaySessionCreated | null>(null);
  const [advancedSettingsOpen, setAdvancedSettingsOpen] = useState(false);
  const [settingsBackupBusy, setSettingsBackupBusy] = useState(false);
  const [pendingSettingsImport, setPendingSettingsImport] = useState<{
    fileName: string;
    envelope: SettingsBackupEnvelope;
  } | null>(null);
  const settingsImportInputRef = useRef<HTMLInputElement>(null);
  const [remoteAudit, setRemoteAudit] = useState<RemoteAuditEntry[]>([]);
  const [wsStatus, setWsStatus] = useState<WsConnStatus>({ state: 'connecting', attempt: 0, nextRetryAt: null });
  const [windowDragOver, setWindowDragOver] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<{ files: File[]; nonce: number } | null>(null);
  const [openPickerNonce, setOpenPickerNonce] = useState(0);

  const isDropModeRef = useRef(false);
  const isDropMode =
    typeof location !== 'undefined' &&
    new URLSearchParams(location.search).get('mode') === 'drop';
  isDropModeRef.current = isDropMode;

  const wsRef = useRef<ReconnectingWsHandle | null>(null);
  const lanPairingRef = useRef<HTMLElement>(null);
  const remotePanelRef = useRef<HTMLElement>(null);
  const creatingRef = useRef(false);
  const remoteRelayBusyRef = useRef(false);
  const remoteRelayStatusRef = useRef<RemoteRelayStatus | null>(null);
  remoteRelayStatusRef.current = remoteRelayStatus;
  const clipInputRef = useRef<HTMLTextAreaElement>(null);
  const clipSearchRef = useRef<HTMLInputElement>(null);
  const pendingFocusClipSearchRef = useRef(false);
  const qrCloseBtnRef = useRef<HTMLButtonElement>(null);
  const downloadDirDirtyRef = useRef(false);
  const settingsInfoRef = useRef<SettingsInfo | null>(null);
  settingsInfoRef.current = settingsInfo;
  const dragDepthRef = useRef(0);
  const dropSeqRef = useRef(0);

  const retryWaitSec = useRetryCountdown(wsStatus.state === 'reconnecting' ? wsStatus.nextRetryAt : null);

  useEffect(() => {
    if (!confirmRevokeDeviceId && !confirmDeleteCert) return;
    const t = setTimeout(() => {
      setConfirmRevokeDeviceId(null);
      setConfirmDeleteCert(false);
    }, 6000);
    return () => clearTimeout(t);
  }, [confirmRevokeDeviceId, confirmDeleteCert]);

  const handleClearHistory = useCallback(() => {
    clearTransferHistory();
    setTransferHistory([]);
    toast('Đã xóa lịch sử truyền', 'ok');
  }, [toast]);

  const notifyReceive = useCallback(
    (kind: 'upload' | 'camera', fileName: string, from?: string) => {
      const enabled = settingsInfoRef.current?.settings.desktopNotifications ?? true;
      const permission = typeof Notification !== 'undefined' ? Notification.permission : null;
      if (
        !shouldShowWebNotification({
          enabled,
          permission,
          documentHidden: document.hidden,
          documentHasFocus: document.hasFocus(),
          isDropMode: isDropModeRef.current,
        })
      ) {
        return;
      }
      try {
        const content = buildReceiveNotification({ kind, fileName, from });
        const notif = new Notification(content.title, { body: content.body, tag: content.tag });
        notif.onclick = () => {
          window.focus();
          notif.close();
        };
      } catch {
        /* trình duyệt không cho hiện thông báo thì toast trong trang vẫn còn */
      }
    },
    [],
  );

  const loadSettings = useCallback(async (forceSyncInput = false) => {
    try {
      const info = await api.settings();
      setSettingsInfo(info);
      if (info.capabilities) setCapabilities(info.capabilities);
      setSettingsError('');
      if (info.serverName) setServerName(info.serverName);
      if (forceSyncInput || !downloadDirDirtyRef.current) {
        setDownloadDirInput(info.settings.downloadDir);
        downloadDirDirtyRef.current = false;
      }
    } catch (e) {
      setSettingsError(
        toVietnameseError(e, 'Không tải được cài đặt (chỉ chỉnh được trên chính máy tính chạy AirBridge).'),
      );
    }
  }, []);

  const loadInbox = useCallback(async () => {
    setInboxLoading(true);
    try {
      const res = await api.inbox();
      setInboxItems(res.items ?? []);
      setCapabilities(res.capabilities ?? null);
      setInboxError('');
    } catch (e) {
      setInboxError(toVietnameseError(e, 'Không tải được Hộp thư PC'));
    } finally {
      setInboxLoading(false);
    }
  }, []);

  const loadGuests = useCallback(async () => {
    try {
      const res = await api.guestSessions();
      setGuestSessions(res.sessions ?? []);
      setGuestPending(res.pending ?? []);
    } catch {
      /* giữ trạng thái cũ */
    }
  }, []);

  const loadTls = useCallback(async () => {
    try {
      setTlsStatus(await api.tlsStatus());
    } catch {
      /* bỏ qua */
    }
  }, []);

  const loadRemoteRelay = useCallback(async (): Promise<RemoteRelayStatus | null> => {
    try {
      const next = await api.remoteRelayStatus();
      setRemoteRelayStatus(next);
      remoteRelayStatusRef.current = next;
      const st = next.activeSession;
      if (
        st &&
        !st.lastError &&
        (st.state === 'waiting_peer' ||
          st.state === 'handshaking' ||
          st.state === 'connected' ||
          st.state === 'receiving' ||
          st.state === 'completed')
      ) {
        setRemoteRelayError('');
      }
      if (!st || st.state === 'closed' || st.state === 'expired') {
        setLatestRemoteRelayCreated((cur) => (cur && cur.session.id !== st?.id ? null : cur));
      }
      return next;
    } catch (e) {
      if (!remoteRelayStatusRef.current) {
        setRemoteRelayError(
          toVietnameseError(e, 'Chỉ quản lý tính năng Gửi từ xa ngay trên máy tính chủ.'),
        );
      }
      return null;
    } finally {
      setRemoteRelayLoaded(true);
    }
  }, []);

  const requestScrollToMode = useCallback((target: ConnectionMode) => {
    setScrollRequest((prev) => ({ target, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const openRemotePanelOnly = useCallback(() => {
    setConnectionMode('remote');
    requestScrollToMode('remote');
  }, [requestScrollToMode]);

  useEffect(() => {
    if (!scrollRequest) return;
    const el = scrollRequest.target === 'remote' ? remotePanelRef.current : lanPairingRef.current;
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [scrollRequest]);

  const loadRemoteAudit = useCallback(async () => {
    try {
      const res = await api.remoteAudit();
      setRemoteAudit(res.entries ?? []);
    } catch {
      /* bỏ qua */
    }
  }, []);

  async function handleCreateGuestSession(opts: { label: string; ttlMinutes: number }) {
    setGuestCreating(true);
    try {
      const created = await api.createGuestSession(opts);
      setLatestGuestCreated(created);
      toast(t('guestAccess.toastOpened'), 'ok');
      void loadGuests();
    } catch (e) {
      toast(locale === 'vi' ? toVietnameseError(e, t('guestAccess.toastCreateFailed')) : t('guestAccess.toastCreateFailed'), 'error');
    } finally {
      setGuestCreating(false);
    }
  }

  async function handleRevokeGuestSession(id: string) {
    try {
      await api.revokeGuestSession(id);
      setLatestGuestCreated((cur) => (cur?.session.id === id ? null : cur));
      toast(t('guestAccess.toastRevoked'), 'ok');
      void loadGuests();
    } catch (e) {
      toast(locale === 'vi' ? toVietnameseError(e, t('guestAccess.toastRevokeFailed')) : t('guestAccess.toastRevokeFailed'), 'error');
    }
  }

  async function handleApproveGuestPending(id: string) {
    try {
      await api.approveGuestPending(id);
      toast(t('guestAccess.toastApproved'), 'ok');
      void loadGuests();
      void loadInbox();
    } catch (e) {
      toast(locale === 'vi' ? toVietnameseError(e, t('guestAccess.toastApproveFailed')) : t('guestAccess.toastApproveFailed'), 'error');
    }
  }

  async function handleRejectGuestPending(id: string) {
    try {
      await api.rejectGuestPending(id);
      toast(t('guestAccess.toastRejected'), 'info');
      void loadGuests();
    } catch (e) {
      toast(locale === 'vi' ? toVietnameseError(e, t('guestAccess.toastRejectFailed')) : t('guestAccess.toastRejectFailed'), 'error');
    }
  }

  async function handleGenerateTlsCert() {
    setTlsBusy(true);
    try {
      const next = await api.generateTlsCert();
      setTlsStatus(next);
      toast('Đã tạo chứng chỉ HTTPS cục bộ mới', 'ok');
    } catch (e) {
      toast(toVietnameseError(e, 'Không tạo được chứng chỉ cục bộ'), 'error');
    } finally {
      setTlsBusy(false);
    }
  }

  async function handleDeleteTlsCert() {
    setConfirmDeleteCert(false);
    setTlsBusy(true);
    try {
      const next = await api.deleteTlsCert();
      setTlsStatus(next);
      void loadSettings();
      toast('Đã xóa chứng chỉ cục bộ và tắt HTTPS', 'info');
    } catch (e) {
      toast(toVietnameseError(e, 'Không xóa được chứng chỉ'), 'error');
    } finally {
      setTlsBusy(false);
    }
  }

  async function saveRemoteRelayConfigInternal(
    payload: RemoteRelayConfigPayload,
  ): Promise<RemoteRelayActionResult> {
    setRemoteRelayError('');
    setRemoteRelayAction(
      payload.relayUrl !== undefined ||
        payload.registerToken !== undefined ||
        payload.senderUrl !== undefined
        ? 'saving'
        : 'enabling',
    );
    try {
      const next = await api.updateRemoteRelayConfig(payload);
      setRemoteRelayStatus(next);
      remoteRelayStatusRef.current = next;
      if (payload.enabled === false || payload.clearRegisterToken) {
        setLatestRemoteRelayCreated(null);
      }
      void loadSettings();
      toast(
        payload.clearRegisterToken
          ? 'Đã xóa mã đăng ký relay'
          : payload.relayUrl !== undefined ||
              payload.registerToken !== undefined ||
              payload.senderUrl !== undefined
            ? 'Đã lưu cấu hình relay tự host'
            : payload.enabled === true
              ? 'Đã bật tính năng Gửi từ xa (khác mạng)'
              : 'Đã tắt tính năng Gửi từ xa',
        'ok',
      );
      return { ok: true, saved: true, status: next };
    } catch (e) {
      const msg = toVietnameseError(e, 'Không lưu được cấu hình relay từ xa');
      setRemoteRelayError(msg);
      toast(msg, 'error');
      void loadRemoteRelay();
      return { ok: false, saved: false, error: msg };
    }
  }

  async function createRemoteRelaySessionInternal(payload: {
    label?: string;
    ttlMinutes?: number;
  }): Promise<RemoteRelayActionResult> {
    setRemoteRelayError('');
    setRemoteRelayAction('creating');
    try {
      const created = await api.createRemoteRelaySession(payload);
      setLatestRemoteRelayCreated(created);
      setRemoteRelayStatus((prev) => {
        const next = prev ? { ...prev, activeSession: created.session } : prev;
        remoteRelayStatusRef.current = next;
        return next;
      });
      void loadRemoteRelay();
      toast('Đã tạo mã QR gửi từ xa (hạn 10 phút) — quét bằng Camera iPhone nhé', 'ok');
      return { ok: true, created };
    } catch (e) {
      const msg = toVietnameseError(e, 'Không kết nối được tới máy chủ relay tự host');
      setRemoteRelayError(msg);
      toast(msg, 'error');
      void loadRemoteRelay();
      return { ok: false, error: msg };
    }
  }

  async function handleSaveRemoteRelayConfig(
    payload: RemoteRelayConfigPayload,
  ): Promise<RemoteRelayActionResult> {
    if (remoteRelayBusyRef.current) return { ok: false };
    remoteRelayBusyRef.current = true;
    setRemoteRelayBusy(true);
    try {
      return await saveRemoteRelayConfigInternal(payload);
    } finally {
      remoteRelayBusyRef.current = false;
      setRemoteRelayBusy(false);
      setRemoteRelayAction('idle');
    }
  }

  async function handleCreateRemoteRelaySession(payload: {
    label?: string;
    ttlMinutes?: number;
  }): Promise<RemoteRelayActionResult> {
    if (remoteRelayBusyRef.current) return { ok: false };
    remoteRelayBusyRef.current = true;
    setRemoteRelayBusy(true);
    try {
      return await createRemoteRelaySessionInternal(payload);
    } finally {
      remoteRelayBusyRef.current = false;
      setRemoteRelayBusy(false);
      setRemoteRelayAction('idle');
    }
  }

  async function handleSaveAndAutoCreateRemoteRelay(
    payload: RemoteRelayConfigPayload,
    sessionLabel = 'Gửi từ xa',
  ): Promise<RemoteRelayActionResult> {
    if (remoteRelayBusyRef.current) return { ok: false };
    remoteRelayBusyRef.current = true;
    setRemoteRelayBusy(true);
    try {
      const saved = await saveRemoteRelayConfigInternal(payload);
      if (!saved.ok || !saved.status) return saved;
      if (
        payload.enabled !== false &&
        !payload.clearRegisterToken &&
        isRemoteRelayConfigured(saved.status) &&
        !isRemoteRelaySessionValid(saved.status.activeSession, Date.now())
      ) {
        if (!saved.status.enabled) {
          const enabledRes = await saveRemoteRelayConfigInternal({ enabled: true });
          if (!enabledRes.ok) return { ...enabledRes, saved: true };
        }
        const createdRes = await createRemoteRelaySessionInternal({
          label: sessionLabel.trim() || 'Gửi từ xa',
          ttlMinutes: 10,
        });
        return { ...createdRes, saved: true, status: saved.status };
      }
      return saved;
    } finally {
      remoteRelayBusyRef.current = false;
      setRemoteRelayBusy(false);
      setRemoteRelayAction('idle');
    }
  }

  async function handleEnableAndCreateRemoteRelay(
    sessionLabel = 'Gửi từ xa',
  ): Promise<RemoteRelayActionResult> {
    if (remoteRelayBusyRef.current) return { ok: false };
    remoteRelayBusyRef.current = true;
    setRemoteRelayBusy(true);
    try {
      const current = (await loadRemoteRelay()) ?? remoteRelayStatusRef.current;
      if (!current || !isRemoteRelayConfigured(current)) {
        return { ok: false };
      }
      if (isRemoteRelaySessionValid(current.activeSession, Date.now())) {
        setRemoteRelayError('');
        return { ok: true, status: current };
      }
      if (!current.enabled) {
        const enabledRes = await saveRemoteRelayConfigInternal({ enabled: true });
        if (!enabledRes.ok) return enabledRes;
      }
      return await createRemoteRelaySessionInternal({
        label: sessionLabel.trim() || 'Gửi từ xa',
        ttlMinutes: 10,
      });
    } finally {
      remoteRelayBusyRef.current = false;
      setRemoteRelayBusy(false);
      setRemoteRelayAction('idle');
    }
  }

  async function handleCloseRemoteRelaySession(): Promise<RemoteRelayActionResult> {
    if (remoteRelayBusyRef.current) return { ok: false };
    remoteRelayBusyRef.current = true;
    setRemoteRelayBusy(true);
    setRemoteRelayAction('closing');
    setRemoteRelayError('');
    try {
      const res = await api.closeRemoteRelaySession();
      setLatestRemoteRelayCreated(null);
      setRemoteRelayStatus(res.status);
      remoteRelayStatusRef.current = res.status;
      toast('Đã đóng phiên gửi từ xa', 'info');
      return { ok: true, status: res.status };
    } catch (e) {
      const msg = toVietnameseError(e, 'Không đóng được phiên gửi từ xa');
      setRemoteRelayError(msg);
      toast(msg, 'error');
      return { ok: false, error: msg };
    } finally {
      remoteRelayBusyRef.current = false;
      setRemoteRelayBusy(false);
      setRemoteRelayAction('idle');
    }
  }

  async function patchSettings(patch: Partial<SettingsInfo['settings']>, okMsg: string) {
    try {
      const info = await api.updateSettings(patch);
      setSettingsInfo((prev) =>
        prev ? { ...prev, ...info, localUrl: info.localUrl } : info,
      );
      if (info.capabilities) setCapabilities(info.capabilities);
      setSettingsError('');
      if ('downloadDir' in patch) {
        setDownloadDirInput(info.settings.downloadDir);
        downloadDirDirtyRef.current = false;
      }
      toast(okMsg, 'ok');
    } catch (e) {
      toast(toVietnameseError(e, 'Không lưu được cài đặt'), 'error');
      void loadSettings(true);
    }
  }

  async function handleToggleDesktopNotifications(enabled: boolean) {
    if (enabled && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        /* người dùng từ chối thì app Electron vẫn báo như thường */
      }
    }
    await patchSettings(
      { desktopNotifications: enabled },
      enabled ? 'Đã bật thông báo desktop khi nhận file xong' : 'Đã tắt thông báo desktop',
    );
    if (enabled && typeof Notification !== 'undefined' && Notification.permission === 'denied') {
      toast(
        'Trình duyệt đang chặn thông báo của trang này nên tab trình duyệt sẽ không báo; app AirBridge (Electron) vẫn hiện thông báo như thường.',
        'info',
      );
    }
  }

  async function handleCheckForUpdate(silent = false) {
    setUpdateChecking(true);
    if (!silent) {
      setUpdateError('');
      setUpdateResult(null);
    }
    try {
      const res = await fetch(RELEASES_API_URL, {
        headers: { accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(String(res.status));
      const result = evaluateReleaseV15(settingsInfo?.version ?? '1.5.0', await res.json());
      if (!result) throw new Error('bad payload');
      markUpdateChecked(typeof localStorage !== 'undefined' ? localStorage : null, Date.now());
      setUpdateResult(result);
      if (silent && result.hasUpdate) {
        toast(`Đã có AirBridge v${result.latest} — vào Cài đặt để tải bản mới`, 'info');
      }
    } catch {
      if (!silent) setUpdateError(t('update.error'));
    } finally {
      setUpdateChecking(false);
    }
  }

  // v1.5: tự kiểm tra bản mới khi mở app — chỉ khi người dùng đã bật (opt-in,
  // mặc định tắt), tối đa 1 lần/ngày, không chặn khởi động, lỗi thì im lặng.
  useEffect(() => {
    if (autoUpdateCheckedRef.current || !settingsInfo?.version) return;
    autoUpdateCheckedRef.current = true;
    const storage = typeof localStorage !== 'undefined' ? localStorage : null;
    if (shouldAutoCheckForUpdate(storage, Date.now())) {
      void handleCheckForUpdate(true);
    }
  }, [settingsInfo?.version]);

  // Tải Setup .exe ngay trong app theo dòng (streaming): tiến độ thật, hủy được,
  // băm SHA-256 tăng dần từng chunk, khớp digest mới lưu file.
  // KHÔNG tự chạy installer (app chưa ký số): người dùng tự mở file đã tải.
  async function handleDownloadUpdate() {
    const asset = updateResult?.setupAsset;
    if (!asset || updateDownloadState === 'downloading') return;
    const controller = new AbortController();
    updateAbortRef.current = controller;
    setUpdateDownloadState('downloading');
    setUpdateProgress({ receivedBytes: 0, totalBytes: asset.size, percent: asset.size > 0 ? 0 : null });
    try {
      const blob = await downloadVerifiedUpdate(asset, {
        signal: controller.signal,
        onProgress: setUpdateProgress,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = asset.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setUpdateDownloadState('verified');
      toast(`Đã tải ${asset.name} và khớp SHA-256 — mở file để cài bản mới`, 'ok');
    } catch (err) {
      if (err instanceof UpdateDownloadError && err.code === 'aborted') {
        setUpdateDownloadState('cancelled');
        toast('Đã hủy tải bản cập nhật — không lưu file nào', 'info');
      } else if (
        err instanceof UpdateDownloadError &&
        (err.code === 'digest-mismatch' || err.code === 'size-mismatch')
      ) {
        setUpdateDownloadState('mismatch');
        toast('File tải về KHÔNG khớp kích thước/SHA-256 của GitHub — đã hủy, không lưu file', 'error');
      } else {
        setUpdateDownloadState('failed');
        toast('Chưa tải được bản mới trong app — hãy mở trang tải về của GitHub', 'error');
      }
    } finally {
      if (updateAbortRef.current === controller) updateAbortRef.current = null;
    }
  }

  async function handleExportSettings() {
    setSettingsBackupBusy(true);
    try {
      const backup = await api.exportSettings();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = settingsBackupFilename();
      a.click();
      URL.revokeObjectURL(url);
      toast('Đã xuất file sao lưu cấu hình (không chứa mật khẩu/token)', 'ok');
    } catch (e) {
      toast(toVietnameseError(e, 'Không xuất được cấu hình'), 'error');
    } finally { setSettingsBackupBusy(false); }
  }

  async function handlePickSettingsImport(file: File) {
    try {
      const parsed = parseSettingsBackupText(await file.text());
      if (!parsed.ok) {
        toast(parsed.error, 'error');
        return;
      }
      setPendingSettingsImport({ fileName: file.name, envelope: parsed.envelope });
    } catch {
      toast('Không đọc được file đã chọn', 'error');
    }
  }

  async function handleConfirmSettingsImport() {
    if (!pendingSettingsImport) return;
    setSettingsBackupBusy(true);
    try {
      const result = await api.importSettings(pendingSettingsImport.envelope);
      setPendingSettingsImport(null);
      setSettingsInfo((prev) => (prev ? { ...prev, ...result, localUrl: result.localUrl } : result));
      setDownloadDirInput(result.settings.downloadDir);
      downloadDirDirtyRef.current = false;
      void loadRemoteRelay();
      const notes: string[] = [];
      if (result.forcedOff.length > 0) {
        notes.push(
          `đã giữ TẮT vì an toàn: ${result.forcedOff.map((k) => FORCED_OFF_LABELS[k] ?? k).join(', ')} (bật lại thủ công nếu cần)`,
        );
      }
      if (result.skipped.includes('downloadDir')) {
        notes.push('thư mục nhận trong file không dùng được trên máy này nên giữ nguyên thư mục hiện tại');
      }
      toast(
        notes.length > 0
          ? `Đã nhập cấu hình — ${notes.join('; ')}`
          : 'Đã nhập cấu hình sao lưu',
        'ok',
      );
    } catch (e) {
      toast(toVietnameseError(e, 'Không nhập được cấu hình'), 'error');
    } finally { setSettingsBackupBusy(false); }
  }

  async function handleSendInboxText(text: string) {
    try {
      const created = await api.sendInboxText({ text });
      setInboxItems((prev) => [created, ...prev.filter((x) => x.id !== created.id)].slice(0, 300));
      toast(
        created.linkSafety === 'blocked'
          ? 'Đã lưu ghi chú (liên kết không an toàn đã bị chặn mở)'
          : 'Đã lưu vào Hộp thư PC',
        created.linkSafety === 'blocked' ? 'info' : 'ok',
      );
    } catch (e) {
      toast(toVietnameseError(e, 'Không thêm được vào Hộp thư'), 'error');
    }
  }

  async function handleOpenInboxItem(item: InboxItem) {
    try {
      const res = await api.openInboxItem(item.id);
      toast(res.opened === 'link' ? 'Đã mở link trên PC 🌐' : 'Đã mở file trên PC 🖥️', 'ok');
    } catch (e) {
      toast(toVietnameseError(e, 'Không mở được mục này trên PC'), 'error');
    }
  }

  async function handleOpenInboxFolder(item: InboxItem) {
    try {
      await api.openInboxFolder(item.id);
      toast('Đã mở thư mục chứa file 📂', 'ok');
    } catch (e) {
      toast(toVietnameseError(e, 'Không mở được thư mục trên PC'), 'error');
    }
  }

  async function handleBulkDeleteInbox(ids: string[]) {
    try {
      const result = await api.bulkDeleteInbox(ids);
      const gone = new Set(result.deleted);
      setInboxItems((prev) => prev.filter((x) => !gone.has(x.id)));
      void loadInbox();
      return result;
    } catch (e) {
      throw new Error(toVietnameseError(e, 'Không xóa được file đã chọn'));
    }
  }

  async function handleBulkDownloadZip(ids: string[]) {
    try {
      return await api.downloadInboxZip(ids);
    } catch (e) {
      throw new Error(toVietnameseError(e, 'Không tạo được file ZIP'));
    }
  }

  async function handleSaveInboxText(item: InboxItem) {
    try {
      const res = await api.saveInboxText(item.id);
      setInboxItems((prev) => prev.map((x) => (x.id === item.id ? res.item : x)));
      toast(`Đã lưu thành file ${res.file.relativePath}`, 'ok');
    } catch (e) {
      toast(toVietnameseError(e, 'Không lưu được file văn bản'), 'error');
    }
  }

  const loadClip = useCallback(async () => {
    try { setClipItems((await api.clipboard()).items ?? []); } catch { /* giữ lịch sử cũ */ }
  }, []);

  const loadDevices = useCallback(async () => {
    try { setDevices(await api.devices()); setDevicesError(''); }
    catch (e) { setDevicesError(toVietnameseError(e, 'Không tải được danh sách thiết bị')); }
  }, []);

  const copyText = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(tRef.current('common.copied'), 'ok');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? tRef.current('common.copied') : tRef.current('common.copyFailed'), ok ? 'ok' : 'error');
    }
  }, [toast]);

  const quickPaste = useCallback(async () => {
    if (!navigator.clipboard?.readText) {
      clipInputRef.current?.focus();
      toast('Hãy bấm Ctrl+V vào ô nhập hoặc bấm “Lấy từ bộ nhớ tạm PC”', 'info');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast('Bộ nhớ tạm hiện đang trống', 'info');
        return;
      }
      setClipText(text);
      clipInputRef.current?.focus();
      toast('Đã dán vào ô nhập', 'ok');
    } catch {
      clipInputRef.current?.focus();
      toast('Trình duyệt chặn đọc tự động — hãy bấm Ctrl+V vào ô nhập', 'info');
    }
  }, [toast]);

  useEffect(() => {
    api.status().then((s) => setServerName(s.serverName ?? '')).catch(() => {});
    void loadDevices();
    void loadClip();
    void loadInbox();
    void loadSettings();
    void loadGuests();
    void loadTls();
    void loadRemoteRelay();
    void loadRemoteAudit();
    const poll = setInterval(() => { void loadDevices(); void loadClip(); }, 8000);

    const handle = createReconnectingWs({
      getUrl: desktopWsUrl,
      onStatus: setWsStatus,
      onOpen: ({ reconnected }) => {
        api.status().then((s) => setServerName(s.serverName ?? '')).catch(() => {});
        void loadDevices();
        void loadClip();
        void loadInbox();
        void loadSettings();
        void loadGuests();
        void loadTls();
        void loadRemoteRelay();
        void loadRemoteAudit();
        if (reconnected) {
          toast('🟢 Đã nối lại với máy chủ AirBridge', 'ok');
        }
      },
      onUnauthorized: () => {
        toast('Trang quản lý này chỉ mở trên chính máy tính chạy AirBridge', 'error');
      },
      onMessage: (raw) => {
        let msg: WsEvent;
        try { msg = JSON.parse(raw) as WsEvent; } catch { return; }
        if (msg.type === 'open-link' && msg.url) {
          const opened = window.open(msg.url, '_blank', 'noopener');
          if (opened) toast(`Đã mở link từ ${msg.from ?? 'iPhone'}`, 'ok');
          else toast(`Trình duyệt chặn mở tab mới — hãy cho phép popup hoặc mở link: ${msg.url}`, 'error');
        } else if (msg.type === 'inbox-deleted' && msg.ids) {
          const gone = new Set(msg.ids);
          setInboxItems((prev) => prev.filter((x) => !gone.has(x.id)));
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
          const name = msg.file?.name ?? '';
          toast(`📥 Nhận file mới: ${name} từ ${msg.from ?? 'iPhone'}`, 'ok');
          if (name) notifyReceive('upload', name, msg.from);
          if (name) {
            setTransferHistory(
              appendTransferHistory({
                fileName: name,
                direction: 'download',
                size: msg.file?.size ?? 0,
                status: 'done',
                checksumStatus: msg.file?.checksumStatus,
                sha256: msg.file?.sha256,
                deviceName: msg.from,
              }),
            );
          }
          void loadInbox();
        } else if (msg.type === 'guest-session') {
          void loadGuests();
        } else if (msg.type === 'guest-pending') {
          if (msg.action === 'added' && msg.item) {
            const isRemote = msg.item.sessionId.startsWith('remote:');
            toast(
              isRemote
                ? `🌍 Nhận file từ xa “${msg.item.title}” — đang ở khu cách ly chờ bạn duyệt`
                : tRef.current('guestAccess.toastJustSent', { title: msg.item.title }),
              'info',
              {
                label: isRemote ? 'Xem ngay' : tRef.current('guestAccess.toastViewNow'),
                onClick: () => {
                  if (isRemote) {
                    openRemotePanelOnly();
                  } else {
                    setActiveTab('guest');
                  }
                },
              },
            );
          }
          void loadGuests();
        } else if (msg.type === 'remote-relay') {
          void loadRemoteRelay();
        } else if (msg.type === 'camera') {
          const name = msg.file?.name ?? '';
          toast(`📸 Ảnh mới chụp: ${name} từ ${msg.from ?? 'iPhone'}`, 'ok');
          if (name) notifyReceive('camera', name, msg.from);
          if (name) {
            setTransferHistory(appendTransferHistory({ fileName: name, direction: 'download', size: msg.file?.size ?? 0, status: 'done', sha256: msg.file?.sha256, checksumStatus: msg.file?.checksumStatus, deviceName: msg.from }));
          }
          void loadInbox();
        } else if (msg.type === 'pairing') {
          const deviceLabel = msg.device?.name ?? 'thiết bị mới';
          toast(`📱 Đã ghép đôi thành công: ${deviceLabel}`, 'ok');
          setLastPairedDevice(deviceLabel);
          setPairing(null);
          setQr('');
          setQrLightboxOpen(false);
          void loadDevices();
        } else if (msg.type === 'presence' && msg.deviceId) {
          setDevices((prev) =>
            prev
              ? prev.map((d) =>
                  (d.id ?? d.deviceId) === msg.deviceId
                    ? { ...d, online: Boolean(msg.online), lastSeenAt: new Date().toISOString() }
                    : d,
                )
              : prev,
          );
        } else if (msg.type === 'revoke') {
          toast('Một thiết bị vừa ngắt ghép đôi', 'info');
          void loadDevices();
        } else if (msg.type === 'settings' && msg.settings) {
          void loadSettings();
          void loadRemoteRelay();
        } else if (msg.type === 'clipboard') {
          const text = msg.item?.text ?? '';
          const preview = text.length > 70 ? `${text.slice(0, 70)}…` : text;
          if (msg.item?.source === 'system') {
            toast(`📋 Đã lấy chữ mới từ máy tính: ${preview}`, 'info');
          } else {
            const from = msg.item?.from || 'điện thoại';
            toast(
              `📋 Chữ mới từ ${from}: ${preview}`,
              'ok',
              text ? { label: 'Sao chép', onClick: () => void copyText(text) } : undefined,
            );
          }
          void loadClip();
        }
      },
    });
    wsRef.current = handle;

    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      handle.close();
      wsRef.current = null;
    };
  }, [loadDevices, loadClip, loadInbox, loadSettings, loadGuests, loadTls, loadRemoteRelay, loadRemoteAudit, copyText, toast, notifyReceive, openRemotePanelOnly]);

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
    if (activeTab === 'clip' && pendingFocusClipSearchRef.current) {
      pendingFocusClipSearchRef.current = false;
      clipSearchRef.current?.focus();
      clipSearchRef.current?.select();
    }
    if (activeTab === 'settings') {
      void loadRemoteRelay();
      void loadRemoteAudit();
    }
  }, [activeTab, loadRemoteRelay, loadRemoteAudit]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = matchDesktopShortcut(e, { hasOpenModal: qrLightboxOpen || Boolean(previewFile) });
      if (action === 'close-modal') {
        e.preventDefault();
        setQrLightboxOpen(false);
        setPreviewFile(null);
      } else if (action === 'open-send-picker') {
        e.preventDefault();
        if ((devices?.length ?? 0) === 0) {
          toast('Chưa có iPhone nào kết nối. Hãy ghép đôi iPhone trước rồi gửi file.', 'error');
        } else {
          setActiveTab('inbox');
          setOpenPickerNonce((n) => n + 1);
        }
      } else if (action === 'focus-clipboard-search') {
        e.preventDefault();
        if (activeTab === 'clip') {
          clipSearchRef.current?.focus();
          clipSearchRef.current?.select();
        } else {
          pendingFocusClipSearchRef.current = true;
          setActiveTab('clip');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [qrLightboxOpen, previewFile, activeTab, devices, toast]);

  // Kéo-thả file ở bất kỳ đâu trong cửa sổ desktop: hiện lớp phủ, thả là gửi
  // tới thiết bị đã ghép (chuyển về tab Hộp thư để thấy tiến trình). Chỉ chặn
  // khi kéo file thật — kéo chữ vào ô nhập giữ nguyên. preventDefault ở
  // dragover/drop cũng ngăn trình duyệt tự mở file làm mất trang AirBridge.
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!hasDraggedFiles(e.dataTransfer?.types)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setWindowDragOver(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasDraggedFiles(e.dataTransfer?.types)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasDraggedFiles(e.dataTransfer?.types)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setWindowDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasDraggedFiles(e.dataTransfer?.types)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setWindowDragOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length === 0) return;
      if (!isDropModeRef.current) setActiveTab('inbox');
      dropSeqRef.current += 1;
      setDroppedFiles({ files, nonce: dropSeqRef.current });
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  useEffect(() => {
    if (!qrLightboxOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    qrCloseBtnRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [qrLightboxOpen]);

  async function createPin() {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    try {
      const data = await api.createPairing();
      setNow(Date.now());
      setLastPairedDevice(null);
      setQrLightboxOpen(false);
      setPairing(data);
      setQr(await QRCode.toDataURL(pairUrl(data), {
        width: 560, margin: 2, color: { dark: '#0b1020', light: '#ffffff' },
      }));
      toast('Đã tạo mã QR & PIN ghép đôi — dùng iPhone quét ngay nhé', 'ok');
    } catch (e) {
      toast(
        toVietnameseError(e, 'Không tạo được mã ghép đôi (chỉ tạo được trên chính máy tính chạy AirBridge)'),
        'error',
      );
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  function handleSelectLanMode() {
    setConnectionMode('lan');
    requestScrollToMode('lan');
    const currentCountdown = getPairingCountdown(
      pairing?.expiresAt,
      Date.now(),
      pairing?.ttlMs ?? DEFAULT_PIN_TTL_MS,
    );
    const hasValidPin = Boolean(pairing && currentCountdown && !currentCountdown.isExpired);
    if (!hasValidPin && !creatingRef.current) {
      void createPin();
    }
  }

  function handleSelectRemoteMode() {
    setConnectionMode('remote');
    requestScrollToMode('remote');
    if (remoteRelayBusyRef.current) return;
    void handleEnableAndCreateRemoteRelay();
  }

  async function revoke(device: Device) {
    const id = device.id ?? device.deviceId;
    const name = device.deviceName ?? device.name ?? 'thiết bị này';
    if (!id) return;
    setConfirmRevokeDeviceId(null);
    try {
      await api.revokeDevice(id);
      toast(`Đã ngắt ghép đôi với ${name}`, 'ok');
      void loadDevices();
    } catch (e) { toast(toVietnameseError(e, 'Thu hồi thất bại'), 'error'); }
  }

  async function renameDevice(device: Device) {
    const id = device.id ?? device.deviceId;
    const name = renameDraft.trim();
    if (!id || !name) return;
    try {
      await api.renameDevice(id, name);
      toast(`Đã đổi tên thiết bị thành ${name}`, 'ok');
      setRenamingDeviceId(null);
      void loadDevices();
    } catch (e) { toast(toVietnameseError(e, 'Đổi tên thất bại'), 'error'); }
  }

  const filteredClipItems = useMemo(
    () => clipItems.filter((item) => matchesClipSearch(item, clipQuery)),
    [clipItems, clipQuery],
  );

  const countdown = useMemo(
    () => getPairingCountdown(pairing?.expiresAt, now, pairing?.ttlMs ?? DEFAULT_PIN_TTL_MS),
    [pairing?.expiresAt, pairing?.ttlMs, now],
  );
  const isPinExpired = Boolean(countdown?.isExpired);
  const isPinActive = Boolean(pairing && countdown && !countdown.isExpired);

  const activeGuestCount = useMemo(
    () => guestSessions.filter((s) => !s.revoked && s.expiresAt > now).length,
    [guestSessions, now],
  );
  const lanGuestPending = useMemo(
    () => guestPending.filter((p) => !p.sessionId.startsWith('remote:')),
    [guestPending],
  );
  const remotePending = useMemo(
    () => guestPending.filter((p) => p.sessionId.startsWith('remote:')),
    [guestPending],
  );

  useEffect(() => {
    if (isPinExpired && qrLightboxOpen) setQrLightboxOpen(false);
  }, [isPinExpired, qrLightboxOpen]);

  const qrIsLocalhost = pairing && !pairing.pairUrl && !pairing.url && !pairing.lanUrl
    && ['localhost', '127.0.0.1'].includes(location.hostname);

  const pairingStatusBadge = isPinActive
    ? { label: '🟡 Chờ iPhone quét QR', cls: 'border-amber-400/40 bg-amber-500/15 text-amber-100' }
    : isPinExpired
      ? { label: '⏰ Mã đã hết giờ', cls: 'border-amber-400/45 bg-amber-500/15 text-amber-100' }
      : lastPairedDevice
        ? { label: `🟢 Vừa ghép: ${lastPairedDevice}`, cls: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100' }
        : (devices?.length ?? 0) > 0
          ? { label: t('pair.devicesPaired', { count: devices?.length ?? 0 }), cls: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100' }
          : { label: t('pair.noIphone'), cls: 'border-white/15 bg-white/8 text-slate-200' };

  const activeStep = isPinActive ? 2 : (devices?.length ?? 0) > 0 || lastPairedDevice ? 3 : 1;

  const dragOverlay = windowDragOver ? (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-cyan-500/15 p-6 backdrop-blur-[2px]"
    >
      <div className="rounded-[2rem] border-4 border-dashed border-cyan-300 bg-slate-950/80 px-8 py-10 text-center">
        <div className="text-5xl">📲</div>
        <p className="mt-3 text-xl font-bold text-slate-50">{t('desktop.dropTitle')}</p>
        <p className="mt-1 text-sm text-slate-300">
          {(devices?.length ?? 0) === 0
            ? t('desktop.dropNoDevice')
            : devices?.length === 1
              ? t('desktop.dropOne', { name: devices[0]?.deviceName ?? devices[0]?.name ?? 'iPhone' })
              : t('desktop.dropAll', { count: devices?.length ?? 0 })}
        </p>
      </div>
    </div>
  ) : null;

  // Chế độ cửa sổ kéo-thả gọn cho Electron Tray / Explorer trên Windows (?mode=drop)
  if (isDropMode) {
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-5">
        {dragOverlay}
        <ThemeToggle className="mb-3" />
        <LanguageToggle className="mb-3" />
        <DesktopSendSection
          compact
          devices={devices ?? []}
          droppedFiles={droppedFiles}
          onDroppedConsumed={() => setDroppedFiles(null)}
          openPickerNonce={openPickerNonce}
          onOpenPickerConsumed={() => setOpenPickerNonce(0)}
          onSent={(fileName, size, receipt) => {
            setTransferHistory(
              appendTransferHistory({
                fileName,
                direction: 'upload',
                size,
                status: 'done',
                checksumStatus: 'verified',
                sha256: receipt?.sha256,
                deviceName: receipt?.deviceName,
              }),
            );
          }}
        />
        <div className="mt-3 text-center">
          <a href="/desktop" className="inline-flex min-h-[44px] items-center text-sm text-slate-300 underline hover:text-white">
            {t('desktop.openFull')}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-12 pt-6 sm:pt-8">
      {dragOverlay}
      <header className="glass flex flex-wrap items-center justify-between gap-3 rounded-3xl px-5 py-4">
        <div className="flex items-center gap-3">
          <img src="/icons/icon.png" alt="" className="h-11 w-11 rounded-2xl" />
          <div>
            <h1 className="text-xl font-bold leading-tight text-slate-50">
              AirBridge <span className="text-slate-300">{t('desktop.titleSuffix')}</span>
            </h1>
            <p className="text-sm text-slate-300">
              {serverName ? t('desktop.subtitleNamed', { name: serverName }) : t('desktop.subtitle')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <WsStatusBadge
            status={wsStatus}
            onReconnect={() => wsRef.current?.reconnectNow()}
            hideRetryButton={wsStatus.state === 'reconnecting' || wsStatus.state === 'offline'}
          />
          <ThemeToggle />
          <LanguageToggle />
          <a href="/" className="btn-soft text-sm">{t('desktop.phoneVersion')}</a>
        </div>
      </header>

      <QuickStartCard variant="desktop" />

      {(wsStatus.state === 'reconnecting' || wsStatus.state === 'offline') && (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 text-sm text-amber-100"
        >
          <span>
            {wsStatus.state === 'offline'
              ? t('desktop.offlineBanner')
              : retryWaitSec !== null && retryWaitSec > 0
                ? t('desktop.reconnectBanner', { sec: retryWaitSec })
                : t('desktop.reconnectingBanner')}
          </span>
          <button
            type="button"
            onClick={() => wsRef.current?.reconnectNow()}
            className="btn-warn !rounded-xl text-sm"
          >
            {t('ws.reconnectNow')}
          </button>
        </div>
      )}

      {lanGuestPending.length > 0 && activeTab !== 'guest' && (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/45 bg-amber-500/12 px-4 py-3 text-sm text-amber-100"
        >
          <span>
            {t('desktop.guestPending', { count: lanGuestPending.length })}
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('guest')}
            className="btn-warn !rounded-xl text-sm"
          >
            {t('desktop.guestReview')}
          </button>
        </div>
      )}

      {remotePending.length > 0 && connectionMode !== 'remote' && (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/45 bg-amber-500/12 px-4 py-3 text-sm text-amber-100"
        >
          <span>
            {t('desktop.remotePending', { count: remotePending.length })}
          </span>
          <button
            type="button"
            onClick={openRemotePanelOnly}
            className="btn-warn !rounded-xl text-sm"
          >
            {t('desktop.remoteReview')}
          </button>
        </div>
      )}

      {/* Khối chọn cách kết nối ngay đầu màn hình chính */}
      <section
        aria-labelledby="connect-mode-heading"
        className="glass mt-5 rounded-[2rem] p-4 sm:p-5"
      >
        <h2 id="connect-mode-heading" className="text-xl font-bold text-slate-50 sm:text-2xl">
          {t('connect.title')}
        </h2>
        <p className="mt-1 text-base leading-relaxed text-slate-300">{t('connect.hint')}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            aria-pressed={connectionMode === 'lan'}
            onClick={handleSelectLanMode}
            className={`mode-card focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/40 ${
              connectionMode === 'lan'
                ? 'border-blue-500 bg-blue-500/15 shadow-md'
                : 'border-white/15 bg-white/[0.04] hover:border-blue-400/60 hover:bg-white/10'
            }`}
          >
            <span className="flex w-full items-center gap-3.5">
              <span className="icon-chip bg-blue-600 text-on-accent">
                <WifiIcon className="h-7 w-7" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xl font-bold leading-tight text-slate-50 sm:text-2xl">
                  {t('connect.lanTitle')}
                </span>
                <span className="mt-1 block text-base leading-relaxed text-slate-200">
                  {t('connect.lanDesc')}
                </span>
              </span>
              {connectionMode === 'lan' && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-600 px-3 py-1 text-xs font-bold text-on-accent">
                  <CheckIcon className="h-3.5 w-3.5" />
                  {t('connect.selected')}
                </span>
              )}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={connectionMode === 'remote'}
            onClick={handleSelectRemoteMode}
            className={`mode-card focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber-500/40 ${
              connectionMode === 'remote'
                ? 'border-amber-500 bg-amber-500/15 shadow-md'
                : 'border-white/15 bg-white/[0.04] hover:border-amber-400/60 hover:bg-white/10'
            }`}
          >
            <span className="flex w-full items-center gap-3.5">
              <span className="icon-chip bg-amber-600 text-on-accent">
                <GlobeIcon className="h-7 w-7" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xl font-bold leading-tight text-slate-50 sm:text-2xl">
                  {t('connect.remoteTitle')}
                </span>
                <span className="mt-1 block text-base leading-relaxed text-slate-200">
                  {t('connect.remoteDesc')}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1.5">
                {remotePending.length > 0 && (
                  <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-bold text-black">
                    {t('common.pendingCount', { count: remotePending.length })}
                  </span>
                )}
                {connectionMode === 'remote' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-3 py-1 text-xs font-bold text-on-accent">
                    <CheckIcon className="h-3.5 w-3.5" />
                    {t('connect.selected')}
                  </span>
                )}
              </span>
            </span>
          </button>
        </div>
      </section>

      {/* Panel gửi từ xa (khác mạng / 4G) mở ngay trên màn hình chính */}
      {connectionMode === 'remote' && (
        <section
          id="remote-relay-panel"
          ref={remotePanelRef}
          className="glass mt-5 rounded-3xl border-amber-500/40 p-5 sm:p-6"
        >
          <RemoteRelaySection
            status={remoteRelayStatus}
            loaded={remoteRelayLoaded}
            latestCreated={latestRemoteRelayCreated}
            pendingRemote={remotePending}
            now={now}
            busy={remoteRelayBusy}
            busyAction={remoteRelayAction}
            errorMessage={remoteRelayError}
            onSetError={setRemoteRelayError}
            onSaveConfig={handleSaveRemoteRelayConfig}
            onSaveAndCreate={handleSaveAndAutoCreateRemoteRelay}
            onCreateSession={handleCreateRemoteRelaySession}
            onEnableAndCreate={handleEnableAndCreateRemoteRelay}
            onCloseSession={handleCloseRemoteRelaySession}
            onApprovePending={handleApproveGuestPending}
            onRejectPending={handleRejectGuestPending}
            onCopyUrl={(url) => void copyText(url)}
            onRefresh={() => void loadRemoteRelay()}
            onCollapse={() => setConnectionMode('lan')}
          />
        </section>
      )}

      {/* Hàng đầu: Ghép đôi 3 bước + Thiết bị & Công tắc điều khiển PC */}
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <section id="lan-pairing-section" ref={lanPairingRef} className="glass rounded-[2rem] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold text-slate-50">{t('pair.desktopTitle')}</h2>
            <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${pairingStatusBadge.cls}`}>
              {pairingStatusBadge.label}
            </span>
          </div>

          <ol className="mt-4 space-y-3 rounded-2xl border border-white/12 bg-white/[0.04] p-4 text-base leading-relaxed text-slate-100 sm:p-5">
            <li className="flex items-start gap-2.5">
              <span className={`step-badge ${
                activeStep > 1 ? 'bg-emerald-500/25 text-emerald-100' : 'bg-sky-500/25 text-sky-100'
              }`}>1</span>
              <span>{t('pair.desktopStep1')}</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className={`step-badge ${
                activeStep > 2 ? 'bg-emerald-500/25 text-emerald-100' : activeStep === 2 ? 'bg-amber-500/30 text-amber-100' : 'bg-white/10 text-slate-300'
              }`}>2</span>
              <span>{t('pair.desktopStep2')}</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className={`step-badge ${
                activeStep === 3 ? 'bg-emerald-500/25 text-emerald-100' : 'bg-white/10 text-slate-300'
              }`}>3</span>
              <span>{t('pair.desktopStep3')}</span>
            </li>
          </ol>

          {settingsInfo?.mdns && (
            <div className="mt-3.5 rounded-2xl border border-cyan-400/30 bg-cyan-500/[0.07] px-4 py-3 text-xs leading-relaxed text-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-cyan-100">
                  📡 Mở nhanh trên iPhone không cần gõ IP
                </span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    settingsInfo.mdns.active
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                      : settingsInfo.mdns.enabled
                        ? 'border-amber-400/40 bg-amber-500/15 text-amber-100'
                        : 'border-white/15 bg-white/5 text-slate-300'
                  }`}
                >
                  {settingsInfo.mdns.active
                    ? '🟢 Đang phát .local'
                    : settingsInfo.mdns.enabled
                      ? '⚠️ Dự phòng IP LAN'
                      : '⚪ Đã tắt .local'}
                </span>
              </div>
              {settingsInfo.mdns.enabled ? (
                settingsInfo.mdns.active ? (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-all font-mono text-sm font-semibold text-white">
                        {settingsInfo.mdns.localUrl}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-300">
                        Nhập địa chỉ này vào Safari iPhone cùng Wi-Fi nhà (hoặc dùng IP dự phòng{' '}
                        <span className="font-mono">{settingsInfo.lanUrl}</span>).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText(settingsInfo.mdns!.localUrl)}
                      className="btn-soft shrink-0 !rounded-xl !px-3 text-xs"
                    >
                      📋 Sao chép
                    </button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-all font-mono text-sm font-semibold text-amber-100">
                        {settingsInfo.lanUrl ?? settingsInfo.mdns.localUrl}
                      </p>
                      <p className="mt-0.5 text-[11px] text-amber-200">
                        mDNS chưa phát được ({settingsInfo.mdns.error ?? 'lỗi multicast/cổng 5353'}) — hãy dùng mã QR hoặc địa chỉ IP LAN ở trên.
                      </p>
                    </div>
                    {settingsInfo.lanUrl && (
                      <button
                        type="button"
                        onClick={() => void copyText(settingsInfo.lanUrl!)}
                        className="btn-soft shrink-0 !rounded-xl !px-3 text-xs"
                      >
                        📋 Sao chép IP
                      </button>
                    )}
                  </div>
                )
              ) : (
                <p className="mt-1.5 text-xs text-slate-300">
                  Đang tắt quảng bá tên <code>.local</code> trong Cài đặt nâng cao. Dùng mã QR hoặc địa chỉ IP{' '}
                  <strong className="font-mono text-slate-100">{settingsInfo.lanUrl}</strong>.
                </p>
              )}
            </div>
          )}

          {lastPairedDevice && !pairing && (
            <div className="mt-4 rounded-2xl border border-emerald-400/40 bg-emerald-500/12 px-4 py-3 text-sm text-emerald-100">
              {t('pair.success', { name: lastPairedDevice })}
            </div>
          )}

          {!pairing ? (
            <button className="btn-primary mt-4 min-h-[52px] w-full text-base" disabled={creating} onClick={() => void createPin()}>
              {creating ? t('pair.creatingQr') : (devices?.length ?? 0) > 0 ? t('pair.createQrMore') : t('pair.createQr')}
            </button>
          ) : (
            <div className="mt-5 flex flex-col items-center text-center">
              {qr && (
                <div className="relative">
                  {isPinExpired ? (
                    <div className="relative">
                      <img
                        src={qr}
                        alt={t('pair.qrExpiredAlt')}
                        className="w-60 max-w-full rounded-2xl border border-white/20 bg-white p-3 opacity-35 grayscale shadow-md"
                      />
                      <span className="absolute inset-0 flex items-center justify-center">
                        <span className="rounded-xl border border-amber-400/50 bg-slate-950/90 px-3.5 py-1.5 text-sm font-bold text-amber-100 shadow-lg">
                          {t('pair.qrExpired')}
                        </span>
                      </span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setQrLightboxOpen(true)}
                      title={t('pair.qrZoomTitle')}
                      className="group relative rounded-2xl focus:outline-none focus:ring-4 focus:ring-blue-500/40"
                    >
                      <img
                        src={qr}
                        alt={`Mã QR ghép đôi, PIN ${pairing.pin}`}
                        className="w-60 max-w-full rounded-2xl border border-white/20 bg-white p-3 shadow-md transition duration-200 group-hover:scale-[1.02]"
                      />
                      <span className="mt-1.5 block text-xs text-slate-300 group-hover:text-sky-200">
                        {t('pair.qrZoom')}
                      </span>
                    </button>
                  )}
                </div>
              )}

              <p className="mt-4 text-base font-medium text-slate-300">{t('pair.pinOnce')}</p>
              <p
                className={`pin-code mt-1 ${isPinExpired ? 'text-slate-400 line-through' : 'text-white'}`}
                aria-label={`${t('pair.pinLabel')}: ${pairing.pin.split('').join(' ')}`}
              >
                {pairing.pin}
              </p>

              {countdown && (
                <div className="mt-3 w-full max-w-xs">
                  {countdown.isExpired ? (
                    <div role="alert" className="rounded-2xl border border-amber-400/45 bg-amber-500/12 px-4 py-3.5 text-left text-sm leading-relaxed text-amber-100">
                      <p className="font-semibold">{t('pair.expiredTitle')}</p>
                      <p className="mt-1 text-xs text-amber-100/90">
                        {t('pair.expiredBody')}
                      </p>
                      <button
                        type="button"
                        className="btn-primary mt-3 w-full text-sm"
                        disabled={creating}
                        onClick={() => void createPin()}
                      >
                        {creating ? t('pair.creatingShort') : t('pair.newCodeBtn')}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between text-sm font-semibold">
                        <span className={countdown.isUrgent ? 'text-amber-200' : 'text-cyan-200'}>
                          {t('pair.timeLeft', { time: countdown.formatted })}
                        </span>
                        <span className="text-xs text-slate-300">
                          {t('pair.seconds', { sec: countdown.remainingSec })}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            countdown.isUrgent
                              ? 'bg-amber-400'
                              : 'bg-blue-500'
                          }`}
                          style={{ width: `${countdown.progressPct}%` }}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {qrIsLocalhost && (
                <p className="mt-3 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-100">
                  ⚠️ Máy tính chưa nhận được địa chỉ Wi-Fi nhà — hãy mở AirBridge bằng địa chỉ IP Wi-Fi của PC để iPhone quét được QR.
                </p>
              )}
              {!isPinExpired && (
                <button className="btn-soft mt-4 text-sm" disabled={creating} onClick={() => void createPin()}>
                  {creating ? t('pair.creatingShort') : t('pair.newCodeBtn')}
                </button>
              )}
            </div>
          )}
        </section>

        <section className="glass flex flex-col justify-between rounded-[2rem] p-5 sm:p-6">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xl font-bold text-slate-50">{t('pair.devicesTitle')}</h2>
              <button className="btn-ghost !px-3 text-sm" onClick={() => void loadDevices()} aria-label={t('pair.refreshDevices')}>
                ↻
              </button>
            </div>
            {devicesError && (
              <p className="mt-4 rounded-2xl border border-rose-400/40 bg-rose-500/12 px-4 py-3 text-sm text-rose-100">{devicesError}</p>
            )}
            {devices === null && !devicesError && <p className="mt-4 text-sm text-slate-300">{t('common.loading')}</p>}
            {devices?.length === 0 && (
              <p className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-sm leading-relaxed text-slate-300">
                {t('pair.noDeviceYet')}
              </p>
            )}
            <ul className="mt-3.5 space-y-2.5">
              {devices?.map((d, i) => {
                const id = d.id ?? d.deviceId ?? String(i);
                const askingRevoke = confirmRevokeDeviceId === id;
                return (
                  <li key={id} className="rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="text-2xl">📱</span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-50">
                            <span className="truncate">{d.deviceName ?? d.name ?? 'iPhone'}</span>
                            {d.online !== undefined && (
                              <span
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                                  d.online
                                    ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-100'
                                    : 'border-white/15 bg-white/5 text-slate-300'
                                }`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${d.online ? 'dot-live bg-emerald-400' : 'bg-slate-400'}`} />
                                {d.online ? 'Đang nối' : 'Chưa mở app'}
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-xs text-slate-300">
                            {d.lastSeenAt ? t('device.lastSeen', { time: formatTime(d.lastSeenAt) }) : d.createdAt ? `Ghép lúc ${formatTime(d.createdAt)}` : ''}
                          </span>
                        </span>
                      </div>

                      {askingRevoke ? (
                        <div className="flex gap-2">
                          <button type="button" className="btn-danger !rounded-xl !px-3 text-xs" onClick={() => void revoke(d)}>
                            Xác nhận ngắt
                          </button>
                          <button type="button" className="btn-ghost !rounded-xl !px-3 text-xs" onClick={() => setConfirmRevokeDeviceId(null)}>
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <div className="flex shrink-0 gap-2">
                          <button
                            type="button"
                            className="btn-ghost min-h-[44px] !px-3 text-sm"
                            onClick={() => {
                              setRenamingDeviceId(id);
                              setRenameDraft(d.deviceName ?? d.name ?? '');
                            }}
                          >
                            {t('device.rename')}
                          </button>
                          <button
                            type="button"
                            className="btn-ghost min-h-[44px] !px-3 text-sm text-rose-200 hover:!bg-rose-500/15"
                            onClick={() => setConfirmRevokeDeviceId(id)}
                          >
                            Ngắt ghép
                          </button>
                        </div>
                      )}
                    </div>
                    {renamingDeviceId === id && (
                      <form
                        className="mt-3 flex flex-wrap gap-2"
                        onSubmit={(e) => { e.preventDefault(); void renameDevice(d); }}
                      >
                        <input
                          aria-label={t('device.renameLabel')}
                          className="field min-h-[44px] min-w-0 flex-1 text-sm"
                          value={renameDraft}
                          maxLength={64}
                          autoFocus
                          onChange={(e) => setRenameDraft(e.target.value)}
                        />
                        <button type="submit" className="btn-primary min-h-[44px] !px-4 text-sm" disabled={!renameDraft.trim()}>
                          {t('device.renameSave')}
                        </button>
                        <button type="button" className="btn-ghost min-h-[44px] !px-3 text-sm" onClick={() => setRenamingDeviceId(null)}>
                          {t('common.cancel')}
                        </button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Nút bật/tắt Điều khiển PC rõ ràng ngay màn hình chính */}
          {settingsInfo && (
            <div className="mt-5 rounded-2xl border border-white/12 bg-white/[0.04] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-50">🎛️ Điều khiển PC bằng iPhone</p>
                  <p className="mt-0.5 text-xs text-slate-300">
                    {settingsInfo.settings.remoteEnabled
                      ? 'Đang bật: iPhone đã ghép có thể di chuột, gõ chữ, chuyển slide, chỉnh loa, khóa hoặc tắt/khởi động lại PC (xác nhận 2 bước).'
                      : 'Mặc định tắt để bảo vệ máy. Bật lên khi bạn cần dùng iPhone điều khiển PC.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settingsInfo.settings.remoteEnabled}
                  onClick={() =>
                    void patchSettings(
                      { remoteEnabled: !settingsInfo.settings.remoteEnabled },
                      !settingsInfo.settings.remoteEnabled
                        ? 'Đã bật điều khiển PC bằng iPhone'
                        : 'Đã tắt điều khiển PC bằng iPhone',
                    )
                  }
                  className={`min-h-[44px] shrink-0 rounded-full border px-4 text-sm font-semibold transition active:scale-95 ${
                    settingsInfo.settings.remoteEnabled
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30'
                      : 'border-white/20 bg-white/10 text-slate-100 hover:bg-white/15'
                  }`}
                >
                  {settingsInfo.settings.remoteEnabled ? '🟢 Đang bật' : '⚪ Đang tắt'}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Thanh tab tính năng chính gọn gàng */}
      <nav
        className="glass mt-5 grid grid-cols-2 gap-1.5 rounded-3xl p-1.5 sm:grid-cols-4"
        role="tablist"
        aria-label={t('tab.desktopWorkspace')}
      >
        {(
          [
            { id: 'inbox', label: t('tab.desktopInboxSend'), badge: inboxItems.length > 0 ? String(inboxItems.length) : undefined, badgeWarn: false },
            {
              id: 'guest',
              label: t('tab.desktopGuest'),
              badge: lanGuestPending.length > 0 ? t('common.pendingCount', { count: lanGuestPending.length }) : activeGuestCount > 0 ? t('tab.guestOpen') : undefined,
              badgeWarn: lanGuestPending.length > 0,
            },
            { id: 'clip', label: t('tab.desktopClip'), badge: undefined, badgeWarn: false },
            {
              id: 'settings',
              label: t('tab.desktopSettings'),
              badge: undefined,
              badgeWarn: false,
            },
          ] as { id: DesktopTab; label: string; badge?: string; badgeWarn: boolean }[]
        ).map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(t.id)}
              className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl px-3 text-sm font-semibold transition ${
                active
                  ? 'bg-blue-600 text-on-accent shadow-lg'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span className="truncate">{t.label}</span>
              {t.badge && (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
                    t.badgeWarn
                      ? 'bg-amber-400 text-black'
                      : active
                        ? 'bg-white/25 text-white'
                        : 'bg-white/12 text-slate-100'
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Tab 1: Hộp thư PC + Gửi file PC → iPhone */}
      {activeTab === 'inbox' && (
        <div className="mt-5 space-y-5">
          <Suspense fallback={<p role="status" className="text-sm text-slate-300">{t('common.loading')}</p>}>
          <SmartInboxSection
            mode="desktop"
            items={inboxItems}
            loading={inboxLoading}
            error={inboxError}
            capabilities={capabilities}
            settings={settingsInfo?.settings ?? null}
            canEditSettings={Boolean(settingsInfo)}
            onRefresh={() => void loadInbox()}
            onSendText={handleSendInboxText}
            onCopyText={(t) => void copyText(t)}
            onOpenItem={handleOpenInboxItem}
            onOpenFolder={handleOpenInboxFolder}
            onSaveText={handleSaveInboxText}
            onBulkDelete={handleBulkDeleteInbox}
            onBulkDownloadZip={handleBulkDownloadZip}
            onPreviewFile={(f) => setPreviewFile(f)}
          />
          </Suspense>

          <DesktopSendSection
            devices={devices ?? []}
            droppedFiles={droppedFiles}
            onDroppedConsumed={() => setDroppedFiles(null)}
            openPickerNonce={openPickerNonce}
            onOpenPickerConsumed={() => setOpenPickerNonce(0)}
            onSent={(fileName, size, receipt) => {
              setTransferHistory(
                appendTransferHistory({
                  fileName,
                  direction: 'upload',
                  size,
                  status: 'done',
                  checksumStatus: 'verified',
                  sha256: receipt?.sha256,
                  deviceName: receipt?.deviceName,
                }),
              );
              void loadInbox();
            }}
          />

          <TransferHistorySection
            entries={transferHistory}
            onClear={handleClearHistory}
            collapsible
            subtitle="Các file gần đây trên trình duyệt này."
          />
        </div>
      )}

      {/* Tab 2: QR Khách gửi file */}
      {activeTab === 'guest' && (
        <Suspense fallback={<p role="status" className="mt-5 text-sm text-slate-300">{t('common.loading')}</p>}>
        <GuestAccessSection
          className="mt-5"
          sessions={guestSessions}
          pending={lanGuestPending}
          settings={settingsInfo?.settings ?? null}
          latestCreated={latestGuestCreated}
          now={now}
          creating={guestCreating}
          onCreateSession={handleCreateGuestSession}
          onRevokeSession={handleRevokeGuestSession}
          onApprovePending={handleApproveGuestPending}
          onRejectPending={handleRejectGuestPending}
          onCopyUrl={(url) => void copyText(url)}
          onDismissCreated={() => setLatestGuestCreated(null)}
          onRefresh={() => void loadGuests()}
        />
        </Suspense>
      )}

      {/* Tab 3: Chép & dán chữ hai chiều */}
      {activeTab === 'clip' && (
        <section className="glass mt-5 rounded-[2rem] p-5 sm:p-6">
          <h2 className="text-xl font-bold text-slate-50">📋 Chép &amp; dán chữ hai chiều</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-300">
            {t('section.clipDesktopHint')}
          </p>
          <ClipboardAutoSyncCard {...clipboardAutoSync} />
          <textarea ref={clipInputRef} className="field mt-4 resize-y text-sm" rows={3} placeholder="Nhập hoặc dán chữ cần gửi sang iPhone…"
            value={clipText} onChange={(e) => setClipText(e.target.value)} />
          <div className="mt-3 flex flex-wrap gap-2.5">
            <button className="btn-primary flex-1 text-sm" disabled={!clipText.trim()} onClick={() => void (async () => {
              try { await api.sendClipboard(clipText); setClipText(''); toast('Đã gửi chữ sang iPhone', 'ok'); void loadClip(); }
              catch (e) { toast(toVietnameseError(e, 'Gửi thất bại'), 'error'); }
            })()}>📤 Gửi sang iPhone</button>
            <button className="btn-soft text-sm" onClick={() => void quickPaste()}>📋 Dán nhanh</button>
            <button className="btn-soft text-sm" onClick={() => void (async () => {
              try { const r = await api.pullClipboard(); toast(r.changed ? 'Đã lấy chữ từ bộ nhớ tạm PC' : 'Máy tính chưa có chữ mới', 'ok'); void loadClip(); }
              catch (e) { toast(toVietnameseError(e, 'Không đọc được bộ nhớ tạm PC'), 'error'); }
            })()}>⬇ Lấy từ bộ nhớ tạm PC</button>
          </div>

          <div className="mt-6 flex items-center justify-between gap-2 border-t border-white/10 pt-5">
            <h3 className="text-base font-semibold text-slate-100">Gần đây ({clipItems.length}/50)</h3>
            {clipQuery.trim() && (
              <span className="text-xs text-sky-200">Khớp {filteredClipItems.length}/{clipItems.length}</span>
            )}
          </div>
          <div className="relative mt-2.5">
            <input
              ref={clipSearchRef}
              type="search"
              aria-label="Tìm trong lịch sử chép dán"
              title="Tìm nhanh (phím tắt: / hoặc Ctrl+K)"
              className="field !py-2.5 !pr-24 text-sm"
              placeholder="🔍 Tìm nhanh (không cần dấu)…"
              value={clipQuery}
              onChange={(e) => setClipQuery(e.target.value)}
            />
            {clipQuery ? (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setClipQuery('')}
                className="absolute right-1.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-sm text-slate-300 hover:bg-white/10 hover:text-white"
              >
                ✕
              </button>
            ) : (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 items-center gap-1 text-xs text-slate-400 sm:flex"
              >
                <kbd className="kbd">/</kbd>
              </span>
            )}
          </div>

          {clipItems.length === 0 && (
            <p className="mt-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-sm text-slate-300">
              Chưa có chữ nào được đồng bộ. Nhập chữ ở trên hoặc gửi từ iPhone để hiện tại đây.
            </p>
          )}
          {clipItems.length > 0 && filteredClipItems.length === 0 && (
            <p className="mt-3 text-sm text-slate-300">Không thấy mục nào khớp “{clipQuery}”.</p>
          )}
          <ul className="mt-3 max-h-80 space-y-2.5 overflow-y-auto pr-1">
            {filteredClipItems.map((item, i) => (
              <li key={`${String(item.at)}-${i}`}>
                <button
                  type="button"
                  onClick={() => void copyText(item.text)}
                  className="min-h-[52px] w-full rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3 text-left transition hover:bg-white/10 active:scale-[.99]"
                >
                  <span className="block whitespace-pre-wrap break-words text-sm text-slate-100">{item.text}</span>
                  <span className="mt-1 block text-xs text-slate-300">
                    {item.from ? `${item.from} · ` : ''}{formatTime(item.at)} · bấm để sao chép
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Tab 4: Cài đặt cơ bản + Cài đặt nâng cao gấp gọn */}
      {activeTab === 'settings' && (
        <section className="glass mt-5 rounded-[2rem] p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold text-slate-50">{t('section.settings')}</h2>
              <p className="mt-0.5 text-sm text-slate-300">
                Mặc định đã an toàn và dễ dùng ngay — bạn chỉ cần chỉnh khi thật sự cần.
              </p>
            </div>
            {!settingsInfo && settingsError && (
              <button type="button" className="btn-soft text-sm" onClick={() => void loadSettings(true)}>
                ↻ Thử lại
              </button>
            )}
          </div>

          {!settingsInfo ? (
            settingsError ? (
              <p role="alert" className="mt-4 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 text-sm text-amber-100">
                {settingsError}
              </p>
            ) : (
              <p className="mt-4 text-sm text-slate-300">Đang tải cài đặt…</p>
            )
          ) : (
            <div className="mt-5 space-y-5">
              {/* 3 cài đặt cơ bản dễ hiểu */}
              <div className="space-y-4">
                <div>
                  <label htmlFor="download-dir" className="mb-1.5 block text-sm font-semibold text-slate-100">
                    📂 Thư mục lưu file nhận từ iPhone
                  </label>
                  <p className="mb-2 text-sm text-slate-300">
                    Hiện tại: <span className="break-all text-slate-100">{settingsInfo.effectiveDownloadDir}</span>
                  </p>
                  <div className="flex flex-wrap gap-2.5">
                    <input id="download-dir" className="field min-w-0 flex-1 text-sm" placeholder="Để trống = mặc định Downloads/AirBridge"
                      value={downloadDirInput} onChange={(e) => {
                        downloadDirDirtyRef.current = true;
                        setDownloadDirInput(e.target.value);
                      }} />
                    <button className="btn-primary text-sm" onClick={() => void patchSettings({ downloadDir: downloadDirInput.trim() }, 'Đã lưu thư mục nhận file')}>
                      Lưu
                    </button>
                    <button className="btn-soft text-sm" onClick={() => void (async () => {
                      try { await api.openFolder(); }
                      catch (e) { toast(toVietnameseError(e, 'Không mở được thư mục'), 'error'); }
                    })()}>📂 Mở thư mục</button>
                  </div>
                </div>

                <label className="flex min-h-[56px] items-center justify-between gap-4 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
                  <span>
                    <span className="block text-sm font-semibold text-slate-100">🖼️ Tự đổi ảnh iPhone (HEIC) sang JPG</span>
                    <span className="block text-xs text-slate-300">Giúp mở ảnh dễ trên Windows; ảnh gốc vẫn giữ nguyên để không mất ảnh.</span>
                  </span>
                  <input type="checkbox" className="h-6 w-6 shrink-0 accent-sky-500"
                    checked={settingsInfo.settings.heicConvert}
                    onChange={(e) => void patchSettings({ heicConvert: e.target.checked }, e.target.checked ? 'Đã bật tự đổi ảnh sang JPG' : 'Đã tắt tự đổi ảnh sang JPG')} />
                </label>

                <label className="flex min-h-[56px] items-center justify-between gap-4 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
                  <span>
                    <span className="block text-sm font-semibold text-slate-100">🎛️ Cho phép điều khiển PC bằng iPhone</span>
                    <span className="block text-xs text-slate-300">Di chuột, gõ chữ, chuyển slide, chỉnh âm lượng, khóa và tắt/khởi động lại PC (mặc định TẮT, xác nhận 2 bước cho thao tác nguy hiểm).</span>
                  </span>
                  <input type="checkbox" className="h-6 w-6 shrink-0 accent-sky-500"
                    checked={settingsInfo.settings.remoteEnabled}
                    onChange={(e) => void patchSettings({ remoteEnabled: e.target.checked }, e.target.checked ? 'Đã bật điều khiển PC' : 'Đã tắt điều khiển PC')} />
                </label>

                <label className="flex min-h-[56px] items-center justify-between gap-4 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
                  <span>
                    <span className="block text-sm font-semibold text-slate-100">🔔 Thông báo desktop khi nhận file xong</span>
                    <span className="block text-xs text-slate-300">
                      Mặc định BẬT. App AirBridge trên máy tính hiện thông báo hệ điều hành khi iPhone gửi
                      file/ảnh xong (nhiều file dồn dập gom thành 1 thông báo), kể cả khi chỉ chạy ở khay
                      hệ thống. Bật ở đây cũng xin quyền thông báo cho tab trình duyệt này khi tab đang ẩn —
                      nếu đã dùng app AirBridge thì không cần cấp quyền trình duyệt để tránh báo trùng.
                    </span>
                  </span>
                  <input type="checkbox" className="h-6 w-6 shrink-0 accent-sky-500"
                    checked={settingsInfo.settings.desktopNotifications}
                    onChange={(e) => void handleToggleDesktopNotifications(e.target.checked)} />
                </label>

                <label className="flex min-h-[56px] items-center justify-between gap-4 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
                  <span>
                    <span className="block text-sm font-semibold text-slate-100">⌨️ Phím tắt toàn cục Ctrl+Alt+A</span>
                    <span className="block text-xs text-slate-300">
                      Mặc định BẬT (chỉ app AirBridge trên máy tính). Bấm ở bất kỳ đâu để mở/ẩn cửa sổ
                      kéo-thả gửi nhanh sang thiết bị đã ghép; trong trang này còn có Ctrl+O chọn file gửi,
                      Ctrl+K tìm chữ đã chép, Esc đóng hộp thoại. Nếu phím bị ứng dụng khác chiếm, tắt mục
                      này hoặc đổi phím tắt của ứng dụng kia rồi bật lại.
                    </span>
                  </span>
                  <input type="checkbox" className="h-6 w-6 shrink-0 accent-sky-500"
                    checked={settingsInfo.settings.globalShortcutEnabled}
                    onChange={(e) => void patchSettings({ globalShortcutEnabled: e.target.checked }, e.target.checked ? 'Đã bật phím tắt Ctrl+Alt+A' : 'Đã tắt phím tắt Ctrl+Alt+A')} />
                </label>
                <label className="flex min-h-[56px] items-center justify-between gap-4 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
                  <span>
                    <span className="block text-sm font-semibold text-slate-100">{t('autostart.title')}</span>
                    <span className="block text-xs text-slate-300">{t('autostart.hint')}</span>
                  </span>
                  <input type="checkbox" className="h-6 w-6 shrink-0 accent-sky-500"
                    checked={settingsInfo.settings.desktopAutostart}
                    onChange={(e) => void patchSettings({ desktopAutostart: e.target.checked }, e.target.checked ? 'Đã bật tự khởi động cùng Windows' : 'Đã tắt tự khởi động cùng Windows')} />
                </label>

                <div className="rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
                  <span className="block text-sm font-semibold text-slate-100">{t('update.title')}</span>
                  <span className="mt-0.5 block text-xs text-slate-300">{t('update.hint')}</span>
                  <div className="mt-3 flex flex-wrap items-center gap-2.5">
                    <button type="button" className="btn-soft min-h-[44px] text-sm" disabled={updateChecking}
                      onClick={() => void handleCheckForUpdate()}>
                      {updateChecking ? t('update.checking') : t('update.title')}
                    </button>
                    {updateResult && !updateResult.hasUpdate && (
                      <span role="status" className="text-sm text-slate-200">
                        {t('update.latest', { version: updateResult.current })}
                      </span>
                    )}
                    {updateResult?.hasUpdate && (
                      <>
                        <span role="status" className="text-sm font-semibold text-slate-50">
                          {t('update.available', { latest: updateResult.latest, current: updateResult.current })}
                        </span>
                        <a href={updateResult.releaseUrl} target="_blank" rel="noreferrer"
                          className="btn-primary inline-flex min-h-[44px] items-center text-sm">
                          {t('update.openRelease')}
                        </a>
                      </>
                    )}
                    {updateError && <span role="alert" className="text-sm text-amber-100">{updateError}</span>}
                  </div>
                  <label className="mt-3 flex min-h-[44px] items-center justify-between gap-4">
                    <span className="text-sm text-slate-200">
                      Tự kiểm tra bản mới khi mở app (tối đa 1 lần/ngày, mặc định tắt)
                    </span>
                    <input
                      type="checkbox"
                      className="h-6 w-6 shrink-0 accent-sky-500"
                      checked={updateAutoCheck}
                      onChange={(e) => {
                        setUpdateAutoCheck(e.target.checked);
                        setAutoUpdateCheckEnabled(
                          typeof localStorage !== 'undefined' ? localStorage : null,
                          e.target.checked,
                        );
                      }}
                    />
                  </label>
                  {updateResult?.hasUpdate && updateResult.setupAsset && (
                    <div className="mt-2 flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        className="btn-primary min-h-[44px] text-sm"
                        disabled={updateDownloadState === 'downloading'}
                        onClick={() => void handleDownloadUpdate()}
                      >
                        {updateDownloadState === 'downloading'
                          ? 'Đang tải + kiểm chứng SHA-256…'
                          : `Tải ${updateResult.setupAsset.name} trong app`}
                      </button>
                      <span className="text-xs text-slate-300">
                        App tải về và đối chiếu SHA-256 với GitHub rồi mới lưu file; không tự chạy
                        cài đặt (bản chưa ký số, Windows có thể hiện SmartScreen). Digest chỉ chống
                        lỗi truyền tải, không xác thực nhà phát hành.
                      </span>
                      {updateDownloadState === 'downloading' && (
                        <button
                          type="button"
                          className="btn-ghost min-h-[44px] text-sm"
                          onClick={() => updateAbortRef.current?.abort()}
                        >
                          Hủy tải
                        </button>
                      )}
                      {updateDownloadState === 'verified' && (
                        <span role="status" className="text-sm text-emerald-200">✓ Đã khớp SHA-256</span>
                      )}
                      {updateDownloadState === 'mismatch' && (
                        <span role="alert" className="text-sm text-rose-200">⚠️ Lệch SHA-256 — đã hủy file</span>
                      )}
                      {updateDownloadState === 'cancelled' && (
                        <span role="status" className="text-sm text-slate-200">Đã hủy tải</span>
                      )}
                      {updateProgress && updateDownloadState !== 'idle' && (
                        <span className="w-full" role="status" aria-live="polite">
                          <span className="block text-xs text-slate-300">
                            {formatBytes(updateProgress.receivedBytes)}
                            {updateProgress.totalBytes > 0
                              ? ` / ${formatBytes(updateProgress.totalBytes)}`
                              : ''}
                            {updateProgress.percent !== null ? ` · ${updateProgress.percent}%` : ''}
                            {' · băm SHA-256 ngay khi tải'}
                          </span>
                          {updateProgress.percent !== null && (
                            <span
                              className="mt-1 block h-2 overflow-hidden rounded-full bg-white/10"
                              role="progressbar"
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={updateProgress.percent}
                              aria-label="Tiến độ tải bản cập nhật"
                            >
                              <span
                                className="block h-full rounded-full bg-sky-400 transition-[width]"
                                style={{ width: `${updateProgress.percent}%` }}
                              />
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Sao lưu cấu hình: xuất/nhập JSON không chứa token/secret */}
              <div className="rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
                <span className="block text-sm font-semibold text-slate-100">💾 Sao lưu cấu hình</span>
                <span className="mt-0.5 block text-xs text-slate-300">
                  Xuất cài đặt ra file JSON để chuyển sang máy khác hoặc khôi phục sau. File
                  không chứa mật khẩu, token ghép đôi hay khóa bí mật nào. Khi nhập, các công
                  tắc nhạy cảm (điều khiển PC, tự mở link/file, tự nhận file khách, gửi từ xa)
                  luôn được giữ TẮT để an toàn.
                </span>
                <div className="mt-3 flex flex-wrap gap-2.5">
                  <button type="button" className="btn-soft text-sm" disabled={settingsBackupBusy}
                    onClick={() => void handleExportSettings()}>
                    ⬇️ Xuất cấu hình
                  </button>
                  <button type="button" className="btn-soft text-sm" disabled={settingsBackupBusy}
                    onClick={() => settingsImportInputRef.current?.click()}>
                    ⬆️ Nhập cấu hình…
                  </button>
                  <input ref={settingsImportInputRef} type="file" accept=".json,application/json"
                    className="hidden" aria-label="Chọn file sao lưu cấu hình"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handlePickSettingsImport(file);
                    }} />
                </div>
                {pendingSettingsImport && (
                  <div role="alert" className="mt-3 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 text-sm text-amber-100">
                    <p>
                      Nhập <strong>{pendingSettingsImport.fileName}</strong> (
                      {summarizeSettingsBackup(pendingSettingsImport.envelope)})? Cài đặt hiện
                      tại sẽ bị thay toàn bộ.
                    </p>
                    {redirectSettingsInBackup(pendingSettingsImport.envelope).length > 0 && (
                      <p className="mt-1">
                        File sẽ trỏ:{' '}
                        {redirectSettingsInBackup(pendingSettingsImport.envelope)
                          .map((f) => `${f.label} → ${f.value}`)
                          .join('; ')}
                        . Chỉ nhập nếu đây đúng là máy/relay của bạn.
                      </p>
                    )}
                    {sensitiveEnabledInBackup(pendingSettingsImport.envelope).length > 0 && (
                      <p className="mt-1">
                        File đang bật:{' '}
                        {sensitiveEnabledInBackup(pendingSettingsImport.envelope)
                          .map((k) => FORCED_OFF_LABELS[k] ?? k)
                          .join(', ')}{' '}
                        — các mục này sẽ vẫn giữ TẮT sau khi nhập.
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2.5">
                      <button type="button" className="btn-primary text-sm" disabled={settingsBackupBusy}
                        onClick={() => void handleConfirmSettingsImport()}>
                        {settingsBackupBusy ? 'Đang nhập…' : 'Nhập và thay cài đặt'}
                      </button>
                      <button type="button" className="btn-soft text-sm" disabled={settingsBackupBusy}
                        onClick={() => setPendingSettingsImport(null)}>
                        Hủy
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Chẩn đoán kết nối: LAN/mDNS/HTTPS/relay + báo cáo sao chép đã che bí mật */}
              <Suspense fallback={<p role="status" className="text-sm text-slate-300">{t('common.loading')}</p>}><DiagnosticsSection onCopyText={(t) => void copyText(t)} onApplyRoute={(route) => { setConnectionMode(route); requestScrollToMode(route); }} /></Suspense>

              {/* Chỉ đường tới panel Gửi từ xa (khác mạng / 4G) ngay trên màn hình chính */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/[0.07] px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-100">{t('desktop.remoteMovedHint')}</p>
                  {remotePending.length > 0 && (
                    <p className="mt-1 text-xs font-semibold text-amber-200">
                      {t('desktop.remotePending', { count: remotePending.length })}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={openRemotePanelOnly}
                  className="btn-soft shrink-0 !rounded-xl text-sm"
                >
                  {t('desktop.remoteMovedBtn')}
                </button>
              </div>

              {/* Cài đặt nâng cao: gấp gọn mặc định */}
              <details
                open={advancedSettingsOpen}
                onToggle={(e) => setAdvancedSettingsOpen(e.currentTarget.open)}
                className="rounded-3xl border border-white/14 bg-white/[0.03] p-4 sm:p-5"
              >
                <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-base font-bold text-slate-100">
                  <span>🛠️ Cài đặt nâng cao (mDNS .local, Hộp thư, QR khách, HTTPS, Nhật ký &amp; Shortcuts)</span>
                  <span className="rounded-xl border border-white/15 bg-white/8 px-3 py-1 text-xs font-medium text-slate-200">
                    Mở / Thu gọn
                  </span>
                </summary>

                <div className="mt-5 space-y-6 border-t border-white/10 pt-5">
                  {/* 0. Tên miền .local (mDNS / Bonjour) */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-cyan-200">📡 Địa chỉ .local (mDNS / DNS-SD)</h3>
                      {settingsInfo.mdns && (
                        <span
                          className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${
                            settingsInfo.mdns.active
                              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                              : settingsInfo.mdns.enabled
                                ? 'border-amber-400/40 bg-amber-500/15 text-amber-100'
                                : 'border-white/15 bg-white/5 text-slate-300'
                          }`}
                        >
                          {settingsInfo.mdns.active
                            ? `🟢 Đang phát ${settingsInfo.mdns.hostname}`
                            : settingsInfo.mdns.enabled
                              ? '⚠️ mDNS không phát được (dùng IP LAN)'
                              : '⚪ Đang tắt'}
                        </span>
                      )}
                    </div>
                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">
                          Quảng bá tên máy .local trong Wi-Fi nhà (mặc định BẬT)
                        </span>
                        <span className="block text-xs leading-relaxed text-slate-300">
                          Giúp iPhone mở AirBridge bằng địa chỉ{' '}
                          <code className="text-slate-100">{settingsInfo.mdns?.localUrl ?? 'http://<ten-may>.local:8765'}</code>{' '}
                          không cần gõ IP. Lưu ý riêng tư: tính năng này phát tên máy tính và cổng AirBridge trong mạng Wi-Fi hiện tại (không lộ file hay mã ghép nối) — hãy tắt nếu dùng Wi-Fi công cộng/dùng chung.
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        className="mt-1 h-6 w-6 shrink-0 accent-cyan-400"
                        checked={settingsInfo.settings.mdnsEnabled}
                        onChange={(e) =>
                          void patchSettings(
                            { mdnsEnabled: e.target.checked },
                            e.target.checked
                              ? 'Đã bật quảng bá địa chỉ .local qua mDNS'
                              : 'Đã tắt quảng bá .local — chỉ dùng IP LAN',
                          )
                        }
                      />
                    </label>
                    {settingsInfo.mdns && (
                      <div className="space-y-1.5 rounded-xl border border-white/10 bg-black/40 p-3 text-xs leading-relaxed text-slate-300">
                        {settingsInfo.mdns.active ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="break-all">
                              Địa chỉ .local:{' '}
                              <strong className="font-mono text-cyan-200">{settingsInfo.mdns.localUrl}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => void copyText(settingsInfo.mdns!.localUrl)}
                              className="btn-soft !rounded-xl !px-3 text-xs"
                            >
                              📋 Sao chép
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="break-all">
                              Địa chỉ IP dự phòng:{' '}
                              <strong className="font-mono text-amber-200">
                                {settingsInfo.lanUrl ?? settingsInfo.mdns.localUrl}
                              </strong>
                            </span>
                            {settingsInfo.lanUrl && (
                              <button
                                type="button"
                                onClick={() => void copyText(settingsInfo.lanUrl!)}
                                className="btn-soft !rounded-xl !px-3 text-xs"
                              >
                                📋 Sao chép IP
                              </button>
                            )}
                          </div>
                        )}
                        <p className="break-all text-slate-400">
                          Dịch vụ DNS-SD: <code>{settingsInfo.mdns.serviceType}</code> · tên máy <code>{settingsInfo.mdns.hostname}</code> · phiên bản tự viết thuần Node (UDP 224.0.0.251:5353).
                        </p>
                        {settingsInfo.mdns.error && (
                          <p className="text-amber-200">
                            ⚠️ Lỗi mDNS: {settingsInfo.mdns.error}. AirBridge đang dùng địa chỉ IP LAN bình thường.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 1. Quy tắc Hộp thư PC chi tiết */}
                  <div className="space-y-3 border-t border-white/10 pt-5">
                    <h3 className="text-sm font-bold text-cyan-200">📥 Quy tắc phân loại Hộp thư chi tiết</h3>
                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">Tự phân loại 6 nhóm file</span>
                        <span className="block text-xs text-slate-300">Gắn nhãn Ảnh, Video, Tài liệu, Âm thanh, File nén, Khác theo đuôi &amp; MIME.</span>
                      </span>
                      <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                        checked={settingsInfo.settings.inboxAutoClassify}
                        onChange={(e) => void patchSettings({ inboxAutoClassify: e.target.checked }, e.target.checked ? 'Đã bật tự phân loại file' : 'Đã tắt tự phân loại file')} />
                    </label>
                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">Tạo thư mục con theo loại file</span>
                        <span className="block text-xs text-slate-300">Lưu vào Downloads/AirBridge/&lt;Loại&gt;/ (mặc định tắt để giữ đường dẫn phẳng cũ).</span>
                      </span>
                      <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                        checked={settingsInfo.settings.inboxSubfolderByCategory}
                        onChange={(e) => void patchSettings({ inboxSubfolderByCategory: e.target.checked }, e.target.checked ? 'Đã bật thư mục con theo loại' : 'Đã tắt thư mục con theo loại')} />
                    </label>
                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">Tạo thư mục con theo ngày (YYYY-MM-DD)</span>
                        <span className="block text-xs text-slate-300">Gom file nhận trong ngày vào thư mục ngày hôm nay.</span>
                      </span>
                      <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                        checked={settingsInfo.settings.inboxSubfolderByDate}
                        onChange={(e) => void patchSettings({ inboxSubfolderByDate: e.target.checked }, e.target.checked ? 'Đã bật thư mục con theo ngày' : 'Đã tắt thư mục con theo ngày')} />
                    </label>
                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">Giữ file HEIC gốc sau khi đổi JPG</span>
                        <span className="block text-xs text-slate-300">Nếu tắt, chỉ xóa file .heic sau khi đã tạo xong bản .jpg hợp lệ.</span>
                      </span>
                      <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                        checked={settingsInfo.settings.heicKeepOriginal}
                        onChange={(e) => void patchSettings({ heicKeepOriginal: e.target.checked }, e.target.checked ? 'Đã bật giữ ảnh gốc HEIC' : 'Đã tắt giữ ảnh gốc HEIC')} />
                    </label>
                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">Tự mở link web khi nhận (mặc định TẮT)</span>
                        <span className="block text-xs text-slate-300">Chỉ mở link http/https hợp lệ; mọi giao thức khác bị chặn.</span>
                      </span>
                      <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                        checked={settingsInfo.settings.inboxAutoOpenLinks}
                        onChange={(e) => void patchSettings({ inboxAutoOpenLinks: e.target.checked }, e.target.checked ? 'Đã bật tự mở link' : 'Đã tắt tự mở link')} />
                    </label>
                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">Tự mở file an toàn khi nhận (mặc định TẮT)</span>
                        <span className="block text-xs text-slate-300">File chương trình/script (.exe, .bat, .ps1, .sh, .js, .jar…) KHÔNG BAO GIỜ tự mở.</span>
                      </span>
                      <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-sky-500"
                        checked={settingsInfo.settings.inboxAutoOpenFiles}
                        onChange={(e) => void patchSettings({ inboxAutoOpenFiles: e.target.checked }, e.target.checked ? 'Đã bật tự mở file an toàn' : 'Đã tắt tự mở file')} />
                    </label>
                  </div>

                  {/* 2. Giới hạn QR khách */}
                  <div className="space-y-4 border-t border-white/10 pt-5">
                    <h3 className="text-sm font-bold text-cyan-200">🎟️ Giới hạn &amp; duyệt cho QR Khách</h3>
                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">Tự nhận file khách không cần duyệt (mặc định TẮT)</span>
                        <span className="block text-xs text-slate-300">Tắt = an toàn: file khách nằm vùng chờ để bạn duyệt hoặc xóa trước khi vào thư mục chính.</span>
                      </span>
                      <input
                        type="checkbox"
                        className="mt-1 h-6 w-6 shrink-0 accent-cyan-400"
                        checked={settingsInfo.settings.guestAutoAccept}
                        onChange={(e) =>
                          void patchSettings(
                            { guestAutoAccept: e.target.checked },
                            e.target.checked ? 'Đã bật tự nhận file khách' : 'Đã bật chế độ duyệt file khách',
                          )
                        }
                      />
                    </label>
                    <div className="grid gap-3 sm:grid-cols-4">
                      <label className="text-xs text-slate-200">
                        Hạn mặc định (phút)
                        <input
                          type="number"
                          min={1}
                          max={60}
                          className="field mt-1 text-sm"
                          value={settingsInfo.settings.guestDefaultTtlMinutes}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isInteger(v) && v >= 1 && v <= 60) {
                              void patchSettings({ guestDefaultTtlMinutes: v }, `Đã đặt hạn QR khách ${v} phút`);
                            }
                          }}
                        />
                      </label>
                      <label className="text-xs text-slate-200">
                        Tối đa mỗi file (MB)
                        <input
                          type="number"
                          min={1}
                          max={500}
                          className="field mt-1 text-sm"
                          value={settingsInfo.settings.guestMaxFileMb}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isInteger(v) && v >= 1 && v <= 500) {
                              const patch: Partial<SettingsInfo['settings']> = { guestMaxFileMb: v };
                              if (settingsInfo.settings.guestMaxTotalMb < v) patch.guestMaxTotalMb = v;
                              void patchSettings(patch, `Đã đặt tối đa ${v} MB/file khách`);
                            }
                          }}
                        />
                      </label>
                      <label className="text-xs text-slate-200">
                        Tổng dung lượng (MB)
                        <input
                          type="number"
                          min={5}
                          max={2048}
                          className="field mt-1 text-sm"
                          value={settingsInfo.settings.guestMaxTotalMb}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isInteger(v) && v >= Math.max(5, settingsInfo.settings.guestMaxFileMb) && v <= 2048) {
                              void patchSettings({ guestMaxTotalMb: v }, `Đã đặt tổng phiên khách ${v} MB`);
                            }
                          }}
                        />
                      </label>
                      <label className="text-xs text-slate-200">
                        Số file tối đa
                        <input
                          type="number"
                          min={1}
                          max={100}
                          className="field mt-1 text-sm"
                          value={settingsInfo.settings.guestMaxFiles}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isInteger(v) && v >= 1 && v <= 100) {
                              void patchSettings({ guestMaxFiles: v }, `Đã đặt tối đa ${v} file/phiên khách`);
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {/* 3. Bảo mật LAN / HTTPS cục bộ */}
                  <div className="space-y-3 border-t border-white/10 pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-indigo-200">🔐 Bảo mật mạng LAN / HTTPS cục bộ (tùy chọn)</h3>
                      {tlsStatus && (
                        <span
                          className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${
                            tlsStatus.active
                              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                              : 'border-white/15 bg-white/5 text-slate-300'
                          }`}
                        >
                          {tlsStatus.active ? `🟢 HTTPS cổng ${tlsStatus.httpsPort} đang chạy` : '⚪ Mặc định HTTP LAN'}
                        </span>
                      )}
                    </div>

                    <p className="text-xs leading-relaxed text-slate-300">
                      Mặc định AirBridge dùng HTTP trong mạng LAN (không mã hóa đường truyền) để kết nối nhanh không cần cài chứng chỉ — chỉ nên dùng trên Wi-Fi nhà tin cậy, tuyệt đối không mở cổng 8765 ra Internet.
                    </p>

                    <label className="flex min-h-[48px] items-start justify-between gap-4">
                      <span>
                        <span className="block text-sm font-medium text-slate-100">Bật cổng HTTPS đồng hành dùng chứng chỉ CA cục bộ</span>
                        <span className="block text-xs text-slate-300">
                          Cần cài và tin cậy hồ sơ CA trên iPhone, sau đó khởi động lại AirBridge. (Luồng cài CA trên iPhone thật chưa được đo thực tế.)
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        className="mt-1 h-6 w-6 shrink-0 accent-indigo-400"
                        checked={settingsInfo.settings.httpsEnabled}
                        onChange={(e) => {
                          void patchSettings(
                            { httpsEnabled: e.target.checked },
                            e.target.checked
                              ? 'Đã bật HTTPS cục bộ — khởi động lại AirBridge để áp dụng'
                              : 'Đã tắt HTTPS cục bộ — khởi động lại AirBridge để áp dụng',
                          ).then(() => void loadTls());
                        }}
                      />
                    </label>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={tlsBusy}
                        onClick={() => void handleGenerateTlsCert()}
                        className="btn-soft !rounded-xl text-sm"
                      >
                        {tlsStatus?.hasCert ? '↻ Tạo lại / xoay chứng chỉ' : '🔑 Tạo chứng chỉ CA cục bộ'}
                      </button>
                      {tlsStatus?.hasCert && (
                        <>
                          <a
                            href="/api/tls/ca-cert"
                            download="airbridge-local-ca.crt"
                            className="btn-soft !rounded-xl border-indigo-400/40 bg-indigo-500/15 text-sm text-indigo-100"
                          >
                            ⬇ Tải chứng chỉ CA (.crt)
                          </a>
                          {confirmDeleteCert ? (
                            <>
                              <button
                                type="button"
                                disabled={tlsBusy}
                                onClick={() => void handleDeleteTlsCert()}
                                className="btn-danger !rounded-xl text-sm"
                              >
                                Xác nhận xóa chứng chỉ
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCert(false)}
                                className="btn-ghost !rounded-xl text-sm"
                              >
                                Hủy
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={tlsBusy}
                              onClick={() => setConfirmDeleteCert(true)}
                              className="btn-warn !rounded-xl text-sm"
                            >
                              Xóa chứng chỉ
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    {tlsStatus?.hasCert && (
                      <div className="space-y-1 rounded-xl border border-white/10 bg-black/40 p-3 text-xs leading-relaxed text-slate-300">
                        {tlsStatus.httpsUrl && (
                          <p>Địa chỉ HTTPS đồng hành: <strong className="text-indigo-200">{tlsStatus.httpsUrl}</strong></p>
                        )}
                        <p className="break-all">CA SHA-256: <span className="font-mono text-slate-300">{tlsStatus.caFingerprint}</span></p>
                        <p>Hạn chứng chỉ: {tlsStatus.validTo ? formatTime(tlsStatus.validTo) : '—'} (SAN: {(tlsStatus.sanIps ?? []).join(', ')})</p>
                        {tlsStatus.restartRequired && (
                          <p className="text-amber-200">⚠️ Hãy khởi động lại AirBridge để áp dụng thay đổi HTTPS.</p>
                        )}
                      </div>
                    )}

                    <details className="rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-xs text-slate-300">
                      <summary className="cursor-pointer font-medium text-slate-100">
                        📖 Hướng dẫn cài &amp; tin cậy chứng chỉ CA trên iPhone (từng bước)
                      </summary>
                      <ol className="mt-2 list-decimal space-y-1 pl-5 leading-relaxed text-slate-200">
                        <li>Bấm <strong>Tạo chứng chỉ CA cục bộ</strong>, bật công tắc HTTPS rồi khởi động lại AirBridge.</li>
                        <li>Trên Safari iPhone mở <code>http://&lt;IP-PC&gt;:8765/api/tls/ca-cert</code> → chọn <strong>Cho phép</strong>.</li>
                        <li>Vào iPhone: <strong>Cài đặt → Đã tải về hồ sơ → Cài đặt</strong>.</li>
                        <li>Vào <strong>Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng chỉ</strong> → bật tin cậy <em>AirBridge Local CA</em>.</li>
                        <li>Truy cập <code>https://&lt;IP-PC&gt;:{tlsStatus?.httpsPort ?? 8766}</code>.</li>
                      </ol>
                      <p className="mt-2 text-amber-200">
                        ⚠️ Giữ bí mật khóa <code>data/tls/ca-key.pem</code> trên PC. Luồng tin cậy CA chưa đo trên iPhone thật — xem <code>docs/lan-https-design.md</code>.
                      </p>
                    </details>
                  </div>

                  {/* 4. Nhật ký điều khiển PC (Audit log) */}
                  <div className="space-y-3 border-t border-white/10 pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-100">🧾 Nhật ký điều khiển PC (Audit)</h3>
                        <p className="text-xs text-slate-300">Chỉ ghi thời gian, thiết bị và loại thao tác — tuyệt đối không lưu chữ bạn gõ.</p>
                      </div>
                      <button type="button" onClick={() => void loadRemoteAudit()} className="btn-soft !rounded-xl !px-3 text-xs">
                        ↻ Tải nhật ký
                      </button>
                    </div>
                    {remoteAudit.length === 0 ? (
                      <p className="text-xs text-slate-400">Chưa có lệnh điều khiển nào trong phiên chạy này.</p>
                    ) : (
                      <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1 text-xs">
                        {remoteAudit.slice(0, 30).map((entry, idx) => (
                          <li key={`${entry.at}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-slate-200">
                            <span>
                              <strong>{REMOTE_ACTION_LABELS[entry.action] ?? entry.action}</strong> · {entry.deviceName}
                              {entry.simulated ? ' (mô phỏng Linux)' : ''}
                            </span>
                            <span className="text-slate-400">{formatTime(entry.at)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* 5. Phím tắt iPhone (Shortcuts) */}
                  <div className="space-y-2 border-t border-white/10 pt-5 text-sm text-slate-300">
                    <h3 className="text-sm font-bold text-slate-100">📱 Phím tắt iPhone (iOS Shortcuts)</h3>
                    <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-slate-200">
                      <li>Trên iPhone (tab Chép/Dán → Cài đặt nâng cao) bấm sao chép mã ghép nối.</li>
                      <li>Làm theo từng bước trong <strong>shortcuts/README.md</strong> để tạo phím tắt Share Sheet / Back Tap.</li>
                      <li>Địa chỉ máy chủ:{' '}
                        {settingsInfo.lanUrl ? (
                          <strong className="break-all text-slate-50">{settingsInfo.lanUrl}</strong>
                        ) : (
                          'IP Wi-Fi của máy tính, cổng 8765'
                        )}
                        {settingsInfo.localUrl && (
                          <>
                            {' '}hoặc <strong className="break-all text-cyan-200">{settingsInfo.localUrl}</strong>
                          </>
                        )}
                      </li>
                    </ol>
                  </div>

                  {/* Thông tin hệ thống */}
                  <p className="border-t border-white/10 pt-4 text-xs leading-relaxed text-slate-400">
                    AirBridge {settingsInfo.version ? `v${settingsInfo.version}` : ''} ·
                    nền tảng {settingsInfo.platform ?? '—'} · máy {settingsInfo.serverName ?? '—'} ·
                    {' '}{settingsInfo.devices ?? 0} thiết bị đã ghép.
                  </p>
                </div>
              </details>
            </div>
          )}
        </section>
      )}

      <footer className="glass mt-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 text-xs text-slate-300">
        <span>📶 Dùng trong Wi-Fi nhà tin cậy · Không qua đám mây</span>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            <kbd className="kbd">/</kbd> hoặc <kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">K</kbd> tìm chữ đã chép
          </span>
          <span>
            <kbd className="kbd">Esc</kbd> đóng cửa sổ phóng to
          </span>
        </span>
      </footer>

      {qrLightboxOpen && pairing && qr && !isPinExpired && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-lightbox-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQrLightboxOpen(false);
          }}
        >
          <div className="glass flex w-full max-w-md flex-col items-center rounded-3xl p-6 text-center shadow-2xl">
            <div className="flex w-full items-center justify-between gap-2">
              <h3 id="qr-lightbox-title" className="text-base font-bold text-slate-50">Mã QR ghép đôi</h3>
              <button
                ref={qrCloseBtnRef}
                type="button"
                onClick={() => setQrLightboxOpen(false)}
                aria-label="Đóng mã QR phóng to"
                className="btn-soft !rounded-xl !px-3.5 text-sm"
              >
                ✕ Đóng
              </button>
            </div>
            <img
              src={qr}
              alt={`Mã QR ghép đôi phóng to, PIN ${pairing.pin}`}
              className="mt-4 w-72 max-w-full rounded-3xl bg-white p-3 shadow-2xl"
            />
            <p className="mt-4 text-4xl font-extrabold tracking-[.3em] text-white">{pairing.pin}</p>
            {countdown && (
              <p className={`mt-2 text-base font-semibold ${countdown.isUrgent ? 'text-amber-200' : 'text-cyan-200'}`}>
                ⏱️ Còn hiệu lực: {countdown.formatted} ({countdown.remainingSec} giây)
              </p>
            )}
            <p className="mt-3 text-xs text-slate-300">
              Nhấn <kbd className="kbd">Esc</kbd> hoặc chạm nền tối để đóng
            </p>
          </div>
        </div>
      )}
      <FilePreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onCopyText={(txt) => void copyText(txt)}
      />
    </div>
  );
}
