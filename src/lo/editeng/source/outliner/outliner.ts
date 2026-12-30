// SPDX-License-Identifier: MPL-2.0
// @upstream editeng/source/outliner/outliner.cxx partial
// The Outliner's bullets and numbers, as functions of a text's paragraphs: the number format of a
// paragraph (GetNumberFormat), its number (ImplGetNumbering), its bullet text (ImplCalcBulletText),
// the area its bullet takes (ImpCalcBulletArea, without right-to-left and vertical text) and
// whether a range has bullets or numbers (GetBulletsNumberingStatus). The paragraphs' styles are
// not known here: the caller passes the rule a paragraph without its own takes.
import { SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import { NumberingType } from '../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { GetNumberingType, GetNumStr, IsItemize, type SvxNumberFormat, type SvxNumRule } from '../items/numitem.ts';
import type { OutlinerParagraph } from './outlobj.ts';

/** The rule a paragraph takes from its style. */
export type StyleNumRule = (rPara: OutlinerParagraph) => SvxNumRule | null | undefined;

/** Outliner::GetNumberFormat: null for a paragraph without an outline level or a rule. */
export function GetNumberFormat(rPara: OutlinerParagraph | undefined, fnStyle: StyleNumRule): SvxNumberFormat | null {
  if (!rPara || rPara.nDepth < 0) return null;
  const own = rPara.maParaAttribs?.EE_PARA_NUMBULLET;
  return (own !== undefined ? own : fnStyle(rPara))?.[rPara.nDepth] ?? null;
}

/**
 * Outliner::GetBulletsNumberingStatus: 0 when all paragraphs of the range have bullets, 1 when
 * all have numbers, else 2.
 */
export function GetBulletsNumberingStatus(rParas: readonly OutlinerParagraph[], nParaStart: number, nParaEnd: number, fnStyle: StyleNumRule): 0 | 1 | 2 {
  if (nParaStart > nParaEnd || nParaEnd >= rParas.length) return 2;
  let nBulletsCount = 0;
  let nNumberingCount = 0;
  for (let nPara = nParaStart; nPara <= nParaEnd; ++nPara) {
    const pFmt = rParas[nPara]!.bBulletState === false ? null : GetNumberFormat(rParas[nPara], fnStyle);
    if (!pFmt) {
      // At least, exists one paragraph that has no Bullets/Numbering.
      break;
    } else if (IsItemize(pFmt)) {
      // Having Bullets in this paragraph.
      nBulletsCount++;
    } else {
      // Having Numbering in this paragraph.
      nNumberingCount++;
    }
  }
  const nParaCount = nParaEnd - nParaStart + 1;
  if (nBulletsCount === nParaCount) return 0;
  if (nNumberingCount === nParaCount) return 1;
  return 2;
}

function isSameNumbering(rN1: SvxNumberFormat, rN2: SvxNumberFormat): boolean {
  if (GetNumberingType(rN1) !== GetNumberingType(rN2)) return false;
  if (GetNumStr(rN1, 1) !== GetNumStr(rN2, 1)) return false;
  if ((rN1.sPrefix ?? '') !== (rN2.sPrefix ?? '') || (rN1.sSuffix ?? '') !== (rN2.sSuffix ?? '')) return false;
  return true;
}

/** Outliner::ImplGetNumbering: the number of a paragraph with a numbering. */
export function ImplGetNumbering(rParas: readonly OutlinerParagraph[], nPara: number, pParaFmt: SvxNumberFormat, fnStyle: StyleNumRule): number {
  const start = (f: SvxNumberFormat): number => f.nStart ?? 1;
  let nNumber = start(pParaFmt) - 1;
  const nParaDepth = rParas[nPara]!.nDepth;

  do {
    const pPara = rParas[nPara]!;
    const nDepth = pPara.nDepth;

    // ignore paragraphs that are below our paragraph or have no numbering
    if (nDepth > nParaDepth || nDepth === -1) continue;

    // stop on paragraphs that are above our paragraph
    if (nDepth < nParaDepth) break;

    const pFmt = GetNumberFormat(pPara, fnStyle);
    if (pFmt === null) continue; // ignore paragraphs without bullets

    // check if numbering less than or equal to pParaFmt
    if (!isSameNumbering(pFmt, pParaFmt) || start(pFmt) < start(pParaFmt)) break;

    if (start(pFmt) > start(pParaFmt)) {
      nNumber += start(pFmt) - start(pParaFmt);
      pParaFmt = pFmt;
    }

    if (pPara.bBulletState !== false) nNumber += 1;

    // same depth, same number format, check for restart
    const nNumberingStartValue = pPara.nNumberingStartValue ?? -1;
    if (nNumberingStartValue !== -1) {
      nNumber += nNumberingStartValue - 1;
      break;
    }
  } while (nPara--);

  return nNumber;
}

/** Outliner::ImplCalcBulletText */
export function ImplCalcBulletText(rParas: readonly OutlinerParagraph[], nPara: number, pFmt: SvxNumberFormat, fnStyle: StyleNumRule): string {
  let aBulletText = '';
  if (GetNumberingType(pFmt) !== NumberingType.BITMAP) {
    aBulletText += pFmt.sPrefix ?? '';
    if (GetNumberingType(pFmt) === NumberingType.CHAR_SPECIAL) aBulletText += pFmt.cBullet;
    else if (GetNumberingType(pFmt) !== NumberingType.NUMBER_NONE) aBulletText += GetNumStr(pFmt, ImplGetNumbering(rParas, nPara, pFmt, fnStyle));
    aBulletText += pFmt.sSuffix ?? '';
  }
  return aBulletText;
}

/** Outliner::ImpCalcBulletArea's horizontal part: the bullet's x and width in the paragraph, given its text's width. */
export function ImpCalcBulletArea(pFmt: SvxNumberFormat, nLeft: number, nFirst: number, nBulletSizeWidth: number, nAdjustStartX?: number): { x: number; width: number } {
  // the ODF attribute text:space-before which holds the spacing to add to the left of the label
  const nSpaceBefore = pFmt.nAbsLSpace + pFmt.nFirstLineOffset;
  let x = nLeft + nFirst + nSpaceBefore;

  let nBulletWidth = Math.max(-nFirst, -pFmt.nFirstLineOffset + (pFmt.nCharTextDistance ?? 0));
  if (nBulletWidth < nBulletSizeWidth) // The Bullet creates its space
    nBulletWidth = nBulletSizeWidth;

  // Adjust when centered or align right
  if (nAdjustStartX !== undefined) x = nAdjustStartX - nBulletWidth;

  // Horizontal:
  if (pFmt.eNumAdjust === SvxAdjust.Right) x += nBulletWidth - nBulletSizeWidth;
  else if (pFmt.eNumAdjust === SvxAdjust.Center) x += (nBulletWidth - nBulletSizeWidth) / 2;

  if (x < 0) // then push
    x = 0;
  return { x, width: nBulletSizeWidth };
}
