// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/undodat.hxx partial
// @upstream sc/source/ui/undo/undodat.cxx partial
// Undo of the database functions: the outline groups (ScUndoDoOutline, ScUndoMakeOutline,
// ScUndoOutlineLevel, ScUndoOutlineBlock, ScUndoRemoveAllOutlines, ScUndoAutoOutline; their redo
// calls ScOutlineDocFunc for the block instead of the view, which upstream selects first and
// switches to the sheet), subtotals (ScUndoSubTotals), Refresh Range (ScUndoRepeatDB, which restores the whole sheets it changed), Multiple Operations (ScUndoTabOp), a filter (ScUndoQuery), showing or hiding the AutoFilter
// buttons (ScUndoAutoFilter), changes of the database ranges (ScUndoDBData) and of pivot tables (ScUndoDataPilot). Reduced: an
// in-place filter keeps the sheet's hidden and filtered row states instead of an undo document
// with the row flags; a filter's redo runs ScDBDocFunc::Query (upstream runs the view's Query,
// which does the same and updates the view); the drawing layer undo is left out.
import { ScAddress, ScRange, type SCCOL, type SCCOLROW, type SCROW, type SCTAB } from '../../../inc/address.ts';
import type { ScOutlineTable } from '../../core/data/olinetab.ts';
import { ScOutlineDocFunc } from '../docshell/olinefun.ts';
import { InsertDeleteFlags } from '../../../inc/global.ts';
import type { ScConsolidateParam, ScTabOpParam } from '../../../inc/paramisc.ts';
import { ScQueryParam } from '../../../inc/queryparam.ts';
import { ScSubTotalParam } from '../../../inc/subtotalparam.ts';
import { ScMF } from '../../../inc/scitems.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScDPObject } from '../../core/data/dpobject.ts';
import type { ScRangeName } from '../../core/tool/rangenam.ts';
import { ScDBDataPortion, STR_DB_LOCAL_NONAME, type ScDBCollection, type ScDBData } from '../../core/tool/dbdata.ts';
import { ScDBDocFunc } from '../docshell/dbdocfun.ts';
import { PaintPartFlags, SC_PF_LINES, type ScDocShell } from '../docshell/docsh.ts';
import { ScDBFuncUndo, ScSimpleUndo } from './undobase.ts';

const STR_UNDO_QUERY = 'Filter';
const STR_UNDO_REPEATDB = 'Refresh range';
const STR_UNDO_DBDATA = 'Change Database Range';
const STR_UNDO_DOOUTLINE = 'Show outline';
const STR_UNDO_REDOOUTLINE = 'Hide outline';
const STR_UNDO_MAKEOUTLINE = 'Group';
const STR_UNDO_REMAKEOUTLINE = 'Ungroup';
const STR_UNDO_OUTLINELEVEL = 'Select outline level';
const STR_UNDO_DOOUTLINEBLK = 'Show Detail';
const STR_UNDO_REDOOUTLINEBLK = 'Hide details';
const STR_UNDO_REMOVEALLOTLNS = 'Remove outlines';
const STR_UNDO_AUTOOUTLINE = 'AutoOutline';

/** Copy the column states nCol1..nCol2 and the row states nRow1..nRow2 back from an undo document. */
function CopyColRowState(xUndoDoc: ScDocument, rDoc: ScDocument, nTab: SCTAB, nCol1: SCCOLROW | null, nCol2: SCCOLROW, nRow1: SCCOLROW | null, nRow2: SCCOLROW): void {
  if (nCol1 !== null) xUndoDoc.CopyToDocument(new ScRange(nCol1, 0, nTab, nCol2, rDoc.MaxRow(), nTab), InsertDeleteFlags.NONE, false, rDoc);
  if (nRow1 !== null) xUndoDoc.CopyToDocument(new ScRange(0, nRow1, nTab, rDoc.MaxCol(), nRow2, nTab), InsertDeleteFlags.NONE, false, rDoc);
}

// Show or hide outline groups

export class ScUndoDoOutline extends ScSimpleUndo {
  private nStart: SCCOLROW;
  private nEnd: SCCOLROW;
  private nTab: SCTAB;
  private pUndoDoc: ScDocument;
  private bColumns: boolean;
  private nLevel: number;
  private nEntry: number;
  private bShow: boolean;

  constructor(rNewDocShell: ScDocShell, nNewStart: SCCOLROW, nNewEnd: SCCOLROW, nNewTab: SCTAB, pNewUndoDoc: ScDocument, bNewColumns: boolean, nNewLevel: number, nNewEntry: number, bNewShow: boolean) {
    super(rNewDocShell);
    this.nStart = nNewStart;
    this.nEnd = nNewEnd;
    this.nTab = nNewTab;
    this.pUndoDoc = pNewUndoDoc;
    this.bColumns = bNewColumns;
    this.nLevel = nNewLevel;
    this.nEntry = nNewEntry;
    this.bShow = bNewShow;
  }

