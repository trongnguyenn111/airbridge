// Hàng đợi upload song song (Round C): tối đa 3 file cùng lúc, mỗi file giữ
// nguyên logic resumable chunk riêng. Logic thuần để test được: trần đồng
// thời, tạm dừng (không bắt đầu file mới, file đang chạy chạy nốt), dừng hẳn
// (mất ghép đôi), và tổng tốc độ/ETA trung thực từ số đo từng file.

export const MAX_PARALLEL_UPLOADS = 3;

export type QueueWorkerResult = 'continue' | 'pause' | 'stop';

export interface ParallelQueueOptions<T> {
  /** Lấy việc tiếp theo khỏi hàng chờ (undefined = hết). */
  takeNext: () => T | undefined;
  /** Đang tạm dừng từ bên ngoài (vd mất mạng) — không bắt đầu việc mới. */
  isPaused: () => boolean;
  worker: (item: T) => Promise<QueueWorkerResult>;
  concurrency?: number;
}

/**
 * Chạy tối đa `concurrency` worker cùng lúc. Worker trả 'pause' thì không
 * bắt đầu việc mới nữa (việc đang chạy vẫn chạy nốt); 'stop' cũng vậy và
 * dùng cho mất ghép đôi. Hàng chờ còn lại do caller giữ để chạy tiếp sau.
 */
export async function runParallelQueue<T>(opts: ParallelQueueOptions<T>): Promise<void> {
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? MAX_PARALLEL_UPLOADS, MAX_PARALLEL_UPLOADS));
  let halted = false;
  async function runner(): Promise<void> {
    for (;;) {
      if (halted || opts.isPaused()) return;
      const item = opts.takeNext();
      if (item === undefined) return;
      let result: QueueWorkerResult;
      try {
        result = await opts.worker(item);
      } catch {
        result = 'continue'; // worker tự xử lý lỗi của nó; không giết cả hàng đợi
      }
      if (result !== 'continue') halted = true;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => runner()));
}

export interface AggregateJob {
  state: string;
  size: number;
  loaded: number;
  speedBps: number;
}

export interface AggregateTransfer {
  activeCount: number;
  queuedCount: number;
  /** Tổng tốc độ đo được của các file đang gửi (byte/giây). */
  speedBps: number;
  /** Byte còn lại của file đang gửi + đang chờ. */
  remainingBytes: number;
  /** Ước tính giây còn lại theo tốc độ hiện tại; null khi chưa đo được tốc độ. */
  etaSec: number | null;
}

export function aggregateTransfer(jobs: readonly AggregateJob[]): AggregateTransfer {
  let activeCount = 0;
  let queuedCount = 0;
  let speedBps = 0;
  let remainingBytes = 0;
  for (const j of jobs) {
    if (j.state === 'uploading' || j.state === 'verifying' || j.state === 'sending') {
      activeCount += 1;
      speedBps += Math.max(0, j.speedBps || 0);
      remainingBytes += Math.max(0, j.size - Math.min(j.loaded, j.size));
    } else if (j.state === 'queued') {
      queuedCount += 1;
      remainingBytes += Math.max(0, j.size);
    }
  }
  return {
    activeCount,
    queuedCount,
    speedBps,
    remainingBytes,
    etaSec: remainingBytes === 0 ? 0 : speedBps > 0 ? remainingBytes / speedBps : null,
  };
}
