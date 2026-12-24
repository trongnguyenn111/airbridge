// Tự chọn đường nhanh nhất (đột phá v1.4.0): đo LAN thật (Mbps) + relay thật (RTT health).
// Không suy ra thông lượng relay từ RTT — chỉ hiện số đo thật, khuyến nghị minh bạch.
export type RouteKind = 'lan' | 'remote';
export interface RouteMeasurement {
  lanMbps: number | null; // null = đo LAN thất bại
  relayRttMs: number | null; // null = relay không phản hồi
}
export interface RouteAdvice {
  route: RouteKind;
  reason: 'lan-fast' | 'lan-unreachable' | 'lan-slow-relay-ok' | 'both-weak-lan' | 'relay-down';
}
export const LAN_GOOD_MBPS = 5;
export const RELAY_GOOD_RTT_MS = 300;

export function chooseRoute(m: RouteMeasurement): RouteAdvice {
  const lanOk = m.lanMbps !== null && m.lanMbps > 0;
  const relayOk = m.relayRttMs !== null && m.relayRttMs >= 0;
  if (lanOk && m.lanMbps! >= LAN_GOOD_MBPS) return { route: 'lan', reason: 'lan-fast' };
  if (!lanOk && relayOk) return { route: 'remote', reason: 'lan-unreachable' };
  if (lanOk && relayOk && m.relayRttMs! <= RELAY_GOOD_RTT_MS)
    return { route: 'remote', reason: 'lan-slow-relay-ok' };
  if (lanOk && !relayOk) return { route: 'lan', reason: 'relay-down' };
  return { route: 'lan', reason: 'both-weak-lan' };
}

/** wss://host/ws -> https://host/health ; ws:// -> http://. null nếu URL hỏng. */
export function relayHealthUrl(relayWsUrl: string): string | null {
  try {
    const u = new URL(relayWsUrl);
    if (u.protocol === 'wss:') u.protocol = 'https:';
    else if (u.protocol === 'ws:') u.protocol = 'http:';
    else return null;
    u.pathname = '/health';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Đo RTT relay thật: 3 lần GET /health, lấy trung vị. null khi không lần nào thành công. */
export async function measureRelayRttMs(
  relayWsUrl: string,
  opts: { fetchImpl?: typeof fetch; now?: () => number; samples?: number; signal?: AbortSignal } = {},
): Promise<number | null> {
  const url = relayHealthUrl(relayWsUrl);
  if (!url) return null;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => performance.now());
  const samples = Math.max(1, Math.min(5, opts.samples ?? 3));
  const rtts: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    try {
      const start = now();
      const res = await fetchImpl(url, { cache: 'no-store', ...(opts.signal ? { signal: opts.signal } : {}) } as RequestInit);
      if (res.ok) rtts.push(Math.max(0, now() - start));
    } catch {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }
  return median(rtts);
}
