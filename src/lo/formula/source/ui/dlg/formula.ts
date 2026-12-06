// SPDX-License-Identifier: MPL-2.0
// @upstream include/formula/formula.hxx reduced
// @upstream include/formula/formdata.hxx faithful
// @upstream include/formula/IFunctionDescription.hxx reduced
// @upstream formula/source/ui/dlg/formula.cxx reduced
// The Function Wizard (FormulaDlg_Impl, FormEditData): the Functions and Structure tabs, the
// edited function's arguments (ParaWin), its result and the formula's, the formula edit and the
// buttons. The web shell renders the fields below and calls the handlers; the application side is
// IFormulaEditorHelper (ScFormulaDlg). Reduced: no widgets: the formula edit (m_xMEdit) is its text
// and selection, the labels and buttons are fields; the UNO formula parser and op-code mapper are
// replaced by the helper's parseFormula and printFormula on the port's token arrays (no token
// map; function op-codes are the tokens' IsFunction); there is no reference input mode (RefEdit,
// RefButton, RefInputStartBefore/After, RefInputDoneAfter, UpdateParaWin, SetEdSelection: the
// sheet's selection is not taken over while the dialog is open), no help ids and no title switch;
// values are always calculated (no Application::AnyInput check).
import { FormulaHelper, type IFunctionDescription } from './FormulaHelper.ts';
import { FuncPage, FAVOURITES_CATEGORY, type IFunctionManagerFull } from './funcpage.ts';
import { ParaWin } from './parawin.ts';
import { StructPage, StructType, type StructEntry } from './structpg.ts';
import { FormulaCompiler } from '../../core/api/FormulaCompiler.ts';
import { FormulaTokenArrayPlainIterator, ParamClass, svDoubleRef, svExternalDoubleRef, type FormulaToken, type FormulaTokenArray } from '../../core/api/token.ts';
import {
  ocAdd, ocAmpersand, ocBad, ocClose, ocMul, ocOpen, ocPush, ocSpaces, ocWhitespace,
  SC_OPCODE_START_BIN_OP, SC_OPCODE_START_UN_OP, SC_OPCODE_STOP_BIN_OP, SC_OPCODE_STOP_UN_OP,
} from '../../../../include/formula/opcode.ts';

export const STR_TITLE1 = 'Function Wizard';
export const STR_TITLE2 = 'Function Wizard  -';

const NOT_FOUND = 0xffff;
const SAL_MAX_INT32 = 0x7fffffff;

export const FormulaDlgMode = { Formula: 0, Edit: 1 } as const;
export type FormulaDlgMode = (typeof FormulaDlgMode)[keyof typeof FormulaDlgMode];

export class FormEditData {
  private nMode: FormulaDlgMode = FormulaDlgMode.Formula; // enum
  private nFStart = 0;
  private nOffset = 0;
  private aUndoStr = '';
  private bMatrix = false;
  private aSelection: [number, number] = [0, 0];

  constructor() { this.Reset(); }

  SaveValues(): void { this.Reset(); }
  Reset(): void {
    this.nMode = FormulaDlgMode.Formula;
    this.nFStart = 0;
    this.nOffset = 0;
    this.bMatrix = false;
    this.aSelection = [0, 0];
    this.aUndoStr = '';
  }

  GetMode(): FormulaDlgMode { return this.nMode; }
  GetFStart(): number { return this.nFStart; }
  GetOffset(): number { return this.nOffset; }
  GetUndoStr(): string { return this.aUndoStr; }
  GetMatrixFlag(): boolean { return this.bMatrix; }
  GetSelection(): [number, number] { return this.aSelection; }

  SetMode(nNew: FormulaDlgMode): void { this.nMode = nNew; }
  SetFStart(nNew: number): void { this.nFStart = nNew; }
  SetOffset(nNew: number): void { this.nOffset = nNew; }
  SetUndoStr(rNew: string): void { this.aUndoStr = rNew; }
  SetMatrixFlag(bNew: boolean): void { this.bMatrix = bNew; }
  SetSelection(aSel: [number, number]): void { this.aSelection = aSel; }
}

/** The application side of the Function Wizard (formula::IFormulaEditorHelper). */
export interface IFormulaEditorHelper {
  /** The result of an expression, or null when it cannot be calculated. */
  calculateValue(rStrExp: string, bMatrixFormula: boolean): string | null;
  getFormEditData(): FormEditData | null;
  getCurrentFormula(): string;
  /** Replaces the selection of the input with the text (which becomes the selection). */
  setCurrentFormula(sReplacement: string): void;
  setSelection(nStart: number, nEnd: number): void;
  getSelection(): [number, number];
  getFunctionManager(): IFunctionManagerFull;
  insertEntryToLRUList(pDesc: IFunctionDescription | null): void;
  insertOrEraseFavouritesListEntry(pDesc: IFunctionDescription, bInsert: boolean): void;
  showReference(rFormula: string): void;
  /** OK or Cancel: hands the formula to the application (SID_INS_FUNCTION). */
  dispatch(bOK: boolean, bMatrixChecked: boolean): void;
  switchBack(): void;
  deleteFormData(): void;
  doClose(bOk: boolean): void;
  /** XFormulaParser::parseFormula and convertToTokenArray: the formula's tokens (no RPN yet). */
  parseFormula(rFormula: string): FormulaTokenArray;
  /** XFormulaParser::printFormula of tokens. */
  printFormula(aTokens: readonly FormulaToken[]): string;
  /** createCompiler(...)->CompileTokenArray, with the dialog's flags (UpdateTokenArray). */
  compileTokenArray(rArray: FormulaTokenArray, bMatrixFlag: boolean): void;
  /** getCompiler()->GetForceArrayParameter */
  getForceArrayParameter(pToken: FormulaToken, nParam: number): ParamClass;
}

