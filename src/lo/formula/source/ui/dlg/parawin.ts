// SPDX-License-Identifier: MPL-2.0
// @upstream formula/source/ui/dlg/parawin.hxx reduced
// @upstream formula/source/ui/dlg/parawin.cxx reduced
// ParaWin: the Function Wizard's arguments of the edited function: four argument inputs (name,
// fx button, edit) over the arguments, a slider when there are more than four, and the active
// argument's name and description. The web shell renders aArgInput and calls the handlers.
// Reduced: the inputs (ArgInput, ArgEdit) are plain records; the argument names' fonts are
// bOptional (light) or not (bold); there are no reference buttons (RefButton: references are
// typed or selected in the sheet), no focus chain between the edits (ArgEdit::Init) and no help
// ids; the links are callbacks.
import type { IFunctionDescription } from './FormulaHelper.ts';

export const NOT_FOUND = 0xffff;

// Formula token argument count is sal_uInt8, max 255, edit offset 254.
const kMaxArgCount = 255;
const kMaxArgOffset = kMaxArgCount - 1;

// include/formula/funcvarargs.h
const VAR_ARGS = 255;
const PAIRED_VAR_ARGS = VAR_ARGS + VAR_ARGS;

export const STR_OPTIONAL = '(optional)';
export const STR_REQUIRED = '(required)';

/** One of the four argument inputs (ArgInput): its label, whether it is optional, and its edit's text. */
export interface ArgInput {
  bVisible: boolean;
  aName: string;
  bOptional: boolean;
  aVal: string;
}

export class ParaWin {
  private pFuncDesc: IFunctionDescription | null = null;
  private nArgs = 0; // unsuppressed arguments, may be >= VAR_ARGS to indicate repeating parameters
  private nMaxArgs = 0; // max arguments, limited to supported number of arguments
  private aVisibleArgMapping: number[] = [];
  private readonly m_sOptional = STR_OPTIONAL;
  private readonly m_sRequired = STR_REQUIRED;

  private nEdFocus = NOT_FOUND;
  private nActiveLine = 0;

  readonly aArgInput: ArgInput[] = [0, 1, 2, 3].map(() => ({ bVisible: false, aName: '', bOptional: false, aVal: '' }));
  private aParaArray: string[] = [];

  /** The labels: the function's description (editdesc), the active argument's name and description. */
  maEditDesc = '';
  maArgName = '';
  maArgDesc = '';
  private readonly aDefaultString: string;

  /** The slider (m_xSlider): its position, and whether it is shown. */
  private mnSliderPos = 0;
  mbSliderVisible = false;

  aFxLink: () => void = () => {};
  aArgModifiedLink: () => void = () => {};

  constructor(aDefaultString = '') {
    this.aDefaultString = aDefaultString;
    this.maEditDesc = aDefaultString;
    this.nEdFocus = NOT_FOUND;
    this.nActiveLine = 0;
    this.ClearAll();
  }

