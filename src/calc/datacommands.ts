// The Data menu's commands (ScCellShell::ExecuteDB and GetDBState, cellsh2.cxx): AutoFilter,
// the standard filter, removing and hiding filters, defining and selecting database ranges,
// subtotals, validity and Group and Outline (ScCellShell::ExecuteEdit's SID_OUTLINE_*, cellsh1.cxx,
// and ScTabViewShell::Execute's SID_AUTO_OUTLINE and SID_OUTLINE_DELETEALL). Kept apart from commands.ts so the Data features stay together.
import type { CommandTable } from '@shell/commands.ts';
import { t } from '@shell/i18n.ts';
import { ScTableProtectionOption } from '@lo/sc/inc/tabprotection.ts';
import type { Controller } from './controller.ts';
import { ScGetDBMode, ScGetDBSelection } from '@lo/sc/inc/global.ts';
import { ScDBDataPortion } from '@lo/sc/source/core/tool/dbdata.ts';
import { SCSIZE_MAX, type ScAddress } from '@lo/sc/inc/address.ts';
import type { ScDocument } from '@lo/sc/source/core/data/document.ts';
import type { ScValidationError } from '@lo/sc/source/core/data/validat.ts';

const notEditing = (c: Controller) => !c.edit;
const cur = (c: Controller) => { const v = c.view.GetViewData(); return { nCol: v.GetCurX(), nRow: v.GetCurY(), nTab: v.GetTabNo() }; };
/** The database range at the cursor (GetDBAtCursor). */
const dbAtCursor = (c: Controller) => { const { nCol, nRow, nTab } = cur(c); return c.sh.GetDocument().GetDBAtCursor(nCol, nRow, nTab, ScDBDataPortion.AREA); };

/** After a database function: the message it left (ErrorMessage), and a repaint. */
function done(c: Controller): void {
  const e = c.sh.GetLastError();
  if (e) { c.setMessage(e); c.sh.ClearLastError(); }
  c.notify();
}

/** The key of the first conditional format of the cursor cell, 0 for none. */
const condFormatAtCursor = (c: Controller): number => { const { nCol, nRow, nTab } = cur(c); return c.sh.GetDocument().GetAttr(nCol, nRow, nTab, 'ATTR_CONDITIONAL')[0] ?? 0; };

/** A protected sheet without its AutoFilter option disables the filters (cellsh2.cxx's GetDBState). */
const filterAllowed = (c: Controller): boolean => {
  const pTabProt = c.sh.GetDocument().GetTabProtection(c.view.GetViewData().CurrentTabForData());
  return !(pTabProt && pTabProt.isProtected() && !pTabProt.isOptionEnabled(ScTableProtectionOption.AUTOFILTER));
};

export const DATA_COMMANDS: CommandTable<Controller> = {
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
  '.uno:ConditionalFormatConditionMenu': { exec: (c) => { c.condFormatKey = 0; c.setDialog('condformat'); }, enabled: notEditing },
  '.uno:ConditionalFormatDialog': { exec: (c) => { c.condFormatKey = 0; c.setDialog('condformat'); }, enabled: notEditing },
  // SID_OPENDLG_CURRENTCONDFRMT: the format at the cursor
  '.uno:CurrentConditionalFormatDialog': {
    exec: (c) => { c.condFormatKey = condFormatAtCursor(c); c.setDialog('condformat'); },
    enabled: (c) => notEditing(c) && condFormatAtCursor(c) !== 0,
  },
  // SID_OPENDLG_CONDFRMT_MANAGER
  '.uno:ConditionalFormatManagerDialog': { exec: (c) => c.setDialog('condformatmanager'), enabled: notEditing },
  '.uno:CurrentConditionalFormatManagerDialog': { exec: (c) => c.setDialog('condformatmanager'), enabled: notEditing },
  // SID_SUBTOTALS: Data > Subtotals
  '.uno:DataSubTotals': { exec: (c) => c.setDialog('subtotals'), enabled: notEditing },
  // SID_VALIDITY_REFERENCE: Data > Validity
  '.uno:Validation': { exec: (c) => c.setDialog('validation'), enabled: notEditing },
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
