// SPDX-License-Identifier: MPL-2.0
// @upstream comphelper/source/crypto/Crypto.cxx reduced
// comphelper::Encrypt, Decrypt and CryptoHash (HMAC): AES in ECB and CBC mode without padding, as
// the Microsoft document encryption uses it. Upstream's implementations (Crypto_NSS.cxx,
// Crypto_OpenSSL.cxx) call a crypto library; here AES is the block cipher of FIPS-197, computed
// synchronously as upstream's is (the OOXML engines decrypt small blocks many times). A context
// keeps its CBC chaining value from one update() to the next, as NSS's does.
import { Hash, HashType } from '../misc/hash.ts';

export const CryptoType = { UNKNOWN: 0, AES_128_ECB: 1, AES_128_CBC: 2, AES_192_ECB: 3, AES_192_CBC: 4, AES_256_ECB: 5, AES_256_CBC: 6 } as const;
export type CryptoType = (typeof CryptoType)[keyof typeof CryptoType];

export const CryptoHashType = { SHA1: 0, SHA256: 1, SHA384: 2, SHA512: 3 } as const;
export type CryptoHashType = (typeof CryptoHashType)[keyof typeof CryptoHashType];

// --- AES (FIPS-197) ---

const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
const T0 = new Uint32Array(256), T1 = new Uint32Array(256), T2 = new Uint32Array(256), T3 = new Uint32Array(256);
const D0 = new Uint32Array(256), D1 = new Uint32Array(256), D2 = new Uint32Array(256), D3 = new Uint32Array(256);
(() => {
  const d = new Uint8Array(256), th = new Uint8Array(256);
  for (let i = 0; i < 256; i++) th[(d[i] = (i << 1) ^ ((i >> 7) * 0x11b)) ^ i] = i;
  // the S-box from the multiplicative inverse and the affine map
  for (let x = 0, xInv = 0; !SBOX[x]; x ^= d[x] || 1, xInv = th[xInv] || 1) {
    let s = xInv ^ (xInv << 1) ^ (xInv << 2) ^ (xInv << 3) ^ (xInv << 4);
    s = (s >> 8) ^ (s & 0xff) ^ 0x63;
    SBOX[x] = s; INV_SBOX[s] = x;
    const x2 = d[x]!, x4 = d[x2]!, x8 = d[x4]!;
    let tDec = (x8 * 0x1010101) ^ (x4 * 0x10001) ^ (x2 * 0x101) ^ (x * 0x1010100);
    let tEnc = (d[s]! * 0x101) ^ (s * 0x1010100);
    for (let k = 0; k < 4; k++) {
      tEnc = (tEnc << 24) ^ (tEnc >>> 8);
      tDec = (tDec << 24) ^ (tDec >>> 8);
      [T0, T1, T2, T3][k]![x] = tEnc >>> 0;
      [D0, D1, D2, D3][k]![s] = tDec >>> 0;
    }
  }
})();

/** The expanded encryption and decryption keys of AES-128, -192 or -256. */
class AesKey {
  readonly enc: Uint32Array;
  readonly dec: Uint32Array;
  readonly rounds: number;

  constructor(key: Uint8Array) {
    const nk = key.length / 4;
    if (nk !== 4 && nk !== 6 && nk !== 8) throw new Error('invalid AES key length');
    this.rounds = nk + 6;
    const n = 4 * (this.rounds + 1);
    const enc = new Uint32Array(n);
    for (let i = 0; i < nk; i++) enc[i] = (key[4 * i]! << 24) | (key[4 * i + 1]! << 16) | (key[4 * i + 2]! << 8) | key[4 * i + 3]!;
    let rcon = 1;
    for (let i = nk; i < n; i++) {
      let t = enc[i - 1]!;
      if (i % nk === 0 || (nk === 8 && i % nk === 4)) {
        t = (SBOX[t >>> 24]! << 24) | (SBOX[(t >> 16) & 255]! << 16) | (SBOX[(t >> 8) & 255]! << 8) | SBOX[t & 255]!;
        if (i % nk === 0) {
          t = (t << 8) ^ (t >>> 24) ^ (rcon << 24);
          rcon = (rcon << 1) ^ ((rcon >> 7) * 0x11b);
        }
      }
      enc[i] = (enc[i - nk]! ^ t) >>> 0;
    }
    // the decryption key: the round keys in reverse order, the inner ones through InvMixColumns
    const dec = new Uint32Array(n);
    for (let j = 0, i = n; i; j++, i--) {
      const t = enc[j & 3 ? i : i - 4]!;
      dec[j] = i <= 4 || j < 4 ? t : (D0[SBOX[t >>> 24]!]! ^ D1[SBOX[(t >> 16) & 255]!]! ^ D2[SBOX[(t >> 8) & 255]!]! ^ D3[SBOX[t & 255]!]!) >>> 0;
    }
    this.enc = enc;
    this.dec = dec;
  }

