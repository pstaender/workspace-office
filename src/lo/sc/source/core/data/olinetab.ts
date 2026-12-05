// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/olinetab.hxx faithful
// @upstream sc/source/core/data/olinetab.cxx faithful
// The outline (grouping) of a sheet's columns and rows: ScOutlineEntry (a group), ScOutlineCollection
// (the groups of one level, ordered by their start), ScOutlineArray (the levels of the columns or
// the rows), ScOutlineTable (both) and ScSubOutlineIterator. The std::map of a collection is a
// sorted array; its iterators are indices.
import type { SCCOL, SCCOLROW, SCROW } from '../../../inc/address.ts';

export const SC_OL_MAXDEPTH = 7;

/** SCCOLROW_MAX */
const SCCOLROW_MAX = 0x7fffffff;

/** What ManualAction and finalizeImport need of the sheet (ScTable::LastHiddenColRow). */
export interface ScOutlineTableAccess {
  LastHiddenColRow(nPos: SCCOLROW, bCol: boolean): SCCOLROW;
}

export class ScOutlineEntry {
  private nStart: SCCOLROW;
  private nSize: number;
  private bHidden: boolean;
  private bVisible: boolean;

  constructor(nNewStart: SCCOLROW | ScOutlineEntry, nNewSize = 0, bNewHidden = false) {
    if (nNewStart instanceof ScOutlineEntry) {
      const rEntry = nNewStart;
      this.nStart = rEntry.nStart;
      this.nSize = rEntry.nSize;
      this.bHidden = rEntry.bHidden;
      this.bVisible = rEntry.bVisible;
      return;
    }
    this.nStart = nNewStart;
    this.nSize = nNewSize;
    this.bHidden = bNewHidden;
    this.bVisible = true;
  }

  GetStart(): SCCOLROW { return this.nStart; }
  GetSize(): number { return this.nSize; }
  GetEnd(): SCCOLROW { return this.nStart + this.nSize - 1; }

  /** @return true is the group is hidden, false otherwise. */
  IsHidden(): boolean { return this.bHidden; }

  /** @return true if the control is visible, false otherwise. */
  IsVisible(): boolean { return this.bVisible; }

  Move(nDelta: SCCOLROW): void {
    let nNewPos = this.nStart + nDelta;
    if (nNewPos < 0) {
      // OutlineEntry < 0
      nNewPos = 0;
    }
    this.nStart = nNewPos;
  }

  SetSize(nNewSize: number): void {
    if (nNewSize > 0) this.nSize = nNewSize;
    // else: ScOutlineEntry Size == 0
  }

  SetPosSize(nNewPos: SCCOLROW, nNewSize: number): void {
    this.nStart = nNewPos;
    this.SetSize(nNewSize);
  }

  SetHidden(bNewHidden: boolean): void { this.bHidden = bNewHidden; }

  SetVisible(bNewVisible: boolean): void { this.bVisible = bNewVisible; }

  dumpAsString(): string {
    const pSep = ':';
    return `${this.nStart}${pSep}${this.nSize}${pSep}${this.bHidden ? '1' : '0'}${pSep}${this.bVisible ? '1' : '0'}`;
  }
}

export class ScOutlineCollection {
  /** std::map<SCCOLROW, ScOutlineEntry>: the entries ordered by their start, unique starts. */
  private m_Entries: ScOutlineEntry[] = [];

  size(): number { return this.m_Entries.length; }

  clear(): void { this.m_Entries = []; }

  /** std::map::insert: the entry is not inserted when one with its start exists. */
  insert(rEntry: ScOutlineEntry): void {
    const nStart = rEntry.GetStart();
    const i = this.FindStart(nStart);
    if (i < this.m_Entries.length && this.m_Entries[i]!.GetStart() === nStart) return;
    this.m_Entries.splice(i, 0, new ScOutlineEntry(rEntry));
  }

  begin(): number { return 0; }
  end(): number { return this.m_Entries.length; }
  /** The entry an iterator points at. */
  at(it: number): ScOutlineEntry { return this.m_Entries[it]!; }

  erase(pos: number): number {
    this.m_Entries.splice(pos, 1);
    return pos;
  }

  empty(): boolean { return this.m_Entries.length === 0; }

