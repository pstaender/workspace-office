// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/crypto/Standard2007Engine.cxx faithful
// @upstream include/filter/msfilter/mscodec.hxx partial
// Standard encryption of Office 2007 ([MS-OFFCRYPTO] 2.3.4.5): AES-128 in ECB mode with a key
// from 50000 iterations of SHA-1. The streams are byte arrays read and written here instead of
// BinaryXInputStream and BinaryXOutputStream.
import { Hash, HashType, SHA1_HASH_LENGTH, SHA256_HASH_LENGTH } from '../../../comphelper/source/misc/hash.ts';
import { Decrypt, Encrypt, CryptoType } from '../../../comphelper/source/crypto/Crypto.ts';

// msfilter (mscodec.hxx)
export const ENCRYPTINFO_CRYPTOAPI = 0x00000004;
export const ENCRYPTINFO_DOCPROPS = 0x00000008;
export const ENCRYPTINFO_EXTERNAL = 0x00000010;
export const ENCRYPTINFO_AES = 0x00000020;
export const ENCRYPT_ALGO_AES128 = 0x0000660e;
export const ENCRYPT_HASH_SHA1 = 0x00008004;
export const ENCRYPT_KEY_SIZE_AES_128 = 0x00000080;
export const ENCRYPT_PROVIDER_TYPE_AES = 0x00000018;
export const VERSION_INFO_2007_FORMAT = 0x00020003;
export const VERSION_INFO_2007_FORMAT_SP2 = 0x00020004;
export const VERSION_INFO_AGILE = 0x00040004;
export const AGILE_ENCRYPTION_RESERVED = 0x00000040;
export const SALT_LENGTH = 16;
export const ENCRYPTED_VERIFIER_LENGTH = 16;

/** A little-endian reader over a byte array (BinaryXInputStream). */
export class BinaryInput {
  private readonly v: DataView;
  readonly b: Uint8Array;
  pos = 0;
  constructor(b: Uint8Array, pos = 0) { this.b = b; this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); this.pos = pos; }
  readuInt32(): number { if (this.pos + 4 > this.b.length) { this.pos = this.b.length + 1; return 0; } const n = this.v.getUint32(this.pos, true); this.pos += 4; return n; }
  readArray(n: number): Uint8Array<ArrayBuffer> { const r = new Uint8Array(n); r.set(this.b.subarray(this.pos, this.pos + n)); this.pos += n; return r; }
  skip(n: number): void { this.pos += n; }
  isEof(): boolean { return this.pos > this.b.length; }
  getRemaining(): number { return Math.max(0, this.b.length - this.pos); }
}

/** A little-endian writer (BinaryXOutputStream). */
export class BinaryOutput {
  private chunks: number[] = [];
  WriteUInt32(n: number): void { this.chunks.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255); }
  WriteUInt16(n: number): void { this.chunks.push(n & 255, (n >>> 8) & 255); }
  writeMemory(d: Uint8Array): void { for (const x of d) this.chunks.push(x); }
  writeUnicodeArray(s: string): void { for (let i = 0; i < s.length; i++) this.WriteUInt16(s.charCodeAt(i)); }
  getWrittenBytes(): Uint8Array { return Uint8Array.from(this.chunks); }
}

const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const lclCspName = 'Microsoft Enhanced RSA and AES Cryptographic Provider';
const AES128Size = 16;
/** sizeof(msfilter::EncryptionStandardHeader). */
const ENCRYPTION_STANDARD_HEADER_SIZE = 32;

/** The CryptoEngine interface of the engines. */
export interface CryptoEngine {
  readEncryptionInfo(rxInputStream: BinaryInput): boolean;
  generateEncryptionKey(rPassword: string): boolean;
  decrypt(aInputStream: BinaryInput): Uint8Array;
  checkDataIntegrity(): boolean;
  setupEncryption(rPassword: string): boolean;
  writeEncryptionInfo(rStream: BinaryOutput): void;
  encrypt(rInput: Uint8Array, nSize: number): Uint8Array;
}

export class Standard2007Engine implements CryptoEngine {
  mKey = new Uint8Array(0);
  readonly mInfo = {
    header: { flags: 0, sizeExtra: 0, algId: 0, algIdHash: 0, keyBits: 0, providedType: 0, reserved1: 0, reserved2: 0 },
    verifier: { saltSize: SALT_LENGTH, salt: new Uint8Array(SALT_LENGTH), encryptedVerifier: new Uint8Array(ENCRYPTED_VERIFIER_LENGTH), encryptedVerifierHashSize: 0, encryptedVerifierHash: new Uint8Array(SHA256_HASH_LENGTH) },
  };

