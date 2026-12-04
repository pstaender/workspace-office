import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { argon2Sync, createCipheriv, createHash, createHmac } from 'node:crypto';
import { Hash, HashType } from '../../src/lo/comphelper/source/misc/hash.ts';
import { CryptoHash, CryptoHashType, CryptoType, Decrypt, Encrypt } from '../../src/lo/comphelper/source/crypto/Crypto.ts';
import { rtl_digest_SHA1 } from '../../src/lo/sal/rtl/digest.ts';
import { CipherBF, rtl_Cipher_DirectionDecode, rtl_Cipher_DirectionEncode } from '../../src/lo/sal/rtl/cipher.ts';
import { argon2id } from '../../src/lo/external/argon2/argon2.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { DecryptZipPackage, EncryptZipPackage, ReadEncryptedPackage } from '../../src/lo/package/source/zippackage/ZipPackage.ts';
import { PasswordAbortedException } from '../../src/lo/comphelper/source/misc/docpasswordhelper.ts';
import { CreatePackageEncryptionData } from '../../src/lo/comphelper/source/misc/storagehelper.ts';
import { CreateEncryptionData, SetPassword } from '../../src/lo/sfx2/source/dialog/filedlghelper.ts';
import { extractUnencryptedPackage, IsEncryptedOOXML } from '../../src/lo/oox/source/crypto/DocumentDecryption.ts';
import { DocumentEncryption } from '../../src/lo/oox/source/crypto/DocumentEncryption.ts';
import { Storage, WriteStorage } from '../../src/lo/sot/source/sdstor/storage.ts';
import { SfxMedium } from '../../src/lo/sfx2/source/doc/docfile.ts';
import { SaveTo_Impl } from '../../src/lo/sfx2/source/doc/objstor.ts';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { ImportDOCX } from '../../src/lo/sw/source/writerfilter/dmapper/DomainMapper.ts';
import { ExportDOCX } from '../../src/lo/sw/source/filter/ww8/docxexport.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const U = 'upstream/core/';
const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };
const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed * 17) & 255);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
/** A password request answering `password` first, then cancelling. */
const answer = (password: string, asked = { n: 0 }) => async () => (asked.n++ ? null : password);
const bodyText = (doc: SwDoc) => {
  const out: string[] = [];
  const nodes = doc.GetNodes();
  for (let i = nodes.BodyStart(); i < nodes.Count(); i++) { const n = nodes.node(i); if (n.IsTextNode()) out.push(n.GetText()); }
  return out.join('\n');
};

