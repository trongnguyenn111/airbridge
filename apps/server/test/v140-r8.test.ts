// Vòng r8 (Muse Spark viết; Neon/Claude Antigravity hết quota): tìm/lọc
// Hộp thư PC theo tên không dấu đa từ, loại/đuôi file, khoảng ngày; xóa hàng
// loạt có xác nhận, chỉ file trong hộp thư, chống traversal/symlink.
// UI chọn/xác nhận trên iPhone/Dell thật chưa đo — test khóa logic + API thật.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import type { InboxItem } from "@airbridge/shared";
import { createApp } from "../src/app.js";
import {
  InboxStore,
  deleteInboxFileSafely,
  parseInboxDateFilter,
  parseInboxExtFilter,
} from "../src/inbox.js";
import {
  inboxFileExtension,
  isBulkDeletableInboxItem,
  listInboxExtensions,
  matchesInboxDateRange,
  matchesInboxSearch,
  summarizeInboxSelection,
} from "../../web/src/inbox-filter.js";
import { FakeAdapter } from "./helpers.js";

/** Giờ địa phương buổi trưa để ngày lọc không lệch múi giờ máy chạy test. */
function localNoon(year: number, month: number, day: number): string {
  return new Date(year, month - 1, day, 12, 0, 0).toISOString();
}

function fileItem(patch: Partial<InboxItem> & { id: string; title: string }): InboxItem {
  const item: InboxItem = {
    kind: "file",
    at: localNoon(2026, 12, 20),
    from: "iPhone",
    source: "upload",
    category: "images",
    categoryLabel: "Ảnh",
    relativePath: patch.title,
    size: 100,
    ...patch,
  };
  if (patch.quarantined) delete item.relativePath;
  return item;
}

describe("r8 parse ngày/đuôi lọc", () => {
  it("ngày thật dạng YYYY-MM-DD nhận, ngày lịch sai/dạng sai bị loại", () => {
    expect(parseInboxDateFilter("2026-12-24")).toBe("2026-12-24");
    expect(parseInboxDateFilter("2024-02-29")).toBe("2024-02-29");
    expect(parseInboxDateFilter("2026-02-29")).toBeNull();
    expect(parseInboxDateFilter("2026-02-30")).toBeNull();
    expect(parseInboxDateFilter("2026-13-01")).toBeNull();
    expect(parseInboxDateFilter("24/12/2026")).toBeNull();
    expect(parseInboxDateFilter("2026-12-24T00:00:00Z")).toBeNull();
    expect(parseInboxDateFilter(20261224)).toBeNull();
  });

  it("đuôi file chuẩn hóa có dấu chấm, traversal/ký tự lạ bị loại", () => {
    expect(parseInboxExtFilter("pdf")).toBe(".pdf");
    expect(parseInboxExtFilter(".PDF")).toBe(".pdf");
    expect(parseInboxExtFilter(" .Jpeg ")).toBe(".jpeg");
    expect(parseInboxExtFilter("../pdf")).toBeNull();
    expect(parseInboxExtFilter(".tar.gz")).toBeNull();
    expect(parseInboxExtFilter("")).toBeNull();
    expect(parseInboxExtFilter("a".repeat(17))).toBeNull();
  });
});

