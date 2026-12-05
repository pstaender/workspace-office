// SPDX-License-Identifier: MPL-2.0
// @upstream comphelper/source/misc/hash.cxx reduced
// comphelper::Hash: MD5, SHA-1, SHA-256, SHA-384 and SHA-512, and the salted, iterated password
// hash of the Microsoft formats. Upstream calls NSS (or OpenSSL); here the digests are computed by
// the functions below (FIPS 180-4, RFC 1321), synchronously as upstream's are: the password hashes
// iterate 50000 to 100000 times, too often for an asynchronous WebCrypto digest per iteration.

export const HashType = { MD5: 0, SHA1: 1, SHA256: 2, SHA384: 3, SHA512: 4 } as const;
export type HashType = (typeof HashType)[keyof typeof HashType];

export const MD5_HASH_LENGTH = 16;
export const SHA1_HASH_LENGTH = 20;
export const SHA256_HASH_LENGTH = 32;
export const SHA384_HASH_LENGTH = 48;
export const SHA512_HASH_LENGTH = 64;

/** Hash::IterCount: where the iteration number goes in each iteration's input. */
export const IterCount = { NONE: 0, PREPEND: 1, APPEND: 2 } as const;
export type IterCount = (typeof IterCount)[keyof typeof IterCount];

// --- the compression functions ---

const rotl = (x: number, n: number): number => (x << n) | (x >>> (32 - n));

const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);

function md5Block(h: Int32Array, b: Uint8Array, o: number): void {
  const w = new Int32Array(16);
  for (let i = 0; i < 16; i++) w[i] = b[o + 4 * i]! | (b[o + 4 * i + 1]! << 8) | (b[o + 4 * i + 2]! << 16) | (b[o + 4 * i + 3]! << 24);
  let a = h[0]!, bb = h[1]!, c = h[2]!, d = h[3]!;
  for (let i = 0; i < 64; i++) {
    let f: number, g: number;
    if (i < 16) { f = (bb & c) | (~bb & d); g = i; }
    else if (i < 32) { f = (d & bb) | (~d & c); g = (5 * i + 1) & 15; }
    else if (i < 48) { f = bb ^ c ^ d; g = (3 * i + 5) & 15; }
    else { f = c ^ (bb | ~d); g = (7 * i) & 15; }
    const t = d;
    d = c; c = bb;
    bb = (bb + rotl((a + f + MD5_K[i]! + w[g]!) | 0, MD5_S[i]!)) | 0;
    a = t;
  }
  h[0] = (h[0]! + a) | 0; h[1] = (h[1]! + bb) | 0; h[2] = (h[2]! + c) | 0; h[3] = (h[3]! + d) | 0;
}

function sha1Block(h: Int32Array, b: Uint8Array, o: number): void {
  const w = new Int32Array(80);
  for (let i = 0; i < 16; i++) w[i] = (b[o + 4 * i]! << 24) | (b[o + 4 * i + 1]! << 16) | (b[o + 4 * i + 2]! << 8) | b[o + 4 * i + 3]!;
  for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
  let a = h[0]!, bb = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!;
  for (let i = 0; i < 80; i++) {
    const f = i < 20 ? ((bb & c) | (~bb & d)) + 0x5a827999 : i < 40 ? (bb ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((bb & c) | (bb & d) | (c & d)) + 0x8f1bbcdc : (bb ^ c ^ d) + 0xca62c1d6;
    const t = (rotl(a, 5) + f + e + w[i]!) | 0;
    e = d; d = c; c = rotl(bb, 30); bb = a; a = t;
  }
  h[0] = (h[0]! + a) | 0; h[1] = (h[1]! + bb) | 0; h[2] = (h[2]! + c) | 0; h[3] = (h[3]! + d) | 0; h[4] = (h[4]! + e) | 0;
}

const SHA256_K = Int32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

function sha256Block(h: Int32Array, b: Uint8Array, o: number): void {
  const w = new Int32Array(64);
  for (let i = 0; i < 16; i++) w[i] = (b[o + 4 * i]! << 24) | (b[o + 4 * i + 1]! << 16) | (b[o + 4 * i + 2]! << 8) | b[o + 4 * i + 3]!;
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15]!, y = w[i - 2]!;
    const s0 = rotl(x, 25) ^ rotl(x, 14) ^ (x >>> 3), s1 = rotl(y, 15) ^ rotl(y, 13) ^ (y >>> 10);
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
  }
  let a = h[0]!, bb = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!;
  for (let i = 0; i < 64; i++) {
    const S1 = rotl(e, 26) ^ rotl(e, 21) ^ rotl(e, 7);
    const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + SHA256_K[i]! + w[i]!) | 0;
    const S0 = rotl(a, 30) ^ rotl(a, 19) ^ rotl(a, 10);
    const t2 = (S0 + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
    hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
  }
  h[0] = (h[0]! + a) | 0; h[1] = (h[1]! + bb) | 0; h[2] = (h[2]! + c) | 0; h[3] = (h[3]! + d) | 0;
  h[4] = (h[4]! + e) | 0; h[5] = (h[5]! + f) | 0; h[6] = (h[6]! + g) | 0; h[7] = (h[7]! + hh) | 0;
}

