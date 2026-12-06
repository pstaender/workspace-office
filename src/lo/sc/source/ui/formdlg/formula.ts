// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/formula.hxx reduced
// @upstream sc/source/ui/formdlg/formula.cxx reduced
// @upstream sc/source/ui/app/scmod.cxx partial
// ScFormulaDlg: Calc's side of the Function Wizard (formula::FormulaDlg with IFormulaEditorHelper):
// the cell's formula, the input the dialog edits, the results calculated at the cell
// (calculateValue) and the formula parser. Also ScModule::InsertEntryToLRUList and
// InsertOrEraseFavouritesListEntry. Reduced: the input (ScInputHandler's form string and
// selection, through ScModule) is the dialog's own text and selection; the dialog is modal: the
// pending input is entered when it opens, and OK or Cancel hands the formula to the web shell
// (dispatch's SID_INS_FUNCTION) instead of the input handler; there is no reference input
// (SetReference, RefInputStart/Done, ScFormulaReferenceHelper) and no switching between documents
// (fill, IsInputHdl, GetNextInputHandler); the application options are given with a callback to
// store them (ScModule::SetAppOptions).
import type { ScAddress } from '../../../inc/address.ts';
import { ScRange, ScRefFlags } from '../../../inc/address.ts';
import type { ScAppOptions } from '../../../inc/appoptio.ts';
import { ScGlobal } from '../../../inc/global.ts';
import { FormulaError } from '../../../../include/formula/errorcodes.ts';
import { GetOutputString } from '../../../../svl/source/numbers/zforlist.ts';
import type { ParamClass, FormulaToken, FormulaTokenArray } from '../../../../formula/source/core/api/token.ts';
import type { IFunctionDescription } from '../../../../formula/source/ui/dlg/FormulaHelper.ts';
import type { IFunctionManagerFull } from '../../../../formula/source/ui/dlg/funcpage.ts';
import { FormEditData, FormulaDlg_Impl, FormulaDlgMode, type IFormulaEditorHelper } from '../../../../formula/source/ui/dlg/formula.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { LRU_MAX, ScFunctionMgr, type ScFuncDesc } from '../../core/data/funcdesc.ts';
import { ScSimpleFormulaCalculator } from '../../core/data/simpleformulacalc.ts';
import { ScCompiler } from '../../core/tool/compiler.ts';
import { ScTokenArray } from '../../core/tool/token.ts';

export class ScFormEditData extends FormEditData {}

/** ScModule::InsertEntryToLRUList */
function InsertEntryToLRUList(rAppOpt: ScAppOptions, nFIndex: number): void {
  if (nFIndex === 0) return;

  const nLRUFuncCount = Math.min(rAppOpt.GetLRUFuncListCount(), LRU_MAX);
  const pLRUListIds = rAppOpt.GetLRUFuncList();

  const aIdxList: number[] = [];
  let n = 0;
  let bFound = false;

  while (n < LRU_MAX && n < nLRUFuncCount) { // Iterate through old list
    if (!bFound && pLRUListIds[n] === nFIndex) bFound = true; // First hit!
    else if (bFound) aIdxList[n] = pLRUListIds[n]!; // Copy after hit
    else if (n + 1 < LRU_MAX) aIdxList[n + 1] = pLRUListIds[n]!; // Move before hit
    n++;
  }
  if (!bFound && n < LRU_MAX) // Entry not found?
    n++; // One more
  aIdxList[0] = nFIndex; // Current on Top

  rAppOpt.SetLRUFuncList(aIdxList.slice(0, n)); // Let App know
}

/** ScModule::InsertOrEraseFavouritesListEntry */
function InsertOrEraseFavouritesListEntry(rAppOpt: ScAppOptions, nFIndex: number, bInsert: boolean): void {
  const sFavouriteFunctions = new Set(rAppOpt.GetFavouritesList());

  if (bInsert) sFavouriteFunctions.add(nFIndex);
  else sFavouriteFunctions.delete(nFIndex);

  rAppOpt.SetFavouritesList(sFavouriteFunctions);
}

