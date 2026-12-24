// Round H: Wake Lock (H1), autostart + kiểm tra bản mới (H2),
// link tải khách hết hạn (H3), Shortcuts 1 chạm (H4).
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import type { InboxItem } from "@airbridge/shared";
import { createApp } from "../src/app.js";
import {
  clampDownloadLinkMaxDownloads,
  clampDownloadLinkTtlMinutes,
  DownloadLinkStore,
  hashDownloadToken,
} from "../src/download-links.js";
import {
  releaseWakeLock,
  requestWakeLock,
  shouldHoldWakeLock,
  wakeLockSupported,
} from "../../web/src/wake-lock.js";
import { compareVersions, evaluateRelease, parseVersion } from "../../web/src/update-check.js";
import { FakeAdapter, pairDevice } from "./helpers.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("H1 wake lock", () => {
  it("supported/request/release with silent fallback", async () => {
    expect(wakeLockSupported(undefined)).toBe(false);
    expect(await requestWakeLock(undefined)).toBeNull();
    expect(
      await requestWakeLock({ wakeLock: { request: async () => { throw new Error("denied"); } } }),
    ).toBeNull();
    let released = false;
    const sentinel = {
      released: false,
      release: async () => {
        released = true;
        sentinel.released = true;
      },
    };
    const got = await requestWakeLock({ wakeLock: { request: async () => sentinel } });
    expect(got).toBe(sentinel);
    await releaseWakeLock(got);
    expect(released).toBe(true);
    await releaseWakeLock(got); // idempotent
    expect(shouldHoldWakeLock(true, "visible")).toBe(true);
    expect(shouldHoldWakeLock(true, "hidden")).toBe(false);
    expect(shouldHoldWakeLock(false, "visible")).toBe(false);
  });
});

describe("H2 update check + autostart wiring", () => {
  it("version compare and release evaluation (no auto-install URL spoofing)", () => {
    expect(parseVersion("v1.4.0")).toEqual([1, 4, 0]);
    expect(parseVersion("bogus")).toBeNull();
    expect(compareVersions("1.5.0", "1.4.0")).toBeGreaterThan(0);
    expect(compareVersions("1.4.0", "1.4.0")).toBe(0);
    expect(compareVersions("1.3.9", "1.4.0")).toBeLessThan(0);
    const up = evaluateRelease("1.4.0", {
      tag_name: "v1.5.0",
      html_url: "https://github.com/trongnguyenn111/airbridge/releases/tag/v1.5.0",
    });
    expect(up?.hasUpdate).toBe(true);
    const spoof = evaluateRelease("1.4.0", {
      tag_name: "v9.9.9",
      html_url: "https://evil.example/phish",
    });
    expect(spoof?.releaseUrl).toBe("https://github.com/trongnguyenn111/airbridge/releases");
    expect(evaluateRelease("1.4.0", { tag_name: 42 })).toBeNull();
  });

  it("autostart default off in settings, tray uses setLoginItemSettings, Linux no-op", () => {
    const settings = readFileSync(join(root, "apps/server/src/settings.ts"), "utf8");
    const main = readFileSync(join(root, "apps/desktop/src/main.ts"), "utf8");
    expect(settings).toContain("desktopAutostart: false");
    expect(main).toContain("app.setLoginItemSettings({ openAtLogin: enabled");
    expect(main).toContain('process.platform !== "win32" && process.platform !== "darwin"');
    expect(main).toContain("checkForUpdate");
  });
});

describe("H3 download link store", () => {
  it("hashed token, expiry, max downloads, revoke, clamps", () => {
    const store = new DownloadLinkStore([]);
    const now = Date.parse("2026-12-24T00:00:00Z");
    const { link, token } = store.create({
      inboxId: "f1",
      fileName: "a.txt",
      ttlMinutes: 15,
      maxDownloads: 2,
      now,
    });
    expect(link.tokenHash).toBe(hashDownloadToken(token));
    expect(link.tokenHash).not.toContain(token);
    expect(store.resolve(token, now + 14 * 60_000)?.id).toBe(link.id);
    expect(store.resolve(token, now + 16 * 60_000)).toBeNull();
    expect(store.resolve("wrong", now)).toBeNull();
    store.consume(link);
    store.consume(link);
    expect(store.resolve(token, now)).toBeNull();
    const second = store.create({ inboxId: "f1", fileName: "a.txt", now });
    expect(store.revoke(second.link.id)).toBe(true);
    expect(store.resolve(second.token, now)).toBeNull();
    expect(clampDownloadLinkTtlMinutes(undefined)).toBe(15);
    expect(clampDownloadLinkTtlMinutes(99999)).toBe(1440);
    expect(clampDownloadLinkMaxDownloads(0)).toBe(1);
    expect(clampDownloadLinkMaxDownloads(undefined)).toBe(3);
  });
});