export class FormulaDlg_Impl {
  private m_aTokenList: FormulaToken[] = [];
  private m_pTokenArray: FormulaTokenArray | null = null;
  private m_oTokenArrayIterator: FormulaTokenArrayPlainIterator | null = null;

  private readonly m_pHelper: IFormulaEditorHelper;

  private m_aOldFormula = '';
  private m_bStructUpdate = true;
  private m_bUserMatrixFlag = false;

  readonly m_aTitle1 = STR_TITLE1;
  readonly m_aTitle2 = STR_TITLE2;
  readonly m_aFormulaHelper: FormulaHelper;

  private m_bMakingTree = false; // in method of constructing tree

  private m_bEditFlag = false;
  private m_pFuncDesc: IFunctionDescription | null = null;
  private m_nArgs = 0;
  private m_aArguments: string[] = [];
  private m_aFuncSel: [number, number] = [0, 0];

  private m_nFuncExpStart = 0; // current formula position for treeview results

  private m_nSelectionStart = -1;
  private m_nSelectionEnd = -1;

  /** The widgets as their state. */
  private m_aCurrentPage: 'functiontab' | 'structtab' = 'functiontab';
  /** The notebook's current page (set_current_page); the Functions page is visible on its tab. */
  get m_xTabCtrl(): 'functiontab' | 'structtab' { return this.m_aCurrentPage; }
  set m_xTabCtrl(aPage: 'functiontab' | 'structtab') {
    this.m_aCurrentPage = aPage;
    if (this.m_xFuncPage) this.m_xFuncPage.mbVisible = aPage === 'functiontab';
  }
  m_bParaWinBoxVisible = false;
  readonly m_xParaWin: ParaWin;
  m_aFtHeadLine = '';
  m_bFtHeadLineVisible = true;
  m_aFtFuncName = '';
  m_aFtFuncDesc = '';
  m_bBtnFavoritesVisible = false;
  m_bBtnFavoritesSensitive = true;
  m_bBtnFavoritesFull = false;
  m_aFtEditName = '';
  m_bFtEditNameVisible = false;
  m_aWndResult = '';
  m_aWndFormResult = '';
  /** The formula edit (m_xMEdit): its text and selection. */
  m_aMEdit = '';
  m_nMEditSelStart = 0;
  m_nMEditSelEnd = 0;
  m_bBtnMatrixActive = false;
  m_bBtnMatrixSensitive = true;
  m_bBtnBackwardSensitive = true;
  m_bBtnForwardSensitive = true;
  m_bOkSensitive = true;
  readonly m_xFuncPage: FuncPage;
  readonly m_xStructPage: StructPage;

  constructor(_pHelper: IFormulaEditorHelper) {
    this.m_pHelper = _pHelper;
    this.m_aFormulaHelper = new FormulaHelper(_pHelper.getFunctionManager());

    this.m_xParaWin = new ParaWin();
    this.m_bParaWinBoxVisible = false;
    this.m_bFtEditNameVisible = false;

    this.m_bEditFlag = false;
    this.m_bStructUpdate = true;
    this.m_xParaWin.aArgModifiedLink = () => this.ModifyHdl();
    this.m_xParaWin.aFxLink = () => this.FxHdl();

    this.m_xFuncPage = new FuncPage(_pHelper.getFunctionManager());
    this.m_xStructPage = new StructPage();
    this.m_xTabCtrl = 'functiontab';

    this.m_bBtnFavoritesVisible = false;

    this.m_xFuncPage.aDoubleClickLink = () => this.DblClkHdl();
    this.m_xFuncPage.aSelectionLink = () => this.FuncSelHdl();
  }

  /** The formula edit's selection, in order (get_selection_bounds and swap). */
  private getMEditSelection(): [number, number] {
    return [Math.min(this.m_nMEditSelStart, this.m_nMEditSelEnd), Math.max(this.m_nMEditSelStart, this.m_nMEditSelEnd)];
  }

  private selectMEdit(nStart: number, nEnd: number): void {
    this.m_nMEditSelStart = Math.max(0, Math.min(nStart, this.m_aMEdit.length));
    this.m_nMEditSelEnd = Math.max(0, Math.min(nEnd, this.m_aMEdit.length));
  }

  StoreFormEditData(pData: FormEditData | null): void {
    if (!pData) // it won't be destroyed via Close
      return;

    const [nStartPos, nEndPos] = this.getMEditSelection();

    pData.SetFStart(nStartPos);
    pData.SetSelection([nStartPos, nEndPos]);

    if (this.m_xTabCtrl === 'functiontab') pData.SetMode(FormulaDlgMode.Formula);
    else pData.SetMode(FormulaDlgMode.Edit);
    pData.SetUndoStr(this.m_aMEdit);
    pData.SetMatrixFlag(this.m_bBtnMatrixActive);
  }

  private DeleteArgs(): void {
    this.m_aArguments = [];
    this.m_nArgs = 0;
  }

