// Test fix: relay công khai mặc định không yêu cầu RELAY_REGISTER_TOKEN và không
// bao giờ rò rỉ token tự host đã lưu sang relay công khai; relay tự host vẫn giữ
// nguyên yêu cầu token >= 16 ký tự. Hoàn toàn cục bộ (mock MinimalWsClient, không gọi mạng ngoài).
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_REMOTE_RELAY_URL,
  isDefaultRemoteRelayUrl,
  remoteRelayRequiresRegisterToken,
} from "@airbridge/shared";

interface CapturedRegisterFrame {
  url: string;
  type: "REGISTER";
  room: string;
  auth: string;
  expiresAt: number;
}

const mockState = vi.hoisted(() => ({
  capturedFrames: [] as CapturedRegisterFrame[],
}));

vi.mock("../src/ws-minimal.js", async () => {
  const { EventEmitter } = await import("node:events");

  class FakeMinimalWsClient extends EventEmitter {
    private opened = false;
    private closed = false;

    constructor(private readonly urlString: string) {
      super();
    }

    get isOpen(): boolean {
      return this.opened && !this.closed;
    }

    async connect(): Promise<void> {
      if (this.closed) throw new Error("FakeMinimalWsClient already closed");
      this.opened = true;
    }

    sendJson(obj: unknown): boolean {
      if (!this.isOpen) return false;
      if (obj && typeof obj === "object" && (obj as { type?: unknown }).type === "REGISTER") {
        const frame = obj as {
          type: "REGISTER";
          room: string;
          auth: string;
          expiresAt: number;
        };
        mockState.capturedFrames.push({
          url: this.urlString,
          type: frame.type,
          room: frame.room,
          auth: frame.auth,
          expiresAt: frame.expiresAt,
        });
        queueMicrotask(() => {
          if (!this.isOpen) return;
          this.emit(
            "text",
            JSON.stringify({
              type: "REGISTERED",
              expiresAt: frame.expiresAt,
            }),
          );
        });
      }
      return true;
    }

    sendBinary(data: Uint8Array): boolean {
      void data;
      return this.isOpen;
    }

    pause(): void {
      // no-op cho mock
    }

    resume(): void {
      // no-op cho mock
    }

    close(code = 1000, reason = ""): void {
      if (this.closed) return;
      this.closed = true;
      this.opened = false;
      this.emit("close", code, reason);
    }
  }

  return {
    MinimalWsClient: FakeMinimalWsClient,
    capturedFrames: mockState.capturedFrames,
  };
});

import * as wsMinimalMock from "../src/ws-minimal.js";
import { makePairedApp, type TestContext } from "./helpers.js";

const capturedFrames = (
  wsMinimalMock as unknown as { capturedFrames: CapturedRegisterFrame[] }
).capturedFrames;

