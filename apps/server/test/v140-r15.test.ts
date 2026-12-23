// Vòng r15 (Muse Spark viết): kiểm chứng bảo mật toàn diện auth/guest/relay/
// power/settings export. Lỗi thật tìm được + đã sửa:
// 1) CHÍ TỬ: hook bảo mật so pathname THÔ trong khi Fastify giải mã
//    percent-encoding trước khi khớp route — `/%61pi/settings/export` khớp
//    route thật nhưng qua mặt kiểm tra Origin/Host/cách ly token khách
//    (CSRF từ trang lạ + DNS rebinding đọc/ghi cấu hình chủ PC).
// 2) Thiết bị đã ghép đôi quản lý được phiên khách (tạo auto-accept vượt giới
//    hạn chủ PC, thu hồi phiên của chủ, tự duyệt mục cách ly khách/relay) và
//    nhận sự kiện guest-pending chứa nội dung khách qua WS — nay localhost-only
//    + phát WS chỉ cho desktop, khớp mô hình "chờ chủ PC duyệt".
// 3) Relay phía PC: khung text điều khiển không chịu trần hàng đợi inbound
//    (relay flood PING phình RAM); FIN lỗi khi ghi hàng chờ để lại file .bin
//    mồ côi ăn quota cách ly.
// 4) GuestRateLimiter không dọn bucket hết hạn (Map phình theo IP/phiên).
// 5) Hộp xác nhận nhập cấu hình không hiện trường chuyển hướng
//    (downloadDir/relay/trang gửi) của file lạ.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { isProtectedPathname, normalizedPathname } from "../src/app.js";
import { GuestRateLimiter } from "../src/guest.js";
import { redirectSettingsInBackup } from "../../web/src/settings-backup.js";
import { makePairedApp } from "./helpers.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const LAN = "192.168.1.50";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

