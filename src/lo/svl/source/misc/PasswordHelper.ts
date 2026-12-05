// SPDX-License-Identifier: MPL-2.0
// @upstream include/svl/PasswordHelper.hxx partial
// @upstream svl/source/misc/PasswordHelper.cxx partial
// SvPasswordHelper's hashes of a password (SHA-1 of UTF-16 or UTF-8, SHA-256 of UTF-8) and
// CompareHashPassword. Left out: the password strength (zxcvbn) and the password policy.
import { Hash, HashType } from '../../../comphelper/source/misc/hash.ts';
import { rtl_digest_SHA1 } from '../../../sal/rtl/digest.ts';

const RTL_DIGEST_LENGTH_SHA1 = 20;

const utf8 = (s: string) => new TextEncoder().encode(s);

export function GetHashPasswordSHA256(rPassword: string): Uint8Array {
  return Hash.calculateHash(utf8(rPassword), HashType.SHA256);
}

export function GetHashPasswordSHA1UTF8(rPassword: string): Uint8Array {
  return Hash.calculateHash(utf8(rPassword), HashType.SHA1);
}

/** GetHashPassword(rPassHash, pPass, nLen): SHA-1 of the bytes. */
export function GetHashPasswordBytes(pPass: Uint8Array): Uint8Array {
  return rtl_digest_SHA1(pPass);
}

export function GetHashPasswordLittleEndian(sPass: string): Uint8Array {
  const nSize = sPass.length;
  const pCharBuffer = new Uint8Array(nSize * 2);

  for (let i = 0; i < nSize; ++i) {
    const ch = sPass.charCodeAt(i);
    pCharBuffer[2 * i] = ch & 0xff;
    pCharBuffer[2 * i + 1] = ch >> 8;
  }

  return GetHashPasswordBytes(pCharBuffer);
}

export function GetHashPasswordBigEndian(sPass: string): Uint8Array {
  const nSize = sPass.length;
  const pCharBuffer = new Uint8Array(nSize * 2);

  for (let i = 0; i < nSize; ++i) {
    const ch = sPass.charCodeAt(i);
    pCharBuffer[2 * i] = ch >> 8;
    pCharBuffer[2 * i + 1] = ch & 0xff;
  }

  return GetHashPasswordBytes(pCharBuffer);
}

/** GetHashPassword(rPassHash, sPass): SHA-1 of the UTF-16 little endian password. */
export function GetHashPassword(sPass: string): Uint8Array {
  return GetHashPasswordLittleEndian(sPass);
}

export function SequenceEquals(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function CompareHashPassword(rOldPassHash: Uint8Array, sNewPass: string): boolean {
  let bResult = false;

  if (rOldPassHash.length === RTL_DIGEST_LENGTH_SHA1) {
    let aNewPass = GetHashPasswordSHA1UTF8(sNewPass);
    if (SequenceEquals(aNewPass, rOldPassHash)) bResult = true;
    else {
      aNewPass = GetHashPasswordLittleEndian(sNewPass);
      if (SequenceEquals(aNewPass, rOldPassHash)) bResult = true;
      else {
        aNewPass = GetHashPasswordBigEndian(sNewPass);
        bResult = SequenceEquals(aNewPass, rOldPassHash);
      }
    }
  } else if (rOldPassHash.length === 32) {
    const aNewPass = GetHashPasswordSHA256(sNewPass);
    bResult = SequenceEquals(aNewPass, rOldPassHash);
  }

  return bResult;
}
