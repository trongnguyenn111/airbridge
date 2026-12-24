// Máy khách Remote Relay phía PC (AirBridge v1.4.0 — gửi file khác mạng mã hóa đầu-cuối).
// Thiết kế được Opus 5.5 (Arena Router) review:
// - Mặc định TẮT; chỉ kết nối ra ngoài (outbound) tới relay WebSocket tự host do chủ PC cấu hình.
// - Không mở cổng LAN ra Internet, không gửi LAN token qua relay, không điều khiển PC qua relay.
// - QR chứa URL trang gửi tin cậy độc lập relay (GitHub Pages docs/remote.html) + fragment bí mật.
// - Chỉ đánh dấu QR đã dùng sau PHONE_FIN hợp lệ; ghi file tạm vào khu cách ly bằng tên UUID ngẫu nhiên,
//   kiểm tra quota đĩa và manifestHash (SHA-256 dãy hash chunk) trước khi đưa vào danh sách chờ duyệt.
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import QRCode from "qrcode";
import type {
  RemoteRelayLimits,
  RemoteRelaySessionCreated,
  RemoteRelaySessionInfo,
  RemoteRelaySessionState,
} from "@airbridge/shared";
import { classifyFile, toPosixRelativePath } from "./inbox.js";
import {
  AeadChannel,
  AeadFrameError,
  FRAME_TYPE_ENCRYPTED,
  FRAME_TYPE_HANDSHAKE,
  REMOTE_CHUNK_BYTES,
  REMOTE_IDLE_TIMEOUT_MS,
  REMOTE_MAX_FILE_BYTES,
  REMOTE_MAX_INFLIGHT,
  REMOTE_MAX_SESSION_MS,
  REMOTE_PROTOCOL_VERSION,
  REMOTE_QR_TTL_MS,
  REMOTE_QUARANTINE_QUOTA_BYTES,
  buildCanonicalTranscript,
  buildRemoteQrUrl,
  computeHandshakeProof,
  constantTimeEqual,
  decodeAppPayload,
  decodeHandshakeFrame,
  deriveSessionKeys,
  encodeAppControl,
  encodeHandshakeFrame,
  fromBase64Url,
  generateP256KeyPair,
  toBase64Url,
  verifyHandshakeProof,
  type AppControlMessage,
  type DerivedSessionKeys,
  type EphemeralP256KeyPair,
} from "./remote-crypto.js";
import { MinimalWsClient } from "./ws-minimal.js";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const MAX_RECENT_SESSIONS = 10;

/**
 * Ghi đủ toàn bộ buffer xuống FileHandle bằng vòng lặp (xử lý partial write POSIX/Windows)
 * và chỉ cập nhật callback hash trên đúng lát byte đã được xác nhận ghi xuống đĩa.
 */
export async function writeAllToHandle(
  handle: Pick<fsp.FileHandle, "write">,
  data: Uint8Array,
  onWrittenSlice?: (slice: Uint8Array) => void,
): Promise<number> {
  let writtenTotal = 0;
  while (writtenTotal < data.length) {
    const remaining = data.subarray(writtenTotal);
    const { bytesWritten } = await handle.write(remaining, 0, remaining.length);
    if (!Number.isInteger(bytesWritten) || bytesWritten <= 0 || bytesWritten > remaining.length) {
      throw new Error("Ghi dữ liệu vào file tạm thất bại (partial write không hợp lệ)");
    }
    const writtenSlice = remaining.subarray(0, bytesWritten);
    onWrittenSlice?.(writtenSlice);
    writtenTotal += bytesWritten;
  }
  return writtenTotal;
}

export interface RemoteReceivedFileEvent {
  sessionId: string;
  sessionLabel: string;
  displayName: string;
  size: number;
  mime?: string;
  sha256: string;
  manifestHash: string;
  quarantineRelPath: string;
  category: ReturnType<typeof classifyFile>["category"];
  categoryLabel: string;
  dangerous: boolean;
  warning?: string;
}

export interface RemoteRelayManagerOptions {
  guestQuarantineDir: string;
  sanitizeFilename: (raw: string) => string;
  serverName?: string;
  limits?: Partial<RemoteRelayLimits> & {
    minFreeDiskBytes?: number;
    /** Tổng thời gian tối đa cho phép PING giữ phiên khi không truyền thêm file (mặc định 10 phút). */
    maxIdleKeepaliveMs?: number;
    /** Chu kỳ PC gửi PING định kỳ (ms; mặc định ~1/3 idleTimeoutMs, tối đa 20s). */
    pingIntervalMs?: number;
  };
  /** Cho phép test tự ký TLS cục bộ (mặc định true). */
  tlsRejectUnauthorized?: boolean;
  onSessionUpdate?: (session: RemoteRelaySessionInfo | null) => void;
  onFileReceived: (event: RemoteReceivedFileEvent) => Promise<{ pendingId: string }>;
  onLog?: (event: string, detail?: string) => void;
}

interface ActiveFileTransfer {
  fileId: string;
  displayName: string;
  mime?: string;
  declaredSize: number;
  totalChunks: number;
  expectedIndex: number;
  receivedBytes: number;
  tmpPath: string;
  handle: fsp.FileHandle;
  fileHasher: crypto.Hash;
  manifestHasher: crypto.Hash;
}

interface PendingHandshake {
  keys: DerivedSessionKeys;
  transcriptBytes: Uint8Array;
}

interface ActiveRelayRuntime {
  info: RemoteRelaySessionInfo;
  keyPair: EphemeralP256KeyPair;
  qrSecret: Uint8Array;
  ws: MinimalWsClient;
  pendingHandshake: PendingHandshake | null;
  aead: AeadChannel | null;
  activeFile: ActiveFileTransfer | null;
  inboundQueue: Promise<void>;
  sendLock: Promise<void>;
  pendingInbound: number;
  lastPeerRxAt: number;
  lastTransferActivityAt: number;
  qrExpiryTimer: ReturnType<typeof setTimeout> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  maxLifeTimer: ReturnType<typeof setTimeout> | null;
  pingTimer: ReturnType<typeof setInterval> | null;
  closing: boolean;
}