describe("r15 chuẩn hóa pathname chống qua mặt hook bảo mật", () => {
  it("giải mã đúng một lớp percent-encoding như router", () => {
    expect(normalizedPathname("/%61pi/settings/export")).toBe("/api/settings/export");
    expect(normalizedPathname("/api/%73ettings?token=x")).toBe("/api/settings");
    expect(normalizedPathname("/%77s?token=x")).toBe("/ws");
    // Mã hóa hai lớp: router cũng chỉ giải một lớp nên không khớp route API.
    expect(normalizedPathname("/%2561pi/settings")).toBe("/%61pi/settings");
    expect(isProtectedPathname(normalizedPathname("/%61pi/settings"))).toBe(true);
    expect(isProtectedPathname("/desktop")).toBe(false);
    // Encoding hỏng: fail-closed, vẫn áp kiểm tra.
    expect(isProtectedPathname(normalizedPathname("/api/%zz"))).toBe(true);
  });

  it("integration: đường dẫn mã hóa vẫn bị chặn Origin lạ / Host rebinding / token khách", async () => {
    const ctx = await makePairedApp();
    cleanups.push(ctx.cleanup);
    const { app, adapter } = ctx;

    // Origin lạ (trang web khác gọi vào PC): mọi biến thể mã hóa đều 403.
    for (const url of [
      "/api/settings/export",
      "/%61pi/settings/export",
      "/api/%73ettings/export",
      "/%61%70%69/settings/export",
    ]) {
      const res = await app.inject({
        method: "GET",
        url,
        headers: { origin: "http://evil.example", host: "127.0.0.1:8765" },
      });
      expect(res.statusCode, url).toBe(403);
      expect(res.body).not.toContain("airbridge-settings");
    }

    // DNS rebinding: Host là tên miền lạ trỏ về 127.0.0.1, không Origin.
    const rebound = await app.inject({
      method: "GET",
      url: "/%61pi/settings/export",
      headers: { host: "evil.example:8765" },
    });
    expect(rebound.statusCode).toBe(403);

    // CSRF POST không cần body (mở thư mục trên PC) qua đường mã hóa: bị chặn,
    // adapter không bị gọi.
    const csrf = await app.inject({
      method: "POST",
      url: "/%61pi/open-folder",
      headers: { origin: "http://evil.example", host: "127.0.0.1:8765" },
      payload: {},
    });
    expect(csrf.statusCode).toBe(403);
    expect(adapter.openedFolders).toHaveLength(0);

    // Token khách qua đường mã hóa vẫn bị cách ly 403 (không tụt xuống 401/lọt).
    const guest = await app.inject({
      method: "POST",
      url: "/api/guest/sessions",
      payload: { label: "r15" },
    });
    expect(guest.statusCode).toBe(200);
    const guestToken = guest.json().data.token as string;
    for (const url of ["/api/settings", "/%61pi/settings", "/%61pi/remote"]) {
      const res = await app.inject({
        method: "GET",
        url,
        remoteAddress: LAN,
        headers: { authorization: `Bearer ${guestToken}` },
      });
      expect(res.statusCode, url).toBe(403);
    }

    // Đường hợp lệ không mã hóa vẫn hoạt động bình thường.
    const ok = await app.inject({ method: "GET", url: "/api/settings/export" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.kind).toBe("airbridge-settings");
  });
});

describe("r15 quản lý phiên khách chỉ dành cho chủ PC (localhost)", () => {
  it("thiết bị đã ghép đôi không tạo/xem/thu hồi/duyệt/từ chối được; localhost vẫn được", async () => {
    const ctx = await makePairedApp();
    cleanups.push(ctx.cleanup);
    const { app, auth } = ctx;

    // Chủ PC tạo phiên + khách gửi chữ vào hàng chờ.
    const created = await app.inject({
      method: "POST",
      url: "/api/guest/sessions",
      payload: { label: "của chủ" },
    });
    expect(created.statusCode).toBe(200);
    const sessionId = created.json().data.session.id as string;
    const guestToken = created.json().data.token as string;
    const sent = await app.inject({
      method: "POST",
      url: "/api/guest/public/text",
      remoteAddress: "192.168.1.60",
      headers: { "x-guest-token": guestToken },
      payload: { text: "chờ chủ duyệt" },
    });
    expect(sent.statusCode).toBe(200);
    const pendingId = sent.json().data.item.id as string;

    // Thiết bị đã ghép (LAN + Bearer hợp lệ): mọi thao tác quản lý đều 403,
    // kể cả tạo phiên auto-accept vượt giới hạn chủ PC đã đặt.
    const pairedAttempts: Array<{ method: "GET" | "POST" | "DELETE"; url: string; payload?: object }> = [
      {
        method: "POST",
        url: "/api/guest/sessions",
        payload: { label: "by-phone", requireApproval: false, maxFileMb: 500, maxTotalMb: 2048, maxFiles: 100, ttlMinutes: 60 },
      },
      { method: "GET", url: "/api/guest/sessions" },
      { method: "DELETE", url: `/api/guest/sessions/${sessionId}` },
      { method: "GET", url: "/api/guest/pending" },
      { method: "POST", url: `/api/guest/pending/${pendingId}/approve`, payload: {} },
      { method: "POST", url: `/api/guest/pending/${pendingId}/reject`, payload: {} },
    ];
    for (const attempt of pairedAttempts) {
      const res = await app.inject({
        method: attempt.method,
        url: attempt.url,
        remoteAddress: LAN,
        headers: auth,
        ...(attempt.payload ? { payload: attempt.payload } : {}),
      });
      expect(res.statusCode, `${attempt.method} ${attempt.url}`).toBe(403);
    }

    // Phiên của chủ chưa bị thu hồi, mục chờ vẫn còn để chủ PC duyệt.
    const listed = await app.inject({ method: "GET", url: "/api/guest/sessions" });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data.sessions).toHaveLength(1);
    expect(listed.json().data.sessions[0].revoked).toBe(false);
    expect(listed.json().data.pending).toHaveLength(1);

    const approved = await app.inject({
      method: "POST",
      url: `/api/guest/pending/${pendingId}/approve`,
      payload: {},
    });
    expect(approved.statusCode).toBe(200);

    const revoked = await app.inject({
      method: "DELETE",
      url: `/api/guest/sessions/${sessionId}`,
    });
    expect(revoked.statusCode).toBe(200);
  });

  it("sự kiện guest-pending/guest-session chỉ phát cho desktop, không cho thiết bị ghép", () => {
    const app = read("apps/server/src/app.ts");
    expect(app).not.toMatch(/[^o]broadcast\(\{ type: "guest-/);
    expect(app).toContain('broadcastToDesktop({ type: "guest-pending"');
    expect(app).toContain('broadcastToDesktop({ type: "guest-session"');
  });
});

describe("r15 relay phía PC: trần hàng đợi text + dọn file mồ côi", () => {
  it("khung text điều khiển chịu cùng trần pendingInbound như khung nhị phân", () => {
    const relay = read("apps/server/src/remote-relay.ts");
    const textHandler = relay.slice(relay.indexOf('rt.ws.on("text"'), relay.indexOf('rt.ws.on("binary"'));
    expect(textHandler).toContain("rt.pendingInbound += 1");
    expect(textHandler).toContain("hardCap");
    expect(textHandler).toContain("4429");
  });

  it("FIN lỗi khi ghi hàng chờ duyệt thì xóa file .bin vừa đổi tên", () => {
    const relay = read("apps/server/src/remote-relay.ts");
    expect(relay).toContain("PENDING_SAVE_FAILED");
    expect(relay).toContain("await fsp.rm(finalPath, { force: true })");
  });
});

describe("r15 GuestRateLimiter dọn bucket hết hạn", () => {
  it("Map không phình vô hạn theo IP/phiên cũ", () => {
    const limiter = new GuestRateLimiter({ uploadWindowMs: 1000, infoWindowMs: 1000 });
    const t0 = 1_000_000;
    for (let i = 0; i < 1100; i += 1) {
      limiter.check(`ip:10.0.${Math.floor(i / 250)}.${i % 250}`, "info", t0);
    }
    const buckets = (limiter as unknown as { buckets: Map<string, number[]> }).buckets;
    expect(buckets.size).toBe(1100);
    // Sau khi mọi cửa sổ hết hạn, lượt check kế tiếp dọn sạch bucket cũ.
    limiter.check("ip:192.168.1.9", "info", t0 + 5000);
    expect(buckets.size).toBe(1);
    // Giới hạn vẫn hoạt động sau khi dọn.
    const tight = new GuestRateLimiter({ infoMax: 2, infoWindowMs: 60_000 });
    expect(tight.check("s:x", "info", t0).allowed).toBe(true);
    expect(tight.check("s:x", "info", t0 + 1).allowed).toBe(true);
    expect(tight.check("s:x", "info", t0 + 2).allowed).toBe(false);
  });
});

describe("r15 nhập cấu hình: hiện trường chuyển hướng trước khi xác nhận", () => {
  it("redirectSettingsInBackup liệt kê downloadDir/relay/trang gửi không rỗng", () => {
    const fields = redirectSettingsInBackup({
      kind: "airbridge-settings",
      version: 1,
      settings: {
        downloadDir: "D:\\Downloads\\AirBridge",
        remoteRelayUrl: "wss://relay.example.com/ws",
        remoteRelaySenderUrl: "https://evil.example/send",
        heicConvert: true,
      },
    });
    expect(fields.map((f) => f.key)).toEqual([
      "downloadDir",
      "remoteRelayUrl",
      "remoteRelaySenderUrl",
    ]);
    expect(fields[2]?.value).toBe("https://evil.example/send");
    expect(
      redirectSettingsInBackup({
        kind: "airbridge-settings",
        version: 1,
        settings: { downloadDir: "", remoteRelayUrl: "  " },
      }),
    ).toEqual([]);
    // UI hộp xác nhận thực sự render cảnh báo này.
    const desktop = read("apps/web/src/components/DesktopApp.tsx");
    expect(desktop).toContain("redirectSettingsInBackup(pendingSettingsImport.envelope)");
    expect(desktop).toContain("Chỉ nhập nếu đây đúng là máy/relay của bạn");
  });
});
