// Test độ ổn định truyền file lớn / nối lại / dọn file dở / streaming không rò bộ nhớ
// và UX khôi phục sau reload + thông báo lỗi tiếng Việt.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { LogStream } from "../src/logger.js";
import {
  downloadResumable,
  parseContentRangeHeader,
  TransferCancelledError,
} from "../../web/src/download-resume.js";
import {
  ApiError,
  isNetworkError,
  isUnauthorizedError,
  toVietnameseError,
} from "../../web/src/errors.js";
import {
  ACTIVE_TAB_KEY,
  decideBootstrapSession,
  loadSavedMobileTab,
  saveMobileTab,
  type SessionStorageLike,
} from "../../web/src/session.js";
import { makePairedApp, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

function createMemoryLogStream(): {
  stream: LogStream;
  raw: () => string;
  records: () => Record<string, unknown>[];
} {
  const chunks: string[] = [];
  return {
    stream: {
      write(msg: string) {
        chunks.push(msg);
      },
    },
    raw: () => chunks.join(""),
    records: () =>
      chunks
        .join("")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

async function waitFor(predicate: () => Promise<boolean> | boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Hết thời gian chờ điều kiện (${timeoutMs}ms)`);
}

function buildPartHeader(boundary: string, filename: string): Buffer {
  return Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
    "utf8",
  );
}

describe("truyền file lớn streaming, idle timeout và dọn file dở", () => {
  it("upload + download streaming file 64 MB trên loopback: SHA-256 khớp, không nạp toàn bộ vào JS heap", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const chunkSize = 256 * 1024; // 256 KB mỗi mảnh
    const chunkCount = 256; // 64 MB tổng
    const totalBytes = chunkSize * chunkCount;
    const boundary = "----AirBridgeStream64MB";
    const header = buildPartHeader(boundary, "large-stream-64mb.bin");
    const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
    const uploadHash = crypto.createHash("sha256");

    const heapBefore = process.memoryUsage().heapUsed;
    let peakHeapDelta = 0;

    // Stream từng mảnh 256 KB, không cấp phát Buffer 64 MB.
    const uploadStatus = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: address.port,
          path: "/api/upload",
          method: "POST",
          headers: {
            Authorization: `Bearer ${ctx!.token}`,
            "Content-Type": `multipart/form-data; boundary=${boundary}`,
            "Content-Length": String(header.length + totalBytes + footer.length),
          },
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (d) => {
            body += d;
          });
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
          res.on("error", reject);
        },
      );
      req.on("error", reject);

      void (async () => {
        try {
          req.write(header);
          const reusable = Buffer.allocUnsafe(chunkSize);
          for (let i = 0; i < chunkCount; i += 1) {
            reusable.fill(i & 0xff);
            reusable.writeUInt32BE(i, 0);
            uploadHash.update(reusable);
            if (!req.write(reusable)) {
              await new Promise<void>((r) => req.once("drain", r));
            }
            if (i % 32 === 0) {
              const delta = process.memoryUsage().heapUsed - heapBefore;
              if (delta > peakHeapDelta) peakHeapDelta = delta;
            }
          }
          req.end(footer);
        } catch (err) {
          req.destroy(err instanceof Error ? err : new Error(String(err)));
          reject(err);
        }
      })();
    });

    expect(uploadStatus.status).toBe(200);
    const parsedUpload = JSON.parse(uploadStatus.body) as {
      ok: boolean;
      data: { files: { name: string; size: number }[] };
    };
    expect(parsedUpload.ok).toBe(true);
    expect(parsedUpload.data.files[0]).toMatchObject({
      name: "large-stream-64mb.bin",
      size: totalBytes,
    });
    const expectedDigest = uploadHash.digest("hex");

    // Stream tải về 64 MB và tính SHA-256 theo từng chunk (không buffer 64 MB).
    const downloadResult = await new Promise<{ status: number; bytes: number; digest: string }>(
      (resolve, reject) => {
        const req = http.get(
          {
            host: "127.0.0.1",
            port: address.port,
            path: "/api/files/large-stream-64mb.bin",
            headers: { Authorization: `Bearer ${ctx!.token}` },
          },
          (res) => {
            const hash = crypto.createHash("sha256");
            let bytes = 0;
            res.on("data", (chunk: Buffer) => {
              bytes += chunk.length;
              hash.update(chunk);
              const delta = process.memoryUsage().heapUsed - heapBefore;
              if (delta > peakHeapDelta) peakHeapDelta = delta;
            });
            res.on("end", () =>
              resolve({ status: res.statusCode ?? 0, bytes, digest: hash.digest("hex") }),
            );
            res.on("error", reject);
          },
        );
        req.on("error", reject);
      },
    );

    expect(downloadResult.status).toBe(200);
    expect(downloadResult.bytes).toBe(totalBytes);
    expect(downloadResult.digest).toBe(expectedDigest);
    // Streaming thật: tăng JS heap phải nhỏ hơn nhiều so với kích thước file 64 MB.
    expect(peakHeapDelta).toBeLessThan(totalBytes);
  });

  it("upload đứng im (mất Wi-Fi nửa mở): watchdog uploadIdleTimeoutMs tự hủy, dọn file dở và log upload.timeout không lộ token", async () => {
    const logs = createMemoryLogStream();
    ctx = await makePairedApp({ uploadIdleTimeoutMs: 220, logStream: logs.stream });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const boundary = "----AirBridgeIdleStall";
    const header = buildPartHeader(boundary, "stalled-video.mov");
    const req = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: "/api/upload",
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": String(header.length + 5 * 1024 * 1024),
      },
    });
    req.on("error", () => undefined);
    // Gửi một phần rồi im lặng giữ socket mở (giả lập rớt Wi-Fi không có FIN/RST).
    req.write(header);
    req.write(crypto.randomBytes(64 * 1024));

    const dlDir = ctx.downloadDir;
    await waitFor(async () => (await fs.readdir(dlDir)).includes("stalled-video.mov"));
    // Không hủy từ client; chờ server tự phát hiện idle timeout và dọn sạch file dở.
    await waitFor(async () => (await fs.readdir(dlDir)).length === 0, 4000);
    await waitFor(() => logs.records().some((r) => r.errEvent === "upload.timeout"), 4000);

    const log = logs.records().find((r) => r.errEvent === "upload.timeout");
    expect(log).toMatchObject({
      errEvent: "upload.timeout",
      code: "UPLOAD_TIMEOUT",
      statusCode: 408,
      path: "/api/upload",
    });
    expect(logs.raw()).not.toContain(ctx.token);

    // Gửi lại đúng tên sau khi timeout vẫn thành công và giữ tên gốc.
    const clean = Buffer.from("du-lieu-sach-sau-timeout");
    const retry = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", clean, "stalled-video.mov");
    expect(retry.status).toBe(200);
    expect(retry.body.data.files[0].name).toBe("stalled-video.mov");
    req.destroy();
  });

  it("tắt server (app.close) khi đang có upload dở: không treo và dọn sạch file dở", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const boundary = "----AirBridgeShutdownAbort";
    const header = buildPartHeader(boundary, "interrupted-by-shutdown.bin");
    const req = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: "/api/upload",
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": String(header.length + 4 * 1024 * 1024),
      },
    });
    req.on("error", () => undefined);
    req.write(header);
    req.write(crypto.randomBytes(64 * 1024));

    const dlDir = ctx.downloadDir;
    await waitFor(async () => (await fs.readdir(dlDir)).includes("interrupted-by-shutdown.bin"));

    // Đóng server ngay giữa lúc upload đang mở.
    await ctx.app.close();
    expect(await fs.readdir(dlDir)).toEqual([]);
    req.destroy();
  });

  it("upload nhiều file trong 1 request bị ngắt ở file thứ 2: dọn sạch cả file 1 lẫn file 2 và không phát WS", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const desktopWs = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    const wsEvents: string[] = [];
    desktopWs.on("message", (d) => wsEvents.push(String(d)));
    await new Promise<void>((resolve, reject) => {
      desktopWs.once("open", () => resolve());
      desktopWs.once("error", reject);
    });

    const boundary = "----AirBridgeMultiAbort";
    const part1 = Buffer.concat([
      buildPartHeader(boundary, "first.bin"),
      crypto.randomBytes(64 * 1024),
      Buffer.from("\r\n", "utf8"),
    ]);
    const part2Header = buildPartHeader(boundary, "second.bin");
    const part2Chunk = crypto.randomBytes(64 * 1024);

    const req = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: "/api/upload",
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.token}`,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": String(part1.length + part2Header.length + 4 * 1024 * 1024),
      },
    });
    req.on("error", () => undefined);
    req.write(part1);
    req.write(part2Header);
    req.write(part2Chunk);

    const dlDir = ctx.downloadDir;
    await waitFor(async () => {
      const names = await fs.readdir(dlDir);
      return names.includes("first.bin") && names.includes("second.bin");
    });

    req.destroy();
    await waitFor(async () => (await fs.readdir(dlDir)).length === 0);
    expect(await fs.readdir(dlDir)).toEqual([]);
    expect(wsEvents.some((e) => e.includes('"type":"upload"'))).toBe(false);
    desktopWs.close();
  });

  it("multipart chứa ô file rỗng filename='' kèm file thật không làm treo busboy", async () => {
    ctx = await makePairedApp();
    const boundary = "----AirBridgeEmptyPart";
    const body = Buffer.concat([
      buildPartHeader(boundary, ""),
      Buffer.from("ignored-empty-field-bytes\r\n", "utf8"),
      buildPartHeader(boundary, "real-file.txt"),
      Buffer.from("noi dung that", "utf8"),
      Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
    ]);

    const res = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .set("Content-Type", `multipart/form-data; boundary=${boundary}`)
      .send(body);
    expect(res.status).toBe(200);
    expect(res.body.data.files).toHaveLength(1);
    expect(res.body.data.files[0].name).toBe("real-file.txt");
    expect(await fs.readFile(path.join(ctx.downloadDir, "real-file.txt"), "utf8")).toBe(
      "noi dung that",
    );
  });
});

