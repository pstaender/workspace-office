// SPDX-License-Identifier: MPL-2.0
// @upstream package/source/zippackage/ZipPackage.cxx partial
// @upstream package/source/zippackage/ZipPackageStream.cxx partial
// @upstream package/source/zipapi/ZipFile.cxx partial
// @upstream package/source/zipapi/ZipOutputEntry.cxx partial
// @upstream package/source/zipapi/blowfishcontext.cxx partial
// @upstream package/source/zipapi/sha1context.cxx partial
// @upstream xmlsecurity/source/xmlsec/nss/ciphercontext.cxx reduced
// The encryption of ODF packages. Reading: the manifest's encryption data (ZipPackage::getZipFileContents),
// the password check on the first 1 KiB of a stream (ZipFile::StaticHasValidPassword) and the
// decryption of each stream (ZipPackageStream::getDataStream, with its fallbacks for StarOffice's
// SHA-1 and Windows-1252 passwords), and the "wholesome" encryption of LibreOffice 24.2 and later,
// where the whole document is one stream, encrypted-package (SfxMedium::TryEncryptedInnerPackage).
// Writing: ZipPackageStream::saveChild and ZipOutputEntry for each stream of a package with a
// password, as LibreOffice writes ODF 1.2 and 1.3: AES-256-CBC, PBKDF2 with 100000 iterations of
// the SHA-256 start key, and a SHA-256 checksum of the first 1 KiB.
// The package is a map of streams in memory, so streams are decrypted and encrypted whole: the
// cipher contexts (NSS's OCipherContext, BlowfishCFB8CipherContext) become functions of a whole
// stream. AES-CBC is comphelper's Encrypt and Decrypt with the W3C padding done here as
// OCipherContext does it; AES-GCM and PBKDF2 are the platform's (WebCrypto), as upstream's are NSS's.
import { readZip, writeZip, deflateRaw, inflateRaw, type ZipEntry } from '../zipapi/zip.ts';
import { ReadManifest, CipherID, DigestID, KDFID, type ManifestEntry } from '../manifest/ManifestImport.ts';
import { WriteManifest } from '../manifest/ManifestExport.ts';
import { Hash, HashType } from '../../../comphelper/source/misc/hash.ts';
import { Decrypt, Encrypt, CryptoType } from '../../../comphelper/source/crypto/Crypto.ts';
import { DigestSHA1 } from '../../../sal/rtl/digest.ts';
import { CipherBF, rtl_Cipher_DirectionDecode, rtl_Cipher_DirectionEncode } from '../../../sal/rtl/cipher.ts';
import { argon2id } from '../../../external/argon2/argon2.ts';
import {
  CreatePackageEncryptionData, PACKAGE_ENCRYPTIONDATA_SHA1CORRECT, PACKAGE_ENCRYPTIONDATA_SHA1MS1252, PACKAGE_ENCRYPTIONDATA_SHA1UTF8,
  PACKAGE_ENCRYPTIONDATA_SHA256UTF8, type EncryptionData,
} from '../../../comphelper/source/misc/storagehelper.ts';
import {
  requestAndVerifyDocPassword, DocPasswordRequestType, DocPasswordVerifierResult, PasswordAbortedException, type IDocPasswordVerifier,
  type PasswordInteractionHandler,
} from '../../../comphelper/source/misc/docpasswordhelper.ts';

/** packages::WrongPasswordException: the key does not decrypt the stream. */
export class WrongPasswordException extends Error {
  constructor() { super('The password is incorrect.'); }
}

/** The package is encrypted and no one can be asked for its password. */
export class EncryptedPackageException extends Error {
  constructor() { super('This document is password-protected.'); }
}

// PackageConstants.hxx
/** n_ConstDigestLength: the checksum covers the first 1 KiB of the compressed stream. */
const n_ConstDigestLength = 1024;
/** n_ConstDigestDecrypt: 1024 + 32, so that padding need not be at the end. */
const n_ConstDigestDecrypt = 1056;
const nAESGCMIVSize = 12;
const nAESGCMTagSize = 16;

/** EncryptionData: a stream's own data (BaseEncryptionData) with the key and algorithms it uses. */
interface StreamEncryptionData {
  m_aSalt: Uint8Array;
  m_aInitVector: Uint8Array;
  m_aDigest: Uint8Array;
  m_oPBKDFIterationCount?: number;
  m_oArgon2Args?: [number, number, number];
  m_aKey: Uint8Array;
  m_nEncAlg: number;
  m_oCheckAlg?: number;
  m_nDerivedKeySize: number;
  m_nStartKeyGenID: number;
  m_bTryWrongSHA1: boolean;
}

