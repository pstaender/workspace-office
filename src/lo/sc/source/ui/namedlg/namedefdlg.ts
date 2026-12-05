// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/namedefdlg.hxx reduced
// @upstream sc/source/ui/namedlg/namedefdlg.cxx reduced
// ScNameDefDlg: Sheet > Named Ranges and Expressions > Define, also opened by Add of the Manage
// Names dialog. From the menu (mbUndo) it adds the name to the document with ScUndoAddRangeData;
// from the Manage Names dialog it adds it to the dialog's copy. The weld controls are fields the
// web shell shows and edits (maName, maRange, maScope, the four options); the shell calls
// IsNameValid after an edit and AddPushed for Add. Reduced: the range is a plain field (no
// RefEdit shrink button); the help text is upstream's string, translated by the shell.
import { ScAddress, ScRefFlags } from '../../../inc/address.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { STR_GLOBAL_RANGE_NAME } from '../../core/data/document.ts';
import { IsNameValidType, ScRangeData, ScRangeDataType, type ScRangeName } from '../../core/tool/rangenam.ts';
import { ScUndoAddRangeData } from '../undo/undorangename.ts';
import type { ScViewData } from '../view/viewdata.ts';
import { STR_GLOBAL_SCOPE } from './namemgrtable.ts';
import { lcl_IsFormulaValid, STR_ERR_NAME_EXISTS, STR_ERR_NAME_INVALID, STR_ERR_NAME_INVALID_CELL_REF, STR_INVALID_TABREF_PRINT_AREA, type ScNameOptions } from './namedlg.ts';

export class ScNameDefDlg {
  private readonly mbUndo: boolean; ///< call from Manage Names dialog?
  private readonly mrViewData: ScViewData;
  private readonly maCursorPos: ScAddress;
  readonly maGlobalNameStr = STR_GLOBAL_SCOPE;
  private readonly maRangeMap: Map<string, ScRangeName>;

  // the controls
  maName = '';
  maRange = '';
  maScope = STR_GLOBAL_SCOPE;
  maOptions: ScNameOptions = { bPrintArea: false, bColHeader: false, bCriteria: false, bRowHeader: false };
  /** The name field's help text: '' for the default, else an error (maErr...). */
  maHelpText = '';
  /** Whether the name field shows an error. */
  mbNameError = false;
  mbAddEnabled = false; // empty name is invalid

  /** the name and scope added from the Manage Names dialog (GetNewData) */
  private maNewName = '';
  private maNewScope = '';

  constructor(rViewData: ScViewData, aCursorPos: ScAddress, aRangeMap: Map<string, ScRangeName>, bUndo: boolean) {
    this.mbUndo = bUndo;
    this.mrViewData = rViewData;
    this.maCursorPos = aCursorPos;
    this.maRangeMap = aRangeMap;

    const rDoc = rViewData.GetDocument();
    const aRange = rViewData.GetSimpleArea().rRange;
    const aAreaStr = aRange.Format(rDoc, ScRefFlags.RANGE_ABS_3D, { eConv: rDoc.GetAddressConvention(), nRow: 0, nCol: 0 });
    this.maRange = aAreaStr;
  }

  /** The scope list: the document, then the sheets. */
  GetScopes(): string[] {
    const rDoc = this.mrViewData.GetDocument();
    const a = [this.maGlobalNameStr];
    for (let i = 0; i < rDoc.GetTableCount(); ++i) a.push(rDoc.GetName(i) ?? '');
    return a;
  }

  private IsFormulaValid(): boolean {
    return lcl_IsFormulaValid(this.mrViewData, this.maCursorPos, this.maRange, this.maOptions.bPrintArea);
  }

  IsNameValid(): boolean {
    const aScope = this.maScope;
    const aName = this.maName;

    let bIsNameValid = true;
    let aHelpText = '';

    let pRangeName: ScRangeName | undefined;
    if (aScope === this.maGlobalNameStr) pRangeName = this.maRangeMap.get(STR_GLOBAL_RANGE_NAME);
    else pRangeName = this.maRangeMap.get(aScope);

    let eType: IsNameValidType;
    if (!aName) {
      bIsNameValid = false;
    } else if ((eType = ScRangeData.IsNameValid(aName, this.mrViewData.GetDocument())) !== IsNameValidType.NAME_VALID) {
      if (eType === IsNameValidType.NAME_INVALID_BAD_STRING) aHelpText = STR_ERR_NAME_INVALID;
      else if (eType === IsNameValidType.NAME_INVALID_CELL_REF) aHelpText = STR_ERR_NAME_INVALID_CELL_REF;
      bIsNameValid = false;
    } else if (pRangeName?.findByUpperName(aName.toUpperCase())) {
      aHelpText = STR_ERR_NAME_EXISTS;
      bIsNameValid = false;
    }

    if (!this.IsFormulaValid()) {
      bIsNameValid = false;
      if (this.maOptions.bPrintArea) aHelpText = STR_INVALID_TABREF_PRINT_AREA;
      //TODO: info message for a non valid formula (print range not checked)
    }

    this.maHelpText = aHelpText;
    this.mbNameError = !(bIsNameValid || !aName);
    this.mbAddEnabled = bIsNameValid;
    return bIsNameValid;
  }

  /** AddPushed: whether the dialog closes (the name was added). */
  AddPushed(): boolean {
    const aScope = this.maScope;
    const aName = this.maName;
    const aExpression = this.maRange;

    if (!aName) return false;
    if (!aScope) return false;

    let pRangeName: ScRangeName | undefined;
    if (aScope === this.maGlobalNameStr) pRangeName = this.maRangeMap.get(STR_GLOBAL_RANGE_NAME);
    else pRangeName = this.maRangeMap.get(aScope);
    if (!pRangeName) return false;

    if (!this.IsNameValid()) return false; //should not happen, but make sure we don't break anything

    const rDoc = this.mrViewData.GetDocument();
    let nType: number = ScRangeDataType.Name;
    let pNewEntry: ScRangeData | null = new ScRangeData(rDoc, aName, aExpression, this.maCursorPos, nType);
    if (this.maOptions.bRowHeader) nType |= ScRangeDataType.RowHeader;
    if (this.maOptions.bColHeader) nType |= ScRangeDataType.ColHeader;
    if (this.maOptions.bPrintArea) nType |= ScRangeDataType.PrintArea;
    if (this.maOptions.bCriteria) nType |= ScRangeDataType.Criteria;
    pNewEntry.AddType(nType);

    // aExpression valid?
    if (FormulaError.NONE === pNewEntry.GetErrCode()) {
      if (!pRangeName.insert(pNewEntry, false /*bReuseFreeIndex*/)) pNewEntry = null;

      if (this.mbUndo) {
        // this means we called directly through the menu
        // if no table with that name is found, assume global range name
        let nTab = rDoc.GetTable(aScope);
        if (nTab < 0) nTab = -1;

        const pDocShell = this.mrViewData.GetDocShell();
        if (pNewEntry) pDocShell.GetUndoManager().AddUndoAction(new ScUndoAddRangeData(pDocShell, pNewEntry, nTab));

        pDocShell.PostDataChanged();
        pDocShell.SetDocumentModified();
        return true;
      } else {
        this.maNewName = aName;
        this.maNewScope = aScope;
        return true;
      }
    }
    return false;
  }

  GetNewData(): { rName: string; rScope: string } {
    return { rName: this.maNewName, rScope: this.maNewScope };
  }
}