  // Show outline" "Hide outline"
  override GetComment(): string { return this.bShow ? STR_UNDO_DOOUTLINE : STR_UNDO_REDOOUTLINE; }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    const aFunc = new ScOutlineDocFunc(this.rDocShell);

    // perform the inverse function

    if (this.bShow) aFunc.HideOutline(this.nTab, this.bColumns, this.nLevel, this.nEntry, false, false);
    else aFunc.ShowOutline(this.nTab, this.bColumns, this.nLevel, this.nEntry, false, false);

    //  Original column/row status
    if (this.bColumns) CopyColRowState(this.pUndoDoc, rDoc, this.nTab, this.nStart, this.nEnd, null, 0);
    else CopyColRowState(this.pUndoDoc, rDoc, this.nTab, null, 0, this.nStart, this.nEnd);

    this.rDocShell.PostPaint(0, 0, this.nTab, rDoc.MaxCol(), rDoc.MaxRow(), this.nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top);

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    const aFunc = new ScOutlineDocFunc(this.rDocShell);
    if (this.bShow) aFunc.ShowOutline(this.nTab, this.bColumns, this.nLevel, this.nEntry, false, true);
    else aFunc.HideOutline(this.nTab, this.bColumns, this.nLevel, this.nEntry, false, true);

    this.EndRedo();
  }
}

/** Make or delete outline groups */
export class ScUndoMakeOutline extends ScSimpleUndo {
  private aBlockStart: ScAddress;
  private aBlockEnd: ScAddress;
  private pUndoTable: ScOutlineTable;
  private bColumns: boolean;
  private bMake: boolean;

  constructor(rNewDocShell: ScDocShell, nStartX: SCCOL, nStartY: SCROW, nStartZ: SCTAB, nEndX: SCCOL, nEndY: SCROW, nEndZ: SCTAB, pNewUndoTab: ScOutlineTable, bNewColumns: boolean, bNewMake: boolean) {
    super(rNewDocShell);
    this.aBlockStart = new ScAddress(nStartX, nStartY, nStartZ);
    this.aBlockEnd = new ScAddress(nEndX, nEndY, nEndZ);
    this.pUndoTable = pNewUndoTab;
    this.bColumns = bNewColumns;
    this.bMake = bNewMake;
  }

  // "Grouping" "Undo grouping"
  override GetComment(): string { return this.bMake ? STR_UNDO_MAKEOUTLINE : STR_UNDO_REMAKEOUTLINE; }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    const nTab = this.aBlockStart.Tab();

    rDoc.SetOutlineTable(nTab, this.pUndoTable);

    this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top | PaintPartFlags.Size);

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    const rDoc = this.rDocShell.GetDocument();
    const aRange = new ScRange(this.aBlockStart, this.aBlockEnd);
    const aFunc = new ScOutlineDocFunc(this.rDocShell);

    if (this.bMake) aFunc.MakeOutline(aRange, this.bColumns, false, true);
    else aFunc.RemoveOutline(aRange, this.bColumns, false, true);

    this.rDocShell.PostPaint(0, 0, this.aBlockStart.Tab(), rDoc.MaxCol(), rDoc.MaxRow(), this.aBlockEnd.Tab(), PaintPartFlags.Grid);

    this.EndRedo();
  }
}

export class ScUndoOutlineLevel extends ScSimpleUndo {
  private nStart: SCCOLROW;
  private nEnd: SCCOLROW;
  private nTab: SCTAB;
  private xUndoDoc: ScDocument;
  private xUndoTable: ScOutlineTable;
  private bColumns: boolean;
  private nLevel: number;

  constructor(rNewDocShell: ScDocShell, nNewStart: SCCOLROW, nNewEnd: SCCOLROW, nNewTab: SCTAB, pNewUndoDoc: ScDocument, pNewUndoTab: ScOutlineTable, bNewColumns: boolean, nNewLevel: number) {
    super(rNewDocShell);
    this.nStart = nNewStart;
    this.nEnd = nNewEnd;
    this.nTab = nNewTab;
    this.xUndoDoc = pNewUndoDoc;
    this.xUndoTable = pNewUndoTab;
    this.bColumns = bNewColumns;
    this.nLevel = nNewLevel;
  }

  // "Select outline level"
  override GetComment(): string { return STR_UNDO_OUTLINELEVEL; }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();

    //  Original Outline table

    rDoc.SetOutlineTable(this.nTab, this.xUndoTable);

    //  Original column/row status

