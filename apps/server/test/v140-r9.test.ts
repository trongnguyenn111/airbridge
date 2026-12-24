// Vòng r9 (Muse Spark viết): rà bảo mật/UX — danh sách thiết bị đã ghép +
// thu hồi từng thiết bị đã có sẵn (GET/DELETE /api/devices + UI desktop), nên
// vòng này làm xuất/nhập cấu hình sao lưu an toàn: allowlist tường minh,
// không token/secret, khóa lạ bị từ chối, công tắc nhạy cảm ép tắt khi nhập.
// UI chọn file/xác nhận trên Dell/iPhone thật chưa đo — test khóa logic + API.
import fs from "node:fs/promises";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildSettingsExport,
  DEFAULT_SETTINGS,
  EXPORTABLE_SETTING_KEYS,
  IMPORT_FORCED_OFF_KEYS,
  parseSettingsImport,
} from "../src/settings.js";
import {
  parseSettingsBackupText,
  sensitiveEnabledInBackup,
  settingsBackupFilename,
  summarizeSettingsBackup,
} from "../../web/src/settings-backup.js";
import { makeApp } from "./helpers.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

function envelope(settings: Record<string, unknown>): Record<string, unknown> {
  return {
    kind: "airbridge-settings",
    version: 1,
    exportedAt: "2026-12-24T00:00:00.000Z",
    appVersion: "1.4.0",
    settings,
  };
}

