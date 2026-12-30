// SPDX-License-Identifier: MPL-2.0
// @upstream editeng/source/editeng/impedit3.cxx reduced
// @upstream editeng/source/editeng/impedit2.cxx partial
// @upstream editeng/source/editeng/ContentNode.cxx partial
// ImpEditEngine's layout of a text (CreateLines, CreateAndInsertEmptyLine, CalcHeight and
// ContentAttribs::FindTabStop) for the outliner's paragraphs: their lines with the portions, the
// indents and tabs, the line spacing, the space between the paragraphs and the bullets.
// Reduced: the whole text is formatted at each call; there are no columns, text ranger, vertical
// or right-to-left text, hyphenation, stretching or character compression. Lines break after a
// blank, a tab, a dash and a hyphen between letters, not by a break iterator. A paragraph's scale
// (autofit) applies to its fonts and vertical spacing alike.
// The text of a URL field is the paragraph's text (see ContentNode.ts); another field's character
// shows the text LayoutParagraph::fnField gives (upstream's FieldUpdated). A line break feature
// (EE_FEATURE_LINEBR) is the character CH_LINEBR.
import type { FontDesc, TextMeasurer } from '../../../vcl/source/outdev/text.ts';
import { SvxAdjust } from '../../../svx/source/svdraw/svdobj.ts';
import type { SvxLineSpacing, SvxTabStop } from '../items/paraitem.ts';
import type { SvxNumberFormat } from '../items/numitem.ts';
import { IsItemize } from '../items/numitem.ts';
import { CalcCaseMap, DoOnCapitals, GetNonAutoEscapement, SMALL_CAPS_PERCENTAGE, type SvxCaseMap } from '../items/svxfont.ts';
import { ImpCalcBulletArea } from '../outliner/outliner.ts';
import type { EditParaItems } from '../outliner/outlobj.ts';
import { GetCharItems, type CharAttribList, type EditCharItems, type EditLineStyle } from './ContentNode.ts';

/** EE_FEATURE_LINEBR: a line break inside a paragraph. */
export const CH_LINEBR = '\v';
/** svtools::ColorConfig's default colour of links (LINKS), which sd's URL fields take. */
export const COL_LINKS = '#000080';

/** The font and effects a run of characters is shown in (SvxFont). */
export interface PortionFont {
  font: FontDesc; color: string;
  eUnderline: EditLineStyle; eOverline: EditLineStyle; bStrikeout: boolean;
  bOutline: boolean; bShadow: boolean; aBackground: string | null;
  eCaseMap: SvxCaseMap;
  /** The space added after each character. */
  nKerning: number;
  /** The baseline's offset upwards (the escapement). */
  nEscape: number;
}

/**
 * A part of a line in one font (editeng's TextPortion): its characters [nStart, nEnd) of the
 * paragraph, its x from the line's start and its width; a tab is a portion of its own.
 */
export interface TextPortion extends PortionFont { nStart: number; nEnd: number; x: number; width: number; bTab: boolean; cFill?: string; /** The text a field shows (the portion is its one character). */ sField?: string }

/**
 * A laid out line: where it starts, its baseline, its text and the paragraph's font; its portions
 * in their fonts; the bullet on a paragraph's first line. nPara, nStart and nEnd say which
 * characters of which paragraph it shows, ascent and descent its height around the baseline (with
 * the line spacing).
 */
export interface TextLine {
  x: number; y: number; text: string; font: FontDesc; color: string;
  /** The bullet: its x and its baseline's offset from the line's. */
  bullet?: { x: number; dy: number; char: string; font: FontDesc; color: string; width: number };
  nPara: number; nStart: number; nEnd: number; ascent: number; descent: number; portions: TextPortion[];
}
export interface TextLayout { lines: TextLine[]; height: number }

