// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpglobal.hxx faithful
// @upstream sc/source/core/data/dpglobal.cxx faithful
// @upstream sc/inc/dpnumgroupinfo.hxx faithful
// @upstream sc/source/core/data/dpnumgroupinfo.cxx partial
// The pivot table's function flags (PivotFunc), a cell value of the source (ScDPValue) and the
// settings of a number or date grouping (ScDPNumGroupInfo; the debug Dump is left out).

export const PivotFunc = {
  NONE: 0x0000,
  Sum: 0x0001,
  Count: 0x0002,
  Average: 0x0004,
  Median: 0x0008,
  Max: 0x0010,
  Min: 0x0020,
  Product: 0x0040,
  CountNum: 0x0080,
  StdDev: 0x0100,
  StdDevP: 0x0200,
  StdVar: 0x0400,
  StdVarP: 0x0800,
  Auto: 0x1000,
} as const;
export type PivotFunc = number;

export class ScDPValue {
  static readonly Empty = 0;
  static readonly Value = 1;
  static readonly String = 2;
  static readonly Error = 3;
  mfValue = 0.0;
  meType: number = ScDPValue.String;
  Set(fV: number, eT: number): void {
    this.mfValue = fV;
    this.meType = eT;
  }
}

export class ScDPNumGroupInfo {
  mbEnable = false;
  mbDateValues = false;
  mbAutoStart = false;
  mbAutoEnd = false;
  mbIntegerOnly = true;
  mfStart = 0.0;
  mfEnd = 0.0;
  mfStep = 0.0;
  clone(): ScDPNumGroupInfo { return Object.assign(new ScDPNumGroupInfo(), this); }
}
