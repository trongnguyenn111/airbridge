// AirBridge Remote Sender (docs/remote.js) — Vanilla JS + WebCrypto, 0 dependencies.
// Chạy độc lập trên origin HTTPS tin cậy (GitHub Pages), KHÔNG tải mã từ máy chủ relay.
// Giao thức E2EE đồng bộ byte-for-byte với apps/server/src/remote-crypto.ts & remote-relay.ts
// (Thiết kế được Opus 5.5 / Arena Router review).

export const REMOTE_PROTOCOL_VERSION = 1;
export const REMOTE_CHUNK_BYTES = 256 * 1024;
export const REMOTE_MAX_INFLIGHT = 8;
export const REMOTE_MAX_FILE_BYTES = 512 * 1024 * 1024;

const FRAME_TYPE_HANDSHAKE = 0x01;
const FRAME_TYPE_ENCRYPTED = 0x02;
const APP_MSG_CONTROL = 0x10;
const APP_MSG_CHUNK = 0x11;
const DIR_PHONE_TO_PC = 0x01;
const DIR_PC_TO_PHONE = 0x02;

const ROOM_ID_RE = /^[0-9a-f]{32}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const TRANSCRIPT_LABEL = encoder.encode("AirBridge-Remote-v1");
const AAD_LABEL = encoder.encode("airbridge-v1-frame");
const INFO_PC_PROOF = encoder.encode("airbridge-v1-pc-proof");
const INFO_PHONE_PROOF = encoder.encode("airbridge-v1-phone-proof");
const INFO_AEAD_P2C = encoder.encode("airbridge-v1-aead-p2c");
const INFO_AEAD_C2P = encoder.encode("airbridge-v1-aead-c2p");
const INFO_SESSION_ID = encoder.encode("airbridge-v1-session-id");

function getCrypto() {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error(
      "Trình duyệt không hỗ trợ WebCrypto (cần mở qua HTTPS tin cậy như GitHub Pages).",
    );
  }
  return c;
}

export function toBase64Url(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error("Dữ liệu base64url trong mã QR không hợp lệ");
  }
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function toHex(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 1) {
    s += bytes[i].toString(16).padStart(2, "0");
  }
  return s;
}

export function fromHex(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error("Mã hex không hợp lệ");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function u32be(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, false);
  return b;
}

function u64be(n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), false);
  return b;
}

export function parseQrFragment(hashOrUrl) {
  const idx = hashOrUrl.indexOf("#");
  const raw = idx >= 0 ? hashOrUrl.slice(idx + 1) : hashOrUrl;
  if (!raw) {
    throw new Error(
      "Thiếu thông tin mã QR trong liên kết. Hãy quét mã QR gửi từ xa trực tiếp từ màn hình PC.",
    );
  }
  const params = new URLSearchParams(raw);
  const v = Number(params.get("v"));
  if (v !== REMOTE_PROTOCOL_VERSION) {
    throw new Error("Phiên bản mã QR không tương thích với trang gửi này.");
  }
  const relayUrl = (params.get("r") || "").trim();
  let parsedRelay;
  try {
    parsedRelay = new URL(relayUrl);
  } catch {
    throw new Error("Địa chỉ máy chủ relay trong QR không đúng định dạng.");
  }
  const h = parsedRelay.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLoopback = h === "localhost" || h === "127.0.0.1" || h === "::1";
  if (parsedRelay.protocol !== "wss:" && !(parsedRelay.protocol === "ws:" && isLoopback)) {
    throw new Error("Từ chối kết nối: máy chủ relay bắt buộc phải dùng wss:// (mã hóa TLS).");
  }
  const room = (params.get("m") || "").trim();
  if (!ROOM_ID_RE.test(room)) {
    throw new Error("Mã phòng trong QR không hợp lệ.");
  }
  const expires = Number(params.get("e"));
  if (!Number.isSafeInteger(expires) || expires <= 0) {
    throw new Error("Thời gian hết hạn trong QR không hợp lệ.");
  }
  const pcPubRaw = fromBase64Url(params.get("pk") || "");
  if (pcPubRaw.length !== 65 || pcPubRaw[0] !== 0x04) {
    throw new Error("Khóa công khai P-256 của máy tính không hợp lệ.");
  }
  const secret = fromBase64Url(params.get("s") || "");
  if (secret.length !== 32) {
    throw new Error("Khóa bí mật QR (256-bit) không hợp lệ.");
  }
  return {
    version: v,
    relayUrl: parsedRelay.toString(),
    relayHost: parsedRelay.host,
    room,
    expires,
    pcPubRaw,
    secret,
    pcName: (params.get("n") || "").trim() || "Máy tính AirBridge",
  };
}

