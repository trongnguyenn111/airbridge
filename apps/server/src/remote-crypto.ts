// Mã hóa đầu-cuối (E2EE) tầng ứng dụng cho AirBridge Remote Relay v1.4.0.
// Thiết kế được Opus 5.5 (Arena Router) review:
// - P-256 ECDH tạm thời + 256-bit QR secret -> HKDF-SHA256 tách khóa 2 chiều & khóa proof
// - Proof HMAC-SHA256 trên transcript chuẩn (version, room, expires, 2 khóa công khai, 2 nonce)
// - AES-256-GCM với counter 64-bit tăng nghiêm ngặt; nonce = 0x00000000 || counter;
//   AAD gắn sessionId + direction + counter -> sai counter hoặc tag lập tức đóng phiên (chống replay/sửa)
// - Dùng WebCrypto chuẩn (crypto.subtle) tương thích 100% byte-for-byte với docs/remote.js trên Safari iOS.
import crypto from "node:crypto";

const subtle = crypto.webcrypto.subtle;

export const REMOTE_PROTOCOL_VERSION = 1;
export const REMOTE_CHUNK_BYTES = 256 * 1024; // 256 KiB
export const REMOTE_MAX_INFLIGHT = 8; // tối đa 8 chunk chưa ACK
export const REMOTE_MAX_FILE_BYTES = 512 * 1024 * 1024; // 512 MiB prototype
export const REMOTE_QUARANTINE_QUOTA_BYTES = 1024 * 1024 * 1024; // 1 GiB quota khu cách ly
export const REMOTE_IDLE_TIMEOUT_MS = 60_000; // 60 giây idle
export const REMOTE_MAX_SESSION_MS = 2 * 60 * 60 * 1000; // 2 giờ tối đa
export const REMOTE_QR_TTL_MS = 10 * 60 * 1000; // 10 phút mặc định

export const FRAME_TYPE_HANDSHAKE = 0x01;
export const FRAME_TYPE_ENCRYPTED = 0x02;

export const APP_MSG_CONTROL = 0x10;
export const APP_MSG_CHUNK = 0x11;

export const DIR_PHONE_TO_PC = 0x01;
export const DIR_PC_TO_PHONE = 0x02;

export type DirectionByte = typeof DIR_PHONE_TO_PC | typeof DIR_PC_TO_PHONE;

const TRANSCRIPT_LABEL = Buffer.from("AirBridge-Remote-v1", "utf8");
const AAD_LABEL = Buffer.from("airbridge-v1-frame", "utf8");
const INFO_PC_PROOF = Buffer.from("airbridge-v1-pc-proof", "utf8");
const INFO_PHONE_PROOF = Buffer.from("airbridge-v1-phone-proof", "utf8");
const INFO_AEAD_P2C = Buffer.from("airbridge-v1-aead-p2c", "utf8");
const INFO_AEAD_C2P = Buffer.from("airbridge-v1-aead-c2p", "utf8");
const INFO_SESSION_ID = Buffer.from("airbridge-v1-session-id", "utf8");

export const ROOM_ID_HEX_RE = /^[0-9a-f]{32}$/;

export function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromBase64Url(str: string): Uint8Array {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error("Chuỗi base64url không hợp lệ");
  }
  return new Uint8Array(Buffer.from(str, "base64url"));
}

export function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

export function fromHex(hex: string): Uint8Array {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error("Chuỗi hex không hợp lệ");
  }
  return new Uint8Array(Buffer.from(hex, "hex"));
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface EphemeralP256KeyPair {
  publicKey: crypto.webcrypto.CryptoKey;
  privateKey: crypto.webcrypto.CryptoKey;
  /** Khóa công khai P-256 dạng raw uncompressed SEC1 (65 byte: 0x04 || X || Y). */
  publicRaw: Uint8Array;
}

export async function generateP256KeyPair(): Promise<EphemeralP256KeyPair> {
  const kp = await subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const raw = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
  if (raw.length !== 65 || raw[0] !== 0x04) {
    throw new Error("Khóa công khai P-256 không đúng định dạng uncompressed 65 byte");
  }
  return { publicKey: kp.publicKey, privateKey: kp.privateKey, publicRaw: raw };
}

