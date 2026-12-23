// Tùy chọn HTTPS mạng nhà (mặc định TẮT) — 0 dependency bên ngoài.
// Sinh Local Root CA + chứng chỉ máy chủ X.509v3 ECDSA P-256 bằng node:crypto + ASN.1 DER thuần,
// tương thích cả Windows lẫn Linux mà không cần cài OpenSSL CLI.
// CẢNH BÁO: chứng chỉ tự sinh khiến iPhone cảnh báo cho tới khi người dùng tự cài & bật tin cậy
// CA cục bộ (ca-cert.pem); khóa riêng ca-key.pem được lưu 0600 và KHÔNG BAO GIỜ gửi qua API.
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LocalTlsStatus } from "@airbridge/shared";
import { AIRBRIDGE_HTTPS_PORT } from "@airbridge/shared";
import { sanitizeMdnsHostLabel } from "./mdns.js";
import { readJson, writeJsonAtomic } from "./store.js";

// ---- ASN.1 DER primitives tối giản (RFC 5280) ----

function derLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSequence(items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derExplicit(tagNum: number, content: Buffer): Buffer {
  return derTag(0xa0 | tagNum, content);
}

function derContextPrimitive(tagNum: number, content: Buffer): Buffer {
  return derTag(0x80 | tagNum, content);
}

function derInteger(buf: Buffer): Buffer {
  // Bỏ số 0 dư đầu chuỗi nhưng giữ byte 0x00 nếu bit dấu MSB = 1 để luôn là số dương.
  let start = 0;
  while (start < buf.length - 1 && buf[start] === 0 && (buf[start + 1]! & 0x80) === 0) {
    start += 1;
  }
  let sliced = buf.subarray(start);
  if ((sliced[0]! & 0x80) !== 0) {
    sliced = Buffer.concat([Buffer.from([0x00]), sliced]);
  }
  return derTag(0x02, sliced);
}

function derSmallInt(n: number): Buffer {
  return derInteger(Buffer.from([n & 0xff]));
}

function derBoolean(value: boolean): Buffer {
  return derTag(0x01, Buffer.from([value ? 0xff : 0x00]));
}

function derOctetString(buf: Buffer): Buffer {
  return derTag(0x04, buf);
}

function derBitString(buf: Buffer, unusedBits = 0): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([unusedBits]), buf]));
}

function derUtf8String(str: string): Buffer {
  return derTag(0x0c, Buffer.from(str, "utf8"));
}

function derOid(oid: string): Buffer {
  const parts = oid.split(".").map((s) => Number(s));
  if (parts.length < 2) throw new Error(`OID không hợp lệ: ${oid}`);
  const out: number[] = [parts[0]! * 40 + parts[1]!];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i]!;
    const stack: number[] = [val & 0x7f];
    val = Math.floor(val / 128);
    while (val > 0) {
      stack.unshift((val & 0x7f) | 0x80);
      val = Math.floor(val / 128);
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}

function derTime(date: Date): Buffer {
  const y = date.getUTCFullYear();
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mi = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  if (y >= 1950 && y <= 2049) {
    const yy = pad(y % 100);
    return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, "ascii"));
  }
  return derTag(0x18, Buffer.from(`${pad(y, 4)}${mm}${dd}${hh}${mi}${ss}Z`, "ascii"));
}

function derName(entries: { oid: string; value: string }[]): Buffer {
  return derSequence(
    entries.map((e) => derSet([derSequence([derOid(e.oid), derUtf8String(e.value)])])),
  );
}

function derExtension(oid: string, valueDer: Buffer, critical = false): Buffer {
  const fields: Buffer[] = [derOid(oid)];
  if (critical) fields.push(derBoolean(true));
  fields.push(derOctetString(valueDer));
  return derSequence(fields);
}

function ipv4ToBuffer(ip: string): Buffer | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const bytes = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (bytes.some((b) => b < 0 || b > 255)) return null;
  return Buffer.from(bytes);
}

