// Test v1.0.5: Hộp thư PC thông minh (6 loại, thư mục con theo loại/ngày, HEIC giữ/bỏ gốc,
// trùng SHA-256 không xóa, text/link + lưu .txt + chặn scheme xấu, path traversal & symlink,
// file thực thi gắn cảnh báo & không tự mở) và Điều khiển PC từ xa (allowlist, auth, validate,
// rate limit, audit log không lộ chữ gõ, chế độ mô phỏng Linux/dev).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  classifyFile,
  ensureSafeSubdir,
  formatLocalDateFolder,
  isSafePathSegment,
  resolveSafeRelativeFile,
} from "../src/inbox.js";
import type { LogStream } from "../src/logger.js";
import { PosixAdapter } from "../src/platform.js";
import { makePairedApp, type TestContext } from "./helpers.js";

const HEIC_FIXTURE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "sample.heic",
);

let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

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

describe("Hộp thư PC thông minh — phân loại 6 loại & thư mục con", () => {
  it("phân loại đủ 6 loại (Ảnh/Video/Tài liệu/Âm thanh/File nén/Khác) theo đuôi + MIME và lọc/tìm không dấu", async () => {
    ctx = await makePairedApp();

    // Kiểm tra unit classifyFile theo cả đuôi lẫn MIME dự phòng.
    expect(classifyFile("anh.png")).toMatchObject({ category: "images", categoryLabel: "Ảnh", dangerous: false });
    expect(classifyFile("khongduoi", "image/jpeg")).toMatchObject({ category: "images", categoryLabel: "Ảnh" });
    expect(classifyFile("clip.mov")).toMatchObject({ category: "videos", categoryLabel: "Video" });
    expect(classifyFile("khongduoi", "video/mp4")).toMatchObject({ category: "videos", categoryLabel: "Video" });
    expect(classifyFile("bao-cao.pdf")).toMatchObject({ category: "documents", categoryLabel: "Tài liệu" });
    expect(classifyFile("khongduoi", "application/pdf")).toMatchObject({ category: "documents" });
    expect(classifyFile("nhac.mp3")).toMatchObject({ category: "audio", categoryLabel: "Âm thanh" });
    expect(classifyFile("khongduoi", "audio/mpeg")).toMatchObject({ category: "audio" });
    expect(classifyFile("du-lieu.zip")).toMatchObject({ category: "archives", categoryLabel: "File nén" });
    expect(classifyFile("khongduoi", "application/zip")).toMatchObject({ category: "archives" });
    expect(classifyFile("firmware.bin", "application/octet-stream")).toMatchObject({
      category: "other",
      categoryLabel: "Khác",
      dangerous: false,
    });

    // Upload đủ 6 loại qua HTTP thật.
    const samples: [string, string, string, string][] = [
      ["hinh-chup.jpg", "image/jpeg", "images", "Ảnh"],
      ["quay-phim.mp4", "video/mp4", "videos", "Video"],
      ["tai-lieu-hop.pdf", "application/pdf", "documents", "Tài liệu"],
      ["ghi-am.m4a", "audio/mp4", "audio", "Âm thanh"],
      ["bo-anh.zip", "application/zip", "archives", "File nén"],
      ["tap-tin.bin", "application/octet-stream", "other", "Khác"],
    ];

    for (const [name, mime, expectedCat, expectedLabel] of samples) {
      const up = await request(ctx.app.server)
        .post("/api/upload")
        .set(ctx.auth)
        .attach("file", Buffer.from(`noi-dung-${name}`), { filename: name, contentType: mime });
      expect(up.status, name).toBe(200);
      expect(up.body.data.files[0]).toMatchObject({
        name,
        category: expectedCat,
        categoryLabel: expectedLabel,
      });
    }

    const all = await request(ctx.app.server).get("/api/inbox").set(ctx.auth);
    expect(all.status).toBe(200);
    expect(all.body.data.items).toHaveLength(6);

    for (const [name, , cat] of samples) {
      const filtered = await request(ctx.app.server)
        .get(`/api/inbox?filter=${cat}`)
        .set(ctx.auth);
      expect(filtered.status, cat).toBe(200);
      expect(filtered.body.data.items).toHaveLength(1);
      expect(filtered.body.data.items[0].title).toBe(name);
    }

    // Tìm kiếm tiếng Việt không dấu theo tên nhóm "tai lieu" hoặc tên file.
    const searchRes = await request(ctx.app.server)
      .get(`/api/inbox?q=${encodeURIComponent("tai lieu")}`)
      .set(ctx.auth);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.items).toHaveLength(1);
    expect(searchRes.body.data.items[0].title).toBe("tai-lieu-hop.pdf");
  });

  it("thư mục con theo loại và theo ngày YYYY-MM-DD lưu đúng đường dẫn thật và tải/mở an toàn", async () => {
    ctx = await makePairedApp();
    const put = await request(ctx.app.server)
      .put("/api/settings")
      .send({ inboxSubfolderByCategory: true, inboxSubfolderByDate: true });
    expect(put.status).toBe(200);

    const today = formatLocalDateFolder();
    const imgBytes = crypto.randomBytes(4096);
    const up = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", imgBytes, { filename: "bien-dep.png", contentType: "image/png" });
    expect(up.status).toBe(200);

    const savedFile = up.body.data.files[0] as {
      name: string;
      relativePath: string;
      inboxId: string;
      category: string;
    };
    expect(savedFile.relativePath).toBe(`Ảnh/${today}/bien-dep.png`);
    expect(savedFile.category).toBe("images");

    const diskPath = path.join(ctx.downloadDir, "Ảnh", today, "bien-dep.png");
    const onDisk = await fs.readFile(diskPath);
    expect(onDisk.equals(imgBytes)).toBe(true);

    // Tải lại qua /api/inbox/:id/download khớp từng byte và hỗ trợ Range.
    const dl = await request(ctx.app.server)
      .get(`/api/inbox/${savedFile.inboxId}/download`)
      .set(ctx.auth)
      .responseType("arraybuffer");
    expect(dl.status).toBe(200);
    expect((dl.body as Buffer).equals(imgBytes)).toBe(true);

    const rangeDl = await request(ctx.app.server)
      .get(`/api/inbox/${savedFile.inboxId}/download`)
      .set(ctx.auth)
      .set("Range", "bytes=0-127")
      .responseType("arraybuffer");
    expect(rangeDl.status).toBe(206);
    expect((rangeDl.body as Buffer).equals(imgBytes.subarray(0, 128))).toBe(true);

    // Mở file và mở thư mục trên PC đi qua adapter với đường dẫn nằm trong downloadDir.
    const openFileRes = await request(ctx.app.server)
      .post(`/api/inbox/${savedFile.inboxId}/open`)
      .set(ctx.auth)
      .send({});
    expect(openFileRes.status).toBe(200);
    expect(ctx.adapter.openedFiles).toEqual([diskPath]);

    const openDirRes = await request(ctx.app.server)
      .post(`/api/inbox/${savedFile.inboxId}/open-folder`)
      .set(ctx.auth)
      .send({});
    expect(openDirRes.status).toBe(200);
    expect(ctx.adapter.openedFolders).toEqual([path.dirname(diskPath)]);
  });

  it("HEIC -> JPG với tùy chọn không giữ bản gốc (heicKeepOriginal=false) chỉ xóa gốc khi chuyển thành công, lỗi vẫn giữ gốc", async () => {
    ctx = await makePairedApp();
    await request(ctx.app.server)
      .put("/api/settings")
      .send({ heicConvert: true, heicKeepOriginal: false });

    const heic = await fs.readFile(HEIC_FIXTURE);
    const okUp = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", heic, "khong-giu-goc.heic");
    expect(okUp.status).toBe(200);
    expect(okUp.body.data.files).toHaveLength(1);
    expect(okUp.body.data.files[0]).toMatchObject({
      name: "khong-giu-goc.jpg",
      convertedFrom: "khong-giu-goc.heic",
      heicStatus: "converted-removed-original",
    });
    const onDiskAfterOk = await fs.readdir(ctx.downloadDir);
    expect(onDiskAfterOk).toEqual(["khong-giu-goc.jpg"]);

    // HEIC hỏng: dù heicKeepOriginal=false vẫn PHẢI giữ lại file gốc.
    const badUp = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("du-lieu-heic-hong"), "loi-heic.heic");
    expect(badUp.status).toBe(200);
    expect(badUp.body.data.files[0]).toMatchObject({
      name: "loi-heic.heic",
      heicStatus: "failed",
    });
    expect(badUp.body.data.files[0].conversionError).toBeTruthy();
    const onDiskAfterBad = (await fs.readdir(ctx.downloadDir)).sort();
    expect(onDiskAfterBad).toEqual(["khong-giu-goc.jpg", "loi-heic.heic"]);
  });
});