export function buildCanonicalTranscript({
  version,
  room,
  expires,
  pcPubRaw,
  phonePubRaw,
  pcNonce,
  phoneNonce,
}) {
  const roomBytes = fromHex(room);
  return concatBytes([
    u32be(TRANSCRIPT_LABEL.length),
    TRANSCRIPT_LABEL,
    u32be(version),
    u32be(roomBytes.length),
    roomBytes,
    u64be(expires),
    u32be(pcPubRaw.length),
    pcPubRaw,
    u32be(phonePubRaw.length),
    phonePubRaw,
    u32be(pcNonce.length),
    pcNonce,
    u32be(phoneNonce.length),
    phoneNonce,
  ]);
}

async function deriveSessionKeys({ privateKey, pcPubRaw, qrSecret, transcriptBytes }) {
  const { subtle } = getCrypto();
  const pcPubKey = await subtle.importKey(
    "raw",
    pcPubRaw,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
  const ecdhBits = new Uint8Array(
    await subtle.deriveBits({ name: "ECDH", public: pcPubKey }, privateKey, 256),
  );
  const transcriptHash = new Uint8Array(await subtle.digest("SHA-256", transcriptBytes));

  const ikm = new Uint8Array(64);
  ikm.set(ecdhBits, 0);
  ikm.set(qrSecret, 32);

  const hkdfBase = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const expand = async (info, bits) =>
    new Uint8Array(
      await subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: transcriptHash, info },
        hkdfBase,
        bits,
      ),
    );

  const [pcProofRaw, phoneProofRaw, p2cRaw, c2pRaw, sessionId] = await Promise.all([
    expand(INFO_PC_PROOF, 256),
    expand(INFO_PHONE_PROOF, 256),
    expand(INFO_AEAD_P2C, 256),
    expand(INFO_AEAD_C2P, 256),
    expand(INFO_SESSION_ID, 128),
  ]);

  const [pcProofKey, phoneProofKey, aeadPhoneToPcKey, aeadPcToPhoneKey] = await Promise.all([
    subtle.importKey("raw", pcProofRaw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
    subtle.importKey("raw", phoneProofRaw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
    subtle.importKey("raw", p2cRaw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]),
    subtle.importKey("raw", c2pRaw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]),
  ]);

  return { pcProofKey, phoneProofKey, aeadPhoneToPcKey, aeadPcToPhoneKey, sessionId };
}

function buildGcmNonce(counter) {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setUint32(0, 0, false);
  view.setBigUint64(4, counter, false);
  return nonce;
}

function buildFrameAad(sessionId, direction, counter) {
  const aad = new Uint8Array(AAD_LABEL.length + 16 + 1 + 8);
  aad.set(AAD_LABEL, 0);
  aad.set(sessionId, AAD_LABEL.length);
  aad[AAD_LABEL.length + 16] = direction;
  new DataView(aad.buffer, AAD_LABEL.length + 17, 8).setBigUint64(0, counter, false);
  return aad;
}

class PhoneAeadChannel {
  constructor(keys) {
    this.sendKey = keys.aeadPhoneToPcKey;
    this.recvKey = keys.aeadPcToPhoneKey;
    this.sessionId = keys.sessionId;
    this.sendCounter = 0n;
    this.recvCounter = 0n;
    this.broken = false;
  }

  async encrypt(plaintext) {
    if (this.broken) throw new Error("Kênh mã hóa đã bị đóng vì lỗi bảo mật");
    const { subtle } = getCrypto();
    const counter = this.sendCounter;
    this.sendCounter += 1n;
    const nonce = buildGcmNonce(counter);
    const aad = buildFrameAad(this.sessionId, DIR_PHONE_TO_PC, counter);
    const cipher = new Uint8Array(
      await subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
        this.sendKey,
        plaintext,
      ),
    );
    const frame = new Uint8Array(1 + 8 + cipher.length);
    frame[0] = FRAME_TYPE_ENCRYPTED;
    new DataView(frame.buffer, 1, 8).setBigUint64(0, counter, false);
    frame.set(cipher, 9);
    return frame;
  }

  async decrypt(frame) {
    if (this.broken) throw new Error("Kênh mã hóa đã bị đóng vì lỗi bảo mật");
    if (frame.length < 25 || frame[0] !== FRAME_TYPE_ENCRYPTED) {
      this.broken = true;
      throw new Error("Khung mã hóa từ PC sai định dạng");
    }
    const counter = new DataView(frame.buffer, frame.byteOffset + 1, 8).getBigUint64(0, false);
    if (counter !== this.recvCounter) {
      this.broken = true;
      throw new Error("Phát hiện sai bộ đếm khung (nghi ngờ phát lại) — đã đóng phiên");
    }
    const { subtle } = getCrypto();
    const nonce = buildGcmNonce(counter);
    const aad = buildFrameAad(this.sessionId, DIR_PC_TO_PHONE, counter);
    let plain;
    try {
      plain = await subtle.decrypt(
        { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
        this.recvKey,
        frame.subarray(9),
      );
    } catch {
      this.broken = true;
      throw new Error("Xác thực mã hóa GCM thất bại — kết nối có thể bị can thiệp");
    }
    this.recvCounter += 1n;
    return new Uint8Array(plain);
  }
}

