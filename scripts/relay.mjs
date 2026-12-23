#!/usr/bin/env node
// AirBridge Self-Hosted Zero-Knowledge WebSocket Relay (v1.4.0 — 0 external dependencies)
// Thiết kế được Opus 5.5 (Arena Router) review; triển khai thuần Node.js (node:http/https/crypto).
//
// NGUYÊN TẮC BẢO MẬT CỐT LÕI:
// 1. KHÔNG BAO GIỜ cấp HTML hoặc JavaScript cho iPhone/client (chỉ chấp nhận WebSocket & GET /health JSON).
//    Trang gửi phải đặt ở origin HTTPS tin cậy độc lập relay (GitHub Pages docs/remote.html).
// 2. KHÔNG đăng ký phòng công khai: PC bắt buộc gửi credential (RELAY_REGISTER_TOKEN) khi REGISTER.
// 3. Zero-knowledge: relay chỉ biết room ID (128-bit) và chuyển tiếp nguyên xi khung nhị phân đã mã hóa
//    đầu-cuối (P-256 ECDH + HKDF-SHA256 + AES-256-GCM). Không lưu file ra đĩa, không log nội dung/bí mật.
// 4. Giới hạn chặt chống lạm dụng: rate-limit JOIN theo IP và phòng, giới hạn kích thước khung/hàng đợi/tổng byte,
//    idle timeout 60 giây, giới hạn phiên tối đa 2 giờ.

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { pathToFileURL } from "node:url";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const ROOM_ID_RE = /^[0-9a-f]{32}$/;
const WS_KEY_RE = /^[A-Za-z0-9+/]{22}==$/;

export const DEFAULT_RELAY_OPTIONS = Object.freeze({
  host: "127.0.0.1",
  port: 8787,
  maxRooms: 64,
  maxConnections: 256, // Khớp max_sockets=256 của Rust relay (crates/airbridge-relay)
  maxConnectionsPerIp: 32, // Chặn 1 IP flood kết nối hello chiếm hết trần toàn cục
  maxFrameBytes: 512 * 1024, // 512 KiB (đủ chứa 256 KiB chunk + AEAD header/tag)
  maxControlBytes: 8 * 1024, // 8 KiB cho JSON điều khiển
  maxSessionBytes: 560 * 1024 * 1024, // 560 MiB/phiên (phủ file tối đa 512 MiB + overhead AEAD)
  maxQueueBytes: 4 * 1024 * 1024, // 4 MiB backpressure mỗi kết nối
  maxQueueFrames: 16,
  idleTimeoutMs: 60_000, // 60 giây không hoạt động
  maxSessionMs: 2 * 60 * 60 * 1000, // 2 giờ tối đa
  minQrTtlMs: 5_000,
  maxQrTtlMs: 15 * 60 * 1000, // 15 phút chờ quét QR (mặc định PC 10 phút)
  joinIpFailMax: 10,
  joinRoomMax: 10,
  registerIpFailMax: 10,
  rateWindowMs: 60_000,
});

function sha256Buf(str) {
  return crypto.createHash("sha256").update(str).digest();
}

function timingSafeTokenEqual(expectedHash, provided) {
  if (typeof provided !== "string" || provided.length === 0 || provided.length > 512) return false;
  const candidate = sha256Buf(provided);
  return (
    candidate.length === expectedHash.length && crypto.timingSafeEqual(candidate, expectedHash)
  );
}

function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) {
      return xff.split(",")[0].trim().replace(/^::ffff:/, "");
    }
  }
  return (req.socket.remoteAddress ?? "unknown").replace(/^::ffff:/, "");
}

class SlidingWindowLimiter {
  constructor(maxHits, windowMs) {
    this.maxHits = maxHits;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  _prune(list, cutoff) {
    while (list.length > 0 && list[0] <= cutoff) {
      list.shift();
    }
  }

  isLimited(key, now = Date.now()) {
    const list = this.buckets.get(key);
    if (!list) return false;
    this._prune(list, now - this.windowMs);
    if (list.length === 0) {
      this.buckets.delete(key);
      return false;
    }
    return list.length >= this.maxHits;
  }

  hit(key, now = Date.now()) {
    let list = this.buckets.get(key);
    if (!list) {
      list = [];
      this.buckets.set(key, list);
    }
    this._prune(list, now - this.windowMs);
    if (list.length >= this.maxHits) {
      return false;
    }
    list.push(now);
    return true;
  }

  sweep(now = Date.now()) {
    const cutoff = now - this.windowMs;
    for (const [key, list] of this.buckets) {
      this._prune(list, cutoff);
      if (list.length === 0) this.buckets.delete(key);
    }
  }
}

/** Mã hóa khung RFC 6455 (server -> client: KHÔNG mask theo chuẩn §5.1). */
function buildServerWsFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return len === 0 ? header : Buffer.concat([header, payload]);
}

