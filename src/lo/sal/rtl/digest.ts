// SPDX-License-Identifier: MPL-2.0
// @upstream sal/rtl/digest.cxx partial
// rtl_digest_SHA1: StarOffice's own SHA-1, still needed to open old encrypted documents (their
// start keys and checksums were made with it). It differs from SHA-1 in endSHA (tdf#114939): a
// message whose last block holds 52 to 55 bytes gets an extra block of padding. Kept as upstream
// keeps it, for compatibility; the correct SHA-1 is comphelper::Hash.

const DIGEST_CBLOCK_SHA = 64;
const DIGEST_LBLOCK_SHA = 16;

const ROTL = (a: number, n: number): number => ((a << n) | (a >>> (32 - n))) >>> 0;

/** The digest context of rtl_digest_createSHA1, with rtl_digest_updateSHA1 and rtl_digest_getSHA1. */
export class DigestSHA1 {
  private m_nA = 0; private m_nB = 0; private m_nC = 0; private m_nD = 0; private m_nE = 0;
  private m_nL = 0; private m_nH = 0;
  private readonly m_pData = new Uint8Array(DIGEST_CBLOCK_SHA);
  private m_nDatLen = 0;

  constructor() { this.initSHA(); }

  private initSHA(): void {
    this.m_nA = 0x67452301; this.m_nB = 0xefcdab89; this.m_nC = 0x98badcfe; this.m_nD = 0x10325476; this.m_nE = 0xc3d2e1f0;
    this.m_nL = this.m_nH = 0;
    this.m_pData.fill(0);
    this.m_nDatLen = 0;
  }

  /** updateSHA: one block of m_pData, read big endian (the swapLong of a little-endian machine). */
  private updateSHA(): void {
    const X = new Uint32Array(80);
    const d = this.m_pData;
    for (let i = 0; i < 16; i++) X[i] = ((d[4 * i]! << 24) | (d[4 * i + 1]! << 16) | (d[4 * i + 2]! << 8) | d[4 * i + 3]!) >>> 0;
    for (let i = 16; i < 80; i++) X[i] = ROTL(X[i - 3]! ^ X[i - 8]! ^ X[i - 14]! ^ X[i - 16]!, 1);
    let A = this.m_nA, B = this.m_nB, C = this.m_nC, D = this.m_nD, E = this.m_nE;
    for (let i = 0; i < 80; i++) {
      const F = i < 20 ? (((C ^ D) & B) ^ D) + 0x5a827999 : i < 40 ? (B ^ C ^ D) + 0x6ed9eba1 : i < 60 ? ((B & C) | (B & D) | (C & D)) + 0x8f1bbcdc : (B ^ C ^ D) + 0xca62c1d6;
      const T = (X[i]! + E + F + ROTL(A, 5)) >>> 0;
      E = D; D = C; C = ROTL(B, 30); B = A; A = T;
    }
    this.m_nA = (this.m_nA + A) >>> 0; this.m_nB = (this.m_nB + B) >>> 0; this.m_nC = (this.m_nC + C) >>> 0;
    this.m_nD = (this.m_nD + D) >>> 0; this.m_nE = (this.m_nE + E) >>> 0;
  }

  /** rtl_digest_updateSHA1. */
  update(pData: Uint8Array): void {
    let nDatLen = pData.length;
    if (nDatLen === 0) return;
    let d = 0;
    const len = (this.m_nL + nDatLen * 8) >>> 0;
    if (len < this.m_nL) this.m_nH += 1;
    this.m_nH = (this.m_nH + Math.floor(nDatLen / 0x20000000)) >>> 0;
    this.m_nL = len;
    if (this.m_nDatLen) {
      const n = DIGEST_CBLOCK_SHA - this.m_nDatLen;
      if (nDatLen < n) {
        this.m_pData.set(pData, this.m_nDatLen);
        this.m_nDatLen += nDatLen;
        return;
      }
      this.m_pData.set(pData.subarray(0, n), this.m_nDatLen);
      d += n;
      nDatLen -= n;
      this.updateSHA();
      this.m_nDatLen = 0;
    }
    while (nDatLen >= DIGEST_CBLOCK_SHA) {
      this.m_pData.set(pData.subarray(d, d + DIGEST_CBLOCK_SHA));
      d += DIGEST_CBLOCK_SHA;
      nDatLen -= DIGEST_CBLOCK_SHA;
      this.updateSHA();
    }
    this.m_pData.set(pData.subarray(d, d + nDatLen));
    this.m_nDatLen = nDatLen;
  }

  /** endSHA, with its tdf#114939 bug. */
  private endSHA(): void {
    const p = this.m_pData;
    let i = this.m_nDatLen >> 2;
    // the 0x80 byte after the data, the rest of its word zero
    p[this.m_nDatLen] = 0x80;
    for (let k = this.m_nDatLen + 1; k < 4 * (i + 1); k++) p[k] = 0;
    i += 1;
    // tdf#114939 NB: this is WRONG and should be ">" not ">=" but is not
    // fixed as this buggy SHA1 implementation is needed for compatibility
    if (i >= DIGEST_LBLOCK_SHA - 2) {
      p.fill(0, 4 * i);
      this.updateSHA();
      i = 0;
    }
    p.fill(0, 4 * i, 4 * (DIGEST_LBLOCK_SHA - 2));
    const put = (o: number, v: number) => { p[o] = v >>> 24; p[o + 1] = (v >>> 16) & 0xff; p[o + 2] = (v >>> 8) & 0xff; p[o + 3] = v & 0xff; };
    put(4 * (DIGEST_LBLOCK_SHA - 2), this.m_nH);
    put(4 * (DIGEST_LBLOCK_SHA - 1), this.m_nL);
    this.updateSHA();
  }

  /** rtl_digest_getSHA1: the digest; the context starts anew. */
  get(): Uint8Array {
    this.endSHA();
    const r = new Uint8Array(20);
    [this.m_nA, this.m_nB, this.m_nC, this.m_nD, this.m_nE].forEach((v, j) => { r[4 * j] = v >>> 24; r[4 * j + 1] = (v >>> 16) & 0xff; r[4 * j + 2] = (v >>> 8) & 0xff; r[4 * j + 3] = v & 0xff; });
    this.initSHA();
    return r;
  }
}

/** rtl_digest_SHA1: the StarOffice SHA-1 of the data. */
export function rtl_digest_SHA1(pData: Uint8Array): Uint8Array {
  const digest = new DigestSHA1();
  digest.update(pData);
  return digest.get();
}