  /** One 16-byte block, en- or decrypted from `input` at `i` into `out` at `o`. */
  crypt(input: Uint8Array, i: number, out: Uint8Array, o: number, decrypt: boolean): void {
    const k = decrypt ? this.dec : this.enc;
    const t0 = decrypt ? D0 : T0, t1 = decrypt ? D1 : T1, t2 = decrypt ? D2 : T2, t3 = decrypt ? D3 : T3;
    const sbox = decrypt ? INV_SBOX : SBOX;
    const w = (p: number) => (input[i + p]! << 24) | (input[i + p + 1]! << 16) | (input[i + p + 2]! << 8) | input[i + p + 3]!;
    // decryption takes the words in the other order (InvShiftRows)
    let a = w(0) ^ k[0]!, b = w(decrypt ? 12 : 4) ^ k[1]!, c = w(8) ^ k[2]!, d = w(decrypt ? 4 : 12) ^ k[3]!;
    let kp = 4;
    for (let r = 1; r < this.rounds; r++) {
      const a2 = t0[a >>> 24]! ^ t1[(b >> 16) & 255]! ^ t2[(c >> 8) & 255]! ^ t3[d & 255]! ^ k[kp]!;
      const b2 = t0[b >>> 24]! ^ t1[(c >> 16) & 255]! ^ t2[(d >> 8) & 255]! ^ t3[a & 255]! ^ k[kp + 1]!;
      const c2 = t0[c >>> 24]! ^ t1[(d >> 16) & 255]! ^ t2[(a >> 8) & 255]! ^ t3[b & 255]! ^ k[kp + 2]!;
      d = t0[d >>> 24]! ^ t1[(a >> 16) & 255]! ^ t2[(b >> 8) & 255]! ^ t3[c & 255]! ^ k[kp + 3]!;
      a = a2; b = b2; c = c2;
      kp += 4;
    }
    for (let j = 0; j < 4; j++) {
      const v = ((sbox[a >>> 24]! << 24) | (sbox[(b >> 16) & 255]! << 16) | (sbox[(c >> 8) & 255]! << 8) | sbox[d & 255]!) ^ k[kp++]!;
      const p = decrypt ? (j === 1 ? 3 : j === 3 ? 1 : j) : j;
      out[o + 4 * p] = v >>> 24; out[o + 4 * p + 1] = (v >> 16) & 255; out[o + 4 * p + 2] = (v >> 8) & 255; out[o + 4 * p + 3] = v & 255;
      const ta = a; a = b; b = c; c = d; d = ta;
    }
  }
}

const isCBC = (type: CryptoType) => type === CryptoType.AES_128_CBC || type === CryptoType.AES_192_CBC || type === CryptoType.AES_256_CBC;

/** The key length a type uses: the key given is cut (or padded with zeros) to it, as NSS takes it. */
function keyLength(type: CryptoType): number {
  switch (type) {
    case CryptoType.AES_128_ECB: case CryptoType.AES_128_CBC: return 16;
    case CryptoType.AES_192_ECB: case CryptoType.AES_192_CBC: return 24;
    case CryptoType.AES_256_ECB: case CryptoType.AES_256_CBC: return 32;
  }
  return 0;
}

