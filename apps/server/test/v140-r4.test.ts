// Vòng r4 (Muse Spark viết; Neon/Claude Antigravity hết quota): gửi thư mục từ web
// (webkitdirectory + kéo-thả thư mục) giữ cấu trúc tương đối, chống traversal/symlink,
// trần số file/tổng dung lượng ép ở server theo batch, tiến trình + receipt từng file,
// khách QR vẫn giữ giới hạn cũ. Máy thật (Dell/iPhone/Android) chưa đo.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { parseFolderRelativePath } from "../src/folder.js";
import {
  collectDroppedEntries,
  planFolderUpload,
  type FolderFileEntry,
} from "../../web/src/folder.js";
import { fileResumeFingerprint } from "../../web/src/upload-resume.js";
import { makePairedApp, pairDevice, type TestContext } from "./helpers.js";

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

async function createBatch(
  c: TestContext,
  rootName: string,
  fileCount: number,
  totalBytes: number,
): Promise<string> {
  const res = await request(c.app.server)
    .post("/api/folder-uploads")
    .set(c.auth)
    .send({ rootName, fileCount, totalBytes });
  expect(res.status).toBe(200);
  expect(res.body.data.limits).toEqual({
    maxFiles: 500,
    maxTotalBytes: 8 * 1024 * 1024 * 1024,
    maxPathSegments: 8,
  });
  return res.body.data.batchId as string;
}

async function uploadFolderFile(
  c: TestContext,
  batchId: string,
  relativePath: string,
  content: string,
) {
  const payload = Buffer.from(content);
  const filename = relativePath.split("/").pop()!;
  const init = await request(c.app.server)
    .post("/api/uploads/init")
    .set(c.auth)
    .send({ filename, relativePath, folderBatchId: batchId, size: payload.length });
  expect(init.status).toBe(200);
  const uploadId = init.body.data.uploadId as string;
  const chunk = await request(c.app.server)
    .put(`/api/uploads/${uploadId}/chunk`)
    .set(c.auth)
    .set("Content-Type", "application/octet-stream")
    .set("X-Chunk-Offset", "0")
    .send(payload);
  expect(chunk.status).toBe(200);
  const complete = await request(c.app.server)
    .post(`/api/uploads/${uploadId}/complete`)
    .set(c.auth)
    .send({});
  return complete;
}

function fakeEntry(relativePath: string, size = 3): FolderFileEntry {
  const name = relativePath.split("/").pop()!;
  return { file: { name, size } as File, relativePath };
}

describe("r4 — parseFolderRelativePath: chống traversal/tên cấm Windows/độ sâu", () => {
  it("đường dẫn hợp lệ lồng nhau + tiếng Việt", () => {
    expect(parseFolderRelativePath("Dự án/ảnh/thu-muc-con/a.txt", "a.txt")).toEqual({
      relativePath: "Dự án/ảnh/thu-muc-con/a.txt",
      dirSegments: ["Dự án", "ảnh", "thu-muc-con"],
      fileName: "a.txt",
    });
    // Đúng trần 8 đoạn vẫn hợp lệ.
    expect(parseFolderRelativePath("G/a/b/c/d/e/f/g.txt", "g.txt")).not.toBeNull();
  });

  it("chặn traversal, tuyệt đối, ổ đĩa, backslash, tên dành riêng, lệch tên file", () => {
    const bad: [string, string][] = [
      ["../evil.txt", "evil.txt"],
      ["Goc/../../evil.txt", "evil.txt"],
      ["Goc/../evil.txt", "evil.txt"],
      ["/etc/passwd", "passwd"],
      ["C:/Windows/evil.txt", "evil.txt"],
      ["Goc\\con\\evil.txt", "evil.txt"],
      ["Goc/CON.txt", "CON.txt"],
      ["Goc/con.txt.", "con.txt."],
      ["Goc/a<b>.txt", "a<b>.txt"],
      ["Goc//a.txt", "a.txt"],
      ["a.txt", "a.txt"], // thiếu thư mục gốc
      ["G/a/b/c/d/e/f/g/h.txt", "h.txt"], // 9 đoạn > trần 8
      ["Goc/a.txt", "b.txt"], // đoạn cuối lệch filename khai báo
      [`Goc/${"x".repeat(201)}.txt`, `${"x".repeat(201)}.txt`],
    ];
    for (const [rel, name] of bad) {
      expect(parseFolderRelativePath(rel, name), rel).toBeNull();
    }
    expect(parseFolderRelativePath(undefined, "a.txt")).toBeNull();
    expect(parseFolderRelativePath(42, "a.txt")).toBeNull();
  });
});

