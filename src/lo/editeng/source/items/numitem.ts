// SPDX-License-Identifier: MPL-2.0
// @upstream include/editeng/numitem.hxx reduced
// @upstream editeng/source/items/numitem.cxx reduced
// SvxNumberFormat and SvxNumRule for the outliner's text (Impress), reduced to plain records: a
// rule is the array of its levels' formats (SvxNumBulletItem). Only the LABEL_WIDTH_AND_POSITION
// mode, which editeng's outliner lays out, is kept. Left out: graphic bullets, the character
// style and the list format string of a label and its upper levels (the outliner numbers a
// paragraph by its own level only). Writer's list rules are sw/inc/numrule.ts.
import { NumberingType, makeNumberingString } from '../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import type { SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';

/** SVX_MAX_NUM */
export const SVX_MAX_NUM = 10;

/** The bullet or number of a level. Without a numbering type it is a bullet (SVX_NUM_CHAR_SPECIAL). */
export interface SvxNumberFormat {
  /** The bullet character. */
  cBullet: string;
  /** Its size in percent of the text's. */
  nBulletRelSize: number;
  /** The paragraph's indent (AbsLSpace) and the first line's offset from it, in 1/100 mm. */
  nAbsLSpace: number;
  nFirstLineOffset: number;
  /** SvxNumberType::nNumType; absent is CHAR_SPECIAL. */
  nNumType?: NumberingType;
  sPrefix?: string;
  sSuffix?: string;
  /** The number the level starts with; absent is 1. */
  nStart?: number;
  /** The bullet font's family; absent is OpenSymbol for a bullet, the text's font for a number. */
  sBulletFont?: string;
  /** The bullet's colour (#rrggbb); absent or null follows the text (COL_AUTO). */
  nBulletColor?: string | null;
  /** The label's adjustment in its width; absent is left. */
  eNumAdjust?: SvxAdjust;
  /** The least distance between the label and the text (GetCharTextDistance), 1/100 mm. */
  nCharTextDistance?: number;
}
/** SvxNumRule: the formats of its levels. */
export type SvxNumRule = readonly SvxNumberFormat[];

export const GetNumberingType = (f: SvxNumberFormat): NumberingType => f.nNumType ?? NumberingType.CHAR_SPECIAL;
/** Whether the format is a bullet (SVX_NUM_CHAR_SPECIAL, SVX_NUM_BITMAP). */
export const IsItemize = (f: SvxNumberFormat): boolean => GetNumberingType(f) === NumberingType.CHAR_SPECIAL || GetNumberingType(f) === NumberingType.BITMAP;

/** SvxNumberType::GetNumStr */
export function GetNumStr(f: SvxNumberFormat, nNo: number): string {
  switch (GetNumberingType(f)) {
    case NumberingType.CHAR_SPECIAL:
    case NumberingType.BITMAP:
    case NumberingType.NUMBER_NONE:
      break;
    default:
      // '0' allowed for ARABIC numberings
      if (nNo === 0 && GetNumberingType(f) === NumberingType.ARABIC) return '0';
      return makeNumberingString(GetNumberingType(f), nNo);
  }
  return '';
}
