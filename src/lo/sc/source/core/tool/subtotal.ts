// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/subtotal.hxx partial
// @upstream sc/source/core/tool/subtotal.cxx partial
// Overflow-safe arithmetic (SubTotal) and Welford's one-pass variance (WelfordRunner). The
// arithmetic takes the value and returns it with the success flag, as JavaScript has no
// reference parameters. ScFunctionData is left out.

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