/** SHA-512's round constants as high and low 32-bit halves. */
const SHA512_K = Int32Array.from([
  0x428a2f98, 0xd728ae22, 0x71374491, 0x23ef65cd, 0xb5c0fbcf, 0xec4d3b2f, 0xe9b5dba5, 0x8189dbbc, 0x3956c25b, 0xf348b538, 0x59f111f1, 0xb605d019,
  0x923f82a4, 0xaf194f9b, 0xab1c5ed5, 0xda6d8118, 0xd807aa98, 0xa3030242, 0x12835b01, 0x45706fbe, 0x243185be, 0x4ee4b28c, 0x550c7dc3, 0xd5ffb4e2,
  0x72be5d74, 0xf27b896f, 0x80deb1fe, 0x3b1696b1, 0x9bdc06a7, 0x25c71235, 0xc19bf174, 0xcf692694, 0xe49b69c1, 0x9ef14ad2, 0xefbe4786, 0x384f25e3,
  0x0fc19dc6, 0x8b8cd5b5, 0x240ca1cc, 0x77ac9c65, 0x2de92c6f, 0x592b0275, 0x4a7484aa, 0x6ea6e483, 0x5cb0a9dc, 0xbd41fbd4, 0x76f988da, 0x831153b5,
  0x983e5152, 0xee66dfab, 0xa831c66d, 0x2db43210, 0xb00327c8, 0x98fb213f, 0xbf597fc7, 0xbeef0ee4, 0xc6e00bf3, 0x3da88fc2, 0xd5a79147, 0x930aa725,
  0x06ca6351, 0xe003826f, 0x14292967, 0x0a0e6e70, 0x27b70a85, 0x46d22ffc, 0x2e1b2138, 0x5c26c926, 0x4d2c6dfc, 0x5ac42aed, 0x53380d13, 0x9d95b3df,
  0x650a7354, 0x8baf63de, 0x766a0abb, 0x3c77b2a8, 0x81c2c92e, 0x47edaee6, 0x92722c85, 0x1482353b, 0xa2bfe8a1, 0x4cf10364, 0xa81a664b, 0xbc423001,
  0xc24b8b70, 0xd0f89791, 0xc76c51a3, 0x0654be30, 0xd192e819, 0xd6ef5218, 0xd6990624, 0x5565a910, 0xf40e3585, 0x5771202a, 0x106aa070, 0x32bbd1b8,
  0x19a4c116, 0xb8d2d0c8, 0x1e376c08, 0x5141ab53, 0x2748774c, 0xdf8eeb99, 0x34b0bcb5, 0xe19b48a8, 0x391c0cb3, 0xc5c95a63, 0x4ed8aa4a, 0xe3418acb,
  0x5b9cca4f, 0x7763e373, 0x682e6ff3, 0xd6b2b8a3, 0x748f82ee, 0x5defb2fc, 0x78a5636f, 0x43172f60, 0x84c87814, 0xa1f0ab72, 0x8cc70208, 0x1a6439ec,
  0x90befffa, 0x23631e28, 0xa4506ceb, 0xde82bde9, 0xbef9a3f7, 0xb2c67915, 0xc67178f2, 0xe372532b, 0xca273ece, 0xea26619c, 0xd186b8c7, 0x21c0c207,
  0xeada7dd6, 0xcde0eb1e, 0xf57d4f7f, 0xee6ed178, 0x06f067aa, 0x72176fba, 0x0a637dc5, 0xa2c898a6, 0x113f9804, 0xbef90dae, 0x1b710b35, 0x131c471b,
  0x28db77f5, 0x23047d84, 0x32caab7b, 0x40c72493, 0x3c9ebe0a, 0x15c9bebc, 0x431d67c4, 0x9c100d4c, 0x4cc5d4be, 0xcb3e42b6, 0x597f299c, 0xfc657e2a,
  0x5fcb6fab, 0x3ad6faec, 0x6c44198c, 0x4a475817]);