  /** lower_bound(nMinStart) */
  FindStart(nMinStart: SCCOLROW): number {
    let lo = 0, hi = this.m_Entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.m_Entries[mid]!.GetStart() < nMinStart) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  [Symbol.iterator](): Iterator<ScOutlineEntry> { return this.m_Entries[Symbol.iterator](); }

  dumpAsString(): string {
    const pGroupEntrySep = ',';
    let aOutput = '';
    for (const rEntry of this.m_Entries) aOutput += rEntry.dumpAsString() + pGroupEntrySep;
    return aOutput;
  }
}

export class ScOutlineArray {
  /** @internal for ScSubOutlineIterator (friend) */
  nDepth = 0;
  /** @internal for ScSubOutlineIterator (friend) */
  aCollections: ScOutlineCollection[] = Array.from({ length: SC_OL_MAXDEPTH }, () => new ScOutlineCollection());

  constructor(rArray?: ScOutlineArray) {
    if (!rArray) return;
    this.nDepth = rArray.nDepth;
    for (let nLevel = 0; nLevel < this.nDepth; ++nLevel) {
      const rColl = rArray.aCollections[nLevel]!;
      for (const pEntry of rColl) this.aCollections[nLevel]!.insert(pEntry);
    }
  }

  GetDepth(): number { return this.nDepth; }

  private FindEntry(nSearchPos: SCCOLROW, nMaxLevel = SC_OL_MAXDEPTH): { rFindLevel: number; rFindIndex: number } {
    let rFindLevel = 0, rFindIndex = 0;

    if (nMaxLevel > this.nDepth) nMaxLevel = this.nDepth;

    for (let nLevel = 0; nLevel < nMaxLevel; ++nLevel) { //TODO: Search backwards?
      const pCollect = this.aCollections[nLevel]!;
      let nIndex = 0;
      for (const pEntry of pCollect) {
        if (pEntry.GetStart() <= nSearchPos && pEntry.GetEnd() >= nSearchPos) {
          rFindLevel = nLevel + 1; // Next Level (for insertion)
          rFindIndex = nIndex;
        }
        ++nIndex;
      }
    }
    return { rFindLevel, rFindIndex };
  }

  /** Insert a group; returns whether it was inserted and whether the depth changed (rSizeChanged). */
  Insert(nStartCol: SCCOLROW, nEndCol: SCCOLROW, bHidden = false): { bRet: boolean; rSizeChanged: boolean } {
    let rSizeChanged = false;

    let bFound = false;

    let bCont: boolean;
    let nFindMax: number;
    let { rFindLevel: nStartLevel, rFindIndex: nStartIndex } = this.FindEntry(nStartCol); // nLevel = new Level (old+1)
    let { rFindLevel: nEndLevel, rFindIndex: nEndIndex } = this.FindEntry(nEndCol);
    nFindMax = Math.max(nStartLevel, nEndLevel);
    do {
      bCont = false;

      if (nStartLevel === nEndLevel && nStartIndex === nEndIndex && nStartLevel < SC_OL_MAXDEPTH) bFound = true;

      if (!bFound && nFindMax > 0) {
        --nFindMax;
        if (nStartLevel) {
          const it = this.aCollections[nStartLevel - 1]!.at(nStartIndex);
          if (it.GetStart() === nStartCol) ({ rFindLevel: nStartLevel, rFindIndex: nStartIndex } = this.FindEntry(nStartCol, nFindMax));
        }

        if (nEndLevel) {
          const it = this.aCollections[nEndLevel - 1]!.at(nEndIndex);
          if (it.GetEnd() === nEndCol) ({ rFindLevel: nEndLevel, rFindIndex: nEndIndex } = this.FindEntry(nEndCol, nFindMax));
        }
        bCont = true;
      }
    } while (!bFound && bCont);

    if (!bFound) return { bRet: false, rSizeChanged };

    const nLevel = nStartLevel;

    // Move the ones underneath
    let bNeedSize = false;
    if (this.nDepth > 0) {
      for (let nMoveLevel = this.nDepth - 1; nMoveLevel >= nLevel; --nMoveLevel) {
        const rColl = this.aCollections[nMoveLevel]!;
        let it = rColl.begin();
        while (it !== rColl.end()) {
          const pEntry = rColl.at(it);
          const nEntryStart = pEntry.GetStart();
          if (nEntryStart >= nStartCol && nEntryStart <= nEndCol) {
            if (nMoveLevel >= SC_OL_MAXDEPTH - 1) {
              rSizeChanged = false; // No more room
              return { bRet: false, rSizeChanged };
            }
            this.aCollections[nMoveLevel + 1]!.insert(pEntry);
            it = rColl.erase(it);
            if (nMoveLevel === this.nDepth - 1) bNeedSize = true;
          } else ++it;
        }
        if (nMoveLevel === 0) break;
      }
    }

    if (bNeedSize) {
      ++this.nDepth;
      rSizeChanged = true;
    }

    if (this.nDepth <= nLevel) {
      this.nDepth = nLevel + 1;
      rSizeChanged = true;
    }

    const aNewEntry = new ScOutlineEntry(nStartCol, nEndCol + 1 - nStartCol, bHidden);
    aNewEntry.SetVisible(true);
    this.aCollections[nLevel]!.insert(aNewEntry);

    return { bRet: true, rSizeChanged };
  }

