// SPDX-License-Identifier: MPL-2.0
// @upstream sot/source/sdstor/stgelem.cxx reduced
// @upstream sot/source/sdstor/stgstrms.cxx reduced
// @upstream sot/source/sdstor/stgdir.cxx reduced
// @upstream sot/source/sdstor/storage.cxx reduced
// The OLE2 compound document ("structured storage") that holds a Word 97-2003 file's streams.
// Reduced to reading: StgHeader and StgEntry load as upstream does; the FAT, the master FAT and the
// small-block FAT are read whole into tables instead of StgCache's paged access, and the directory
// is a flat list searched by name (StgDirStrm's red-black tree is not needed to find a stream).
// Writing is reduced to WriteStorage, which writes a new file of streams in the root storage at
// once (as the encrypted OOXML package needs it), with a balanced directory tree; transacted
// storages and UCB storages are not ported.

const cStgSignature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export const STG_FREE = -1;
export const STG_EOF = -2;
export const STG_FAT = -3;
export const STG_MASTER = -4;

export const StgEntryType = { STG_EMPTY: 0, STG_STORAGE: 1, STG_STREAM: 2, STG_ROOT: 5 } as const;

class Reader {
  private v: DataView;
  b: Uint8Array;
  constructor(b: Uint8Array) { this.b = b; this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  i32(o: number): number { return o + 4 <= this.b.length ? this.v.getInt32(o, true) : STG_EOF; }
  u16(o: number): number { return o + 2 <= this.b.length ? this.v.getUint16(o, true) : 0; }
  i16(o: number): number { return o + 2 <= this.b.length ? this.v.getInt16(o, true) : 0; }
}

/** StgHeader: the file's first 512 bytes. */
export class StgHeader {
  m_nVersion = 0;
  m_nByteOrder = 0;
  m_nPageSize = 0;
  m_nDataPageSize = 0;
  m_nFATSize = 0;
  m_nTOCstrm = 0;
  m_nThreshold = 0;
  m_nDataFAT = 0;
  m_nDataFATSize = 0;
  m_nMasterChain = 0;
  m_nMaster = 0;
  m_nMasterFAT: number[] = [];
  private m_bSignature = false;

  Load(b: Uint8Array): boolean {
    if (b.length < 512) return false;
    const r = new Reader(b);
    this.m_bSignature = cStgSignature.every((c, i) => b[i] === c);
    this.m_nVersion = r.i32(0x18);
    this.m_nByteOrder = r.u16(0x1c);
    this.m_nPageSize = r.i16(0x1e);
    this.m_nDataPageSize = r.i16(0x20);
    this.m_nFATSize = r.i32(0x2c);
    this.m_nTOCstrm = r.i32(0x30);
    this.m_nThreshold = r.i32(0x38);
    this.m_nDataFAT = r.i32(0x3c);
    this.m_nDataFATSize = r.i32(0x40);
    this.m_nMasterChain = r.i32(0x44);
    this.m_nMaster = r.i32(0x48);
    this.m_nMasterFAT = Array.from({ length: StgHeader.GetFAT1Size() }, (_, i) => r.i32(0x4c + 4 * i));
    return this.Check();
  }

  /**
   * StgHeader::Check: the signature, version 3 and 512-byte pages (as upstream; version 4's
   * 4096-byte pages are accepted too, which upstream rejects).
   */
  Check(): boolean {
    const wontoverflow = (shift: number) => shift >= 0 && shift < 15;
    return this.m_bSignature && ((this.m_nVersion >> 16) === 3 || (this.m_nVersion >> 16) === 4)
      && (this.m_nPageSize === 9 || this.m_nPageSize === 12) && wontoverflow(this.m_nPageSize) && wontoverflow(this.m_nDataPageSize)
      && this.m_nFATSize > 0 && this.m_nTOCstrm >= 0 && this.m_nThreshold > 0 && this.m_nMaster >= 0;
  }

  static GetFAT1Size(): number { return 109; }
}

/** StgEntry: one 128-byte directory entry. */
export class StgEntry {
  m_aName = '';
  m_cType = 0;
  m_nLeft = 0;
  m_nRight = 0;
  m_nChild = 0;
  m_nPage1 = 0;
  m_nSize = 0;

  Load(b: Uint8Array, off: number): boolean {
    if (off + 128 > b.length) return false;
    const r = new Reader(b);
    const nNameLen = r.u16(off + 0x40);
    let n = nNameLen ? (nNameLen >> 1) - 1 : 0;
    if (n > 31) return false;
    n = Math.max(0, n);
    let name = '';
    for (let i = 0; i < n; i++) name += String.fromCharCode(r.u16(off + 2 * i));
    this.m_aName = name;
    this.m_cType = b[off + 0x42]!;
    this.m_nLeft = r.i32(off + 0x44);
    this.m_nRight = r.i32(off + 0x48);
    this.m_nChild = r.i32(off + 0x4c);
    this.m_nPage1 = r.i32(off + 0x74);
    this.m_nSize = r.i32(off + 0x78) >>> 0;
    return true;
  }