  private GetFunctionPos(nPos: number): number {
    if (!this.m_aTokenList.length) return SAL_MAX_INT32;

    const sep = this.m_pHelper.getFunctionManager().getSingleToken('eSep');

    let nFuncPos = SAL_MAX_INT32;
    const aFormString = this.m_aMEdit.toUpperCase();

    const aTokens = this.m_aTokenList;
    let bFlag = false;
    let nTokPos = 1;
    let nOldTokPos = 1;
    let nPrevFuncPos = 1;
    let nBracketCount = 0;
    for (let i = 0; i < aTokens.length; i++) {
      const pIter = aTokens[i]!;
      const eOp = pIter.GetOpCode();
      const aString = this.m_pHelper.printFormula([pIter]);
      const pNextToken = aTokens[i + 1] ?? null;

      if (!this.m_bUserMatrixFlag && FormulaCompiler.IsMatrixFunction(eOp)) {
        this.m_bBtnMatrixActive = true;
      }

      if (eOp === ocPush || eOp === ocSpaces || eOp === ocWhitespace) {
        const n1 = nTokPos < 0 ? -1 : aFormString.indexOf(sep, nTokPos);
        const n2 = nTokPos < 0 ? -1 : aFormString.indexOf(')', nTokPos);
        const nXXX = nTokPos;
        if (n1 < n2 && n1 !== -1) {
          nTokPos = n1;
        } else {
          nTokPos = n2;
        }
        if (pNextToken) {
          const a2String = this.m_pHelper.printFormula([pNextToken]);
          const n3 = nXXX < 0 ? -1 : aFormString.indexOf(a2String, nXXX);
          if (n3 < nTokPos && n3 !== -1) nTokPos = n3;
        }
      } else {
        nTokPos = nTokPos + aString.length;
      }

      if (eOp === ocOpen) {
        nBracketCount++;
        bFlag = true;
      } else if (eOp === ocClose) {
        nBracketCount--;
        bFlag = false;
        nFuncPos = nPrevFuncPos;
      }
      const bIsFunction = pIter.IsFunction();

      if (bIsFunction && ocSpaces !== eOp && ocWhitespace !== eOp) {
        nPrevFuncPos = nFuncPos;
        nFuncPos = nOldTokPos;
      }

      if (nOldTokPos <= nPos && nPos < nTokPos) {
        if (!bIsFunction) {
          if (nBracketCount < 1) {
            nFuncPos = this.m_aMEdit.length;
          } else if (!bFlag) {
            nFuncPos = nPrevFuncPos;
          }
        }
        break;
      }

      nOldTokPos = nTokPos;
    } // while ( pIter != pEnd )

    return nFuncPos;
  }

  private CalcValue(rStrExp: string, bForceMatrixFormula = false): string | null {
    let rStrResult: string | null = '';

    if (rStrExp !== '') {
      // Only calculate the value when there isn't any more keyboard input:
      rStrResult = this.m_pHelper.calculateValue(rStrExp, bForceMatrixFormula || this.m_bBtnMatrixActive);
    }

    return rStrResult;
  }

  private UpdateValues(bForceRecalcStruct = false): void {
    // Take a force-array context into account. RPN creation propagated those
    // to tokens that are ref-counted so also available in the token array.
    let bForceArray = false;
    // Only necessary if it's not a matrix formula anyway and matrix evaluation
    // is supported, i.e. the button is visible.
    if (!this.m_bBtnMatrixActive && this.m_oTokenArrayIterator) {
      const nPos = this.m_aFuncSel[0];
      let aBuf = '';
      let pToken: FormulaToken | null = null;
      for (pToken = this.m_oTokenArrayIterator.First(); pToken; pToken = this.m_oTokenArrayIterator.Next()) {
        aBuf += this.m_pHelper.printFormula([pToken]);
        if (nPos < aBuf.length) break;
      }
      if (pToken && nPos < aBuf.length) bForceArray = pToken.IsInForceArray();
    }

    let aStrResult: string | null;
    if (this.m_pFuncDesc && (aStrResult = this.CalcValue(this.m_pFuncDesc.getFormula(this.m_aArguments), bForceArray)) !== null) this.m_aWndResult = aStrResult;

    if (this.m_bMakingTree) return;

    aStrResult = this.CalcValue(this.m_pHelper.getCurrentFormula());
    if (aStrResult !== null) this.m_aWndFormResult = aStrResult;
    else this.m_aWndFormResult = '';
    this.CalcStruct(this.m_aMEdit, bForceRecalcStruct);
  }

  private CalcStruct(rStrExp: string, bForceRecalcStruct = false): void {
    const nLength = rStrExp.length;

    if (!(rStrExp !== '' && (bForceRecalcStruct || this.m_aOldFormula !== rStrExp) && this.m_bStructUpdate)) return;

    this.m_xStructPage.ClearStruct();

    let aString = rStrExp;
    if (rStrExp[nLength - 1] === '(') {
      aString = aString.slice(0, nLength - 1);
    }

    aString = aString.replaceAll('\n', '');

    const aStrResult = this.CalcValue(aString);
    if (aStrResult !== null) this.m_aWndFormResult = aStrResult;

    this.UpdateTokenArray(aString);
    this.fillTree(this.m_xStructPage);

    this.m_aOldFormula = rStrExp;
    if (rStrExp[nLength - 1] === '(') this.UpdateTokenArray(rStrExp);
  }

