// SPDX-License-Identifier: MPL-2.0
// @upstream include/formula/formulahelper.hxx faithful
// @upstream formula/source/ui/dlg/FormulaHelper.cxx faithful
// FormulaHelper: finds the functions of a formula string, their ends and the starts of their
// arguments, for the Function Wizard. The function manager and descriptions are the structural
// parts of IFunctionManager and IFunctionDescription the helper uses (ScFunctionMgr, ScFuncDesc);
// OEmptyFunctionDescription is the null description below.

export type EToken = 'eOk' | 'eClose' | 'eSep' | 'eArrayOpen' | 'eArrayClose' | 'eTableRefOpen' | 'eTableRefClose';

/** The parts of formula::IFunctionDescription the Function Wizard uses. */
export interface IFunctionDescription {
  getFunctionName(): string;
  getCategory(): IFunctionCategory | null;
  getDescription(): string;
  getSuppressedArgumentCount(): number;
  getFormula(aArguments: readonly string[]): string;
  getSignature(): string;
  getHelpId(): string;
  isHidden(): boolean;
  getParameterCount(): number;
  getVarArgsStart(): number;
  getVarArgsLimit(): number;
  getParameterName(nPos: number): string;
  getParameterDescription(nPos: number): string;
  isParameterOptional(nPos: number): boolean;
}

export interface IFunctionCategory {
  getCount(): number;
  getFunction(nPos: number): IFunctionDescription | null;
  getNumber(): number;
  getName(): string;
}

export interface IFunctionManager {
  getCount(): number;
  getCategory(nPos: number): IFunctionCategory | null;
  getSingleToken(eToken: EToken): string;
}

class OEmptyFunctionDescription implements IFunctionDescription {
  getFunctionName(): string { return ''; }
  getCategory(): IFunctionCategory | null { return null; }
  getDescription(): string { return ''; }
  getSuppressedArgumentCount(): number { return 0; }
  getFormula(_aArguments: readonly string[]): string { return ''; }
  getSignature(): string { return ''; }
  getHelpId(): string { return ''; }
  isHidden(): boolean { return false; }
  getParameterCount(): number { return 0; }
  getVarArgsStart(): number { return 0; }
  getVarArgsLimit(): number { return 0; }
  getParameterName(_nPos: number): string { return ''; }
  getParameterDescription(_nPos: number): string { return ''; }
  isParameterOptional(_nPos: number): boolean { return false; }
}
const s_aFunctionDescription = new OEmptyFunctionDescription();

//  class FormulaHelper - static Method

export const FUNC_NOTFOUND = -1;

/** CharClass::isLetterNumeric(rStr, nPos) */
const isLetterNumeric = (rStr: string, nPos: number): boolean => /[\p{L}\p{N}]/u.test(rStr[nPos] ?? '');

function IsFormulaText(rStr: string, nPos: number): boolean {
  if (isLetterNumeric(rStr, nPos)) return true;
  else {
    // In internationalized versions function names may contain a dot
    //  and in every version also an underscore... ;-)
    const c = rStr[nPos];
    return c === '.' || c === '_';
  }
}

export class FormulaHelper {
  private readonly m_pFunctionManager: IFunctionManager;
  private readonly open: string;
  private readonly close: string;
  private readonly sep: string;
  private readonly arrayOpen: string;
  private readonly arrayClose: string;
  private readonly tableRefOpen: string;
  private readonly tableRefClose: string;

  constructor(_pFunctionManager: IFunctionManager) {
    this.m_pFunctionManager = _pFunctionManager;
    this.open = _pFunctionManager.getSingleToken('eOk');
    this.close = _pFunctionManager.getSingleToken('eClose');
    this.sep = _pFunctionManager.getSingleToken('eSep');
    this.arrayOpen = _pFunctionManager.getSingleToken('eArrayOpen');
    this.arrayClose = _pFunctionManager.getSingleToken('eArrayClose');
    this.tableRefOpen = _pFunctionManager.getSingleToken('eTableRefOpen');
    this.tableRefClose = _pFunctionManager.getSingleToken('eTableRefClose');
  }

  GetCategoryCount(): number {
    return this.m_pFunctionManager.getCount();
  }

