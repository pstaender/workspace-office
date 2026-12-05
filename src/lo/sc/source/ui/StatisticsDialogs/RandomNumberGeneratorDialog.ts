// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/RandomNumberGeneratorDialog.hxx reduced
// @upstream sc/source/ui/StatisticsDialogs/RandomNumberGeneratorDialog.cxx reduced
// ScRandomNumberGeneratorDialog (Sheet > Fill Cells > Fill Random Number): fills the cell range
// with numbers of a distribution, as one undo list action of ScDocFunc::SetValueCells per column.
// The weld controls are fields the web shell shows and edits: the range text (InputRangeModified
// parses it), the distribution id, the two parameters as upstream's spin button integers (scaled
// by 10^digits), the seed and the rounding. Reduced: the range is a plain field, not a RefEdit
// following the sheet's selection; std::mt19937 is ported, but the C++ library's distributions are
// replaced by the textbook algorithms below, so a custom seed gives other numbers than LibreOffice.
import { ScRange, ScRefFlags } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { round } from '../../../../sal/rtl/math.ts';
import { PaintPartFlags } from '../docshell/docsh.ts';
import type { ScViewData } from '../view/viewdata.ts';
import type { ScDocument } from '../../core/data/document.ts';

export const DIST_UNIFORM = 0;
export const DIST_NORMAL = 1;
export const DIST_CAUCHY = 2;
export const DIST_BERNOULLI = 3;
export const DIST_BINOMIAL = 4;
export const DIST_CHI_SQUARED = 5;
export const DIST_GEOMETRIC = 6;
export const DIST_NEGATIVE_BINOMIAL = 7;
export const DIST_UNIFORM_INTEGER = 8;
export const DIST_POISSON = 9;

const PRECISION = 10000;
const DIGITS = 4;

const SAL_MIN_INT32 = -2147483648;
const SAL_MAX_INT32 = 2147483647;

export const STR_UNDO_DISTRIBUTION_TEMPLATE = 'Random (%1)';
/** The distributions' names (STR_DISTRIBUTION_*), by id. */
export const STR_DISTRIBUTION: Record<number, string> = {
  [DIST_UNIFORM]: 'Uniform', [DIST_UNIFORM_INTEGER]: 'Uniform Integer', [DIST_NORMAL]: 'Normal', [DIST_CAUCHY]: 'Cauchy',
  [DIST_BERNOULLI]: 'Bernoulli', [DIST_BINOMIAL]: 'Binomial', [DIST_CHI_SQUARED]: 'Chi Squared', [DIST_GEOMETRIC]: 'Geometric',
  [DIST_NEGATIVE_BINOMIAL]: 'Negative Binomial', [DIST_POISSON]: 'Poisson',
};
export const STR_RNG_PARAMETER_MINIMUM = 'Minimum';
export const STR_RNG_PARAMETER_MAXIMUM = 'Maximum';
export const STR_RNG_PARAMETER_MEAN = 'Mean';
export const STR_RNG_PARAMETER_STANDARD_DEVIATION = 'Standard Deviation';
export const STR_RNG_PARAMETER_STANDARD_MEDIAN = 'Median';
export const STR_RNG_PARAMETER_STANDARD_SIGMA = 'Sigma';
export const STR_RNG_PARAMETER_STANDARD_PROBABILITY = 'p Value';
export const STR_RNG_PARAMETER_STANDARD_NUMBER_OF_TRIALS = 'Number of Trials';
export const STR_RNG_PARAMETER_STANDARD_NU_VALUE = 'nu Value';

/** std::mt19937 (32-bit Mersenne Twister, as the C++ standard defines it). */
export class mt19937 {
  private readonly mt = new Uint32Array(624);
  private mti = 624;
  constructor(seed: number) {
    this.mt[0] = seed >>> 0;
    for (let i = 1; i < 624; i++) {
      const s = this.mt[i - 1]! ^ (this.mt[i - 1]! >>> 30);
      this.mt[i] = (Math.imul(1812433253, s) + i) >>> 0;
    }
  }
  /** The next 32-bit number. */
  next(): number {
    if (this.mti >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (this.mt[k]! & 0x80000000) | (this.mt[(k + 1) % 624]! & 0x7fffffff);
        this.mt[k] = this.mt[(k + 397) % 624]! ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.mti = 0;
    }
    let y = this.mt[this.mti++]!;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }
  /** A double in [0, 1) from two draws (std::generate_canonical<double, 53>). */
  canonical(): number {
    const a = this.next(), b = this.next();
    return (a + b * 4294967296) / 18446744073709551616;
  }
}

