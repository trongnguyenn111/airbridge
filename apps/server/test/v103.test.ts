// Test cải tiến vòng mới: xem trước file (ảnh/văn bản <= 64KB qua Bearer + Range, không lộ token),
// lịch sử truyền localStorage (giới hạn 100 mục, chỉ metadata), đếm ngược PIN + ttlMs, phím tắt desktop.
import fs from "node:fs/promises";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import type { LogStream } from "../src/logger.js";
import {
  appendTransferHistory,
  clearTransferHistory,
  loadTransferHistory,
  MAX_TRANSFER_HISTORY,
  sanitizeHistoryEntries,
  TRANSFER_HISTORY_KEY,
  type StorageLike,
} from "../../web/src/history.js";
import {
  formatCountdownClock,
  getPairingCountdown,
  isExpiredPinError,
} from "../../web/src/pairing.js";
import {
  decodeTextPreviewBytes,
  getFileExtension,
  getPreviewImageMime,
  getPreviewKind,
  parseContentRangeTotal,
  TEXT_PREVIEW_MAX_BYTES,
} from "../../web/src/preview.js";
import { isEditableTarget, matchDesktopShortcut } from "../../web/src/shortcuts.js";
import { makeApp, makePairedApp, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

function createMemoryStorage(): StorageLike & { dump: () => Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createMemoryLogStream(): { stream: LogStream; raw: () => string } {
  const chunks: string[] = [];
  return {
    stream: {
      write(msg: string) {
        chunks.push(msg);
      },
    },
    raw: () => chunks.join(""),
  };
}

describe("xem trước file qua endpoint tải hiện có (Bearer + Range 64KB)", () => {
  it("đọc tối đa 64KB file văn bản lớn qua Range + Bearer, trả nosniff và không lộ token vào log", async () => {
    const logs = createMemoryLogStream();
    ctx = await makePairedApp({ logStream: logs.stream });

    // File log 100 KB > giới hạn xem trước 64 KB
    const bigText = "Dòng nhật ký AirBridge tiếng Việt — 0123456789\n".repeat(2200);
    const bigBuf = Buffer.from(bigText, "utf8");
    expect(bigBuf.byteLength).toBeGreaterThan(TEXT_PREVIEW_MAX_BYTES);
    await fs.writeFile(path.join(ctx.downloadDir, "app.log"), bigBuf);

    // Không token -> 401
    const unauth = await request(ctx.app.server)
      .get("/api/files/app.log")
      .set("Range", `bytes=0-${TEXT_PREVIEW_MAX_BYTES - 1}`);
    expect(unauth.status).toBe(401);

    // Bearer + Range 0..65535 -> 206, đúng 64KB, header nosniff
    const previewRes = await request(ctx.app.server)
      .get("/api/files/app.log")
      .set(ctx.auth)
      .set("Range", `bytes=0-${TEXT_PREVIEW_MAX_BYTES - 1}`)
      .responseType("arraybuffer");
    expect(previewRes.status).toBe(206);
    expect(previewRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(previewRes.headers["content-range"]).toBe(
      `bytes 0-${TEXT_PREVIEW_MAX_BYTES - 1}/${bigBuf.byteLength}`,
    );

    const bodyBytes = new Uint8Array(previewRes.body as Buffer);
    expect(bodyBytes.byteLength).toBe(TEXT_PREVIEW_MAX_BYTES);

    const total = parseContentRangeTotal(previewRes.headers["content-range"] ?? null);
    expect(total).toBe(bigBuf.byteLength);
    const decoded = decodeTextPreviewBytes(bodyBytes, total);
    expect(decoded.truncated).toBe(true);
    expect(decoded.shownBytes).toBe(TEXT_PREVIEW_MAX_BYTES);
    expect(decoded.totalBytes).toBe(bigBuf.byteLength);
    expect(decoded.text.startsWith("Dòng nhật ký AirBridge tiếng Việt")).toBe(true);
    expect(decoded.text.endsWith("\uFFFD")).toBe(false);

    // File ảnh PNG qua Bearer (không có ?token= trong URL)
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    await fs.writeFile(path.join(ctx.downloadDir, "photo.png"), fakePng);
    const imgRes = await request(ctx.app.server)
      .get("/api/files/photo.png")
      .set(ctx.auth)
      .responseType("arraybuffer");
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers["x-content-type-options"]).toBe("nosniff");
    expect((imgRes.body as Buffer).equals(fakePng)).toBe(true);

    // File văn bản rỗng 0 byte: tải thường 200 rỗng; gửi Range trả 416 bytes */0
    await fs.writeFile(path.join(ctx.downloadDir, "empty.txt"), "");
    const emptyOk = await request(ctx.app.server).get("/api/files/empty.txt").set(ctx.auth);
    expect(emptyOk.status).toBe(200);
    expect(emptyOk.text).toBe("");
    const emptyRange = await request(ctx.app.server)
      .get("/api/files/empty.txt")
      .set(ctx.auth)
      .set("Range", "bytes=0-65535");
    expect(emptyRange.status).toBe(416);
    expect(parseContentRangeTotal(emptyRange.headers["content-range"] ?? null)).toBe(0);

    // Path traversal vẫn bị chặn
    const traversal = await request(ctx.app.server)
      .get(`/api/files/${encodeURIComponent("../../etc/passwd")}`)
      .set(ctx.auth)
      .set("Range", "bytes=0-65535");
    expect([400, 404]).toContain(traversal.status);

    // Log tuyệt đối không lộ Bearer token
    expect(logs.raw()).not.toContain(ctx.token);
  });

  it("POST /api/pairing/create trả ttlMs khớp cấu hình PIN TTL và giữ chỉ localhost", async () => {
    const base = await makeApp({ pinTtlMs: 45_000 });
    ctx = { ...base, token: "", deviceId: "", auth: { Authorization: "" } };

    const created = await request(base.app.server).post("/api/pairing/create").send({});
    expect(created.status).toBe(200);
    expect(created.body.data.ttlMs).toBe(45_000);
    expect(typeof created.body.data.expiresAt).toBe("number");
    expect(created.body.data.pin).toMatch(/^\d{6}$/);

    const remote = await base.app.inject({
      method: "POST",
      url: "/api/pairing/create",
      remoteAddress: "192.168.1.88",
      payload: {},
    });
    expect(remote.statusCode).toBe(403);
  });
});

describe("tiện ích xem trước file (preview.ts)", () => {
  it("phân loại đúng ảnh bitmap an toàn, văn bản (.txt/.md/.json/.log) và bỏ qua file khác/SVG/HEIC", () => {
    expect(getFileExtension("IMG_001.JPG")).toBe(".jpg");
    expect(getFileExtension("dir/sub/notes.MD")).toBe(".md");
    expect(getFileExtension(".gitignore")).toBe("");
    expect(getFileExtension("README")).toBe("");

    for (const img of ["a.jpg", "b.JPEG", "c.png", "d.gif", "e.webp", "f.bmp", "g.avif", "h.ico"]) {
      expect(getPreviewKind(img), img).toBe("image");
      expect(getPreviewImageMime(img), img).toMatch(/^image\//);
    }
    for (const txt of ["note.txt", "README.md", "config.JSON", "server.Log"]) {
      expect(getPreviewKind(txt), txt).toBe("text");
      expect(getPreviewImageMime(txt), txt).toBeNull();
    }
    for (const other of ["vector.svg", "photo.heic", "clip.mp4", "doc.pdf", "archive.zip", "data.bin"]) {
      expect(getPreviewKind(other), other).toBe("none");
      expect(getPreviewImageMime(other), other).toBeNull();
    }
  });

  it("decodeTextPreviewBytes cắt đúng 64KB và bỏ ký tự UTF-8 cụt ở cuối", () => {
    // Ký tự 'ế' trong UTF-8 gồm 3 byte (0xe1 0xba 0xbf); cắt ngay sau byte đầu -> không để lại \uFFFD
    const full = Buffer.from("Tiếng Việt", "utf8");
    const cut = new Uint8Array(full.subarray(0, 3)); // 'T', 'i', 0xe1 (byte đầu của 'ế')
    const decoded = decodeTextPreviewBytes(cut, full.byteLength, 3);
    expect(decoded.truncated).toBe(true);
    expect(decoded.shownBytes).toBe(3);
    expect(decoded.totalBytes).toBe(full.byteLength);
    expect(decoded.text).toBe("Ti");

    const small = Buffer.from('{"ok":true}', "utf8");
    const smallRes = decodeTextPreviewBytes(new Uint8Array(small), small.byteLength);
    expect(smallRes.truncated).toBe(false);
    expect(smallRes.text).toBe('{"ok":true}');

    expect(parseContentRangeTotal("bytes 0-65535/120000")).toBe(120000);
    expect(parseContentRangeTotal("bytes */0")).toBe(0);
    expect(parseContentRangeTotal("bytes 0-10/*")).toBeNull();
    expect(parseContentRangeTotal(null)).toBeNull();
  });
});

describe("lịch sử truyền localStorage (history.ts)", () => {
  it("lưu đúng metadata, giới hạn 100 mục, không lưu nội dung file/clipboard, xóa sạch được", () => {
    const storage = createMemoryStorage();
    expect(loadTransferHistory(storage)).toEqual([]);

    for (let i = 1; i <= 105; i += 1) {
      appendTransferHistory(
        {
          fileName: `file-${i}.jpg`,
          direction: i % 2 === 0 ? "download" : "upload",
          size: i * 1024,
          status: i % 3 === 0 ? "cancelled" : i % 5 === 0 ? "error" : "done",
          at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
        },
        storage,
      );
    }

    const loaded = loadTransferHistory(storage);
    expect(loaded).toHaveLength(MAX_TRANSFER_HISTORY);
    expect(loaded[0]?.fileName).toBe("file-105.jpg");
    expect(loaded[99]?.fileName).toBe("file-6.jpg");

    // Kiểm tra bản ghi chỉ giữ đúng 6 trường allow-list (loại bỏ mọi trường nội dung thừa)
    const dirtyRaw = [
      {
        id: "x1",
        fileName: "secret.txt",
        direction: "upload",
        size: 42,
        at: "2026-12-22T00:00:00.000Z",
        status: "done",
        content: "NOI-DUNG-BI-MAT",
        clipboard: "CLIPBOARD-SECRET",
        token: "TOKEN-SECRET",
      },
      { fileName: "", direction: "upload", size: 1, at: "2026-12-22T00:00:00.000Z", status: "done" },
      { fileName: "bad-dir.txt", direction: "sideways", size: 1, at: "x", status: "done" },
      null,
    ];
    const sanitized = sanitizeHistoryEntries(dirtyRaw);
    expect(sanitized).toHaveLength(1);
    expect(Object.keys(sanitized[0]!).sort()).toEqual([
      "at",
      "direction",
      "fileName",
      "id",
      "size",
      "status",
    ]);
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("NOI-DUNG-BI-MAT");
    expect(serialized).not.toContain("CLIPBOARD-SECRET");
    expect(serialized).not.toContain("TOKEN-SECRET");

    // Xóa lịch sử
    clearTransferHistory(storage);
    expect(storage.getItem(TRANSFER_HISTORY_KEY)).toBeNull();
    expect(loadTransferHistory(storage)).toEqual([]);
  });

  it("chịu lỗi JSON hỏng hoặc storage bị chặn mà không ném ngoại lệ", () => {
    const broken = createMemoryStorage();
    broken.setItem(TRANSFER_HISTORY_KEY, "{not-valid-json");
    expect(loadTransferHistory(broken)).toEqual([]);

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(loadTransferHistory(throwingStorage)).toEqual([]);
    const list = appendTransferHistory(
      { fileName: "a.bin", direction: "upload", size: 10, status: "done" },
      throwingStorage,
    );
    expect(list).toHaveLength(1);
    expect(() => clearTransferHistory(throwingStorage)).not.toThrow();
  });
});

describe("UX ghép đôi đếm ngược PIN (pairing.ts)", () => {
  it("tính đúng giây còn lại, phần trăm, trạng thái sắp hết hạn và đã hết hạn", () => {
    const now = 1_700_000_000_000;
    const full = getPairingCountdown(now + 60_000, now, 60_000);
    expect(full).toEqual({
      remainingSec: 60,
      totalSec: 60,
      progressPct: 100,
      isExpired: false,
      isUrgent: false,
      formatted: "01:00",
    });

    const urgent = getPairingCountdown(now + 12_200, now, 60_000);
    expect(urgent?.remainingSec).toBe(13);
    expect(urgent?.isUrgent).toBe(true);
    expect(urgent?.isExpired).toBe(false);
    expect(urgent?.formatted).toBe("00:13");

    const expired = getPairingCountdown(now - 500, now, 60_000);
    expect(expired).toEqual({
      remainingSec: 0,
      totalSec: 60,
      progressPct: 0,
      isExpired: true,
      isUrgent: false,
      formatted: "00:00",
    });

    expect(getPairingCountdown(undefined, now)).toBeNull();
    expect(getPairingCountdown("not-a-date", now)).toBeNull();
    expect(formatCountdownClock(125)).toBe("02:05");

    expect(isExpiredPinError("PIN đã hết hạn, tạo PIN mới trên PC")).toBe(true);
    expect(isExpiredPinError("Sai PIN quá 5 lần, PIN đã bị hủy")).toBe(true);
    expect(isExpiredPinError("PIN không đúng")).toBe(false);
  });
});

describe("phím tắt desktop (shortcuts.ts)", () => {
  it("nhận diện đúng '/', Ctrl/Cmd+K, Esc và không cướp phím '/' khi đang nhập liệu", () => {
    expect(isEditableTarget({ tagName: "INPUT" })).toBe(true);
    expect(isEditableTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isEditableTarget({ tagName: "SELECT" })).toBe(true);
    expect(isEditableTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isEditableTarget({ tagName: "DIV" })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);

    // "/" ngoài ô nhập -> focus tìm clipboard
    expect(matchDesktopShortcut({ key: "/", target: { tagName: "BODY" } }, { hasOpenModal: false })).toBe(
      "focus-clipboard-search",
    );
    // "/" trong ô nhập -> không cướp phím
    expect(matchDesktopShortcut({ key: "/", target: { tagName: "INPUT" } }, { hasOpenModal: false })).toBeNull();
    expect(matchDesktopShortcut({ key: "/", target: { tagName: "TEXTAREA" } }, { hasOpenModal: false })).toBeNull();
    // "/" khi đang mở lightbox -> không cướp
    expect(matchDesktopShortcut({ key: "/", target: { tagName: "BODY" } }, { hasOpenModal: true })).toBeNull();

    // Ctrl+K / Cmd+K focus tìm clipboard kể cả khi đang ở ô nhập (nếu không mở modal)
    expect(
      matchDesktopShortcut({ key: "k", ctrlKey: true, target: { tagName: "TEXTAREA" } }, { hasOpenModal: false }),
    ).toBe("focus-clipboard-search");
    expect(
      matchDesktopShortcut({ key: "K", metaKey: true, target: { tagName: "BODY" } }, { hasOpenModal: false }),
    ).toBe("focus-clipboard-search");
    expect(
      matchDesktopShortcut({ key: "k", ctrlKey: true, altKey: true }, { hasOpenModal: false }),
    ).toBeNull();
    expect(
      matchDesktopShortcut({ key: "k", ctrlKey: true }, { hasOpenModal: true }),
    ).toBeNull();

    // Esc đóng lightbox/modal khi đang mở
    expect(matchDesktopShortcut({ key: "Escape" }, { hasOpenModal: true })).toBe("close-modal");
    expect(matchDesktopShortcut({ key: "Escape" }, { hasOpenModal: false })).toBeNull();
  });
});