class Crypto {
  protected readonly mKey: AesKey;
  protected readonly mbCBC: boolean;
  protected mIV = new Uint8Array(16);

  constructor(key: Uint8Array, iv: Uint8Array, type: CryptoType) {
    const n = keyLength(type);
    if (!n) throw new Error('unknown crypto type');
    const k = new Uint8Array(n);
    k.set(key.subarray(0, n));
    this.mKey = new AesKey(k);
    this.mbCBC = isCBC(type);
    this.mIV.set(iv.subarray(0, 16));
  }
}

/** comphelper::Decrypt. */
export class Decrypt extends Crypto {
  /** Decrypts the whole blocks of input's first inputLength bytes (all with 0) into output; returns their length. */
  update(output: Uint8Array, input: Uint8Array, inputLength = 0): number {
    const n = inputLength === 0 || inputLength > input.length ? input.length : inputLength;
    const len = n - (n % 16);
    const block = new Uint8Array(16);
    for (let o = 0; o < len; o += 16) {
      this.mKey.crypt(input, o, block, 0, true);
      if (this.mbCBC) {
        for (let k = 0; k < 16; k++) block[k]! ^= this.mIV[k]!;
        this.mIV = input.slice(o, o + 16);
      }
      output.set(block.subarray(0, Math.min(16, output.length - o)), o);
    }
    return len;
  }

  static aes128ecb(output: Uint8Array, input: Uint8Array, key: Uint8Array): number {
    return new Decrypt(key, new Uint8Array(0), CryptoType.AES_128_ECB).update(output, input);
  }
}

/** comphelper::Encrypt. */
export class Encrypt extends Crypto {
  /** Encrypts the first inputLength bytes (all with 0; a part block filled with zeros) into output; returns their length. */
  update(output: Uint8Array, input: Uint8Array, inputLength = 0): number {
    const n = inputLength === 0 || inputLength > input.length ? input.length : inputLength;
    const block = new Uint8Array(16);
    let o = 0;
    for (; o < n; o += 16) {
      block.fill(0);
      block.set(input.subarray(o, Math.min(o + 16, n)));
      if (this.mbCBC) for (let k = 0; k < 16; k++) block[k]! ^= this.mIV[k]!;
      this.mKey.crypt(block, 0, block, 0, false);
      if (this.mbCBC) this.mIV = block.slice();
      output.set(block.subarray(0, Math.min(16, output.length - o)), o);
    }
    return o;
  }
}

const HASH_OF: Record<CryptoHashType, HashType> = {
  [CryptoHashType.SHA1]: HashType.SHA1, [CryptoHashType.SHA256]: HashType.SHA256,
  [CryptoHashType.SHA384]: HashType.SHA384, [CryptoHashType.SHA512]: HashType.SHA512,
};

/** comphelper::CryptoHash: HMAC (RFC 2104) with the key and hash type. */
export class CryptoHash {
  private readonly mInner: Hash;
  private readonly mOuterKey: Uint8Array;
  private readonly meType: HashType;

  constructor(rKey: Uint8Array, eType: CryptoHashType) {
    this.meType = HASH_OF[eType];
    const nBlock = this.meType === HashType.SHA384 || this.meType === HashType.SHA512 ? 128 : 64;
    const key = rKey.length > nBlock ? Hash.calculateHash(rKey, this.meType) : rKey;
    const ipad = new Uint8Array(nBlock).fill(0x36), opad = new Uint8Array(nBlock).fill(0x5c);
    for (let i = 0; i < key.length; i++) { ipad[i]! ^= key[i]!; opad[i]! ^= key[i]!; }
    this.mInner = new Hash(this.meType);
    this.mInner.update(ipad);
    this.mOuterKey = opad;
  }

  update(rInput: Uint8Array, nInputLength = 0): boolean {
    const n = nInputLength === 0 || nInputLength > rInput.length ? rInput.length : nInputLength;
    this.mInner.update(rInput, n);
    return true;
  }

  finalize(): Uint8Array {
    const outer = new Hash(this.meType);
    outer.update(this.mOuterKey);
    outer.update(this.mInner.finalize());
    return outer.finalize();
  }
}
