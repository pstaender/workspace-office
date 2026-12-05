// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/crypto/AgileEngine.cxx partial
// Agile encryption of Office 2010 and later ([MS-OFFCRYPTO] 2.3.4.10): reading the XML encryption
// info, checking the password, decrypting the package in 4096-byte segments and checking its HMAC.
// The encryption side (setupEncryption, encrypt, writeEncryptionInfo) is not ported: LibreOffice
// writes Word documents with Standard encryption (StrongEncryptionDataSpace's default engine).
import { Hash, HashType, IterCount, SHA1_HASH_LENGTH, SHA384_HASH_LENGTH, SHA512_HASH_LENGTH } from '../../../comphelper/source/misc/hash.ts';
import { Decrypt, CryptoType, CryptoHash, CryptoHashType } from '../../../comphelper/source/crypto/Crypto.ts';
import { GetOoxHashAsVector } from '../../../comphelper/source/misc/docpasswordhelper.ts';
import { Base64Decode } from '../../../package/source/manifest/ManifestImport.ts';
import { parseXml, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { AGILE_ENCRYPTION_RESERVED, BinaryInput, type BinaryOutput, type CryptoEngine } from './Standard2007Engine.ts';

export interface AgileEncryptionInfo {
  spinCount: number; saltSize: number; keyBits: number; hashSize: number; blockSize: number;
  cipherAlgorithm: string; cipherChaining: string; hashAlgorithm: string;
  keyDataSalt: Uint8Array;
  saltValue: Uint8Array; encryptedVerifierHashInput: Uint8Array; encryptedVerifierHashValue: Uint8Array; encryptedKeyValue: Uint8Array;
  hmacKey: Uint8Array; hmacHash: Uint8Array; hmacCalculatedHash: Uint8Array; hmacEncryptedKey: Uint8Array; hmacEncryptedValue: Uint8Array;
}

const stripNamespacePrefix = (s: string) => s.slice(s.indexOf(':') + 1);

const constSegmentLength = 4096;
const constBlock1 = Uint8Array.of(0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79);
const constBlock2 = Uint8Array.of(0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e);
const constBlock3 = Uint8Array.of(0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6);
const constBlockHmac1 = Uint8Array.of(0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6);
const constBlockHmac2 = Uint8Array.of(0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33);

function hashTypeOf(sAlgorithm: string): HashType | undefined {
  return sAlgorithm === 'SHA1' ? HashType.SHA1 : sAlgorithm === 'SHA384' ? HashType.SHA384 : sAlgorithm === 'SHA512' ? HashType.SHA512 : undefined;
}

function hashCalc(input: Uint8Array, sAlgorithm: string): Uint8Array | undefined {
  const eType = hashTypeOf(sAlgorithm);
  return eType === undefined ? undefined : Hash.calculateHash(input, eType);
}

function cryptoHashTypeFromString(sAlgorithm: string): CryptoHashType {
  if (sAlgorithm === 'SHA512') return CryptoHashType.SHA512;
  if (sAlgorithm === 'SHA384') return CryptoHashType.SHA384;
  return CryptoHashType.SHA1;
}

const roundUp = (n: number, m: number) => Math.ceil(n / m) * m;
const concat = (a: Uint8Array, b: Uint8Array) => { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; };
const resized = (a: Uint8Array, n: number, fill = 0) => { const r = new Uint8Array(n).fill(fill); r.set(a.subarray(0, n)); return r; };

function calculateIV(eType: HashType, rSalt: Uint8Array, rBlock: Uint8Array, nCipherBlockSize: number): Uint8Array {
  const aHasher = new Hash(eType);
  aHasher.update(rSalt);
  aHasher.update(rBlock);
  const aIV = aHasher.finalize();
  return resized(aIV, roundUp(aIV.length, nCipherBlockSize), 0x36);
}

export class AgileEngine implements CryptoEngine {
  mKey = new Uint8Array(0);
  readonly mInfo: AgileEncryptionInfo = {
    spinCount: 0, saltSize: 0, keyBits: 0, hashSize: 0, blockSize: 0, cipherAlgorithm: '', cipherChaining: '', hashAlgorithm: '',
    keyDataSalt: new Uint8Array(0), saltValue: new Uint8Array(0), encryptedVerifierHashInput: new Uint8Array(0),
    encryptedVerifierHashValue: new Uint8Array(0), encryptedKeyValue: new Uint8Array(0), hmacKey: new Uint8Array(0),
    hmacHash: new Uint8Array(0), hmacCalculatedHash: new Uint8Array(0), hmacEncryptedKey: new Uint8Array(0), hmacEncryptedValue: new Uint8Array(0),
  };

  static cryptoType(rInfo: AgileEncryptionInfo): CryptoType {
    if (rInfo.cipherAlgorithm === 'AES' && rInfo.cipherChaining === 'ChainingModeCBC') {
      if (rInfo.keyBits === 128) return CryptoType.AES_128_CBC;
      if (rInfo.keyBits === 192) return CryptoType.AES_192_CBC;
      if (rInfo.keyBits === 256) return CryptoType.AES_256_CBC;
    }
    return CryptoType.UNKNOWN;
  }

  calculateBlock(rBlock: Uint8Array, rHashFinal: Uint8Array, rInput: Uint8Array, rOutput: Uint8Array): void {
    const dataFinal = new Uint8Array(this.mInfo.hashSize + rBlock.length);
    dataFinal.set(rHashFinal.subarray(0, this.mInfo.hashSize));
    dataFinal.set(rBlock, this.mInfo.hashSize);
    const hash = hashCalc(dataFinal, this.mInfo.hashAlgorithm) ?? new Uint8Array(this.mInfo.hashSize);
    const keySize = this.mInfo.keyBits / 8;
    const key = resized(hash, keySize);
    const aDecryptor = new Decrypt(key, this.mInfo.saltValue, AgileEngine.cryptoType(this.mInfo));
    aDecryptor.update(rOutput, rInput);
  }

  calculateHashFinal(rPassword: string): Uint8Array {
    return GetOoxHashAsVector(rPassword, this.mInfo.saltValue, this.mInfo.spinCount, IterCount.PREPEND, this.mInfo.hashAlgorithm);
  }

  decryptAndCheckVerifierHash(rPassword: string): boolean {
    const encryptedHashValue = this.mInfo.encryptedVerifierHashValue;
    const nHashValueSize = this.mInfo.hashSize;
    if (nHashValueSize > encryptedHashValue.length) return false;
    const hashFinal = this.calculateHashFinal(rPassword);
    const encryptedHashInput = this.mInfo.encryptedVerifierHashInput;
    const nSaltSize = Math.max(roundUp(this.mInfo.saltSize, this.mInfo.blockSize), encryptedHashInput.length);
    const hashInput = new Uint8Array(nSaltSize);
    this.calculateBlock(constBlock1, hashFinal, encryptedHashInput, hashInput);
    const hashValue = new Uint8Array(encryptedHashValue.length);
    this.calculateBlock(constBlock2, hashFinal, encryptedHashValue, hashValue);
    const hash = hashCalc(hashInput, this.mInfo.hashAlgorithm);
    return !!hash && hash.subarray(0, nHashValueSize).every((b, i) => b === hashValue[i]);
  }

  decryptEncryptionKey(rPassword: string): void {
    const nKeySize = this.mInfo.keyBits / 8;
    const aPasswordHash = this.calculateHashFinal(rPassword);
    // tdf#166241: the output holds the whole encrypted key value, then is cut to the key size
    const out = new Uint8Array(Math.max(nKeySize, this.mInfo.encryptedKeyValue.length));
    this.calculateBlock(constBlock3, aPasswordHash, this.mInfo.encryptedKeyValue, out);
    this.mKey = out.slice(0, nKeySize);
  }

  generateEncryptionKey(rPassword: string): boolean {
    const bResult = this.decryptAndCheckVerifierHash(rPassword);
    if (bResult) {
      this.decryptEncryptionKey(rPassword);
      this.decryptHmacKey();
      this.decryptHmacValue();
    }
    return bResult;
  }

  private decryptHmac(rEncrypted: Uint8Array, rBlock: Uint8Array): Uint8Array | undefined {
    const eType = hashTypeOf(this.mInfo.hashAlgorithm);
    if (eType === undefined) return undefined;
    const iv = calculateIV(eType, this.mInfo.keyDataSalt, rBlock, this.mInfo.blockSize);
    // Decrypt without key, calculated iv
    const out = new Uint8Array(rEncrypted.length);
    new Decrypt(this.mKey, iv, AgileEngine.cryptoType(this.mInfo)).update(out, rEncrypted);
    return resized(out, this.mInfo.hashSize);
  }

  decryptHmacKey(): boolean {
    const r = this.decryptHmac(this.mInfo.hmacEncryptedKey, constBlockHmac1);
    if (!r) return false;
    this.mInfo.hmacKey = r;
    return true;
  }

  decryptHmacValue(): boolean {
    const r = this.decryptHmac(this.mInfo.hmacEncryptedValue, constBlockHmac2);
    if (!r) return false;
    this.mInfo.hmacHash = r;
    return true;
  }

  checkDataIntegrity(): boolean {
    const a = this.mInfo.hmacHash, b = this.mInfo.hmacCalculatedHash;
    return a.length === b.length && a.every((x, i) => x === b[i]);
  }

  decrypt(aInputStream: BinaryInput): Uint8Array {
    const aCryptoHash = new CryptoHash(this.mInfo.hmacKey, cryptoHashTypeFromString(this.mInfo.hashAlgorithm));
    const totalSize = aInputStream.readuInt32(); // Document unencrypted size - 4 bytes
    // account for size in HMAC
    aCryptoHash.update(aInputStream.b.subarray(aInputStream.pos - 4, aInputStream.pos));
    aInputStream.skip(4); // Reserved 4 Bytes
    // account for reserved 4 bytes (must be 0)
    aCryptoHash.update(new Uint8Array(4));
    // setup decryption
    const saltSize = this.mInfo.saltSize;
    const keySize = this.mInfo.keyBits / 8;
    const saltWithBlockKey = new Uint8Array(saltSize + 4);
    saltWithBlockKey.set(this.mInfo.keyDataSalt.subarray(0, saltSize));
    const input = aInputStream.b.subarray(aInputStream.pos);
    const out = new Uint8Array(Math.min(totalSize, input.length));
    let segment = 0;
    for (let o = 0; o < input.length; o += constSegmentLength, segment++) {
      const inputBuffer = input.subarray(o, o + constSegmentLength);
      new DataView(saltWithBlockKey.buffer).setUint32(saltSize, segment, true);
      const hash = hashCalc(saltWithBlockKey, this.mInfo.hashAlgorithm) ?? new Uint8Array(0);
      // Only if hash > keySize
      const iv = resized(hash, keySize);
      const outputBuffer = new Uint8Array(constSegmentLength);
      const outputLength = new Decrypt(this.mKey, iv, AgileEngine.cryptoType(this.mInfo)).update(outputBuffer, inputBuffer);
      aCryptoHash.update(inputBuffer);
      if (o < out.length) out.set(outputBuffer.subarray(0, Math.min(outputLength, out.length - o)), o);
    }
    this.mInfo.hmacCalculatedHash = aCryptoHash.finalize();
    return out;
  }

  readEncryptionInfo(rxInputStream: BinaryInput): boolean {
    // Check reserved value
    if (rxInputStream.readuInt32() !== AGILE_ENCRYPTION_RESERVED) return false;
    const mInfo = this.mInfo;
    mInfo.spinCount = 0; mInfo.saltSize = 0; mInfo.keyBits = 0; mInfo.hashSize = 0; mInfo.blockSize = 0;
    // AgileDocumentHandler
    let root: XmlElement;
    try {
      root = parseXml(new TextDecoder().decode(rxInputStream.b.subarray(rxInputStream.pos)));
    } catch {
      return false;
    }
    const visit = (e: XmlElement) => {
      const rLocalName = stripNamespacePrefix(e.name);
      for (const [name, value] of e.attrs) {
        const rAttrLocalName = stripNamespacePrefix(name);
        const num = () => parseInt(value, 10) || 0;
        switch (rAttrLocalName) {
          case 'spinCount': mInfo.spinCount = num(); break;
          case 'saltSize': mInfo.saltSize = num(); break;
          case 'blockSize': mInfo.blockSize = num(); break;
          case 'keyBits': mInfo.keyBits = num(); break;
          case 'hashSize': mInfo.hashSize = num(); break;
          case 'cipherAlgorithm': mInfo.cipherAlgorithm = value; break;
          case 'cipherChaining': mInfo.cipherChaining = value; break;
          case 'hashAlgorithm': mInfo.hashAlgorithm = value; break;
          case 'saltValue':
            if (rLocalName === 'encryptedKey') mInfo.saltValue = Base64Decode(value);
            else if (rLocalName === 'keyData') mInfo.keyDataSalt = Base64Decode(value);
            break;
          case 'encryptedVerifierHashInput': mInfo.encryptedVerifierHashInput = Base64Decode(value); break;
          case 'encryptedVerifierHashValue': mInfo.encryptedVerifierHashValue = Base64Decode(value); break;
          case 'encryptedKeyValue': mInfo.encryptedKeyValue = Base64Decode(value); break;
          case 'encryptedHmacKey': mInfo.hmacEncryptedKey = Base64Decode(value); break;
          case 'encryptedHmacValue': mInfo.hmacEncryptedValue = Base64Decode(value); break;
        }
      }
      for (const c of e.children) if (typeof c !== 'string') visit(c);
    };
    visit(root);

    // CHECK info data
    if (2 > mInfo.blockSize || mInfo.blockSize > 4096) return false;
    if (0 > mInfo.spinCount || mInfo.spinCount > 10000000) return false;
    // [MS-OFFCRYPTO] 2.3.4.10: saltSize "MUST be at least 1 and no greater than 65,536"
    if (1 > mInfo.saltSize || mInfo.saltSize > 65536) return false;
    // [MS-OFFCRYPTO] 2.3.4.10: "The number of bytes required to decode the saltValue
    // attribute MUST be equal to the value of the saltSize attribute"
    if (mInfo.keyDataSalt.length !== mInfo.saltSize) return false;
    if (mInfo.cipherAlgorithm !== 'AES' || mInfo.cipherChaining !== 'ChainingModeCBC') return false;
    // AES 128 CBC with SHA1
    if (mInfo.keyBits === 128 && mInfo.hashAlgorithm === 'SHA1' && mInfo.hashSize === SHA1_HASH_LENGTH) return true;
    // AES 128 CBC with SHA384
    if (mInfo.keyBits === 128 && mInfo.hashAlgorithm === 'SHA384' && mInfo.hashSize === SHA384_HASH_LENGTH) return true;
    // AES 192 CBC with SHA384
    if (mInfo.keyBits === 192 && mInfo.hashAlgorithm === 'SHA384' && mInfo.hashSize === SHA384_HASH_LENGTH) return true;
    // AES 256 CBC with SHA512
    if (mInfo.keyBits === 256 && mInfo.hashAlgorithm === 'SHA512' && mInfo.hashSize === SHA512_HASH_LENGTH) return true;
    return false;
  }

  setupEncryption(): boolean { return false; }
  writeEncryptionInfo(_rStream: BinaryOutput): void { /* not ported: see the header */ }
  encrypt(): Uint8Array { return new Uint8Array(0); }
}