function derToPem(label: string, der: Buffer): string {
  const b64 = der.toString("base64");
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

// OIDs chuẩn RFC 5280 / RFC 5758
const OID_ECDSA_SHA256 = "1.2.840.10045.4.3.2";
const OID_CN = "2.5.4.3";
const OID_ORG = "2.5.4.10";
const OID_SUBJECT_KEY_ID = "2.5.29.14";
const OID_KEY_USAGE = "2.5.29.15";
const OID_SAN = "2.5.29.17";
const OID_BASIC_CONSTRAINTS = "2.5.29.19";
const OID_AUTHORITY_KEY_ID = "2.5.29.35";
const OID_EXT_KEY_USAGE = "2.5.29.37";
const OID_EKU_SERVER_AUTH = "1.3.6.1.5.5.7.3.1";

function randomSerial(): Buffer {
  const buf = crypto.randomBytes(16);
  buf[0] = (buf[0]! & 0x7f) | 0x01; // luôn dương và khác 0
  return buf;
}

function computeSki(spkiDer: Buffer): Buffer {
  return crypto.createHash("sha1").update(spkiDer).digest();
}

function signCertificate(params: {
  subject: { oid: string; value: string }[];
  issuer: { oid: string; value: string }[];
  notBefore: Date;
  notAfter: Date;
  subjectPublicKey: crypto.KeyObject;
  issuerPrivateKey: crypto.KeyObject;
  extensions: Buffer[];
}): string {
  const spkiDer = params.subjectPublicKey.export({ type: "spki", format: "der" }) as Buffer;
  const sigAlg = derSequence([derOid(OID_ECDSA_SHA256)]);

  const tbs = derSequence([
    derExplicit(0, derSmallInt(2)), // v3 (0-indexed => 2)
    derInteger(randomSerial()),
    sigAlg,
    derName(params.issuer),
    derSequence([derTime(params.notBefore), derTime(params.notAfter)]),
    derName(params.subject),
    spkiDer,
    derExplicit(3, derSequence(params.extensions)),
  ]);

  const signature = crypto.sign("sha256", tbs, params.issuerPrivateKey);
  const certDer = derSequence([tbs, sigAlg, derBitString(signature, 0)]);
  return derToPem("CERTIFICATE", certDer);
}

export interface GeneratedTlsBundle {
  caCertPem: string;
  caKeyPem: string;
  serverCertPem: string;
  serverKeyPem: string;
  caFingerprint: string;
  leafFingerprint: string;
  validFrom: string;
  validTo: string;
  sanIps: string[];
  sanDns: string[];
}

export function collectLocalSanTargets(extraIps: string[] = []): {
  sanIps: string[];
  sanDns: string[];
} {
  const ips = new Set<string>(["127.0.0.1"]);
  for (const ip of extraIps) {
    if (ipv4ToBuffer(ip)) ips.add(ip);
  }
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family === "IPv4" && ipv4ToBuffer(iface.address)) {
        ips.add(iface.address);
      }
    }
  }
  const host = sanitizeMdnsHostLabel(os.hostname());
  const dns = new Set<string>(["localhost"]);
  if (host) {
    dns.add(host);
    dns.add(`${host}.local`);
  }
  return { sanIps: [...ips], sanDns: [...dns] };
}

/**
 * Sinh bộ CA cục bộ (10 năm) + chứng chỉ server LAN (365 ngày <= 398 ngày giới hạn Apple ATS).
 * Chạy hoàn toàn bằng Node crypto built-in (0 dependency, hoạt động trên Windows & Linux).
 */
