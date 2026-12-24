// Test v1.4.0:
// 1) mDNS / DNS-SD thuần Node (0 dependency):
//    - sanitize hostname <ten-may>.local an toàn (có dấu tiếng Việt, ký tự lạ, quá dài, rỗng)
//    - parser/builder gói DNS wire format (A, PTR, SRV, TXT, compression pointer)
//    - chống packet malformed (cắt cụt, vượt 9000 byte, pointer loop/cycle, count khổng lồ, nhãn lỗi)
//    - responder logic bằng transport UDP giả (không cần multicast thật trong CI):
//      quảng bá ban đầu, trả lời A / PTR / SRV / TXT / _services._dns-sd._udp.local,
//      QU unicast, legacy unicast, goodbye TTL=0 khi tắt sạch, lỗi bind cổng 5353 không sập app
//    - tích hợp vòng đời trong createApp + bật/tắt cài đặt mdnsEnabled + Host .local
// 2) Tắt / khởi động lại PC từ xa + Hủy tắt máy:
//    - bảng allowlist execFile args cố định theo platform (win32, linux + fallback systemctl, darwin, unsupported)
//    - test 100% bằng mock runner — KHÔNG BAO GIỜ chạy lệnh tắt máy thật
//    - auth (401 chưa ghép, 403 khách, 403 remoteEnabled=false), chặn tham số thừa & shell injection (400)
//    - rate limit chặt 1 lần/60s cho shutdown/restart (toàn cục) nhưng cho phép nút Hủy tắt máy ngay
//    - audit log không chứa dữ liệu nhạy cảm; lỗi không hỗ trợ (501) / thiếu quyền (403) trung thực
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import type { LogStream } from "../src/logger.js";
import {
  buildDnsPacket,
  buildMdnsIdentity,
  buildMdnsIdentityWithSuffix,
  buildMdnsQuery,
  decodeDnsName,
  DNS_CLASS,
  DNS_TYPE,
  encodeDnsName,
  isLanOrPrivateIpv4,
  MDNS_MAX_PACKET_BYTES,
  MDNS_MULTICAST_ADDR,
  MDNS_PORT,
  MDNS_SERVICE_TYPE,
  MDNS_SERVICES_ENUM_NAME,
  MdnsResponder,
  parseDnsPacket,
  sanitizeMdnsHostLabel,
  type MdnsRemoteInfo,
  type MdnsTransport,
} from "../src/mdns.js";
import {
  executePowerAction,
  getPowerCommandSpec,
  PosixAdapter,
  WindowsAdapter,
  type ExecFileRunner,
} from "../src/platform.js";
import { parseRemoteCommand, RemoteRateLimiter } from "../src/remote.js";
import { makePairedApp, pairDevice, type TestContext } from "./helpers.js";

interface SentDatagram {
  buf: Buffer;
  port: number;
  address: string;
}

class FakeMdnsTransport implements MdnsTransport {
  boundPort: number | null = null;
  memberships: { addr: string; iface: string | undefined }[] = [];
  droppedMemberships: { addr: string; iface: string | undefined }[] = [];
  multicastTtl: number | null = null;
  multicastLoopback: boolean | null = null;
  sent: SentDatagram[] = [];
  closed = false;
  failBindError: Error | null = null;
  failMembershipError: Error | null = null;
  failSendError: Error | null = null;
  onSendHook: ((buf: Buffer, port: number, address: string) => void) | null = null;

  private messageHandler: ((msg: Buffer, rinfo: MdnsRemoteInfo) => void) | null = null;
  private errorHandler: ((err: Error) => void) | null = null;

  onMessage(handler: (msg: Buffer, rinfo: MdnsRemoteInfo) => void): void {
    this.messageHandler = handler;
  }
  onError(handler: (err: Error) => void): void {
    this.errorHandler = handler;
  }
  async bind(port: number): Promise<void> {
    if (this.failBindError) throw this.failBindError;
    this.boundPort = port;
  }
  addMembership(multicastAddr: string, ifaceAddr?: string): void {
    if (this.failMembershipError) throw this.failMembershipError;
    this.memberships.push({ addr: multicastAddr, iface: ifaceAddr });
  }
  setMulticastTTL(ttl: number): void {
    this.multicastTtl = ttl;
  }
  setMulticastLoopback(flag: boolean): void {
    this.multicastLoopback = flag;
  }
  async send(buf: Buffer, port: number, address: string): Promise<void> {
    if (this.failSendError) throw this.failSendError;
    this.sent.push({ buf: Buffer.from(buf), port, address });
    this.onSendHook?.(buf, port, address);
  }
  dropMembership(multicastAddr: string, ifaceAddr?: string): void {
    this.droppedMemberships.push({ addr: multicastAddr, iface: ifaceAddr });
  }
  async close(): Promise<void> {
    this.closed = true;
  }

  emitIncoming(msg: Buffer, rinfo: MdnsRemoteInfo = { address: "192.168.1.99", port: MDNS_PORT }): void {
    this.messageHandler?.(msg, rinfo);
  }
  emitError(err: Error): void {
    this.errorHandler?.(err);
  }
}

function createMemoryLogStream(): { stream: LogStream; raw: () => string } {
  const chunks: string[] = [];
  return {
    stream: {
      write(msg: string) {
        chunks.push(msg);
      },
    },
    raw: () => chunks.join(""),
  };
}

let ctx: TestContext | null = null;
afterEach(async () => {
  const current = ctx;
  ctx = null;
  await current?.cleanup();
});

