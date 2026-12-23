// mDNS / DNS-SD responder thuần Node.js (0 dependency, RFC 6762 + RFC 6763 + RFC 1035).
// Quảng bá <ten-may>.local (A) + dịch vụ _airbridge._tcp.local (PTR/SRV/TXT chứa version & port)
// qua UDP multicast 224.0.0.251:5353 để iPhone mở AirBridge không cần nhớ IP LAN.
// - Tách transport (MdnsTransport) để unit test bằng socket giả mà không cần multicast thật trong CI.
// - Xử lý gói tin malformed an toàn (giới hạn kích thước, chống vòng lặp nén tên DNS, không crash).
// - Lỗi bind cổng 5353 (bận/không quyền) chỉ ghi nhận trạng thái & tiếp tục chạy bằng IP LAN.
import dgram from "node:dgram";
import os from "node:os";
import type { MdnsStatus } from "@airbridge/shared";
import { AIRBRIDGE_VERSION } from "@airbridge/shared";

export const MDNS_MULTICAST_ADDR = "224.0.0.251";
export const MDNS_PORT = 5353;
export const MDNS_SERVICE_TYPE = "_airbridge._tcp.local";
export const MDNS_SERVICES_ENUM_NAME = "_services._dns-sd._udp.local";
/** RFC 6762 §17: giới hạn tối đa kích thước gói mDNS để tránh tốn CPU/RAM từ gói rác. */
export const MDNS_MAX_PACKET_BYTES = 9000;
export const MDNS_DEFAULT_TTL = 120;
export const MDNS_LEGACY_UNICAST_MAX_TTL = 10;

const MAX_DNS_TOTAL_RECORDS = 256;
const MAX_DNS_POINTER_JUMPS = 16;
const MAX_DNS_LABELS = 128;
const MAX_DNS_NAME_WIRE_BYTES = 255;
const MAX_DNS_LABEL_BYTES = 63;
const MAX_CONFLICT_RENAMES = 20;
const MAX_PROBE_ATTEMPTS = 5;
const DEFAULT_MULTICAST_MIN_INTERVAL_MS = 1000;
const DEFAULT_UNICAST_RATE_LIMIT_MAX = 20;
const DEFAULT_UNICAST_RATE_WINDOW_MS = 1000;

export const DNS_TYPE = {
  A: 1,
  PTR: 12,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  ANY: 255,
} as const;

export const DNS_CLASS = {
  IN: 1,
  ANY: 255,
} as const;

export const DNS_CLASS_CACHE_FLUSH = 0x8000;
export const DNS_CLASS_QU = 0x8000;

export interface DnsQuestion {
  name: string;
  type: number;
  qclass: number;
  unicastResponse: boolean;
}

export type DnsRecord =
  | {
      type: typeof DNS_TYPE.A;
      name: string;
      ttl: number;
      cacheFlush: boolean;
      address: string;
    }
  | {
      type: typeof DNS_TYPE.PTR;
      name: string;
      ttl: number;
      cacheFlush: boolean;
      target: string;
    }
  | {
      type: typeof DNS_TYPE.TXT;
      name: string;
      ttl: number;
      cacheFlush: boolean;
      entries: string[];
    }
  | {
      type: typeof DNS_TYPE.SRV;
      name: string;
      ttl: number;
      cacheFlush: boolean;
      priority: number;
      weight: number;
      port: number;
      target: string;
    };

export interface ParsedDnsRecord {
  name: string;
  type: number;
  rclass: number;
  cacheFlush: boolean;
  ttl: number;
  rdata: Buffer;
  address?: string;
  target?: string;
  entries?: string[];
  srv?: {
    priority: number;
    weight: number;
    port: number;
    target: string;
  };
}

export interface ParsedDnsPacket {
  id: number;
  flags: number;
  qr: number;
  opcode: number;
  aa: number;
  tc: number;
  rcode: number;
  questions: DnsQuestion[];
  answers: ParsedDnsRecord[];
  authorities: ParsedDnsRecord[];
  additionals: ParsedDnsRecord[];
}

export interface DnsPacketToBuild {
  id?: number;
  flags?: number;
  questions?: readonly DnsQuestion[];
  answers?: readonly DnsRecord[];
  authorities?: readonly DnsRecord[];
  additionals?: readonly DnsRecord[];
}

export interface MdnsRemoteInfo {
  address: string;
  port: number;
}

export interface MdnsTransport {
  onMessage(handler: (msg: Buffer, rinfo: MdnsRemoteInfo) => void): void;
  onError(handler: (err: Error) => void): void;
  bind(port: number): Promise<void>;
  addMembership(multicastAddr: string, ifaceAddr?: string): void;
  setMulticastTTL?(ttl: number): void;
  setMulticastLoopback?(flag: boolean): void;
  send(buf: Buffer, port: number, address: string): Promise<void>;
  dropMembership?(multicastAddr: string, ifaceAddr?: string): void;
  close(): Promise<void>;
}

/** Chuẩn hóa tên máy thành nhãn DNS an toàn cho `<label>.local` (RFC 1123 / RFC 6762). */
export function sanitizeMdnsHostLabel(rawHostname: string): string {
  const trimmed = rawHostname.trim().replace(/\.+$/g, "");
  const withoutLocal = trimmed.replace(/\.local$/i, "");
  const firstLabel = withoutLocal.split(".")[0] ?? "";
  const ascii = firstLabel
    .replace(/[đĐ]/g, "d")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  const bounded = ascii.slice(0, MAX_DNS_LABEL_BYTES).replace(/-+$/g, "");
  return bounded || "airbridge";
}

export interface MdnsIdentity {
  label: string;
  hostname: string;
  instanceLabel: string;
  serviceType: string;
  serviceName: string;
}

export function buildMdnsIdentityWithSuffix(
  rawHostname: string = os.hostname(),
  suffix = 1,
): MdnsIdentity {
  const baseLabel = sanitizeMdnsHostLabel(rawHostname);
  const safeSuffix = Number.isInteger(suffix) && suffix > 1 ? suffix : 1;
  let label = baseLabel;
  if (safeSuffix > 1) {
    const tail = `-${safeSuffix}`;
    const maxBase = Math.max(1, MAX_DNS_LABEL_BYTES - tail.length);
    const trimmedBase = baseLabel.slice(0, maxBase).replace(/-+$/g, "") || "airbridge";
    label = `${trimmedBase}${tail}`;
  }
  const hostname = `${label}.local`;
  const rawInstance = `airbridge-${label}`;
  const instanceLabel =
    rawInstance.slice(0, MAX_DNS_LABEL_BYTES).replace(/-+$/g, "") || "airbridge";
  return {
    label,
    hostname,
    instanceLabel,
    serviceType: MDNS_SERVICE_TYPE,
    serviceName: `${instanceLabel}.${MDNS_SERVICE_TYPE}`,
  };
}