describe('crypto primitives', () => {
  it('hashes as SHA-1, SHA-256, SHA-384, SHA-512 and MD5', () => {
    for (const n of [0, 1, 55, 56, 64, 111, 112, 128, 1000]) {
      const d = bytes(n);
      for (const [t, name] of [[HashType.MD5, 'md5'], [HashType.SHA1, 'sha1'], [HashType.SHA256, 'sha256'], [HashType.SHA384, 'sha384'], [HashType.SHA512, 'sha512']] as const) {
        expect(hex(Hash.calculateHash(d, t))).toBe(createHash(name).update(d).digest('hex'));
      }
    }
  });

  it('encrypts and decrypts AES in ECB and CBC mode, and computes HMACs', () => {
    for (const bits of [128, 192, 256]) {
      const key = bytes(bits / 8, 3), iv = bytes(16, 5), data = bytes(96, 7);
      for (const mode of ['ecb', 'cbc'] as const) {
        const type = CryptoType[`AES_${bits}_${mode.toUpperCase()}` as keyof typeof CryptoType];
        const node = createCipheriv(`aes-${bits}-${mode}`, key, mode === 'ecb' ? null : iv).setAutoPadding(false);
        const want = Buffer.concat([node.update(data), node.final()]);
        const out = new Uint8Array(96);
        new Encrypt(key, iv, type).update(out, data);
        expect(hex(out)).toBe(want.toString('hex'));
        const back = new Uint8Array(96);
        new Decrypt(key, iv, type).update(back, out);
        expect(back).toEqual(data);
      }
    }
    const h = new CryptoHash(bytes(20), CryptoHashType.SHA512);
    h.update(bytes(300));
    expect(hex(h.finalize())).toBe(createHmac('sha512', bytes(20)).update(bytes(300)).digest('hex'));
  });

  it("keeps StarOffice's SHA-1 bug (tdf#114939) for 52 to 55 bytes in the last block", () => {
    for (const n of [0, 20, 51, 56, 64, 100]) expect(hex(rtl_digest_SHA1(bytes(n)))).toBe(createHash('sha1').update(bytes(n)).digest('hex'));
    for (const n of [52, 55, 116]) expect(hex(rtl_digest_SHA1(bytes(n)))).not.toBe(createHash('sha1').update(bytes(n)).digest('hex'));
  });

  it('round-trips Blowfish CFB', () => {
    const key = bytes(16), iv = bytes(8, 2), data = bytes(1000, 9);
    const enc = new CipherBF(rtl_Cipher_DirectionEncode, key, iv).update(data);
    expect(enc).not.toEqual(data);
    expect(new CipherBF(rtl_Cipher_DirectionDecode, key, iv).update(enc)).toEqual(data);
  });

  it('derives Argon2id keys as RFC 9106', () => {
    const pwd = bytes(32, 4), salt = bytes(16, 6);
    for (const [t, m, p] of [[1, 64, 1], [3, 256, 4], [2, 1024, 2]] as const) {
      const want = argon2Sync('argon2id', { message: pwd, nonce: salt, passes: t, memory: m, parallelism: p, tagLength: 32 });
      expect(hex(argon2id(pwd, salt, t, m, p, 32))).toBe(want.toString('hex'));
    }
  });
});

describe('compound files', () => {
  it('writes storages that read back, with small and big streams', () => {
    const streams: [string, Uint8Array][] = [['EncryptionInfo', bytes(300)], ['EncryptedPackage', bytes(70_000)], ['Empty', new Uint8Array(0)], ['Edge', bytes(4095)]];
    const st = new Storage(WriteStorage(streams));
    for (const [n, d] of streams) expect(st.OpenStream(n)).toEqual(d);
  });
});