describe("download nối lại (HEAD, ETag, If-Range, ngắt giữa chừng) và chặn traversal chặt", () => {
  it("HEAD/ETag/If-Range khớp trả 206, đổi file trả 200 toàn bộ, hủy tải giữa chừng không sập server, chặn ../file-co-that", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const original = crypto.randomBytes(2 * 1024 * 1024);
    const filePath = path.join(ctx.downloadDir, "movie.bin");
    await fs.writeFile(filePath, original);

    // HEAD trả đủ metadata để kiểm tra tải nối lại, không thân body.
    const head = await request(ctx.app.server).head("/api/files/movie.bin").set(ctx.auth);
    expect(head.status).toBe(200);
    expect(head.headers["accept-ranges"]).toBe("bytes");
    expect(head.headers["content-length"]).toBe(String(original.length));
    expect(head.headers["cache-control"]).toBe("private, no-cache");
    const etag = head.headers.etag as string;
    expect(etag).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);

    // Tên file chứa ../ dù file gốc có tồn tại trong thư mục nhận vẫn phải bị chặn 400.
    const sneaked = await request(ctx.app.server)
      .get(`/api/files/${encodeURIComponent("../movie.bin")}`)
      .set(ctx.auth);
    expect(sneaked.status).toBe(400);

    // Range vượt MAX_SAFE_INTEGER và bytes=-0 bị 416.
    const overflow = await request(ctx.app.server)
      .get("/api/files/movie.bin")
      .set(ctx.auth)
      .set("Range", "bytes=999999999999999999999999-");
    expect(overflow.status).toBe(416);
    const zeroSuffix = await request(ctx.app.server)
      .get("/api/files/movie.bin")
      .set(ctx.auth)
      .set("Range", "bytes=-0");
    expect(zeroSuffix.status).toBe(416);

    // Client ngắt giữa chừng khi đang tải 2 MB -> server đóng ReadStream gọn, vẫn phục vụ tiếp bình thường.
    const firstChunk = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      const req = http.get(
        {
          host: "127.0.0.1",
          port: address.port,
          path: "/api/files/movie.bin",
          headers: { Authorization: `Bearer ${ctx!.token}` },
        },
        (res) => {
          res.on("data", (c: Buffer) => {
            chunks.push(c);
            total += c.length;
            if (total >= 256 * 1024) {
              req.destroy();
              resolve(Buffer.concat(chunks));
            }
          });
          res.on("error", () => undefined);
        },
      );
      req.on("error", (err) => {
        if (total >= 256 * 1024) resolve(Buffer.concat(chunks));
        else reject(err);
      });
    });

    // Nối tiếp phần còn lại bằng Range + If-Range khớp ETag -> ghép lại khớp SHA-256 100%.
    const rest = await request(ctx.app.server)
      .get("/api/files/movie.bin")
      .set(ctx.auth)
      .set("Range", `bytes=${firstChunk.length}-`)
      .set("If-Range", etag)
      .responseType("arraybuffer");
    expect(rest.status).toBe(206);
    const combined = Buffer.concat([firstChunk, rest.body as Buffer]);
    expect(combined.length).toBe(original.length);
    expect(combined.equals(original)).toBe(true);

    // Nếu file trên PC bị thay đổi: If-Range cũ không còn khớp -> server bỏ qua Range và trả 200 bản mới trọn vẹn.
    const updated = crypto.randomBytes(512 * 1024);
    await fs.writeFile(filePath, updated);
    const staleResume = await request(ctx.app.server)
      .get("/api/files/movie.bin")
      .set(ctx.auth)
      .set("Range", "bytes=1024-")
      .set("If-Range", etag)
      .responseType("arraybuffer");
    expect(staleResume.status).toBe(200);
    expect((staleResume.body as Buffer).equals(updated)).toBe(true);
  });

  it("downloadResumable phía client tự nối tiếp khi đứt luồng/thiếu byte, reset khi đổi file, hủy sạch khi abort và không thử lại 401/404", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const baseUrl = `http://127.0.0.1:${address.port}`;
    const payload = crypto.randomBytes(600 * 1024);
    const filePath = path.join(ctx.downloadDir, "resume-client.bin");
    await fs.writeFile(filePath, payload);

    // Giả lập đứt luồng 2 lần (lần 1 lỗi mạng giữa stream, lần 2 cắt sớm EOF) rồi lần 3 hoàn tất.
    let callCount = 0;
    const seenAuthHeaders: string[] = [];
    const seenUrls: string[] = [];
    const flakyFetch: typeof fetch = async (input, init) => {
      callCount += 1;
      const url = typeof input === "string" ? input : input.toString();
      seenUrls.push(url);
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get("Authorization") ?? "");
      const realRes = await fetch(input, init);
      if (callCount === 1 && realRes.body) {
        // Đọc ~150 KB rồi giả lập rớt Wi-Fi ném lỗi stream.
        const reader = realRes.body.getReader();
        let sent = 0;
        const brokenStream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const { done, value } = await reader.read();
            if (done) {
              controller.close();
              return;
            }
            sent += value.byteLength;
            controller.enqueue(value);
            if (sent >= 150 * 1024) {
              await reader.cancel();
              controller.error(new TypeError("network error mid-stream"));
            }
          },
        });
        return new Response(brokenStream, { status: realRes.status, headers: realRes.headers });
      }
      if (callCount === 2 && realRes.body) {
        // Cắt sớm (EOF) sau ~150 KB mà không ném lỗi -> client vẫn phải phát hiện thiếu byte và nối tiếp.
        const reader = realRes.body.getReader();
        let sent = 0;
        const truncatedStream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const { done, value } = await reader.read();
            if (done) {
              controller.close();
              return;
            }
            sent += value.byteLength;
            controller.enqueue(value);
            if (sent >= 150 * 1024) {
              await reader.cancel();
              controller.close();
            }
          },
        });
        return new Response(truncatedStream, { status: realRes.status, headers: realRes.headers });
      }
      return realRes;
    };

    const statusNotes: string[] = [];
    const result = await downloadResumable({
      url: `${baseUrl}/api/files/resume-client.bin`,
      token: ctx.token,
      expectedSize: payload.length,
      fetchImpl: flakyFetch,
      sleepImpl: async () => undefined,
      onProgress: (info) => {
        if (info.statusNote) statusNotes.push(info.statusNote);
      },
    });

    expect(callCount).toBe(3);
    expect(result.resumedCount).toBe(2);
    expect(result.totalBytes).toBe(payload.length);
    const reassembled = Buffer.concat(result.chunks);
    expect(reassembled.equals(payload)).toBe(true);
    expect(statusNotes.length).toBeGreaterThanOrEqual(2);
    // Token đi qua header Authorization: Bearer, KHÔNG bao giờ xuất hiện trong URL.
    expect(seenUrls.every((u) => !u.includes(ctx!.token))).toBe(true);
    expect(seenAuthHeaders.every((h) => h === `Bearer ${ctx!.token}`)).toBe(true);

    // File đổi trên PC giữa lúc đang tải -> If-Range trả 200 -> client tự reset và trả trọn bản mới.
    const replaced = crypto.randomBytes(200 * 1024);
    let replaceCall = 0;
    const changingFetch: typeof fetch = async (input, init) => {
      replaceCall += 1;
      const realRes = await fetch(input, init);
      if (replaceCall === 1 && realRes.body) {
        const reader = realRes.body.getReader();
        const first = await reader.read();
        await reader.cancel();
        // Đổi file ngay trên đĩa trước khi client nối tiếp.
        await fs.writeFile(filePath, replaced);
        const partial = new ReadableStream<Uint8Array>({
          start(c) {
            if (first.value) c.enqueue(first.value);
            c.close();
          },
        });
        return new Response(partial, { status: realRes.status, headers: realRes.headers });
      }
      return realRes;
    };
    const replacedResult = await downloadResumable({
      url: `${baseUrl}/api/files/resume-client.bin`,
      token: ctx.token,
      expectedSize: payload.length,
      fetchImpl: changingFetch,
      sleepImpl: async () => undefined,
    });
    expect(replaceCall).toBe(2);
    expect(Buffer.concat(replacedResult.chunks).equals(replaced)).toBe(true);

    // 401/404 thất bại ngay, không thử lại.
    let unauthCalls = 0;
    await expect(
      downloadResumable({
        url: `${baseUrl}/api/files/resume-client.bin`,
        token: "token-sai",
        expectedSize: 100,
        fetchImpl: async (input, init) => {
          unauthCalls += 1;
          return fetch(input, init);
        },
        sleepImpl: async () => undefined,
      }),
    ).rejects.toSatisfy((err: unknown) => isUnauthorizedError(err));
    expect(unauthCalls).toBe(1);

    // Hủy khi đang chờ backoff -> ném TransferCancelledError ngay.
    const abortCtrl = new AbortController();
    await expect(
      downloadResumable({
        url: `${baseUrl}/api/files/resume-client.bin`,
        token: ctx.token,
        expectedSize: 100,
        fetchImpl: async () => {
          throw new TypeError("Failed to fetch");
        },
        sleepImpl: async (_ms, sig) => {
          abortCtrl.abort();
          if (sig?.aborted) throw new TransferCancelledError("Đã hủy tải xuống");
        },
        signal: abortCtrl.signal,
      }),
    ).rejects.toBeInstanceOf(TransferCancelledError);

    expect(parseContentRangeHeader("bytes 100-199/500")).toEqual({ start: 100, end: 199, total: 500 });
    expect(parseContentRangeHeader("bytes 300-200/500")).toBeNull();
    expect(parseContentRangeHeader("invalid")).toBeNull();
  });
});