  private MakeTree(_pTree: StructPage, pParent: StructEntry | null, pFuncToken: FormulaToken | null, _pToken: FormulaToken | null, Count: number): void {
    if (_pToken === null || Count <= 0) return;

    const nParas = _pToken.GetParamCount();
    const eOp = _pToken.GetOpCode();

    const aResult = this.m_pHelper.printFormula([_pToken]);

    if (nParas > 0 || (nParas === 0 && _pToken.IsFunction())) {
      let pEntry: StructEntry;

      let bCalcSubformula = false;
      const aTest = _pTree.GetEntryText(pParent);

      if (aTest === aResult && (eOp === ocAdd || eOp === ocMul || eOp === ocAmpersand)) {
        pEntry = pParent!;
      } else {
        if (eOp === ocBad) {
          pEntry = _pTree.InsertEntry(aResult, pParent, StructType.Error, 0, _pToken);
        } else if (!((SC_OPCODE_START_BIN_OP <= eOp && eOp < SC_OPCODE_STOP_BIN_OP) || (SC_OPCODE_START_UN_OP <= eOp && eOp < SC_OPCODE_STOP_UN_OP))) {
          // Not a binary or unary operator.
          bCalcSubformula = true;
          pEntry = _pTree.InsertEntry(aResult, pParent, StructType.Folder, 0, _pToken);
        } else {
          /* TODO: question remains, why not sub calculate operators? */
          pEntry = _pTree.InsertEntry(aResult, pParent, StructType.Folder, 0, _pToken);
        }
      }

      this.MakeTree(_pTree, pEntry, _pToken, this.m_oTokenArrayIterator!.PrevRPN(), nParas);

      if (bCalcSubformula) {
        let aFormula: string;

        if (!this.m_bMakingTree) {
          // gets the last subformula result
          this.m_bMakingTree = true;
          aFormula = this.GetPrevFuncExpression(true);
        } else {
          // gets subsequent subformula results (from the back)
          aFormula = this.GetPrevFuncExpression(false);
        }

        const aStr = this.CalcValue(aFormula, _pToken.IsInForceArray());
        if (aStr !== null) this.m_aWndResult = aStr;
        _pTree.SetEntryText(pEntry, aResult + ' = ' + this.m_aWndResult);
      }

      --Count;
      this.m_oTokenArrayIterator!.NextRPN(); /* TODO: what's this to be? ThisRPN()? */
      this.MakeTree(_pTree, pParent, _pToken, this.m_oTokenArrayIterator!.PrevRPN(), Count);
    } else {
      if (eOp === ocBad) {
        _pTree.InsertEntry(aResult, pParent, StructType.Error, 0, _pToken);
      } else if (eOp === ocPush) {
        // Interpret range reference in matrix context to resolve
        // as array elements. Depending on parameter classification
        // a scalar value (non-array context) is calculated first.
        let aUnforcedResult = '';
        const bForceMatrix = !this.m_bBtnMatrixActive && (_pToken.GetType() === svDoubleRef || _pToken.GetType() === svExternalDoubleRef);
        if (bForceMatrix && pFuncToken) {
          let eParamClass: ParamClass = ParamClass.Reference;
          if (pFuncToken.IsInForceArray()) eParamClass = ParamClass.ForceArray;
          else eParamClass = this.m_pHelper.getForceArrayParameter(pFuncToken, Count - 1);
          switch (eParamClass) {
            case ParamClass.Unknown:
            case ParamClass.Bounds:
            case ParamClass.Value: {
              const r = this.CalcValue('=' + aResult, false);
              if (r !== null && r !== aResult) aUnforcedResult = r + '  ';
              else aUnforcedResult = '';
              break;
            }
            default:
              // nothing, only as array/matrix
              break;
          }
        }
        const aCellResult = this.CalcValue('=' + aResult, bForceMatrix);
        if (aCellResult !== null && aCellResult !== aResult) {
          // Cell is a formula, print subformula.
          // With scalar values prints "A1:A3 = 2 {1;2;3}"
          _pTree.InsertEntry(aResult + ' = ' + aUnforcedResult + aCellResult, pParent, StructType.End, 0, _pToken);
        } else _pTree.InsertEntry(aResult, pParent, StructType.End, 0, _pToken);
      } else {
        _pTree.InsertEntry(aResult, pParent, StructType.End, 0, _pToken);
      }
      --Count;
      this.MakeTree(_pTree, pParent, _pToken, this.m_oTokenArrayIterator!.PrevRPN(), Count);
    }
  }

  private fillTree(_pTree: StructPage): void {
    const pToken = this.m_oTokenArrayIterator!.LastRPN();

    if (pToken !== null) {
      this.MakeTree(_pTree, null, null, pToken, 1);
      this.m_bMakingTree = false;
    }
  }

  private UpdateTokenArray(rStrExp: string): void {
    this.m_pTokenArray = this.m_pHelper.parseFormula(rStrExp);
    this.m_aTokenList = [...this.m_pTokenArray.GetArray()];
    this.m_oTokenArrayIterator = new FormulaTokenArrayPlainIterator(this.m_pTokenArray);

    // #i101512# Disable special handling of jump commands.
    this.m_pHelper.compileTokenArray(this.m_pTokenArray, this.m_bUserMatrixFlag);
  }

  private FillDialog(bFlag = true): void {
    const r = { bNext: true, bPrev: true };
    if (bFlag) this.FillControls(r);
    this.FillListboxes();
    if (bFlag) {
      this.m_bBtnBackwardSensitive = r.bPrev;
      this.m_bBtnForwardSensitive = r.bNext;
    }

    const aStrResult = this.CalcValue(this.m_pHelper.getCurrentFormula());
    if (aStrResult !== null) this.m_aWndFormResult = aStrResult;
    else this.m_aWndFormResult = '';
  }

  private FillListboxes(): void {
    //  Switch between the "Pages"
    const pData = this.m_pHelper.getFormEditData();
    //  1. Page: select function
    if (this.m_pFuncDesc && this.m_pFuncDesc.getCategory()) {
      // We'll never have more than int32 max categories so this is safe ...
      // Category listbox holds additional entries for Last Used and All, so
      // the offset should be two but hard coded numbers are ugly...
      const nCategoryOffset = this.m_xFuncPage.GetCategoryEntryCount() - this.m_aFormulaHelper.GetCategoryCount();
      if (this.m_xFuncPage.GetCategory() !== this.m_pFuncDesc.getCategory()!.getNumber() + nCategoryOffset) this.m_xFuncPage.SetCategory(this.m_pFuncDesc.getCategory()!.getNumber() + nCategoryOffset);

      const nPos = this.m_xFuncPage.GetFuncPos(this.m_pFuncDesc);

      this.m_xFuncPage.SetFunction(nPos);
    } else if (pData) {
      // tdf#104487 - remember last used function category
      this.m_xFuncPage.SetCategory(FuncPage.GetRememeberdFunctionCategory());
      this.m_xFuncPage.SetFunction(-1);
    }
    this.FuncSelHdl();
  }