describe("1) mDNS / DNS-SD thuần Node — sanitize, codec & chống malformed packet", () => {
  it("sanitizeMdnsHostLabel chuẩn hóa tên máy an toàn (tiếng Việt, .local, ký tự lạ, quá 63 byte, rỗng)", () => {
    expect(sanitizeMdnsHostLabel("DESKTOP-VINCENT")).toBe("desktop-vincent");
    expect(sanitizeMdnsHostLabel("Máy Tính Đức.local")).toBe("may-tinh-duc");
    expect(sanitizeMdnsHostLabel("pc_nha.home.lan.")).toBe("pc-nha");
    expect(sanitizeMdnsHostLabel("---My!!PC@@01---")).toBe("my-pc-01");
    expect(sanitizeMdnsHostLabel("   ...   ")).toBe("airbridge");
    expect(sanitizeMdnsHostLabel("")).toBe("airbridge");

    const veryLong = sanitizeMdnsHostLabel("a".repeat(90));
    expect(veryLong.length).toBe(63);
    expect(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(veryLong)).toBe(true);

    const id = buildMdnsIdentity("Laptop Đức.local");
    expect(id.hostname).toBe("laptop-duc.local");
    expect(id.serviceType).toBe(MDNS_SERVICE_TYPE);
    expect(id.serviceName).toBe(`airbridge-laptop-duc.${MDNS_SERVICE_TYPE}`);
  });

  it("round-trip buildDnsPacket / parseDnsPacket đủ bản ghi A, PTR, SRV, TXT và giải mã compression pointer", () => {
    const packet = buildDnsPacket({
      id: 0,
      flags: 0x8400,
      answers: [
        {
          type: DNS_TYPE.PTR,
          name: MDNS_SERVICE_TYPE,
          ttl: 120,
          cacheFlush: false,
          target: "airbridge-mypc._airbridge._tcp.local",
        },
        {
          type: DNS_TYPE.SRV,
          name: "airbridge-mypc._airbridge._tcp.local",
          ttl: 120,
          cacheFlush: true,
          priority: 0,
          weight: 0,
          port: 8765,
          target: "mypc.local",
        },
        {
          type: DNS_TYPE.TXT,
          name: "airbridge-mypc._airbridge._tcp.local",
          ttl: 120,
          cacheFlush: true,
          entries: ["txtvers=1", "version=1.5.0", "port=8765", "path=/"],
        },
        {
          type: DNS_TYPE.A,
          name: "mypc.local",
          ttl: 120,
          cacheFlush: true,
          address: "192.168.1.42",
        },
      ],
    });

    const parsed = parseDnsPacket(packet);
    expect(parsed).not.toBeNull();
    expect(parsed?.qr).toBe(1);
    expect(parsed?.aa).toBe(1);
    expect(parsed?.answers).toHaveLength(4);
    expect(parsed?.answers[0]).toMatchObject({
      type: DNS_TYPE.PTR,
      cacheFlush: false,
      target: "airbridge-mypc._airbridge._tcp.local",
    });
    expect(parsed?.answers[1]).toMatchObject({
      type: DNS_TYPE.SRV,
      cacheFlush: true,
      srv: { priority: 0, weight: 0, port: 8765, target: "mypc.local" },
    });
    expect(parsed?.answers[2]).toMatchObject({
      type: DNS_TYPE.TXT,
      cacheFlush: true,
      entries: ["txtvers=1", "version=1.5.0", "port=8765", "path=/"],
    });
    expect(parsed?.answers[3]).toMatchObject({
      type: DNS_TYPE.A,
      cacheFlush: true,
      address: "192.168.1.42",
    });

    // Kiểm tra giải mã compression pointer trong query có 2 question dùng chung hậu tố .local
    // Question 1 ở offset 12: [4]mypc [5]local [0] (12..23), trong đó [5]local nằm ở offset 17 (0x0011).
    // Question 2 nén hậu tố .local bằng con trỏ 0xc0 0x11: [3]abc [0xc0, 0x11].
    const header = Buffer.alloc(12);
    header.writeUInt16BE(2, 4); // qdcount = 2
    const q1 = Buffer.concat([encodeDnsName("mypc.local"), Buffer.from([0, 1, 0, 1])]);
    const q2 = Buffer.from([3, 0x61, 0x62, 0x63, 0xc0, 17, 0, 1, 0, 1]);
    const compressedQuery = Buffer.concat([header, q1, q2]);
    const decodedCompressed = parseDnsPacket(compressedQuery);
    expect(decodedCompressed).not.toBeNull();
    expect(decodedCompressed?.questions.map((q) => q.name)).toEqual(["mypc.local", "abc.local"]);
  });

  it("xử lý packet malformed an toàn (trả null, không bao giờ crash): cắt cụt, quá 9000 byte, pointer loop, count lớn", () => {
    const malformedCases: [string, Buffer][] = [
      ["rỗng", Buffer.alloc(0)],
      ["header thiếu byte", Buffer.alloc(11)],
      ["quá giới hạn kích thước", Buffer.alloc(MDNS_MAX_PACKET_BYTES + 1)],
      [
        "qdcount khổng lồ 5000",
        (() => {
          const b = Buffer.alloc(12);
          b.writeUInt16BE(5000, 4);
          return b;
        })(),
      ],
      [
        "pointer tự trỏ chính nó (vòng lặp vô hạn)",
        (() => {
          const b = Buffer.alloc(18);
          b.writeUInt16BE(1, 4);
          b[12] = 0xc0;
          b[13] = 0x0c; // trỏ về offset 12
          return b;
        })(),
      ],
      [
        "pointer vòng lặp 2 bước A <-> B",
        (() => {
          const b = Buffer.alloc(20);
          b.writeUInt16BE(1, 4);
          b[12] = 0xc0;
          b[13] = 0x0e; // -> 14
          b[14] = 0xc0;
          b[15] = 0x0c; // -> 12
          return b;
        })(),
      ],
      [
        "pointer vượt ngoài buffer",
        (() => {
          const b = Buffer.alloc(18);
          b.writeUInt16BE(1, 4);
          b[12] = 0xc0;
          b[13] = 0xff;
          return b;
        })(),
      ],
      [
        "nhãn khai báo dài hơn phần còn lại của buffer",
        (() => {
          const b = Buffer.alloc(16);
          b.writeUInt16BE(1, 4);
          b[12] = 50;
          return b;
        })(),
      ],
      [
        "bit tiền tố nhãn không hợp lệ (0x40)",
        (() => {
          const b = Buffer.alloc(18);
          b.writeUInt16BE(1, 4);
          b[12] = 0x41;
          return b;
        })(),
      ],
      [
        "bản ghi A có rdlength=3 sai chuẩn",
        (() => {
          const hdr = Buffer.alloc(12);
          hdr.writeUInt16BE(0x8400, 2);
          hdr.writeUInt16BE(1, 6); // ancount=1
          return Buffer.concat([
            hdr,
            encodeDnsName("bad.local"),
            Buffer.from([0, DNS_TYPE.A, 0, 1, 0, 0, 0, 60, 0, 3, 192, 168, 1]),
          ]);
        })(),
      ],
    ];

    for (const [label, buf] of malformedCases) {
      expect(parseDnsPacket(buf), label).toBeNull();
    }
    expect(decodeDnsName(Buffer.from([0xc0, 0x00]), 0)).toBeNull();
  });
});

