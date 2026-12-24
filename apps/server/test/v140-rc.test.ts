// Round C: hàng đợi upload song song tối đa 3 (mobile + desktop), pause/stop,
// tổng tốc độ/ETA trung thực.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  aggregateTransfer,
  MAX_PARALLEL_UPLOADS,
  runParallelQueue,
  type QueueWorkerResult,
} from "../../web/src/upload-queue.js";

const webSrc = join(dirname(fileURLToPath(import.meta.url)), "../../web/src");
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("Round C parallel upload queue", () => {
  it("caps concurrency at 3 and processes every item", async () => {
    const items = [1, 2, 3, 4, 5, 6, 7];
    let active = 0;
    let peak = 0;
    const done: number[] = [];
    await runParallelQueue({
      takeNext: () => items.shift(),
      isPaused: () => false,
      worker: async (n) => {
        active += 1;
        peak = Math.max(peak, active);
        await tick();
        active -= 1;
        done.push(n);
        return "continue" as const;
      },
    });
    expect(MAX_PARALLEL_UPLOADS).toBe(3);
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("clamps a larger requested concurrency to the cap", async () => {
    const items = [1, 2, 3, 4, 5];
    let active = 0;
    let peak = 0;
    await runParallelQueue({
      takeNext: () => items.shift(),
      isPaused: () => false,
      concurrency: 99,
      worker: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await tick();
        active -= 1;
        return "continue" as const;
      },
    });
    expect(peak).toBeLessThanOrEqual(3);
  });

  it("pause: in-flight finishes, no new item starts, remainder stays queued", async () => {
    const items = [1, 2, 3, 4, 5];
    let paused = false;
    const started: number[] = [];
    await runParallelQueue({
      takeNext: () => items.shift(),
      isPaused: () => paused,
      worker: async (n): Promise<QueueWorkerResult> => {
        started.push(n);
        await tick();
        if (n === 1) {
          paused = true;
          return "pause";
        }
        return "continue";
      },
    });
    expect(started).toEqual([1, 2, 3]);
    expect(items).toEqual([4, 5]);
    // Resume drains the rest.
    paused = false;
    await runParallelQueue({
      takeNext: () => items.shift(),
      isPaused: () => paused,
      worker: async (n) => {
        started.push(n);
        return "continue" as const;
      },
    });
    expect(started).toEqual([1, 2, 3, 4, 5]);
  });

  it("stop halts new starts (auth loss) and worker throw does not kill queue", async () => {
    const items = [1, 2, 3, 4];
    const started: number[] = [];
    await runParallelQueue({
      takeNext: () => items.shift(),
      isPaused: () => false,
      concurrency: 1,
      worker: async (n): Promise<QueueWorkerResult> => {
        started.push(n);
        if (n === 1) throw new Error("boom");
        return "stop";
      },
    });
    expect(started).toEqual([1, 2]);
    expect(items).toEqual([3, 4]);
  });

  it("aggregate speed/ETA sums only active, counts queued bytes, null ETA without speed", () => {
    const agg = aggregateTransfer([
      { state: "uploading", size: 1000, loaded: 400, speedBps: 100 },
      { state: "verifying", size: 500, loaded: 500, speedBps: 50 },
      { state: "queued", size: 300, loaded: 0, speedBps: 0 },
      { state: "done", size: 9999, loaded: 9999, speedBps: 9999 },
      { state: "error", size: 9999, loaded: 0, speedBps: 9999 },
    ]);
    expect(agg.activeCount).toBe(2);
    expect(agg.queuedCount).toBe(1);
    expect(agg.speedBps).toBe(150);
    expect(agg.remainingBytes).toBe(600 + 0 + 300);
    expect(agg.etaSec).toBeCloseTo(6);
    expect(
      aggregateTransfer([{ state: "queued", size: 10, loaded: 0, speedBps: 0 }]).etaSec,
    ).toBeNull();
  });

  it("mobile + desktop wired to the parallel queue; i18n key present", () => {
    const mobile = readFileSync(join(webSrc, "components/MobileApp.tsx"), "utf8");
    const desktop = readFileSync(join(webSrc, "components/DesktopSendSection.tsx"), "utf8");
    const i18n = readFileSync(join(webSrc, "i18n.ts"), "utf8");
    expect(mobile).toContain("runParallelQueue");
    expect(mobile).toContain("activeUploadAbortsRef");
    expect(desktop).toContain("runParallelQueue");
    expect(i18n).toContain("'queue.aggregate'");
  });
});
