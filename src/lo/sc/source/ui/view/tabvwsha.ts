// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/view/tabvwsha.cxx partial
// @upstream sc/source/core/data/documen4.cxx partial
// ScTabViewShell::GetFunction: the status bar's selection functions (Sum, Average, Count …,
// chosen by ScAppOptions::GetStatusFunc), with ScDocument::GetSelectionFunction's result over
// the selected cells (or the cursor's), skipping hidden and filtered rows. The values are shown
// in the cursor cell's number format, counts as plain numbers. ScTabViewShell::ExecStyle for cell
// styles: creating and editing with the dialog's result (ExecuteStyleEdit, -Dialog and -Post),
// deleting, New Style from Selection and Update Selected Style, each with undo; the dialogs are
// the web shell's; for page styles creating, editing, deleting and applying (ExecutePageStyle-).
// Graphic styles, hiding styles and the fill format mode are left out.
import { ScAddress, type SCTAB } from '../../../inc/address.ts';
import { CELLTYPE_FORMULA, CELLTYPE_NONE, CELLTYPE_VALUE } from '../../../inc/cellvalue.ts';
import { ScSubTotalFunc } from '../../../inc/global.ts';
import { GetOutputString } from '../../../../svl/source/numbers/zforlist.ts';
import { ScGlobal } from '../../../inc/global.ts';
import type { ScItemSet } from '../../../inc/scitems.ts';
import { SfxStyleFamily, type ScStyleSheet } from '../../../inc/stlsheet.ts';
import { STR_STYLENAME_STANDARD } from '../../../inc/stlpool.ts';
import { PaintPartFlags, ScDocShellModificator, type ScDocShell } from '../docshell/docsh.ts';
import { ScStyleSaveData, ScUndoApplyPageStyle, ScUndoModifyStyle, STR_UNDO_EDITCELLSTYLE } from '../undo/undostyl.ts';
import { ScPrintFunc } from './printfun.ts';
import type { ScViewFunc } from './viewfunc.ts';
import type { ScViewData } from './viewdata.ts';
import type { FormulaError } from '../../../../include/formula/errorcodes.ts';

/** The functions of the status bar's menu, in its order (ScSubTotalFunc ids). */
export const STATUS_FUNCS: { id: number; key: string }[] = [
  { id: ScSubTotalFunc.SUBTOTAL_FUNC_AVE, key: 'average' },
  { id: ScSubTotalFunc.SUBTOTAL_FUNC_CNT2, key: 'counta' },
  { id: ScSubTotalFunc.SUBTOTAL_FUNC_CNT, key: 'count' },
  { id: ScSubTotalFunc.SUBTOTAL_FUNC_MAX, key: 'max' },
  { id: ScSubTotalFunc.SUBTOTAL_FUNC_MIN, key: 'min' },
  { id: ScSubTotalFunc.SUBTOTAL_FUNC_SUM, key: 'sum' },
  { id: ScSubTotalFunc.SUBTOTAL_FUNC_SELECTION_COUNT, key: 'selectioncount' },
  { id: ScSubTotalFunc.SUBTOTAL_FUNC_NONE, key: 'none' },
];

