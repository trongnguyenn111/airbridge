// Lưu JSON atomic: ghi file tạm cùng thư mục, fsync, rồi rename
// (không hỏng file khi mất điện giữa chừng). Ghi cùng một file được xếp hàng
// để bản mới không bị bản cũ ghi đè khi nhiều request chạy song song.
import fs from "node:fs/promises";
import path from "node:path";

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(file, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

let seq = 0;
const queues = new Map<string, Promise<void>>();

export function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  const previous = queues.get(file) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      seq += 1;
      const tmp = `${file}.tmp-${process.pid}-${seq}`;
      try {
        // 0o600: devices.json chứa băm token, clipboard.json chứa nội dung riêng.
        const handle = await fs.open(tmp, "w", 0o600);
        try {
          await handle.writeFile(JSON.stringify(value, null, 2), "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        await fs.rename(tmp, file);
      } catch (err) {
        await fs.rm(tmp, { force: true }).catch(() => undefined);
        throw err;
      }
    });
  queues.set(file, next);
  return next;
}