function sha512Block(h: Int32Array, b: Uint8Array, o: number): void {
  const w = new Int32Array(160);
  for (let i = 0; i < 32; i++) w[i] = (b[o + 4 * i]! << 24) | (b[o + 4 * i + 1]! << 16) | (b[o + 4 * i + 2]! << 8) | b[o + 4 * i + 3]!;
  for (let i = 16; i < 80; i++) {
    // σ0 = rotr1 ^ rotr8 ^ shr7, σ1 = rotr19 ^ rotr61 ^ shr6
    let xh = w[2 * (i - 15)]!, xl = w[2 * (i - 15) + 1]!;
    const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
    const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
    xh = w[2 * (i - 2)]!; xl = w[2 * (i - 2) + 1]!;
    const s1h = ((xh >>> 19) | (xl << 13)) ^ ((xl >>> 29) | (xh << 3)) ^ (xh >>> 6);
    const s1l = ((xl >>> 19) | (xh << 13)) ^ ((xh >>> 29) | (xl << 3)) ^ ((xl >>> 6) | (xh << 26));
    const l = (s0l >>> 0) + (s1l >>> 0) + (w[2 * (i - 7) + 1]! >>> 0) + (w[2 * (i - 16) + 1]! >>> 0);
    const hi = s0h + s1h + w[2 * (i - 7)]! + w[2 * (i - 16)]! + Math.floor(l / 0x100000000);
    w[2 * i] = hi | 0; w[2 * i + 1] = l | 0;
  }
  const v = Int32Array.from(h);
  for (let i = 0; i < 80; i++) {
    const ah = v[0]!, al = v[1]!, bh = v[2]!, bl = v[3]!, ch = v[4]!, cl = v[5]!, dh = v[6]!, dl = v[7]!;
    const eh = v[8]!, el = v[9]!, fh = v[10]!, fl = v[11]!, gh = v[12]!, gl = v[13]!, hh = v[14]!, hl = v[15]!;
    // Σ1(e) = rotr14 ^ rotr18 ^ rotr41
    const S1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
    const S1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
    const chh = (eh & fh) ^ (~eh & gh), chl = (el & fl) ^ (~el & gl);
    let t1l = (hl >>> 0) + (S1l >>> 0) + (chl >>> 0) + (SHA512_K[2 * i + 1]! >>> 0) + (w[2 * i + 1]! >>> 0);
    const t1h = (hh + S1h + chh + SHA512_K[2 * i]! + w[2 * i]! + Math.floor(t1l / 0x100000000)) | 0;
    t1l |= 0;
    // Σ0(a) = rotr28 ^ rotr34 ^ rotr39
    const S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
    const S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
    const majh = (ah & bh) ^ (ah & ch) ^ (bh & ch), majl = (al & bl) ^ (al & cl) ^ (bl & cl);
    const t2l = (S0l >>> 0) + (majl >>> 0);
    const t2h = (S0h + majh + Math.floor(t2l / 0x100000000)) | 0;
    v[14] = gh; v[15] = gl; v[12] = fh; v[13] = fl; v[10] = eh; v[11] = el;
    const nel = (dl >>> 0) + (t1l >>> 0);
    v[8] = (dh + t1h + Math.floor(nel / 0x100000000)) | 0; v[9] = nel | 0;
    v[6] = ch; v[7] = cl; v[4] = bh; v[5] = bl; v[2] = ah; v[3] = al;
    const nal = (t1l >>> 0) + (t2l >>> 0);
    v[0] = (t1h + t2h + Math.floor(nal / 0x100000000)) | 0; v[1] = nal | 0;
  }
  for (let i = 0; i < 16; i += 2) {
    const l = (h[i + 1]! >>> 0) + (v[i + 1]! >>> 0);
    h[i] = (h[i]! + v[i]! + Math.floor(l / 0x100000000)) | 0; h[i + 1] = l | 0;
  }
}