  private FillControls(r: { bNext: boolean; bPrev: boolean }): void {
    //  Switch between the "Pages"
    const pData = this.m_pHelper.getFormEditData();
    if (!pData) return;

    //  2. Page or Edit: show selected function

    const nFStart = pData.GetFStart();
    const aFormula = this.m_pHelper.getCurrentFormula() + ' )';

    this.DeleteArgs();
    const pOldFuncDesc = this.m_pFuncDesc;

    const aNext = this.m_aFormulaHelper.GetNextFunc(aFormula, false, nFStart, true, true);
    if (aNext.bFound) {
      const nNextFStart = aNext.rFStart;
      const nNextFEnd = aNext.pFEnd;
      this.m_pFuncDesc = aNext.ppFDesc;
      this.m_aArguments = aNext.pArgs;
      const bTestFlag = pOldFuncDesc !== this.m_pFuncDesc;
      if (bTestFlag) {
        this.m_bBtnFavoritesVisible = false;
        this.m_bFtHeadLineVisible = false;
        this.m_xParaWin.SetFunctionDesc(this.m_pFuncDesc);
        this.m_aFtEditName = this.m_pFuncDesc!.getFunctionName();
        this.m_bFtEditNameVisible = true;
        this.m_bParaWinBoxVisible = true;
      }

      const [nOldStart, nOldEnd] = this.m_pHelper.getSelection();
      if (nOldStart !== nNextFStart || nOldEnd !== nNextFEnd) {
        this.m_pHelper.setSelection(nNextFStart, nNextFEnd);
      }
      this.m_aFuncSel = [nNextFStart, nNextFEnd];

      if (!this.m_bEditFlag) this.m_aMEdit = this.m_pHelper.getCurrentFormula();
      const [PrivStart, PrivEnd] = this.m_pHelper.getSelection();
      if (!this.m_bEditFlag) this.selectMEdit(PrivStart, PrivEnd);

      this.m_nArgs = this.m_pFuncDesc!.getSuppressedArgumentCount();
      const nOffset = pData.GetOffset();

      //  Concatenate the Edit's for Focus-Control

      if (bTestFlag) this.m_xParaWin.SetArgumentOffset(nOffset);
      let nActiv = 0;
      let nArgPos = this.m_aFormulaHelper.GetArgStart(aFormula, nFStart, 0);

      const [nStartPos] = this.getMEditSelection();

      const nEditPos = nStartPos;
      let bFlag = false;

      for (let i = 0; i < this.m_nArgs && i < this.m_aArguments.length; i++) {
        const nLength = this.m_aArguments[i]!.length + 1;
        this.m_xParaWin.SetArgument(i, this.m_aArguments[i]!);
        if (nArgPos <= nEditPos && nEditPos < nArgPos + nLength) {
          nActiv = i;
          bFlag = true;
        }
        nArgPos = nArgPos + nLength;
      }
      this.m_xParaWin.UpdateParas();

      if (bFlag) {
        this.m_xParaWin.SetActiveLine(nActiv);
      }

      this.UpdateValues();
    } else {
      this.m_aFtEditName = '';
    }
    //  test if before/after are anymore functions

    let nTempStart = this.m_aFormulaHelper.GetArgStart(aFormula, nFStart, 0);
    r.bNext = this.m_aFormulaHelper.GetNextFunc(aFormula, false, nTempStart).bFound;

    const [nStartPos] = this.getMEditSelection();

    nTempStart = nStartPos;
    pData.SetFStart(nTempStart);
    r.bPrev = this.m_aFormulaHelper.GetNextFunc(aFormula, true, nTempStart).bFound;
  }

  private ClearAllParas(): void {
    this.DeleteArgs();
    this.m_pFuncDesc = null;
    this.m_xParaWin.ClearAll();
    this.m_aWndResult = '';
    this.m_aFtFuncName = '';
    this.FuncSelHdl();

    if (this.m_xFuncPage.mbVisible) {
      this.m_bFtEditNameVisible = false;
      this.m_bParaWinBoxVisible = false;

      this.m_bBtnForwardSensitive = true; //@new
      this.m_bBtnFavoritesVisible = true;
      this.m_bFtHeadLineVisible = true;
    }
  }

  private RepairFormula(aFormula: string): string {
    let aResult = '=';
    this.UpdateTokenArray(aFormula);

    if (this.m_aTokenList.length) {
      const sFormula = this.m_pHelper.printFormula(this.m_aTokenList);
      if (sFormula === '' || sFormula[0] !== '=') aResult += sFormula;
      else aResult = sFormula;
    }
    return aResult;
  }

  DoEnter(bOk: boolean): void {
    //  Accept input to the document or cancel
    if (bOk) {
      //  remove dummy arguments
      const aInputFormula = this.m_pHelper.getCurrentFormula();
      const aString = this.RepairFormula(this.m_aMEdit);
      this.m_pHelper.setSelection(0, aInputFormula.length);
      this.m_pHelper.setCurrentFormula(aString);
    }

    this.m_pHelper.switchBack();

    this.m_pHelper.dispatch(bOk, this.m_bBtnMatrixActive);
    //  Clear data
    this.m_pHelper.deleteFormData();

    //  Close dialog
    this.m_pHelper.doClose(bOk);
  }

