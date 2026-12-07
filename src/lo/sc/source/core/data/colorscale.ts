// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/colorscale.hxx reduced
// @upstream sc/source/core/data/colorscale.cxx reduced
// The conditional format entries that colour cells by their value: colour scales
// (ScColorScaleFormat, a colour between those of the scale's entries), data bars
// (ScDataBarFormat, a bar of the value's length) and icon sets (ScIconSetFormat, the icon of the
// threshold the value reaches). Their entries (ScColorScaleEntry) are a value, a percent, a
// percentile, a formula, the minimum or the maximum of the range's values. Colours are
// '#rrggbb'. Reduced: no ScFormulaListener (nothing repaints when a cell changes; the view
// repaints after every edit anyway), the range's values are cached by the conditional format only
// while rendering (ScColorFormat::getValues), a formula entry is evaluated by a formula cell
// outside the document each time; getBitmap is the shell's (the icons are colibre's SVGs).
import { approxFloor } from '../../../../sal/rtl/math.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';
import { ScAddress } from '../../../inc/address.ts';
import type { ScDataBarInfo, ScIconSetInfo } from '../../../inc/fillinfo.ts';
import type { RefUpdateContext } from '../../../inc/refupdatecontext.ts';
import type { ScTokenArray } from '../tool/token.ts';
import { ScConditionMode, ScFormatEntry, ScFormatEntryType, type ScConditionalFormat } from './conditio.ts';
import type { ScDocument } from './document.ts';
import { ScFormulaCell } from './formulacell.ts';
import type { ScRangeList } from '../../../inc/rangelst.ts';

// don't change the order
// they are also used in the dialog to determine the position
// in the list box
export const ScColorScaleEntryType = {
  COLORSCALE_AUTO: 0,
  COLORSCALE_MIN: 1,
  COLORSCALE_MAX: 2,
  COLORSCALE_PERCENTILE: 3,
  COLORSCALE_VALUE: 4,
  COLORSCALE_PERCENT: 5,
  COLORSCALE_FORMULA: 6,
} as const;
export type ScColorScaleEntryType = (typeof ScColorScaleEntryType)[keyof typeof ScColorScaleEntryType];
const { COLORSCALE_AUTO, COLORSCALE_MIN, COLORSCALE_MAX, COLORSCALE_PERCENTILE, COLORSCALE_VALUE, COLORSCALE_PERCENT, COLORSCALE_FORMULA } = ScColorScaleEntryType;

export const COL_BLACK = '#000000';
/** COL_LIGHTRED, the default colour of negative data bars. */
export const COL_LIGHTRED = '#ff0000';

const lcl_rgb = (c: string): [number, number, number] => {
  const n = parseInt(c.replace('#', '').slice(0, 6), 16) || 0;
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
};
const lcl_hex = (r: number, g: number, b: number): string => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
/** Color::IsRGBEqual */
const IsRGBEqual = (a: string, b: string): boolean => lcl_rgb(a).every((v, i) => v === lcl_rgb(b)[i]);

export class ScColorScaleEntry {
  private mnVal: number;
  private mpCell: ScFormulaCell | null = null;
  private mpFormat: ScConditionalFormat | null = null;
  private maColor: string;
  private meType: ScColorScaleEntryType;
  private meMode: ScConditionMode;

  /** An entry of a value and colour, or a copy of an entry (for rDoc's document). */
  constructor(nVal: number | ScColorScaleEntry = 0, rCol = COL_BLACK, eType: ScColorScaleEntryType = COLORSCALE_VALUE, eMode: ScConditionMode = ScConditionMode.EqGreater, rDoc?: ScDocument) {
    if (nVal instanceof ScColorScaleEntry) {
      const rEntry = nVal;
      this.mnVal = rEntry.mnVal;
      this.mpFormat = rEntry.mpFormat;
      this.maColor = rEntry.maColor;
      this.meType = rEntry.meType;
      this.meMode = rEntry.meMode;
      if (rEntry.mpCell) this.mpCell = new ScFormulaCell(rDoc ?? rEntry.mpCell.GetDocument(), rEntry.mpCell.aPos, rEntry.mpCell.GetCode().Clone());
      return;
    }
    this.mnVal = nVal;
    this.maColor = rCol;
    this.meType = eType;
    this.meMode = eMode;
  }

  GetColor(): string { return this.maColor; }
  SetColor(rColor: string): void { this.maColor = rColor; }

  SetFormula(rFormula: string, rDoc: ScDocument, rAddr: ScAddress, eGrammar: FormulaGrammar.Grammar = FormulaGrammar.GRAM_DEFAULT): void {
    this.mpCell = new ScFormulaCell(rDoc, rAddr, rFormula, eGrammar);
  }

  GetFormula(): ScTokenArray | null;
  GetFormula(eGrammar: FormulaGrammar.Grammar): string;
  GetFormula(eGrammar?: FormulaGrammar.Grammar): ScTokenArray | null | string {
    if (eGrammar === undefined) return this.mpCell ? this.mpCell.GetCode() : null;
    if (this.mpCell) return this.mpCell.GetFormula(eGrammar);
    return '';
  }

  GetValue(): number {
    if (this.mpCell) {
      // a fresh cell: nothing tells the entry's cell that the cells it refers to changed
      const pCell = new ScFormulaCell(this.mpCell.GetDocument(), this.mpCell.aPos, this.mpCell.GetCode());
      pCell.Interpret();
      if (pCell.IsValue()) return pCell.GetValue();

      return Number.MAX_VALUE;
    }

    return this.mnVal;
  }

  GetMode(): ScConditionMode { return this.meMode; }
  SetMode(eMode: ScConditionMode): void { this.meMode = eMode; }

  SetValue(nValue: number): void {
    this.mnVal = nValue;
    this.mpCell = null;
  }

  UpdateReference(rCxt: RefUpdateContext): void {
    if (!this.mpCell) return;

    this.mpCell.UpdateReference(rCxt);
  }

  GetType(): ScColorScaleEntryType { return this.meType; }
  SetType(eType: ScColorScaleEntryType): void {
    this.meType = eType;
    if (eType !== COLORSCALE_FORMULA) this.mpCell = null;
  }

  SetRepaintCallback(pFormat: ScConditionalFormat | null): void { this.mpFormat = pFormat; }
  /** The conditional format the entry belongs to. */
  GetFormat(): ScConditionalFormat | null { return this.mpFormat; }
}

