// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/view/axes/ScaleAutomatism.cxx partial
// @upstream chart2/source/view/axes/Tickmarks_Equidistant.cxx partial
// ScaleAutomatism: the explicit minimum, maximum, origin and main interval of an axis from the
// values it shows and the scale's own settings (calculateExplicitScaleAndIncrement with its linear
// and category parts, and EquidistantTickFactory's getMinimumAtIncrement and
// getMaximumAtIncrement). Not ported: logarithmic and date axes and the sub increments (minor
// grid lines are drawn halfway between the main ones, the default IntervalCount 2).
import { approxEqual, approxFloor, approxSub } from '../../../../sal/rtl/math.ts';
import type { ScaleData } from '../../model/main/ChartModel.ts';

const MAXIMUM_MANUAL_INCREMENT_COUNT = 500;

/** AxisType: REALNUMBER, PERCENT, CATEGORY */
export type AxisType = 'realnumber' | 'percent' | 'category';

export interface ExplicitScaleData { Minimum: number; Maximum: number; Origin: number; AxisType: AxisType; m_bShiftedCategoryPosition: boolean }
export interface ExplicitIncrementData { Distance: number; BaseValue: number; PostEquidistant: boolean }

/** EquidistantTickFactory::getMinimumAtIncrement: the major tick at or below fMin. */
export function getMinimumAtIncrement(fMin: number, rIncrement: ExplicitIncrementData): number {
  //the returned value will be <= fMin and on a Major Tick given by rIncrement
  if (rIncrement.Distance <= 0.0) return fMin;

  let fRet = rIncrement.BaseValue + Math.floor(approxSub(fMin, rIncrement.BaseValue) / rIncrement.Distance) * rIncrement.Distance;

  if (fRet > fMin) {
    if (!approxEqual(fRet, fMin)) fRet -= rIncrement.Distance;
  }
  return fRet;
}

/** EquidistantTickFactory::getMaximumAtIncrement: the major tick at or above fMax. */
export function getMaximumAtIncrement(fMax: number, rIncrement: ExplicitIncrementData): number {
  //the returned value will be >= fMax and on a Major Tick given by rIncrement
  if (rIncrement.Distance <= 0.0) return fMax;

  let fRet = rIncrement.BaseValue + Math.floor(approxSub(fMax, rIncrement.BaseValue) / rIncrement.Distance) * rIncrement.Distance;

  if (fRet < fMax) {
    if (!approxEqual(fRet, fMax)) fRet += rIncrement.Distance;
  }
  return fRet;
}

export class ScaleAutomatism {
  private readonly m_aSourceScale: ScaleData & { AxisType: AxisType; ShiftedCategoryPosition: boolean };
  private m_fValueMinimum = NaN;
  private m_fValueMaximum = NaN;
  private m_nMaximumAutoMainIncrementCount = 10;
  private m_bExpandBorderToIncrementRhythm = false;
  private m_bExpandIfValuesCloseToBorder = false;
  private m_bExpandWideValuesToZero = false;
  private m_bExpandNarrowValuesTowardZero = false;

  constructor(rSourceScale: ScaleData & { AxisType: AxisType; ShiftedCategoryPosition: boolean }) {
    this.m_aSourceScale = rSourceScale;
    this.resetValueRange();

    if (rSourceScale.Origin !== undefined) this.expandValueRange(rSourceScale.Origin, rSourceScale.Origin);
  }

  resetValueRange(): void {
    this.m_fValueMinimum = NaN;
    this.m_fValueMaximum = NaN;
  }

  expandValueRange(fMinimum: number, fMaximum: number): void {
    // if m_fValueMinimum and m_fValueMaximum == 0, it means that they were not determined.
    // m_fValueMinimum == 0 makes impossible to determine real minimum,
    // so they need to be reset tdf#96807
    if (this.m_fValueMinimum === 0.0 && this.m_fValueMaximum === 0.0) this.resetValueRange();
    if (fMinimum < this.m_fValueMinimum || Number.isNaN(this.m_fValueMinimum)) this.m_fValueMinimum = fMinimum;
    if (fMaximum > this.m_fValueMaximum || Number.isNaN(this.m_fValueMaximum)) this.m_fValueMaximum = fMaximum;
  }

  setAutoScalingOptions(bExpandBorderToIncrementRhythm: boolean, bExpandIfValuesCloseToBorder: boolean, bExpandWideValuesToZero: boolean, bExpandNarrowValuesTowardZero: boolean): void {
    // if called multiple times, enable an option, if it is set in at least one call
    this.m_bExpandBorderToIncrementRhythm ||= bExpandBorderToIncrementRhythm;
    this.m_bExpandIfValuesCloseToBorder ||= bExpandIfValuesCloseToBorder;
    this.m_bExpandWideValuesToZero ||= bExpandWideValuesToZero;
    this.m_bExpandNarrowValuesTowardZero ||= bExpandNarrowValuesTowardZero;

    if (this.m_aSourceScale.AxisType === 'percent') this.m_bExpandIfValuesCloseToBorder = false;
  }