  private UpdateArgDesc(nArg: number): void {
    if (nArg === NOT_FOUND) return;

    if (this.nMaxArgs > 4) nArg = nArg + this.GetSliderPos();

    if (this.nMaxArgs <= 0 || nArg >= this.nMaxArgs) return;

    let aArgDesc: string;
    let aArgName: string;

    this.SetArgumentDesc('');
    this.SetArgumentText('');

    const pFuncDesc = this.pFuncDesc!;
    if (this.nArgs < VAR_ARGS) {
      const nRealArg = nArg < this.aVisibleArgMapping.length ? this.aVisibleArgMapping[nArg]! : nArg;
      aArgDesc = pFuncDesc.getParameterDescription(nRealArg);
      aArgName = pFuncDesc.getParameterName(nRealArg) + ' ' + (pFuncDesc.isParameterOptional(nRealArg) ? this.m_sOptional : this.m_sRequired);
    } else if (this.nArgs < PAIRED_VAR_ARGS) {
      const nFix = this.nArgs - VAR_ARGS;
      const nPos = Math.min(nArg, nFix);
      const nRealArg = nPos < this.aVisibleArgMapping.length ? this.aVisibleArgMapping[nPos]! : this.aVisibleArgMapping[this.aVisibleArgMapping.length - 1]!;
      aArgDesc = pFuncDesc.getParameterDescription(nRealArg);
      aArgName = pFuncDesc.getParameterName(nRealArg);
      const nVarArgsStart = pFuncDesc.getVarArgsStart();
      if (nArg >= nVarArgsStart) aArgName += String(nArg - nVarArgsStart + 1);
      aArgName += ' ' + (nArg > nFix || pFuncDesc.isParameterOptional(nRealArg) ? this.m_sOptional : this.m_sRequired);
    } else {
      const nFix = this.nArgs - PAIRED_VAR_ARGS;
      let nPos: number;
      if (nArg < nFix) nPos = nArg;
      else nPos = nFix + ((nArg - nFix) % 2);
      const nRealArg = nPos < this.aVisibleArgMapping.length ? this.aVisibleArgMapping[nPos]! : this.aVisibleArgMapping[this.aVisibleArgMapping.length - 1]!;
      aArgDesc = pFuncDesc.getParameterDescription(nRealArg);
      aArgName = pFuncDesc.getParameterName(nRealArg);
      const nVarArgsStart = pFuncDesc.getVarArgsStart();
      if (nArg >= nVarArgsStart) {
        const nShifted = pFuncDesc.getFunctionName().toUpperCase() === 'LET' ? Math.trunc(nPos / 2) : 0;
        aArgName += String(Math.trunc((nArg - nVarArgsStart) / 2) + 1 + nShifted);
      }
      aArgName += ' ' + (nArg > nFix + 1 || pFuncDesc.isParameterOptional(nRealArg) ? this.m_sOptional : this.m_sRequired);
    }

    this.SetArgumentDesc(aArgDesc);
    this.SetArgumentText(aArgName);
  }

  private UpdateArgInput(nOffset: number, i: number): void {
    const nArg = nOffset + i;
    if (nArg > kMaxArgOffset) return;

    const pFuncDesc = this.pFuncDesc!;
    if (this.nArgs < VAR_ARGS) {
      if (nArg < this.nMaxArgs) {
        const nRealArg = this.aVisibleArgMapping[nArg]!;
        this.SetArgNameFont(i, pFuncDesc.isParameterOptional(nRealArg));
        this.SetArgName(i, pFuncDesc.getParameterName(nRealArg));
      }
    } else if (this.nArgs < PAIRED_VAR_ARGS) {
      const nFix = this.nArgs - VAR_ARGS;
      const nPos = Math.min(nArg, nFix);
      const nRealArg = nPos < this.aVisibleArgMapping.length ? this.aVisibleArgMapping[nPos]! : this.aVisibleArgMapping[this.aVisibleArgMapping.length - 1]!;
      this.SetArgNameFont(i, nArg > nFix || pFuncDesc.isParameterOptional(nRealArg));
      const nVarArgsStart = pFuncDesc.getVarArgsStart();
      if (nArg >= nVarArgsStart) {
        const aArgName = pFuncDesc.getParameterName(nRealArg) + String(nArg - nVarArgsStart + 1);
        this.SetArgName(i, aArgName);
      } else this.SetArgName(i, pFuncDesc.getParameterName(nRealArg));
    } else {
      const nFix = this.nArgs - PAIRED_VAR_ARGS;
      let nPos: number;
      if (nArg < nFix) nPos = nArg;
      else nPos = nFix + ((nArg - nFix) % 2);
      const nRealArg = nPos < this.aVisibleArgMapping.length ? this.aVisibleArgMapping[nPos]! : this.aVisibleArgMapping[this.aVisibleArgMapping.length - 1]!;
      this.SetArgNameFont(i, nArg > nFix + 1 || pFuncDesc.isParameterOptional(nRealArg));
      const nVarArgsStart = pFuncDesc.getVarArgsStart();
      if (nArg >= nVarArgsStart) {
        const nShifted = pFuncDesc.getFunctionName().toUpperCase() === 'LET' ? Math.trunc(nPos / 2) : 0;
        const aArgName = pFuncDesc.getParameterName(nRealArg) + String(Math.trunc((nArg - nVarArgsStart) / 2) + 1 + nShifted);
        this.SetArgName(i, aArgName);
      } else this.SetArgName(i, pFuncDesc.getParameterName(nRealArg));
    }
    if (nArg < this.nMaxArgs) this.aArgInput[i]!.aVal = this.aParaArray[nArg]!;
  }