function encodeHandshake(obj) {
  const body = encoder.encode(JSON.stringify(obj));
  const out = new Uint8Array(1 + body.length);
  out[0] = FRAME_TYPE_HANDSHAKE;
  out.set(body, 1);
  return out;
}

function encodeAppControl(obj) {
  const body = encoder.encode(JSON.stringify(obj));
  const out = new Uint8Array(1 + body.length);
  out[0] = APP_MSG_CONTROL;
  out.set(body, 1);
  return out;
}

function encodeAppChunk(index, bytes) {
  const out = new Uint8Array(1 + 4 + bytes.length);
  out[0] = APP_MSG_CHUNK;
  new DataView(out.buffer, 1, 4).setUint32(0, index >>> 0, false);
  out.set(bytes, 5);
  return out;
}

async function toUint8Array(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  throw new Error("Định dạng khung nhị phân không được hỗ trợ");
}

/**
 * Client gửi file E2EE dùng WebCrypto + WebSocket chuẩn.
 * Hoạt động giống hệt nhau trên iOS Safari (GitHub Pages) và Node 20+/24 (integration test).
 */
export class RemoteSenderClient {
  constructor(qrPayload, options = {}) {
    this.qr = qrPayload;
    this.WebSocketCtor = options.WebSocket || globalThis.WebSocket;
    this.onStatus = options.onStatus || null;
    this.onDisconnect = options.onDisconnect || null;
    this.keepalive = options.keepalive !== false;
    this._customPingIntervalMs =
      typeof options.pingIntervalMs === "number" && options.pingIntervalMs > 0
        ? options.pingIntervalMs
        : null;
    this._customMaxIdleKeepaliveMs =
      typeof options.maxIdleKeepaliveMs === "number" && options.maxIdleKeepaliveMs >= 0
        ? options.maxIdleKeepaliveMs
        : null;
    this.ws = null;
    this.aead = null;
    this.readyInfo = null;
    this.closed = false;
    this.inboundQueue = Promise.resolve();
    this._controlListeners = new Set();
    this._fatalError = null;
    this._sendLock = Promise.resolve();
    this._disconnectNotified = false;
    this._idleTimeoutMs = 60_000;
    this._pingTimer = null;
    this._lastTransferAt = 0;
    this._sending = false;
  }

  _emitStatus(state, message) {
    this.onStatus?.(state, message);
  }

  _emitDisconnect(reason, code = 1000) {
    if (this._disconnectNotified) return;
    this._disconnectNotified = true;
    this.onDisconnect?.(reason, code);
  }

  _addControlListener(fn) {
    this._controlListeners.add(fn);
    return () => this._controlListeners.delete(fn);
  }

  _getMaxIdleKeepaliveMs() {
    return (
      this._customMaxIdleKeepaliveMs ??
      Math.min(10 * 60 * 1000, this._idleTimeoutMs * 10)
    );
  }

  _startKeepalive() {
    this._stopKeepalive();
    if (!this.keepalive || this.closed) return;
    const intervalMs =
      this._customPingIntervalMs ??
      Math.max(50, Math.min(20_000, Math.floor(this._idleTimeoutMs / 3)));
    this._pingTimer = setInterval(() => {
      if (this.closed || !this.aead || !this.ws) {
        this._stopKeepalive();
        return;
      }
      const maxIdleMs = this._getMaxIdleKeepaliveMs();
      if (!this._sending && Date.now() - this._lastTransferAt >= maxIdleMs) {
        // Phiên bị bỏ quên quá trần keepalive mà không gửi file: ngừng PING để idle bảo vệ đóng phiên.
        this._stopKeepalive();
        return;
      }
      if (!this._sending) {
        void this._sendEncryptedPayload(
          encodeAppControl({ type: "PING", ts: Date.now() }),
        ).catch(() => undefined);
      }
    }, intervalMs);
    if (typeof this._pingTimer.unref === "function") {
      this._pingTimer.unref();
    }
  }

  _stopKeepalive() {
    if (this._pingTimer) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
  }

  /** Cập nhật mốc tương tác người dùng (vd mở hộp chọn file hoặc quay lại tab) và gửi PING ngay. */
  touchActivity() {
    if (this.closed) return;
    this._lastTransferAt = Date.now();
    if (this.keepalive && this.aead && !this._sending) {
      if (!this._pingTimer) {
        this._startKeepalive();
      }
      void this._sendEncryptedPayload(
        encodeAppControl({ type: "PING", ts: Date.now() }),
      ).catch(() => undefined);
    }
  }

  async connectAndHandshake() {
    const c = getCrypto();
    const { subtle } = c;
    if (Date.now() > this.qr.expires) {
      throw new Error("Mã QR gửi từ xa đã hết hạn — hãy tạo mã QR mới trên PC.");
    }
    if (typeof this.WebSocketCtor !== "function") {
      throw new Error("Môi trường không hỗ trợ WebSocket");
    }

    // Tạo khóa P-256 & nonce TRƯỚC khi mở WebSocket để không bao giờ lỡ sự kiện "open"
    const kp = await subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    );
    const phonePubRaw = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
    const phoneNonce = new Uint8Array(32);
    c.getRandomValues(phoneNonce);