/** Kết nối WebSocket phía server thuần Node (RFC 6455). */
class RelayWsConnection {
  constructor(socket, head, opts) {
    this.socket = socket;
    this.ip = opts.ip;
    this.maxFrameBytes = opts.maxFrameBytes;
    this.maxControlBytes = opts.maxControlBytes;
    this.maxQueueBytes = opts.maxQueueBytes;
    this.maxQueueFrames = opts.maxQueueFrames;
    this.onText = opts.onText;
    this.onBinary = opts.onBinary;
    this.onClose = opts.onClose;

    this.closed = false;
    this.closeSent = false;
    this.rxChunks = [];
    this.rxBytes = 0;
    this.rxNeed = 2;
    this.fragOpcode = null;
    this.fragChunks = [];
    this.fragTotal = 0;
    this.queuedFrames = 0;
    this.drainWaiters = new Set();

    socket.setNoDelay(true);
    socket.on("data", (chunk) => this._onData(chunk));
    socket.on("drain", () => {
      this.queuedFrames = 0;
      for (const fn of this.drainWaiters) fn();
      this.drainWaiters.clear();
    });
    socket.on("error", () => this._finalize(1006, "socket_error"));
    socket.on("close", () => this._finalize(1006, "socket_closed"));

    if (head && head.length > 0) {
      this._onData(head);
    }
  }

  get writableLength() {
    return this.socket.writableLength;
  }

  sendFrame(opcode, payload) {
    if (this.closed || this.socket.destroyed || !this.socket.writable) return { ok: false, backpressure: false };
    const frame = buildServerWsFrame(opcode, payload);
    if (
      this.socket.writableLength + frame.length > this.maxQueueBytes ||
      this.queuedFrames >= this.maxQueueFrames
    ) {
      return { ok: false, overflow: true, backpressure: true };
    }
    const drained = this.socket.write(frame);
    if (!drained) {
      this.queuedFrames += 1;
    } else {
      this.queuedFrames = 0;
    }
    return { ok: true, backpressure: !drained };
  }

  sendJson(obj) {
    const text = JSON.stringify(obj);
    return this.sendFrame(0x1, Buffer.from(text, "utf8"));
  }

  sendBinary(buf) {
    return this.sendFrame(0x2, buf);
  }

  pauseInput() {
    if (!this.closed && !this.socket.destroyed) this.socket.pause();
  }

  resumeInput() {
    if (!this.closed && !this.socket.destroyed) this.socket.resume();
  }

  whenDrained(fn) {
    this.drainWaiters.add(fn);
  }

  close(code = 1000, reason = "") {
    if (this.closed) return;
    let graceful = false;
    if (!this.closeSent && !this.socket.destroyed && this.socket.writable) {
      this.closeSent = true;
      graceful = true;
      const reasonBuf = Buffer.from(String(reason).slice(0, 100), "utf8");
      const body = Buffer.allocUnsafe(2 + reasonBuf.length);
      body.writeUInt16BE(code, 0);
      reasonBuf.copy(body, 2);
      try {
        this.socket.write(buildServerWsFrame(0x8, body));
      } catch {
        graceful = false;
      }
      if (graceful) {
        this.socket.end();
      }
    }
    this._finalize(code, reason, graceful);
  }

  _finalize(code, reason, graceful = false) {
    if (this.closed) return;
    this.closed = true;
    this.drainWaiters.clear();
    this.rxChunks = [];
    this.rxBytes = 0;
    this.rxNeed = 2;
    this.fragChunks = [];
    if (!this.socket.destroyed) {
      if (graceful) {
        setTimeout(() => {
          if (!this.socket.destroyed) this.socket.destroy();
        }, 250).unref();
      } else {
        this.socket.destroy();
      }
    }
    this.onClose?.(code, reason);
  }