/** The result of the dialog (SID_INS_FUNCTION's SID_DLG_RETOK, SCITEM_STRING and SID_DLG_MATRIX). */
export interface ScFormulaDlgResult { bOk: boolean; aFormula: string; bMatrix: boolean }

export class ScFormulaDlg implements IFormulaEditorHelper {
  private m_pDoc: ScDocument | null;
  private readonly m_CursorPos: ScAddress;
  private readonly mrAppOpt: ScAppOptions;
  private readonly mfnSetAppOptions: () => void;
  private readonly mfnDispatch: (r: ScFormulaDlgResult) => void;
  private readonly mpFunctionMgr: ScFunctionMgr;
  private readonly maFunctionMgr: IFunctionManagerFull;
  private pData: ScFormEditData | null = null;
  /** The input the dialog edits (ScInputHandler's aFormText, nFormSelStart, nFormSelEnd). */
  private aFormText = '';
  private nFormSelStart = 0;
  private nFormSelEnd = 0;
  /** The dialog (formula::FormulaDlg's m_pImpl). */
  readonly m_pImpl: FormulaDlg_Impl;

  /** rCursorPos: the cell; rAppOpt: the options with the last used and favourite functions,
      fnSetAppOptions stores them; fnDispatch receives the result. */
  constructor(rDoc: ScDocument, rCursorPos: ScAddress, rAppOpt: ScAppOptions, fnSetAppOptions: () => void, fnDispatch: (r: ScFormulaDlgResult) => void, pFunctionMgr: ScFunctionMgr = ScFunctionMgr.Get(true)) {
    this.m_pDoc = rDoc;
    this.m_CursorPos = rCursorPos.clone();
    this.mrAppOpt = rAppOpt;
    this.mfnSetAppOptions = fnSetAppOptions;
    this.mfnDispatch = fnDispatch;
    this.mpFunctionMgr = pFunctionMgr;
    const pMgr = pFunctionMgr;
    this.maFunctionMgr = {
      getCount: () => pMgr.getCount(),
      getCategory: (n) => pMgr.getCategory(n),
      getSingleToken: (e) => pMgr.getSingleToken(e),
      Get: (nFIndex) => pMgr.Get(nFIndex),
      fillLastRecentlyUsedFunctions: (rList) => pMgr.fillLastRecentlyUsedFunctions(rList as (ScFuncDesc | null)[], rAppOpt),
      fillFavouriteFunctions: (rSet) => pMgr.fillFavouriteFunctions(rSet, rAppOpt),
      getFunctionIndex: (pDesc) => pMgr.getFunctionIndex(pDesc as ScFuncDesc | null),
    };

    this.pData = new ScFormEditData(); // create new (InitFormEditData)
    this.m_pImpl = new FormulaDlg_Impl(this);

    let eMode: FormulaDlgMode = FormulaDlgMode.Formula; // default...

    // edit if formula exists

    let aFormula = rDoc.GetFormula(this.m_CursorPos.Col(), this.m_CursorPos.Row(), this.m_CursorPos.Tab());
    let bEdit = aFormula.length > 1;
    let bMatrix = false;
    if (bEdit) {
      ({ bMatrix, aFormula } = this.m_pImpl.CheckMatrix(aFormula));

      const r = this.m_pImpl.m_aFormulaHelper.GetNextFunc(aFormula, false, 0);
      if (r.bFound) {
        this.InputReplaceSelection(aFormula);
        this.InputSetSelection(r.rFStart, r.pFEnd);
        const [PrivStart, PrivEnd] = this.getSelection();

        eMode = this.m_pImpl.SetMeText(this.aFormText, PrivStart, PrivEnd, bMatrix, true, true);
        this.pData.SetFStart(r.rFStart);
      } else bEdit = false;
    }

    if (!bEdit) {
      let aNewFormula = '=';
      if (aFormula.startsWith('=')) aNewFormula = aFormula;

      this.InputReplaceSelection(aNewFormula);
      this.InputSetSelection(1, aNewFormula.length + 1);
      const [PrivStart, PrivEnd] = this.getSelection();
      this.m_pImpl.SetMeText(this.aFormText, PrivStart, PrivEnd, bMatrix, false, false);

      this.pData.SetFStart(1); // after "="
    }

    this.pData.SetMode(eMode);
    const rStrExp = this.m_pImpl.m_aMEdit;

    this.m_pImpl.Update(rStrExp);
  }