describe("Hộp thư PC thông minh — trùng SHA-256, link/text, path traversal & file thực thi", () => {
  it("phát hiện trùng SHA-256: gắn nhãn trùng với tên file gốc, KHÔNG xóa hay ghi đè file người dùng", async () => {
    ctx = await makePairedApp();
    const payload = Buffer.from("Nội dung hợp đồng quan trọng 2026 - AirBridge");
    const expectedHash = crypto.createHash("sha256").update(payload).digest("hex");

    const up1 = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", payload, "hop-dong.txt");
    expect(up1.status).toBe(200);
    expect(up1.body.data.files[0].sha256).toBe(expectedHash);
    expect(up1.body.data.files[0].isDuplicate).toBeUndefined();

    // Gửi file tên khác nhưng cùng nội dung -> báo trùng với hop-dong.txt, cả 2 file đều còn trên đĩa.
    const up2 = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", payload, "ban-sao-hop-dong.txt");
    expect(up2.status).toBe(200);
    expect(up2.body.data.files[0]).toMatchObject({
      name: "ban-sao-hop-dong.txt",
      sha256: expectedHash,
      isDuplicate: true,
      duplicateOf: "hop-dong.txt",
    });

    // Gửi tiếp trùng tên -> đổi tên hậu tố + vẫn giữ tất cả các bản trên đĩa.
    const up3 = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", payload, "hop-dong.txt");
    expect(up3.status).toBe(200);
    expect(up3.body.data.files[0].name).toBe("hop-dong (1).txt");
    expect(up3.body.data.files[0].isDuplicate).toBe(true);

    const onDisk = (await fs.readdir(ctx.downloadDir)).sort();
    expect(onDisk).toEqual(["ban-sao-hop-dong.txt", "hop-dong (1).txt", "hop-dong.txt"]);
    for (const file of onDisk) {
      const content = await fs.readFile(path.join(ctx.downloadDir, file));
      expect(content.equals(payload)).toBe(true);
    }

    const dups = await request(ctx.app.server)
      .get("/api/inbox?filter=duplicates")
      .set(ctx.auth);
    expect(dups.status).toBe(200);
    expect(dups.body.data.items).toHaveLength(2);
  });

  it("link http/https ok (mặc định không tự mở), javascript:/file: bị chặn, lưu đoạn chữ thành .txt trong Văn bản", async () => {
    ctx = await makePairedApp();

    // 1. Link https gửi vào Inbox: mặc định inboxAutoOpenLinks=false -> KHÔNG tự mở.
    const linkRes = await request(ctx.app.server)
      .post("/api/inbox/text")
      .set(ctx.auth)
      .send({ text: "https://example.com/airbridge" });
    expect(linkRes.status).toBe(200);
    expect(linkRes.body.data).toMatchObject({
      kind: "link",
      url: "https://example.com/airbridge",
      linkSafety: "safe",
    });
    expect(linkRes.body.data.autoOpened).toBeUndefined();
    expect(ctx.adapter.openedUrls).toEqual([]);

    // Người dùng chủ động bấm Mở link trên thẻ hành động -> mở qua adapter.
    const manualOpen = await request(ctx.app.server)
      .post(`/api/inbox/${linkRes.body.data.id}/open`)
      .set(ctx.auth)
      .send({});
    expect(manualOpen.status).toBe(200);
    expect(ctx.adapter.openedUrls).toEqual(["https://example.com/airbridge"]);

    // 2. Link scheme xấu gửi qua trường url -> bị từ chối 400.
    for (const badUrl of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,<h1>x</h1>"]) {
      const res = await request(ctx.app.server)
        .post("/api/inbox/text")
        .set(ctx.auth)
        .send({ url: badUrl });
      expect(res.status, badUrl).toBe(400);
    }

    // 3. Bật tự mở link -> link http/https tự mở, nhưng javascript:/file: qua text vẫn bị gắn nhãn chặn và từ chối khi bấm mở.
    await request(ctx.app.server).put("/api/settings").send({ inboxAutoOpenLinks: true });

    const autoLink = await request(ctx.app.server)
      .post("/api/inbox/text")
      .set(ctx.auth)
      .send({ text: "http://example.org/auto" });
    expect(autoLink.status).toBe(200);
    expect(autoLink.body.data.autoOpened).toBe(true);
    expect(ctx.adapter.openedUrls).toContain("http://example.org/auto");

    for (const badText of ["javascript:alert(1)", "file:///etc/passwd"]) {
      const blockedRes = await request(ctx.app.server)
        .post("/api/inbox/text")
        .set(ctx.auth)
        .send({ text: badText });
      expect(blockedRes.status).toBe(200);
      expect(blockedRes.body.data.linkSafety).toBe("blocked");
      expect(blockedRes.body.data.url).toBeUndefined();
      expect(blockedRes.body.data.autoOpened).toBeUndefined();

      const tryOpen = await request(ctx.app.server)
        .post(`/api/inbox/${blockedRes.body.data.id}/open`)
        .set(ctx.auth)
        .send({});
      expect(tryOpen.status).toBe(400);
    }
    expect(ctx.adapter.openedUrls).toHaveLength(2);

    // 4. Lưu đoạn chữ thành .txt trong thư mục Văn bản.
    const noteText = "Ghi chú cuộc họp sáng thứ Hai\n- Kiểm thử AirBridge";
    const noteRes = await request(ctx.app.server)
      .post("/api/inbox/text")
      .set(ctx.auth)
      .send({ text: noteText });
    expect(noteRes.status).toBe(200);

    const savedTxt = await request(ctx.app.server)
      .post(`/api/inbox/${noteRes.body.data.id}/save-text`)
      .set(ctx.auth)
      .send({});
    expect(savedTxt.status).toBe(200);
    const relPath = savedTxt.body.data.file.relativePath as string;
    expect(relPath.startsWith("Văn bản/van-ban-")).toBe(true);
    expect(relPath.endsWith(".txt")).toBe(true);

    const diskContent = await fs.readFile(path.join(ctx.downloadDir, ...relPath.split("/")), "utf8");
    expect(diskContent).toBe(noteText);
  });

  it("file thực thi/script gắn nhãn cảnh báo rõ, KHÔNG BAO GIỜ tự mở và chặn mở trực tiếp (403)", async () => {
    ctx = await makePairedApp();
    // Bật tự mở file an toàn: file .txt được tự mở, mọi file thực thi/script tuyệt đối không.
    await request(ctx.app.server).put("/api/settings").send({ inboxAutoOpenFiles: true });

    const safeUp = await request(ctx.app.server)
      .post("/api/upload")
      .set(ctx.auth)
      .attach("file", Buffer.from("an toan"), "ghi-chu.txt");
    expect(safeUp.status).toBe(200);
    expect(ctx.adapter.openedFiles).toHaveLength(1);

    const dangerousNames = [
      "cai-dat.exe",
      "goi.msi",
      "goi-moi.msix",
      "GoiHoa.MSIX",
      "ung-dung.appx",
      "bo-cai.msixbundle",
      "bo-appx.appxbundle",
      "tro-giup.chm",
      "lenh-explorer.scf",
      "scriptlet.sct",
      "clickonce.application",
      "browser-app.xbap",
      "chay.bat",
      "lenh.cmd",
      "script.ps1",
      "deploy.sh",
      "payload.js",
      "macro.vbs",
      "screen.scr",
      "app.jar",
    ];
    for (const filename of dangerousNames) {
      const up = await request(ctx.app.server)
        .post("/api/upload")
        .set(ctx.auth)
        .attach("file", Buffer.from("mock-binary"), filename);
      expect(up.status, filename).toBe(200);
      const item = up.body.data.files[0] as {
        inboxId: string;
        dangerous?: boolean;
        warning?: string;
      };
      expect(item.dangerous, filename).toBe(true);
      expect(item.warning, filename).toBeTruthy();

      // Mở trực tiếp file thực thi bị chặn 403.
      const openDirect = await request(ctx.app.server)
        .post(`/api/inbox/${item.inboxId}/open`)
        .set(ctx.auth)
        .send({});
      expect(openDirect.status, filename).toBe(403);

      // Mở thư mục chứa file vẫn được phép để người dùng tự kiểm tra.
      const openFolder = await request(ctx.app.server)
        .post(`/api/inbox/${item.inboxId}/open-folder`)
        .set(ctx.auth)
        .send({});
      expect(openFolder.status, filename).toBe(200);
    }

    // Chỉ duy nhất ghi-chu.txt được mở; không file thực thi nào bị mở tự động hay thủ công.
    expect(ctx.adapter.openedFiles).toHaveLength(1);
    expect(ctx.adapter.openedFiles[0]).toContain("ghi-chu.txt");
  });

  it("chống path traversal tuyệt đối cho thư mục con/tên file/symlink và chặn truy cập Inbox chưa ghép", async () => {
    ctx = await makePairedApp();

    // Unit check path segments & relative path resolution.
    for (const badSeg of ["", ".", "..", "../a", "a/b", "a\\b", "a\0b", "CON", "nul.txt", "abc."]) {
      expect(isSafePathSegment(badSeg), badSeg).toBe(false);
    }
    await expect(ensureSafeSubdir(ctx.downloadDir, ["..", "outside"])).rejects.toThrow();
    expect(await resolveSafeRelativeFile(ctx.downloadDir, "../../etc/passwd")).toBeNull();
    expect(await resolveSafeRelativeFile(ctx.downloadDir, "Ảnh/../../etc/passwd")).toBeNull();
    expect(await resolveSafeRelativeFile(ctx.downloadDir, "/etc/passwd")).toBeNull();

    // Symlink đặt sẵn trùng tên thư mục phân loại "Ảnh" trỏ ra ngoài -> upload phải từ chối, không ghi ra ngoài.
    const outsideDir = path.join(ctx.dataDir, "..", "outside-escape");
    await fs.mkdir(outsideDir, { recursive: true });
    let symlinkCreated = false;
    try {
      await fs.symlink(outsideDir, path.join(ctx.downloadDir, "Ảnh"));
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      await request(ctx.app.server).put("/api/settings").send({ inboxSubfolderByCategory: true });
      const escapeUp = await request(ctx.app.server)
        .post("/api/upload")
        .set(ctx.auth)
        .attach("file", Buffer.from("should-not-escape"), "trap.jpg");
      expect(escapeUp.status).toBe(500);
      expect(await fs.readdir(outsideDir)).toEqual([]);
    }

    // Thiết bị lạ trên LAN hoặc token sai gọi API Inbox -> 401.
    const lanNoAuth = await ctx.app.inject({
      method: "GET",
      url: "/api/inbox",
      remoteAddress: "192.168.1.99",
    });
    expect(lanNoAuth.statusCode).toBe(401);

    const lanPost = await ctx.app.inject({
      method: "POST",
      url: "/api/inbox/text",
      remoteAddress: "192.168.1.99",
      payload: { text: "khong-duoc" },
    });
    expect(lanPost.statusCode).toBe(401);

    const badBearer = await request(ctx.app.server)
      .get("/api/inbox")
      .set("Authorization", "Bearer token-sai");
    expect(badBearer.status).toBe(401);
  });
});

