import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useI18n } from './I18nProvider';
import {
  downloadUrl,
  formatBytes,
  formatTime,
  type AirBridgeSettings,
  type FileItem,
  type InboxBulkDeleteResult,
  type InboxCategory,
  type InboxItem,
  type PlatformCapabilities,
} from '../api';
import {
  inboxSearchHaystack,
  isBulkDeletableInboxItem,
  listInboxExtensions,
  matchesInboxDateRange,
  matchesInboxExtension,
  matchesInboxSearchTokens,
  tokenizeInboxSearch,
  summarizeInboxSelection,
} from '../inbox-filter';
import { getPreviewKind } from '../preview';
import { buildSafeOffloadReceipt, summarizeSafeOffload } from '../safe-offload';
import { buildCreatorPack, buildCreatorPackManifest } from '../creator-pack';
import { buildShootSessionPlan, buildShootSessions } from '../shoot-sessions';
import { buildBurstRescuePlan, summarizeBurstRescue } from '../burst-rescue';
import { buildSafeShareManifest, summarizePrivacyPreflight } from '../privacy-preflight';
import { buildLocalRecapText, summarizeLocalRecap } from '../local-recap';
import { buildDeadlineIcs, findDeadlines } from '../deadline-radar';
import { buildStudyPackManifest, buildStudyPackSummaryText, summarizeStudyPack } from '../study-pack';
import { buildExamWeekChecklist, buildExamWeekSummaryText, summarizeExamWeek } from '../exam-week';
import { buildImportGuardReport, summarizeImportGuard } from '../import-guard';
import { summarizeDuplicateRescue } from '../duplicate-rescue';
import { summarizeStorageForecast } from '../storage-forecast';
import { summarizeCaptionBank } from '../caption-bank';
import { buildGuestRecapManifest, buildGuestThankYouText, buildRenamePlan, buildRenamePlanText, buildTransferDiaryCsv, summarizeGuestRecap, summarizeTransferDiary } from '../guest-recap';
import { classifyStudySubjects } from '../study-pack';
import { buildNoteChecklistMarkdown, summarizeLinkVault, summarizeNoteChecklist, summarizePhotoDiet } from '../link-vault';
import { buildConsentChecklist, buildDeviceStoryText, buildOfflineSurvivalKit, CONSENT_CHECKS, summarizeDeviceStory } from '../survival-kit';
import { matchesInboxPreset, parseInboxPreset, parseInboxSortMode, sortInboxItems, type InboxPreset, type InboxSortMode } from '../inbox-view';
import { buildGuestSenderText, buildPrintPackHtml, summarizeGuestSenders, summarizeWeeklyGoal } from '../focus-pack';
import { buildSchoolReceiptCsv, parseSchoolSessionLabel } from '../school-session';
import { buildBackupBuddyChecklist, summarizeFileTypeDiet, summarizeMemoryLane, summarizeTransferWindow } from '../memory-lane';
import { buildReleaseNotesDraft, buildScreenshotChecklist, summarizeInboxHealth } from '../inbox-health';
import { buildLocalStoreExport, parsePinnedIds, parseSavedViews, togglePinnedId, upsertSavedView, type SavedView } from '../inbox-local-store';
import { buildDownloadUrlDragData, canDragOut, getElectronDragBridge } from '../drag-out';
import {
  extractSmartTextEntities,
  validateSmartLink,
  validateSmartPhone,
  type SmartTextEntity,
} from '../smart-text';
import { formatEta, formatSpeed } from '../transfer';
import DownloadLinkPanel from './DownloadLinkPanel';
import {
  ArchiveIcon, AudioIcon, FileIcon, ImageIcon, InboxIcon, LinkIcon, TextIcon, VideoIcon, WarningIcon,
} from './icons';
import type { ComponentType } from 'react';

export interface InboxDownloadState {
  loaded: number;
  total: number;
  pct: number;
  speedBps: number;
  etaSec: number | null;
  state: 'downloading' | 'done' | 'cancelled' | 'error';
  error?: string;
  statusNote?: string;
}

interface SmartInboxSectionProps {
  mode: 'mobile' | 'desktop';
  items: InboxItem[];
  loading: boolean;
  error: string;
  capabilities: PlatformCapabilities | null;
  settings?: AirBridgeSettings | null;
  canEditSettings?: boolean;
  onRefresh: () => void;
  onSendText: (text: string) => Promise<void>;
  onCopyText: (text: string) => void;
  onOpenItem: (item: InboxItem) => Promise<void>;
  onOpenFolder: (item: InboxItem) => Promise<void>;
  onSaveText: (item: InboxItem) => Promise<void>;
  onBulkDelete?: (ids: string[]) => Promise<InboxBulkDeleteResult>;
  onBulkDownloadZip?: (ids: string[]) => Promise<{ filename: string; included: number; skipped: number }>;
  onPreviewFile?: (file: FileItem) => void;
  onDownloadFile?: (file: FileItem) => void;
  onCancelDownload?: (key: string) => void;
  onGoToSend?: () => void;
  downloads?: Record<string, InboxDownloadState>;
  onPatchSettings?: (patch: Partial<AirBridgeSettings>, okMsg: string) => Promise<void>;
  fallbackFiles?: FileItem[] | null;
  className?: string;
}

type FilterId =
  | 'all'
  | InboxCategory
  | 'notes'
  | 'link'
  | 'text'
  | 'duplicates'
  | 'event'
  | 'warnings';

const PRIMARY_FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'images', label: 'Ảnh' },
  { id: 'videos', label: 'Video' },
  { id: 'documents', label: 'Tài liệu' },
  { id: 'notes', label: 'Chữ & Link' },
];

const EXTRA_FILTERS: { id: FilterId; label: string }[] = [
  { id: 'audio', label: 'Âm thanh' },
  { id: 'archives', label: 'File nén' },
  { id: 'other', label: 'Khác' },
  { id: 'duplicates', label: 'Trùng nội dung' },
  { id: 'event', label: 'Tường sự kiện' },
  { id: 'warnings', label: 'Cần chú ý' },
];

const LARGE_BLOB_WARN_BYTES = 250 * 1024 * 1024;

function itemIcon(item: InboxItem): ComponentType<{ className?: string }> {
  if (item.dangerous || item.linkSafety === 'blocked') return WarningIcon;
  if (item.kind === 'link') return LinkIcon;
  if (item.kind === 'text') return TextIcon;
  switch (item.category) {
    case 'images': return ImageIcon;
    case 'videos': return VideoIcon;
    case 'documents': return FileIcon;
    case 'audio': return AudioIcon;
    case 'archives': return ArchiveIcon;
    default: return FileIcon;
  }
}

/** Nhãn loại ngắn trên thẻ: đuôi file viết hoa, hoặc Chữ/Liên kết. */
function itemTypeLabel(item: InboxItem, kindLabel: string): string {
  if (item.kind !== 'file') return kindLabel;
  const dot = item.title.lastIndexOf('.');
  const ext = dot > 0 ? item.title.slice(dot + 1).trim() : '';
  return ext && ext.length <= 8 ? ext.toUpperCase() : kindLabel;
}

function toFileItem(item: InboxItem): FileItem {
  return {
    name: item.title,
    size: item.size ?? 0,
    mtime: item.at,
    relativePath: item.relativePath,
    inboxId: item.id,
    category: item.category,
    categoryLabel: item.categoryLabel,
    sha256: item.sha256,
    expectedSha256: item.expectedSha256,
    checksumStatus: item.checksumStatus,
    quarantined: item.quarantined,
    targetDeviceId: item.targetDeviceId,
    targetDeviceName: item.targetDeviceName,
    isDuplicate: item.isDuplicate,
    duplicateOf: item.duplicateOf,
    dangerous: item.dangerous,
    warning: item.warning,
    convertedFrom: item.convertedFrom,
    heicStatus: item.heicStatus,
    conversionError: item.conversionError,
  };
}

function isWarningItem(item: InboxItem): boolean {
  return Boolean(
    item.dangerous ||
    item.linkSafety === 'blocked' ||
    item.conversionError ||
    item.checksumStatus === 'mismatch',
  );
}

/**
 * Thẻ thông minh trích từ nội dung chữ (vòng r6): link http/https, SĐT VN/quốc tế,
 * mã OTP. Chỉ hành động khi người dùng bấm — không tự mở/gọi/sao chép.
 * href được kiểm chứng lại ngay trước khi render (phòng thủ nhiều lớp):
 * link chỉ http/https không chứa user:pass@, SĐT chỉ tel:+E.164/tổng đài.
 */
function SmartEntityCards({
  entities,
  onCopyText,
}: {
  entities: SmartTextEntity[];
  onCopyText: (text: string) => void;
}) {
  if (entities.length === 0) return null;
  return (
    <div className="mt-3 space-y-2" aria-label="Link, số điện thoại và mã trích từ nội dung">
      {entities.map((entity) => {
        const key = `${entity.kind}:${entity.value}:${entity.start}`;
        if (entity.kind === 'link') {
          const href = entity.href ? validateSmartLink(entity.href) : null;
          if (!href) return null;
          return (
            <div
              key={key}
              className="flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-400/35 bg-indigo-500/10 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-indigo-100">🔗 Liên kết · {entity.host}</p>
                <p className="truncate text-sm text-slate-100" title={href}>{href}</p>
              </div>
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                className="btn-primary !rounded-xl !px-3.5 text-sm"
              >
                🌐 Mở link
              </a>
              <button
                type="button"
                onClick={() => onCopyText(href)}
                className="btn-soft !rounded-xl !px-3.5 text-sm"
              >
                📋 Sao chép
              </button>
            </div>
          );
        }
        if (entity.kind === 'phone') {
          const phone = validateSmartPhone(entity.value);
          if (!phone) return null;
          return (
            <div
              key={key}
              className="flex flex-wrap items-center gap-2 rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-emerald-100">📞 Số điện thoại</p>
                <p className="text-sm font-medium text-slate-100">{entity.display}</p>
              </div>
              <a href={phone.href} className="btn-primary !rounded-xl !px-3.5 text-sm">
                📞 Gọi
              </a>
              <button
                type="button"
                onClick={() => onCopyText(entity.value)}
                className="btn-soft !rounded-xl !px-3.5 text-sm"
              >
                📋 Sao chép
              </button>
            </div>
          );
        }
        return (
          <div
            key={key}
            className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/10 px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-amber-100">
                🔑 Mã xác thực (OTP) — đừng chia sẻ mã này cho ai
              </p>
              <p className="font-mono text-base font-bold tracking-widest text-slate-50">
                {entity.display}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onCopyText(entity.value)}
              className="btn-primary !rounded-xl !px-3.5 text-sm"
            >
              📋 Sao chép mã
            </button>
          </div>
        );
      })}
    </div>
  );
}

function matchesFilter(item: InboxItem, filter: FilterId): boolean {
  if (filter === 'all') return true;
  if (filter === 'notes') return item.kind === 'link' || item.kind === 'text';
  if (filter === 'link') return item.kind === 'link';
  if (filter === 'text') return item.kind === 'text';
  if (filter === 'duplicates') return Boolean(item.isDuplicate);
  if (filter === 'event') return item.source === 'guest' && item.kind === 'file' && (item.category === 'images' || item.category === 'videos');
  if (filter === 'warnings') return isWarningItem(item);
  return item.kind === 'file' && item.category === filter;
}

