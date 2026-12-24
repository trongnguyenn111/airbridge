// Round B: Tải nhiều file đã chọn trong Hộp thư PC dưới dạng file ZIP
// (endpoint paired/localhost only, guest 403, stream phương thức STORE thuần Node + CRC32,
// khử trùng tên file, kiểm tra traversal/symlink, UI web dùng chung chế độ chọn).
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import type { InboxItem } from "@airbridge/shared";
import { createApp } from "../src/app.js";
import {
  crc32,
  createStoreZipStream,
  dedupeZipEntryNames,
  sanitizeZipEntryName,
} from "../src/zip-stream.js";
import { FakeAdapter, pairDevice } from "./helpers.js";

const webSrc = join(dirname(fileURLToPath(import.meta.url)), "../../web/src");

interface ParsedZipEntry {
  name: string;
  flags: number;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  data: Buffer;
}

/** Parser kiểm chứng nghiêm ngặt cấu trúc PKZIP (EOCD -> Central Directory -> Local Header -> Data Descriptor). */
function parseAndVerifyStoreZip(buf: Buffer): ParsedZipEntry[] {
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  expect(eocdOffset).toBeGreaterThanOrEqual(0);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  expect(cdOffset + cdSize).toBe(eocdOffset);

  const entries: ParsedZipEntry[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    expect(buf.readUInt32LE(cursor)).toBe(0x02014b50);
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const cdCrc = buf.readUInt32LE(cursor + 16);
    const cdCompSize = buf.readUInt32LE(cursor + 20);
    const cdUncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    // Kiểm tra Local File Header tương ứng
    expect(buf.readUInt32LE(localOffset)).toBe(0x04034b50);
    expect(buf.readUInt16LE(localOffset + 6)).toBe(flags);
    expect(buf.readUInt16LE(localOffset + 8)).toBe(method);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const localName = buf
      .subarray(localOffset + 30, localOffset + 30 + localNameLen)
      .toString("utf8");
    expect(localName).toBe(name);

    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + cdUncompSize;
    const data = buf.subarray(dataStart, dataEnd);

    // Bit 3 data descriptor phải khớp CRC32 & kích thước
    if ((flags & 0x0008) !== 0) {
      expect(buf.readUInt32LE(dataEnd)).toBe(0x08074b50);
      expect(buf.readUInt32LE(dataEnd + 4)).toBe(cdCrc);
      expect(buf.readUInt32LE(dataEnd + 8)).toBe(cdCompSize);
      expect(buf.readUInt32LE(dataEnd + 12)).toBe(cdUncompSize);
    }

    expect(method).toBe(0); // STORE
    expect(cdCompSize).toBe(cdUncompSize);
    expect(crc32(data)).toBe(cdCrc);

    entries.push({
      name,
      flags,
      method,
      crc32: cdCrc,
      compressedSize: cdCompSize,
      uncompressedSize: cdUncompSize,
      data: Buffer.from(data),
    });
  }
  expect(cursor).toBe(cdOffset + cdSize);
  return entries;
}