describe("2) mDNS Responder — transport giả, trả lời A/PTR/SRV/TXT, tắt sạch & lỗi bind", () => {
  it("quảng bá ban đầu, trả lời A / PTR / SRV / TXT / QU / legacy unicast, bỏ qua gói rác, gửi goodbye TTL=0 khi tắt", async () => {
    const transport = new FakeMdnsTransport();
    const responder = new MdnsResponder({
      port: 8765,
      hostname: "May Tinh Nha.local",
      version: "1.5.0",
      getIp: () => "192.168.1.55",
      announceDelayMs: 0,
      membershipInterfaces: [],
      transportFactory: () => transport,
    });

    const started = await responder.start();
    expect(started).toMatchObject({
      ok: true,
      hostname: "may-tinh-nha.local",
      serviceType: MDNS_SERVICE_TYPE,
      serviceName: `airbridge-may-tinh-nha.${MDNS_SERVICE_TYPE}`,
    });
    expect(transport.boundPort).toBe(MDNS_PORT);
    expect(transport.memberships).toEqual([{ addr: MDNS_MULTICAST_ADDR, iface: undefined }]);
    expect(transport.multicastTtl).toBe(255);

    // Gói quảng bá khởi động (unsolicited announcement)
    expect(transport.sent).toHaveLength(1);
    const startupPkt = parseDnsPacket(transport.sent[0]!.buf);
    expect(startupPkt?.answers.map((r) => r.type).sort((a, b) => a - b)).toEqual([
      DNS_TYPE.A,
      DNS_TYPE.PTR,
      DNS_TYPE.TXT,
      DNS_TYPE.SRV,
    ]);

    // 1. Query A cho hostname.local (không phân biệt hoa/thường) -> trả A multicast
    transport.sent.length = 0;
    await responder.handleMessage(
      buildMdnsQuery([{ name: "MAY-TINH-NHA.LOCAL", type: DNS_TYPE.A }]),
      { address: "192.168.1.88", port: MDNS_PORT },
    );
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]!.address).toBe(MDNS_MULTICAST_ADDR);
    expect(transport.sent[0]!.port).toBe(MDNS_PORT);
    const aReply = parseDnsPacket(transport.sent[0]!.buf);
    expect(aReply?.answers).toHaveLength(1);
    expect(aReply?.answers[0]).toMatchObject({
      name: "may-tinh-nha.local",
      type: DNS_TYPE.A,
      address: "192.168.1.55",
      cacheFlush: true,
      ttl: 120,
    });

    // 2. Query PTR cho _airbridge._tcp.local -> trả PTR ở answers + SRV/TXT/A ở additionals
    transport.sent.length = 0;
    await responder.handleMessage(
      buildMdnsQuery([{ name: MDNS_SERVICE_TYPE, type: DNS_TYPE.PTR }]),
      { address: "192.168.1.88", port: MDNS_PORT },
    );
    expect(transport.sent).toHaveLength(1);
    const ptrReply = parseDnsPacket(transport.sent[0]!.buf);
    expect(ptrReply?.answers).toHaveLength(1);
    expect(ptrReply?.answers[0]).toMatchObject({
      type: DNS_TYPE.PTR,
      cacheFlush: false,
      target: `airbridge-may-tinh-nha.${MDNS_SERVICE_TYPE}`,
    });
    expect(ptrReply?.additionals.map((r) => r.type).sort((a, b) => a - b)).toEqual([
      DNS_TYPE.A,
      DNS_TYPE.TXT,
      DNS_TYPE.SRV,
    ]);
    const txtAdd = ptrReply?.additionals.find((r) => r.type === DNS_TYPE.TXT);
    expect(txtAdd?.entries).toContain("version=1.5.0");
    expect(txtAdd?.entries).toContain("port=8765");

    // 3. Query meta-service _services._dns-sd._udp.local -> trả PTR trỏ _airbridge._tcp.local
    transport.sent.length = 0;
    await responder.handleMessage(
      buildMdnsQuery([{ name: MDNS_SERVICES_ENUM_NAME, type: DNS_TYPE.PTR }]),
      { address: "192.168.1.88", port: MDNS_PORT },
    );
    const enumReply = parseDnsPacket(transport.sent[0]!.buf);
    expect(enumReply?.answers[0]).toMatchObject({
      type: DNS_TYPE.PTR,
      name: MDNS_SERVICES_ENUM_NAME,
      target: MDNS_SERVICE_TYPE,
    });

    // 4. Query SRV + TXT với cờ QU=true -> trả unicast về đúng IP/port nguồn
    transport.sent.length = 0;
    await responder.handleMessage(
      buildMdnsQuery([
        { name: `airbridge-may-tinh-nha.${MDNS_SERVICE_TYPE}`, type: DNS_TYPE.SRV, unicastResponse: true },
        { name: `airbridge-may-tinh-nha.${MDNS_SERVICE_TYPE}`, type: DNS_TYPE.TXT, unicastResponse: true },
      ]),
      { address: "192.168.1.77", port: MDNS_PORT },
    );
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]!.address).toBe("192.168.1.77");
    const srvTxtReply = parseDnsPacket(transport.sent[0]!.buf);
    expect(srvTxtReply?.answers.map((r) => r.type).sort((a, b) => a - b)).toEqual([
      DNS_TYPE.TXT,
      DNS_TYPE.SRV,
    ]);
    expect(srvTxtReply?.additionals.map((r) => r.type)).toEqual([DNS_TYPE.A]);

    // 5. Legacy unicast query (nguồn port khác 5353): echo ID + questions, TTL <= 10, không bật cacheFlush
    transport.sent.length = 0;
    await responder.handleMessage(
      buildMdnsQuery([{ name: "may-tinh-nha.local", type: DNS_TYPE.A, qclass: DNS_CLASS.IN }], 0x1234),
      { address: "192.168.1.66", port: 54321 },
    );
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]!.address).toBe("192.168.1.66");
    expect(transport.sent[0]!.port).toBe(54321);
    const legacyReply = parseDnsPacket(transport.sent[0]!.buf);
    expect(legacyReply?.id).toBe(0x1234);
    expect(legacyReply?.questions).toHaveLength(1);
    expect(legacyReply?.answers[0]?.cacheFlush).toBe(false);
    expect(legacyReply?.answers[0]?.ttl).toBeLessThanOrEqual(10);

    // 6. Gói malformed, response từ máy khác, hoặc hostname lạ -> bỏ qua an toàn, không crash
    transport.sent.length = 0;
    await responder.handleMessage(Buffer.from([0, 1, 2]), { address: "192.168.1.88", port: MDNS_PORT });
    await responder.handleMessage(Buffer.alloc(MDNS_MAX_PACKET_BYTES + 10), {
      address: "192.168.1.88",
      port: MDNS_PORT,
    });
    await responder.handleMessage(
      buildMdnsQuery([{ name: "may-khac.local", type: DNS_TYPE.A }]),
      { address: "192.168.1.88", port: MDNS_PORT },
    );
    expect(transport.sent).toHaveLength(0);
    expect(responder.malformedCount).toBe(2);

    // 7. Không quảng bá 127.0.0.1 (loopback) trong bản ghi A để tránh iPhone tự nối về chính mình
    const loopbackTransport = new FakeMdnsTransport();
    const loopbackResponder = new MdnsResponder({
      port: 8765,
      hostname: "loopback-only",
      getIp: () => "127.0.0.1",
      announceDelayMs: 0,
      membershipInterfaces: [],
      transportFactory: () => loopbackTransport,
    });
    await loopbackResponder.start();
    loopbackTransport.sent.length = 0;
    await loopbackResponder.handleMessage(
      buildMdnsQuery([{ name: "loopback-only.local", type: DNS_TYPE.A }]),
      { address: "192.168.1.88", port: MDNS_PORT },
    );
    expect(loopbackTransport.sent).toHaveLength(0);
    await loopbackResponder.stop();

    // 8. Tắt sạch -> gửi gói goodbye TTL=0, dropMembership và đóng socket (idempotent)
    transport.sent.length = 0;
    await responder.stop();
    expect(responder.isActive).toBe(false);
    expect(transport.closed).toBe(true);
    expect(transport.droppedMemberships).toHaveLength(1);
    expect(transport.sent).toHaveLength(1);
    const goodbye = parseDnsPacket(transport.sent[0]!.buf);
    expect(goodbye?.answers.every((r) => r.ttl === 0)).toBe(true);
    await responder.stop(); // gọi lần 2 không lỗi
  });

  it("lỗi bind cổng 5353 (EADDRINUSE/EACCES) trả ok:false, đóng socket gọn và không làm sập server", async () => {
    const busyTransport = new FakeMdnsTransport();
    const err = Object.assign(new Error("bind EADDRINUSE 0.0.0.0:5353"), { code: "EADDRINUSE" });
    busyTransport.failBindError = err;

    const responder = new MdnsResponder({
      port: 8765,
      hostname: "test-host",
      getIp: () => "192.168.1.10",
      transportFactory: () => busyTransport,
    });
    const res = await responder.start();
    expect(res.ok).toBe(false);
    expect(res.error).toContain("5353");
    expect(responder.isActive).toBe(false);
    expect(busyTransport.closed).toBe(true);

    // Tích hợp vào createApp: khi cổng 5353 bận, app vẫn chạy bình thường bằng IP LAN!
    const appTransport = new FakeMdnsTransport();
    appTransport.failBindError = Object.assign(new Error("permission denied"), { code: "EACCES" });
    const logs = createMemoryLogStream();
    ctx = await makePairedApp({
      adapter: new PosixAdapter("linux"),
      autoStartMdns: true,
      mdnsHostname: "My Windows PC",
      mdnsGetIp: () => "192.168.1.25",
      mdnsTransportFactory: () => appTransport,
      logStream: logs.stream,
    });
    const health = await request(ctx.app.server).get("/api/health");
    expect(health.status).toBe(200);
    const st = await request(ctx.app.server).get("/api/status");
    expect(st.status).toBe(200);
    expect(st.body.data.lanUrl).toMatch(/^http:\/\//);
    expect(st.body.data.mdns).toMatchObject({
      enabled: true,
      active: false,
      hostname: "my-windows-pc.local",
    });
    expect(st.body.data.mdns.error).toContain("5353");
    expect(logs.raw()).toContain("mdns.start_failed");
  });

  it("tích hợp createApp: bật/tắt mdnsEnabled trong Cài đặt nâng cao khởi động/dừng mDNS tức thì và chấp nhận Host .local", async () => {
    const createdTransports: FakeMdnsTransport[] = [];
    ctx = await makePairedApp({
      adapter: new PosixAdapter("linux"),
      autoStartMdns: true,
      mdnsHostname: "Máy Văn Phòng",
      mdnsGetIp: () => "192.168.1.33",
      mdnsTransportFactory: () => {
        const t = new FakeMdnsTransport();
        createdTransports.push(t);
        return t;
      },
    });

    // Mặc định mdnsEnabled=true -> khởi động ngay
    expect(createdTransports).toHaveLength(1);
    expect(createdTransports[0]!.boundPort).toBe(MDNS_PORT);

    const statusOn = await request(ctx.app.server).get("/api/status").set(ctx.auth);
    expect(statusOn.status).toBe(200);
    expect(statusOn.body.data.localUrl).toBe("http://may-van-phong.local:8765");
    expect(statusOn.body.data.mdns).toMatchObject({
      enabled: true,
      active: true,
      hostname: "may-van-phong.local",
      serviceType: MDNS_SERVICE_TYPE,
    });

    // Host: may-van-phong.local:8765 trên localhost KHÔNG bị chặn DNS rebinding (200)
    const viaLocalHost = await ctx.app.inject({
      method: "GET",
      url: "/api/status",
      headers: { host: "may-van-phong.local:8765" },
    });
    expect(viaLocalHost.statusCode).toBe(200);

    // POST /api/pairing/create trả cả pairUrl (IP) lẫn localUrl/localPairUrl (.local)
    const pairRes = await request(ctx.app.server).post("/api/pairing/create").send({});
    expect(pairRes.status).toBe(200);
    expect(pairRes.body.data.localUrl).toBe("http://may-van-phong.local:8765");
    expect(pairRes.body.data.localPairUrl).toMatch(/^http:\/\/may-van-phong\.local:8765\/\?pair=\d{6}$/);

    // Tắt mDNS qua PUT /api/settings -> gửi goodbye + đóng transport + bỏ localUrl
    const turnOff = await request(ctx.app.server)
      .put("/api/settings")
      .send({ mdnsEnabled: false });
    expect(turnOff.status).toBe(200);
    expect(turnOff.body.data.settings.mdnsEnabled).toBe(false);
    expect(turnOff.body.data.mdns.active).toBe(false);
    expect(turnOff.body.data.localUrl).toBeUndefined();
    expect(createdTransports[0]!.closed).toBe(true);

    // Bật lại -> tạo transport mới & hoạt động lại
    const turnOn = await request(ctx.app.server)
      .put("/api/settings")
      .send({ mdnsEnabled: true });
    expect(turnOn.status).toBe(200);
    expect(turnOn.body.data.mdns.active).toBe(true);
    expect(turnOn.body.data.localUrl).toBe("http://may-van-phong.local:8765");
    expect(createdTransports).toHaveLength(2);
    expect(createdTransports[1]!.closed).toBe(false);

    // Đóng server -> tự dọn sạch transport mDNS hiện hành
    await ctx.cleanup();
    ctx = null;
    expect(createdTransports[1]!.closed).toBe(true);
  });

  it("lỗi gửi multicast EPERM (khởi động & runtime) hạ mdnsActive=false trung thực, báo lỗi & rơi về IP LAN", async () => {
    // 1) Bind + addMembership thành công nhưng sendAnnouncement gặp EPERM -> start() PHẢI trả ok:false và active:false!
    const epermTransport = new FakeMdnsTransport();
    epermTransport.failSendError = Object.assign(new Error("send EPERM 224.0.0.251:5353"), {
      code: "EPERM",
    });

    const responder = new MdnsResponder({
      port: 8765,
      hostname: "blocked-multicast",
      getIp: () => "192.168.1.40",
      announceDelayMs: 0,
      membershipInterfaces: [],
      transportFactory: () => epermTransport,
    });
    const startRes = await responder.start();
    expect(startRes.ok).toBe(false);
    expect(startRes.error).toContain("EPERM");
    expect(responder.isActive).toBe(false);
    expect(epermTransport.closed).toBe(true);

    // Tích hợp vào createApp: khi send EPERM, /api/status báo mdns.active=false + error + KHÔNG phát localUrl giả
    const appStartEpermTransport = new FakeMdnsTransport();
    appStartEpermTransport.failSendError = Object.assign(new Error("send EPERM 224.0.0.251:5353"), {
      code: "EPERM",
    });
    ctx = await makePairedApp({
      adapter: new PosixAdapter("linux"),
      autoStartMdns: true,
      mdnsHostname: "Office PC",
      mdnsGetIp: () => "192.168.1.41",
      mdnsTransportFactory: () => appStartEpermTransport,
    });
    const stStartFail = await request(ctx.app.server).get("/api/status");
    expect(stStartFail.status).toBe(200);
    expect(stStartFail.body.data.lanUrl).toMatch(/^http:\/\//);
    expect(stStartFail.body.data.localUrl).toBeUndefined();
    expect(stStartFail.body.data.mdns).toMatchObject({
      enabled: true,
      active: false,
      hostname: "office-pc.local",
    });
    expect(stStartFail.body.data.mdns.error).toContain("EPERM");
    await ctx.cleanup();
    ctx = null;

    // 2) Runtime error: ban đầu active=true, sau đó multicast send gặp EPERM -> tự hạ mdnsActive=false trung thực!
    const runtimeTransport = new FakeMdnsTransport();
    const logs = createMemoryLogStream();
    ctx = await makePairedApp({
      adapter: new PosixAdapter("linux"),
      autoStartMdns: true,
      mdnsHostname: "Runtime PC",
      mdnsGetIp: () => "192.168.1.42",
      mdnsTransportFactory: () => runtimeTransport,
      logStream: logs.stream,
    });
    const stBefore = await request(ctx.app.server).get("/api/status");
    expect(stBefore.body.data.mdns.active).toBe(true);
    expect(stBefore.body.data.localUrl).toBe("http://runtime-pc.local:8765");

    // Giả lập tường lửa/OS chặn gửi multicast EPERM giữa chừng
    runtimeTransport.failSendError = Object.assign(new Error("send EPERM 224.0.0.251:5353"), {
      code: "EPERM",
    });
    runtimeTransport.emitIncoming(
      buildMdnsQuery([{ name: "runtime-pc.local", type: DNS_TYPE.A }]),
      { address: "192.168.1.99", port: MDNS_PORT },
    );
    await new Promise((r) => setTimeout(r, 30));

    const stAfter = await request(ctx.app.server).get("/api/status");
    expect(stAfter.body.data.mdns.active).toBe(false);
    expect(stAfter.body.data.mdns.error).toContain("EPERM");
    expect(stAfter.body.data.localUrl).toBeUndefined();
    expect(runtimeTransport.closed).toBe(true);
    expect(logs.raw()).toContain("mdns.degraded");
  });

  it("probe & phát hiện trùng hostname đổi hậu tố -2/-3 an toàn, đồng bộ trạng thái app và Host .local", async () => {
    expect(buildMdnsIdentityWithSuffix("a".repeat(63), 2).label.length).toBeLessThanOrEqual(63);
    expect(buildMdnsIdentityWithSuffix("a".repeat(63), 2).label.endsWith("-2")).toBe(true);

    // 1) Xung đột trong pha probe -> tự đổi sang -2 trước khi quảng bá
    const probeTransport = new FakeMdnsTransport();
    let probeConflictSent = false;
    probeTransport.onSendHook = (buf) => {
      const pkt = parseDnsPacket(buf);
      if (pkt && pkt.qr === 0 && !probeConflictSent) {
        probeConflictSent = true;
        // Máy khác trên LAN phản hồi đang sở hữu dup-pc.local với IP khác
        const conflictResp = buildDnsPacket({
          id: 0,
          flags: 0x8400,
          answers: [
            {
              type: DNS_TYPE.A,
              name: "dup-pc.local",
              ttl: 120,
              cacheFlush: true,
              address: "192.168.1.99",
            },
          ],
        });
        setTimeout(() => {
          probeTransport.emitIncoming(conflictResp, { address: "192.168.1.99", port: MDNS_PORT });
        }, 5);
      }
    };

    ctx = await makePairedApp({
      adapter: new PosixAdapter("linux"),
      autoStartMdns: true,
      mdnsHostname: "dup-pc",
      mdnsProbeDelayMs: 40,
      mdnsGetIp: () => "192.168.1.50",
      mdnsTransportFactory: () => probeTransport,
    });

    const st2 = await request(ctx.app.server).get("/api/status");
    expect(st2.body.data.mdns.active).toBe(true);
    expect(st2.body.data.mdns.hostname).toBe("dup-pc-2.local");
    expect(st2.body.data.mdns.serviceName).toBe(`airbridge-dup-pc-2.${MDNS_SERVICE_TYPE}`);
    expect(st2.body.data.localUrl).toBe("http://dup-pc-2.local:8765");

    // Host mới dup-pc-2.local phải được chấp nhận trên localhost
    const hostCheck2 = await ctx.app.inject({
      method: "GET",
      url: "/api/status",
      headers: { host: "dup-pc-2.local:8765" },
    });
    expect(hostCheck2.statusCode).toBe(200);

    // 2) Phản hồi cùng IP của chính mình hoặc goodbye TTL=0 KHÔNG gây đổi tên nhầm
    probeTransport.emitIncoming(
      buildDnsPacket({
        id: 0,
        flags: 0x8400,
        answers: [
          { type: DNS_TYPE.A, name: "dup-pc-2.local", ttl: 120, cacheFlush: true, address: "192.168.1.50" },
          { type: DNS_TYPE.A, name: "dup-pc-2.local", ttl: 0, cacheFlush: true, address: "192.168.1.77" },
        ],
      }),
      { address: "192.168.1.77", port: MDNS_PORT },
    );
    await new Promise((r) => setTimeout(r, 20));
    expect((await request(ctx.app.server).get("/api/status")).body.data.mdns.hostname).toBe("dup-pc-2.local");

    // 3) Xung đột khi đang chạy (steady-state) -> tự đổi tiếp sang -3 và quảng bá tên mới
    probeTransport.emitIncoming(
      buildDnsPacket({
        id: 0,
        flags: 0x8400,
        answers: [
          { type: DNS_TYPE.A, name: "dup-pc-2.local", ttl: 120, cacheFlush: true, address: "192.168.1.88" },
        ],
      }),
      { address: "192.168.1.88", port: MDNS_PORT },
    );
    await new Promise((r) => setTimeout(r, 20));
    const st3 = await request(ctx.app.server).get("/api/status");
    expect(st3.body.data.mdns.hostname).toBe("dup-pc-3.local");
    expect(st3.body.data.localUrl).toBe("http://dup-pc-3.local:8765");
  });

  it("rate-limit response (RFC 6762 §6), known-answer suppression (§7.1) và legacy unicast chỉ trả lời LAN/private", async () => {
    // 1) Kiểm tra bộ lọc IP LAN/private
    expect(isLanOrPrivateIpv4("192.168.1.10")).toBe(true);
    expect(isLanOrPrivateIpv4("10.0.0.5")).toBe(true);
    expect(isLanOrPrivateIpv4("172.16.0.1")).toBe(true);
    expect(isLanOrPrivateIpv4("172.31.255.254")).toBe(true);
    expect(isLanOrPrivateIpv4("169.254.10.20")).toBe(true);
    expect(isLanOrPrivateIpv4("::ffff:192.168.1.20")).toBe(true);
    expect(isLanOrPrivateIpv4("8.8.8.8")).toBe(false);
    expect(isLanOrPrivateIpv4("1.1.1.1")).toBe(false);
    expect(isLanOrPrivateIpv4("172.32.0.1")).toBe(false);
    expect(isLanOrPrivateIpv4("100.64.0.1")).toBe(false);
    expect(isLanOrPrivateIpv4("203.0.113.5")).toBe(false);
    expect(isLanOrPrivateIpv4("224.0.0.251")).toBe(false);
    expect(isLanOrPrivateIpv4("127.0.0.1")).toBe(false);
    expect(isLanOrPrivateIpv4("127.0.0.1", true)).toBe(true);

    let fakeNow = 10_000;
    const transport = new FakeMdnsTransport();
    const responder = new MdnsResponder({
      port: 8765,
      hostname: "rate-pc",
      getIp: () => "192.168.1.55",
      announceDelayMs: 0,
      multicastMinIntervalMs: 1000,
      unicastRateLimitMax: 2,
      unicastRateWindowMs: 1000,
      now: () => fakeNow,
      membershipInterfaces: [],
      transportFactory: () => transport,
    });
    await responder.start();
    transport.sent.length = 0;

    // 2) Known-answer suppression: TTL >= 60 (50% của 120) -> bỏ qua không trả lời
    const queryWithFreshKa = buildMdnsQuery(
      [{ name: "rate-pc.local", type: DNS_TYPE.A }],
      0,
      [{ type: DNS_TYPE.A, name: "rate-pc.local", ttl: 80, cacheFlush: false, address: "192.168.1.55" }],
    );
    await responder.handleMessage(queryWithFreshKa, { address: "192.168.1.70", port: MDNS_PORT });
    expect(transport.sent).toHaveLength(0);

    // Known-answer TTL < 50% (vd 30 < 60) -> PHẢI trả lời để client làm mới cache
    const queryWithStaleKa = buildMdnsQuery(
      [{ name: "rate-pc.local", type: DNS_TYPE.A }],
      0,
      [{ type: DNS_TYPE.A, name: "rate-pc.local", ttl: 30, cacheFlush: false, address: "192.168.1.55" }],
    );
    await responder.handleMessage(queryWithStaleKa, { address: "192.168.1.70", port: MDNS_PORT });
    expect(transport.sent).toHaveLength(1);

    // 3) Multicast rate-limit: lặp lại cùng query A trong vòng < 1000ms -> bị chặn
    fakeNow += 500;
    await responder.handleMessage(
      buildMdnsQuery([{ name: "rate-pc.local", type: DNS_TYPE.A }]),
      { address: "192.168.1.71", port: MDNS_PORT },
    );
    expect(transport.sent).toHaveLength(1);

    // Qua 1000ms -> trả lời lại bình thường
    fakeNow += 600;
    await responder.handleMessage(
      buildMdnsQuery([{ name: "rate-pc.local", type: DNS_TYPE.A }]),
      { address: "192.168.1.71", port: MDNS_PORT },
    );
    expect(transport.sent).toHaveLength(2);

    // 4) Legacy unicast & QU từ IP công cộng -> TUYỆT ĐỐI không trả lời (chống DNS amplification)
    transport.sent.length = 0;
    await responder.handleMessage(
      buildMdnsQuery([{ name: "rate-pc.local", type: DNS_TYPE.A }], 0x4242),
      { address: "8.8.8.8", port: 54321 },
    );
    await responder.handleMessage(
      buildMdnsQuery([{ name: "rate-pc.local", type: DNS_TYPE.A, unicastResponse: true }]),
      { address: "203.0.113.9", port: MDNS_PORT },
    );
    expect(transport.sent).toHaveLength(0);

    // 5) Legacy unicast từ IP LAN hoạt động bình thường nhưng bị giới hạn tốc độ theo IP (2/1000ms)
    for (let i = 0; i < 4; i += 1) {
      await responder.handleMessage(
        buildMdnsQuery([{ name: "rate-pc.local", type: DNS_TYPE.A }], 0x1000 + i),
        { address: "192.168.1.88", port: 54321 },
      );
    }
    expect(transport.sent).toHaveLength(2);
    expect(transport.sent[0]!.address).toBe("192.168.1.88");
    await responder.stop();
  });
});