describe("r4 — planFolderUpload phía web: trần rõ ràng, không cắt bớt im lặng", () => {
  it("giữ cấu trúc, bỏ trùng đường dẫn, loại file tên không an toàn kèm lý do", () => {
    const plan = planFolderUpload([
      fakeEntry("Goc/a.txt"),
      fakeEntry("Goc/thu-muc-con/a.txt"),
      fakeEntry("Goc/a.txt"), // trùng đúng đường dẫn
      fakeEntry("Goc/CON.txt"),
      fakeEntry("Goc/sau.txt"),
    ]);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.rootName).toBe("Goc");
    expect(plan.entries.map((e) => e.relativePath)).toEqual([
      "Goc/a.txt",
      "Goc/thu-muc-con/a.txt",
      "Goc/sau.txt",
    ]);
    expect(plan.duplicateCount).toBe(1);
    expect(plan.rejected).toHaveLength(1);
    expect(plan.rejected[0]?.relativePath).toBe("Goc/CON.txt");
    expect(plan.totalBytes).toBe(9);
  });

  it("vượt 500 file / vượt 8 GB / nhiều thư mục gốc -> từ chối cả thư mục", () => {
    const many = Array.from({ length: 501 }, (_, i) => fakeEntry(`Goc/f${i}.txt`, 1));
    const overCount = planFolderUpload(many);
    expect(overCount.ok).toBe(false);
    if (!overCount.ok) expect(overCount.error).toContain("500");

    const huge = planFolderUpload([
      fakeEntry("Goc/a.bin", 4 * 1024 * 1024 * 1024),
      fakeEntry("Goc/b.bin", 4 * 1024 * 1024 * 1024),
      fakeEntry("Goc/c.bin", 1),
    ]);
    expect(huge.ok).toBe(false);
    if (!huge.ok) expect(huge.error).toContain("8 GB");

    const twoRoots = planFolderUpload([fakeEntry("Mot/a.txt"), fakeEntry("Hai/b.txt")]);
    expect(twoRoots.ok).toBe(false);
  });

  it("kéo-thả: duyệt cây thư mục qua webkitGetAsEntry, đọc hết các lô readEntries", async () => {
    const fileEntry = (fullPath: string) => ({
      isFile: true,
      isDirectory: false,
      name: fullPath.split("/").pop()!,
      fullPath,
      file: (ok: (f: File) => void) =>
        ok({ name: fullPath.split("/").pop()!, size: 1 } as File),
    });
    const dirEntry = (fullPath: string, batches: unknown[][]) => ({
      isFile: false,
      isDirectory: true,
      name: fullPath.split("/").pop()!,
      fullPath,
      createReader: () => {
        let i = 0;
        return {
          readEntries: (ok: (entries: never[]) => void) => ok((batches[i++] ?? []) as never[]),
        };
      },
    });
    const root = dirEntry("/Goc", [
      [fileEntry("/Goc/a.txt")],
      [dirEntry("/Goc/thu-muc-con", [[fileEntry("/Goc/thu-muc-con/b.txt")]])],
    ]);
    const dt = {
      items: [{ webkitGetAsEntry: () => root }],
      files: [],
    } as unknown as Parameters<typeof collectDroppedEntries>[0];
    const dropped = await collectDroppedEntries(dt);
    expect(dropped.sawDirectory).toBe(true);
    expect(dropped.truncated).toBe(false);
    expect(dropped.entries.map((e) => e.relativePath)).toEqual(["Goc/a.txt", "Goc/thu-muc-con/b.txt"]);
  });

  it("fingerprint nối tiếp phân biệt cùng tên file ở hai thư mục con", () => {
    const f = { name: "a.txt", size: 3, lastModified: 7 };
    expect(fileResumeFingerprint(f, "Goc/x/a.txt")).not.toBe(
      fileResumeFingerprint(f, "Goc/y/a.txt"),
    );
    expect(fileResumeFingerprint(f)).toBe("a.txt:3:7");
  });
});

