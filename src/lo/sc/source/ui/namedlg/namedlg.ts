// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/namedlg.hxx reduced
// @upstream sc/source/ui/namedlg/namedlg.cxx reduced
// ScNameDlg: Sheet > Named Ranges and Expressions > Manage. The dialog works on a copy of the names
// of the document and of every sheet (m_RangeMap) and hands them to ScDocFunc::ModifyAllRangeNames
// on OK. The weld controls are fields the web shell shows and edits (maName, maExpr, maScope, the
// four options, the info text, which controls are enabled); the shell calls NameModified after an
// edit as the controls' handlers do. Reduced: the reference input (RefEdit, the shrink button) is
// a plain field; Add opens the Define Name dialog on the copy (ScNameDefDlg without undo) in the
// shell instead of switching ref dialogs; the info texts are upstream's strings, translated by the
// shell.
import { ScAddress, ScRange, ScRefFlags } from '../../../inc/address.ts';
import { ocSep } from '../../../../include/formula/opcode.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { STR_GLOBAL_RANGE_NAME } from '../../core/data/document.ts';
import { ScCompiler } from '../../core/tool/compiler.ts';
import { IsNameValidType, ScRangeData, ScRangeDataType, type ScRangeName } from '../../core/tool/rangenam.ts';
import type { ScViewData } from '../view/viewdata.ts';
import { ScRangeManagerTable, STR_GLOBAL_SCOPE, type ScRangeNameLine } from './namemgrtable.ts';

/** STR_ERR_NAME_INVALID */
export const STR_ERR_NAME_INVALID = 'Invalid name. It must start with a letter (excluding c, C, r, or R followed by a number) or underscore.\nOnly letters, numbers, and underscores are permitted.';
/** STR_ERR_NAME_INVALID_CELL_REF */
export const STR_ERR_NAME_INVALID_CELL_REF = 'Invalid name. Reference to a cell, or a range of cells not allowed.';
/** STR_ERR_NAME_EXISTS */
export const STR_ERR_NAME_EXISTS = 'Invalid name. Already in use for the selected scope.';
/** STR_INVALID_TABREF_PRINT_AREA */
export const STR_INVALID_TABREF_PRINT_AREA = 'Invalid sheet reference. Ensure the inserted expression is a valid print range.';
/** STR_MULTI_SELECT */
export const STR_MULTI_SELECT = '(multiple)';

/** The range or formula of a name is valid (IsFormulaValid of both name dialogs): with the print
    range option every part must be a range or a cell. */
export function lcl_IsFormulaValid(rViewData: ScViewData, rCursorPos: ScAddress, aRangeOrFormulaExp: string, bPrintArea: boolean): boolean {
  const rDoc = rViewData.GetDocument();
  // tdf#140394 - check if formula is a valid print range
  if (bPrintArea) {
    const nValidAddr = ScRefFlags.VALID | ScRefFlags.ROW_VALID | ScRefFlags.COL_VALID;
    const nValidRange = nValidAddr | ScRefFlags.ROW2_VALID | ScRefFlags.COL2_VALID;
    const eConv = rDoc.GetAddressConvention();
    const sep = ScCompiler.GetNativeSymbolChar(ocSep);
    const aAddr = new ScAddress();
    const aRange = new ScRange();
    for (const aOne of aRangeOrFormulaExp.split(sep)) {
      const nResult = aRange.Parse(aOne, rDoc, { eConv, nRow: 0, nCol: 0 });
      if ((nResult & nValidRange) !== nValidRange) {
        const nAddrResult = aAddr.Parse(aOne, rDoc, { eConv, nRow: 0, nCol: 0 });
        if ((nAddrResult & nValidAddr) !== nValidAddr) return false;
      }
    }
  } else {
    const aComp = new ScCompiler(rDoc, rCursorPos, null, rDoc.GetGrammar());
    const pCode = aComp.CompileString(aRangeOrFormulaExp);
    if (pCode.GetCodeError() !== FormulaError.NONE) return false;
  }
  return true;
}

export interface ScNameOptions { bPrintArea: boolean; bColHeader: boolean; bCriteria: boolean; bRowHeader: boolean }

export class ScNameDlg {
  readonly maGlobalNameStr = STR_GLOBAL_SCOPE;
  private readonly mrViewData: ScViewData;
  private readonly maCursorPos: ScAddress;
  private m_RangeMap = new Map<string, ScRangeName>();
  private mbDataChanged = false;
  private mbCloseWithoutUndo = false;

