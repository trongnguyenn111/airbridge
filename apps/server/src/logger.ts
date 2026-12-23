// Ghi log lỗi có cấu trúc tối thiểu cho AirBridge server.
// Nguyên tắc bảo mật: KHÔNG BAO GIỜ log token, PIN, header Authorization, hay nội dung clipboard.
import type { FastifyBaseLogger } from "fastify";

export interface LogStream {
  write(msg: string): void;
}

export interface StructuredErrorLog {
  /** Mã sự kiện lỗi có cấu trúc, ví dụ: upload.aborted, http.error, security.origin_blocked. */
  event: string;
  code?: string | undefined;
  statusCode?: number | undefined;
  method?: string | undefined;
  /** Đường dẫn đã bỏ query string (không thể lộ ?token= / ?pair=). */
  path?: string | undefined;
  reqId?: string | undefined;
  /** Mô tả lỗi ngắn, đã lọc sạch chuỗi nhạy cảm. */
  reason?: string | undefined;
}

const QUERY_SECRET_RE = /([?&](?:token|pair|pin|guest|s|secret|auth)=)[^&\s#]+/gi;
const FRAGMENT_SECRET_RE = /(#[^\s]*\b(?:s|secret)=)[^&\s]+/gi;
const BEARER_RE = /\b(Bearer|Guest)\s+\S+/gi;
const JSON_SECRET_RE =
  /("(?:token|guestToken|registerToken|remoteRelayToken|pin|pairUrl|guestUrl|remoteUrl|secret|qrSecret|auth|authorization)"\s*:\s*")[^"]+(")/gi;
const HEX_TOKEN_RE = /\b[0-9a-f]{64}\b/gi;
const MAX_REASON_LEN = 300;

/** Ẩn token/pair/pin/secret trong URL trước khi ghi log. */
export function sanitizeUrlForLog(rawUrl: string): string {
  return rawUrl.replace(QUERY_SECRET_RE, "$1[redacted]").replace(FRAGMENT_SECRET_RE, "$1[redacted]");
}

/** Chỉ lấy pathname (bỏ toàn bộ query string). */
export function pathnameOnly(rawUrl: string): string {
  return rawUrl.split("?")[0] ?? "";
}

/** Lọc token Bearer, hex 64 ký tự và tham số nhạy cảm khỏi thông điệp lỗi. */
export function redactSensitiveText(text: string): string {
  const cleaned = text
    .replace(BEARER_RE, "$1 [redacted]")
    .replace(QUERY_SECRET_RE, "$1[redacted]")
    .replace(FRAGMENT_SECRET_RE, "$1[redacted]")
    .replace(JSON_SECRET_RE, "$1[redacted]$2")
    .replace(HEX_TOKEN_RE, "[redacted-token]");
  return cleaned.length > MAX_REASON_LEN ? `${cleaned.slice(0, MAX_REASON_LEN)}…` : cleaned;
}

/** Cấu hình logger Fastify/Pino an toàn (tự redact header và trường nhạy cảm). */
export function buildLoggerOptions(
  enabled: boolean,
  stream?: LogStream,
): false | Record<string, unknown> {
  if (!enabled && !stream) return false;
  return {
    redact: [
      "req.headers.authorization",
      "req.headers.cookie",
      'req.headers["x-guest-token"]',
      "*.token",
      "*.guestToken",
      "*.registerToken",
      "*.remoteRelayToken",
      "*.pin",
      "*.pairUrl",
      "*.guestUrl",
      "*.remoteUrl",
      "*.secret",
      "*.qrSecret",
      "*.auth",
      "*.authorization",
      "token",
      "guestToken",
      "registerToken",
      "remoteRelayToken",
      "pin",
      "pairUrl",
      "guestUrl",
      "remoteUrl",
      "secret",
      "qrSecret",
      "auth",
      "authorization",
    ],
    serializers: {
      req(req: { method: string; url: string }) {
        return {
          method: req.method,
          url: sanitizeUrlForLog(req.url),
        };
      },
      err(err: Error & { code?: string; statusCode?: number }) {
        return {
          type: err.name || "Error",
          message: redactSensitiveText(err.message || ""),
          stack: redactSensitiveText(err.stack || ""),
          ...(err.code ? { code: err.code } : {}),
          ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
        };
      },
    },
    ...(stream ? { stream } : {}),
  };
}

/** Ghi một bản ghi lỗi có cấu trúc tối thiểu ra logger của Fastify. */
export function logStructuredError(
  log: FastifyBaseLogger,
  entry: StructuredErrorLog,
  level: "warn" | "error" = "error",
): void {
  const record: Record<string, unknown> = {
    errEvent: entry.event,
    ...(entry.code ? { code: entry.code } : {}),
    ...(entry.statusCode !== undefined ? { statusCode: entry.statusCode } : {}),
    ...(entry.method ? { method: entry.method } : {}),
    ...(entry.path ? { path: pathnameOnly(entry.path) } : {}),
    ...(entry.reqId ? { reqId: entry.reqId } : {}),
    ...(entry.reason ? { reason: redactSensitiveText(entry.reason) } : {}),
  };
  log[level](record, entry.event);
}
