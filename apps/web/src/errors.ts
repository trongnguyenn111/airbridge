// Chuẩn hóa lỗi mạng & HTTP sang tiếng Việt dễ hiểu (thuần TS, không phụ thuộc DOM để test trực tiếp).

export type ApiErrorKind =
  | 'network'
  | 'timeout'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'expired'
  | 'payload_too_large'
  | 'rate_limit'
  | 'unsupported'
  | 'server'
  | 'http';

export class ApiError extends Error {
  readonly status: number;
  readonly kind: ApiErrorKind;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: { status?: number; kind?: ApiErrorKind; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.kind = options.kind ?? classifyStatus(this.status);
    this.retryable =
      options.retryable ??
      (this.kind === 'network' ||
        this.kind === 'timeout' ||
        this.status === 408 ||
        this.status === 502 ||
        this.status === 503 ||
        this.status === 504);
  }
}

export function classifyStatus(status: number): ApiErrorKind {
  if (status === 0) return 'network';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 408) return 'timeout';
  if (status === 410) return 'expired';
  if (status === 413) return 'payload_too_large';
  if (status === 429) return 'rate_limit';
  if (status === 501) return 'unsupported';
  if (status >= 500) return 'server';
  return 'http';
}

export function httpStatusMessage(status: number, serverMessage?: string | null): string {
  const cleaned = typeof serverMessage === 'string' ? serverMessage.trim() : '';
  if (cleaned) return cleaned;
  switch (status) {
    case 400:
      return 'Yêu cầu không hợp lệ, vui lòng kiểm tra lại dữ liệu.';
    case 401:
      return 'Phiên ghép đôi đã hết hạn hoặc bị thu hồi trên PC. Hãy ghép đôi lại bằng mã PIN mới.';
    case 403:
      return 'Thao tác này không được phép (kiểm tra cài đặt hoặc mở từ máy tính chủ).';
    case 404:
      return 'Không tìm thấy file hoặc tài nguyên trên máy tính.';
    case 408:
      return 'Quá thời gian chờ máy tính phản hồi. Hãy thử lại.';
    case 410:
      return 'Mã PIN đã hết hạn — hãy tạo mã PIN mới trên máy tính.';
    case 413:
      return 'File vượt quá giới hạn dung lượng cho phép.';
    case 416:
      return 'Đoạn dữ liệu yêu cầu không hợp lệ (file trên PC có thể đã thay đổi).';
    case 429:
      return 'Thử quá nhiều lần — vui lòng tạo mã PIN mới trên máy tính.';
    case 501:
      return 'Tính năng này chưa được hỗ trợ trên hệ điều hành của máy chủ.';
    case 502:
    case 503:
    case 504:
      return 'Máy chủ AirBridge tạm bận hoặc đang khởi động lại. Hãy thử lại sau vài giây.';
    default:
      return status >= 500
        ? `Máy chủ AirBridge gặp lỗi tạm thời (${status}).`
        : `Máy chủ trả lỗi (${status}).`;
  }
}

const RAW_NETWORK_PATTERNS = [
  /failed to fetch/i,
  /load failed/i,
  /networkerror/i,
  /network request failed/i,
  /fetch failed/i,
  /econnrefused/i,
  /econnreset/i,
  /err_connection/i,
  /the internet connection appears to be offline/i,
];

export function isRawNetworkMessage(message: string): boolean {
  return RAW_NETWORK_PATTERNS.some((re) => re.test(message));
}

export function createNetworkError(
  context: 'general' | 'upload' | 'download' = 'general',
  isOffline = false,
): ApiError {
  if (isOffline) {
    return new ApiError(
      'Thiết bị đang ngoại tuyến — hãy kiểm tra kết nối Wi-Fi rồi thử lại.',
      { status: 0, kind: 'network', retryable: true },
    );
  }
  if (context === 'upload') {
    return new ApiError(
      'Mất kết nối tới máy tính khi đang gửi file — server sẽ tự dọn file dở. Kiểm tra Wi-Fi rồi bấm Gửi lại.',
      { status: 0, kind: 'network', retryable: true },
    );
  }
  if (context === 'download') {
    return new ApiError(
      'Mất kết nối tới máy tính khi đang tải file. Kiểm tra PC và điện thoại có cùng Wi-Fi rồi thử lại.',
      { status: 0, kind: 'network', retryable: true },
    );
  }
  return new ApiError(
    'Không kết nối được tới máy tính. Kiểm tra PC và thiết bị có cùng Wi-Fi và AirBridge đang chạy.',
    { status: 0, kind: 'network', retryable: true },
  );
}

export function isUnauthorizedError(err: unknown): boolean {
  return err instanceof ApiError && err.kind === 'unauthorized';
}

export function isNetworkError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.kind === 'network' || err.kind === 'timeout';
  }
  if (err instanceof Error) {
    return isRawNetworkMessage(err.message);
  }
  return false;
}

export function isBrowserOffline(): boolean {
  const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  return nav?.onLine === false;
}

export function toVietnameseError(
  err: unknown,
  fallback = 'Thao tác thất bại, vui lòng thử lại.',
  context: 'general' | 'upload' | 'download' = 'general',
): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') {
      return 'Quá thời gian chờ máy tính phản hồi. Kiểm tra kết nối Wi-Fi rồi thử lại.';
    }
    if (isRawNetworkMessage(err.message)) {
      return createNetworkError(context, isBrowserOffline()).message;
    }
    if (err.message.trim()) return err.message;
  }
  return fallback;
}
