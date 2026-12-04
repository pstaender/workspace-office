// SPDX-License-Identifier: MPL-2.0
// @upstream external/argon2/README reduced
// Argon2id (version 1.3), the key derivation of ODF's current encryption. LibreOffice builds the
// reference implementation (phc-winner-argon2, a tarball the README points to) and calls
// argon2id_ctx from ZipFile::StaticGetCipher; that code is not in LibreOffice's tree, so this is
// Argon2id written from RFC 9106 (with BLAKE2b from RFC 7693), following the structure of the
// reference's core.c and ref.c (fill_segment, index_alpha, fill_block). Lanes are filled one after
// another in one thread, which the reference does too when threads are not available; the result
// does not depend on it. Secret and associated data are not supported (LibreOffice passes none).

// --- 64-bit words as pairs of 32-bit halves: v[2k] the low half, v[2k + 1] the high half ---

/** BLAKE2b's initialisation vector (the SHA-512 one), low and high halves. */
const BLAKE2B_IV = Uint32Array.from([
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19]);

const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

/** v[a] += v[b] (+ m[x] when x >= 0). */
function add64(v: Uint32Array, a: number, b: number, m?: Uint32Array, x = -1): void {
  let lo = v[2 * a]! + v[2 * b]!;
  let hi = v[2 * a + 1]! + v[2 * b + 1]! + (lo >= 0x100000000 ? 1 : 0);
  lo >>>= 0;
  if (m && x >= 0) {
    const l2 = lo + m[2 * x]!;
    hi = hi + m[2 * x + 1]! + (l2 >= 0x100000000 ? 1 : 0);
    lo = l2 >>> 0;
  }
  v[2 * a] = lo; v[2 * a + 1] = hi >>> 0;
}

/** v[d] = rotr64(v[d] ^ v[a], n). */
function xorRotr(v: Uint32Array, d: number, a: number, n: number): void {
  const xl = v[2 * d]! ^ v[2 * a]!, xh = v[2 * d + 1]! ^ v[2 * a + 1]!;
  if (n === 32) { v[2 * d] = xh; v[2 * d + 1] = xl; return; }
  if (n < 32) {
    v[2 * d] = ((xl >>> n) | (xh << (32 - n))) >>> 0;
    v[2 * d + 1] = ((xh >>> n) | (xl << (32 - n))) >>> 0;
  } else {
    const k = n - 32;
    v[2 * d] = ((xh >>> k) | (xl << (32 - k))) >>> 0;
    v[2 * d + 1] = ((xl >>> k) | (xh << (32 - k))) >>> 0;
  }
}

function blake2bCompress(h: Uint32Array, block: Uint8Array, t: number, last: boolean): void {
  const v = new Uint32Array(32);
  v.set(h, 0);
  v.set(BLAKE2B_IV, 16);
  v[24] = (v[24]! ^ (t >>> 0)) >>> 0;
  v[25] = (v[25]! ^ Math.floor(t / 0x100000000)) >>> 0;
  if (last) { v[28] = ~v[28]! >>> 0; v[29] = ~v[29]! >>> 0; }
  const m = new Uint32Array(32);
  for (let i = 0; i < 32; i++) m[i] = (block[4 * i]! | (block[4 * i + 1]! << 8) | (block[4 * i + 2]! << 16) | (block[4 * i + 3]! << 24)) >>> 0;
  const G = (a: number, b: number, c: number, d: number, x: number, y: number) => {
    add64(v, a, b, m, x); xorRotr(v, d, a, 32);
    add64(v, c, d); xorRotr(v, b, c, 24);
    add64(v, a, b, m, y); xorRotr(v, d, a, 16);
    add64(v, c, d); xorRotr(v, b, c, 63);
  };
  for (let r = 0; r < 12; r++) {
    const s = SIGMA[r % 10]!;
    G(0, 4, 8, 12, s[0]!, s[1]!); G(1, 5, 9, 13, s[2]!, s[3]!); G(2, 6, 10, 14, s[4]!, s[5]!); G(3, 7, 11, 15, s[6]!, s[7]!);
    G(0, 5, 10, 15, s[8]!, s[9]!); G(1, 6, 11, 12, s[10]!, s[11]!); G(2, 7, 8, 13, s[12]!, s[13]!); G(3, 4, 9, 14, s[14]!, s[15]!);
  }
  for (let i = 0; i < 16; i++) h[i] = (h[i]! ^ v[i]! ^ v[i + 16]!) >>> 0;
}

