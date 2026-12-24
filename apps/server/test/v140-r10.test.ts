// Vòng r10 (Muse Spark viết): trang/trợ giúp chẩn đoán kết nối trong app —
// kiểm tra LAN IP/mDNS/HTTPS/relay/thiết bị với trạng thái trung thực từng
// mục (off ≠ lỗi, cấu hình đủ nhưng chưa thử thật = unknown, không báo đạt
// giả) + báo cáo sao chép che IP/tên máy/token/secret. UI bấm chạy/sao chép
// trên Dell/iPhone thật chưa đo — test khóa logic thuần + API + quyền truy cập.
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildDiagnostics,
  classifyIpv4,
  sanitizeDiagnosticText,
  type DiagnosticsFacts,
} from "../src/diagnostics.js";
import {
  buildDiagnosticReport,
  maskIpv4ForReport,
  sanitizeReportText,
} from "../../web/src/diagnostics.js";
import { makeApp, makePairedApp } from "./helpers.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

function facts(patch: Partial<DiagnosticsFacts> = {}): DiagnosticsFacts {
  return {
    version: "1.5.0",
    platform: "win32",
    port: 8765,
    httpsPort: 8766,
    lanAddresses: [{ name: "Wi-Fi", address: "192.168.1.23" }],
    chosenLanIp: "192.168.1.23",
    mdns: { enabled: true, active: true, hostname: "may-cua-trong.local" },
    https: { enabled: false, active: false, hasCert: false },
    relay: {
      enabled: false,
      relayUrl: "",
      senderUrl: "https://trongnguyenn111.github.io/airbridge/remote.html",
      hasRegisterToken: false,
      requiresRegisterToken: true,
      activeSessionState: null,
    },
    devices: { paired: 1, online: 1 },
    now: new Date("2026-12-24T00:00:00.000Z"),
    ...patch,
  };
}

function checkOf(diag: ReturnType<typeof buildDiagnostics>, id: string) {
  const found = diag.checks.find((c) => c.id === id);
  if (!found) throw new Error(`thiếu mục chẩn đoán ${id}`);
  return found;
}

describe("r10 phân loại IP + làm sạch chuỗi lỗi", () => {
  it("phân loại đúng riêng/link-local/loopback/công cộng/sai định dạng", () => {
    expect(classifyIpv4("192.168.1.23")).toBe("private");
    expect(classifyIpv4("10.0.0.5")).toBe("private");
    expect(classifyIpv4("172.16.0.5")).toBe("private");
    expect(classifyIpv4("172.31.255.1")).toBe("private");
    expect(classifyIpv4("172.32.0.5")).toBe("public");
    expect(classifyIpv4("169.254.1.2")).toBe("link-local");
    expect(classifyIpv4("127.0.0.1")).toBe("loopback");
    expect(classifyIpv4("8.8.8.8")).toBe("public");
    expect(classifyIpv4("999.1.1.1")).toBe("invalid");
    expect(classifyIpv4("khong-phai-ip")).toBe("invalid");
  });

  it("cắt token/secret/Bearer/URL chứa mật khẩu/fragment/chuỗi khóa dài", () => {
    const dirty =
      "lỗi Bearer abc123 token=supersecret password: hunter2 " +
      "wss://user:pass@relay.example.com/ws#s=deadbeef " +
      "0123456789abcdef0123456789abcdef0123456789abcdef";
    const clean = sanitizeDiagnosticText(dirty);
    for (const secret of ["abc123", "supersecret", "hunter2", "user:pass", "deadbeef", "0123456789abcdef"]) {
      expect(clean).not.toContain(secret);
    }
    expect(sanitizeDiagnosticText("x".repeat(500)).length).toBeLessThanOrEqual(220);
  });
});