const subtle = () => globalThis.crypto.subtle;

/** The derived key of ZipFile::StaticGetCipher: Argon2id or PBKDF2 (HMAC-SHA1) of the start key. */
async function DeriveKey(xEncryptionData: StreamEncryptionData): Promise<Uint8Array> {
  if (xEncryptionData.m_nDerivedKeySize < 0) throw new Error('Invalid derived key length!');
  if (xEncryptionData.m_oArgon2Args) {
    const [t, m, p] = xEncryptionData.m_oArgon2Args;
    return argon2id(xEncryptionData.m_aKey, xEncryptionData.m_aSalt, t, m, p, xEncryptionData.m_nDerivedKeySize);
  }
  // rtl_digest_PBKDF2
  const key = await subtle().importKey('raw', xEncryptionData.m_aKey as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', hash: 'SHA-1', salt: xEncryptionData.m_aSalt as BufferSource, iterations: xEncryptionData.m_oPBKDFIterationCount ?? 0 },
    key, xEncryptionData.m_nDerivedKeySize * 8);
  return new Uint8Array(bits);
}

/**
 * ZipFile::StaticGetCipher with convertWithCipherContext and finalizeCipherContextAndDispose, for a
 * whole stream. Decrypting with `bPartial` (the first 1056 bytes of a stream, for the password
 * check) leaves the W3C padding, which is only at a stream's end.
 */
async function StaticCipher(aDerivedKey: Uint8Array, xEncryptionData: StreamEncryptionData, data: Uint8Array, bEncrypt: boolean, bPartial = false): Promise<Uint8Array> {
  const nEncAlg = xEncryptionData.m_nEncAlg;
  const aIV = xEncryptionData.m_aInitVector;
  if (nEncAlg === CipherID.AES_CBC_W3C_PADDING) {
    const eType = aDerivedKey.length === 16 ? CryptoType.AES_128_CBC : aDerivedKey.length === 24 ? CryptoType.AES_192_CBC : CryptoType.AES_256_CBC;
    if (bEncrypt) {
      // W3CPadding handling for encryption: random bytes, then the padding's length
      const nPaddingSize = 16 - (data.length % 16);
      const padded = new Uint8Array(data.length + nPaddingSize);
      padded.set(data);
      globalThis.crypto.getRandomValues(padded.subarray(data.length, padded.length - 1));
      padded[padded.length - 1] = nPaddingSize;
      const out = new Uint8Array(padded.length);
      new Encrypt(aDerivedKey, aIV, eType).update(out, padded);
      return out;
    }
    // if it is decryption, the amount of data should be rounded to the block size even in case of padding
    if (!bPartial && data.length % 16) throw new WrongPasswordException();
    const n = data.length - (data.length % 16);
    const out = new Uint8Array(n);
    new Decrypt(aDerivedKey, aIV, eType).update(out, data, n);
    if (bPartial) return out;
    // W3CPadding handling for decryption
    const nBytesToRemove = out[n - 1] ?? 0;
    if (!nBytesToRemove || nBytesToRemove > 16 || nBytesToRemove > n) throw new WrongPasswordException();
    return out.subarray(0, n - nBytesToRemove);
  }
  if (nEncAlg === CipherID.AES_GCM_W3C) {
    if (aIV.length !== nAESGCMIVSize) throw new WrongPasswordException();
    const key = await subtle().importKey('raw', aDerivedKey as BufferSource, 'AES-GCM', false, [bEncrypt ? 'encrypt' : 'decrypt']);
    if (bEncrypt) {
      const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: aIV as BufferSource, tagLength: nAESGCMTagSize * 8 }, key, data as BufferSource));
      // the IV is written before the encrypted data
      const out = new Uint8Array(nAESGCMIVSize + ct.length);
      out.set(aIV);
      out.set(ct, nAESGCMIVSize);
      return out;
    }
    if (data.length <= nAESGCMIVSize + nAESGCMTagSize || aIV.some((b, i) => data[i] !== b)) throw new WrongPasswordException();
    try {
      return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: aIV as BufferSource, tagLength: nAESGCMTagSize * 8 }, key, data.subarray(nAESGCMIVSize) as BufferSource));
    } catch {
      // the tag does not match: the key is wrong (or the stream broken)
      throw new WrongPasswordException();
    }
  }
  if (nEncAlg === CipherID.BLOWFISH_CFB_8) {
    // BlowfishCFB8CipherContext
    return new CipherBF(bEncrypt ? rtl_Cipher_DirectionEncode : rtl_Cipher_DirectionDecode, aDerivedKey, aIV).update(data);
  }
  throw new Error('Unknown cipher algorithm is requested!');
}

