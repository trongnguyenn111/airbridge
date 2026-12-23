// WebSocket client tối giản chuẩn RFC 6455 thuần Node.js (0 dependency).
// Hỗ trợ ws:// và wss:// trên mọi Node >= 20, tuân thủ mask client->server §5.1,
// ping/pong, phân mảnh, giới hạn kích thước khung và backpressure qua bufferedAmount.
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import type net from "node:net";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export interface MinimalWsClientOptions {
  /** Kích thước tối đa một thông điệp nhận về (mặc định 512 KiB). */
  maxMessageBytes?: number;
  /** Thời gian chờ kết nối & bắt tay HTTP Upgrade (ms, mặc định 10000). */
  connectTimeoutMs?: number;
  /** Cho phép test tự ký TLS cục bộ khi cần (mặc định true = kiểm chứng TLS đầy đủ). */
  rejectUnauthorized?: boolean;
}

/** Mã hóa khung RFC 6455 (client -> server: BẮT BUỘC mask theo §5.1). */
function buildClientWsFrame(opcode: number, payload: Uint8Array): Buffer {
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len < 65536) headerLen = 4;
  else if (len >= 65536) headerLen = 10;

  const out = Buffer.allocUnsafe(headerLen + 4 + len);
  out[0] = 0x80 | (opcode & 0x0f);
  if (len < 126) {
    out[1] = 0x80 | len;
  } else if (len < 65536) {
    out[1] = 0x80 | 126;
    out.writeUInt16BE(len, 2);
  } else {
    out[1] = 0x80 | 127;
    out.writeBigUInt64BE(BigInt(len), 2);
  }

  const mask = crypto.randomBytes(4);
  mask.copy(out, headerLen);
  const dataOffset = headerLen + 4;
  for (let i = 0; i < len; i += 1) {
    out[dataOffset + i] = payload[i]! ^ mask[i & 3]!;
  }
  return out;
}

export class MinimalWsClient extends EventEmitter {
  private socket: net.Socket | null = null;
  private readonly maxMessageBytes: number;
  private closed = false;
  private closeSent = false;
  private opened = false;
  private rxChunks: Buffer[] = [];
  private rxBytes = 0;
  private rxNeed = 2;
  private fragOpcode: number | null = null;
  private fragChunks: Buffer[] = [];
  private fragTotal = 0;

  constructor(
    private readonly urlString: string,
    private readonly opts: MinimalWsClientOptions = {},
  ) {
    super();
    this.maxMessageBytes = opts.maxMessageBytes ?? 512 * 1024;
  }

  get isOpen(): boolean {
    return this.opened && !this.closed && Boolean(this.socket && !this.socket.destroyed);
  }

  get bufferedAmount(): number {
    return this.socket ? this.socket.writableLength : 0;
  }

  async connect(): Promise<void> {
    const parsed = new URL(this.urlString);
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
      throw new Error("URL WebSocket phải dùng ws:// hoặc wss://");
    }
    const isTls = parsed.protocol === "wss:";
    const key = crypto.randomBytes(16).toString("base64");
    const expectedAccept = crypto
      .createHash("sha1")
      .update(key + WS_GUID)
      .digest("base64");

