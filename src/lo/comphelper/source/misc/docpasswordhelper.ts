// SPDX-License-Identifier: MPL-2.0
// @upstream comphelper/source/misc/docpasswordhelper.cxx partial
// DocPasswordHelper::requestAndVerifyDocPassword, GetXLHashAsUINT16, GetXLHashAsSequence and the
// GetOoxHash… functions. The interaction handler
// is a function that asks the user for the password (a DocPasswordRequest, PASSWORD_ENTER at first
// and PASSWORD_REENTER after a wrong one) and gives null when they cancel; verifiers are
// asynchronous, as decrypting is here.
import { CreatePackageEncryptionData, PACKAGE_ENCRYPTIONDATA_SHA256UTF8, type EncryptionData } from './storagehelper.ts';
import { Hash, HashType, type IterCount } from './hash.ts';
import { Base64Decode } from '../../../package/source/manifest/ManifestImport.ts';
import { Base64Encode } from '../../../package/source/manifest/ManifestExport.ts';

export const DocPasswordVerifierResult = { OK: 0, WrongPassword: 1, Abort: 2 } as const;
export type DocPasswordVerifierResult = (typeof DocPasswordVerifierResult)[keyof typeof DocPasswordVerifierResult];

/** DocPasswordRequestType: the password of the own formats, or of Microsoft's. */
export const DocPasswordRequestType = { Standard: 0, MS: 1 } as const;
export type DocPasswordRequestType = (typeof DocPasswordRequestType)[keyof typeof DocPasswordRequestType];

export interface IDocPasswordVerifier {
  /** The result, and with OK the encryption data the password gives. */
  verifyPassword(rPassword: string): Promise<{ eResult: DocPasswordVerifierResult; aEncData: EncryptionData }>;
  verifyEncryptionData(rEncryptionData: EncryptionData): Promise<DocPasswordVerifierResult>;
}

/**
 * The interaction handler of a password request: the password the user gives, or null when they
 * cancel. `bReenter` is PasswordRequestMode_PASSWORD_REENTER (the password given was wrong).
 */
export type PasswordInteractionHandler = (eRequestType: DocPasswordRequestType, bReenter: boolean) => Promise<string | null>;

/** The user cancelled the password request (ERRCODE_ABORT): the document is not opened. */
export class PasswordAbortedException extends Error {
  constructor() { super('The password was not given.'); }
}

/**
 * DocPasswordHelper::requestAndVerifyDocPassword: the encryption data of the document, from the
 * default passwords, the medium's encryption data or password, or the user; null when none of them
 * is right and the user cancels (or no one can be asked).
 */
export async function requestAndVerifyDocPassword(
  rVerifier: IDocPasswordVerifier,
  rMediaEncData: EncryptionData | null,
  rMediaPassword: string,
  rxInteractHandler: PasswordInteractionHandler | null,
  eRequestType: DocPasswordRequestType,
  pDefaultPasswords: readonly string[] | null = null,
): Promise<EncryptionData | null> {
  let aEncData: EncryptionData = {};
  let aPassword = '';
  let eResult: DocPasswordVerifierResult = DocPasswordVerifierResult.WrongPassword;

  // first, try provided default passwords
  if (pDefaultPasswords) {
    for (const rPassword of pDefaultPasswords) {
      if (rPassword) {
        const r = await rVerifier.verifyPassword(rPassword);
        eResult = r.eResult;
        if (eResult === DocPasswordVerifierResult.OK) { aEncData = r.aEncData; aPassword = rPassword; }
        if (eResult !== DocPasswordVerifierResult.WrongPassword) break;
      }
    }
  }

  // try media encryption data (skip, if result is OK or ABORT)
  if (eResult === DocPasswordVerifierResult.WrongPassword && rMediaEncData && Object.keys(rMediaEncData).length) {
    eResult = await rVerifier.verifyEncryptionData(rMediaEncData);
    if (eResult === DocPasswordVerifierResult.OK) aEncData = rMediaEncData;
  }

  // try media password (skip, if result is OK or ABORT)
  if (eResult === DocPasswordVerifierResult.WrongPassword && rMediaPassword) {
    const r = await rVerifier.verifyPassword(rMediaPassword);
    eResult = r.eResult;
    if (eResult === DocPasswordVerifierResult.OK) { aEncData = r.aEncData; aPassword = rMediaPassword; }
  }

  // request a password (skip, if result is OK or ABORT)
  if (eResult === DocPasswordVerifierResult.WrongPassword && rxInteractHandler) {
    let bReenter = false;
    while (eResult === DocPasswordVerifierResult.WrongPassword) {
      const sPassword = await rxInteractHandler(eRequestType, bReenter);
      if (sPassword !== null) {
        if (sPassword) {
          const r = await rVerifier.verifyPassword(sPassword);
          eResult = r.eResult;
          if (eResult === DocPasswordVerifierResult.OK) { aEncData = r.aEncData; aPassword = sPassword; }
        }
      } else eResult = DocPasswordVerifierResult.Abort;
      bReenter = true;
    }
  }

  if (eResult === DocPasswordVerifierResult.OK && aPassword && !(PACKAGE_ENCRYPTIONDATA_SHA256UTF8 in aEncData)) {
    // tdf#118639: We need ODF encryption data for autorecovery, where password
    // will already be unavailable, so generate and append it here
    aEncData = { ...aEncData, ...CreatePackageEncryptionData(aPassword) };
  }

  return eResult === DocPasswordVerifierResult.OK ? aEncData : null;
}