/**
 * ZipFile::StaticGetDigestContextForChecksum, digesting at once: SHA-256 or SHA-1 of the first
 * 1 KiB; StarOffice's SHA-1 (StarOfficeSHA1DigestContext) when trying its bug.
 */
function StaticChecksum(xEncryptionData: StreamEncryptionData, data: Uint8Array): Uint8Array {
  const aDigestBuffer = data.subarray(0, n_ConstDigestLength);
  if (xEncryptionData.m_oCheckAlg === DigestID.SHA256_1K) return Hash.calculateHash(aDigestBuffer, HashType.SHA256);
  if (xEncryptionData.m_bTryWrongSHA1) {
    const d = new DigestSHA1();
    d.update(aDigestBuffer);
    return d.get();
  }
  return Hash.calculateHash(aDigestBuffer, HashType.SHA1);
}

/** ZipFile::StaticHasValidPassword: whether the start of the stream decrypts to its checksum. */
async function StaticHasValidPassword(aDerivedKey: Uint8Array, aReadBuffer: Uint8Array, rData: StreamEncryptionData): Promise<boolean> {
  if (!rData.m_aKey.length) return false;
  // decryption with padding will throw the exception in finalizing if the buffer represent only part of the stream
  // it is no problem, actually this is why we read 32 additional bytes ( two of maximal possible encryption blocks )
  const bPartial = aReadBuffer.length >= n_ConstDigestDecrypt;
  let aDecryptBuffer: Uint8Array;
  try {
    aDecryptBuffer = await StaticCipher(aDerivedKey, rData, aReadBuffer, false, bPartial);
  } catch {
    return false;
  }
  aDecryptBuffer = aDecryptBuffer.subarray(0, n_ConstDigestLength);
  const aDigestSeq = StaticChecksum(rData, aDecryptBuffer);
  // If we don't have a digest, then we have to assume that the password is correct
  return !rData.m_aDigest.length || (aDigestSeq.length === rData.m_aDigest.length && aDigestSeq.every((b, i) => b === rData.m_aDigest[i]));
}

/**
 * ZipFile::getDataStream for an encrypted stream: checkValidPassword, then the stream decrypted
 * and inflated. Throws WrongPasswordException.
 */
async function getDataStream(raw: Uint8Array, rData: StreamEncryptionData): Promise<Uint8Array> {
  const aDerivedKey = await DeriveKey(rData);
  if (rData.m_nEncAlg !== CipherID.AES_GCM_W3C
    && !(await StaticHasValidPassword(aDerivedKey, raw.subarray(0, n_ConstDigestDecrypt), rData))) throw new WrongPasswordException();
  // AES-GCM: the only way to find out is to decrypt the whole stream, which will check the tag
  const decrypted = await StaticCipher(aDerivedKey, rData, raw, false);
  try {
    return await inflateRaw(decrypted);
  } catch {
    throw new WrongPasswordException();
  }
}

/** ZipPackageStream::Bugs: the fallbacks for keys and checksums of old documents. */
const Bugs = { None: 0, WinEncodingWrongSHA1: 1, WrongSHA1: 2 } as const;
type Bugs = (typeof Bugs)[keyof typeof Bugs];

/** An encrypted stream of the package: its entry in the manifest (ZipPackageStream). */
class ZipPackageStream {
  readonly m_aEntry: ManifestEntry;
  /** m_oImportedAlgorithms->nImportedStartKeyAlgorithm, which a fallback may change. */
  private m_nImportedStartKeyAlgorithm: number;
  private m_bUseWinEncoding = false;

  constructor(aEntry: ManifestEntry) {
    this.m_aEntry = aEntry;
    this.m_nImportedStartKeyAlgorithm = aEntry.StartKeyAlgorithm ?? DigestID.SHA1;
  }

