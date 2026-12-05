// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/tabprotection.hxx faithful
// @upstream sc/source/core/data/tabprotection.cxx partial
// Sheet and document protection: whether it is on, its password (clear text until the document is
// saved, or a hash of a given type, or OOXML's algorithm, salt and spin count), its options, and
// Excel's enhanced protection (ranges editable without a password). Hashes are byte arrays
// (Sequence<sal_Int8>). Left out: ScTableProtectionImpl::updateReference (the ranges of enhanced
// protection do not move with inserted or deleted cells).
import type { ScDocument } from '../source/core/data/document.ts';
import type { ScRange } from './address.ts';
import { ScRangeList } from './rangelst.ts';
import { GetHashPassword, GetHashPasswordBytes, GetHashPasswordSHA1UTF8, GetHashPasswordSHA256, SequenceEquals } from '../../svl/source/misc/PasswordHelper.ts';
import { GetOoxHashAsBase64, GetXLHashAsSequence } from '../../comphelper/source/misc/docpasswordhelper.ts';
import { IterCount } from '../../comphelper/source/misc/hash.ts';

export const ScPasswordHash = {
  PASSHASH_SHA1: 0,
  PASSHASH_SHA1_UTF8: 1, // tdf#115483 this is UTF8, previous one is wrong UTF16
  PASSHASH_SHA256: 2,
  PASSHASH_XL: 3,
  PASSHASH_UNSPECIFIED: 4,
} as const;
export type ScPasswordHash = (typeof ScPasswordHash)[keyof typeof ScPasswordHash];
const { PASSHASH_SHA1, PASSHASH_SHA1_UTF8, PASSHASH_SHA256, PASSHASH_XL, PASSHASH_UNSPECIFIED } = ScPasswordHash;

const URI_SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1';
const URI_SHA256_ODF12 = 'http://www.w3.org/2000/09/xmldsig#sha256';
const URI_SHA256_W3C = 'http://www.w3.org/2001/04/xmlenc#sha256';
const URI_XLS_LEGACY = 'http://docs.oasis-open.org/office/ns/table/legacy-hash-excel';

/** OOXML password definitions: algorithmName, hashValue, saltValue, spinCount */
export class ScOoxPasswordHash {
  maAlgorithmName = ''; /// "SHA-512", ...
  maHashValue = ''; /// base64 encoded hash value
  maSaltValue = ''; /// base64 encoded salt value
  mnSpinCount = 0; /// spin count, iteration runs

  clone(): ScOoxPasswordHash { return Object.assign(new ScOoxPasswordHash(), this); }

  hasPassword(): boolean { return this.maHashValue !== ''; }
  clear(): void {
    // Keep algorithm and spin count.
    this.maHashValue = '';
    this.maSaltValue = '';
  }

  verifyPassword(aPassText: string): boolean {
    if (!this.hasPassword()) return false;

    const aHash = GetOoxHashAsBase64(aPassText, this.maSaltValue, this.mnSpinCount, IterCount.APPEND, this.maAlgorithmName);
    if (!aHash)
      // unsupported algorithm
      return false;

    return aHash === this.maHashValue;
  }
}

export const ScPassHashHelper = {
  /** Check for the compatibility of all password hashes.  If there is at least one hash that needs
   * to be regenerated, it returns true.  If all hash values are compatible with the specified hash
   * type, then it returns false. */
  needsPassHashRegen(rDoc: ScDocument, eHash1: ScPasswordHash, eHash2: ScPasswordHash = PASSHASH_UNSPECIFIED): boolean {
    if (rDoc.IsDocProtected()) {
      const p = rDoc.GetDocProtection()!;
      if (!p.isPasswordEmpty() && !p.hasPasswordHash(eHash1, eHash2)) return true;
    }

    const nTabCount = rDoc.GetTableCount();
    for (let i = 0; i < nTabCount; ++i) {
      const p = rDoc.GetTabProtection(i);
      if (!p || !p.isProtected())
        // Sheet not protected.  Skip it.
        continue;

      if (!p.isPasswordEmpty() && !p.hasPasswordHash(eHash1, eHash2)) return true;
    }

    return false;
  },

  getHashURI(eHash: ScPasswordHash): string {
    switch (eHash) {
      case PASSHASH_SHA256: return URI_SHA256_ODF12;
      case PASSHASH_SHA1: return URI_SHA1;
      case PASSHASH_XL: return URI_XLS_LEGACY;
      default:
    }
    return '';
  },

  getHashTypeFromURI(rURI: string): ScPasswordHash {
    if (rURI === URI_SHA256_ODF12 || rURI === URI_SHA256_W3C) return PASSHASH_SHA256;
    if (rURI === URI_SHA1) return PASSHASH_SHA1;
    else if (rURI === URI_XLS_LEGACY) return PASSHASH_XL;
    return PASSHASH_UNSPECIFIED;
  },
};