describe("trạng thái online thiết bị qua WebSocket", () => {
  it("cập nhật online trong /api/devices và phát sự kiện presence/revoke cho desktop", async () => {
    ctx = await makePairedApp();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const address = ctx.app.server.address();
    if (!address || typeof address === "string") throw new Error("no address");

    const before = await request(ctx.app.server).get("/api/devices");
    expect(before.status).toBe(200);
    expect(before.body.data[0].online).toBe(false);

    const desktopWs = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    const desktopEvents: Record<string, unknown>[] = [];
    desktopWs.on("message", (d) => desktopEvents.push(JSON.parse(String(d)) as Record<string, unknown>));
    await new Promise<void>((resolve, reject) => {
      desktopWs.once("open", () => resolve());
      desktopWs.once("error", reject);
    });

    const deviceWs = new WebSocket(`ws://127.0.0.1:${address.port}/ws?token=${ctx.token}`);
    await new Promise<void>((resolve, reject) => {
      deviceWs.once("open", () => resolve());
      deviceWs.once("error", reject);
    });

    await waitFor(() =>
      desktopEvents.some((e) => e.type === "presence" && e.deviceId === ctx!.deviceId && e.online === true),
    );
    const during = await request(ctx.app.server).get("/api/devices");
    expect(during.body.data[0].online).toBe(true);

    deviceWs.close();
    await waitFor(() =>
      desktopEvents.some((e) => e.type === "presence" && e.deviceId === ctx!.deviceId && e.online === false),
    );
    const after = await request(ctx.app.server).get("/api/devices");
    expect(after.body.data[0].online).toBe(false);

    // Thiết bị tự hủy ghép đôi -> desktop nhận revoke tức thì.
    const unpair = await request(ctx.app.server).post("/api/pairing/unpair").set(ctx.auth).send({});
    expect(unpair.status).toBe(200);
    await waitFor(() =>
      desktopEvents.some((e) => e.type === "revoke" && e.deviceId === ctx!.deviceId),
    );

    desktopWs.close();
  });
});

