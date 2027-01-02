// The Data menu's commands (ScCellShell::ExecuteDB and GetDBState, cellsh2.cxx): AutoFilter,
// the standard filter, removing and hiding filters, defining and selecting database ranges,
// subtotals, validity and Group and Outline (ScCellShell::ExecuteEdit's SID_OUTLINE_*, cellsh1.cxx,
// and ScTabViewShell::Execute's SID_AUTO_OUTLINE and SID_OUTLINE_DELETEALL), and the pivot tables
// (ScCellShell::ExecuteDataPilotDialog, cellsh1.cxx, and ScPivotShell, pivotsh.cxx), and Text to
// Columns (SID_TEXT_TO_COLUMNS with the Text Import dialog). Kept apart from
// commands.ts so the Data features stay together.
import type { CommandTable } from '@shell/commands.ts';
import { t } from '@shell/i18n.ts';
import { ScTableProtectionOption } from '@lo/sc/inc/tabprotection.ts';
import { errorText, type Controller } from './controller.ts';
import { fillSeriesEnabled } from './sheetcommands.ts';
import type { CondFormatDialogType } from './ui/DataDialogs.tsx';
import { ScGetDBMode, ScGetDBSelection } from '@lo/sc/inc/global.ts';
import { ScDBDataPortion } from '@lo/sc/source/core/tool/dbdata.ts';
import { SCSIZE_MAX, ScAddress } from '@lo/sc/inc/address.ts';
import type { ScDocument } from '@lo/sc/source/core/data/document.ts';
import type { ScValidationError } from '@lo/sc/source/core/data/validat.ts';
import { ScRange } from '@lo/sc/inc/address.ts';
import { ScDPObject } from '@lo/sc/source/core/data/dpobject.ts';
import type { ScQueryParam } from '@lo/sc/inc/queryparam.ts';
import { ScSheetSourceDesc } from '@lo/sc/source/core/data/dpshttab.ts';
import { ScMarkType } from '@lo/sc/source/ui/view/viewdata.ts';
import { duplicateRecordsRange } from './duplicates.ts';
import { PivotLayout } from './pivotlayout.ts';
import { ScDBDocFunc } from '@lo/sc/source/ui/docshell/dbdocfun.ts';
import { ExecuteTextToColumns, IsTextToColumnsEnabled } from '@lo/sc/source/ui/view/cellsh2.ts';

const notEditing = (c: Controller) => !c.edit;
const cur = (c: Controller) => { const v = c.view.GetViewData(); return { nCol: v.GetCurX(), nRow: v.GetCurY(), nTab: v.GetTabNo() }; };
/** The database range at the cursor (GetDBAtCursor). */
const dbAtCursor = (c: Controller) => { const { nCol, nRow, nTab } = cur(c); return c.sh.GetDocument().GetDBAtCursor(nCol, nRow, nTab, ScDBDataPortion.AREA); };

/** After a database function: the message it left (ErrorMessage), and a repaint. */
function done(c: Controller): void {
  const e = c.sh.GetLastError();
  if (e) { c.setMessage(errorText(e)); c.sh.ClearLastError(); }
  c.notify();
}

/** The key of the first conditional format of the cursor cell, 0 for none. */
/** The Conditional Formatting dialog for a new format starting with an entry of a kind. */
const openCondFormat = (c: Controller, eType: CondFormatDialogType) => { c.condFormatKey = 0; c.condFormatType = eType; c.setDialog('condformat'); };
const condFormatAtCursor = (c: Controller): number => { const { nCol, nRow, nTab } = cur(c); return c.sh.GetDocument().GetAttr(nCol, nRow, nTab, 'ATTR_CONDITIONAL')[0] ?? 0; };

/** A protected sheet without its AutoFilter option disables the filters (cellsh2.cxx's GetDBState). */
const filterAllowed = (c: Controller): boolean => {
  const pTabProt = c.sh.GetDocument().GetTabProtection(c.view.GetViewData().CurrentTabForData());
  return !(pTabProt && pTabProt.isProtected() && !pTabProt.isOptionEnabled(ScTableProtectionOption.AUTOFILTER));
};