describe("Điều khiển PC bằng iPhone — allowlist, xác thực, validate, rate limit, audit & Linux mock", () => {
  it("từ chối chưa ghép (401), tắt cài đặt (403), action lạ/shell (400), delta/chữ quá dài (400) và cho phép đủ nhóm hợp lệ", async () => {
    const logs = createMemoryLogStream();
    ctx = await makePairedApp({ logStream: logs.stream });

    // Chưa ghép -> 401.
    expect((await request(ctx.app.server).post("/api/remote").send({ action: "mouse-click" })).status).toBe(401);
    expect(
      (await request(ctx.app.server).post("/api/remote").set("Authorization", "Bearer sai").send({ action: "lock" }))
        .status,
    ).toBe(401);

    // Đã ghép nhưng mặc định remoteEnabled=false -> 403.
    expect(
      (await request(ctx.app.server).post("/api/remote").set(ctx.auth).send({ action: "mouse-click" })).status,
    ).toBe(403);

    // Bật remote trên PC localhost.
    await request(ctx.app.server).put("/api/settings").send({ remoteEnabled: true });

    // Action lạ / chuỗi shell -> 400.
    const invalidPayloads: unknown[] = [
      { action: "exec; rm -rf /" },
      { action: "shutdown" },
      { action: "restart" },
      { action: "powershell", command: "whoami" },
      { action: "mouse-move", dx: 501, dy: 0 },
      { action: "mouse-move", dx: 0, dy: -501 },
      { action: "mouse-move", dx: "10", dy: 5 },
      { action: "mouse-scroll", dy: 2001 },
      { action: "mouse-scroll", dy: -2001 },
      { action: "keyboard-text", text: "" },
      { action: "keyboard-text", text: "a".repeat(501) },
      { action: "keyboard-text", text: "abc\u0000def" },
      { action: "keyboard-key", key: "Ctrl+Alt+Del" },
      { action: "keyboard-key", key: "F13" },
      { action: "keyboard-key", key: "Enter; whoami" },
    ];
    for (const payload of invalidPayloads) {
      const res = await request(ctx.app.server)
        .post("/api/remote")
        .set(ctx.auth)
        .send(payload as Record<string, unknown>);
      expect(res.status, JSON.stringify(payload)).toBe(400);
    }
    expect(ctx.adapter.remoteCommands).toEqual([]);

    // Các lệnh hợp lệ đủ nhóm: touchpad, bàn phím + phím đặc biệt, trình chiếu, media, khóa máy.
    const secretTypedText = "MatKhauSieuBiMat_987654321!";
    const validPayloads = [
      { action: "mouse-move", dx: 24, dy: -18 },
      { action: "mouse-click" },
      { action: "mouse-right-click" },
      { action: "mouse-scroll", dy: -240 },
      { action: "keyboard-text", text: secretTypedText },
      { action: "keyboard-key", key: "Enter" },
      { action: "keyboard-key", key: "Backspace" },
      { action: "keyboard-key", key: "F11" },
      { action: "present-prev" },
      { action: "present-next" },
      { action: "media-play-pause" },
      { action: "volume-up" },
      { action: "lock" },
    ];
    for (const payload of validPayloads) {
      const res = await request(ctx.app.server)
        .post("/api/remote")
        .set(ctx.auth)
        .send(payload);
      expect(res.status, JSON.stringify(payload)).toBe(200);
    }
    expect(ctx.adapter.remoteCommands).toHaveLength(validPayloads.length);
    expect(ctx.adapter.remoteCommands[0]).toEqual({ action: "mouse-move", dx: 24, dy: -18 });
    expect(ctx.adapter.remoteCommands[4]).toEqual({ action: "keyboard-text", text: secretTypedText });

    // Audit log ghi thời gian, thiết bị, loại action; KHÔNG BAO GIỜ lộ nội dung chữ gõ!
    const audit = await request(ctx.app.server).get("/api/remote/audit");
    expect(audit.status).toBe(200);
    expect(audit.body.data.entries).toHaveLength(validPayloads.length);
    expect(audit.body.data.entries[0]).toMatchObject({
      deviceId: ctx.deviceId,
      deviceName: "iPhone test",
      action: "lock",
      ok: true,
    });
    expect(JSON.stringify(audit.body)).not.toContain(secretTypedText);
    expect(logs.raw()).toContain("remote.action");
    expect(logs.raw()).not.toContain(secretTypedText);
    expect(logs.raw()).not.toContain(ctx.token);

    // Audit log chỉ xem được từ localhost PC.
    const lanAudit = await ctx.app.inject({
      method: "GET",
      url: "/api/remote/audit",
      remoteAddress: "192.168.1.50",
      headers: ctx.auth,
    });
    expect(lanAudit.statusCode).toBe(403);
  });

  it("rate limit riêng cho remote chống flood nhưng vẫn cho phép touchpad mượt trong ngưỡng riêng", async () => {
    ctx = await makePairedApp({
      remoteRateLimit: {
        pointerMax: 6,
        pointerWindowMs: 5_000,
        actionMax: 3,
        actionWindowMs: 5_000,
      },
    });
    await request(ctx.app.server).put("/api/settings").send({ remoteEnabled: true });

    // 3 lệnh rời rạc đầu ok, lệnh thứ 4 bị 429 kèm Retry-After.
    for (let i = 0; i < 3; i += 1) {
      const ok = await request(ctx.app.server)
        .post("/api/remote")
        .set(ctx.auth)
        .send({ action: "volume-up" });
      expect(ok.status).toBe(200);
    }
    const actionLimited = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "volume-up" });
    expect(actionLimited.status).toBe(429);
    expect(Number(actionLimited.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    // Ngăn touchpad riêng vẫn mượt đủ 6 sự kiện, sự kiện thứ 7 bị 429.
    for (let i = 0; i < 6; i += 1) {
      const ok = await request(ctx.app.server)
        .post("/api/remote")
        .set(ctx.auth)
        .send({ action: "mouse-move", dx: 5, dy: 5 });
      expect(ok.status).toBe(200);
    }
    const ptrLimited = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "mouse-move", dx: 5, dy: 5 });
    expect(ptrLimited.status).toBe(429);
  });

  it("Linux/dev dùng PosixAdapter mock/no-op có ghi loại lệnh (không lưu chữ gõ)", async () => {
    const posix = new PosixAdapter("linux");
    ctx = await makePairedApp({ adapter: posix });
    await request(ctx.app.server).put("/api/settings").send({ remoteEnabled: true });

    const res = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "keyboard-text", text: "KhongLuuChuNay" });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      action: "keyboard-text",
      simulated: true,
    });
    expect(posix.mockRemoteLog).toHaveLength(1);
    expect(posix.mockRemoteLog[0]?.action).toBe("keyboard-text");
    expect(JSON.stringify(posix.mockRemoteLog)).not.toContain("KhongLuuChuNay");
  });
});