describe("UX khôi phục sau reload và chuẩn hóa lỗi tiếng Việt", () => {
  it("decideBootstrapSession giữ phiên khi reload lúc server tạm mất mạng, chỉ đăng xuất khi 401 hoặc paired=false", () => {
    expect(decideBootstrapSession(false, { ok: false, error: new Error("none") })).toEqual({
      paired: false,
      clearAuth: false,
      degraded: false,
    });

    const ok = decideBootstrapSession(true, {
      ok: true,
      status: { paired: true, deviceName: "iPhone", serverName: "PC-Nha" },
    });
    expect(ok).toMatchObject({ paired: true, clearAuth: false, degraded: false });

    const revoked200 = decideBootstrapSession(true, { ok: true, status: { paired: false } });
    expect(revoked200.paired).toBe(false);
    expect(revoked200.clearAuth).toBe(true);
    expect(revoked200.notice).toContain("thu hồi");

    const revoked401 = decideBootstrapSession(true, {
      ok: false,
      error: new ApiError("Token bị thu hồi", { status: 401 }),
    });
    expect(revoked401.paired).toBe(false);
    expect(revoked401.clearAuth).toBe(true);
    expect(revoked401.notice).toContain("Token bị thu hồi");

    // Server đang khởi động lại / đứt Wi-Fi lúc reload -> KHÔNG đá người dùng về màn ghép đôi!
    const networkDrop = decideBootstrapSession(true, {
      ok: false,
      error: new TypeError("Failed to fetch"),
    });
    expect(networkDrop).toEqual({ paired: true, clearAuth: false, degraded: true });
  });

  it("lưu và khôi phục tab đang mở trên sessionStorage, chịu lỗi storage bị chặn", () => {
    const map = new Map<string, string>();
    const store: SessionStorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
    };
    expect(loadSavedMobileTab(store)).toBe("send");
    saveMobileTab("files", store);
    expect(loadSavedMobileTab(store)).toBe("files");

    map.set(ACTIVE_TAB_KEY, "invalid-tab");
    expect(loadSavedMobileTab(store)).toBe("send");

    const broken: SessionStorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadSavedMobileTab(broken)).toBe("send");
    expect(() => saveMobileTab("clip", broken)).not.toThrow();
  });

  it("toVietnameseError dịch sạch lỗi mạng tiếng Anh của trình duyệt và phân loại lỗi chính xác", () => {
    for (const raw of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
      const msg = toVietnameseError(new TypeError(raw));
      expect(msg).not.toMatch(/failed to fetch|load failed|networkerror/i);
      expect(msg).toContain("Không kết nối được tới máy tính");
      expect(isNetworkError(new TypeError(raw))).toBe(true);
    }

    const uploadDrop = toVietnameseError(new TypeError("Failed to fetch"), "fallback", "upload");
    expect(uploadDrop).toContain("dọn file dở");

    const unauth = new ApiError("Thiết bị đã bị thu hồi", { status: 401 });
    expect(isUnauthorizedError(unauth)).toBe(true);
    expect(isNetworkError(unauth)).toBe(false);
    expect(toVietnameseError(unauth)).toBe("Thiết bị đã bị thu hồi");
  });
});
