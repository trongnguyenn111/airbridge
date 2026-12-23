// Test v1.4.0 Vòng 2 — Gửi file khác mạng qua Relay WebSocket tự host mã hóa đầu-cuối (E2EE):
// 1) Unit test mật mã & giao thức (P-256 ECDH, HKDF-SHA256, HMAC transcript, AES-256-GCM 64-bit counter,
//    nonce 0x00000000||counter, AAD session/dir/counter, chống replay/reorder/tamper, manifestHash, QR fragment)
// 2) Unit test relay độc lập (scripts/relay.mjs — 0 dependency): KHÔNG phục vụ JS/HTML, bắt buộc registerToken,
//    rate-limit JOIN theo IP & phòng, giới hạn frame/tổng byte
// 3) Bảo mật API PC: mặc định TẮT (403), chỉ localhost, chặn ws:// công khai & http:// sender,
//    không rò rỉ registerToken qua API/log
// 4) Integration test cục bộ (KHÔNG gọi mạng ngoài): relay thật + PC server thật + docs/remote.js thật (WebCrypto)
//    - Gửi file chứa chuỗi bí mật (canary) + tên traversal -> kiểm tra relay KHÔNG thấy plaintext/tên file,
//      PC lưu UUID trong khu cách ly, chủ PC duyệt vào Hộp thư, SHA-256 khớp tuyệt đối
//    - QR hết hạn, sai PHONE_FIN không đốt QR -> điện thoại thật vẫn dùng được, sau PHONE_FIN hợp lệ QR bị khóa
//    - Chống replay/tamper giữa luồng truyền + sai manifestHash -> xóa file tạm ngay, không vào khu cách ly
//    - Quota đĩa/kích thước file + idle timeout 60s (test nhanh với giá trị ngắn)
//    - Đo throughput thật file 10 MiB local qua relay E2EE
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import WsWebSocket from "ws";
import {
  createRelayServer,
  type RelayFrameEvent,
  type RelayLogEntry,
  type RelayServerInstance,
} from "../../../scripts/relay.mjs";
import type { LogStream } from "../src/logger.js";
import {
  AeadChannel,
  AeadFrameError,
  DIR_PC_TO_PHONE,
  DIR_PHONE_TO_PC,
  REMOTE_PROTOCOL_VERSION,
  buildCanonicalTranscript,
  buildFrameAad,
  buildGcmNonce,
  buildRemoteQrUrl,
  computeHandshakeProof,
  computeManifestHashFromDigests,
  decodeAppPayload,
  decodeHandshakeFrame,
  deriveSessionKeys,
  encodeAppChunk,
  encodeAppControl,
  encodeHandshakeFrame,
  fromBase64Url,
  generateP256KeyPair,
  parseRemoteQrFragment,
  sha256Chunk,
  toBase64Url,
  toHex,
  verifyHandshakeProof,
} from "../src/remote-crypto.js";
import { writeAllToHandle } from "../src/remote-relay.js";
import { generateLocalTlsBundle } from "../src/tls.js";
import { MinimalWsClient } from "../src/ws-minimal.js";
import { makePairedApp, type TestContext } from "./helpers.js";

// Import trực tiếp chính mã nguồn trình duyệt docs/remote.js (ESM chuẩn WebCrypto + WebSocket)
// để bảo đảm 100% tương thích wire-format giữa GitHub Pages và PC server!
interface BrowserQrPayload {
  version: number;
  relayUrl: string;
  relayHost: string;
  room: string;
  expires: number;
  pcPubRaw: Uint8Array;
  secret: Uint8Array;
  pcName: string;
}

interface BrowserRemoteModule {
  parseQrFragment: (hashOrUrl: string) => BrowserQrPayload;
  RemoteSenderClient: new (
    qr: BrowserQrPayload,
    options?: {
      WebSocket?: unknown;
      onStatus?: (state: string, msg: string) => void;
      onDisconnect?: (reason: string, code: number) => void;
      keepalive?: boolean;
      pingIntervalMs?: number;
      maxIdleKeepaliveMs?: number;
    },
  ) => {
    closed: boolean;
    connectAndHandshake: () => Promise<{
      type: "READY";
      serverName: string;
      maxFileBytes: number;
      chunkBytes: number;
      maxInflight: number;
      idleTimeoutMs?: number;
    }>;
    touchActivity: () => void;
    sendFile: (
      fileInput: { name: string; size: number; type?: string; bytes: Uint8Array },
      options?: {
        signal?: AbortSignal;
        onProgress?: (p: { percent: number; ackedBytes: number; speedBps: number }) => void;
      },
    ) => Promise<{
      type: "DONE";
      fileId: string;
      status: "pending";
      pendingId: string;
      fileSha256: string;
      manifestHash: string;
      size: number;
    }>;
    close: () => void;
  };
}

const remoteBrowserUrl = new URL("../../../docs/remote.js", import.meta.url).href;
const { parseQrFragment, RemoteSenderClient } = (await import(
  remoteBrowserUrl
)) as BrowserRemoteModule;

const TEST_REGISTER_TOKEN = "airbridge-relay-secret-register-token-2026-xyz";

/**
 * Helper CHỈ DÙNG TRONG TEST (tách hoàn toàn khỏi bản production docs/remote.js):
 * Giả lập peer xấu gửi PHONE_FIN sai, OPEN quá dung lượng, hoặc FIN sai manifestHash.
 */
async function runRawPhoneProtocol(
  qr: BrowserQrPayload,
  opts: {
    corruptPhoneProof?: boolean;
    afterReady?: (ctx: {
      ws: MinimalWsClient;
      aead: AeadChannel;
      sendEncrypted: (payload: Uint8Array) => Promise<void>;
      waitControl: () => Promise<Record<string, unknown>>;
    }) => Promise<void>;
  } = {},
): Promise<{ closeCode: number; errorMsg?: string }> {
  const ws = new MinimalWsClient(qr.relayUrl);
  await ws.connect();
  const phoneKp = await generateP256KeyPair();
  const phoneNonce = new Uint8Array(crypto.randomBytes(32));
  let aead: AeadChannel | null = null;
  let queue = Promise.resolve();
  const controlInbox: Record<string, unknown>[] = [];
  const controlWaiters: ((msg: Record<string, unknown>) => void)[] = [];
  let lastErrorMsg: string | undefined;

  const pushControl = (msg: Record<string, unknown>) => {
    const waiter = controlWaiters.shift();
    if (waiter) waiter(msg);
    else controlInbox.push(msg);
  };
  const waitControl = () =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      if (controlInbox.length > 0) {
        resolve(controlInbox.shift()!);
        return;
      }
      const timer = setTimeout(() => reject(new Error("timeout waiting control")), 5000);
      controlWaiters.push((m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });

  return await new Promise<{ closeCode: number; errorMsg?: string }>((resolve, reject) => {
    let settled = false;
    const finish = (res: { closeCode: number; errorMsg?: string }) => {
      if (settled) return;
      settled = true;
      ws.close();
      resolve(res);
    };
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      ws.close();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    ws.on("text", (t: string) => {
      const m = JSON.parse(t) as { type?: string; message?: string; code?: string };
      if (m.type === "JOINED") {
        ws.sendBinary(
          encodeHandshakeFrame({
            type: "HELLO",
            v: REMOTE_PROTOCOL_VERSION,
            phonePub: toBase64Url(phoneKp.publicRaw),
            phoneNonce: toBase64Url(phoneNonce),
          }),
        );
      } else if (m.type === "ERROR") {
        lastErrorMsg = m.message || m.code;
      }
    });

    ws.on("binary", (buf: Buffer) => {
      const copy = new Uint8Array(buf);
      queue = queue
        .then(async () => {
          if (!aead) {
            const hs = decodeHandshakeFrame(copy);
            if (hs.type === "PC_HELLO") {
              const pcNonce = fromBase64Url(hs.pcNonce);
              const transcript = buildCanonicalTranscript({
                version: REMOTE_PROTOCOL_VERSION,
                roomHex: qr.room,
                expiresMs: qr.expires,
                pcPubRaw: qr.pcPubRaw,
                phonePubRaw: phoneKp.publicRaw,
                pcNonce,
                phoneNonce,
              });
              const keys = await deriveSessionKeys({
                privateKey: phoneKp.privateKey,
                peerPubRaw: qr.pcPubRaw,
                qrSecret: qr.secret,
                transcriptBytes: transcript,
              });
              let phoneProof = await computeHandshakeProof(keys.phoneProofKey, transcript);
              if (opts.corruptPhoneProof) {
                phoneProof = new Uint8Array(phoneProof);
                phoneProof[0]! ^= 0xff;
              }
              aead = new AeadChannel("phone", keys);
              ws.sendBinary(
                encodeHandshakeFrame({
                  type: "PHONE_FIN",
                  v: REMOTE_PROTOCOL_VERSION,
                  phoneProof: toBase64Url(phoneProof),
                }),
              );
            }
            return;
          }
          const dec = await aead.decryptFrame(copy);
          const appMsg = decodeAppPayload(dec.plaintext);
          if (appMsg.kind === "control") {
            const msgObj = appMsg.message as unknown as Record<string, unknown>;
            if (msgObj.type === "READY" && opts.afterReady) {
              const ch = aead;
              void opts
                .afterReady({
                  ws,
                  aead: ch,
                  sendEncrypted: async (p) => {
                    ws.sendBinary(await ch.encryptFrame(p));
                  },
                  waitControl,
                })
                .then(() => finish({ closeCode: 1000, ...(lastErrorMsg ? { errorMsg: lastErrorMsg } : {}) }))
                .catch(fail);
              return;
            }
            pushControl(msgObj);
          }
        })
        .catch(fail);
    });

    ws.on("close", (code: number) => {
      finish({ closeCode: code, ...(lastErrorMsg ? { errorMsg: lastErrorMsg } : {}) });
    });

    ws.sendJson({ type: "JOIN", room: qr.room });
  });
}