export async function importP256PublicKey(raw: Uint8Array): Promise<crypto.webcrypto.CryptoKey> {
  if (raw.length !== 65 || raw[0] !== 0x04) {
    throw new Error("Khóa công khai P-256 đối tác không hợp lệ (phải 65 byte uncompressed)");
  }
  return await subtle.importKey(
    "raw",
    raw,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
}

function u32be(n: number): Buffer {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
}

function u64be(n: bigint): Buffer {
  const b = Buffer.allocUnsafe(8);
  b.writeBigUInt64BE(n, 0);
  return b;
}

export interface TranscriptInput {
  version: number;
  roomHex: string;
  expiresMs: number;
  pcPubRaw: Uint8Array;
  phonePubRaw: Uint8Array;
  pcNonce: Uint8Array;
  phoneNonce: Uint8Array;
}

/**
 * Mã hóa nhị phân chuẩn (length-prefixed) của transcript bắt tay.
 * Khóa chặt version, room, expires, 2 khóa công khai và 2 nonce — không thể cắt ghép.
 */
export function buildCanonicalTranscript(input: TranscriptInput): Uint8Array {
  if (input.version !== REMOTE_PROTOCOL_VERSION) {
    throw new Error("Phiên bản giao thức không được hỗ trợ");
  }
  if (!ROOM_ID_HEX_RE.test(input.roomHex)) {
    throw new Error("Mã phòng phải là 128-bit hex (32 ký tự)");
  }
  if (!Number.isSafeInteger(input.expiresMs) || input.expiresMs <= 0) {
    throw new Error("Thời gian hết hạn QR không hợp lệ");
  }
  if (input.pcPubRaw.length !== 65 || input.pcPubRaw[0] !== 0x04) {
    throw new Error("pcPubRaw không hợp lệ");
  }
  if (input.phonePubRaw.length !== 65 || input.phonePubRaw[0] !== 0x04) {
    throw new Error("phonePubRaw không hợp lệ");
  }
  if (input.pcNonce.length !== 32 || input.phoneNonce.length !== 32) {
    throw new Error("Nonce bắt tay phải dài đúng 32 byte");
  }

  const roomBytes = fromHex(input.roomHex);
  const parts = [
    u32be(TRANSCRIPT_LABEL.length),
    TRANSCRIPT_LABEL,
    u32be(input.version),
    u32be(roomBytes.length),
    Buffer.from(roomBytes),
    u64be(BigInt(input.expiresMs)),
    u32be(input.pcPubRaw.length),
    Buffer.from(input.pcPubRaw),
    u32be(input.phonePubRaw.length),
    Buffer.from(input.phonePubRaw),
    u32be(input.pcNonce.length),
    Buffer.from(input.pcNonce),
    u32be(input.phoneNonce.length),
    Buffer.from(input.phoneNonce),
  ];
  return new Uint8Array(Buffer.concat(parts));
}

export interface DerivedSessionKeys {
  transcriptHash: Uint8Array;
  pcProofKey: crypto.webcrypto.CryptoKey;
  phoneProofKey: crypto.webcrypto.CryptoKey;
  aeadPhoneToPcKey: crypto.webcrypto.CryptoKey;
  aeadPcToPhoneKey: crypto.webcrypto.CryptoKey;
  /** Raw key bytes chỉ dùng cho kiểm thử tách khóa trong unit test (không log). */
  rawKeys: {
    pcProof: Uint8Array;
    phoneProof: Uint8Array;
    phoneToPc: Uint8Array;
    pcToPhone: Uint8Array;
  };
  sessionId: Uint8Array;
}

/**
 * Dẫn xuất toàn bộ khóa phiên bằng ECDH(P-256) + QR secret (256-bit) -> HKDF-SHA256.
 * Tách biệt rõ ràng khóa proof 2 hướng, khóa AEAD 2 hướng và sessionId gắn vào AAD.
 */
export async function deriveSessionKeys(params: {
  privateKey: crypto.webcrypto.CryptoKey;
  peerPubRaw: Uint8Array;
  qrSecret: Uint8Array;
  transcriptBytes: Uint8Array;
}): Promise<DerivedSessionKeys> {
  if (params.qrSecret.length !== 32) {
    throw new Error("QR secret phải dài đúng 32 byte (256-bit)");
  }
  const peerKey = await importP256PublicKey(params.peerPubRaw);
  const ecdhBits = new Uint8Array(
    await subtle.deriveBits({ name: "ECDH", public: peerKey }, params.privateKey, 256),
  );
  const transcriptHash = new Uint8Array(await subtle.digest("SHA-256", params.transcriptBytes));

  // IKM = ecdhSecret (32B) || qrSecret (32B): bảo đảm vừa forward secrecy vừa xác thực out-of-band chống MITM relay.
  const ikm = new Uint8Array(64);
  ikm.set(ecdhBits, 0);
  ikm.set(params.qrSecret, 32);

  const hkdfBase = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const expand = async (info: Uint8Array, bits: number): Promise<Uint8Array> =>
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

  return {
    transcriptHash,
    pcProofKey,
    phoneProofKey,
    aeadPhoneToPcKey,
    aeadPcToPhoneKey,
    rawKeys: {
      pcProof: pcProofRaw,
      phoneProof: phoneProofRaw,
      phoneToPc: p2cRaw,
      pcToPhone: c2pRaw,
    },
    sessionId,
  };
}

export async function computeHandshakeProof(
  hmacKey: crypto.webcrypto.CryptoKey,
  transcriptBytes: Uint8Array,
): Promise<Uint8Array> {
  return new Uint8Array(await subtle.sign("HMAC", hmacKey, transcriptBytes));
}

export async function verifyHandshakeProof(
  hmacKey: crypto.webcrypto.CryptoKey,
  transcriptBytes: Uint8Array,
  providedProof: Uint8Array,
): Promise<boolean> {
  if (providedProof.length !== 32) return false;
  const expected = await computeHandshakeProof(hmacKey, transcriptBytes);
  return constantTimeEqual(expected, providedProof);
}

/** Nonce GCM 96-bit: 0x00000000 || counter (64-bit big-endian). */
export function buildGcmNonce(counter: bigint): Uint8Array {
  if (counter < 0n || counter > 0xffffffffffffffffn) {
    throw new Error("Counter vượt giới hạn 64-bit");
  }
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer, nonce.byteOffset, nonce.byteLength);
  view.setUint32(0, 0, false);
  view.setBigUint64(4, counter, false);
  return nonce;
}

