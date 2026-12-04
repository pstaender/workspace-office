// SPDX-License-Identifier: MPL-2.0
// @upstream package/source/manifest/ManifestImport.cxx partial
// @upstream package/source/manifest/ManifestDefines.hxx partial
// ManifestImport: META-INF/manifest.xml as one property record per file entry, with its encryption
// data (doEncryptionData, doAlgorithm, doKeyDerivation, doStartKeyAlg). Elements and attributes
// are matched by their local names under the manifest (or LibreOffice's loext) namespace rather
// than through PushNameAndNamespaces; GPG key info (PGP encryption) is not ported.
import { parseXml, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';

/** xml::crypto::DigestID. */
export const DigestID = { SHA1: 1, SHA256: 2, SHA1_1K: 3, SHA256_1K: 4 } as const;
/** xml::crypto::CipherID. */
export const CipherID = { AES_CBC_W3C_PADDING: 1, BLOWFISH_CFB_8: 2, AES_GCM_W3C: 3 } as const;
/** xml::crypto::KDFID. */
export const KDFID = { PBKDF2: 1, PGP_RSA_OAEP_MGF1P: 2, Argon2id: 3 } as const;

export const SHA256_URL_ODF12 = 'http://www.w3.org/2000/09/xmldsig#sha256';
export const SHA256_URL = 'http://www.w3.org/2001/04/xmlenc#sha256';
export const SHA1_NAME = 'SHA1';
export const SHA1_URL = 'http://www.w3.org/2000/09/xmldsig#sha1';
export const SHA1_1K_NAME = 'SHA1/1K';
export const SHA1_1K_URL = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha1-1k';
export const SHA256_1K_URL = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k';
export const BLOWFISH_NAME = 'Blowfish CFB';
export const BLOWFISH_URL = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#blowfish';
export const AES128_URL = 'http://www.w3.org/2001/04/xmlenc#aes128-cbc';
export const AES192_URL = 'http://www.w3.org/2001/04/xmlenc#aes192-cbc';
export const AES256_URL = 'http://www.w3.org/2001/04/xmlenc#aes256-cbc';
export const AESGCM128_URL = 'http://www.w3.org/2009/xmlenc11#aes128-gcm';
export const AESGCM192_URL = 'http://www.w3.org/2009/xmlenc11#aes192-gcm';
export const AESGCM256_URL = 'http://www.w3.org/2009/xmlenc11#aes256-gcm';
export const PBKDF2_NAME = 'PBKDF2';
export const PBKDF2_URL = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#pbkdf2';
export const ARGON2ID_URL = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.5#argon2id';
export const ARGON2ID_URL_LO = 'urn:org:documentfoundation:names:experimental:office:manifest:argon2id';

/** The properties of a file entry (the PKG_MNFST_* values of the sequence upstream builds). */
export interface ManifestEntry {
  FullPath: string;
  MediaType?: string;
  Version?: string;
  Size?: number;
  InitialisationVector?: Uint8Array;
  Salt?: Uint8Array;
  IterationCount?: number;
  Argon2Args?: [number, number, number];
  Digest?: Uint8Array;
  DigestAlgorithm?: number;
  EncryptionAlgorithm?: number;
  StartKeyAlgorithm?: number;
  DerivedKeySize?: number;
  KeyDerivationFunction?: number;
}

/** comphelper::Base64::decode. */
export function Base64Decode(s: string): Uint8Array {
  const bin = atob(s.replace(/\s+/g, ''));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);

function attr(e: XmlElement, name: string): string | undefined {
  for (const [k, v] of e.attrs) if (local(k) === name && !k.startsWith('xmlns')) return v;
  return undefined;
}

const kids = (e: XmlElement) => e.children.filter((c): c is XmlElement => typeof c !== 'string');

/** ManifestImport: the file entries of the manifest, and the package's version (manifest:version). */
export function ReadManifest(xml: string): { entries: ManifestEntry[]; version: string } {
  const root = parseXml(xml);
  const manifest = kids(root).find((e) => local(e.name) === 'manifest') ?? (local(root.name) === 'manifest' ? root : undefined);
  if (!manifest) return { entries: [], version: '' };
  const entries: ManifestEntry[] = [];
  for (const fe of kids(manifest)) {
    if (local(fe.name) !== 'file-entry') continue;
    const aSequence: ManifestEntry = { FullPath: attr(fe, 'full-path') ?? '' };
    const mt = attr(fe, 'media-type');
    if (mt !== undefined) aSequence.MediaType = mt;
    const ver = attr(fe, 'version');
    if (ver !== undefined) aSequence.Version = ver;
    const size = attr(fe, 'size');
    if (size !== undefined) aSequence.Size = parseInt(size, 10);
    const ed = kids(fe).find((e) => local(e.name) === 'encryption-data');
    if (ed) {
      const enc: ManifestEntry = { FullPath: aSequence.FullPath };
      let bIgnoreEncryptData = false;
      let nDerivedKeySize = 0;
      // doEncryptionData
      const sChecksumType = attr(ed, 'checksum-type') ?? '';
      if (sChecksumType === SHA1_1K_NAME || sChecksumType === SHA1_1K_URL) enc.DigestAlgorithm = DigestID.SHA1_1K;
      else if (sChecksumType === SHA256_1K_URL) enc.DigestAlgorithm = DigestID.SHA256_1K;
      // note: digest is now *optional* - expected not to be used with AEAD
      if (enc.DigestAlgorithm !== undefined) enc.Digest = Base64Decode(attr(ed, 'checksum') ?? '');
      for (const c of kids(ed)) {
        if (bIgnoreEncryptData) break;
        const n = local(c.name);
        if (n === 'algorithm') {
          // doAlgorithm
          const aString = attr(c, 'algorithm-name') ?? '';
          if (aString === BLOWFISH_NAME || aString === BLOWFISH_URL) enc.EncryptionAlgorithm = CipherID.BLOWFISH_CFB_8;
          else if (aString === AESGCM256_URL || aString === AESGCM192_URL || aString === AESGCM128_URL) {
            enc.EncryptionAlgorithm = CipherID.AES_GCM_W3C;
            nDerivedKeySize = aString === AESGCM256_URL ? 32 : aString === AESGCM192_URL ? 24 : 16;
          } else if (aString === AES256_URL || aString === AES192_URL || aString === AES128_URL) {
            enc.EncryptionAlgorithm = CipherID.AES_CBC_W3C_PADDING;
            nDerivedKeySize = aString === AES256_URL ? 32 : aString === AES192_URL ? 24 : 16;
          } else bIgnoreEncryptData = true;
          if (!bIgnoreEncryptData) enc.InitialisationVector = Base64Decode(attr(c, 'initialisation-vector') ?? '');
        } else if (n === 'key-derivation') {
          // doKeyDerivation
          const aString = attr(c, 'key-derivation-name') ?? '';
          if (aString === PBKDF2_NAME || aString === PBKDF2_URL || aString === ARGON2ID_URL || aString === ARGON2ID_URL_LO) {
            if (aString === ARGON2ID_URL || aString === ARGON2ID_URL_LO) {
              enc.KeyDerivationFunction = KDFID.Argon2id;
              const t = parseInt(attr(c, 'argon2-iterations') ?? '0', 10);
              const m = parseInt(attr(c, 'argon2-memory') ?? '0', 10);
              const p = parseInt(attr(c, 'argon2-lanes') ?? '0', 10);
              if (t > 0 && m > 0 && p > 0) enc.Argon2Args = [t, m, p];
              else bIgnoreEncryptData = true;
            } else {
              enc.KeyDerivationFunction = KDFID.PBKDF2;
              enc.IterationCount = parseInt(attr(c, 'iteration-count') ?? '0', 10) || 0;
            }
            enc.Salt = Base64Decode(attr(c, 'salt') ?? '');
            const sKeySize = attr(c, 'key-size');
            if (sKeySize) nDerivedKeySize = parseInt(sKeySize, 10);
            else if (!nDerivedKeySize) nDerivedKeySize = 16;
            enc.DerivedKeySize = nDerivedKeySize;
          } else bIgnoreEncryptData = true;
        } else if (n === 'start-key-generation') {
          // doStartKeyAlg
          const aString = attr(c, 'start-key-generation-name') ?? '';
          if (aString === SHA256_URL || aString === SHA256_URL_ODF12) enc.StartKeyAlgorithm = DigestID.SHA256;
          else if (aString === SHA1_NAME || aString === SHA1_URL) enc.StartKeyAlgorithm = DigestID.SHA1;
          else bIgnoreEncryptData = true;
        }
      }
      if (!bIgnoreEncryptData) Object.assign(aSequence, enc);
    }
    entries.push(aSequence);
  }
  return { entries, version: attr(manifest, 'version') ?? '' };
}