interface Algo { block: number; init: number[]; out: number; fn: (h: Int32Array, b: Uint8Array, o: number) => void; le: boolean; len128: boolean }

const ALGOS: Record<HashType, Algo> = {
  [HashType.MD5]: { block: 64, init: [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476], out: 16, fn: md5Block, le: true, len128: false },
  [HashType.SHA1]: { block: 64, init: [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], out: 20, fn: sha1Block, le: false, len128: false },
  [HashType.SHA256]: { block: 64, init: [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], out: 32, fn: sha256Block, le: false, len128: false },
  [HashType.SHA384]: { block: 128, init: [0xcbbb9d5d, 0xc1059ed8, 0x629a292a, 0x367cd507, 0x9159015a, 0x3070dd17, 0x152fecd8, 0xf70e5939, 0x67332667, 0xffc00b31, 0x8eb44a87, 0x68581511, 0xdb0c2e0d, 0x64f98fa7, 0x47b5481d, 0xbefa4fa4], out: 48, fn: sha512Block, le: false, len128: true },
  [HashType.SHA512]: { block: 128, init: [0x6a09e667, 0xf3bcc908, 0xbb67ae85, 0x84caa73b, 0x3c6ef372, 0xfe94f82b, 0xa54ff53a, 0x5f1d36f1, 0x510e527f, 0xade682d1, 0x9b05688c, 0x2b3e6c1f, 0x1f83d9ab, 0xfb41bd6b, 0x5be0cd19, 0x137e2179], out: 64, fn: sha512Block, le: false, len128: true },
};

/** comphelper::Hash: a digest computed over the data given to update(). */
export class Hash {
  private readonly a: Algo;
  private h!: Int32Array;
  private buf!: Uint8Array;
  private nBuf = 0;
  private nTotal = 0;

  private readonly meType: HashType;

  constructor(eType: HashType) {
    this.meType = eType;
    this.a = ALGOS[eType];
    this.initialize();
  }

  initialize(): void {
    this.h = Int32Array.from(this.a.init);
    this.buf = new Uint8Array(this.a.block);
    this.nBuf = 0;
    this.nTotal = 0;
  }

  update(pInput: Uint8Array, length = pInput.length): void {
    const { block, fn } = this.a;
    let i = 0;
    this.nTotal += length;
    if (this.nBuf) {
      const n = Math.min(length, block - this.nBuf);
      this.buf.set(pInput.subarray(0, n), this.nBuf);
      this.nBuf += n; i = n;
      if (this.nBuf < block) return;
      fn(this.h, this.buf, 0);
      this.nBuf = 0;
    }
    for (; i + block <= length; i += block) fn(this.h, pInput, i);
    if (i < length) { this.buf.set(pInput.subarray(i, length), 0); this.nBuf = length - i; }
  }