/** AAD gắn chặt nhãn giao thức + sessionId (16B) + hướng truyền (1B) + counter (8B). */
export function buildFrameAad(
  sessionId: Uint8Array,
  direction: DirectionByte,
  counter: bigint,
): Uint8Array {
  if (sessionId.length !== 16) throw new Error("sessionId phải 16 byte");
  const aad = new Uint8Array(AAD_LABEL.length + 16 + 1 + 8);
  aad.set(AAD_LABEL, 0);
  aad.set(sessionId, AAD_LABEL.length);
  aad[AAD_LABEL.length + 16] = direction;
  const view = new DataView(aad.buffer, aad.byteOffset + AAD_LABEL.length + 17, 8);
  view.setBigUint64(0, counter, false);
  return aad;
}

export class AeadFrameError extends Error {
  constructor(
    readonly code: "COUNTER_MISMATCH" | "AUTH_FAILED" | "MALFORMED_FRAME" | "CHANNEL_CLOSED",
    message: string,
  ) {
    super(message);
    this.name = "AeadFrameError";
  }
}

/**
 * Kênh AEAD hai chiều AES-256-GCM với bộ đếm 64-bit tăng nghiêm ngặt mỗi khung.
 * Sai counter (replay/đảo thứ tự/bỏ khung) hoặc sai tag GCM lập tức khóa kênh vĩnh viễn.
 */
