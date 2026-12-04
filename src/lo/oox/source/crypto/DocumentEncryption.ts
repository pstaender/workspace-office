// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/crypto/DocumentEncryption.cxx reduced
// DocumentEncryption: an OOXML package encrypted into a new OLE storage with the streams of the
// encryption the media's encryption data asks for (CryptoType "Standard", the only one LibreOffice
// writes, is StrongEncryptionDataSpace). The storage is written at once (WriteStorage) instead of
// through OleStorage's output streams.
import { WriteStorage } from '../../../sot/source/sdstor/storage.ts';
import { StrongEncryptionDataSpace } from './StrongEncryptionDataSpace.ts';
import type { EncryptionData } from '../../../comphelper/source/misc/storagehelper.ts';

/** The encrypted file of the package; null when the encryption data asks for no supported encryption. */
export function DocumentEncryption(xDocumentStream: Uint8Array, rMediaEncData: EncryptionData): Uint8Array | null {
  // Select engine
  let sCryptoType = rMediaEncData['CryptoType'];
  if (typeof sCryptoType !== 'string') return null;
  if (sCryptoType === 'Standard') sCryptoType = 'StrongEncryptionDataSpace';
  if (sCryptoType !== 'StrongEncryptionDataSpace') return null;
  const mxPackageEncryption = new StrongEncryptionDataSpace();
  if (!mxPackageEncryption.setupEncryption(rMediaEncData)) return null;
  const aStreams = mxPackageEncryption.encrypt(xDocumentStream);
  return WriteStorage([...aStreams]);
}