export function buildMdnsIdentity(rawHostname: string = os.hostname()): MdnsIdentity {
  return buildMdnsIdentityWithSuffix(rawHostname, 1);
}

export function normalizeDnsName(name: string): string {
  return name.trim().replace(/\.+$/g, "").toLowerCase();
}

export function ipv4ToBytes(ip: string): Buffer | null {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return Buffer.from(nums);
}

export function isAdvertisableIpv4(ip: string, allowLoopback = false): boolean {
  const bytes = ipv4ToBytes(ip);
  if (!bytes) return false;
  if (bytes[0] === 0) return false;
  if (!allowLoopback && bytes[0] === 127) return false;
  return true;
}

/**
 * Kiểm tra địa chỉ IPv4 nguồn có thuộc dải LAN / mạng riêng (RFC 1918 + link-local 169.254/16)
 * hay không — dùng để chặn trả lời legacy unicast / QU tới IP công cộng (chống DNS amplification).
 */
export function isLanOrPrivateIpv4(ip: string, allowLoopback = false): boolean {
  const normalized = ip.trim().replace(/^::ffff:/i, "");
  const bytes = ipv4ToBytes(normalized);
  if (!bytes) return false;
  const b0 = bytes[0]!;
  const b1 = bytes[1]!;
  if (b0 === 10) return true; // 10.0.0.0/8
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true; // 172.16.0.0/12
  if (b0 === 192 && b1 === 168) return true; // 192.168.0.0/16
  if (b0 === 169 && b1 === 254) return true; // 169.254.0.0/16 (link-local mDNS)
  if (allowLoopback && b0 === 127) return true; // 127.0.0.0/8 (chỉ khi cho phép test cục bộ)
  return false;
}

/** Mã hóa tên miền DNS dạng chuỗi nhãn [len][bytes]...[0]. */
export function encodeDnsName(name: string): Buffer {
  const cleaned = name.trim().replace(/\.+$/g, "");
  if (cleaned === "") return Buffer.from([0]);
  const labels = cleaned.split(".");
  const chunks: Buffer[] = [];
  let total = 1; // byte 0 kết thúc
  for (const label of labels) {
    const buf = Buffer.from(label, "utf8");
    if (buf.length === 0 || buf.length > MAX_DNS_LABEL_BYTES) {
      throw new Error(`Nhãn DNS không hợp lệ: "${label}"`);
    }
    total += 1 + buf.length;
    if (total > MAX_DNS_NAME_WIRE_BYTES) {
      throw new Error(`Tên miền DNS vượt quá ${MAX_DNS_NAME_WIRE_BYTES} byte`);
    }
    chunks.push(Buffer.from([buf.length]), buf);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

/** Giải mã tên miền DNS an toàn: chống đọc tràn buffer, vòng lặp pointer, nhãn dài/rác. */
export function decodeDnsName(
  buf: Buffer,
  offset: number,
): { name: string; nextOffset: number } | null {
  if (!Number.isInteger(offset) || offset < 0 || offset >= buf.length) return null;
  const labels: string[] = [];
  const visited = new Set<number>();
  let pos = offset;
  let nextOffset = -1;
  let jumps = 0;
  let wireLen = 0;

  while (true) {
    if (pos < 0 || pos >= buf.length) return null;
    if (visited.has(pos)) return null; // phát hiện vòng lặp compression pointer
    visited.add(pos);

    const len = buf[pos]!;
    if (len === 0) {
      if (nextOffset === -1) nextOffset = pos + 1;
      break;
    }

    const prefix = len & 0xc0;
    if (prefix === 0xc0) {
      if (pos + 1 >= buf.length) return null;
      jumps += 1;
      if (jumps > MAX_DNS_POINTER_JUMPS) return null;
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1]!;
      if (ptr >= buf.length) return null;
      if (nextOffset === -1) nextOffset = pos + 2;
      pos = ptr;
      continue;
    }
    if (prefix !== 0) {
      // Hai bit đầu 01 hoặc 10 là mở rộng không hợp lệ trong DNS thường.
      return null;
    }

    pos += 1;
    if (pos + len > buf.length) return null;
    wireLen += len + 1;
    if (wireLen > MAX_DNS_NAME_WIRE_BYTES - 1) return null;
    labels.push(buf.subarray(pos, pos + len).toString("utf8"));
    if (labels.length > MAX_DNS_LABELS) return null;
    pos += len;
  }

  return { name: labels.join("."), nextOffset };
}

export function encodeTxtRdata(entries: readonly string[]): Buffer {
  if (entries.length === 0) return Buffer.from([0]);
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const b = Buffer.from(entry, "utf8");
    const clipped = b.length > 255 ? b.subarray(0, 255) : b;
    parts.push(Buffer.from([clipped.length]), clipped);
  }
  return Buffer.concat(parts);
}

export function decodeTxtRdata(rdata: Buffer): string[] | null {
  if (rdata.length === 0) return [];
  const entries: string[] = [];
  let offset = 0;
  while (offset < rdata.length) {
    const len = rdata[offset]!;
    offset += 1;
    if (offset + len > rdata.length) return null;
    if (len > 0) {
      entries.push(rdata.subarray(offset, offset + len).toString("utf8"));
    }
    offset += len;
  }
  return entries;
}

function encodeRecordRdata(record: DnsRecord): Buffer {
  switch (record.type) {
    case DNS_TYPE.A: {
      const bytes = ipv4ToBytes(record.address);
      if (!bytes) throw new Error(`Địa chỉ IPv4 không hợp lệ: ${record.address}`);
      return bytes;
    }
    case DNS_TYPE.PTR:
      return encodeDnsName(record.target);
    case DNS_TYPE.TXT:
      return encodeTxtRdata(record.entries);
    case DNS_TYPE.SRV: {
      const hdr = Buffer.alloc(6);
      hdr.writeUInt16BE(record.priority & 0xffff, 0);
      hdr.writeUInt16BE(record.weight & 0xffff, 2);
      hdr.writeUInt16BE(record.port & 0xffff, 4);
      return Buffer.concat([hdr, encodeDnsName(record.target)]);
    }
  }
}