  /** ZipPackageStream::GetEncryptionKey: the start key the stream's algorithm uses. */
  private GetEncryptionKey(aKeys: EncryptionData, bugs: Bugs): Uint8Array {
    const nKeyGenID = this.m_nImportedStartKeyAlgorithm;
    const bUseWinEncoding = bugs === Bugs.WinEncodingWrongSHA1 || this.m_bUseWinEncoding;
    let aNameToFind: string;
    if (nKeyGenID === DigestID.SHA256) aNameToFind = PACKAGE_ENCRYPTIONDATA_SHA256UTF8;
    else if (nKeyGenID === DigestID.SHA1) {
      aNameToFind = bUseWinEncoding ? PACKAGE_ENCRYPTIONDATA_SHA1MS1252
        : bugs === Bugs.WrongSHA1 ? PACKAGE_ENCRYPTIONDATA_SHA1UTF8 : PACKAGE_ENCRYPTIONDATA_SHA1CORRECT;
    } else throw new Error('No expected key is provided!');
    const aResult = aKeys[aNameToFind];
    // empty keys are not allowed here
    if (!(aResult instanceof Uint8Array) || !aResult.length) throw new Error('No expected key is provided!');
    return aResult;
  }

  /** ZipPackageStream::GetEncryptionData. */
  private GetEncryptionData(aKeys: EncryptionData, bugs: Bugs): StreamEncryptionData {
    const e = this.m_aEntry;
    return {
      m_aSalt: e.Salt ?? new Uint8Array(0),
      m_aInitVector: e.InitialisationVector ?? new Uint8Array(0),
      m_aDigest: e.Digest ?? new Uint8Array(0),
      ...(e.IterationCount !== undefined ? { m_oPBKDFIterationCount: e.IterationCount } : {}),
      ...(e.Argon2Args ? { m_oArgon2Args: e.Argon2Args } : {}),
      m_aKey: this.GetEncryptionKey(aKeys, bugs),
      m_nEncAlg: e.EncryptionAlgorithm ?? CipherID.BLOWFISH_CFB_8,
      ...(e.DigestAlgorithm !== undefined ? { m_oCheckAlg: e.DigestAlgorithm } : {}),
      m_nDerivedKeySize: e.DerivedKeySize ?? 16,
      m_nStartKeyGenID: this.m_nImportedStartKeyAlgorithm,
      m_bTryWrongSHA1: bugs !== Bugs.None,
    };
  }

  /** ZipPackageStream::getDataStream: the decrypted stream. Throws WrongPasswordException. */
  async getDataStream(raw: Uint8Array, aKeys: EncryptionData): Promise<Uint8Array> {
    try {
      return await getDataStream(raw, this.GetEncryptionData(aKeys, Bugs.None));
    } catch (e) {
      if (!(e instanceof WrongPasswordException)) throw e;
      // note: due to SHA1 check this fallback is only done for
      // * ODF 1.2 files written by OOo < 3.4beta / LO < 3.5
      // * ODF 1.1/OOoXML files written by any version
      if (this.m_nImportedStartKeyAlgorithm !== DigestID.SHA1) throw e;
    }
    try {
      // tdf#114939 try with legacy StarOffice SHA1 bug
      return await getDataStream(raw, this.GetEncryptionData(aKeys, Bugs.WrongSHA1));
    } catch (e) {
      if (!(e instanceof WrongPasswordException)) throw e;
    }
    try {
      // rhbz#1013844 / fdo#47482 workaround for the encrypted
      // OpenOffice.org 1.0 documents generated by Libreoffice <=
      // 3.6 with the new encryption format and using SHA256, but
      // missing a specified startkey of SHA256

      // force SHA256 and see if that works
      this.m_nImportedStartKeyAlgorithm = DigestID.SHA256;
      return await getDataStream(raw, this.GetEncryptionData(aKeys, Bugs.None));
    } catch (e) {
      if (!(e instanceof WrongPasswordException)) throw e;
      // if that didn't work, restore to SHA1 and trundle through the *other* earlier bug fix
      this.m_nImportedStartKeyAlgorithm = DigestID.SHA1;
    }
    // workaround for the encrypted documents generated with the old OOo1.x bug.
    if (this.m_bUseWinEncoding) throw new WrongPasswordException();
    const r = await getDataStream(raw, this.GetEncryptionData(aKeys, Bugs.WinEncodingWrongSHA1));
    this.m_bUseWinEncoding = true;
    return r;
  }
}

