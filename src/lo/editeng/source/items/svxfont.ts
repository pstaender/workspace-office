// SPDX-License-Identifier: MPL-2.0
// @upstream include/editeng/escapementitem.hxx partial
// @upstream editeng/source/items/svxfont.cxx reduced
// SvxFont, reduced to functions of the case map and the escapement: the text as mapped
// (CalcCaseMap), its parts in capitals and small capitals (DoOnCapitals) and the escapement an
// automatic one stands for (SetNonAutoEscapement). Drawing and measuring are the layout's and the
// view's.

/** 42% (100 - DFLT_ESC_PROP) of ascent (~80% of font height) = 33% of total font height */
export const DFLT_ESC_SUPER = 33;
/** 42% of descent (~20% of font height) = -8% */
export const DFLT_ESC_SUB = -8;
export const DFLT_ESC_PROP = 58;
export const MAX_ESC_POS = 13999;
export const DFLT_ESC_AUTO_SUPER = MAX_ESC_POS + 1;
export const DFLT_ESC_AUTO_SUB = -DFLT_ESC_AUTO_SUPER;
export const SMALL_CAPS_PERCENTAGE = 80;

export type SvxCaseMap = 'none' | 'uppercase' | 'lowercase' | 'capitalize' | 'smallcaps';

/** SvxFont::SetNonAutoEscapement: the escapement in percent of the font height; the automatic ones from the font's metric. */
export function GetNonAutoEscapement(nNewEsc: number, nPropr: number, rMetric?: { ascent: number; descent: number }): number {
  let nEsc = nNewEsc;
  if (Math.abs(nEsc) === DFLT_ESC_AUTO_SUPER) {
    let fAutoAscent = 0.8;
    let fAutoDescent = 0.2;
    const fFontHeight = rMetric ? rMetric.ascent + rMetric.descent : 0;
    if (rMetric && fFontHeight) {
      fAutoAscent = rMetric.ascent / fFontHeight;
      fAutoDescent = rMetric.descent / fFontHeight;
    }
    if (nEsc === DFLT_ESC_AUTO_SUPER) nEsc = Math.trunc(fAutoAscent * (100 - nPropr));
    else // DFLT_ESC_AUTO_SUB
      nEsc = Math.trunc(fAutoDescent * -(100 - nPropr));
  }
  return Math.max(-MAX_ESC_POS, Math.min(MAX_ESC_POS, nEsc));
}

/** SvxFont::CalcCaseMap of a part [nIdx, nEnd) of a text (Capitalize looks at the character before it). */
export function CalcCaseMap(rTxt: string, nIdx: number, nEnd: number, eCaseMap: SvxCaseMap): string {
  const s = rTxt.slice(nIdx, nEnd);
  switch (eCaseMap) {
    case 'uppercase':
    case 'smallcaps':
      return s.toUpperCase();
    case 'lowercase':
      return s.toLowerCase();
    case 'capitalize': {
      // every beginning of a word is capitalized, the rest is taken over untouched
      let bBlank = nIdx === 0 || /\s/.test(rTxt[nIdx - 1]!);
      let out = '';
      for (const c of s) {
        if (c === ' ' || c === '\t') bBlank = true;
        else {
          if (bBlank) { out += c.toUpperCase(); bBlank = false; continue; }
          bBlank = false;
        }
        out += c;
      }
      return out;
    }
    default:
      return s;
  }
}

/**
 * SvxFont::DoOnCapitals: the parts of a text [nIdx, nEnd) in small capitals, the capitals at full
 * size (bSmall false) and everything else but the blanks at SMALL_CAPS_PERCENTAGE.
 */
export function DoOnCapitals(rTxt: string, nIdx: number, nEnd: number): { nStart: number; nEnd: number; bSmall: boolean }[] {
  const out: { nStart: number; nEnd: number; bSmall: boolean }[] = [];
  for (let i = nIdx; i < nEnd; i++) {
    const c = rTxt[i]!;
    const bSmall = c !== ' ' && !/\p{Lu}/u.test(c);
    const last = out.at(-1);
    if (last && last.bSmall === bSmall) last.nEnd = i + 1;
    else out.push({ nStart: i, nEnd: i + 1, bSmall });
  }
  return out;
}