function encodeResourceRecord(record: DnsRecord): Buffer {
  const nameBuf = encodeDnsName(record.name);
  const rdata = encodeRecordRdata(record);
  if (rdata.length > 0xffff) {
    throw new Error("RDATA vượt quá 65535 byte");
  }
  const meta = Buffer.alloc(10);
  meta.writeUInt16BE(record.type, 0);
  meta.writeUInt16BE(DNS_CLASS.IN | (record.cacheFlush ? DNS_CLASS_CACHE_FLUSH : 0), 2);
  meta.writeUInt32BE(Math.max(0, Math.trunc(record.ttl)) >>> 0, 4);
  meta.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([nameBuf, meta, rdata]);
}

function encodeQuestion(q: DnsQuestion): Buffer {
  const nameBuf = encodeDnsName(q.name);
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(q.type & 0xffff, 0);
  tail.writeUInt16BE((q.qclass & 0x7fff) | (q.unicastResponse ? DNS_CLASS_QU : 0), 2);
  return Buffer.concat([nameBuf, tail]);
}

/** Tạo gói DNS/mDNS dạng binary Buffer. */
export function buildDnsPacket(packet: DnsPacketToBuild): Buffer {
  const questions = packet.questions ?? [];
  const answers = packet.answers ?? [];
  const authorities = packet.authorities ?? [];
  const additionals = packet.additionals ?? [];

  const header = Buffer.alloc(12);
  header.writeUInt16BE((packet.id ?? 0) & 0xffff, 0);
  header.writeUInt16BE((packet.flags ?? 0x8400) & 0xffff, 2);
  header.writeUInt16BE(questions.length, 4);
  header.writeUInt16BE(answers.length, 6);
  header.writeUInt16BE(authorities.length, 8);
  header.writeUInt16BE(additionals.length, 10);

  const chunks: Buffer[] = [header];
  for (const q of questions) chunks.push(encodeQuestion(q));
  for (const a of answers) chunks.push(encodeResourceRecord(a));
  for (const auth of authorities) chunks.push(encodeResourceRecord(auth));
  for (const add of additionals) chunks.push(encodeResourceRecord(add));

  const out = Buffer.concat(chunks);
  if (out.length > MDNS_MAX_PACKET_BYTES) {
    throw new Error(`Gói mDNS vượt quá giới hạn ${MDNS_MAX_PACKET_BYTES} byte`);
  }
  return out;
}

/** Tiện ích tạo gói query mDNS chuẩn (hỗ trợ cả known-answers cho RFC 6762 §7.1). */
export function buildMdnsQuery(
  questions: readonly { name: string; type: number; qclass?: number; unicastResponse?: boolean }[],
  id = 0,
  answers: readonly DnsRecord[] = [],
): Buffer {
  return buildDnsPacket({
    id,
    flags: 0x0000,
    questions: questions.map((q) => ({
      name: q.name,
      type: q.type,
      qclass: q.qclass ?? DNS_CLASS.IN,
      unicastResponse: Boolean(q.unicastResponse),
    })),
    answers,
  });
}

function parseRecordsSection(
  buf: Buffer,
  count: number,
  startOffset: number,
): { records: ParsedDnsRecord[]; nextOffset: number } | null {
  const records: ParsedDnsRecord[] = [];
  let offset = startOffset;
  for (let i = 0; i < count; i += 1) {
    const decoded = decodeDnsName(buf, offset);
    if (!decoded) return null;
    offset = decoded.nextOffset;
    if (offset + 10 > buf.length) return null;
    const type = buf.readUInt16BE(offset);
    const rawClass = buf.readUInt16BE(offset + 2);
    const ttl = buf.readUInt32BE(offset + 4);
    const rdlength = buf.readUInt16BE(offset + 8);
    offset += 10;
    if (offset + rdlength > buf.length) return null;
    const rdataStart = offset;
    const rdata = buf.subarray(rdataStart, rdataStart + rdlength);
    offset += rdlength;

    const rec: ParsedDnsRecord = {
      name: decoded.name,
      type,
      rclass: rawClass & 0x7fff,
      cacheFlush: (rawClass & DNS_CLASS_CACHE_FLUSH) !== 0,
      ttl,
      rdata,
    };

    if (type === DNS_TYPE.A) {
      if (rdlength !== 4) return null;
      rec.address = `${rdata[0]!}.${rdata[1]!}.${rdata[2]!}.${rdata[3]!}`;
    } else if (type === DNS_TYPE.PTR) {
      const target = decodeDnsName(buf, rdataStart);
      if (!target || target.nextOffset !== rdataStart + rdlength) return null;
      rec.target = target.name;
    } else if (type === DNS_TYPE.TXT) {
      const entries = decodeTxtRdata(rdata);
      if (!entries) return null;
      rec.entries = entries;
    } else if (type === DNS_TYPE.SRV) {
      if (rdlength < 7) return null;
      const priority = buf.readUInt16BE(rdataStart);
      const weight = buf.readUInt16BE(rdataStart + 2);
      const port = buf.readUInt16BE(rdataStart + 4);
      const target = decodeDnsName(buf, rdataStart + 6);
      if (!target || target.nextOffset !== rdataStart + rdlength) return null;
      rec.srv = { priority, weight, port, target: target.name };
    }

    records.push(rec);
  }
  return { records, nextOffset: offset };
}

/** Giải mã gói DNS/mDNS an toàn; trả null nếu malformed/vượt giới hạn, không bao giờ throw. */
export function parseDnsPacket(buf: Buffer): ParsedDnsPacket | null {
  if (!Buffer.isBuffer(buf) || buf.length < 12 || buf.length > MDNS_MAX_PACKET_BYTES) {
    return null;
  }
  const id = buf.readUInt16BE(0);
  const flags = buf.readUInt16BE(2);
  const qdcount = buf.readUInt16BE(4);
  const ancount = buf.readUInt16BE(6);
  const nscount = buf.readUInt16BE(8);
  const arcount = buf.readUInt16BE(10);

  if (qdcount + ancount + nscount + arcount > MAX_DNS_TOTAL_RECORDS) {
    return null;
  }

  let offset = 12;
  const questions: DnsQuestion[] = [];
  for (let i = 0; i < qdcount; i += 1) {
    const decoded = decodeDnsName(buf, offset);
    if (!decoded) return null;
    offset = decoded.nextOffset;
    if (offset + 4 > buf.length) return null;
    const type = buf.readUInt16BE(offset);
    const rawClass = buf.readUInt16BE(offset + 2);
    offset += 4;
    questions.push({
      name: decoded.name,
      type,
      qclass: rawClass & 0x7fff,
      unicastResponse: (rawClass & DNS_CLASS_QU) !== 0,
    });
  }

  const an = parseRecordsSection(buf, ancount, offset);
  if (!an) return null;
  const ns = parseRecordsSection(buf, nscount, an.nextOffset);
  if (!ns) return null;
  const ar = parseRecordsSection(buf, arcount, ns.nextOffset);
  if (!ar) return null;

  return {
    id,
    flags,
    qr: (flags >>> 15) & 1,
    opcode: (flags >>> 11) & 0x0f,
    aa: (flags >>> 10) & 1,
    tc: (flags >>> 9) & 1,
    rcode: flags & 0x0f,
    questions,
    answers: an.records,
    authorities: ns.records,
    additionals: ar.records,
  };
}