/** databar::ScAxisPosition */
export const ScAxisPosition = { NONE: 0, AUTOMATIC: 1, MIDDLE: 2 } as const;
export type ScAxisPosition = (typeof ScAxisPosition)[keyof typeof ScAxisPosition];

export class ScDataBarFormatData {
  /** Color for all Positive Values and if mbNeg == false also for negative ones */
  maPositiveColor = COL_BLACK;
  /** Specifies the color for negative values. This is optional and depends on mbNeg.
      Default color is 0xFF0000, this value is not set */
  mxNegativeColor: string | null = null;
  /** Color of the axis if used. Default color is black */
  maAxisColor = COL_BLACK;
  /** Paint the bars with gradient. If this is used the default is to draw with borders.
      Default is true */
  mbGradient = true;
  /** Use different color for negative values. Color is specified in mpNegativeColor and defaults
      to 0xFF0000. Default is true */
  mbNeg = true; //differentiate between negative values
  /** Paint negative values into the same direction as positive values. If false we will set the
      mid point according to the upper and lower limit and negative values are painted to the left
      and positive to the right. Default is false */
  meAxisPosition: ScAxisPosition = ScAxisPosition.AUTOMATIC;
  /** Minimal length of a databar in percent of cell length. Value has to be in the range [0, 100) */
  mnMinLength = 0;
  /** Maximal length of a databar in percent of cell length. Value has to be in the range (0, 100] */
  mnMaxLength = 100;
  /** If TRUE we only show the bar and not the value */
  mbOnlyBar = false;
  mpUpperLimit: ScColorScaleEntry = new ScColorScaleEntry();
  mpLowerLimit: ScColorScaleEntry = new ScColorScaleEntry();

  constructor(r?: ScDataBarFormatData, rDoc?: ScDocument) {
    if (!r) return;
    this.maPositiveColor = r.maPositiveColor;
    this.maAxisColor = r.maAxisColor;
    this.mbGradient = r.mbGradient;
    this.mbNeg = r.mbNeg;
    this.meAxisPosition = r.meAxisPosition;
    this.mnMinLength = r.mnMinLength;
    this.mnMaxLength = r.mnMaxLength;
    this.mbOnlyBar = r.mbOnlyBar;
    this.mxNegativeColor = r.mxNegativeColor;
    this.mpLowerLimit = new ScColorScaleEntry(r.mpLowerLimit, undefined, undefined, undefined, rDoc);
    this.mpUpperLimit = new ScColorScaleEntry(r.mpUpperLimit, undefined, undefined, undefined, rDoc);
  }
}

export const ScIconSetType = {
  IconSet_3Arrows: 0,
  IconSet_3ArrowsGray: 1,
  IconSet_3Flags: 2,
  IconSet_3TrafficLights1: 3,
  IconSet_3TrafficLights2: 4,
  IconSet_3Signs: 5,
  IconSet_3Symbols: 6,
  IconSet_3Symbols2: 7,
  IconSet_3Smilies: 8,
  IconSet_3Stars: 9,
  IconSet_3Triangles: 10,
  IconSet_3ColorSmilies: 11,
  IconSet_4Arrows: 12,
  IconSet_4ArrowsGray: 13,
  IconSet_4RedToBlack: 14,
  IconSet_4Rating: 15,
  IconSet_4TrafficLights: 16,
  IconSet_5Arrows: 17,
  IconSet_5ArrowsGray: 18,
  IconSet_5Ratings: 19,
  IconSet_5Quarters: 20,
  IconSet_5Boxes: 21,
} as const;
export type ScIconSetType = (typeof ScIconSetType)[keyof typeof ScIconSetType];
const T = ScIconSetType;

export interface ScIconSetMap {
  aName: string;
  eType: ScIconSetType;
  nElements: number;
}

/** The range's values, sorted (ScColorFormat). */
export abstract class ScColorFormat extends ScFormatEntry {
  protected mpParent: ScConditionalFormat | null = null;

  GetRange(): ScRangeList { return this.mpParent!.GetRange(); }

  SetCache(aValues: number[]): void {
    if (!this.mpParent) return;

    this.mpParent.SetCache(aValues);
  }

  GetCache(): number[] {
    if (!this.mpParent) return [];

    const pRes = this.mpParent.GetCache();
    if (pRes) return pRes;

    return [];
  }

  SetParent(pParent: ScConditionalFormat | null): void { this.mpParent = pParent; }

  protected getValues(): number[] {
    const pCache = this.mpParent!.GetCache();
    if (pCache && pCache.length) return pCache;

    const rValues: number[] = [];

    const aRanges = this.GetRange();
    for (const rRange of aRanges) {
      const nTab = rRange.aStart.Tab();

      let nColStart = rRange.aStart.Col();
      let nRowStart = rRange.aStart.Row();
      let nColEnd = rRange.aEnd.Col();
      let nRowEnd = rRange.aEnd.Row();

      if (nRowEnd === this.mrDoc.MaxRow()) {
        const r = this.mrDoc.ShrinkToUsedDataArea(nTab, nColStart, nRowStart, nColEnd, nRowEnd, false);
        ({ nStartCol: nColStart, nStartRow: nRowStart, nEndCol: nColEnd, nEndRow: nRowEnd } = r);
      }
      for (let nCol = nColStart; nCol <= nColEnd; ++nCol) {
        for (let nRow = nRowStart; nRow <= nRowEnd; ++nRow) {
          const aAddr = new ScAddress(nCol, nRow, nTab);
          const rCell = this.mrDoc.GetRefCellValue(aAddr);
          if (rCell.hasNumeric()) {
            const aVal = rCell.getValue();
            rValues.push(aVal);
          }
        }
      }
    }

    rValues.sort((a, b) => a - b);
    this.SetCache(rValues);
    return rValues;
  }

  protected getMinValue(): number {
    const rValues = this.getValues();
    if (!rValues.length) return 0;
    return rValues[0]!;
  }

  protected getMaxValue(): number {
    const rValues = this.getValues();
    if (!rValues.length) return 0;
    return rValues[rValues.length - 1]!;
  }

  override updateValues(): void {
    this.getMinValue();
    this.getMaxValue();
  }
}

function GetColorValue(nVal: number, nVal1: number, nColVal1: number, nVal2: number, nColVal2: number): number {
  if (nVal <= nVal1) return nColVal1;

  if (nVal >= nVal2) return nColVal2;

  const nColVal = (Math.trunc(((nVal - nVal1) / (nVal2 - nVal1)) * (nColVal2 - nColVal1)) + nColVal1) & 0xff;
  return nColVal;
}