  /** BtnHdl: Cancel, OK, Next or Back. */
  BtnHdl(rBtn: 'cancel' | 'ok' | 'next' | 'back'): void {
    if (rBtn === 'cancel') {
      this.DoEnter(false); // closes the Dialog
    } else if (rBtn === 'ok') {
      this.DoEnter(true); // closes the Dialog
    } else if (rBtn === 'next') {
      let pDesc: IFunctionDescription | null;
      const nSelFunc = this.m_xFuncPage.GetFunction();
      if (nSelFunc !== -1) pDesc = this.m_xFuncPage.GetFuncDesc();
      else {
        // Do not overwrite the selected formula expression, just edit the
        // unlisted function.
        this.m_pFuncDesc = pDesc = null;
      }

      if (pDesc === this.m_pFuncDesc || !this.m_xFuncPage.mbVisible) this.EditNextFunc(true);
      else {
        this.DblClkHdl(); //new
        this.m_bBtnForwardSensitive = false; //new
      }
    } else if (rBtn === 'back') {
      this.m_bEditFlag = false;
      this.m_bBtnForwardSensitive = true;
      this.EditNextFunc(false);
    }
  }

  FavToggleHdl(): void {
    const pDesc = this.m_xFuncPage.GetFuncDesc();
    if (!pDesc) return;

    if (this.m_xFuncPage.IsFavourite(this.m_xFuncPage.GetFuncIndex())) {
      this.m_pHelper.insertOrEraseFavouritesListEntry(pDesc, false);
      this.m_bBtnFavoritesFull = false;
    } else {
      this.m_pHelper.insertOrEraseFavouritesListEntry(pDesc, true);
      this.m_bBtnFavoritesFull = true;
    }
    this.m_xFuncPage.UpdateFavouritesList();
    if (this.m_xFuncPage.GetCategory() === FAVOURITES_CATEGORY) this.m_xFuncPage.UpdateFunctionList('');
  }

  //                          Functions for 1. Page

  // Handler for Listboxes

  private DblClkHdl(): void {
    //  ex-UpdateLRUList
    const pDesc = this.m_xFuncPage.GetFuncDesc();
    this.m_pHelper.insertEntryToLRUList(pDesc);

    const aFuncName = this.m_xFuncPage.GetSelFunctionName() + '()';
    this.m_pHelper.setCurrentFormula(aFuncName);
    // replace_selection
    let [nStartPos, nEndPos] = this.getMEditSelection();
    this.m_aMEdit = this.m_aMEdit.slice(0, nStartPos) + aFuncName + this.m_aMEdit.slice(nEndPos);
    this.selectMEdit(nStartPos + aFuncName.length, nStartPos + aFuncName.length);

    [nStartPos, nEndPos] = this.getMEditSelection();

    nEndPos = nEndPos - 1;
    this.selectMEdit(nStartPos, nEndPos);

    this.FormulaHdl();

    nStartPos = nEndPos;
    this.selectMEdit(nStartPos, nEndPos);

    if (this.m_nArgs === 0) {
      this.BtnHdl('back');
    }

    this.m_xParaWin.SetEdFocus();
    this.m_bBtnForwardSensitive = false; //@New
  }

  //                          Functions for right Page

  private SetData(nFStart: number, nNextFStart: number, nNextFEnd: number): [number, number] {
    // Notice and set new selection
    this.m_pHelper.getSelection();
    this.m_pHelper.setSelection(nNextFStart, nNextFEnd);
    if (!this.m_bEditFlag) this.m_aMEdit = this.m_pHelper.getCurrentFormula();

    const [PrivStart, PrivEnd] = this.m_pHelper.getSelection();
    if (!this.m_bEditFlag) {
      this.selectMEdit(PrivStart, PrivEnd);
      this.UpdateOldSel();
    }

    const pData = this.m_pHelper.getFormEditData()!;
    pData.SetFStart(nNextFStart);
    pData.SetOffset(0);

    this.FillDialog();
    void nFStart;
    return [PrivStart, PrivEnd];
  }

  private EditThisFunc(nFStart: number): void {
    const pData = this.m_pHelper.getFormEditData();
    if (!pData) return;

    const aFormula = this.m_pHelper.getCurrentFormula();

    if (nFStart === NOT_FOUND) {
      nFStart = pData.GetFStart();
    } else {
      pData.SetFStart(nFStart);
    }

    const r = this.m_aFormulaHelper.GetNextFunc(aFormula, false, nFStart);
    if (r.bFound) {
      const [PrivStart, PrivEnd] = this.SetData(nFStart, r.rFStart, r.pFEnd);
      this.m_pHelper.showReference(aFormula.slice(PrivStart, PrivEnd));
    } else {
      this.ClearAllParas();
    }
  }

  private EditNextFunc(bForward: boolean, nFStart = NOT_FOUND): boolean {
    const pData = this.m_pHelper.getFormEditData();
    if (!pData) return false;

    const aFormula = this.m_pHelper.getCurrentFormula();

    if (nFStart === NOT_FOUND) {
      nFStart = pData.GetFStart();
    } else {
      pData.SetFStart(nFStart);
    }

    let r: ReturnType<FormulaHelper['GetNextFunc']>;
    if (bForward) {
      const nNextFStart = this.m_aFormulaHelper.GetArgStart(aFormula, nFStart, 0);
      r = this.m_aFormulaHelper.GetNextFunc(aFormula, false, nNextFStart);
    } else {
      r = this.m_aFormulaHelper.GetNextFunc(aFormula, true, nFStart);
    }

    if (r.bFound) this.SetData(nFStart, r.rFStart, r.pFEnd);

    return r.bFound;
  }

  private GetPrevFuncExpression(bStartFromEnd: boolean): string {
    let aExpression = '';

    const aFormula = this.m_pHelper.getCurrentFormula();
    if (aFormula === '') return aExpression;

    if (bStartFromEnd || this.m_nFuncExpStart >= aFormula.length) this.m_nFuncExpStart = aFormula.length - 1;

    const r = this.m_aFormulaHelper.GetNextFunc(aFormula, true, this.m_nFuncExpStart);
    if (r.bFound) {
      aExpression = aFormula.slice(r.rFStart, r.pFEnd); // nFEnd is exclusive
      this.m_nFuncExpStart = r.rFStart;
    }

    return aExpression;
  }