  setMaximumAutoMainIncrementCount(nMaximumAutoMainIncrementCount: number): void {
    if (nMaximumAutoMainIncrementCount < 2) this.m_nMaximumAutoMainIncrementCount = 2; //#i82006
    else if (nMaximumAutoMainIncrementCount > 10) this.m_nMaximumAutoMainIncrementCount = 10;
    else this.m_nMaximumAutoMainIncrementCount = nMaximumAutoMainIncrementCount;
  }

  calculateExplicitScaleAndIncrement(): { rExplicitScale: ExplicitScaleData; rExplicitIncrement: ExplicitIncrementData } {
    const src = this.m_aSourceScale;
    // fill explicit scale
    const rExplicitScale: ExplicitScaleData = { Minimum: 0, Maximum: 10, Origin: 0, AxisType: src.AxisType, m_bShiftedCategoryPosition: false };
    const rExplicitIncrement: ExplicitIncrementData = { Distance: 1.0, BaseValue: 0.0, PostEquidistant: true };

    const bAutoMinimum = src.Minimum === undefined;
    const bAutoMaximum = src.Maximum === undefined;
    const bAutoOrigin = src.Origin === undefined;
    if (!bAutoMinimum) rExplicitScale.Minimum = src.Minimum!;
    if (!bAutoMaximum) rExplicitScale.Maximum = src.Maximum!;
    if (!bAutoOrigin) rExplicitScale.Origin = src.Origin!;

    // automatic scale minimum
    if (bAutoMinimum) {
      if (src.AxisType === 'percent') rExplicitScale.Minimum = 0.0;
      else if (Number.isNaN(this.m_fValueMinimum)) rExplicitScale.Minimum = 0.0; //@todo get Minimum from scaling or from plotter????
      else rExplicitScale.Minimum = this.m_fValueMinimum;
    }

    // automatic scale maximum
    if (bAutoMaximum) {
      if (src.AxisType === 'percent') rExplicitScale.Maximum = 1.0;
      else if (Number.isNaN(this.m_fValueMaximum)) rExplicitScale.Maximum = 10.0; //@todo get Maximum from scaling or from plotter????
      else rExplicitScale.Maximum = this.m_fValueMaximum;
    }

    //fill explicit increment

    rExplicitScale.m_bShiftedCategoryPosition = src.ShiftedCategoryPosition;

    //minimum and maximum of the ExplicitScaleData may be changed if allowed
    if (src.AxisType === 'category') this.calculateExplicitIncrementAndScaleForCategory(rExplicitScale, rExplicitIncrement, bAutoMinimum, bAutoMaximum);
    else this.calculateExplicitIncrementAndScaleForLinear(rExplicitScale, rExplicitIncrement, bAutoMinimum, bAutoMaximum);

    // automatic origin
    if (bAutoOrigin) {
      let fDefaulOrigin = 0.0;

      if (fDefaulOrigin < rExplicitScale.Minimum) fDefaulOrigin = rExplicitScale.Minimum;
      else if (fDefaulOrigin > rExplicitScale.Maximum) fDefaulOrigin = rExplicitScale.Maximum;

      rExplicitScale.Origin = fDefaulOrigin;
    }
    return { rExplicitScale, rExplicitIncrement };
  }

  private calculateExplicitIncrementAndScaleForCategory(rExplicitScale: ExplicitScaleData, rExplicitIncrement: ExplicitIncrementData, bAutoMinimum: boolean, bAutoMaximum: boolean): void {
    if (rExplicitScale.m_bShiftedCategoryPosition) rExplicitScale.Maximum += 1.0;

    // ensure that at least one category is visible
    if (rExplicitScale.Maximum <= rExplicitScale.Minimum) rExplicitScale.Maximum = rExplicitScale.Minimum + 1.0;

    // default increment settings
    rExplicitIncrement.PostEquidistant = true; // does not matter anyhow
    rExplicitIncrement.Distance = 1.0; // category axis always have a main increment of 1
    rExplicitIncrement.BaseValue = 0.0; // category axis always have a base of 0

    // automatic minimum and maximum
    if (bAutoMinimum && this.m_bExpandBorderToIncrementRhythm) rExplicitScale.Minimum = getMinimumAtIncrement(rExplicitScale.Minimum, rExplicitIncrement);
    if (bAutoMaximum && this.m_bExpandBorderToIncrementRhythm) rExplicitScale.Maximum = getMaximumAtIncrement(rExplicitScale.Maximum, rExplicitIncrement);

    //prevent performance killover
    const fDistanceCount = approxFloor((rExplicitScale.Maximum - rExplicitScale.Minimum) / rExplicitIncrement.Distance);
    if (Math.trunc(fDistanceCount) > MAXIMUM_MANUAL_INCREMENT_COUNT) {
      const fMinimumFloor = approxFloor(rExplicitScale.Minimum);
      const fMaximumCeil = Math.ceil(rExplicitScale.Maximum);
      rExplicitIncrement.Distance = Math.ceil((fMaximumCeil - fMinimumFloor) / MAXIMUM_MANUAL_INCREMENT_COUNT);
    }
  }