function CalcColor(nVal: number, nVal1: number, rCol1: string, nVal2: number, rCol2: string): string {
  const c1 = lcl_rgb(rCol1);
  const c2 = lcl_rgb(rCol2);
  const nColRed = GetColorValue(nVal, nVal1, c1[0], nVal2, c2[0]);
  const nColBlue = GetColorValue(nVal, nVal1, c1[2], nVal2, c2[2]);
  const nColGreen = GetColorValue(nVal, nVal1, c1[1], nVal2, c2[1]);

  return lcl_hex(nColRed, nColGreen, nColBlue);
}

/**
 * @param rArray sorted vector of the array
 * @param fPercentile percentile
 */
function GetPercentile(rArray: number[], fPercentile: number): number | null {
  if (!rArray.length) {
    // An empty getValues() is invalid for COLORSCALE_PERCENTILE.
    return null;
  }

  if (fPercentile < 0) return rArray[0]!;

  fPercentile = Math.min(1.0, fPercentile);

  const nSize = rArray.length;
  const fFloor = approxFloor(fPercentile * (nSize - 1));
  const nIndex = fFloor;
  const fDiff = fPercentile * (nSize - 1) - fFloor;
  if (fDiff === 0.0 || nIndex === nSize - 1) return rArray[nIndex]!;
  else {
    const fVal = rArray[nIndex]!;
    return fVal + fDiff * (rArray[nIndex + 1]! - fVal);
  }
}

export class ScColorScaleFormat extends ScColorFormat {
  private maColorScales: ScColorScaleEntry[] = [];

  constructor(rDoc: ScDocument, rFormat?: ScColorScaleFormat) {
    super(rDoc);
    if (rFormat) {
      for (const rxEntry of rFormat.maColorScales) this.maColorScales.push(new ScColorScaleEntry(rxEntry, undefined, undefined, undefined, rDoc));
    }
  }

  Clone(rDoc?: ScDocument): ScColorScaleFormat { return new ScColorScaleFormat(rDoc ?? this.mrDoc, this); }

  override SetParent(pFormat: ScConditionalFormat | null): void {
    for (const itr of this.maColorScales) itr.SetRepaintCallback(pFormat);
    super.SetParent(pFormat);
  }

  AddEntry(pEntry: ScColorScaleEntry): void {
    this.maColorScales.push(pEntry);
    pEntry.SetRepaintCallback(this.mpParent);
  }

  override IsEqual(rOther: ScFormatEntry, _bIgnoreSrcPos: boolean): boolean {
    if (this.GetType() !== rOther.GetType()) return false;

    const r = rOther as ScColorScaleFormat;

    if (this.maColorScales.length !== r.maColorScales.length) return false;
    for (let i = 0; i < this.maColorScales.length; ++i) {
      const a = this.maColorScales[i]!;
      const b = r.maColorScales[i]!;
      if (!IsRGBEqual(a.GetColor(), b.GetColor()) || a.GetType() !== b.GetType() || a.GetValue() !== b.GetValue()) return false;
    }

    return true;
  }

  private GetMinValue(): number {
    const itr = this.maColorScales[0]!;

    if (itr.GetType() === COLORSCALE_VALUE || itr.GetType() === COLORSCALE_FORMULA) return itr.GetValue();
    else {
      return this.getMinValue();
    }
  }

  private GetMaxValue(): number {
    const itr = this.maColorScales[this.maColorScales.length - 1]!;

    if (itr.GetType() === COLORSCALE_VALUE || itr.GetType() === COLORSCALE_FORMULA) return itr.GetValue();
    else {
      return this.getMaxValue();
    }
  }

  private calcMinMax(): { rMin: number; rMax: number } {
    return { rMin: this.GetMinValue(), rMax: this.GetMaxValue() };
  }

  private CalcValue(nMin: number, nMax: number, itr: ScColorScaleEntry): number | null {
    switch (itr.GetType()) {
      case COLORSCALE_PERCENT:
        return nMin + (nMax - nMin) * (itr.GetValue() / 100);
      case COLORSCALE_MIN:
        return nMin;
      case COLORSCALE_MAX:
        return nMax;
      case COLORSCALE_PERCENTILE: {
        const rValues = this.getValues();
        if (rValues.length === 1) return rValues[0]!;
        else {
          const fPercentile = itr.GetValue() / 100.0;
          return GetPercentile(rValues, fPercentile);
        }
      }

      default:
        break;
    }

    return itr.GetValue();
  }

  GetColor(rAddr: ScAddress): string | null {
    const rCell = this.mrDoc.GetRefCellValue(rAddr);
    if (!rCell.hasNumeric()) return null;

    // now we have for sure a value
    const nVal = rCell.getValue();

    if (this.maColorScales.length < 2) return null;

    const { rMin: nMin, rMax: nMax } = this.calcMinMax();

    // this check is for safety
    if (nMin > nMax) return null;

    let i = 0;
    let itr = this.maColorScales[i]!;

    const aValMin = this.CalcValue(nMin, nMax, itr);
    let rColMin = itr.GetColor();
    itr = this.maColorScales[++i]!;
    const aValMax = this.CalcValue(nMin, nMax, itr);
    let rColMax = itr.GetColor();

    if (aValMin === null || aValMax === null) return null;
    let nValMin = aValMin;
    let nValMax = aValMax;

    // tdf#155321 for the last percentile value, use always the end of the color scale,
    // i.e. not the first possible color in the case of repeating values
    const bEqual = COLORSCALE_PERCENTILE === itr.GetType() && nVal === nMax && nVal === nValMax;

    ++i;
    while (i < this.maColorScales.length && (nVal > nValMax || bEqual)) {
      itr = this.maColorScales[i]!;
      rColMin = rColMax;
      nValMin = !bEqual ? nValMax : nValMax - 1;
      rColMax = itr.GetColor();
      nValMax = this.CalcValue(nMin, nMax, itr)!;
      ++i;
    }

    const aColor = CalcColor(nVal, nValMin, rColMin, nValMax, rColMax);

    return aColor;
  }

  UpdateReference(rCxt: RefUpdateContext): void {
    for (const itr of this.maColorScales) itr.UpdateReference(rCxt);
  }

  GetType(): ScFormatEntryType { return ScFormatEntryType.Colorscale; }

  [Symbol.iterator](): Iterator<ScColorScaleEntry> { return this.maColorScales[Symbol.iterator](); }
  GetEntry(nPos: number): ScColorScaleEntry | null {
    if (this.maColorScales.length <= nPos) return null;

    return this.maColorScales[nPos]!;
  }
  size(): number { return this.maColorScales.length; }