  /** The deepest level with a group touching the block (rFindLevel); returns whether one was found. */
  FindTouchedLevel(nBlockStart: SCCOLROW, nBlockEnd: SCCOLROW): { bFound: boolean; rFindLevel: number } {
    let bFound = false;
    let rFindLevel = 0;

    for (let nLevel = 0; nLevel < this.nDepth; ++nLevel) {
      const pCollect = this.aCollections[nLevel]!;
      for (const pEntry of pCollect) {
        const nStart = pEntry.GetStart();
        const nEnd = pEntry.GetEnd();

        if ((nBlockStart >= nStart && nBlockStart <= nEnd) || (nBlockEnd >= nStart && nBlockEnd <= nEnd)) {
          rFindLevel = nLevel; // Actual Level
          bFound = true;
        }
      }
    }

    return { bFound, rFindLevel };
  }

  private PromoteSub(nStartPos: SCCOLROW, nEndPos: SCCOLROW, nStartLevel: number): void {
    if (nStartLevel === 0) {
      // PromoteSub with Level 0
      return;
    }

    for (let nLevel = nStartLevel; nLevel < this.nDepth; ++nLevel) {
      const rColl = this.aCollections[nLevel]!;
      let it = rColl.begin();
      while (it !== rColl.end()) {
        const pEntry = rColl.at(it);
        const nStart = pEntry.GetStart();
        const nEnd = pEntry.GetEnd();
        if (nStart >= nStartPos && nEnd <= nEndPos) {
          this.aCollections[nLevel - 1]!.insert(pEntry);

          it = rColl.erase(it);
        } else ++it;
      }

      it = rColl.begin();

      while (it !== rColl.end()) {
        const pEntry = rColl.at(it);
        const nStart = pEntry.GetStart();
        const nEnd = pEntry.GetEnd();
        if (nStart >= nStartPos && nEnd <= nEndPos) {
          this.aCollections[nLevel - 1]!.insert(pEntry);

          it = rColl.erase(it);
        } else ++it;
      }
    }
  }

  /**
   * Adapt nDepth for empty Levels
   */
  private DecDepth(): boolean {
    let bChanged = false;
    let bCont: boolean;
    do {
      bCont = false;
      if (this.nDepth) {
        if (this.aCollections[this.nDepth - 1]!.empty()) {
          --this.nDepth;
          bChanged = true;
          bCont = true;
        }
      }
    } while (bCont);

    return bChanged;
  }

  /** Remove the groups of the touched level that overlap the block. */
  Remove(nBlockStart: SCCOLROW, nBlockEnd: SCCOLROW): { bRet: boolean; rSizeChanged: boolean } {
    let rSizeChanged = false;
    const { rFindLevel: nLevel } = this.FindTouchedLevel(nBlockStart, nBlockEnd);

    const pCollect = this.aCollections[nLevel]!;
    let it = pCollect.begin();
    let bAny = false;
    while (it !== pCollect.end()) {
      const pEntry = pCollect.at(it);
      const nStart = pEntry.GetStart();
      const nEnd = pEntry.GetEnd();
      if (nBlockStart <= nEnd && nBlockEnd >= nStart) {
        // Overlaps
        pCollect.erase(it);
        this.PromoteSub(nStart, nEnd, nLevel + 1);
        it = pCollect.FindStart(nEnd + 1);
        bAny = true;
      } else ++it;
    }

    if (bAny) // Adapt Depth
      if (this.DecDepth()) rSizeChanged = true;

    return { bRet: bAny, rSizeChanged };
  }

