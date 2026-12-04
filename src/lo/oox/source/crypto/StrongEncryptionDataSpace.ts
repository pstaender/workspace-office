// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/crypto/StrongEncryptionDataSpace.cxx partial
// The PackageEncryption of [MS-OFFCRYPTO]'s StrongEncryptionDataSpace: the engine the
// EncryptionInfo stream's version asks for (Standard or Agile), with the streams as a map.
import { Standard2007Engine, BinaryInput, BinaryOutput, VERSION_INFO_2007_FORMAT, VERSION_INFO_2007_FORMAT_SP2, VERSION_INFO_AGILE, type CryptoEngine } from './Standard2007Engine.ts';
import { AgileEngine } from './AgileEngine.ts';
import type { EncryptionData } from '../../../comphelper/source/misc/storagehelper.ts';

export class StrongEncryptionDataSpace {
  private mCryptoEngine: CryptoEngine | null = new Standard2007Engine();

  generateEncryptionKey(rPassword: string): boolean {
    if (!this.mCryptoEngine) return false;
    return this.mCryptoEngine.generateEncryptionKey(rPassword);
  }

  checkDataIntegrity(): boolean {
    if (!this.mCryptoEngine) return false;
    return this.mCryptoEngine.checkDataIntegrity();
  }

  /** The decrypted package, or null. */
  decrypt(rxInputStream: Uint8Array): Uint8Array | null {
    if (!this.mCryptoEngine) return null;
    return this.mCryptoEngine.decrypt(new BinaryInput(rxInputStream));
  }

  readEncryptionInfo(aStreams: ReadonlyMap<string, Uint8Array>): boolean {
    const xEncryptionInfo = aStreams.get('EncryptionInfo');
    if (!xEncryptionInfo) return false;
    const aBinaryInputStream = new BinaryInput(xEncryptionInfo);
    const aVersion = aBinaryInputStream.readuInt32();
    switch (aVersion) {
      case VERSION_INFO_2007_FORMAT:
      case VERSION_INFO_2007_FORMAT_SP2:
        this.mCryptoEngine = new Standard2007Engine();
        break;
      case VERSION_INFO_AGILE:
        this.mCryptoEngine = new AgileEngine();
        break;
      default:
        break;
    }
    if (!this.mCryptoEngine) return false;
    return this.mCryptoEngine.readEncryptionInfo(aBinaryInputStream);
  }

  setupEncryption(rMediaEncData: EncryptionData): boolean {
    if (!this.mCryptoEngine) return false;
    const sPassword = rMediaEncData['OOXPassword'];
    return this.mCryptoEngine.setupEncryption(typeof sPassword === 'string' ? sPassword : '');
  }

  createEncryptionData(rPassword: string): EncryptionData {
    return { OOXPassword: rPassword, CryptoType: 'StrongEncryptionDataSpace' };
  }

  /** The streams of the encrypted file: EncryptedPackage and EncryptionInfo. */
  encrypt(rxInputStream: Uint8Array): Map<string, Uint8Array> {
    const aStreams = new Map<string, Uint8Array>();
    if (!this.mCryptoEngine) return aStreams;
    aStreams.set('EncryptedPackage', this.mCryptoEngine.encrypt(rxInputStream, rxInputStream.length));
    const rStream = new BinaryOutput();
    this.mCryptoEngine.writeEncryptionInfo(rStream);
    aStreams.set('EncryptionInfo', rStream.getWrittenBytes());
    return aStreams;
  }
}