/** DocPasswordHelper::GetOoxHashAsVector: the iterated, salted hash of a password by its algorithm's name. */
export function GetOoxHashAsVector(rPassword: string, rSaltValue: Uint8Array, nSpinCount: number, eIterCount: IterCount, rAlgorithmName: string): Uint8Array {
  let eType: HashType;
  if (rAlgorithmName === 'SHA-512' || rAlgorithmName === 'SHA512') eType = HashType.SHA512;
  else if (rAlgorithmName === 'SHA-256' || rAlgorithmName === 'SHA256') eType = HashType.SHA256;
  else if (rAlgorithmName === 'SHA-384' || rAlgorithmName === 'SHA384') eType = HashType.SHA384;
  else if (rAlgorithmName === 'SHA-1' || rAlgorithmName === 'SHA1') eType = HashType.SHA1;
  else if (rAlgorithmName === 'MD5') eType = HashType.MD5;
  else return new Uint8Array(0);
  return Hash.calculatePasswordHash(rPassword, rSaltValue, nSpinCount, eIterCount, eType);
}

/** DocPasswordHelper::GetXLHashAsUINT16: Excel's 16 bit password hash (of the UTF-8 bytes). */
export function GetXLHashAsUINT16(aUString: string): number {
  let nResult = 0;

  const aString = new TextEncoder().encode(aUString);

  if (aString.length && aString.length <= 0xffff) {
    for (let nInd = aString.length - 1; nInd >= 0; nInd--) {
      nResult = ((nResult >> 14) & 0x01) | ((nResult << 1) & 0x7fff);
      nResult ^= aString[nInd]!;
    }

    nResult = ((nResult >> 14) & 0x01) | ((nResult << 1) & 0x7fff);
    nResult ^= 0x8000 | (0x4e << 8) | 0x4b;
    nResult ^= aString.length;
  }

  return nResult;
}

/** DocPasswordHelper::GetXLHashAsSequence: the 16 bit hash, high byte first. */
export function GetXLHashAsSequence(aUString: string): Uint8Array {
  const nHash = GetXLHashAsUINT16(aUString);
  return Uint8Array.of(nHash >> 8, nHash & 0xff);
}

/** DocPasswordHelper::GetOoxHashAsSequence: the salt given in base64. */
export function GetOoxHashAsSequence(rPassword: string, rSaltValue: string, nSpinCount: number, eIterCount: IterCount, rAlgorithmName: string): Uint8Array {
  const aSaltVec = rSaltValue ? Base64Decode(rSaltValue) : new Uint8Array(0);
  return GetOoxHashAsVector(rPassword, aSaltVec, nSpinCount, eIterCount, rAlgorithmName);
}

/** DocPasswordHelper::GetOoxHashAsBase64 */
export function GetOoxHashAsBase64(rPassword: string, rSaltValue: string, nSpinCount: number, eIterCount: IterCount, rAlgorithmName: string): string {
  const aSeq = GetOoxHashAsSequence(rPassword, rSaltValue, nSpinCount, eIterCount, rAlgorithmName);
  return aSeq.length ? Base64Encode(aSeq) : '';
}