describe("3) Tắt / khởi động lại PC từ xa — allowlist cố định, auth, rate limit 1/60s & audit log (100% mock)", () => {
  it("WindowsAdapter, Linux/macOS PosixAdapter dùng đúng lệnh execFile allowlist cố định (Linux chỉ shutdown hẹn giờ) và lỗi trung thực", async () => {
    // 1. Windows: shutdown.exe /s /t 30, /r /t 30, /a (trả delaySec=30, cancellable=true)
    const winCalls: { file: string; args: string[] }[] = [];
    const winRunner: ExecFileRunner = async (file, args) => {
      winCalls.push({ file, args });
      return { stdout: "" };
    };
    const winAdapter = new WindowsAdapter(winRunner);
    expect(await winAdapter.remote({ action: "power-shutdown" })).toMatchObject({
      ok: true,
      delaySec: 30,
      cancellable: true,
    });
    expect(await winAdapter.remote({ action: "power-restart" })).toMatchObject({
      ok: true,
      delaySec: 30,
      cancellable: true,
    });
    expect(await winAdapter.remote({ action: "power-cancel-shutdown" })).toMatchObject({
      ok: true,
      delaySec: 0,
      cancellable: false,
    });
    expect(winCalls).toEqual([
      { file: "shutdown.exe", args: ["/s", "/t", "30"] },
      { file: "shutdown.exe", args: ["/r", "/t", "30"] },
      { file: "shutdown.exe", args: ["/a"] },
    ]);

    // Windows /a khi không có lịch tắt (exit code 1116) -> báo lỗi dễ hiểu
    const win1116 = new WindowsAdapter(async () => {
      throw Object.assign(new Error("Unable to abort the system shutdown"), { code: 1116 });
    });
    const noPending = await win1116.remote({ action: "power-cancel-shutdown" });
    expect(noPending.ok).toBe(false);
    expect(noPending.error).toContain("không có lịch tắt");

    // 2. Linux: CHỈ dùng shutdown hẹn giờ (-h +1 / -r +1 / -c); khi thiếu shutdown (ENOENT) trả unsupported trung thực,
    //    KHÔNG fallback sang systemctl poweroff tức thì (tránh tắt ngay không hủy được trái với UI đếm ngược).
    const linuxCalls: { file: string; args: string[] }[] = [];
    const linuxAdapter = new PosixAdapter("linux", async (file, args) => {
      linuxCalls.push({ file, args });
      return { stdout: "" };
    });
    expect(await linuxAdapter.remote({ action: "power-shutdown" })).toMatchObject({
      ok: true,
      delaySec: 60,
      cancellable: true,
    });
    expect(await linuxAdapter.remote({ action: "power-restart" })).toMatchObject({
      ok: true,
      delaySec: 60,
      cancellable: true,
    });
    expect(await linuxAdapter.remote({ action: "power-cancel-shutdown" })).toMatchObject({
      ok: true,
      delaySec: 0,
      cancellable: false,
    });
    expect(linuxCalls).toEqual([
      { file: "shutdown", args: ["-h", "+1"] },
      { file: "shutdown", args: ["-r", "+1"] },
      { file: "shutdown", args: ["-c"] },
    ]);

    const missingShutdownCalls: { file: string; args: string[] }[] = [];
    const linuxNoShutdown = new PosixAdapter("linux", async (file, args) => {
      missingShutdownCalls.push({ file, args });
      throw Object.assign(new Error("spawn shutdown ENOENT"), { code: "ENOENT" });
    });
    expect(await linuxNoShutdown.remote({ action: "power-shutdown" })).toMatchObject({
      ok: false,
      unsupported: true,
    });
    expect(missingShutdownCalls).toEqual([{ file: "shutdown", args: ["-h", "+1"] }]);

    // 3. macOS: osascript args cố định cho shutdown/restart (delaySec=0, cancellable=false), cancel trả unsupported
    const macCalls: { file: string; args: string[] }[] = [];
    const macAdapter = new PosixAdapter("darwin", async (file, args) => {
      macCalls.push({ file, args });
      return { stdout: "" };
    });
    expect(macAdapter.supportsPowerControl).toBe(true);
    expect(macAdapter.supportsPowerCancel).toBe(false);
    expect(await macAdapter.remote({ action: "power-shutdown" })).toMatchObject({
      ok: true,
      delaySec: 0,
      cancellable: false,
    });
    expect(await macAdapter.remote({ action: "power-restart" })).toMatchObject({
      ok: true,
      delaySec: 0,
      cancellable: false,
    });
    expect(await macAdapter.remote({ action: "power-cancel-shutdown" })).toMatchObject({
      ok: false,
      unsupported: true,
    });
    expect(macCalls).toEqual([
      { file: "osascript", args: ["-e", 'tell application "System Events" to shut down'] },
      { file: "osascript", args: ["-e", 'tell application "System Events" to restart'] },
    ]);

    // 4. Nền tảng không hỗ trợ & lỗi thiếu quyền trả kết quả trung thực
    expect(getPowerCommandSpec("freebsd", "power-shutdown")).toBeNull();
    const unsupportedRes = await executePowerAction("freebsd", "power-shutdown", async () => {
      throw new Error("should never run");
    });
    expect(unsupportedRes).toMatchObject({ ok: false, unsupported: true });

    const permDeniedRes = await executePowerAction("linux", "power-shutdown", async () => {
      throw Object.assign(new Error("Interactive authentication required."), { code: 1 });
    });
    expect(permDeniedRes).toMatchObject({ ok: false, permissionDenied: true });
  });

  it("HTTP /api/remote: chặn chưa ghép (401), khách (403), remote tắt (403), tham số thừa/shell (400), rate limit 1/60s (429) nhưng cho phép hủy ngay, audit log sạch", async () => {
    const logs = createMemoryLogStream();
    ctx = await makePairedApp({ logStream: logs.stream });
    const device2 = await pairDevice(ctx.app, "iPad phu");

    // 1. Chưa ghép -> 401
    expect(
      (await request(ctx.app.server).post("/api/remote").send({ action: "power-shutdown" })).status,
    ).toBe(401);

    // 2. Khách -> 403
    const guest = await request(ctx.app.server)
      .post("/api/guest/sessions")
      .send({ label: "Khách thử tắt máy" });
    const guestToken = guest.body.data.token as string;
    expect(
      (
        await request(ctx.app.server)
          .post("/api/remote")
          .set("X-Guest-Token", guestToken)
          .send({ action: "power-shutdown" })
      ).status,
    ).toBe(403);

    // 3. Đã ghép nhưng remoteEnabled=false (mặc định) -> 403
    expect(
      (
        await request(ctx.app.server)
          .post("/api/remote")
          .set(ctx.auth)
          .send({ action: "power-shutdown" })
      ).status,
    ).toBe(403);

    // Bật remote
    await request(ctx.app.server).put("/api/settings").send({ remoteEnabled: true });

    // 4. Chặn tham số thừa / shell injection -> 400 (KHÔNG gọi adapter)
    const rejectedPayloads: unknown[] = [
      { action: "power-shutdown", delay: 0 },
      { action: "power-shutdown", args: ["/f", "/t", "0"] },
      { action: "power-restart", command: "rm -rf /" },
      { action: "power-cancel-shutdown", extra: true },
      { action: "power-shutdown; calc.exe" },
      { action: "shutdown /s /t 0" },
    ];
    for (const bad of rejectedPayloads) {
      expect(parseRemoteCommand(bad).ok, JSON.stringify(bad)).toBe(false);
      const res = await request(ctx.app.server)
        .post("/api/remote")
        .set(ctx.auth)
        .send(bad as Record<string, unknown>);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(ctx.adapter.remoteActions).toEqual([]);

    // 5. Gửi power-shutdown lần 1 -> 200; gửi lại ngay (kể cả từ thiết bị thứ 2) -> 429 + Retry-After!
    const first = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-shutdown" });
    expect(first.status).toBe(200);

    const secondSameDevice = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-restart" });
    expect(secondSameDevice.status).toBe(429);
    expect(Number(secondSameDevice.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    const secondOtherDevice = await request(ctx.app.server)
      .post("/api/remote")
      .set(device2.auth)
      .send({ action: "power-shutdown" });
    expect(secondOtherDevice.status).toBe(429);

    // 6. Nút Hủy tắt máy KHÔNG bị khóa bởi bucket shutdown/restart -> 200 ngay lập tức!
    const cancelNow = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-cancel-shutdown" });
    expect(cancelNow.status).toBe(200);

    // 7. Audit log ghi nhận đầy đủ nhưng tuyệt đối KHÔNG lộ token hay thông tin nhạy cảm
    const audit = await request(ctx.app.server).get("/api/remote/audit");
    expect(audit.status).toBe(200);
    const actionsLogged = (audit.body.data.entries as { action: string }[]).map((e) => e.action);
    expect(actionsLogged).toEqual(["power-cancel-shutdown", "power-shutdown"]);
    expect(JSON.stringify(audit.body)).not.toContain(ctx.token);
    expect(logs.raw()).toContain("power-shutdown");
    expect(logs.raw()).not.toContain(ctx.token);
    expect(logs.raw()).not.toContain(device2.token);

    // 8. Kiểm tra lỗi thiếu quyền (403) và không hỗ trợ (501) đi qua /api/remote trung thực
    ctx.adapter.remoteResultOverride = (cmd) => {
      if (cmd.action === "power-cancel-shutdown") {
        return { ok: false, unsupported: true, error: "Hủy tắt máy chưa được hỗ trợ trên macOS" };
      }
      return null;
    };
    const unsupRes = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-cancel-shutdown" });
    expect(unsupRes.status).toBe(501);
    expect(unsupRes.body.unsupported).toBe(true);

    ctx.adapter.remoteResultOverride = () => ({
      ok: false,
      permissionDenied: true,
      error: "Không đủ quyền hệ thống",
    });
    const permRes = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-cancel-shutdown" });
    expect(permRes.status).toBe(403);
    expect(permRes.body.permissionDenied).toBe(true);
  });

  it("rate-limit power KHÔNG tính lần thất bại thiếu quyền (403) hoặc không hỗ trợ (501), nhưng vẫn khóa 1/60s sau lần thành công", async () => {
    ctx = await makePairedApp();
    await request(ctx.app.server).put("/api/settings").send({ remoteEnabled: true });

    // 1) Lần đầu thiếu quyền -> 403, KHÔNG tiêu hao lượt 1/60s
    ctx.adapter.remoteResultOverride = () => ({
      ok: false,
      permissionDenied: true,
      error: "Không đủ quyền hệ thống",
    });
    const denied1 = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-shutdown" });
    expect(denied1.status).toBe(403);
    expect(denied1.body.permissionDenied).toBe(true);

    // 2) Lần kế tiếp thiếu lệnh hỗ trợ -> 501, vẫn KHÔNG tiêu hao lượt 1/60s
    ctx.adapter.remoteResultOverride = () => ({
      ok: false,
      unsupported: true,
      error: "Thiếu lệnh shutdown hẹn giờ",
    });
    const unsup1 = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-shutdown" });
    expect(unsup1.status).toBe(501);
    expect(unsup1.body.unsupported).toBe(true);

    // 3) Sau khi có quyền -> thực thi ngay (200) kèm delaySec/cancellable thực tế
    ctx.adapter.remoteResultOverride = () => ({
      ok: true,
      delaySec: 30,
      cancellable: true,
      note: "Đã hẹn tắt máy sau 30 giây",
    });
    const okRes = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-shutdown" });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data).toMatchObject({ delaySec: 30, cancellable: true });

    // 4) Ngay sau lần thành công -> bị khóa 429 trong cửa sổ 60 giây!
    const rateLimited = await request(ctx.app.server)
      .post("/api/remote")
      .set(ctx.auth)
      .send({ action: "power-restart" });
    expect(rateLimited.status).toBe(429);
  });

  it("RemoteRateLimiter: cho phép lệnh nguồn mới sau khi hết cửa sổ 60 giây và hỗ trợ refund", () => {
    const limiter = new RemoteRateLimiter();
    const t0 = 1_700_000_000_000;
    const first = limiter.check("dev-1", "power-shutdown", t0);
    expect(first.allowed).toBe(true);
    if (first.allowed) {
      // Refund trả lại lượt ngay lập tức
      limiter.refund(first.key, first.timestamp);
    }
    expect(limiter.check("dev-1", "power-shutdown", t0 + 100).allowed).toBe(true);
    const blocked = limiter.check("dev-1", "power-restart", t0 + 59_000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.bucket).toBe("pwr");
      expect(blocked.retryAfterMs).toBeGreaterThanOrEqual(900);
    }
    // Hủy tắt máy trong cùng cửa sổ vẫn được phép
    expect(limiter.check("dev-1", "power-cancel-shutdown", t0 + 5_000).allowed).toBe(true);
    // Sau 60 giây -> cho phép lệnh nguồn tiếp theo
    expect(limiter.check("dev-2", "power-restart", t0 + 60_101).allowed).toBe(true);
  });
});