    if (this.bColumns) CopyColRowState(this.xUndoDoc, rDoc, this.nTab, this.nStart, this.nEnd, null, 0);
    else CopyColRowState(this.xUndoDoc, rDoc, this.nTab, null, 0, this.nStart, this.nEnd);

    rDoc.UpdatePageBreaks(this.nTab);

    this.rDocShell.PostPaint(0, 0, this.nTab, rDoc.MaxCol(), rDoc.MaxRow(), this.nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top);

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    new ScOutlineDocFunc(this.rDocShell).SelectLevel(this.nTab, this.bColumns, this.nLevel, false, true);

    this.EndRedo();
  }
}

/** show/hide outline over block marks */
export class ScUndoOutlineBlock extends ScSimpleUndo {
  private aBlockStart: ScAddress;
  private aBlockEnd: ScAddress;
  private xUndoDoc: ScDocument;
  private xUndoTable: ScOutlineTable;
  private bShow: boolean;

  constructor(rNewDocShell: ScDocShell, nStartX: SCCOL, nStartY: SCROW, nStartZ: SCTAB, nEndX: SCCOL, nEndY: SCROW, nEndZ: SCTAB, pNewUndoDoc: ScDocument, pNewUndoTab: ScOutlineTable, bNewShow: boolean) {
    super(rNewDocShell);
    this.aBlockStart = new ScAddress(nStartX, nStartY, nStartZ);
    this.aBlockEnd = new ScAddress(nEndX, nEndY, nEndZ);
    this.xUndoDoc = pNewUndoDoc;
    this.xUndoTable = pNewUndoTab;
    this.bShow = bNewShow;
  }

  // "Show outline" "Hide outline"
  override GetComment(): string { return this.bShow ? STR_UNDO_DOOUTLINEBLK : STR_UNDO_REDOOUTLINEBLK; }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    const nTab = this.aBlockStart.Tab();

    //  Original Outline table
    rDoc.SetOutlineTable(nTab, this.xUndoTable);

    //  Original column/row status
    let nStartCol: SCCOLROW = this.aBlockStart.Col();
    let nEndCol: SCCOLROW = this.aBlockEnd.Col();
    let nStartRow: SCCOLROW = this.aBlockStart.Row();
    let nEndRow: SCCOLROW = this.aBlockEnd.Row();

    if (!this.bShow) {
      // Size of the hidden blocks
      let nLevel = this.xUndoTable.GetColArray().FindTouchedLevel(nStartCol, nEndCol).rFindLevel;
      ({ rBlkStart: nStartCol, rBlkEnd: nEndCol } = this.xUndoTable.GetColArray().ExtendBlock(nLevel, nStartCol, nEndCol));
      nLevel = this.xUndoTable.GetRowArray().FindTouchedLevel(nStartRow, nEndRow).rFindLevel;
      ({ rBlkStart: nStartRow, rBlkEnd: nEndRow } = this.xUndoTable.GetRowArray().ExtendBlock(nLevel, nStartRow, nEndRow));
    }

    CopyColRowState(this.xUndoDoc, rDoc, nTab, nStartCol, nEndCol, nStartRow, nEndRow);

    rDoc.UpdatePageBreaks(nTab);

    this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top);

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    const aRange = new ScRange(this.aBlockStart, this.aBlockEnd);
    const aFunc = new ScOutlineDocFunc(this.rDocShell);
    if (this.bShow) aFunc.ShowMarkedOutlines(aRange, false);
    else aFunc.HideMarkedOutlines(aRange, false);

    this.EndRedo();
  }
}

export class ScUndoRemoveAllOutlines extends ScSimpleUndo {
  private aBlockStart: ScAddress;
  private aBlockEnd: ScAddress;
  private xUndoDoc: ScDocument;
  private xUndoTable: ScOutlineTable;

  constructor(rNewDocShell: ScDocShell, nStartX: SCCOL, nStartY: SCROW, nStartZ: SCTAB, nEndX: SCCOL, nEndY: SCROW, nEndZ: SCTAB, pNewUndoDoc: ScDocument, pNewUndoTab: ScOutlineTable) {
    super(rNewDocShell);
    this.aBlockStart = new ScAddress(nStartX, nStartY, nStartZ);
    this.aBlockEnd = new ScAddress(nEndX, nEndY, nEndZ);
    this.xUndoDoc = pNewUndoDoc;
    this.xUndoTable = pNewUndoTab;
  }

  // "Remove outlines"
  override GetComment(): string { return STR_UNDO_REMOVEALLOTLNS; }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    const nTab = this.aBlockStart.Tab();

    //  Original Outline table
    rDoc.SetOutlineTable(nTab, this.xUndoTable);

    //  Original column/row status
    CopyColRowState(this.xUndoDoc, rDoc, nTab, this.aBlockStart.Col(), this.aBlockEnd.Col(), this.aBlockStart.Row(), this.aBlockEnd.Row());