/** ScDocument::GetSelectionFunction: the function over the marked cells, or the cursor's cell. */
export function GetSelectionFunction(rViewData: ScViewData, eFunc: number): { nVal: number; nErr: number } | null {
  const rDoc = rViewData.GetDocument();
  const nTab: SCTAB = rViewData.GetTabNo();
  const ranges = rViewData.GetMultiArea();
  let fSum = 0, nCount = 0, nCount2 = 0, fMin = Infinity, fMax = -Infinity, nSel = 0;
  let nErr = 0;
  for (const r of ranges) {
    const pTab = rDoc.FetchTable(nTab);
    if (!pTab) continue;
    if (eFunc === ScSubTotalFunc.SUBTOTAL_FUNC_SELECTION_COUNT) nSel += pTab.CountVisibleRows(r.aStart.Row(), r.aEnd.Row()) * (r.aEnd.Col() - r.aStart.Col() + 1);
    for (let nCol = r.aStart.Col(); nCol <= Math.min(r.aEnd.Col(), pTab.GetAllocatedColumnsCount() - 1); nCol++) {
      if (rDoc.ColHidden(nCol, nTab)) continue;
      pTab.FetchColumn(nCol)?.ForEachCell(r.aStart.Row(), r.aEnd.Row(), (nRow) => {
        if (rDoc.RowHidden(nRow, nTab) || rDoc.RowFiltered(nRow, nTab)) return;
        const aPos = new ScAddress(nCol, nRow, nTab);
        const eType = rDoc.GetCellType(aPos);
        if (eType === CELLTYPE_NONE) return;
        nCount2++;
        let bValue = eType === CELLTYPE_VALUE;
        if (eType === CELLTYPE_FORMULA) {
          const f = rDoc.GetFormulaCell(aPos)!;
          if (f.GetErrCode()) { if (!nErr) nErr = f.GetErrCode(); return; }
          bValue = f.IsValue();
        }
        if (!bValue) return;
        const v = rDoc.GetValue(aPos);
        nCount++;
        fSum += v;
        fMin = Math.min(fMin, v);
        fMax = Math.max(fMax, v);
      });
    }
  }
  switch (eFunc) {
    case ScSubTotalFunc.SUBTOTAL_FUNC_SUM: return { nVal: fSum, nErr };
    case ScSubTotalFunc.SUBTOTAL_FUNC_AVE: return nCount ? { nVal: fSum / nCount, nErr } : null;
    case ScSubTotalFunc.SUBTOTAL_FUNC_CNT: return { nVal: nCount, nErr: 0 };
    case ScSubTotalFunc.SUBTOTAL_FUNC_CNT2: return { nVal: nCount2, nErr: 0 };
    case ScSubTotalFunc.SUBTOTAL_FUNC_MIN: return nCount ? { nVal: fMin, nErr } : null;
    case ScSubTotalFunc.SUBTOTAL_FUNC_MAX: return nCount ? { nVal: fMax, nErr } : null;
    case ScSubTotalFunc.SUBTOTAL_FUNC_SELECTION_COUNT: return { nVal: nSel, nErr: 0 };
    default: return null;
  }
}

/** GetFunction: the status bar's texts, one per chosen function (label key and value). */
export function GetFunction(rViewData: ScViewData, nFuncs: number): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const rMark = rViewData.GetMarkData();
  const bIgnoreError = rMark.IsMarked() || rMark.IsMultiMarked();
  const rDoc = rViewData.GetDocument();
  for (const f of STATUS_FUNCS) {
    if (f.id === ScSubTotalFunc.SUBTOTAL_FUNC_NONE || !(nFuncs & (1 << f.id))) continue;
    const r = GetSelectionFunction(rViewData, f.id);
    if (!r) continue;
    if (r.nErr && !bIgnoreError) { out.push({ key: f.key, value: ScGlobal.GetErrorString(r.nErr as FormulaError) }); continue; }
    let value: string;
    if (r.nVal === 0) value = '0';
    else if (f.id === ScSubTotalFunc.SUBTOTAL_FUNC_CNT || f.id === ScSubTotalFunc.SUBTOTAL_FUNC_CNT2 || f.id === ScSubTotalFunc.SUBTOTAL_FUNC_SELECTION_COUNT) value = String(r.nVal);
    else {
      // Number in the standard format, the other on the cursor position
      const code = rDoc.GetNumberFormat(rViewData.GetCurX(), rViewData.GetCurY(), rViewData.GetTabNo());
      value = /^\s*General\s*$/i.test(code) ? String(Math.round(r.nVal * 1e10) / 1e10) : GetOutputString(r.nVal, code, 'en-US').text;
    }
    out.push({ key: f.key, value });
  }
  return out;
}

// --- cell styles (ExecStyle) ---

/** GetStyleState: editing, deleting and updating cell styles is disabled while a sheet is protected. */
export function IsStyleProtected(rDocSh: ScDocShell): boolean {
  const rDoc = rDocSh.GetDocument();
  for (let i = 0; i < rDoc.GetTableCount(); i++) if (rDoc.IsTabProtected(i)) return true; // look after protected table
  return false;
}

/** ScViewFunc::UpdateStyleSheetInUse and ExecuteStyleEditPost: the cells show the style; the change is recorded. */
function lcl_StyleChanged(rDocSh: ScDocShell, xOldData: ScStyleSaveData, xNewData: ScStyleSaveData): void {
  const rDoc = rDocSh.GetDocument();
  if (rDoc.IsUndoEnabled()) rDocSh.GetUndoManager().AddUndoAction(new ScUndoModifyStyle(rDocSh, SfxStyleFamily.Para, xOldData, xNewData));
  rDocSh.PostPaint(0, 0, 0, rDoc.MaxCol(), rDoc.MaxRow(), Math.max(0, rDoc.GetTableCount() - 1), PaintPartFlags.Grid | PaintPartFlags.Left);
}

/**
 * SID_STYLE_NEW (without pStyleSheet) and SID_STYLE_EDIT after the dialog's OK: the style gets the
 * name, parent and items. Returns it, or null when another style has the name.
 */
