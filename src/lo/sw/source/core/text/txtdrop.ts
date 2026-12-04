// SPDX-License-Identifier: MPL-2.0
// @upstream sw/source/core/text/txtdrop.cxx reduced
// @upstream sw/source/core/text/pordrop.hxx reduced
// Drop caps (SwFormatDrop): the drop portion's length (SwTextNode::GetDropLen), its height from
// the paragraph's lines (SwTextFormatter::CalcDropHeight, GuessDropHeight) and the font scaled
// to it (SwDropCapCache::CalcFontSize). Reduced: the drop is one part in the font of its first
// character with the drop's character style over it (upstream splits it at attribute and script
// changes, SwDropPortionPart); there is no cache; DROP_CAP_PUNCTUATION is always on (as in new
// documents); a drop overlapping objects (lcl_IsDropFlyInter) and vertical text are not handled.
import type { SwTextNode } from '../../../inc/ndtxt.ts';
import { CH_TXTATR_BREAKWORD, type SwAttrs, type SwFormatDrop } from '../../../inc/hintids.ts';
import type { TextMeasurer } from '../../../../vcl/source/outdev/text.ts';
import { fontAt, GetTextSize, type SwFont, type SwLineLayout } from './itrform2.ts';

const CH_TAB = '\t', CH_BREAK = '\n';
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

/**
 * SwTextNode::GetDropLen: `nWishLen` characters, or the first word with 0, cut before a tab, a
 * line break or a field or object.
 */
export function GetDropLen(node: SwTextNode, nWishLen: number): number {
  const text = node.GetText();
  let nEnd = text.length;
  if (nWishLen && nWishLen < nEnd) nEnd = nWishLen;
  if (!nWishLen) {
    // find first word (getWordBoundary with WordType::DICTIONARY_WORD)
    const first = words.segment(text)[Symbol.iterator]().next().value;
    nEnd = first ? first.index + first.segment.length : 0;
  }
  let i = 0;
  for (; i < nEnd; ++i) {
    const cChar = text[i];
    if (cChar === CH_TAB || cChar === CH_BREAK || (cChar === CH_TXTATR_BREAKWORD && (node.GetCharAttrAt('RES_TXTATR_FIELD', i) || node.GetCharAttrAt('RES_TXTATR_FLYCNT', i) || node.GetCharAttrAt('RES_TXTATR_FTN', i) || node.GetCharAttrAt('RES_TXTATR_ANNOTATION', i)))) break;
  }
  return i;
}

/** The drop's height: to the baseline of its last line, and the descent below it. */
export interface DropHeight { nDropLines: number; nDropHeight: number; nDropDescent: number }

/**
 * SwTextFormatter::CalcDropHeight: the heights of the first `nLines` lines up to the ascent of
 * the last of them. A paragraph of one line has no drop.
 */
export function CalcDropHeight(lines: readonly SwLineLayout[], nLines: number): DropHeight {
  let nDropHght = 0, nAscent = 0, nHeight = 0, nDropLns = 0;
  if (lines.length > 1 || nLines === 1) {
    for (; nDropLns < nLines; nDropLns++) {
      const l = lines[nDropLns];
      if (!l) break;
      // SwTextCursor::CalcAscentAndHeight: the ascent within the line's real height.
      nAscent = l.nRealHeight - l.nHeight + l.nAscent;
      nHeight = l.nRealHeight;
      nDropHght += nHeight;
    }
    // We hit the line ascent when reaching the last line!
    nDropHght = nDropHght - nHeight + nAscent;
  }
  return { nDropLines: nDropLns, nDropHeight: nDropHght, nDropDescent: nHeight - nAscent };
}

/** SwTextFormatter::GuessDropHeight: `nLines` lines as high as a line of the font after the drop. */
export function GuessDropHeight(nLines: number, nAscent: number, nHeight: number): DropHeight {
  const nDropDescent = nHeight - nAscent;
  return { nDropLines: nLines, nDropHeight: nHeight * nLines - nDropDescent, nDropDescent };
}

