// SPDX-License-Identifier: MPL-2.0
// @upstream editeng/source/outliner/outlvw.cxx partial
// OutlinerView's ToggleBulletsNumbering, ApplyBulletsNumbering, SwitchOffBulletsNumbering and
// EnsureNumberingIsOn, as functions of the paragraphs [nStartPara, nEndPara] that give the
// changed ones: the views (the edit's, the marked objects') put them back, with their undo.
import { NumberingType } from '../../../i18npool/source/defaultnumberingprovider/defaultnumberingprovider.ts';
import { GetNumberingType, IsItemize, type SvxNumRule } from '../items/numitem.ts';
import { CleanParagraph, OutlinerMode, type OutlinerParagraph } from './outlobj.ts';
import { GetBulletsNumberingStatus, GetNumberFormat, type StyleNumRule } from './outliner.ts';

/** The paragraphs of a range mapped, the others kept. */
const mapRange = (rParas: readonly OutlinerParagraph[], nStart: number, nEnd: number, fn: (p: OutlinerParagraph) => OutlinerParagraph): OutlinerParagraph[] =>
  rParas.map((p, i) => (i < nStart || i > nEnd ? p : CleanParagraph(fn(p))));

/** Whether a toggle switches bullets (or numbers) on: not all paragraphs have them (ToggleBulletsNumbering, View::ShouldToggleOn). */
export function ShouldToggleOn(rParas: readonly OutlinerParagraph[], nStart: number, nEnd: number, bHandleBullets: boolean, fnStyle: StyleNumRule): boolean {
  const nBulletNumberingStatus = GetBulletsNumberingStatus(rParas, nStart, nEnd, fnStyle);
  return bHandleBullets ? nBulletNumberingStatus !== 0 : nBulletNumberingStatus !== 1;
}

/**
 * OutlinerView::ApplyBulletsNumbering: the paragraphs get a level and the rule, which keeps the
 * indents of a rule they had of their own; with bCheckCurrentNumRuleBeforeApplyingNewNumRule only
 * those not yet having bullets (or numbers) take the rule.
 */
export function ApplyBulletsNumbering(rParas: readonly OutlinerParagraph[], nStart: number, nEnd: number, bHandleBullets: boolean, pNewNumRule: SvxNumRule | null, bCheckCurrentNumRuleBeforeApplyingNewNumRule: boolean, fnStyle: StyleNumRule): OutlinerParagraph[] {
  return mapRange(rParas, nStart, nEnd, (pPara) => {
    const p: OutlinerParagraph = { ...pPara, nDepth: pPara.nDepth === -1 ? 0 : pPara.nDepth, bBulletState: undefined };
    if (!pNewNumRule) return p;
    let bApplyNumRule = false;
    if (!bCheckCurrentNumRuleBeforeApplyingNewNumRule) bApplyNumRule = true;
    else {
      const pFmt = GetNumberFormat(p, fnStyle);
      if (!pFmt) bApplyNumRule = true;
      // Set to Normal bullet, old bullet type is Numbering bullet.
      else if (bHandleBullets && !IsItemize(pFmt)) bApplyNumRule = true;
      // Set to Numbering bullet, old bullet type is Normal bullet.
      else if (!bHandleBullets && IsItemize(pFmt)) bApplyNumRule = true;
    }
    if (!bApplyNumRule) return p;

    // Get old bullet space.
    const pOld = p.maParaAttribs?.EE_PARA_NUMBULLET;
    const aNewRule = pNewNumRule.map((f, nLevel) => {
      const pOldFmt = pOld?.[nLevel];
      return pOldFmt ? { ...f, nFirstLineOffset: pOldFmt.nFirstLineOffset, nAbsLSpace: pOldFmt.nAbsLSpace } : f;
    });
    return { ...p, maParaAttribs: { ...p.maParaAttribs, EE_PARA_NUMBULLET: aNewRule } };
  });
}

/** OutlinerView::SwitchOffBulletsNumbering */
export function SwitchOffBulletsNumbering(rParas: readonly OutlinerParagraph[], nStart: number, nEnd: number, eMode: OutlinerMode): OutlinerParagraph[] {
  return mapRange(rParas, nStart, nEnd, (p) => ({
    ...p, nDepth: -1, bBulletState: undefined,
    // Outliner shape: also clear the SvxNumRule, so a next "switch on" will again
    // work with styles from the master page.
    ...(eMode === OutlinerMode.OutlineObject ? { maParaAttribs: { ...p.maParaAttribs, EE_PARA_NUMBULLET: undefined } } : {}),
  }));
}

/** OutlinerView::EnsureNumberingIsOn */
export function EnsureNumberingIsOn(rParas: readonly OutlinerParagraph[], nStart: number, nEnd: number): OutlinerParagraph[] {
  return mapRange(rParas, nStart, nEnd, (p) => (p.nDepth === -1 ? { ...p, nDepth: 0 } : p));
}

/** Whether a rule numbers a level (OutlinerView::IsBulletOrNumbering's test of a paragraph). */
export const IsNumbering = (r: SvxNumRule | null | undefined, nLevel: number): boolean => {
  const f = r?.[nLevel];
  return !!f && !IsItemize(f) && GetNumberingType(f) !== NumberingType.NUMBER_NONE;
};