/** Container for the Excel EnhancedProtection feature. */
export class ScEnhancedProtection {
  maRangeList: ScRangeList | null = null;
  mnAreserved = 0;
  mnPasswordVerifier = 0;
  maTitle = '';
  maSecurityDescriptor: Uint8Array = new Uint8Array(0); // imported as raw BIFF data
  maSecurityDescriptorXML = ''; // imported from OOXML
  maPasswordHash = new ScOoxPasswordHash();

  clone(): ScEnhancedProtection {
    const r = Object.assign(new ScEnhancedProtection(), this);
    r.maRangeList = this.maRangeList?.clone() ?? null;
    r.maPasswordHash = this.maPasswordHash.clone();
    return r;
  }

  hasSecurityDescriptor(): boolean {
    return this.maSecurityDescriptor.length > 0 || this.maSecurityDescriptorXML !== '';
  }

  hasPassword(): boolean {
    return this.mnPasswordVerifier !== 0 || this.maPasswordHash.hasPassword();
  }
}

class ScTableProtectionImpl {
  private maPassText = '';
  private maPassHash: Uint8Array = new Uint8Array(0);
  private maOptions: boolean[];
  private mbEmptyPass = true;
  private mbProtected = false;
  private meHash1: ScPasswordHash = PASSHASH_SHA1;
  private meHash2: ScPasswordHash = PASSHASH_UNSPECIFIED;
  private maPasswordHash = new ScOoxPasswordHash();
  private maEnhancedProtection: ScEnhancedProtection[] = [];

  constructor(nOptSize: number, r?: ScTableProtectionImpl) {
    this.maOptions = new Array<boolean>(nOptSize).fill(false);
    if (r) {
      this.maPassText = r.maPassText;
      this.maPassHash = r.maPassHash;
      this.maOptions = r.maOptions.slice();
      this.mbEmptyPass = r.mbEmptyPass;
      this.mbProtected = r.mbProtected;
      this.meHash1 = r.meHash1;
      this.meHash2 = r.meHash2;
      this.maPasswordHash = r.maPasswordHash.clone();
      this.maEnhancedProtection = r.maEnhancedProtection.map((p) => p.clone());
    }
  }

  static hashPassword(aPassText: string, eHash: ScPasswordHash): Uint8Array {
    let aHash: Uint8Array = new Uint8Array(0);
    switch (eHash) {
      case PASSHASH_XL:
        aHash = GetXLHashAsSequence(aPassText);
        break;
      case PASSHASH_SHA1:
        aHash = GetHashPassword(aPassText);
        break;
      case PASSHASH_SHA1_UTF8:
        aHash = GetHashPasswordSHA1UTF8(aPassText);
        break;
      case PASSHASH_SHA256:
        aHash = GetHashPasswordSHA256(aPassText);
        break;
      default:
    }
    return aHash;
  }

  /** hashPassword(const Sequence<sal_Int8>& rPassHash, ScPasswordHash eHash): the double hash. */
  static hashPasswordHash(rPassHash: Uint8Array, eHash: ScPasswordHash): Uint8Array {
    if (!rPassHash.length || eHash === PASSHASH_UNSPECIFIED) return rPassHash;

    // TODO: Right now, we only support double-hash by SHA1.
    if (eHash === PASSHASH_SHA1) return GetHashPasswordBytes(rPassHash);

    return rPassHash;
  }

  isProtected(): boolean { return this.mbProtected; }

  isProtectedWithPass(): boolean {
    if (!this.mbProtected) return false;

    return this.maPassText !== '' || this.maPassHash.length > 0 || this.maPasswordHash.hasPassword();
  }

  setProtected(bProtected: boolean): void {
    this.mbProtected = bProtected;
    // We need to keep the old password even when the protection is off.  So,
    // don't erase the password data here.
  }

  isPasswordEmpty(): boolean { return this.mbEmptyPass; }

  setPassword(aPassText: string): void {
    // We can't hash it here because we don't know whether this document will
    // get saved to Excel or ODF, depending on which we will need to use a
    // different hashing algorithm.  One alternative is to hash it using all
    // hash algorithms that we support, and store them all.

    this.maPassText = aPassText;
    this.mbEmptyPass = aPassText === '';
    if (this.mbEmptyPass) this.maPassHash = new Uint8Array(0);
    this.maPasswordHash.clear();
  }