export class RemoteRelayManager {
  private readonly remoteQuarantineDir: string;
  private readonly limits: RemoteRelayLimits;
  private readonly minFreeDiskBytes: number;
  private readonly maxIdleKeepaliveMs: number;
  private readonly pingIntervalMs: number;
  private readonly serverName: string;
  private active: ActiveRelayRuntime | null = null;
  private sessionOpLock: Promise<void> = Promise.resolve();
  private readonly recent: RemoteRelaySessionInfo[] = [];

  constructor(private readonly opts: RemoteRelayManagerOptions) {
    this.remoteQuarantineDir = path.join(opts.guestQuarantineDir, "remote");
    this.limits = {
      maxFileBytes: opts.limits?.maxFileBytes ?? REMOTE_MAX_FILE_BYTES,
      maxQuotaBytes: opts.limits?.maxQuotaBytes ?? REMOTE_QUARANTINE_QUOTA_BYTES,
      chunkBytes: opts.limits?.chunkBytes ?? REMOTE_CHUNK_BYTES,
      maxInflight: opts.limits?.maxInflight ?? REMOTE_MAX_INFLIGHT,
      idleTimeoutMs: opts.limits?.idleTimeoutMs ?? REMOTE_IDLE_TIMEOUT_MS,
      maxSessionMs: opts.limits?.maxSessionMs ?? REMOTE_MAX_SESSION_MS,
      qrTtlMs: opts.limits?.qrTtlMs ?? REMOTE_QR_TTL_MS,
    };
    this.minFreeDiskBytes = opts.limits?.minFreeDiskBytes ?? 64 * 1024 * 1024;
    this.maxIdleKeepaliveMs =
      opts.limits?.maxIdleKeepaliveMs ??
      Math.min(10 * 60 * 1000, this.limits.idleTimeoutMs * 10);
    this.pingIntervalMs =
      opts.limits?.pingIntervalMs ??
      Math.max(50, Math.min(20_000, Math.floor(this.limits.idleTimeoutMs / 3)));
    this.serverName = opts.serverName ?? os.hostname();
  }

  /** Hàng đợi tuần tự hóa vòng đời phiên (createSession / closeActiveSession) chống phòng mồ côi. */
  private withSessionLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.sessionOpLock.then(fn, fn);
    this.sessionOpLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  getLimits(): RemoteRelayLimits {
    return { ...this.limits };
  }

  getActiveSession(): RemoteRelaySessionInfo | null {
    return this.active ? this.cloneInfo(this.active.info) : null;
  }

  getRecentSessions(): RemoteRelaySessionInfo[] {
    return this.recent.map((s) => this.cloneInfo(s));
  }

  private cloneInfo(info: RemoteRelaySessionInfo): RemoteRelaySessionInfo {
    return {
      ...info,
      ...(info.currentFile ? { currentFile: { ...info.currentFile } } : {}),
    };
  }

  private recordRecent(info: RemoteRelaySessionInfo): void {
    const snap = this.cloneInfo(info);
    const idx = this.recent.findIndex((x) => x.id === snap.id);
    if (idx >= 0) this.recent[idx] = snap;
    else this.recent.unshift(snap);
    if (this.recent.length > MAX_RECENT_SESSIONS) {
      this.recent.splice(MAX_RECENT_SESSIONS);
    }
  }

  private emitUpdate(): void {
    const snap = this.active ? this.cloneInfo(this.active.info) : null;
    if (snap) this.recordRecent(snap);
    this.opts.onSessionUpdate?.(snap);
  }

  async createSession(params: {
    relayUrl: string;
    senderUrl: string;
    registerToken: string;
    label?: string;
    ttlMs?: number;
  }): Promise<RemoteRelaySessionCreated> {
    return this.withSessionLock(() => this.createSessionUnlocked(params));
  }

