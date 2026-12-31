// SPDX-License-Identifier: MPL-2.0
// @upstream sw/inc/lineinfo.hxx reduced
// @upstream sw/source/core/doc/lineinfo.cxx reduced
// SwLineNumberInfo (Tools > Line Numbering) as a plain value of the document. Reduced: the numbers'
// character style is always the pool's Line Numbering.
import { NumberingType } from '../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';

export const LineNumberPosition = { LINENUMBER_POS_LEFT: 0, LINENUMBER_POS_RIGHT: 1, LINENUMBER_POS_INSIDE: 2, LINENUMBER_POS_OUTSIDE: 3 } as const;
export type LineNumberPosition = (typeof LineNumberPosition)[keyof typeof LineNumberPosition];

export interface SwLineNumberInfo {
  m_aType: number;
  m_aDivider: string;
  m_nPosFromLeft: number;
  m_nCountBy: number;
  m_nDividerCountBy: number;
  m_ePos: LineNumberPosition;
  m_bPaintLineNumbers: boolean;
  m_bCountBlankLines: boolean;
  m_bCountInFlys: boolean;
  m_bRestartEachPage: boolean;
}

export const DefaultLineNumberInfo = (): SwLineNumberInfo => ({
  m_aType: NumberingType.ARABIC,
  m_aDivider: '',
  m_nPosFromLeft: 283, // 5 mm
  m_nCountBy: 5,
  m_nDividerCountBy: 3,
  m_ePos: LineNumberPosition.LINENUMBER_POS_LEFT,
  m_bPaintLineNumbers: false,
  m_bCountBlankLines: true,
  m_bCountInFlys: false,
  m_bRestartEachPage: false,
});