  readonly m_xRangeManagerTable: ScRangeManagerTable;

  // the controls
  maName = '';
  maExpr = '';
  maScope = STR_GLOBAL_SCOPE;
  maOptions: ScNameOptions = { bPrintArea: false, bColHeader: false, bCriteria: false, bRowHeader: false };
  /** The info line: '' for the default text, else an error (maErr...). */
  maInfo = '';
  mbOkEnabled = true;
  /** Whether the name, expression, scope and option controls are enabled. */
  mbEditEnabled = false;
  mbDeleteEnabled = false;

  constructor(rViewData: ScViewData, aCursorPos: ScAddress, pRangeMap?: Map<string, ScRangeName>) {
    this.mrViewData = rViewData;
    this.maCursorPos = aCursorPos;
    const rDoc = rViewData.GetDocument();
    if (!pRangeMap) {
      for (const [aTemp, pRangeName] of rDoc.GetRangeNameMap()) this.m_RangeMap.set(aTemp, pRangeName.clone(rDoc));
    } else this.m_RangeMap = pRangeMap;
    this.m_xRangeManagerTable = new ScRangeManagerTable(this.m_RangeMap, this.maCursorPos);
    this.Init();
  }

  private Init(): void {
    this.CheckForEmptyTable();

    if (this.m_xRangeManagerTable.n_children()) {
      this.m_xRangeManagerTable.set_cursor(0);
      this.m_xRangeManagerTable.CheckForFormulaString();
      this.SelectionChanged();
    }
  }

  /** The scope list: the document, then the sheets. */
  GetScopes(): string[] {
    const rDoc = this.mrViewData.GetDocument();
    const a = [this.maGlobalNameStr];
    for (let i = 0; i < rDoc.GetTableCount(); ++i) a.push(rDoc.GetName(i) ?? '');
    return a;
  }

  /** The copy of the names the dialog edits. */
  GetRangeMap(): Map<string, ScRangeName> { return this.m_RangeMap; }

  /** Close: OK applies the changes with undo; Cancel (mbCloseWithoutUndo) drops them. */
  Close(): void {
    if (this.mbDataChanged && !this.mbCloseWithoutUndo) this.mrViewData.GetDocFunc().ModifyAllRangeNames(this.m_RangeMap);
  }

  /** CancelBtnHdl */
  Cancel(): void {
    this.mbCloseWithoutUndo = true;
  }

  private CheckForEmptyTable(): void {
    const b = this.m_xRangeManagerTable.n_children() > 0;
    this.mbDeleteEnabled = b;
    this.mbEditEnabled = b;
  }

  private UpdateChecks(pData: ScRangeData): void {
    this.maOptions = {
      bCriteria: pData.HasType(ScRangeDataType.Criteria),
      bPrintArea: pData.HasType(ScRangeDataType.PrintArea),
      bColHeader: pData.HasType(ScRangeDataType.ColHeader),
      bRowHeader: pData.HasType(ScRangeDataType.RowHeader),
    };
  }

  private IsNameValid(): boolean {
    const aScope = this.maScope;
    const aName = this.maName.trim();

    if (!aName) return false;

    const pRangeName = this.GetRangeName(aScope);

    if (ScRangeData.IsNameValid(aName, this.mrViewData.GetDocument()) !== IsNameValidType.NAME_VALID) {
      this.maInfo = STR_ERR_NAME_INVALID;
      return false;
    } else if (pRangeName && pRangeName.findByUpperName(aName.toUpperCase())) {
      this.maInfo = STR_ERR_NAME_EXISTS;
      return false;
    }
    return true;
  }

  private IsFormulaValid(): boolean {
    if (!lcl_IsFormulaValid(this.mrViewData, this.maCursorPos, this.maExpr, this.maOptions.bPrintArea)) {
      //TODO: implement an info text (a formula error shows the default text upstream, as an error)
      this.maInfo = this.maOptions.bPrintArea ? STR_INVALID_TABREF_PRINT_AREA : this.maInfo;
      return false;
    }
    return true;
  }

  private GetRangeName(rScope: string): ScRangeName {
    if (rScope === this.maGlobalNameStr) return this.m_RangeMap.get(STR_GLOBAL_RANGE_NAME)!;
    return this.m_RangeMap.get(rScope)!;
  }