  /**
   * Makes sure that the maColorScales contain at least 2 entries.
   * Should be called when it is not sure that the format is valid.
   */
  EnsureSize(): void {
    if (this.maColorScales.length < 2) {
      // TODO: create 2 valid entries
    }
  }
}

export class ScDataBarFormat extends ScColorFormat {
  private mpFormatData: ScDataBarFormatData;

  constructor(rDoc: ScDocument, rFormat?: ScDataBarFormat) {
    super(rDoc);
    this.mpFormatData = rFormat ? new ScDataBarFormatData(rFormat.mpFormatData, rDoc) : new ScDataBarFormatData();
  }

  SetDataBarData(pData: ScDataBarFormatData): void {
    this.mpFormatData = pData;
    if (this.mpParent) {
      this.mpFormatData.mpUpperLimit.SetRepaintCallback(this.mpParent);
      this.mpFormatData.mpLowerLimit.SetRepaintCallback(this.mpParent);
    }
  }

  GetDataBarData(): ScDataBarFormatData { return this.mpFormatData; }

  Clone(rDoc?: ScDocument): ScDataBarFormat { return new ScDataBarFormat(rDoc ?? this.mrDoc, this); }

  override SetParent(pFormat: ScConditionalFormat | null): void {
    this.mpFormatData.mpUpperLimit.SetRepaintCallback(pFormat);
    this.mpFormatData.mpLowerLimit.SetRepaintCallback(pFormat);
    super.SetParent(pFormat);
  }

  GetType(): ScFormatEntryType { return ScFormatEntryType.Databar; }

  override IsEqual(rOther: ScFormatEntry, _bIgnoreSrcPos: boolean): boolean {
    if (this.GetType() !== rOther.GetType()) return false;

    const r = rOther as ScDataBarFormat;
    const a = this.mpFormatData;
    const b = r.mpFormatData;

    let bEq = IsRGBEqual(a.maAxisColor, b.maAxisColor)
      && IsRGBEqual(a.maPositiveColor, b.maPositiveColor)
      && a.mxNegativeColor === b.mxNegativeColor
      && a.meAxisPosition === b.meAxisPosition
      && a.mbGradient === b.mbGradient
      && a.mbOnlyBar === b.mbOnlyBar;

    if (a.mpUpperLimit.GetType() === b.mpUpperLimit.GetType() && bEq) {
      bEq = IsRGBEqual(a.mpUpperLimit.GetColor(), b.mpUpperLimit.GetColor()) && a.mpUpperLimit.GetValue() === b.mpUpperLimit.GetValue();
    }

    if (a.mpLowerLimit.GetType() === b.mpLowerLimit.GetType() && bEq) {
      bEq = IsRGBEqual(a.mpLowerLimit.GetColor(), b.mpLowerLimit.GetColor()) && a.mpLowerLimit.GetValue() === b.mpLowerLimit.GetValue();
    }

    return bEq;
  }

  UpdateReference(rCxt: RefUpdateContext): void {
    this.mpFormatData.mpUpperLimit.UpdateReference(rCxt);
    this.mpFormatData.mpLowerLimit.UpdateReference(rCxt);
  }

  private getMin(nMin: number, nMax: number): number | null {
    switch (this.mpFormatData.mpLowerLimit.GetType()) {
      case COLORSCALE_MIN:
        return nMin;

      case COLORSCALE_AUTO:
        return Math.min(0, nMin);

      case COLORSCALE_PERCENT:
        return nMin + ((nMax - nMin) / 100) * this.mpFormatData.mpLowerLimit.GetValue();

      case COLORSCALE_PERCENTILE: {
        const fPercentile = this.mpFormatData.mpLowerLimit.GetValue() / 100.0;
        const rValues = this.getValues();
        return GetPercentile(rValues, fPercentile);
      }

      default:
        break;
    }

    return this.mpFormatData.mpLowerLimit.GetValue();
  }

  private getMax(nMin: number, nMax: number): number | null {
    switch (this.mpFormatData.mpUpperLimit.GetType()) {
      case COLORSCALE_MAX:
        return nMax;
      case COLORSCALE_AUTO:
        return Math.max(0, nMax);
      case COLORSCALE_PERCENT:
        return nMin + ((nMax - nMin) / 100) * this.mpFormatData.mpUpperLimit.GetValue();
      case COLORSCALE_PERCENTILE: {
        const fPercentile = this.mpFormatData.mpUpperLimit.GetValue() / 100.0;
        const rValues = this.getValues();
        return GetPercentile(rValues, fPercentile);
      }

      default:
        break;
    }

    return this.mpFormatData.mpUpperLimit.GetValue();
  }