describe("Round B: CRC32, khử trùng tên & stream ZIP", () => {
  it("crc32 khớp chuẩn IEEE 802.3 và tính tăng dần theo chunk", () => {
    expect(crc32(Buffer.alloc(0))).toBe(0x00000000);
    const vec = Buffer.from("123456789", "ascii");
    expect(crc32(vec)).toBe(0xcbf43926);

    // Tăng dần qua nhiều đoạn phải bằng tính 1 lần
    const part1 = vec.subarray(0, 4);
    const part2 = vec.subarray(4);
    expect(crc32(part2, crc32(part1))).toBe(0xcbf43926);
  });

  it("sanitizeZipEntryName chống Zip Slip và dedupeZipEntryNames khử trùng tên", () => {
    expect(sanitizeZipEntryName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeZipEntryName("dir\\sub\\file.txt")).toBe("file.txt");
    expect(sanitizeZipEntryName("..")).toBe("file");
    expect(sanitizeZipEntryName("...hidden")).toBe("hidden");

    expect(
      dedupeZipEntryNames([
        "Ảnh đẹp.jpg",
        "Ảnh đẹp.jpg",
        "ảnh đẹp.JPG",
        "README",
        "README",
        "notes.txt",
      ]),
    ).toEqual([
      "Ảnh đẹp.jpg",
      "Ảnh đẹp (1).jpg",
      "ảnh đẹp (2).JPG",
      "README",
      "README (1)",
      "notes.txt",
    ]);
  });

  it("createStoreZipStream tạo ZIP đọc được bằng parser chuẩn kèm file rỗng và file lớn nhiều chunk", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-rb-zip-"));
    try {
      const f1 = path.join(dir, "empty.txt");
      const f2 = path.join(dir, "big.bin");
      const bigData = crypto.randomBytes(600 * 1024); // > 2 chunk 256 KiB
      await fs.writeFile(f1, "");
      await fs.writeFile(f2, bigData);

      const stream = createStoreZipStream([
        { name: "empty.txt", filePath: f1, mtime: new Date("2026-12-24T07:00:00Z"), size: 0 },
        { name: "big.bin", filePath: f2, mtime: new Date("2026-12-24T07:00:00Z"), size: bigData.length },
      ]);
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(Buffer.from(c as Uint8Array));
      const zipBuf = Buffer.concat(chunks);

      const parsed = parseAndVerifyStoreZip(zipBuf);
      expect(parsed.map((e) => e.name)).toEqual(["empty.txt", "big.bin"]);
      expect(parsed[0]!.data.length).toBe(0);
      expect(parsed[0]!.crc32).toBe(0);
      expect(parsed[1]!.data.equals(bigData)).toBe(true);
      expect(parsed[1]!.flags & 0x0800).toBe(0x0800); // UTF-8 flag
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("Round B: POST /api/inbox/zip auth, validation, traversal/symlink, dedupe", () => {
  let root: string | null = null;
  let app: Awaited<ReturnType<typeof createApp>> | null = null;

  afterEach(async () => {
    await app?.close();
    app = null;
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = null;
  });

  async function seedZipApp() {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-rb-api-"));
    const dataDir = path.join(root, "data");
    const downloadDir = path.join(root, "downloads");
    const outsideDir = path.join(root, "outside");
    await fs.mkdir(path.join(downloadDir, "Ảnh"), { recursive: true });
    await fs.mkdir(path.join(downloadDir, "Tài liệu"), { recursive: true });
    await fs.mkdir(path.join(downloadDir, "Ngày2"), { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });

    const imgBytes = Buffer.from("JPG_CONTENT_VIETNAMESE_1");
    const dupBytes = Buffer.from("JPG_CONTENT_SUBFOLDER_2");
    const pdfBytes = Buffer.from("%PDF-1.4\nhello-zip\n%%EOF");
    await fs.writeFile(path.join(downloadDir, "Ảnh", "Ảnh đẹp.jpg"), imgBytes);
    await fs.writeFile(path.join(downloadDir, "Ngày2", "Ảnh đẹp.jpg"), dupBytes);
    await fs.writeFile(path.join(downloadDir, "Tài liệu", "Báo cáo.pdf"), pdfBytes);
    await fs.writeFile(path.join(outsideDir, "secret.txt"), "TOP_SECRET");
    await fs.symlink(outsideDir, path.join(downloadDir, "link-out"));

    const seeded: InboxItem[] = [
      {
        id: "img1",
        kind: "file",
        title: "Ảnh đẹp.jpg",
        at: new Date().toISOString(),
        from: "iPhone",
        source: "upload",
        category: "images",
        relativePath: "Ảnh/Ảnh đẹp.jpg",
        size: imgBytes.length,
      },
      {
        id: "img2",
        kind: "file",
        title: "Ảnh đẹp.jpg",
        at: new Date().toISOString(),
        from: "iPhone",
        source: "upload",
        category: "images",
        relativePath: "Ngày2/Ảnh đẹp.jpg",
        size: dupBytes.length,
      },
      {
        id: "doc1",
        kind: "file",
        title: "Báo cáo.pdf",
        at: new Date().toISOString(),
        from: "iPhone",
        source: "upload",
        category: "documents",
        relativePath: "Tài liệu/Báo cáo.pdf",
        size: pdfBytes.length,
      },
      {
        id: "txt1",
        kind: "text",
        title: "Ghi chú",
        text: "text item",
        at: new Date().toISOString(),
        from: "iPhone",
        source: "inbox",
      },
      {
        id: "quar1",
        kind: "file",
        title: "bad.bin",
        at: new Date().toISOString(),
        from: "iPhone",
        source: "upload",
        quarantined: true,
      },
      {
        id: "trav1",
        kind: "file",
        title: "secret.txt",
        at: new Date().toISOString(),
        from: "iPhone",
        source: "upload",
        relativePath: "../outside/secret.txt",
      },
      {
        id: "sym1",
        kind: "file",
        title: "secret.txt",
        at: new Date().toISOString(),
        from: "iPhone",
        source: "upload",
        relativePath: "link-out/secret.txt",
      },
    ];
    await fs.writeFile(path.join(dataDir, "inbox.json"), JSON.stringify(seeded));

    app = await createApp({
      dataDir,
      downloadDir,
      adapter: new FakeAdapter(),
      clipboardPollMs: 0,
    });
    await app.ready();
    return { imgBytes, dupBytes, pdfBytes };
  }

  it("paired device và localhost tạo ZIP hợp lệ; unpaired 401, guest QR 403, origin lạ 403", async () => {
    const { imgBytes, dupBytes, pdfBytes } = await seedZipApp();
    const paired = await pairDevice(app!);

    const guestRes = await request(app!.server).post("/api/guest/sessions").send({ label: "zip" });
    expect(guestRes.status).toBe(200);
    const guestToken = guestRes.body.data.token as string;

    // 1. Unauthenticated LAN -> 401
    const unauth = await app!.inject({
      method: "POST",
      url: "/api/inbox/zip",
      remoteAddress: "192.168.1.40",
      payload: { ids: ["img1"] },
    });
    expect(unauth.statusCode).toBe(401);

    // 2. Guest QR -> 403
    const guestDeny = await app!.inject({
      method: "POST",
      url: "/api/inbox/zip",
      remoteAddress: "192.168.1.40",
      headers: { "x-guest-token": guestToken },
      payload: { ids: ["img1"] },
    });
    expect(guestDeny.statusCode).toBe(403);

    // 3. Cross-origin -> 403
    const originDeny = await app!.inject({
      method: "POST",
      url: "/api/inbox/zip",
      headers: { origin: "http://evil.example", host: "127.0.0.1:8765" },
      payload: { ids: ["img1"] },
    });
    expect(originDeny.statusCode).toBe(403);

    // 4. Localhost desktop -> 200 ZIP
    const localZip = await request(app!.server)
      .post("/api/inbox/zip")
      .send({ ids: ["img1", "doc1"] })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (d: Buffer) => chunks.push(d));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(localZip.status).toBe(200);
    expect(localZip.headers["content-type"]).toContain("application/zip");
    expect(localZip.headers["x-content-type-options"]).toBe("nosniff");
    const localEntries = parseAndVerifyStoreZip(localZip.body as Buffer);
    expect(localEntries.map((e) => e.name)).toEqual(["Ảnh đẹp.jpg", "Báo cáo.pdf"]);
    expect(localEntries[0]!.data.equals(imgBytes)).toBe(true);
    expect(localEntries[1]!.data.equals(pdfBytes)).toBe(true);

    // 5. Paired device + hỗn hợp: trùng id, trùng tên khác thư mục, unknown/text/quarantined/traversal/symlink bị bỏ qua
    const pairedZip = await app!.inject({
      method: "POST",
      url: "/api/inbox/zip",
      remoteAddress: "192.168.1.40",
      headers: paired.auth,
      payload: {
        ids: ["img1", "img2", "img1", "doc1", "unknown-id", "txt1", "quar1", "trav1", "sym1"],
      },
    });
    expect(pairedZip.statusCode).toBe(200);
    expect(pairedZip.headers["x-airbridge-zip-included"]).toBe("3");
    expect(pairedZip.headers["x-airbridge-zip-skipped"]).toBe("5");
    const pairedEntries = parseAndVerifyStoreZip(pairedZip.rawPayload);
    expect(pairedEntries.map((e) => e.name)).toEqual([
      "Ảnh đẹp.jpg",
      "Ảnh đẹp (1).jpg",
      "Báo cáo.pdf",
    ]);
    expect(pairedEntries[0]!.data.equals(imgBytes)).toBe(true);
    expect(pairedEntries[1]!.data.equals(dupBytes)).toBe(true);
    expect(pairedEntries[2]!.data.equals(pdfBytes)).toBe(true);
  });

  it("từ chối nhất quán danh sách sai (400) và toàn mục lạ/nguy hiểm/không phải file (404)", async () => {
    await seedZipApp();
    expect((await request(app!.server).post("/api/inbox/zip").send({})).status).toBe(400);
    expect((await request(app!.server).post("/api/inbox/zip").send({ ids: [] })).status).toBe(400);
    expect((await request(app!.server).post("/api/inbox/zip").send({ ids: [123] })).status).toBe(400);
    expect(
      (
        await request(app!.server)
          .post("/api/inbox/zip")
          .send({ ids: Array.from({ length: 301 }, (_, i) => `id-${i}`) })
      ).status,
    ).toBe(400);

    // Toàn bộ id lạ/chữ/cách ly/traversal/symlink -> 404 nhất quán
    const noneValid = await request(app!.server)
      .post("/api/inbox/zip")
      .send({ ids: ["unknown-id", "txt1", "quar1", "trav1", "sym1"] });
    expect(noneValid.status).toBe(404);
    expect(noneValid.body.skipped).toHaveLength(5);
  });

  it("Web UI dùng lại select mode để tải ZIP cùng lúc với xóa hàng loạt", () => {
    const inboxUi = readFileSync(join(webSrc, "components/SmartInboxSection.tsx"), "utf8");
    expect(inboxUi).toContain("onBulkDownloadZip");
    expect(inboxUi).toContain("inbox.downloadZip");
    expect(inboxUi).toContain("onBulkDelete");

    expect(readFileSync(join(webSrc, "components/MobileApp.tsx"), "utf8")).toContain(
      "onBulkDownloadZip={handleBulkDownloadZip}",
    );
    expect(readFileSync(join(webSrc, "components/DesktopApp.tsx"), "utf8")).toContain(
      "onBulkDownloadZip={handleBulkDownloadZip}",
    );
  });
});