function defaultLanIpv4(): string {
  const addresses: string[] = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family === "IPv4" && !iface.internal) addresses.push(iface.address);
    }
  }
  const rank = (ip: string): number => {
    if (ip.startsWith("192.168.")) return 0;
    if (ip.startsWith("10.")) return 1;
    const m = /^172\.(\d+)\./.exec(ip);
    if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return 2;
    if (ip.startsWith("169.254.")) return 4;
    return 3;
  };
  addresses.sort((a, b) => rank(a) - rank(b));
  return addresses[0] ?? "127.0.0.1";
}

function listNonInternalIpv4Addresses(): string[] {
  const out: string[] = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family === "IPv4" && !iface.internal && !iface.address.startsWith("169.254.")) {
        out.push(iface.address);
      }
    }
  }
  return out;
}

/** Transport UDP multicast thật bằng dgram built-in của Node.js. */
export function createUdpMdnsTransport(): MdnsTransport {
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  let closed = false;
  let binding = false;

  return {
    onMessage(handler) {
      socket.on("message", (msg, rinfo) => {
        handler(msg, { address: rinfo.address, port: rinfo.port });
      });
    },
    onError(handler) {
      socket.on("error", (err) => {
        if (!binding) handler(err);
      });
    },
    bind(port) {
      return new Promise<void>((resolve, reject) => {
        binding = true;
        const onBindError = (err: Error): void => {
          binding = false;
          socket.off("listening", onListening);
          reject(err);
        };
        const onListening = (): void => {
          binding = false;
          socket.off("error", onBindError);
          resolve();
        };
        socket.once("error", onBindError);
        socket.once("listening", onListening);
        try {
          socket.bind(port);
        } catch (err) {
          binding = false;
          socket.off("error", onBindError);
          socket.off("listening", onListening);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    },
    addMembership(multicastAddr, ifaceAddr) {
      if (ifaceAddr) socket.addMembership(multicastAddr, ifaceAddr);
      else socket.addMembership(multicastAddr);
    },
    setMulticastTTL(ttl) {
      socket.setMulticastTTL(ttl);
    },
    setMulticastLoopback(flag) {
      socket.setMulticastLoopback(flag);
    },
    send(buf, port, address) {
      if (closed) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        socket.send(buf, port, address, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
    dropMembership(multicastAddr, ifaceAddr) {
      if (closed) return;
      if (ifaceAddr) socket.dropMembership(multicastAddr, ifaceAddr);
      else socket.dropMembership(multicastAddr);
    },
    close() {
      if (closed) return Promise.resolve();
      closed = true;
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 300);
        timer.unref();
        try {
          socket.close(() => {
            clearTimeout(timer);
            resolve();
          });
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    },
  };
}

export interface MdnsStateChange {
  active: boolean;
  hostname: string;
  serviceName: string;
  serviceType: string;
  error?: string;
}

export interface MdnsResponderOptions {
  port: number;
  hostname?: string;
  version?: string;
  getIp?: () => string;
  allowLoopbackIp?: boolean;
  ttl?: number;
  /** Độ trễ gửi gói quảng bá lặp lại (ms); 0 = không hẹn lặp. Mặc định 1000ms theo RFC 6762 §8.3. */
  announceDelayMs?: number;
  /** Thời gian chờ phản hồi sau gói probe phát hiện trùng tên (ms, RFC 6762 §8.1). 0 = bỏ qua bước đợi probe. */
  probeDelayMs?: number;
  /** Khoảng cách tối thiểu giữa 2 lần multicast cùng 1 bản ghi (ms, RFC 6762 §6, mặc định 1000ms). */
  multicastMinIntervalMs?: number;
  /** Giới hạn số phản hồi unicast tối đa cho mỗi IP trong 1 cửa sổ (mặc định 20/giây). */
  unicastRateLimitMax?: number;
  unicastRateWindowMs?: number;
  /** Đồng hồ tùy chỉnh (chủ yếu cho test rate-limit xác định). */
  now?: () => number;
  transportFactory?: () => MdnsTransport;
  /** Danh sách interface để join multicast (mặc định tự quét networkInterfaces; truyền [] trong test để gọi addMembership mặc định). */
  membershipInterfaces?: string[];
  onError?: (err: Error) => void;
  /** Thông báo khi trạng thái hoạt động, lỗi gửi/socket hoặc tên máy sau đổi hậu tố (-2) thay đổi. */
  onStateChange?: (state: MdnsStateChange) => void;
}

export interface MdnsStartOutcome {
  ok: boolean;
  hostname: string;
  serviceName: string;
  serviceType: string;
  error?: string;
}

function recordKey(rec: DnsRecord): string {
  switch (rec.type) {
    case DNS_TYPE.A:
      return `A:${normalizeDnsName(rec.name)}:${rec.address}`;
    case DNS_TYPE.PTR:
      return `PTR:${normalizeDnsName(rec.name)}:${normalizeDnsName(rec.target)}`;
    case DNS_TYPE.TXT:
      return `TXT:${normalizeDnsName(rec.name)}:${rec.entries.join("\0")}`;
    case DNS_TYPE.SRV:
      return `SRV:${normalizeDnsName(rec.name)}:${rec.port}:${normalizeDnsName(rec.target)}`;
  }
}

/** RFC 6762 §7.1: Kiểm tra bản ghi ứng viên đã có trong Known-Answer của query với TTL >= 1/2 TTL thật chưa. */
function isKnownAnswer(candidate: DnsRecord, knownAnswers: readonly ParsedDnsRecord[]): boolean {
  const candName = normalizeDnsName(candidate.name);
  const minKnownTtl = Math.floor(candidate.ttl / 2);
  for (const ka of knownAnswers) {
    if (ka.type !== candidate.type) continue;
    if (ka.rclass !== DNS_CLASS.IN && ka.rclass !== DNS_CLASS.ANY) continue;
    if (normalizeDnsName(ka.name) !== candName) continue;
    if (ka.ttl < minKnownTtl) continue;

    switch (candidate.type) {
      case DNS_TYPE.A:
        if (ka.address === candidate.address) return true;
        break;
      case DNS_TYPE.PTR:
        if (ka.target !== undefined && normalizeDnsName(ka.target) === normalizeDnsName(candidate.target)) {
          return true;
        }
        break;
      case DNS_TYPE.SRV:
        if (
          ka.srv !== undefined &&
          ka.srv.priority === candidate.priority &&
          ka.srv.weight === candidate.weight &&
          ka.srv.port === candidate.port &&
          normalizeDnsName(ka.srv.target) === normalizeDnsName(candidate.target)
        ) {
          return true;
        }
        break;
      case DNS_TYPE.TXT:
        if (
          ka.entries !== undefined &&
          ka.entries.length === candidate.entries.length &&
          ka.entries.every((entry, idx) => entry === candidate.entries[idx])
        ) {
          return true;
        }
        break;
    }
  }
  return false;
}

function formatMdnsError(err: unknown, phase: "bind" | "membership" | "send" | "socket"): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (phase === "bind") {
    if (code === "EADDRINUSE") return "Cổng UDP 5353 đang bận bởi ứng dụng khác";
    if (code === "EACCES" || code === "EPERM") return "Không đủ quyền mở cổng UDP 5353";
  }
  if (phase === "send" || phase === "membership" || phase === "socket") {
    if (code === "EPERM" || code === "EACCES") {
      return `Hệ điều hành hoặc tường lửa chặn gửi UDP multicast mDNS (${code})`;
    }
    if (code === "ENETUNREACH" || code === "EHOSTUNREACH" || code === "ENODEV") {
      return `Không có giao diện mạng khả dụng để gửi multicast mDNS (${code})`;
    }
    if (code === "EBADF" || code === "ENOTSOCK") {
      return `Socket mDNS đã đóng bất thường (${code})`;
    }
  }
  return err instanceof Error ? err.message : String(err);
}

function isFatalTransportError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return (
    code === "EPERM" ||
    code === "EACCES" ||
    code === "ENODEV" ||
    code === "ENETUNREACH" ||
    code === "EBADF" ||
    code === "ENOTSOCK"
  );
}

export class MdnsResponder {
  readonly port: number;
  readonly version: string;
  private readonly baseHostname: string;
  private _identity: MdnsIdentity;
  private suffix = 1;
  private conflictRenames = 0;
  private readonly getIp: () => string;
  private readonly allowLoopbackIp: boolean;
  private readonly ttl: number;
  private readonly announceDelayMs: number;
  private readonly probeDelayMs: number;
  private readonly multicastMinIntervalMs: number;
  private readonly unicastRateLimitMax: number;
  private readonly unicastRateWindowMs: number;
  private readonly now: () => number;
  private readonly transportFactory: () => MdnsTransport;
  private readonly membershipInterfaces: string[] | undefined;
  private readonly onErrorCallback: ((err: Error) => void) | undefined;
  private readonly onStateChangeCallback: ((state: MdnsStateChange) => void) | undefined;

  private transport: MdnsTransport | null = null;
  private joinedInterfaces: (string | undefined)[] = [];
  private active = false;
  private probing = false;
  private probeConflictDetected = false;
  private probeWake: (() => void) | null = null;
  private lastError: string | undefined;
  private reannounceTimer: ReturnType<typeof setTimeout> | null = null;
  private malformedPackets = 0;
  private readonly lastMulticastSentAt = new Map<string, number>();
  private readonly unicastRateBuckets = new Map<string, number[]>();

  constructor(options: MdnsResponderOptions) {
    this.port = options.port;
    this.version = options.version ?? AIRBRIDGE_VERSION;
    this.baseHostname = options.hostname ?? os.hostname();
    this._identity = buildMdnsIdentityWithSuffix(this.baseHostname, 1);
    this.getIp = options.getIp ?? defaultLanIpv4;
    this.allowLoopbackIp = Boolean(options.allowLoopbackIp);
    this.ttl = options.ttl ?? MDNS_DEFAULT_TTL;
    this.announceDelayMs = options.announceDelayMs ?? 1000;
    this.probeDelayMs = options.probeDelayMs ?? (this.announceDelayMs > 0 ? 250 : 0);
    this.multicastMinIntervalMs = options.multicastMinIntervalMs ?? DEFAULT_MULTICAST_MIN_INTERVAL_MS;
    this.unicastRateLimitMax = options.unicastRateLimitMax ?? DEFAULT_UNICAST_RATE_LIMIT_MAX;
    this.unicastRateWindowMs = options.unicastRateWindowMs ?? DEFAULT_UNICAST_RATE_WINDOW_MS;
    this.now = options.now ?? (() => Date.now());
    this.transportFactory = options.transportFactory ?? createUdpMdnsTransport;
    this.membershipInterfaces = options.membershipInterfaces;
    this.onErrorCallback = options.onError;
    this.onStateChangeCallback = options.onStateChange;
  }

  get identity(): MdnsIdentity {
    return this._identity;
  }

  get isActive(): boolean {
    return this.active;
  }

  get error(): string | undefined {
    return this.lastError;
  }

  get malformedCount(): number {
    return this.malformedPackets;
  }

  private emitStateChange(): void {
    this.onStateChangeCallback?.({
      active: this.active,
      hostname: this._identity.hostname,
      serviceName: this._identity.serviceName,
      serviceType: this._identity.serviceType,
      ...(this.lastError ? { error: this.lastError } : {}),
    });
  }

  private advanceSuffixForConflict(): boolean {
    if (this.conflictRenames >= MAX_CONFLICT_RENAMES) return false;
    this.conflictRenames += 1;
    this.suffix += 1;
    this._identity = buildMdnsIdentityWithSuffix(this.baseHostname, this.suffix);
    this.lastMulticastSentAt.clear();
    return true;
  }

  private hasRecordConflict(parsed: ParsedDnsPacket): boolean {
    const ourHost = normalizeDnsName(this._identity.hostname);
    const ourService = normalizeDnsName(this._identity.serviceName);
    const ourIp = this.getIp();
    const hasOurIp = isAdvertisableIpv4(ourIp, this.allowLoopbackIp);

    for (const rec of [...parsed.answers, ...parsed.additionals]) {
      if (rec.ttl === 0) continue; // goodbye packet không phải xung đột
      const recName = normalizeDnsName(rec.name);
      if (rec.type === DNS_TYPE.A && recName === ourHost && rec.address) {
        if (!hasOurIp || rec.address !== ourIp) {
          return true;
        }
      } else if (rec.type === DNS_TYPE.SRV && recName === ourService && rec.srv) {
        if (
          normalizeDnsName(rec.srv.target) !== ourHost ||
          rec.srv.port !== this.port
        ) {
          return true;
        }
      }
    }
    return false;
  }

  private allowUnicastTo(ip: string, now: number): boolean {
    if (this.unicastRateLimitMax <= 0 || this.unicastRateWindowMs <= 0) return true;
    const cutoff = now - this.unicastRateWindowMs;
    let bucket = this.unicastRateBuckets.get(ip);
    if (!bucket) {
      if (this.unicastRateBuckets.size > 256) {
        for (const [k, list] of this.unicastRateBuckets) {
          while (list.length > 0 && list[0]! <= cutoff) list.shift();
          if (list.length === 0) this.unicastRateBuckets.delete(k);
        }
      }
      bucket = [];
      this.unicastRateBuckets.set(ip, bucket);
    }
    while (bucket.length > 0 && bucket[0]! <= cutoff) {
      bucket.shift();
    }
    if (bucket.length >= this.unicastRateLimitMax) {
      return false;
    }
    bucket.push(now);
    return true;
  }

  private deactivateOnError(err: unknown, phase: "send" | "socket"): void {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const reason = formatMdnsError(err, phase);
    const wasLive = this.active || this.probing || this.transport !== null;
    this.lastError = reason;
    this.active = false;
    this.probing = false;
    this.probeWake?.();
    this.probeWake = null;
    if (this.reannounceTimer) {
      clearTimeout(this.reannounceTimer);
      this.reannounceTimer = null;
    }
    const transport = this.transport;
    this.transport = null;
    this.joinedInterfaces = [];
    this.lastMulticastSentAt.clear();
    if (transport) {
      void transport.close().catch(() => undefined);
    }
    if (wasLive) {
      this.emitStateChange();
    }
    this.onErrorCallback?.(errorObj);
  }

  private txtEntries(): string[] {
    return ["txtvers=1", `version=${this.version}`, `port=${this.port}`, "path=/"];
  }

  private buildAllRecords(ttl: number, cacheFlushUnique: boolean): DnsRecord[] {
    const ip = this.getIp();
    const records: DnsRecord[] = [
      {
        type: DNS_TYPE.PTR,
        name: this._identity.serviceType,
        ttl,
        cacheFlush: false,
        target: this._identity.serviceName,
      },
      {
        type: DNS_TYPE.SRV,
        name: this._identity.serviceName,
        ttl,
        cacheFlush: cacheFlushUnique,
        priority: 0,
        weight: 0,
        port: this.port,
        target: this._identity.hostname,
      },
      {
        type: DNS_TYPE.TXT,
        name: this._identity.serviceName,
        ttl,
        cacheFlush: cacheFlushUnique,
        entries: this.txtEntries(),
      },
    ];
    if (isAdvertisableIpv4(ip, this.allowLoopbackIp)) {
      records.push({
        type: DNS_TYPE.A,
        name: this._identity.hostname,
        ttl,
        cacheFlush: cacheFlushUnique,
        address: ip,
      });
    }
    return records;
  }

  private buildProbePacket(): Buffer {
    const ip = this.getIp();
    const authorities: DnsRecord[] = [
      {
        type: DNS_TYPE.SRV,
        name: this._identity.serviceName,
        ttl: this.ttl,
        cacheFlush: false,
        priority: 0,
        weight: 0,
        port: this.port,
        target: this._identity.hostname,
      },
      {
        type: DNS_TYPE.TXT,
        name: this._identity.serviceName,
        ttl: this.ttl,
        cacheFlush: false,
        entries: this.txtEntries(),
      },
    ];
    if (isAdvertisableIpv4(ip, this.allowLoopbackIp)) {
      authorities.push({
        type: DNS_TYPE.A,
        name: this._identity.hostname,
        ttl: this.ttl,
        cacheFlush: false,
        address: ip,
      });
    }
    return buildDnsPacket({
      id: 0,
      flags: 0x0000,
      questions: [
        {
          name: this._identity.hostname,
          type: DNS_TYPE.ANY,
          qclass: DNS_CLASS.IN,
          unicastResponse: true,
        },
        {
          name: this._identity.serviceName,
          type: DNS_TYPE.ANY,
          qclass: DNS_CLASS.IN,
          unicastResponse: true,
        },
      ],
      authorities,
    });
  }

  private async sendAnnouncement(ttl: number, throwOnError = false): Promise<boolean> {
    if (!this.transport) return false;
    const answers = this.buildAllRecords(ttl, true);
    if (answers.length === 0) return true;
    const packet = buildDnsPacket({ id: 0, flags: 0x8400, answers });
    try {
      await this.transport.send(packet, MDNS_PORT, MDNS_MULTICAST_ADDR);
      return true;
    } catch (err) {
      if (throwOnError) throw err;
      this.deactivateOnError(err, "send");
      return false;
    }
  }

  private waitProbeWindow(ms: number): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.probeWake === done) this.probeWake = null;
        resolve();
      };
      this.probeWake = done;
      const timer = setTimeout(done, ms);
      timer.unref();
    });
  }

  async start(): Promise<MdnsStartOutcome> {
    if (this.active) {
      return {
        ok: true,
        hostname: this._identity.hostname,
        serviceName: this._identity.serviceName,
        serviceType: this._identity.serviceType,
      };
    }

    this.lastError = undefined;
    this.lastMulticastSentAt.clear();
    const transport = this.transportFactory();
    this.transport = transport;
    this.joinedInterfaces = [];

    // Bắt buộc gắn listener error trước khi bind để lỗi socket sau này không crash Node
    // và hạ mdnsActive một cách trung thực khi socket lỗi bất thường.
    transport.onError((err) => {
      if (this.transport === transport) {
        this.deactivateOnError(err, "socket");
      } else {
        this.onErrorCallback?.(err);
      }
    });
    transport.onMessage((msg, rinfo) => {
      void this.handleMessage(msg, rinfo);
    });

    let phase: "bind" | "membership" | "send" = "bind";
    try {
      await transport.bind(MDNS_PORT);

      phase = "membership";
      const candidateIfaces =
        this.membershipInterfaces !== undefined
          ? this.membershipInterfaces
          : listNonInternalIpv4Addresses();
      let joinedAny = false;
      let lastJoinErr: unknown = null;
      for (const iface of candidateIfaces) {
        try {
          transport.addMembership(MDNS_MULTICAST_ADDR, iface);
          this.joinedInterfaces.push(iface);
          joinedAny = true;
        } catch (err) {
          lastJoinErr = err;
        }
      }
      if (!joinedAny) {
        try {
          transport.addMembership(MDNS_MULTICAST_ADDR);
          this.joinedInterfaces.push(undefined);
          joinedAny = true;
        } catch (err) {
          lastJoinErr = err;
        }
      }
      if (!joinedAny) {
        throw lastJoinErr instanceof Error ? lastJoinErr : new Error("Không tham gia được nhóm multicast mDNS");
      }

      try {
        transport.setMulticastTTL?.(255);
        transport.setMulticastLoopback?.(true);
      } catch {
        /* tùy chọn multicast phụ không bắt buộc trên mọi nền tảng */
      }

      phase = "send";
      // RFC 6762 §8.1: gửi probe kiểm tra trùng tên trước khi quảng bá nếu probeDelayMs > 0
      if (this.probeDelayMs > 0) {
        for (let attempt = 0; attempt < MAX_PROBE_ATTEMPTS; attempt += 1) {
          if (this.transport !== transport) {
            throw new Error(this.lastError ?? "Transport mDNS đã dừng khi đang thăm dò");
          }
          this.probing = true;
          this.probeConflictDetected = false;
          const probePacket = this.buildProbePacket();
          await transport.send(probePacket, MDNS_PORT, MDNS_MULTICAST_ADDR);
          await this.waitProbeWindow(this.probeDelayMs);
          if (this.transport !== transport) {
            throw new Error(this.lastError ?? "Transport mDNS đã dừng khi đang thăm dò");
          }
          if (!this.probeConflictDetected) break;
          if (!this.advanceSuffixForConflict()) break;
        }
        this.probing = false;
      }

      // CHỈ đánh dấu active=true sau khi gửi gói quảng bá multicast đầu tiên thành công!
      await this.sendAnnouncement(this.ttl, true);
      if (this.transport !== transport) {
        throw new Error(this.lastError ?? "Transport mDNS đã dừng khi quảng bá");
      }

      this.active = true;
      this.emitStateChange();
      if (this.announceDelayMs > 0) {
        this.reannounceTimer = setTimeout(() => {
          this.reannounceTimer = null;
          if (this.active) void this.sendAnnouncement(this.ttl, false);
        }, this.announceDelayMs);
        this.reannounceTimer.unref();
      }

      return {
        ok: true,
        hostname: this._identity.hostname,
        serviceName: this._identity.serviceName,
        serviceType: this._identity.serviceType,
      };
    } catch (err) {
      const reason = formatMdnsError(err, phase);
      this.lastError = reason;
      this.active = false;
      this.probing = false;
      this.probeWake = null;
      if (this.transport === transport) {
        this.transport = null;
      }
      this.joinedInterfaces = [];
      await transport.close().catch(() => undefined);
      this.emitStateChange();
      return {
        ok: false,
        hostname: this._identity.hostname,
        serviceName: this._identity.serviceName,
        serviceType: this._identity.serviceType,
        error: reason,
      };
    }
  }

  /** Xử lý gói UDP mDNS đến: phát hiện xung đột tên, chống malformed, known-answer, rate-limit, LAN-only unicast. */
  async handleMessage(msg: Buffer, rinfo: MdnsRemoteInfo): Promise<void> {
    if ((!this.active && !this.probing) || !this.transport) return;
    try {
      const parsed = parseDnsPacket(msg);
      if (!parsed) {
        this.malformedPackets += 1;
        return;
      }

      // Phát hiện trùng tên máy / trùng dịch vụ từ gói response mDNS của máy khác (RFC 6762 §8.1 & §9).
      if (parsed.qr === 1 && parsed.opcode === 0 && parsed.rcode === 0) {
        if (this.hasRecordConflict(parsed)) {
          if (this.probing) {
            this.probeConflictDetected = true;
            this.probeWake?.();
          } else if (this.active && this.advanceSuffixForConflict()) {
            this.emitStateChange();
            await this.sendAnnouncement(this.ttl, false);
          }
        }
        return;
      }

      if (!this.active) return;

      // RFC 6762 §18: chỉ trả lời query chuẩn (QR=0, OPCODE=0, RCODE=0).
      if (parsed.qr !== 0 || parsed.opcode !== 0 || parsed.rcode !== 0 || parsed.questions.length === 0) {
        return;
      }

      const legacyUnicast = rinfo.port !== MDNS_PORT;
      // Bảo vệ chống DNS amplification: legacy unicast CHỈ trả lời địa chỉ LAN/private.
      if (legacyUnicast && !isLanOrPrivateIpv4(rinfo.address, this.allowLoopbackIp)) {
        return;
      }

      const effectiveTtl = legacyUnicast
        ? Math.min(this.ttl, MDNS_LEGACY_UNICAST_MAX_TTL)
        : this.ttl;
      const cacheFlushUnique = !legacyUnicast;
      const ip = this.getIp();
      const canAdvertiseIp = isAdvertisableIpv4(ip, this.allowLoopbackIp);

      const hostTarget = normalizeDnsName(this._identity.hostname);
      const serviceTypeTarget = normalizeDnsName(this._identity.serviceType);
      const serviceNameTarget = normalizeDnsName(this._identity.serviceName);
      const servicesEnumTarget = normalizeDnsName(MDNS_SERVICES_ENUM_NAME);

      const answerMap = new Map<string, DnsRecord>();
      const additionalMap = new Map<string, DnsRecord>();
      const matchedQuestions: DnsQuestion[] = [];
      let wantUnicast = legacyUnicast;

      const addAnswer = (rec: DnsRecord): void => {
        answerMap.set(recordKey(rec), rec);
      };
      const addAdditional = (rec: DnsRecord): void => {
        const key = recordKey(rec);
        if (!answerMap.has(key)) additionalMap.set(key, rec);
      };

      const makeA = (): DnsRecord | null =>
        canAdvertiseIp
          ? {
              type: DNS_TYPE.A,
              name: this._identity.hostname,
              ttl: effectiveTtl,
              cacheFlush: cacheFlushUnique,
              address: ip,
            }
          : null;

      const makeSrv = (): DnsRecord => ({
        type: DNS_TYPE.SRV,
        name: this._identity.serviceName,
        ttl: effectiveTtl,
        cacheFlush: cacheFlushUnique,
        priority: 0,
        weight: 0,
        port: this.port,
        target: this._identity.hostname,
      });

      const makeTxt = (): DnsRecord => ({
        type: DNS_TYPE.TXT,
        name: this._identity.serviceName,
        ttl: effectiveTtl,
        cacheFlush: cacheFlushUnique,
        entries: this.txtEntries(),
      });

      for (const q of parsed.questions) {
        if (q.qclass !== DNS_CLASS.IN && q.qclass !== DNS_CLASS.ANY) continue;
        const qname = normalizeDnsName(q.name);
        let matched = false;

        if (qname === hostTarget && (q.type === DNS_TYPE.A || q.type === DNS_TYPE.ANY)) {
          const aRec = makeA();
          if (aRec) {
            addAnswer(aRec);
            matched = true;
          }
        } else if (
          qname === serviceTypeTarget &&
          (q.type === DNS_TYPE.PTR || q.type === DNS_TYPE.ANY)
        ) {
          addAnswer({
            type: DNS_TYPE.PTR,
            name: this._identity.serviceType,
            ttl: effectiveTtl,
            cacheFlush: false,
            target: this._identity.serviceName,
          });
          addAdditional(makeSrv());
          addAdditional(makeTxt());
          const aRec = makeA();
          if (aRec) addAdditional(aRec);
          matched = true;
        } else if (
          qname === servicesEnumTarget &&
          (q.type === DNS_TYPE.PTR || q.type === DNS_TYPE.ANY)
        ) {
          addAnswer({
            type: DNS_TYPE.PTR,
            name: MDNS_SERVICES_ENUM_NAME,
            ttl: effectiveTtl,
            cacheFlush: false,
            target: this._identity.serviceType,
          });
          matched = true;
        } else if (qname === serviceNameTarget) {
          if (q.type === DNS_TYPE.SRV || q.type === DNS_TYPE.ANY) {
            addAnswer(makeSrv());
            const aRec = makeA();
            if (aRec) addAdditional(aRec);
            matched = true;
          }
          if (q.type === DNS_TYPE.TXT || q.type === DNS_TYPE.ANY) {
            addAnswer(makeTxt());
            matched = true;
          }
        }

        if (matched) {
          matchedQuestions.push(q);
          if (q.unicastResponse) wantUnicast = true;
        }
      }

      if (answerMap.size === 0) return;

      // Chặn trả lời QU unicast tới địa chỉ ngoài mạng LAN/private.
      if (wantUnicast && !isLanOrPrivateIpv4(rinfo.address, this.allowLoopbackIp)) {
        return;
      }

      // RFC 6762 §7.1: Known-Answer Suppression (bỏ qua bản ghi client đã có trong cache với TTL >= 50%).
      if (!legacyUnicast && parsed.answers.length > 0) {
        for (const [key, rec] of answerMap) {
          if (isKnownAnswer(rec, parsed.answers)) {
            answerMap.delete(key);
          }
        }
        for (const [key, rec] of additionalMap) {
          if (isKnownAnswer(rec, parsed.answers)) {
            additionalMap.delete(key);
          }
        }
        if (answerMap.size === 0) return;
      }

      // Xóa mọi bản ghi trong additionals đã xuất hiện ở answers.
      for (const key of answerMap.keys()) {
        additionalMap.delete(key);
      }

      // Rate-limit phản hồi (RFC 6762 §6: tối thiểu 1s/bản ghi cho multicast; giới hạn cửa sổ theo IP cho unicast).
      const now = this.now();
      if (!wantUnicast) {
        if (this.multicastMinIntervalMs > 0) {
          for (const key of [...answerMap.keys()]) {
            const last = this.lastMulticastSentAt.get(key);
            if (last !== undefined && now - last < this.multicastMinIntervalMs) {
              answerMap.delete(key);
            }
          }
          if (answerMap.size === 0) return;
          for (const key of answerMap.keys()) {
            this.lastMulticastSentAt.set(key, now);
          }
          if (this.lastMulticastSentAt.size > 512) {
            for (const [k, ts] of this.lastMulticastSentAt) {
              if (now - ts >= this.multicastMinIntervalMs) this.lastMulticastSentAt.delete(k);
            }
          }
        }
      } else {
        if (!this.allowUnicastTo(rinfo.address, now)) return;
      }

      const responseBuf = buildDnsPacket({
        id: legacyUnicast ? parsed.id : 0,
        flags: 0x8400, // QR=1, AA=1
        questions: legacyUnicast ? matchedQuestions : [],
        answers: [...answerMap.values()],
        additionals: [...additionalMap.values()],
      });

      if (wantUnicast && (!Number.isInteger(rinfo.port) || rinfo.port < 1 || rinfo.port > 65535)) {
        return;
      }
      const destAddr = wantUnicast ? rinfo.address : MDNS_MULTICAST_ADDR;
      const destPort = wantUnicast ? rinfo.port : MDNS_PORT;
      try {
        await this.transport.send(responseBuf, destPort, destAddr);
      } catch (sendErr) {
        if (!wantUnicast || isFatalTransportError(sendErr)) {
          this.deactivateOnError(sendErr, "send");
        } else {
          this.onErrorCallback?.(sendErr instanceof Error ? sendErr : new Error(String(sendErr)));
        }
      }
    } catch (err) {
      this.onErrorCallback?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  async stop(): Promise<void> {
    if (this.reannounceTimer) {
      clearTimeout(this.reannounceTimer);
      this.reannounceTimer = null;
    }
    this.probing = false;
    this.probeWake?.();
    this.probeWake = null;
    const transport = this.transport;
    const wasActive = this.active;
    this.active = false;
    this.transport = null;
    this.lastMulticastSentAt.clear();
    this.unicastRateBuckets.clear();
    if (!transport) return;

    if (wasActive) {
      // RFC 6762 §10.1: gửi gói goodbye TTL=0 để các thiết bị LAN xóa cache ngay.
      try {
        const goodbyeAnswers = this.buildAllRecords(0, true);
        if (goodbyeAnswers.length > 0) {
          const packet = buildDnsPacket({ id: 0, flags: 0x8400, answers: goodbyeAnswers });
          await transport.send(packet, MDNS_PORT, MDNS_MULTICAST_ADDR);
        }
      } catch {
        /* bỏ qua lỗi gửi goodbye khi socket đang tắt */
      }
      for (const iface of this.joinedInterfaces) {
        try {
          transport.dropMembership?.(MDNS_MULTICAST_ADDR, iface);
        } catch {
          /* bỏ qua lỗi dropMembership */
        }
      }
    }
    this.joinedInterfaces = [];
    await transport.close().catch(() => undefined);
  }

  getStatus(enabled: boolean, httpsPort?: number, httpsEnabled?: boolean): MdnsStatus {
    return {
      enabled,
      active: this.active,
      hostname: this._identity.hostname,
      localUrl: `http://${this._identity.hostname}:${this.port}`,
      ...(httpsEnabled && httpsPort
        ? { httpsLocalUrl: `https://${this._identity.hostname}:${httpsPort}` }
        : {}),
      serviceType: this._identity.serviceType,
      serviceName: this._identity.serviceName,
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }
}