  // ScInputHandler's InputSetSelection, InputGetSelection and InputReplaceSelection

  private InputSetSelection(nStart: number, nEnd: number): void {
    if (nStart <= nEnd) {
      this.nFormSelStart = nStart;
      this.nFormSelEnd = nEnd;
    } else {
      this.nFormSelEnd = nStart;
      this.nFormSelStart = nEnd;
    }
    this.nFormSelStart = Math.min(this.nFormSelStart, this.aFormText.length);
    this.nFormSelEnd = Math.min(this.nFormSelEnd, this.aFormText.length);
  }

  private InputReplaceSelection(aStr: string): void {
    const nOldLen = this.nFormSelEnd - this.nFormSelStart;
    const nNewLen = aStr.length;

    this.aFormText = this.aFormText.slice(0, this.nFormSelStart) + aStr + this.aFormText.slice(this.nFormSelStart + nOldLen);

    this.nFormSelEnd = this.nFormSelStart + nNewLen;
  }

  //                          functions for right side

  calculateValue(rStrExp: string, bMatrixFormula: boolean): string | null {
    const rDoc = this.m_pDoc!;
    let pFCell = new ScSimpleFormulaCalculator(rDoc, this.m_CursorPos, rStrExp, bMatrixFormula);
    pFCell.SetLimitString(true);

    // HACK! to avoid neither #REF! from ColRowNames
    // if a name is added as actually range in the overall formula,
    // but is interpreted at the individual representation as single-cell reference
    let bColRowName = pFCell.HasColRowName();
    if (bColRowName) {
      // ColRowName from RPN-Code?
      if (pFCell.GetCode().GetCodeLen() <= 1) { // ==1: area
        // ==0: would be an area if...
        const aBraced = '(' + rStrExp + ')';
        pFCell = new ScSimpleFormulaCalculator(rDoc, this.m_CursorPos, aBraced, bMatrixFormula);
        pFCell.SetLimitString(true);
      } else bColRowName = false;
    }

    let rStrResult = '';
    const nErrCode = pFCell.GetErrCode();
    if (nErrCode === FormulaError.NONE || pFCell.IsMatrix()) {
      if (pFCell.IsMatrix()) {
        rStrResult = pFCell.GetString();
      } else if (pFCell.IsValue()) {
        const n = pFCell.GetValue();
        const nFormat = rDoc.GetStandardFormat(pFCell.GetFormatType());
        rStrResult = GetOutputString(n, nFormat, 'en-US').text;
      } else {
        rStrResult = pFCell.GetString();
        // Indicate it's a string, so a number string doesn't look numeric.
        // Escape embedded quotation marks first by doubling them, as
        // usual. Actually the result can be copy-pasted from the result
        // box as literal into a formula expression.
        rStrResult = '"' + rStrResult.replaceAll('"', '""') + '"';
      }

      const aTestRange = new ScRange();
      if (bColRowName || (aTestRange.Parse(rStrExp, rDoc) & ScRefFlags.VALID)) rStrResult += ' ...';
      // area
    } else rStrResult += ScGlobal.GetErrorString(nErrCode);

    return rStrResult;
  }

  /** getCompiler()->GetForceArrayParameter */
  getForceArrayParameter(pToken: FormulaToken, nParam: number): ParamClass {
    return new ScCompiler(this.m_pDoc!, this.m_CursorPos, null, this.m_pDoc!.GetGrammar()).GetForceArrayParameter(pToken, nParam);
  }