type Distribution = (g: mt19937) => number;

const uniform_real = (a: number, b: number): Distribution => (g) => a + (b - a) * g.canonical();
const uniform_int = (a: number, b: number): Distribution => (g) => a + Math.floor(g.canonical() * (b - a + 1));
const normal = (mean: number, sd: number): Distribution => (g) => {
  // Marsaglia's polar method
  let x: number, y: number, r2: number;
  do {
    x = 2 * g.canonical() - 1;
    y = 2 * g.canonical() - 1;
    r2 = x * x + y * y;
  } while (r2 > 1 || r2 === 0);
  return mean + sd * x * Math.sqrt(-2 * Math.log(r2) / r2);
};
const cauchy = (a: number, b = 1): Distribution => (g) => a + b * Math.tan(Math.PI * (g.canonical() - 0.5));
const bernoulli = (p: number): Distribution => (g) => (g.canonical() < p ? 1 : 0);
const binomial = (t: number, p: number): Distribution => (g) => { let n = 0; for (let i = 0; i < t; i++) if (g.canonical() < p) n++; return n; };
/** gamma(alpha, beta) by Marsaglia and Tsang. */
const gamma = (alpha: number, beta: number): Distribution => (g) => {
  if (alpha < 1) { const u = g.canonical(); return gamma(alpha + 1, beta)(g) * Math.pow(u, 1 / alpha); }
  const d = alpha - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do { x = normal(0, 1)(g); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = g.canonical();
    if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * beta;
  }
};
const chi_squared = (n: number): Distribution => gamma(n / 2, 2);
const geometric = (p: number): Distribution => (g) => (p >= 1 ? 0 : Math.floor(Math.log(1 - g.canonical()) / Math.log(1 - p)));
/** Poisson: Knuth's multiplication for small means, a sum of smaller Poisson numbers for large ones. */
const poisson = (mean: number): Distribution => (g) => {
  let n = 0;
  let m = mean;
  while (m > 0) {
    const part = Math.min(m, 30);
    m -= part;
    const L = Math.exp(-part);
    let p = 1;
    for (;;) { p *= g.canonical(); if (p <= L) break; n++; }
  }
  return n;
};
const negative_binomial = (k: number, p: number): Distribution => (g) => poisson(gamma(k, (1 - p) / p)(g))(g);

/** A spin button: the integer value, the range and the digits (the shown value is value / 10^digits). */
export interface ScRngSpin { value: number; min: number; max: number; digits: number; label: string; visible: boolean }

export class ScRandomNumberGeneratorDialog {
  private readonly mrViewData: ScViewData;
  private readonly mrDoc: ScDocument;
  maInputRange: ScRange = new ScRange();
  mbInputValid = true;

  // the controls
  maInputRangeText = '';
  mnDistribution = DIST_UNIFORM;
  readonly mxParameter1Value: ScRngSpin = { value: 1, min: 0, max: 100, digits: 0, label: '', visible: true };
  readonly mxParameter2Value: ScRngSpin = { value: 0, min: 0, max: 100, digits: 0, label: '', visible: true };
  mnSeed = 0;
  mbEnableSeed = false;
  mnDecimalPlaces = 1;
  mbEnableRounding = false;

  constructor(rViewData: ScViewData) {
    this.mrViewData = rViewData;
    this.mrDoc = rViewData.GetDocument();
    this.Init();
    this.GetRangeFromSelection();
  }

  private Init(): void {
    this.DistributionChanged();
  }

