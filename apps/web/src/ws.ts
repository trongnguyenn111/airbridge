// Quản lý WebSocket tự kết nối lại với exponential backoff + jitter và trạng thái kết nối rõ ràng.
import { computeBackoffMs, type BackoffOptions } from './backoff';

export { computeBackoffMs, type BackoffOptions };

export type WsConnState = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'unauthorized';

export interface WsConnStatus {
  state: WsConnState;
  attempt: number;
  /** Mốc thời gian (ms) dự kiến thử kết nối lại, null nếu không đang đếm ngược. */
  nextRetryAt: number | null;
}

export interface ReconnectingWsOptions {
  getUrl: () => string;
  onMessage: (rawData: string) => void;
  onStatus: (status: WsConnStatus) => void;
  onOpen?: () => void;
  onUnauthorized?: () => void;
  backoff?: BackoffOptions;
}

export interface ReconnectingWsHandle {
  reconnectNow: () => void;
  close: () => void;
}

export function createReconnectingWs(options: ReconnectingWsOptions): ReconnectingWsHandle {
  let currentWs: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let attempt = 0;
  let lastState: WsConnState = 'connecting';

  const emit = (state: WsConnState, nextRetryAt: number | null) => {
    lastState = state;
    options.onStatus({ state, attempt, nextRetryAt });
  };

  const clearRetry = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const connect = () => {
    if (disposed) return;
    clearRetry();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      emit('offline', null);
      return;
    }
    emit(attempt === 0 ? 'connecting' : 'reconnecting', null);

    let ws: WebSocket;
    try {
      ws = new WebSocket(options.getUrl());
    } catch {
      scheduleRetry();
      return;
    }
    currentWs = ws;

    ws.onopen = () => {
      if (disposed || currentWs !== ws) return;
      attempt = 0;
      clearRetry();
      emit('connected', null);
      options.onOpen?.();
    };

    ws.onmessage = (ev) => {
      if (disposed || currentWs !== ws) return;
      options.onMessage(String(ev.data));
    };

    ws.onerror = () => {
      if (disposed || currentWs !== ws) return;
      // onclose sẽ xử lý backoff; gọi close để chắc chắn không treo socket nửa mở.
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    };

    ws.onclose = (ev) => {
      if (disposed || currentWs !== ws) return;
      currentWs = null;
      if (ev.code === 4401) {
        disposed = true;
        clearRetry();
        emit('unauthorized', null);
        options.onUnauthorized?.();
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        emit('offline', null);
        return;
      }
      scheduleRetry();
    };
  };

  const scheduleRetry = () => {
    if (disposed) return;
    attempt += 1;
    const delay = computeBackoffMs(attempt, options.backoff);
    emit('reconnecting', Date.now() + delay);
    clearRetry();
    retryTimer = setTimeout(connect, delay);
  };

  const reconnectNow = () => {
    if (disposed) return;
    attempt = 0;
    clearRetry();
    if (currentWs) {
      const prev = currentWs;
      currentWs = null;
      try {
        prev.close();
      } catch {
        /* đã đóng */
      }
    }
    connect();
  };

  const onOnline = () => {
    if (disposed) return;
    if (lastState !== 'connected') reconnectNow();
  };

  const onOffline = () => {
    if (disposed) return;
    clearRetry();
    emit('offline', null);
  };

  const onVisibility = () => {
    if (disposed) return;
    if (document.visibilityState === 'visible' && lastState === 'reconnecting') {
      reconnectNow();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  connect();

  return {
    reconnectNow,
    close: () => {
      disposed = true;
      clearRetry();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      if (currentWs) {
        const prev = currentWs;
        currentWs = null;
        try {
          prev.close();
        } catch {
          /* đã đóng */
        }
      }
    },
  };
}