  GetType(): number { return this.m_cType; }
}

/**
 * SotStorage over an in-memory compound document: its streams by name, read through the FAT
 * (big streams) or the small-block FAT and the root's mini stream (streams below the threshold).
 */
export class Storage {
  private aHdr = new StgHeader();
  private aFAT: number[] = [];
  private aDataFAT: number[] = [];
  private aEntries: StgEntry[] = [];
  private aMini: Uint8Array = new Uint8Array(0);
  private nPage = 512;
  private nDataPage = 64;

  private b: Uint8Array;

  constructor(b: Uint8Array) {
    this.b = b;
    if (!this.aHdr.Load(b)) throw new Error('not a compound document');
    this.nPage = 1 << this.aHdr.m_nPageSize;
    this.nDataPage = 1 << this.aHdr.m_nDataPageSize;
    const r = new Reader(b);
    // The master FAT: the header's pages, then the chain of master blocks.
    const fatPages = this.aHdr.m_nMasterFAT.slice(0, this.aHdr.m_nFATSize);
    let master = this.aHdr.m_nMasterChain;
    const per = this.nPage / 4 - 1;
    for (let k = 0; k < this.aHdr.m_nMaster && master >= 0 && fatPages.length < this.aHdr.m_nFATSize; k++) {
      const off = this.pageOffset(master);
      for (let i = 0; i < per && fatPages.length < this.aHdr.m_nFATSize; i++) fatPages.push(r.i32(off + 4 * i));
      master = r.i32(off + 4 * per);
    }
    for (const p of fatPages) {
      if (p < 0) break;
      const off = this.pageOffset(p);
      for (let i = 0; i < this.nPage / 4; i++) this.aFAT.push(r.i32(off + 4 * i));
    }
    // The directory (TOC stream).
    const toc = this.readChain(this.aHdr.m_nTOCstrm, -1);
    for (let off = 0; off + 128 <= toc.length; off += 128) {
      const e = new StgEntry();
      if (e.Load(toc, off)) this.aEntries.push(e);
    }
    // The small-block FAT and the root entry's mini stream.
    if (this.aHdr.m_nDataFAT >= 0) {
      const dfat = this.readChain(this.aHdr.m_nDataFAT, -1);
      const dr = new Reader(dfat);
      for (let i = 0; i + 4 <= dfat.length; i += 4) this.aDataFAT.push(dr.i32(i));
    }
    const root = this.aEntries[0];
    if (root && root.m_nPage1 >= 0) this.aMini = this.readChain(root.m_nPage1, root.m_nSize);
  }

  private pageOffset(p: number): number { return (p + 1) * this.nPage; }

  /** StgFATStrm: the pages of a chain, at most `size` bytes (all with -1). */
  private readChain(start: number, size: number): Uint8Array {
    const parts: Uint8Array[] = [];
    let total = 0;
    const seen = new Set<number>();
    for (let p = start; p >= 0 && !seen.has(p) && (size < 0 || total < size); p = this.aFAT[p] ?? STG_EOF) {
      seen.add(p);
      const off = this.pageOffset(p);
      const part = this.b.subarray(off, Math.min(off + this.nPage, this.b.length));
      parts.push(part);
      total += part.length;
    }
    return concat(parts, size < 0 ? total : Math.min(size, total));
  }

  /** StgSmallStrm: a stream below the threshold, in 64-byte blocks of the mini stream. */
  private readSmall(start: number, size: number): Uint8Array {
    const parts: Uint8Array[] = [];
    let total = 0;
    const seen = new Set<number>();
    for (let p = start; p >= 0 && !seen.has(p) && total < size; p = this.aDataFAT[p] ?? STG_EOF) {
      seen.add(p);
      const off = p * this.nDataPage;
      const part = this.aMini.subarray(off, Math.min(off + this.nDataPage, this.aMini.length));
      parts.push(part);
      total += part.length;
    }
    return concat(parts, Math.min(size, total));
  }

  /** The entries directly in a storage (its child tree, flattened). */
  private children(of: number): StgEntry[] {
    return this.childIndices(of).map((i) => this.aEntries[i]!);
  }

  private childIndices(of: number): number[] {
    const out: number[] = [];
    const seen = new Set<number>();
    const walk = (i: number) => {
      if (i < 0 || i >= this.aEntries.length || seen.has(i)) return;
      seen.add(i);
      const e = this.aEntries[i]!;
      walk(e.m_nLeft);
      out.push(i);
      walk(e.m_nRight);
    };
    walk(this.aEntries[of]?.m_nChild ?? -1);
    return out;
  }

