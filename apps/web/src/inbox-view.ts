// Sắp xếp + preset lọc Hộp thư (chỉ phía trình duyệt, không đổi thứ tự server).

export type InboxSortMode = 'newest' | 'oldest' | 'largest' | 'name';
export type InboxPreset = 'none' | 'verified' | 'large' | 'guest' | 'needs-review' | 'pinned';

export interface InboxViewItem {
  id: string;
  kind: string;
  title: string;
  at: string;
  size?: number;
  source?: string;
  checksumStatus?: string;
  dangerous?: boolean;
  quarantined?: boolean;
  duplicateOf?: string;
  linkSafety?: string;
}

export const LARGE_PRESET_BYTES = 100 * 1024 * 1024;
const nameCollator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

export function parseInboxSortMode(value: string | null): InboxSortMode {
  return value === 'oldest' || value === 'largest' || value === 'name' ? value : 'newest';
}

export function parseInboxPreset(value: string | null): InboxPreset {
  return value === 'verified' || value === 'large' || value === 'guest' || value === 'needs-review' || value === 'pinned'
    ? value
    : 'none';
}

export function matchesInboxPreset(
  item: InboxViewItem,
  preset: InboxPreset,
  pinnedIds?: ReadonlySet<string>,
): boolean {
  if (preset === 'pinned') return Boolean(pinnedIds?.has(item.id));
  switch (preset) {
    case 'verified':
      return item.checksumStatus === 'verified';
    case 'large':
      return (item.size ?? 0) >= LARGE_PRESET_BYTES;
    case 'guest':
      return item.source === 'guest' || item.source === 'event';
    case 'needs-review':
      return Boolean(
        item.dangerous ||
          item.quarantined ||
          item.duplicateOf ||
          item.checksumStatus === 'mismatch' ||
          item.linkSafety === 'blocked' ||
          (item.kind === 'file' && item.checksumStatus !== 'verified'),
      );
    default:
      return true;
  }
}

function timeValue(item: InboxViewItem): number {
  const time = Date.parse(item.at);
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

export function sortInboxItems<T extends InboxViewItem>(
  items: readonly T[],
  mode: InboxSortMode,
): T[] {
  return [...items].sort((a, b) => {
    let diff = 0;
    if (mode === 'oldest') diff = timeValue(a) - timeValue(b);
    else if (mode === 'largest') diff = (b.size ?? -1) - (a.size ?? -1);
    else if (mode === 'name') diff = nameCollator.compare(a.title, b.title);
    else diff = timeValue(b) - timeValue(a);
    return diff || a.id.localeCompare(b.id);
  });
}