  private SaveArg(nEd: number): void {
    if (nEd >= this.m_nArgs) return;

    while (this.m_aArguments.length <= nEd) this.m_aArguments.push('');
    for (let i = 0; i <= nEd; i++) {
      if (this.m_aArguments[i] === '') this.m_aArguments[i] = ' ';
    }
    if (this.m_xParaWin.GetArgument(nEd) !== '') this.m_aArguments[nEd] = this.m_xParaWin.GetArgument(nEd);

    let nClearPos = nEd + 1;
    for (let i = nEd + 1; i < this.m_nArgs && i < this.m_aArguments.length; i++) {
      if (this.m_xParaWin.GetArgument(i) !== '') {
        nClearPos = i + 1;
      }
    }

    for (let i = nClearPos; i < this.m_nArgs && i < this.m_aArguments.length; i++) {
      this.m_aArguments[i] = '';
    }
  }

  private FxHdl(): void {
    this.m_bBtnForwardSensitive = true; //@ In order to be able to input another function.
    this.m_xTabCtrl = 'functiontab';

    const aUndoStr = this.m_pHelper.getCurrentFormula(); // it will be added before a ";"
    const pData = this.m_pHelper.getFormEditData();
    if (!pData) return;

    const nArgNo = this.m_xParaWin.GetActiveLine();
    const nEdFocus = nArgNo;

    this.SaveArg(nArgNo);
    this.UpdateSelection();

    const nFormulaStrPos = pData.GetFStart();

    const aFormula = this.m_pHelper.getCurrentFormula();
    const n1 = this.m_aFormulaHelper.GetArgStart(aFormula, nFormulaStrPos, nEdFocus + pData.GetOffset());

    pData.SaveValues();
    pData.SetMode(FormulaDlgMode.Formula);
    pData.SetFStart(n1);
    pData.SetUndoStr(aUndoStr);
    this.ClearAllParas();

    this.FillDialog(false);
  }

  private ModifyHdl(): void {
    this.SaveArg(this.m_xParaWin.GetActiveLine());
    this.UpdateValues();

    this.UpdateSelection();
    this.CalcStruct(this.m_aMEdit);
  }

  /** FormulaHdl: the formula edit's text changed (set m_aMEdit and its selection first). */
  FormulaHdl(): void {
    const pData = this.m_pHelper.getFormEditData();
    if (!pData) return;

    this.m_bEditFlag = true;
    const aInputFormula = this.m_pHelper.getCurrentFormula();
    let aString = this.m_aMEdit;

    let [nStartPos, nEndPos] = this.getMEditSelection();

    if (aString === '') { // in case everything was cleared
      aString += '=';
      this.m_aMEdit = aString;
      nStartPos = 1;
      nEndPos = 1;
      this.selectMEdit(nStartPos, nEndPos);
    } else if (aString[0] !== '=') { // in case it's replaced
      aString = '=' + aString;
      this.m_aMEdit = aString;
      nStartPos += 1;
      nEndPos += 1;
      this.selectMEdit(nStartPos, nEndPos);
    }

    this.m_pHelper.setSelection(0, aInputFormula.length);
    this.m_pHelper.setCurrentFormula(aString);
    this.m_pHelper.setSelection(nStartPos, nEndPos);

    let nPos = nStartPos - 1;

    const aStrResult = this.CalcValue(this.m_pHelper.getCurrentFormula());
    if (aStrResult !== null) this.m_aWndFormResult = aStrResult;
    else this.m_aWndFormResult = '';
    this.CalcStruct(aString);

    nPos = this.GetFunctionPos(nPos);

    if (nPos < nStartPos - 1) {
      const nPos1 = aString.indexOf('(', nPos);
      this.EditNextFunc(false, nPos1);
    } else {
      this.ClearAllParas();
    }

    this.m_pHelper.setSelection(nStartPos, nEndPos);
    this.m_bEditFlag = false;
  }

  private FormulaCursor(): void {
    const pData = this.m_pHelper.getFormEditData();
    if (!pData) return;

    this.m_bEditFlag = true;

    const aString = this.m_aMEdit;

    let [nStartPos, nEndPos] = this.getMEditSelection();

    this.m_pHelper.setSelection(nStartPos, nEndPos);

    if (nStartPos === 0) {
      nStartPos = 1;
      this.selectMEdit(nStartPos, nEndPos);
    }
    if (nStartPos !== aString.length) {
      const nPos = nStartPos;

      let nFStart = this.GetFunctionPos(nPos - 1);

      if (nFStart < nPos) {
        const nPos1 = this.m_aFormulaHelper.GetFunctionEnd(aString, nFStart);

        if (nPos1 > nPos) {
          this.EditThisFunc(nFStart);
        } else {
          let n = nPos;
          let nCount = 1;
          while (n > 0) {
            if (aString[n] === ')') nCount++;
            else if (aString[n] === '(') nCount--;
            if (nCount === 0) break;
            n--;
          }
          if (nCount === 0) {
            nFStart = this.m_aFormulaHelper.GetFunctionStart(aString, n, true);
            this.EditThisFunc(nFStart);
          } else {
            this.ClearAllParas();
          }
        }
      } else {
        this.ClearAllParas();
      }
    }
    this.m_pHelper.setSelection(nStartPos, nEndPos);

    this.m_bEditFlag = false;
  }

  private UpdateOldSel(): void {
    [this.m_nSelectionStart, this.m_nSelectionEnd] = this.getMEditSelection();
  }

  /** FormulaCursorHdl: the formula edit's selection moved (set it first). */
  FormulaCursorHdl(): void {
    const [nStartPos, nEndPos] = this.getMEditSelection();

    if (nStartPos !== this.m_nSelectionStart || nEndPos !== this.m_nSelectionEnd) {
      this.m_nSelectionStart = nStartPos;
      this.m_nSelectionEnd = nEndPos;
      this.FormulaCursor();
    }
  }