    this._emitStatus("connecting", "Đang kết nối tới máy chủ relay tự host…");
    // ?room= routes edge relays (Cloudflare Durable Objects) to the room
    // object before JOIN; self-hosted relays ignore the query.
    let relayConnectUrl = this.qr.relayUrl;
    try {
      const u = new URL(this.qr.relayUrl);
      u.searchParams.set("room", this.qr.room);
      relayConnectUrl = u.toString();
    } catch { /* keep original */ }
    const ws = new this.WebSocketCtor(relayConnectUrl);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    return await new Promise((resolve, reject) => {
      let handshakeDone = false;
      let joined = false;
      let pcHelloSeen = false;

      const fail = (err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        this._fatalError = error;
        for (const fn of this._controlListeners) {
          fn({ type: "__FATAL__", error });
        }
        if (!handshakeDone) {
          handshakeDone = true;
          this.close();
          reject(error);
        }
      };

      const hsTimer = setTimeout(() => {
        fail(new Error("Quá thời gian bắt tay mã hóa với máy tính"));
      }, 15_000);

      ws.addEventListener("open", () => {
        this._emitStatus("joining", "Đang vào phòng trên relay…");
        ws.send(JSON.stringify({ type: "JOIN", room: this.qr.room }));
      });

      ws.addEventListener("error", () => {
        fail(
          new Error(
            "Không kết nối được tới relay (kiểm tra địa chỉ wss://, chứng chỉ TLS hoặc mạng).",
          ),
        );
      });

      ws.addEventListener("close", (ev) => {
        this.closed = true;
        this._stopKeepalive();
        clearTimeout(hsTimer);
        const code = ev?.code ?? 1006;
        // Chờ hàng đợi giải mã khung đến xử lý xong trước khi báo đóng kết nối
        // để khung ERROR mã hóa (vd MANIFEST_MISMATCH) luôn tới được UI trước sự kiện close.
        void this.inboundQueue.finally(() => {
          if (!handshakeDone) {
            if (code === 4404) {
              fail(new Error("Phòng không tồn tại hoặc PC đã đóng phiên QR."));
            } else if (code === 4409) {
              fail(new Error("Mã QR này đã được sử dụng hoặc đang có thiết bị khác kết nối."));
            } else if (code === 4410) {
              fail(new Error("Mã QR gửi từ xa đã hết hạn."));
            } else if (code === 4429) {
              fail(new Error("Quá nhiều lần thử kết nối — vui lòng chờ một lát."));
            } else {
              fail(new Error(`Kết nối relay đã đóng (mã ${code}).`));
            }
          } else {
            for (const fn of this._controlListeners) {
              fn({ type: "__CLOSED__", code });
            }
            const reason =
              code === 4408
                ? "Phiên đã đóng do quá 60 giây không hoạt động."
                : code === 4410
                  ? "Phiên đã đạt giới hạn thời gian tối đa."
                  : code === 4403
                    ? "Phiên đã đóng vì lỗi xác thực bảo mật."
                    : code === 4413
                      ? "Vượt giới hạn tổng dung lượng phiên của relay."
                      : "Phiên gửi từ xa đã đóng.";
            this._emitDisconnect(reason, code);
          }
        });
      });

      ws.addEventListener("message", (ev) => {
        if (typeof ev.data === "string") {
          let msg;
          try {
            msg = JSON.parse(ev.data);
          } catch {
            return;
          }
          if (msg.type === "PONG") {
            return;
          }
          if (msg.type === "JOINED" && !joined) {
            joined = true;
            if (typeof msg.idleTimeoutMs === "number" && msg.idleTimeoutMs > 0) {
              this._idleTimeoutMs = Math.min(this._idleTimeoutMs, msg.idleTimeoutMs);
            }
            this._emitStatus("handshaking", "Đang xác thực mã hóa đầu-cuối (P-256 ECDH)…");
            ws.send(
              encodeHandshake({
                type: "HELLO",
                v: REMOTE_PROTOCOL_VERSION,
                phonePub: toBase64Url(phonePubRaw),
                phoneNonce: toBase64Url(phoneNonce),
              }),
            );
            return;
          }
          if (msg.type === "ERROR") {
            fail(new Error(msg.message || `Relay báo lỗi (${msg.code || "ERROR"})`));
            return;
          }
          if (msg.type === "PEER_LEFT") {
            const err = new Error("Máy tính đích đã ngắt kết nối khỏi relay.");
            if (!handshakeDone) fail(err);
            else {
              for (const fn of this._controlListeners) fn({ type: "__FATAL__", error: err });
              this._emitDisconnect(err.message, 1000);
            }
          }
          return;
        }

        // Xử lý tuần tự nghiêm ngặt mọi khung nhị phân để đảm bảo thứ tự counter AEAD
        this.inboundQueue = this.inboundQueue
          .then(async () => {
            const bytes = await toUint8Array(ev.data);
            if (!this.aead) {
              if (bytes.length < 3 || bytes[0] !== FRAME_TYPE_HANDSHAKE) {
                throw new Error("Nhận khung bắt tay không hợp lệ từ PC");
              }
              const hs = JSON.parse(decoder.decode(bytes.subarray(1)));
              if (hs.type !== "PC_HELLO" || pcHelloSeen) {
                throw new Error("Trình tự bắt tay PC_HELLO không hợp lệ");
              }
              pcHelloSeen = true;
              const pcNonce = fromBase64Url(hs.pcNonce || "");
              const pcProof = fromBase64Url(hs.pcProof || "");
              if (pcNonce.length !== 32 || pcProof.length !== 32) {
                throw new Error("Dữ liệu xác thực PC_HELLO sai độ dài");
              }
              const transcriptBytes = buildCanonicalTranscript({
                version: REMOTE_PROTOCOL_VERSION,
                room: this.qr.room,
                expires: this.qr.expires,
                pcPubRaw: this.qr.pcPubRaw,
                phonePubRaw,
                pcNonce,
                phoneNonce,
              });
              const keys = await deriveSessionKeys({
                privateKey: kp.privateKey,
                pcPubRaw: this.qr.pcPubRaw,
                qrSecret: this.qr.secret,
                transcriptBytes,
              });
              const expectedPcProof = new Uint8Array(
                await subtle.sign("HMAC", keys.pcProofKey, transcriptBytes),
              );
              if (!constantTimeEqual(expectedPcProof, pcProof)) {
                throw new Error(
                  "Xác thực khóa đầu-cuối của PC thất bại! Có thể sai mã QR hoặc relay đang giả mạo.",
                );
              }
              const phoneProof = new Uint8Array(
                await subtle.sign("HMAC", keys.phoneProofKey, transcriptBytes),
              );
              this.aead = new PhoneAeadChannel(keys);
              ws.send(
                encodeHandshake({
                  type: "PHONE_FIN",
                  v: REMOTE_PROTOCOL_VERSION,
                  phoneProof: toBase64Url(phoneProof),
                }),
              );
              return;
            }

            const plaintext = await this.aead.decrypt(bytes);
            if (plaintext.length < 2 || plaintext[0] !== APP_MSG_CONTROL) {
              throw new Error("Nhận gói điều khiển mã hóa không hợp lệ từ PC");
            }
            const ctrl = JSON.parse(decoder.decode(plaintext.subarray(1)));
            if (!handshakeDone) {
              if (ctrl.type !== "READY") {
                throw new Error(`Chờ READY nhưng nhận ${String(ctrl.type)}`);
              }
              handshakeDone = true;
              clearTimeout(hsTimer);
              this.readyInfo = ctrl;
              if (typeof ctrl.idleTimeoutMs === "number" && ctrl.idleTimeoutMs > 0) {
                this._idleTimeoutMs = Math.min(this._idleTimeoutMs, ctrl.idleTimeoutMs);
              }
              this._lastTransferAt = Date.now();
              this._startKeepalive();
              this._emitStatus("ready", "Đã kết nối mã hóa đầu-cuối — sẵn sàng gửi file!");
              resolve(ctrl);
              return;
            }
            if (ctrl.type === "PING") {
              const withinBudget =
                this._sending || Date.now() - this._lastTransferAt < this._getMaxIdleKeepaliveMs();
              if (this.keepalive && withinBudget) {
                void this._sendEncryptedPayload(
                  encodeAppControl({
                    type: "PONG",
                    ...(typeof ctrl.ts === "number" ? { ts: ctrl.ts } : {}),
                  }),
                ).catch(() => undefined);
              }
              return;
            }
            if (ctrl.type === "PONG") {
              return;
            }
            for (const fn of this._controlListeners) fn(ctrl);
          })
          .catch((err) => {
            if (!handshakeDone) fail(err);
            else {
              this._fatalError = err instanceof Error ? err : new Error(String(err));
              for (const fn of this._controlListeners) {
                fn({ type: "__FATAL__", error: this._fatalError });
              }
              this._emitDisconnect(this._fatalError.message, 4403);
              this.close();
            }
          });
      });
    });
  }

  async _sendEncryptedPayload(plaintext) {
    const run = async () => {
      if (!this.aead || !this.ws || this.closed) {
        throw new Error("Phiên mã hóa chưa sẵn sàng hoặc đã đóng");
      }
      const frame = await this.aead.encrypt(plaintext);
      this.ws.send(frame);
      return frame;
    };
    const next = this._sendLock.then(run, run);
    this._sendLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async _waitForBufferedLow(maxBuffered = 2 * 1024 * 1024) {
    while (this.ws && !this.closed && this.ws.bufferedAmount > maxBuffered) {
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  /**
   * Gửi 1 file theo giao thức OPEN -> ACCEPT(credit) -> CHUNK(256KiB) -> ACK -> FIN(manifestHash) -> DONE.
   * fileInput có thể là browser File hoặc { name, size, type?, bytes: Uint8Array }.
   */
  async sendFile(fileInput, options = {}) {
    if (!this.aead || !this.readyInfo || this.closed) {
      throw new Error("Chưa hoàn tất kết nối mã hóa đầu-cuối");
    }
    const { subtle } = getCrypto();
    const maxFileBytes = this.readyInfo.maxFileBytes || REMOTE_MAX_FILE_BYTES;
    const chunkBytes = this.readyInfo.chunkBytes || REMOTE_CHUNK_BYTES;
    const name = fileInput.name || "file";
    const size = Number(fileInput.size ?? fileInput.bytes?.length ?? 0);
    const mime = fileInput.type || "";
    if (!Number.isInteger(size) || size < 0) {
      throw new Error("Kích thước file không hợp lệ");
    }
    if (size > maxFileBytes) {
      const maxMb = Math.round(maxFileBytes / (1024 * 1024));
      throw new Error(`File quá lớn (tối đa ${maxMb} MB cho bản thử nghiệm gửi từ xa).`);
    }

    this._sending = true;
    this._lastTransferAt = Date.now();
    try {
    const totalChunks = size === 0 ? 0 : Math.ceil(size / chunkBytes);
    const fileId = toHex(getCrypto().getRandomValues(new Uint8Array(8)));
    const onProgress = options.onProgress || null;
    const startMs = Date.now();

    const readChunk = async (index) => {
      const start = index * chunkBytes;
      const end = Math.min(size, start + chunkBytes);
      if (fileInput.bytes instanceof Uint8Array) {
        return fileInput.bytes.subarray(start, end);
      }
      const buf = await fileInput.slice(start, end).arrayBuffer();
      return new Uint8Array(buf);
    };

    // Chờ ACCEPT từ PC
    const accept = await new Promise((resolve, reject) => {
      const off = this._addControlListener((msg) => {
        if (msg.type === "__FATAL__") {
          off();
          reject(msg.error);
          return;
        }
        if (msg.type === "__CLOSED__") {
          off();
          reject(new Error("Kết nối đóng trong lúc chờ PC chấp nhận file"));
          return;
        }
        if (msg.type === "ACCEPT" && msg.fileId === fileId) {
          off();
          resolve(msg);
          return;
        }
        if (msg.type === "ERROR" && (!msg.fileId || msg.fileId === fileId)) {
          off();
          reject(new Error(msg.message || `PC từ chối file (${msg.code})`));
        }
      });

      void this._sendEncryptedPayload(
        encodeAppControl({
          type: "OPEN",
          fileId,
          name,
          size,
          ...(mime ? { mime } : {}),
          totalChunks,
        }),
      ).catch((err) => {
        off();
        reject(err);
      });
    });

    const maxInflight = Math.max(1, Math.min(REMOTE_MAX_INFLIGHT, Number(accept.credit) || REMOTE_MAX_INFLIGHT));
    let credit = maxInflight;
    let ackedChunks = 0;
    let ackedBytes = 0;
    let sentBytes = 0;
    const chunkSizes = new Map();
    const chunkDigests = new Array(totalChunks);

    let creditWaiter = null;
    let allAckedWaiter = null;
    let transferErr = null;

    const wakeWaiters = () => {
      if (creditWaiter && (credit > 0 || transferErr)) {
        const w = creditWaiter;
        creditWaiter = null;
        w();
      }
      if (allAckedWaiter && (ackedChunks >= totalChunks || transferErr)) {
        const w = allAckedWaiter;
        allAckedWaiter = null;
        w();
      }
    };

    const offAck = this._addControlListener((msg) => {
      if (msg.type === "__FATAL__") {
        transferErr = msg.error;
        wakeWaiters();
        return;
      }
      if (msg.type === "__CLOSED__") {
        transferErr = new Error("Kết nối relay bị ngắt giữa chừng khi đang gửi file");
        wakeWaiters();
        return;
      }
      if (msg.type === "ERROR" && (!msg.fileId || msg.fileId === fileId)) {
        transferErr = new Error(msg.message || `PC báo lỗi (${msg.code})`);
        wakeWaiters();
        return;
      }
      if (msg.type === "ACK" && msg.fileId === fileId) {
        this._lastTransferAt = Date.now();
        const grant = Math.max(1, Number(msg.credit) || 1);
        credit = Math.min(maxInflight, credit + grant);
        ackedChunks += 1;
        ackedBytes += chunkSizes.get(msg.index) || 0;
        chunkSizes.delete(msg.index);
        if (onProgress) {
          const elapsedSec = Math.max(0.001, (Date.now() - startMs) / 1000);
          onProgress({
            name,
            size,
            sentBytes,
            ackedBytes,
            ackedChunks,
            totalChunks,
            percent: size === 0 ? 100 : Math.min(100, Math.round((ackedBytes / size) * 100)),
            speedBps: ackedBytes / elapsedSec,
          });
        }
        wakeWaiters();
      }
    });

    try {
      for (let i = 0; i < totalChunks; i += 1) {
        if (options.signal?.aborted) {
          throw new Error("Đã hủy gửi file");
        }
        while (credit <= 0 && !transferErr) {
          await new Promise((r) => {
            creditWaiter = r;
          });
        }
        if (transferErr) throw transferErr;
        await this._waitForBufferedLow();
        if (transferErr) throw transferErr;

        const chunk = await readChunk(i);
        const digest = new Uint8Array(await subtle.digest("SHA-256", chunk));
        chunkDigests[i] = digest;
        chunkSizes.set(i, chunk.length);
        credit -= 1;
        sentBytes += chunk.length;

        await this._sendEncryptedPayload(encodeAppChunk(i, chunk));
      }

      while (ackedChunks < totalChunks && !transferErr) {
        await new Promise((r) => {
          allAckedWaiter = r;
        });
      }
      if (transferErr) throw transferErr;
    } finally {
      offAck();
    }

    const concatDigests = concatBytes(chunkDigests);
    const manifestHash = toHex(new Uint8Array(await subtle.digest("SHA-256", concatDigests)));

    const done = await new Promise((resolve, reject) => {
      const off = this._addControlListener((msg) => {
        if (msg.type === "__FATAL__") {
          off();
          reject(msg.error);
          return;
        }
        if (msg.type === "__CLOSED__") {
          off();
          reject(new Error("Kết nối đóng trước khi PC xác nhận hoàn tất"));
          return;
        }
        if (msg.type === "DONE" && msg.fileId === fileId) {
          off();
          resolve(msg);
          return;
        }
        if (msg.type === "ERROR" && (!msg.fileId || msg.fileId === fileId)) {
          off();
          reject(new Error(msg.message || `Kiểm tra nguyên vẹn thất bại (${msg.code})`));
        }
      });

      void this._sendEncryptedPayload(
        encodeAppControl({
          type: "FIN",
          fileId,
          totalChunks,
          totalBytes: size,
          manifestHash,
        }),
      ).catch((err) => {
        off();
        reject(err);
      });
    });

    this._lastTransferAt = Date.now();
    if (onProgress) {
      const elapsedSec = Math.max(0.001, (Date.now() - startMs) / 1000);
      onProgress({
        name,
        size,
        sentBytes: size,
        ackedBytes: size,
        ackedChunks: totalChunks,
        totalChunks,
        percent: 100,
        speedBps: size / elapsedSec,
      });
    }
    return done;
    } finally {
      this._sending = false;
      this._lastTransferAt = Date.now();
    }
  }

  close() {
    this.closed = true;
    this._stopKeepalive();
    if (this.ws) {
      try {
        this.ws.close(1000, "client_close");
      } catch {
        /* bỏ qua */
      }
      this.ws = null;
    }
  }
}

// ---- Giao diện trình duyệt trên docs/remote.html ----

function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u += 1;
  }
  return `${v.toFixed(u === 0 ? 0 : 1)} ${units[u]}`;
}