    rDoc.UpdatePageBreaks(nTab);

    this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top | PaintPartFlags.Size);

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    new ScOutlineDocFunc(this.rDocShell).RemoveAllOutlines(this.aBlockStart.Tab(), false);

    this.EndRedo();
  }
}

export class ScUndoAutoOutline extends ScSimpleUndo {
  private aBlockStart: ScAddress;
  private aBlockEnd: ScAddress;
  private xUndoDoc: ScDocument | null;
  private xUndoTable: ScOutlineTable | null;

  constructor(rNewDocShell: ScDocShell, nStartX: SCCOL, nStartY: SCROW, nStartZ: SCTAB, nEndX: SCCOL, nEndY: SCROW, nEndZ: SCTAB, pNewUndoDoc: ScDocument | null, pNewUndoTab: ScOutlineTable | null) {
    super(rNewDocShell);
    this.aBlockStart = new ScAddress(nStartX, nStartY, nStartZ);
    this.aBlockEnd = new ScAddress(nEndX, nEndY, nEndZ);
    this.xUndoDoc = pNewUndoDoc;
    this.xUndoTable = pNewUndoTab;
  }

  override GetComment(): string { return STR_UNDO_AUTOOUTLINE; }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    const nTab = this.aBlockStart.Tab();

    // Original outline table
    rDoc.SetOutlineTable(nTab, this.xUndoTable);

    // Original column/row status
    if (this.xUndoDoc && this.xUndoTable) {
      const { rStart: nStartCol, rEnd: nEndCol } = this.xUndoTable.GetColArray().GetRange();
      const { rStart: nStartRow, rEnd: nEndRow } = this.xUndoTable.GetRowArray().GetRange();

      CopyColRowState(this.xUndoDoc, rDoc, nTab, nStartCol, nEndCol, nStartRow, nEndRow);
    }

    this.rDocShell.PostPaint(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top | PaintPartFlags.Size);

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    const nTab = this.aBlockStart.Tab();
    const aRange = new ScRange(this.aBlockStart.Col(), this.aBlockStart.Row(), nTab, this.aBlockEnd.Col(), this.aBlockEnd.Row(), nTab);
    const aFunc = new ScOutlineDocFunc(this.rDocShell);
    aFunc.AutoOutline(aRange, false);

    this.EndRedo();
  }
}

/** The hidden and filtered rows of a sheet. */
export interface ScRowFilterState { hidden: unknown; filtered: unknown }

export class ScUndoQuery extends ScDBFuncUndo {
  private nTab: SCTAB;
  private aQueryParam: ScQueryParam;
  private xUndoDoc: ScDocument | null;
  private aRowState: ScRowFilterState | null;
  private xUndoDB: ScDBCollection | null;
  private aOldDest = new ScRange();
  private aAdvSource = new ScRange();
  private bIsAdvanced = false;
  private bDestArea = false;

  constructor(rNewDocShell: ScDocShell, nNewTab: SCTAB, rParam: ScQueryParam, pNewUndoDoc: ScDocument | null, aRowState: ScRowFilterState | null, pNewUndoDB: ScDBCollection | null, pOld: ScRange | null, pAdvSrc: ScRange | null) {
    super(rNewDocShell, new ScRange(rParam.nCol1, rParam.nRow1, nNewTab, rParam.nCol2, rParam.nRow2, nNewTab));
    this.nTab = nNewTab;
    this.aQueryParam = new ScQueryParam(rParam);
    this.xUndoDoc = pNewUndoDoc;
    this.aRowState = aRowState;
    this.xUndoDB = pNewUndoDB;
    if (pOld) {
      this.bDestArea = true;
      this.aOldDest = pOld.clone();
    }
    if (pAdvSrc) {
      this.bIsAdvanced = true;
      this.aAdvSource = pAdvSrc.clone();
    }
  }

  // "Filter";
  override GetComment(): string { return STR_UNDO_QUERY; }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    const aQueryParam = this.aQueryParam;
    const nTab = this.nTab;