describe('ODF package encryption', () => {
  const cases = [
    ['sc/qa/unit/data/ods/password.ods', 'test'], // AES-256-CBC, PBKDF2, SHA-256 start key
    ['sc/qa/unit/data/ods/passwordOld.ods', 'test'], // Blowfish, SHA-1
    ['sc/qa/unit/data/ods/passwordWrongSHA.ods', 'test'], // the StarOffice SHA-1 fallbacks
    ['xmlsecurity/qa/unit/signing/data/encrypted_scriptsig_odf13.odt', 'password'],
    ['xmlsecurity/qa/unit/signing/data/encrypted_scriptsig_lo242.odt', 'password'], // wholesome: AES-GCM, Argon2id
  ] as const;
  for (const [file, password] of cases) {
    it(`opens ${file.split('/').pop()} with its password, and asks again after a wrong one`, async () => {
      const files = await readZip(new Uint8Array(readFileSync(U + file)));
      const asked = { n: 0 };
      const r = await ReadEncryptedPackage(files, null, answer(password, asked));
      expect(asked.n).toBe(1);
      expect(new TextDecoder().decode(r.files.get('content.xml'))).toContain('office:document-content');
      const wrong = { n: 0 };
      await expect(ReadEncryptedPackage(files, null, answer('wrong', wrong))).rejects.toBeInstanceOf(PasswordAbortedException);
      expect(wrong.n).toBe(2);
      // the encryption data opens it without asking
      expect((await ReadEncryptedPackage(files, r.aEncryptionData, null)).files.get('content.xml')).toEqual(r.files.get('content.xml'));
    }, 20_000);
  }

  it('saves a document with a password, which opens only with it', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Secret text');
    const medium = new SfxMedium();
    SetPassword(false, medium, 'pässwörd');
    const saved = await SaveTo_Impl(() => ExportODT(sh.m_pDoc), medium);
    const files = await readZip(saved);
    expect(files.get('mimetype')).toEqual(new TextEncoder().encode('application/vnd.oasis.opendocument.text'));
    expect(new TextDecoder().decode(files.get('content.xml'))).not.toContain('Secret');
    const manifest = new TextDecoder().decode(files.get('META-INF/manifest.xml'));
    expect(manifest).toContain('manifest:algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc"');
    expect(manifest).toContain('manifest:checksum-type="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k"');
    await expect(ImportODT(saved)).rejects.toThrow();
    await expect(DecryptZipPackage(saved, null, answer('password'))).rejects.toBeInstanceOf(PasswordAbortedException);
    const d = await DecryptZipPackage(saved, null, answer('pässwörd'));
    expect(bodyText((await ImportODT(d.bytes)).doc)).toBe('Secret text');
    // a package without a password is left as it is
    const plain = await ExportODT(sh.m_pDoc);
    expect((await DecryptZipPackage(plain, null, null)).bytes).toBe(plain);
    // removing the password saves without encryption
    SetPassword(false, medium, '', true);
    expect(medium.GetEncryptionData()).toBeNull();
    expect(bodyText((await ImportODT(await SaveTo_Impl(() => ExportODT(sh.m_pDoc), medium))).doc)).toBe('Secret text');
  });

  it('encrypts and decrypts with the encryption data alone', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Kept');
    const enc = CreatePackageEncryptionData('x');
    const saved = await EncryptZipPackage(await ExportODT(sh.m_pDoc), enc);
    expect(bodyText((await ImportODT((await DecryptZipPackage(saved, enc, null)).bytes)).doc)).toBe('Kept');
  });
});

describe('OOXML encryption', () => {
  const cases = [
    ['Encrypted_MSO2007_abc.docx', 'abc'], // Standard
    ['Encrypted_MSO2010_abc.docx', 'abc'], // Agile, AES-128, SHA-1
    ['Encrypted_MSO2013_abc.docx', 'ABC'], // Agile, AES-256, SHA-512
    ['Encrypted_LO_Standard_abc.docx', 'ABC'],
  ] as const;
  for (const [file, text] of cases) {
    it(`opens ${file} with its password`, async () => {
      const data = new Uint8Array(readFileSync(U + 'sw/qa/extras/ooxmlexport/data/' + file));
      expect(IsEncryptedOOXML(data)).toBe(true);
      const asked = { n: 0 };
      const r = await extractUnencryptedPackage(data, '', answer('abc', asked));
      expect(asked.n).toBe(1);
      expect(r.aEncryptionData['OOXPassword']).toBe('abc');
      expect(bodyText((await ImportDOCX(r.bytes)).doc).replace(/\n/g, '')).toBe(text);
      await expect(extractUnencryptedPackage(data, '', answer('abd'))).rejects.toBeInstanceOf(PasswordAbortedException);
    });
  }

  it('saves a Word document with Standard encryption, as LibreOffice does', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Word secret');
    const encrypted = DocumentEncryption(await ExportDOCX(sh.m_pDoc), CreateEncryptionData('pw', true))!;
    expect(IsEncryptedOOXML(encrypted)).toBe(true);
    // version 3.3: Standard encryption
    expect(hex(new Storage(encrypted).OpenStream('EncryptionInfo')!.subarray(0, 4))).toBe('03000200');
    const r = await extractUnencryptedPackage(encrypted, 'pw', null);
    expect(bodyText((await ImportDOCX(r.bytes)).doc)).toBe('Word secret');
    // without OOXPassword (the own format's keys only) nothing is encrypted
    expect(DocumentEncryption(new Uint8Array(10), CreatePackageEncryptionData('pw'))).toBeNull();
  });
});