  GetDataBarInfo(rAddr: ScAddress): ScDataBarInfo | null {
    const rCell = this.mrDoc.GetRefCellValue(rAddr);
    if (!rCell.hasNumeric()) return null;

    // now we have for sure a value

    const nValMin = this.getMinValue();
    const nValMax = this.getMaxValue();
    const aMin = this.getMin(nValMin, nValMax);
    const aMax = this.getMax(nValMin, nValMax);
    if (aMin === null || aMax === null) return null;

    let nMin = aMin;
    let nMax = aMax;

    const nMinLength = this.mpFormatData.mnMinLength;
    const nMaxLength = this.mpFormatData.mnMaxLength;

    const nValue = rCell.getValue();

    const pInfo: ScDataBarInfo = { mnZero: 0, maColor: COL_BLACK, mnLength: 0, mbGradient: true, mbShowValue: true, maAxisColor: COL_BLACK };
    if (this.mpFormatData.meAxisPosition === ScAxisPosition.NONE) {
      if (nValue <= nMin) {
        pInfo.mnLength = nMinLength;
      } else if (nValue >= nMax) {
        pInfo.mnLength = nMaxLength;
      } else {
        const nDiff = nMax - nMin;
        pInfo.mnLength = nMinLength + ((nValue - nMin) / nDiff) * (nMaxLength - nMinLength);
      }
      pInfo.mnZero = 0;
    } else if (this.mpFormatData.meAxisPosition === ScAxisPosition.AUTOMATIC) {
      // if auto is used we may need to adjust it
      // for the length calculation
      if (this.mpFormatData.mpLowerLimit.GetType() === COLORSCALE_AUTO && nMin > 0) nMin = 0;
      if (this.mpFormatData.mpUpperLimit.GetType() === COLORSCALE_MAX && nMax < 0) nMax = 0;

      //calculate the zero position first
      if (nMin < 0) {
        if (nMax < 0) pInfo.mnZero = 100;
        else {
          pInfo.mnZero = (-100 * nMin) / (nMax - nMin);
        }
      } else pInfo.mnZero = 0;

      const nMinNonNegative = Math.max(0.0, nMin);
      const nMaxNonPositive = Math.min(0.0, nMax);
      //calculate the length
      if (nValue < 0 && nMin < 0) {
        if (nValue < nMin) pInfo.mnLength = -100;
        else pInfo.mnLength = (-100 * (nValue - nMaxNonPositive)) / (nMin - nMaxNonPositive);
      } else {
        if (nValue > nMax) pInfo.mnLength = 100;
        else if (nValue <= nMin) pInfo.mnLength = 0;
        else pInfo.mnLength = (100 * (nValue - nMinNonNegative)) / (nMax - nMinNonNegative);
      }
    } else if (this.mpFormatData.meAxisPosition === ScAxisPosition.MIDDLE) {
      pInfo.mnZero = 50;
      const nAbsMax = Math.max(Math.abs(nMin), Math.abs(nMax));
      if (nValue < 0 && nMin < 0) {
        if (nValue < nMin) pInfo.mnLength = nMaxLength * (nMin / nAbsMax);
        else pInfo.mnLength = nMaxLength * (nValue / nAbsMax);
      } else {
        if (nValue > nMax) pInfo.mnLength = nMaxLength * (nMax / nAbsMax);
        else pInfo.mnLength = nMaxLength * (Math.max(nValue, nMin) / nAbsMax);
      }
    }

    // set color
    if (this.mpFormatData.mbNeg && nValue < 0) {
      if (this.mpFormatData.mxNegativeColor) {
        pInfo.maColor = this.mpFormatData.mxNegativeColor;
      } else {
        // default negative color is red
        pInfo.maColor = COL_LIGHTRED;
      }
    } else pInfo.maColor = this.mpFormatData.maPositiveColor;

    pInfo.mbGradient = this.mpFormatData.mbGradient;
    pInfo.mbShowValue = !this.mpFormatData.mbOnlyBar;
    pInfo.maAxisColor = this.mpFormatData.maAxisColor;

    return pInfo;
  }

  EnsureSize(): void {}
}

function Compare(nVal1: number, nVal2: number, itr: ScColorScaleEntry): boolean {
  switch (itr.GetMode()) {
    case ScConditionMode.Equal:
      return nVal1 === nVal2;
    case ScConditionMode.Less:
      return nVal1 < nVal2;
    case ScConditionMode.Greater:
      return nVal1 > nVal2;
    case ScConditionMode.EqLess:
      return nVal1 <= nVal2;
    case ScConditionMode.EqGreater:
      return nVal1 >= nVal2;
    case ScConditionMode.NotEqual:
      return nVal1 !== nVal2;
    default:
      break;
  }
  return false;
}

export class ScIconSetFormatData {
  eIconSetType: ScIconSetType;
  mbShowValue = true;
  /** Specifies whether the icons should be shown in reverse order */
  mbReverse = false;
  m_Entries: ScColorScaleEntry[] = [];
  mbCustom = false;
  // the pair points to exactly one image
  // pair[1] == -1 means no image
  maCustomVector: [ScIconSetType, number][] = [];

  constructor(eType: ScIconSetType | ScIconSetFormatData = T.IconSet_3Arrows, rDoc?: ScDocument) {
    if (typeof eType === 'number') {
      this.eIconSetType = eType;
      return;
    }
    const rOther = eType;
    this.eIconSetType = rOther.eIconSetType;
    this.mbShowValue = rOther.mbShowValue;
    this.mbReverse = rOther.mbReverse;
    this.mbCustom = rOther.mbCustom;
    this.maCustomVector = rOther.maCustomVector.map((p) => [p[0], p[1]]);
    for (const it of rOther.m_Entries) this.m_Entries.push(new ScColorScaleEntry(it, undefined, undefined, undefined, rDoc));
  }
}

export class ScIconSetFormat extends ScColorFormat {
  private mpFormatData: ScIconSetFormatData;

  constructor(rDoc: ScDocument, rFormat?: ScIconSetFormat) {
    super(rDoc);
    this.mpFormatData = rFormat ? new ScIconSetFormatData(rFormat.mpFormatData, rDoc) : new ScIconSetFormatData();
  }

  Clone(rDoc?: ScDocument): ScIconSetFormat { return new ScIconSetFormat(rDoc ?? this.mrDoc, this); }

  override SetParent(pFormat: ScConditionalFormat | null): void {
    for (const itr of this.mpFormatData.m_Entries) itr.SetRepaintCallback(pFormat);
    super.SetParent(pFormat);
  }

  SetIconSetData(pFormatData: ScIconSetFormatData): void {
    this.mpFormatData = pFormatData;
    this.SetParent(this.mpParent);
  }

  GetIconSetData(): ScIconSetFormatData { return this.mpFormatData; }

  GetIconSetInfo(rAddr: ScAddress): ScIconSetInfo | null {
    const rCell = this.mrDoc.GetRefCellValue(rAddr);
    if (!rCell.hasNumeric()) return null;

    // now we have for sure a value
    const nVal = rCell.getValue();

    if (this.mpFormatData.m_Entries.length < 3) return null;

    const nMin = this.GetMinValue();
    const nMax = this.GetMaxValue();

    let nIndex = -1;
    let eMode: ScConditionMode = ScConditionMode.EqGreater;
    let nValRef = 0;
    let i = 0;
    for (const itr of this.mpFormatData.m_Entries) {
      nValRef = this.CalcValue(nMin, nMax, itr)!;
      if (Compare(nVal, nValRef, itr)) {
        nIndex = i;
        eMode = itr.GetMode();
      }
      i++;
    }

    if (nIndex === -1) return null;

    const pInfo: ScIconSetInfo = { nIconIndex: 0, eIconSetType: T.IconSet_3Arrows, eConditionMode: eMode, mnHeight: 0, mbShowValue: true };
    const aFontHeight = this.mrDoc.GetPattern(rAddr).GetItem('ATTR_FONT_HEIGHT');
    pInfo.mnHeight = aFontHeight;

    if (this.mpFormatData.mbReverse) {
      const nMaxIndex = this.mpFormatData.m_Entries.length - 1;
      nIndex = nMaxIndex - nIndex;
    }

    if (this.mpFormatData.mbCustom && this.mpFormatData.maCustomVector.length > nIndex) {
      const eCustomType = this.mpFormatData.maCustomVector[nIndex]![0];
      const nCustomIndex = this.mpFormatData.maCustomVector[nIndex]![1];
      if (nCustomIndex === -1) {
        return null;
      }

      pInfo.eIconSetType = eCustomType;
      pInfo.nIconIndex = nCustomIndex;
    } else {
      pInfo.nIconIndex = nIndex;
      pInfo.eIconSetType = this.mpFormatData.eIconSetType;
    }

    pInfo.mbShowValue = this.mpFormatData.mbShowValue;
    pInfo.eConditionMode = eMode;
    return pInfo;
  }