export function ExecuteStyleEdit(rDocSh: ScDocShell, pStyleSheet: ScStyleSheet | null, rName: string, rParent: string, rItems: ScItemSet): ScStyleSheet | null {
  const rDoc = rDocSh.GetDocument();
  const pStylePool = rDoc.GetStyleSheetPool();
  const pOther = pStylePool.FindCaseIns(rName, SfxStyleFamily.Para);
  if (!rName || (pOther && pOther !== pStyleSheet)) return null;
  const aModificator = new ScDocShellModificator(rDocSh);
  const xOldData = new ScStyleSaveData(), xNewData = new ScStyleSaveData();
  if (pStyleSheet) {
    xOldData.InitFromStyle(pStyleSheet);
    rDoc.RenameCellStyle(pStyleSheet, rName);
  } else pStyleSheet = pStylePool.Make(rName, SfxStyleFamily.Para);
  if (rName !== STR_STYLENAME_STANDARD) pStyleSheet.SetParent(rParent);
  pStyleSheet.SetItemSet(rItems);
  rDoc.StyleSheetChanged(pStyleSheet);
  xNewData.InitFromStyle(pStyleSheet);
  lcl_StyleChanged(rDocSh, xOldData, xNewData);
  aModificator.SetDocumentModified();
  return pStyleSheet;
}

/** SID_STYLE_DELETE: the style's cells get the Default style. Only user-defined styles can be deleted. */
export function ExecuteStyleDelete(rDocSh: ScDocShell, pStyleSheet: ScStyleSheet): boolean {
  if (!pStyleSheet.IsUserDefined()) return false;
  const rDoc = rDocSh.GetDocument();
  const aModificator = new ScDocShellModificator(rDocSh);
  const xOldData = new ScStyleSaveData();
  xOldData.InitFromStyle(pStyleSheet);
  const aChildren = rDoc.GetStyleSheetPool().GetChildren(pStyleSheet);
  xOldData.SetUse(rDoc.StyleSheetChanged(pStyleSheet, true), aChildren);
  lcl_StyleChanged(rDocSh, xOldData, new ScStyleSaveData());
  aModificator.SetDocumentModified();
  return true;
}

/** The attributes of the cursor's cell for a style: not merging, conditional formatting and validity,
    because they can not be edited in the template. */
function lcl_ExampleItems(rView: ScViewFunc): ScItemSet {
  const aAttrSet: ScItemSet = { ...rView.GetSelectionPattern().GetItemSet() };
  for (const k of ['ATTR_MERGE', 'ATTR_MERGE_FLAG', 'ATTR_VALIDDATA', 'ATTR_CONDITIONAL'] as const) delete aAttrSet[k];
  return aAttrSet;
}

/**
 * SID_STYLE_NEW_BY_EXAMPLE: a style with the attributes of the cursor's cell, based on the
 * selection's style, for the selected cells. A user-defined style with the name is replaced.
 */
export function ExecuteStyleNewByExample(rDocSh: ScDocShell, rView: ScViewFunc, rName: string): void {
  const aAttrSet = lcl_ExampleItems(rView);
  const pStyleSheet = rDocSh.GetDocument().GetStyleSheetPool().Find(rName, SfxStyleFamily.Para);
  let pSheetInUse = rView.GetStyleSheetFromMarked();
  // when a new style is present and is used in the selection,
  // then the parent can not be adopted:
  if (pStyleSheet && pSheetInUse?.IsBasedOn(pStyleSheet)) pSheetInUse = null;
  rDocSh.GetUndoManager().EnterListAction(STR_UNDO_EDITCELLSTYLE, STR_UNDO_EDITCELLSTYLE);
  if (ExecuteStyleEdit(rDocSh, pStyleSheet, rName, pSheetInUse?.GetName() ?? STR_STYLENAME_STANDARD, aAttrSet)) {
    // after adding the ScUndoModifyStyle, so redo will find the modified style
    rView.SetStyleSheetToMarked(rName);
  }
  rDocSh.GetUndoManager().LeaveListAction();
}

/** SID_STYLE_UPDATE_BY_EXAMPLE: the selection's style gets the attributes of the cursor's cell. */
export function ExecuteStyleUpdateByExample(rDocSh: ScDocShell, rView: ScViewFunc): void {
  const pStyleSheet = rView.GetStyleSheetFromMarked();
  if (!pStyleSheet) return;
  const aAttrSet = lcl_ExampleItems(rView);
  rDocSh.GetUndoManager().EnterListAction(STR_UNDO_EDITCELLSTYLE, STR_UNDO_EDITCELLSTYLE);
  ExecuteStyleEdit(rDocSh, pStyleSheet, pStyleSheet.GetName(), pStyleSheet.GetParent(), { ...pStyleSheet.GetItemSet(), ...aAttrSet });
  rView.SetStyleSheetToMarked(pStyleSheet.GetName());
  rDocSh.GetUndoManager().LeaveListAction();
}