  SetActiveLine(no: number): void {
    if (no >= this.nMaxArgs) return;

    let nOffset = this.GetSliderPos();
    this.nActiveLine = no;
    const nNewEdPos = this.nActiveLine - nOffset;
    if (nNewEdPos < 0 || nNewEdPos > 3) {
      nOffset += nNewEdPos;
      this.SetSliderPos(nOffset);
      nOffset = this.GetSliderPos();
    }
    this.nEdFocus = no - nOffset;
    this.UpdateArgDesc(this.nEdFocus);
  }

  GetActiveLine(): number { return this.nActiveLine; }

  /** The input that has the focus (nEdFocus), or NOT_FOUND. */
  GetEdFocus(): number { return this.nEdFocus; }

  GetArgument(no: number): string {
    let aStr = '';
    if (no < this.aParaArray.length) {
      aStr = this.aParaArray[no]!;
      if (no === this.nActiveLine && aStr === '') aStr += ' ';
    }
    return aStr;
  }

  GetActiveArgName(): string {
    let aStr = '';
    if (this.nMaxArgs > 0 && this.nEdFocus !== NOT_FOUND) aStr = this.aArgInput[this.nEdFocus]!.aName;
    return aStr;
  }

  SetArgument(no: number, aString: string): void {
    if (no < this.aParaArray.length) this.aParaArray[no] = aString.replace(/^ +/, '');
  }

  SetFunctionDesc(pFDesc: IFunctionDescription | null): void {
    this.pFuncDesc = pFDesc;

    this.SetArgumentDesc('');
    this.SetArgumentText('');
    this.SetEditDesc('');
    this.nMaxArgs = this.nArgs = 0;
    if (this.pFuncDesc !== null) {
      if (this.pFuncDesc.getDescription() !== '') this.SetEditDesc(this.pFuncDesc.getDescription());
      else this.SetEditDesc(this.aDefaultString);
      this.nArgs = this.pFuncDesc.getSuppressedArgumentCount();
      this.nMaxArgs = Math.min(this.nArgs, kMaxArgCount);
      const nVarArgsLimit = this.pFuncDesc.getVarArgsLimit();
      if (nVarArgsLimit) this.nMaxArgs = Math.min(nVarArgsLimit, this.nMaxArgs);
      (this.pFuncDesc as IFunctionDescription & { fillVisibleArgumentMapping?(a: number[]): void }).fillVisibleArgumentMapping?.(this.aVisibleArgMapping);
      this.mbSliderVisible = false;
      this.SetActiveLine(0);
    } else this.nActiveLine = 0;
  }

  private SetArgumentText(aText: string): void { this.maArgName = aText; }
  private SetArgumentDesc(aText: string): void { this.maArgDesc = aText; }
  private SetEditDesc(aText: string): void { this.maEditDesc = aText; }
  private SetArgName(no: number, aText: string): void { this.aArgInput[no]!.aName = aText; }
  private SetArgNameFont(no: number, bOptional: boolean): void { this.aArgInput[no]!.bOptional = bOptional; }

  SetEdFocus(): void {
    this.UpdateArgDesc(0);
    if (this.aParaArray.length) this.nEdFocus = 0; // (GrabFocus)
  }

