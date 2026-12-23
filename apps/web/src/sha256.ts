// Incremental SHA-256 (FIPS 180-4) chạy trên trình duyệt (kể cả HTTP LAN nơi crypto.subtle bị tắt),
// xử lý từng mảnh Blob/File nhỏ (O(1) RAM, không nạp cả file lớn vào bộ nhớ).

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const INITIAL_H = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

/** Giới hạn tự động tính SHA-256 phía client trên iPhone/di động (256 MB) để bảo vệ RAM/pin Safari. */
export const CLIENT_SHA256_MOBILE_MAX_BYTES = 256 * 1024 * 1024;
/** Giới hạn tự động tính SHA-256 phía client trên trình duyệt máy tính (512 MB). */
export const CLIENT_SHA256_DESKTOP_MAX_BYTES = 512 * 1024 * 1024;

export function getClientSha256MaxBytes(): number {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
  return isMobile ? CLIENT_SHA256_MOBILE_MAX_BYTES : CLIENT_SHA256_DESKTOP_MAX_BYTES;
}

export class IncrementalSha256 {
  private readonly h = new Uint32Array(INITIAL_H);
  private readonly w = new Uint32Array(64);
  private readonly block = new Uint8Array(64);
  private blockLen = 0;
  private totalBytes = 0;
  private finished = false;

  update(data: Uint8Array): this {
    if (this.finished) throw new Error('Sha256 đã hoàn tất');
    let offset = 0;
    const len = data.length;
    this.totalBytes += len;

    if (this.blockLen > 0) {
      const need = 64 - this.blockLen;
      if (len < need) {
        this.block.set(data, this.blockLen);
        this.blockLen += len;
        return this;
      }
      this.block.set(data.subarray(0, need), this.blockLen);
      this.compress(this.block, 0);
      this.blockLen = 0;
      offset = need;
    }

    while (offset + 64 <= len) {
      this.compress(data, offset);
      offset += 64;
    }

    if (offset < len) {
      this.block.set(data.subarray(offset), 0);
      this.blockLen = len - offset;
    }
    return this;
  }

  private compress(buf: Uint8Array, offset: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] =
        ((buf[j]! << 24) |
          (buf[j + 1]! << 16) |
          (buf[j + 2]! << 8) |
          buf[j + 3]!) >>>
        0;
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = this.h[0]!;
    let b = this.h[1]!;
    let c = this.h[2]!;
    let d = this.h[3]!;
    let e = this.h[4]!;
    let f = this.h[5]!;
    let g = this.h[6]!;
    let h = this.h[7]!;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h[0] = (this.h[0]! + a) >>> 0;
    this.h[1] = (this.h[1]! + b) >>> 0;
    this.h[2] = (this.h[2]! + c) >>> 0;
    this.h[3] = (this.h[3]! + d) >>> 0;
    this.h[4] = (this.h[4]! + e) >>> 0;
    this.h[5] = (this.h[5]! + f) >>> 0;
    this.h[6] = (this.h[6]! + g) >>> 0;
    this.h[7] = (this.h[7]! + h) >>> 0;
  }

  digestHex(): string {
    if (!this.finished) {
      this.finished = true;
      const padLen = this.blockLen < 56 ? 56 - this.blockLen : 120 - this.blockLen;
      const pad = new Uint8Array(padLen + 8);
      pad[0] = 0x80;
      const totalBits = this.totalBytes * 8;
      const highBits = Math.floor(totalBits / 0x1_0000_0000);
      const lowBits = totalBits >>> 0;
      const view = new DataView(pad.buffer, padLen, 8);
      view.setUint32(0, highBits >>> 0, false);
      view.setUint32(4, lowBits, false);

      let offset = 0;
      while (offset < pad.length) {
        const take = Math.min(64 - this.blockLen, pad.length - offset);
        this.block.set(pad.subarray(offset, offset + take), this.blockLen);
        this.blockLen += take;
        offset += take;
        if (this.blockLen === 64) {
          this.compress(this.block, 0);
          this.blockLen = 0;
        }
      }
    }
    let hex = '';
    for (let i = 0; i < 8; i += 1) {
      hex += this.h[i]!.toString(16).padStart(8, '0');
    }
    return hex;
  }
}

export function sha256Hex(data: Uint8Array): string {
  return new IncrementalSha256().update(data).digestHex();
}

export function isValidSha256Hex(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[0-9a-f]{64}$/i.test(raw);
}

/** Tính SHA-256 của Blob/File theo từng mảnh nhỏ (mặc định 1 MB), nhả event loop để UI không đơ. */
export async function hashBlobIncremental(
  blob: Blob,
  options: {
    chunkSize?: number;
    signal?: AbortSignal;
    onProgress?: (hashedBytes: number, totalBytes: number) => void;
  } = {},
): Promise<string> {
  const chunkSize = options.chunkSize ?? 1024 * 1024;
  const hasher = new IncrementalSha256();
  const total = blob.size;
  let offset = 0;

  while (offset < total) {
    if (options.signal?.aborted) {
      const abortErr = new Error('Đã hủy tính checksum');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const end = Math.min(total, offset + chunkSize);
    const slice = blob.slice(offset, end);
    const buf = new Uint8Array(await slice.arrayBuffer());
    hasher.update(buf);
    offset = end;
    options.onProgress?.(offset, total);
    // Nhả luồng cho trình duyệt vẽ khung hình tiến độ (đặc biệt trên Safari iOS).
    await new Promise<void>((r) => setTimeout(r, 0));
  }
  return hasher.digestHex();
}