  private async createSessionUnlocked(params: {
    relayUrl: string;
    senderUrl: string;
    registerToken: string;
    label?: string;
    ttlMs?: number;
  }): Promise<RemoteRelaySessionCreated> {
    // Đóng phiên cũ nếu đang tồn tại trước khi mở phiên mới (được bảo vệ bởi mutex sessionOpLock)
    if (this.active) {
      await this.closeActiveSessionUnlocked("replaced_by_new_session");
    }

    await fsp.mkdir(this.remoteQuarantineDir, { recursive: true });

    const now = Date.now();
    const requestedTtl =
      typeof params.ttlMs === "number" && Number.isFinite(params.ttlMs)
        ? Math.round(params.ttlMs)
        : this.limits.qrTtlMs;
    const ttlMs = Math.max(100, Math.min(15 * 60 * 1000, requestedTtl));
    const expiresAt = now + ttlMs;
    const room = crypto.randomBytes(16).toString("hex"); // 128-bit random room ID
    const qrSecret = new Uint8Array(crypto.randomBytes(32)); // 256-bit random secret (KHÔNG gửi tới relay)
    const keyPair = await generateP256KeyPair();
    const label = (params.label ?? "").trim().slice(0, 48) || "Gửi từ xa";

    // ?room= lets stateless-edge relays (Cloudflare Durable Objects) route to
    // the room object before the REGISTER frame; self-hosted relays ignore it.
    const relayConnectUrl = (() => {
      try {
        const u = new URL(params.relayUrl);
        u.searchParams.set("room", room);
        return u.toString();
      } catch {
        return params.relayUrl;
      }
    })();
    const ws = new MinimalWsClient(relayConnectUrl, {
      maxMessageBytes: 512 * 1024,
      connectTimeoutMs: 10_000,
      ...(this.opts.tlsRejectUnauthorized === false ? { rejectUnauthorized: false } : {}),
    });

    await ws.connect();

    let finalExpiresAt: number;
    let remoteUrl: string;
    let qrDataUrl: string;
    try {
      // Gửi REGISTER kèm credential của chủ PC (tuyệt đối không gửi qrSecret hay LAN token)
      const registered = await new Promise<
        { ok: true; expiresAt: number } | { ok: false; error: string }
      >((resolve) => {
        let settled = false;
        const done = (res: { ok: true; expiresAt: number } | { ok: false; error: string }) => {
          if (settled) return;
          settled = true;
          clearTimeout(regTimer);
          ws.off("text", onText);
          ws.off("close", onClose);
          ws.off("error", onError);
          resolve(res);
        };
        const regTimer = setTimeout(() => {
          done({ ok: false, error: "Relay không phản hồi đăng ký phòng" });
        }, 8_000);
        regTimer.unref();

        const onText = (text: string) => {
          try {
            const msg = JSON.parse(text) as { type?: string; expiresAt?: number; message?: string };
            if (msg.type === "REGISTERED") {
              done({
                ok: true,
                expiresAt:
                  typeof msg.expiresAt === "number" && Number.isFinite(msg.expiresAt)
                    ? Math.min(expiresAt, msg.expiresAt)
                    : expiresAt,
              });
              return;
            }
            if (msg.type === "ERROR") {
              done({ ok: false, error: msg.message || "Relay từ chối đăng ký phòng" });
            }
          } catch {
            done({ ok: false, error: "Phản hồi đăng ký phòng từ relay không hợp lệ" });
          }
        };
        const onClose = () => done({ ok: false, error: "Relay đóng kết nối khi đang đăng ký phòng" });
        const onError = (err: Error) => done({ ok: false, error: err.message });

        ws.on("text", onText);
        ws.on("close", onClose);
        ws.on("error", onError);
        ws.sendJson({
          type: "REGISTER",
          room,
          auth: params.registerToken,
          expiresAt,
        });
      });

      if (!registered.ok) {
        throw new Error(registered.error);
      }

      finalExpiresAt = registered.expiresAt;
      remoteUrl = buildRemoteQrUrl(params.senderUrl, {
        version: REMOTE_PROTOCOL_VERSION,
        relayUrl: params.relayUrl,
        room,
        expires: finalExpiresAt,
        pcPubRaw: keyPair.publicRaw,
        secret: qrSecret,
        pcName: this.serverName,
      });
      qrDataUrl = await QRCode.toDataURL(remoteUrl, {
        margin: 2,
        width: 280,
        errorCorrectionLevel: "M",
      });
      if (!ws.isOpen) {
        throw new Error("Kết nối tới relay đã đóng trong lúc tạo mã QR");
      }
    } catch (err) {
      ws.close(1000, "create_failed");
      throw err;
    }

    const info: RemoteRelaySessionInfo = {
      id: crypto.randomUUID(),
      room,
      label,
      state: "waiting_peer",
      createdAt: new Date(now).toISOString(),
      expiresAt: finalExpiresAt,
      ttlMs: Math.max(100, finalExpiresAt - now),
      used: false,
      relayUrl: params.relayUrl,
      senderUrl: params.senderUrl,
      receivedFiles: 0,
      receivedBytes: 0,
    };

    const runtime: ActiveRelayRuntime = {
      info,
      keyPair,
      qrSecret,
      ws,
      pendingHandshake: null,
      aead: null,
      activeFile: null,
      inboundQueue: Promise.resolve(),
      sendLock: Promise.resolve(),
      pendingInbound: 0,
      lastPeerRxAt: now,
      lastTransferActivityAt: now,
      qrExpiryTimer: null,
      idleTimer: null,
      maxLifeTimer: null,
      pingTimer: null,
      closing: false,
    };

    this.active = runtime;
    this.attachRuntimeHandlers(runtime);
    this.emitUpdate();

    this.opts.onLog?.("remote_relay.session_created", `room=${room.slice(0, 8)}`);
    return {
      session: this.cloneInfo(info),
      remoteUrl,
      qrDataUrl,
    };
  }