  GetRangeFromSelection(): void {
    this.maInputRange = this.mrViewData.GetSimpleArea().rRange.clone();
    const aCurrentString = this.maInputRange.Format(this.mrDoc, ScRefFlags.RANGE_ABS_3D, { eConv: this.mrDoc.GetAddressConvention(), nRow: 0, nCol: 0 });
    this.maInputRangeText = aCurrentString;
    this.mbInputValid = true;
  }

  SelectGeneratorAndGenerateNumbers(): void {
    if (!this.mbInputValid || !this.maInputRange.IsValid()) return;

    const aSelectedId = this.mnDistribution;

    let seedValue: number;

    if (this.mbEnableSeed) {
      seedValue = this.mnSeed;
    } else {
      seedValue = Math.floor(Math.random() * 4294967296); // osl_getSystemTime's nanoseconds
    }

    const seed = new mt19937(seedValue);

    const parameterInteger1 = this.mxParameter1Value.value;
    const parameterInteger2 = this.mxParameter2Value.value;

    const parameter1 = parameterInteger1 / PRECISION;
    const parameter2 = parameterInteger2 / PRECISION;

    let aDecimalPlaces: number | undefined;
    if (this.mbEnableRounding) {
      aDecimalPlaces = this.mnDecimalPlaces;
    }

    switch (aSelectedId) {
      case DIST_UNIFORM: this.GenerateNumbers(uniform_real(parameter1, parameter2), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_UNIFORM_INTEGER: this.GenerateNumbers(uniform_int(parameterInteger1, parameterInteger2), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_NORMAL: this.GenerateNumbers(normal(parameter1, parameter2), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_CAUCHY: this.GenerateNumbers(cauchy(parameter1), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_BERNOULLI: this.GenerateNumbers(bernoulli(parameter1), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_BINOMIAL: this.GenerateNumbers(binomial(parameterInteger2, parameter1), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_CHI_SQUARED: this.GenerateNumbers(chi_squared(parameter1), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_GEOMETRIC: this.GenerateNumbers(geometric(parameter1), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_NEGATIVE_BINOMIAL: this.GenerateNumbers(negative_binomial(parameterInteger2, parameter1), seed, aSelectedId, aDecimalPlaces); break;
      case DIST_POISSON: this.GenerateNumbers(poisson(parameter1), seed, aSelectedId, aDecimalPlaces); break;
    }
  }

  private GenerateNumbers(distribution: Distribution, seed: mt19937, nDistributionId: number, aDecimalPlaces: number | undefined): void {
    let aUndo = STR_UNDO_DISTRIBUTION_TEMPLATE;
    const aDistributionName = STR_DISTRIBUTION[nDistributionId]!;
    aUndo = aUndo.replaceAll('%1', aDistributionName);

    const pDocShell = this.mrViewData.GetDocShell();
    const pUndoManager = pDocShell.GetUndoManager();
    pUndoManager.EnterListAction(aUndo, aUndo, 0);

    const nRowStart = this.maInputRange.aStart.Row();
    const nRowEnd = this.maInputRange.aEnd.Row();
    const nColStart = this.maInputRange.aStart.Col();
    const nColEnd = this.maInputRange.aEnd.Col();
    const nTabStart = this.maInputRange.aStart.Tab();
    const nTabEnd = this.maInputRange.aEnd.Tab();

    const aVals: number[] = [];

    for (let nTab = nTabStart; nTab <= nTabEnd; ++nTab) {
      for (let nCol = nColStart; nCol <= nColEnd; ++nCol) {
        aVals.length = 0;

        const aPos = new ScRange(nCol, nRowStart, nTab).aStart;
        for (let nRow = nRowStart; nRow <= nRowEnd; ++nRow) {
          if (aDecimalPlaces !== undefined) aVals.push(round(distribution(seed), aDecimalPlaces));
          else aVals.push(distribution(seed));
        }

        pDocShell.GetDocFunc().SetValueCells(aPos, aVals, true);
      }
    }

    pUndoManager.LeaveListAction();

    pDocShell.PostPaint(this.maInputRange, PaintPartFlags.Grid);
  }

  /** OkClicked: Apply, then the shell closes the dialog. */
  OkClicked(): void { this.ApplyClicked(); }
  ApplyClicked(): void { this.SelectGeneratorAndGenerateNumbers(); }

  InputRangeModified(): void {
    const aRangeList = new ScRangeList();
    const bValid = (aRangeList.Parse(this.maInputRangeText, this.mrDoc, this.mrDoc.GetAddressConvention(), this.mrViewData.GetTabNo()) & ScRefFlags.VALID) !== 0;
    const pRange = (bValid && aRangeList.size() === 1) ? aRangeList.at(0) : null;
    if (pRange) {
      this.maInputRange = pRange.clone();
      this.mbInputValid = true;
    } else {
      this.maInputRange = new ScRange();
      this.mbInputValid = false;
    }
  }

  Parameter1ValueModified(): void {
    const aSelectedId = this.mnDistribution;
    if (aSelectedId === DIST_UNIFORM || aSelectedId === DIST_UNIFORM_INTEGER) {
      const min = this.mxParameter1Value.value;
      const max = this.mxParameter2Value.value;
      if (min > max) this.mxParameter2Value.value = min;
    }
  }

  Parameter2ValueModified(): void {
    const aSelectedId = this.mnDistribution;
    if (aSelectedId === DIST_UNIFORM || aSelectedId === DIST_UNIFORM_INTEGER) {
      const min = this.mxParameter1Value.value;
      const max = this.mxParameter2Value.value;
      if (min > max) this.mxParameter1Value.value = max;
    }
  }

  DistributionChanged(): void {
    const aSelectedId = this.mnDistribution;
    const p1 = this.mxParameter1Value, p2 = this.mxParameter2Value;
    const set_range = (s: ScRngSpin, min: number, max: number) => { s.min = min; s.max = max; s.value = Math.min(max, Math.max(min, s.value)); };

    set_range(p1, SAL_MIN_INT32, SAL_MAX_INT32);
    set_range(p2, SAL_MIN_INT32, SAL_MAX_INT32);

    p1.digits = DIGITS;
    p2.digits = DIGITS;

    switch (aSelectedId) {
      case DIST_UNIFORM:
        p1.label = STR_RNG_PARAMETER_MINIMUM;
        p2.label = STR_RNG_PARAMETER_MAXIMUM;
        p2.visible = true;
        break;
      case DIST_UNIFORM_INTEGER:
        p1.label = STR_RNG_PARAMETER_MINIMUM;
        p1.digits = 0;
        p2.label = STR_RNG_PARAMETER_MAXIMUM;
        p2.digits = 0;
        p2.visible = true;
        break;
      case DIST_NORMAL:
        p1.label = STR_RNG_PARAMETER_MEAN;
        p2.label = STR_RNG_PARAMETER_STANDARD_DEVIATION;
        p2.visible = true;
        break;
      case DIST_CAUCHY:
        p1.label = STR_RNG_PARAMETER_STANDARD_MEDIAN;
        p2.label = STR_RNG_PARAMETER_STANDARD_SIGMA;
        p2.visible = true;
        break;
      case DIST_BERNOULLI:
      case DIST_GEOMETRIC:
        p1.label = STR_RNG_PARAMETER_STANDARD_PROBABILITY;
        set_range(p1, 0, PRECISION);
        p2.visible = false;
        break;
      case DIST_BINOMIAL:
      case DIST_NEGATIVE_BINOMIAL:
        p1.label = STR_RNG_PARAMETER_STANDARD_PROBABILITY;
        set_range(p1, 0, PRECISION);
        p2.label = STR_RNG_PARAMETER_STANDARD_NUMBER_OF_TRIALS;
        p2.digits = 0;
        set_range(p2, 0, p2.max);
        p2.visible = true;
        break;
      case DIST_CHI_SQUARED:
        p1.label = STR_RNG_PARAMETER_STANDARD_NU_VALUE;
        // tdf#165846 - ensure degrees of freedom (nu value) is greater than 0
        set_range(p1, 1, p1.max);
        p1.value = PRECISION;
        p2.visible = false;
        break;
      case DIST_POISSON:
        p1.label = STR_RNG_PARAMETER_MEAN;
        p1.value = PRECISION;
        set_range(p1, 1000, p1.max);
        p2.visible = false;
        break;
    }
  }
}