  _onData(chunk) {
    if (this.closed || chunk.length === 0) return;
    this.rxChunks.push(chunk);
    this.rxBytes += chunk.length;
    if (this.rxBytes < this.rxNeed) return;

    const buf =
      this.rxChunks.length === 1 ? this.rxChunks[0] : Buffer.concat(this.rxChunks, this.rxBytes);
    let pos = 0;
    let needNext = 2;

    while (!this.closed) {
      const avail = buf.length - pos;
      if (avail < 2) {
        needNext = 2;
        break;
      }
      const b0 = buf[pos];
      const b1 = buf[pos + 1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0) {
        this.close(1002, "Reserved bits not supported");
        return;
      }
      // RFC 6455 §5.1: mọi frame từ client gửi lên server BẮT BUỘC phải có mask bit = 1.
      if (!masked) {
        this.close(1002, "Client frames must be masked");
        return;
      }

      if (payloadLen === 126) {
        if (avail < 4) {
          needNext = 4;
          break;
        }
        payloadLen = buf.readUInt16BE(pos + 2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (avail < 10) {
          needNext = 10;
          break;
        }
        const bigLen = buf.readBigUInt64BE(pos + 2);
        if (bigLen > BigInt(this.maxFrameBytes)) {
          this.close(1009, "Frame exceeds maximum allowed size");
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const isControl = (opcode & 0x08) !== 0;
      if (isControl) {
        if (!fin || payloadLen > 125) {
          this.close(1002, "Invalid control frame");
          return;
        }
      } else {
        const cap =
          opcode === 0x1 || (opcode === 0x0 && this.fragOpcode === 0x1)
            ? this.maxControlBytes
            : this.maxFrameBytes;
        if (payloadLen > cap || this.fragTotal + payloadLen > cap) {
          this.close(1009, "Message exceeds maximum allowed size");
          return;
        }
      }

      const frameTotalLen = offset + 4 + payloadLen;
      if (avail < frameTotalLen) {
        needNext = frameTotalLen;
        break;
      }

      const m0 = buf[pos + offset];
      const m1 = buf[pos + offset + 1];
      const m2 = buf[pos + offset + 2];
      const m3 = buf[pos + offset + 3];
      const rawPayload = Buffer.allocUnsafe(payloadLen);
      const srcOffset = pos + offset + 4;
      let i = 0;
      const limit4 = payloadLen & ~3;
      for (; i < limit4; i += 4) {
        rawPayload[i] = buf[srcOffset + i] ^ m0;
        rawPayload[i + 1] = buf[srcOffset + i + 1] ^ m1;
        rawPayload[i + 2] = buf[srcOffset + i + 2] ^ m2;
        rawPayload[i + 3] = buf[srcOffset + i + 3] ^ m3;
      }
      for (; i < payloadLen; i += 1) {
        const m = (i & 3) === 0 ? m0 : (i & 3) === 1 ? m1 : (i & 3) === 2 ? m2 : m3;
        rawPayload[i] = buf[srcOffset + i] ^ m;
      }
      pos += frameTotalLen;

      if (isControl) {
        if (opcode === 0x8) {
          let code = 1000;
          if (rawPayload.length >= 2) code = rawPayload.readUInt16BE(0);
          this.close(code, "peer_close");
          return;
        }
        if (opcode === 0x9) {
          // Ping -> Pong
          this.sendFrame(0xa, rawPayload);
          continue;
        }
        if (opcode === 0xa) {
          // Pong
          continue;
        }
        this.close(1002, "Unknown control opcode");
        return;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (this.fragOpcode !== null) {
          this.close(1002, "Unexpected new data frame during fragmentation");
          return;
        }
        if (fin) {
          this._dispatchMessage(opcode, rawPayload);
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [rawPayload];
          this.fragTotal = rawPayload.length;
        }
      } else if (opcode === 0x0) {
        if (this.fragOpcode === null) {
          this.close(1002, "Unexpected continuation frame");
          return;
        }
        this.fragChunks.push(rawPayload);
        this.fragTotal += rawPayload.length;
        if (fin) {
          const full = Buffer.concat(this.fragChunks, this.fragTotal);
          const msgOpcode = this.fragOpcode;
          this.fragOpcode = null;
          this.fragChunks = [];
          this.fragTotal = 0;
          this._dispatchMessage(msgOpcode, full);
        }
      } else {
        this.close(1002, "Unsupported opcode");
        return;
      }
    }

    if (this.closed) return;
    if (pos >= buf.length) {
      this.rxChunks = [];
      this.rxBytes = 0;
      this.rxNeed = 2;
    } else {
      const rem = pos === 0 ? buf : buf.subarray(pos);
      this.rxChunks = [rem];
      this.rxBytes = rem.length;
      this.rxNeed = needNext;
    }
  }

  _dispatchMessage(opcode, payload) {
    if (opcode === 0x1) {
      this.onText?.(payload.toString("utf8"));
    } else if (opcode === 0x2) {
      this.onBinary?.(payload);
    }
  }
}

/**
 * Tạo instance máy chủ relay WebSocket độc lập, 0 dependency.
 * Có thể chạy CLI trực tiếp hoặc import trong Vitest để kiểm thử tích hợp cục bộ.
 */
export function createRelayServer(userOptions = {}) {
  const opts = { ...DEFAULT_RELAY_OPTIONS, ...userOptions };
  if (typeof opts.registerToken !== "string" || opts.registerToken.length < 16) {
    throw new Error(
      "AirBridge relay yêu cầu registerToken tối thiểu 16 ký tự (không cho phép đăng ký phòng công khai)",
    );
  }
  if (
    !Number.isInteger(opts.maxConnections) ||
    opts.maxConnections < 1 ||
    !Number.isInteger(opts.maxConnectionsPerIp) ||
    opts.maxConnectionsPerIp < 1
  ) {
    throw new Error("maxConnections và maxConnectionsPerIp phải là số nguyên >= 1");
  }
  const registerTokenHash = sha256Buf(opts.registerToken);
  const trustProxy = opts.trustProxy === true;
  const logFn = typeof opts.logger === "function" ? opts.logger : null;
  const onRelayFrame = typeof opts.onRelayFrame === "function" ? opts.onRelayFrame : null;

  const rooms = new Map();
  const sockets = new Set();
  const connectionsByIp = new Map();
  let activeConnections = 0;
  const joinIpLimiter = new SlidingWindowLimiter(opts.joinIpFailMax, opts.rateWindowMs);
  const joinRoomLimiter = new SlidingWindowLimiter(opts.joinRoomMax, opts.rateWindowMs);
  const registerIpLimiter = new SlidingWindowLimiter(opts.registerIpFailMax, opts.rateWindowMs);

  let totalBytesRelayed = 0;
  let totalFramesRelayed = 0;

  function emitLog(event, meta = {}) {
    if (!logFn) return;
    // Tuyệt đối chỉ ghi metadata vô hại, không bao giờ ghi payload/token/bí mật.
    logFn({
      at: new Date().toISOString(),
      event,
      ...meta,
    });
  }

  function destroyRoom(roomId, closeCode = 1000, reason = "room_closed") {
    const room = rooms.get(roomId);
    if (!room) return;
    rooms.delete(roomId);
    if (room.expiryTimer) clearTimeout(room.expiryTimer);
    if (room.idleTimer) clearTimeout(room.idleTimer);
    if (room.maxLifeTimer) clearTimeout(room.maxLifeTimer);
    emitLog("room.closed", {
      roomPrefix: roomId.slice(0, 8),
      reason,
      code: closeCode,
      bytesRelayed: room.bytesRelayed,
      framesRelayed: room.framesRelayed,
    });
    if (room.pc && !room.pc.closed) {
      room.pc.close(closeCode, reason);
    }
    if (room.phone && !room.phone.closed) {
      room.phone.close(closeCode, reason);
    }
  }

  function resetIdleTimer(room) {
    if (room.idleTimer) clearTimeout(room.idleTimer);
    if (!room.phone || room.phone.closed) return;
    room.idleTimer = setTimeout(() => {
      emitLog("room.idle_timeout", { roomPrefix: room.id.slice(0, 8) });
      destroyRoom(room.id, 4408, "idle_timeout");
    }, opts.idleTimeoutMs);
    room.idleTimer.unref();
  }

  function handleHttpRequest(req, res) {
    const urlPath = (req.url ?? "/").split("?")[0];
    // LỖI CHÍ TỬ phải tránh: relay tuyệt đối không được phục vụ HTML hay JavaScript.
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'");
    res.setHeader("Cache-Control", "no-store");
    if (activeConnections >= opts.maxConnections) {
      emitLog("socket.limit_reached", { connections: activeConnections, maxConnections: opts.maxConnections });
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      res.end("Relay socket limit reached.");
      return;
    }
    if (req.method === "GET" && urlPath === "/health") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          service: "airbridge-relay",
          version: "1.4.0",
          rooms: rooms.size,
        }),
      );
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("AirBridge relay accepts WebSocket connections only.");
  }