  private attachRuntimeHandlers(rt: ActiveRelayRuntime): void {
    const qrRemaining = Math.max(50, rt.info.expiresAt - Date.now());
    rt.qrExpiryTimer = setTimeout(() => {
      if (rt.closing) return;
      if (!rt.info.used) {
        void this.terminateRuntime(rt, "expired", "Mã QR gửi từ xa đã hết hạn", 4410);
      }
    }, qrRemaining);
    rt.qrExpiryTimer.unref();

    rt.maxLifeTimer = setTimeout(() => {
      if (rt.closing) return;
      void this.terminateRuntime(
        rt,
        "closed",
        "Phiên đã đạt giới hạn thời gian tối đa (2 giờ)",
        4410,
      );
    }, this.limits.maxSessionMs);
    rt.maxLifeTimer.unref();

    // PING định kỳ phía PC:
    // - Khi waiting_peer: gửi JSON PING tới relay để giữ kết nối qua reverse proxy (Caddy/Nginx/Cloudflare).
    // - Khi đã kết nối E2EE: gửi E2EE PING định kỳ nếu peer vẫn còn phản hồi & chưa quá trần keepalive bỏ phiên.
    //   QUAN TRỌNG: việc PC tự gửi PING KHÔNG tự reset idleTimer của PC — chỉ dữ liệu/PING/PONG đến từ peer mới reset.
    rt.pingTimer = setInterval(() => {
      if (rt.closing || !rt.ws.isOpen) return;
      if (!rt.aead) {
        if (rt.info.state === "waiting_peer") {
          rt.ws.sendJson({ type: "PING" });
        }
        return;
      }
      const now = Date.now();
      const peerRecentlyActive = now - rt.lastPeerRxAt < this.limits.idleTimeoutMs;
      const withinKeepaliveBudget =
        rt.activeFile !== null || now - rt.lastTransferActivityAt < this.maxIdleKeepaliveMs;
      if (rt.activeFile === null && peerRecentlyActive && withinKeepaliveBudget) {
        void this.sendEncryptedControl(rt, { type: "PING", ts: now }).catch(() => undefined);
      }
    }, this.pingIntervalMs);
    rt.pingTimer.unref();

    rt.ws.on("text", (text: string) => {
      if (rt.closing) return;
      // Khung text điều khiển cũng phải chịu trần hàng đợi như khung nhị phân:
      // relay bị xâm nhập/lỗi có thể flood PING/PEER_JOINED (mỗi khung tới
      // 512 KiB) để hàng đợi inbound phình vô hạn trong RAM phía PC.
      rt.pendingInbound += 1;
      const hardCap = Math.max(16, this.limits.maxInflight * 4);
      if (rt.pendingInbound > hardCap) {
        void this.terminateRuntime(
          rt,
          "error",
          "Relay gửi khung điều khiển vượt quá cửa sổ luồng cho phép — đã đóng phiên",
          4429,
        );
        return;
      }
      if (rt.pendingInbound > this.limits.maxInflight + 2) {
        rt.ws.pause();
      }
      rt.inboundQueue = rt.inboundQueue
        .then(() => this.handleRelayControl(rt, text))
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          return this.terminateRuntime(rt, "error", msg, 4400);
        })
        .finally(() => {
          rt.pendingInbound = Math.max(0, rt.pendingInbound - 1);
          if (!rt.closing && rt.pendingInbound <= this.limits.maxInflight) {
            rt.ws.resume();
          }
        });
    });

    rt.ws.on("binary", (buf: Buffer) => {
      if (rt.closing) return;
      rt.pendingInbound += 1;
      const hardCap = Math.max(16, this.limits.maxInflight * 4);
      if (rt.pendingInbound > hardCap) {
        void this.terminateRuntime(
          rt,
          "error",
          "Thiết bị gửi vượt quá cửa sổ luồng cho phép — đã đóng phiên",
          4429,
        );
        return;
      }
      if (rt.pendingInbound > this.limits.maxInflight + 2) {
        rt.ws.pause();
      }
      const copy = new Uint8Array(buf);
      rt.inboundQueue = rt.inboundQueue
        .then(() => this.handlePeerBinary(rt, copy))
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          return this.terminateRuntime(rt, "error", msg, 4403);
        })
        .finally(() => {
          rt.pendingInbound = Math.max(0, rt.pendingInbound - 1);
          if (!rt.closing && rt.pendingInbound <= this.limits.maxInflight) {
            rt.ws.resume();
          }
        });
    });

    rt.ws.on("error", (err: Error) => {
      if (rt.closing) return;
      void this.terminateRuntime(rt, "error", `Lỗi kết nối relay: ${err.message}`, 1011);
    });

    rt.ws.on("close", (code: number) => {
      if (rt.closing) return;
      const nextState: RemoteRelaySessionState =
        rt.info.receivedFiles > 0 && !rt.activeFile
          ? "completed"
          : code === 4410
            ? "expired"
            : "closed";
      const reason =
        nextState === "completed"
          ? undefined
          : code === 4408
            ? "Phiên đóng vì không có hoạt động quá 60 giây"
            : code === 4410
              ? "Mã QR hoặc phiên đã hết hạn"
              : "Kết nối tới relay đã đóng";
      void this.terminateRuntime(rt, nextState, reason, code);
    });
  }

  private resetIdleTimer(rt: ActiveRelayRuntime): void {
    if (rt.idleTimer) clearTimeout(rt.idleTimer);
    if (rt.closing) return;
    rt.idleTimer = setTimeout(() => {
      if (rt.closing) return;
      void this.terminateRuntime(
        rt,
        "closed",
        "Phiên đóng vì không có hoạt động quá thời gian chờ",
        4408,
      );
    }, this.limits.idleTimeoutMs);
    rt.idleTimer.unref();
  }

  private async handleRelayControl(rt: ActiveRelayRuntime, text: string): Promise<void> {
    let msg: { type?: string; code?: string; message?: string; reason?: string };
    try {
      msg = JSON.parse(text) as { type?: string; code?: string; message?: string; reason?: string };
    } catch {
      return;
    }

    if (msg.type === "PONG") {
      // Phản hồi keepalive từ relay — không tự reset idleTimer phía peer.
      return;
    }

    if (msg.type === "PEER_JOINED") {
      if (!rt.info.used) {
        const now = Date.now();
        rt.lastPeerRxAt = now;
        rt.lastTransferActivityAt = now;
        rt.info.state = "handshaking";
        delete rt.info.lastError;
        this.resetIdleTimer(rt);
        this.emitUpdate();
      }
      return;
    }

    if (msg.type === "PEER_LEFT") {
      await this.abortActiveFile(rt);
      if (!rt.info.used && Date.now() <= rt.info.expiresAt) {
        // Điện thoại rớt trước khi hoàn tất PHONE_FIN -> giữ QR còn dùng được tới khi hết hạn
        rt.pendingHandshake = null;
        if (rt.idleTimer) {
          clearTimeout(rt.idleTimer);
          rt.idleTimer = null;
        }
        rt.info.state = "waiting_peer";
        this.emitUpdate();
      } else {
        const finalState: RemoteRelaySessionState =
          rt.info.receivedFiles > 0 ? "completed" : "closed";
        await this.terminateRuntime(
          rt,
          finalState,
          finalState === "completed" ? undefined : "Thiết bị gửi đã ngắt kết nối",
          1000,
        );
      }
      return;
    }

    if (msg.type === "ERROR") {
      const errText = msg.message || `Relay báo lỗi (${msg.code ?? "ERROR"})`;
      if (msg.code === "ROOM_EXPIRED") {
        await this.terminateRuntime(rt, "expired", errText, 4410);
      } else {
        await this.terminateRuntime(rt, "error", errText, 4400);
      }
    }
  }

  private async handlePeerBinary(rt: ActiveRelayRuntime, frame: Uint8Array): Promise<void> {
    if (rt.closing || frame.length === 0) return;
    const frameType = frame[0];

    // Giai đoạn bắt tay (trước khi có kênh AEAD)
    if (!rt.aead) {
      rt.lastPeerRxAt = Date.now();
      this.resetIdleTimer(rt);
      if (frameType !== FRAME_TYPE_HANDSHAKE) {
        await this.rejectUnverifiedPeer(rt, "Nhận khung mã hóa trước khi hoàn tất bắt tay");
        return;
      }
      await this.handleHandshakeFrame(rt, frame);
      return;
    }

    // Sau khi đã bắt tay thành công: CHỈ chấp nhận khung mã hóa AEAD (0x02)
    if (frameType !== FRAME_TYPE_ENCRYPTED) {
      await this.terminateRuntime(
        rt,
        "error",
        "Nhận khung không mã hóa sau khi bắt tay — đã đóng phiên",
        4403,
      );
      return;
    }

    let decrypted: { counter: bigint; plaintext: Uint8Array };
    try {
      decrypted = await rt.aead.decryptFrame(frame);
    } catch (err) {
      const reason =
        err instanceof AeadFrameError
          ? err.message
          : "Xác thực khung mã hóa thất bại — đã đóng phiên";
      this.opts.onLog?.("remote_relay.aead_rejected", reason);
      await this.terminateRuntime(rt, "error", reason, 4403);
      return;
    }

    rt.lastPeerRxAt = Date.now();
    await this.handleDecryptedAppPayload(rt, decrypted.plaintext);
  }

  private async rejectUnverifiedPeer(rt: ActiveRelayRuntime, reason: string): Promise<void> {
    // QUAN TRỌNG: QR CHỈ được đánh dấu đã dùng sau PHONE_FIN hợp lệ.
    // Lỗi bắt tay trước PHONE_FIN không đốt QR — chỉ đuổi peer hiện tại và giữ phòng chờ quét lại.
    rt.pendingHandshake = null;
    if (rt.idleTimer) {
      clearTimeout(rt.idleTimer);
      rt.idleTimer = null;
    }
    rt.info.lastError = reason;
    if (Date.now() > rt.info.expiresAt) {
      await this.terminateRuntime(rt, "expired", "Mã QR đã hết hạn", 4410);
      return;
    }
    rt.info.state = "waiting_peer";
    rt.ws.sendJson({ type: "REJECT_PEER" });
    this.emitUpdate();
  }

  private async handleHandshakeFrame(rt: ActiveRelayRuntime, frame: Uint8Array): Promise<void> {
    if (rt.info.used) {
      await this.terminateRuntime(rt, "error", "Mã QR đã được sử dụng", 4409);
      return;
    }
    if (Date.now() > rt.info.expiresAt) {
      await this.terminateRuntime(rt, "expired", "Mã QR gửi từ xa đã hết hạn", 4410);
      return;
    }

    let msg;
    try {
      msg = decodeHandshakeFrame(frame);
    } catch {
      await this.rejectUnverifiedPeer(rt, "Khung bắt tay không hợp lệ");
      return;
    }

    if (msg.type === "HELLO") {
      if (rt.pendingHandshake !== null) {
        await this.rejectUnverifiedPeer(rt, "Nhận trùng thông điệp HELLO");
        return;
      }
      if (msg.v !== REMOTE_PROTOCOL_VERSION) {
        await this.rejectUnverifiedPeer(rt, "Phiên bản giao thức không khớp");
        return;
      }
      let phonePubRaw: Uint8Array;
      let phoneNonce: Uint8Array;
      try {
        phonePubRaw = fromBase64Url(msg.phonePub);
        phoneNonce = fromBase64Url(msg.phoneNonce);
      } catch {
        await this.rejectUnverifiedPeer(rt, "Khóa công khai hoặc nonce của thiết bị gửi sai định dạng");
        return;
      }
      if (phonePubRaw.length !== 65 || phonePubRaw[0] !== 0x04 || phoneNonce.length !== 32) {
        await this.rejectUnverifiedPeer(rt, "Khóa công khai P-256 hoặc nonce không hợp lệ");
        return;
      }

      const pcNonce = new Uint8Array(crypto.randomBytes(32));
      let transcriptBytes: Uint8Array;
      let keys: DerivedSessionKeys;
      try {
        transcriptBytes = buildCanonicalTranscript({
          version: REMOTE_PROTOCOL_VERSION,
          roomHex: rt.info.room,
          expiresMs: rt.info.expiresAt,
          pcPubRaw: rt.keyPair.publicRaw,
          phonePubRaw,
          pcNonce,
          phoneNonce,
        });
        keys = await deriveSessionKeys({
          privateKey: rt.keyPair.privateKey,
          peerPubRaw: phonePubRaw,
          qrSecret: rt.qrSecret,
          transcriptBytes,
        });
      } catch {
        await this.rejectUnverifiedPeer(rt, "Không tạo được khóa ECDH từ khóa đối tác");
        return;
      }

      const pcProof = await computeHandshakeProof(keys.pcProofKey, transcriptBytes);
      rt.pendingHandshake = { keys, transcriptBytes };
      rt.info.state = "handshaking";
      rt.ws.sendBinary(
        encodeHandshakeFrame({
          type: "PC_HELLO",
          v: REMOTE_PROTOCOL_VERSION,
          pcNonce: toBase64Url(pcNonce),
          pcProof: toBase64Url(pcProof),
        }),
      );
      this.emitUpdate();
      return;
    }

    if (msg.type === "PHONE_FIN") {
      const pending = rt.pendingHandshake;
      if (!pending || msg.v !== REMOTE_PROTOCOL_VERSION) {
        await this.rejectUnverifiedPeer(rt, "Nhận PHONE_FIN sai trình tự bắt tay");
        return;
      }
      let phoneProof: Uint8Array;
      try {
        phoneProof = fromBase64Url(msg.phoneProof);
      } catch {
        await this.rejectUnverifiedPeer(rt, "Bằng chứng PHONE_FIN sai định dạng");
        return;
      }

      const verified = await verifyHandshakeProof(
        pending.keys.phoneProofKey,
        pending.transcriptBytes,
        phoneProof,
      );
      if (!verified) {
        this.opts.onLog?.("remote_relay.phone_fin_invalid", `room=${rt.info.room.slice(0, 8)}`);
        await this.rejectUnverifiedPeer(
          rt,
          "Xác thực PHONE_FIN thất bại (sai mã bí mật QR hoặc bị can thiệp)",
        );
        return;
      }

      // PHONE_FIN hợp lệ -> CHỈ LÚC NÀY mới đánh dấu QR đã dùng & khóa phòng trên relay!
      rt.info.used = true;
      rt.pendingHandshake = null;
      if (rt.qrExpiryTimer) {
        clearTimeout(rt.qrExpiryTimer);
        rt.qrExpiryTimer = null;
      }
      rt.ws.sendJson({ type: "LOCK_ROOM" });
      rt.aead = new AeadChannel("pc", pending.keys);
      rt.info.state = "connected";
      rt.info.connectedAt = new Date().toISOString();
      delete rt.info.lastError;
      const connectedNow = Date.now();
      rt.lastPeerRxAt = connectedNow;
      rt.lastTransferActivityAt = connectedNow;
      this.resetIdleTimer(rt);

      await this.sendEncryptedControl(rt, {
        type: "READY",
        serverName: this.serverName,
        maxFileBytes: this.limits.maxFileBytes,
        chunkBytes: this.limits.chunkBytes,
        maxInflight: this.limits.maxInflight,
        idleTimeoutMs: this.limits.idleTimeoutMs,
      });
      this.opts.onLog?.("remote_relay.handshake_ready", `room=${rt.info.room.slice(0, 8)}`);
      this.emitUpdate();
      return;
    }

    await this.rejectUnverifiedPeer(rt, "Thông điệp bắt tay không được hỗ trợ");
  }

  private async sendEncryptedControl(
    rt: ActiveRelayRuntime,
    msg: AppControlMessage,
  ): Promise<void> {
    const run = async () => {
      if (!rt.aead || rt.closing || !rt.ws.isOpen) return;
      const frame = await rt.aead.encryptFrame(encodeAppControl(msg));
      if (rt.closing || !rt.ws.isOpen) return;
      rt.ws.sendBinary(frame);
    };
    const next = rt.sendLock.then(run, run);
    rt.sendLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async measureQuarantineUsage(): Promise<number> {
    let total = 0;
    try {
      const entries = await fsp.readdir(this.remoteQuarantineDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const st = await fsp.stat(path.join(this.remoteQuarantineDir, entry.name)).catch(() => null);
        if (st) total += st.size;
      }
    } catch {
      /* thư mục chưa tồn tại */
    }
    return total;
  }

  private async checkDiskQuota(requiredBytes: number): Promise<string | null> {
    const usedBytes = await this.measureQuarantineUsage();
    if (usedBytes + requiredBytes > this.limits.maxQuotaBytes) {
      const quotaMb = Math.round(this.limits.maxQuotaBytes / (1024 * 1024));
      return `Khu cách ly đã đạt hạn mức ${quotaMb} MB — hãy duyệt hoặc xóa bớt file đang chờ trên PC`;
    }
    if (this.minFreeDiskBytes > 0 && typeof fsp.statfs === "function") {
      try {
        const fsStats = await fsp.statfs(this.remoteQuarantineDir);
        const freeBytes = Number(fsStats.bavail) * Number(fsStats.bsize);
        if (Number.isFinite(freeBytes) && freeBytes < requiredBytes + this.minFreeDiskBytes) {
          return "Ổ đĩa PC không đủ dung lượng trống để nhận file này";
        }
      } catch {
        /* một số hệ thống file không hỗ trợ statfs */
      }
    }
    return null;
  }

  private async handleDecryptedAppPayload(
    rt: ActiveRelayRuntime,
    plaintext: Uint8Array,
  ): Promise<void> {
    let decoded;
    try {
      decoded = decodeAppPayload(plaintext);
    } catch (err) {
      await this.terminateRuntime(
        rt,
        "error",
        err instanceof Error ? err.message : "Gói dữ liệu sai định dạng",
        4400,
      );
      return;
    }

    if (decoded.kind === "chunk") {
      rt.lastTransferActivityAt = Date.now();
      this.resetIdleTimer(rt);
      const af = rt.activeFile;
      if (!af) {
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "NO_ACTIVE_FILE",
          message: "Chưa mở file trước khi gửi dữ liệu",
        });
        await this.terminateRuntime(rt, "error", "Nhận chunk khi chưa có OPEN", 4400);
        return;
      }
      if (decoded.index !== af.expectedIndex) {
        await this.abortActiveFile(rt);
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "BAD_CHUNK_INDEX",
          fileId: af.fileId,
          message: `Sai thứ tự chunk (nhận ${decoded.index}, chờ ${af.expectedIndex})`,
        });
        await this.terminateRuntime(rt, "error", "Sai thứ tự chunk dữ liệu", 4400);
        return;
      }
      if (decoded.bytes.length === 0 || decoded.bytes.length > this.limits.chunkBytes) {
        await this.abortActiveFile(rt);
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "BAD_CHUNK_SIZE",
          fileId: af.fileId,
          message: "Kích thước chunk vượt giới hạn cho phép",
        });
        await this.terminateRuntime(rt, "error", "Kích thước chunk không hợp lệ", 4400);
        return;
      }
      if (af.receivedBytes + decoded.bytes.length > af.declaredSize) {
        await this.abortActiveFile(rt);
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "SIZE_OVERFLOW",
          fileId: af.fileId,
          message: "Dữ liệu nhận vượt kích thước đã khai báo",
        });
        await this.terminateRuntime(rt, "error", "Vượt kích thước file đã khai báo", 4400);
        return;
      }

      const chunkHasher = crypto.createHash("sha256");
      let writtenBytes: number;
      try {
        writtenBytes = await writeAllToHandle(af.handle, decoded.bytes, (slice) => {
          af.fileHasher.update(slice);
          chunkHasher.update(slice);
        });
      } catch (err) {
        await this.abortActiveFile(rt);
        const msg = err instanceof Error ? err.message : "Lỗi ghi dữ liệu vào file tạm";
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "DISK_WRITE_ERROR",
          fileId: af.fileId,
          message: msg,
        });
        await this.terminateRuntime(rt, "error", msg, 1011);
        return;
      }
      af.manifestHasher.update(chunkHasher.digest());
      af.expectedIndex += 1;
      af.receivedBytes += writtenBytes;

      rt.info.currentFile = {
        name: af.displayName,
        size: af.declaredSize,
        receivedBytes: af.receivedBytes,
        receivedChunks: af.expectedIndex,
        totalChunks: af.totalChunks,
      };
      // Cập nhật UI vừa phải để không làm nghẽn sự kiện WS khi nhận tốc độ cao
      if (af.expectedIndex === af.totalChunks || af.expectedIndex % 4 === 0) {
        this.emitUpdate();
      }

      await this.sendEncryptedControl(rt, {
        type: "ACK",
        fileId: af.fileId,
        index: decoded.index,
        credit: 1,
      });
      return;
    }

    const msg = decoded.message;
    if (msg.type === "PING") {
      const withinKeepaliveBudget =
        rt.activeFile !== null || Date.now() - rt.lastTransferActivityAt < this.maxIdleKeepaliveMs;
      if (withinKeepaliveBudget) {
        this.resetIdleTimer(rt);
        await this.sendEncryptedControl(rt, {
          type: "PONG",
          ...(typeof msg.ts === "number" ? { ts: msg.ts } : {}),
        });
      }
      return;
    }

    if (msg.type === "PONG") {
      const withinKeepaliveBudget =
        rt.activeFile !== null || Date.now() - rt.lastTransferActivityAt < this.maxIdleKeepaliveMs;
      if (withinKeepaliveBudget) {
        this.resetIdleTimer(rt);
      }
      return;
    }

    if (msg.type === "OPEN") {
      rt.lastTransferActivityAt = Date.now();
      this.resetIdleTimer(rt);
      if (rt.activeFile) {
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "FILE_IN_PROGRESS",
          fileId: msg.fileId,
          message: "Đang nhận một file khác — vui lòng gửi tuần tự từng file",
        });
        return;
      }
      if (
        typeof msg.fileId !== "string" ||
        !msg.fileId ||
        msg.fileId.length > 64 ||
        typeof msg.name !== "string" ||
        !msg.name.trim() ||
        msg.name.length > 500 ||
        typeof msg.size !== "number" ||
        !Number.isInteger(msg.size) ||
        msg.size < 0
      ) {
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "INVALID_OPEN",
          message: "Thông tin file gửi lên không hợp lệ",
        });
        return;
      }
      if (msg.size > this.limits.maxFileBytes) {
        const maxMb = Math.round(this.limits.maxFileBytes / (1024 * 1024));
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "FILE_TOO_LARGE",
          fileId: msg.fileId,
          message: `File vượt quá giới hạn tối đa ${maxMb} MB của phiên gửi từ xa`,
        });
        return;
      }
      const expectedTotalChunks =
        msg.size === 0 ? 0 : Math.ceil(msg.size / this.limits.chunkBytes);
      if (msg.totalChunks !== expectedTotalChunks) {
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "INVALID_CHUNKS",
          fileId: msg.fileId,
          message: "Số lượng chunk không khớp với kích thước file",
        });
        return;
      }
      const quotaErr = await this.checkDiskQuota(msg.size);
      if (quotaErr) {
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "QUOTA_EXCEEDED",
          fileId: msg.fileId,
          message: quotaErr,
        });
        return;
      }

      // KHÔNG BAO GIỜ dùng tên file gửi lên làm đường dẫn trên đĩa — chỉ tạo tên UUID trong khu cách ly!
      const displayName = this.opts.sanitizeFilename(msg.name);
      await fsp.mkdir(this.remoteQuarantineDir, { recursive: true });
      const tmpPath = path.join(this.remoteQuarantineDir, `${crypto.randomUUID()}.tmp`);
      const handle = await fsp.open(tmpPath, "wx", 0o600);

      rt.activeFile = {
        fileId: msg.fileId,
        displayName,
        ...(typeof msg.mime === "string" && msg.mime ? { mime: msg.mime.slice(0, 128) } : {}),
        declaredSize: msg.size,
        totalChunks: expectedTotalChunks,
        expectedIndex: 0,
        receivedBytes: 0,
        tmpPath,
        handle,
        fileHasher: crypto.createHash("sha256"),
        manifestHasher: crypto.createHash("sha256"),
      };
      rt.info.state = "receiving";
      rt.info.currentFile = {
        name: displayName,
        size: msg.size,
        receivedBytes: 0,
        receivedChunks: 0,
        totalChunks: expectedTotalChunks,
      };
      this.emitUpdate();

      await this.sendEncryptedControl(rt, {
        type: "ACCEPT",
        fileId: msg.fileId,
        credit: this.limits.maxInflight,
        chunkBytes: this.limits.chunkBytes,
      });
      return;
    }

    if (msg.type === "FIN") {
      rt.lastTransferActivityAt = Date.now();
      this.resetIdleTimer(rt);
      const af = rt.activeFile;
      if (!af || af.fileId !== msg.fileId) {
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "NO_ACTIVE_FILE",
          message: "Không có file đang nhận khớp với FIN",
        });
        return;
      }
      if (
        af.expectedIndex !== af.totalChunks ||
        af.receivedBytes !== af.declaredSize ||
        msg.totalChunks !== af.totalChunks ||
        msg.totalBytes !== af.declaredSize
      ) {
        await this.abortActiveFile(rt);
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "INCOMPLETE_TRANSFER",
          fileId: af.fileId,
          message: "File chưa nhận đủ dữ liệu hoặc thiếu chunk",
        });
        await this.terminateRuntime(rt, "error", "Truyền file không đầy đủ", 4400);
        return;
      }

      const providedManifest =
        typeof msg.manifestHash === "string" ? msg.manifestHash.trim().toLowerCase() : "";
      if (!SHA256_HEX_RE.test(providedManifest)) {
        await this.abortActiveFile(rt);
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "INVALID_MANIFEST",
          fileId: af.fileId,
          message: "Mã kiểm tra manifest không hợp lệ",
        });
        await this.terminateRuntime(rt, "error", "Mã manifest không hợp lệ", 4400);
        return;
      }

      // Đóng file tạm và kiểm chứng manifestHash trước khi hoàn tất
      rt.activeFile = null;
      try {
        await af.handle.sync().catch(() => undefined);
        await af.handle.close();
      } catch {
        await fsp.rm(af.tmpPath, { force: true }).catch(() => undefined);
        await this.terminateRuntime(rt, "error", "Lỗi ghi file tạm trên ổ đĩa", 1011);
        return;
      }

      const computedManifest = af.manifestHasher.digest("hex");
      const computedFileSha = af.fileHasher.digest("hex");
      const manifestOk = constantTimeEqual(
        Buffer.from(computedManifest, "utf8"),
        Buffer.from(providedManifest, "utf8"),
      );
      const providedFileSha =
        typeof msg.fileSha256 === "string" && SHA256_HEX_RE.test(msg.fileSha256.trim().toLowerCase())
          ? msg.fileSha256.trim().toLowerCase()
          : null;
      const fileShaOk =
        !providedFileSha ||
        constantTimeEqual(
          Buffer.from(computedFileSha, "utf8"),
          Buffer.from(providedFileSha, "utf8"),
        );

      if (!manifestOk || !fileShaOk) {
        await fsp.rm(af.tmpPath, { force: true }).catch(() => undefined);
        delete rt.info.currentFile;
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "MANIFEST_MISMATCH",
          fileId: af.fileId,
          message: "Kiểm tra nguyên vẹn manifest thất bại — file tạm đã bị hủy",
        });
        // Nhường một nhịp nhỏ để relay kịp chuyển khung ERROR mã hóa tới điện thoại trước khi đóng phòng
        await new Promise((r) => setTimeout(r, 30));
        await this.terminateRuntime(
          rt,
          "error",
          "Sai mã kiểm tra manifest — đã hủy file tạm",
          4400,
        );
        return;
      }

      // Manifest khớp hoàn toàn -> đổi tên sang file cách ly cố định (.bin UUID) và đưa vào hàng chờ duyệt
      const finalPath = path.join(this.remoteQuarantineDir, `${crypto.randomUUID()}.bin`);
      await fsp.rename(af.tmpPath, finalPath);
      const quarantineRelPath = toPosixRelativePath(this.opts.guestQuarantineDir, finalPath);
      const cls = classifyFile(af.displayName, af.mime, true);

      let pendingId: string;
      try {
        ({ pendingId } = await this.opts.onFileReceived({
          sessionId: `remote:${rt.info.id}`,
          sessionLabel: `Từ xa · ${rt.info.label}`,
          displayName: af.displayName,
          size: af.declaredSize,
          ...(af.mime ? { mime: af.mime } : {}),
          sha256: computedFileSha,
          manifestHash: computedManifest,
          quarantineRelPath,
          category: cls.category,
          categoryLabel: cls.categoryLabel,
          dangerous: cls.dangerous,
          ...(cls.warning ? { warning: cls.warning } : {}),
        }));
      } catch (err) {
        // Ghi hàng chờ duyệt thất bại (vd đĩa đầy khi lưu guest-pending):
        // xóa file .bin vừa đổi tên để không để lại file mồ côi ăn quota
        // khu cách ly mà chủ PC không thấy/không duyệt/xóa được qua UI.
        await fsp.rm(finalPath, { force: true }).catch(() => undefined);
        delete rt.info.currentFile;
        const msg = err instanceof Error ? err.message : "Không lưu được file vào hàng chờ duyệt";
        await this.sendEncryptedControl(rt, {
          type: "ERROR",
          code: "PENDING_SAVE_FAILED",
          fileId: af.fileId,
          message: "PC không lưu được file vào hàng chờ duyệt — vui lòng gửi lại",
        }).catch(() => undefined);
        await this.terminateRuntime(rt, "error", msg, 1011);
        return;
      }

      rt.info.receivedFiles += 1;
      rt.info.receivedBytes += af.declaredSize;
      delete rt.info.currentFile;
      rt.info.state = "connected";
      this.emitUpdate();

      await this.sendEncryptedControl(rt, {
        type: "DONE",
        fileId: af.fileId,
        status: "pending",
        pendingId,
        fileSha256: computedFileSha,
        manifestHash: computedManifest,
        size: af.declaredSize,
      });
      return;
    }

    if (msg.type === "ERROR") {
      await this.abortActiveFile(rt);
      await this.terminateRuntime(
        rt,
        "error",
        msg.message || `Thiết bị gửi báo lỗi (${msg.code})`,
        4400,
      );
      return;
    }

    // Không cho phép bất kỳ lệnh ngoài danh sách truyền file (tuyệt đối không điều khiển PC qua relay)
    await this.sendEncryptedControl(rt, {
      type: "ERROR",
      code: "UNSUPPORTED_MESSAGE",
      message: "Phiên gửi từ xa chỉ hỗ trợ nhận file vào khu cách ly",
    });
    await this.terminateRuntime(rt, "error", "Nhận lệnh ứng dụng không được phép", 4403);
  }

  private async abortActiveFile(rt: ActiveRelayRuntime): Promise<void> {
    const af = rt.activeFile;
    if (!af) return;
    rt.activeFile = null;
    delete rt.info.currentFile;
    await af.handle.close().catch(() => undefined);
    await fsp.rm(af.tmpPath, { force: true }).catch(() => undefined);
  }

  private async terminateRuntime(
    rt: ActiveRelayRuntime,
    finalState: RemoteRelaySessionState,
    lastError: string | undefined,
    closeCode: number,
  ): Promise<void> {
    if (rt.closing) return;
    rt.closing = true;
    if (rt.qrExpiryTimer) clearTimeout(rt.qrExpiryTimer);
    if (rt.idleTimer) clearTimeout(rt.idleTimer);
    if (rt.maxLifeTimer) clearTimeout(rt.maxLifeTimer);
    if (rt.pingTimer) clearInterval(rt.pingTimer);
    rt.qrExpiryTimer = null;
    rt.idleTimer = null;
    rt.maxLifeTimer = null;
    rt.pingTimer = null;

    await this.abortActiveFile(rt);

    rt.info.state = finalState;
    rt.info.closedAt = new Date().toISOString();
    if (lastError) rt.info.lastError = lastError;
    this.recordRecent(rt.info);

    if (this.active === rt) {
      this.active = null;
    }
    rt.ws.close(closeCode, finalState);
    this.opts.onSessionUpdate?.(this.cloneInfo(rt.info));
  }

  private async closeActiveSessionUnlocked(
    reason = "closed_by_owner",
  ): Promise<RemoteRelaySessionInfo | null> {
    const rt = this.active;
    if (!rt) return null;
    const finalState: RemoteRelaySessionState =
      rt.info.receivedFiles > 0 && !rt.activeFile ? "completed" : "closed";
    await this.terminateRuntime(
      rt,
      finalState,
      reason === "closed_by_owner" ? undefined : reason,
      1000,
    );
    return this.cloneInfo(rt.info);
  }

  async closeActiveSession(reason = "closed_by_owner"): Promise<RemoteRelaySessionInfo | null> {
    return this.withSessionLock(() => this.closeActiveSessionUnlocked(reason));
  }
}