  hasPasswordHash(eHash: ScPasswordHash, eHash2: ScPasswordHash): boolean {
    if (this.mbEmptyPass) return true;

    if (this.maPassText !== '') return true;

    if (this.meHash1 === eHash) {
      if (this.meHash2 === PASSHASH_UNSPECIFIED)
        // single hash.
        return true;

      return this.meHash2 === eHash2;
    }

    return false;
  }

  getPasswordHash(eHash: ScPasswordHash, eHash2: ScPasswordHash): Uint8Array {
    let aPassHash: Uint8Array = new Uint8Array(0);

    if (this.mbEmptyPass)
      // Flagged as empty.
      return aPassHash;

    if (this.maPassText !== '') {
      // Cleartext password exists.  Hash it.
      aPassHash = ScTableProtectionImpl.hashPassword(this.maPassText, eHash);
      if (eHash2 !== PASSHASH_UNSPECIFIED)
        // Double-hash it.
        aPassHash = ScTableProtectionImpl.hashPasswordHash(aPassHash, eHash2);

      return aPassHash;
    } else {
      // No clear text password.  Check if we have a hash value of the right hash type.
      if (this.meHash1 === eHash) {
        aPassHash = this.maPassHash;

        if (this.meHash2 === eHash2)
          // Matching double-hash requested.
          return aPassHash;
        else if (this.meHash2 === PASSHASH_UNSPECIFIED)
          // primary hashing type match.  Double hash it by the requested
          // double-hash type.
          return ScTableProtectionImpl.hashPasswordHash(aPassHash, eHash2);
      }
    }

    // failed.
    return new Uint8Array(0);
  }

  getOoxPasswordHash(): ScOoxPasswordHash { return this.maPasswordHash; }

  setPasswordHash(aPassword: Uint8Array, eHash: ScPasswordHash, eHash2: ScPasswordHash): void {
    const nLen = aPassword.length;
    this.mbEmptyPass = nLen <= 0;
    this.meHash1 = eHash;
    this.meHash2 = eHash2;
    this.maPassHash = aPassword;
  }

  setOoxPasswordHash(rAlgorithmName: string, rHashValue: string, rSaltValue: string, nSpinCount: number): void {
    if (rHashValue) {
      // Invalidate the other hashes.
      this.setPasswordHash(new Uint8Array(0), PASSHASH_UNSPECIFIED, PASSHASH_UNSPECIFIED);

      // We don't know whether this is an empty password (or would
      // unnecessarily have to try to verify an empty password), assume it is
      // not. A later verifyPassword() with an empty password will determine.
      // If this was not set to false then a verifyPassword() with an empty
      // password would unlock even if this hash here wasn't for an empty
      // password. Ugly stuff.
      this.mbEmptyPass = false;
    }

    this.maPasswordHash.maAlgorithmName = rAlgorithmName;
    this.maPasswordHash.maHashValue = rHashValue;
    this.maPasswordHash.maSaltValue = rSaltValue;
    this.maPasswordHash.mnSpinCount = nSpinCount;
  }

  verifyPassword(aPassText: string): boolean {
    if (this.mbEmptyPass) return aPassText === '';

    if (this.maPassText !== '')
      // Clear text password exists, and this one takes precedence.
      return aPassText === this.maPassText;

    // For PASSHASH_UNSPECIFIED also maPassHash is empty and any aPassText
    // would yield an empty hash as well and thus compare true. Don't.
    if (this.meHash1 !== PASSHASH_UNSPECIFIED) {
      let aHash = ScTableProtectionImpl.hashPassword(aPassText, this.meHash1);
      aHash = ScTableProtectionImpl.hashPasswordHash(aHash, this.meHash2);

      if (SequenceEquals(aHash, this.maPassHash)) return true;
    }

    // tdf#115483 compat hack for ODF 1.2; for now UTF8-SHA1 passwords are only
    // verified, not generated
    if (this.meHash1 === PASSHASH_SHA1 && this.meHash2 === PASSHASH_UNSPECIFIED) {
      const aHash2 = ScTableProtectionImpl.hashPassword(aPassText, PASSHASH_SHA1_UTF8);
      return SequenceEquals(aHash2, this.maPassHash);
    }

    // Not yet generated or tracked with meHash1 or meHash2, but can be read
    // from OOXML.
    return this.maPasswordHash.verifyPassword(aPassText);
  }