export class AeadChannel {
  private sendCounter = 0n;
  private recvCounter = 0n;
  private broken = false;

  private readonly sendKey: crypto.webcrypto.CryptoKey;
  private readonly recvKey: crypto.webcrypto.CryptoKey;
  private readonly sendDir: DirectionByte;
  private readonly recvDir: DirectionByte;
  readonly sessionId: Uint8Array;

  constructor(role: "pc" | "phone", keys: DerivedSessionKeys) {
    this.sessionId = keys.sessionId;
    if (role === "phone") {
      this.sendKey = keys.aeadPhoneToPcKey;
      this.recvKey = keys.aeadPcToPhoneKey;
      this.sendDir = DIR_PHONE_TO_PC;
      this.recvDir = DIR_PC_TO_PHONE;
    } else {
      this.sendKey = keys.aeadPcToPhoneKey;
      this.recvKey = keys.aeadPhoneToPcKey;
      this.sendDir = DIR_PC_TO_PHONE;
      this.recvDir = DIR_PHONE_TO_PC;
    }
  }

  get isBroken(): boolean {
    return this.broken;
  }

  get nextSendCounter(): bigint {
    return this.sendCounter;
  }

  get expectedRecvCounter(): bigint {
    return this.recvCounter;
  }

  async encryptFrame(plaintext: Uint8Array): Promise<Uint8Array> {
    if (this.broken) {
      throw new AeadFrameError("CHANNEL_CLOSED", "Kênh mã hóa đã bị đóng vì lỗi bảo mật");
    }
    const counter = this.sendCounter;
    this.sendCounter += 1n;
    const nonce = buildGcmNonce(counter);
    const aad = buildFrameAad(this.sessionId, this.sendDir, counter);
    const cipherBuf = new Uint8Array(
      await subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
        this.sendKey,
        plaintext,
      ),
    );
    const frame = new Uint8Array(1 + 8 + cipherBuf.length);
    frame[0] = FRAME_TYPE_ENCRYPTED;
    const view = new DataView(frame.buffer, frame.byteOffset + 1, 8);
    view.setBigUint64(0, counter, false);
    frame.set(cipherBuf, 9);
    return frame;
  }

  async decryptFrame(frame: Uint8Array): Promise<{ counter: bigint; plaintext: Uint8Array }> {
    if (this.broken) {
      throw new AeadFrameError("CHANNEL_CLOSED", "Kênh mã hóa đã bị đóng vì lỗi bảo mật");
    }
    // 1 byte frameType + 8 byte counter + tối thiểu 16 byte GCM tag
    if (frame.length < 25 || frame[0] !== FRAME_TYPE_ENCRYPTED) {
      this.broken = true;
      throw new AeadFrameError("MALFORMED_FRAME", "Khung mã hóa sai định dạng");
    }
    const view = new DataView(frame.buffer, frame.byteOffset + 1, 8);
    const counter = view.getBigUint64(0, false);
    if (counter !== this.recvCounter) {
      this.broken = true;
      throw new AeadFrameError(
        "COUNTER_MISMATCH",
        `Sai bộ đếm khung (nhận ${counter}, chờ ${this.recvCounter}) — nghi ngờ phát lại hoặc mất khung`,
      );
    }
    const nonce = buildGcmNonce(counter);
    const aad = buildFrameAad(this.sessionId, this.recvDir, counter);
    const ciphertextWithTag = frame.subarray(9);
    let decrypted: ArrayBuffer;
    try {
      decrypted = await subtle.decrypt(
        { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
        this.recvKey,
        ciphertextWithTag,
      );
    } catch {
      this.broken = true;
      throw new AeadFrameError(
        "AUTH_FAILED",
        "Xác thực GCM thất bại — dữ liệu đã bị sửa hoặc sai khóa phiên",
      );
    }
    this.recvCounter += 1n;
    return { counter, plaintext: new Uint8Array(decrypted) };
  }
}

// ---- Wire codecs ----