  const httpServer = opts.tls
    ? https.createServer({ key: opts.tls.key, cert: opts.tls.cert }, handleHttpRequest)
    : http.createServer(handleHttpRequest);
  httpServer.headersTimeout = 10_000;
  httpServer.keepAliveTimeout = 5_000;
  // Hàng rào ngoài cùng chống bão TCP thô; vẫn đủ dư để các upgrade vượt trần nhận HTTP 503/429 rõ ràng.
  httpServer.maxConnections = Math.max(opts.maxConnections * 2, opts.maxConnections + 64);

  httpServer.on("upgrade", (req, socket, head) => {
    const urlPath = (req.url ?? "/").split("?")[0];
    const upgrade = String(req.headers.upgrade ?? "").toLowerCase();
    const connection = String(req.headers.connection ?? "").toLowerCase();
    const wsVersion = String(req.headers["sec-websocket-version"] ?? "");
    const wsKey = String(req.headers["sec-websocket-key"] ?? "");

    if (
      (urlPath !== "/" && urlPath !== "/ws") ||
      upgrade !== "websocket" ||
      !connection.includes("upgrade") ||
      wsVersion !== "13" ||
      !WS_KEY_RE.test(wsKey)
    ) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const ip = getClientIp(req, trustProxy);
    if (activeConnections >= opts.maxConnections) {
      emitLog("socket.limit_reached", {
        connections: activeConnections,
        maxConnections: opts.maxConnections,
      });
      socket.write(
        "HTTP/1.1 503 Service Unavailable\r\n" +
          "X-Content-Type-Options: nosniff\r\n" +
          "Content-Security-Policy: default-src 'none'\r\n" +
          "Cache-Control: no-store\r\n" +
          "Connection: close\r\n" +
          "\r\n" +
          "Relay socket limit reached.",
      );
      socket.end();
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150).unref();
      return;
    }

    const ipCount = connectionsByIp.get(ip) ?? 0;
    if (ipCount >= opts.maxConnectionsPerIp) {
      emitLog("socket.ip_limit_reached", {
        ip,
        connections: ipCount,
        maxConnectionsPerIp: opts.maxConnectionsPerIp,
      });
      socket.write(
        "HTTP/1.1 429 Too Many Requests\r\n" +
          "X-Content-Type-Options: nosniff\r\n" +
          "Content-Security-Policy: default-src 'none'\r\n" +
          "Cache-Control: no-store\r\n" +
          "Connection: close\r\n" +
          "\r\n" +
          "Too many connections from this IP.",
      );
      socket.end();
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150).unref();
      return;
    }