  GetType(): ScFormatEntryType { return ScFormatEntryType.Iconset; }

  override IsEqual(rOther: ScFormatEntry, _bIgnoreSrcPos: boolean): boolean {
    // not upstream (ScFormatEntry::IsEqual, false): the type, options and entries
    if (!(rOther instanceof ScIconSetFormat)) return false;
    const a = this.mpFormatData;
    const b = rOther.mpFormatData;
    return a.eIconSetType === b.eIconSetType && a.mbShowValue === b.mbShowValue && a.mbReverse === b.mbReverse && a.m_Entries.length === b.m_Entries.length
      && a.m_Entries.every((e, i) => e.GetType() === b.m_Entries[i]!.GetType() && e.GetMode() === b.m_Entries[i]!.GetMode() && e.GetValue() === b.m_Entries[i]!.GetValue());
  }

  UpdateReference(rCxt: RefUpdateContext): void {
    for (const itr of this.mpFormatData.m_Entries) itr.UpdateReference(rCxt);
  }

  [Symbol.iterator](): Iterator<ScColorScaleEntry> { return this.mpFormatData.m_Entries[Symbol.iterator](); }
  size(): number { return this.mpFormatData.m_Entries.length; }

  private GetMinValue(): number {
    const itr = this.mpFormatData.m_Entries[0]!;

    if (itr.GetType() === COLORSCALE_VALUE || itr.GetType() === COLORSCALE_FORMULA) return itr.GetValue();
    else {
      return this.getMinValue();
    }
  }

  private GetMaxValue(): number {
    const itr = this.mpFormatData.m_Entries[this.mpFormatData.m_Entries.length - 1]!;

    if (itr.GetType() === COLORSCALE_VALUE || itr.GetType() === COLORSCALE_FORMULA) return itr.GetValue();
    else {
      return this.getMaxValue();
    }
  }

  private CalcValue(nMin: number, nMax: number, itr: ScColorScaleEntry): number | null {
    switch (itr.GetType()) {
      case COLORSCALE_PERCENT:
        return nMin + (nMax - nMin) * (itr.GetValue() / 100);
      case COLORSCALE_MIN:
        return nMin;
      case COLORSCALE_MAX:
        return nMax;
      case COLORSCALE_PERCENTILE: {
        const rValues = this.getValues();
        if (rValues.length === 1) return rValues[0]!;
        else {
          const fPercentile = itr.GetValue() / 100.0;
          return GetPercentile(rValues, fPercentile);
        }
      }
      default:
        break;
    }

    return itr.GetValue();
  }

  static readonly g_IconSetMap: readonly ScIconSetMap[] = [
    { aName: '3Arrows', eType: T.IconSet_3Arrows, nElements: 3 },
    { aName: '3ArrowsGray', eType: T.IconSet_3ArrowsGray, nElements: 3 },
    { aName: '3Flags', eType: T.IconSet_3Flags, nElements: 3 },
    { aName: '3TrafficLights1', eType: T.IconSet_3TrafficLights1, nElements: 3 },
    { aName: '3TrafficLights2', eType: T.IconSet_3TrafficLights2, nElements: 3 },
    { aName: '3Signs', eType: T.IconSet_3Signs, nElements: 3 },
    { aName: '3Symbols', eType: T.IconSet_3Symbols, nElements: 3 },
    { aName: '3Symbols2', eType: T.IconSet_3Symbols2, nElements: 3 },
    { aName: '3Smilies', eType: T.IconSet_3Smilies, nElements: 3 },
    { aName: '3ColorSmilies', eType: T.IconSet_3ColorSmilies, nElements: 3 },
    { aName: '3Stars', eType: T.IconSet_3Stars, nElements: 3 },
    { aName: '3Triangles', eType: T.IconSet_3Triangles, nElements: 3 },
    { aName: '4Arrows', eType: T.IconSet_4Arrows, nElements: 4 },
    { aName: '4ArrowsGray', eType: T.IconSet_4ArrowsGray, nElements: 4 },
    { aName: '4RedToBlack', eType: T.IconSet_4RedToBlack, nElements: 4 },
    { aName: '4Rating', eType: T.IconSet_4Rating, nElements: 4 },
    { aName: '4TrafficLights', eType: T.IconSet_4TrafficLights, nElements: 4 },
    { aName: '5Arrows', eType: T.IconSet_5Arrows, nElements: 5 },
    { aName: '5ArrowsGray', eType: T.IconSet_5ArrowsGray, nElements: 5 },
    { aName: '5Rating', eType: T.IconSet_5Ratings, nElements: 5 },
    { aName: '5Quarters', eType: T.IconSet_5Quarters, nElements: 5 },
    { aName: '5Boxes', eType: T.IconSet_5Boxes, nElements: 5 },
  ];

  static getIconSetName(eType: ScIconSetType): string {
    const pMap = findIconSetType(eType);
    if (pMap) return pMap.aName;

    return '';
  }

  static getIconSetElements(eType: ScIconSetType): number {
    const pMap = findIconSetType(eType);
    if (pMap) return pMap.nElements;

    return 0;
  }

  /** The image of an icon: its path in the icon theme (sc/res/icon-set-….png). */
  static getIconName(eType: ScIconSetType, nIndex: number): string {
    let sBitmap = '';
    for (const i of aBitmapMap) {
      if (i.eType === eType) {
        sBitmap = i.pBitmaps[nIndex] ?? '';
        break;
      }
    }
    return sBitmap;
  }

  /**
   * Makes sure that the mpFormatData does not contain valid entries.
   * Should be called when it is not sure that the format is valid.
   */
  EnsureSize(): void {}
}