/** The pivot table at the cursor (ScPivotShell::GetCurrDPObject). */
export const dpAtCursor = (c: Controller) => { const vd = c.view.GetViewData(); return c.sh.GetDocument().GetDPAtCursor(vd.GetCurX(), vd.GetCurY(), vd.CurrentTabForData()); };

/** The "destination not empty" question of the pivot table functions. */
export const queryPivotNotEmpty = (c: Controller) => (aMessage: string) => c.queryYesNo(t('calc.pivotTable'), errorText(aMessage));

/** RunPivotLayoutDialog: the layout dialog for a copy of the table (SetDialogDPObject). */
export function runPivotLayoutDialog(c: Controller, pNewDPObject: ScDPObject): void {
  const vd = c.view.GetViewData();
  const pObj = c.sh.GetDocument().GetDPAtCursor(vd.GetCurX(), vd.GetCurY(), vd.CurrentTabForData());
  c.pivotLayout = new PivotLayout(c.sh.GetDocument(), pNewDPObject, pObj === null);
  c.setDialog('pivotlayout');
}

/** SetupRangeForPivotTableDialog and ErrorOrRunPivotLayoutDialog: a new table of the range,
    with its output below it (or at the cursor). */
export function runPivotLayoutForRange(c: Controller, rRange: ScRange | null, aName?: string): void {
  const vd = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  let aDestPos = new ScAddress(vd.GetCurX(), vd.GetCurY(), vd.CurrentTabForData());
  const aShtDesc = new ScSheetSourceDesc(rDoc);
  if (aName !== undefined) aShtDesc.SetRangeName(aName);
  else if (rRange) aShtDesc.SetSourceRange(rRange);
  const pSrcErrorId = aShtDesc.CheckSourceRange();
  //  output below source data
  if (rRange && rRange.aEnd.Row() + 2 <= rDoc.MaxRow() - 4) aDestPos = new ScAddress(rRange.aStart.Col(), rRange.aEnd.Row() + 2, rRange.aStart.Tab());
  if (pSrcErrorId) {
    // Error occurred during data creation.  Launch an error and bail out.
    c.setMessage(errorText(pSrcErrorId));
    return;
  }
  const pNewDPObject = new ScDPObject(rDoc);
  pNewDPObject.SetSheetDesc(aShtDesc);
  pNewDPObject.SetOutRange(new ScRange(aDestPos));
  runPivotLayoutDialog(c, pNewDPObject);
}

/** The Select Source dialog's "Current selection" (ExecuteDataPilotDialog): the selection shrunk to
    its data, confirmed if it contains subtotals. */
export async function runPivotForSelection(c: Controller): Promise<void> {
  const vd = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const { eMarkType, rRange: aRange } = vd.GetSimpleArea();
  if ((eMarkType & ScMarkType.SC_MARK_SIMPLE) !== ScMarkType.SC_MARK_SIMPLE) return;
  // Shrink the range to the data area.
  const r = { rStartCol: aRange.aStart.Col(), rStartRow: aRange.aStart.Row(), rEndCol: aRange.aEnd.Col(), rEndRow: aRange.aEnd.Row() };
  if (rDoc.ShrinkToDataArea(aRange.aStart.Tab(), r)) {
    aRange.aStart.SetCol(r.rStartCol);
    aRange.aStart.SetRow(r.rStartRow);
    aRange.aEnd.SetCol(r.rEndCol);
    aRange.aEnd.SetRow(r.rEndRow);
    vd.GetMarkData().SetMarkArea(aRange);
    c.view.MarkRange(aRange);
  }
  //  confirm selection if it contains SubTotal cells
  if (rDoc.HasSubTotalCells(aRange) && !(await c.queryYesNo(t('calc.pivotTable'), t('calc.pivotSubtotalQuery')))) return;
  runPivotLayoutForRange(c, aRange);
}

/** SID_OPENDLG_PIVOTTABLE (ExecuteDataPilotDialog): the layout of the table at the cursor, or of a
    new one: its source chosen in the Select Source dialog. */
function executeDataPilotDialog(c: Controller): void {
  const pDPObj = dpAtCursor(c);
  if (pDPObj) {
    // on an existing table (database and external sources are not ported: always valid)
    runPivotLayoutDialog(c, new ScDPObject(pDPObj));
    return;
  }
  // create new table
  // tdf#169108 - create anonymous database range or data
  c.view.GetDBData(true, ScGetDBMode.SC_DB_MAKE);
  const rMark = c.view.GetViewData().GetMarkData();
  if (!rMark.IsMarked() && !rMark.IsMultiMarked()) c.view.MarkDataArea(false);
  c.setDialog('pivotsource');
}