  GetEntry(nLevel: number, nIndex: number): ScOutlineEntry | null {
    if (nLevel >= this.nDepth) return null;

    const rColl = this.aCollections[nLevel]!;
    if (nIndex >= rColl.size()) return null;

    return rColl.at(nIndex);
  }

  GetCount(nLevel: number): number {
    if (nLevel >= this.nDepth) return 0;

    return this.aCollections[nLevel]!.size();
  }

  GetEntryByPos(nLevel: number, nPos: SCCOLROW): ScOutlineEntry | null {
    if (nLevel >= this.nDepth) return null;

    for (const pEntry of this.aCollections[nLevel]!) if (pEntry.GetStart() <= nPos && nPos <= pEntry.GetEnd()) return pEntry;

    return null;
  }

  /** The index of the entry containing the position, -1 if none (GetEntryIndex). */
  GetEntryIndex(nLevel: number, nPos: SCCOLROW): number {
    if (nLevel >= this.nDepth) return -1;

    // Found entry contains passed position
    let i = 0;
    for (const p of this.aCollections[nLevel]!) {
      if (p.GetStart() <= nPos && nPos <= p.GetEnd()) return i;
      ++i;
    }
    return -1;
  }

  /** The index of the first entry completely inside of the range, -1 if none (GetEntryIndexInRange). */
  GetEntryIndexInRange(nLevel: number, nBlockStart: SCCOLROW, nBlockEnd: SCCOLROW): number {
    if (nLevel >= this.nDepth) return -1;

    // Found entry will be completely inside of passed range
    let i = 0;
    for (const p of this.aCollections[nLevel]!) {
      if (nBlockStart <= p.GetStart() && p.GetEnd() <= nBlockEnd) return i;
      ++i;
    }
    return -1;
  }

  SetVisibleBelow(nLevel: number, nEntry: number, bValue: boolean, bSkipHidden = false): void {
    const pEntry = this.GetEntry(nLevel, nEntry);
    if (!pEntry) return;

    const nStart = pEntry.GetStart();
    const nEnd = pEntry.GetEnd();

    for (let nSubLevel = nLevel + 1; nSubLevel < this.nDepth; ++nSubLevel) {
      const rColl = this.aCollections[nSubLevel]!;
      let nPos = 0;
      for (const p of rColl) {
        if (p.GetStart() >= nStart && p.GetEnd() <= nEnd) {
          p.SetVisible(bValue);
          if (bSkipHidden && !p.IsHidden()) {
            this.SetVisibleBelow(nSubLevel, nPos, bValue, true);
          }
        }
        ++nPos;
      }

      if (bSkipHidden) nSubLevel = this.nDepth; // Bail out
    }
  }

  /** The range of the first level's groups (0, 0 without groups). */
  GetRange(): { rStart: SCCOLROW; rEnd: SCCOLROW } {
    const rColl = this.aCollections[0]!;
    if (!rColl.empty()) return { rStart: rColl.at(0).GetStart(), rEnd: rColl.at(rColl.size() - 1).GetEnd() };
    return { rStart: 0, rEnd: 0 };
  }

  ExtendBlock(nLevel: number, rBlkStart: SCCOLROW, rBlkEnd: SCCOLROW): { rBlkStart: SCCOLROW; rBlkEnd: SCCOLROW } {
    if (nLevel >= this.nDepth) return { rBlkStart, rBlkEnd };

    for (const pEntry of this.aCollections[nLevel]!) {
      const nStart = pEntry.GetStart();
      const nEnd = pEntry.GetEnd();

      if (rBlkStart <= nEnd && rBlkEnd >= nStart) {
        if (nStart < rBlkStart) rBlkStart = nStart;
        if (nEnd > rBlkEnd) rBlkEnd = nEnd;
      }
    }
    return { rBlkStart, rBlkEnd };
  }

  TestInsertSpace(nSize: number, nMaxVal: SCCOLROW): boolean {
    const rColl = this.aCollections[0]!;
    if (rColl.empty()) return true;

    const nEnd = rColl.at(rColl.size() - 1).GetEnd();
    return nEnd + nSize <= nMaxVal;
  }