  /** The stream at a path of storages ("\x06DataSpaces/DataSpaceMap"), or undefined. */
  OpenStreamPath(path: string): Uint8Array | undefined {
    const parts = path.split('/');
    let at = 0;
    for (let k = 0; k < parts.length; k++) {
      const n = parts[k]!.toUpperCase();
      const want = k === parts.length - 1 ? StgEntryType.STG_STREAM : StgEntryType.STG_STORAGE;
      const i = this.childIndices(at).find((j) => this.aEntries[j]!.GetType() === want && this.aEntries[j]!.m_aName.toUpperCase() === n);
      if (i === undefined) return undefined;
      at = i;
    }
    const e = this.aEntries[at]!;
    return e.m_nSize < this.aHdr.m_nThreshold ? this.readSmall(e.m_nPage1, e.m_nSize) : this.readChain(e.m_nPage1, e.m_nSize);
  }

  /** SotStorage::IsStream: whether the root holds a stream of this name (case-insensitive, as upstream). */
  IsStream(name: string): boolean { return !!this.find(name); }

  private find(name: string): StgEntry | undefined {
    const n = name.toUpperCase();
    return this.children(0).find((e) => e.GetType() === StgEntryType.STG_STREAM && e.m_aName.toUpperCase() === n);
  }

  /** SotStorage::OpenSotStream for reading: the stream's bytes, or undefined. */
  OpenStream(name: string): Uint8Array | undefined {
    const e = this.find(name);
    if (!e) return undefined;
    return e.m_nSize < this.aHdr.m_nThreshold ? this.readSmall(e.m_nPage1, e.m_nSize) : this.readChain(e.m_nPage1, e.m_nSize);
  }

  /** The names of the root's streams and storages. */
  GetNames(): string[] { return this.children(0).map((e) => e.m_aName); }
}

function concat(parts: Uint8Array[], size: number): Uint8Array {
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    if (at >= size) break;
    const n = Math.min(p.length, size - at);
    out.set(p.subarray(0, n), at);
    at += n;
  }
  return out;
}

/** Whether bytes start with the compound document signature (a .doc, .xls, .ppt …). */
export const IsStorageFile = (b: Uint8Array): boolean => b.length >= 8 && cStgSignature.every((c, i) => b[i] === c);

const STG_NOSTREAM = -1;
const STG_DIFAT = -4;
const nWritePage = 512;
const nWriteDataPage = 64;
const nWriteThreshold = 4096;

/** StgDirEntry's ordering of names in a directory tree: by length, then by their capitals. */
function compareNames(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  const A = a.toUpperCase(), B = b.toUpperCase();
  return A < B ? -1 : A > B ? 1 : 0;
}

/**
 * A new compound document (version 3, 512-byte pages) with the streams in its root storage:
 * streams below the threshold in the small-block stream, the others in pages of their own.
 */
