// AirBridge public relay on Cloudflare Workers + Durable Objects (free plan).
// Zero-knowledge: forwards E2EE ciphertext frames between PC and phone in a
// 128-bit room. Never serves HTML/JS. Public mode: no register token (a token
// shipped in the app would not be secret), abuse bounded by strict limits:
// room TTL <= 15 min, frame <= 512 KiB, session <= 560 MiB, 1 phone/room,
// join attempts capped per room, idle alarm cleanup, hibernatable WebSockets
// so waiting rooms cost ~no duration quota on Workers Free.

const ROOM_ID_RE = /^[0-9a-f]{32}$/;
const MAX_FRAME_BYTES = 512 * 1024;
const MAX_CONTROL_BYTES = 8 * 1024;
const MAX_SESSION_BYTES = 560 * 1024 * 1024;
const MAX_QR_TTL_MS = 15 * 60 * 1000;
const MIN_QR_TTL_MS = 5_000;
const IDLE_TIMEOUT_MS = 60_000;
const MAX_SESSION_MS = 2 * 60 * 60 * 1000;
const MAX_JOIN_ATTEMPTS = 10;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "content-security-policy": "default-src 'none'",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return jsonResponse({ ok: true, service: "airbridge-relay", version: 1 });
    }
    if (url.pathname !== "/ws") return jsonResponse({ ok: false, error: "not_found" }, 404);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return jsonResponse({ ok: false, error: "websocket_required" }, 426);
    }
    // Room is chosen by the first REGISTER/JOIN frame, but a Durable Object
    // must be picked before accepting the socket. Clients therefore pass
    // ?room=<128-bit hex> on connect; the frame room must match it.
    const room = (url.searchParams.get("room") ?? "").trim();
    if (!ROOM_ID_RE.test(room)) return jsonResponse({ ok: false, error: "bad_room" }, 400);
    const id = env.RELAY_ROOM.idFromName(room);
    return env.RELAY_ROOM.get(id).fetch(request);
  },
};

export class RelayRoom {
  constructor(state) {
    this.state = state;
    this.meta = null; // {expiresAt, locked, bytes, joins, createdAt}
  }

  async loadMeta() {
    if (!this.meta) this.meta = (await this.state.storage.get("meta")) ?? null;
    return this.meta;
  }

  async saveMeta() {
    if (this.meta) await this.state.storage.put("meta", this.meta);
  }

  sockets(role) {
    return this.state.getWebSockets(role);
  }

  send(ws, obj) {
    try { ws.send(JSON.stringify(obj)); } catch { /* closed */ }
  }

  fail(ws, code, message, closeCode) {
    this.send(ws, { type: "ERROR", code, message });
    try { ws.close(closeCode, message.slice(0, 100)); } catch { /* closed */ }
  }