describe("r8 InboxStore.query tìm/lọc", () => {
  const store = new InboxStore([
    fileItem({ id: "1", title: "Ảnh đẹp Đà Lạt.jpg", relativePath: "Ảnh/Ảnh đẹp Đà Lạt.jpg" }),
    fileItem({
      id: "2",
      title: "Báo cáo tháng 12.pdf",
      category: "documents",
      categoryLabel: "Tài liệu",
      relativePath: "Tài liệu/Báo cáo tháng 12.pdf",
      at: localNoon(2026, 12, 22),
    }),
    fileItem({
      id: "3",
      title: "anh-dep-khac.png",
      relativePath: "Ảnh/anh-dep-khac.png",
      at: localNoon(2026, 12, 10),
    }),
    {
      id: "4",
      kind: "text",
      title: "Ghi chú đẹp",
      text: "Nhớ mua quà Đà Lạt",
      at: localNoon(2026, 12, 21),
      from: "iPhone",
      source: "inbox",
    } satisfies InboxItem,
  ]);
  const ids = (items: InboxItem[]) => items.map((i) => i.id);

  it("tìm không dấu đa từ, đảo thứ tự, đ→d, có dấu vẫn khớp", () => {
    expect(ids(store.query({ q: "dep anh" }))).toEqual(["1", "3"]);
    expect(ids(store.query({ q: "ảnh đẹp" }))).toEqual(["1", "3"]);
    expect(ids(store.query({ q: "da lat dep" }))).toEqual(["1", "4"]);
    expect(ids(store.query({ q: "bao cao 12" }))).toEqual(["2"]);
    expect(ids(store.query({ q: "khong co" }))).toEqual([]);
  });

  it("lọc loại + đuôi + khoảng ngày bao gồm hai đầu kết hợp nhau", () => {
    expect(ids(store.query({ filter: "images" }))).toEqual(["1", "3"]);
    expect(ids(store.query({ ext: "pdf" }))).toEqual(["2"]);
    expect(ids(store.query({ ext: ".JPG" }))).toEqual(["1"]);
    expect(ids(store.query({ from: "2026-12-20", to: "2026-12-22" }))).toEqual(["1", "2", "4"]);
    expect(ids(store.query({ from: "2026-12-21" }))).toEqual(["2", "4"]);
    expect(ids(store.query({ to: "2026-12-10" }))).toEqual(["3"]);
    expect(
      ids(store.query({ filter: "images", q: "dep", from: "2026-12-15", ext: "jpg" })),
    ).toEqual(["1"]);
  });
});

