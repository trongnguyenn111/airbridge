// Test double cho PlatformAdapter — CHỈ dùng trong test, không phải luồng chính.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import request from "supertest";
import type { RemoteAction, RemoteCommand } from "@airbridge/shared";
import { createApp } from "../src/app.js";
import type { GuestRateLimitConfig } from "../src/guest.js";
import type { LogStream } from "../src/logger.js";
import type { ClipboardReadResult, PlatformAdapter, PlatformResult } from "../src/platform.js";
import type { RemoteRateLimitConfig } from "../src/remote.js";

export class FakeAdapter implements PlatformAdapter {
  readonly platform = "fake-test";
  readonly supportsClipboard = true;
  supportsOpenFile = true;
  supportsOpenFolder = true;
  supportsRemote = true;
  remoteMode: "windows" | "mock" | "unsupported" = "windows";
  systemClipboard = "";
  openedUrls: string[] = [];
  openedFiles: string[] = [];
  openedFolders: string[] = [];
  remoteActions: RemoteAction[] = [];
  remoteCommands: RemoteCommand[] = [];
  failOpenUrl = false;
  failOpenFileUnsupported = false;
  failReadClipboardError: string | null = null;

  async readClipboard(): Promise<ClipboardReadResult> {
    if (this.failReadClipboardError) {
      return { ok: false, error: this.failReadClipboardError };
    }
    return { ok: true, text: this.systemClipboard };
  }
  async writeClipboard(text: string): Promise<PlatformResult> {
    this.systemClipboard = text;
    return { ok: true };
  }
  async openUrl(url: string): Promise<PlatformResult> {
    if (this.failOpenUrl) return { ok: false, unsupported: true, error: "fake: không mở được" };
    this.openedUrls.push(url);
    return { ok: true };
  }
  async openFile(filePath: string): Promise<PlatformResult> {
    if (this.failOpenFileUnsupported) {
      return { ok: false, unsupported: true, error: "fake: mở file không hỗ trợ" };
    }
    this.openedFiles.push(filePath);
    return { ok: true };
  }
  async openFolder(dir: string): Promise<PlatformResult> {
    this.openedFolders.push(dir);
    return { ok: true };
  }
  async remote(command: RemoteCommand): Promise<PlatformResult> {
    this.remoteActions.push(command.action);
    this.remoteCommands.push(command);
    return { ok: true };
  }
  async startMdns(): Promise<PlatformResult> {
    return { ok: false, unsupported: true, error: "fake: mDNS unsupported" };
  }
}

export interface TestContext {
  app: FastifyInstance;
  adapter: FakeAdapter;
  dataDir: string;
  downloadDir: string;
  token: string;
  deviceId: string;
  auth: { Authorization: string };
  cleanup: () => Promise<void>;
}

export interface MakeAppOptions {
  pinTtlMs?: number;
  webDist?: string;
  logStream?: LogStream;
  uploadIdleTimeoutMs?: number;
  wsHeartbeatMs?: number;
  remoteRateLimit?: Partial<RemoteRateLimitConfig>;
  guestRateLimit?: Partial<GuestRateLimitConfig>;
  resumableTtlMs?: number;
  https?: { key: string; cert: string };
  adapter?: PlatformAdapter;
}

export async function makeApp(
  options: MakeAppOptions = {},
): Promise<Omit<TestContext, "token" | "deviceId" | "auth">> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "airbridge-test-"));
  const dataDir = path.join(root, "data");
  const downloadDir = path.join(root, "downloads");
  const fakeAdapter = new FakeAdapter();
  const adapter = options.adapter ?? fakeAdapter;
  const app = await createApp({
    dataDir,
    downloadDir,
    adapter,
    clipboardPollMs: 0,
    ...(options.pinTtlMs !== undefined ? { pinTtlMs: options.pinTtlMs } : {}),
    ...(options.webDist ? { webDist: options.webDist } : {}),
    ...(options.logStream ? { logStream: options.logStream } : {}),
    ...(options.uploadIdleTimeoutMs !== undefined
      ? { uploadIdleTimeoutMs: options.uploadIdleTimeoutMs }
      : {}),
    ...(options.wsHeartbeatMs !== undefined ? { wsHeartbeatMs: options.wsHeartbeatMs } : {}),
    ...(options.remoteRateLimit ? { remoteRateLimit: options.remoteRateLimit } : {}),
    ...(options.guestRateLimit ? { guestRateLimit: options.guestRateLimit } : {}),
    ...(options.resumableTtlMs !== undefined ? { resumableTtlMs: options.resumableTtlMs } : {}),
    ...(options.https ? { https: options.https } : {}),
  });
  await app.ready();
  return {
    app,
    adapter: fakeAdapter,
    dataDir,
    downloadDir,
    cleanup: async () => {
      await app.close();
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}

export async function pairDevice(
  app: FastifyInstance,
  deviceName = "iPhone test",
): Promise<{ token: string; deviceId: string; auth: { Authorization: string } }> {
  const created = await request(app.server).post("/api/pairing/create").send({});
  if (created.status !== 200) throw new Error(`create PIN failed: ${created.status}`);
  const pin = (created.body as { data: { pin: string } }).data.pin;
  const verified = await request(app.server)
    .post("/api/pairing/verify")
    .send({ pin, deviceName });
  if (verified.status !== 200) throw new Error(`verify PIN failed: ${verified.status}`);
  const data = (verified.body as { data: { token: string; deviceId: string } }).data;
  return { token: data.token, deviceId: data.deviceId, auth: { Authorization: `Bearer ${data.token}` } };
}

export async function makePairedApp(options: MakeAppOptions = {}): Promise<TestContext> {
  const base = await makeApp(options);
  const paired = await pairDevice(base.app);
  return { ...base, ...paired };
}
