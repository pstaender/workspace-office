// SPDX-License-Identifier: MPL-2.0
// @upstream package/source/manifest/ManifestExport.cxx partial
// ManifestExport: META-INF/manifest.xml of an OASIS package from its file entries, with their
// encryption data. Written as a string; GPG key info and the old StarOffice namespace (with its
// DTD) are not ported, nor the omission of the root entry in a wholesome-encrypted package.
import {
  AES256_URL, AESGCM256_URL, ARGON2ID_URL_LO, BLOWFISH_NAME, CipherID, DigestID, KDFID, PBKDF2_NAME, SHA1_1K_NAME, SHA1_NAME,
  SHA256_1K_URL, SHA256_URL, SHA256_URL_ODF12, type ManifestEntry,
} from './ManifestImport.ts';

const MANIFEST_OASIS_NAMESPACE = 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0';
const MANIFEST_LOEXT_NAMESPACE = 'urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0';

/** comphelper::Base64::encode. */
export function Base64Encode(d: Uint8Array): string {
  let s = '';
  for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
  return btoa(s);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** ManifestExport: the manifest of the entries; the document's version is the root entry's. */
export function WriteManifest(rManList: readonly ManifestEntry[]): string {
  const root = rManList.find((e) => e.FullPath === '/');
  const aDocVersion = root?.Version ?? '';
  // this is ODF12 or later generation, let encrypted streams contain start-key-generation entry
  const bStoreStartKeyGeneration = aDocVersion >= '1.2';
  let out = '<?xml version="1.0" encoding="UTF-8"?>\n';
  out += `<manifest:manifest xmlns:manifest="${MANIFEST_OASIS_NAMESPACE}"`;
  if (bStoreStartKeyGeneration) out += ` manifest:version="${esc(aDocVersion)}" xmlns:loext="${MANIFEST_LOEXT_NAMESPACE}"`;
  out += '>';
  for (const e of rManList) {
    out += '\n <manifest:file-entry';
    if (e.MediaType !== undefined) out += ` manifest:media-type="${esc(e.MediaType)}"`;
    // the version is stored only if it is not empty
    if (e.Version) out += ` manifest:version="${esc(e.Version)}"`;
    out += ` manifest:full-path="${esc(e.FullPath)}"`;
    if (e.Size !== undefined) out += ` manifest:size="${e.Size}"`;
    const nEncAlgID = e.EncryptionAlgorithm;
    if (e.InitialisationVector && nEncAlgID !== undefined && e.DerivedKeySize !== undefined && e.KeyDerivationFunction !== undefined
      && e.Salt && e.StartKeyAlgorithm !== undefined && (e.IterationCount !== undefined || e.Argon2Args)) {
      out += '>\n  <manifest:encryption-data';
      // ==== Digest
      if (e.Digest && e.DigestAlgorithm !== undefined) {
        let sChecksumType: string;
        if (e.DigestAlgorithm === DigestID.SHA256_1K) sChecksumType = SHA256_1K_URL;
        else if (e.DigestAlgorithm === DigestID.SHA1_1K) sChecksumType = SHA1_1K_NAME;
        else throw new Error('Unexpected digest algorithm is provided!');
        out += ` manifest:checksum-type="${sChecksumType}" manifest:checksum="${Base64Encode(e.Digest)}"`;
      }
      out += '>';
      // ==== Algorithm
      let sEncAlgName: string;
      if (nEncAlgID === CipherID.AES_CBC_W3C_PADDING) {
        if (e.DerivedKeySize !== 32) throw new Error('Unexpected key size is provided!');
        sEncAlgName = AES256_URL;
      } else if (nEncAlgID === CipherID.AES_GCM_W3C) {
        if (e.DerivedKeySize !== 32) throw new Error('Unexpected key size is provided!');
        sEncAlgName = AESGCM256_URL;
      } else if (nEncAlgID === CipherID.BLOWFISH_CFB_8) sEncAlgName = BLOWFISH_NAME;
      else throw new Error('Unexpected encryption algorithm is provided!');
      out += `\n   <manifest:algorithm manifest:algorithm-name="${sEncAlgName}" manifest:initialisation-vector="${Base64Encode(e.InitialisationVector)}"/>`;
      if (bStoreStartKeyGeneration) {
        // ==== Start Key Generation
        let sStartKeyAlg: string, sStartKeySize: string;
        if (e.StartKeyAlgorithm === DigestID.SHA256) {
          // new encryption is incompatible anyway, use W3C URL; to interop with ODF <= 1.4 consumers use bad ODF URL
          sStartKeyAlg = nEncAlgID === CipherID.AES_GCM_W3C ? SHA256_URL : SHA256_URL_ODF12;
          sStartKeySize = '32';
        } else if (e.StartKeyAlgorithm === DigestID.SHA1) {
          sStartKeyAlg = SHA1_NAME;
          sStartKeySize = '20';
        } else throw new Error('Unexpected start key algorithm is provided!');
        out += `\n   <manifest:start-key-generation manifest:start-key-generation-name="${sStartKeyAlg}" manifest:key-size="${sStartKeySize}"/>`;
      }
      // ==== Key Derivation
      out += '\n   <manifest:key-derivation';
      if (e.KeyDerivationFunction === KDFID.Argon2id && e.Argon2Args) {
        out += ` manifest:key-derivation-name="${ARGON2ID_URL_LO}" loext:argon2-iterations="${e.Argon2Args[0]}" loext:argon2-memory="${e.Argon2Args[1]}" loext:argon2-lanes="${e.Argon2Args[2]}"`;
      } else out += ` manifest:key-derivation-name="${PBKDF2_NAME}" manifest:iteration-count="${e.IterationCount ?? 0}"`;
      out += ` manifest:salt="${Base64Encode(e.Salt)}"`;
      // ODF 1.3 specifies the default as 16 so have to write it
      if (bStoreStartKeyGeneration) out += ` manifest:key-size="${e.DerivedKeySize}"`;
      out += '/>\n  </manifest:encryption-data>\n </manifest:file-entry>';
    } else out += '/>';
  }
  out += '\n</manifest:manifest>';
  return out;
}