/** BLAKE2b (RFC 7693) without a key, of outlen bytes (1 to 64). */
export function blake2b(data: Uint8Array, outlen: number): Uint8Array {
  const h = Uint32Array.from(BLAKE2B_IV);
  h[0] = (h[0]! ^ (0x01010000 | outlen)) >>> 0;
  const block = new Uint8Array(128);
  let t = 0, i = 0;
  // every full block but the last is compressed as it comes
  while (data.length - i > 128) {
    block.set(data.subarray(i, i + 128));
    t += 128; i += 128;
    blake2bCompress(h, block, t, false);
  }
  block.fill(0);
  block.set(data.subarray(i));
  t += data.length - i;
  blake2bCompress(h, block, t, true);
  const out = new Uint8Array(outlen);
  for (let k = 0; k < outlen; k++) out[k] = (h[k >> 2]! >>> (8 * (k & 3))) & 0xff;
  return out;
}

const le32 = (n: number): Uint8Array => Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** H' (blake2b_long): a hash of any length T. */
function blake2bLong(T: number, X: Uint8Array): Uint8Array {
  const input = concat([le32(T), X]);
  if (T <= 64) return blake2b(input, T);
  const out = new Uint8Array(T);
  let V = blake2b(input, 64);
  out.set(V.subarray(0, 32), 0);
  let o = 32;
  while (T - o > 64) {
    V = blake2b(V, 64);
    out.set(V.subarray(0, 32), o);
    o += 32;
  }
  out.set(blake2b(V, T - o), o);
  return out;
}

// --- the memory-hard part ---

const ARGON2_BLOCK_WORDS = 256; // 1024 bytes as 32-bit halves
const ARGON2_SYNC_POINTS = 4;
const ARGON2_ADDRESSES_IN_BLOCK = 128;
const ARGON2_VERSION_13 = 0x13;
const Argon2_id = 2;

/**
 * The G of Argon2 (BLAKE2b's with fBlaMka: x + y + 2 · lo32(x) · lo32(y)) on the words at the
 * 32-bit offsets a, b, c, d (low half first).
 */