    const bCopy = !aQueryParam.bInplace;
    let nDestEndCol = 0;
    let nDestEndRow = 0;
    if (bCopy) {
      nDestEndCol = aQueryParam.nDestCol + (aQueryParam.nCol2 - aQueryParam.nCol1);
      nDestEndRow = aQueryParam.nDestRow + (aQueryParam.nRow2 - aQueryParam.nRow1);

      const pData = rDoc.GetDBAtCursor(aQueryParam.nDestCol, aQueryParam.nDestRow, aQueryParam.nDestTab, ScDBDataPortion.TOP_LEFT);
      if (pData) {
        const aNewDest = pData.GetArea();
        nDestEndCol = aNewDest.aEnd.Col();
        nDestEndRow = aNewDest.aEnd.Row();
      }

      rDoc.DeleteAreaTab(aQueryParam.nDestCol, aQueryParam.nDestRow, nDestEndCol, nDestEndRow, aQueryParam.nDestTab, InsertDeleteFlags.ALL);

      this.xUndoDoc?.CopyToDocument(new ScRange(aQueryParam.nDestCol, aQueryParam.nDestRow, aQueryParam.nDestTab, nDestEndCol, nDestEndRow, aQueryParam.nDestTab), InsertDeleteFlags.ALL, false, rDoc);
      //  Attributes are always copied (#49287#)

      // rest of the old range
      if (this.bDestArea) {
        rDoc.DeleteAreaTab(this.aOldDest.aStart.Col(), this.aOldDest.aStart.Row(), this.aOldDest.aEnd.Col(), this.aOldDest.aEnd.Row(), this.aOldDest.aStart.Tab(), InsertDeleteFlags.ALL);
        this.xUndoDoc?.CopyToDocument(this.aOldDest, InsertDeleteFlags.ALL, false, rDoc);
      }
    } else if (this.aRowState) rDoc.SetRowFilterState(nTab, this.aRowState);

    if (this.xUndoDB) rDoc.SetDBCollection(this.xUndoDB.clone(), true);

    const aDirtyRange = new ScRange(0, aQueryParam.nRow1, nTab, rDoc.MaxCol(), aQueryParam.nRow2, nTab);
    rDoc.SetDirty(aDirtyRange, true);
    rDoc.SetSubTotalCellsDirty(aDirtyRange);

    //  Paint

    if (bCopy) {
      let nEndX = nDestEndCol;
      let nEndY = nDestEndRow;
      if (this.bDestArea) {
        if (this.aOldDest.aEnd.Col() > nEndX) nEndX = this.aOldDest.aEnd.Col();
        if (this.aOldDest.aEnd.Row() > nEndY) nEndY = this.aOldDest.aEnd.Row();
      }
      this.rDocShell.PostPaint(aQueryParam.nDestCol, aQueryParam.nDestRow, aQueryParam.nDestTab, nEndX, nEndY, aQueryParam.nDestTab, PaintPartFlags.Grid);
    } else this.rDocShell.PostPaint(0, aQueryParam.nRow1, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab, PaintPartFlags.Grid | PaintPartFlags.Left);
    this.rDocShell.PostDataChanged();

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    new ScDBDocFunc(this.rDocShell).Query(this.nTab, this.aQueryParam, this.bIsAdvanced ? this.aAdvSource : null, false, true);

    this.EndRedo();
  }
}

export class ScUndoAutoFilter extends ScDBFuncUndo {
  private aDBName: string;
  private bFilterSet: boolean;

  constructor(rNewDocShell: ScDocShell, rRange: ScRange, aName: string, bSet: boolean) {
    super(rNewDocShell, rRange);
    this.aDBName = aName;
    this.bFilterSet = bSet;
  }

  override GetComment(): string { return STR_UNDO_QUERY; } // same as ScUndoQuery

  private DoChange(bUndo: boolean): void {
    const bNewFilter = bUndo ? !this.bFilterSet : this.bFilterSet;

    const rDoc = this.rDocShell.GetDocument();
    let pDBData: ScDBData | null = null;
    if (this.aDBName === STR_DB_LOCAL_NONAME) {
      const nTab = this.aOriginalRange.aStart.Tab();
      pDBData = rDoc.GetAnonymousDBData(nTab);
    } else {
      const pColl = rDoc.GetDBCollection();
      pDBData = pColl.getNamedDBs().findByUpperName(this.aDBName.toUpperCase());
    }

    if (!pDBData) return;

    pDBData.SetAutoFilter(bNewFilter);

    const r = pDBData.GetAreaVars();

    if (bNewFilter) rDoc.ApplyFlagsTab(r.nCol1, r.nRow1, r.nCol2, r.nRow1, r.nTab, ScMF.Auto);
    else rDoc.RemoveFlagsTab(r.nCol1, r.nRow1, r.nCol2, r.nRow1, r.nTab, ScMF.Auto);

    this.rDocShell.PostPaint(r.nCol1, r.nRow1, r.nTab, r.nCol2, r.nRow1, r.nTab, PaintPartFlags.Grid);
  }

  override Undo(): void {
    this.BeginUndo();
    this.DoChange(true);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    this.DoChange(false);
    this.EndRedo();
  }
}

export class ScUndoDBData extends ScSimpleUndo {
  private pUndoColl: ScDBCollection;
  private pRedoColl: ScDBCollection;