describe("r10 trạng thái trung thực từng mục", () => {
  it("mặc định khỏe: LAN/mDNS đạt, HTTPS/relay tắt (không phải lỗi), tổng kết khớp", () => {
    const diag = buildDiagnostics(facts());
    expect(checkOf(diag, "server").status).toBe("ok");
    expect(checkOf(diag, "lan-ip").status).toBe("ok");
    expect(checkOf(diag, "mdns").status).toBe("ok");
    expect(checkOf(diag, "mdns").detail).toContain("chưa chứng minh điện thoại");
    expect(checkOf(diag, "https").status).toBe("off");
    expect(checkOf(diag, "relay").status).toBe("off");
    expect(checkOf(diag, "devices").status).toBe("ok");
    expect(diag.summary).toEqual({ ok: 4, warn: 0, error: 0, off: 2, unknown: 0 });
    expect(diag.checks).toHaveLength(6);
  });

  it("LAN: không có IP / chỉ link-local là lỗi, IP công cộng là cảnh báo, nhiều card ghi rõ địa chỉ chọn", () => {
    const none = buildDiagnostics(facts({ lanAddresses: [], chosenLanIp: "127.0.0.1" }));
    expect(checkOf(none, "lan-ip").status).toBe("error");
    const linkLocal = buildDiagnostics(
      facts({
        lanAddresses: [{ name: "Wi-Fi", address: "169.254.9.9" }],
        chosenLanIp: "169.254.9.9",
      }),
    );
    expect(checkOf(linkLocal, "lan-ip").status).toBe("error");
    expect(checkOf(linkLocal, "lan-ip").detail).toContain("DHCP");
    const pub = buildDiagnostics(
      facts({ lanAddresses: [{ name: "VPN", address: "203.0.113.7" }], chosenLanIp: "203.0.113.7" }),
    );
    expect(checkOf(pub, "lan-ip").status).toBe("warn");
    const multi = buildDiagnostics(
      facts({
        lanAddresses: [
          { name: "Wi-Fi", address: "192.168.1.23" },
          { name: "Ethernet", address: "10.0.0.5" },
        ],
      }),
    );
    expect(checkOf(multi, "lan-ip").status).toBe("ok");
    expect(checkOf(multi, "lan-ip").detail).toContain("2 địa chỉ");
  });

  it("mDNS: tắt là off, bật chưa phát là warn kèm lỗi đã làm sạch", () => {
    const off = buildDiagnostics(
      facts({ mdns: { enabled: false, active: false, hostname: "may.local" } }),
    );
    expect(checkOf(off, "mdns").status).toBe("off");
    const failed = buildDiagnostics(
      facts({
        mdns: {
          enabled: true,
          active: false,
          hostname: "may.local",
          error: "bind EADDRINUSE token=leakme123",
        },
      }),
    );
    expect(checkOf(failed, "mdns").status).toBe("warn");
    expect(checkOf(failed, "mdns").detail).toContain("EADDRINUSE");
    expect(checkOf(failed, "mdns").detail).not.toContain("leakme123");
  });

  it("HTTPS: bật chưa cert/hết hạn là lỗi, bật chưa chạy là warn, chạy thật là ok kèm giới hạn CA", () => {
    const noCert = buildDiagnostics(
      facts({ https: { enabled: true, active: false, hasCert: false } }),
    );
    expect(checkOf(noCert, "https").status).toBe("error");
    const expired = buildDiagnostics(
      facts({
        https: { enabled: true, active: true, hasCert: true, validTo: "2026-01-01T00:00:00.000Z" },
      }),
    );
    expect(checkOf(expired, "https").status).toBe("error");
    expect(checkOf(expired, "https").detail).toContain("hết hạn");
    const restart = buildDiagnostics(
      facts({
        https: {
          enabled: true,
          active: false,
          hasCert: true,
          validTo: "2027-06-01T00:00:00.000Z",
          restartRequired: true,
        },
      }),
    );
    expect(checkOf(restart, "https").status).toBe("warn");
    expect(checkOf(restart, "https").detail).toContain("khởi động lại");
    const live = buildDiagnostics(
      facts({
        https: { enabled: true, active: true, hasCert: true, validTo: "2027-06-01T00:00:00.000Z" },
      }),
    );
    expect(checkOf(live, "https").status).toBe("ok");
    expect(checkOf(live, "https").detail).toContain("chưa kiểm chứng điện thoại đã tin cậy CA");
  });

  it("relay: thiếu địa chỉ/mã đăng ký là lỗi, đủ cấu hình là unknown (không báo đạt giả), không lộ host", () => {
    const base = facts().relay;
    const noUrl = buildDiagnostics(facts({ relay: { ...base, enabled: true } }));
    expect(checkOf(noUrl, "relay").status).toBe("error");
    const noToken = buildDiagnostics(
      facts({ relay: { ...base, enabled: true, relayUrl: "wss://relay-bi-mat.example.com/ws" } }),
    );
    expect(checkOf(noToken, "relay").status).toBe("error");
    const ready = buildDiagnostics(
      facts({
        relay: {
          ...base,
          enabled: true,
          relayUrl: "wss://relay-bi-mat.example.com/ws",
          hasRegisterToken: true,
          lastError: "kết nối bị đóng secret=khong-duoc-lo",
        },
      }),
    );
    expect(checkOf(ready, "relay").status).toBe("unknown");
    expect(checkOf(ready, "relay").detail).toContain("chưa kiểm chứng relay có tới được");
    const whole = JSON.stringify(ready);
    expect(whole).not.toContain("relay-bi-mat.example.com");
    expect(whole).not.toContain("khong-duoc-lo");
  });

  it("chưa ghép thiết bị nào là warn kèm gợi ý quét QR", () => {
    const diag = buildDiagnostics(facts({ devices: { paired: 0, online: 0 } }));
    expect(checkOf(diag, "devices").status).toBe("warn");
    expect(checkOf(diag, "devices").hint).toContain("QR");
  });
});

