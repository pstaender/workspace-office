// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/subtotal.hxx partial
// @upstream sc/source/core/tool/subtotal.cxx partial
// Overflow-safe arithmetic (SubTotal) and Welford's one-pass variance (WelfordRunner). The
// arithmetic takes the value and returns it with the success flag, as JavaScript has no
// reference parameters. ScFunctionData
// has its own value and count instead of sharing WelfordRunner's.
import { ScSubTotalFunc } from '../../../inc/global.ts';

const DBL_MAX = Number.MAX_VALUE;

export const SubTotal = {
  SafePlus(fVal1: number, fVal2: number): { fVal: number; bOk: boolean } {
    let bOk = true;
    fVal1 += fVal2;
    if (!Number.isFinite(fVal1)) {
      bOk = false;
      if (fVal2 > 0.0) fVal1 = DBL_MAX;
      else fVal1 = -DBL_MAX;
    }
    return { fVal: fVal1, bOk };
  },

  SafeMult(fVal1: number, fVal2: number): { fVal: number; bOk: boolean } {
    let bOk = true;
    fVal1 *= fVal2;
    if (!Number.isFinite(fVal1)) {
      bOk = false;
      fVal1 = DBL_MAX;
    }
    return { fVal: fVal1, bOk };
  },

  SafeDiv(fVal1: number, fVal2: number): { fVal: number; bOk: boolean } {
    let bOk = true;
    fVal1 = fVal2 === 0 ? (fVal1 === 0 ? NaN : fVal1 / fVal2) : fVal1 / fVal2; // o3tl::div_allow_zero
    if (!Number.isFinite(fVal1)) {
      bOk = false;
      fVal1 = DBL_MAX;
    }
    return { fVal: fVal1, bOk };
  },
};

/** Implements the Welford Online one-pass algorithm. See
    https://en.wikipedia.org/wiki/Algorithms_for_calculating_variance#Welford's_Online_algorithm
    and Donald E. Knuth, TAoCP vol.2, 3rd edn., p. 232 */
export class WelfordRunner {
  private mfMean = 0.0;
  private mfM2 = 0.0;
  private mnCount = 0;
  update(fVal: number): void {
    ++this.mnCount;
    const fDelta = fVal - this.mfMean;
    this.mfMean += fDelta / this.mnCount;
    this.mfM2 += fDelta * (fVal - this.mfMean);
  }
  getCount(): number { return this.mnCount; }
  getVarianceSample(): number { return this.mnCount > 1 ? this.mfM2 / (this.mnCount - 1) : 0.0; }
  getVariancePopulation(): number { return this.mnCount > 0 ? this.mfM2 / this.mnCount : 0.0; }
}

/** To calculate a single subtotal function: one result of a consolidation. */
export class ScFunctionData {
  private maWelford = new WelfordRunner();
  private fValue = 0.0;
  private nCount = 0;
  private readonly meFunc: ScSubTotalFunc;
  private mbError = false;

  constructor(eFn: ScSubTotalFunc = ScSubTotalFunc.SUBTOTAL_FUNC_NONE) { this.meFunc = eFn; }

  /** Check getError() after (!) obtaining the result. */
  getError(): boolean { return this.mbError; }
  getFunc(): ScSubTotalFunc { return this.meFunc; }
  setError(): void { this.mbError = true; }

  private plus(f: number): void { const r = SubTotal.SafePlus(this.fValue, f); this.fValue = r.fVal; if (!r.bOk) this.mbError = true; }

  update(fNewVal: number): void {
    if (this.mbError) return;
    switch (this.meFunc) {
      case ScSubTotalFunc.SUBTOTAL_FUNC_SUM:
        this.plus(fNewVal);
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_PROD:
        if (this.nCount === 0) { // copy first value (nVal is initialized to 0)
          this.fValue = fNewVal;
          this.nCount = 1; // don't care about further count
        } else {
          const r = SubTotal.SafeMult(this.fValue, fNewVal);
          this.fValue = r.fVal;
          if (!r.bOk) this.mbError = true;
        }
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_CNT:
      case ScSubTotalFunc.SUBTOTAL_FUNC_CNT2:
        ++this.nCount;
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_SELECTION_COUNT:
        this.nCount += fNewVal;
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_AVE:
        this.plus(fNewVal);
        if (!this.mbError) ++this.nCount;
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_MAX:
      case ScSubTotalFunc.SUBTOTAL_FUNC_MIN:
        if (this.nCount === 0) { // copy first value (nVal is initialized to 0)
          this.fValue = fNewVal;
          this.nCount = 1; // don't care about further count
        } else if (this.meFunc === ScSubTotalFunc.SUBTOTAL_FUNC_MAX ? fNewVal > this.fValue : fNewVal < this.fValue) this.fValue = fNewVal;
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_VAR:
      case ScSubTotalFunc.SUBTOTAL_FUNC_STD:
      case ScSubTotalFunc.SUBTOTAL_FUNC_VARP:
      case ScSubTotalFunc.SUBTOTAL_FUNC_STDP:
        this.maWelford.update(fNewVal);
        break;
      default: // unhandled unknown
        this.mbError = true;
    }
  }

  getResult(): number {
    if (this.mbError) return 0.0;

    let fRet = 0.0;
    switch (this.meFunc) {
      case ScSubTotalFunc.SUBTOTAL_FUNC_CNT:
      case ScSubTotalFunc.SUBTOTAL_FUNC_CNT2:
      case ScSubTotalFunc.SUBTOTAL_FUNC_SELECTION_COUNT:
        fRet = this.nCount;
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_SUM:
      case ScSubTotalFunc.SUBTOTAL_FUNC_MAX:
      case ScSubTotalFunc.SUBTOTAL_FUNC_MIN:
        // Note that nVal is 0.0 for MAX and MIN if nCount==0, that's also
        // how it is defined in ODFF.
        fRet = this.fValue;
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_PROD:
        fRet = this.nCount > 0 ? this.fValue : 0.0;
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_AVE:
        if (this.nCount === 0) this.mbError = true;
        else fRet = this.fValue / this.nCount;
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_VAR:
      case ScSubTotalFunc.SUBTOTAL_FUNC_STD:
        if (this.maWelford.getCount() < 2) this.mbError = true;
        else {
          fRet = this.maWelford.getVarianceSample();
          if (fRet < 0.0) this.mbError = true;
          else if (this.meFunc === ScSubTotalFunc.SUBTOTAL_FUNC_STD) fRet = Math.sqrt(fRet);
        }
        break;
      case ScSubTotalFunc.SUBTOTAL_FUNC_VARP:
      case ScSubTotalFunc.SUBTOTAL_FUNC_STDP:
        if (this.maWelford.getCount() < 1) this.mbError = true;
        else if (this.maWelford.getCount() === 1) fRet = 0.0;
        else {
          fRet = this.maWelford.getVariancePopulation();
          if (fRet < 0.0) this.mbError = true;
          else if (this.meFunc === ScSubTotalFunc.SUBTOTAL_FUNC_STDP) fRet = Math.sqrt(fRet);
        }
        break;
      default:
        this.mbError = true;
        break;
    }
    if (this.mbError) fRet = 0.0;
    return fRet;
  }
}