function GB(v: Uint32Array, a: number, b: number, c: number, d: number): void {
  let al = v[a]!, ah = v[a + 1]!, bl = v[b]!, bh = v[b + 1]!, cl = v[c]!, ch = v[c + 1]!, dl = v[d]!, dh = v[d + 1]!;
  let pl: number, ph: number, l: number, xl: number, xh: number;
  // a = fBlaMka(a, b); d = rotr64(d ^ a, 32)
  pl = Math.imul(al, bl) >>> 0; ph = mulHi32(al, bl); ph = ((ph << 1) | (pl >>> 31)) >>> 0; pl = (pl << 1) >>> 0;
  l = al + bl; ah = ah + bh + (l > 0xffffffff ? 1 : 0); l >>>= 0; al = l + pl; ah = (ah + ph + (al > 0xffffffff ? 1 : 0)) >>> 0; al >>>= 0;
  xl = dl ^ al; xh = dh ^ ah; dl = xh >>> 0; dh = xl >>> 0;
  // c = fBlaMka(c, d); b = rotr64(b ^ c, 24)
  pl = Math.imul(cl, dl) >>> 0; ph = mulHi32(cl, dl); ph = ((ph << 1) | (pl >>> 31)) >>> 0; pl = (pl << 1) >>> 0;
  l = cl + dl; ch = ch + dh + (l > 0xffffffff ? 1 : 0); l >>>= 0; cl = l + pl; ch = (ch + ph + (cl > 0xffffffff ? 1 : 0)) >>> 0; cl >>>= 0;
  xl = bl ^ cl; xh = bh ^ ch; bl = ((xl >>> 24) | (xh << 8)) >>> 0; bh = ((xh >>> 24) | (xl << 8)) >>> 0;
  // a = fBlaMka(a, b); d = rotr64(d ^ a, 16)
  pl = Math.imul(al, bl) >>> 0; ph = mulHi32(al, bl); ph = ((ph << 1) | (pl >>> 31)) >>> 0; pl = (pl << 1) >>> 0;
  l = al + bl; ah = ah + bh + (l > 0xffffffff ? 1 : 0); l >>>= 0; al = l + pl; ah = (ah + ph + (al > 0xffffffff ? 1 : 0)) >>> 0; al >>>= 0;
  xl = dl ^ al; xh = dh ^ ah; dl = ((xl >>> 16) | (xh << 16)) >>> 0; dh = ((xh >>> 16) | (xl << 16)) >>> 0;
  // c = fBlaMka(c, d); b = rotr64(b ^ c, 63)
  pl = Math.imul(cl, dl) >>> 0; ph = mulHi32(cl, dl); ph = ((ph << 1) | (pl >>> 31)) >>> 0; pl = (pl << 1) >>> 0;
  l = cl + dl; ch = ch + dh + (l > 0xffffffff ? 1 : 0); l >>>= 0; cl = l + pl; ch = (ch + ph + (cl > 0xffffffff ? 1 : 0)) >>> 0; cl >>>= 0;
  xl = bl ^ cl; xh = bh ^ ch; bl = ((xh >>> 31) | (xl << 1)) >>> 0; bh = ((xl >>> 31) | (xh << 1)) >>> 0;
  v[a] = al; v[a + 1] = ah; v[b] = bl; v[b + 1] = bh; v[c] = cl; v[c + 1] = ch; v[d] = dl; v[d + 1] = dh;
}

/** BLAKE2_ROUND_NOMSG on 16 words, given by their 32-bit offsets in o from `at`. */
function round(v: Uint32Array, o: Int32Array, at: number): void {
  GB(v, o[at]!, o[at + 4]!, o[at + 8]!, o[at + 12]!); GB(v, o[at + 1]!, o[at + 5]!, o[at + 9]!, o[at + 13]!);
  GB(v, o[at + 2]!, o[at + 6]!, o[at + 10]!, o[at + 14]!); GB(v, o[at + 3]!, o[at + 7]!, o[at + 11]!, o[at + 15]!);
  GB(v, o[at]!, o[at + 5]!, o[at + 10]!, o[at + 15]!); GB(v, o[at + 1]!, o[at + 6]!, o[at + 11]!, o[at + 12]!);
  GB(v, o[at + 2]!, o[at + 7]!, o[at + 8]!, o[at + 13]!); GB(v, o[at + 3]!, o[at + 4]!, o[at + 9]!, o[at + 14]!);
}

/** The rows ((0 … 15), (16 … 31) …) and then the columns ((0, 1, 16, 17 … 112, 113) …) of a block, as 32-bit offsets. */
const ROUND_OFFSETS = Int32Array.from([
  ...Array.from({ length: 8 }, (_, i) => Array.from({ length: 16 }, (_, k) => 2 * (16 * i + k))).flat(),
  ...Array.from({ length: 8 }, (_, i) => Array.from({ length: 16 }, (_, k) => 2 * (2 * i + (k & 1) + 16 * (k >> 1)))).flat(),
]);

/**
 * fill_block: next = P(ref ⊕ prev) ⊕ ref ⊕ prev (⊕ next, with_xor). Blocks are offsets into
 * `mem` (in 32-bit halves); R and tmp are scratch blocks.
 */
