// Storage Forecast: ước lượng từ byte verified đã nhận trên PC theo ngày.
// Đây không phải dung lượng trống iPhone và không phải lời hứa; dữ liệu ít
// thì báo chưa đủ lịch sử thay vì đoán.

export interface StorageForecastItem {
  kind: string;
  at: string;
  size?: number;
  checksumStatus?: string;
}

export interface StorageGoalForecast {
  goalGiB: number;
  reached: boolean;
  minDays: number | null;
  maxDays: number | null;
}

export interface StorageForecastSummary {
  sufficient: boolean;
  verifiedBytes: number;
  spanDays: number;
  activeDays: number;
  lowBytesPerDay: number;
  highBytesPerDay: number;
  goals: StorageGoalForecast[];
}

const GIB = 1024 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

export function summarizeStorageForecast(
  items: readonly StorageForecastItem[],
  goalsGiB: readonly number[] = [1, 5, 10, 20],
): StorageForecastSummary {
  const byDay = new Map<number, number>();
  let verifiedBytes = 0;
  for (const item of items) {
    if (item.kind !== 'file' || item.checksumStatus !== 'verified' || !item.size) continue;
    const time = Date.parse(item.at);
    if (!Number.isFinite(time)) continue;
    const day = Math.floor(time / DAY_MS);
    byDay.set(day, (byDay.get(day) ?? 0) + item.size);
    verifiedBytes += item.size;
  }
  const days = [...byDay.keys()].sort((a, b) => a - b);
  const spanDays = days.length >= 2 ? days[days.length - 1]! - days[0]! + 1 : 0;
  const activeDays = days.length;
  const sufficient = spanDays >= 2 && verifiedBytes > 0;
  const lowBytesPerDay = sufficient ? verifiedBytes / spanDays : 0;
  const highBytesPerDay = sufficient ? verifiedBytes / activeDays : 0;

  const goals = goalsGiB.map((goalGiB) => {
    const remaining = goalGiB * GIB - verifiedBytes;
    if (remaining <= 0) return { goalGiB, reached: true, minDays: 0, maxDays: 0 };
    if (!sufficient) return { goalGiB, reached: false, minDays: null, maxDays: null };
    return {
      goalGiB,
      reached: false,
      minDays: Math.ceil(remaining / highBytesPerDay),
      maxDays: Math.ceil(remaining / lowBytesPerDay),
    };
  });

  return {
    sufficient,
    verifiedBytes,
    spanDays,
    activeDays,
    lowBytesPerDay,
    highBytesPerDay,
    goals,
  };
}