describe("r9 xuất cấu hình: allowlist, không token/secret", () => {
  it("chỉ chứa đúng các trường allowlist, không khóa bí mật nào", () => {
    const out = buildSettingsExport(
      { ...DEFAULT_SETTINGS, remoteEnabled: true, guestMaxFiles: 7 },
      "1.4.0",
      new Date("2026-12-24T00:00:00.000Z"),
    );
    expect(out.kind).toBe("airbridge-settings");
    expect(out.version).toBe(1);
    expect(Object.keys(out.settings).sort()).toEqual([...EXPORTABLE_SETTING_KEYS].sort());
    const text = JSON.stringify(out).toLowerCase();
    for (const secret of ["token", "secret", "password", "privatekey", "devices", "clipboard"]) {
      expect(text).not.toContain(secret);
    }
    expect(out.settings.guestMaxFiles).toBe(7);
  });

  it("allowlist khớp mọi trường AirBridgeSettings mặc định (không sót trường mới)", () => {
    expect([...EXPORTABLE_SETTING_KEYS].sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
  });
});

describe("r9 nhập cấu hình: kiểm chứng + ép tắt nhạy cảm", () => {
  it("khôi phục toàn bộ, trường thiếu về mặc định, công tắc nhạy cảm ép tắt", () => {
    const parsed = parseSettingsImport(
      envelope({
        heicConvert: false,
        guestMaxFiles: 3,
        remoteEnabled: true,
        inboxAutoOpenLinks: true,
        inboxAutoOpenFiles: true,
        guestAutoAccept: true,
        remoteRelayEnabled: true,
        desktopAutostart: true,
        remoteRelayUrl: "wss://relay.example.com/ws",
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.settings.heicConvert).toBe(false);
    expect(parsed.settings.guestMaxFiles).toBe(3);
    expect(parsed.settings.mdnsEnabled).toBe(DEFAULT_SETTINGS.mdnsEnabled);
    expect(parsed.forcedOff.sort()).toEqual([...IMPORT_FORCED_OFF_KEYS].sort());
    for (const key of IMPORT_FORCED_OFF_KEYS) expect(parsed.settings[key]).toBe(false);
    expect(parsed.settings.remoteRelayUrl).toBe("wss://relay.example.com/ws");
  });

  it("từ chối khóa lạ lén chèn token/secret ở cả envelope lẫn settings", () => {
    for (const bad of [
      { ...envelope({}), tokenHash: "abc" },
      envelope({ token: "abc" }),
      envelope({ relayRegistrationSecret: "abc" }),
      envelope({ devices: [] }),
    ]) {
      const parsed = parseSettingsImport(bad);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toContain("không được phép");
    }
  });

  it("từ chối sai kind/version, sai kiểu, vượt khoảng, URL relay chứa mật khẩu", () => {
    expect(parseSettingsImport({ ...envelope({}), kind: "other" }).ok).toBe(false);
    expect(parseSettingsImport({ ...envelope({}), version: 2 }).ok).toBe(false);
    expect(parseSettingsImport(envelope({ heicConvert: "yes" })).ok).toBe(false);
    expect(parseSettingsImport(envelope({ guestMaxFiles: 9999 })).ok).toBe(false);
    expect(
      parseSettingsImport(envelope({ remoteRelayUrl: "wss://user:pass@relay.example.com/ws" })).ok,
    ).toBe(false);
    expect(parseSettingsImport(null).ok).toBe(false);
    expect(parseSettingsImport({ kind: "airbridge-settings", version: 1 }).ok).toBe(false);
  });

  it("downloadDir không phải đường dẫn tuyệt đối của máy này thì bỏ qua, không hỏng file", () => {
    const parsed = parseSettingsImport(
      envelope({ downloadDir: "relative/path", heicConvert: false }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skipped).toEqual(["downloadDir"]);
    expect(parsed.settings.downloadDir).toBe("");
    expect(parsed.settings.heicConvert).toBe(false);
  });
});

describe("r9 logic web sao lưu", () => {
  it("parse file hợp lệ, tóm tắt, cảnh báo công tắc nhạy cảm, tên file", () => {
    const parsed = parseSettingsBackupText(
      JSON.stringify(envelope({ remoteEnabled: true, heicConvert: false })),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(sensitiveEnabledInBackup(parsed.envelope)).toEqual(["remoteEnabled"]);
    expect(summarizeSettingsBackup(parsed.envelope)).toContain("2 mục cài đặt");
    expect(settingsBackupFilename(new Date(2026, 11, 24))).toBe(
      "airbridge-settings-20261224.json",
    );
  });

  it("báo lỗi rõ: không phải JSON, sai kind, quá lớn", () => {
    expect(parseSettingsBackupText("không phải json").ok).toBe(false);
    expect(parseSettingsBackupText(JSON.stringify({ kind: "x", version: 1, settings: {} })).ok).toBe(false);
    expect(parseSettingsBackupText(" ".repeat(300 * 1024)).ok).toBe(false);
  });
});

describe("r9 API xuất/nhập cấu hình (localhost)", () => {
  it("xuất không chứa token thiết bị; nhập khôi phục + ép tắt; file lén token bị 400 không đổi gì", async () => {
    const ctx = await makeApp();
    cleanups.push(ctx.cleanup);
    await request(ctx.app.server)
      .put("/api/settings")
      .send({ remoteEnabled: true, guestMaxFiles: 7, heicConvert: false })
      .expect(200);

    const exported = await request(ctx.app.server).get("/api/settings/export").expect(200);
    expect(exported.body.data.kind).toBe("airbridge-settings");
    expect(exported.body.data.settings.guestMaxFiles).toBe(7);
    expect(JSON.stringify(exported.body).toLowerCase()).not.toContain("token");

    // Đổi cài đặt rồi nhập lại file vừa xuất: khôi phục, remote bị ép tắt.
    await request(ctx.app.server)
      .put("/api/settings")
      .send({ guestMaxFiles: 10, heicConvert: true })
      .expect(200);
    const imported = await request(ctx.app.server)
      .post("/api/settings/import")
      .send(exported.body.data)
      .expect(200);
    expect(imported.body.data.settings.guestMaxFiles).toBe(7);
    expect(imported.body.data.settings.heicConvert).toBe(false);
    expect(imported.body.data.settings.remoteEnabled).toBe(false);
    expect(imported.body.data.forcedOff).toContain("remoteEnabled");

    // File lén chèn token: 400 và cài đặt giữ nguyên.
    const smuggled = {
      ...exported.body.data,
      settings: { ...exported.body.data.settings, guestMaxFiles: 1, tokenHash: "abc" },
    };
    await request(ctx.app.server).post("/api/settings/import").send(smuggled).expect(400);
    const after = await request(ctx.app.server).get("/api/settings").expect(200);
    expect(after.body.data.settings.guestMaxFiles).toBe(7);
  });

  it("thư mục nhận trong file không tạo được thì giữ thư mục hiện tại + báo skipped", async () => {
    const ctx = await makeApp();
    cleanups.push(ctx.cleanup);
    const blocker = path.join(ctx.downloadDir, "blocker.txt");
    await fs.mkdir(ctx.downloadDir, { recursive: true });
    await fs.writeFile(blocker, "x");
    const res = await request(ctx.app.server)
      .post("/api/settings/import")
      .send(envelope({ downloadDir: path.join(blocker, "sub"), guestMaxFiles: 5 }))
      .expect(200);
    expect(res.body.data.skipped).toContain("downloadDir");
    expect(res.body.data.settings.guestMaxFiles).toBe(5);
    expect(res.body.data.effectiveDownloadDir).toBe(ctx.downloadDir);
  });
});