function fill_block(mem: Uint32Array, prev: number, ref: number, next: number, with_xor: boolean, R: Uint32Array, tmp: Uint32Array): void {
  for (let i = 0; i < ARGON2_BLOCK_WORDS; i++) R[i] = mem[ref + i]! ^ mem[prev + i]!;
  tmp.set(R);
  if (with_xor) for (let i = 0; i < ARGON2_BLOCK_WORDS; i++) tmp[i] = tmp[i]! ^ mem[next + i]!;
  for (let k = 0; k < 16; k++) round(R, ROUND_OFFSETS, 16 * k);
  for (let i = 0; i < ARGON2_BLOCK_WORDS; i++) mem[next + i] = tmp[i]! ^ R[i]!;
}

function blockFromBytes(mem: Uint32Array, at: number, b: Uint8Array): void {
  for (let i = 0; i < ARGON2_BLOCK_WORDS; i++) mem[at + i] = (b[4 * i]! | (b[4 * i + 1]! << 8) | (b[4 * i + 2]! << 16) | (b[4 * i + 3]! << 24)) >>> 0;
}

/**
 * argon2id_ctx: the outlen-byte key of the password and salt, with t_cost passes over m_cost KiB
 * of memory in `lanes` lanes.
 */
export function argon2id(pwd: Uint8Array, salt: Uint8Array, t_cost: number, m_cost: number, lanes: number, outlen: number): Uint8Array {
  if (t_cost < 1 || lanes < 1 || m_cost < 8 * lanes || outlen < 4) throw new Error('invalid Argon2 parameters');
  // initial_hash
  const H0 = blake2b(concat([le32(lanes), le32(outlen), le32(m_cost), le32(t_cost), le32(ARGON2_VERSION_13), le32(Argon2_id),
    le32(pwd.length), pwd, le32(salt.length), salt, le32(0), le32(0)]), 64);
  let memory_blocks = m_cost;
  if (memory_blocks < 2 * ARGON2_SYNC_POINTS * lanes) memory_blocks = 2 * ARGON2_SYNC_POINTS * lanes;
  const segment_length = Math.floor(memory_blocks / (lanes * ARGON2_SYNC_POINTS));
  memory_blocks = segment_length * (lanes * ARGON2_SYNC_POINTS);
  const lane_length = segment_length * ARGON2_SYNC_POINTS;
  const mem = new Uint32Array(memory_blocks * ARGON2_BLOCK_WORDS);

  // fill_first_blocks
  for (let l = 0; l < lanes; ++l) {
    blockFromBytes(mem, (l * lane_length) * ARGON2_BLOCK_WORDS, blake2bLong(1024, concat([H0, le32(0), le32(l)])));
    blockFromBytes(mem, (l * lane_length + 1) * ARGON2_BLOCK_WORDS, blake2bLong(1024, concat([H0, le32(1), le32(l)])));
  }

  const R = new Uint32Array(ARGON2_BLOCK_WORDS), tmp = new Uint32Array(ARGON2_BLOCK_WORDS);
  // scratch: the zero block, the input block and the address block of data-independent addressing
  const scratch = new Uint32Array(3 * ARGON2_BLOCK_WORDS);
  const ZERO = 0, INPUT = ARGON2_BLOCK_WORDS, ADDRESS = 2 * ARGON2_BLOCK_WORDS;
  const next_addresses = () => {
    scratch[INPUT + 12] = (scratch[INPUT + 12]! + 1) >>> 0; // input_block.v[6]++
    fill_block(scratch, ZERO, INPUT, ADDRESS, false, R, tmp);
    fill_block(scratch, ZERO, ADDRESS, ADDRESS, false, R, tmp);
  };

  for (let pass = 0; pass < t_cost; ++pass) {
    for (let slice = 0; slice < ARGON2_SYNC_POINTS; ++slice) {
      for (let lane = 0; lane < lanes; ++lane) {
        // fill_segment
        const data_independent_addressing = pass === 0 && slice < ARGON2_SYNC_POINTS / 2;
        if (data_independent_addressing) {
          scratch.fill(0);
          scratch[INPUT] = pass; scratch[INPUT + 2] = lane; scratch[INPUT + 4] = slice;
          scratch[INPUT + 6] = memory_blocks; scratch[INPUT + 8] = t_cost; scratch[INPUT + 10] = Argon2_id;
        }
        let starting_index = 0;
        if (pass === 0 && slice === 0) {
          starting_index = 2;
          if (data_independent_addressing) next_addresses();
        }
        let curr_offset = lane * lane_length + slice * segment_length + starting_index;
        let prev_offset = curr_offset % lane_length === 0 ? curr_offset + lane_length - 1 : curr_offset - 1;
        for (let i = starting_index; i < segment_length; ++i, ++curr_offset, ++prev_offset) {
          if (curr_offset % lane_length === 1) prev_offset = curr_offset - 1;
          let randLo: number, randHi: number;
          if (data_independent_addressing) {
            if (i % ARGON2_ADDRESSES_IN_BLOCK === 0) next_addresses();
            randLo = scratch[ADDRESS + 2 * (i % ARGON2_ADDRESSES_IN_BLOCK)]!;
            randHi = scratch[ADDRESS + 2 * (i % ARGON2_ADDRESSES_IN_BLOCK) + 1]!;
          } else {
            randLo = mem[prev_offset * ARGON2_BLOCK_WORDS]!;
            randHi = mem[prev_offset * ARGON2_BLOCK_WORDS + 1]!;
          }
          let ref_lane = randHi % lanes;
          if (pass === 0 && slice === 0) ref_lane = lane;
          // index_alpha
          const same_lane = ref_lane === lane;
          let reference_area_size: number;
          if (pass === 0) {
            if (slice === 0) reference_area_size = i - 1;
            else if (same_lane) reference_area_size = slice * segment_length + i - 1;
            else reference_area_size = slice * segment_length + (i === 0 ? -1 : 0);
          } else if (same_lane) reference_area_size = lane_length - segment_length + i - 1;
          else reference_area_size = lane_length - segment_length + (i === 0 ? -1 : 0);
          // relative_position = size - 1 - (size · (rand² >> 32) >> 32), in exact integer arithmetic
          const x = mulHi32(randLo, randLo);
          const relative_position = reference_area_size - 1 - mulHi32(reference_area_size, x);
          const start_position = pass !== 0 && slice !== ARGON2_SYNC_POINTS - 1 ? (slice + 1) * segment_length : 0;
          const ref_index = (start_position + relative_position) % lane_length;
          fill_block(mem, prev_offset * ARGON2_BLOCK_WORDS, (lane_length * ref_lane + ref_index) * ARGON2_BLOCK_WORDS,
            curr_offset * ARGON2_BLOCK_WORDS, pass !== 0, R, tmp);
        }
      }
    }
  }

  // finalize: the last blocks of the lanes, xored, hashed to the tag
  const last = new Uint32Array(ARGON2_BLOCK_WORDS);
  for (let l = 0; l < lanes; ++l) {
    const at = (l * lane_length + lane_length - 1) * ARGON2_BLOCK_WORDS;
    for (let i = 0; i < ARGON2_BLOCK_WORDS; i++) last[i] = last[i]! ^ mem[at + i]!;
  }
  const bytes = new Uint8Array(1024);
  for (let i = 0; i < ARGON2_BLOCK_WORDS; i++) { const w = last[i]!; bytes[4 * i] = w & 0xff; bytes[4 * i + 1] = (w >>> 8) & 0xff; bytes[4 * i + 2] = (w >>> 16) & 0xff; bytes[4 * i + 3] = w >>> 24; }
  return blake2bLong(outlen, bytes);
}

/** The high 32 bits of the 64-bit product of two 32-bit unsigned integers. */
function mulHi32(a: number, b: number): number {
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16;
  const mid = a0 * b1 + a1 * b0 + ((a0 * b0) >>> 16);
  return (a1 * b1 + Math.floor(mid / 0x10000)) >>> 0;
}