describe("r4 — integration: giữ cấu trúc trên PC + receipt từng file", () => {
  it("gửi thư mục lồng nhau (kể cả trùng tên khác thư mục con), không rải theo loại/ngày", async () => {
    ctx = await makePairedApp();
    // Bật thư mục con theo loại + ngày: file thư mục vẫn phải giữ đúng cấu trúc gốc.
    const settings = await request(ctx.app.server)
      .put("/api/settings")
      .set(ctx.auth)
      .send({ inboxSubfolderByCategory: true, inboxSubfolderByDate: true });
    expect(settings.status).toBe(200);

    const files: [string, string][] = [
      ["Dự án/ghi-chu.txt", "goc"],
      ["Dự án/ảnh/anh.txt", "anh-con"],
      ["Dự án/tài liệu/ghi-chu.txt", "trung-ten-khac-thu-muc"],
    ];
    const total = files.reduce((s, [, c]) => s + Buffer.byteLength(c), 0);
    const batchId = await createBatch(ctx, "Dự án", files.length, total);

    for (const [rel, content] of files) {
      const complete = await uploadFolderFile(ctx, batchId, rel, content);
      expect(complete.status).toBe(200);
      // Receipt Đã lưu trên PC kèm đúng đường dẫn cấu trúc.
      expect(complete.body.data.receipt).toMatchObject({ saved: true, relativePath: rel });
      const onDisk = await fs.readFile(path.join(ctx.downloadDir, ...rel.split("/")), "utf8");
      expect(onDisk).toBe(content);
    }

    // Danh sách file + Hộp thư thấy đúng đường dẫn tương đối.
    const list = await request(ctx.app.server).get("/api/files").set(ctx.auth);
    const relPaths = (list.body.data as { relativePath: string }[]).map((f) => f.relativePath);
    for (const [rel] of files) expect(relPaths).toContain(rel);
    const inbox = await request(ctx.app.server).get("/api/inbox").set(ctx.auth);
    const inboxPaths = (inbox.body.data.items as { relativePath?: string }[]).map((i) => i.relativePath);
    for (const [rel] of files) expect(inboxPaths).toContain(rel);
  });

  it("trùng file có sẵn trên PC: giữ bản cũ, bản mới thêm hậu tố (1), receipt chỉ đúng chỗ", async () => {
    ctx = await makePairedApp();
    await fs.mkdir(path.join(ctx.downloadDir, "Goc"), { recursive: true });
    await fs.writeFile(path.join(ctx.downloadDir, "Goc", "a.txt"), "ban-cu");
    const batchId = await createBatch(ctx, "Goc", 1, 7);
    const complete = await uploadFolderFile(ctx, batchId, "Goc/a.txt", "ban-moi");
    expect(complete.status).toBe(200);
    expect(complete.body.data.receipt.relativePath).toBe("Goc/a (1).txt");
    expect(await fs.readFile(path.join(ctx.downloadDir, "Goc", "a.txt"), "utf8")).toBe("ban-cu");
    expect(await fs.readFile(path.join(ctx.downloadDir, "Goc", "a (1).txt"), "utf8")).toBe(
      "ban-moi",
    );
  });
});