/** The layout dialog's OK (ScPivotLayoutDialog::ApplyChanges and the SID_PIVOT_TABLE slot):
    MakePivotTable, then the old table removed when the table moved. False when nothing was made. */
export async function applyPivotLayout(c: Controller, l: PivotLayout): Promise<boolean> {
  const rDoc = c.sh.GetDocument();
  const aSaveData = l.SaveData();
  const p = l.maPivotParameters;
  const pOldDPObj = rDoc.GetDPAtCursor(p.nCol, p.nRow, p.nTab);
  const dest = l.GetDestination();
  if (!dest) return false;
  const { aDestinationRange, bToNewSheet } = dest;

  const bResult = await c.view.MakePivotTable(aSaveData, aDestinationRange, bToNewSheet, l.maPivotTableObject, queryPivotNotEmpty(c));
  done(c);
  if (!bResult) return false;

  // existing pivot table might have moved to a new range or a new sheet
  if (pOldDPObj !== null) {
    const rOldRange = pOldDPObj.GetOutRange();
    let pDPObj = null;
    // FIXME: if the new range overlaps with the old one, the table actually doesn't move
    // and shouldn't therefore be deleted
    if ((!rOldRange.equals(aDestinationRange) && !rOldRange.Contains(aDestinationRange)) || bToNewSheet) pDPObj = rDoc.GetDPAtCursor(p.nCol, p.nRow, p.nTab);
    if (pDPObj) {
      new ScDBDocFunc(c.sh).RemovePivotTable(pDPObj, true, false);
      c.view.CursorPosChanged();
    }
  }
  c.notify();
  return true;
}

/** The Filter dialog's OK (ScPivotShell::Execute's SID_DP_FILTER): the table of the filtered data. */
export function applyPivotFilter(c: Controller, pDPObj: ScDPObject, rParam: ScQueryParam): void {
  const aNewDesc = pDPObj.GetSheetDesc()!.clone();
  aNewDesc.SetQueryParam(rParam);
  const aNewObj = new ScDPObject(pDPObj);
  aNewObj.SetSheetDesc(aNewDesc);
  void new ScDBDocFunc(c.sh).DataPilotUpdate(pDPObj, aNewObj, true, false, false, queryPivotNotEmpty(c)).then(() => {
    c.view.CursorPosChanged(); // shells may be switched
    done(c);
  });
}

/** A protected sheet without its pivot table option disables the dialog (GetDBState). */
const pivotAllowed = (c: Controller): boolean => {
  const vd = c.view.GetViewData();
  if (vd.GetMarkData().IsMultiMarked()) return false;
  const pTabProt = c.sh.GetDocument().GetTabProtection(vd.CurrentTabForData());
  return !(pTabProt && pTabProt.isProtected() && !pTabProt.isOptionEnabled(ScTableProtectionOption.PIVOT_TABLES));
};
/** ScPivotShell::GetState: refreshing and deleting need an unprotected sheet. */
const pivotEditable = (c: Controller): boolean => {
  if (!notEditing(c) || !dpAtCursor(c)) return false;
  const pTabProt = c.sh.GetDocument().GetTabProtection(c.view.GetViewData().CurrentTabForData());
  return !(pTabProt && pTabProt.isProtected());
};