  async fetch() {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // Role is unknown until REGISTER/JOIN; tag later via attachment.
    this.state.acceptWebSocket(server, ["pending"]);
    server.serializeAttachment({ role: null, joinedAt: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const att = ws.deserializeAttachment() ?? { role: null };
    if (typeof message !== "string") {
      return this.onBinary(ws, att, message);
    }
    if (message.length > MAX_CONTROL_BYTES) return this.fail(ws, "TOO_LARGE", "Khung điều khiển quá lớn", 1009);
    let msg;
    try { msg = JSON.parse(message); } catch { return this.fail(ws, "BAD_JSON", "Khung điều khiển không hợp lệ", 1002); }
    if (!msg || typeof msg.type !== "string") return this.fail(ws, "BAD_JSON", "Khung điều khiển không hợp lệ", 1002);

    if (msg.type === "PING") { this.send(ws, { type: "PONG" }); return; }

    const meta = await this.loadMeta();
    const now = Date.now();

    if (!att.role) {
      if (msg.type === "REGISTER") {
        if (meta && this.sockets("pc").length > 0) {
          return this.fail(ws, "ROOM_EXISTS", "Phòng đã tồn tại", 4409);
        }
        const roomId = typeof msg.room === "string" ? msg.room.trim() : "";
        if (!ROOM_ID_RE.test(roomId)) return this.fail(ws, "BAD_ROOM", "Mã phòng phải là 128-bit hex", 4400);
        const reqExp = typeof msg.expiresAt === "number" && Number.isFinite(msg.expiresAt)
          ? msg.expiresAt : now + 10 * 60 * 1000;
        const ttlMs = Math.max(MIN_QR_TTL_MS, Math.min(MAX_QR_TTL_MS, reqExp - now));
        this.meta = { room: roomId, expiresAt: now + ttlMs, locked: false, bytes: 0, joins: 0, createdAt: now };
        await this.saveMeta();
        await this.state.storage.setAlarm(now + ttlMs);
        ws.serializeAttachment({ role: "pc", joinedAt: now });
        // Re-tag: acceptWebSocket tags are fixed; role lives in attachment,
        // sockets(role) below filters by attachment instead.
        this.send(ws, {
          type: "REGISTERED", room: roomId, expiresAt: this.meta.expiresAt,
          maxFrameBytes: MAX_FRAME_BYTES, maxSessionBytes: MAX_SESSION_BYTES,
          idleTimeoutMs: IDLE_TIMEOUT_MS, maxSessionMs: MAX_SESSION_MS,
        });
        return;
      }
      if (msg.type === "JOIN") {
        if (!meta || this.byRole("pc").length === 0) {
          return this.fail(ws, "ROOM_NOT_FOUND", "Phòng không tồn tại hoặc đã hết hạn", 4404);
        }
        meta.joins += 1;
        await this.saveMeta();
        if (meta.joins > MAX_JOIN_ATTEMPTS) {
          return this.fail(ws, "RATE_LIMITED", "Phòng nhận quá nhiều lượt kết nối thử", 4429);
        }
        if (meta.locked) return this.fail(ws, "ROOM_USED", "Mã QR này đã được sử dụng", 4409);
        if (now > meta.expiresAt) return this.fail(ws, "ROOM_EXPIRED", "Mã QR đã hết hạn", 4410);
        if (this.byRole("phone").length > 0) {
          return this.fail(ws, "ROOM_BUSY", "Phòng hiện đã có một thiết bị đang kết nối", 4409);
        }
        ws.serializeAttachment({ role: "phone", joinedAt: now });
        await this.state.storage.setAlarm(now + IDLE_TIMEOUT_MS);
        this.send(ws, { type: "JOINED", room: meta.room, maxFrameBytes: MAX_FRAME_BYTES, idleTimeoutMs: IDLE_TIMEOUT_MS });
        for (const pc of this.byRole("pc")) this.send(pc, { type: "PEER_JOINED", room: meta.room });
        return;
      }
      return this.fail(ws, "EXPECTED_INIT", "Cần gửi REGISTER hoặc JOIN trước", 4400);
    }

    if (att.role === "pc" && meta) {
      if (msg.type === "LOCK_ROOM") {
        meta.locked = true;
        await this.saveMeta();
        await this.state.storage.setAlarm(Math.min(meta.createdAt + MAX_SESSION_MS, now + IDLE_TIMEOUT_MS));
        return;
      }
      if (msg.type === "REJECT_PEER" && !meta.locked) {
        for (const phone of this.byRole("phone")) {
          this.fail(phone, "HANDSHAKE_REJECTED", "Xác thực mã hóa đầu-cuối thất bại", 4403);
        }
      }
    }
  }

  byRole(role) {
    return this.state.getWebSockets().filter(
      (s) => (s.deserializeAttachment() ?? {}).role === role,
    );
  }

  async onBinary(ws, att, message) {
    if (!att.role) return this.fail(ws, "EXPECTED_INIT", "Cần gửi REGISTER hoặc JOIN trước", 4400);
    const meta = await this.loadMeta();
    if (!meta) return this.fail(ws, "ROOM_NOT_FOUND", "Phòng không tồn tại", 4404);
    const size = message.byteLength ?? message.length ?? 0;
    if (size > MAX_FRAME_BYTES) return this.fail(ws, "TOO_LARGE", "Khung quá lớn", 1009);
    const targets = this.byRole(att.role === "pc" ? "phone" : "pc");
    if (targets.length === 0) {
      this.send(ws, { type: "ERROR", code: "NO_PEER", message: "Đầu kia chưa kết nối" });
      return;
    }
    if (meta.bytes + size > MAX_SESSION_BYTES) {
      for (const s of this.state.getWebSockets()) {
        this.fail(s, "SESSION_BYTE_LIMIT", "Vượt giới hạn tổng dung lượng phiên của relay", 4413);
      }
      await this.state.storage.deleteAll();
      this.meta = null;
      return;
    }
    meta.bytes += size;
    // Persist byte counter at most every 16 MiB to save storage writes.
    if (meta.bytes % (16 * 1024 * 1024) < size) await this.saveMeta();
    await this.state.storage.setAlarm(Date.now() + IDLE_TIMEOUT_MS);
    for (const t of targets) { try { t.send(message); } catch { /* closed */ } }
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment() ?? {};
    if (att.role === "pc") {
      for (const s of this.state.getWebSockets()) {
        if (s !== ws) { try { s.close(4410, "pc_gone"); } catch { /* closed */ } }
      }
      await this.state.storage.deleteAll();
      this.meta = null;
    }
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }

  async alarm() {
    const meta = await this.loadMeta();
    const now = Date.now();
    const expired = !meta || (!meta.locked && now >= meta.expiresAt)
      || now - meta.createdAt >= MAX_SESSION_MS;
    const idle = meta && this.byRole("phone").length === 0 && meta.locked;
    if (expired || idle || !meta) {
      for (const s of this.state.getWebSockets()) {
        try { s.close(4410, "room_expired"); } catch { /* closed */ }
      }
      await this.state.storage.deleteAll();
      this.meta = null;
    }
  }
}
