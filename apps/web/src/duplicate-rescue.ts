// Duplicate Rescue: chọn sẵn bản sao trùng SHA để người dùng rà soát/xoá qua
// xác nhận hàng loạt sẵn có. Chỉ nhóm verified, giữ bản verified cũ nhất,
// hoà thời gian thì bỏ qua nhóm mơ hồ. Không tự xoá.

export interface DuplicateItem {
  id: string;
  kind: string;
  title: string;
  at: string;
  size?: number;
  sha256?: string;
  checksumStatus?: string;
}

export interface DuplicateRescueSummary {
  groupCount: number;
  skippedAmbiguousGroups: number;
  copyIds: string[];
  copyCount: number;
  copyBytes: number;
  originalIds: string[];
}

export function summarizeDuplicateRescue(
  items: readonly DuplicateItem[],
): DuplicateRescueSummary {
  const groups = new Map<string, DuplicateItem[]>();
  for (const item of items) {
    if (item.kind !== 'file' || !item.sha256 || item.checksumStatus !== 'verified') continue;
    const group = groups.get(item.sha256) ?? [];
    group.push(item);
    groups.set(item.sha256, group);
  }

  const copyIds: string[] = [];
  const originalIds: string[] = [];
  let groupCount = 0;
  let skippedAmbiguousGroups = 0;
  let copyBytes = 0;

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const timed = group
      .map((item) => ({ item, time: Date.parse(item.at) }))
      .filter((entry) => Number.isFinite(entry.time))
      .sort((a, b) => a.time - b.time);
    if (timed.length < 2 || timed[0]!.time === timed[1]!.time) {
      skippedAmbiguousGroups += 1;
      continue;
    }
    groupCount += 1;
    originalIds.push(timed[0]!.item.id);
    for (const entry of timed.slice(1)) {
      copyIds.push(entry.item.id);
      copyBytes += entry.item.size ?? 0;
    }
  }

  return {
    groupCount,
    skippedAmbiguousGroups,
    copyIds,
    copyCount: copyIds.length,
    copyBytes,
    originalIds,
  };
}