export const DATA_COMMANDS: CommandTable<Controller> = {
  // SID_OPENDLG_CONSOLIDATE, and the duplicate records (tabvwsh3.cxx)
  '.uno:DataConsolidate': { exec: (c) => c.setDialog('consolidate'), enabled: notEditing },
  // SID_OPENDLG_TABOP (enabled as Fill Series, cellsh.cxx)
  '.uno:TableOperationDialog': { exec: (c) => c.setDialog('tableoperation'), enabled: (c) => notEditing(c) && fillSeriesEnabled(c) },
  '.uno:HandleDuplicateRecords': {
    exec: (c) => { if (duplicateRecordsRange(c)) c.setDialog('duplicaterecords'); else c.setMessage(t('calc.duplicates.noData')); },
    enabled: (c) => notEditing(c) && !c.view.GetViewData().GetMarkData().IsMultiMarked(),
  },

  // the Detective (ScCellShell::ExecuteEdit's SID_DETECTIVE_*, cellsh1.cxx)
  '.uno:ShowPrecedents': { exec: (c) => { c.view.DetectiveAddPred(); done(c); }, enabled: notEditing },
  '.uno:ClearArrowPrecedents': { exec: (c) => { c.view.DetectiveDelPred(); done(c); }, enabled: notEditing },
  '.uno:ShowDependents': { exec: (c) => { c.view.DetectiveAddSucc(); done(c); }, enabled: notEditing },
  '.uno:ClearArrowDependents': { exec: (c) => { c.view.DetectiveDelSucc(); done(c); }, enabled: notEditing },
  '.uno:ShowErrors': { exec: (c) => { c.view.DetectiveAddError(); done(c); }, enabled: notEditing },
  '.uno:ShowInvalid': { exec: (c) => { c.view.DetectiveMarkInvalid(); done(c); }, enabled: notEditing },
  '.uno:ClearArrows': { exec: (c) => { c.view.DetectiveDelAll(); done(c); }, enabled: notEditing },

  '.uno:MarkPrecedents': { exec: (c) => { c.view.DetectiveMarkPred(); done(c); }, enabled: notEditing },
  '.uno:MarkDependents': { exec: (c) => { c.view.DetectiveMarkSucc(); done(c); }, enabled: notEditing },

  // SID_REFRESH_DBAREA
  '.uno:DataAreaRefresh': {
    exec: (c) => { c.view.RepeatDB(); done(c); },
    enabled: (c) => {
      const pDBData = notEditing(c) ? c.view.GetDBData(false, ScGetDBMode.SC_DB_OLD) : null;
      return !!pDBData && (pDBData.HasQueryParam() || pDBData.HasSortParam() || pDBData.HasSubTotalParam());
    },
  },

  // SID_AUTO_FILTER
  '.uno:DataFilterAutoFilter': {
    exec: (c) => {
      c.view.ToggleAutoFilter((fnDone) => {
        void c.queryYesNo(t('calc.autoFilter'), t('calc.autoFilterHeaderQuery')).then((b) => { fnDone(b); done(c); });
      });
      done(c);
    },
    checked: (c) => { const { nCol, nRow, nTab } = cur(c); return c.sh.GetDocument().HasAutoFilter(nCol, nRow, nTab); },
    enabled: (c) => notEditing(c) && filterAllowed(c),
  },
  // SID_FILTER: the standard filter on the database range of the selection
  '.uno:DataFilterStandardFilter': {
    exec: (c) => { if (c.view.GetDBData(true, ScGetDBMode.SC_DB_MAKE, ScGetDBSelection.RowDown)) c.setDialog('standardfilter'); },
    enabled: (c) => notEditing(c) && filterAllowed(c),
  },
  // SID_SPECIAL_FILTER: the criteria in a cell range
  '.uno:DataFilterSpecialFilter': {
    exec: (c) => { if (c.view.GetDBData(true, ScGetDBMode.SC_DB_MAKE, ScGetDBSelection.RowDown)) c.setDialog('advancedfilter'); },
    enabled: (c) => notEditing(c) && filterAllowed(c),
  },
  // SID_UNFILTER: all conditions of the database range at the cursor off
  '.uno:DataFilterRemoveFilter': {
    exec: (c) => {
      const pDBData = c.view.GetDBData(false, ScGetDBMode.SC_DB_OLD);
      if (!pDBData) return;
      const aParam = pDBData.GetQueryParam();
      const nEC = aParam.GetEntryCount();
      for (let i = 0; i < nEC; i++) aParam.GetEntry(i).bDoQuery = false;
      aParam.bDuplicate = true;
      c.view.Query(aParam, null, true);
      done(c);
    },
    enabled: (c) => notEditing(c) && !!dbAtCursor(c)?.HasQueryParam(),
  },
  // SID_AUTOFILTER_HIDE: the buttons go, the filter stays
  '.uno:DataFilterHideAutoFilter': {
    exec: (c) => { c.view.HideAutoFilter(); done(c); },
    enabled: (c) => notEditing(c) && filterAllowed(c) && !!dbAtCursor(c)?.HasAutoFilter(),
  },
  // SID_CLEAR_AUTO_FILTER: the filter of the cursor's column
  '.uno:ClearAutoFilter': {
    exec: (c) => { c.view.ClearAutoFilter(); done(c); },
    enabled: (c) => { const p = dbAtCursor(c); return notEditing(c) && !!p && p.GetQueryParam().FindAllEntriesByField(cur(c).nCol).length > 0; },
  },
  // SID_POPUP_EASY_CONDITIONAL_FORMAT / SID_OPENDLG_CONDFRMT: Format > Conditional > Condition (a new format)
  '.uno:ConditionalFormatConditionMenu': { exec: (c) => openCondFormat(c, 'condition'), enabled: notEditing },
  '.uno:ConditionalFormatDialog': { exec: (c) => openCondFormat(c, 'condition'), enabled: notEditing },
  // SID_OPENDLG_COLORSCALE, SID_OPENDLG_DATABAR, SID_OPENDLG_ICONSET, SID_OPENDLG_CONDDATE: a new format of that kind
  '.uno:ColorScaleFormatDialog': { exec: (c) => openCondFormat(c, 'colorscale'), enabled: notEditing },
  '.uno:DataBarFormatDialog': { exec: (c) => openCondFormat(c, 'databar'), enabled: notEditing },
  '.uno:IconSetFormatDialog': { exec: (c) => openCondFormat(c, 'iconset'), enabled: notEditing },
  '.uno:CondDateFormatDialog': { exec: (c) => openCondFormat(c, 'date'), enabled: notEditing },
  // SID_OPENDLG_CURRENTCONDFRMT: the format at the cursor
  '.uno:CurrentConditionalFormatDialog': {
    exec: (c) => { c.condFormatKey = condFormatAtCursor(c); c.condFormatType = 'condition'; c.setDialog('condformat'); },
    enabled: (c) => notEditing(c) && condFormatAtCursor(c) !== 0,
  },
  // SID_OPENDLG_CONDFRMT_MANAGER
  '.uno:ConditionalFormatManagerDialog': { exec: (c) => c.setDialog('condformatmanager'), enabled: notEditing },
  '.uno:CurrentConditionalFormatManagerDialog': { exec: (c) => c.setDialog('condformatmanager'), enabled: notEditing },
  // SID_OPENDLG_PIVOTTABLE: Insert > Pivot Table, Data > Pivot Table > Insert or Edit
  '.uno:DataDataPilotRun': { exec: executeDataPilotDialog, enabled: (c) => notEditing(c) && pivotAllowed(c) },
  '.uno:InsertPivotTable': { exec: executeDataPilotDialog, enabled: (c) => notEditing(c) && pivotAllowed(c) },
  // SID_PIVOT_RECALC, SID_PIVOT_KILL (ScPivotShell)
  '.uno:RecalcPivotTable': {
    exec: (c) => { void c.view.RecalcPivotTable(queryPivotNotEmpty(c)).then(() => done(c)); },
    enabled: pivotEditable,
  },
  // SID_DP_FILTER
  '.uno:DataPilotFilter': { exec: (c) => c.setDialog('pivotfilter'), enabled: (c) => notEditing(c) && !!dpAtCursor(c)?.IsSheetData() && pivotAllowed(c) },
  '.uno:DeletePivotTable': { exec: (c) => { c.view.DeletePivotTable(); done(c); }, enabled: pivotEditable },
  // SID_SUBTOTALS: Data > Subtotals
  '.uno:DataSubTotals': { exec: (c) => c.setDialog('subtotals'), enabled: notEditing },
  // SID_VALIDITY_REFERENCE: Data > Validity
  '.uno:Validation': { exec: (c) => c.setDialog('validation'), enabled: notEditing },
  // SID_TEXT_TO_COLUMNS: Data > Text to Columns
  '.uno:TextToColumns': {
    exec: (c) => { void ExecuteTextToColumns(c.view.GetViewData(), (pDlg) => c.queryTextImport(pDlg), t('calc.ti.textToColumns')).then(() => done(c)); },
    enabled: (c) => notEditing(c) && IsTextToColumnsEnabled(c.view.GetViewData()),
  },
  // SID_DEFINE_DBNAME, SID_SELECT_DB
  '.uno:DefineDBName': { exec: (c) => c.setDialog('definedb'), enabled: notEditing },
  '.uno:SelectDB': { exec: (c) => c.setDialog('selectdb'), enabled: (c) => notEditing(c) && !c.sh.GetDocument().GetDBCollection().getNamedDBs().empty() },

  // --- Data > Group and Outline ---
  // (the change tracking that disables Group and AutoOutline is not ported)
  // SID_OUTLINE_MAKE: rows or columns from the selection, the dialog when not whole rows or columns are marked
  '.uno:Group': {
    exec: (c) => {
      const v = c.view.GetViewData();
      if (v.SimpleColMarked() && !v.SimpleRowMarked()) c.view.MakeOutline(true);
      else if (!v.SimpleColMarked() && v.SimpleRowMarked()) c.view.MakeOutline(false);
      else { c.setDialog('group'); return; }
      done(c);
    },
    enabled: (c) => notEditing(c) && !c.view.GetViewData().IsMultiMarked(),
  },
  // SID_OUTLINE_REMOVE: the dialog only when removal for rows and columns is possible
  '.uno:Ungroup': {
    exec: (c) => {
      const { rCol, rRow } = c.view.TestRemoveOutline();
      if (rCol && rRow) { c.setDialog('ungroup'); return; }
      if (rCol) c.view.RemoveOutline(true);
      else if (rRow) c.view.RemoveOutline(false);
      done(c);
    },
    enabled: (c) => { if (!notEditing(c)) return false; const { rCol, rRow } = c.view.TestRemoveOutline(); return rCol || rRow; },
  },
  // SID_OUTLINE_DELETEALL
  '.uno:ClearOutline': {
    exec: (c) => { c.view.RemoveAllOutlines(); done(c); },
    enabled: (c) => notEditing(c) && !!c.sh.GetDocument().GetOutlineTable(c.view.GetViewData().GetTabNo()),
  },
  // SID_AUTO_OUTLINE
  '.uno:AutoOutline': {
    exec: (c) => { c.view.AutoOutline(); done(c); },
    enabled: (c) => notEditing(c) && !c.view.GetViewData().IsMultiMarked(),
  },
  // SID_OUTLINE_SHOW, SID_OUTLINE_HIDE (the pivot table's details are not ported)
  '.uno:ShowDetail': { exec: (c) => { c.view.ShowMarkedOutlines(); done(c); }, enabled: (c) => notEditing(c) && c.view.OutlinePossible(false) },
  '.uno:HideDetail': { exec: (c) => { c.view.HideMarkedOutlines(); done(c); }, enabled: (c) => notEditing(c) && c.view.OutlinePossible(true) },
};