    const timeoutMs = this.opts.connectTimeoutMs ?? 10_000;
    const reqPath = `${parsed.pathname || "/"}${parsed.search || ""}`;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      };

      const reqOpts: http.RequestOptions & https.RequestOptions = {
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : isTls ? 443 : 80,
        path: reqPath,
        method: "GET",
        headers: {
          Host: parsed.host,
          Upgrade: "websocket",
          Connection: "Upgrade",
          "Sec-WebSocket-Key": key,
          "Sec-WebSocket-Version": "13",
        },
        ...(isTls && this.opts.rejectUnauthorized === false ? { rejectUnauthorized: false } : {}),
      };

      const req = isTls ? https.request(reqOpts) : http.request(reqOpts);
      const timer = setTimeout(() => {
        req.destroy();
        done(new Error("Quá thời gian kết nối tới máy chủ relay"));
      }, timeoutMs);
      timer.unref();

      req.on("upgrade", (res, socket, head) => {
        const accept = String(res.headers["sec-websocket-accept"] ?? "");
        const upgrade = String(res.headers.upgrade ?? "").toLowerCase();
        if (res.statusCode !== 101 || upgrade !== "websocket" || accept !== expectedAccept) {
          socket.destroy();
          done(new Error("Máy chủ relay phản hồi bắt tay WebSocket không hợp lệ"));
          return;
        }
        this.socket = socket;
        this.opened = true;
        socket.setNoDelay(true);
        socket.on("data", (chunk: Buffer) => this.onData(chunk));
        socket.on("drain", () => this.emit("drain"));
        socket.on("error", (err: Error) => {
          this.emit("error", err);
          this.finalize(1006, err.message);
        });
        socket.on("close", () => this.finalize(1006, "socket_closed"));
        if (head && head.length > 0) {
          this.onData(head);
        }
        done();
      });

      req.on("response", (res) => {
        res.resume();
        done(new Error(`Máy chủ relay từ chối nâng cấp WebSocket (HTTP ${res.statusCode ?? 0})`));
      });

      req.on("error", (err) => {
        done(new Error(`Không kết nối được tới máy chủ relay: ${err.message}`));
      });

      req.end();
    });
  }

  sendText(text: string): boolean {
    if (!this.isOpen || !this.socket) return false;
    return this.socket.write(buildClientWsFrame(0x1, Buffer.from(text, "utf8")));
  }

  sendJson(obj: unknown): boolean {
    return this.sendText(JSON.stringify(obj));
  }

  sendBinary(data: Uint8Array): boolean {
    if (!this.isOpen || !this.socket) return false;
    return this.socket.write(buildClientWsFrame(0x2, data));
  }

  ping(payload: Uint8Array = Buffer.alloc(0)): boolean {
    if (!this.isOpen || !this.socket) return false;
    return this.socket.write(buildClientWsFrame(0x9, payload.subarray(0, 125)));
  }

  pause(): void {
    if (this.socket && !this.socket.destroyed) {
      this.socket.pause();
    }
  }

  resume(): void {
    if (this.socket && !this.socket.destroyed) {
      this.socket.resume();
    }
  }

  close(code = 1000, reason = ""): void {
    if (this.closed) return;
    let graceful = false;
    if (!this.closeSent && this.socket && !this.socket.destroyed && this.socket.writable) {
      this.closeSent = true;
      graceful = true;
      const reasonBuf = Buffer.from(reason.slice(0, 100), "utf8");
      const body = Buffer.allocUnsafe(2 + reasonBuf.length);
      body.writeUInt16BE(code, 0);
      reasonBuf.copy(body, 2);
      try {
        this.socket.write(buildClientWsFrame(0x8, body));
        this.socket.end();
      } catch {
        graceful = false;
      }
    }
    this.finalize(code, reason, graceful);
  }

  private finalize(code: number, reason: string, graceful = false): void {
    if (this.closed) return;
    this.closed = true;
    this.opened = false;
    this.rxChunks = [];
    this.rxBytes = 0;
    this.rxNeed = 2;
    this.fragChunks = [];
    const sock = this.socket;
    this.socket = null;
    if (sock && !sock.destroyed) {
      if (graceful) {
        setTimeout(() => {
          if (!sock.destroyed) sock.destroy();
        }, 250).unref();
      } else {
        sock.destroy();
      }
    }
    this.emit("close", code, reason);
  }

  private onData(chunk: Buffer): void {
    if (this.closed || chunk.length === 0) return;
    this.rxChunks.push(chunk);
    this.rxBytes += chunk.length;
    if (this.rxBytes < this.rxNeed) return;

    const buf =
      this.rxChunks.length === 1 ? this.rxChunks[0]! : Buffer.concat(this.rxChunks, this.rxBytes);
    let pos = 0;
    let needNext = 2;

    while (!this.closed) {
      const avail = buf.length - pos;
      if (avail < 2) {
        needNext = 2;
        break;
      }
      const b0 = buf[pos]!;
      const b1 = buf[pos + 1]!;
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0 || masked) {
        // RFC 6455 §5.1: server -> client KHÔNG được mask.
        this.close(1002, "Protocol error");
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
        if (bigLen > BigInt(this.maxMessageBytes)) {
          this.close(1009, "Frame too large");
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
      } else if (payloadLen > this.maxMessageBytes || this.fragTotal + payloadLen > this.maxMessageBytes) {
        this.close(1009, "Message too large");
        return;
      }

      const frameTotalLen = offset + payloadLen;
      if (avail < frameTotalLen) {
        needNext = frameTotalLen;
        break;
      }
      const payload = Buffer.from(buf.subarray(pos + offset, pos + frameTotalLen));
      pos += frameTotalLen;

      if (isControl) {
        if (opcode === 0x8) {
          const closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
          const closeReason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
          this.close(closeCode, closeReason);
          return;
        }
        if (opcode === 0x9) {
          if (this.isOpen && this.socket) {
            this.socket.write(buildClientWsFrame(0xa, payload));
          }
          continue;
        }
        if (opcode === 0xa) {
          this.emit("pong", payload);
          continue;
        }
        this.close(1002, "Unknown control opcode");
        return;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (this.fragOpcode !== null) {
          this.close(1002, "Fragmentation error");
          return;
        }
        if (fin) {
          this.dispatch(opcode, payload);
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragTotal = payload.length;
        }
      } else if (opcode === 0x0) {
        if (this.fragOpcode === null) {
          this.close(1002, "Unexpected continuation");
          return;
        }
        this.fragChunks.push(payload);
        this.fragTotal += payload.length;
        if (fin) {
          const full = Buffer.concat(this.fragChunks, this.fragTotal);
          const msgOpcode = this.fragOpcode;
          this.fragOpcode = null;
          this.fragChunks = [];
          this.fragTotal = 0;
          this.dispatch(msgOpcode, full);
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

  private dispatch(opcode: number, payload: Buffer): void {
    if (opcode === 0x1) {
      this.emit("text", payload.toString("utf8"));
    } else if (opcode === 0x2) {
      this.emit("binary", payload);
    }
  }
}
