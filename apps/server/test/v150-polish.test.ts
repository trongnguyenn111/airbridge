// Test vòng polish v1.5: tải cập nhật streaming + vân tay biên nhận.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildReceiptJson,
  buildReceiptText,
  prependHistoryEntry,
  receiptFingerprint,
  summarizeTransferHistory,
  verifyReceiptJson,
} from "../../web/src/history.js";
import {
  downloadVerifiedUpdate,
  UpdateDownloadError,
  type UpdateResponseLike,
} from "../../web/src/update-download.js";
import type { ReleaseAsset } from "../../web/src/update-check.js";

const sha256 = (data: Uint8Array | string) =>
  createHash("sha256").update(data).digest("hex");

function assetFor(data: Uint8Array): ReleaseAsset {
  return {
    name: "AirBridge.Setup.1.5.0.exe",
    url: "https://github.com/trongnguyenn111/airbridge/releases/download/v1.5.0/AirBridge.Setup.1.5.0.exe",
    size: data.byteLength,
    sha256: sha256(data),
  };
}

function streamingResponse(chunks: Uint8Array[]): UpdateResponseLike {
  let i = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length ? { done: false, value: chunks[i++] } : { done: true },
        cancel: async () => undefined,
      }),
    },
    blob: async () => new Blob(chunks as never[]),
  };
}

describe("polish v1.5 tải cập nhật streaming", () => {
  it("đọc từng chunk, báo tiến độ thật, khớp SHA mới trả Blob", async () => {
    const data = new TextEncoder().encode("airbridge-update-payload-0123456789");
    const chunks = [data.slice(0, 10), data.slice(10, 25), data.slice(25)];
    const progress: number[] = [];
    const blob = await downloadVerifiedUpdate(assetFor(data), {
      fetchFn: async () => streamingResponse(chunks),
      onProgress: (p) => progress.push(p.receivedBytes),
    });
    expect(blob.size).toBe(data.byteLength);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(data);
    expect(progress).toEqual([10, 25, data.byteLength, data.byteLength]);
  });

  it("lệch digest / thừa byte / hủy giữa chừng đều không trả file", async () => {
    const data = new TextEncoder().encode("payload");
    const badDigest = { ...assetFor(data), sha256: "0".repeat(64) };
    await expect(
      downloadVerifiedUpdate(badDigest, {
        fetchFn: async () => streamingResponse([data]),
      }),
    ).rejects.toMatchObject({ code: "digest-mismatch" });

    await expect(
      downloadVerifiedUpdate(assetFor(data), {
        fetchFn: async () => streamingResponse([data, new Uint8Array([1])]),
      }),
    ).rejects.toMatchObject({ code: "size-mismatch" });

    const controller = new AbortController();
    const slow: UpdateResponseLike = {
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: async () => {
            controller.abort();
            return { done: false, value: data.slice(0, 2) };
          },
          cancel: async () => undefined,
        }),
      },
      blob: async () => new Blob([]),
    };
    await expect(
      downloadVerifiedUpdate(assetFor(data), {
        fetchFn: async () => slow,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(UpdateDownloadError);
  });

  it("fallback không stream vẫn kiểm kích thước + digest", async () => {
    const data = new TextEncoder().encode("fallback-payload");
    const res: UpdateResponseLike = {
      ok: true,
      status: 200,
      body: null,
      blob: async () => new Blob([data as never]),
    };
    const blob = await downloadVerifiedUpdate(assetFor(data), {
      fetchFn: async () => res,
    });
    expect(blob.size).toBe(data.byteLength);
  });
});

describe("polish v1.5 vân tay biên nhận", () => {
  const entries = prependHistoryEntry([], {
    fileName: "bai-tap.pdf",
    direction: "upload",
    size: 42,
    status: "done",
    checksumStatus: "verified",
    sha256: "a".repeat(64),
    deviceName: "iPhone",
    savedPath: "AirBridge/bai-tap.pdf",
    at: "2026-12-25T00:00:00.000Z",
    id: "entry-1",
  });

  it("xuất JSON có vân tay, kiểm tra lại hợp lệ, sửa lén bị phát hiện", () => {
    const json = buildReceiptJson(entries, { exportedAt: "2026-12-25T01:00:00.000Z" });
    const parsed = JSON.parse(json) as { fingerprint: string; entries: Record<string, unknown>[] };
    expect(parsed.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect("savedPath" in parsed.entries[0]!).toBe(false);
    expect(verifyReceiptJson(json)).toMatchObject({ ok: true, entryCount: 1 });

    const tampered = json.replace("bai-tap.pdf", "diem-10.pdf");
    expect(verifyReceiptJson(tampered)).toEqual({ ok: false, reason: "fingerprint-mismatch" });

    const legacy = JSON.stringify({
      app: "AirBridge",
      schemaVersion: 1,
      exportedAt: "2026-12-25T01:00:00.000Z",
      entries: parsed.entries,
    });
    expect(verifyReceiptJson(legacy)).toEqual({ ok: false, reason: "missing-fingerprint" });
    expect(verifyReceiptJson("khong-phai-json")).toEqual({ ok: false, reason: "invalid-json" });
  });

  it("vân tay ổn định theo nội dung, txt ghi rõ không phải chữ ký số", () => {
    const at = "2026-12-25T01:00:00.000Z";
    expect(receiptFingerprint(entries, at)).toBe(receiptFingerprint(entries, at));
    const txt = buildReceiptText(entries, { exportedAt: at });
    expect(txt).toContain("Vân tay biên nhận");
    expect(txt).toContain("không phải chữ ký số");
    expect(txt).not.toContain("AirBridge/bai-tap.pdf");
  });

  it("tóm tắt chỉ cộng dung lượng mục đã xong", () => {
    const mixed = [
      ...entries,
      { ...entries[0]!, id: "entry-2", status: "cancelled" as const, size: 1000 },
      { ...entries[0]!, id: "entry-3", status: "error" as const, size: 2000 },
    ];
    const summary = summarizeTransferHistory(mixed);
    expect(summary.totalBytes).toBe(42);
    expect(summary.cancelled).toBe(1);
    expect(summary.errors).toBe(1);
    expect(summary.attemptedBytes).toBe(3042);
  });
});