export default function SmartInboxSection({
  mode,
  items,
  loading,
  error,
  capabilities,
  onRefresh,
  onSendText,
  onCopyText,
  onOpenItem,
  onOpenFolder,
  onSaveText,
  onBulkDelete,
  onBulkDownloadZip,
  onPreviewFile,
  onDownloadFile,
  onCancelDownload,
  onGoToSend,
  downloads = {},
  fallbackFiles,
  className = '',
}: SmartInboxSectionProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<FilterId>('all');
  const [showExtraFilters, setShowExtraFilters] = useState(false);
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [query, setQuery] = useState('');
  const [quickText, setQuickText] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [downloadLinkItemId, setDownloadLinkItemId] = useState<string | null>(null);
  const [confirmDangerousFolderId, setConfirmDangerousFolderId] = useState<string | null>(null);
  // Lọc ngày/đuôi + chọn xóa hàng loạt (r8)
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [extFilter, setExtFilter] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [zipDownloading, setZipDownloading] = useState(false);
  const [deleteNotice, setDeleteNotice] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [visibleCount, setVisibleCount] = useState(60);
  const [storageGoalGiB, setStorageGoalGiB] = useState(5);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [confirmOriginalCaption, setConfirmOriginalCaption] = useState<string | null>(null);
  const [burstCompareGroupId, setBurstCompareGroupId] = useState<string | null>(null);
  const [burstPreviewErrors, setBurstPreviewErrors] = useState<ReadonlySet<string>>(new Set());
  const [consentChecked, setConsentChecked] = useState<boolean[]>([]);
  const [showIntelligence, setShowIntelligence] = useState(() => {
    try { return localStorage.getItem('airbridge:inbox-intelligence') !== 'hidden'; } catch { return true; }
  });
  const [sortMode, setSortMode] = useState<InboxSortMode>(() => {
    try { return parseInboxSortMode(localStorage.getItem('airbridge:inbox-sort')); } catch { return 'newest'; }
  });
  const [preset, setPreset] = useState<InboxPreset>(() => {
    try { return parseInboxPreset(localStorage.getItem('airbridge:inbox-preset')); } catch { return 'none'; }
  });
  const [compactCards, setCompactCards] = useState(() => {
    try { return localStorage.getItem('airbridge:inbox-density') === 'compact'; } catch { return false; }
  });
  const [focusSnapshot, setFocusSnapshot] = useState<null | { showIntelligence: boolean; compactCards: boolean; preset: InboxPreset }>(null);
  const [weeklyTargetGiB, setWeeklyTargetGiB] = useState<1 | 5 | 10>(5);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const canMultiSelect = Boolean(onBulkDelete || onBulkDownloadZip);
  const selectBusy = bulkDeleting || zipDownloading;

  useEffect(() => {
    if (!confirmDangerousFolderId) return;
    const t = setTimeout(() => setConfirmDangerousFolderId(null), 6000);
    return () => clearTimeout(t);
  }, [confirmDangerousFolderId]);

  const warningCount = useMemo(() => items.filter(isWarningItem).length, [items]);
  const safeOffload = useMemo(() => summarizeSafeOffload(items), [items]);
  const creatorPack = useMemo(
    () => buildCreatorPack(items, safeOffload),
    [items, safeOffload],
  );
  const shootSessions = useMemo(
    () => buildShootSessions(creatorPack, items),
    [creatorPack, items],
  );
  const burstRescue = useMemo(
    () => summarizeBurstRescue(creatorPack.media),
    [creatorPack],
  );
  const privacyPreflight = useMemo(
    () => summarizePrivacyPreflight(creatorPack),
    [creatorPack],
  );
  const localRecap = useMemo(
    () => summarizeLocalRecap(creatorPack, shootSessions, burstRescue, privacyPreflight),
    [creatorPack, shootSessions, burstRescue, privacyPreflight],
  );
  const deadlines = useMemo(() => findDeadlines(items), [items]);
  const studyPack = useMemo(
    () => summarizeStudyPack(items, deadlines),
    [items, deadlines],
  );
  const examWeek = useMemo(
    () => summarizeExamWeek(studyPack, deadlines),
    [studyPack, deadlines],
  );
  const importGuard = useMemo(() => summarizeImportGuard(items), [items]);
  const duplicateRescue = useMemo(() => summarizeDuplicateRescue(items), [items]);
  const storageForecast = useMemo(() => summarizeStorageForecast(items), [items]);
  const captionBank = useMemo(
    () => summarizeCaptionBank(creatorPack.captions),
    [creatorPack.captions],
  );
  const burstCompareGroup = burstRescue.groups.find((group) => group.id === burstCompareGroupId) ?? null;
  const guestRecap = useMemo(() => summarizeGuestRecap(items), [items]);
  const schoolItems = useMemo(
    () => items.filter((item) => item.source === 'guest' && parseSchoolSessionLabel(item.from.slice(item.from.indexOf('Lớp học · ')))),
    [items],
  );
  const transferDiary = useMemo(() => summarizeTransferDiary(items), [items]);
  const linkVault = useMemo(() => summarizeLinkVault(items), [items]);
  const noteChecklist = useMemo(() => summarizeNoteChecklist(items), [items]);
  const photoDiet = useMemo(() => summarizePhotoDiet(items), [items]);
  const deviceStory = useMemo(() => summarizeDeviceStory(items), [items]);
  const weeklyGoal = useMemo(() => summarizeWeeklyGoal(items, weeklyTargetGiB), [items, weeklyTargetGiB]);
  const guestSenders = useMemo(() => summarizeGuestSenders(items), [items]);
  const memoryLane = useMemo(() => summarizeMemoryLane(items), [items]);
  const fileTypeDiet = useMemo(() => summarizeFileTypeDiet(items), [items]);
  const transferWindow = useMemo(() => summarizeTransferWindow(items), [items]);
  const inboxHealth = useMemo(() => summarizeInboxHealth(items), [items]);
  const [downloadNotice, setDownloadNotice] = useState('');
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try { return parsePinnedIds(localStorage.getItem('airbridge:inbox-pinned-v1')); } catch { return []; }
  });
  const [savedViews, setSavedViews] = useState<SavedView[]>(() => {
    try { return parseSavedViews(localStorage.getItem('airbridge:inbox-views-v1')); } catch { return []; }
  });
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const renamePlan = useMemo(
    () => buildRenamePlan(items, (item) => classifyStudySubjects({ id: item.id, kind: item.kind, title: item.title })[0] ?? item.category ?? 'airbridge'),
    [items],
  );
  const displayedShootSessions = useMemo(() => {
    const timed = shootSessions.filter((session) => session.startAt);
    const untimed = shootSessions.filter((session) => !session.startAt);
    return [...timed.slice(-3), ...untimed];
  }, [shootSessions]);

  function downloadSafeOffloadReceipt() {
    const blob = new Blob([buildSafeOffloadReceipt(safeOffload, formatBytes)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbridge-safe-offload-receipt.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadCreatorPack() {
    const blob = new Blob([buildCreatorPackManifest(creatorPack, formatBytes)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbridge-creator-pack.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadShootSessionPlan() {
    const blob = new Blob([buildShootSessionPlan(shootSessions, formatBytes, new Date(), storageGoalGiB * 1024 * 1024 * 1024)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbridge-shoot-sessions.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadBurstRescuePlan() {
    const blob = new Blob([buildBurstRescuePlan(burstRescue, formatBytes)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbridge-burst-rescue.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadSafeSharePack() {
    const blob = new Blob([buildSafeShareManifest(creatorPack, formatBytes)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbridge-safe-share-pack.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadLocalRecap() {
    const blob = new Blob([buildLocalRecapText(localRecap, formatBytes)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbridge-local-recap.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadDeadlineIcs() {
    const blob = new Blob([buildDeadlineIcs(deadlines)], {
      type: 'text/calendar;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbridge-deadlines.ics';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadStudyPack() {
    const blob = new Blob([buildStudyPackManifest(studyPack, formatBytes)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'airbridge-study-pack.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadWeeklyRecapImage() {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 1080, 1080);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 64px system-ui, sans-serif';
    ctx.fillText('AirBridge', 80, 140);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.fillText('Tổng kết local', 80, 220);
    ctx.font = '36px system-ui, sans-serif';
    const lines = [
      `${localRecap.sessions} buổi chụp`,
      `${localRecap.photos} ảnh · ${localRecap.videos} video`,
      `${formatBytes(localRecap.mediaBytes)} verified trên PC`,
      `${captionBank.entries.length} caption · ${linkVault.entries.length} link`,
      `${examWeek.upcomingCount} hạn sắp tới trong 14 ngày`,
      'Chỉ số đếm — không tên file/caption/đường dẫn',
    ];
    lines.forEach((line, index) => ctx.fillText(line, 80, 340 + index * 80));
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'airbridge-weekly-recap.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  }

  function downloadTextFile(filename: string, text: string) {
    setDownloadNotice('');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setDownloadNotice(filename);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const extensions = useMemo(() => listInboxExtensions(items), [items]);

  const searchIndex = useMemo(
    () => new Map(items.map((item) => [item.id, inboxSearchHaystack(item)])),
    [items],
  );
  const searchTokens = useMemo(() => tokenizeInboxSearch(query), [query]);
  const filteredItems = useMemo(
    () =>
      sortInboxItems(
        items.filter(
          (item) =>
            matchesFilter(item, filter) &&
            matchesInboxPreset(item, preset, pinnedSet) &&
            matchesInboxSearchTokens(searchTokens, searchIndex.get(item.id) ?? '') &&
            matchesInboxDateRange(item, dateFrom, dateTo) &&
            matchesInboxExtension(item, extFilter),
        ),
        sortMode,
      ),
    [items, filter, preset, pinnedSet, sortMode, searchTokens, dateFrom, dateTo, extFilter, searchIndex],
  );
  const visibleItems = useMemo(() => filteredItems.slice(0, visibleCount), [filteredItems, visibleCount]);
  useEffect(() => { setVisibleCount(60); }, [filter, preset, sortMode, query, dateFrom, dateTo, extFilter]);

  const selectableFiltered = useMemo(
    () => filteredItems.filter(isBulkDeletableInboxItem),
    [filteredItems],
  );
  const selection = useMemo(
    () => summarizeInboxSelection(items, selectedIds),
    [items, selectedIds],
  );
  const hasActiveFilter = Boolean(
    query || filter !== 'all' || dateFrom || dateTo || extFilter,
  );

  // Mục đã bị xóa/đổi trạng thái ở nơi khác thì tự rời khỏi lựa chọn.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(items.filter(isBulkDeletableInboxItem).map((i) => i.id));
      const next = new Set([...prev].filter((id) => valid.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  // Các file có sẵn trên đĩa từ trước khi có Hộp thư.
  const unindexedFiles = useMemo(() => {
    if (!fallbackFiles || fallbackFiles.length === 0) return [];
    const trackedPaths = new Set(
      items
        .filter((i) => i.kind === 'file')
        .map((i) => i.relativePath ?? i.title),
    );
    return fallbackFiles.filter((f) => !trackedPaths.has(f.relativePath ?? f.name));
  }, [fallbackFiles, items]);

  async function handleQuickSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = quickText.trim();
    if (!trimmed || sendingText) return;
    setSendingText(true);
    try {
      await onSendText(quickText);
      setQuickText('');
      setShowQuickAdd(false);
    } finally {
      setSendingText(false);
    }
  }

  async function runBusy(id: string, fn: () => Promise<void>) {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId((cur) => (cur === id ? null : cur));
    }
  }

  function toggleSelected(id: string) {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
    setConfirmBulkDelete(false);
  }

  async function handleBulkDelete() {
    if (!onBulkDelete || selection.count === 0 || selectBusy) return;
    setBulkDeleting(true);
    setDeleteError('');
    try {
      const result = await onBulkDelete([...selectedIds]);
      const kept = result.notes.filter((n) => n.reason === 'shared-path-kept-file').length;
      setDeleteNotice(
        `Đã xóa ${result.deleted.length} file khỏi Hộp thư PC` +
          (result.skipped.length > 0 ? `, bỏ qua ${result.skipped.length} mục không xóa được` : '') +
          (kept > 0 ? ` (${kept} file còn mục khác dùng chung nên giữ file trên đĩa)` : '') +
          '.',
      );
      exitSelectMode();
    } catch (e) {
      setDeleteError(
        e instanceof Error ? e.message : 'Không xóa được — kiểm tra kết nối rồi thử lại',
      );
      setConfirmBulkDelete(false);
    } finally {
      setBulkDeleting(false);
    }
  }

  async function handleSessionDownloadZip(ids: string[]) {
    if (!onBulkDownloadZip || ids.length === 0 || selectBusy) return;
    setZipDownloading(true);
    setDeleteNotice('');
    setDeleteError('');
    try {
      const result = await onBulkDownloadZip(ids);
      setDeleteNotice(
        result.skipped > 0
          ? t('inbox.zipDoneSkipped', {
              name: result.filename,
              count: result.included,
              skipped: result.skipped,
            })
          : t('inbox.zipDone', { name: result.filename, count: result.included }),
      );
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : t('inbox.zipError'));
    } finally {
      setZipDownloading(false);
    }
  }

  async function handleBulkDownloadZip() {
    if (!onBulkDownloadZip || selection.count === 0 || selectBusy) return;
    setConfirmBulkDelete(false);
    setZipDownloading(true);
    setDeleteNotice('');
    setDeleteError('');
    try {
      const result = await onBulkDownloadZip([...selectedIds]);
      setDeleteNotice(
        result.skipped > 0
          ? t('inbox.zipDoneSkipped', {
              name: result.filename,
              count: result.included,
              skipped: result.skipped,
            })
          : t('inbox.zipDone', { name: result.filename, count: result.included }),
      );
      exitSelectMode();
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : t('inbox.zipError'));
    } finally {
      setZipDownloading(false);
    }
  }

  function handleInboxKeyDown(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    const typing =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target.isContentEditable;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape' && showShortcuts) {
      event.preventDefault();
      setShowShortcuts(false);
      return;
    }
    if (typing || showShortcuts) return;
    if (event.key === '/') {
      event.preventDefault();
      searchInputRef.current?.focus();
      return;
    }
    if (event.key === '?') {
      event.preventDefault();
      setShowShortcuts(true);
      return;
    }
    const cards = [...(sectionRef.current?.querySelectorAll<HTMLElement>('[data-inbox-card]') ?? [])];
    const currentIndex = cards.findIndex((card) => card === document.activeElement);
    if (event.key === 'j' || event.key === 'k') {
      if (cards.length === 0) return;
      event.preventDefault();
      const nextIndex =
        currentIndex < 0
          ? 0
          : Math.min(cards.length - 1, Math.max(0, currentIndex + (event.key === 'j' ? 1 : -1)));
      cards[nextIndex]?.focus();
      return;
    }
    if (event.key === 'g') {
      event.preventDefault();
      setShowIntelligence((value) => !value);
      return;
    }
    if (event.key === 'p' && currentIndex >= 0) {
      const id = cards[currentIndex]?.dataset.inboxCard;
      if (!id) return;
      event.preventDefault();
      setPinnedIds((prev) => {
        const next = togglePinnedId(prev, id);
        try { localStorage.setItem('airbridge:inbox-pinned-v1', JSON.stringify(next.ids)); } catch { /* ignore */ }
        return next.ids;
      });
      return;
    }
    if (event.key === 'x' && currentIndex >= 0 && canMultiSelect) {
      const id = cards[currentIndex]?.dataset.inboxCard;
      const item = items.find((entry) => entry.id === id);
      if (!item || !isBulkDeletableInboxItem(item)) return;
      event.preventDefault();
      setSelectMode(true);
      toggleSelected(item.id);
    }
  }

  return (
    <section ref={sectionRef} onKeyDown={handleInboxKeyDown} className={`glass rounded-[2rem] p-4 sm:p-6 ${className}`.trim()}>
      <p role="status" aria-live="polite" className="sr-only">{downloadNotice ? `Đã tải ${downloadNotice}` : ''}</p>
      {showShortcuts && (
        <div role="dialog" aria-modal="true" aria-label={t('inbox.shortcutsTitle')} className="mb-4 rounded-2xl border border-sky-400/35 bg-sky-500/[0.08] px-4 py-3.5">
          <p className="font-semibold text-sky-950">{t('inbox.shortcutsTitle')}</p>
          <p className="mt-1 text-sm text-slate-700">{t('inbox.shortcutsBody')}</p>
          <button type="button" autoFocus onClick={() => setShowShortcuts(false)} className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3.5 text-sm">Esc</button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-50 sm:text-xl">
            {t('section.inboxPc')}{' '}
            <span className="text-sm font-normal text-slate-300">({items.length})</span>
          </h2>
          <p className="mt-0.5 text-sm text-slate-300">
            Ảnh, video, tài liệu và chữ/link gửi sang PC đều gom gọn ở đây.
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowQuickAdd((v) => !v)}
            aria-expanded={showQuickAdd}
            className="btn-soft !px-3.5 text-sm"
          >
            {showQuickAdd ? '✕ Đóng' : '➕ Thêm chữ/link'}
          </button>
          <button
            type="button"
            aria-expanded={showIntelligence}
            aria-controls="airbridge-intelligence-cards"
            onClick={() => setShowIntelligence((value) => {
              const next = !value;
              try { localStorage.setItem('airbridge:inbox-intelligence', next ? 'shown' : 'hidden'); } catch { /* ignore */ }
              return next;
            })}
            className="btn-soft min-h-[44px] !px-3.5 text-sm"
          >
            {t('inbox.intelligenceToggle')} {showIntelligence ? '▲' : '▼'}
          </button>
          <button
            type="button"
            aria-pressed={Boolean(focusSnapshot)}
            onClick={() => {
              if (focusSnapshot) {
                setShowIntelligence(focusSnapshot.showIntelligence);
                setCompactCards(focusSnapshot.compactCards);
                setPreset(focusSnapshot.preset);
                setFocusSnapshot(null);
              } else {
                setFocusSnapshot({ showIntelligence, compactCards, preset });
                setShowIntelligence(false);
                setCompactCards(true);
                setPreset('needs-review');
              }
            }}
            className="btn-soft min-h-[44px] !px-3.5 text-sm"
          >
            {focusSnapshot ? t('inbox.exitFocusMode') : t('inbox.focusMode')}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="btn-ghost !px-3 text-sm"
            aria-label="Làm mới Hộp thư"
          >
            ↻
          </button>
        </div>
      </div>

      {showQuickAdd && (
        <form onSubmit={(e) => void handleQuickSubmit(e)} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <input
            type="text"
            aria-label="Gửi đoạn chữ hoặc liên kết vào Hộp thư"
            className="field min-w-0 flex-1 text-sm"
            placeholder="Nhập ghi chú hoặc dán đường link web…"
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
          />
          <button
            type="submit"
            disabled={!quickText.trim() || sendingText}
            className="btn-primary shrink-0 !px-5 text-sm"
          >
            {sendingText ? 'Đang lưu…' : 'Lưu vào Hộp thư'}
          </button>
        </form>
      )}

      <div id="airbridge-intelligence-cards" hidden={!showIntelligence}>
      {safeOffload.count > 0 && (
        <div className="mt-4 rounded-2xl border border-emerald-400/35 bg-emerald-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 xl:flex-row">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-emerald-50">{t('inbox.offloadTitle')}</p>
              <p className="mt-1 text-sm text-slate-100">
                {t('inbox.offloadBody', {
                  count: safeOffload.count,
                  size: formatBytes(safeOffload.reclaimableBytes),
                })}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                {t('inbox.offloadDetail', {
                  shots: `${safeOffload.screenshots.count} (${formatBytes(safeOffload.screenshots.bytes)})`,
                  videos: `${safeOffload.largeVideos.count} (${formatBytes(safeOffload.largeVideos.bytes)})`,
                  dupes: safeOffload.duplicateCopies.count,
                })}
              </p>
            </div>
            <div className="flex min-w-0 max-w-full flex-wrap gap-2">
              <button
                type="button"
                onClick={downloadCreatorPack}
                className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
              >
                {t('inbox.creatorPack')}
              </button>
              {creatorPack.captions.length > 0 && (
                <button
                  type="button"
                  onClick={() => onCopyText(creatorPack.captions.join('\n\n'))}
                  className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
                >
                  {t('inbox.copyCaption')}
                </button>
              )}
              <label className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-3 text-sm text-slate-100">
                {t('inbox.storageGoal')}
                <select
                  aria-label={t('inbox.storageGoal')}
                  className="rounded-md bg-transparent font-semibold outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                  value={storageGoalGiB}
                  onChange={(e) => setStorageGoalGiB(Number(e.target.value))}
                >
                  {[1, 5, 10, 20].map((gib) => (
                    <option key={gib} value={gib} className="text-slate-900">
                      {gib} GiB
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={downloadShootSessionPlan}
                className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
              >
                {t('inbox.shootPlan')}
              </button>
              <button
                type="button"
                onClick={downloadSafeOffloadReceipt}
                className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
              >
                {t('inbox.offloadReceipt')}
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-col items-start justify-between gap-3 border-t sm:flex-row sm:flex-wrap border-emerald-300/20 pt-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-emerald-50">
                {t('inbox.privacyTitle', { count: privacyPreflight.total })}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                {t('inbox.privacyBody')}
              </p>
              <p className="mt-1 text-xs font-medium text-slate-200">
                {t('inbox.localRecap', {
                  sessions: localRecap.sessions,
                  photos: localRecap.photos,
                  videos: localRecap.videos,
                  size: formatBytes(localRecap.mediaBytes),
                })}
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSafeSharePack}
              className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
            >
              {t('inbox.safeSharePack')}
            </button>
            <button
              type="button"
              onClick={downloadLocalRecap}
              className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
            >
              {t('inbox.downloadLocalRecap')}
            </button>
          </div>
          {burstRescue.groupCount > 0 && (
            <div className="mt-3 border-t border-emerald-300/20 pt-3">
              <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:flex-wrap">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-emerald-50">
                    {t('inbox.burstTitle', {
                      groups: burstRescue.groupCount,
                      count: burstRescue.reviewCount,
                      size: formatBytes(burstRescue.reviewBytes),
                    })}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">
                    {t('inbox.burstBody')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={downloadBurstRescuePlan}
                  className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
                >
                  {t('inbox.burstPlan')}
                </button>
              </div>
              <ul className="mt-2 grid gap-2 sm:grid-cols-3">
                {burstRescue.groups.slice(0, 3).map((group) => (
                  <li
                    key={group.id}
                    className="min-w-0 rounded-xl border border-indigo-900/10 bg-white/60 px-3 py-2 text-xs text-slate-800"
                  >
                    <p className="break-all font-medium text-slate-900" title={group.keeper.title}>
                      {t('inbox.burstKeeper', {
                        name: group.keeper.title,
                        count: group.review.length,
                        size: formatBytes(group.reviewBytes),
                      })}
                    </p>
                    <p className="mt-1 break-all text-slate-600">
                      {group.review.map((item) => item.title).join(' · ')}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setBurstPreviewErrors(new Set()); setBurstCompareGroupId(group.id); }}
                      className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs"
                    >
                      {t('inbox.burstCompare')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {shootSessions.length > 0 && (
            <div className="mt-3 border-t border-emerald-300/20 pt-3">
              <p className="text-sm font-semibold text-emerald-50">
                {t('inbox.shootSessions', { count: shootSessions.filter((s) => s.startAt).length || shootSessions.length })}
              </p>
              <ul className="mt-2 grid gap-2 sm:grid-cols-3">
                {displayedShootSessions.map((session) => (
                  <li
                    key={session.id}
                    className="min-w-0 rounded-xl border border-indigo-900/10 bg-white/60 px-3 py-2 text-xs text-slate-800"
                  >
                    <p className="break-all font-medium text-slate-900" title={session.coverTitle}>
                      {session.displayName}
                    </p>
                    <p className="mt-1">
                      {t('inbox.shootSessionSummary', {
                        photos: session.photos,
                        videos: session.videos,
                        size: formatBytes(session.totalBytes),
                      })}
                    </p>
                    {onBulkDownloadZip && (
                      <button
                        type="button"
                        disabled={selectBusy}
                        onClick={() => void handleSessionDownloadZip(session.media.map((item) => item.id))}
                        className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs disabled:opacity-60"
                      >
                        {zipDownloading ? t('inbox.zipping') : t('inbox.downloadSessionZip')}
                      </button>
                    )}
                    {session.captions[0] && (
                      <>
                        <p className="mt-1 break-words text-slate-600">{session.captions[0]}</p>
                        <button
                          type="button"
                          onClick={() => onCopyText(session.captions.join('\n\n'))}
                          className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs"
                        >
                          {t('inbox.copySessionCaption')}
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {deadlines.length > 0 && (
        <div className="mt-4 rounded-2xl border border-amber-400/35 bg-amber-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:flex-wrap">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-amber-50">
                {t('inbox.deadlineTitle', { count: deadlines.length })}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                {t('inbox.deadlineBody')}
              </p>
            </div>
            <button
              type="button"
              onClick={downloadDeadlineIcs}
              className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
            >
              {t('inbox.downloadDeadlineIcs')}
            </button>
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-3">
            {deadlines.slice(0, 6).map((entry) => (
              <li
                key={entry.id}
                className="min-w-0 rounded-xl border border-indigo-900/10 bg-white/60 px-3 py-2 text-xs text-slate-800"
              >
                <p className="break-words font-medium text-slate-50">{entry.title}</p>
                <p className="mt-1">
                  {formatTime(entry.dueAt.getTime())}
                  {entry.overdue ? ` · ${t('inbox.deadlineOverdue')}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {studyPack.classifiedCount > 0 && (
        <div className="mt-4 rounded-2xl border border-indigo-400/35 bg-indigo-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:flex-wrap">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-indigo-950">
                {t('inbox.studyTitle', {
                  count: studyPack.classifiedCount,
                  unknown: studyPack.unknownCount,
                })}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-700">
                {t('inbox.studyBody')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={downloadStudyPack}
                className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
              >
                {t('inbox.downloadStudyPack')}
              </button>
              <button
                type="button"
                onClick={() => onCopyText(buildStudyPackSummaryText(studyPack, formatBytes))}
                className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
              >
                {t('inbox.copyStudySummary')}
              </button>
            </div>
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-3">
            {studyPack.groups.slice(0, 6).map((group) => (
              <li
                key={group.subject}
                className="min-w-0 rounded-xl border border-indigo-900/10 bg-white/60 px-3 py-2 text-xs text-slate-800"
              >
                {t('inbox.studyGroup', {
                  subject: group.subject,
                  count: group.items.length,
                  size: formatBytes(group.totalBytes),
                  deadlines: group.deadlines.length,
                })}
              </li>
            ))}
          </ul>
        </div>
      )}

      {examWeek.entries.length > 0 && (
        <div className="mt-4 rounded-2xl border border-rose-400/35 bg-rose-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:flex-wrap">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-rose-950">
                {t('inbox.examTitle', {
                  overdue: examWeek.overdueCount,
                  upcoming: examWeek.upcomingCount,
                })}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-700">{t('inbox.examBody')}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => downloadTextFile('airbridge-exam-week.txt', buildExamWeekChecklist(examWeek))} className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm">
                {t('inbox.downloadExamChecklist')}
              </button>
              <button type="button" onClick={() => onCopyText(buildExamWeekSummaryText(examWeek))} className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm">
                {t('inbox.copyExamSummary')}
              </button>
            </div>
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-3">
            {examWeek.entries.slice(0, 6).map((entry) => (
              <li key={entry.deadline.id} className="min-w-0 rounded-xl border border-rose-900/10 bg-white/60 px-3 py-2 text-xs text-slate-800">
                {entry.state === 'overdue' ? '⚠️ ' : '⏰ '}{entry.subject} · {formatTime(entry.deadline.dueAt.toISOString())}
                <span className="block truncate text-slate-600">{entry.deadline.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {importGuard.flagged.length > 0 && (
        <div className="mt-4 rounded-2xl border border-cyan-400/35 bg-cyan-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:flex-wrap">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-cyan-950">
                {t('inbox.importGuardTitle', { flagged: importGuard.flagged.length, total: importGuard.totalFiles })}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-700">
                {t('inbox.importGuardBody', {
                  duplicate: importGuard.duplicateCount,
                  mismatch: importGuard.mismatchCount,
                  unverified: importGuard.unverifiedCount,
                  dangerous: importGuard.dangerousCount,
                  quarantined: importGuard.quarantinedCount,
                  largeVideo: importGuard.largeVideoCount,
                })}
              </p>
            </div>
            <button type="button" onClick={() => downloadTextFile('airbridge-import-guard.txt', buildImportGuardReport(importGuard, formatBytes))} className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm">
              {t('inbox.downloadImportGuard')}
            </button>
          </div>
        </div>
      )}

      {duplicateRescue.copyCount > 0 && canMultiSelect && (
        <div className="mt-4 rounded-2xl border border-amber-400/35 bg-amber-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:flex-wrap">
            <p className="min-w-0 flex-1 text-xs leading-relaxed text-slate-700">{t('inbox.duplicateRescueNote')}</p>
            <button
              type="button"
              onClick={() => {
                setSelectMode(true);
                setConfirmBulkDelete(false);
                setSelectedIds((prev) => new Set([...prev, ...duplicateRescue.copyIds]));
              }}
              className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
            >
              {t('inbox.selectDuplicateCopies', { count: duplicateRescue.copyCount, size: formatBytes(duplicateRescue.copyBytes) })}
            </button>
          </div>
        </div>
      )}

      {storageForecast.verifiedBytes > 0 && (
        <div className="mt-4 rounded-2xl border border-violet-400/35 bg-violet-500/[0.08] px-4 py-3.5">
          <p className="font-semibold text-violet-950">
            {t('inbox.storageForecastTitle', { size: formatBytes(storageForecast.verifiedBytes), span: storageForecast.spanDays })}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-700">{t('inbox.storageForecastBody')}</p>
          {storageForecast.sufficient ? (
            <ul className="mt-3 grid gap-2 sm:grid-cols-4">
              {storageForecast.goals.map((goal) => (
                <li key={goal.goalGiB} className="rounded-xl border border-violet-900/10 bg-white/60 px-3 py-2 text-xs text-slate-800">
                  {goal.reached
                    ? t('inbox.storageGoalReached', { goal: goal.goalGiB })
                    : t('inbox.storageGoalDays', { goal: goal.goalGiB, min: goal.minDays ?? 0, max: goal.maxDays ?? 0 })}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-slate-700">{t('inbox.storageForecastInsufficient')}</p>
          )}
        </div>
      )}

      {captionBank.entries.length > 0 && (
        <div className="mt-4 rounded-2xl border border-violet-400/35 bg-violet-500/[0.08] px-4 py-3.5">
          <p className="font-semibold text-violet-950">
            {t('inbox.captionBankTitle', { count: captionBank.entries.length, duplicates: captionBank.duplicateCount, hashtags: captionBank.hashtagCount })}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-700">{t('inbox.captionBankBody')}</p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {captionBank.entries.slice(0, 6).map((entry) => (
              <li key={entry.caption} className="min-w-0 rounded-xl border border-violet-900/10 bg-white/60 px-3 py-2 text-xs text-slate-800">
                <p className="break-words">{entry.safeCaption}{entry.count > 1 ? ` ×${entry.count}` : ''}</p>
                {(entry.hashtags.length > 0 || entry.mentions.length > 0) && (
                  <p className="mt-1 break-words text-slate-600">{[...entry.hashtags, ...entry.mentions].join(' ')}</p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => onCopyText(entry.safeCaption)} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.copySafeCaption')}</button>
                  <button
                    type="button"
                    onClick={() => {
                      if (entry.sensitiveCount > 0 && confirmOriginalCaption !== entry.caption) {
                        setConfirmOriginalCaption(entry.caption);
                        return;
                      }
                      setConfirmOriginalCaption(null);
                      onCopyText(entry.caption);
                    }}
                    className="btn-ghost min-h-[44px] !rounded-xl !px-3 text-xs"
                  >
                    {confirmOriginalCaption === entry.caption ? t('inbox.confirmOriginalCaption') : t('inbox.copyOriginalCaption')}
                  </button>
                  {entry.hashtags.length > 0 && (
                    <button type="button" onClick={() => onCopyText(entry.hashtags.join(' '))} className="btn-ghost min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.copyHashtags')}</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {burstCompareGroup && (
        <div role="dialog" aria-modal="true" aria-label={t('inbox.burstCompareTitle')} className="mt-4 rounded-2xl border border-indigo-400/40 bg-indigo-500/[0.08] px-4 py-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-semibold text-indigo-950">{t('inbox.burstCompareTitle')}</p>
              <p className="mt-1 text-xs text-slate-700">{t('inbox.burstCompareBody')}</p>
            </div>
            <button type="button" autoFocus onClick={() => setBurstCompareGroupId(null)} className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm">{t('inbox.close')}</button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[burstCompareGroup.keeper, ...burstCompareGroup.review].slice(0, 4).map((media, index) => {
              const item = items.find((entry) => entry.id === media.id);
              const fileRef = item && item.kind === 'file' && !item.quarantined ? toFileItem(item) : null;
              return (
                <figure key={media.id} className="min-w-0 rounded-xl border border-indigo-900/10 bg-white/60 p-2 text-xs text-slate-800">
                  {fileRef && !burstPreviewErrors.has(media.id) ? (
                    <img
                      src={downloadUrl(fileRef)}
                      alt={`${media.title} ${index + 1}`}
                      loading="lazy"
                      decoding="async"
                      className="aspect-square w-full rounded-lg object-cover"
                      onError={() => setBurstPreviewErrors((prev) => new Set([...prev, media.id]))}
                    />
                  ) : (
                    <div className="flex aspect-square items-center justify-center rounded-lg bg-slate-200 text-center text-slate-600">{t('inbox.previewUnavailable')}</div>
                  )}
                  <figcaption className="mt-1 break-all">{media.title} · {formatBytes(media.size ?? 0)}</figcaption>
                </figure>
              );
            })}
          </div>
        </div>
      )}

      {(guestRecap.total > 0 || transferDiary.length > 0) && (
        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          {guestRecap.total > 0 && (
            <div className="rounded-2xl border border-teal-400/35 bg-teal-500/[0.08] px-4 py-3.5">
              <p className="font-semibold text-teal-950">{t('inbox.guestRecapTitle', { total: guestRecap.total, photos: guestRecap.photos, videos: guestRecap.videos })}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => downloadTextFile('airbridge-guest-recap.txt', buildGuestRecapManifest(guestRecap, formatBytes))} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadGuestRecap')}</button>
                <button type="button" onClick={() => onCopyText(buildGuestThankYouText(guestRecap))} className="btn-ghost min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.copyGuestThanks')}</button>
                {schoolItems.length > 0 && (
                  <button type="button" onClick={() => downloadTextFile('airbridge-vn-school-receipts.csv', buildSchoolReceiptCsv(schoolItems.map((item) => ({ ...item, sessionLabel: item.from.slice(item.from.indexOf('Lớp học · ')) }))))} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">
                    🎓 Biên nhận lớp học ({schoolItems.length}) CSV
                  </button>
                )}
              </div>
            </div>
          )}
          {transferDiary.length > 0 && (
            <div className="rounded-2xl border border-slate-400/35 bg-slate-500/[0.08] px-4 py-3.5">
              <p className="font-semibold text-slate-950">{t('inbox.diaryTitle', { rows: transferDiary.length })}</p>
              <button type="button" onClick={() => downloadTextFile('airbridge-transfer-diary.csv', buildTransferDiaryCsv(transferDiary))} className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadDiary')}</button>
            </div>
          )}
          {renamePlan.length > 0 && (
            <div className="rounded-2xl border border-orange-400/35 bg-orange-500/[0.08] px-4 py-3.5">
              <p className="font-semibold text-orange-950">{t('inbox.renamePlanTitle', { count: renamePlan.length, collisions: renamePlan.filter((row) => row.status === 'collision').length })}</p>
              <p className="mt-1 text-xs text-slate-700">{t('inbox.renamePlanBody')}</p>
              <button type="button" onClick={() => downloadTextFile('airbridge-rename-plan.txt', buildRenamePlanText(renamePlan))} className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadRenamePlan')}</button>
            </div>
          )}
        </div>
      )}

      {(linkVault.entries.length > 0 || noteChecklist.tasks.length > 0 || photoDiet.largest.length > 0) && (
        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          {linkVault.entries.length > 0 && (
            <div className="rounded-2xl border border-sky-400/35 bg-sky-500/[0.08] px-4 py-3.5">
              <p className="font-semibold text-sky-950">{t('inbox.linkVaultTitle', { count: linkVault.entries.length, domains: linkVault.domainCount, sensitive: linkVault.sensitiveCount })}</p>
              <ul className="mt-2 space-y-2">
                {linkVault.entries.slice(0, 4).map((entry) => (
                  <li key={entry.safeUrl} className="min-w-0 text-xs text-slate-700">
                    <span className="block truncate">{entry.domain}{entry.sensitive ? ' ⚠️' : ''} · {entry.safeUrl}</span>
                    <button type="button" onClick={() => onCopyText(entry.safeUrl)} className="btn-soft mt-1 min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.copySafeLink')}</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {noteChecklist.tasks.length > 0 && (
            <div className="rounded-2xl border border-lime-400/35 bg-lime-500/[0.08] px-4 py-3.5">
              <p className="font-semibold text-lime-950">{t('inbox.checklistTitle', { count: noteChecklist.tasks.length, done: noteChecklist.doneCount })}</p>
              <ul className="mt-2 list-inside list-disc text-xs text-slate-700">
                {noteChecklist.tasks.slice(0, 4).map((task) => <li key={task} className="truncate">{task}</li>)}
              </ul>
              <button type="button" onClick={() => downloadTextFile('airbridge-checklist.md', buildNoteChecklistMarkdown(noteChecklist))} className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadChecklist')}</button>
            </div>
          )}
          {photoDiet.largest.length > 0 && (
            <div className="rounded-2xl border border-pink-400/35 bg-pink-500/[0.08] px-4 py-3.5">
              <p className="font-semibold text-pink-950">{t('inbox.photoDietTitle', { size: formatBytes(photoDiet.totalBytes) })}</p>
              <ul className="mt-2 space-y-1 text-xs text-slate-700">
                {photoDiet.largest.map((item) => <li key={item.id} className="truncate">{item.title} · {formatBytes(item.size ?? 0)}</li>)}
              </ul>
              <div className="mt-2 flex flex-wrap gap-2">
                {canMultiSelect && (
                  <button type="button" onClick={() => { setSelectMode(true); setSelectedIds((prev) => new Set([...prev, ...photoDiet.largest.map((item) => item.id)])); }} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.selectLargest')}</button>
                )}
                <button type="button" onClick={downloadWeeklyRecapImage} className="btn-ghost min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.weeklyRecapImage')}</button>
              </div>
            </div>
          )}
        </div>
      )}

      {items.length > 0 && (
        <div className="mt-4 rounded-2xl border border-sky-400/35 bg-sky-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
            <div className="min-w-0">
              <p className="font-semibold text-sky-950">{t('inbox.printPackTitle')}</p>
              <p className="mt-1 text-sm text-slate-700">{t('inbox.weeklyGoal', { size: formatBytes(weeklyGoal.verifiedBytes), target: weeklyTargetGiB, percent: weeklyGoal.percent })}</p>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/70" role="progressbar" aria-valuenow={weeklyGoal.percent} aria-valuemin={0} aria-valuemax={100} aria-label={t('inbox.weeklyGoal', { size: formatBytes(weeklyGoal.verifiedBytes), target: weeklyTargetGiB, percent: weeklyGoal.percent })}>
                <div className="h-full bg-sky-600" style={{ width: `${weeklyGoal.percent}%` }} />
              </div>
              {guestSenders.length > 0 && <p className="mt-2 text-xs text-slate-600">{guestSenders.slice(0, 4).map((row) => `${row.label}: ${row.count}`).join(' · ')}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <select aria-label="Mục tiêu tuần GiB" value={weeklyTargetGiB} onChange={(event) => setWeeklyTargetGiB(Number(event.target.value) as 1 | 5 | 10)} className="field min-h-[44px] !py-2 text-sm">
                <option value={1}>1 GiB</option><option value={5}>5 GiB</option><option value={10}>10 GiB</option>
              </select>
              <button type="button" onClick={() => downloadTextFile('airbridge-print-pack.html', buildPrintPackHtml(items))} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadPrintPack')}</button>
              <button type="button" onClick={() => downloadTextFile('airbridge-guest-senders.txt', buildGuestSenderText(guestSenders))} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadGuestSenders')}</button>
            </div>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <div className="mt-4 rounded-2xl border border-slate-400/35 bg-slate-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
            <div className="min-w-0">
              <p className="font-semibold text-slate-950">{t('inbox.healthTitle')}</p>
              <p className="mt-1 text-sm text-slate-700">{t('inbox.healthBody', { verified: inboxHealth.verified, total: inboxHealth.total, percent: inboxHealth.verifiedPercent ?? 0, dupes: inboxHealth.duplicates, review: inboxHealth.needsReview, score: inboxHealth.score ?? 0 })}</p>
              <p className="mt-1 break-words text-xs text-slate-600">{inboxHealth.formula}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => downloadTextFile('airbridge-v150-release-notes-draft.txt', buildReleaseNotesDraft(inboxHealth))} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadReleaseDraft')}</button>
              <button type="button" onClick={() => downloadTextFile('airbridge-screenshot-checklist.txt', buildScreenshotChecklist())} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadScreenshotChecklist')}</button>
            </div>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <div className="mt-4 rounded-2xl border border-teal-400/35 bg-teal-500/[0.08] px-4 py-3.5">
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
            <div className="min-w-0">
              <p className="font-semibold text-teal-950">{t('inbox.memoryLaneTitle')}</p>
              <p className="mt-1 text-sm text-slate-700">{t('inbox.memoryLaneBody', { weekCount: memoryLane.lastWeekCount, weekSize: formatBytes(memoryLane.lastWeekBytes), monthCount: memoryLane.lastMonthCount, monthSize: formatBytes(memoryLane.lastMonthBytes) })}</p>
              {fileTypeDiet.length > 0 && <p className="mt-1 text-xs text-slate-600">{fileTypeDiet.slice(0, 5).map((row) => `${row.extension} ${formatBytes(row.bytes)}`).join(' · ')}</p>}
              {transferWindow.quietHours.length > 0 && <p className="mt-1 text-xs text-slate-600">{t('inbox.quietHours', { hours: transferWindow.quietHours.map((hour) => `${hour}:00`).join(', ') })}</p>}
            </div>
            <button type="button" onClick={() => downloadTextFile('airbridge-backup-buddy.txt', buildBackupBuddyChecklist(items, formatBytes))} className="btn-soft min-h-[44px] shrink-0 !rounded-xl !px-3 text-xs">{t('inbox.downloadBackupBuddy')}</button>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/[0.08] px-4 py-3.5">
            <p className="font-semibold text-emerald-950">{t('inbox.survivalTitle')}</p>
            <button type="button" onClick={() => downloadTextFile('airbridge-offline-survival-kit.txt', buildOfflineSurvivalKit({ items: items.length, verifiedBytes: storageForecast.verifiedBytes }, formatBytes))} className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadSurvival')}</button>
          </div>
          <div className="rounded-2xl border border-amber-400/35 bg-amber-500/[0.08] px-4 py-3.5">
            <p className="font-semibold text-amber-950">{t('inbox.consentTitle')}</p>
            <div className="mt-2 space-y-1">
              {CONSENT_CHECKS.slice(0, 3).map((check, index) => (
                <label key={check} className="flex min-h-[44px] items-center gap-2 text-xs text-slate-700">
                  <input type="checkbox" checked={Boolean(consentChecked[index])} onChange={() => setConsentChecked((prev) => { const next = [...prev]; next[index] = !next[index]; return next; })} className="h-5 w-5 accent-amber-600" />
                  {check}
                </label>
              ))}
            </div>
            <button type="button" onClick={() => downloadTextFile('airbridge-consent-checklist.txt', buildConsentChecklist(consentChecked))} className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadConsent')}</button>
          </div>
          <div className="rounded-2xl border border-indigo-400/35 bg-indigo-500/[0.08] px-4 py-3.5">
            <p className="font-semibold text-indigo-950">{t('inbox.deviceStoryTitle', { count: deviceStory.length })}</p>
            <ul className="mt-2 space-y-1 text-xs text-slate-700">
              {deviceStory.slice(0, 4).map((row) => <li key={row.label} className="truncate">{row.label}: {row.count} file · {formatBytes(row.verifiedBytes)} · {row.lastSeenDay}</li>)}
            </ul>
            <button type="button" onClick={() => downloadTextFile('airbridge-device-story.txt', buildDeviceStoryText(deviceStory, formatBytes))} className="btn-soft mt-2 min-h-[44px] !rounded-xl !px-3 text-xs">{t('inbox.downloadDeviceStory')}</button>
          </div>
        </div>
      )}

      </div>

      {items.length > 0 && (
        <>
          <div className="relative mt-4">
            <input
              ref={searchInputRef}
              type="search"
              aria-label="Tìm trong Hộp thư PC"
              className="field !py-2.5 !pr-12 text-sm"
              placeholder="🔍 Tìm file, chữ, link (không dấu)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setQuery('')}
                className="absolute right-1.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-sm text-slate-300 hover:bg-white/10 hover:text-white"
              >
                ✕
              </button>
            )}
          </div>

          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Lọc hộp thư theo loại">
            {PRIMARY_FILTERS.map((f) => {
              const active = filter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  aria-pressed={active}
                  className={`min-h-[44px] rounded-2xl border px-3.5 py-2 text-sm font-medium transition active:scale-95 ${
                    active
                      ? 'border-blue-500 bg-blue-600 text-on-accent shadow-sm'
                      : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/12'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}

            {warningCount > 0 && !showExtraFilters && (
              <button
                type="button"
                onClick={() => setFilter(filter === 'warnings' ? 'all' : 'warnings')}
                aria-pressed={filter === 'warnings'}
                className={`min-h-[44px] rounded-2xl border px-3.5 py-2 text-sm font-medium transition active:scale-95 ${
                  filter === 'warnings'
                    ? 'border-amber-400/70 bg-amber-500/30 text-amber-50'
                    : 'border-amber-400/40 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25'
                }`}
              >
                Cần chú ý ({warningCount})
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowExtraFilters((v) => !v)}
              aria-expanded={showExtraFilters}
              className="min-h-[44px] rounded-2xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-slate-300 transition hover:bg-white/10"
            >
              {showExtraFilters ? 'Thu gọn ▲' : 'Thêm ▾'}
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Preset lọc nhanh">
            {([
              ['verified', t('inbox.presetVerified')],
              ['large', t('inbox.presetLarge')],
              ['guest', t('inbox.presetGuest')],
              ['needs-review', t('inbox.presetReview')],
              ['pinned', t('inbox.presetPinned')],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={preset === id}
                onClick={() => setPreset((value) => {
                  const next = value === id ? 'none' : id;
                  try { localStorage.setItem('airbridge:inbox-preset', next); } catch { /* ignore */ }
                  return next;
                })}
                className={`min-h-[44px] rounded-2xl border px-3.5 py-2 text-sm font-medium ${preset === id ? 'border-blue-500 bg-blue-600 text-on-accent' : 'border-white/15 bg-white/[0.06] text-slate-200'}`}
              >
                {label}
              </button>
            ))}
            <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-300">
              {t('inbox.sortLabel')}
              <select
                aria-label={t('inbox.sortLabel')}
                value={sortMode}
                onChange={(event) => {
                  const next = parseInboxSortMode(event.target.value);
                  setSortMode(next);
                  try { localStorage.setItem('airbridge:inbox-sort', next); } catch { /* ignore */ }
                }}
                className="field min-h-[44px] !py-2 text-sm"
              >
                <option value="newest">{t('inbox.sortNewest')}</option>
                <option value="oldest">{t('inbox.sortOldest')}</option>
                <option value="largest">{t('inbox.sortLargest')}</option>
                <option value="name">{t('inbox.sortName')}</option>
              </select>
            </label>
            <button
              type="button"
              aria-pressed={compactCards}
              onClick={() => setCompactCards((value) => {
                const next = !value;
                try { localStorage.setItem('airbridge:inbox-density', next ? 'compact' : 'comfortable'); } catch { /* ignore */ }
                return next;
              })}
              className="min-h-[44px] rounded-2xl border border-white/15 bg-white/[0.06] px-3.5 py-2 text-sm text-slate-200"
            >
              {compactCards ? t('inbox.densityComfortable') : t('inbox.densityCompact')}
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const name = window.prompt(t('inbox.savedViews'));
                if (!name?.trim()) return;
                const result = upsertSavedView(savedViews, { v: 1, name: name.trim(), filter, preset, sortMode, query });
                if (result.refused) return;
                setSavedViews(result.views);
                try { localStorage.setItem('airbridge:inbox-views-v1', JSON.stringify(result.views)); } catch { /* ignore */ }
              }}
              className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs"
            >
              {t('inbox.saveView')}
            </button>
            {savedViews.map((view) => (
              <span key={view.name} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setFilter(view.filter as typeof filter);
                    setPreset(view.preset);
                    setSortMode(view.sortMode);
                    setQuery(view.query);
                  }}
                  className="min-h-[44px] rounded-2xl border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-slate-200"
                >
                  {view.name}
                </button>
                <button
                  type="button"
                  aria-label={`Xóa view ${view.name}`}
                  onClick={() => {
                    const next = savedViews.filter((entry) => entry.name !== view.name);
                    setSavedViews(next);
                    try { localStorage.setItem('airbridge:inbox-views-v1', JSON.stringify(next)); } catch { /* ignore */ }
                  }}
                  className="min-h-[44px] min-w-[44px] rounded-xl text-slate-300"
                >
                  ✕
                </button>
              </span>
            ))}
            <button type="button" onClick={() => downloadTextFile('airbridge-inbox-local-store.txt', buildLocalStoreExport(pinnedIds.length, savedViews))} className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs">Export local</button>
            <button
              type="button"
              onClick={() => {
                if (!window.confirm(t('inbox.clearLocalConfirm'))) return;
                try {
                  for (const key of Object.keys(localStorage)) {
                    if (key.startsWith('airbridge:inbox-')) localStorage.removeItem(key);
                  }
                } catch { /* ignore */ }
                setPinnedIds([]);
                setSavedViews([]);
                setPreset('none');
                setSortMode('newest');
                setCompactCards(false);
                setShowIntelligence(true);
                setDownloadNotice(t('inbox.clearLocalData'));
              }}
              className="btn-soft min-h-[44px] !rounded-xl !px-3 text-xs"
            >
              {t('inbox.clearLocalData')}
            </button>
          </div>

          {showExtraFilters && (
            <div className="mt-2 flex flex-wrap gap-2">
              {EXTRA_FILTERS.map((f) => {
                const active = filter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    aria-pressed={active}
                    className={`min-h-[44px] rounded-2xl border px-3.5 py-2 text-sm font-medium transition active:scale-95 ${
                      active
                        ? 'border-cyan-400/65 bg-cyan-500/25 text-white'
                        : 'border-white/12 bg-white/[0.05] text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Lọc theo ngày nhận + đuôi file (r8) */}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="flex min-w-[9.5rem] flex-1 flex-col gap-1 text-xs font-medium text-slate-300 sm:flex-none">
              Từ ngày
              <input
                type="date"
                aria-label="Lọc từ ngày"
                className="field min-h-[44px] !py-2 text-sm"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => setDateFrom(e.target.value)}
              />
            </label>
            <label className="flex min-w-[9.5rem] flex-1 flex-col gap-1 text-xs font-medium text-slate-300 sm:flex-none">
              Đến ngày
              <input
                type="date"
                aria-label="Lọc đến ngày"
                className="field min-h-[44px] !py-2 text-sm"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => setDateTo(e.target.value)}
              />
            </label>
            <label className="flex min-w-[9.5rem] flex-1 flex-col gap-1 text-xs font-medium text-slate-300 sm:flex-none">
              Đuôi file
              <select
                aria-label="Lọc theo đuôi file"
                className="field min-h-[44px] !py-2 text-sm"
                value={extFilter}
                onChange={(e) => setExtFilter(e.target.value)}
              >
                <option value="">Mọi đuôi file</option>
                {extensions.map((ext) => (
                  <option key={ext} value={ext}>
                    {ext}
                  </option>
                ))}
              </select>
            </label>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                  setDateFrom('');
                  setDateTo('');
                  setExtFilter('');
                }}
                className="btn-ghost min-h-[44px] !px-3 text-sm"
              >
                ✕ Xóa lọc
              </button>
            )}
            {canMultiSelect && !selectMode && (
              <button
                type="button"
                onClick={() => {
                  setSelectMode(true);
                  setDeleteNotice('');
                  setDeleteError('');
                }}
                className="btn-soft ml-auto min-h-[44px] !px-3.5 text-sm"
              >
                {t('inbox.selectBtn')}
              </button>
            )}
          </div>

          {deleteNotice && (
            <p role="status" className="mt-3 rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
              ✅ {deleteNotice}
            </p>
          )}
          {deleteError && (
            <p role="alert" className="mt-3 rounded-2xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
              ⚠️ {deleteError}
            </p>
          )}

          {/* Thanh chọn hàng loạt (r8 + Round B): tải ZIP hoặc xóa nhiều file trong hộp thư */}
          {canMultiSelect && selectMode && (
            <div className="mt-3 rounded-2xl border border-sky-400/35 bg-sky-500/[0.07] px-4 py-3.5">
              <p className="text-sm font-medium text-slate-100">
                Đã chọn {selection.count} file
                {selection.count > 0 ? ` · ${formatBytes(selection.totalBytes)}` : ''}
                <span className="font-normal text-slate-300">
                  {' '}— chỉ file trong Hộp thư mới chọn tải ZIP hoặc xóa được, chữ/link giữ nguyên.
                </span>
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={selectableFiltered.length === 0 || selectBusy}
                  onClick={() => {
                    setConfirmBulkDelete(false);
                    setSelectedIds(new Set(selectableFiltered.map((i) => i.id)));
                  }}
                  className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
                >
                  Chọn tất cả đang hiện ({selectableFiltered.length} file)
                </button>
                <button
                  type="button"
                  disabled={selection.count === 0 || selectBusy}
                  onClick={() => {
                    setConfirmBulkDelete(false);
                    setSelectedIds(new Set());
                  }}
                  className="btn-ghost min-h-[44px] !rounded-xl !px-3 text-sm"
                >
                  Bỏ chọn
                </button>
                {onBulkDownloadZip && (
                  <button
                    type="button"
                    disabled={selection.count === 0 || selectBusy}
                    onClick={() => void handleBulkDownloadZip()}
                    className="btn-primary min-h-[44px] !rounded-xl !px-4 text-sm"
                  >
                    {zipDownloading ? t('inbox.zipping') : t('inbox.downloadZip', { count: selection.count })}
                  </button>
                )}
                {onBulkDelete && (
                  <button
                    type="button"
                    disabled={selection.count === 0 || selectBusy}
                    onClick={() => setConfirmBulkDelete(true)}
                    className="btn-danger min-h-[44px] !rounded-xl !px-4 text-sm"
                  >
                    🗑️ Xóa đã chọn ({selection.count})
                  </button>
                )}
                <button
                  type="button"
                  disabled={selectBusy}
                  onClick={exitSelectMode}
                  className="btn-ghost min-h-[44px] !rounded-xl !px-3 text-sm"
                >
                  Thoát
                </button>
              </div>

              {confirmBulkDelete && selection.count > 0 && (
                <div
                  role="alertdialog"
                  aria-label="Xác nhận xóa file đã chọn"
                  className="mt-3 rounded-xl border border-rose-400/45 bg-black/30 px-3.5 py-3"
                >
                  <p className="text-sm font-semibold text-rose-100">
                    Xóa vĩnh viễn {selection.count} file ({formatBytes(selection.totalBytes)}) khỏi
                    máy tính? Không khôi phục được.
                  </p>
                  <ul className="mt-1.5 list-inside list-disc text-xs leading-relaxed text-slate-300">
                    {selection.names.slice(0, 5).map((name, idx) => (
                      <li key={`${name}-${idx}`} className="break-all">{name}</li>
                    ))}
                    {selection.names.length > 5 && (
                      <li>…và {selection.names.length - 5} file nữa</li>
                    )}
                  </ul>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={bulkDeleting}
                      onClick={() => void handleBulkDelete()}
                      className="btn-danger min-h-[44px] !rounded-xl !px-4 text-sm"
                    >
                      {bulkDeleting ? 'Đang xóa…' : `🗑️ Xóa vĩnh viễn ${selection.count} file`}
                    </button>
                    <button
                      type="button"
                      disabled={bulkDeleting}
                      onClick={() => setConfirmBulkDelete(false)}
                      className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
                    >
                      Hủy, giữ lại
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {error && (
        <div role="alert" className="mt-4 rounded-2xl border border-rose-400/40 bg-rose-500/10 px-4 py-3.5 text-sm text-rose-100">
          <p>{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="btn-soft mt-3 !px-4 text-sm"
          >
            ↻ Thử tải lại
          </button>
        </div>
      )}

      {loading && items.length === 0 && (
        <div className="mt-5 space-y-3" role="status" aria-busy="true" aria-label={t('inbox.loading')}>
          <div className="skeleton h-20" aria-hidden="true" />
          <div className="skeleton h-20" aria-hidden="true" />
          <p className="text-center text-sm font-medium text-slate-300">{t('inbox.loading')}</p>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="empty-state mt-5 border-white/20 bg-white/[0.04]">
          <span className="icon-chip mx-auto bg-blue-600/20 text-blue-200">
            <InboxIcon className="h-7 w-7" />
          </span>
          <p className="mt-3 text-lg font-bold text-slate-50">{t('inbox.emptyTitle')}</p>
          <ol className="mx-auto mt-4 max-w-md space-y-2.5 text-left text-base leading-relaxed text-slate-200">
            {[t('inbox.emptyStep1'), t('inbox.emptyStep2'), t('inbox.emptyStep3')].map((step, i) => (
              <li key={step} className="flex items-start gap-3">
                <span className="step-badge bg-blue-600 text-on-accent">{i + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          {mode === 'mobile' && onGoToSend && (
            <button
              type="button"
              onClick={onGoToSend}
              className="btn-primary mt-4 px-6"
            >
              Gửi file ngay
            </button>
          )}
        </div>
      )}

      {items.length > 0 && filteredItems.length === 0 && (
        <div className="mt-4 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-5 text-center text-sm text-slate-300">
          <p>{preset === 'pinned' && pinnedIds.length === 0 ? t('inbox.emptyPinned') : `Không thấy mục nào phù hợp${query ? ` với “${query}”` : ''}.`}</p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setPreset('none');
              setQuery('');
              setDateFrom('');
              setDateTo('');
              setExtFilter('');
            }}
            className="btn-soft mt-3 text-sm"
          >
            Hiện lại tất cả
          </button>
        </div>
      )}

      <ul className={`mt-4 ${compactCards ? 'space-y-1.5' : 'space-y-3'}`} data-density={compactCards ? 'compact' : 'comfortable'}>
        {visibleItems.map((item) => {
          const fileRef = item.kind === 'file' && !item.quarantined ? toFileItem(item) : null;
          const previewKind = fileRef ? getPreviewKind(fileRef.name) : 'none';
          const canPreview = Boolean(fileRef && onPreviewFile && previewKind !== 'none');
          const dlKey = fileRef ? (fileRef.relativePath ?? fileRef.name) : '';
          const dl = dlKey ? downloads[dlKey] ?? downloads[fileRef?.name ?? ''] : undefined;
          const isDownloading = dl?.state === 'downloading';
          const isBusy = busyId === item.id;
          const canOpenFileOnPc =
            Boolean(capabilities?.openFile) &&
            !item.dangerous &&
            !item.quarantined &&
            item.checksumStatus !== 'mismatch' &&
            (item.kind === 'file' || Boolean(item.savedFilePath));
          const canOpenFolderOnPc =
            Boolean(capabilities?.openFolder) &&
            !item.quarantined &&
            (item.kind === 'file' || Boolean(item.savedFilePath));
          const isSafeLink = item.kind === 'link' && item.linkSafety !== 'blocked' && Boolean(item.url);
          const askingDangerousFolder = confirmDangerousFolderId === item.id;
          // Thẻ link/SĐT/OTP trích từ chữ; mục link thuần đã có nút "Mở trên PC"
          // nên bỏ thẻ trùng đúng URL đó, mục bị chặn scheme không hiện thẻ nào.
          const smartEntities =
            (item.kind === 'text' || item.kind === 'link') &&
            item.text &&
            item.linkSafety !== 'blocked'
              ? extractSmartTextEntities(item.text).filter(
                  (e) => !(item.kind === 'link' && e.kind === 'link' && e.value === item.url),
                )
              : [];

          const dragOut = mode === 'desktop' && fileRef !== null && canDragOut(item);
          return (
            <li
              key={item.id}
              data-inbox-card={item.id}
              tabIndex={0}
              aria-label={item.title}
              draggable={dragOut}
              title={dragOut ? t('inbox.dragOutHint') : undefined}
              onDragStart={dragOut && fileRef ? (e) => {
                const bridge = getElectronDragBridge();
                if (bridge && item.savedFilePath) {
                  e.preventDefault();
                  bridge.startDrag(item.savedFilePath);
                  return;
                }
                const abs = new URL(downloadUrl(fileRef), window.location.href).toString();
                e.dataTransfer.effectAllowed = 'copy';
                e.dataTransfer.setData('DownloadURL', buildDownloadUrlDragData(item.mime ?? 'application/octet-stream', fileRef.name, abs));
                e.dataTransfer.setData('text/uri-list', abs);
              } : undefined}
              className={`file-card rounded-2xl border px-4 py-4 ${
                item.dangerous || item.linkSafety === 'blocked' || item.checksumStatus === 'mismatch'
                  ? 'border-amber-400/45 bg-amber-500/[0.07]'
                  : item.isDuplicate
                    ? 'border-amber-400/35 bg-amber-500/[0.05]'
                    : 'border-white/14 bg-white/[0.05]'
              }`}
            >
              <div className="flex items-start gap-3">
                {selectMode && canMultiSelect && (
                  isBulkDeletableInboxItem(item) ? (
                    <label className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        aria-label={`Chọn file ${item.title}`}
                        className="h-6 w-6 accent-sky-500"
                        checked={selectedIds.has(item.id)}
                        disabled={selectBusy}
                        onChange={() => toggleSelected(item.id)}
                      />
                    </label>
                  ) : (
                    <span
                      className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center text-xs text-slate-400"
                      title="Chỉ file trong Hộp thư mới chọn tải ZIP hoặc xóa hàng loạt được"
                      aria-hidden="true"
                    >
                      —
                    </span>
                  )
                )}
                <span className="icon-chip bg-blue-600/15 text-blue-200">
                  {(() => { const ItemIcon = itemIcon(item); return <ItemIcon className="h-6 w-6" />; })()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-2">
                    <p className="min-w-0 flex-1 break-words text-base font-semibold leading-snug text-slate-50">
                      {item.title}
                    </p>
                    <button
                      type="button"
                      aria-pressed={pinnedSet.has(item.id)}
                      aria-label={pinnedSet.has(item.id) ? t('inbox.unpinItem') : t('inbox.pinItem')}
                      onClick={() => setPinnedIds((prev) => {
                        const next = togglePinnedId(prev, item.id);
                        try { localStorage.setItem('airbridge:inbox-pinned-v1', JSON.stringify(next.ids)); } catch { /* ignore */ }
                        return next.ids;
                      })}
                      className="min-h-[44px] min-w-[44px] shrink-0 rounded-xl text-lg text-amber-500"
                    >
                      {pinnedSet.has(item.id) ? '★' : '☆'}
                    </button>
                  </div>
                  {item.kind === 'text' && item.text && item.text !== item.title && (
                    <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-200">
                      {item.text}
                    </p>
                  )}
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-300">
                    <span className="rounded-md border border-white/20 bg-white/10 px-1.5 py-0.5 text-xs font-bold tracking-wide text-slate-100">
                      {itemTypeLabel(item, t(item.kind === 'link' ? 'inbox.kindLink' : item.kind === 'text' ? 'inbox.kindText' : 'inbox.kindFile'))}
                    </span>
                    <span>{item.from}</span>
                    {item.size !== undefined && <span>· {formatBytes(item.size)}</span>}
                    <span>· {formatTime(item.at)}</span>
                  </p>
                  {item.relativePath && item.relativePath.includes('/') && (
                    <p className="mt-1 break-all text-xs text-cyan-200/90">
                      📂 {item.relativePath}
                    </p>
                  )}
                </div>
              </div>

              {/* Nhãn trạng thái tiếng Việt đời thường */}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {item.categoryLabel && (
                  <span className="rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-0.5 text-xs font-medium text-cyan-100">
                    {item.categoryLabel}
                  </span>
                )}
                {item.kind === 'link' && isSafeLink && (
                  <span className="rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-100">
                    Liên kết web
                  </span>
                )}
                {item.kind === 'text' && item.linkSafety !== 'blocked' && (
                  <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-100">
                    Ghi chú
                  </span>
                )}
                {item.heicStatus === 'converted' && (
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-100">
                    ✨ Đã đổi sang ảnh JPG
                  </span>
                )}
                {item.heicStatus === 'converted-removed-original' && (
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-100">
                    ✨ Đã đổi sang ảnh JPG
                  </span>
                )}
                {item.heicStatus === 'original-kept' && item.convertedTo && (
                  <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-100">
                    🖼️ Có thêm bản JPG
                  </span>
                )}
                {item.heicStatus === 'failed' && (
                  <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-100">
                    ⚠️ Không đổi sang JPG được (vẫn giữ ảnh gốc)
                  </span>
                )}
                {item.isDuplicate && item.duplicateOf && (
                  <span className="rounded-full border border-amber-400/45 bg-amber-500/20 px-2.5 py-0.5 text-xs font-medium text-amber-100">
                    Trùng nội dung với {item.duplicateOf} (giữ cả 2)
                  </span>
                )}
                {item.dangerous && (
                  <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-100">
                    ⚠️ File chương trình — cần cẩn thận trước khi mở
                  </span>
                )}
                {item.linkSafety === 'blocked' && (
                  <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-100">
                    🚫 Liên kết không an toàn — đã chặn mở
                  </span>
                )}
                {item.savedFilePath && (
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-100">
                    💾 Đã lưu: {item.savedFilePath}
                  </span>
                )}
                {item.autoOpened && (
                  <span className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-0.5 text-xs text-cyan-200">
                    ⚡ Đã mở trên PC
                  </span>
                )}
                {item.source === 'guest' && (
                  <span className="rounded-full border border-purple-400/35 bg-purple-500/15 px-2.5 py-0.5 text-xs font-medium text-purple-100">
                    🎟️ Khách gửi
                  </span>
                )}
                {item.source === 'remote' && (
                  <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-100">
                    🌍 Gửi từ xa
                  </span>
                )}
                {item.source === 'desktop' && (
                  <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-100">
                    💻 PC gửi sang{item.targetDeviceName ? ` ${item.targetDeviceName}` : ' iPhone'}
                  </span>
                )}
                {item.checksumStatus === 'verified' && (
                  <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-100">
                    ✅ Đã kiểm tra file nguyên vẹn
                  </span>
                )}
                {item.checksumStatus === 'verifying' && (
                  <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-100">
                    🔍 Đang kiểm tra file…
                  </span>
                )}
                {item.checksumStatus === 'mismatch' && (
                  <span className="rounded-full border border-amber-400/55 bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-100">
                    ⚠️ File bị lỗi khi gửi (đã giữ riêng, không xóa)
                  </span>
                )}
              </div>

              <SmartEntityCards entities={smartEntities} onCopyText={onCopyText} />

              {item.dangerous && (
                <p className="mt-2 text-xs leading-relaxed text-amber-100">
                  AirBridge chặn mở trực tiếp file chương trình để bảo vệ máy tính. Chỉ tự mở trong thư mục nếu bạn biết chắc nguồn gốc.
                </p>
              )}

              {item.checksumStatus === 'mismatch' && (item.expectedSha256 || item.sha256) && (
                <details className="mt-2 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-slate-300">
                  <summary className="cursor-pointer font-medium text-amber-200">
                    Chi tiết kỹ thuật (mã kiểm tra)
                  </summary>
                  <p className="mt-1.5 break-all font-mono text-xs text-slate-300">
                    Gốc: {item.expectedSha256 ?? '—'}
                    <br />
                    Nhận: {item.sha256 ?? '—'}
                  </p>
                </details>
              )}

              {/* Hành động chính/phụ: mọi nút >= 44px */}
              <div className="mt-3 flex flex-wrap gap-2">
                {(item.kind === 'text' || item.kind === 'link') && item.text && (
                  <button
                    type="button"
                    onClick={() => onCopyText(item.text!)}
                    className={isSafeLink ? 'btn-soft !rounded-xl !px-3.5 text-sm' : 'btn-primary !rounded-xl !px-4 text-sm'}
                  >
                    📋 Sao chép
                  </button>
                )}

                {isSafeLink && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runBusy(item.id, () => onOpenItem(item))}
                    className="btn-primary !rounded-xl !px-4 text-sm"
                  >
                    🌐 Mở trên PC
                  </button>
                )}

                {(item.kind === 'text' || item.kind === 'link') && !item.savedFilePath && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runBusy(item.id, () => onSaveText(item))}
                    className="btn-soft !rounded-xl !px-3.5 text-sm"
                  >
                    💾 Lưu thành file chữ
                  </button>
                )}

                {canPreview && fileRef && (
                  <button
                    type="button"
                    onClick={() => onPreviewFile?.(fileRef)}
                    className="btn-soft !rounded-xl !px-3.5 text-sm"
                  >
                    {previewKind === 'image'
                      ? t('preview.btnImage')
                      : previewKind === 'video'
                        ? t('preview.btnVideo')
                        : previewKind === 'audio'
                          ? t('preview.btnAudio')
                          : previewKind === 'pdf'
                            ? t('preview.btnPdf')
                            : t('preview.btnText')}
                  </button>
                )}

                {mode === 'mobile' && fileRef && onDownloadFile && (
                  isDownloading ? (
                    <button
                      type="button"
                      onClick={() => onCancelDownload?.(dlKey)}
                      className="btn-danger !rounded-xl !px-3.5 text-sm"
                    >
                      ✕ Hủy tải
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onDownloadFile(fileRef)}
                        className="btn-primary !rounded-xl !px-4 text-sm"
                      >
                        ⬇ Tải về máy
                      </button>
                      {fileRef.size > LARGE_BLOB_WARN_BYTES && (
                        <a
                          href={downloadUrl(fileRef)}
                          download={fileRef.name}
                          className="btn-soft !rounded-xl !px-3.5 text-sm"
                        >
                          Tải trực tiếp
                        </a>
                      )}
                    </>
                  )
                )}

                {canOpenFileOnPc && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runBusy(item.id, () => onOpenItem(item))}
                    className="btn-primary !rounded-xl !px-4 text-sm"
                  >
                    🖥️ Mở trên PC
                  </button>
                )}

                {canOpenFolderOnPc && !item.dangerous && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void runBusy(item.id, () => onOpenFolder(item))}
                    className="btn-soft !rounded-xl !px-3.5 text-sm"
                  >
                    📂 Mở thư mục
                  </button>
                )}

                {mode === 'desktop' && item.kind === 'file' && item.relativePath && !item.quarantined && (
                  <button
                    type="button"
                    aria-expanded={downloadLinkItemId === item.id}
                    onClick={() => setDownloadLinkItemId(downloadLinkItemId === item.id ? null : item.id)}
                    className="btn-soft min-h-[44px] !rounded-xl !px-3.5 text-sm"
                  >
                    {t('dlLink.button')}
                  </button>
                )}

                {canOpenFolderOnPc && item.dangerous && (
                  askingDangerousFolder ? (
                    <div className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/12 p-2.5">
                      <span className="text-xs font-medium text-amber-100">
                        File chương trình có thể gây hại nếu không rõ nguồn. Vẫn mở thư mục?
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmDangerousFolderId(null);
                            void runBusy(item.id, () => onOpenFolder(item));
                          }}
                          className="btn-warn !rounded-xl !px-3.5 text-sm"
                        >
                          Mở thư mục
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDangerousFolderId(null)}
                          className="btn-ghost !rounded-xl !px-3 text-sm"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDangerousFolderId(item.id)}
                      className="btn-warn !rounded-xl !px-3.5 text-sm"
                    >
                      ⚠️ Xem trong thư mục
                    </button>
                  )
                )}
              </div>

              {mode === 'desktop' && downloadLinkItemId === item.id && item.kind === 'file' && (
                <DownloadLinkPanel inboxId={item.id} onCopyText={onCopyText} />
              )}

              {fileRef && fileRef.size > LARGE_BLOB_WARN_BYTES && !isDownloading && mode === 'mobile' && (
                <p className="mt-2 text-xs text-amber-200">
                  File lớn (&gt;250 MB): nên bấm “Tải trực tiếp” trên iPhone để tải ổn định hơn.
                </p>
              )}

              {dl && (
                <div className="mt-3">
                  <div className="h-2 overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full transition-all duration-150 ${
                        dl.state === 'error'
                          ? 'bg-rose-400'
                          : dl.state === 'cancelled'
                            ? 'bg-amber-400/80'
                            : dl.state === 'done'
                              ? 'bg-emerald-400'
                              : 'bg-blue-500'
                      }`}
                      style={{ width: `${dl.state === 'error' ? 100 : dl.pct}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span>
                      {dl.state === 'downloading'
                        ? `${dl.pct}% · ${formatBytes(dl.loaded)} / ${formatBytes(dl.total)}`
                        : dl.state === 'done'
                          ? '✅ Đã tải xong về máy'
                          : dl.state === 'cancelled'
                            ? 'Đã hủy tải xuống'
                            : `⚠️ ${dl.error ?? 'Tải xuống thất bại — hãy thử lại'}`}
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
      {filteredItems.length > visibleItems.length && (
        <button type="button" onClick={() => setVisibleCount((n) => n + 60)} className="btn-soft mt-4 min-h-[44px] w-full text-sm">
          Hiện thêm 60 mục ({visibleItems.length}/{filteredItems.length})
        </button>
      )}

      {/* Các file có sẵn trong thư mục nhận (tạo ngoài luồng Hộp thư) để tải/xem trước trên mobile */}
      {mode === 'mobile' && unindexedFiles.length > 0 && (
        <div className="mt-5 border-t border-white/10 pt-4">
          <h3 className="text-sm font-semibold text-slate-200">
            🗂️ File khác trên PC ({unindexedFiles.length})
          </h3>
          <ul className="mt-2.5 space-y-2.5">
            {unindexedFiles.map((f) => {
              const dlKey = f.relativePath ?? f.name;
              const dl = downloads[dlKey] ?? downloads[f.name];
              const isDownloading = dl?.state === 'downloading';
              const previewKind = getPreviewKind(f.name);
              return (
                <li key={dlKey} className="rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-100">{f.name}</p>
                      <p className="text-xs text-slate-300">
                        {formatBytes(f.size)} · {formatTime(f.mtime)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {previewKind !== 'none' && onPreviewFile && (
                        <button
                          type="button"
                          onClick={() => onPreviewFile(f)}
                          className="btn-soft !rounded-xl !px-3 text-sm"
                        >
                          👁️ Xem
                        </button>
                      )}
                      {isDownloading ? (
                        <button
                          type="button"
                          onClick={() => onCancelDownload?.(dlKey)}
                          className="btn-danger !rounded-xl !px-3 text-sm"
                        >
                          Hủy
                        </button>
                      ) : (
                        onDownloadFile && (
                          <button
                            type="button"
                            onClick={() => onDownloadFile(f)}
                            className="btn-primary !rounded-xl !px-3.5 text-sm"
                          >
                            ⬇ Tải
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