export type HandshakeMessage =
  | { type: "HELLO"; v: number; phonePub: string; phoneNonce: string }
  | { type: "PC_HELLO"; v: number; pcNonce: string; pcProof: string }
  | { type: "PHONE_FIN"; v: number; phoneProof: string };

export function encodeHandshakeFrame(msg: HandshakeMessage): Uint8Array {
  const jsonBytes = Buffer.from(JSON.stringify(msg), "utf8");
  const out = new Uint8Array(1 + jsonBytes.length);
  out[0] = FRAME_TYPE_HANDSHAKE;
  out.set(jsonBytes, 1);
  return out;
}

export function decodeHandshakeFrame(frame: Uint8Array): HandshakeMessage {
  if (frame.length < 3 || frame[0] !== FRAME_TYPE_HANDSHAKE) {
    throw new Error("Khung bắt tay không hợp lệ");
  }
  const parsed = JSON.parse(Buffer.from(frame.subarray(1)).toString("utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || typeof (parsed as { type?: unknown }).type !== "string") {
    throw new Error("Nội dung khung bắt tay không hợp lệ");
  }
  return parsed as HandshakeMessage;
}

export type AppControlMessage =
  | {
      type: "READY";
      serverName: string;
      maxFileBytes: number;
      chunkBytes: number;
      maxInflight: number;
      idleTimeoutMs?: number;
    }
  | {
      type: "PING";
      ts?: number;
    }
  | {
      type: "PONG";
      ts?: number;
    }
  | {
      type: "OPEN";
      fileId: string;
      name: string;
      size: number;
      mime?: string;
      totalChunks: number;
    }
  | {
      type: "ACCEPT";
      fileId: string;
      credit: number;
      chunkBytes: number;
    }
  | {
      type: "ACK";
      fileId: string;
      index: number;
      credit: number;
    }
  | {
      type: "FIN";
      fileId: string;
      totalChunks: number;
      totalBytes: number;
      manifestHash: string;
      fileSha256?: string;
    }
  | {
      type: "DONE";
      fileId: string;
      status: "pending";
      pendingId: string;
      fileSha256: string;
      manifestHash: string;
      size: number;
    }
  | {
      type: "ERROR";
      code: string;
      message: string;
      fileId?: string;
    };

export type DecodedAppPayload =
  | { kind: "control"; message: AppControlMessage }
  | { kind: "chunk"; index: number; bytes: Uint8Array };

export function encodeAppControl(msg: AppControlMessage): Uint8Array {
  const jsonBytes = Buffer.from(JSON.stringify(msg), "utf8");
  const out = new Uint8Array(1 + jsonBytes.length);
  out[0] = APP_MSG_CONTROL;
  out.set(jsonBytes, 1);
  return out;
}

export function encodeAppChunk(index: number, bytes: Uint8Array): Uint8Array {
  if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) {
    throw new Error("Chỉ số chunk không hợp lệ");
  }
  const out = new Uint8Array(1 + 4 + bytes.length);
  out[0] = APP_MSG_CHUNK;
  const view = new DataView(out.buffer, out.byteOffset + 1, 4);
  view.setUint32(0, index, false);
  out.set(bytes, 5);
  return out;
}

export function decodeAppPayload(plaintext: Uint8Array): DecodedAppPayload {
  if (plaintext.length < 1) {
    throw new Error("Gói ứng dụng rỗng");
  }
  const tag = plaintext[0];
  if (tag === APP_MSG_CONTROL) {
    const parsed = JSON.parse(Buffer.from(plaintext.subarray(1)).toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || typeof (parsed as { type?: unknown }).type !== "string") {
      throw new Error("Gói điều khiển ứng dụng không hợp lệ");
    }
    return { kind: "control", message: parsed as AppControlMessage };
  }
  if (tag === APP_MSG_CHUNK) {
    if (plaintext.length < 5) {
      throw new Error("Gói chunk quá ngắn");
    }
    const view = new DataView(plaintext.buffer, plaintext.byteOffset + 1, 4);
    const index = view.getUint32(0, false);
    return { kind: "chunk", index, bytes: plaintext.subarray(5) };
  }
  throw new Error(`Loại gói ứng dụng không xác định: ${String(tag)}`);
}