  private UpdateSelection(): void {
    this.m_pHelper.setSelection(this.m_aFuncSel[0], this.m_aFuncSel[1]);
    if (this.m_pFuncDesc) {
      this.m_pHelper.setCurrentFormula(this.m_pFuncDesc.getFormula(this.m_aArguments));
      this.m_nArgs = this.m_pFuncDesc.getSuppressedArgumentCount();
    } else {
      this.m_pHelper.setCurrentFormula('');
      this.m_nArgs = 0;
    }

    this.m_aMEdit = this.m_pHelper.getCurrentFormula();
    const [PrivStart, PrivEnd] = this.m_pHelper.getSelection();
    this.m_aFuncSel = [PrivStart, PrivEnd];

    const aFormula = this.m_aMEdit;
    let nArgPos = this.m_aFormulaHelper.GetArgStart(aFormula, PrivStart, 0);

    let nPos = this.m_xParaWin.GetActiveLine();
    if (nPos >= this.m_aArguments.length) {
      nPos = this.m_aArguments.length;
      if (nPos) --nPos;
    }

    for (let i = 0; i < nPos; i++) {
      nArgPos += this.m_aArguments[i]!.length + 1;
    }
    const nLength = nPos < this.m_aArguments.length ? this.m_aArguments[nPos]!.length : 0;

    this.m_pHelper.setSelection(nArgPos, nArgPos + nLength);
    this.selectMEdit(nArgPos, nArgPos + nLength);
    this.UpdateOldSel();
  }

  Update(_sExp?: string): void {
    if (_sExp !== undefined) {
      this.CalcStruct(_sExp);
      this.FillDialog();
      this.FuncSelHdl();
      return;
    }
    const pData = this.m_pHelper.getFormEditData()!;
    const sExpression = this.m_aMEdit;
    this.m_aOldFormula = '';
    this.UpdateTokenArray(sExpression);
    this.FormulaCursor();
    this.CalcStruct(sExpression);
    if (pData.GetMode() === FormulaDlgMode.Formula) this.m_xTabCtrl = 'functiontab';
    else this.m_xTabCtrl = 'structtab';
    this.m_bBtnMatrixActive = pData.GetMatrixFlag();
  }

  SetMeText(_sText: string, PrivStart?: number, PrivEnd?: number, bMatrix = false, _bSelect = false, _bUpdate = false): FormulaDlgMode {
    if (PrivStart === undefined || PrivEnd === undefined) {
      const pData = this.m_pHelper.getFormEditData()!;
      this.m_aMEdit = _sText;
      const aSelection = pData.GetSelection();
      this.selectMEdit(aSelection[0], aSelection[1]);
      this.UpdateOldSel();
      return FormulaDlgMode.Formula;
    }
    let eMode: FormulaDlgMode = FormulaDlgMode.Formula;
    if (!this.m_bEditFlag) this.m_aMEdit = _sText;

    if (_bSelect || !this.m_bEditFlag) this.selectMEdit(PrivStart, PrivEnd);
    if (_bUpdate) {
      this.UpdateOldSel();
      const [nStartPos, nEndPos] = this.getMEditSelection();
      this.m_pHelper.showReference(this.m_aMEdit.slice(nStartPos, nEndPos));
      eMode = FormulaDlgMode.Edit;

      this.m_bBtnMatrixActive = bMatrix;
    } // if ( _bUpdate )
    return eMode;
  }

  /** CheckMatrix: aFormula without its braces, when it is an array formula. */
  CheckMatrix(aFormula: string): { bMatrix: boolean; aFormula: string } {
    const nLen = aFormula.length;
    const bMatrix = nLen > 3 // Matrix-Formula
      && aFormula[0] === '{'
      && aFormula[1] === '='
      && aFormula[nLen - 1] === '}';
    if (bMatrix) {
      aFormula = aFormula.slice(1, aFormula.length - 1);
      this.m_bBtnMatrixActive = bMatrix;
      this.m_bBtnMatrixSensitive = false;
    } // if ( bMatrix )

    this.m_xTabCtrl = 'structtab';
    return { bMatrix, aFormula };
  }

  /** MatrixHdl: the Array check box was toggled (set m_bBtnMatrixActive first). */
  MatrixHdl(): void {
    this.m_bUserMatrixFlag = true;
    this.UpdateValues(true);
  }

  FuncSelHdl(): void {
    const pDesc = this.m_xFuncPage.GetFuncDesc();
    const nFIndex = this.m_xFuncPage.GetFuncIndex();

    this.m_bBtnFavoritesSensitive = true;
    if (pDesc) {
      if (pDesc !== this.m_pFuncDesc) this.m_bBtnForwardSensitive = true; //new

      const aSig = pDesc.getSignature();
      this.m_aFtHeadLine = pDesc.getFunctionName();
      this.m_aFtFuncName = aSig;
      this.m_aFtFuncDesc = pDesc.getDescription();

      this.m_bBtnFavoritesFull = this.m_xFuncPage.IsFavourite(nFIndex);
    } else {
      this.m_aFtHeadLine = '';
      this.m_aFtFuncName = '';
      this.m_aFtFuncDesc = '';
    }

    this.m_bBtnFavoritesVisible = this.m_bFtHeadLineVisible && this.m_aFtHeadLine !== '';
    this.m_bBtnFavoritesSensitive = nFIndex !== 0;
  }

  /** The current function's description (FormulaDlg::getCurrentFunctionDescription). */
  getCurrentFunctionDescription(): IFunctionDescription | null {
    return this.m_pFuncDesc;
  }

  disableOk(): void { this.m_bOkSensitive = false; }
}
