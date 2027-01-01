// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/dbfunc.hxx reduced
// @upstream sc/source/ui/view/dbfunc.cxx partial
// @upstream sc/source/ui/view/dbfunc3.cxx partial
// ScDBFunc: the view's database functions: the database range of the selection (GetDBData),
// sorting (Sort), filtering (Query), the AutoFilter buttons (ToggleAutoFilter, HideAutoFilter,
// ClearAutoFilter), through ScDBDocFunc with undo. The question whether the first row is a header
// and the "no data" message are handed to the caller (fnQueryHeader, ErrorMessage) instead of
// message boxes. From dbfunc3.cxx the outline functions (MakeOutline to HideMarkedOutlines), without
// the LibreOfficeKit notifications. The pivot table functions (MakePivotTable, DeletePivotTable,
// RecalcPivotTable) ask whether to overwrite cells through fnQueryNotEmpty, and DataPilotSort sorts a
// field's members (the field popup's sort entries); a new sheet for a pivot
// table is named with the English STR_PIVOT_TABLE. Database import is left out.
import { ScRange, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { ScGetDBMode, ScGetDBSelection } from '../../../inc/global.ts';
import { ScQueryParam } from '../../../inc/queryparam.ts';
import { ScMF } from '../../../inc/scitems.ts';
import { SearchType } from '../../../../unotools/source/i18n/textsearch.ts';
import { ScDBDataPortion, type ScDBData } from '../../core/tool/dbdata.ts';
import { ScUndoAutoFilter } from '../undo/undodat.ts';
import { PaintPartFlags, ScDocShellModificator } from '../docshell/docsh.ts';
import type { ScInputOptions } from '../../../inc/inputopt.ts';
import { ScSortParam } from '../../../inc/sortparam.ts';
import { ScDBDocFunc, type QueryNotEmpty } from '../docshell/dbdocfun.ts';
import { ScDPObject } from '../../core/data/dpobject.ts';
import type { ScDPSaveData } from '../../core/data/dpsave.ts';
import { ScUndoInsertTab } from '../undo/undotab.ts';
import { STR_PIVOT_NODATA, STR_PIVOT_NOTFOUND, STR_PIVOT_TABLE } from '../../core/data/dpstrings.ts';
import { ScDPSaveData as ScDPSaveDataClass, ScDPSaveMember } from '../../core/data/dpsave.ts';
import { GetUserList } from '../../core/tool/userlist.ts';
import { GetCollator } from '../../core/data/queryevaluator.ts';
import { DataPilotFieldSortMode, type DataPilotFieldSortInfo } from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import { ScOutlineDocFunc } from '../docshell/olinefun.ts';
import { ScSubOutlineIterator, type ScOutlineEntry } from '../../core/data/olinetab.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import { ScViewFunc } from './viewfunc.ts';
import { ScMarkType, type ScViewData } from './viewdata.ts';

const STR_UNDO_QUERY = 'Filter';
const STR_ERR_AUTOFILTER = 'The range does not contain column headers.\nDo you want the first line to be used as column header?';
const STR_NOMULTISELECT = "This function cannot be used with multiple selections.";
const MAXTAB = 9999;

function lcl_MakePivotTabName(rPrefix: string, nNumber: SCTAB): string {
  const aName = rPrefix + String(nNumber);
  return aName;
}
const STR_ERR_AUTOFILTER_NODATA = 'Range does not contain data.';

/** Asks whether the first row of the range is a header (STR_MSSG_MAKEAUTOFILTER_0); calls back with the answer. */
export type ScQueryHeaderFn = (fnDone: (bYes: boolean) => void) => void;
export { STR_ERR_AUTOFILTER };

export class ScDBFunc extends ScViewFunc {
  constructor(rDocSh: ScDocShell, fnInputOptions: () => ScInputOptions) {
    super(rDocSh, fnInputOptions);
  }

  /**
   * GetDBData's area for sorting: the selection, or, with only a cell selected, the contiguous
   * data area around the cursor (ScDocument::GetDataArea).
   */
  GetSortArea(): ScRange {
    const v = this.aViewData;
    const { eMarkType, rRange } = v.GetSimpleArea();
    const bOnlyCursor = eMarkType === ScMarkType.SC_MARK_SIMPLE && !v.GetMarkData().IsMarked();
    if (!bOnlyCursor) return rRange;
    const pDBData = this.GetDBData(false, ScGetDBMode.SC_DB_OLD);
    if (pDBData) return pDBData.GetArea();
    const nTab = v.GetTabNo();
    const r = v.GetDocument().GetDataArea(nTab, v.GetCurX(), v.GetCurY(), v.GetCurX(), v.GetCurY(), false, false);
    return new ScRange(r.nStartCol, r.nStartRow, nTab, r.nEndCol, r.nEndRow, nTab);
  }

  /** Sort the area by the param (with undo). */
  Sort(rSortParam: ScSortParam, bRecord = true): boolean {
    const nTab = this.aViewData.GetTabNo();
    const bSuccess = new ScDBDocFunc(this.aViewData.GetDocShell()).Sort(nTab, rSortParam, bRecord, true, false);
    if (bSuccess) {
      this.MarkRange(new ScRange(rSortParam.nCol1, rSortParam.nRow1, nTab, rSortParam.nCol2, rSortParam.nRow2, nTab), false);
      this.CellContentChanged();
    }
    return bSuccess;
  }

  /** The database range of the selection or the cursor (GetDBData): with bMark the range gets
      selected. */
  GetDBData(bMark = true, eMode: ScGetDBMode = ScGetDBMode.SC_DB_MAKE, eSel: ScGetDBSelection = ScGetDBSelection.Keep): ScDBData | null {
    const pDocSh = this.GetViewData().GetDocShell();
    let pData: ScDBData | null = null;
    const { eMarkType, rRange } = this.GetViewData().GetSimpleArea();
    const aRange = rRange.clone();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE || eMarkType === ScMarkType.SC_MARK_SIMPLE_FILTERED) {
      let bShrinkColumnsOnly = false;
      if (eSel === ScGetDBSelection.RowDown) {
        // Don't alter row range, additional rows may have been selected on
        // purpose to append data, or to have a fake header row.
        bShrinkColumnsOnly = true;
        // Select further rows only if only one row or a portion thereof is
        // selected.
        if (aRange.aStart.Row() !== aRange.aEnd.Row()) {
          // If an area is selected shrink that to the actual used
          // columns, don't draw filter buttons for empty columns.
          eSel = ScGetDBSelection.ShrinkToUsedData;
        } else if (aRange.aStart.Col() === aRange.aEnd.Col()) {
          // One cell only, if it is not marked obtain entire used data
          // area.
          const rMarkData = this.GetViewData().GetMarkData();
          if (!(rMarkData.IsMarked() || rMarkData.IsMultiMarked())) eSel = ScGetDBSelection.Keep;
        }
      }
      switch (eSel) {
        case ScGetDBSelection.ShrinkToUsedData:
        case ScGetDBSelection.RowDown: {
          // Shrink the selection to actual used area.
          const rDoc = pDocSh.GetDocument();
          const r = rDoc.ShrinkToUsedDataArea(aRange.aStart.Tab(), aRange.aStart.Col(), aRange.aStart.Row(), aRange.aEnd.Col(), aRange.aEnd.Row(), bShrinkColumnsOnly);
          if (r.bShrunk) {
            aRange.aStart.SetCol(r.nStartCol);
            aRange.aEnd.SetCol(r.nEndCol);
            aRange.aStart.SetRow(r.nStartRow);
            aRange.aEnd.SetRow(r.nEndRow);
          }
          break;
        }
        default:
        // nothing
      }
      pData = pDocSh.GetDBData(aRange, eMode, eSel);
    } else if (eMode !== ScGetDBMode.SC_DB_OLD) {
      const v = this.GetViewData();
      pData = pDocSh.GetDBData(new ScRange(v.GetCurX(), v.GetCurY(), v.GetTabNo()), eMode, ScGetDBSelection.Keep);
    }

    if (!pData) return null;

    if (bMark) {
      const aFound = pData.GetArea();
      this.MarkRange(aFound, false);
    }
    return pData;
  }

  /** Data - Refresh Range: the operations of the database range at the cursor done again. */
  RepeatDB(bRecord = true): void {
    const pDBData = this.GetDBData(true, ScGetDBMode.SC_DB_OLD);
    if (!pDBData) return;
    if (!new ScDBDocFunc(this.GetViewData().GetDocShell()).RepeatDB(pDBData, bRecord, false)) return;
    this.MarkRange(pDBData.GetArea(), false); // the size may have changed
    this.CellContentChanged();
    this.VisAreaChanged();
  }

  /** The global anonymous database range of the selection (GetAnonymousDBData). */
  GetAnonymousDBData(): ScDBData | null {
    const pDocSh = this.GetViewData().GetDocShell();
    const { eMarkType, rRange } = this.GetViewData().GetSimpleArea();
    const aRange = rRange.clone();
    if (eMarkType !== ScMarkType.SC_MARK_SIMPLE && eMarkType !== ScMarkType.SC_MARK_SIMPLE_FILTERED) return null;

    // Expand to used data area if not explicitly marked.
    const rMarkData = this.GetViewData().GetMarkData();
    if (!rMarkData.IsMarked() && !rMarkData.IsMultiMarked()) {
      const r = pDocSh.GetDocument().GetDataArea(aRange.aStart.Tab(), aRange.aStart.Col(), aRange.aStart.Row(), aRange.aEnd.Col(), aRange.aEnd.Row(), false, false);
      aRange.aStart.SetCol(r.nStartCol);
      aRange.aStart.SetRow(r.nStartRow);
      aRange.aEnd.SetCol(r.nEndCol);
      aRange.aEnd.SetRow(r.nEndRow);
    }

    return pDocSh.GetAnonymousDBData(aRange);
  }

  //  filters

  Query(rQueryParam: ScQueryParam, pAdvSource: ScRange | null = null, bRecord = true): void {
    const pDocSh = this.GetViewData().GetDocShell();
    const nTab = this.GetViewData().GetTabNo();
    const aDBDocFunc = new ScDBDocFunc(pDocSh);
    const bSuccess = aDBDocFunc.Query(nTab, rQueryParam, pAdvSource, bRecord, false);

    if (!bSuccess) return;

    const bCopy = !rQueryParam.bInplace;
    if (bCopy) {
      //  mark target range (data base range has been set up if applicable)
      const rDoc = pDocSh.GetDocument();
      const pDestData = rDoc.GetDBAtCursor(rQueryParam.nDestCol, rQueryParam.nDestRow, rQueryParam.nDestTab, ScDBDataPortion.TOP_LEFT);
      if (pDestData) {
        const aDestRange = pDestData.GetArea();
        this.MarkRange(aDestRange);
      }
    }

    if (!bCopy) {
      this.VisAreaChanged();
      this.SelectionChanged(); // for attribute states (filtered rows are ignored)
    }
  }

  //  autofilter-buttons show / hide

  ToggleAutoFilter(fnQueryHeader?: ScQueryHeaderFn): void {
    const rViewData = this.GetViewData();
    const pDocSh = rViewData.GetDocShell();

    const rDoc = rViewData.GetDocument();
    const pDBData = this.GetDBData(false, ScGetDBMode.SC_DB_AUTOFILTER, ScGetDBSelection.RowDown);

    if (!pDBData) return;

    pDBData.SetByRow(true); //! undo, retrieve beforehand ??
    const aParam = pDBData.GetQueryParam();

    const nRow = aParam.nRow1;
    const nTab = rViewData.GetTabNo();
    let bHasAuto = true;
    const bHeader = pDBData.HasHeader();

    //!     instead retrieve from DB-range?

    for (let nCol = aParam.nCol1; nCol <= aParam.nCol2 && bHasAuto; nCol++) {
      const nFlag = rDoc.GetAttr(nCol, nRow, nTab, 'ATTR_MERGE_FLAG');
      if (!(nFlag & ScMF.Auto)) bHasAuto = false;
    }

    if (bHasAuto) {
      // remove
      //  hide filter buttons

      for (let nCol = aParam.nCol1; nCol <= aParam.nCol2; nCol++) {
        const nFlag = rDoc.GetAttr(nCol, nRow, nTab, 'ATTR_MERGE_FLAG');
        rDoc.ApplyAttr(nCol, nRow, nTab, { ATTR_MERGE_FLAG: nFlag & ~ScMF.Auto });
        aParam.RemoveAllEntriesByField(nCol);
      }

      // use a list action for the AutoFilter buttons (ScUndoAutoFilter) and the filter operation

      const aUndo = STR_UNDO_QUERY;
      pDocSh.GetUndoManager().EnterListAction(aUndo, aUndo, 0);

      const aRange = pDBData.GetArea();
      pDocSh.GetUndoManager().AddUndoAction(new ScUndoAutoFilter(pDocSh, aRange, pDBData.GetName(), false));

      pDBData.SetAutoFilter(false);

      aParam.bDuplicate = true;
      this.Query(aParam, null, true);

      pDocSh.GetUndoManager().LeaveListAction();

      ScDBFunc.ModifiedAutoFilter(pDocSh);
    } else {
      // show filter buttons
      if (!rDoc.IsBlockEmpty(aParam.nCol1, aParam.nRow1, aParam.nCol2, aParam.nRow2, nTab)) {
        if (!bHeader) {
          const fnApply = (nResult: boolean) => {
            if (nResult) pDBData.SetHeader(true); //! Undo ??
            ScDBFunc.ApplyAutoFilter(pDocSh, rViewData, pDBData, nRow, nTab, aParam);
            this.VisAreaChanged();
          };
          // header from first row?
          if (fnQueryHeader) fnQueryHeader(fnApply);
          else fnApply(true);
        } else ScDBFunc.ApplyAutoFilter(pDocSh, rViewData, pDBData, nRow, nTab, aParam);
      } else pDocSh.ErrorMessage(STR_ERR_AUTOFILTER_NODATA);
    }
    this.VisAreaChanged();
  }

  static ApplyAutoFilter(rDocSh: ScDocShell, rViewData: ScViewData, pDBData: ScDBData, nRow: SCROW, nTab: SCTAB, aParam: ScQueryParam): void {
    const rDoc = rViewData.GetDocument();
    const aRange = pDBData.GetArea();
    rDocSh.GetUndoManager().AddUndoAction(new ScUndoAutoFilter(rDocSh, aRange, pDBData.GetName(), true));

    pDBData.SetAutoFilter(true);

    for (let nCol = aParam.nCol1; nCol <= aParam.nCol2; nCol++) {
      const nFlag = rDoc.GetAttr(nCol, nRow, nTab, 'ATTR_MERGE_FLAG');
      rDoc.ApplyAttr(nCol, nRow, nTab, { ATTR_MERGE_FLAG: nFlag | ScMF.Auto });
    }
    rDocSh.PostPaint(new ScRange(aParam.nCol1, nRow, nTab, aParam.nCol2, nRow, nTab), PaintPartFlags.Grid);

    ScDBFunc.ModifiedAutoFilter(rDocSh);
  }

  static ModifiedAutoFilter(rDocSh: ScDocShell): void {
    const aModificator = new ScDocShellModificator(rDocSh);
    aModificator.SetDocumentModified();
  }

  //      just hide, no data change

  HideAutoFilter(): void {
    const pDocSh = this.GetViewData().GetDocShell();
    const aModificator = new ScDocShellModificator(pDocSh);

    const rDoc = pDocSh.GetDocument();

    const pDBData = this.GetDBData(false);
    if (!pDBData) return;

    const { nTab, nCol1, nRow1, nCol2 } = pDBData.GetAreaVars();

    for (let nCol = nCol1; nCol <= nCol2; nCol++) {
      const nFlag = rDoc.GetAttr(nCol, nRow1, nTab, 'ATTR_MERGE_FLAG');
      rDoc.ApplyAttr(nCol, nRow1, nTab, { ATTR_MERGE_FLAG: nFlag & ~ScMF.Auto });
    }

    const aRange = pDBData.GetArea();
    pDocSh.GetUndoManager().AddUndoAction(new ScUndoAutoFilter(pDocSh, aRange, pDBData.GetName(), false));

    pDBData.SetAutoFilter(false);

    pDocSh.PostPaint(new ScRange(nCol1, nRow1, nTab, nCol2, nRow1, nTab), PaintPartFlags.Grid);
    aModificator.SetDocumentModified();
  }

  /** Remove the filter of the cursor's column (ClearAutoFilter). */
  ClearAutoFilter(): void {
    const pDocSh = this.GetViewData().GetDocShell();
    const rDoc = pDocSh.GetDocument();

    const nCol = this.GetViewData().GetCurX();
    const nRow = this.GetViewData().GetCurY();
    const nTab = this.GetViewData().GetTabNo();

    const pDBData = rDoc.GetDBAtCursor(nCol, nRow, nTab, ScDBDataPortion.AREA);
    if (!pDBData) return;

    const aParam = pDBData.GetQueryParam();

    aParam.RemoveAllEntriesByField(nCol);
    aParam.eSearchType = SearchType.Normal;
    aParam.bCaseSens = false;
    aParam.bDuplicate = true;
    aParam.bInplace = true;

    this.Query(aParam, null, true);
  }

  //          outliner

  // create outline grouping

  //  pivot tables (dbfunc3.cxx)

  /** Creates or changes the pivot table of rSource with rData at rDest (or on a new sheet). */
  async MakePivotTable(rData: ScDPSaveData, rDest: ScRange, bNewTable: boolean, rSource: ScDPObject, fnQueryNotEmpty?: QueryNotEmpty): Promise<boolean> {
    //  error message if no fields are set
    //  this must be removed when drag&drop of fields from a toolbox is available

    if (rData.IsEmpty()) {
      this.GetViewData().GetDocShell().ErrorMessage(STR_PIVOT_NODATA);
      return false;
    }

    const pDocSh = this.GetViewData().GetDocShell();
    const rDoc = this.GetViewData().GetDocument();
    const bUndo = rDoc.IsUndoEnabled();

    let aDestRange = rDest.clone();
    if (bNewTable) {
      const nSrcTab = this.GetViewData().CurrentTabForData();

      let aName = STR_PIVOT_TABLE;
      const aStr = rDoc.GetName(nSrcTab) ?? '';
      aName += '_' + aStr + '_';

      const nNewTab = nSrcTab + 1;

      let i = 1;
      while (!rDoc.InsertTab(nNewTab, lcl_MakePivotTabName(aName, i)) && i <= MAXTAB) i++;

      const bAppend = nNewTab + 1 === rDoc.GetTableCount();
      if (bUndo) pDocSh.GetUndoManager().AddUndoAction(new ScUndoInsertTab(pDocSh, nNewTab, bAppend, lcl_MakePivotTabName(aName, i)));

      this.GetViewData().InsertTab(nNewTab);
      this.SetTabNo(nNewTab, true);

      aDestRange = new ScRange(0, 0, nNewTab);
    }

    const pDPObj = rDoc.GetDPAtCursor(aDestRange.aStart.Col(), aDestRange.aStart.Row(), aDestRange.aStart.Tab());

    const aObj = new ScDPObject(rSource);
    aObj.SetOutRange(aDestRange);
    // (the dimension data of the old object, its groups, are not ported)
    aObj.SetSaveData(rData);

    const bAllowMove = pDPObj !== null; // allow re-positioning when editing existing table

    const aFunc = new ScDBDocFunc(pDocSh);
    const bSuccess = await aFunc.DataPilotUpdate(pDPObj, aObj, true, false, bAllowMove, fnQueryNotEmpty);

    this.CursorPosChanged(); // shells may be switched

    if (bNewTable) pDocSh.PostPaintExtras();

    return bSuccess;
  }

  DeletePivotTable(): void {
    const pDocSh = this.GetViewData().GetDocShell();
    const rDoc = pDocSh.GetDocument();
    const pDPObj = rDoc.GetDPAtCursor(this.GetViewData().GetCurX(), this.GetViewData().GetCurY(), this.GetViewData().CurrentTabForData());
    if (pDPObj) {
      const aFunc = new ScDBDocFunc(pDocSh);
      aFunc.RemovePivotTable(pDPObj, true, false);
      this.CursorPosChanged(); // shells may be switched
    } else pDocSh.ErrorMessage(STR_PIVOT_NOTFOUND);
  }

  async RecalcPivotTable(fnQueryNotEmpty?: QueryNotEmpty): Promise<void> {
    const pDocSh = this.GetViewData().GetDocShell();
    const rDoc = this.GetViewData().GetDocument();

    const pDPObj = rDoc.GetDPAtCursor(this.GetViewData().GetCurX(), this.GetViewData().GetCurY(), this.GetViewData().CurrentTabForData());
    if (pDPObj) {
      // Remove existing data cache for the data that this datapilot uses,
      // to force re-build data cache.
      const aFunc = new ScDBDocFunc(pDocSh);
      await aFunc.RefreshPivotTables(pDPObj, false, fnQueryNotEmpty);

      this.CursorPosChanged(); // shells may be switched
    } else pDocSh.ErrorMessage(STR_PIVOT_NOTFOUND);
  }

  /** Sorts the members of a field by name, or in the order of a sort list (pUserListId). */
  DataPilotSort(pDPObj: ScDPObject | null, nDimIndex: number, bAscending: boolean, pUserListId?: number): void {
    if (!pDPObj) return;

    // We need to run this to get all members later.
    if (pUserListId !== undefined) pDPObj.BuildAllDimensionMembers();

    if (nDimIndex < 0)
      // Invalid dimension index.  Bail out.
      return;

    const pSaveData = pDPObj.GetSaveData();
    if (!pSaveData) return;

    const aNewSaveData = new ScDPSaveDataClass(pSaveData);
    const aDimName = pDPObj.GetDimName(nDimIndex).name;
    const pSaveDim = aNewSaveData.GetDimensionByName(aDimName);
    if (!pSaveDim) return;

    // manual evaluation of sort order is only needed if a user list id is given
    if (pUserListId !== undefined) {
      const rDimMembers = pSaveDim.GetMembers();
      const aMembers: string[] = [];
      const aMemberSet = new Set<string>();
      let nMemberCount = 0;
      for (const pMem of rDimMembers) {
        aMembers.push(pMem.GetName());
        aMemberSet.add(pMem.GetName());
        ++nMemberCount;
      }

      // Sort the member list in ascending order.
      const rCollator = GetCollator();
      aMembers.sort((a, b) => rCollator.compareString(a, b)); // stable

      // Collect and rank those custom sort strings that also exist in the member name list.

      const aSubStrs = new Map<string, number>();
      let nSubCount = 0;
      const rUserList = GetUserList();
      const nUserListSize = rUserList.size();
      if (!nUserListSize || pUserListId >= nUserListSize) return;

      const rData = rUserList.at(pUserListId);
      const n = rData.GetSubCount();
      for (let i = 0; i < n; ++i) {
        const aSub = rData.GetSubStr(i);
        if (!aMemberSet.has(aSub))
          // This string doesn't exist in the member name set.  Don't add this.
          continue;

        aSubStrs.set(aSub, nSubCount++);
      }

      // Rank all members.

      const aRankedNames: string[] = new Array<string>(nMemberCount).fill('');
      let nCurStrId = 0;
      for (const aMemberName of aMembers) {
        let nRank = 0;
        const itrSub = aSubStrs.get(aMemberName);
        if (itrSub === undefined) nRank = nSubCount + nCurStrId++;
        else nRank = itrSub;

        if (!bAscending) nRank = nMemberCount - nRank - 1;

        aRankedNames[nRank] = aMemberName;
      }

      // Re-order ScDPSaveMember instances with the new ranks.
      for (const aRankedName of aRankedNames) {
        const pOldMem = pSaveDim.GetExistingMemberByName(aRankedName);
        if (!pOldMem)
          // All members are supposed to be present.
          continue;

        pSaveDim.AddMember(new ScDPSaveMember(pOldMem));
      }

      // Set the sorting mode to manual for now.  We may introduce a new sorting
      // mode later on.

      const aSortInfo: DataPilotFieldSortInfo = { Field: '', IsAscending: false, Mode: DataPilotFieldSortMode.MANUAL };
      pSaveDim.SetSortInfo(aSortInfo);
    } else {
      // without user list id, just apply sorting mode

      const aSortInfo: DataPilotFieldSortInfo = { Field: '', IsAscending: bAscending, Mode: DataPilotFieldSortMode.NAME };
      pSaveDim.SetSortInfo(aSortInfo);
    }

    // Update the datapilot with the newly sorted field members.

    const pNewObj = new ScDPObject(pDPObj);
    pNewObj.SetSaveData(aNewSaveData);
    const aFunc = new ScDBDocFunc(this.GetViewData().GetDocShell());

    void aFunc.DataPilotUpdate(pDPObj, pNewObj, true, false);
  }

  MakeOutline(bColumns: boolean, bRecord = true): void {
    const { eMarkType, rRange: aRange } = this.GetViewData().GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const pDocSh = this.GetViewData().GetDocShell();
      const aFunc = new ScOutlineDocFunc(pDocSh);
      aFunc.MakeOutline(aRange, bColumns, bRecord, false);
    } else this.GetViewData().GetDocShell().ErrorMessage(STR_NOMULTISELECT);
  }

  // delete outline grouping

  RemoveOutline(bColumns: boolean, bRecord = true): void {
    const { eMarkType, rRange: aRange } = this.GetViewData().GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const pDocSh = this.GetViewData().GetDocShell();
      const aFunc = new ScOutlineDocFunc(pDocSh);
      aFunc.RemoveOutline(aRange, bColumns, bRecord, false);
    } else this.GetViewData().GetDocShell().ErrorMessage(STR_NOMULTISELECT);
  }

  //  menu status: delete outlines

  TestRemoveOutline(): { rCol: boolean; rRow: boolean } {
    let bColFound = false;
    let bRowFound = false;

    const { eMarkType, rRange } = this.GetViewData().GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const nStartCol = rRange.aStart.Col(), nStartRow = rRange.aStart.Row(), nStartTab = rRange.aStart.Tab();
      const nEndCol = rRange.aEnd.Col(), nEndRow = rRange.aEnd.Row();
      const nTab = nStartTab;
      const rDoc = this.GetViewData().GetDocument();
      const pTable = rDoc.GetOutlineTable(nTab);
      if (pTable) {
        let pEntry: ScOutlineEntry | null;
        let nStart: number;
        let nEnd: number;
        const bColMarked = nStartRow === 0 && nEndRow === rDoc.MaxRow();
        const bRowMarked = nStartCol === 0 && nEndCol === rDoc.MaxCol();

        // columns

        if (!bRowMarked || bColMarked) { // not when entire rows are marked
          const aColIter = new ScSubOutlineIterator(pTable.GetColArray());
          while (!bColFound) {
            pEntry = aColIter.GetNext();
            if (!pEntry) break;
            nStart = pEntry.GetStart();
            nEnd = pEntry.GetEnd();
            if (nStartCol <= nEnd && nEndCol >= nStart) bColFound = true;
          }
        }

        // rows

        if (!bColMarked || bRowMarked) { // not when entire columns are marked
          const aRowIter = new ScSubOutlineIterator(pTable.GetRowArray());
          while (!bRowFound) {
            pEntry = aRowIter.GetNext();
            if (!pEntry) break;
            nStart = pEntry.GetStart();
            nEnd = pEntry.GetEnd();
            if (nStartRow <= nEnd && nEndRow >= nStart) bRowFound = true;
          }
        }
      }
    }

    return { rCol: bColFound, rRow: bRowFound };
  }

  RemoveAllOutlines(bRecord = true): void {
    const nTab = this.GetViewData().CurrentTabForData();
    const pDocSh = this.GetViewData().GetDocShell();
    const aFunc = new ScOutlineDocFunc(pDocSh);

    aFunc.RemoveAllOutlines(nTab, bRecord);
  }

  // auto outlines

  AutoOutline(): void {
    const rDoc = this.GetViewData().GetDocument();
    const nTab = this.GetViewData().CurrentTabForData();
    let aRange = new ScRange(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab); // the complete sheet, if nothing is marked
    const rMark = this.GetViewData().GetMarkData();
    if (rMark.IsMarked() || rMark.IsMultiMarked()) {
      rMark.MarkToMulti();
      aRange = rMark.GetMultiMarkArea().clone();
    }

    const pDocSh = this.GetViewData().GetDocShell();
    const aFunc = new ScOutlineDocFunc(pDocSh);
    aFunc.AutoOutline(aRange, true);
  }

  // select outline level

  SelectLevel(bColumns: boolean, nLevel: number, bRecord = true): void {
    const nTab = this.GetViewData().CurrentTabForData();
    const pDocSh = this.GetViewData().GetDocShell();
    const aFunc = new ScOutlineDocFunc(pDocSh);

    aFunc.SelectLevel(nTab, bColumns, nLevel, bRecord, true /*bPaint*/);
  }

  // show individual outline groups

  SetOutlineState(bColumns: boolean, nLevel: number, nEntry: number, bHidden: boolean): void {
    const nHeadEntry = -1;
    if (nEntry === nHeadEntry) this.SelectLevel(bColumns, nLevel);
    else {
      if (!bHidden) this.ShowOutline(bColumns, nLevel, nEntry);
      else this.HideOutline(bColumns, nLevel, nEntry);
    }
  }

  ShowOutline(bColumns: boolean, nLevel: number, nEntry: number, bRecord = true, bPaint = true): void {
    const nTab = this.GetViewData().CurrentTabForData();
    const pDocSh = this.GetViewData().GetDocShell();
    const aFunc = new ScOutlineDocFunc(pDocSh);

    aFunc.ShowOutline(nTab, bColumns, nLevel, nEntry, bRecord, bPaint);
  }

  // hide individual outline groups

  HideOutline(bColumns: boolean, nLevel: number, nEntry: number, bRecord = true, bPaint = true): void {
    const nTab = this.GetViewData().CurrentTabForData();
    const pDocSh = this.GetViewData().GetDocShell();
    const aFunc = new ScOutlineDocFunc(pDocSh);

    aFunc.HideOutline(nTab, bColumns, nLevel, nEntry, bRecord, bPaint);
  }

  // menu status: show/hide marked range

  OutlinePossible(bHide: boolean): boolean {
    let bEnable = false;

    const { eMarkType, rRange } = this.GetViewData().GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const nStartCol = rRange.aStart.Col(), nStartRow = rRange.aStart.Row();
      const nEndCol = rRange.aEnd.Col(), nEndRow = rRange.aEnd.Row();
      const rDoc = this.GetViewData().GetDocument();
      const nTab = this.GetViewData().CurrentTabForData();
      const pTable = rDoc.GetOutlineTable(nTab);
      if (pTable) {
        let nStart: number;
        let nEnd: number;

        // columns

        const aColIter = new ScSubOutlineIterator(pTable.GetColArray());
        while (!bEnable) {
          const pEntry = aColIter.GetNext();
          if (!pEntry) break;
          nStart = pEntry.GetStart();
          nEnd = pEntry.GetEnd();
          if (bHide) {
            if (nStartCol <= nEnd && nEndCol >= nStart)
              if (!pEntry.IsHidden()) bEnable = true;
          } else {
            if (nStart >= nStartCol && nEnd <= nEndCol)
              if (pEntry.IsHidden()) bEnable = true;
          }
        }

        // rows

        const aRowIter = new ScSubOutlineIterator(pTable.GetRowArray());
        for (;;) {
          const pEntry = aRowIter.GetNext();
          if (!pEntry) break;
          nStart = pEntry.GetStart();
          nEnd = pEntry.GetEnd();
          if (bHide) {
            if (nStartRow <= nEnd && nEndRow >= nStart)
              if (!pEntry.IsHidden()) bEnable = true;
          } else {
            if (nStart >= nStartRow && nEnd <= nEndRow)
              if (pEntry.IsHidden()) bEnable = true;
          }
        }
      }
    }

    return bEnable;
  }

  // show marked range

  ShowMarkedOutlines(bRecord = true): void {
    const { eMarkType, rRange: aRange } = this.GetViewData().GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const pDocSh = this.GetViewData().GetDocShell();
      const aFunc = new ScOutlineDocFunc(pDocSh);
      aFunc.ShowMarkedOutlines(aRange, bRecord);
    } else this.GetViewData().GetDocShell().ErrorMessage(STR_NOMULTISELECT);
  }

  // hide marked range

  HideMarkedOutlines(bRecord = true): void {
    const { eMarkType, rRange: aRange } = this.GetViewData().GetSimpleArea();
    if (eMarkType === ScMarkType.SC_MARK_SIMPLE) {
      const pDocSh = this.GetViewData().GetDocShell();
      const aFunc = new ScOutlineDocFunc(pDocSh);
      aFunc.HideMarkedOutlines(aRange, bRecord);
    } else this.GetViewData().GetDocShell().ErrorMessage(STR_NOMULTISELECT);
  }
}