/** A paragraph to lay out: its text and runs, and its attributes with its style's. */
export interface LayoutParagraph {
  aText: string; maCharAttribs?: CharAttribList;
  /** The character items of the paragraph's style. */
  aStyle: Readonly<EditCharItems>;
  /** The paragraph items as they apply. */
  aItems: EditParaItems;
  /** What the field at an index shows (undefined: no field there). */
  fnField?: (nIndex: number) => string | undefined;
  /** The number format (null: none) and the bullet's text ('' when it is not shown). */
  pFmt: SvxNumberFormat | null; aBulletText: string;
}
export interface LayoutSettings {
  /** The paper's width. */
  nWidth: number;
  /** The scale of the fonts and the vertical spacing (ScalingParameters). */
  fScale: number;
  /** EEControlBits::ULSPACESUMMATION: the space below a paragraph and above the next add up. */
  bULSpaceSummation: boolean;
  /** The distance of the default tab stops. */
  nDefTab: number;
  /** SetFixedCellHeight: the lines' height is the font's height and a fifth, whatever the font. */
  bFixedCellHeight?: boolean;
}

/** ImpEditEngine::SeekCursor: a run's items over its paragraph's style's. */
export function SeekCursor(rStyle: Readonly<EditCharItems>, r: Readonly<EditCharItems>, fScale: number, m?: TextMeasurer): PortionFont & { /** The font before the escapement's proportion. */ full: FontDesc } {
  const get = <K extends keyof EditCharItems>(k: K): EditCharItems[K] => (r[k] !== undefined ? r[k] : rStyle[k]);
  const full: FontDesc = { family: get('EE_CHAR_FONTINFO') ?? 'Liberation Sans', size: (get('EE_CHAR_FONTHEIGHT') ?? 635) * fScale, bold: !!get('EE_CHAR_WEIGHT'), italic: !!get('EE_CHAR_ITALIC') };
  let font = full, nEscape = 0;
  const nEsc = get('EE_CHAR_ESCAPEMENT') ?? 0;
  if (nEsc) {
    const nPropr = get('EE_CHAR_ESCAPEMENT_PROP') ?? 100;
    font = { ...full, size: full.size * nPropr / 100 };
    nEscape = full.size * GetNonAutoEscapement(nEsc, nPropr, m?.GetFontMetric(full)) / 100;
  }
  // #i1550# hard color attrib should win over text color from field
  const color = (r.EE_CHAR_COLOR !== undefined ? r.EE_CHAR_COLOR : r.EE_FEATURE_URLFIELD !== undefined ? COL_LINKS : rStyle.EE_CHAR_COLOR) ?? '#000000';
  return {
    font, full, color, nEscape, eUnderline: get('EE_CHAR_UNDERLINE') ?? false, eOverline: get('EE_CHAR_OVERLINE') ?? false, bStrikeout: !!get('EE_CHAR_STRIKEOUT'),
    bOutline: !!get('EE_CHAR_OUTLINE'), bShadow: !!get('EE_CHAR_SHADOW'), aBackground: get('EE_CHAR_BKGCOLOR') ?? null,
    eCaseMap: get('EE_CHAR_CASEMAP') ?? 'none', nKerning: (get('EE_CHAR_KERNING') ?? 0) * fScale,
  };
}

/** The text a part of a portion shows: with its case mapped, a line break as nothing. */
export const PortionText = (rText: string, q: Pick<TextPortion, 'eCaseMap' | 'bTab' | 'sField'>, nStart: number, nEnd: number): string =>
  (q.bTab ? '' : q.sField !== undefined ? (nEnd > nStart ? CalcCaseMap(q.sField, 0, q.sField.length, q.eCaseMap) : '') : CalcCaseMap(rText, nStart, nEnd, q.eCaseMap).replaceAll(CH_LINEBR, ''));

/** SvxFont::QuickGetTextSize: the width of a part of a portion. */
export function GetPortionWidth(m: TextMeasurer, rText: string, q: PortionFont & { bTab: boolean; sField?: string }, nStart: number, nEnd: number): number {
  const s = PortionText(rText, q, nStart, nEnd);
  return s ? m.GetTextWidth(q.font, s) + (q.nKerning ? q.nKerning * s.length : 0) : 0;
}

/** ContentAttribs::FindTabStop */
export function FindTabStop(rTabs: readonly SvxTabStop[] | undefined, nCurPos: number, nDefTab: number): SvxTabStop {
  for (const rTab of rTabs ?? []) if (rTab.nTabPos > nCurPos) return rTab;
  // Determine DefTab ...
  const x = Math.trunc(nCurPos / nDefTab) + 1;
  return { nTabPos: nDefTab * x };
}