describe("r8 deleteInboxFileSafely chống traversal", () => {
  let root: string | null = null;
  afterEach(async () => {
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = null;
  });

  it("xóa file thật trong hộp thư; traversal/symlink/thư mục đều unsafe, file ngoài nguyên vẹn", async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-r8-"));
    const downloadDir = path.join(root, "downloads");
    const outsideDir = path.join(root, "outside");
    await fs.mkdir(path.join(downloadDir, "Ảnh"), { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(downloadDir, "Ảnh", "anh.jpg"), "anh");
    await fs.writeFile(path.join(outsideDir, "secret.txt"), "secret");
    await fs.symlink(outsideDir, path.join(downloadDir, "link-out"));
    await fs.symlink(path.join(outsideDir, "secret.txt"), path.join(downloadDir, "link-file.txt"));

    await expect(deleteInboxFileSafely(downloadDir, "../outside/secret.txt")).resolves.toBe("unsafe");
    await expect(deleteInboxFileSafely(downloadDir, "link-out/secret.txt")).resolves.toBe("unsafe");
    await expect(deleteInboxFileSafely(downloadDir, "link-file.txt")).resolves.toBe("unsafe");
    await expect(deleteInboxFileSafely(downloadDir, "Ảnh")).resolves.toBe("unsafe");
    await expect(deleteInboxFileSafely(downloadDir, "/etc/passwd")).resolves.toBe("unsafe");
    await expect(deleteInboxFileSafely(downloadDir, "Ảnh\\anh.jpg")).resolves.toBe("unsafe");
    await expect(fs.readFile(path.join(outsideDir, "secret.txt"), "utf8")).resolves.toBe("secret");

    await expect(deleteInboxFileSafely(downloadDir, "Ảnh/anh.jpg")).resolves.toBe("deleted");
    await expect(fs.stat(path.join(downloadDir, "Ảnh", "anh.jpg"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(deleteInboxFileSafely(downloadDir, "Ảnh/anh.jpg")).resolves.toBe("missing");
    await expect(deleteInboxFileSafely(downloadDir, "Chưa có/file.txt")).resolves.toBe("missing");
  });
});

describe("r8 logic lọc phía web", () => {
  const items = [
    fileItem({ id: "1", title: "Ảnh đẹp.jpg", relativePath: "Ảnh/Ảnh đẹp.jpg", size: 2048 }),
    fileItem({
      id: "2",
      title: "Báo cáo.PDF",
      category: "documents",
      relativePath: "Tài liệu/Báo cáo.PDF",
      size: 1024,
      at: localNoon(2026, 12, 22),
    }),
    {
      id: "3",
      kind: "text",
      title: "Ghi chú",
      text: "đẹp",
      at: localNoon(2026, 12, 21),
      from: "iPhone",
      source: "inbox",
    } satisfies InboxItem,
    fileItem({ id: "4", title: "sai-checksum.txt", quarantined: true }),
  ] as InboxItem[];

  it("tìm không dấu đa từ + ngày + đuôi khớp quy tắc server", () => {
    expect(matchesInboxSearch(items[0]!, "dep anh")).toBe(true);
    expect(matchesInboxSearch(items[0]!, "dep pdf")).toBe(false);
    expect(matchesInboxDateRange(items[1]!, "2026-12-22", "2026-12-22")).toBe(true);
    expect(matchesInboxDateRange(items[1]!, "2026-12-23", "")).toBe(false);
    expect(inboxFileExtension(items[1]!)).toBe(".pdf");
    expect(listInboxExtensions(items)).toEqual([".jpg", ".pdf", ".txt"]);
  });

  it("chỉ file hộp thư thật mới chọn xóa được; tổng kết chọn đúng dung lượng", () => {
    expect(items.map(isBulkDeletableInboxItem)).toEqual([true, true, false, false]);
    expect(summarizeInboxSelection(items, new Set(["1", "2", "3"]))).toEqual({
      count: 2,
      totalBytes: 3072,
      names: ["Ảnh đẹp.jpg", "Báo cáo.PDF"],
    });
  });
});

describe("r8 API tìm/lọc + xóa hàng loạt (seed inbox.json thật)", () => {
  let root: string | null = null;
  let app: Awaited<ReturnType<typeof createApp>> | null = null;
  afterEach(async () => {
    await app?.close();
    app = null;
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = null;
  });

  async function seedApp() {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-r8-api-"));
    const dataDir = path.join(root, "data");
    const downloadDir = path.join(root, "downloads");
    const outsideDir = path.join(root, "outside");
    await fs.mkdir(path.join(downloadDir, "Ảnh"), { recursive: true });
    await fs.mkdir(path.join(downloadDir, "Tài liệu"), { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(path.join(downloadDir, "Ảnh", "Ảnh đẹp.jpg"), "jpg-data");
    await fs.writeFile(path.join(downloadDir, "Tài liệu", "Báo cáo.pdf"), "pdf-data");
    await fs.writeFile(path.join(downloadDir, "dung-chung.txt"), "shared");
    await fs.writeFile(path.join(outsideDir, "secret.txt"), "secret");
    await fs.symlink(outsideDir, path.join(downloadDir, "link-out"));

    const seeded: InboxItem[] = [
      fileItem({ id: "img1", title: "Ảnh đẹp.jpg", relativePath: "Ảnh/Ảnh đẹp.jpg", size: 8 }),
      fileItem({
        id: "doc1",
        title: "Báo cáo.pdf",
        category: "documents",
        categoryLabel: "Tài liệu",
        relativePath: "Tài liệu/Báo cáo.pdf",
        size: 8,
        at: localNoon(2026, 12, 22),
      }),
      {
        id: "txt1",
        kind: "text",
        title: "Ghi chú",
        text: "đẹp",
        at: localNoon(2026, 12, 21),
        from: "iPhone",
        source: "inbox",
      },
      fileItem({ id: "trav1", title: "secret.txt", relativePath: "../outside/secret.txt" }),
      fileItem({ id: "sym1", title: "secret.txt", relativePath: "link-out/secret.txt" }),
      fileItem({ id: "quar1", title: "sai.txt", quarantined: true }),
      fileItem({ id: "gone1", title: "da-mat.txt", relativePath: "da-mat.txt" }),
      fileItem({ id: "share1", title: "dung-chung.txt", relativePath: "dung-chung.txt" }),
      fileItem({ id: "share2", title: "dung-chung.txt", relativePath: "dung-chung.txt" }),
    ];
    await fs.writeFile(path.join(dataDir, "inbox.json"), JSON.stringify(seeded));
    app = await createApp({
      dataDir,
      downloadDir,
      adapter: new FakeAdapter(),
      clipboardPollMs: 0,
    });
    await app.ready();
    return { dataDir, downloadDir, outsideDir };
  }

  it("GET /api/inbox lọc q không dấu + loại + ngày + đuôi; tham số sai 400", async () => {
    await seedApp();
    const ok = await request(app!.server).get(
      "/api/inbox?q=dep%20anh&filter=images&from=2026-12-20&to=2026-12-20&ext=jpg",
    );
    expect(ok.status).toBe(200);
    expect(ok.body.data.items.map((i: InboxItem) => i.id)).toEqual(["img1"]);

    for (const url of [
      "/api/inbox?from=2026-02-30",
      "/api/inbox?to=24-12-2026",
      "/api/inbox?from=2026-12-22&to=2026-12-20",
      "/api/inbox?ext=../pdf",
    ]) {
      const res = await request(app!.server).get(url);
      expect(res.status, url).toBe(400);
    }
  });

  it("bulk-delete thiếu xác nhận/rỗng/quá trần/id sai đều 400 và không xóa gì; token sai 401", async () => {
    const { downloadDir } = await seedApp();
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      request(app!.server).post("/api/inbox/bulk-delete").set(headers).send(body as object);

    expect((await post({ ids: ["img1"] })).status).toBe(400);
    expect((await post({ ids: ["img1"], confirm: false })).status).toBe(400);
    expect((await post({ ids: [], confirm: true })).status).toBe(400);
    expect((await post({ ids: [123], confirm: true })).status).toBe(400);
    expect(
      (await post({ ids: Array.from({ length: 301 }, (_, i) => `id-${i}`), confirm: true }))
        .status,
    ).toBe(400);
    expect(
      (await post({ ids: ["img1"], confirm: true }, { authorization: "Bearer sai-token" }))
        .status,
    ).toBe(401);
    await expect(fs.readFile(path.join(downloadDir, "Ảnh", "Ảnh đẹp.jpg"), "utf8")).resolves.toBe(
      "jpg-data",
    );
  });

  it("bulk-delete hỗn hợp: xóa file thật, bỏ qua chữ/lạ/traversal/symlink/cách ly, giữ file dùng chung", async () => {
    const { downloadDir, outsideDir } = await seedApp();
    const res = await request(app!.server)
      .post("/api/inbox/bulk-delete")
      .send({
        confirm: true,
        ids: [
          "img1",
          "doc1",
          "img1", // trùng id: chỉ xử lý 1 lần
          "txt1",
          "khong-co",
          "trav1",
          "sym1",
          "quar1",
          "gone1",
          "share1",
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.data.deleted).toEqual(["img1", "doc1", "gone1", "share1"]);
    expect(res.body.data.skipped).toEqual([
      { id: "txt1", reason: "not-inbox-file" },
      { id: "khong-co", reason: "not-found" },
      { id: "trav1", reason: "unsafe-path" },
      { id: "sym1", reason: "unsafe-path" },
      { id: "quar1", reason: "not-inbox-file" },
    ]);
    expect(res.body.data.notes).toEqual([
      { id: "gone1", reason: "file-already-missing" },
      { id: "share1", reason: "shared-path-kept-file" },
    ]);

    // File đã chọn mất trên đĩa; file ngoài hộp thư + file dùng chung còn nguyên.
    await expect(fs.stat(path.join(downloadDir, "Ảnh", "Ảnh đẹp.jpg"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      fs.stat(path.join(downloadDir, "Tài liệu", "Báo cáo.pdf")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.readFile(path.join(outsideDir, "secret.txt"), "utf8")).resolves.toBe("secret");
    await expect(fs.readFile(path.join(downloadDir, "dung-chung.txt"), "utf8")).resolves.toBe(
      "shared",
    );

    const after = await request(app!.server).get("/api/inbox");
    expect(after.body.data.items.map((i: InboxItem) => i.id)).toEqual([
      "txt1",
      "trav1",
      "sym1",
      "quar1",
      "share2",
    ]);
  });
});