function formatCountdown(ms) {
  if (ms <= 0) return "00:00";
  const sec = Math.ceil(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function initBrowserUi() {
  if (typeof document === "undefined") return;
  const root = document.getElementById("ab-remote-root");
  if (!root) return;

  const $ = (id) => document.getElementById(id);
  const statusBadge = $("status-badge");
  const expiryBadge = $("expiry-badge");
  const statusText = $("status-text");
  const sessionMeta = $("session-meta");
  const metaPc = $("meta-pc");
  const metaRelay = $("meta-relay");
  const metaRoom = $("meta-room");
  const metaLimit = $("meta-limit");
  const errorBox = $("error-box");
  const okBox = $("ok-box");
  const sendCard = $("send-card");
  const fileInput = $("file-input");
  const progressBox = $("progress-box");
  const progressName = $("progress-name");
  const progressPct = $("progress-pct");
  const progressBar = $("progress-bar");
  const progressDetail = $("progress-detail");
  const progressSpeed = $("progress-speed");
  const sentList = $("sent-list");
  const disconnectBtn = $("disconnect-btn");

  const setBadge = (cls, text) => {
    statusBadge.className = `badge ${cls}`;
    statusBadge.textContent = text;
  };
  const showError = (msg) => {
    errorBox.textContent = msg;
    errorBox.classList.remove("hidden");
  };
  const hideError = () => {
    errorBox.classList.add("hidden");
    errorBox.textContent = "";
  };
  const showOk = (msg) => {
    okBox.textContent = msg;
    okBox.classList.remove("hidden");
  };

  // Đọc fragment rồi XÓA NGAY khỏi thanh địa chỉ để tránh lộ secret trong lịch sử trình duyệt
  const rawHash = window.location.hash || "";
  if (rawHash && typeof window.history?.replaceState === "function") {
    try {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch {
      /* bỏ qua */
    }
  }

  let qr;
  try {
    qr = parseQrFragment(rawHash);
  } catch (err) {
    setBadge("err", "❌ Liên kết QR không hợp lệ");
    statusText.textContent = "Không thể đọc thông tin phiên mã hóa từ mã QR.";
    showError(err instanceof Error ? err.message : String(err));
    return;
  }

  metaPc.textContent = qr.pcName;
  metaRelay.textContent = qr.relayHost;
  metaRoom.textContent = `${qr.room.slice(0, 8)}…${qr.room.slice(-6)}`;
  sessionMeta.classList.remove("hidden");
  expiryBadge.classList.remove("hidden");

  let expiryTimer = setInterval(() => {
    const left = qr.expires - Date.now();
    expiryBadge.textContent = left > 0 ? `⏱️ QR còn ${formatCountdown(left)}` : "⏰ QR hết hạn";
    if (left <= 0) {
      clearInterval(expiryTimer);
      expiryTimer = null;
    }
  }, 500);

  const client = new RemoteSenderClient(qr, {
    onStatus: (state, message) => {
      statusText.textContent = message;
      if (state === "connecting" || state === "joining" || state === "handshaking") {
        setBadge("info", "🔐 Đang thiết lập kênh E2EE…");
      } else if (state === "ready") {
        setBadge("ok", "🔒 Đã kết nối E2EE");
      }
    },
    onDisconnect: (reason, code) => {
      setBadge(code === 4403 ? "err" : "warn", code === 4408 ? "⏰ Hết thời gian chờ" : "⚪ Phiên đã đóng");
      statusText.textContent = reason;
      sendCard.classList.add("hidden");
    },
  });

  let sending = false;

  disconnectBtn.addEventListener("click", () => {
    client.close();
    setBadge("warn", "⚪ Đã đóng phiên");
    statusText.textContent = "Bạn đã đóng phiên gửi từ xa.";
    sendCard.classList.add("hidden");
  });

  fileInput.addEventListener("click", () => {
    client.touchActivity();
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !client.closed) {
      client.touchActivity();
    }
  });

  fileInput.addEventListener("change", async () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = "";
    if (files.length === 0 || sending) return;
    sending = true;
    hideError();
    okBox.classList.add("hidden");
    fileInput.disabled = true;

    try {
      for (const file of files) {
        progressBox.classList.remove("hidden");
        progressName.textContent = file.name;
        progressPct.textContent = "0%";
        progressBar.style.width = "0%";
        progressDetail.textContent = `0 B / ${formatBytes(file.size)}`;
        progressSpeed.textContent = "Đang mã hóa…";

        const done = await client.sendFile(file, {
          onProgress: (p) => {
            progressPct.textContent = `${p.percent}%`;
            progressBar.style.width = `${p.percent}%`;
            progressDetail.textContent = `${formatBytes(p.ackedBytes)} / ${formatBytes(p.size)} (${p.ackedChunks}/${p.totalChunks} khối)`;
            progressSpeed.textContent = `${formatBytes(p.speedBps)}/s`;
          },
        });

        sentList.classList.remove("hidden");
        const li = document.createElement("li");
        const nameEl = document.createElement("span");
        nameEl.textContent = `✅ ${file.name} (${formatBytes(done.size)})`;
        const tagEl = document.createElement("span");
        tagEl.className = "badge ok";
        tagEl.textContent = "Chờ PC duyệt";
        li.append(nameEl, tagEl);
        sentList.prepend(li);
      }
      showOk(
        "Đã gửi xong và khớp mã kiểm tra toàn vẹn! File đang ở khu cách ly trên PC — hãy bấm “Duyệt vào Hộp thư” trên máy tính.",
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
      if (client.closed) {
        setBadge("err", "❌ Phiên đã đóng");
        sendCard.classList.add("hidden");
      }
    } finally {
      sending = false;
      fileInput.disabled = false;
    }
  });

  void client
    .connectAndHandshake()
    .then((ready) => {
      if (expiryTimer) {
        clearInterval(expiryTimer);
        expiryTimer = null;
      }
      expiryBadge.textContent = "🔒 Đã xác thực E2EE";
      expiryBadge.className = "badge ok";
      metaPc.textContent = ready.serverName || qr.pcName;
      metaLimit.textContent = formatBytes(ready.maxFileBytes || REMOTE_MAX_FILE_BYTES);
      sendCard.classList.remove("hidden");
    })
    .catch((err) => {
      if (expiryTimer) {
        clearInterval(expiryTimer);
        expiryTimer = null;
      }
      setBadge("err", "❌ Không thể kết nối");
      statusText.textContent = "Không thiết lập được kênh gửi mã hóa đầu-cuối.";
      showError(err instanceof Error ? err.message : String(err));
    });
}

initBrowserUi();