  /** compileTokenArray: createCompiler, then UpdateTokenArray's flags and CompileTokenArray. */
  compileTokenArray(rArray: FormulaTokenArray, bMatrixFlag: boolean): void {
    const pCompiler = new ScCompiler(this.m_pDoc!, this.m_CursorPos, rArray as ScTokenArray, this.m_pDoc!.GetGrammar(), bMatrixFlag);
    // #i101512# Disable special handling of jump commands.
    pCompiler.EnableJumpCommandReorder(false);
    pCompiler.EnableStopOnError(false);
    pCompiler.CompileTokenArray();
  }

  /** getFormulaParser()->parseFormula and convertToTokenArray (ScFormulaParserObj). */
  parseFormula(rFormula: string): FormulaTokenArray {
    const aCompiler = new ScCompiler(this.m_pDoc!, this.m_CursorPos, null, this.m_pDoc!.GetGrammar());
    return aCompiler.CompileString(rFormula);
  }

  /** getFormulaParser()->printFormula (ScFormulaParserObj). */
  printFormula(aTokens: readonly FormulaToken[]): string {
    const aCode = new ScTokenArray(this.m_pDoc!);
    for (const t of aTokens) aCode.Add(t);
    const aCompiler = new ScCompiler(this.m_pDoc!, this.m_CursorPos, aCode, this.m_pDoc!.GetGrammar());
    return aCompiler.CreateStringFromTokenArray();
  }

  insertEntryToLRUList(_pDesc: IFunctionDescription | null): void {
    const pDesc = _pDesc as ScFuncDesc | null;
    // SaveLRUEntry
    if (pDesc && pDesc.nFIndex !== 0) {
      InsertEntryToLRUList(this.mrAppOpt, pDesc.nFIndex);
      this.mfnSetAppOptions();
    }
  }

  insertOrEraseFavouritesListEntry(_pDesc: IFunctionDescription, bInsert: boolean): void {
    const pDesc = _pDesc as ScFuncDesc;
    if (pDesc && pDesc.nFIndex !== 0) {
      InsertOrEraseFavouritesListEntry(this.mrAppOpt, pDesc.nFIndex, bInsert);
      this.mfnSetAppOptions();
    }
  }

  showReference(_sFormula: string): void {
    // (the references are not shown in the sheet while the dialog is open)
  }

  dispatch(_bOK: boolean, _bMatrixChecked: boolean): void {
    let bOk = _bOK;
    const aStr = this.getCurrentFormula();
    // if edit line is empty (caused by document switching) -> string is empty
    // -> don't delete old formula
    if (aStr === '') bOk = false; // sal_False = Cancel
    this.clear();
    this.mfnDispatch({ bOk, aFormula: aStr, bMatrix: _bMatrixChecked });
  }

  private clear(): void {
    this.m_pDoc = null;
  }

  switchBack(): void {
    // (the dialog is modal: the cursor stays at the cell)
  }

  getFormEditData(): FormEditData | null { return this.pData; }

  deleteFormData(): void {
    this.pData = null; // pData is invalid!
  }

  doClose(_bOk: boolean): void {}

  setCurrentFormula(_sReplacement: string): void {
    this.InputReplaceSelection(_sReplacement);
  }

  setSelection(_nStart: number, _nEnd: number): void {
    this.InputSetSelection(_nStart, _nEnd);
  }

  getSelection(): [number, number] {
    return [this.nFormSelStart, this.nFormSelEnd];
  }

  getCurrentFormula(): string {
    if (this.pData) return this.aFormText;
    return '';
  }

  getFunctionManager(): IFunctionManagerFull { return this.maFunctionMgr; }

  /** The cell the formula is for. */
  getReferencePosition(): ScAddress { return this.m_CursorPos; }

  /** The function manager the dialog lists (ScGlobal::GetStarCalcFunctionMgr). */
  GetFunctionMgr(): ScFunctionMgr { return this.mpFunctionMgr; }
}