  /** rFStart is input and output: the result's rFStart. With bDesc the function's description
      (ppFDesc) and with bArgs its arguments (pArgs) are returned too. */
  GetNextFunc(rFormula: string, bBack: boolean, rFStart: number, bDesc = false, bArgs = false):
  { bFound: boolean; rFStart: number; pFEnd: number; ppFDesc: IFunctionDescription | null; pArgs: string[] } {
    const nOldStart = rFStart;
    const aFname = { s: '' };
    let pFEnd = 0;
    let ppFDesc: IFunctionDescription | null = null;
    const pArgs: string[] = [];

    rFStart = this.GetFunctionStart(rFormula, rFStart, bBack, bDesc ? aFname : null);
    const bFound = rFStart !== FUNC_NOTFOUND;

    if (bFound) {
      pFEnd = this.GetFunctionEnd(rFormula, rFStart);

      if (bDesc) {
        ppFDesc = null;
        const nCategoryCount = this.m_pFunctionManager.getCount();
        for (let j = 0; j < nCategoryCount && !ppFDesc; ++j) {
          const pCategory = this.m_pFunctionManager.getCategory(j)!;
          const nCount = pCategory.getCount();
          for (let i = 0; i < nCount; ++i) {
            const pCurrent = pCategory.getFunction(i)!;
            if (pCurrent.getFunctionName().toUpperCase() === aFname.s.toUpperCase()) {
              ppFDesc = pCurrent;
              break;
            }
          } // for(sal_uInt32 i = 0 ; i < nCount; ++i)
        }
        if (ppFDesc && bArgs) {
          this.GetArgStrings(pArgs, rFormula, rFStart, ppFDesc.getParameterCount());
        } else if (!ppFDesc) {
          ppFDesc = s_aFunctionDescription;
        }
      }
    } else rFStart = nOldStart;

    return { bFound, rFStart, pFEnd, ppFDesc, pArgs };
  }

  FillArgStrings(rFormula: string, nFuncPos: number, nArgs: number, _rArgs: string[]): void {
    let nStart = 0;
    let nEnd = 0;
    let i: number;
    let bLast = false;

    for (i = 0; i < nArgs && !bLast; i++) {
      nStart = this.GetArgStart(rFormula, nFuncPos, i);

      if (i + 1 < nArgs) { // last argument?
        nEnd = this.GetArgStart(rFormula, nFuncPos, i + 1);

        if (nEnd !== nStart) _rArgs.push(rFormula.substr(nStart, nEnd - 1 - nStart));
        else {
          _rArgs.push('');
          bLast = true;
        }
      } else {
        nEnd = this.GetFunctionEnd(rFormula, nFuncPos) - 1;
        if (nStart < nEnd) _rArgs.push(rFormula.substr(nStart, nEnd - nStart));
        else _rArgs.push('');
      }
    }

    if (bLast) for (; i < nArgs; i++) _rArgs.push('');
  }

  GetArgStrings(_rArgs: string[], rFormula: string, nFuncPos: number, nArgs: number): void {
    if (nArgs) {
      this.FillArgStrings(rFormula, nFuncPos, nArgs, _rArgs);
    }
  }

  /** pFuncName, when given, receives the function's name in its s. */
  GetFunctionStart(rFormula: string, nStart: number, bBack: boolean, pFuncName: { s: string } | null = null): number {
    const nStrLen = rFormula.length;

    if (nStrLen < nStart) return nStart;

    let nFStart = FUNC_NOTFOUND;
    let nParPos = bBack ? Math.min(nStart, nStrLen - 1) : nStart;

    let bRepeat: boolean;
    do {
      let bFound = false;
      bRepeat = false;

      if (bBack) {
        while (!bFound && nParPos > 0) {
          if (rFormula[nParPos] === '"') {
            nParPos--;
            while (nParPos > 0 && rFormula[nParPos] !== '"') nParPos--;
            if (nParPos > 0) nParPos--;
          } else {
            bFound = rFormula[nParPos] === '(';
            if (!bFound) nParPos--;
          }
        }
      } else {
        while (!bFound && 0 <= nParPos && nParPos < nStrLen) {
          if (rFormula[nParPos] === '"') {
            nParPos++;
            while (nParPos < nStrLen && rFormula[nParPos] !== '"') nParPos++;
            nParPos++;
          } else {
            bFound = rFormula[nParPos] === '(';
            if (!bFound) nParPos++;
          }
        }
      }

      if (bFound && nParPos > 0) {
        nFStart = nParPos - 1;

        while (nFStart > 0 && IsFormulaText(rFormula, nFStart)) nFStart--;
      }

      nFStart++;

      if (bFound) {
        if (IsFormulaText(rFormula, nFStart)) {
          //  Function found
          if (pFuncName) pFuncName.s = rFormula.slice(nFStart, nParPos);
        } else { // Brackets without function -> keep searching
          bRepeat = true;
          if (!bBack) nParPos++;
          else if (nParPos > 0) nParPos--;
          else bRepeat = false;
        }
      } else { // No brackets found
        nFStart = FUNC_NOTFOUND;
        if (pFuncName) pFuncName.s = '';
      }
    } while (bRepeat);

    return nFStart;
  }