/** The drop's font: that of its first character, with the drop's character style (SwFont::SetDiffFnt). */
export function DropFont(node: SwTextNode, pDrop: SwFormatDrop): SwFont {
  const f = fontAt(node, 0);
  const cf = pDrop.pCharFormat;
  if (!cf) return f;
  const a = <K extends keyof SwAttrs>(k: K): SwAttrs[K] | undefined => cf.GetFormatAttrIfSet(k);
  const color = a('RES_CHRATR_COLOR');
  return {
    ...f,
    family: a('RES_CHRATR_FONT') ?? f.family, size: a('RES_CHRATR_FONTSIZE') ?? f.size,
    bold: a('RES_CHRATR_WEIGHT') ?? f.bold, italic: a('RES_CHRATR_POSTURE') ?? f.italic,
    underline: a('RES_CHRATR_UNDERLINE') ?? f.underline, strike: a('RES_CHRATR_CROSSEDOUT') ?? f.strike,
    color: color !== undefined ? color : f.color, background: a('RES_CHRATR_BACKGROUND') ?? f.background,
    shadow: a('RES_CHRATR_SHADOWED') ?? f.shadow, outline: a('RES_CHRATR_CONTOUR') ?? f.outline,
  };
}

/** The drop portion of a paragraph's first line (SwDropPortion): its text in the scaled font. */
export interface SwDropPortion {
  nLines: number;
  nDropHeight: number;
  nDropDescent: number;
  /** m_nY: the baseline of the glyphs above the drop's baseline (minus the glyphs' descent). */
  nY: number;
  nDistance: number;
}

/**
 * SwDropCapCache::CalcFontSize: the font scaled so that the glyphs of `aStr` span the drop height
 * from the top of the first line to the baseline of the last, and the glyphs' descent. Measurers
 * without glyph bounds take the font's ascent for them.
 */
export function CalcFontSize(m: TextMeasurer, rFnt: SwFont, aStr: string, nWishedHeight: number, bKeepBaseline: boolean): { font: SwFont; nDescent: number } {
  const nMaxFontHeight = Math.max(1, rFnt.size);
  let nFactor = Math.trunc((1000 * nWishedHeight) / nMaxFontHeight);
  let nMax = Number.MAX_SAFE_INTEGER, nMin = 0, nDescent = 0;
  let bGrow = aStr.length !== 0;
  // for growing control (the loop converges; a guard against measurers that do not)
  for (let nGrow = 0; bGrow && nGrow < 20; nGrow++) {
    const font: SwFont = { ...rFnt, size: Math.max(1, Math.trunc((nFactor * rFnt.size) / 1000)) };
    const nFontAscent = m.GetFontMetric(font).ascent;
    // we get the rectangle that covers all chars
    let aRect = m.GetTextBoundRect?.(font, aStr) ?? null;
    if (!aRect || aRect.bottom <= aRect.top) aRect = { left: 0, top: -nFontAscent, right: 0, bottom: 0 };
    // extend rectangle to the baseline to avoid of giant dashes, quotation marks, bullet, asterisks etc.
    if (bKeepBaseline && aRect.top < 0) aRect = { ...aRect, bottom: 0, top: aRect.top - Math.trunc(nFontAscent / 60) };
    nDescent = aRect.bottom;
    const nAscent = Math.abs(aRect.top);
    const nHght = nAscent + nDescent;
    if (!nHght) break;
    if (nHght > nWishedHeight) nMax = nFactor;
    else nMin = nFactor;
    nFactor = Math.trunc((nFactor * nWishedHeight) / nHght);
    bGrow = nFactor > nMin && nFactor < nMax;
  }
  return { font: { ...rFnt, size: Math.max(1, Math.trunc((nFactor * rFnt.size) / 1000)) }, nDescent };
}

/** The drop's text as measured: its width in the scaled font. */
export const DropTextWidth = (m: TextMeasurer, font: SwFont, s: string): number => GetTextSize(m, font, s);