/** The encrypted streams of a package, by their manifest entries (getZipFileContents). */
function EncryptedStreams(files: ReadonlyMap<string, Uint8Array>): ZipPackageStream[] {
  const manifest = files.get('META-INF/manifest.xml');
  if (!manifest) return [];
  const { entries } = ReadManifest(new TextDecoder().decode(manifest));
  return entries.filter((e) => e.EncryptionAlgorithm !== undefined && e.KeyDerivationFunction !== undefined && e.KeyDerivationFunction !== KDFID.PGP_RSA_OAEP_MGF1P
    && e.Salt && e.InitialisationVector && e.Size !== undefined && files.has(e.FullPath)
    && (e.EncryptionAlgorithm === CipherID.AES_GCM_W3C || (e.Digest && e.DigestAlgorithm !== undefined)))
    .map((e) => new ZipPackageStream(e));
}

/** Whether the package has encrypted streams (ZipPackage's m_bHasEncryptedEntries). */
export function HasEncryptedEntries(files: ReadonlyMap<string, Uint8Array>): boolean {
  return EncryptedStreams(files).length > 0;
}

/**
 * The streams of an encrypted package, decrypted: the password is asked for, until it is right, by
 * requestAndVerifyDocPassword (the medium's encryption data is tried first), and checked on
 * content.xml or encrypted-package, as SfxObjectShell's DocumentStorageVerifier does by opening the
 * storage. The package of a wholesome-encrypted document is its inner package (SfxMedium::
 * TryEncryptedInnerPackage). Returns the package unchanged, without encryption data, when it is not
 * encrypted. Throws PasswordAbortedException when the user cancels, EncryptedPackageException when
 * there is no one to ask.
 */
export async function ReadEncryptedPackage(
  files: Map<string, Uint8Array>,
  rMediaEncData: EncryptionData | null,
  xInteractionHandler: PasswordInteractionHandler | null,
  bRepairPackage = false,
): Promise<{ files: Map<string, Uint8Array>; aEncryptionData: EncryptionData | null }> {
  const streams = EncryptedStreams(files);
  if (!streams.length) return { files, aEncryptionData: null };
  const first = streams.find((s) => s.m_aEntry.FullPath === 'content.xml' || s.m_aEntry.FullPath === 'encrypted-package') ?? streams[0]!;
  const decrypted = new Map<string, Uint8Array>();
  const aVerifier: IDocPasswordVerifier = {
    async verifyEncryptionData(rEncryptionData) {
      try {
        decrypted.set(first.m_aEntry.FullPath, await first.getDataStream(files.get(first.m_aEntry.FullPath)!, rEncryptionData));
        return DocPasswordVerifierResult.OK;
      } catch (e) {
        if (e instanceof WrongPasswordException) return DocPasswordVerifierResult.WrongPassword;
        throw e;
      }
    },
    async verifyPassword(rPassword) {
      const aEncData = CreatePackageEncryptionData(rPassword);
      return { eResult: await this.verifyEncryptionData(aEncData), aEncData };
    },
  };
  const aEncryptionData = await requestAndVerifyDocPassword(aVerifier, rMediaEncData, '', xInteractionHandler, DocPasswordRequestType.Standard);
  if (!aEncryptionData) {
    if (xInteractionHandler) throw new PasswordAbortedException();
    throw new EncryptedPackageException();
  }
  const out = new Map(files);
  for (const s of streams) {
    const path = s.m_aEntry.FullPath;
    out.set(path, decrypted.get(path) ?? await s.getDataStream(files.get(path)!, aEncryptionData));
  }
  const inner = out.get('encrypted-package');
  if (inner) {
    // the inner package is not encrypted itself; opening it should have already verified the password
    return { files: await readZip(inner, bRepairPackage), aEncryptionData };
  }
  return { files: out, aEncryptionData };
}

/** PBKDF2's iteration count for a package's streams (ZipPackage::writeTempFile). */
const PBKDF2_ITERATIONS = 100000;

/**
 * The entries of a package written with the password of the encryption data (ZipPackage::writeTempFile
 * with ZipPackageStream::saveChild): every stream the manifest lists but the mimetype and META-INF
 * is compressed, then encrypted as LibreOffice encrypts ODF 1.2 and 1.3 (SfxObjectShell::SetupStorage:
 * SHA-256 start key, AES-256-CBC with W3C padding, a SHA-256 checksum of the first 1 KiB) and stored;
 * the manifest gets their encryption data and original sizes.
 */