  GetFunctionEnd(rStr: string, nStart: number): number {
    const nStrLen = rStr.length;

    if (nStrLen < nStart) return nStart;

    let nParCount = 0;
    let nTableRefCount = 0;
    let bInArray = false;
    let bFound = false;
    let bTickEscaped = false;

    while (!bFound && nStart < nStrLen) {
      const c = rStr[nStart];

      if (nTableRefCount > 0) {
        // Column names may contain anything, skip. Also skip separator
        // between item specifier and column name or whatever in a
        // TableRef [[...]; [...]]
        // But keep track of apostrophe ' tick escaped brackets.
        if (c === "'") bTickEscaped = !bTickEscaped;
        else {
          if (c === this.tableRefOpen && !bTickEscaped) ++nTableRefCount;
          else if (c === this.tableRefClose && !bTickEscaped) --nTableRefCount;
          bTickEscaped = false;
        }
      } else if (c === this.tableRefOpen) {
        ++nTableRefCount;
      } else if (c === '"') {
        nStart++;
        while (nStart < nStrLen && rStr[nStart] !== '"') nStart++;
      } else if (c === this.open) nParCount++;
      else if (c === this.close) {
        nParCount--;
        if (nParCount === 0) bFound = true;
        else if (nParCount < 0) {
          bFound = true;
          nStart--; // read one too far
        }
      } else if (c === this.arrayOpen) {
        bInArray = true;
      } else if (c === this.arrayClose) {
        bInArray = false;
      } else if (c === this.sep) {
        if (!bInArray && nParCount === 0) {
          bFound = true;
          nStart--; // read one too far
        }
      }
      nStart++; // Set behind found position
    }

    // nStart > nStrLen can happen if there was an unclosed quote; instead of
    // checking that in every loop iteration check it once here.
    return Math.min(nStart, nStrLen);
  }

  GetArgStart(rStr: string, nStart: number, nArg: number): number {
    const nStrLen = rStr.length;

    if (nStrLen < nStart) return nStart;

    let nParCount = 0;
    let nTableRefCount = 0;
    let bInArray = false;
    let bFound = false;
    let bTickEscaped = false;

    while (!bFound && nStart < nStrLen) {
      const c = rStr[nStart];

      if (nTableRefCount > 0) {
        // Column names may contain anything, skip. Also skip separator
        // between item specifier and column name or whatever in a
        // TableRef [[...]; [...]]
        // But keep track of apostrophe ' tick escaped brackets.
        if (c === "'") bTickEscaped = !bTickEscaped;
        else {
          if (c === this.tableRefOpen && !bTickEscaped) ++nTableRefCount;
          else if (c === this.tableRefClose && !bTickEscaped) --nTableRefCount;
          bTickEscaped = false;
        }
      } else if (c === this.tableRefOpen) {
        ++nTableRefCount;
      } else if (c === '"') {
        nStart++;
        while (nStart < nStrLen && rStr[nStart] !== '"') nStart++;
      } else if (c === this.open) {
        bFound = nArg === 0;
        nParCount++;
      } else if (c === this.close) {
        nParCount--;
        bFound = nParCount === 0;
      } else if (c === this.arrayOpen) {
        bInArray = true;
      } else if (c === this.arrayClose) {
        bInArray = false;
      } else if (c === this.sep) {
        if (!bInArray && nParCount === 1) {
          nArg--;
          bFound = nArg === 0;
        }
      }
      nStart++;
    }

    return nStart;
  }
}