/** The status bar's "x of y records found" for the AutoFilter range at the cursor, when no range
    is selected (ScCellShell::GetState's SID_ROWCOL_SELCOUNT). */
export function GetFilterStatus(c: Controller): string | null {
  const v = c.view.GetViewData();
  const rMark = v.GetMarkData();
  if (rMark.IsMarked() || rMark.IsMultiMarked()) return null;
  const { nSelected, nTotal } = c.sh.GetDocument().GetFilterSelCount(v.GetCurX(), v.GetCurY(), v.GetTabNo());
  if (nTotal && nSelected !== SCSIZE_MAX) return t('calc.recordsFound', { n: nSelected, total: nTotal });
  return null;
}

/**
 * Whether input text is valid for the cell's validity (ScInputHandler::EnterHandler): true, or
 * the error alert to show, or null when the input is dropped without an alert.
 */
export function CheckValidity(rDoc: ScDocument, aPos: ScAddress, aString: string): true | ScValidationError | null {
  const pPattern = rDoc.GetPattern(aPos.Col(), aPos.Row(), aPos.Tab());
  const nValidation = pPattern.GetItem('ATTR_VALIDDATA');
  if (!nValidation) return true;
  const pData = rDoc.GetValidationEntry(nValidation);
  if (!pData) return true;
  if (pData.IsDataValid(aString, pPattern, aPos)) return true;
  return pData.DoError();
}