  private ShowOptions(rLine: ScRangeNameLine): void {
    const pRangeName = this.GetRangeName(rLine.aScope);
    const pData = pRangeName?.findByUpperName(rLine.aName.toUpperCase());
    if (pData) this.UpdateChecks(pData);
  }

  /** SetEntry: the name the Define Name dialog added to the copy. */
  SetEntry(rName: string, rScope: string): void {
    if (rName) {
      this.mbDataChanged = true;
      const aLine: ScRangeNameLine = { aName: rName, aExpression: '', aScope: rScope };
      this.m_xRangeManagerTable.addEntry(aLine, false);
      this.m_xRangeManagerTable.SetEntry(aLine);
      this.CheckForEmptyTable();
      this.SelectionChanged();
    }
  }

  RemovePushed(): void {
    const aEntries = this.m_xRangeManagerTable.GetSelectedEntries();
    this.m_xRangeManagerTable.DeleteSelectedEntries();
    for (const rEntry of aEntries) {
      const pRangeName = this.GetRangeName(rEntry.aScope);
      const pData = pRangeName.findByUpperName(rEntry.aName.toUpperCase());
      // be safe and check for possible problems
      if (pData) pRangeName.erase(pData);

      this.mbDataChanged = true;
    }
    this.CheckForEmptyTable();
    if (this.m_xRangeManagerTable.n_children()) this.SelectionChanged();
  }

  /** NameModified: after the name, the expression, the scope or an option changed. */
  NameModified(): void {
    const aLine = this.m_xRangeManagerTable.GetCurrentLine();
    const aOldName = aLine.aName;
    const aNewName = this.maName.trim();

    this.mbOkEnabled = false;
    this.maInfo = '';
    if (aNewName !== aOldName) {
      if (!this.IsNameValid()) return;
    }

    if (!this.IsFormulaValid()) return;

    this.maInfo = '';
    this.mbOkEnabled = true;

    const aOldScope = aLine.aScope;
    //empty table
    if (!aOldScope) return;
    const aExpr = this.maExpr;
    const aNewScope = this.maScope;

    const pOldRangeName = this.GetRangeName(aOldScope);
    const pData = pOldRangeName.findByUpperName(aOldName.toUpperCase());
    const pNewRangeName = this.GetRangeName(aNewScope);
    // be safe and check for range data
    if (!pData) return;

    // Assign new index (0) only if the scope is changed, else keep the
    // existing index.
    const nIndex = aNewScope !== aOldScope ? 0 : pData.GetIndex();

    pOldRangeName.erase(pData);
    this.m_xRangeManagerTable.BlockUpdate();
    this.m_xRangeManagerTable.DeleteSelectedEntries();
    let nType: number = ScRangeDataType.Name;
    if (this.maOptions.bRowHeader) nType |= ScRangeDataType.RowHeader;
    if (this.maOptions.bColHeader) nType |= ScRangeDataType.ColHeader;
    if (this.maOptions.bPrintArea) nType |= ScRangeDataType.PrintArea;
    if (this.maOptions.bCriteria) nType |= ScRangeDataType.Criteria;

    const pNewEntry = new ScRangeData(this.mrViewData.GetDocument(), aNewName, aExpr, this.maCursorPos, nType);
    pNewEntry.SetIndex(nIndex);
    pNewRangeName.insert(pNewEntry, false /*bReuseFreeIndex*/);
    this.m_xRangeManagerTable.addEntry({ aName: aNewName, aExpression: aExpr, aScope: aNewScope }, true);
    this.m_xRangeManagerTable.UnblockUpdate();
    this.mbDataChanged = true;
  }

  SelectionChanged(): void {
    //don't update if we have just modified due to user input
    if (this.m_xRangeManagerTable.UpdatesBlocked()) return;

    if (this.m_xRangeManagerTable.IsMultiSelection()) {
      this.maName = STR_MULTI_SELECT;
      this.maExpr = STR_MULTI_SELECT;
      this.mbEditEnabled = false;
    } else {
      const aLine = this.m_xRangeManagerTable.GetCurrentLine();
      this.maExpr = aLine.aExpression;
      this.maName = aLine.aName;
      this.maScope = aLine.aScope;
      this.ShowOptions(aLine);
      this.mbDeleteEnabled = true;
      this.mbEditEnabled = true;
    }
  }

  /** AddPushed: the Define Name dialog on the copy; its new name comes back through SetEntry. */
  AddPushed(): void {}
}