  InsertSpace(nStartPos: SCCOLROW, nSize: number): void {
    const aIter = new ScSubOutlineIterator(this);
    let pEntry: ScOutlineEntry | null;
    while ((pEntry = aIter.GetNext()) !== null) {
      if (pEntry.GetStart() >= nStartPos) pEntry.Move(nSize);
      else {
        const nEnd = pEntry.GetEnd();
        // Always expand if inserted within the group
        // When inserting at the end, only if the group is not hidden
        if (nEnd >= nStartPos || (nEnd + 1 >= nStartPos && !pEntry.IsHidden())) {
          let nEntrySize = pEntry.GetSize();
          nEntrySize += nSize;
          pEntry.SetSize(nEntrySize);
        }
      }
    }
  }

  DeleteSpace(nStartPos: SCCOLROW, nSize: number): boolean {
    const nEndPos = nStartPos + nSize - 1;
    let bNeedSave = false; // Do we need the original one for Undo?
    let bChanged = false; // For Level test

    const aIter = new ScSubOutlineIterator(this);
    let pEntry: ScOutlineEntry | null;
    while ((pEntry = aIter.GetNext()) !== null) {
      const nEntryStart = pEntry.GetStart();
      const nEntryEnd = pEntry.GetEnd();
      const nEntrySize = pEntry.GetSize();

      if (nEntryEnd >= nStartPos) {
        if (nEntryStart > nEndPos) // Right
          pEntry.Move(-nSize);
        else if (nEntryStart < nStartPos && nEntryEnd >= nEndPos) // Outside
          pEntry.SetSize(nEntrySize - nSize);
        else {
          bNeedSave = true;
          if (nEntryStart >= nStartPos && nEntryEnd <= nEndPos) { // Inside
            aIter.DeleteLast();
            bChanged = true;
          } else if (nEntryStart >= nStartPos) // Top right
            pEntry.SetPosSize(nStartPos, nEntryEnd - nEndPos);
          else // Top left
            pEntry.SetSize(nStartPos - nEntryStart);
        }
      }
    }

    if (bChanged) this.DecDepth();

    return bNeedSave;
  }

  ManualAction(nStartPos: SCCOLROW, nEndPos: SCCOLROW, bShow: boolean, rTable: ScOutlineTableAccess, bCol: boolean): boolean {
    let bModified = false;
    const aIter = new ScSubOutlineIterator(this);
    let pEntry: ScOutlineEntry | null;
    while ((pEntry = aIter.GetNext()) !== null) {
      const nEntryStart = pEntry.GetStart();
      const nEntryEnd = pEntry.GetEnd();

      if (nEntryEnd >= nStartPos && nEntryStart <= nEndPos) {
        if (pEntry.IsHidden() === bShow) {
          // #i12341# hide if all columns/rows are hidden, show if at least one
          // is visible
          const nEnd = rTable.LastHiddenColRow(nEntryStart, bCol);
          const bAllHidden = nEntryEnd <= nEnd && nEnd < SCCOLROW_MAX;

          const bToggle = bShow !== bAllHidden;
          if (bToggle) {
            pEntry.SetHidden(!bShow);
            this.SetVisibleBelow(aIter.LastLevel(), aIter.LastEntry(), bShow, bShow);
            bModified = true;
          }
        }
      }
    }
    return bModified;
  }

  finalizeImport(rTable: ScOutlineTableAccess): void {
    const aIter = new ScSubOutlineIterator(this);
    let pEntry: ScOutlineEntry | null;
    while ((pEntry = aIter.GetNext()) !== null) {
      if (!pEntry.IsHidden()) continue;

      const nEntryStart = pEntry.GetStart();
      const nEntryEnd = pEntry.GetEnd();
      const nEnd = rTable.LastHiddenColRow(nEntryStart, false /*bCol*/);
      const bAllHidden = nEntryEnd <= nEnd && nEnd < SCCOLROW_MAX;

      pEntry.SetHidden(bAllHidden);
      this.SetVisibleBelow(aIter.LastLevel(), aIter.LastEntry(), !bAllHidden, !bAllHidden);
    }
  }

  RemoveAll(): void {
    for (let nLevel = 0; nLevel < this.nDepth; ++nLevel) this.aCollections[nLevel]!.clear();

    this.nDepth = 0;
  }