export function generateLocalTlsBundle(options: {
  hostname?: string;
  sanIps?: string[];
  sanDns?: string[];
  leafValidityDays?: number;
  now?: Date;
} = {}): GeneratedTlsBundle {
  const now = options.now ?? new Date();
  const host = (options.hostname ?? os.hostname() ?? "AirBridge").slice(0, 48);
  const defaults = collectLocalSanTargets();
  const sanIps = (options.sanIps ?? defaults.sanIps).filter((ip) => ipv4ToBuffer(ip) !== null);
  if (!sanIps.includes("127.0.0.1")) sanIps.unshift("127.0.0.1");
  const sanDns = (options.sanDns ?? defaults.sanDns).filter((d) => /^[a-z0-9.-]+$/i.test(d));
  if (!sanDns.includes("localhost")) sanDns.unshift("localhost");

  // Apple iOS/macOS ATS yêu cầu chứng chỉ TLS có thời hạn <= 398 ngày.
  const leafDays = Math.min(390, Math.max(1, options.leafValidityDays ?? 365));
  const notBefore = new Date(now.getTime() - 5 * 60_000); // lùi 5 phút tránh lệch đồng hồ nhẹ
  const caNotAfter = new Date(now.getTime() + 3650 * 24 * 60 * 60 * 1000);
  const leafNotAfter = new Date(now.getTime() + leafDays * 24 * 60 * 60 * 1000);

  const caKeys = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const leafKeys = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });

  const caSpki = caKeys.publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const leafSpki = leafKeys.publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const caSki = computeSki(caSpki);
  const leafSki = computeSki(leafSpki);

  const caSubject = [
    { oid: OID_ORG, value: "AirBridge Local" },
    { oid: OID_CN, value: `AirBridge Local CA (${host})` },
  ];
  const leafSubject = [
    { oid: OID_ORG, value: "AirBridge Local" },
    { oid: OID_CN, value: `AirBridge LAN (${host})` },
  ];

  const caCertPem = signCertificate({
    subject: caSubject,
    issuer: caSubject,
    notBefore,
    notAfter: caNotAfter,
    subjectPublicKey: caKeys.publicKey,
    issuerPrivateKey: caKeys.privateKey,
    extensions: [
      // BasicConstraints critical CA:TRUE, pathLenConstraint=0
      derExtension(OID_BASIC_CONSTRAINTS, derSequence([derBoolean(true), derSmallInt(0)]), true),
      // KeyUsage critical: keyCertSign (bit 5) + cRLSign (bit 6) => 0x06, unusedBits=1
      derExtension(OID_KEY_USAGE, derBitString(Buffer.from([0x06]), 1), true),
      derExtension(OID_SUBJECT_KEY_ID, derOctetString(caSki), false),
    ],
  });

  const sanEntries: Buffer[] = [];
  for (const d of sanDns) {
    sanEntries.push(derContextPrimitive(2, Buffer.from(d, "ascii")));
  }
  for (const ip of sanIps) {
    const ipBuf = ipv4ToBuffer(ip);
    if (ipBuf) sanEntries.push(derContextPrimitive(7, ipBuf));
  }
  // IPv6 loopback ::1
  sanEntries.push(
    derContextPrimitive(7, Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])),
  );

  const serverCertPem = signCertificate({
    subject: leafSubject,
    issuer: caSubject,
    notBefore,
    notAfter: leafNotAfter,
    subjectPublicKey: leafKeys.publicKey,
    issuerPrivateKey: caKeys.privateKey,
    extensions: [
      // BasicConstraints critical CA:FALSE
      derExtension(OID_BASIC_CONSTRAINTS, derSequence([]), true),
      // KeyUsage critical: digitalSignature (bit 0) => 0x80, unusedBits=7
      derExtension(OID_KEY_USAGE, derBitString(Buffer.from([0x80]), 7), true),
      // ExtKeyUsage: serverAuth
      derExtension(OID_EXT_KEY_USAGE, derSequence([derOid(OID_EKU_SERVER_AUTH)]), false),
      derExtension(OID_SAN, derSequence(sanEntries), false),
      derExtension(OID_SUBJECT_KEY_ID, derOctetString(leafSki), false),
      derExtension(OID_AUTHORITY_KEY_ID, derSequence([derContextPrimitive(0, caSki)]), false),
    ],
  });

  const caX509 = new crypto.X509Certificate(caCertPem);
  const leafX509 = new crypto.X509Certificate(serverCertPem);

  return {
    caCertPem,
    caKeyPem: caKeys.privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    serverCertPem,
    serverKeyPem: leafKeys.privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    caFingerprint: caX509.fingerprint256,
    leafFingerprint: leafX509.fingerprint256,
    validFrom: new Date(leafX509.validFrom).toISOString(),
    validTo: new Date(leafX509.validTo).toISOString(),
    sanIps,
    sanDns,
  };
}