describe("H3 download link endpoints", () => {
  let tmp: string | null = null;
  let app: Awaited<ReturnType<typeof createApp>> | null = null;
  afterEach(async () => {
    await app?.close();
    app = null;
    if (tmp) await fs.rm(tmp, { recursive: true, force: true });
    tmp = null;
  });

  async function seed() {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-rh-"));
    const dataDir = path.join(tmp, "data");
    const downloadDir = path.join(tmp, "downloads");
    const outsideDir = path.join(tmp, "outside");
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(downloadDir, { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(downloadDir, "hello.txt"), "HELLO_GUEST");
    await fs.writeFile(path.join(outsideDir, "secret.txt"), "TOP_SECRET");
    await fs.symlink(outsideDir, path.join(downloadDir, "link-out"));
    const seeded: InboxItem[] = [
      {
        id: "f1", kind: "file", title: "hello.txt", at: new Date().toISOString(),
        from: "iPhone", source: "upload", relativePath: "hello.txt", size: 11,
      },
      {
        id: "sym1", kind: "file", title: "secret.txt", at: new Date().toISOString(),
        from: "iPhone", source: "upload", relativePath: "link-out/secret.txt",
      },
      {
        id: "trav1", kind: "file", title: "secret.txt", at: new Date().toISOString(),
        from: "iPhone", source: "upload", relativePath: "../outside/secret.txt",
      },
      {
        id: "txt1", kind: "text", title: "Ghi chú", text: "hi", at: new Date().toISOString(),
        from: "iPhone", source: "inbox",
      },
    ];
    await fs.writeFile(path.join(dataDir, "inbox.json"), JSON.stringify(seeded));
    app = await createApp({ dataDir, downloadDir, adapter: new FakeAdapter(), clipboardPollMs: 0 });
    await app.ready();
    return { dataDir };
  }

  it("localhost creates, guest downloads without pairing, limits + revoke enforced", async () => {
    const { dataDir } = await seed();
    const paired = await pairDevice(app!);

    // Paired phone cannot create (desktop-only), text/traversal/symlink rejected.
    const byPhone = await request(app!.server)
      .post("/api/download-links").set(paired.auth).send({ inboxId: "f1" });
    expect(byPhone.status).toBe(403);
    for (const id of ["sym1", "trav1"]) {
      const bad = await request(app!.server).post("/api/download-links").send({ inboxId: id });
      expect(bad.status).toBe(404);
    }
    const textItem = await request(app!.server).post("/api/download-links").send({ inboxId: "txt1" });
    expect(textItem.status).toBe(400);

    const created = await request(app!.server)
      .post("/api/download-links")
      .send({ inboxId: "f1", ttlMinutes: 15, maxDownloads: 1 });
    expect(created.status).toBe(200);
    const linkPath = created.body.data.path as string;
    expect(linkPath).toMatch(/^\/d\/[0-9a-f]{64}$/);
    const token = linkPath.slice(3);

    // Stored file holds only the hash, never the raw token.
    const storedRaw = await fs.readFile(path.join(dataDir, "download-links.json"), "utf8");
    expect(storedRaw).not.toContain(token);
    expect(storedRaw).toContain(hashDownloadToken(token));

    // HEAD does not consume; first GET downloads; second GET exceeds limit.
    const head = await request(app!.server).head(linkPath);
    expect(head.status).toBe(200);
    const first = await request(app!.server).get(linkPath);
    expect(first.status).toBe(200);
    expect(first.text).toBe("HELLO_GUEST");
    const second = await request(app!.server).get(linkPath);
    expect(second.status).toBe(404);

    // Download token is not a device token nor a guest token.
    const asDevice = await request(app!.server)
      .get("/api/inbox").set({ Authorization: `Bearer ${token}` });
    expect(asDevice.status).toBe(401);
    const asGuest = await request(app!.server)
      .post("/api/guest/public/text")
      .set({ "x-guest-token": token })
      .send({ text: "hi" });
    expect(asGuest.status).toBe(401);

    // Guest QR token cannot download via link route nor create links.
    const guestRes = await request(app!.server).post("/api/guest/sessions").send({ label: "rh" });
    const guestToken = guestRes.body.data.token as string;
    const guestDownload = await request(app!.server)
      .get(linkPath).set({ "x-guest-token": guestToken });
    expect(guestDownload.status).toBe(403);
    const guestCreate = await request(app!.server)
      .post("/api/download-links").set({ "x-guest-token": guestToken }).send({ inboxId: "f1" });
    expect(guestCreate.status).toBe(403);

    // Revoke kills a fresh link immediately.
    const created2 = await request(app!.server)
      .post("/api/download-links").send({ inboxId: "f1" });
    const path2 = created2.body.data.path as string;
    const revoked = await request(app!.server).delete(
      `/api/download-links/${created2.body.data.id}`,
    );
    expect(revoked.status).toBe(200);
    expect((await request(app!.server).get(path2)).status).toBe(404);

    const list = await request(app!.server).get("/api/download-links");
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain("tokenHash");
  });
});

describe("H4 shortcuts one-tap", () => {
  it("card copies address/token/endpoints without rendering token; docs updated", () => {
    const card = readFileSync(join(root, "apps/web/src/components/ShortcutSetupCard.tsx"), "utf8");
    const docs = readFileSync(join(root, "shortcuts/README.md"), "utf8");
    expect(card).toContain("onCopyText(auth.token");
    expect(card).not.toMatch(/\{auth\.token\}/);
    expect(card).toContain("/api/shortcuts/upload");
    expect(docs).toContain("Cách nhanh nhất (1 chạm sao chép trong app)");
  });
});