describe("v1.4.0 relay mặc định không yêu cầu RELAY_REGISTER_TOKEN", () => {
  let ctx: TestContext | null = null;

  beforeEach(() => {
    capturedFrames.length = 0;
  });

  afterEach(async () => {
    if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
  });

  it("Test A: relay công khai mặc định bật không cần token tạo được phiên với REGISTER auth rỗng", async () => {
    ctx = await makePairedApp({ remoteRelayLimits: { minFreeDiskBytes: 0 } });

    const cfg = await request(ctx.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: DEFAULT_REMOTE_RELAY_URL,
    });
    expect(cfg.status).toBe(200);
    expect(cfg.body.ok).toBe(true);
    expect(cfg.body.data.requiresRegisterToken).toBe(false);
    expect(cfg.body.data.hasRegisterToken).toBe(false);

    // Chẩn đoán không báo lỗi thiếu mã đăng ký cho relay mặc định
    const diag = await request(ctx.app.server).get("/api/diagnostics");
    expect(diag.status).toBe(200);
    const relayCheck = (diag.body.data.checks as Array<{ id: string; status: string }>).find(
      (c) => c.id === "relay",
    );
    expect(relayCheck?.status).toBe("unknown");

    const created = await request(ctx.app.server).post("/api/remote-relay/sessions").send({});
    expect(created.status).toBe(200);
    expect(created.body.ok).toBe(true);
    expect(typeof created.body.data.remoteUrl).toBe("string");
    expect(created.body.data.remoteUrl).toContain("#");
    expect(typeof created.body.data.qrDataUrl).toBe("string");
    expect(created.body.data.qrDataUrl.startsWith("data:image/png;base64,")).toBe(true);

    expect(capturedFrames).toHaveLength(1);
    expect(capturedFrames[0]?.auth).toBe("");
  });

  it("Test B: relay tự host bật nhưng thiếu token vẫn bị 400 RELAY_REGISTER_TOKEN và requiresRegisterToken=true", async () => {
    ctx = await makePairedApp({ remoteRelayLimits: { minFreeDiskBytes: 0 } });

    const cfg = await request(ctx.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: "wss://relay.example.com/ws",
    });
    expect(cfg.status).toBe(200);
    expect(cfg.body.ok).toBe(true);
    expect(cfg.body.data.requiresRegisterToken).toBe(true);
    expect(cfg.body.data.hasRegisterToken).toBe(false);

    // Chẩn đoán vẫn báo lỗi thiếu mã đăng ký cho relay tự host
    const diag = await request(ctx.app.server).get("/api/diagnostics");
    expect(diag.status).toBe(200);
    const relayCheck = (diag.body.data.checks as Array<{ id: string; status: string }>).find(
      (c) => c.id === "relay",
    );
    expect(relayCheck?.status).toBe("error");

    const created = await request(ctx.app.server).post("/api/remote-relay/sessions").send({});
    expect(created.status).toBe(400);
    expect(created.body.ok).toBe(false);
    expect(String(created.body.error)).toContain("RELAY_REGISTER_TOKEN");
    expect(capturedFrames).toHaveLength(0);
  });

  it("Test C (bảo mật): chuyển từ relay tự host đã lưu token sang relay mặc định KHÔNG rò rỉ token ra REGISTER", async () => {
    ctx = await makePairedApp({ remoteRelayLimits: { minFreeDiskBytes: 0 } });
    const selfHostToken = "self-host-secret-token-must-not-leak-0123456789";

    const selfCfg = await request(ctx.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: "wss://relay.example.com/ws",
      registerToken: selfHostToken,
    });
    expect(selfCfg.status).toBe(200);
    expect(selfCfg.body.data.hasRegisterToken).toBe(true);
    expect(selfCfg.body.data.requiresRegisterToken).toBe(true);

    const switchCfg = await request(ctx.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: DEFAULT_REMOTE_RELAY_URL,
    });
    expect(switchCfg.status).toBe(200);
    expect(switchCfg.body.data.requiresRegisterToken).toBe(false);

    const createdPublic = await request(ctx.app.server).post("/api/remote-relay/sessions").send({});
    expect(createdPublic.status).toBe(200);
    expect(capturedFrames).toHaveLength(1);
    expect(capturedFrames[0]?.auth).toBe("");

    // Đổi ngược lại relay tự host vẫn gửi đúng token tự host đã lưu
    const backCfg = await request(ctx.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: "wss://relay.example.com/ws",
    });
    expect(backCfg.status).toBe(200);
    expect(backCfg.body.data.requiresRegisterToken).toBe(true);

    const createdSelf = await request(ctx.app.server).post("/api/remote-relay/sessions").send({});
    expect(createdSelf.status).toBe(200);
    expect(capturedFrames).toHaveLength(2);
    expect(capturedFrames[1]?.auth).toBe(selfHostToken);
  });

  it("Test D (unit): isDefaultRemoteRelayUrl và remoteRelayRequiresRegisterToken kiểm tra host/scheme/path chặt chẽ", () => {
    expect(isDefaultRemoteRelayUrl(DEFAULT_REMOTE_RELAY_URL)).toBe(true);
    expect(isDefaultRemoteRelayUrl(`${DEFAULT_REMOTE_RELAY_URL}/`)).toBe(true);
    expect(isDefaultRemoteRelayUrl(`  ${DEFAULT_REMOTE_RELAY_URL}  `)).toBe(true);

    // Host giả mạo / lookalike
    expect(
      isDefaultRemoteRelayUrl("wss://airbridge-relay.trongnguyen180229.workers.dev.evil.com/ws"),
    ).toBe(false);
    expect(
      isDefaultRemoteRelayUrl("wss://evil-airbridge-relay.trongnguyen180229.workers.dev/ws"),
    ).toBe(false);
    // Sai scheme, sai path, có credentials, sai port, chuỗi rác
    expect(
      isDefaultRemoteRelayUrl("ws://airbridge-relay.trongnguyen180229.workers.dev/ws"),
    ).toBe(false);
    expect(
      isDefaultRemoteRelayUrl("wss://airbridge-relay.trongnguyen180229.workers.dev/other"),
    ).toBe(false);
    expect(
      isDefaultRemoteRelayUrl("wss://airbridge-relay.trongnguyen180229.workers.dev/"),
    ).toBe(false);
    expect(
      isDefaultRemoteRelayUrl("wss://user:pass@airbridge-relay.trongnguyen180229.workers.dev/ws"),
    ).toBe(false);
    expect(
      isDefaultRemoteRelayUrl("wss://airbridge-relay.trongnguyen180229.workers.dev:8443/ws"),
    ).toBe(false);
    expect(isDefaultRemoteRelayUrl("not-a-valid-url")).toBe(false);
    expect(isDefaultRemoteRelayUrl("")).toBe(false);

    // remoteRelayRequiresRegisterToken
    expect(remoteRelayRequiresRegisterToken("")).toBe(false);
    expect(remoteRelayRequiresRegisterToken("   ")).toBe(false);
    expect(remoteRelayRequiresRegisterToken(DEFAULT_REMOTE_RELAY_URL)).toBe(false);
    expect(remoteRelayRequiresRegisterToken(`${DEFAULT_REMOTE_RELAY_URL}/`)).toBe(false);
    expect(remoteRelayRequiresRegisterToken("wss://relay.example.com/ws")).toBe(true);
    expect(remoteRelayRequiresRegisterToken("ws://127.0.0.1:8787/ws")).toBe(true);
  });
});