  constructor(rNewDocShell: ScDocShell, pNewUndoColl: ScDBCollection, pNewRedoColl: ScDBCollection) {
    super(rNewDocShell);
    this.pUndoColl = pNewUndoColl;
    this.pRedoColl = pNewRedoColl;
  }

  // "Change database range";
  override GetComment(): string { return STR_UNDO_DBDATA; }

  override Undo(): void {
    this.BeginUndo();
    const rDoc = this.rDocShell.GetDocument();
    rDoc.SetDBCollection(this.pUndoColl.clone(), true);
    this.rDocShell.PostPaintGridAll();
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    const rDoc = this.rDocShell.GetDocument();
    rDoc.SetDBCollection(this.pRedoColl.clone(), true);
    this.rDocShell.PostPaintGridAll();
    this.EndRedo();
  }
}

/** Undo of Data - Subtotals (ScUndoSubTotals, reduced: the whole sheet, with its outline
    table and column and row states, and the database ranges are kept). */
/** The rows that subtotals inserted below a range or removed from it taken back, with the references to what follows. */
function UndoResultRows(rDoc: ScDocument, nTab: SCTAB, nEndRow: SCROW, nNewEndRow: SCROW): void {
  if (nNewEndRow > nEndRow) rDoc.DeleteRow(0, nTab, rDoc.MaxCol(), nTab, nEndRow + 1, nNewEndRow - nEndRow);
  else if (nNewEndRow < nEndRow) rDoc.InsertRow(0, nTab, rDoc.MaxCol(), nTab, nNewEndRow + 1, nEndRow - nNewEndRow);
}

export class ScUndoSubTotals extends ScDBFuncUndo {
  private nTab: SCTAB;
  private nNewEndRow: SCROW;
  private aParam: ScSubTotalParam;
  private xUndoDoc: ScDocument;
  private aRowState: ScRowFilterState | null;
  private xUndoDB: ScDBCollection | null;

  constructor(rNewDocShell: ScDocShell, nNewTab: SCTAB, rNewParam: ScSubTotalParam, nNewEndY: SCROW, pNewUndoDoc: ScDocument, aRowState: ScRowFilterState | null, pNewUndoDB: ScDBCollection | null) {
    super(rNewDocShell, new ScRange(rNewParam.nCol1, rNewParam.nRow1, nNewTab, rNewParam.nCol2, rNewParam.nRow2, nNewTab));
    this.nTab = nNewTab;
    this.nNewEndRow = nNewEndY;
    this.aParam = new ScSubTotalParam(rNewParam);
    this.xUndoDoc = pNewUndoDoc;
    this.aRowState = aRowState;
    this.xUndoDB = pNewUndoDB;
  }

  override GetComment(): string { return 'Subtotals'; }

  override Undo(): void {
    this.BeginUndo();
    const rDoc = this.rDocShell.GetDocument();
    UndoResultRows(rDoc, this.nTab, this.aParam.nRow2, this.nNewEndRow);
    const aAll = new ScRange(0, 0, this.nTab, rDoc.MaxCol(), rDoc.MaxRow(), this.nTab);
    this.xUndoDoc.UndoToDocument(aAll, InsertDeleteFlags.ALL, false, rDoc);
    if (this.aRowState) rDoc.SetRowFilterState(this.nTab, this.aRowState);
    if (this.xUndoDB) rDoc.SetDBCollection(this.xUndoDB.clone(), true);
    rDoc.SetDirty(aAll, true);
    this.rDocShell.PostPaint(aAll, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top | PaintPartFlags.Size);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    new ScDBDocFunc(this.rDocShell).DoSubTotals(this.nTab, this.aParam, false, true);
    this.EndRedo();
  }
}

// Refresh a database range

/** A sheet as it was before the refresh. */
export interface ScRepeatDBUndoTab { nTab: SCTAB; pUndoDoc: ScDocument; aRowState: ScRowFilterState | null }

export class ScUndoRepeatDB extends ScSimpleUndo {
  private aBlock: ScRange;
  private nNewEndRow: SCROW;
  private aUndoTabs: ScRepeatDBUndoTab[];
  private xUndoRange: ScRangeName | null;
  private xUndoDB: ScDBCollection | null;

  constructor(rNewDocShell: ScDocShell, rBlock: ScRange, nResultEndRow: SCROW, aUndoTabs: ScRepeatDBUndoTab[], pNewUndoRange: ScRangeName | null, pNewUndoDB: ScDBCollection | null) {
    super(rNewDocShell);
    this.aBlock = rBlock.clone();
    this.nNewEndRow = nResultEndRow;
    this.aUndoTabs = aUndoTabs;
    this.xUndoRange = pNewUndoRange;
    this.xUndoDB = pNewUndoDB;
  }