describe("r4 — trần batch ép ở server + chống traversal/symlink đích", () => {
  it("khai báo vượt 500 file / 8 GB bị 413; init vượt khai báo bị chặn; retry không đếm đôi", async () => {
    ctx = await makePairedApp();
    const overFiles = await request(ctx.app.server)
      .post("/api/folder-uploads")
      .set(ctx.auth)
      .send({ rootName: "Goc", fileCount: 501, totalBytes: 10 });
    expect(overFiles.status).toBe(413);
    const overBytes = await request(ctx.app.server)
      .post("/api/folder-uploads")
      .set(ctx.auth)
      .send({ rootName: "Goc", fileCount: 1, totalBytes: 8 * 1024 * 1024 * 1024 + 1 });
    expect(overBytes.status).toBe(413);
    const badRoot = await request(ctx.app.server)
      .post("/api/folder-uploads")
      .set(ctx.auth)
      .send({ rootName: "../Goc", fileCount: 1, totalBytes: 1 });
    expect(badRoot.status).toBe(400);

    const batchId = await createBatch(ctx, "Goc", 1, 3);
    const initBody = {
      filename: "a.txt",
      relativePath: "Goc/a.txt",
      folderBatchId: batchId,
      size: 3,
    };
    const first = await request(ctx.app.server).post("/api/uploads/init").set(ctx.auth).send(initBody);
    expect(first.status).toBe(200);
    // Retry init cùng file cùng size (đứt mạng lúc init) không đếm đôi.
    const retry = await request(ctx.app.server).post("/api/uploads/init").set(ctx.auth).send(initBody);
    expect(retry.status).toBe(200);
    // File thứ hai vượt khai báo 1 file -> 413.
    const extra = await request(ctx.app.server)
      .post("/api/uploads/init")
      .set(ctx.auth)
      .send({ filename: "b.txt", relativePath: "Goc/b.txt", folderBatchId: batchId, size: 1 });
    expect(extra.status).toBe(413);
    // Cùng đường dẫn khác kích thước -> 409 xung đột.
    const conflict = await request(ctx.app.server)
      .post("/api/uploads/init")
      .set(ctx.auth)
      .send({ ...initBody, size: 4 });
    expect(conflict.status).toBe(409);
    // File ngoài thư mục gốc đã khai -> 400.
    const wrongRoot = await request(ctx.app.server)
      .post("/api/uploads/init")
      .set(ctx.auth)
      .send({ filename: "a.txt", relativePath: "Khac/a.txt", folderBatchId: batchId, size: 3 });
    expect(wrongRoot.status).toBe(400);
    // Batch của thiết bị khác -> 403.
    const other = await pairDevice(ctx.app, "Máy khác");
    const foreign = await request(ctx.app.server)
      .post("/api/uploads/init")
      .set(other.auth)
      .send(initBody);
    expect(foreign.status).toBe(403);
    // Batch không tồn tại (server vừa khởi động lại) -> 404 rõ ràng.
    const missing = await request(ctx.app.server)
      .post("/api/uploads/init")
      .set(ctx.auth)
      .send({ ...initBody, folderBatchId: "00000000-0000-4000-8000-000000000000" });
    expect(missing.status).toBe(404);
  });

  it("init traversal bị 400 và không tạo file ngoài thư mục AirBridge", async () => {
    ctx = await makePairedApp();
    const batchId = await createBatch(ctx, "Goc", 5, 100);
    for (const rel of ["Goc/../../evil.txt", "../evil.txt", "/tmp/evil.txt", "Goc\\evil.txt"]) {
      const res = await request(ctx.app.server)
        .post("/api/uploads/init")
        .set(ctx.auth)
        .send({ filename: "evil.txt", relativePath: rel, folderBatchId: batchId, size: 1 });
      expect(res.status, rel).toBe(400);
    }
    const names = await fs.readdir(ctx.downloadDir).catch(() => [] as string[]);
    expect(names).not.toContain("evil.txt");
  });

  it("symlink có sẵn ở thư mục đích bị chặn 409, không ghi ra ngoài; gỡ symlink gửi lại được", async () => {
    ctx = await makePairedApp();
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-outside-"));
    try {
      await fs.mkdir(ctx.downloadDir, { recursive: true });
      await fs.symlink(outside, path.join(ctx.downloadDir, "Goc"), "dir");
      const batchId = await createBatch(ctx, "Goc", 1, 5);
      const blocked = await uploadFolderFile(ctx, batchId, "Goc/a.txt", "hello");
      expect(blocked.status).toBe(409);
      expect(await fs.readdir(outside)).toEqual([]);

      // Gỡ symlink, gửi lại cùng file (batch giữ chỗ cũ, không đếm đôi) -> lưu đúng cấu trúc.
      await fs.rm(path.join(ctx.downloadDir, "Goc"));
      const ok = await uploadFolderFile(ctx, batchId, "Goc/a.txt", "hello");
      expect(ok.status).toBe(200);
      expect(ok.body.data.receipt).toMatchObject({ saved: true, relativePath: "Goc/a.txt" });
      expect(await fs.readFile(path.join(ctx.downloadDir, "Goc", "a.txt"), "utf8")).toBe("hello");
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});

describe("r4 — khách QR vẫn bị giới hạn cũ, không gửi được thư mục", () => {
  it("token khách gọi /api/folder-uploads bị 403; upload khách traversal bị 400; chưa ghép bị 401", async () => {
    ctx = await makePairedApp();
    const unauth = await request(ctx.app.server)
      .post("/api/folder-uploads")
      .send({ rootName: "Goc", fileCount: 1, totalBytes: 1 });
    expect(unauth.status).toBe(401);

    const session = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Khách r4" });
    expect(session.status).toBe(200);
    const guestToken = session.body.data.token as string;

    const guestBatch = await request(ctx.app.server)
      .post("/api/folder-uploads")
      .set("X-Guest-Token", guestToken)
      .send({ rootName: "Goc", fileCount: 1, totalBytes: 1 });
    expect(guestBatch.status).toBe(403);

    // Raw multipart: superagent tự cắt basename phía client nên phải gửi tay để filename còn dấu '/'.
    const boundary = "----GuestFolderBoundary";
    const guestTraversal = await ctx.app.inject({
      method: "POST",
      url: "/api/guest/public/upload",
      headers: {
        "x-guest-token": guestToken,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload:
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="Goc/evil.txt"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\nx\r\n--${boundary}--\r\n`,
    });
    expect(guestTraversal.statusCode).toBe(400);

    // Giới hạn phiên khách mặc định không đổi.
    const info = await request(ctx.app.server)
      .get("/api/guest/public/info")
      .set("X-Guest-Token", guestToken);
    expect(info.status).toBe(200);
    expect(info.body.data.limits.maxFiles).toBe(10);
    expect(info.body.data.limits.maxFileBytes).toBe(50 * 1024 * 1024);
    expect(info.body.data.limits.maxTotalBytes).toBe(200 * 1024 * 1024);
  });
});