/**
 * Tính manifestHash = SHA-256( SHA-256(chunk_0) || SHA-256(chunk_1) || ... ).
 * Dùng trực tiếp với danh sách digest 32-byte hoặc dữ liệu chunk.
 */
export function computeManifestHashFromDigests(chunkDigests: readonly Uint8Array[]): string {
  const hasher = crypto.createHash("sha256");
  for (const d of chunkDigests) {
    if (d.length !== 32) throw new Error("Digest chunk phải dài 32 byte");
    hasher.update(d);
  }
  return hasher.digest("hex");
}

export function sha256Chunk(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(crypto.createHash("sha256").update(bytes).digest());
}

// ---- QR / Link Fragment ----

export interface RemoteQrPayload {
  version: number;
  relayUrl: string;
  room: string;
  expires: number;
  pcPubRaw: Uint8Array;
  secret: Uint8Array;
  pcName?: string;
}

export function buildRemoteQrUrl(senderOriginUrl: string, payload: RemoteQrPayload): string {
  const base = new URL(senderOriginUrl);
  base.hash = "";
  const params = new URLSearchParams();
  params.set("v", String(payload.version));
  params.set("r", payload.relayUrl);
  params.set("m", payload.room);
  params.set("e", String(payload.expires));
  params.set("pk", toBase64Url(payload.pcPubRaw));
  params.set("s", toBase64Url(payload.secret));
  if (payload.pcName) {
    params.set("n", payload.pcName.slice(0, 40));
  }
  return `${base.toString()}#${params.toString()}`;
}

export function parseRemoteQrFragment(hashOrUrl: string): RemoteQrPayload {
  const hashIdx = hashOrUrl.indexOf("#");
  const rawHash = hashIdx >= 0 ? hashOrUrl.slice(hashIdx + 1) : hashOrUrl;
  const params = new URLSearchParams(rawHash);

  const v = Number(params.get("v"));
  if (v !== REMOTE_PROTOCOL_VERSION) {
    throw new Error("Phiên bản mã QR gửi từ xa không được hỗ trợ");
  }
  const relayUrl = (params.get("r") ?? "").trim();
  let parsedRelay: URL;
  try {
    parsedRelay = new URL(relayUrl);
  } catch {
    throw new Error("Địa chỉ relay trong mã QR không hợp lệ");
  }
  const hostLower = parsedRelay.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLoopback = hostLower === "localhost" || hostLower === "127.0.0.1" || hostLower === "::1";
  if (parsedRelay.protocol !== "wss:" && !(parsedRelay.protocol === "ws:" && isLoopback)) {
    throw new Error("Địa chỉ relay phải dùng wss://");
  }
  const room = (params.get("m") ?? "").trim();
  if (!ROOM_ID_HEX_RE.test(room)) {
    throw new Error("Mã phòng trong QR không hợp lệ");
  }
  const expires = Number(params.get("e"));
  if (!Number.isSafeInteger(expires) || expires <= 0) {
    throw new Error("Thời gian hết hạn trong QR không hợp lệ");
  }
  const pkStr = params.get("pk") ?? "";
  const pcPubRaw = fromBase64Url(pkStr);
  if (pcPubRaw.length !== 65 || pcPubRaw[0] !== 0x04) {
    throw new Error("Khóa công khai P-256 của PC trong QR không hợp lệ");
  }
  const sStr = params.get("s") ?? "";
  const secret = fromBase64Url(sStr);
  if (secret.length !== 32) {
    throw new Error("Khóa bí mật 256-bit trong QR không hợp lệ");
  }
  const pcName = params.get("n")?.trim() || undefined;
  return {
    version: v,
    relayUrl: parsedRelay.toString(),
    room,
    expires,
    pcPubRaw,
    secret,
    ...(pcName ? { pcName } : {}),
  };
}