  generateVerifier(): boolean {
    // only support key of size 128 bit (16 byte)
    if (this.mKey.length !== 16) return false;
    const verifier = random(ENCRYPTED_VERIFIER_LENGTH);
    const encryptedVerifier = new Uint8Array(ENCRYPTED_VERIFIER_LENGTH);
    const iv = new Uint8Array(0);
    const aEncryptorVerifier = new Encrypt(this.mKey, iv, CryptoType.AES_128_ECB);
    if (aEncryptorVerifier.update(encryptedVerifier, verifier) !== ENCRYPTED_VERIFIER_LENGTH) return false;
    this.mInfo.verifier.encryptedVerifier.set(encryptedVerifier);
    this.mInfo.verifier.encryptedVerifierHashSize = SHA1_HASH_LENGTH;
    const hash = new Uint8Array(SHA256_HASH_LENGTH);
    hash.set(Hash.calculateHash(verifier, HashType.SHA1));
    const encryptedHash = new Uint8Array(SHA256_HASH_LENGTH);
    const aEncryptorHash = new Encrypt(this.mKey, iv, CryptoType.AES_128_ECB);
    aEncryptorHash.update(encryptedHash, hash, hash.length);
    this.mInfo.verifier.encryptedVerifierHash.set(encryptedHash);
    return true;
  }

  calculateEncryptionKey(rPassword: string): boolean {
    const saltSize = this.mInfo.verifier.saltSize;
    // Prepare initial data -> salt + password (in 16-bit chars)
    const initialData = new Uint8Array(saltSize + rPassword.length * 2);
    initialData.set(this.mInfo.verifier.salt.subarray(0, saltSize));
    for (let i = 0; i < rPassword.length; i++) {
      const c = rPassword.charCodeAt(i);
      initialData[saltSize + 2 * i] = c & 0xff;
      initialData[saltSize + 2 * i + 1] = c >> 8;
    }
    // calculate SHA1 hash of initialData
    let hash = Hash.calculateHash(initialData, HashType.SHA1);
    // data = iterator (4bytes) + hash
    const data = new Uint8Array(SHA1_HASH_LENGTH + 4);
    const dv = new DataView(data.buffer);
    for (let i = 0; i < 50000; ++i) {
      dv.setInt32(0, i, true);
      data.set(hash, 4);
      hash = Hash.calculateHash(data, HashType.SHA1);
    }
    data.set(hash, 0);
    data.fill(0, SHA1_HASH_LENGTH);
    hash = Hash.calculateHash(data, HashType.SHA1);
    // derive key
    const buffer = new Uint8Array(64).fill(0x36);
    for (let i = 0; i < hash.length; ++i) buffer[i]! ^= hash[i]!;
    hash = Hash.calculateHash(buffer, HashType.SHA1);
    if (this.mKey.length > hash.length) return false;
    this.mKey.set(hash.subarray(0, this.mKey.length));
    return true;
  }

  generateEncryptionKey(password: string): boolean {
    if (this.mInfo.header.keyBits > 8192) return false;
    this.mKey = new Uint8Array(this.mInfo.header.keyBits / 8);
    if (!this.mKey.length) return false;
    this.calculateEncryptionKey(password);
    const verifier = new Uint8Array(ENCRYPTED_VERIFIER_LENGTH);
    Decrypt.aes128ecb(verifier, this.mInfo.verifier.encryptedVerifier, this.mKey);
    const verifierHash = new Uint8Array(SHA256_HASH_LENGTH);
    Decrypt.aes128ecb(verifierHash, this.mInfo.verifier.encryptedVerifierHash, this.mKey);
    const hash = Hash.calculateHash(verifier, HashType.SHA1);
    return hash.every((b, i) => b === verifierHash[i]);
  }

  decrypt(aInputStream: BinaryInput): Uint8Array {
    const totalSize = aInputStream.readuInt32(); // Document unencrypted size - 4 bytes
    aInputStream.skip(4); // Reserved 4 Bytes
    const aDecryptor = new Decrypt(this.mKey, new Uint8Array(0), CryptoType.AES_128_ECB);
    const input = aInputStream.b.subarray(aInputStream.pos);
    const out = new Uint8Array(input.length - (input.length % 16));
    aDecryptor.update(out, input);
    return out.subarray(0, Math.min(totalSize, out.length));
  }

  checkDataIntegrity(): boolean {
    return true;
  }

