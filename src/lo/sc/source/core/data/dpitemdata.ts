// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpitemdata.hxx faithful
// @upstream sc/source/core/data/dpitemdata.cxx partial
// A member value of a pivot table field: a group value, range start, number, string, error or
// empty. JavaScript strings need no interning, so the interned setters keep the string. The
// debug Dump is left out.
import { approxEqual, doubleToUString, rtl_math_StringFormat } from '../../../../sal/rtl/math.ts';
import { GetCollator } from './queryevaluator.ts';
import { ScDPValue } from './dpglobal.ts';

/** OUString::number(double) */
export function OUStringNumber(f: number): string {
  return doubleToUString(f, rtl_math_StringFormat.G, 17, '.', true);
}

export interface GroupValueAttr { mnGroupType: number; mnValue: number }

export class ScDPItemData {
  static readonly GroupValue = 0;
  static readonly RangeStart = 1;
  static readonly Value = 2;
  static readonly String = 3;
  static readonly Error = 4;
  static readonly Empty = 5;

  static readonly DateFirst = -1;
  static readonly DateLast = 10000;

  private mpString = '';
  private maGroupValue: GroupValueAttr = { mnGroupType: 0, mnValue: 0 };
  private mfValue = 0.0;
  private meType: number = ScDPItemData.Empty;

  /** ScDPItemData(), (const ScDPItemData&), (const OUString&), (nGroupType, nValue) */
  constructor(r?: ScDPItemData | string | number, nValue?: number) {
    if (r instanceof ScDPItemData) this.assign(r);
    else if (typeof r === 'string') { this.mpString = r; this.meType = ScDPItemData.String; }
    else if (typeof r === 'number') { this.meType = ScDPItemData.GroupValue; this.maGroupValue = { mnGroupType: r, mnValue: nValue ?? 0 }; }
  }

  // case insensitive equality
  static Compare(rA: ScDPItemData, rB: ScDPItemData): number {
    if (rA.meType !== rB.meType) {
      // group value, value and string in this order. Ensure that the empty
      // type comes last.
      return rA.meType < rB.meType ? -1 : 1;
    }
    switch (rA.meType) {
      case ScDPItemData.GroupValue: {
        if (rA.maGroupValue.mnGroupType === rB.maGroupValue.mnGroupType) {
          if (rA.maGroupValue.mnValue === rB.maGroupValue.mnValue) return 0;
          return rA.maGroupValue.mnValue < rB.maGroupValue.mnValue ? -1 : 1;
        }
        return rA.maGroupValue.mnGroupType < rB.maGroupValue.mnGroupType ? -1 : 1;
      }
      case ScDPItemData.Value:
      case ScDPItemData.RangeStart: {
        if (rA.mfValue === rB.mfValue) return 0;
        return rA.mfValue < rB.mfValue ? -1 : 1;
      }
      case ScDPItemData.String:
      case ScDPItemData.Error:
        if (rA.mpString === rB.mpString)
          // strings may be interned.
          return 0;
        return GetCollator().compareString(rA.GetString(), rB.GetString());
      default:
    }
    return 0;
  }

  GetType(): number { return this.meType; }
  SetEmpty(): void { this.meType = ScDPItemData.Empty; }
  SetString(rS: string): void { this.mpString = rS; this.meType = ScDPItemData.String; }
  SetStringInterned(pS: string): void { this.SetString(pS); }
  SetValue(fVal: number): void { this.mfValue = fVal; this.meType = ScDPItemData.Value; }
  SetRangeStart(fVal: number): void { this.mfValue = fVal; this.meType = ScDPItemData.RangeStart; }
  SetRangeFirst(): void { this.mfValue = -Infinity; this.meType = ScDPItemData.RangeStart; }
  SetRangeLast(): void { this.mfValue = Infinity; this.meType = ScDPItemData.RangeStart; }
  SetErrorStringInterned(pS: string): void { this.SetStringInterned(pS); this.meType = ScDPItemData.Error; }