const BMP = (s: string) => `sc/res/icon-set-${s}.png`;
const BMP_ICON_SET_CIRCLES1_GRAY = BMP('circles1-gray');
const BMP_ICON_SET_CIRCLES1_GREEN = BMP('circles1-green');
const BMP_ICON_SET_CIRCLES1_YELLOW = BMP('circles1-yellow');
const BMP_ICON_SET_CIRCLES1_RED = BMP('circles1-red');
const BMP_ICON_SET_BARS_EMPTY = BMP('bars-empty');
const BMP_ICON_SET_BARS_ONE_QUARTER = BMP('bars-one-quarter');
const BMP_ICON_SET_BARS_HALF = BMP('bars-half');
const BMP_ICON_SET_BARS_THREE_QUARTER = BMP('bars-three-quarters');
const BMP_ICON_SET_BARS_FULL = BMP('bars-full');
const BMP_ICON_SET_CIRCLES2_DARK_GRAY = BMP('circles2-dark-gray');
const BMP_ICON_SET_CIRCLES2_LIGHT_GRAY = BMP('circles2-light-gray');
const BMP_ICON_SET_CIRCLES2_LIGHT_RED = BMP('circles2-light-red');
const BMP_ICON_SET_CIRCLES2_DARK_RED = BMP('circles2-dark-red');
const BMP_ICON_SET_COLORARROWS_DOWN = BMP('colorarrows-down');
const BMP_ICON_SET_COLORARROWS_SLIGHTLY_DOWN = BMP('colorarrows-slightly-down');
const BMP_ICON_SET_COLORARROWS_SAME = BMP('colorarrows-same');
const BMP_ICON_SET_COLORARROWS_SLIGHTLY_UP = BMP('colorarrows-slightly-up');
const BMP_ICON_SET_COLORARROWS_UP = BMP('colorarrows-up');
const BMP_ICON_SET_FLAGS_RED = BMP('flags-red');
const BMP_ICON_SET_FLAGS_YELLOW = BMP('flags-yellow');
const BMP_ICON_SET_FLAGS_GREEN = BMP('flags-green');
const BMP_ICON_SET_GRAYARROWS_DOWN = BMP('grayarrows-down');
const BMP_ICON_SET_GRAYARROWS_SLIGHTLY_DOWN = BMP('grayarrows-slightly-down');
const BMP_ICON_SET_GRAYARROWS_SAME = BMP('grayarrows-same');
const BMP_ICON_SET_GRAYARROWS_SLIGHTLY_UP = BMP('grayarrows-slightly-up');
const BMP_ICON_SET_GRAYARROWS_UP = BMP('grayarrows-up');
const BMP_ICON_SET_PIES_EMPTY = BMP('pies-empty');
const BMP_ICON_SET_PIES_ONE_QUARTER = BMP('pies-one-quarter');
const BMP_ICON_SET_PIES_HALF = BMP('pies-half');
const BMP_ICON_SET_PIES_THREE_QUARTER = BMP('pies-three-quarters');
const BMP_ICON_SET_PIES_FULL = BMP('pies-full');
const BMP_ICON_SET_SHAPES_CIRCLE = BMP('shapes-circle');
const BMP_ICON_SET_SHAPES_TRIANGLE = BMP('shapes-triangle');
const BMP_ICON_SET_SHAPES_DIAMOND = BMP('shapes-diamond');
const BMP_ICON_SET_SQUARES_EMPTY = BMP('squares-empty');
const BMP_ICON_SET_SQUARES_ONE_QUARTER = BMP('squares-one-quarter');
const BMP_ICON_SET_SQUARES_HALF = BMP('squares-half');
const BMP_ICON_SET_SQUARES_THREE_QUARTER = BMP('squares-three-quarters');
const BMP_ICON_SET_SQUARES_FULL = BMP('squares-full');
const BMP_ICON_SET_STARS_EMPTY = BMP('stars-empty');
const BMP_ICON_SET_STARS_HALF = BMP('stars-half');
const BMP_ICON_SET_STARS_FULL = BMP('stars-full');
const BMP_ICON_SET_SYMBOLS1_CHECK = BMP('symbols1-check');
const BMP_ICON_SET_SYMBOLS1_EXCLAMATION_MARK = BMP('symbols1-exclamation-mark');
const BMP_ICON_SET_SYMBOLS1_CROSS = BMP('symbols1-cross');
const BMP_ICON_SET_TRAFFICLIGHTS_RED = BMP('trafficlights-red');
const BMP_ICON_SET_TRAFFICLIGHTS_YELLOW = BMP('trafficlights-yellow');
const BMP_ICON_SET_TRAFFICLIGHTS_GREEN = BMP('trafficlights-green');
const BMP_ICON_SET_TRIANGLES_DOWN = BMP('triangles-down');
const BMP_ICON_SET_TRIANGLES_SAME = BMP('triangles-same');
const BMP_ICON_SET_TRIANGLES_UP = BMP('triangles-up');
const BMP_ICON_SET_POSITIVE_GREEN_SMILIE = BMP('positive-green-smilie');
const BMP_ICON_SET_NEUTRAL_YELLOW_SMILIE = BMP('neutral-yellow-smilie');
const BMP_ICON_SET_NEGATIVE_RED_SMILIE = BMP('negative-red-smilie');
const BMP_ICON_SET_POSITIVE_YELLOW_SMILIE = BMP('positive-yellow-smilie');
const BMP_ICON_SET_NEGATIVE_YELLOW_SMILIE = BMP('negative-yellow-smilie');

