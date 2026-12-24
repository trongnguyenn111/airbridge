// Pinned items + Saved views — chỉ localStorage trình duyệt, schema v1.

import { redactSensitiveText } from './privacy-preflight.js';
import type { InboxPreset, InboxSortMode } from './inbox-view.js';

export const MAX_PINNED = 200;
export const MAX_SAVED_VIEWS = 12;

export function parsePinnedIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((value): value is string => typeof value === 'string' && value.length > 0))].slice(0, MAX_PINNED);
  } catch {
    return [];
  }
}

export function togglePinnedId(ids: readonly string[], id: string): { ids: string[]; refused: boolean } {
  if (ids.includes(id)) return { ids: ids.filter((entry) => entry !== id), refused: false };
  if (ids.length >= MAX_PINNED) return { ids: [...ids], refused: true };
  return { ids: [...ids, id], refused: false };
}

export interface SavedView {
  v: 1;
  name: string;
  filter: string;
  preset: InboxPreset;
  sortMode: InboxSortMode;
  query: string;
}

export function parseSavedViews(raw: string | null): SavedView[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is SavedView => {
        if (!entry || typeof entry !== 'object') return false;
        const view = entry as Partial<SavedView>;
        return view.v === 1 && typeof view.name === 'string' && view.name.trim().length > 0;
      })
      .slice(0, MAX_SAVED_VIEWS)
      .map((view) => ({
        v: 1,
        name: view.name.slice(0, 60),
        filter: typeof view.filter === 'string' ? view.filter : 'all',
        preset: view.preset ?? 'none',
        sortMode: view.sortMode ?? 'newest',
        query: typeof view.query === 'string' ? view.query.slice(0, 200) : '',
      }));
  } catch {
    return [];
  }
}

export function upsertSavedView(views: readonly SavedView[], view: SavedView): { views: SavedView[]; refused: boolean } {
  const existing = views.findIndex((entry) => entry.name.toLowerCase() === view.name.toLowerCase());
  if (existing >= 0) {
    const next = [...views];
    next[existing] = view;
    return { views: next, refused: false };
  }
  if (views.length >= MAX_SAVED_VIEWS) return { views: [...views], refused: true };
  return { views: [...views, view], refused: false };
}

export function buildLocalStoreExport(pinnedCount: number, views: readonly SavedView[]): string {
  return [
    'AirBridge — Dữ liệu local Hộp thư (bản ẩn)',
    'Chỉ lưu trong trình duyệt này, không đồng bộ server. Export không chứa id ghim hay chữ tìm kiếm gốc.',
    '',
    `Mục đã ghim: ${pinnedCount}`,
    `Saved views: ${views.length}`,
    ...views.map((view) => `- ${redactSensitiveText(view.name)} · lọc ${view.filter} · preset ${view.preset} · sắp xếp ${view.sortMode}`),
    '',
  ].join('\n');
}