    activeConnections += 1;
    connectionsByIp.set(ip, ipCount + 1);
    let slotReleased = false;
    const releaseSlot = () => {
      if (slotReleased) return;
      slotReleased = true;
      activeConnections = Math.max(0, activeConnections - 1);
      const cur = connectionsByIp.get(ip) ?? 0;
      if (cur <= 1) connectionsByIp.delete(ip);
      else connectionsByIp.set(ip, cur - 1);
    };

    const accept = crypto
      .createHash("sha1")
      .update(wsKey + WS_GUID)
      .digest("base64");

    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n` +
        "\r\n",
    );

    let role = null; // "pc" | "phone" | null
    let boundRoomId = null;

    // Đóng kết nối nếu sau 10 giây không gửi REGISTER hoặc JOIN
    const helloTimeout = setTimeout(() => {
      if (!role) conn.close(4408, "Registration timeout");
    }, Math.min(10_000, opts.idleTimeoutMs));
    helloTimeout.unref();

    const conn = new RelayWsConnection(socket, head, {
      ip,
      maxFrameBytes: opts.maxFrameBytes,
      maxControlBytes: opts.maxControlBytes,
      maxQueueBytes: opts.maxQueueBytes,
      maxQueueFrames: opts.maxQueueFrames,
      onText: (text) => {
        let msg;
        try {
          msg = JSON.parse(text);
        } catch {
          conn.sendJson({ type: "ERROR", code: "BAD_JSON", message: "Khung điều khiển không hợp lệ" });
          conn.close(1002, "Bad JSON");
          return;
        }
        if (!msg || typeof msg !== "object" || typeof msg.type !== "string") {
          conn.close(1002, "Invalid control message");
          return;
        }

        if (msg.type === "PING") {
          if (boundRoomId) {
            const r = rooms.get(boundRoomId);
            if (r) resetIdleTimer(r);
          }
          conn.sendJson({ type: "PONG" });
          return;
        }

        if (!role) {
          if (msg.type === "REGISTER") {
            if (registerIpLimiter.isLimited(ip)) {
              conn.sendJson({ type: "ERROR", code: "RATE_LIMITED", message: "Thử đăng ký quá nhiều lần" });
              conn.close(4429, "Rate limited");
              return;
            }
            if (!timingSafeTokenEqual(registerTokenHash, msg.auth)) {
              registerIpLimiter.hit(ip);
              emitLog("register.unauthorized", { ip });
              conn.sendJson({
                type: "ERROR",
                code: "UNAUTHORIZED",
                message: "Sai mã xác thực đăng ký phòng của relay",
              });
              conn.close(4401, "Unauthorized");
              return;
            }
            const roomId = typeof msg.room === "string" ? msg.room.trim() : "";
            if (!ROOM_ID_RE.test(roomId)) {
              conn.sendJson({ type: "ERROR", code: "BAD_ROOM", message: "Mã phòng phải là 128-bit hex (32 ký tự)" });
              conn.close(4400, "Bad room");
              return;
            }
            if (rooms.has(roomId)) {
              conn.sendJson({ type: "ERROR", code: "ROOM_EXISTS", message: "Phòng đã tồn tại" });
              conn.close(4409, "Room exists");
              return;
            }
            if (rooms.size >= opts.maxRooms) {
              conn.sendJson({ type: "ERROR", code: "RELAY_FULL", message: "Relay đang đạt giới hạn số phòng" });
              conn.close(4429, "Relay full");
              return;
            }
            const now = Date.now();
            const reqExp = typeof msg.expiresAt === "number" && Number.isFinite(msg.expiresAt)
              ? msg.expiresAt
              : now + 10 * 60 * 1000;
            const ttlMs = Math.max(opts.minQrTtlMs, Math.min(opts.maxQrTtlMs, reqExp - now));
            const expiresAt = now + ttlMs;

            clearTimeout(helloTimeout);
            role = "pc";
            boundRoomId = roomId;

            const room = {
              id: roomId,
              pc: conn,
              phone: null,
              locked: false,
              createdAt: now,
              expiresAt,
              bytesRelayed: 0,
              framesRelayed: 0,
              expiryTimer: null,
              idleTimer: null,
              maxLifeTimer: null,
            };

            room.expiryTimer = setTimeout(() => {
              if (!room.locked) {
                emitLog("room.qr_expired", { roomPrefix: roomId.slice(0, 8) });
                destroyRoom(roomId, 4410, "qr_expired");
              }
            }, ttlMs);
            room.expiryTimer.unref();

            room.maxLifeTimer = setTimeout(() => {
              emitLog("room.max_lifetime", { roomPrefix: roomId.slice(0, 8) });
              destroyRoom(roomId, 4410, "max_session_exceeded");
            }, opts.maxSessionMs);
            room.maxLifeTimer.unref();

            rooms.set(roomId, room);
            emitLog("room.registered", { roomPrefix: roomId.slice(0, 8), ttlMs });
            conn.sendJson({
              type: "REGISTERED",
              room: roomId,
              expiresAt,
              maxFrameBytes: opts.maxFrameBytes,
              maxSessionBytes: opts.maxSessionBytes,
              idleTimeoutMs: opts.idleTimeoutMs,
              maxSessionMs: opts.maxSessionMs,
            });
            return;
          }

          if (msg.type === "JOIN") {
            const roomId = typeof msg.room === "string" ? msg.room.trim() : "";
            if (joinIpLimiter.isLimited(ip)) {
              emitLog("join.rate_limited_ip", { ip });
              conn.sendJson({
                type: "ERROR",
                code: "RATE_LIMITED",
                message: "Quá nhiều lần thử kết nối phòng từ IP này, vui lòng chờ",
              });
              conn.close(4429, "Rate limited IP");
              return;
            }
            if (!ROOM_ID_RE.test(roomId)) {
              joinIpLimiter.hit(ip);
              conn.sendJson({ type: "ERROR", code: "BAD_ROOM", message: "Mã phòng không hợp lệ" });
              conn.close(4400, "Bad room");
              return;
            }
            if (!joinRoomLimiter.hit(roomId)) {
              joinIpLimiter.hit(ip);
              emitLog("join.rate_limited_room", { roomPrefix: roomId.slice(0, 8) });
              conn.sendJson({
                type: "ERROR",
                code: "RATE_LIMITED",
                message: "Phòng nhận quá nhiều lượt kết nối thử",
              });
              conn.close(4429, "Rate limited room");
              return;
            }
            const room = rooms.get(roomId);
            if (!room || room.pc.closed) {
              joinIpLimiter.hit(ip);
              conn.sendJson({
                type: "ERROR",
                code: "ROOM_NOT_FOUND",
                message: "Phòng không tồn tại hoặc đã hết hạn",
              });
              conn.close(4404, "Room not found");
              return;
            }
            if (room.locked) {
              joinIpLimiter.hit(ip);
              conn.sendJson({
                type: "ERROR",
                code: "ROOM_USED",
                message: "Mã QR này đã được sử dụng cho một phiên khác",
              });
              conn.close(4409, "Room already locked");
              return;
            }
            if (Date.now() > room.expiresAt) {
              joinIpLimiter.hit(ip);
              destroyRoom(roomId, 4410, "qr_expired");
              conn.sendJson({ type: "ERROR", code: "ROOM_EXPIRED", message: "Mã QR đã hết hạn" });
              conn.close(4410, "Room expired");
              return;
            }
            if (room.phone && !room.phone.closed) {
              joinIpLimiter.hit(ip);
              conn.sendJson({
                type: "ERROR",
                code: "ROOM_BUSY",
                message: "Phòng hiện đã có một thiết bị đang kết nối",
              });
              conn.close(4409, "Room busy");
              return;
            }

            clearTimeout(helloTimeout);
            role = "phone";
            boundRoomId = roomId;
            room.phone = conn;
            resetIdleTimer(room);

            emitLog("room.peer_joined", { roomPrefix: roomId.slice(0, 8) });
            conn.sendJson({
              type: "JOINED",
              room: roomId,
              maxFrameBytes: opts.maxFrameBytes,
              idleTimeoutMs: opts.idleTimeoutMs,
            });
            room.pc.sendJson({ type: "PEER_JOINED", room: roomId });
            return;
          }

          conn.sendJson({ type: "ERROR", code: "EXPECTED_INIT", message: "Cần gửi REGISTER hoặc JOIN trước" });
          conn.close(4400, "Expected REGISTER or JOIN");
          return;
        }

        // Lệnh điều khiển từ PC sau khi đã REGISTER
        if (role === "pc" && boundRoomId) {
          const room = rooms.get(boundRoomId);
          if (!room) return;
          if (msg.type === "LOCK_ROOM") {
            room.locked = true;
            if (room.expiryTimer) {
              clearTimeout(room.expiryTimer);
              room.expiryTimer = null;
            }
            emitLog("room.locked", { roomPrefix: room.id.slice(0, 8) });
            return;
          }
          if (msg.type === "REJECT_PEER") {
            if (!room.locked && room.phone && !room.phone.closed) {
              const badPeer = room.phone;
              room.phone = null;
              if (room.idleTimer) {
                clearTimeout(room.idleTimer);
                room.idleTimer = null;
              }
              badPeer.sendJson({
                type: "ERROR",
                code: "HANDSHAKE_REJECTED",
                message: "Xác thực mã hóa đầu-cuối thất bại",
              });
              badPeer.close(4403, "Handshake rejected");
            }
            return;
          }
        }
      },
      onBinary: (payload) => {
        if (!role || !boundRoomId) {
          conn.close(4400, "Not joined");
          return;
        }
        const room = rooms.get(boundRoomId);
        if (!room) {
          conn.close(4404, "Room gone");
          return;
        }
        const target = role === "pc" ? room.phone : room.pc;
        if (!target || target.closed) {
          conn.sendJson({ type: "ERROR", code: "NO_PEER", message: "Đầu kia chưa kết nối" });
          return;
        }

        // Kiểm tra giới hạn tổng byte của phiên
        if (room.bytesRelayed + payload.length > opts.maxSessionBytes) {
          emitLog("room.byte_limit", { roomPrefix: room.id.slice(0, 8) });
          room.pc.sendJson({
            type: "ERROR",
            code: "SESSION_BYTE_LIMIT",
            message: "Vượt giới hạn tổng dung lượng phiên của relay",
          });
          if (room.phone && !room.phone.closed) {
            room.phone.sendJson({
              type: "ERROR",
              code: "SESSION_BYTE_LIMIT",
              message: "Vượt giới hạn tổng dung lượng phiên của relay",
            });
          }
          destroyRoom(room.id, 4413, "session_byte_limit");
          return;
        }

        room.bytesRelayed += payload.length;
        room.framesRelayed += 1;
        totalBytesRelayed += payload.length;
        totalFramesRelayed += 1;
        resetIdleTimer(room);

        if (onRelayFrame) {
          // Hook chỉ dùng cho test xác minh zero-plaintext
          onRelayFrame({
            room: room.id,
            direction: role === "pc" ? "pc->phone" : "phone->pc",
            bytes: Buffer.from(payload),
          });
        }

        const sendRes = target.sendBinary(payload);
        if (sendRes.overflow) {
          emitLog("room.queue_overflow", { roomPrefix: room.id.slice(0, 8) });
          destroyRoom(room.id, 4429, "queue_overflow");
          return;
        }
        if (sendRes.backpressure) {
          conn.pauseInput();
          target.whenDrained(() => conn.resumeInput());
        }
      },
      onClose: () => {
        clearTimeout(helloTimeout);
        sockets.delete(conn);
        releaseSlot();
        if (!boundRoomId) return;
        const room = rooms.get(boundRoomId);
        if (!room) return;

        if (role === "pc" && room.pc === conn) {
          destroyRoom(boundRoomId, 4400, "pc_disconnected");
        } else if (role === "phone" && room.phone === conn) {
          room.phone = null;
          if (room.idleTimer) {
            clearTimeout(room.idleTimer);
            room.idleTimer = null;
          }
          if (!room.pc.closed) {
            room.pc.sendJson({ type: "PEER_LEFT", reason: "peer_disconnected" });
          }
          // Nếu QR đã được khóa sau PHONE_FIN hợp lệ, đóng luôn phòng khi điện thoại rời.
          if (room.locked) {
            destroyRoom(boundRoomId, 1000, "session_finished");
          }
        }
      },
    });

    if (!conn.closed) {
      sockets.add(conn);
    } else {
      releaseSlot();
    }
  });

  const sweepTimer = setInterval(() => {
    const now = Date.now();
    joinIpLimiter.sweep(now);
    joinRoomLimiter.sweep(now);
    registerIpLimiter.sweep(now);
  }, 60_000);
  sweepTimer.unref();

  return {
    server: httpServer,
    async listen(port = opts.port, host = opts.host) {
      await new Promise((resolve, reject) => {
        const onErr = (err) => {
          httpServer.off("listening", onListen);
          reject(err);
        };
        const onListen = () => {
          httpServer.off("error", onErr);
          resolve();
        };
        httpServer.once("error", onErr);
        httpServer.once("listening", onListen);
        httpServer.listen(port, host);
      });
      const addr = httpServer.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      const scheme = opts.tls ? "wss" : "ws";
      const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
      return {
        host,
        port: boundPort,
        wsUrl: `${scheme}://${displayHost}:${boundPort}/ws`,
        httpUrl: `${opts.tls ? "https" : "http"}://${displayHost}:${boundPort}`,
      };
    },
    getStats() {
      return {
        rooms: rooms.size,
        connections: activeConnections,
        totalBytesRelayed,
        totalFramesRelayed,
      };
    },
    async close() {
      clearInterval(sweepTimer);
      for (const roomId of [...rooms.keys()]) {
        destroyRoom(roomId, 1001, "relay_shutdown");
      }
      for (const s of [...sockets]) {
        s.close(1001, "relay_shutdown");
      }
      httpServer.closeIdleConnections?.();
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

// Chế độ chạy trực tiếp CLI: node scripts/relay.mjs
const isDirectMain =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectMain) {
  const host = process.env.RELAY_HOST || "127.0.0.1";
  const port = Number(process.env.RELAY_PORT || 8787);
  let registerToken = (process.env.RELAY_REGISTER_TOKEN || "").trim();
  let generated = false;
  if (!registerToken) {
    registerToken = crypto.randomBytes(32).toString("hex");
    generated = true;
  }

  let tls;
  if (process.env.RELAY_TLS_CERT && process.env.RELAY_TLS_KEY) {
    tls = {
      cert: fs.readFileSync(process.env.RELAY_TLS_CERT, "utf8"),
      key: fs.readFileSync(process.env.RELAY_TLS_KEY, "utf8"),
    };
  }

  const parsePosInt = (raw) => {
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 1 ? n : undefined;
  };
  const maxRooms = parsePosInt(process.env.RELAY_MAX_ROOMS);
  const maxConnections =
    parsePosInt(process.env.RELAY_MAX_SOCKETS) ?? parsePosInt(process.env.RELAY_MAX_CONNECTIONS);
  const maxConnectionsPerIp = parsePosInt(process.env.RELAY_MAX_CONNECTIONS_PER_IP);
  const maxFrameBytes = parsePosInt(process.env.RELAY_MAX_FRAME_BYTES);
  const maxSessionBytes = parsePosInt(process.env.RELAY_MAX_SESSION_BYTES);
  const idleTimeoutMs = parsePosInt(process.env.RELAY_IDLE_TIMEOUT_MS);

  const relay = createRelayServer({
    host,
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 8787,
    registerToken,
    trustProxy: process.env.RELAY_TRUST_PROXY === "1",
    ...(maxRooms !== undefined ? { maxRooms } : {}),
    ...(maxConnections !== undefined ? { maxConnections } : {}),
    ...(maxConnectionsPerIp !== undefined ? { maxConnectionsPerIp } : {}),
    ...(maxFrameBytes !== undefined ? { maxFrameBytes } : {}),
    ...(maxSessionBytes !== undefined ? { maxSessionBytes } : {}),
    ...(idleTimeoutMs !== undefined ? { idleTimeoutMs } : {}),
    ...(tls ? { tls } : {}),
    logger: (entry) => {
      // Chỉ in metadata an toàn ra stderr (không bao giờ in nội dung hay bí mật)
      process.stderr.write(`${JSON.stringify(entry)}\n`);
    },
  });

  const info = await relay.listen();
  console.log(`AirBridge Self-Hosted Relay v1.4.0 đang chạy tại ${info.wsUrl}`);
  console.log(`Health check: ${info.httpUrl}/health (KHÔNG phục vụ HTML/JS — chỉ WebSocket)`);
  if (!tls) {
    console.log(
      "Lưu ý: hãy đặt sau reverse proxy TLS (Caddy/Nginx/Cloudflare) để dùng wss:// ngoài Internet.",
    );
  }
  if (generated) {
    console.log(
      `RELAY_REGISTER_TOKEN tạm (hãy đặt biến môi trường cố định khi tự host):\n${registerToken}`,
    );
  }

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void relay.close().then(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