  finalize(): Uint8Array {
    const { block, fn, le, len128, out } = this.a;
    const lenBytes = len128 ? 16 : 8;
    const pad = new Uint8Array(block * 2);
    pad.set(this.buf.subarray(0, this.nBuf));
    pad[this.nBuf] = 0x80;
    const n = this.nBuf + 1 + lenBytes <= block ? block : block * 2;
    const bits = this.nTotal * 8;
    const hi = Math.floor(bits / 0x100000000), lo = bits >>> 0;
    if (le) {
      for (let k = 0; k < 4; k++) { pad[n - 8 + k] = (lo >>> (8 * k)) & 0xff; pad[n - 4 + k] = (hi >>> (8 * k)) & 0xff; }
    } else {
      for (let k = 0; k < 4; k++) { pad[n - 1 - k] = (lo >>> (8 * k)) & 0xff; pad[n - 5 - k] = (hi >>> (8 * k)) & 0xff; }
    }
    for (let o = 0; o < n; o += block) fn(this.h, pad, o);
    const r = new Uint8Array(out);
    for (let k = 0; k < out; k++) {
      const word = this.h[k >> 2]!;
      r[k] = le ? (word >>> (8 * (k & 3))) & 0xff : (word >>> (24 - 8 * (k & 3))) & 0xff;
    }
    this.initialize();
    return r;
  }

  getLength(): number { return this.a.out; }

  get type(): HashType { return this.meType; }

  static calculateHash(pInput: Uint8Array, eType: HashType): Uint8Array {
    const aHash = new Hash(eType);
    aHash.update(pInput);
    return aHash.finalize();
  }

  /**
   * The salted hash (pSalt prepended to pInput) iterated nSpinCount times, each iteration hashing
   * the previous hash with the iteration number (4 bytes little endian) prepended, appended or not.
   */
  static calculateSaltedHash(pInput: Uint8Array, pSalt: Uint8Array | null, nSpinCount: number, eIterCount: IterCount, eType: HashType): Uint8Array {
    const nSaltLen = pSalt ? pSalt.length : 0;
    if (!nSaltLen && !nSpinCount) return Hash.calculateHash(pInput, eType);

    const aHash = new Hash(eType);
    if (nSaltLen) {
      const initialData = new Uint8Array(nSaltLen + pInput.length);
      initialData.set(pSalt!, 0);
      initialData.set(pInput, nSaltLen);
      aHash.update(initialData);
    } else aHash.update(pInput);
    let hash = aHash.finalize();

    if (nSpinCount) {
      const nAddIter = eIterCount === IterCount.NONE ? 0 : 4;
      const nIterPos = eIterCount === IterCount.APPEND ? hash.length : 0;
      const nHashPos = eIterCount === IterCount.PREPEND ? nAddIter : 0;
      const data = new Uint8Array(hash.length + nAddIter);
      const aReHash = new Hash(eType);
      for (let i = 0; i < nSpinCount; ++i) {
        data.set(hash, nHashPos);
        if (nAddIter) { data[nIterPos] = i & 0xff; data[nIterPos + 1] = (i >>> 8) & 0xff; data[nIterPos + 2] = (i >>> 16) & 0xff; data[nIterPos + 3] = (i >>> 24) & 0xff; }
        aReHash.update(data);
        hash = aReHash.finalize();
      }
    }
    return hash;
  }

  /** The password (UTF-16 little endian) hashed with its salt prepended, iterated nSpinCount times. */
  static calculatePasswordHash(rPassword: string, rSaltValue: Uint8Array, nSpinCount: number, eIterCount: IterCount, eType: HashType): Uint8Array {
    const pass = new Uint8Array(rPassword.length * 2);
    for (let i = 0; i < rPassword.length; i++) { const c = rPassword.charCodeAt(i); pass[2 * i] = c & 0xff; pass[2 * i + 1] = c >> 8; }
    return Hash.calculateSaltedHash(pass, rSaltValue, nSpinCount, eIterCount, eType);
  }
}