const a3TrafficLights1 = [BMP_ICON_SET_CIRCLES1_RED, BMP_ICON_SET_CIRCLES1_YELLOW, BMP_ICON_SET_CIRCLES1_GREEN];
const a3TrafficLights2 = [BMP_ICON_SET_TRAFFICLIGHTS_RED, BMP_ICON_SET_TRAFFICLIGHTS_YELLOW, BMP_ICON_SET_TRAFFICLIGHTS_GREEN];
const a3Arrows = [BMP_ICON_SET_COLORARROWS_DOWN, BMP_ICON_SET_COLORARROWS_SAME, BMP_ICON_SET_COLORARROWS_UP];
const a3ArrowsGray = [BMP_ICON_SET_GRAYARROWS_DOWN, BMP_ICON_SET_GRAYARROWS_SAME, BMP_ICON_SET_GRAYARROWS_UP];
const a3Flags = [BMP_ICON_SET_FLAGS_RED, BMP_ICON_SET_FLAGS_YELLOW, BMP_ICON_SET_FLAGS_GREEN];
const a3Smilies = [BMP_ICON_SET_NEGATIVE_YELLOW_SMILIE, BMP_ICON_SET_NEUTRAL_YELLOW_SMILIE, BMP_ICON_SET_POSITIVE_YELLOW_SMILIE];
const a3ColorSmilies = [BMP_ICON_SET_NEGATIVE_RED_SMILIE, BMP_ICON_SET_NEUTRAL_YELLOW_SMILIE, BMP_ICON_SET_POSITIVE_GREEN_SMILIE];
const a3Stars = [BMP_ICON_SET_STARS_EMPTY, BMP_ICON_SET_STARS_HALF, BMP_ICON_SET_STARS_FULL];
const a3Triangles = [BMP_ICON_SET_TRIANGLES_DOWN, BMP_ICON_SET_TRIANGLES_SAME, BMP_ICON_SET_TRIANGLES_UP];
const a4Arrows = [BMP_ICON_SET_COLORARROWS_DOWN, BMP_ICON_SET_COLORARROWS_SLIGHTLY_DOWN, BMP_ICON_SET_COLORARROWS_SLIGHTLY_UP, BMP_ICON_SET_COLORARROWS_UP];
const a4ArrowsGray = [BMP_ICON_SET_GRAYARROWS_DOWN, BMP_ICON_SET_GRAYARROWS_SLIGHTLY_DOWN, BMP_ICON_SET_GRAYARROWS_SLIGHTLY_UP, BMP_ICON_SET_GRAYARROWS_UP];
const a5Arrows = [BMP_ICON_SET_COLORARROWS_DOWN, BMP_ICON_SET_COLORARROWS_SLIGHTLY_DOWN, BMP_ICON_SET_COLORARROWS_SAME, BMP_ICON_SET_COLORARROWS_SLIGHTLY_UP, BMP_ICON_SET_COLORARROWS_UP];
const a5ArrowsGray = [BMP_ICON_SET_GRAYARROWS_DOWN, BMP_ICON_SET_GRAYARROWS_SLIGHTLY_DOWN, BMP_ICON_SET_GRAYARROWS_SAME, BMP_ICON_SET_GRAYARROWS_SLIGHTLY_UP, BMP_ICON_SET_GRAYARROWS_UP];
const a4TrafficLights = [BMP_ICON_SET_CIRCLES1_GRAY, BMP_ICON_SET_CIRCLES1_RED, BMP_ICON_SET_CIRCLES1_YELLOW, BMP_ICON_SET_CIRCLES1_GREEN];
const a5Quarters = [BMP_ICON_SET_PIES_EMPTY, BMP_ICON_SET_PIES_ONE_QUARTER, BMP_ICON_SET_PIES_HALF, BMP_ICON_SET_PIES_THREE_QUARTER, BMP_ICON_SET_PIES_FULL];
const a5Boxes = [BMP_ICON_SET_SQUARES_EMPTY, BMP_ICON_SET_SQUARES_ONE_QUARTER, BMP_ICON_SET_SQUARES_HALF, BMP_ICON_SET_SQUARES_THREE_QUARTER, BMP_ICON_SET_SQUARES_FULL];
const a3Symbols1 = [BMP_ICON_SET_SYMBOLS1_CROSS, BMP_ICON_SET_SYMBOLS1_EXCLAMATION_MARK, BMP_ICON_SET_SYMBOLS1_CHECK];
const a3Signs = [BMP_ICON_SET_SHAPES_DIAMOND, BMP_ICON_SET_SHAPES_TRIANGLE, BMP_ICON_SET_SHAPES_CIRCLE];
const a4RedToBlack = [BMP_ICON_SET_CIRCLES2_DARK_GRAY, BMP_ICON_SET_CIRCLES2_LIGHT_GRAY, BMP_ICON_SET_CIRCLES2_LIGHT_RED, BMP_ICON_SET_CIRCLES2_DARK_RED];
const a4Ratings = [BMP_ICON_SET_BARS_ONE_QUARTER, BMP_ICON_SET_BARS_HALF, BMP_ICON_SET_BARS_THREE_QUARTER, BMP_ICON_SET_BARS_FULL];
const a5Ratings = [BMP_ICON_SET_BARS_EMPTY, BMP_ICON_SET_BARS_ONE_QUARTER, BMP_ICON_SET_BARS_HALF, BMP_ICON_SET_BARS_THREE_QUARTER, BMP_ICON_SET_BARS_FULL];

const aBitmapMap: { eType: ScIconSetType; pBitmaps: string[] }[] = [
  { eType: T.IconSet_3Arrows, pBitmaps: a3Arrows },
  { eType: T.IconSet_3ArrowsGray, pBitmaps: a3ArrowsGray },
  { eType: T.IconSet_3Flags, pBitmaps: a3Flags },
  { eType: T.IconSet_3Signs, pBitmaps: a3Signs },
  { eType: T.IconSet_3Symbols, pBitmaps: a3Symbols1 },
  { eType: T.IconSet_3Symbols2, pBitmaps: a3Symbols1 },
  { eType: T.IconSet_3TrafficLights1, pBitmaps: a3TrafficLights1 },
  { eType: T.IconSet_3TrafficLights2, pBitmaps: a3TrafficLights2 },
  { eType: T.IconSet_3Smilies, pBitmaps: a3Smilies },
  { eType: T.IconSet_3ColorSmilies, pBitmaps: a3ColorSmilies },
  { eType: T.IconSet_3Triangles, pBitmaps: a3Triangles },
  { eType: T.IconSet_3Stars, pBitmaps: a3Stars },
  { eType: T.IconSet_4Arrows, pBitmaps: a4Arrows },
  { eType: T.IconSet_4ArrowsGray, pBitmaps: a4ArrowsGray },
  { eType: T.IconSet_4Rating, pBitmaps: a4Ratings },
  { eType: T.IconSet_4RedToBlack, pBitmaps: a4RedToBlack },
  { eType: T.IconSet_4TrafficLights, pBitmaps: a4TrafficLights },
  { eType: T.IconSet_5Arrows, pBitmaps: a5Arrows },
  { eType: T.IconSet_5ArrowsGray, pBitmaps: a5ArrowsGray },
  { eType: T.IconSet_5Quarters, pBitmaps: a5Quarters },
  { eType: T.IconSet_5Ratings, pBitmaps: a5Ratings },
  { eType: T.IconSet_5Boxes, pBitmaps: a5Boxes },
];

function findIconSetType(eType: ScIconSetType): ScIconSetMap | null {
  for (const pMap of ScIconSetFormat.g_IconSetMap) {
    if (pMap.eType === eType) return pMap;
  }
  return null;
}
