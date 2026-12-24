// Kiểm tra bản mới (Round H2): chỉ khi người dùng bấm mới gọi GitHub Releases
// API, so phiên bản, và chỉ mở trang release — không tự tải/cài đặt gì.

export const RELEASES_API_URL =
  'https://api.github.com/repos/trongnguyenn111/airbridge/releases/latest';
export const RELEASES_PAGE_URL = 'https://github.com/trongnguyenn111/airbridge/releases';

/** "v1.4.0" / "1.4" -> [1,4,0]; null khi không đọc được. */
export function parseVersion(raw: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(raw.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

/** >0 khi a mới hơn b, <0 khi cũ hơn, 0 khi bằng/không đọc được. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  }
  return 0;
}

export interface UpdateCheckResult {
  current: string;
  latest: string;
  hasUpdate: boolean;
  releaseUrl: string;
}

export function evaluateRelease(
  current: string,
  payload: { tag_name?: unknown; html_url?: unknown },
): UpdateCheckResult | null {
  if (typeof payload.tag_name !== 'string' || !parseVersion(payload.tag_name)) return null;
  const latest = payload.tag_name.replace(/^v/, '');
  const releaseUrl =
    typeof payload.html_url === 'string' &&
    payload.html_url.startsWith('https://github.com/trongnguyenn111/airbridge/releases')
      ? payload.html_url
      : RELEASES_PAGE_URL;
  return {
    current,
    latest,
    hasUpdate: compareVersions(latest, current) > 0,
    releaseUrl,
  };
}