describe("r10 báo cáo sao chép phía web: che IP/tên máy/bí mật", () => {
  it("che 2 octet cuối IP, tên .local, token/secret/fragment; giữ trạng thái + gợi ý", () => {
    expect(maskIpv4ForReport("192.168.1.23")).toBe("192.168.x.x");
    expect(maskIpv4ForReport("khong-phai-ip")).toBe("khong-phai-ip");
    expect(sanitizeReportText("mở http://may-cua-trong.local:8765 token=abc")).toBe(
      "mở http://<ten-may>.local:8765 token=<đã che>",
    );
    const diag = buildDiagnostics(
      facts({
        relay: {
          enabled: true,
          relayUrl: "wss://relay.example.com/ws",
          senderUrl: "https://trongnguyenn111.github.io/airbridge/remote.html",
          hasRegisterToken: true,
          requiresRegisterToken: true,
          activeSessionState: "waiting_peer",
        },
      }),
    );
    const report = buildDiagnosticReport(diag);
    expect(report).toContain("Báo cáo chẩn đoán kết nối");
    expect(report).toContain("192.168.x.x");
    expect(report).not.toContain("192.168.1.23");
    expect(report).not.toContain("may-cua-trong");
    expect(report).toContain("[Chưa kiểm chứng] Gửi từ xa");
    expect(report).toContain("Gợi ý:");
    expect(report.toLowerCase()).not.toContain("bearertoken");
  });
});

describe("r10 API /api/diagnostics: quyền truy cập + không bí mật", () => {
  it("localhost xem được đủ 6 mục, không chứa token/secret/tên thiết bị", async () => {
    const ctx = await makePairedApp();
    cleanups.push(ctx.cleanup);
    const res = await request(ctx.app.server).get("/api/diagnostics");
    expect(res.status).toBe(200);
    const data = res.body.data as ReturnType<typeof buildDiagnostics>;
    expect(data.checks.map((c) => c.id)).toEqual([
      "server",
      "lan-ip",
      "mdns",
      "https",
      "relay",
      "devices",
    ]);
    const total = Object.values(data.summary).reduce((a, b) => a + b, 0);
    expect(total).toBe(6);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(ctx.token);
    expect(text).not.toContain("iPhone test");
    expect(text.toLowerCase()).not.toContain("tokenhash");
    // Thiết bị đã ghép (Bearer hợp lệ) cũng xem được từ điện thoại.
    const paired = await request(ctx.app.server).get("/api/diagnostics").set(ctx.auth);
    expect(paired.status).toBe(200);
  });

  it("token sai bị 401, token khách QR bị chặn 403 kể cả qua localhost", async () => {
    const ctx = await makeApp();
    cleanups.push(ctx.cleanup);
    const bad = await request(ctx.app.server)
      .get("/api/diagnostics")
      .set("Authorization", "Bearer token-sai-hoan-toan");
    expect(bad.status).toBe(401);

    const created = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Khách r10" });
    expect(created.status).toBe(200);
    const guestToken = (created.body.data as { token: string }).token;
    const guest = await request(ctx.app.server)
      .get("/api/diagnostics")
      .set("x-guest-token", guestToken);
    expect(guest.status).toBe(403);
  });
});
