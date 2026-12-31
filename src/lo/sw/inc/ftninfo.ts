// SPDX-License-Identifier: MPL-2.0
// @upstream sw/inc/ftninfo.hxx reduced
// @upstream sw/source/core/doc/docftn.cxx reduced
// SwFootnoteInfo and SwEndNoteInfo, as plain values of the document: the numbering, its start and
// the texts around the number. Reduced: the styles are the pool's; the position at the end of the
// document and the continuation notices are kept with the document's files but not laid out.
import { NumberingType, makeNumberingString } from '../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';

export const SwFootnotePos = { FTNPOS_PAGE: 1, FTNPOS_CHAPTER: 8 } as const;
export type SwFootnotePos = (typeof SwFootnotePos)[keyof typeof SwFootnotePos];
export const SwFootnoteNum = { FTNNUM_PAGE: 0, FTNNUM_CHAPTER: 1, FTNNUM_DOC: 2 } as const;
export type SwFootnoteNum = (typeof SwFootnoteNum)[keyof typeof SwFootnoteNum];

export interface SwEndNoteInfo {
  m_aFormat: number;
  m_nFootnoteOffset: number;
  m_sPrefix: string;
  m_sSuffix: string;
}
export interface SwFootnoteInfo extends SwEndNoteInfo {
  m_aQuoVadis: string;
  m_aErgoSum: string;
  m_ePos: SwFootnotePos;
  m_eNum: SwFootnoteNum;
}

export const DefaultEndNoteInfo = (): SwEndNoteInfo => ({ m_aFormat: NumberingType.ROMAN_LOWER, m_nFootnoteOffset: 0, m_sPrefix: '', m_sSuffix: '' });
export const DefaultFootnoteInfo = (): SwFootnoteInfo => ({
  m_aFormat: NumberingType.ARABIC, m_nFootnoteOffset: 0, m_sPrefix: '', m_sSuffix: '', m_aQuoVadis: '', m_aErgoSum: '',
  m_ePos: SwFootnotePos.FTNPOS_PAGE, m_eNum: SwFootnoteNum.FTNNUM_DOC,
});

/** SwFormatFootnote::GetViewNumStr for an automatic number; bInclStrings: as in the note's own area, with the texts around it. */
export function GetFootnoteNumStr(rInfo: SwEndNoteInfo, nNumber: number, bInclStrings = false): string {
  const s = makeNumberingString(rInfo.m_aFormat as NumberingType, nNumber);
  return bInclStrings ? rInfo.m_sPrefix + s + rInfo.m_sSuffix : s;
}
