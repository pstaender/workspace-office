// SPDX-License-Identifier: MPL-2.0
// @upstream sfx2/source/dialog/filedlghelper.cxx partial
// sfx2::SetPassword: the encryption data (SID_ENCRYPTIONDATA) a password gives for the filter a
// document is saved with, put into the medium's item set. The filter is given by whether it is
// an OOXML one; Word 97's own encryption (STD97EncryptionKey) and the password to modify are not
// ported.
import { CreatePackageEncryptionData, type EncryptionData } from '../../../comphelper/source/misc/storagehelper.ts';
import type { SfxMedium } from '../doc/docfile.ts';

/** The encryption data of a password, for an OOXML filter or the own formats. */
export function CreateEncryptionData(rPasswordToOpen: string, bOOXML: boolean): EncryptionData {
  let aEncryptionData: EncryptionData = {};
  if (bOOXML) aEncryptionData = { OOXPassword: rPasswordToOpen, CryptoType: 'Standard' };
  // tdf#118639: We need ODF encryption data for autorecovery where password will already
  // be unavailable, even for non-ODF documents, so append it here unconditionally
  return { ...aEncryptionData, ...CreatePackageEncryptionData(rPasswordToOpen) };
}

/** sfx2::SetPassword: an empty password with bAllowPasswordReset removes the password. */
export function SetPassword(bOOXML: boolean, pSet: SfxMedium, rPasswordToOpen: string, bAllowPasswordReset = false): void {
  if (rPasswordToOpen.length) pSet.SetEncryptionData(CreateEncryptionData(rPasswordToOpen, bOOXML));
  // Remove password
  else if (bAllowPasswordReset) pSet.SetEncryptionData(null);
}