  isOptionEnabled(nOptId: number): boolean {
    if (this.maOptions.length <= nOptId) return false;

    return this.maOptions[nOptId]!;
  }

  setOption(nOptId: number, bEnabled: boolean): void {
    if (this.maOptions.length <= nOptId) return;

    this.maOptions[nOptId] = bEnabled;
  }

  setEnhancedProtection(rProt: ScEnhancedProtection[]): void {
    this.maEnhancedProtection = rProt;
  }

  getEnhancedProtection(): readonly ScEnhancedProtection[] { return this.maEnhancedProtection; }

  isBlockEditable(rRange: ScRange): boolean {
    /* TODO: ask for password (and remember) if a password was set for
     * a matching range and no matching range without password was encountered.
     * Would need another return type than boolean to reflect
     * "password required for a specific protection". */

    // No protection exception or overriding permission to edit if empty.
    if (!this.maEnhancedProtection.length) return false;

    // No security descriptor in an enhanced protection means the ranges of
    // that protection are editable. If there is any security descriptor
    // present we assume the permission to edit is not granted. Until we
    // actually can evaluate the descriptors...

    {
      const lIsEditable = (rEnhancedProtection: ScEnhancedProtection) =>
        !rEnhancedProtection.hasSecurityDescriptor()
        && !!rEnhancedProtection.maRangeList && rEnhancedProtection.maRangeList.Contains(rRange)
        && !rEnhancedProtection.hasPassword(); // Range is editable if no password is assigned.
      if (this.maEnhancedProtection.some(lIsEditable)) return true;
    }

    // For a single address, a simple check with single ranges was sufficient.
    if (rRange.aStart.equals(rRange.aEnd)) return false;

    // Test also for cases where rRange is encompassed by a union of two or
    // more ranges of the list. The original ranges are not necessarily joined.
    for (const rEnhancedProtection of this.maEnhancedProtection) {
      if (!rEnhancedProtection.hasSecurityDescriptor() && rEnhancedProtection.maRangeList) {
        const aList = rEnhancedProtection.maRangeList.GetIntersectedRange(rRange);
        if (aList.size() === 1 && aList.at(0).equals(rRange)) {
          // Range is editable if no password is assigned.
          if (!rEnhancedProtection.hasPassword()) return true;
        }
      }
    }

    // Ranges may even be distributed over different protection records, for
    // example if they are assigned different names, and can have different
    // passwords. Combine the ones that can be edited.
    /* TODO: once we handle passwords, remember a successful unlock at
     * ScEnhancedProtection so we can use that here. */
    const aRangeList = new ScRangeList();
    for (const rEnhancedProtection of this.maEnhancedProtection) {
      if (!rEnhancedProtection.hasSecurityDescriptor() && rEnhancedProtection.maRangeList) {
        // Ranges are editable if no password is assigned.
        if (!rEnhancedProtection.hasPassword()) {
          const rRanges = rEnhancedProtection.maRangeList;
          const nRanges = rRanges.size();
          for (let i = 0; i < nRanges; ++i) aRangeList.push_back(rRanges.at(i));
        }
      }
    }
    const aResultList = aRangeList.GetIntersectedRange(rRange);
    return aResultList.size() === 1 && aResultList.at(0).equals(rRange);
  }

  isSelectionEditable(rRangeList: ScRangeList): boolean {
    if (rRangeList.empty()) return false;

    for (let i = 0, nRanges = rRangeList.size(); i < nRanges; ++i) {
      if (!this.isBlockEditable(rRangeList.at(i))) return false;
    }
    return true;
  }
}

/** The methods ScDocProtection and ScTableProtection share (ScPassHashProtectable). */
export abstract class ScPassHashProtectable {
  protected abstract mpImpl: ScTableProtectionImpl;