// --- page styles (ExecStyle) ---

/**
 * SID_STYLE_NEW (without pStyleSheet) and SID_STYLE_EDIT for a page style: it gets the name and the
 * items. Returns it, or null when another page style has the name.
 */
export function ExecutePageStyleEdit(rDocSh: ScDocShell, pStyleSheet: ScStyleSheet | null, rName: string, rItems: ScItemSet): ScStyleSheet | null {
  const rDoc = rDocSh.GetDocument();
  const pStylePool = rDoc.GetStyleSheetPool();
  const pOther = pStylePool.FindCaseIns(rName, SfxStyleFamily.Page);
  if (!rName || (pOther && pOther !== pStyleSheet)) return null;
  const xOldData = new ScStyleSaveData(), xNewData = new ScStyleSaveData();
  if (pStyleSheet) {
    xOldData.InitFromStyle(pStyleSheet);
    const aOldName = pStyleSheet.GetName();
    if (rName !== aOldName) {
      pStylePool.Rename(pStyleSheet, rName);
      rDoc.RenamePageStyleInUse(aOldName, rName);
    }
  } else pStyleSheet = pStylePool.Make(rName, SfxStyleFamily.Page);
  pStyleSheet.SetItemSet(rItems);
  xNewData.InitFromStyle(pStyleSheet);
  if (rDoc.IsUndoEnabled()) rDocSh.GetUndoManager().AddUndoAction(new ScUndoModifyStyle(rDocSh, SfxStyleFamily.Page, xOldData, xNewData));
  rDocSh.PageStyleModified(rName, false);
  rDocSh.PostPaintGridAll();
  return pStyleSheet;
}

/** SID_STYLE_DELETE for a page style: its sheets get the Default one. Only user-defined styles can be deleted. */
export function ExecutePageStyleDelete(rDocSh: ScDocShell, pStyleSheet: ScStyleSheet): boolean {
  if (!pStyleSheet.IsUserDefined()) return false;
  const rDoc = rDocSh.GetDocument();
  const aModificator = new ScDocShellModificator(rDocSh);
  const xOldData = new ScStyleSaveData();
  xOldData.InitFromStyle(pStyleSheet);
  const aTabs = rDoc.RemovePageStyleInUse(pStyleSheet.GetName());
  xOldData.SetTabs(aTabs);
  rDoc.GetStyleSheetPool().Remove(pStyleSheet);
  if (aTabs.length) new ScPrintFunc(null, rDocSh, aTabs[0]!).UpdatePages();
  if (rDoc.IsUndoEnabled()) rDocSh.GetUndoManager().AddUndoAction(new ScUndoModifyStyle(rDocSh, SfxStyleFamily.Page, xOldData, new ScStyleSaveData()));
  rDocSh.PostPaintGridAll();
  aModificator.SetDocumentModified();
  return true;
}

/** SID_STYLE_APPLY for a page style: the selected sheets get it. */
export function ExecutePageStyleApply(rDocSh: ScDocShell, rTabs: Iterable<SCTAB>, aStyleName: string): void {
  const rDoc = rDocSh.GetDocument();
  if (!rDoc.GetStyleSheetPool().Find(aStyleName, SfxStyleFamily.Page)) return;
  const aModificator = new ScDocShellModificator(rDocSh);
  let pUndoAction: ScUndoApplyPageStyle | null = null;
  const nTabCount = rDoc.GetTableCount();
  for (const rTab of rTabs) {
    if (rTab >= nTabCount) break;
    const aOldName = rDoc.GetPageStyle(rTab);
    if (aOldName !== aStyleName) {
      rDoc.SetPageStyle(rTab, aStyleName);
      new ScPrintFunc(null, rDocSh, rTab).UpdatePages();
      pUndoAction ??= new ScUndoApplyPageStyle(rDocSh, aStyleName);
      pUndoAction.AddSheetAction(rTab, aOldName);
    }
  }
  if (pUndoAction) {
    if (rDoc.IsUndoEnabled()) rDocSh.GetUndoManager().AddUndoAction(pUndoAction);
    rDocSh.PostPaintGridAll();
    aModificator.SetDocumentModified();
  }
}