/** lcl_CalcExtraSpace */
const CalcExtraSpace = (r: SvxLineSpacing | undefined): number => (r?.rule === 'leading' ? r.value : 0);

/** The positions a line may break before (after a blank, a tab, a dash, a hyphen between letters, a line break). */
function BreakPositions(rText: string): number[] {
  const out: number[] = [];
  for (let i = 1; i < rText.length; i++) {
    const c = rText[i - 1]!, n = rText[i]!;
    if (c === CH_LINEBR || c === '\t' || (c === ' ' && n !== ' ')) out.push(i);
    else if (n === ' ' || n === CH_LINEBR) continue;
    else if ((c === '\u2013' || c === '\u2014') || (c === '-' && /\p{L}/u.test(n) && i > 1 && /[\p{L}\p{N}]/u.test(rText[i - 2]!))) out.push(i);
  }
  out.push(rText.length);
  return out;
}

/** A line's height and ascent changed by the line spacing (the end of CreateLines' loop). */
function ApplyLineSpacing(ls: SvxLineSpacing | undefined, nAscent: number, nHeight: number, fScale: number): [number, number] {
  if (!ls) return [nAscent, nHeight];
  if (ls.rule === 'min') {
    const nMinHeight = ls.value * fScale;
    // The Ascent has to be adjusted for the difference:
    return nHeight < nMinHeight ? [nAscent + nMinHeight - nHeight, nMinHeight] : [nAscent, nHeight];
  }
  if (ls.rule === 'fix') {
    const nFixHeight = ls.value * fScale;
    return [nAscent + (nFixHeight - nHeight), nFixHeight];
  }
  if (ls.rule === 'proportional' && ls.value && ls.value !== 100) {
    const f = ls.value / 100;
    if (ls.value < 100) {
      // Adapted code from sw/source/core/text/itrform2.cxx
      const nNewAscent = nHeight * f * 0.8;
      return [!nAscent || nAscent > nNewAscent ? nNewAscent : nAscent, nHeight * f];
    }
    // The Ascent has to be adjusted for the difference:
    return [nAscent - (nHeight - nHeight * f), nHeight * f];
  }
  return [nAscent, nHeight];
}

type Part = PortionFont & { s: number; e: number; bTab: boolean; full: FontDesc; sField?: string };

/** The parts of a paragraph in one font (CreateTextPortions): its runs, tabs apart, small capitals split by size. */
function CreateTextPortions(p: LayoutParagraph, fScale: number, m: TextMeasurer): Part[] {
  const t = p.aText;
  const cuts = new Set([0, t.length]);
  for (const a of p.maCharAttribs ?? []) { cuts.add(Math.min(a.nStart, t.length)); cuts.add(Math.min(a.nEnd, t.length)); }
  for (let i = t.indexOf('\t'); i >= 0; i = t.indexOf('\t', i + 1)) { cuts.add(i); cuts.add(i + 1); }
  const bounds = [...cuts].sort((a, b) => a - b);
  const out: Part[] = [];
  for (let k = 0; k < bounds.length - 1; k++) {
    const s = bounds[k]!, e = bounds[k + 1]!;
    const f = SeekCursor(p.aStyle, GetCharItems(p.maCharAttribs, s), fScale, m);
    const bTab = t[s] === '\t';
    const sField = p.fnField?.(s);
    if (sField !== undefined) out.push({ ...f, s, e, bTab: false, sField });
    else if (f.eCaseMap === 'smallcaps' && !bTab) {
      for (const c of DoOnCapitals(t, s, e)) out.push({ ...f, s: c.nStart, e: c.nEnd, bTab, ...(c.bSmall ? { font: { ...f.font, size: f.font.size * SMALL_CAPS_PERCENTAGE / 100 } } : {}) });
    } else out.push({ ...f, s, e, bTab });
  }
  return out;
}

/** ImplCalculateFontIndependentLineSpacing */
const ImplCalculateFontIndependentLineSpacing = (nFontHeight: number): number => nFontHeight * 12 / 10; // + 20%

