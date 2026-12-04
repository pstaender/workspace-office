// SPDX-License-Identifier: MPL-2.0
// @upstream comphelper/source/misc/storagehelper.cxx partial
// OStorageHelper::CreatePackageEncryptionData: the start keys of ODF package encryption made from a
// password, under their names in the encryption data (SID_ENCRYPTIONDATA). The encryption data is
// a record instead of a sequence of named values.
import { Hash, HashType } from './hash.ts';
import { rtl_digest_SHA1 } from '../../../sal/rtl/digest.ts';

export const PACKAGE_ENCRYPTIONDATA_SHA256UTF8 = 'PackageSHA256UTF8EncryptionKey';
export const PACKAGE_ENCRYPTIONDATA_SHA1UTF8 = 'PackageSHA1UTF8EncryptionKey';
export const PACKAGE_ENCRYPTIONDATA_SHA1MS1252 = 'PackageSHA1MS1252EncryptionKey';
export const PACKAGE_ENCRYPTIONDATA_SHA1CORRECT = 'PackageSHA1CorrectEncryptionKey';

/** Sequence<NamedValue> of the encryption data: keys (bytes) and, for OOXML, the password and crypto type. */
export type EncryptionData = Record<string, Uint8Array | string>;

/** The password in Windows-1252 (RTL_TEXTENCODING_MS_1252): characters it lacks become '?'. */
function toMS1252(s: string): Uint8Array {
  const special: Record<number, number> = {
    0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89,
    0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95,
    0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
  };
  return Uint8Array.from([...s], (ch) => {
    const c = ch.codePointAt(0)!;
    return c < 0x80 || (c >= 0xa0 && c <= 0xff) ? c : special[c] ?? 0x3f;
  });
}

/** OStorageHelper::CreatePackageEncryptionData. */
export function CreatePackageEncryptionData(aPassword: string): EncryptionData {
  const aEncryptionData: EncryptionData = {};
  if (aPassword) {
    const aUTF8Password = new TextEncoder().encode(aPassword);
    // generate SHA256 start key
    aEncryptionData[PACKAGE_ENCRYPTIONDATA_SHA256UTF8] = Hash.calculateHash(aUTF8Password, HashType.SHA256);
    // MS_1252 encoding was used for SO60 document format password encoding,
    // this encoding supports only a minor subset of nonascii characters,
    // but for compatibility reasons it has to be used for old document formats
    // these are StarOffice not-quite-SHA1
    aEncryptionData[PACKAGE_ENCRYPTIONDATA_SHA1UTF8] = rtl_digest_SHA1(aUTF8Password);
    aEncryptionData[PACKAGE_ENCRYPTIONDATA_SHA1MS1252] = rtl_digest_SHA1(toMS1252(aPassword));
    // actual SHA1
    aEncryptionData[PACKAGE_ENCRYPTIONDATA_SHA1CORRECT] = Hash.calculateHash(aUTF8Password, HashType.SHA1);
  }
  return aEncryptionData;
}