  private calculateExplicitIncrementAndScaleForLinear(rExplicitScale: ExplicitScaleData, rExplicitIncrement: ExplicitIncrementData, bAutoMinimum: boolean, bAutoMaximum: boolean): void {
    // *** STEP 1: initialize the range data ***

    let fSourceMinimum = rExplicitScale.Minimum;
    let fSourceMaximum = rExplicitScale.Maximum;

    // set automatic PostEquidistant to true (maybe scaling dependent?)
    rExplicitIncrement.PostEquidistant = true;

    /*  If range is invalid (minimum greater than maximum), change one of the
        variable limits to validate the range. In this step, a zero-sized range
        is still allowed. */
    if (fSourceMinimum > fSourceMaximum) {
      // force changing the maximum, if both limits are fixed
      if (bAutoMaximum || !bAutoMinimum) fSourceMaximum = fSourceMinimum;
      else fSourceMinimum = fSourceMaximum;
    }

    /*  If maximum is zero or negative (and therefore minimum too), minimum and
        maximum will be negated and swapped to make the following algorithms
        easier. Example: Both ranges [2,5] and [-5,-2] will be processed as
        [2,5], and the latter will be swapped back later. The range [0,0] is
        explicitly excluded from swapping (this would result in [-1,0] instead
        of the expected [0,1]). */
    const bSwapAndNegateRange = fSourceMinimum < 0.0 && fSourceMaximum <= 0.0;
    if (bSwapAndNegateRange) {
      const fTempValue = fSourceMinimum;
      fSourceMinimum = -fSourceMaximum;
      fSourceMaximum = -fTempValue;
      [bAutoMinimum, bAutoMaximum] = [bAutoMaximum, bAutoMinimum];
    }

    // *** STEP 2: find temporary (unrounded) axis minimum and maximum ***

    let fTempMinimum = fSourceMinimum;
    let fTempMaximum = fSourceMaximum;

    /*  If minimum is variable and greater than 0 (and therefore maximum too),
        means all values are positive (or all values are negative, and the
        range has been swapped above), then: */
    if (bAutoMinimum && fTempMinimum > 0.0) {
      /*  If minimum equals maximum, or if minimum is less than 5/6 of
          maximum, set minimum to 0. */
      if (fTempMinimum === fTempMaximum || fTempMinimum / fTempMaximum < 5.0 / 6.0) {
        if (this.m_bExpandWideValuesToZero) fTempMinimum = 0.0;
      }
      /*  Else (minimum is greater than or equal to 5/6 of maximum), add half
          of the visible range (expand minimum toward 0) to make the
          'shorter' data points visible. */
      else {
        if (this.m_bExpandNarrowValuesTowardZero) fTempMinimum -= (fTempMaximum - fTempMinimum) / 2.0;
      }
    }

    /*  If range is still zero-sized (e.g. when minimum is fixed), add some
        space to a variable limit. */
    if (fTempMinimum === fTempMaximum) {
      if (bAutoMaximum || !bAutoMinimum) {
        // change 0 to 1, otherwise double the value
        if (fTempMaximum === 0.0) fTempMaximum = 1.0;
        else fTempMaximum *= 2.0;
      } else {
        // change 0 to -1, otherwise halve the value
        if (fTempMinimum === 0.0) fTempMinimum = -1.0;
        else fTempMinimum /= 2.0;
      }
    }

    // *** STEP 3: calculate main interval size ***

    // base value (anchor position of the intervals)
    if (!bAutoMinimum) rExplicitIncrement.BaseValue = fTempMinimum;
    else if (!bAutoMaximum) rExplicitIncrement.BaseValue = fTempMaximum;
    else rExplicitIncrement.BaseValue = 0.0;

    // calculate automatic interval
    let bAutoDistance = this.m_aSourceScale.Distance === undefined || !(this.m_aSourceScale.Distance > 0);
    if (!bAutoDistance) rExplicitIncrement.Distance = this.m_aSourceScale.Distance!;
    /*  Restrict number of allowed intervals with user-defined distance to
        MAXIMUM_MANUAL_INCREMENT_COUNT. */
    const nMaxMainIncrementCount = bAutoDistance ? this.m_nMaximumAutoMainIncrementCount : MAXIMUM_MANUAL_INCREMENT_COUNT;

    let fDistanceMagnitude = 0.0;
    let fDistanceNormalized = 0.0;
    let bHasNormalizedDistance = false;

    // repeat calculation until number of intervals are valid
    let bNeedIteration = true;
    while (bNeedIteration) {
      if (bAutoDistance) {
        // first iteration: calculate interval size from axis limits
        if (!bHasNormalizedDistance) {
          // raw size of an interval
          const fDistance = (fTempMaximum - fTempMinimum) / nMaxMainIncrementCount;

          // if distance of is less than 1e-307, do not do anything
          if (fDistance <= 1.0e-307) {
            fDistanceNormalized = 1.0;
            fDistanceMagnitude = 1.0e-307;
          } else if (!Number.isFinite(fDistance)) {
            // fdo#43703: Handle values bigger than limits correctly
            fDistanceNormalized = 1.0;
            fDistanceMagnitude = Number.MAX_VALUE;
          } else {
            // distance magnitude (a power of 10)
            const nExponent = Math.trunc(approxFloor(Math.log10(fDistance)));
            fDistanceMagnitude = Number(`1e${nExponent}`);

            // stick normalized distance to a few predefined values
            fDistanceNormalized = fDistance / fDistanceMagnitude;
            if (fDistanceNormalized <= 1.0) fDistanceNormalized = 1.0;
            else if (fDistanceNormalized <= 2.0) fDistanceNormalized = 2.0;
            else if (fDistanceNormalized <= 5.0) fDistanceNormalized = 5.0;
            else {
              fDistanceNormalized = 1.0;
              fDistanceMagnitude *= 10;
            }
          }
          // for next iteration: distance is normalized -> use else path to increase distance
          bHasNormalizedDistance = true;
        }
        // following iterations: increase distance, use only allowed values
        else {
          if (fDistanceNormalized === 1.0) fDistanceNormalized = 2.0;
          else if (fDistanceNormalized === 2.0) fDistanceNormalized = 5.0;
          else {
            fDistanceNormalized = 1.0;
            fDistanceMagnitude *= 10;
          }
        }

        // set the resulting distance
        rExplicitIncrement.Distance = fDistanceNormalized * fDistanceMagnitude;
      }

      // *** STEP 4: additional space above or below the data points ***

      let fAxisMinimum = fTempMinimum;
      let fAxisMaximum = fTempMaximum;

      // round to entire multiples of the distance and add additional space
      if (bAutoMinimum) {
        // round to entire multiples of the distance, based on the base value
        if (this.m_bExpandBorderToIncrementRhythm) fAxisMinimum = getMinimumAtIncrement(fAxisMinimum, rExplicitIncrement);
        // additional space, if source minimum is to near at axis minimum
        if (this.m_bExpandIfValuesCloseToBorder)
          if (fAxisMinimum !== 0.0 && (fAxisMaximum - fSourceMinimum) / (fAxisMaximum - fAxisMinimum) > 20.0 / 21.0) fAxisMinimum -= rExplicitIncrement.Distance;
      }
      if (bAutoMaximum) {
        // round to entire multiples of the distance, based on the base value
        if (this.m_bExpandBorderToIncrementRhythm) fAxisMaximum = getMaximumAtIncrement(fAxisMaximum, rExplicitIncrement);
        // additional space, if source maximum is to near at axis maximum
        if (this.m_bExpandIfValuesCloseToBorder)
          if (fAxisMaximum !== 0.0 && (fSourceMaximum - fAxisMinimum) / (fAxisMaximum - fAxisMinimum) > 20.0 / 21.0) fAxisMaximum += rExplicitIncrement.Distance;
      }

      // set the resulting limits (swap back to negative range if needed)
      if (bSwapAndNegateRange) {
        rExplicitScale.Minimum = -fAxisMaximum;
        rExplicitScale.Maximum = -fAxisMinimum;
      } else {
        rExplicitScale.Minimum = fAxisMinimum;
        rExplicitScale.Maximum = fAxisMaximum;
      }

      /*  If the number of intervals is too high (e.g. due to invalid fixed
          distance or due to added space above or below data points),
          calculate again with increased distance. */
      const fDistanceCount = approxFloor((fAxisMaximum - fAxisMinimum) / rExplicitIncrement.Distance);
      bNeedIteration = Math.trunc(fDistanceCount) > nMaxMainIncrementCount;
      // if manual distance is invalid, trigger automatic calculation
      if (bNeedIteration) bAutoDistance = true;
    }
  }
}