  setupEncryption(password: string): boolean {
    const h = this.mInfo.header;
    h.flags = ENCRYPTINFO_AES | ENCRYPTINFO_CRYPTOAPI;
    h.algId = ENCRYPT_ALGO_AES128;
    h.algIdHash = ENCRYPT_HASH_SHA1;
    h.keyBits = ENCRYPT_KEY_SIZE_AES_128;
    h.providedType = ENCRYPT_PROVIDER_TYPE_AES;
    this.mInfo.verifier.salt = random(this.mInfo.verifier.saltSize);
    this.mKey = new Uint8Array(h.keyBits / 8);
    if (!this.calculateEncryptionKey(password)) return false;
    if (!this.generateVerifier()) return false;
    return true;
  }

  writeEncryptionInfo(rStream: BinaryOutput): void {
    const h = this.mInfo.header, v = this.mInfo.verifier;
    rStream.WriteUInt32(VERSION_INFO_2007_FORMAT);
    const cspNameSize = lclCspName.length * 2 + 2;
    rStream.WriteUInt32(h.flags);
    rStream.WriteUInt32(ENCRYPTION_STANDARD_HEADER_SIZE + cspNameSize);
    rStream.WriteUInt32(h.flags);
    rStream.WriteUInt32(h.sizeExtra);
    rStream.WriteUInt32(h.algId);
    rStream.WriteUInt32(h.algIdHash);
    rStream.WriteUInt32(h.keyBits);
    rStream.WriteUInt32(h.providedType);
    rStream.WriteUInt32(h.reserved1);
    rStream.WriteUInt32(h.reserved2);
    rStream.writeUnicodeArray(lclCspName);
    rStream.WriteUInt16(0);
    rStream.WriteUInt32(v.saltSize);
    rStream.writeMemory(v.salt);
    rStream.writeMemory(v.encryptedVerifier);
    rStream.WriteUInt32(v.encryptedVerifierHashSize);
    rStream.writeMemory(v.encryptedVerifierHash);
  }

  encrypt(rInput: Uint8Array, nSize: number): Uint8Array {
    if (!this.mKey.length) return new Uint8Array(0);
    const out = new BinaryOutput();
    out.WriteUInt32(nSize); // size
    out.WriteUInt32(0); // reserved
    // increase size to multiple of 16 (size of mKey) if necessary
    const n = Math.ceil(rInput.length / AES128Size) * AES128Size;
    const encrypted = new Uint8Array(n);
    new Encrypt(this.mKey, new Uint8Array(0), CryptoType.AES_128_ECB).update(encrypted, rInput);
    out.writeMemory(encrypted);
    return out.getWrittenBytes();
  }

  readEncryptionInfo(aBinaryStream: BinaryInput): boolean {
    const h = this.mInfo.header, v = this.mInfo.verifier;
    h.flags = aBinaryStream.readuInt32();
    if (h.flags & ENCRYPTINFO_EXTERNAL) return false;
    const nHeaderSize = aBinaryStream.readuInt32();
    const actualHeaderSize = ENCRYPTION_STANDARD_HEADER_SIZE;
    if (nHeaderSize < actualHeaderSize) return false;
    h.flags = aBinaryStream.readuInt32();
    h.sizeExtra = aBinaryStream.readuInt32();
    h.algId = aBinaryStream.readuInt32();
    h.algIdHash = aBinaryStream.readuInt32();
    h.keyBits = aBinaryStream.readuInt32();
    h.providedType = aBinaryStream.readuInt32();
    h.reserved1 = aBinaryStream.readuInt32();
    h.reserved2 = aBinaryStream.readuInt32();
    aBinaryStream.skip(nHeaderSize - actualHeaderSize);
    v.saltSize = aBinaryStream.readuInt32();
    v.salt = aBinaryStream.readArray(SALT_LENGTH);
    v.encryptedVerifier = aBinaryStream.readArray(ENCRYPTED_VERIFIER_LENGTH);
    v.encryptedVerifierHashSize = aBinaryStream.readuInt32();
    v.encryptedVerifierHash = aBinaryStream.readArray(SHA256_HASH_LENGTH);
    if (v.saltSize !== 16) return false;
    // check flags and algorithm IDs, required are AES128 and SHA-1
    if (!(h.flags & ENCRYPTINFO_CRYPTOAPI)) return false;
    if (!(h.flags & ENCRYPTINFO_AES)) return false;
    // algorithm ID 0 defaults to AES128 too, if ENCRYPTINFO_AES flag is set
    if (h.algId !== 0 && h.algId !== ENCRYPT_ALGO_AES128) return false;
    // hash algorithm ID 0 defaults to SHA-1 too
    if (h.algIdHash !== 0 && h.algIdHash !== ENCRYPT_HASH_SHA1) return false;
    if (v.encryptedVerifierHashSize !== 20) return false;
    return !aBinaryStream.isEof();
  }
}