  override GetComment(): string { return STR_UNDO_REPEATDB; }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();
    UndoResultRows(rDoc, this.aBlock.aStart.Tab(), this.aBlock.aEnd.Row(), this.nNewEndRow);

    //  Original data, column/row status and references
    for (const { nTab, pUndoDoc, aRowState } of this.aUndoTabs) {
      const aAll = new ScRange(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab);
      pUndoDoc.UndoToDocument(aAll, InsertDeleteFlags.ALL, false, rDoc);
      if (aRowState) rDoc.SetRowFilterState(nTab, aRowState);
    }

    if (this.xUndoRange) rDoc.SetRangeName(this.xUndoRange.clone(rDoc));
    if (this.xUndoDB) rDoc.SetDBCollection(this.xUndoDB.clone(), true);

    for (const { nTab } of this.aUndoTabs) {
      const aAll = new ScRange(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab);
      rDoc.SetDirty(aAll, true);
      this.rDocShell.PostPaint(aAll, PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Top | PaintPartFlags.Size);
    }
    this.rDocShell.PostDataChanged();

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    const r = this.aBlock;
    const pDBData = this.rDocShell.GetDocument().GetDBAtArea(r.aStart.Tab(), r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row());
    if (pDBData) new ScDBDocFunc(this.rDocShell).RepeatDB(pDBData, false, true);

    this.EndRedo();
  }
}

/** What ScUndoConsolidate restores. */
export interface ScConsolidateUndoData {
  /** The output area, and with references the whole rows of it. */
  aDestArea: ScRange;
  xUndoDoc: ScDocument;
  /** With references: the rows inserted for them, the outlines and the rows' state. */
  xRefs: { nInsertCount: SCROW; xUndoTab: ScOutlineTable | null; aRowState: ScRowFilterState | null } | null;
  /** The database range at the destination, and the collection as it was. */
  xOldRange: ScRange | null;
  xUndoDB: ScDBCollection | null;
}

export class ScUndoConsolidate extends ScSimpleUndo {
  private readonly aParam: ScConsolidateParam;
  private readonly d: ScConsolidateUndoData;

  constructor(rNewDocShell: ScDocShell, rPar: ScConsolidateParam, d: ScConsolidateUndoData) {
    super(rNewDocShell);
    this.aParam = { ...rPar, pDataAreas: [...rPar.pDataAreas] };
    this.d = d;
  }

  override GetComment(): string { return 'Consolidate'; } // STR_UNDO_CONSOLIDATE

  override Undo(): void {
    this.BeginUndo();
    const rDoc = this.rDocShell.GetDocument();
    const { aDestArea, xUndoDoc, xRefs, xOldRange, xUndoDB } = this.d;
    const nTab = aDestArea.aStart.Tab();
    if (xRefs) {
      rDoc.DeleteRow(0, nTab, rDoc.MaxCol(), nTab, aDestArea.aStart.Row(), xRefs.nInsertCount);
      rDoc.SetOutlineTable(nTab, xRefs.xUndoTab);
      // Row status
      if (xRefs.aRowState) rDoc.SetRowFilterState(nTab, xRefs.aRowState);
    }
    // Data and references
    xUndoDoc.UndoToDocument(aDestArea, InsertDeleteFlags.ALL, false, rDoc);
    // Original range
    if (xOldRange) xUndoDoc.UndoToDocument(xOldRange, InsertDeleteFlags.ALL, false, rDoc);
    // Adjust Database range again
    if (xUndoDB) rDoc.SetDBCollection(xUndoDB.clone(), true);

    this.rDocShell.PostPaint(new ScRange(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab), PaintPartFlags.Grid | PaintPartFlags.Left | PaintPartFlags.Size);
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    this.rDocShell.DoConsolidate(this.aParam, false);
    this.EndRedo();
  }
}

/** Data > Multiple Operations. */
export class ScUndoTabOp extends ScSimpleUndo {
  private readonly aRange: ScRange;
  private readonly pUndoDoc: ScDocument;
  private readonly aParam: ScTabOpParam;

  constructor(rNewDocShell: ScDocShell, rRange: ScRange, pNewUndoDoc: ScDocument, rParam: ScTabOpParam) {
    super(rNewDocShell);
    this.aRange = rRange.clone();
    this.pUndoDoc = pNewUndoDoc;
    this.aParam = rParam;
  }

  override GetComment(): string { return 'Multiple operations'; } // STR_UNDO_TABOP