/**
 * Wrapper WebSocket CHỈ DÙNG TRONG TEST để chèn gói phát lại (replay) hoặc sửa bit (tamper)
 * ngay trên đường dây trong khi vẫn chạy nguyên bản production `docs/remote.js`.
 */
function createMitmWebSocketCtor(
  interceptOutboundBinary: (
    frame: Uint8Array,
    binarySeq: number,
    rawSend: (data: Uint8Array) => void,
  ) => void,
) {
  const BaseWs = globalThis.WebSocket;
  return class MitmWebSocket extends BaseWs {
    private binaryCount = 0;

    override send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
      if (data instanceof Uint8Array || ArrayBuffer.isView(data)) {
        const bytes =
          data instanceof Uint8Array
            ? new Uint8Array(data)
            : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        // Chỉ đếm khung mã hóa AEAD (frameType === 0x02)
        if (bytes.length > 0 && bytes[0] === 0x02) {
          this.binaryCount += 1;
          interceptOutboundBinary(bytes, this.binaryCount, (b) => super.send(b));
          return;
        }
      }
      super.send(data);
    }
  };
}

async function waitForCondition(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 3000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

describe("1) Unit test mật mã E2EE Remote Relay (P-256 + HKDF + HMAC + AES-256-GCM)", () => {
  it("dẫn xuất khóa 2 hướng tách biệt, chứng minh transcript khớp và từ chối sai secret/transcript", async () => {
    const pcKp = await generateP256KeyPair();
    const phoneKp = await generateP256KeyPair();
    const roomHex = crypto.randomBytes(16).toString("hex");
    const expiresMs = Date.now() + 600_000;
    const pcNonce = new Uint8Array(crypto.randomBytes(32));
    const phoneNonce = new Uint8Array(crypto.randomBytes(32));
    const qrSecret = new Uint8Array(crypto.randomBytes(32));

    const transcript = buildCanonicalTranscript({
      version: REMOTE_PROTOCOL_VERSION,
      roomHex,
      expiresMs,
      pcPubRaw: pcKp.publicRaw,
      phonePubRaw: phoneKp.publicRaw,
      pcNonce,
      phoneNonce,
    });

    const pcKeys = await deriveSessionKeys({
      privateKey: pcKp.privateKey,
      peerPubRaw: phoneKp.publicRaw,
      qrSecret,
      transcriptBytes: transcript,
    });
    const phoneKeys = await deriveSessionKeys({
      privateKey: phoneKp.privateKey,
      peerPubRaw: pcKp.publicRaw,
      qrSecret,
      transcriptBytes: transcript,
    });

    expect(toHex(pcKeys.sessionId)).toBe(toHex(phoneKeys.sessionId));
    expect(toHex(pcKeys.rawKeys.pcProof)).toBe(toHex(phoneKeys.rawKeys.pcProof));
    expect(toHex(pcKeys.rawKeys.phoneProof)).toBe(toHex(phoneKeys.rawKeys.phoneProof));
    expect(toHex(pcKeys.rawKeys.phoneToPc)).toBe(toHex(phoneKeys.rawKeys.phoneToPc));
    expect(toHex(pcKeys.rawKeys.pcToPhone)).toBe(toHex(phoneKeys.rawKeys.pcToPhone));

    // Tách biệt rõ 4 khóa con (không dùng chung khóa giữa 2 chiều hay giữa proof và AEAD)
    const uniqueKeys = new Set([
      toHex(pcKeys.rawKeys.pcProof),
      toHex(pcKeys.rawKeys.phoneProof),
      toHex(pcKeys.rawKeys.phoneToPc),
      toHex(pcKeys.rawKeys.pcToPhone),
    ]);
    expect(uniqueKeys.size).toBe(4);

    // Proof HMAC hai chiều hợp lệ
    const pcProof = await computeHandshakeProof(pcKeys.pcProofKey, transcript);
    const phoneProof = await computeHandshakeProof(phoneKeys.phoneProofKey, transcript);
    expect(await verifyHandshakeProof(phoneKeys.pcProofKey, transcript, pcProof)).toBe(true);
    expect(await verifyHandshakeProof(pcKeys.phoneProofKey, transcript, phoneProof)).toBe(true);
    // Đổi hướng proof -> thất bại
    expect(await verifyHandshakeProof(pcKeys.pcProofKey, transcript, phoneProof)).toBe(false);

    // Sai QR secret -> không khớp proof (chống relay MITM)
    const wrongSecret = new Uint8Array(qrSecret);
    wrongSecret[0] = (wrongSecret[0]! ^ 1) & 0xff;
    const mitmKeys = await deriveSessionKeys({
      privateKey: phoneKp.privateKey,
      peerPubRaw: pcKp.publicRaw,
      qrSecret: wrongSecret,
      transcriptBytes: transcript,
    });
    expect(await verifyHandshakeProof(mitmKeys.pcProofKey, transcript, pcProof)).toBe(false);

    // Sửa expires trong transcript -> proof không khớp
    const tamperedTranscript = buildCanonicalTranscript({
      version: REMOTE_PROTOCOL_VERSION,
      roomHex,
      expiresMs: expiresMs + 1,
      pcPubRaw: pcKp.publicRaw,
      phonePubRaw: phoneKp.publicRaw,
      pcNonce,
      phoneNonce,
    });
    expect(await verifyHandshakeProof(phoneKeys.pcProofKey, tamperedTranscript, pcProof)).toBe(false);
  });

  it("AEAD AES-256-GCM: nonce 0x00000000||counter, AAD session/dir/counter, chặn replay, reorder, reflection và sửa bit", async () => {
    // Kiểm tra định dạng nonce & AAD
    const nonce5 = buildGcmNonce(5n);
    expect(nonce5.length).toBe(12);
    expect(Buffer.from(nonce5).toString("hex")).toBe("000000000000000000000005");
    const sid = new Uint8Array(16).fill(0xab);
    const aadP2c = buildFrameAad(sid, DIR_PHONE_TO_PC, 5n);
    const aadC2p = buildFrameAad(sid, DIR_PC_TO_PHONE, 5n);
    expect(toHex(aadP2c)).not.toBe(toHex(aadC2p));

    const pcKp = await generateP256KeyPair();
    const phoneKp = await generateP256KeyPair();
    const qrSecret = new Uint8Array(crypto.randomBytes(32));
    const transcript = buildCanonicalTranscript({
      version: REMOTE_PROTOCOL_VERSION,
      roomHex: crypto.randomBytes(16).toString("hex"),
      expiresMs: Date.now() + 600_000,
      pcPubRaw: pcKp.publicRaw,
      phonePubRaw: phoneKp.publicRaw,
      pcNonce: new Uint8Array(crypto.randomBytes(32)),
      phoneNonce: new Uint8Array(crypto.randomBytes(32)),
    });
    const keys = await deriveSessionKeys({
      privateKey: pcKp.privateKey,
      peerPubRaw: phoneKp.publicRaw,
      qrSecret,
      transcriptBytes: transcript,
    });

    // 1) Roundtrip bình thường
    const phoneCh = new AeadChannel("phone", keys);
    const pcCh = new AeadChannel("pc", keys);
    const f0 = await phoneCh.encryptFrame(Buffer.from("khung-0"));
    const f1 = await phoneCh.encryptFrame(Buffer.from("khung-1"));
    const f2 = await phoneCh.encryptFrame(Buffer.from("khung-2"));
    expect((await pcCh.decryptFrame(f0)).plaintext.toString()).toBe(
      new Uint8Array(Buffer.from("khung-0")).toString(),
    );
    expect((await pcCh.decryptFrame(f1)).counter).toBe(1n);

    // 2) Replay khung 0 khi đang chờ khung 2 -> COUNTER_MISMATCH + khóa kênh
    await expect(pcCh.decryptFrame(f0)).rejects.toMatchObject({
      name: "AeadFrameError",
      code: "COUNTER_MISMATCH",
    });
    expect(pcCh.isBroken).toBe(true);
    // Sau khi khóa kênh, ngay cả khung hợp lệ f2 cũng bị từ chối
    await expect(pcCh.decryptFrame(f2)).rejects.toBeInstanceOf(AeadFrameError);

    // 3) Tamper 1 bit ciphertext -> AUTH_FAILED
    const pcCh2 = new AeadChannel("pc", keys);
    const tampered = new Uint8Array(f0);
    tampered[tampered.length - 1]! ^= 0x01;
    await expect(pcCh2.decryptFrame(tampered)).rejects.toMatchObject({ code: "AUTH_FAILED" });
    expect(pcCh2.isBroken).toBe(true);

    // 4) Reflection attack (phản ngược khung phone->pc về lại phone) -> AUTH_FAILED
    const phoneChReflect = new AeadChannel("phone", keys);
    await expect(phoneChReflect.decryptFrame(f0)).rejects.toMatchObject({ code: "AUTH_FAILED" });

    // 5) Đảo thứ tự (gửi f1 trước f0) -> COUNTER_MISMATCH
    const pcCh3 = new AeadChannel("pc", keys);
    await expect(pcCh3.decryptFrame(f1)).rejects.toMatchObject({ code: "COUNTER_MISMATCH" });
  });

  it("QR fragment codec đồng bộ giữa Node server và docs/remote.js, manifestHash phát hiện sai 1 bit", async () => {
    const pcKp = await generateP256KeyPair();
    const room = crypto.randomBytes(16).toString("hex");
    const secret = new Uint8Array(crypto.randomBytes(32));
    const expires = Date.now() + 600_000;
    const url = buildRemoteQrUrl("https://trongnguyenn111.github.io/airbridge/remote.html", {
      version: 1,
      relayUrl: "wss://relay.example.com/ws",
      room,
      expires,
      pcPubRaw: pcKp.publicRaw,
      secret,
      pcName: "PC-Nha",
    });

    const nodeParsed = parseRemoteQrFragment(url);
    const browserParsed = parseQrFragment(url);
    expect(browserParsed.room).toBe(nodeParsed.room);
    expect(browserParsed.expires).toBe(nodeParsed.expires);
    expect(toHex(browserParsed.pcPubRaw)).toBe(toHex(nodeParsed.pcPubRaw));
    expect(toHex(browserParsed.secret)).toBe(toHex(nodeParsed.secret));

    // Từ chối relay ws:// không phải localhost
    expect(() =>
      parseQrFragment(url.replace("wss%3A%2F%2Frelay.example.com", "ws%3A%2F%2Frelay.example.com")),
    ).toThrow();

    // Manifest hash = SHA256(SHA256(c0) || SHA256(c1))
    const c0 = Buffer.from("chunk-zero");
    const c1 = Buffer.from("chunk-one");
    const c1Bad = Buffer.from("chunk-onE");
    const m1 = computeManifestHashFromDigests([sha256Chunk(c0), sha256Chunk(c1)]);
    const m2 = computeManifestHashFromDigests([sha256Chunk(c0), sha256Chunk(c1Bad)]);
    expect(m1).toMatch(/^[0-9a-f]{64}$/);
    expect(m1).not.toBe(m2);

    // Xác minh bản production docs/remote.js hoàn toàn sạch — KHÔNG chứa bất kỳ hook test nào
    const prodRemoteJs = await fsp.readFile(
      fileURLToPath(new URL("../../../docs/remote.js", import.meta.url)),
      "utf8",
    );
    for (const forbiddenHook of [
      "skipPcProofVerify",
      "overrideSecret",
      "corruptPhoneProof",
      "bypassClientSizeCheck",
      "corruptManifestHash",
      "onSentChunkFrame",
      "sendRawEncryptedFrame",
      "skipExpiryCheck",
    ]) {
      expect(prodRemoteJs, `docs/remote.js không được chứa hook test ${forbiddenHook}`).not.toContain(
        forbiddenHook,
      );
    }
  });

  it("writeAllToHandle lặp ghi đủ khi gặp partial write và chỉ hash trên đúng lát byte đã ghi", async () => {
    const source = new Uint8Array(crypto.randomBytes(1027));
    const expectedSha = crypto.createHash("sha256").update(source).digest("hex");
    const chunksWritten: Buffer[] = [];
    let writeCalls = 0;

    // FileHandle giả chỉ ghi tối đa 17 byte mỗi lần (mô phỏng partial write POSIX/Windows)
    const partialHandle = {
      async write(buf: Uint8Array, offset = 0, length = buf.length) {
        writeCalls += 1;
        const n = Math.min(17, length);
        chunksWritten.push(Buffer.from(buf.subarray(offset, offset + n)));
        return { bytesWritten: n, buffer: buf };
      },
    };

    const hasher = crypto.createHash("sha256");
    const written = await writeAllToHandle(partialHandle as never, source, (slice) => {
      hasher.update(slice);
    });
    expect(written).toBe(source.length);
    expect(writeCalls).toBe(Math.ceil(source.length / 17));
    expect(Buffer.concat(chunksWritten).equals(Buffer.from(source))).toBe(true);
    expect(hasher.digest("hex")).toBe(expectedSha);

    // Nếu handle trả về bytesWritten=0 -> ném lỗi ngay, không lặp vô hạn
    const zeroHandle = {
      async write(buf: Uint8Array) {
        return { bytesWritten: 0, buffer: buf };
      },
    };
    await expect(writeAllToHandle(zeroHandle as never, new Uint8Array([1, 2, 3]))).rejects.toThrow(
      /partial write/i,
    );
  });
});

describe("2) Relay server độc lập (scripts/relay.mjs) — không cấp JS, auth REGISTER, rate-limit JOIN", () => {
  let relay: RelayServerInstance | null = null;

  afterEach(async () => {
    if (relay) {
      await relay.close();
      relay = null;
    }
  });

  it("KHÔNG phục vụ HTML/JS, chỉ /health JSON, chặn REGISTER không credential và rate-limit JOIN", async () => {
    relay = createRelayServer({
      host: "127.0.0.1",
      port: 0,
      registerToken: TEST_REGISTER_TOKEN,
      joinIpFailMax: 3,
      rateWindowMs: 60_000,
    });
    const addr = await relay.listen();

    // 1) HTTP check: chỉ /health JSON, tuyệt đối không cấp JS/HTML
    const health = await fetch(`${addr.httpUrl}/health`);
    expect(health.status).toBe(200);
    expect(health.headers.get("content-type")).toContain("application/json");
    expect(health.headers.get("content-security-policy")).toBe("default-src 'none'");
    expect((await health.json()) as { service: string }).toMatchObject({
      ok: true,
      service: "airbridge-relay",
    });

    for (const badPath of ["/", "/remote.html", "/remote.js", "/index.html"]) {
      const res = await fetch(`${addr.httpUrl}${badPath}`);
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toContain("text/plain");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const text = await res.text();
      expect(text).not.toContain("<script");
    }

    // 2) REGISTER sai credential bị 4401 UNAUTHORIZED
    const badRegWs = new MinimalWsClient(addr.wsUrl);
    await badRegWs.connect();
    const badRegRes = await new Promise<{ msg: { code?: string }; code: number }>((resolve) => {
      let msg: { code?: string } = {};
      badRegWs.on("text", (t: string) => {
        msg = JSON.parse(t) as { code?: string };
      });
      badRegWs.on("close", (code: number) => resolve({ msg, code }));
      badRegWs.sendJson({
        type: "REGISTER",
        room: crypto.randomBytes(16).toString("hex"),
        auth: "wrong-token",
      });
    });
    expect(badRegRes.msg.code).toBe("UNAUTHORIZED");
    expect(badRegRes.code).toBe(4401);

    // 3) JOIN thử sai quá 3 lần -> lần thứ 4 bị RATE_LIMITED (4429)
    for (let i = 0; i < 4; i += 1) {
      const ws = new MinimalWsClient(addr.wsUrl);
      await ws.connect();
      const res = await new Promise<{ msg: { code?: string }; code: number }>((resolve) => {
        let msg: { code?: string } = {};
        ws.on("text", (t: string) => {
          msg = JSON.parse(t) as { code?: string };
        });
        ws.on("close", (code: number) => resolve({ msg, code }));
        ws.sendJson({ type: "JOIN", room: crypto.randomBytes(16).toString("hex") });
      });
      if (i < 3) {
        expect(res.msg.code).toBe("ROOM_NOT_FOUND");
      } else {
        expect(res.msg.code).toBe("RATE_LIMITED");
        expect(res.code).toBe(4429);
      }
    }
  });

  it("giới hạn maxSessionBytes của relay & chạy độc lập CLI node scripts/relay.mjs (không dependency)", async () => {
    // 1) Relay cắt phòng khi vượt maxSessionBytes
    relay = createRelayServer({
      host: "127.0.0.1",
      port: 0,
      registerToken: TEST_REGISTER_TOKEN,
      maxSessionBytes: 1024,
    });
    const addr = await relay.listen();
    const room = crypto.randomBytes(16).toString("hex");
    const pcWs = new MinimalWsClient(addr.wsUrl);
    const phoneWs = new MinimalWsClient(addr.wsUrl);
    await pcWs.connect();
    await new Promise<void>((resolve) => {
      pcWs.on("text", (t: string) => {
        if ((JSON.parse(t) as { type: string }).type === "REGISTERED") resolve();
      });
      pcWs.sendJson({ type: "REGISTER", room, auth: TEST_REGISTER_TOKEN });
    });
    await phoneWs.connect();
    await new Promise<void>((resolve) => {
      phoneWs.on("text", (t: string) => {
        if ((JSON.parse(t) as { type: string }).type === "JOINED") resolve();
      });
      phoneWs.sendJson({ type: "JOIN", room });
    });
    const capped = await new Promise<{ code: number; errCode?: string }>((resolve) => {
      let errCode: string | undefined;
      phoneWs.on("text", (t: string) => {
        const m = JSON.parse(t) as { type?: string; code?: string };
        if (m.type === "ERROR") errCode = m.code;
      });
      phoneWs.on("close", (code: number) => resolve({ code, ...(errCode ? { errCode } : {}) }));
      phoneWs.sendBinary(crypto.randomBytes(2048));
    });
    expect(capped.errCode).toBe("SESSION_BYTE_LIMIT");
    expect(capped.code).toBe(4413);
    pcWs.close();

    // 2) Chạy trực tiếp CLI scripts/relay.mjs bằng node thuần
    const relayScript = fileURLToPath(new URL("../../../scripts/relay.mjs", import.meta.url));
    const cliPort = 19700 + Math.floor(Math.random() * 800);
    const proc = spawn(process.execPath, [relayScript], {
      env: {
        ...process.env,
        RELAY_HOST: "127.0.0.1",
        RELAY_PORT: String(cliPort),
        RELAY_REGISTER_TOKEN: TEST_REGISTER_TOKEN,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      let healthy = false;
      for (let i = 0; i < 30; i += 1) {
        try {
          const r = await fetch(`http://127.0.0.1:${cliPort}/health`);
          if (r.ok) {
            const body = (await r.json()) as { ok: boolean; service: string };
            healthy = body.ok === true && body.service === "airbridge-relay";
            break;
          }
        } catch {
          /* chờ relay khởi động */
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(healthy).toBe(true);
    } finally {
      proc.kill("SIGTERM");
      await new Promise((r) => proc.once("exit", r));
    }
  });

  it("trần tổng kết nối (maxConnections) và trần theo IP (maxConnectionsPerIp) chống flood hello", async () => {
    relay = createRelayServer({
      host: "127.0.0.1",
      port: 0,
      registerToken: TEST_REGISTER_TOKEN,
      trustProxy: true,
      maxConnections: 5,
      maxConnectionsPerIp: 3,
      idleTimeoutMs: 350, // helloTimeout = min(10_000, 350) = 350ms
    });
    const addr = await relay.listen();

    const openSilentWs = (xffIp: string) =>
      new Promise<{ ok: true; ws: WsWebSocket } | { ok: false; statusCode: number }>((resolve) => {
        const ws = new WsWebSocket(addr.wsUrl, {
          headers: { "X-Forwarded-For": xffIp },
        });
        ws.once("open", () => resolve({ ok: true, ws }));
        ws.once("unexpected-response", (_req, res) => {
          res.resume();
          resolve({ ok: false, statusCode: res.statusCode ?? 0 });
        });
        ws.once("error", () => {
          /* xử lý qua unexpected-response */
        });
      });

    const opened: WsWebSocket[] = [];
    try {
      // 1) IP 10.0.0.1 mở 3 kết nối im lặng (flood hello) -> chạm đúng trần per-IP = 3
      for (let i = 0; i < 3; i += 1) {
        const res = await openSilentWs("10.0.0.1");
        expect(res.ok).toBe(true);
        if (res.ok) opened.push(res.ws);
      }
      expect(relay.getStats().connections).toBe(3);

      // Kết nối thứ 4 từ cùng IP 10.0.0.1 bị chặn 429 Too Many Requests
      const ipCap = await openSilentWs("10.0.0.1");
      expect(ipCap).toEqual({ ok: false, statusCode: 429 });

      // 2) IP 10.0.0.2 mở thêm 2 kết nối -> chạm trần tổng maxConnections = 5
      for (let i = 0; i < 2; i += 1) {
        const res = await openSilentWs("10.0.0.2");
        expect(res.ok).toBe(true);
        if (res.ok) opened.push(res.ws);
      }
      expect(relay.getStats().connections).toBe(5);

      // Kết nối thứ 6 từ IP mới 10.0.0.3 bị chặn 503 Service Unavailable (khớp Rust relay)
      const globalCap = await openSilentWs("10.0.0.3");
      expect(globalCap).toEqual({ ok: false, statusCode: 503 });

      // GET /health khi đã đầy trần kết nối cũng trả 503
      const healthFull = await fetch(`${addr.httpUrl}/health`);
      expect(healthFull.status).toBe(503);

      // 3) Sau helloTimeout (350ms), toàn bộ 5 kết nối flood im lặng bị đóng sạch -> slot được trả về 0
      const drained = await waitForCondition(() => relay!.getStats().connections === 0, 2000);
      expect(drained).toBe(true);

      // Kết nối mới sau khi giải phóng slot hoạt động bình thường
      const afterDrain = await openSilentWs("10.0.0.3");
      expect(afterDrain.ok).toBe(true);
      if (afterDrain.ok) afterDrain.ws.close();
    } finally {
      for (const s of opened) {
        try {
          s.terminate();
        } catch {
          /* bỏ qua */
        }
      }
    }
  });
});

describe("3) Integration test cục bộ — Relay + PC Server + docs/remote.js (WebCrypto) + 10MB throughput", () => {
  let ctx: TestContext | null = null;
  let relay: RelayServerInstance | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
    if (relay) {
      await relay.close();
      relay = null;
    }
  });

  async function setupLocalRelayAndPc(opts?: {
    relayOpts?: Partial<Parameters<typeof createRelayServer>[0]>;
    pcRelayLimits?: {
      maxFileBytes?: number;
      maxQuotaBytes?: number;
      idleTimeoutMs?: number;
      maxIdleKeepaliveMs?: number;
      pingIntervalMs?: number;
    };
    tlsRejectUnauthorized?: boolean;
    logLines?: string[];
  }) {
    const capturedFrames: RelayFrameEvent[] = [];
    const relayLogs: RelayLogEntry[] = [];
    relay = createRelayServer({
      host: "127.0.0.1",
      port: 0,
      registerToken: TEST_REGISTER_TOKEN,
      minQrTtlMs: 100,
      logger: (entry) => relayLogs.push(entry),
      onRelayFrame: (ev) => capturedFrames.push(ev),
      ...opts?.relayOpts,
    });
    const relayAddr = await relay.listen();

    const logStream: LogStream | undefined = opts?.logLines
      ? { write: (m) => opts.logLines!.push(m) }
      : undefined;

    ctx = await makePairedApp({
      ...(logStream ? { logStream } : {}),
      ...(opts?.tlsRejectUnauthorized !== undefined
        ? { remoteRelayTlsRejectUnauthorized: opts.tlsRejectUnauthorized }
        : {}),
      remoteRelayLimits: {
        minFreeDiskBytes: 0,
        ...opts?.pcRelayLimits,
      },
    });
    return { relayAddr, capturedFrames, relayLogs };
  }

  it("mặc định TẮT (403), chặn ws:// công khai/token khách, không rò rỉ registerToken ra API hay log", async () => {
    const logLines: string[] = [];
    const { relayAddr } = await setupLocalRelayAndPc({ logLines });

    // Mặc định TẮT
    const st0 = await request(ctx!.app.server).get("/api/remote-relay/status");
    expect(st0.status).toBe(200);
    expect(st0.body.data.enabled).toBe(false);
    expect(st0.body.data.hasRegisterToken).toBe(false);

    const createOff = await request(ctx!.app.server).post("/api/remote-relay/sessions").send({});
    expect(createOff.status).toBe(403);

    // Chặn ws:// không phải loopback & sender http://
    const badWs = await request(ctx!.app.server)
      .put("/api/remote-relay/config")
      .send({ relayUrl: "ws://public-relay.example.com/ws" });
    expect(badWs.status).toBe(400);

    const badSender = await request(ctx!.app.server)
      .put("/api/remote-relay/config")
      .send({ senderUrl: "http://evil.example.com/remote.html" });
    expect(badSender.status).toBe(400);

    // Guest token bị chặn 403
    const guestCreated = await request(ctx!.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Khách", ttlMinutes: 5 });
    const guestToken = guestCreated.body.data.token as string;
    const guestBlocked = await request(ctx!.app.server)
      .get("/api/remote-relay/status")
      .set("x-guest-token", guestToken);
    expect(guestBlocked.status).toBe(403);

    // Lưu cấu hình hợp lệ với loopback ws:// + registerToken
    const cfg = await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });
    expect(cfg.status).toBe(200);
    expect(cfg.body.data.enabled).toBe(true);
    expect(cfg.body.data.hasRegisterToken).toBe(true);
    expect(JSON.stringify(cfg.body)).not.toContain(TEST_REGISTER_TOKEN);

    // /api/settings không bao giờ chứa registerToken
    const settingsRes = await request(ctx!.app.server).get("/api/settings");
    expect(settingsRes.status).toBe(200);
    expect(JSON.stringify(settingsRes.body)).not.toContain(TEST_REGISTER_TOKEN);
    expect(logLines.join("\n")).not.toContain(TEST_REGISTER_TOKEN);
  });

  it("gửi file E2EE thật qua relay: relay KHÔNG thấy plaintext/tên file, lưu UUID cách ly, chủ PC duyệt vào Hộp thư khớp SHA-256", async () => {
    const { relayAddr, capturedFrames, relayLogs } = await setupLocalRelayAndPc();

    await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });

    const createdRes = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "iPhone 4G", ttlMinutes: 10 });
    expect(createdRes.status).toBe(200);
    const { remoteUrl, qrDataUrl } = createdRes.body.data as {
      remoteUrl: string;
      qrDataUrl: string;
    };
    expect(remoteUrl.startsWith("https://trongnguyenn111.github.io/airbridge/remote.html#")).toBe(
      true,
    );
    expect(qrDataUrl.startsWith("data:image/png;base64,")).toBe(true);

    // Phone (dùng CHÍNH docs/remote.js!) đọc fragment QR và kết nối qua relay
    const qr = parseQrFragment(remoteUrl);
    const phone = new RemoteSenderClient(qr);
    const ready = await phone.connectAndHandshake();
    expect(ready.type).toBe("READY");
    expect(ready.chunkBytes).toBe(256 * 1024);

    // Chuẩn bị file chứa chuỗi bí mật (canary) và tên có path traversal để kiểm chứng cách ly
    const canary = "AIRBRIDGE-TOP-SECRET-CANARY-E2EE-994218-KHONG-DUOC-LO";
    const filePayload = Buffer.concat([
      Buffer.from(`${canary}\n`, "utf8"),
      crypto.randomBytes(600 * 1024), // ~600 KiB (3 chunks 256KiB)
      Buffer.from(`\nEND-${canary}`, "utf8"),
    ]);
    const expectedSha = crypto.createHash("sha256").update(filePayload).digest("hex");
    const maliciousName = "../../secret-payroll-2026.txt";

    const done = await phone.sendFile({
      name: maliciousName,
      size: filePayload.length,
      type: "text/plain",
      bytes: new Uint8Array(filePayload),
    });
    expect(done.status).toBe("pending");
    expect(done.fileSha256).toBe(expectedSha);
    expect(done.size).toBe(filePayload.length);
    phone.close();

    // KIỂM CHỨNG ZERO-PLAINTEXT: quét toàn bộ frame nhị phân & log relay -> tuyệt đối không chứa canary hay tên file!
    expect(capturedFrames.length).toBeGreaterThan(4);
    const canaryBuf = Buffer.from(canary, "utf8");
    const nameBuf = Buffer.from("secret-payroll-2026", "utf8");
    for (const f of capturedFrames) {
      expect(f.bytes.includes(canaryBuf)).toBe(false);
      expect(f.bytes.includes(nameBuf)).toBe(false);
    }
    const serializedRelayLogs = JSON.stringify(relayLogs);
    expect(serializedRelayLogs).not.toContain(canary);
    expect(serializedRelayLogs).not.toContain("secret-payroll-2026");
    expect(serializedRelayLogs).not.toContain(TEST_REGISTER_TOKEN);

    // File CHƯA nằm trong Downloads/AirBridge, chỉ nằm trong khu cách ly bằng tên UUID .bin
    const dlEntriesBefore = await fsp.readdir(ctx!.downloadDir);
    expect(dlEntriesBefore).toHaveLength(0);
    const remoteQuarantineDir = path.join(ctx!.dataDir, "guest-quarantine", "remote");
    const qFiles = await fsp.readdir(remoteQuarantineDir);
    expect(qFiles).toHaveLength(1);
    expect(qFiles[0]).toMatch(/^[0-9a-f-]{36}\.bin$/);
    expect(qFiles[0]).not.toContain("secret-payroll");

    // Chủ PC duyệt file từ khu cách ly vào Hộp thư
    const pendingRes = await request(ctx!.app.server).get("/api/guest/pending");
    expect(pendingRes.status).toBe(200);
    const pendingItem = pendingRes.body.data.items.find(
      (i: { id: string }) => i.id === done.pendingId,
    );
    expect(pendingItem).toBeDefined();
    expect(pendingItem.title).toBe("secret-payroll-2026.txt");
    expect(pendingItem.checksumStatus).toBe("verified");

    const approveRes = await request(ctx!.app.server)
      .post(`/api/guest/pending/${done.pendingId}/approve`)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.item.source).toBe("remote");
    expect(approveRes.body.data.item.sha256).toBe(expectedSha);

    const savedBytes = await fsp.readFile(path.join(ctx!.downloadDir, "secret-payroll-2026.txt"));
    expect(crypto.createHash("sha256").update(savedBytes).digest("hex")).toBe(expectedSha);
  });

  it("QR chỉ đánh dấu đã dùng sau PHONE_FIN hợp lệ; sai PHONE_FIN không đốt QR; dùng lại sau khi đã xong bị chặn", async () => {
    const { relayAddr } = await setupLocalRelayAndPc();

    await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });
    const createdRes = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Test single-use" });
    const qr = parseQrFragment(createdRes.body.data.remoteUrl as string);

    // 1) Kẻ lạ gửi PHONE_FIN sai (inject qua helper test độc lập) -> bị từ chối nhưng QR KHÔNG bị đốt
    const badHand = await runRawPhoneProtocol(qr, { corruptPhoneProof: true });
    expect(badHand.closeCode).toBe(4403);

    const okWaiting = await waitForCondition(async () => {
      const st = await request(ctx!.app.server).get("/api/remote-relay/status");
      return st.body.data.activeSession?.state === "waiting_peer" && st.body.data.activeSession?.used === false;
    });
    expect(okWaiting).toBe(true);

    // 2) Điện thoại thật kết nối bằng cùng QR -> thành công và khóa phòng (used = true)
    const realPhone = new RemoteSenderClient(qr);
    const ready = await realPhone.connectAndHandshake();
    expect(ready.type).toBe("READY");

    const stUsed = await request(ctx!.app.server).get("/api/remote-relay/status");
    expect(stUsed.body.data.activeSession.used).toBe(true);

    // 3) Thiết bị thứ 2 thử dùng lại QR này -> bị relay từ chối (ROOM_USED)
    const reusePhone = new RemoteSenderClient(qr);
    await expect(reusePhone.connectAndHandshake()).rejects.toThrow();
    reusePhone.close();
    realPhone.close();
  });

  it("QR hết hạn bị từ chối; sai manifestHash, replay và tamper giữa luồng đều đóng phiên và xóa sạch file tạm", async () => {
    const { relayAddr } = await setupLocalRelayAndPc();

    await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });

    // A) QR hết hạn sau 250ms: client sản xuất từ chối tại chỗ VÀ relay/PC từ chối nếu kẻ lạ vẫn gửi JOIN
    const expRes = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Hết hạn nhanh", ttlMs: 250 });
    const expQr = parseQrFragment(expRes.body.data.remoteUrl as string);
    await new Promise((r) => setTimeout(r, 380));
    const prodExpiredPhone = new RemoteSenderClient(expQr);
    await expect(prodExpiredPhone.connectAndHandshake()).rejects.toThrow(/hết hạn/i);
    const rawExpired = await runRawPhoneProtocol(expQr);
    expect([4404, 4410]).toContain(rawExpired.closeCode);

    // B) Sai manifestHash (inject qua raw test peer) -> PC trả MANIFEST_MISMATCH, xóa file tạm, không vào khu cách ly
    const mRes = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Test manifest" });
    const mQr = parseQrFragment(mRes.body.data.remoteUrl as string);
    let manifestErrCode = "";
    await runRawPhoneProtocol(mQr, {
      afterReady: async ({ sendEncrypted, waitControl }) => {
        const chunkBytes = new Uint8Array(crypto.randomBytes(64 * 1024));
        await sendEncrypted(
          encodeAppControl({
            type: "OPEN",
            fileId: "bad-manifest-1",
            name: "corrupt.bin",
            size: chunkBytes.length,
            totalChunks: 1,
          }),
        );
        const accept = await waitControl();
        expect(accept.type).toBe("ACCEPT");
        await sendEncrypted(encodeAppChunk(0, chunkBytes));
        const ack = await waitControl();
        expect(ack.type).toBe("ACK");
        await sendEncrypted(
          encodeAppControl({
            type: "FIN",
            fileId: "bad-manifest-1",
            totalChunks: 1,
            totalBytes: chunkBytes.length,
            manifestHash: "0".repeat(64),
          }),
        );
        const errResp = await waitControl();
        manifestErrCode = String(errResp.code ?? "");
      },
    });
    expect(manifestErrCode).toBe("MANIFEST_MISMATCH");

    // C) Replay khung đã mã hóa giữa luồng truyền (MITM WS trên đường dây + docs/remote.js thật) -> PC đóng phiên
    const rRes = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Test replay" });
    const ReplayMitmWs = createMitmWebSocketCtor((frame, seq, rawSend) => {
      rawSend(frame);
      if (seq === 2) {
        // seq 1 = OPEN, seq 2 = chunk 0 -> phát lại y hệt chunk 0 để kích hoạt COUNTER_MISMATCH
        rawSend(frame);
      }
    });
    const rPhone = new RemoteSenderClient(parseQrFragment(rRes.body.data.remoteUrl as string), {
      WebSocket: ReplayMitmWs,
      keepalive: false,
    });
    await rPhone.connectAndHandshake();
    await expect(
      rPhone.sendFile({
        name: "replay.bin",
        size: 600 * 1024,
        bytes: new Uint8Array(crypto.randomBytes(600 * 1024)),
      }),
    ).rejects.toThrow();
    rPhone.close();

    // D) Tamper 1 bit trong khung giữa luồng (MITM WS trên đường dây + docs/remote.js thật) -> PC bắt AUTH_FAILED
    const tRes = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Test tamper" });
    const TamperMitmWs = createMitmWebSocketCtor((frame, seq, rawSend) => {
      if (seq === 2) {
        const bad = new Uint8Array(frame);
        bad[bad.length - 1]! ^= 0x80;
        rawSend(bad);
        return;
      }
      rawSend(frame);
    });
    const tPhone = new RemoteSenderClient(parseQrFragment(tRes.body.data.remoteUrl as string), {
      WebSocket: TamperMitmWs,
      keepalive: false,
    });
    await tPhone.connectAndHandshake();
    await expect(
      tPhone.sendFile({
        name: "tamper.bin",
        size: 600 * 1024,
        bytes: new Uint8Array(crypto.randomBytes(600 * 1024)),
      }),
    ).rejects.toThrow();
    tPhone.close();

    // Xác minh không còn bất kỳ file tạm (.tmp) hay mục chờ duyệt nào bị rò rỉ
    await new Promise((r) => setTimeout(r, 120));
    const qDir = path.join(ctx!.dataDir, "guest-quarantine", "remote");
    const leftovers = await fsp.readdir(qDir).catch(() => []);
    expect(leftovers).toHaveLength(0);
    const pendingRes = await request(ctx!.app.server).get("/api/guest/pending");
    expect(pendingRes.body.data.items).toHaveLength(0);
  });

  it("mutex createSession đồng thời: chỉ 1 phòng sống trên relay, phòng cũ bị đóng sạch không mồ côi", async () => {
    const { relayAddr } = await setupLocalRelayAndPc();

    await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });

    // Bắn 4 request POST /api/remote-relay/sessions ĐỒNG THỜI
    const responses = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        request(ctx!.app.server)
          .post("/api/remote-relay/sessions")
          .send({ label: `Concurrent #${i}` }),
      ),
    );
    for (const res of responses) {
      expect(res.status).toBe(200);
    }

    const createdRooms = responses.map((r) => r.body.data.session.room as string);
    expect(new Set(createdRooms).size).toBe(4);

    // Chờ các socket đóng từ 3 phòng cũ hoàn tất cleanup trên relay -> CHỈ ĐÚNG 1 phòng sống!
    const singleRoomAlive = await waitForCondition(
      () => relay!.getStats().rooms === 1 && relay!.getStats().connections === 1,
      2000,
    );
    expect(singleRoomAlive).toBe(true);

    const st = await request(ctx!.app.server).get("/api/remote-relay/status");
    const survivingRoom = st.body.data.activeSession?.room as string;
    expect(createdRooms).toContain(survivingRoom);

    // Toàn bộ 3 phòng cũ đã đóng sạch — thử JOIN bất kỳ phòng cũ nào đều bị 4404 ROOM_NOT_FOUND
    for (const r of createdRooms) {
      if (r === survivingRoom) continue;
      const probeWs = new MinimalWsClient(relayAddr.wsUrl);
      await probeWs.connect();
      const closeCode = await new Promise<number>((resolve) => {
        probeWs.on("close", (code: number) => resolve(code));
        probeWs.sendJson({ type: "JOIN", room: r });
      });
      expect(closeCode).toBe(4404);
    }

    // Đóng phiên hiện hành -> relay sạch 0 phòng, 0 kết nối (không còn phòng mồ côi!)
    const closeRes = await request(ctx!.app.server).delete("/api/remote-relay/sessions");
    expect(closeRes.status).toBe(200);
    const allClosed = await waitForCondition(
      () => relay!.getStats().rooms === 0 && relay!.getStats().connections === 0,
      2000,
    );
    expect(allClosed).toBe(true);

    // Race giữa createSession và closeActiveSession đồng thời -> kết thúc sạch không rò phòng
    const [rCreate, rClose] = await Promise.all([
      request(ctx!.app.server).post("/api/remote-relay/sessions").send({ label: "Race create" }),
      request(ctx!.app.server).delete("/api/remote-relay/sessions"),
    ]);
    expect(rCreate.status).toBe(200);
    expect(rClose.status).toBe(200);
    // Dù thứ tự nào chạy trước, gọi DELETE cuối cùng phải luôn đưa về 0 phòng
    await request(ctx!.app.server).delete("/api/remote-relay/sessions");
    const cleanZero = await waitForCondition(
      () => relay!.getStats().rooms === 0 && relay!.getStats().connections === 0,
      2000,
    );
    expect(cleanZero).toBe(true);
  });

  it("PING định kỳ phone+PC giữ sống phiên QR đã khóa quá idleTimeoutMs (chọn file >60s), vẫn đóng khi thật sự bỏ phiên", async () => {
    const { relayAddr } = await setupLocalRelayAndPc({
      relayOpts: { idleTimeoutMs: 450 },
      pcRelayLimits: {
        maxFileBytes: 128 * 1024,
        maxQuotaBytes: 256 * 1024,
        idleTimeoutMs: 400,
        pingIntervalMs: 120,
        maxIdleKeepaliveMs: 2500,
      },
    });

    await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });

    // 1) Phiên có PING định kỳ (mặc định production) sống vượt xa idleTimeoutMs (1050ms > 400ms/450ms) và gửi file thành công!
    const resKeepalive = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Picking file > idle" });
    const qrKeepalive = parseQrFragment(resKeepalive.body.data.remoteUrl as string);
    const phoneAlive = new RemoteSenderClient(qrKeepalive);
    const ready = await phoneAlive.connectAndHandshake();
    expect(ready.idleTimeoutMs).toBe(400);

    // Giả lập người dùng chọn ảnh lâu hơn 2.5x idleTimeoutMs (tương đương >150s với idle=60s)
    await new Promise((r) => setTimeout(r, 1050));
    expect(phoneAlive.closed).toBe(false);
    const stAlive = await request(ctx!.app.server).get("/api/remote-relay/status");
    expect(stAlive.body.data.activeSession?.state).toBe("connected");
    expect(stAlive.body.data.activeSession?.used).toBe(true);

    // Sau khi chờ lâu quá idleTimeoutMs, vẫn gửi file thành công khớp SHA-256!
    const data = crypto.randomBytes(32 * 1024);
    const expectedSha = crypto.createHash("sha256").update(data).digest("hex");
    const done = await phoneAlive.sendFile({
      name: "slow-picked-photo.bin",
      size: data.length,
      bytes: new Uint8Array(data),
    });
    expect(done.status).toBe("pending");
    expect(done.fileSha256).toBe(expectedSha);

    // Kiểm tra giới hạn kích thước file ở phía PC ngay cả khi peer bỏ qua kiểm tra client (inject qua raw OPEN)
    phoneAlive.close();
    const resSize = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Test size cap" });
    let sizeErrCode = "";
    await runRawPhoneProtocol(parseQrFragment(resSize.body.data.remoteUrl as string), {
      afterReady: async ({ sendEncrypted, waitControl }) => {
        await sendEncrypted(
          encodeAppControl({
            type: "OPEN",
            fileId: "too-big-1",
            name: "too-big.bin",
            size: 200 * 1024,
            totalChunks: 1,
          }),
        );
        const errMsg = await waitControl();
        sizeErrCode = String(errMsg.code ?? "");
      },
    });
    expect(sizeErrCode).toBe("FILE_TOO_LARGE");

    // 2) Phiên thật sự bị bỏ / mất mạng im lặng (không gửi PING) -> idle timeout vẫn đóng sạch (~400ms)!
    const resSilent = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Silent abandoned peer" });
    const silentPhone = new RemoteSenderClient(
      parseQrFragment(resSilent.body.data.remoteUrl as string),
      { keepalive: false },
    );
    await silentPhone.connectAndHandshake();
    const idleClosed = await waitForCondition(async () => {
      const st = await request(ctx!.app.server).get("/api/remote-relay/status");
      return st.body.data.activeSession === null;
    }, 2000);
    expect(idleClosed).toBe(true);
    silentPhone.close();

    // 3) Tab mở nguyên nhưng bỏ quên chỉ gửi PING quá trần maxIdleKeepaliveMs -> PC ngừng gia hạn & đóng phiên!
    await ctx!.cleanup();
    ctx = null;
    await relay!.close();
    relay = null;
    const shortSetup = await setupLocalRelayAndPc({
      relayOpts: { idleTimeoutMs: 300 },
      pcRelayLimits: {
        idleTimeoutMs: 250,
        pingIntervalMs: 80,
        maxIdleKeepaliveMs: 550,
      },
    });
    await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: shortSetup.relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });
    const resAbandoned = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Abandoned open tab" });
    const abandonedPhone = new RemoteSenderClient(
      parseQrFragment(resAbandoned.body.data.remoteUrl as string),
      { pingIntervalMs: 80, maxIdleKeepaliveMs: 550 },
    );
    await abandonedPhone.connectAndHandshake();
    // Tại 380ms (> idleTimeoutMs=250ms): vẫn sống nhờ PING
    await new Promise((r) => setTimeout(r, 380));
    expect(abandonedPhone.closed).toBe(false);
    // Quá maxIdleKeepaliveMs (550ms) + idleTimeoutMs (250ms): bị đóng sạch bởi bảo vệ idle!
    const abandonedClosed = await waitForCondition(async () => {
      const st = await request(ctx!.app.server).get("/api/remote-relay/status");
      return st.body.data.activeSession === null && abandonedPhone.closed;
    }, 2500);
    expect(abandonedClosed).toBe(true);
    abandonedPhone.close();
  });

  it("đo throughput cục bộ file 10 MiB qua relay E2EE (chunk 256KiB, tối đa 8 chưa ACK, kiểm SHA-256)", async () => {
    const { relayAddr } = await setupLocalRelayAndPc();

    await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });
    const createdRes = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Benchmark 10MB" });
    const qr = parseQrFragment(createdRes.body.data.remoteUrl as string);

    const payload10MiB = crypto.randomBytes(10 * 1024 * 1024);
    const expectedSha = crypto.createHash("sha256").update(payload10MiB).digest("hex");

    const phone = new RemoteSenderClient(qr);
    await phone.connectAndHandshake();

    const t0 = performance.now();
    const done = await phone.sendFile({
      name: "benchmark-10mb.bin",
      size: payload10MiB.length,
      type: "application/octet-stream",
      bytes: new Uint8Array(payload10MiB),
    });
    const elapsedMs = performance.now() - t0;
    const mbPerSec = 10 / (elapsedMs / 1000);
    phone.close();

    expect(done.status).toBe("pending");
    expect(done.size).toBe(10 * 1024 * 1024);
    expect(done.fileSha256).toBe(expectedSha);

    // Duyệt và kiểm tra lại SHA-256 file thật trên đĩa
    const approve = await request(ctx!.app.server)
      .post(`/api/guest/pending/${done.pendingId}/approve`)
      .send({});
    expect(approve.status).toBe(200);
    const diskBytes = await fsp.readFile(path.join(ctx!.downloadDir, "benchmark-10mb.bin"));
    expect(crypto.createHash("sha256").update(diskBytes).digest("hex")).toBe(expectedSha);

    console.log(
      `[REMOTE-RELAY 10MiB BENCHMARK] 10.0 MiB E2EE qua relay local: ${mbPerSec.toFixed(1)} MiB/s (${elapsedMs.toFixed(0)} ms, 40 chunks x 256 KiB, window 8)`,
    );
  }, 30_000);

  it("chặn lệnh ngoài luồng truyền file qua relay (không cho điều khiển PC) và tắt công tắc lập tức đóng phiên", async () => {
    const { relayAddr } = await setupLocalRelayAndPc();

    await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });
    // 1) Bật remote control LAN trên PC nhưng gửi lệnh điều khiển qua relay vẫn PHẢI bị chặn tuyệt đối
    await request(ctx!.app.server).put("/api/settings").send({ remoteEnabled: true });
    const created1 = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Test no-remote-control" });
    const qr1 = parseRemoteQrFragment(created1.body.data.remoteUrl as string);
    const ws = new MinimalWsClient(qr1.relayUrl);
    await ws.connect();
    const phoneKp = await generateP256KeyPair();
    const phoneNonce = new Uint8Array(crypto.randomBytes(32));
    let phoneAead: AeadChannel | null = null;
    const unsupportedErr = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 5000);
      let queue = Promise.resolve();
      ws.on("text", (t: string) => {
        const m = JSON.parse(t) as { type: string };
        if (m.type === "JOINED") {
          ws.sendBinary(
            encodeHandshakeFrame({
              type: "HELLO",
              v: 1,
              phonePub: toBase64Url(phoneKp.publicRaw),
              phoneNonce: toBase64Url(phoneNonce),
            }),
          );
        }
      });
      ws.on("binary", (buf: Buffer) => {
        const copy = new Uint8Array(buf);
        queue = queue.then(async () => {
          if (!phoneAead) {
            const hs = decodeHandshakeFrame(copy);
            if (hs.type === "PC_HELLO") {
              const pcNonce = fromBase64Url(hs.pcNonce);
              const transcript = buildCanonicalTranscript({
                version: 1,
                roomHex: qr1.room,
                expiresMs: qr1.expires,
                pcPubRaw: qr1.pcPubRaw,
                phonePubRaw: phoneKp.publicRaw,
                pcNonce,
                phoneNonce,
              });
              const keys = await deriveSessionKeys({
                privateKey: phoneKp.privateKey,
                peerPubRaw: qr1.pcPubRaw,
                qrSecret: qr1.secret,
                transcriptBytes: transcript,
              });
              const phoneProof = await computeHandshakeProof(keys.phoneProofKey, transcript);
              phoneAead = new AeadChannel("phone", keys);
              ws.sendBinary(
                encodeHandshakeFrame({
                  type: "PHONE_FIN",
                  v: 1,
                  phoneProof: toBase64Url(phoneProof),
                }),
              );
            }
            return;
          }
          const dec = await phoneAead.decryptFrame(copy);
          const appMsg = decodeAppPayload(dec.plaintext);
          if (appMsg.kind === "control" && appMsg.message.type === "READY") {
            const evilFrame = await phoneAead.encryptFrame(
              encodeAppControl({
                type: "REMOTE" as unknown as "ERROR",
                code: "power-shutdown",
                message: "shell",
              }),
            );
            ws.sendBinary(evilFrame);
          } else if (appMsg.kind === "control" && appMsg.message.type === "ERROR") {
            clearTimeout(timer);
            resolve(appMsg.message.code);
          }
        });
      });
      ws.sendJson({ type: "JOIN", room: qr1.room });
    });
    ws.close();
    expect(unsupportedErr).toBe("UNSUPPORTED_MESSAGE");
    expect(ctx!.adapter.remoteActions).toHaveLength(0);

    // 2) Tắt tính năng Gửi từ xa từ PC -> lập tức đóng phiên đang mở trên PC và relay + gọi onDisconnect
    const created2 = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "Test disable" });
    let disconnectNotice: { reason: string; code: number } | null = null;
    const phone = new RemoteSenderClient(parseQrFragment(created2.body.data.remoteUrl as string), {
      onDisconnect: (reason, code) => {
        disconnectNotice = { reason, code };
      },
    });
    await phone.connectAndHandshake();

    const disableRes = await request(ctx!.app.server)
      .put("/api/remote-relay/config")
      .send({ enabled: false });
    expect(disableRes.status).toBe(200);
    expect(disableRes.body.data.enabled).toBe(false);
    expect(disableRes.body.data.activeSession).toBeNull();

    const phoneDisconnected = await waitForCondition(
      () => phone.closed && disconnectNotice !== null,
      2000,
    );
    expect(phoneDisconnected).toBe(true);
    phone.close();
  });

  it("kết nối wss:// TLS thật qua scripts/relay.mjs + MinimalWsClient + docs/remote.js gửi file E2EE khớp SHA-256", async () => {
    const tlsBundle = generateLocalTlsBundle({
      hostname: "relay-local",
      sanIps: ["127.0.0.1"],
      sanDns: ["localhost"],
    });
    const { relayAddr, capturedFrames } = await setupLocalRelayAndPc({
      relayOpts: {
        tls: { key: tlsBundle.serverKeyPem, cert: tlsBundle.serverCertPem },
      },
      tlsRejectUnauthorized: false,
    });
    expect(relayAddr.wsUrl.startsWith("wss://127.0.0.1:")).toBe(true);

    const cfgRes = await request(ctx!.app.server).put("/api/remote-relay/config").send({
      enabled: true,
      relayUrl: relayAddr.wsUrl,
      registerToken: TEST_REGISTER_TOKEN,
    });
    expect(cfgRes.status).toBe(200);

    const createdRes = await request(ctx!.app.server)
      .post("/api/remote-relay/sessions")
      .send({ label: "WSS TLS test" });
    expect(createdRes.status).toBe(200);

    const qr = parseQrFragment(createdRes.body.data.remoteUrl as string);
    expect(qr.relayUrl.startsWith("wss://")).toBe(true);

    // Xác thực chứng chỉ TLS thật bằng CA test trên nhánh phone (docs/remote.js dùng WebSocket chuẩn)
    class CaVerifiedWssSocket extends WsWebSocket {
      constructor(url: string) {
        super(url, { ca: tlsBundle.caCertPem, rejectUnauthorized: true });
      }
    }

    const phone = new RemoteSenderClient(qr, { WebSocket: CaVerifiedWssSocket });
    const ready = await phone.connectAndHandshake();
    expect(ready.type).toBe("READY");

    const canary = "WSS-TLS-E2EE-CANARY-SECRET-2026";
    const payload = Buffer.concat([Buffer.from(canary, "utf8"), crypto.randomBytes(128 * 1024)]);
    const expectedSha = crypto.createHash("sha256").update(payload).digest("hex");

    const done = await phone.sendFile({
      name: "wss-verified.bin",
      size: payload.length,
      type: "application/octet-stream",
      bytes: new Uint8Array(payload),
    });
    expect(done.status).toBe("pending");
    expect(done.fileSha256).toBe(expectedSha);
    phone.close();

    // Xác minh relay vẫn không thấy plaintext trong bất kỳ khung nào
    const canaryBuf = Buffer.from(canary, "utf8");
    for (const f of capturedFrames) {
      expect(f.bytes.includes(canaryBuf)).toBe(false);
    }

    const approve = await request(ctx!.app.server)
      .post(`/api/guest/pending/${done.pendingId}/approve`)
      .send({});
    expect(approve.status).toBe(200);
    const saved = await fsp.readFile(path.join(ctx!.downloadDir, "wss-verified.bin"));
    expect(crypto.createHash("sha256").update(saved).digest("hex")).toBe(expectedSha);
  });
});