export async function WriteEncryptedPackage(entries: readonly ZipEntry[], aEncryptionData: EncryptionData): Promise<ZipEntry[]> {
  const aStartKey = aEncryptionData[PACKAGE_ENCRYPTIONDATA_SHA256UTF8];
  if (!(aStartKey instanceof Uint8Array)) throw new Error('No expected key is provided!');
  const manifest = entries.find((e) => e.name === 'META-INF/manifest.xml');
  if (!manifest) throw new Error('The package has no manifest.');
  const aManList = ReadManifest(new TextDecoder().decode(manifest.data)).entries;
  const byPath = new Map(aManList.map((e) => [e.FullPath, e]));
  const out: ZipEntry[] = [];
  for (const e of entries) {
    const m = byPath.get(e.name);
    if (e === manifest || e.name === 'mimetype' || e.name.startsWith('META-INF/') || !m) { if (e !== manifest) out.push(e); continue; }
    const aSalt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const aVector = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const rData: StreamEncryptionData = {
      m_aSalt: aSalt, m_aInitVector: aVector, m_aDigest: new Uint8Array(0), m_oPBKDFIterationCount: PBKDF2_ITERATIONS,
      m_aKey: aStartKey, m_nEncAlg: CipherID.AES_CBC_W3C_PADDING, m_oCheckAlg: DigestID.SHA256_1K, m_nDerivedKeySize: 32,
      m_nStartKeyGenID: DigestID.SHA256, m_bTryWrongSHA1: false,
    };
    // ZipOutputEntry: deflated, digested before encryption, encrypted
    const deflated = await deflateRaw(e.data);
    const aDigest = StaticChecksum(rData, deflated);
    const encrypted = await StaticCipher(await DeriveKey(rData), rData, deflated, true);
    Object.assign(m, {
      Size: e.data.length, InitialisationVector: aVector, Salt: aSalt, IterationCount: PBKDF2_ITERATIONS, KeyDerivationFunction: KDFID.PBKDF2,
      Digest: aDigest, DigestAlgorithm: DigestID.SHA256_1K, EncryptionAlgorithm: CipherID.AES_CBC_W3C_PADDING,
      StartKeyAlgorithm: DigestID.SHA256, DerivedKeySize: 32,
    } satisfies Partial<ManifestEntry>);
    out.push({ name: e.name, data: encrypted, store: true });
  }
  out.push({ name: manifest.name, data: new TextEncoder().encode(WriteManifest(aManList)) });
  return out;
}

/**
 * Not upstream (the package here is written whole, then encrypted): the package file encrypted
 * with the encryption data (WriteEncryptedPackage over its entries, in their order).
 */
export async function EncryptZipPackage(bytes: Uint8Array, aEncryptionData: EncryptionData): Promise<Uint8Array> {
  const files = await readZip(bytes);
  const entries: ZipEntry[] = [...files].map(([name, data]) => ({ name, data, store: name === 'mimetype' || name.startsWith('Versions/') }));
  return writeZip(await WriteEncryptedPackage(entries, aEncryptionData));
}

/**
 * Not upstream: the package file decrypted (ReadEncryptedPackage), as a package of its streams
 * stored, with the encryption data its password gave; the file unchanged and null when it is not
 * encrypted.
 */
export async function DecryptZipPackage(
  bytes: Uint8Array, rMediaEncData: EncryptionData | null, xInteractionHandler: PasswordInteractionHandler | null, bRepairPackage = false,
): Promise<{ bytes: Uint8Array; aEncryptionData: EncryptionData | null }> {
  const files = await readZip(bytes, bRepairPackage);
  if (!HasEncryptedEntries(files)) return { bytes, aEncryptionData: null };
  const r = await ReadEncryptedPackage(files, rMediaEncData, xInteractionHandler, bRepairPackage);
  // the manifest of the decrypted package has no encryption data
  const out = new Map(r.files);
  const manifest = out.get('META-INF/manifest.xml');
  if (manifest && !out.has('encrypted-package')) {
    const m = ReadManifest(new TextDecoder().decode(manifest));
    for (const e of m.entries) {
      for (const k of ['InitialisationVector', 'Salt', 'IterationCount', 'Argon2Args', 'Digest', 'DigestAlgorithm', 'EncryptionAlgorithm', 'StartKeyAlgorithm', 'DerivedKeySize', 'KeyDerivationFunction'] as const) delete e[k];
    }
    out.set('META-INF/manifest.xml', new TextEncoder().encode(WriteManifest(m.entries)));
  }
  return { bytes: await writeZip([...out].map(([name, data]) => ({ name, data, store: true }))), aEncryptionData: r.aEncryptionData };
}