  override Undo(): void {
    this.BeginUndo();
    const rDoc = this.rDocShell.GetDocument();
    rDoc.DeleteAreaTab(this.aRange, InsertDeleteFlags.ALL & ~InsertDeleteFlags.NOTE);
    this.pUndoDoc.CopyToDocument(this.aRange, InsertDeleteFlags.ALL & ~InsertDeleteFlags.NOTE, false, rDoc);
    this.BroadcastChanges(this.aRange);
    this.rDocShell.PostPaint(this.aRange, PaintPartFlags.Grid);
    this.rDocShell.PostDataChanged();
    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();
    this.rDocShell.GetDocFunc().TabOp(this.aRange, null, this.aParam, false, false);
    this.EndRedo();
  }
}

/** Creating, changing or deleting a pivot table: the output areas before and after, the old and new
    settings (ScUndoDataPilot). */
export class ScUndoDataPilot extends ScSimpleUndo {
  private readonly xOldUndoDoc: ScDocument | null;
  private readonly xNewUndoDoc: ScDocument | null;
  private readonly xOldDPObject: ScDPObject | null = null;
  private readonly xNewDPObject: ScDPObject | null = null;
  private readonly bAllowMove: boolean;

  constructor(rNewDocShell: ScDocShell, pOldDoc: ScDocument | null, pNewDoc: ScDocument | null, pOldObj: ScDPObject | null, pNewObj: ScDPObject | null, bMove: boolean) {
    super(rNewDocShell);
    this.xOldUndoDoc = pOldDoc;
    this.xNewUndoDoc = pNewDoc;
    this.bAllowMove = bMove;
    if (pOldObj) this.xOldDPObject = new ScDPObject(pOldObj);
    if (pNewObj) this.xNewDPObject = new ScDPObject(pNewObj);
  }

  override GetComment(): string {
    if (this.xOldUndoDoc && this.xNewUndoDoc) return 'Edit pivot table'; // STR_UNDO_PIVOT_MODIFY
    else if (this.xNewUndoDoc) return 'Create pivot table'; // STR_UNDO_PIVOT_NEW
    else return 'Delete pivot table'; // STR_UNDO_PIVOT_DELETE
  }

  override Undo(): void {
    this.BeginUndo();

    const rDoc = this.rDocShell.GetDocument();

    let aOldRange: ScRange | null = null;
    let aNewRange: ScRange | null = null;

    if (this.xNewDPObject && this.xNewUndoDoc) {
      aNewRange = this.xNewDPObject.GetOutRange();
      rDoc.DeleteAreaTab(aNewRange, InsertDeleteFlags.ALL);
      this.xNewUndoDoc.CopyToDocument(aNewRange, InsertDeleteFlags.ALL, false, rDoc);
    }
    if (this.xOldDPObject && this.xOldUndoDoc) {
      aOldRange = this.xOldDPObject.GetOutRange();
      rDoc.DeleteAreaTab(aOldRange, InsertDeleteFlags.ALL);
      this.xOldUndoDoc.CopyToDocument(aOldRange, InsertDeleteFlags.ALL, false, rDoc);
    }

    //  update objects in collection
    if (this.xNewDPObject) {
      //  find updated object
      //! find by name!

      const r = this.xNewDPObject.GetOutRange();
      const pDocObj = rDoc.GetDPAtCursor(r.aStart.Col(), r.aStart.Row(), r.aStart.Tab());
      if (pDocObj) {
        if (this.xOldDPObject) {
          //  restore old settings
          pDocObj.assign(this.xOldDPObject);
        } else {
          //  delete inserted object
          rDoc.GetDPCollection().FreeTable(pDocObj);
        }
      }
    } else if (this.xOldDPObject) {
      //  re-insert deleted object
      rDoc.GetDPCollection().InsertNewTable(new ScDPObject(this.xOldDPObject));
    }

    if (this.xNewUndoDoc && aNewRange) this.rDocShell.PostPaint(aNewRange, PaintPartFlags.Grid, SC_PF_LINES);
    if (this.xOldUndoDoc && aOldRange) this.rDocShell.PostPaint(aOldRange, PaintPartFlags.Grid, SC_PF_LINES);
    this.rDocShell.PostDataChanged();

    this.EndUndo();
  }

  override Redo(): void {
    this.BeginRedo();

    //! copy output data instead of repeating the change,
    //! in case external data have changed!

    const rDoc = this.rDocShell.GetDocument();

    let pSourceObj: ScDPObject | null = null;
    if (this.xOldDPObject) {
      //  find object to modify
      //! find by name!

      const aOldRange = this.xOldDPObject.GetOutRange();
      pSourceObj = rDoc.GetDPAtCursor(aOldRange.aStart.Col(), aOldRange.aStart.Row(), aOldRange.aStart.Tab());
    }

    // no new undo action; without a query it completes before returning
    void new ScDBDocFunc(this.rDocShell).DataPilotUpdate(pSourceObj, this.xNewDPObject && new ScDPObject(this.xNewDPObject), false, false, this.bAllowMove);

    this.EndRedo();
  }
}