  IsCaseInsEqual(r: ScDPItemData): boolean {
    if (this.meType !== r.meType) return false;
    switch (this.meType) {
      case ScDPItemData.Value:
      case ScDPItemData.RangeStart:
        return approxEqual(this.mfValue, r.mfValue);
      case ScDPItemData.GroupValue:
        return this.maGroupValue.mnGroupType === r.maGroupValue.mnGroupType && this.maGroupValue.mnValue === r.maGroupValue.mnValue;
      default:
    }
    if (this.mpString === r.mpString)
      // Fast equality check for interned strings.
      return true;
    // ScGlobal::GetTransliteration().isEqual
    return this.GetString().toUpperCase() === r.GetString().toUpperCase();
  }

  // exact equality
  equals(r: ScDPItemData): boolean {
    if (this.meType !== r.meType) return false;
    switch (this.meType) {
      case ScDPItemData.Value:
      case ScDPItemData.RangeStart:
        return approxEqual(this.mfValue, r.mfValue);
      case ScDPItemData.GroupValue:
        return this.maGroupValue.mnGroupType === r.maGroupValue.mnGroupType && this.maGroupValue.mnValue === r.maGroupValue.mnValue;
      default:
    }
    // need exact equality until we have a safe case insensitive string hash
    return this.GetString() === r.GetString();
  }

  lessThan(r: ScDPItemData): boolean { return ScDPItemData.Compare(this, r) === -1; }

  assign(r: ScDPItemData): this {
    this.meType = r.meType;
    switch (r.meType) {
      case ScDPItemData.String:
      case ScDPItemData.Error:
        this.mpString = r.mpString;
        break;
      case ScDPItemData.Value:
      case ScDPItemData.RangeStart:
        this.mfValue = r.mfValue;
        break;
      case ScDPItemData.GroupValue:
        this.maGroupValue = { mnGroupType: r.maGroupValue.mnGroupType, mnValue: r.maGroupValue.mnValue };
        break;
      case ScDPItemData.Empty:
      default:
        this.mfValue = 0.0;
    }
    return this;
  }

  clone(): ScDPItemData { return new ScDPItemData(this); }

  GetCellType(): number {
    switch (this.meType) {
      case ScDPItemData.Error: return ScDPValue.Error;
      case ScDPItemData.Empty: return ScDPValue.Empty;
      case ScDPItemData.Value: return ScDPValue.Value;
      default:
    }
    return ScDPValue.String;
  }

  IsEmpty(): boolean { return this.meType === ScDPItemData.Empty; }
  IsValue(): boolean { return this.meType === ScDPItemData.Value; }

  GetString(): string {
    switch (this.meType) {
      case ScDPItemData.String:
      case ScDPItemData.Error:
        return this.mpString;
      case ScDPItemData.Value:
      case ScDPItemData.RangeStart:
        return OUStringNumber(this.mfValue);
      case ScDPItemData.GroupValue:
        return String(this.maGroupValue.mnValue);
      case ScDPItemData.Empty:
      default:
    }
    return '';
  }

  GetValue(): number {
    if (this.meType === ScDPItemData.Value || this.meType === ScDPItemData.RangeStart) return this.mfValue;
    return 0.0;
  }

  GetGroupValue(): GroupValueAttr {
    if (this.meType === ScDPItemData.GroupValue) return { ...this.maGroupValue };
    return { mnGroupType: -1, mnValue: -1 };
  }

  HasStringData(): boolean { return this.meType === ScDPItemData.String || this.meType === ScDPItemData.Error; }

  /** A key for hash maps: equal keys for equal items (operator==, but values by their number). */
  HashKey(): string {
    switch (this.meType) {
      case ScDPItemData.String: case ScDPItemData.Error: return `${this.meType}:${this.mpString}`;
      case ScDPItemData.Value: case ScDPItemData.RangeStart: return `${this.meType}:${this.mfValue}`;
      case ScDPItemData.GroupValue: return `${this.meType}:${this.maGroupValue.mnGroupType}:${this.maGroupValue.mnValue}`;
      default: return `${this.meType}`;
    }
  }
}
