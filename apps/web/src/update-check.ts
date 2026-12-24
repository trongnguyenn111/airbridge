// Kiểm tra bản mới (Round H2 + v1.5): mặc định chỉ khi người dùng bấm mới gọi
// GitHub Releases API. v1.5 thêm tuỳ chọn tự kiểm tra khi mở app (opt-in, tối đa
// 1 lần/ngày) và chọn asset Setup kèm digest SHA-256 từ API để tải về kiểm chứng.
// AirBridge KHÔNG tự chạy installer: app chưa ký số, người dùng tự mở file đã tải
// sau khi app báo digest khớp. Digest cùng nguồn GitHub chỉ chống lỗi truyền tải,
// không xác thực nhà phát hành — UI phải nói rõ điều này.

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

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
  /** SHA-256 hex từ trường digest của GitHub Releases API ("sha256:..."). */
  sha256: string;
}

export interface UpdateCheckResultV15 extends UpdateCheckResult {
  /** Asset Setup .exe của bản mới (chỉ khi URL + digest hợp lệ), null nếu không có. */
  setupAsset: ReleaseAsset | null;
}

const RELEASE_DOWNLOAD_PATH_RE =
  /^\/trongnguyenn111\/airbridge\/releases\/download\/v\d+\.\d+\.\d+\/[A-Za-z0-9._-]+\.exe$/;

/**
 * URL tải asset chỉ hợp lệ khi đúng https://github.com/trongnguyenn111/airbridge/
 * releases/download/vX.Y.Z/<file>.exe — parse URL thật, không so tiền tố chuỗi,
 * không userinfo/query/fragment/đường dẫn lạ.
 */
export function isTrustedReleaseAssetUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'https:' &&
      u.hostname === 'github.com' &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      RELEASE_DOWNLOAD_PATH_RE.test(u.pathname)
    );
  } catch {
    return false;
  }
}

/** Chọn asset Setup từ payload Releases API; thiếu digest/URL tin cậy thì trả null. */
export function pickSetupAsset(payload: { assets?: unknown }): ReleaseAsset | null {
  if (!Array.isArray(payload.assets)) return null;
  for (const raw of payload.assets) {
    if (typeof raw !== 'object' || raw === null) continue;
    const a = raw as Record<string, unknown>;
    const name = typeof a.name === 'string' ? a.name : '';
    if (!/^AirBridge\.Setup\.\d+\.\d+\.\d+\.exe$/.test(name)) continue;
    const url = typeof a.browser_download_url === 'string' ? a.browser_download_url : '';
    if (!isTrustedReleaseAssetUrl(url)) continue;
    const digest = typeof a.digest === 'string' ? a.digest.trim().toLowerCase() : '';
    const m = /^sha256:([0-9a-f]{64})$/.exec(digest);
    if (!m) continue;
    const size = typeof a.size === 'number' && Number.isFinite(a.size) && a.size > 0 ? a.size : 0;
    return { name, url, size, sha256: m[1]! };
  }
  return null;
}

export function evaluateReleaseV15(
  current: string,
  payload: { tag_name?: unknown; html_url?: unknown; assets?: unknown },
): UpdateCheckResultV15 | null {
  const base = evaluateRelease(current, payload);
  if (!base) return null;
  return { ...base, setupAsset: base.hasUpdate ? pickSetupAsset(payload) : null };
}

// ---- Tự kiểm tra khi mở app (opt-in, mặc định TẮT) ----
export const UPDATE_AUTO_CHECK_KEY = 'airbridge_update_auto_check';
export const UPDATE_LAST_CHECK_KEY = 'airbridge_update_last_check';
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function isAutoUpdateCheckEnabled(storage: UpdateStorageLike | null): boolean {
  try {
    return storage?.getItem(UPDATE_AUTO_CHECK_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAutoUpdateCheckEnabled(
  storage: UpdateStorageLike | null,
  enabled: boolean,
): void {
  try {
    storage?.setItem(UPDATE_AUTO_CHECK_KEY, enabled ? '1' : '0');
  } catch {
    /* trình duyệt chặn storage */
  }
}

/** Chỉ tự kiểm tra khi đã opt-in và lần kiểm tra cuối cách đây >= 24 giờ. */
export function shouldAutoCheckForUpdate(
  storage: UpdateStorageLike | null,
  nowMs: number,
): boolean {
  if (!isAutoUpdateCheckEnabled(storage)) return false;
  try {
    const last = Number(storage?.getItem(UPDATE_LAST_CHECK_KEY) ?? 0);
    if (!Number.isFinite(last) || last <= 0) return true;
    return nowMs - last >= UPDATE_CHECK_INTERVAL_MS;
  } catch {
    return false;
  }
}

export function markUpdateChecked(storage: UpdateStorageLike | null, nowMs: number): void {
  try {
    storage?.setItem(UPDATE_LAST_CHECK_KEY, String(Math.floor(nowMs)));
  } catch {
    /* trình duyệt chặn storage */
  }
}