/** RecalcFormatterFontMetrics: a portion's ascent and descent, a raised or lowered one reaching further. */
function RecalcFormatterFontMetrics(m: TextMeasurer, r: { ascent: number; descent: number }, q: { font: FontDesc; full: FontDesc; nEscape: number }, bFixedCellHeight?: boolean): void {
  // for line height at high / low first without Propr!
  const a = bFixedCellHeight ? { ascent: q.full.size, descent: ImplCalculateFontIndependentLineSpacing(q.full.size) - q.full.size } : m.GetFontMetric(q.full);
  r.ascent = Math.max(r.ascent, a.ascent);
  r.descent = Math.max(r.descent, a.descent);
  // Special treatment of high/low:
  const nPropr = q.full.size ? q.font.size / q.full.size : 1;
  if (q.nEscape > 0) r.ascent = Math.max(r.ascent, a.ascent * nPropr + q.nEscape);
  else if (q.nEscape < 0) r.descent = Math.max(r.descent, a.descent * nPropr - q.nEscape);
}

/** ImpEditEngine::FormatDoc: the paragraphs' lines, from the paper's top left. */
export function FormatDoc(m: TextMeasurer, rParas: readonly LayoutParagraph[], rSettings: LayoutSettings): TextLayout {
  const { nWidth, fScale, nDefTab } = rSettings;
  const lines: TextLine[] = [];
  let y = 0;
  rParas.forEach((p, nPara) => {
    const t = p.aText, it = p.aItems;
    const nLeft = it.EE_PARA_LRSPACE_LEFT ?? 0, nFirst = it.EE_PARA_LRSPACE_FIRST ?? 0;
    const eAdjust = it.EE_PARA_JUST ?? SvxAdjust.Left;
    const ls = it.EE_PARA_SBL;
    const parts = CreateTextPortions(p, fScale, m);
    const base = SeekCursor(p.aStyle, {}, fScale, m);

    // CalcHeight: the space above the paragraph (mnFirstLineOffset); the space below is in the paragraph before
    if (nPara) {
      const pPrev = rParas[nPara - 1]!.aItems;
      const nPrevLower = (pPrev.EE_PARA_ULSPACE_LOWER ?? 0) * fScale;
      let nFirstLineOffset = (it.EE_PARA_ULSPACE_UPPER ?? 0) * fScale;
      if (rSettings.bULSpaceSummation) {
        nFirstLineOffset += CalcExtraSpace(pPrev.EE_PARA_SBL) * fScale;
      } else {
        // check if distance by LineSpacing > Upper:
        nFirstLineOffset = Math.max(nFirstLineOffset, CalcExtraSpace(ls) * fScale);
        // This PrevLower is still in the height of PrevPortion ...
        nFirstLineOffset = Math.max(0, nFirstLineOffset - nPrevLower);
        // Check if distance by LineSpacing > Lower: this value is not stuck in the height of PrevPortion.
        nFirstLineOffset = Math.max(nFirstLineOffset, CalcExtraSpace(pPrev.EE_PARA_SBL) * fScale - nPrevLower);
      }
      y += nPrevLower + nFirstLineOffset;
    }

    // the bullet, in the font of the paragraph's first character
    const pFmt = p.pFmt;
    const firstFont = parts[0]?.full ?? SeekCursor(p.aStyle, GetCharItems(p.maCharAttribs, 0), fScale, m).full;
    let bulletFont: FontDesc | null = null, nBulletWidth = 0;
    if (pFmt && p.aBulletText) {
      const size = firstFont.size * pFmt.nBulletRelSize / 100;
      const sFamily = pFmt.sBulletFont ?? (IsItemize(pFmt) ? 'OpenSymbol' : undefined);
      bulletFont = sFamily && IsItemize(pFmt) ? { family: sFamily, size, bold: false, italic: false } : { ...firstFont, size };
      nBulletWidth = m.GetTextWidth(bulletFont, p.aBulletText);
    }
    // GetSpaceBeforeAndMinLabelWidth
    const nSpaceBeforeAndMinLabelWidth = pFmt ? pFmt.nAbsLSpace : 0;
    const aBulletArea = pFmt ? ImpCalcBulletArea(pFmt, nLeft, nFirst, nBulletWidth) : null;
    const nBulletX = aBulletArea ? aBulletArea.x + aBulletArea.width : 0;

    const startX = (nIndex: number): number => {
      let nStartX = nLeft + nSpaceBeforeAndMinLabelWidth;
      if (nIndex === 0) {
        nStartX += nFirst;
        if (nBulletX > nStartX) nStartX = nBulletX;
      }
      return nStartX;
    };
    const nPaper = nWidth - (it.EE_PARA_LRSPACE_RIGHT ?? 0);

    /** The portions of [s, e) with the tabs' widths, and the width of the line. */
    const compose = (s: number, e: number, nStartX: number): { portions: TextPortion[]; width: number } => {
      const portions: TextPortion[] = [];
      let x = 0;
      let cur: { q: TextPortion; stop: SvxTabStop; nTabPos: number } | null = null;
      const nMaxLineWidth = Math.max(1, nPaper - nStartX);
      // a right, centred or decimal tab gives way to the text after it
      const adjustTab = (nEnd: number): void => {
        if (!cur) return;
        const after = portions.slice(portions.indexOf(cur.q) + 1);
        const nWidthAfterTab = after.reduce((n, q) => n + q.width, 0);
        let nW = nWidthAfterTab;
        if (cur.stop.eAdjustment === 'center') nW = nWidthAfterTab / 2;
        else if (cur.stop.eAdjustment === 'decimal') {
          const nDec = t.slice(cur.q.nEnd, nEnd).indexOf(cur.stop.cDecimal ?? '.');
          if (nDec !== -1) nW = after.reduce((n, q) => n + (q.nStart >= cur!.q.nEnd + nDec ? 0 : GetPortionWidth(m, t, q, q.nStart, Math.min(q.nEnd, cur!.q.nEnd + nDec))), 0);
        }
        const nMaxW = Math.max(0, cur.nTabPos - cur.q.x - nStartX);
        cur.q.width = nMaxW - Math.min(nW, nMaxW);
        x = cur.q.x + cur.q.width;
        for (const q of after) { q.x = x; x += q.width; }
      };
      for (const q of parts) {
        if (q.e <= s || q.s >= e) continue;
        const a = Math.max(s, q.s), b = Math.min(e, q.e);
        const { s: _s, e: _e, full: _full, ...font } = q;
        const pPortion: TextPortion = { ...font, nStart: a, nEnd: b, x, width: 0 };
        if (q.bTab) {
          adjustTab(a);
          pPortion.x = x;
          cur = null;
          // Search for Tab-Pos...
          const aTabStop = FindTabStop(it.EE_PARA_TABS, x + nStartX - nLeft, nDefTab);
          let nTabPos = aTabStop.nTabPos + nLeft;
          if (nPaper < nTabPos) nTabPos = nPaper - 1;
          if (aTabStop.cFill) pPortion.cFill = aTabStop.cFill;
          pPortion.width = Math.max(0, Math.min(nTabPos - nStartX, nMaxLineWidth - 1) - x);
          if (aTabStop.eAdjustment && aTabStop.eAdjustment !== 'left') {
            // For LEFT / DEFAULT this tab is not considered.
            cur = { q: pPortion, stop: aTabStop, nTabPos };
          }
        } else pPortion.width = GetPortionWidth(m, t, q, a, b);
        portions.push(pPortion);
        x += pPortion.width;
      }
      adjustTab(e);
      return { portions, width: x };
    };
    const trimmed = (s: number, e: number): number => { while (e > s && (t[e - 1] === ' ' || t[e - 1] === CH_LINEBR)) e--; return e; };
    const bTabs = t.includes('\t');
    const lineWidth = (s: number, e: number, nStartX: number): number => {
      if (bTabs) return compose(s, e, nStartX).width;
      let w = 0;
      for (const q of parts) if (q.e > s && q.s < e) w += GetPortionWidth(m, t, q, Math.max(s, q.s), Math.min(e, q.e));
      return w;
    };

    // CreateLines
    const aLines: [number, number][] = [];
    let s = 0, e = 0;
    const fits = (n: number): boolean => lineWidth(s, trimmed(s, n), startX(s)) <= Math.max(1, nPaper - startX(s));
    for (const w of BreakPositions(t)) {
      if (e > s && !fits(w)) { aLines.push([s, e]); s = e; }
      e = w;
      // a single word wider than the line is broken by characters
      while (!fits(e) && trimmed(s, e) - s > 1) {
        let n = trimmed(s, e) - 1;
        while (n > s + 1 && !fits(n)) n--;
        aLines.push([s, n]);
        s = n;
      }
      if (e > s && t[e - 1] === CH_LINEBR) { aLines.push([s, e]); s = e; }
    }
    // the last line, or CreateAndInsertEmptyLine (an empty paragraph, or after a line break)
    if (e > s || !aLines.length || t.endsWith(CH_LINEBR)) aLines.push([s, e]);

    aLines.forEach(([nStart, nEnd], j) => {
      const nTrim = trimmed(nStart, nEnd);
      const nStartX = startX(nStart);
      const nMaxLineWidth = nPaper - nStartX;
      const { portions } = compose(nStart, nEnd, nStartX);
      const nTextWidth = lineWidth(nStart, nTrim, nStartX);
      const bEOP = nEnd === t.length || t[nEnd - 1] === CH_LINEBR;
      const nRemainingSpace = nMaxLineWidth - nTextWidth;

      // a justified line but a paragraph's last spreads its free space over its spaces (ImpAdjustBlocks), after its last tab
      if (eAdjust === SvxAdjust.Block && !bEOP && nRemainingSpace > 0) {
        const nFrom = t.slice(nStart, nTrim).lastIndexOf('\t') + 1 + nStart;
        let nSpaces = 0;
        for (let k = nFrom; k < nTrim; k++) if (t[k] === ' ') nSpaces++;
        if (nSpaces) {
          const nMore = nRemainingSpace / nSpaces;
          const cut: TextPortion[] = [];
          let x = 0;
          for (const q of portions) {
            // the portions end after each space, which takes the extra width
            let a = q.nStart;
            for (let k = q.nStart; k < q.nEnd; k++) {
              const bStretch = !q.bTab && t[k] === ' ' && k >= nFrom && k < nTrim;
              if (!bStretch && k < q.nEnd - 1) continue;
              const width = (q.bTab ? q.width : GetPortionWidth(m, t, q, a, k + 1)) + (bStretch ? nMore : 0);
              cut.push({ ...q, nStart: a, nEnd: k + 1, x, width });
              x += width;
              a = k + 1;
            }
          }
          portions.splice(0, portions.length, ...cut);
        }
      }

      // the line is as high as its highest portion (an empty one as the text typed there)
      const met = { ascent: 0, descent: 0 };
      const inLine = parts.filter((q) => q.e > nStart && q.s < nEnd);
      for (const q of inLine.length ? inLine : [parts.at(-1) ?? { ...base, font: firstFont, full: firstFont, nEscape: 0 }]) RecalcFormatterFontMetrics(m, met, q, rSettings.bFixedCellHeight);
      const nTxtHeight = met.ascent + met.descent;
      const [nAscent, nHeight] = ApplyLineSpacing(ls, met.ascent, nTxtHeight, fScale);

      const dx = eAdjust === SvxAdjust.Center ? nRemainingSpace / 2 : eAdjust === SvxAdjust.Right ? nRemainingSpace : 0;
      const nLineX = nStartX + dx;
      let bullet: TextLine['bullet'];
      if (j === 0 && bulletFont && pFmt) {
        const aArea = ImpCalcBulletArea(pFmt, nLeft, nFirst, nBulletWidth, eAdjust === SvxAdjust.Left ? undefined : nLineX);
        // a number is on the line's baseline, a bullet's cell centred on the line's text
        let dy = 0;
        if (IsItemize(pFmt)) {
          const bm = m.GetFontMetric(bulletFont);
          const nBottom = nHeight - nTxtHeight + nTxtHeight / 2 + (bm.ascent + bm.descent) / 2;
          dy = nBottom - bm.descent - nAscent;
        }
        bullet = { x: aArea.x, dy, char: p.aBulletText, font: bulletFont, color: pFmt.nBulletColor ?? base.color, width: nBulletWidth };
      }
      lines.push({
        x: nLineX, y: y + nAscent, text: portions.map((q) => (q.bTab ? '\t' : PortionText(t, q, q.nStart, Math.min(q.nEnd, Math.max(q.nStart, nTrim))))).join(''), font: base.font, color: base.color, ...(bullet ? { bullet } : {}),
        nPara, nStart, nEnd, ascent: nAscent, descent: nHeight - nAscent, portions,
      });
      y += nHeight;
      if (j < aLines.length - 1) y += CalcExtraSpace(ls) * fScale;
    });
  });
  return { lines, height: y };
}