  ClearAll(): void {
    this.SetFunctionDesc(null);
    this.SetArgumentOffset(0);
  }

  SetArgumentOffset(nOffset: number): void {
    this.aParaArray = [];
    this.mnSliderPos = 0;

    this.aParaArray.length = this.nMaxArgs;
    this.aParaArray.fill('');

    if (this.nMaxArgs > 0) {
      for (let i = 0; i < 4 && i < this.nMaxArgs; i++) this.aArgInput[i]!.aVal = '';
    }

    this.UpdateParas();

    if (this.nMaxArgs < 5) this.mbSliderVisible = false;
    else {
      this.mnSliderPos = nOffset;
      this.mbSliderVisible = true;
    }
  }

  UpdateParas(): void {
    let i: number;
    const nOffset = this.GetSliderPos();

    if (this.nMaxArgs > 0) {
      for (i = 0; i < this.nMaxArgs && i < 4; i++) {
        this.UpdateArgInput(nOffset, i);
        this.aArgInput[i]!.bVisible = true;
      }
    }

    for (i = this.nMaxArgs; i < 4; i++) this.aArgInput[i]!.bVisible = false;
  }

  GetSliderPos(): number { return this.mnSliderPos; }

  /** The slider's range: from 0 to nMaxArgs - 4. */
  GetSliderMax(): number { return Math.max(0, this.nMaxArgs - 4); }

  private SetSliderPos(nSliderPos: number): void {
    const nOffset = this.GetSliderPos();

    if (this.mbSliderVisible && nOffset !== nSliderPos) {
      this.mnSliderPos = Math.max(0, Math.min(nSliderPos, this.GetSliderMax()));
      for (let i = 0; i < 4; i++) this.UpdateArgInput(this.mnSliderPos, i);
    }
  }

  /** ScrollHdl: the slider moved. */
  SliderMoved(nPos: number): void {
    this.mnSliderPos = Math.max(0, Math.min(nPos, this.GetSliderMax()));
    const nOffset = this.GetSliderPos();

    for (let i = 0; i < 4; i++) this.UpdateArgInput(nOffset, i);
    if (this.nEdFocus !== NOT_FOUND) {
      this.UpdateArgDesc(this.nEdFocus);
      this.nActiveLine = this.nEdFocus + nOffset;
      this.ArgumentModified();
    }
  }

  private ArgumentModified(): void {
    this.aArgModifiedLink();
  }

  /** GetFxHdl: the fx button of input nPos. */
  GetFxHdl(nPos: number): void {
    const nOffset = this.GetSliderPos();
    this.nEdFocus = nPos;

    if (this.nEdFocus !== NOT_FOUND) {
      this.nActiveLine = this.nEdFocus + nOffset;
      this.aFxLink();
    }
  }

  /** GetEdFocusHdl: input nPos got the focus. */
  GetEdFocusHdl(nPos: number): void {
    const nOffset = this.GetSliderPos();
    this.nEdFocus = nPos;

    if (this.nEdFocus !== NOT_FOUND) {
      this.UpdateArgDesc(this.nEdFocus);
      this.nActiveLine = this.nEdFocus + nOffset;
      this.ArgumentModified();
    }
  }

  /** ModifyHdl: input nPos's text changed to aVal. */
  ModifyHdl(nPos: number, aVal: string): void {
    const nOffset = this.GetSliderPos();
    this.nEdFocus = nPos;
    this.aArgInput[nPos]!.aVal = aVal;
    if (this.nEdFocus !== NOT_FOUND) {
      const nPara = this.nEdFocus + nOffset;
      if (nPara < this.aParaArray.length) this.aParaArray[nPara] = this.aArgInput[this.nEdFocus]!.aVal;
      this.UpdateArgDesc(this.nEdFocus);
      this.nActiveLine = nPara;
    }

    this.ArgumentModified();
  }
}