  isProtected(): boolean { return this.mpImpl.isProtected(); }
  isProtectedWithPass(): boolean { return this.mpImpl.isProtectedWithPass(); }
  setProtected(bProtected: boolean): void { this.mpImpl.setProtected(bProtected); }
  isPasswordEmpty(): boolean { return this.mpImpl.isPasswordEmpty(); }
  hasPasswordHash(eHash: ScPasswordHash, eHash2: ScPasswordHash = PASSHASH_UNSPECIFIED): boolean { return this.mpImpl.hasPasswordHash(eHash, eHash2); }
  setPassword(aPassText: string): void { this.mpImpl.setPassword(aPassText); }
  getPasswordHash(eHash: ScPasswordHash, eHash2: ScPasswordHash = PASSHASH_UNSPECIFIED): Uint8Array { return this.mpImpl.getPasswordHash(eHash, eHash2); }
  /** getPasswordHash(): the OOXML hash. */
  getOoxPasswordHash(): ScOoxPasswordHash { return this.mpImpl.getOoxPasswordHash(); }
  setPasswordHash(aPassword: Uint8Array, eHash: ScPasswordHash, eHash2: ScPasswordHash = PASSHASH_UNSPECIFIED): void { this.mpImpl.setPasswordHash(aPassword, eHash, eHash2); }
  /** setPasswordHash(rAlgorithmName, rHashValue, rSaltValue, nSpinCount): the OOXML hash. */
  setOoxPasswordHash(rAlgorithmName: string, rHashValue: string, rSaltValue: string, nSpinCount: number): void { this.mpImpl.setOoxPasswordHash(rAlgorithmName, rHashValue, rSaltValue, nSpinCount); }
  verifyPassword(aPassText: string): boolean { return this.mpImpl.verifyPassword(aPassText); }
}

export class ScDocProtection extends ScPassHashProtectable {
  static readonly STRUCTURE = 0;
  static readonly WINDOWS = 1;
  static readonly NONE = 2; ///< last item - used to resize the vector

  protected mpImpl: ScTableProtectionImpl;

  constructor(r?: ScDocProtection) {
    super();
    this.mpImpl = new ScTableProtectionImpl(ScDocProtection.NONE, r?.mpImpl);
  }

  override setProtected(bProtected: boolean): void {
    this.mpImpl.setProtected(bProtected);

    // Currently Calc doesn't support document protection options.  So, let's
    // assume that when the document is protected, its structure is protected.
    // We need to do this for Excel export.
    this.mpImpl.setOption(ScDocProtection.STRUCTURE, bProtected);
  }

  isOptionEnabled(eOption: number): boolean { return this.mpImpl.isOptionEnabled(eOption); }
  setOption(eOption: number, bEnabled: boolean): void { this.mpImpl.setOption(eOption, bEnabled); }
}

export const ScTableProtectionOption = {
  AUTOFILTER: 0,
  DELETE_COLUMNS: 1,
  DELETE_ROWS: 2,
  FORMAT_CELLS: 3,
  FORMAT_COLUMNS: 4,
  FORMAT_ROWS: 5,
  INSERT_COLUMNS: 6,
  INSERT_HYPERLINKS: 7,
  INSERT_ROWS: 8,
  OBJECTS: 9,
  PIVOT_TABLES: 10,
  SCENARIOS: 11,
  SELECT_LOCKED_CELLS: 12,
  SELECT_UNLOCKED_CELLS: 13,
  SORT: 14,
  NONE: 15, ///< last item - used to resize the vector
} as const;
export type ScTableProtectionOption = (typeof ScTableProtectionOption)[keyof typeof ScTableProtectionOption];

/** sheet protection state container
 *
 * This class stores sheet's protection state: 1) whether the protection
 * is on, 2) password and/or password hash, and 3) any associated
 * protection options.  This class is also used as a protection state
 * container for the undo/redo stack, in which case the password, hash and
 * the options need to be preserved even when the protection flag is
 * off. */
export class ScTableProtection extends ScPassHashProtectable {
  protected mpImpl: ScTableProtectionImpl;

  constructor(r?: ScTableProtection) {
    super();
    this.mpImpl = new ScTableProtectionImpl(ScTableProtectionOption.NONE, r?.mpImpl);
    if (!r) {
      // Set default values for the options.
      this.mpImpl.setOption(ScTableProtectionOption.SELECT_LOCKED_CELLS, true);
      this.mpImpl.setOption(ScTableProtectionOption.SELECT_UNLOCKED_CELLS, true);
    }
  }

  isOptionEnabled(eOption: ScTableProtectionOption): boolean { return this.mpImpl.isOptionEnabled(eOption); }
  setOption(eOption: ScTableProtectionOption, bEnabled: boolean): void { this.mpImpl.setOption(eOption, bEnabled); }

  setEnhancedProtection(rProt: ScEnhancedProtection[]): void { this.mpImpl.setEnhancedProtection(rProt); }
  getEnhancedProtection(): readonly ScEnhancedProtection[] { return this.mpImpl.getEnhancedProtection(); }

  isBlockEditable(rRange: ScRange): boolean { return this.mpImpl.isBlockEditable(rRange); }
  isSelectionEditable(rRangeList: ScRangeList): boolean { return this.mpImpl.isSelectionEditable(rRangeList); }
}