  dumpAsString(): string {
    let aOutput = '';
    const pLevelSep = ' ';
    for (const rCollection of this.aCollections) {
      if (rCollection.empty()) continue;
      aOutput += rCollection.dumpAsString() + pLevelSep;
    }

    return aOutput;
  }
}

export class ScOutlineTable {
  private aColOutline: ScOutlineArray;
  private aRowOutline: ScOutlineArray;

  constructor(rOutline?: ScOutlineTable) {
    this.aColOutline = new ScOutlineArray(rOutline?.aColOutline);
    this.aRowOutline = new ScOutlineArray(rOutline?.aRowOutline);
  }

  GetColArray(): ScOutlineArray { return this.aColOutline; }
  GetRowArray(): ScOutlineArray { return this.aRowOutline; }

  TestInsertCol(nSize: number, nMaxCol: SCCOL): boolean { return this.aColOutline.TestInsertSpace(nSize, nMaxCol); }
  InsertCol(nStartCol: SCCOL, nSize: number): void { this.aColOutline.InsertSpace(nStartCol, nSize); }
  /** TRUE: Undo only using original */
  DeleteCol(nStartCol: SCCOL, nSize: number): boolean { return this.aColOutline.DeleteSpace(nStartCol, nSize); }
  TestInsertRow(nSize: number, nMaxRow: SCROW): boolean { return this.aRowOutline.TestInsertSpace(nSize, nMaxRow); }
  InsertRow(nStartRow: SCROW, nSize: number): void { this.aRowOutline.InsertSpace(nStartRow, nSize); }
  DeleteRow(nStartRow: SCROW, nSize: number): boolean { return this.aRowOutline.DeleteSpace(nStartRow, nSize); }
}

export class ScSubOutlineIterator {
  private pArray: ScOutlineArray;
  private nStart: SCCOLROW;
  private nEnd: SCCOLROW;
  private nSubLevel: number;
  private nSubEntry: number;
  private nDepth: number;

  constructor(pOutlineArray: ScOutlineArray, nLevel?: number, nEntry?: number) {
    this.pArray = pOutlineArray;
    if (nLevel === undefined || nEntry === undefined) {
      this.nStart = 0;
      this.nEnd = SCCOLROW_MAX; // Iterate over all of them
      this.nSubLevel = 0;
      this.nSubEntry = 0;
      this.nDepth = this.pArray.nDepth;
      return;
    }
    const rColl = this.pArray.aCollections[nLevel]!;
    const pEntry = rColl.at(nEntry);
    this.nStart = pEntry.GetStart();
    this.nEnd = pEntry.GetEnd();
    this.nSubLevel = nLevel + 1;
    this.nSubEntry = 0;
    this.nDepth = this.pArray.nDepth;
  }

  GetNext(): ScOutlineEntry | null {
    let pEntry: ScOutlineEntry | null = null;
    let bFound = false;
    do {
      if (this.nSubLevel >= this.nDepth) return null;

      const rColl = this.pArray.aCollections[this.nSubLevel]!;
      if (this.nSubEntry < rColl.size()) {
        pEntry = rColl.at(this.nSubEntry);

        if (pEntry.GetStart() >= this.nStart && pEntry.GetEnd() <= this.nEnd) bFound = true;

        ++this.nSubEntry;
      } else {
        // Go to the next sub-level
        this.nSubEntry = 0;
        ++this.nSubLevel;
      }
    } while (!bFound);
    return pEntry; // nSubLevel valid, if pEntry != 0
  }

  LastLevel(): number { return this.nSubLevel; }

  LastEntry(): number {
    if (this.nSubEntry === 0) {
      // ScSubOutlineIterator::LastEntry before GetNext
      return 0;
    }
    return this.nSubEntry - 1;
  }

  DeleteLast(): void {
    if (this.nSubLevel >= this.nDepth) {
      // ScSubOutlineIterator::DeleteLast after End
      return;
    }
    if (this.nSubEntry === 0) {
      // ScSubOutlineIterator::DeleteLast before GetNext
      return;
    }

    --this.nSubEntry;
    const rColl = this.pArray.aCollections[this.nSubLevel]!;
    rColl.erase(this.nSubEntry);
  }
}