interface StoredTlsMeta {
  caFingerprint: string;
  leafFingerprint: string;
  validFrom: string;
  validTo: string;
  sanIps: string[];
  sanDns: string[];
  createdAt: string;
}

export class LocalTlsManager {
  readonly tlsDir: string;
  readonly caCertPath: string;
  readonly caKeyPath: string;
  readonly serverCertPath: string;
  readonly serverKeyPath: string;
  readonly metaPath: string;

  constructor(dataDir: string) {
    this.tlsDir = path.join(dataDir, "tls");
    this.caCertPath = path.join(this.tlsDir, "ca-cert.pem");
    this.caKeyPath = path.join(this.tlsDir, "ca-key.pem");
    this.serverCertPath = path.join(this.tlsDir, "server-cert.pem");
    this.serverKeyPath = path.join(this.tlsDir, "server-key.pem");
    this.metaPath = path.join(this.tlsDir, "meta.json");
  }

  async generateOrRotate(extraIps: string[] = []): Promise<GeneratedTlsBundle> {
    await fsp.mkdir(this.tlsDir, { recursive: true });
    const defaults = collectLocalSanTargets(extraIps);
    const bundle = generateLocalTlsBundle({
      sanIps: defaults.sanIps,
      sanDns: defaults.sanDns,
    });
    // Khóa riêng ghi quyền 0o600; KHÔNG BAO GIỜ phục vụ qua HTTP.
    await fsp.writeFile(this.caKeyPath, bundle.caKeyPem, { mode: 0o600 });
    await fsp.writeFile(this.serverKeyPath, bundle.serverKeyPem, { mode: 0o600 });
    await fsp.writeFile(this.caCertPath, bundle.caCertPem, { mode: 0o644 });
    await fsp.writeFile(this.serverCertPath, bundle.serverCertPem, { mode: 0o644 });
    const meta: StoredTlsMeta = {
      caFingerprint: bundle.caFingerprint,
      leafFingerprint: bundle.leafFingerprint,
      validFrom: bundle.validFrom,
      validTo: bundle.validTo,
      sanIps: bundle.sanIps,
      sanDns: bundle.sanDns,
      createdAt: new Date().toISOString(),
    };
    await writeJsonAtomic(this.metaPath, meta);
    return bundle;
  }

  async loadServerCredentials(): Promise<{ key: string; cert: string; ca: string } | null> {
    try {
      const [key, cert, ca] = await Promise.all([
        fsp.readFile(this.serverKeyPath, "utf8"),
        fsp.readFile(this.serverCertPath, "utf8"),
        fsp.readFile(this.caCertPath, "utf8"),
      ]);
      return { key, cert, ca };
    } catch {
      return null;
    }
  }

  async readCaCertPem(): Promise<string | null> {
    return fsp.readFile(this.caCertPath, "utf8").catch(() => null);
  }

  async removeAll(): Promise<void> {
    await fsp.rm(this.tlsDir, { recursive: true, force: true }).catch(() => undefined);
  }

  async getStatus(params: {
    enabled: boolean;
    active: boolean;
    lanIpAddress: string;
    httpsPort?: number;
  }): Promise<LocalTlsStatus> {
    const httpsPort = params.httpsPort ?? AIRBRIDGE_HTTPS_PORT;
    const creds = await this.loadServerCredentials();
    const meta = await readJson<StoredTlsMeta | null>(this.metaPath, null);
    const hasCert = Boolean(creds && meta);
    return {
      enabled: params.enabled,
      active: params.active,
      httpsPort,
      ...(params.enabled || params.active
        ? { httpsUrl: `https://${params.lanIpAddress}:${httpsPort}` }
        : {}),
      hasCert,
      ...(meta
        ? {
            caFingerprint: meta.caFingerprint,
            leafFingerprint: meta.leafFingerprint,
            validFrom: meta.validFrom,
            validTo: meta.validTo,
            sanIps: meta.sanIps,
            sanDns: meta.sanDns,
          }
        : {}),
      restartRequired: params.enabled !== params.active,
    };
  }
}
