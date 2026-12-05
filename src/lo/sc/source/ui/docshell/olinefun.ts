// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/olinefun.hxx faithful
// @upstream sc/source/ui/docshell/olinefun.cxx reduced
// ScOutlineDocFunc: making and removing outline groups, the automatic outline, showing a level,
// showing and hiding a group or the groups of a block, with undo. Reduced: the sfx bindings to
// invalidate, the drawing layer's page size, the LibreOfficeKit notifications and the test for
// another view editing a cell of the range are left out.
import { ScRange, type SCCOL, type SCCOLROW, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { HasAttrFlags, InsertDeleteFlags } from '../../../inc/global.ts';
import { ScDocument, ScDocumentMode } from '../../core/data/document.ts';
import { ScOutlineTable, ScSubOutlineIterator, type ScOutlineEntry } from '../../core/data/olinetab.ts';
import { ScUndoAutoOutline, ScUndoDoOutline, ScUndoMakeOutline, ScUndoOutlineBlock, ScUndoOutlineLevel, ScUndoRemoveAllOutlines } from '../undo/undodat.ts';
import { PaintPartFlags, type ScDocShell } from './docsh.ts';

export const STR_MSSG_MAKEOUTLINE_0 = 'Grouping not possible';
export const STR_MSSG_REMOVEOUTLINE_0 = 'Ungrouping not possible';

//! Move PaintWidthHeight to DocShell ?

function lcl_PaintWidthHeight(rDocShell: ScDocShell, nTab: SCTAB, bColumns: boolean, nStart: SCCOLROW, nEnd: SCCOLROW): void {
  const rDoc = rDocShell.GetDocument();

  let nParts: PaintPartFlags = PaintPartFlags.Grid;
  let nStartCol: SCCOL = 0;
  let nStartRow: SCROW = 0;
  let nEndCol: SCCOL = rDoc.MaxCol(); // for testing if merged
  let nEndRow: SCROW = rDoc.MaxRow();
  if (bColumns) {
    nParts |= PaintPartFlags.Top;
    nStartCol = nStart;
    nEndCol = nEnd;
  } else {
    nParts |= PaintPartFlags.Left;
    nStartRow = nStart;
    nEndRow = nEnd;
  }
  if (rDoc.HasAttrib(nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab, HasAttrFlags.Merged | HasAttrFlags.Overlapped)) {
    nStartCol = 0;
    nStartRow = 0;
  }
  rDocShell.PostPaint(nStartCol, nStartRow, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, nParts);
}

/** An undo document with the column and row states (widths, heights, hidden) of the columns
    nCol1..nCol2 and of the rows nRow1..nRow2 (a range with start > end is left out). */
function lcl_UndoColRowState(rDoc: ScDocument, nTab: SCTAB, nCol1: SCCOLROW, nCol2: SCCOLROW, nRow1: SCCOLROW, nRow2: SCCOLROW, bCols: boolean, bRows: boolean): ScDocument {
  const pUndoDoc = new ScDocument(ScDocumentMode.SCDOCMODE_UNDO);
  pUndoDoc.InitUndo(rDoc, nTab, nTab, bCols, bRows);
  if (bCols) rDoc.CopyToDocument(new ScRange(nCol1, 0, nTab, nCol2, rDoc.MaxRow(), nTab), InsertDeleteFlags.NONE, false, pUndoDoc);
  if (bRows) rDoc.CopyToDocument(new ScRange(0, nRow1, nTab, rDoc.MaxCol(), nRow2, nTab), InsertDeleteFlags.NONE, false, pUndoDoc);
  return pUndoDoc;
}

export class ScOutlineDocFunc {
  private rDocShell: ScDocShell;

  constructor(rDocSh: ScDocShell) {
    this.rDocShell = rDocSh;
  }

  MakeOutline(rRange: ScRange, bColumns: boolean, bRecord: boolean, bApi: boolean): void {
    const nStartCol = rRange.aStart.Col();
    const nStartRow = rRange.aStart.Row();
    const nEndCol = rRange.aEnd.Col();
    const nEndRow = rRange.aEnd.Row();
    const nTab = rRange.aStart.Tab();

    const rDoc = this.rDocShell.GetDocument();
    const pTable = rDoc.GetOutlineTable(nTab, true)!;
    let pUndoTab: ScOutlineTable | null = null;

    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;

    if (bRecord) pUndoTab = new ScOutlineTable(pTable);

    const rArray = bColumns ? pTable.GetColArray() : pTable.GetRowArray();

    const { bRet: bRes, rSizeChanged: bSize } = bColumns ? rArray.Insert(nStartCol, nEndCol) : rArray.Insert(nStartRow, nEndRow);

    if (bRes) {
      if (bRecord) {
        this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoMakeOutline(this.rDocShell, nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab, pUndoTab!, bColumns, true));
      }

      rDoc.SetStreamValid(nTab, false);

      let nParts: PaintPartFlags = PaintPartFlags.NONE; // Data range hasn't been changed
      if (bColumns) nParts |= PaintPartFlags.Top;
      else nParts |= PaintPartFlags.Left;
      if (bSize) nParts |= PaintPartFlags.Size;

      this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, nParts);
      this.rDocShell.SetDocumentModified();
    } else {
      if (!bApi) this.rDocShell.ErrorMessage(STR_MSSG_MAKEOUTLINE_0); // "Grouping not possible"
    }
  }

  RemoveOutline(rRange: ScRange, bColumns: boolean, bRecord: boolean, bApi: boolean): void {
    let bDone = false;

    const nStartCol = rRange.aStart.Col();
    const nStartRow = rRange.aStart.Row();
    const nEndCol = rRange.aEnd.Col();
    const nEndRow = rRange.aEnd.Row();
    const nTab = rRange.aStart.Tab();

    const rDoc = this.rDocShell.GetDocument();

    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;
    const pTable = rDoc.GetOutlineTable(nTab);
    if (pTable) {
      let pUndoTab: ScOutlineTable | null = null;
      if (bRecord) pUndoTab = new ScOutlineTable(pTable);

      const rArray = bColumns ? pTable.GetColArray() : pTable.GetRowArray();

      const { bRet: bRes, rSizeChanged: bSize } = bColumns ? rArray.Remove(nStartCol, nEndCol) : rArray.Remove(nStartRow, nEndRow);

      if (bRes) {
        if (bRecord) {
          this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoMakeOutline(this.rDocShell, nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab, pUndoTab!, bColumns, false));
        }

        rDoc.SetStreamValid(nTab, false);

        let nParts: PaintPartFlags = PaintPartFlags.NONE; // Data range hasn't been changed
        if (bColumns) nParts |= PaintPartFlags.Top;
        else nParts |= PaintPartFlags.Left;
        if (bSize) nParts |= PaintPartFlags.Size;

        this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, nParts);
        this.rDocShell.SetDocumentModified();
        bDone = true;

        // we are not enabling again -> no UpdatePageBreaks
      }
    }

    if (!bDone && !bApi) this.rDocShell.ErrorMessage(STR_MSSG_REMOVEOUTLINE_0); // "Ungrouping not possible"
  }

  RemoveAllOutlines(nTab: SCTAB, bRecord: boolean): boolean {
    let bSuccess = false;
    const rDoc = this.rDocShell.GetDocument();

    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;
    const pTable = rDoc.GetOutlineTable(nTab);
    if (pTable) {
      if (bRecord) {
        const { rStart: nCol1, rEnd: nCol2 } = pTable.GetColArray().GetRange();
        const { rStart: nRow1, rEnd: nRow2 } = pTable.GetRowArray().GetRange();
        const nStartCol = nCol1;
        const nStartRow = nRow1;
        const nEndCol = nCol2;
        const nEndRow = nRow2;

        const pUndoDoc = lcl_UndoColRowState(rDoc, nTab, nStartCol, nEndCol, nStartRow, nEndRow, true, true);

        const pUndoTab = new ScOutlineTable(pTable);

        this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoRemoveAllOutlines(this.rDocShell, nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab, pUndoDoc, pUndoTab));
      }

      this.SelectLevel(nTab, true, pTable.GetColArray().GetDepth(), false, false);
      this.SelectLevel(nTab, false, pTable.GetRowArray().GetDepth(), false, false);
      rDoc.SetOutlineTable(nTab, null);

      rDoc.UpdatePageBreaks(nTab);

      rDoc.SetStreamValid(nTab, false);

      this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top | PaintPartFlags.Size);
      this.rDocShell.SetDocumentModified();
      bSuccess = true;
    }

    return bSuccess;
  }

  AutoOutline(rRange: ScRange, bRecord: boolean): void {
    const nStartCol = rRange.aStart.Col();
    const nStartRow = rRange.aStart.Row();
    const nEndCol = rRange.aEnd.Col();
    const nEndRow = rRange.aEnd.Row();
    const nTab = rRange.aStart.Tab();

    const rDoc = this.rDocShell.GetDocument();

    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;
    const pTable = rDoc.GetOutlineTable(nTab);

    let pUndoDoc: ScDocument | null = null;
    let pUndoTab: ScOutlineTable | null = null;

    if (pTable) {
      if (bRecord) {
        pUndoTab = new ScOutlineTable(pTable);

        const { rStart: nCol1, rEnd: nCol2 } = pTable.GetColArray().GetRange();
        const { rStart: nRow1, rEnd: nRow2 } = pTable.GetRowArray().GetRange();

        pUndoDoc = lcl_UndoColRowState(rDoc, nTab, nCol1, nCol2, nRow1, nRow2, true, true);
      }

      // enable
      this.SelectLevel(nTab, true, pTable.GetColArray().GetDepth(), false, false);
      this.SelectLevel(nTab, false, pTable.GetRowArray().GetDepth(), false, false);
      rDoc.SetOutlineTable(nTab, null);
    }

    rDoc.DoAutoOutline(nStartCol, nStartRow, nEndCol, nEndRow, nTab);

    if (bRecord) {
      this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoAutoOutline(this.rDocShell, nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab, pUndoDoc, pUndoTab));
    }

    rDoc.SetStreamValid(nTab, false);

    this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Left | PaintPartFlags.Top | PaintPartFlags.Size);
    this.rDocShell.SetDocumentModified();
  }

  SelectLevel(nTab: SCTAB, bColumns: boolean, nLevel: number, bRecord: boolean, bPaint: boolean): boolean {
    const rDoc = this.rDocShell.GetDocument();

    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;
    const pTable = rDoc.GetOutlineTable(nTab); // already there
    if (!pTable) return false;
    const rArray = bColumns ? pTable.GetColArray() : pTable.GetRowArray();

    const { rStart: nStart, rEnd: nEnd } = rArray.GetRange();

    if (bRecord) {
      const pUndoTab = new ScOutlineTable(pTable);
      const pUndoDoc = lcl_UndoColRowState(rDoc, nTab, nStart, nEnd, nStart, nEnd, bColumns, !bColumns);

      this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoOutlineLevel(this.rDocShell, nStart, nEnd, nTab, //! calculate start and end
        pUndoDoc, pUndoTab, bColumns, nLevel));
    }

    const aIter = new ScSubOutlineIterator(rArray); // all entries
    let pEntry: ScOutlineEntry | null;
    while ((pEntry = aIter.GetNext()) !== null) {
      const nThisStart = pEntry.GetStart();
      const nThisEnd = pEntry.GetEnd();

      const nThisLevel = aIter.LastLevel();
      const bShow = nThisLevel < nLevel;

      if (bShow) { // enable
        pEntry.SetHidden(false);
        pEntry.SetVisible(true);
      } else if (nThisLevel === nLevel) { // disable
        pEntry.SetHidden(true);
        pEntry.SetVisible(true);
      } else { // hidden below
        pEntry.SetVisible(false);
      }

      for (let i = nThisStart; i <= nThisEnd; i++) {
        if (bColumns) rDoc.ShowCol(i, nTab, bShow);
        else {
          // show several rows together, don't show filtered rows
          const { bFiltered, nLastRow } = rDoc.RowFilteredRange(i, nTab);
          const nFilterEnd = Math.min(nThisEnd, nLastRow);
          if (!bShow || !bFiltered) rDoc.ShowRows(i, nFilterEnd, nTab, bShow);
          i = nFilterEnd;
        }
      }
    }

    rDoc.UpdatePageBreaks(nTab);

    if (bPaint) lcl_PaintWidthHeight(this.rDocShell, nTab, bColumns, nStart, nEnd);

    this.rDocShell.SetDocumentModified();

    return true;
  }

  ShowMarkedOutlines(rRange: ScRange, bRecord: boolean): boolean {
    let bDone = false;

    const nStartCol = rRange.aStart.Col();
    const nStartRow = rRange.aStart.Row();
    const nEndCol = rRange.aEnd.Col();
    const nEndRow = rRange.aEnd.Row();
    const nTab = rRange.aStart.Tab();

    const rDoc = this.rDocShell.GetDocument();

    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;
    const pTable = rDoc.GetOutlineTable(nTab);

    if (pTable) {
      let pEntry: ScOutlineEntry | null;
      let nStart: SCCOLROW;
      let nEnd: SCCOLROW;
      let nMin: SCCOLROW;
      let nMax: SCCOLROW;
      let i: SCCOLROW;

      if (bRecord) {
        const pUndoTab = new ScOutlineTable(pTable);
        const pUndoDoc = lcl_UndoColRowState(rDoc, nTab, nStartCol, nEndCol, nStartRow, nEndRow, true, true);

        this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoOutlineBlock(this.rDocShell, nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab, pUndoDoc, pUndoTab, true));
      }

      //  Columns

      nMin = rDoc.MaxCol();
      nMax = 0;
      const rColArray = pTable.GetColArray();
      const aColIter = new ScSubOutlineIterator(rColArray);
      while ((pEntry = aColIter.GetNext()) !== null) {
        nStart = pEntry.GetStart();
        nEnd = pEntry.GetEnd();
        if (nStart >= nStartCol && nEnd <= nEndCol) {
          pEntry.SetHidden(false);
          pEntry.SetVisible(true);
          if (nStart < nMin) nMin = nStart;
          if (nEnd > nMax) nMax = nEnd;
        }
      }
      for (i = nMin; i <= nMax; i++) rDoc.ShowCol(i, nTab, true);

      //  Rows

      nMin = rDoc.MaxRow();
      nMax = 0;
      const rRowArray = pTable.GetRowArray();
      const aRowIter = new ScSubOutlineIterator(rRowArray);
      while ((pEntry = aRowIter.GetNext()) !== null) {
        nStart = pEntry.GetStart();
        nEnd = pEntry.GetEnd();
        if (nStart >= nStartRow && nEnd <= nEndRow) {
          pEntry.SetHidden(false);
          pEntry.SetVisible(true);
          if (nStart < nMin) nMin = nStart;
          if (nEnd > nMax) nMax = nEnd;
        }
      }
      for (i = nMin; i <= nMax; i++) {
        // show several rows together, don't show filtered rows
        const { bFiltered, nLastRow } = rDoc.RowFilteredRange(i, nTab);
        const nFilterEnd = Math.min(nMax, nLastRow);
        if (!bFiltered) rDoc.ShowRows(i, nFilterEnd, nTab, true);
        i = nFilterEnd;
      }

      rDoc.UpdatePageBreaks(nTab);

      this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top);
      this.rDocShell.SetDocumentModified();
      bDone = true;
    }

    return bDone;
  }

  HideMarkedOutlines(rRange: ScRange, bRecord: boolean): boolean {
    let bDone = false;

    const nStartCol = rRange.aStart.Col();
    const nStartRow = rRange.aStart.Row();
    const nEndCol = rRange.aEnd.Col();
    const nEndRow = rRange.aEnd.Row();
    const nTab = rRange.aStart.Tab();

    const rDoc = this.rDocShell.GetDocument();

    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;
    const pTable = rDoc.GetOutlineTable(nTab);

    if (pTable) {
      let pEntry: ScOutlineEntry | null;
      let nCount: number;
      let nStart: SCCOLROW;
      let nEnd: SCCOLROW;
      let i: number;

      const rColArray = pTable.GetColArray();
      const { rFindLevel: nColLevel } = rColArray.FindTouchedLevel(nStartCol, nEndCol);
      const { rBlkStart: nEffStartCol, rBlkEnd: nEffEndCol } = rColArray.ExtendBlock(nColLevel, nStartCol, nEndCol);
      const rRowArray = pTable.GetRowArray();
      const { rFindLevel: nRowLevel } = rRowArray.FindTouchedLevel(nStartRow, nEndRow);
      const { rBlkStart: nEffStartRow, rBlkEnd: nEffEndRow } = rRowArray.ExtendBlock(nRowLevel, nStartRow, nEndRow);

      if (bRecord) {
        const pUndoTab = new ScOutlineTable(pTable);
        const pUndoDoc = lcl_UndoColRowState(rDoc, nTab, nEffStartCol, nEffEndCol, nEffStartRow, nEffEndRow, true, true);

        this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoOutlineBlock(this.rDocShell, nStartCol, nStartRow, nTab, nEndCol, nEndRow, nTab, pUndoDoc, pUndoTab, false));
      }

      //  Columns

      nCount = rColArray.GetCount(nColLevel);
      for (i = 0; i < nCount; i++) {
        pEntry = rColArray.GetEntry(nColLevel, i)!;
        nStart = pEntry.GetStart();
        nEnd = pEntry.GetEnd();

        if (nStartCol <= nEnd && nEndCol >= nStart) this.HideOutline(nTab, true, nColLevel, i, false, false);
      }

      //  Rows

      nCount = rRowArray.GetCount(nRowLevel);
      for (i = 0; i < nCount; i++) {
        pEntry = rRowArray.GetEntry(nRowLevel, i)!;
        nStart = pEntry.GetStart();
        nEnd = pEntry.GetEnd();

        if (nStartRow <= nEnd && nEndRow >= nStart) this.HideOutline(nTab, false, nRowLevel, i, false, false);
      }

      rDoc.UpdatePageBreaks(nTab);

      this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top);

      this.rDocShell.SetDocumentModified();
      bDone = true;
    }

    return bDone;
  }

  ShowOutline(nTab: SCTAB, bColumns: boolean, nLevel: number, nEntry: number, bRecord: boolean, bPaint: boolean): void {
    const rDoc = this.rDocShell.GetDocument();
    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;

    const pTable = rDoc.GetOutlineTable(nTab);
    if (!pTable) return;

    const rArray = bColumns ? pTable.GetColArray() : pTable.GetRowArray();
    let pEntry = rArray.GetEntry(nLevel, nEntry)!;
    const nStart = pEntry.GetStart();
    const nEnd = pEntry.GetEnd();

    if (bRecord) {
      const pUndoDoc = lcl_UndoColRowState(rDoc, nTab, nStart, nEnd, nStart, nEnd, bColumns, !bColumns);

      this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoDoOutline(this.rDocShell, nStart, nEnd, nTab, pUndoDoc, //! calc start and end
        bColumns, nLevel, nEntry, true));
    }

    pEntry.SetHidden(false);
    let i: SCCOLROW;
    for (i = nStart; i <= nEnd; i++) {
      if (bColumns) rDoc.ShowCol(i, nTab, true);
      else {
        // show several rows together, don't show filtered rows
        const { bFiltered, nLastRow } = rDoc.RowFilteredRange(i, nTab);
        const nFilterEnd = Math.min(nEnd, nLastRow);
        if (!bFiltered) rDoc.ShowRows(i, nFilterEnd, nTab, true);
        i = nFilterEnd;
      }
    }

    const aIter = new ScSubOutlineIterator(rArray, nLevel, nEntry);
    let pSub: ScOutlineEntry | null;
    while ((pSub = aIter.GetNext()) !== null) {
      pEntry = pSub;
      if (pEntry.IsHidden()) {
        const nSubStart = pEntry.GetStart();
        const nSubEnd = pEntry.GetEnd();
        if (bColumns) for (i = nSubStart; i <= nSubEnd; i++) rDoc.ShowCol(i, nTab, false);
        else rDoc.ShowRows(nSubStart, nSubEnd, nTab, false);
      }
    }

    rArray.SetVisibleBelow(nLevel, nEntry, true, true);

    rDoc.InvalidatePageBreaks(nTab);
    rDoc.UpdatePageBreaks(nTab);

    if (bPaint) lcl_PaintWidthHeight(this.rDocShell, nTab, bColumns, nStart, nEnd);

    this.rDocShell.SetDocumentModified();
  }

  HideOutline(nTab: SCTAB, bColumns: boolean, nLevel: number, nEntry: number, bRecord: boolean, bPaint: boolean): boolean {
    const rDoc = this.rDocShell.GetDocument();
    if (bRecord && !rDoc.IsUndoEnabled()) bRecord = false;

    const pTable = rDoc.GetOutlineTable(nTab);
    if (!pTable) return false;
    const rArray = bColumns ? pTable.GetColArray() : pTable.GetRowArray();
    const pEntry = rArray.GetEntry(nLevel, nEntry)!;
    const nStart = pEntry.GetStart();
    const nEnd = pEntry.GetEnd();

    if (bRecord) {
      const pUndoDoc = lcl_UndoColRowState(rDoc, nTab, nStart, nEnd, nStart, nEnd, bColumns, !bColumns);

      this.rDocShell.GetUndoManager().AddUndoAction(new ScUndoDoOutline(this.rDocShell, nStart, nEnd, nTab, pUndoDoc, bColumns, nLevel, nEntry, false));
    }

    pEntry.SetHidden(true);
    let i: SCCOLROW;
    if (bColumns) for (i = nStart; i <= nEnd; i++) rDoc.ShowCol(i, nTab, false);
    else rDoc.ShowRows(nStart, nEnd, nTab, false);

    rArray.SetVisibleBelow(nLevel, nEntry, false);

    rDoc.InvalidatePageBreaks(nTab);
    rDoc.UpdatePageBreaks(nTab);

    if (bPaint) lcl_PaintWidthHeight(this.rDocShell, nTab, bColumns, nStart, nEnd);

    this.rDocShell.SetDocumentModified();

    return true; //! always ???
  }
}