export function WriteStorage(streams: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const big = streams.filter(([, d]) => d.length >= nWriteThreshold);
  const small = streams.filter(([, d]) => d.length < nWriteThreshold);
  const pages = (n: number, size = nWritePage) => Math.ceil(n / size);
  // the small-block stream and its FAT
  const miniStart = new Map<string, number>();
  let nMini = 0;
  for (const [name, d] of small) { miniStart.set(name, d.length ? nMini : STG_EOF); nMini += pages(d.length, nWriteDataPage); }
  const nMiniPages = pages(nMini * nWriteDataPage);
  const nMiniFATPages = pages(nMini * 4);
  const nDirPages = pages((streams.length + 1) * 128);
  let nData = nDirPages + nMiniFATPages + nMiniPages + big.reduce((n, [, d]) => n + pages(d.length), 0);
  // the FAT must also cover its own pages and the master FAT's
  let nFAT = 1, nMaster = 0;
  for (;;) {
    nMaster = nFAT > 109 ? Math.ceil((nFAT - 109) / 127) : 0;
    if ((nData + nFAT + nMaster) <= nFAT * 128) break;
    nFAT++;
  }
  const nPages = nData + nFAT + nMaster;
  const out = new Uint8Array(nWritePage * (1 + nPages));
  const v = new DataView(out.buffer);
  const fat = new Int32Array(nFAT * 128).fill(STG_FREE);
  const chain = (start: number, n: number) => { for (let i = 0; i < n; i++) fat[start + i] = i === n - 1 ? STG_EOF : start + i + 1; };
  const pageOffset = (p: number) => (p + 1) * nWritePage;
  let p = 0;
  const dirStart = p; chain(p, nDirPages); p += nDirPages;
  const miniFATStart = nMiniFATPages ? p : STG_EOF; chain(p, nMiniFATPages); p += nMiniFATPages;
  const miniStreamStart = nMiniPages ? p : STG_EOF; chain(p, nMiniPages); p += nMiniPages;
  // the small-block FAT and stream
  for (const [name, d] of small) {
    const s0 = miniStart.get(name)!;
    const n = pages(d.length, nWriteDataPage);
    for (let i = 0; i < n; i++) v.setInt32(pageOffset(miniFATStart) + 4 * (s0 + i), i === n - 1 ? STG_EOF : s0 + i + 1, true);
    if (n) out.set(d, pageOffset(miniStreamStart) + s0 * nWriteDataPage);
  }
  for (let i = nMini; i < nMiniFATPages * 128; i++) v.setInt32(pageOffset(miniFATStart) + 4 * i, STG_FREE, true);
  const bigStart = new Map<string, number>();
  for (const [name, d] of big) {
    const n = pages(d.length);
    bigStart.set(name, p);
    chain(p, n);
    out.set(d, pageOffset(p));
    p += n;
  }
  const fatStart = p;
  for (let i = 0; i < nFAT; i++) fat[p++] = STG_FAT;
  const masterStart = p;
  for (let i = 0; i < nMaster; i++) fat[p++] = STG_DIFAT;
  // the FAT, and the master FAT beyond the header's 109 entries
  for (let i = 0; i < nFAT; i++) for (let k = 0; k < 128; k++) v.setInt32(pageOffset(fatStart + i) + 4 * k, fat[128 * i + k]!, true);
  for (let m = 0; m < nMaster; m++) {
    const off = pageOffset(masterStart + m);
    for (let k = 0; k < 127; k++) { const f = 109 + 127 * m + k; v.setInt32(off + 4 * k, f < nFAT ? fatStart + f : STG_FREE, true); }
    v.setInt32(off + 4 * 127, m === nMaster - 1 ? STG_EOF : masterStart + m + 1, true);
  }
  // the directory: the root, then the streams as a balanced tree of their order
  const order = streams.map(([name], i) => ({ name, i: i + 1 })).sort((a, b) => compareNames(a.name, b.name));
  const left = new Map<number, number>(), right = new Map<number, number>();
  const build = (lo: number, hi: number): number => {
    if (lo > hi) return STG_NOSTREAM;
    const mid = (lo + hi) >> 1;
    const id = order[mid]!.i;
    left.set(id, build(lo, mid - 1));
    right.set(id, build(mid + 1, hi));
    return id;
  };
  const rootChild = build(0, order.length - 1);
  const writeEntry = (id: number, name: string, type: number, child: number, start: number, size: number) => {
    const off = pageOffset(dirStart) + 128 * id;
    for (let i = 0; i < name.length; i++) v.setUint16(off + 2 * i, name.charCodeAt(i), true);
    v.setUint16(off + 0x40, (name.length + 1) * 2, true);
    out[off + 0x42] = type;
    out[off + 0x43] = 1; // black
    v.setInt32(off + 0x44, left.get(id) ?? STG_NOSTREAM, true);
    v.setInt32(off + 0x48, right.get(id) ?? STG_NOSTREAM, true);
    v.setInt32(off + 0x4c, child, true);
    v.setInt32(off + 0x74, start, true);
    v.setUint32(off + 0x78, size, true);
  };
  writeEntry(0, 'Root Entry', StgEntryType.STG_ROOT, rootChild, miniStreamStart, nMini * nWriteDataPage);
  streams.forEach(([name, d], k) => writeEntry(k + 1, name, StgEntryType.STG_STREAM, STG_NOSTREAM,
    d.length >= nWriteThreshold ? bigStart.get(name)! : miniStart.get(name)!, d.length));
  for (let id = streams.length + 1; id < nDirPages * 4; id++) {
    const off = pageOffset(dirStart) + 128 * id;
    v.setInt32(off + 0x44, STG_NOSTREAM, true); v.setInt32(off + 0x48, STG_NOSTREAM, true); v.setInt32(off + 0x4c, STG_NOSTREAM, true);
  }
  // the header
  out.set(cStgSignature, 0);
  v.setUint16(0x18, 0x3e, true);
  v.setUint16(0x1a, 3, true);
  v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true);
  v.setUint16(0x20, 6, true);
  v.setInt32(0x2c, nFAT, true);
  v.setInt32(0x30, dirStart, true);
  v.setInt32(0x38, nWriteThreshold, true);
  v.setInt32(0x3c, miniFATStart, true);
  v.setInt32(0x40, nMiniFATPages, true);
  v.setInt32(0x44, nMaster ? masterStart : STG_EOF, true);
  v.setInt32(0x48, nMaster, true);
  for (let i = 0; i < 109; i++) v.setInt32(0x4c + 4 * i, i < nFAT ? fatStart + i : STG_FREE, true);
  return out;
}
