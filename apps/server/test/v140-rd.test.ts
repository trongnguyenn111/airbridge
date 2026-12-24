// Round D: PWA install card + manifest shortcuts + đổi tên thiết bị + last-seen.
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  isIosDevice,
  isStandaloneDisplay,
  loadInstallDismissed,
  saveInstallDismissed,
  shouldShowInstallCard,
} from "../../web/src/pwa-install.js";
import { loadSavedMobileTab } from "../../web/src/session.js";
import { makePairedApp, pairDevice, type TestContext } from "./helpers.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
let ctx: TestContext | null = null;
afterEach(async () => {
  await ctx?.cleanup();
  ctx = null;
});

describe("Round D PWA install logic", () => {
  it("standalone / dismissed hides card; iOS or native prompt shows it", () => {
    expect(shouldShowInstallCard({ standalone: true, dismissed: false, hasNativePrompt: true, isIos: true })).toBe(false);
    expect(shouldShowInstallCard({ standalone: false, dismissed: true, hasNativePrompt: true, isIos: false })).toBe(false);
    expect(shouldShowInstallCard({ standalone: false, dismissed: false, hasNativePrompt: false, isIos: true })).toBe(true);
    expect(shouldShowInstallCard({ standalone: false, dismissed: false, hasNativePrompt: true, isIos: false })).toBe(true);
    expect(shouldShowInstallCard({ standalone: false, dismissed: false, hasNativePrompt: false, isIos: false })).toBe(false);
  });

  it("detects iOS incl. iPadOS-as-Mac, and standalone display", () => {
    expect(isIosDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe(true);
    expect(isIosDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X)", "MacIntel", 5)).toBe(true);
    expect(isIosDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X)", "MacIntel", 0)).toBe(false);
    expect(isIosDevice("Mozilla/5.0 (Linux; Android 15)")).toBe(false);
    expect(isStandaloneDisplay(() => ({ matches: true }))).toBe(true);
    expect(isStandaloneDisplay(() => ({ matches: false }), { standalone: true })).toBe(true);
    expect(isStandaloneDisplay(() => ({ matches: false }))).toBe(false);
  });

  it("dismiss persists in storage and survives broken storage", () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    expect(loadInstallDismissed(storage)).toBe(false);
    saveInstallDismissed(storage);
    expect(loadInstallDismissed(storage)).toBe(true);
    expect(loadInstallDismissed({ getItem: () => { throw new Error("x"); } })).toBe(false);
  });

  it("manifest has shortcuts and ?tab= wins over saved tab", () => {
    const manifest = JSON.parse(readFileSync(join(root, "apps/web/public/manifest.json"), "utf8"));
    expect(manifest.display).toBe("standalone");
    const urls = (manifest.shortcuts as { url: string }[]).map((s) => s.url);
    expect(urls).toContain("/?tab=send");
    expect(urls).toContain("/?tab=clip");
    const storage = { getItem: () => "files", setItem: () => {} };
    expect(loadSavedMobileTab(storage, "?tab=clip")).toBe("clip");
    expect(loadSavedMobileTab(storage, "?tab=bogus")).toBe("files");
    expect(loadSavedMobileTab(storage, "")).toBe("files");
  });
});

describe("Round D rename device + last-seen", () => {
  it("self and localhost can rename; other device and guest cannot; validation enforced", async () => {
    ctx = await makePairedApp();
    const other = await pairDevice(ctx.app, "Máy khác");

    const self = await request(ctx.app.server)
      .patch(`/api/devices/${ctx.deviceId}`)
      .set(ctx.auth)
      .send({ name: "  iPhone của Trọng  " });
    expect(self.status).toBe(200);
    expect(self.body.data.name).toBe("iPhone của Trọng");
    expect(self.body.data.lastSeenAt).toBeTruthy();

    const byOther = await request(ctx.app.server)
      .patch(`/api/devices/${ctx.deviceId}`)
      .set(other.auth)
      .send({ name: "Bị chiếm" });
    expect(byOther.status).toBe(403);

    const bogus = await request(ctx.app.server)
      .patch(`/api/devices/${ctx.deviceId}`)
      .set({ Authorization: "Bearer deadbeef" })
      .send({ name: "Bị chiếm" });
    expect(bogus.status).toBe(403);

    const guestRes = await request(ctx.app.server).post("/api/guest/sessions").send({ label: "rd" });
    expect(guestRes.status).toBe(200);
    const guest = await request(ctx.app.server)
      .patch(`/api/devices/${ctx.deviceId}`)
      .set({ "x-guest-token": guestRes.body.data.token as string })
      .send({ name: "Khách đổi" });
    expect(guest.status).toBe(403);

    for (const bad of ["", "   ", "x".repeat(65), "a\nb", 42, null]) {
      const res = await request(ctx.app.server)
        .patch(`/api/devices/${ctx.deviceId}`)
        .set(ctx.auth)
        .send({ name: bad });
      expect(res.status).toBe(400);
    }

    const missing = await request(ctx.app.server)
      .patch("/api/devices/khong-co")
      .send({ name: "Tên mới" });
    expect(missing.status).toBe(404);

    // Localhost (desktop, no auth header) rename + persisted to devices.json.
    const byDesktop = await request(ctx.app.server)
      .patch(`/api/devices/${ctx.deviceId}`)
      .send({ name: "Tên từ PC" });
    expect(byDesktop.status).toBe(200);
    const stored = JSON.parse(await fs.readFile(join(ctx.dataDir, "devices.json"), "utf8")) as {
      id: string; name: string; lastSeenAt: string;
    }[];
    const mine = stored.find((d) => d.id === ctx!.deviceId);
    expect(mine?.name).toBe("Tên từ PC");
    expect(Date.parse(mine!.lastSeenAt)).toBeGreaterThan(0);

    const status = await request(ctx.app.server).get("/api/status").set(ctx.auth);
    expect(status.body.data.deviceId).toBe(ctx.deviceId);
    expect(status.body.data.deviceName).toBe("Tên từ PC");
    expect(status.body.data.lastSeenAt).toBeTruthy();
  });
});
