// Link Vault + Note Checklist + Photo Diet: chỉ đọc/chép/xuất khi bấm.
// Không tự mở link, không tự xoá, không khuyến nghị xoá.

import { redactSensitiveText, sanitizeShareLink } from './privacy-preflight.js';

export interface LinkVaultItem {
  id: string;
  kind: string;
  title: string;
  text?: string;
  url?: string;
}

export interface LinkVaultEntry {
  safeUrl: string;
  domain: string;
  count: number;
  sensitive: boolean;
}

export interface LinkVaultSummary {
  entries: LinkVaultEntry[];
  domainCount: number;
  sensitiveCount: number;
  duplicateCount: number;
}

export function summarizeLinkVault(items: readonly LinkVaultItem[]): LinkVaultSummary {
  const bySafe = new Map<string, LinkVaultEntry>();
  let duplicateCount = 0;
  for (const item of items) {
    const raw = item.url ?? (item.kind === 'link' ? item.title : '');
    if (!/^https?:\/\//i.test(raw)) continue;
    const safeUrl = sanitizeShareLink(raw);
    let domain = 'unknown';
    let sensitive = false;
    try {
      const parsed = new URL(raw);
      domain = parsed.hostname.toLowerCase();
      sensitive = Boolean(parsed.username || parsed.password || parsed.hash || parsed.search);
    } catch {
      continue;
    }
    const existing = bySafe.get(safeUrl);
    if (existing) {
      existing.count += 1;
      existing.sensitive = existing.sensitive || sensitive;
      duplicateCount += 1;
    } else {
      bySafe.set(safeUrl, { safeUrl, domain, count: 1, sensitive });
    }
  }
  const entries = [...bySafe.values()].sort(
    (a, b) => a.domain.localeCompare(b.domain) || a.safeUrl.localeCompare(b.safeUrl),
  );
  return {
    entries,
    domainCount: new Set(entries.map((entry) => entry.domain)).size,
    sensitiveCount: entries.filter((entry) => entry.sensitive).length,
    duplicateCount,
  };
}

export interface NoteChecklistSummary {
  tasks: string[];
  doneCount: number;
}

export function summarizeNoteChecklist(items: readonly LinkVaultItem[]): NoteChecklistSummary {
  const tasks: string[] = [];
  let doneCount = 0;
  for (const item of items) {
    if (item.kind !== 'text') continue;
    const text = item.text ?? item.title;
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      const done = /^[-*]\s*\[[xX]\]\s+(.+)$/.exec(trimmed);
      if (done) {
        doneCount += 1;
        continue;
      }
      const todo =
        /^[-*]\s*\[\s\]\s+(.+)$/.exec(trimmed) ??
        /^(?:TODO|việc cần làm|viec can lam)\s*[:-]\s*(.+)$/i.exec(trimmed);
      if (todo?.[1]) tasks.push(redactSensitiveText(todo[1].trim()));
    }
  }
  return { tasks: [...new Set(tasks)].slice(0, 100), doneCount };
}

export function buildNoteChecklistMarkdown(summary: NoteChecklistSummary): string {
  return [
    '# AirBridge — Checklist từ ghi chú',
    '',
    ...summary.tasks.map((task) => `- [ ] ${task}`),
    '',
    `Đã xong trong ghi chú: ${summary.doneCount}`,
    'Bản xuất đã ẩn email/SĐT/OTP/link nhạy cảm tìm thấy; kiểm tra lại trước khi chia sẻ.',
    '',
  ].join('\n');
}

export interface PhotoDietItem {
  id: string;
  kind: string;
  title: string;
  category?: string;
  size?: number;
  checksumStatus?: string;
}

export interface PhotoDietSummary {
  largest: PhotoDietItem[];
  totalBytes: number;
}

export function summarizePhotoDiet(
  items: readonly PhotoDietItem[],
  limit = 5,
): PhotoDietSummary {
  const largest = items
    .filter(
      (item) =>
        item.kind === 'file' &&
        item.checksumStatus === 'verified' &&
        typeof item.size === 'number' &&
        item.size > 0,
    )
    .sort((a, b) => (b.size ?? 0) - (a.size ?? 0) || a.title.localeCompare(b.title))
    .slice(0, limit);
  return {
    largest,
    totalBytes: largest.reduce((sum, item) => sum + (item.size ?? 0), 0),
  };
}
