// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/core/tool/detfunc.cxx reduced
// @upstream sc/source/core/data/formulaiter.cxx reduced
// @upstream sc/source/core/tool/reftokenhelper.cxx reduced
// ScDetectiveFunc: the arrows from a formula's cells (trace precedents), to the formulas using a
// cell (trace dependents) and along errors, and the circles around invalid data. The searches are
// upstream's. Reduced: the arrows, frames and circles are not objects of the drawing layer but
// entries naming their cells, and they are not kept: GetDetectiveObjects derives them from the
// document's list of operations (ScDetOpList) whenever the document changed, which is what
// DetectiveRefresh does upstream after every change. The colours are the defaults of the
// application colours. GetAllPreds and GetAllSuccs list ranges instead of reference tokens, joined as
// reftokenhelper.cxx does; references to other documents are left out. Not ported: the fill mode.
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { ScAddress, ScRange, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { ScDetOpType, SC_DET_MAXCIRCLE } from '../../../inc/detdata.ts';
import type { ScDocument } from '../data/document.ts';
import { ScCellIterator } from '../data/dociter.ts';
import { ScFormulaCell } from '../data/formulacell.ts';
import { FormulaTokenArrayPlainIterator } from '../../../../formula/source/core/api/token.ts';

const DET_INS_CONTINUE = 0, DET_INS_INSERTED = 1, DET_INS_EMPTY = 2, DET_INS_CIRCULAR = 3;
type DetInsertResult = 0 | 1 | 2 | 3;

/**
 * An object on the internal layer of a sheet. Arrow: from the first cell of `aRef` to `aPos`; the
 * end on another sheet is null. Box: the frame around the range `aRef`. Circle: around `aPos`.
 */
export type ScDetectiveObj =
  | { kind: 'arrow'; aStart: ScAddress | null; aEnd: ScAddress | null; aRef: ScRange; bArea: boolean; bRed: boolean }
  | { kind: 'box'; aRef: ScRange }
  | { kind: 'circle'; aPos: ScAddress };

/** ScDetectiveRefIter: the references of a formula, as ranges. */
function* ScDetectiveRefIter(rDoc: ScDocument, pCell: ScFormulaCell): Generator<ScRange> {
  const maIter = new FormulaTokenArrayPlainIterator(pCell.GetCode());
  for (let p = maIter.GetNextReferenceRPN(); p; p = maIter.GetNextReferenceRPN()) {
    const rLimits = rDoc.GetSheetLimits();
    const rRef1 = p.GetSingleRef();
    if (!rRef1) continue;
    const pDouble = p.GetDoubleRef();
    const aAbs1 = rRef1.toAbs(rLimits, pCell.aPos), aAbs2 = (pDouble ? pDouble.Ref2 : rRef1).toAbs(rLimits, pCell.aPos);
    if (!rDoc.ValidAddress(aAbs1) || !rDoc.ValidAddress(aAbs2)) continue; // lcl_ScDetectiveRefIter_SkipRef
    yield new ScRange(aAbs1, aAbs2);
  }
}

const Intersect = (c1: SCCOL, r1: SCROW, c2: SCCOL, r2: SCROW, r: ScRange): boolean =>
  c2 >= r.aStart.Col() && r.aEnd.Col() >= c1 && r2 >= r.aStart.Row() && r.aEnd.Row() >= r1;

/** Whether two one-dimensional ranges overlap or touch (JoinRefTokenRanges::overlaps). */
const overlaps = (nMin1: number, nMax1: number, nMin2: number, nMax2: number): boolean => !(nMin1 - nMax2 > 1) && !(nMin2 - nMax1 > 1);

/** ScRefTokenHelper::join: adds a range, joined with an adjacent one of the list as far as possible. */
function join(rRanges: ScRange[], aNew: ScRange): void {
  let bJoined = false;
  for (let i = 0; i < rRanges.length; i++) {
    const aOld = rRanges[i]!;
    if (aNew.aStart.Tab() !== aOld.aStart.Tab() || aNew.aEnd.Tab() !== aOld.aEnd.Tab())
      // Sheet ranges differ.
      continue;

    if (aOld.Contains(aNew))
      // This new range is part of an existing range.  Skip it.
      return;

    const bSameRows = aNew.aStart.Row() === aOld.aStart.Row() && aNew.aEnd.Row() === aOld.aEnd.Row();
    const bSameCols = aNew.aStart.Col() === aOld.aStart.Col() && aNew.aEnd.Col() === aOld.aEnd.Col();
    if ((bSameRows && overlaps(aNew.aStart.Col(), aNew.aEnd.Col(), aOld.aStart.Col(), aOld.aEnd.Col()))
      || (!bSameRows && bSameCols && overlaps(aNew.aStart.Row(), aNew.aEnd.Row(), aOld.aStart.Row(), aOld.aEnd.Row()))) {
      rRanges[i] = new ScRange(Math.min(aNew.aStart.Col(), aOld.aStart.Col()), Math.min(aNew.aStart.Row(), aOld.aStart.Row()), aOld.aStart.Tab(),
        Math.max(aNew.aEnd.Col(), aOld.aEnd.Col()), Math.max(aNew.aEnd.Row(), aOld.aEnd.Row()), aOld.aEnd.Tab());
      bJoined = true;
      break;
    }
  }

  if (bJoined) {
    if (rRanges.length === 1)
      // There is only one left.  No need to do more joining.
      return;

    // Pop the last token from the list, and keep joining recursively.
    join(rRanges, rRanges.pop()!);
  } else rRanges.push(aNew);
}

export class ScDetectiveFunc {
  private readonly rDoc: ScDocument;
  private readonly nTab: SCTAB;
  /** The sheet's objects on the internal layer. */
  m_aObjects: ScDetectiveObj[] = [];
  private nMaxLevel = 0; // ScDetectiveData

  constructor(rDocument: ScDocument, nTable: SCTAB) { this.rDoc = rDocument; this.nTab = nTable; }

  private HasError(rRange: ScRange): { bError: boolean; rErrPos: ScAddress } {
    let rErrPos = rRange.aStart.clone();
    let nError: FormulaError = FormulaError.NONE;
    for (const c of new ScCellIterator(this.rDoc, rRange).cells()) {
      if (!(c.pData instanceof ScFormulaCell)) continue;
      nError = c.pData.GetErrCode();
      if (nError !== FormulaError.NONE) rErrPos = new ScAddress(c.nCol, c.nRow, c.nTab);
    }
    return { bError: nError !== FormulaError.NONE, rErrPos };
  }

  /** Whether there is an arrow from rStart to rEnd; either may be on another sheet. */
  private HasArrow(rStart: ScAddress, rEnd: ScAddress): boolean {
    const bStartAlien = rStart.Tab() !== this.nTab, bEndAlien = rEnd.Tab() !== this.nTab;
    if (bStartAlien && bEndAlien) return true;
    return this.m_aObjects.some((o) => o.kind === 'arrow'
      && (bStartAlien ? !o.aStart : !!o.aStart?.equals(rStart)) && (bEndAlien ? !o.aEnd : !!o.aEnd?.equals(rEnd)));
  }

  //  InsertXXX: called from DrawEntry/DrawAlienEntry

  private InsertArrow(nCol: SCCOL, nRow: SCROW, rRef: ScRange, bFromOtherTab: boolean, bRed: boolean): void {
    const bArea = rRef.aStart.Col() !== rRef.aEnd.Col() || rRef.aStart.Row() !== rRef.aEnd.Row();
    if (bArea && !bFromOtherTab) this.InsertBox(rRef);
    this.m_aObjects.push({
      kind: 'arrow', aStart: bFromOtherTab ? null : new ScAddress(rRef.aStart.Col(), rRef.aStart.Row(), this.nTab), aEnd: new ScAddress(nCol, nRow, this.nTab),
      aRef: rRef.clone(), bArea: bArea && !bFromOtherTab, bRed,
    });
  }

  private InsertToOtherTab(rRef: ScRange, bRed: boolean): void {
    const bArea = rRef.aStart.Col() !== rRef.aEnd.Col() || rRef.aStart.Row() !== rRef.aEnd.Row();
    if (bArea) this.InsertBox(rRef);
    this.m_aObjects.push({ kind: 'arrow', aStart: new ScAddress(rRef.aStart.Col(), rRef.aStart.Row(), this.nTab), aEnd: null, aRef: rRef.clone(), bArea, bRed });
  }

  private InsertBox(r: ScRange): void {
    this.m_aObjects.push({ kind: 'box', aRef: new ScRange(r.aStart.Col(), r.aStart.Row(), this.nTab, r.aEnd.Col(), r.aEnd.Row(), this.nTab) });
  }

  //  DrawEntry:      formula from this spreadsheet, reference on this or other
  //  DrawAlienEntry: formula from other spreadsheet, reference on this
  //      return FALSE: there was already an arrow

  private DrawEntry(nCol: SCCOL, nRow: SCROW, rRef: ScRange): boolean {
    // (an arrow from another sheet starts nowhere: upstream finds one as soon as any leads here)
    if (this.HasArrow(rRef.aStart, new ScAddress(nCol, nRow, this.nTab))) return false;
    const { bError } = this.HasError(rRef);
    const bAlien = rRef.aEnd.Tab() < this.nTab || rRef.aStart.Tab() > this.nTab;
    this.InsertArrow(nCol, nRow, rRef, bAlien, bError);
    return true;
  }

  private DrawAlienEntry(rRef: ScRange): boolean {
    if (this.HasArrow(rRef.aStart, new ScAddress(0, 0, this.nTab + 1))) return false;
    this.InsertToOtherTab(rRef, this.HasError(rRef).bError);
    return true;
  }

  private DeleteArrowsAt(nCol: SCCOL, nRow: SCROW, bDestPnt: boolean): void {
    const aPos = new ScAddress(nCol, nRow, this.nTab);
    this.m_aObjects = this.m_aObjects.filter((o) => o.kind !== 'arrow' || !(bDestPnt ? o.aEnd : o.aStart)?.equals(aPos));
  }

  //      delete box around reference
  private DeleteBox(r: ScRange): void {
    this.m_aObjects = this.m_aObjects.filter((o) => o.kind !== 'box' || o.aRef.aStart.Col() !== r.aStart.Col() || o.aRef.aStart.Row() !== r.aStart.Row()
      || o.aRef.aEnd.Col() !== r.aEnd.Col() || o.aRef.aEnd.Row() !== r.aEnd.Row());
  }

  /** How the result of a branch changes that of its caller. */
  private static Combine(nResult: DetInsertResult, nSubResult: DetInsertResult): DetInsertResult {
    switch (nSubResult) {
      case DET_INS_INSERTED: return DET_INS_INSERTED;
      case DET_INS_CONTINUE: return nResult !== DET_INS_INSERTED ? DET_INS_CONTINUE : nResult;
      case DET_INS_CIRCULAR: return nResult === DET_INS_EMPTY ? DET_INS_CIRCULAR : nResult;
      default: return nResult; // DET_INS_EMPTY: no change
    }
  }

  private InsertPredLevelArea(rRef: ScRange, nLevel: number): DetInsertResult {
    let nResult: DetInsertResult = DET_INS_EMPTY;
    for (const c of new ScCellIterator(this.rDoc, rRef).cells()) {
      if (c.pData instanceof ScFormulaCell) nResult = ScDetectiveFunc.Combine(nResult, this.InsertPredLevel(c.nCol, c.nRow, nLevel));
    }
    return nResult;
  }

  /** The formula cell at a position of the sheet, calculated. */
  private FormulaCell(nCol: SCCOL, nRow: SCROW): ScFormulaCell | null {
    return this.rDoc.GetFormulaCell(new ScAddress(nCol, nRow, this.nTab)) ?? null;
  }

  private InsertPredLevel(nCol: SCCOL, nRow: SCROW, nLevel: number): DetInsertResult {
    const pFCell = this.FormulaCell(nCol, nRow);
    if (!pFCell) return DET_INS_EMPTY;
    if (pFCell.IsRunning()) return DET_INS_CIRCULAR;

    pFCell.MaybeInterpret(); // can't be called after SetRunning
    pFCell.SetRunning(true);

    let nResult: DetInsertResult = DET_INS_EMPTY;
    for (const aRef of [...ScDetectiveRefIter(this.rDoc, pFCell)]) {
      if (this.DrawEntry(nCol, nRow, aRef)) nResult = DET_INS_INSERTED; // insert new arrow
      else if (nLevel < this.nMaxLevel) {
        //  continue
        const bArea = !aRef.aStart.equals(aRef.aEnd);
        nResult = ScDetectiveFunc.Combine(nResult, bArea ? this.InsertPredLevelArea(aRef, nLevel + 1) : this.InsertPredLevel(aRef.aStart.Col(), aRef.aStart.Row(), nLevel + 1));
      } else if (nResult !== DET_INS_INSERTED) nResult = DET_INS_CONTINUE; //  nMaxLevel reached
    }
    pFCell.SetRunning(false);
    return nResult;
  }

  private FindPredLevelArea(rRef: ScRange, nLevel: number, nDeleteLevel: number): number {
    let nResult = nLevel;
    for (const c of new ScCellIterator(this.rDoc, rRef).cells()) {
      if (c.pData instanceof ScFormulaCell) nResult = Math.max(nResult, this.FindPredLevel(c.nCol, c.nRow, nLevel, nDeleteLevel));
    }
    return nResult;
  }

  //  nDeleteLevel != 0   -> delete
  private FindPredLevel(nCol: SCCOL, nRow: SCROW, nLevel: number, nDeleteLevel: number): number {
    const pFCell = this.FormulaCell(nCol, nRow);
    if (!pFCell || pFCell.IsRunning()) return nLevel;
    pFCell.MaybeInterpret(); // can't be called after SetRunning
    pFCell.SetRunning(true);

    let nResult = nLevel;
    const bDelete = !!nDeleteLevel && nLevel === nDeleteLevel - 1;
    if (bDelete) this.DeleteArrowsAt(nCol, nRow, true); // arrows, that are pointing here

    for (const aRef of [...ScDetectiveRefIter(this.rDoc, pFCell)]) {
      const bArea = !aRef.aStart.equals(aRef.aEnd);
      if (bDelete) { // delete frame ?
        if (bArea) this.DeleteBox(aRef);
      } else if (this.HasArrow(aRef.aStart, new ScAddress(nCol, nRow, this.nTab))) { // continue searching
        nResult = Math.max(nResult, bArea ? this.FindPredLevelArea(aRef, nLevel + 1, nDeleteLevel) : this.FindPredLevel(aRef.aStart.Col(), aRef.aStart.Row(), nLevel + 1, nDeleteLevel));
      }
    }
    pFCell.SetRunning(false);
    return nResult;
  }

  private InsertErrorLevel(nCol: SCCOL, nRow: SCROW, nLevel: number): DetInsertResult {
    const pFCell = this.FormulaCell(nCol, nRow);
    if (!pFCell) return DET_INS_EMPTY;
    if (pFCell.IsRunning()) return DET_INS_CIRCULAR;
    pFCell.MaybeInterpret(); // can't be called after SetRunning
    pFCell.SetRunning(true);

    let nResult: DetInsertResult = DET_INS_EMPTY;
    let bHasError = false;
    for (const aRef of [...ScDetectiveRefIter(this.rDoc, pFCell)]) {
      const { bError, rErrPos } = this.HasError(aRef);
      if (!bError) continue;
      bHasError = true;
      if (this.DrawEntry(nCol, nRow, new ScRange(rErrPos))) nResult = DET_INS_INSERTED;
      if (nLevel < this.nMaxLevel) { // hits most of the time
        if (this.InsertErrorLevel(rErrPos.Col(), rErrPos.Row(), nLevel + 1) === DET_INS_INSERTED) nResult = DET_INS_INSERTED;
      }
    }
    pFCell.SetRunning(false);

    // leaves ?
    if (!bHasError) if (this.InsertPredLevel(nCol, nRow, this.nMaxLevel) === DET_INS_INSERTED) nResult = DET_INS_INSERTED;
    return nResult;
  }

  private InsertSuccLevel(nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, nLevel: number): DetInsertResult {
    // over the entire document.
    let nResult: DetInsertResult = DET_INS_EMPTY;
    const nTab = this.nTab;
    for (const { pFCell, aRefs } of this.AllFormulas()) {
      const bRunning = pFCell.IsRunning();
      let bSet = false;
      for (const aRef of aRefs) {
        if (!(aRef.aStart.Tab() <= nTab && aRef.aEnd.Tab() >= nTab && Intersect(nCol1, nRow1, nCol2, nRow2, aRef))) continue;
        if (!bSet) { pFCell.MaybeInterpret(); pFCell.SetRunning(true); bSet = true; } // can't be called after SetRunning
        const bAlien = pFCell.aPos.Tab() !== nTab;
        if (bAlien ? this.DrawAlienEntry(aRef) : this.DrawEntry(pFCell.aPos.Col(), pFCell.aPos.Row(), aRef)) nResult = DET_INS_INSERTED; //  insert new arrow
        else if (bRunning) {
          if (nResult === DET_INS_EMPTY) nResult = DET_INS_CIRCULAR;
        } else if (nLevel < this.nMaxLevel) {
          nResult = ScDetectiveFunc.Combine(nResult, this.InsertSuccLevel(pFCell.aPos.Col(), pFCell.aPos.Row(), pFCell.aPos.Col(), pFCell.aPos.Row(), nLevel + 1));
        } else if (nResult !== DET_INS_INSERTED) nResult = DET_INS_CONTINUE; //  nMaxLevel reached
      }
      if (bSet) pFCell.SetRunning(bRunning);
    }
    return nResult;
  }

  private FindSuccLevel(nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, nLevel: number, nDeleteLevel: number): number {
    let nResult = nLevel;
    const bDelete = !!nDeleteLevel && nLevel === nDeleteLevel - 1;
    const nTab = this.nTab;
    for (const { pFCell, aRefs } of this.AllFormulas()) {
      if (pFCell.aPos.Tab() !== nTab) continue;
      const bRunning = pFCell.IsRunning();
      let bSet = false;
      for (const aRef of aRefs) {
        if (!(aRef.aStart.Tab() <= nTab && aRef.aEnd.Tab() >= nTab && Intersect(nCol1, nRow1, nCol2, nRow2, aRef))) continue;
        if (!bSet) { pFCell.SetRunning(true); bSet = true; }
        if (bDelete) { // arrows, that are starting here
          if (!aRef.aStart.equals(aRef.aEnd)) this.DeleteBox(aRef);
          this.DeleteArrowsAt(aRef.aStart.Col(), aRef.aStart.Row(), false);
        } else if (!bRunning && this.HasArrow(aRef.aStart, pFCell.aPos)) {
          nResult = Math.max(nResult, this.FindSuccLevel(pFCell.aPos.Col(), pFCell.aPos.Row(), pFCell.aPos.Col(), pFCell.aPos.Row(), nLevel + 1, nDeleteLevel));
        }
      }
      if (bSet) pFCell.SetRunning(bRunning);
    }
    return nResult;
  }

  private m_aFormulas: { pFCell: ScFormulaCell; aRefs: ScRange[] }[] | null = null;
  /** All formula cells of the document with their references (the iterations of the two functions above), read once. */
  private AllFormulas(): { pFCell: ScFormulaCell; aRefs: ScRange[] }[] {
    if (!this.m_aFormulas) {
      this.m_aFormulas = [];
      for (let t = 0; t < this.rDoc.GetTableCount(); t++) {
        for (const pFCell of this.rDoc.FetchTable(t)?.FormulaCells() ?? []) {
          const aRefs = [...ScDetectiveRefIter(this.rDoc, pFCell)];
          if (aRefs.length) this.m_aFormulas.push({ pFCell, aRefs });
        }
      }
    }
    return this.m_aFormulas;
  }

  /** The levels are tried one after the other, until an arrow is added (ShowPred and ShowSucc). */
  private Show(fn: () => DetInsertResult): boolean {
    let nMaxLevel = 0;
    let nResult: DetInsertResult = DET_INS_CONTINUE;
    while (nResult === DET_INS_CONTINUE && nMaxLevel < 1000) {
      this.nMaxLevel = nMaxLevel;
      nResult = fn();
      ++nMaxLevel;
    }
    return nResult === DET_INS_INSERTED;
  }

  ShowPred(nCol: SCCOL, nRow: SCROW): boolean { return this.Show(() => this.InsertPredLevel(nCol, nRow, 0)); }
  ShowSucc(nCol: SCCOL, nRow: SCROW): boolean { return this.Show(() => this.InsertSuccLevel(nCol, nRow, nCol, nRow, 0)); }

  ShowError(nCol: SCCOL, nRow: SCROW): boolean {
    if (!this.HasError(new ScRange(nCol, nRow, this.nTab)).bError) return false;
    this.nMaxLevel = 1000;
    return this.InsertErrorLevel(nCol, nRow, 0) === DET_INS_INSERTED;
  }

  DeleteSucc(nCol: SCCOL, nRow: SCROW): boolean {
    const nLevelCount = this.FindSuccLevel(nCol, nRow, nCol, nRow, 0, 0);
    if (nLevelCount) this.FindSuccLevel(nCol, nRow, nCol, nRow, 0, nLevelCount); // delete
    return nLevelCount !== 0;
  }

  DeletePred(nCol: SCCOL, nRow: SCROW): boolean {
    const nLevelCount = this.FindPredLevel(nCol, nRow, 0, 0);
    if (nLevelCount) this.FindPredLevel(nCol, nRow, 0, nLevelCount); // delete
    return nLevelCount !== 0;
  }

  /** The circles around cells their validity refuses; true when there are more than can be marked. */
  MarkInvalid(): boolean {
    let nInsCount = 0;
    const pTab = this.rDoc.FetchTable(this.nTab);
    //  search for valid places
    for (let nCol = 0; pTab && nCol < pTab.GetAllocatedColumnsCount() && nInsCount < SC_DET_MAXCIRCLE; nCol++) {
      let nRow1 = 0;
      for (const e of pTab.FetchColumn(nCol)?.pAttrArray.GetEntries() ?? []) {
        const nRow2 = e.nEndRow;
        const nIndex = e.pPattern.GetItem('ATTR_VALIDDATA');
        const pData = nIndex ? this.rDoc.GetValidationEntry(nIndex) : null;
        if (pData) {
          //  pass cells in this area
          const bMarkEmpty = !pData.IsIgnoreBlank();
          const DrawCircle = (nRow: SCROW) => {
            if (!e.pPattern.IsOverlapped()) this.m_aObjects.push({ kind: 'circle', aPos: new ScAddress(nCol, nRow, this.nTab) });
            ++nInsCount;
          };
          let nNextRow = nRow1;
          for (const c of new ScCellIterator(this.rDoc, new ScRange(nCol, nRow1, this.nTab, nCol, nRow2, this.nTab)).cells()) {
            if (nInsCount >= SC_DET_MAXCIRCLE) break;
            if (bMarkEmpty) for (let nRow = nNextRow; nRow < c.nRow && nInsCount < SC_DET_MAXCIRCLE; nRow++) DrawCircle(nRow);
            if (!pData.IsDataValid(c.aCell, null, new ScAddress(nCol, c.nRow, this.nTab))) DrawCircle(c.nRow);
            nNextRow = c.nRow + 1;
          }
          if (bMarkEmpty) for (let nRow = nNextRow; nRow <= nRow2 && nInsCount < SC_DET_MAXCIRCLE; nRow++) DrawCircle(nRow);
        }
        nRow1 = nRow2 + 1;
      }
    }
    return nInsCount >= SC_DET_MAXCIRCLE;
  }

  /** The ranges the formulas in the area refer to, added to the list. */
  GetAllPreds(nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, rRefTokens: ScRange[]): void {
    for (const c of new ScCellIterator(this.rDoc, new ScRange(nCol1, nRow1, this.nTab, nCol2, nRow2, this.nTab)).cells()) {
      if (!(c.pData instanceof ScFormulaCell)) continue;
      for (const aRef of ScDetectiveRefIter(this.rDoc, c.pData)) join(rRefTokens, aRef);
    }
  }

  /** The formulas of the sheet referring to the area, added to the list. */
  GetAllSuccs(nCol1: SCCOL, nRow1: SCROW, nCol2: SCCOL, nRow2: SCROW, rRefTokens: ScRange[]): void {
    const aSrcRange = new ScRange(nCol1, nRow1, this.nTab, nCol2, nRow2, this.nTab);
    for (const c of new ScCellIterator(this.rDoc, new ScRange(0, 0, this.nTab, this.rDoc.MaxCol(), this.rDoc.MaxRow(), this.nTab)).cells()) {
      if (!(c.pData instanceof ScFormulaCell)) continue;
      for (const aRef of ScDetectiveRefIter(this.rDoc, c.pData)) if (aRef.Intersects(aSrcRange)) join(rRefTokens, new ScRange(c.nCol, c.nRow, c.nTab));
    }
  }

  /** An operation of the list, as ScDocFunc::DetectiveRefresh repeats it. */
  Repeat(eOperation: ScDetOpType, nCol: SCCOL, nRow: SCROW): boolean {
    switch (eOperation) {
      case ScDetOpType.SCDETOP_ADDSUCC: return this.ShowSucc(nCol, nRow);
      case ScDetOpType.SCDETOP_DELSUCC: return this.DeleteSucc(nCol, nRow);
      case ScDetOpType.SCDETOP_ADDPRED: return this.ShowPred(nCol, nRow);
      case ScDetOpType.SCDETOP_DELPRED: return this.DeletePred(nCol, nRow);
      default: return this.ShowError(nCol, nRow);
    }
  }
}

/** ScDocFunc::DetectiveRefresh, as a function of the document: the arrows of a sheet, repeating its operations. */
export function DetectiveRefresh(rDoc: ScDocument, nTab: SCTAB): ScDetectiveFunc {
  const aFunc = new ScDetectiveFunc(rDoc, nTab);
  for (const rData of rDoc.GetDetOpList()?.GetDataVector() ?? []) {
    if (rData.GetPos().Tab() === nTab) aFunc.Repeat(rData.GetOperation(), rData.GetPos().Col(), rData.GetPos().Row());
  }
  return aFunc;
}

const aCache = new WeakMap<ScDocument, Map<SCTAB, { nModify: number; aObjects: ScDetectiveObj[] }>>();

/** The arrows, frames and circles a sheet shows, calculated once per state of the document. */
export function GetDetectiveObjects(rDoc: ScDocument, nTab: SCTAB): readonly ScDetectiveObj[] {
  const bCircles = !!rDoc.FetchTable(nTab)?.m_bMarkInvalid;
  if (!bCircles && !rDoc.GetDetOpList()?.Count()) return [];
  let m = aCache.get(rDoc);
  if (!m) aCache.set(rDoc, m = new Map());
  const p = m.get(nTab);
  if (p && p.nModify === rDoc.GetModifyCount()) return p.aObjects;
  const aFunc = DetectiveRefresh(rDoc, nTab);
  if (bCircles) aFunc.MarkInvalid();
  m.set(nTab, { nModify: rDoc.GetModifyCount(), aObjects: aFunc.m_aObjects });
  return aFunc.m_aObjects;
}
