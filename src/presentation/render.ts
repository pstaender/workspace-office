// Paints a slide on a canvas: its objects in their order, the presentation objects with their
// text laid out from the presentation styles (the outline's levels with their bullets, the title
// and subtitle centred), pictures, shapes (svx's custom shape primitives) and text boxes with their
// text in the default drawing style, as Impress's edit view, slide sorter and slide show show them;
// behind them the master page's objects, their fields as the slide's header and footer settings say.
// Lengths are the model's 1/100 mm throughout: text is measured with the font size in 1/100 mm, so
// lines break the same at every zoom, and the canvas is scaled once.
import type { CanvasTextMeasurer, FontDesc } from '@lo/vcl/source/outdev/text.ts';
import { cssFont } from '@lo/vcl/source/outdev/text.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import type { SdDrawDocument } from '@lo/sd/source/core/drawdoc.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import { SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily, type SdStyleItems } from '@lo/sd/source/core/stlpool.ts';
import { FillStyle, SdrObjKind, SdrTextVertAdjust, SvxAdjust, type SdrGraphic, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { createGradientSteps } from '@lo/basegfx/source/tools/gradienttools.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import { PaintShape } from '@lo/svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.ts';
import { EnhancedCustomShape2d } from '@lo/svx/source/customshapes/EnhancedCustomShape2d.ts';
import { GetCustomShapeContent } from '@lo/svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import type { OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import { GetCharItems, GetField, type EditCharItems } from '@lo/editeng/source/editeng/ContentNode.ts';
import { CalcFieldValue } from '@lo/sd/source/ui/app/sdmod2.ts';
import * as S from '@lo/sd/inc/strings.ts';
import type { TextPos } from './textedit.ts';
import { Cell } from '@lo/svx/source/table/cell.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import { paintTable } from './tablepaint.ts';
import { PaintChart, type ChartRenderContext } from '@lo/chart2/source/view/main/ChartView.ts';
import { GetOutputString } from '@lo/svl/source/numbers/zforlist.ts';

/** SdrTextObj's default text distances (SDRATTR_TEXT_LEFTDIST and so on), 1/100 mm. */
export const TEXT_LEFT_DIST = 250, TEXT_RIGHT_DIST = 250, TEXT_UPPER_DIST = 125, TEXT_LOWER_DIST = 125;

/**
 * A part of a line in one font (editeng's TextPortion): its characters [nStart, nEnd) of the
 * paragraph, its x from the line's start, its width, font, colour and lines.
 */
export interface TextPortion { nStart: number; nEnd: number; x: number; width: number; font: FontDesc; color: string; bUnderline: boolean; bStrikeout: boolean; /** The text a field shows (the portion is its one character). */ sField?: string }

/**
 * A laid out line: where it starts, its baseline, its text and the paragraph's font; its portions
 * in their fonts; the bullet on a paragraph's first line. nPara, nStart and nEnd say which
 * characters of which paragraph it shows (a tab shows as four spaces), ascent and descent its
 * height around the baseline (its highest portion's).
 */
export interface TextLine {
  x: number; y: number; text: string; font: FontDesc; color: string; bullet?: { x: number; char: string; font: FontDesc };
  nPara: number; nStart: number; nEnd: number; ascent: number; descent: number; portions: TextPortion[];
}
export interface TextLayout { lines: TextLine[]; height: number }

/** The style of a presentation object's paragraph (SdPage::GetStyleSheetForPresObj, by outline level). */
export function paragraphStyle(rDoc: SdDrawDocument, rPage: SdPage, eKind: PresObjKind, nDepth: number, pObj?: SdrObject): SdStyleItems {
  // a table's cell: its style's and own items over the default drawing style
  if (pObj instanceof Cell) return { ...paragraphStyle(rDoc, rPage, PresObjKind.NONE, nDepth), ...pObj.GetItemSet() };
  const pPool = rDoc.GetStyleSheetPool();
  const sLayout = rPage.GetLayoutName();
  const sPrefix = sLayout.slice(0, sLayout.indexOf(S.SD_LT_SEPARATOR) + S.SD_LT_SEPARATOR.length);
  let sName: string;
  switch (eKind) {
    case PresObjKind.Title: sName = sPrefix + S.STR_LAYOUT_TITLE; break;
    case PresObjKind.Text: sName = sPrefix + S.STR_LAYOUT_SUBTITLE; break;
    case PresObjKind.Outline: sName = `${sPrefix}${S.STR_LAYOUT_OUTLINE} ${Math.min(9, Math.max(1, nDepth + 1))}`; break;
    case PresObjKind.Notes: sName = sPrefix + S.STR_LAYOUT_NOTES; break;
    // a drawing object's text: the default drawing style
    case PresObjKind.NONE: return pPool.GetResolvedItems(pPool.Find(SD_STANDARD_STYLESHEET_NAME, SfxStyleFamily.Para));
    default: sName = sPrefix + S.STR_LAYOUT_BACKGROUNDOBJECTS;
  }
  return pPool.GetResolvedItems(pPool.Find(sName, SfxStyleFamily.Page) ?? pPool.Find('standard', SfxStyleFamily.Frame));
}

/** An object's text distances: a cell's own, else the defaults. */
function textDistances(pObj: SdrObject): { left: number; right: number; upper: number; lower: number } {
  if (pObj instanceof Cell) return { left: pObj.GetTextLeftDistance(), right: pObj.GetTextRightDistance(), upper: pObj.GetTextUpperDistance(), lower: pObj.GetTextLowerDistance() };
  return { left: TEXT_LEFT_DIST, right: TEXT_RIGHT_DIST, upper: TEXT_UPPER_DIST, lower: TEXT_LOWER_DIST };
}
/** The turn of a cell's text (SvxTextRotateItem), clockwise degrees. */
const cellRotation = (pObj: SdrObject): number => (pObj instanceof Cell ? (360 - (pObj.GetItemSet().SDRATTR_TABLE_TEXT_ROTATION ?? 0)) % 360 : 0);

/** The outline's bullet of a level (the first outline style's SvxNumBulletItem). */
function bulletOf(rDoc: SdDrawDocument, rPage: SdPage, nDepth: number) {
  return paragraphStyle(rDoc, rPage, PresObjKind.Outline, 0).EE_PARA_NUMBULLET?.[Math.min(nDepth, 8)] ?? null;
}

/** A paragraph's text as shown: a tab as four spaces. */
export const shownText = (s: string): string => s.split('\t').join('    ');

/**
 * Breaks a paragraph into lines of a width (at spaces; a word longer than the width is broken where
 * it must), measuring a part [s, e) with fnWidth: each line's [nStart, nEnd).
 */
function wrap(text: string, width: number, fnWidth: (s: number, e: number) => number): [number, number][] {
  if (!text) return [[0, 0]];
  const trimmed = (s: number, e: number) => { while (e > s && text[e - 1] === ' ') e--; return e; };
  const fits = (s: number, e: number) => fnWidth(s, trimmed(s, e)) <= width;
  // the words with the spaces after them
  const ends: number[] = [];
  for (let i = 0; i < text.length; i++) if (text[i] === ' ' || i === text.length - 1) ends.push(i + 1);
  const out: [number, number][] = [];
  let s = 0, e = 0;
  for (const w of ends) {
    if (fits(s, w) || e === s) {
      e = w;
      // a single word wider than the line is broken by characters
      while (!fits(s, e) && e - s > 1) {
        let n = e - 1;
        while (n > s + 1 && !fits(s, n)) n--;
        out.push([s, n]);
        s = n;
      }
    } else {
      out.push([s, e]);
      s = e;
      e = w;
    }
  }
  out.push([s, e]);
  return out;
}

/** The character items of a paragraph's run over its style's (the run's own win). */
function runFont(st: SdStyleItems, r: Readonly<EditCharItems>, nSize: number, fScale: number): { font: FontDesc; color: string; bUnderline: boolean; bStrikeout: boolean } {
  const size = (r.EE_CHAR_FONTHEIGHT !== undefined ? r.EE_CHAR_FONTHEIGHT * fScale : nSize);
  const font: FontDesc = { family: r.EE_CHAR_FONTINFO ?? st.EE_CHAR_FONTINFO ?? 'Liberation Sans', size, bold: !!(r.EE_CHAR_WEIGHT ?? st.EE_CHAR_WEIGHT), italic: !!(r.EE_CHAR_ITALIC ?? st.EE_CHAR_ITALIC) };
  const color = (r.EE_CHAR_COLOR !== undefined ? r.EE_CHAR_COLOR : st.EE_CHAR_COLOR) ?? '#000000';
  return { font, color, bUnderline: !!(r.EE_CHAR_UNDERLINE ?? st.EE_CHAR_UNDERLINE), bStrikeout: !!r.EE_CHAR_STRIKEOUT };
}

/** Lays out paragraphs in an object's text area, the fonts scaled by fScale (autofit). */
function layoutParagraphs(m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, r: Rectangle, paras: readonly OutlinerParagraph[], eKind: PresObjKind, fScale: number, pVisualized: SdPage): TextLayout {
  const own = pObj.GetMergedItemSet();
  const aDist = textDistances(pObj);
  const nWidth = r.GetWidth() - aDist.left - aDist.right;
  const lines: TextLine[] = [];
  let y = 0;
  paras.forEach((p, i) => {
    const st = paragraphStyle(rDoc, rPage, eKind, p.nDepth, pObj);
    const size = (own.EE_CHAR_FONTHEIGHT ?? st.EE_CHAR_FONTHEIGHT ?? 635) * fScale;
    const base = runFont(st, {}, size, fScale);
    const font = base.font, color = base.color;
    const adjust = p.maParaAttribs?.EE_PARA_JUST ?? own.EE_PARA_JUST ?? st.EE_PARA_JUST ?? SvxAdjust.Left;
    if (i > 0 || eKind === PresObjKind.Outline) y += (st.EE_PARA_ULSPACE_UPPER ?? 0) * fScale;
    // the paragraph's parts in one font: the runs' boundaries
    const cuts = new Set([0, p.aText.length]);
    for (const a of p.maCharAttribs ?? []) { cuts.add(Math.min(a.nStart, p.aText.length)); cuts.add(Math.min(a.nEnd, p.aText.length)); }
    const bounds = [...cuts].sort((a, b) => a - b);
    const fieldAt = (n: number): string | undefined => { const f = GetField(p.maCharAttribs, p.aText, n); return f && CalcFieldValue(rDoc, f, pVisualized); };
    const parts = bounds.slice(0, -1).map((s, k) => ({ s, e: bounds[k + 1]!, sField: fieldAt(s), ...runFont(st, GetCharItems(p.maCharAttribs, s), size, fScale) })).filter((q) => q.e > q.s);
    const width = (s: number, e: number): number => {
      let w = 0;
      for (const q of parts) if (q.e > s && q.s < e) w += m.GetTextWidth(q.font, q.sField ?? shownText(p.aText.slice(Math.max(s, q.s), Math.min(e, q.e))));
      return w;
    };
    // the outline's bullet and indent (SvxNumberFormat's absolute indent and first line offset), in the first character's size
    let indent = 0;
    let bullet: TextLine['bullet'];
    const fmt = eKind === PresObjKind.Outline ? bulletOf(rDoc, rPage, p.nDepth) : null;
    if (fmt && !(p.bBulletState === false && p.nDepth <= 0)) {
      indent = fmt.nAbsLSpace;
      const first = parts[0]?.font ?? font;
      if (p.bBulletState !== false) bullet = { x: fmt.nAbsLSpace + fmt.nFirstLineOffset, char: fmt.cBullet, font: { ...first, family: 'OpenSymbol', bold: false, italic: false, size: first.size * fmt.nBulletRelSize / 100 } };
    }
    const aLines = wrap(p.aText, Math.max(1, nWidth - indent), width);
    aLines.forEach(([nStart, nEnd], j) => {
      let nTrim = nEnd;
      while (nTrim > nStart && p.aText[nTrim - 1] === ' ') nTrim--;
      // a justified line but a paragraph's last spreads its free space over its spaces (ImpEditEngine::ImpAdjustBlocks)
      let nSpaces = 0;
      if (adjust === SvxAdjust.Block && j < aLines.length - 1) for (let k = nStart; k < nTrim; k++) if (p.aText[k] === ' ') nSpaces++;
      const extra = nSpaces ? Math.max(0, nWidth - indent - width(nStart, nTrim)) / nSpaces : 0;
      const portions: TextPortion[] = [];
      let x = 0;
      for (const q of parts) {
        if (q.e <= nStart || q.s >= nEnd) continue;
        // a justified line's portions end after each space, which takes the extra width
        const cut = [Math.max(nStart, q.s)];
        if (extra) for (let k = cut[0]!; k < Math.min(nEnd, q.e) - 1; k++) if (p.aText[k] === ' ' && k < nTrim) cut.push(k + 1);
        cut.push(Math.min(nEnd, q.e));
        for (let k = 0; k < cut.length - 1; k++) {
          const s = cut[k]!, e = cut[k + 1]!;
          let w = m.GetTextWidth(q.font, q.sField ?? shownText(p.aText.slice(s, e)));
          if (extra && p.aText[e - 1] === ' ' && e - 1 < nTrim) w += extra;
          portions.push({ nStart: s, nEnd: e, x, width: w, font: q.font, color: q.color, bUnderline: q.bUnderline, bStrikeout: q.bStrikeout, ...(q.sField !== undefined ? { sField: q.sField } : {}) });
          x += w;
        }
      }
      // the line is as high as its highest portion (an empty one as the paragraph's font)
      let ascent = 0, descent = 0;
      for (const q of portions.length ? portions : [{ font: parts.find((q) => q.s >= nStart)?.font ?? (nStart > 0 ? parts.at(-1)?.font : undefined) ?? font }]) {
        const mt = m.GetFontMetric(q.font);
        ascent = Math.max(ascent, mt.ascent);
        descent = Math.max(descent, mt.descent);
      }
      const free = nWidth - indent - width(nStart, nTrim);
      const dx = adjust === SvxAdjust.Center ? free / 2 : adjust === SvxAdjust.Right ? free : 0;
      lines.push({ x: indent + dx, y: y + ascent, text: shownText(p.aText.slice(nStart, nTrim)), font, color, ...(j === 0 && bullet ? { bullet } : {}),
        nPara: i, nStart, nEnd, ascent, descent, portions });
      y += ascent + descent;
    });
  });
  return { lines, height: y };
}

/** The text area of a shape (its geometry's text frame, EnhancedCustomShape2d::GetTextRect), else its rectangle. */
function shapeTextArea(pObj: SdrObject): Rectangle {
  const r = pObj.GetLogicRect(), sh = pObj.mpShape;
  if (!sh || pObj.GetObjIdentifier() === SdrObjKind.Line) return r;
  const geom = sh.m_aGeometry ?? GetCustomShapeContent(sh.m_sType);
  if (!geom) return r;
  const t = new EnhancedCustomShape2d(sh.m_sType, geom, r.GetWidth(), r.GetHeight(), !!sh.m_aFill, !!sh.m_aLine, sh.m_aAdjust).GetTextRect();
  return new Rectangle(r.Left() + t.x, r.Top() + t.y, r.Left() + t.x + t.w - 1, r.Top() + t.y + t.h - 1);
}

/** Whether an object grows with its text (SdrTextAutoGrowHeightItem of a text frame). */
const autoGrows = (pObj: SdrObject): boolean => pObj.GetObjIdentifier() === SdrObjKind.Text && !!pObj.GetMergedItemSet().SDRATTR_TEXT_AUTOGROWHEIGHT;

/** The text of an object laid out (TextLayout), and the frame it is laid out in. */
export interface TextFrame extends TextLayout { frame: Rectangle }

/**
 * The text of an object laid out in its frame: the lines' positions relative to the frame's top
 * left, after the vertical adjustment; the outline shrinks to fit (SdrTextFitToSizeTypeItem
 * AUTOFIT); a text frame growing with its text is as high as its text
 * (SdrTextObj::AdjustTextFrameWidthAndHeight). Fields show their value on the page pVisualized (the
 * slide behind whose objects a master page's object is painted).
 */
export function layoutText(m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, paras?: readonly OutlinerParagraph[], pVisualized: SdPage = rPage): TextFrame {
  const eKind = rPage.GetPresObjKind(pObj);
  const opo = pObj.GetOutlinerParaObject();
  const list = paras ?? opo?.GetParagraphs() ?? [];
  let r = shapeTextArea(pObj);
  // a cell's turned text is laid out in the turned cell (and edited upright)
  if (!paras && cellRotation(pObj)) {
    const x = r.Center(), w = r.GetHeight(), h = r.GetWidth();
    r = new Rectangle(Math.round(x.X() - w / 2), Math.round(x.Y() - h / 2), Math.round(x.X() - w / 2) + w - 1, Math.round(x.Y() - h / 2) + h - 1);
  }
  const aDist = textDistances(pObj);
  const st = paragraphStyle(rDoc, rPage, eKind, 0, pObj);
  let lay = layoutParagraphs(m, rDoc, rPage, pObj, r, list, eKind, 1, pVisualized);
  if (autoGrows(pObj)) {
    const nMin = pObj.GetMergedItemSet().SDRATTR_TEXT_MINFRAMEHEIGHT ?? 0;
    const lh = list.length ? lay.height : layoutParagraphs(m, rDoc, rPage, pObj, r, [{ aText: '', nDepth: 0 }], eKind, 1, pVisualized).height;
    const h = Math.max(nMin, Math.round(lh) + TEXT_UPPER_DIST + TEXT_LOWER_DIST);
    r = new Rectangle(r.Left(), r.Top(), r.Right(), r.Top() + h - 1);
  }
  const nHeight = r.GetHeight() - aDist.upper - aDist.lower;
  if (st.SDRATTR_TEXT_FITTOSIZE_AUTOFIT && lay.height > nHeight) {
    // the largest scale (in steps) at which the text fits
    let lo = 0.25, hi = 1;
    for (let k = 0; k < 8; k++) {
      const mid = (lo + hi) / 2;
      if (layoutParagraphs(m, rDoc, rPage, pObj, r, list, eKind, mid, pVisualized).height > nHeight) hi = mid; else lo = mid;
    }
    lay = layoutParagraphs(m, rDoc, rPage, pObj, r, list, eKind, lo, pVisualized);
  }
  const sv = pObj.mpShape?.m_eTextVertAdjust;
  const eShapeV = sv === 'top' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP : sv === 'bottom' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM : pObj.mpShape ? SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER : undefined;
  const eV = pObj.GetMergedItemSet().SDRATTR_TEXT_VERTADJUST ?? eShapeV ?? st.SDRATTR_TEXT_VERTADJUST ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
  const free = nHeight - lay.height;
  const dy = aDist.upper + (eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? free / 2 : eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? free : 0);
  return { frame: r, lines: lay.lines.map((l) => ({ ...l, x: l.x + aDist.left, y: l.y + dy, ...(l.bullet ? { bullet: { ...l.bullet, x: l.bullet.x + aDist.left } } : {}) })), height: lay.height };
}

/** The height of a cell's text (or of paras, being edited) in a width, and its width without wrapping (the table layout's outliner). */
export function cellTextSize(m: CanvasTextMeasurer, rDoc: SdDrawDocument, pCell: Cell, paras: readonly OutlinerParagraph[] | null, nWidth: number): { width: number; height: number } {
  const rPage = rDoc.GetPage(0);
  if (!rPage) return { width: 0, height: 0 };
  const list = paras ?? pCell.GetOutlinerParaObject()?.GetParagraphs() ?? [];
  const lay = layoutParagraphs(m, rDoc, rPage, pCell, new Rectangle(0, 0, Math.round(nWidth + pCell.GetTextLeftDistance() + pCell.GetTextRightDistance()) - 1, 0), list.length ? list : [{ aText: '', nDepth: 0 }], PresObjKind.NONE, 1, rPage);
  return { width: Math.ceil(Math.max(0, ...lay.lines.map((l) => (l.portions.at(-1)?.x ?? 0) + (l.portions.at(-1)?.width ?? 0)))), height: lay.height };
}

/** The height a text frame growing with its text takes for its text (null for other objects). */
export function grownHeight(m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject): number | null {
  return autoGrows(pObj) ? layoutText(m, rDoc, rPage, pObj).frame.GetHeight() : null;
}

export interface PaintOptions {
  /** The edit view: empty placeholders show their prompt and outline. */
  bEditView: boolean;
  /** The object whose text is being edited, and its text: painted from the edit, with its frame, selection and caret. */
  pEdited?: SdrObject | null;
  edit?: { paras: readonly OutlinerParagraph[]; caret: TextPos; anchor: TextPos; bCaret: boolean } | null;
  /** The decoded image of a graphic (null while it is not ready: a grey placeholder is painted). */
  fnGraphic?: (g: SdrGraphic) => CanvasImageSource | null;
  /** The slide an object of its master page is painted on (its fields show the slide's values). */
  pVisualizedPage?: SdPage;
  /** The edit view with a group entered: whether an object is outside it (painted paler). */
  fnGhosted?: (pObj: SdrObject) => boolean;
  /** Whether an object is painted (the slide show's animation hides objects not shown yet); all by default. */
  fnVisible?: (pObj: SdrObject) => boolean;
  /** Paints an object in another state (the slide show's running effects): it calls fnPaint inside the changes it makes. */
  fnAnimate?: (pObj: SdrObject, ctx: CanvasRenderingContext2D, fnPaint: () => void) => boolean;
  /** Paints a paragraph's line of an object's text in another state (the slide show's paragraph effects): it calls fnPaint inside its changes, or not to hide it. */
  fnParagraph?: (pObj: SdrObject, nPara: number, ctx: CanvasRenderingContext2D, fnPaint: () => void) => void;
}

/** The line a position is on (at a wrap, the line it starts). */
export function lineOf(lay: TextLayout, p: TextPos): TextLine | null {
  let found: TextLine | null = null;
  for (const l of lay.lines) if (l.nPara === p.nPara && l.nStart <= p.nIndex) found = l;
  return found;
}

/** The x of a position on its line, relative to the frame. */
export function caretX(m: CanvasTextMeasurer, l: TextLine, nIndex: number, paraText: string): number {
  let x = l.x;
  for (const q of l.portions) {
    if (nIndex <= q.nStart) break;
    x = l.x + q.x + (nIndex >= q.nEnd ? q.width : m.GetTextWidth(q.font, shownText(paraText.slice(q.nStart, nIndex))));
  }
  return x;
}

/** The position nearest to a point of a line (x relative to the frame). */
export function indexAtX(m: CanvasTextMeasurer, l: TextLine, x: number, paraText: string): number {
  // the end of a wrapped line is the start of the next: its last position is before its last character
  const bWrapped = l.nEnd < paraText.length;
  const nLast = bWrapped ? Math.max(l.nStart, l.nEnd - 1) : l.nEnd;
  let prev = l.x;
  for (let i = l.nStart; i < nLast; i++) {
    const next = caretX(m, l, i + 1, paraText);
    if (x < (prev + next) / 2) return i;
    prev = next;
  }
  return nLast;
}

/** The position nearest to a point of the frame (relative to its top left). */
export function positionAt(m: CanvasTextMeasurer, lay: TextLayout, paras: readonly OutlinerParagraph[], x: number, y: number): TextPos {
  if (!lay.lines.length) return { nPara: 0, nIndex: 0 };
  let best = lay.lines[0]!;
  for (const l of lay.lines) {
    if (y >= l.y - l.ascent) best = l;
  }
  return { nPara: best.nPara, nIndex: indexAtX(m, best, x, paras[best.nPara]?.aText ?? '') };
}

const cmpPos = (a: TextPos, b: TextPos): number => a.nPara - b.nPara || a.nIndex - b.nIndex;

/** The selection's highlight and the caret of the edited text, in the frame's coordinates (1/100 mm). */
function paintEdit(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, lay: TextLayout, e: NonNullable<PaintOptions['edit']>, left: number, top: number): void {
  const [a, b] = cmpPos(e.caret, e.anchor) <= 0 ? [e.caret, e.anchor] : [e.anchor, e.caret];
  const px = 1 / (ctx.getTransform().a || 1);
  if (cmpPos(a, b) !== 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 120, 215, 0.3)';
    for (const l of lay.lines) {
      const text = e.paras[l.nPara]!.aText;
      const s: TextPos = { nPara: l.nPara, nIndex: l.nStart }, t: TextPos = { nPara: l.nPara, nIndex: l.nEnd };
      if (cmpPos(t, a) < 0 || cmpPos(s, b) > 0) continue;
      const from = cmpPos(a, s) > 0 ? a.nIndex : l.nStart;
      const bToEnd = cmpPos(b, t) > 0 || (b.nPara > l.nPara);
      const to = bToEnd ? l.nEnd : b.nIndex;
      const x0 = caretX(m, l, from, text);
      // a selection going on past the line's end shows a little of its end
      const x1 = caretX(m, l, to, text) + (bToEnd && l.nEnd === text.length && b.nPara > l.nPara ? l.font.size / 3 : 0);
      if (x1 > x0) ctx.fillRect(left + x0, top + l.y - l.ascent, x1 - x0, l.ascent + l.descent);
    }
    ctx.restore();
  }
  if (e.bCaret) {
    const l = lineOf(lay, e.caret);
    if (l) {
      const x = caretX(m, l, e.caret.nIndex, e.paras[l.nPara]!.aText);
      ctx.save();
      ctx.fillStyle = '#000000';
      ctx.fillRect(left + x - px, top + l.y - l.ascent, Math.max(px * 2, 3), l.ascent + l.descent);
      ctx.restore();
    }
  }
}

/** A shape's or line's geometry, fill and line (SdrObjCustomShape's primitives, the line widths in twips). */
function paintShape(ctx: CanvasRenderingContext2D, pObj: SdrObject): void {
  const r = pObj.GetLogicRect(), sh = pObj.mpShape!;
  // twips per 1/100 mm
  const f = 72 / 127;
  const w = Math.max(1, r.GetWidth() * f), h = Math.max(1, r.GetHeight() * f);
  ctx.save();
  ctx.translate(r.Left(), r.Top());
  ctx.scale(1 / f, 1 / f);
  PaintShape(ctx, sh, 0, 0, w, h);
  ctx.restore();
}

/** A graphic scaled to its rectangle; while it is not decoded (or cannot be), a grey placeholder. */
function paintGraphic(ctx: CanvasRenderingContext2D, pObj: SdrObject, o: PaintOptions): void {
  const r = pObj.GetLogicRect();
  const img = o.fnGraphic?.(pObj.mpGraphic!) ?? null;
  if (img && typeof ctx.drawImage === 'function') ctx.drawImage(img, r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
  else {
    ctx.save();
    ctx.fillStyle = '#e9ecef';
    ctx.fillRect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
    ctx.restore();
  }
}

/** The text of an object (or the text being edited), and in the edit view the edit's selection, caret and frame. */
function paintText(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, o: PaintOptions): void {
  const bEmpty = pObj.IsEmptyPresObj();
  // (the slide pane shows a master page's prompts, which show its styles)
  if (bEmpty && !o.bEditView && !rPage.IsMasterPage()) return;
  const r0 = pObj.GetLogicRect();
  if (bEmpty && o.bEditView) {
    // the placeholder's outline (Impress's dashed frame of an empty presentation object)
    ctx.save();
    ctx.strokeStyle = '#a0a0a0';
    ctx.lineWidth = 2 * (ctx.getTransform().a ? 1 / ctx.getTransform().a : 1);
    ctx.setLineDash([60, 60]);
    ctx.strokeRect(r0.Left(), r0.Top(), r0.GetWidth(), r0.GetHeight());
    ctx.restore();
  }
  const e = pObj === o.pEdited ? o.edit : null;
  if (pObj === o.pEdited && !e) return;
  if (!e && !pObj.HasText()) return;
  const lay = layoutText(m, rDoc, rPage, pObj, e?.paras, o.pVisualizedPage);
  const r = lay.frame;
  // a rotated shape's text turns with it (around the shape's centre)
  const nRotate = !e ? pObj.mpShape?.m_nRotate ?? cellRotation(pObj) : 0;
  ctx.save();
  if (nRotate) {
    const c = r0.Center();
    ctx.translate(c.X(), c.Y());
    ctx.rotate((nRotate * Math.PI) / 180);
    ctx.translate(-c.X(), -c.Y());
  }
  ctx.beginPath();
  ctx.textBaseline = 'alphabetic';
  for (const l of lay.lines) {
    const paintLine = (): void => {
      ctx.fillStyle = l.color;
      if (l.bullet) {
        ctx.font = cssFont(l.bullet.font);
        // the bullet is centred on the line's middle height (as editeng places a relative-size bullet)
        const bm = m.GetFontMetric(l.bullet.font);
        const lm = m.GetFontMetric(l.font);
        ctx.fillText(l.bullet.char, r.Left() + l.bullet.x, r.Top() + l.y - (lm.ascent - lm.descent) / 2 + (bm.ascent - bm.descent) / 2);
      }
      const text = (e?.paras ?? pObj.GetOutlinerParaObject()?.GetParagraphs() ?? [])[l.nPara]?.aText ?? '';
      for (const q of l.portions) {
        // the line's trailing spaces are not shown
        let nEnd = q.nEnd;
        if (q === l.portions.at(-1)) while (nEnd > q.nStart && text[nEnd - 1] === ' ') nEnd--;
        const s = q.sField ?? shownText(text.slice(q.nStart, nEnd));
        if (!s) continue;
        const x = r.Left() + l.x + q.x, y = r.Top() + l.y;
        ctx.font = cssFont(q.font);
        ctx.fillStyle = q.color;
        ctx.fillText(s, x, y);
        if (q.bUnderline || q.bStrikeout) {
          // the lines' places and thickness as a fraction of the font's size (vcl's ImplFontMetric defaults)
          const w = m.GetTextWidth(q.font, s);
          const th = Math.max(q.font.size / 18, 1);
          if (q.bUnderline) ctx.fillRect(x, y + q.font.size * 0.1, w, th);
          if (q.bStrikeout) ctx.fillRect(x, y - q.font.size * 0.26, w, th);
        }
      }
    };
    if (!e && o.fnParagraph) o.fnParagraph(pObj, l.nPara, ctx, paintLine);
    else paintLine();
  }
  ctx.restore();
  if (e) {
    paintEdit(ctx, m, lay, e, r.Left(), r.Top());
    // the edited object's frame (the text edit's dashed outline)
    const f = pObj.mpShape ? r0 : r.GetHeight() > r0.GetHeight() ? r : r0;
    ctx.save();
    const px = 1 / (ctx.getTransform().a || 1);
    ctx.strokeStyle = '#555555';
    ctx.lineWidth = px;
    ctx.setLineDash([4 * px, 3 * px]);
    ctx.strokeRect(f.Left(), f.Top(), f.GetWidth(), f.GetHeight());
    ctx.restore();
  }
}

/** An empty placeholder of an image, a chart, a table …: its outline and its prompt in the middle. */
function paintEmptyObject(ctx: CanvasRenderingContext2D, rPage: SdPage, pObj: SdrObject): void {
  const r = pObj.GetLogicRect();
  ctx.save();
  ctx.strokeStyle = '#a0a0a0';
  ctx.lineWidth = 2 * (ctx.getTransform().a ? 1 / ctx.getTransform().a : 1);
  ctx.setLineDash([60, 60]);
  ctx.strokeRect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
  ctx.fillStyle = '#808080';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700px "Liberation Sans", sans-serif';
  const s = rPage.GetPresObjText(rPage.GetPresObjKind(pObj));
  if (s) ctx.fillText(s, r.Left() + r.GetWidth() / 2, r.Top() + r.GetHeight() / 2, r.GetWidth() * 0.9);
  ctx.restore();
}

/** Paints an object paler when it is outside the entered group (ViewObjectContact's ghosted objects). */
function ghosted(ctx: CanvasRenderingContext2D, pObj: SdrObject, o: PaintOptions, fnPaint: () => void): void {
  if (!o.fnGhosted?.(pObj)) { fnPaint(); return; }
  ctx.save();
  ctx.globalAlpha *= 0.5;
  fnPaint();
  ctx.restore();
}

/** A chart (SdrOle2Obj::IsChart), laid out for the object's size, its numbers in the document's language. */
function paintChart(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, rDoc: SdDrawDocument, pObj: SdrObject): void {
  const r = pObj.GetLogicRect(), aSize = { Width: r.GetWidth(), Height: r.GetHeight() };
  PaintChart(ctx as unknown as ChartRenderContext, pObj.mpChart!, r.Left(), r.Top(), aSize.Width, aSize.Height, aSize, {
    pMeasurer: m, fnFormat: (v, sFormat) => GetOutputString(v, sFormat === 'percent' ? '0%' : sFormat || 'General', rDoc.maFieldInfo.eLanguage).text,
  });
}

/** One object of a slide. */
export function paintObject(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, o: PaintOptions): void {
  // a group: its objects
  const pSub = pObj.GetSubList();
  if (pSub) { for (const p of pSub) if (p.IsVisible()) ghosted(ctx, p, o, () => paintObject(ctx, m, rDoc, rPage, p, o)); return; }
  if (pObj instanceof SdrTableObj) { paintTable(ctx, pObj, (pCell) => paintText(ctx, m, rDoc, rPage, pCell, o)); return; }
  if (pObj.mpChart) { paintChart(ctx, m, rDoc, pObj); return; }
  if (pObj.IsEmptyPresObj() && !pObj.IsTextObj() && !pObj.mpGraphic) { if (o.bEditView) paintEmptyObject(ctx, rPage, pObj); return; }
  if (pObj.mpGraphic) paintGraphic(ctx, pObj, o);
  else if (pObj.mpShape) paintShape(ctx, pObj);
  if (pObj.IsTextObj()) paintText(ctx, m, rDoc, rPage, pObj, o);
}

/**
 * A page's background (its own fill, or its master page's): a colour, a gradient's steps, or a
 * bitmap stretched over the page or tiled at its size (96 pixels an inch), over white.
 */
export function paintBackground(ctx: CanvasRenderingContext2D, rPage: SdPage, o: Pick<PaintOptions, 'fnGraphic'>): void {
  const w = rPage.GetWidth(), h = rPage.GetHeight();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  const f = rPage.GetBackgroundFill();
  if (!f) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  if (f.XATTR_FILLSTYLE === FillStyle.SOLID && f.XATTR_FILLCOLOR) {
    ctx.fillStyle = f.XATTR_FILLCOLOR;
    ctx.fillRect(0, 0, w, h);
  } else if (f.XATTR_FILLSTYLE === FillStyle.GRADIENT && f.XATTR_FILLGRADIENT) {
    for (const step of createGradientSteps(f.XATTR_FILLGRADIENT, w, h)) {
      const pts = step.poly.pts;
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let k = 1; k <= pts.length; k++) {
        const a = pts[k - 1]!, b = pts[k % pts.length]!;
        if (a.next || b.prev) ctx.bezierCurveTo(...(a.next ?? [a.x, a.y]), ...(b.prev ?? [b.x, b.y]), b.x, b.y);
        else ctx.lineTo(b.x, b.y);
      }
      ctx.closePath();
      ctx.fillStyle = step.color;
      ctx.fill();
    }
  } else if (f.XATTR_FILLSTYLE === FillStyle.BITMAP && f.XATTR_FILLBITMAP) {
    const img = o.fnGraphic?.(f.XATTR_FILLBITMAP) ?? null;
    if (img && typeof ctx.drawImage === 'function') {
      if (f.XATTR_FILLBMP_TILE && !f.XATTR_FILLBMP_STRETCH) {
        const iw = ((img as HTMLImageElement).naturalWidth || (img as { width: number }).width) * 2540 / 96;
        const ih = ((img as HTMLImageElement).naturalHeight || (img as { height: number }).height) * 2540 / 96;
        if (iw > 0 && ih > 0) for (let y = 0; y < h; y += ih) for (let x = 0; x < w; x += iw) ctx.drawImage(img, x, y, iw, ih);
      } else ctx.drawImage(img, 0, 0, w, h);
    }
  }
  ctx.restore();
}

/** Paints a slide into a canvas context whose transform maps the slide's 1/100 mm. */
export function paintSlide(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, o: PaintOptions): void {
  paintBackground(ctx, rPage, o);
  // the master page's objects behind the slide's own (ViewObjectContactOfMasterPage)
  const aMasterObjects = rPage.GetVisibleMasterObjects();
  if (aMasterObjects.length) {
    const pMaster = rPage.TRG_GetMasterPage();
    for (const pObj of aMasterObjects) paintObject(ctx, m, rDoc, pMaster, pObj, { bEditView: false, fnGraphic: o.fnGraphic, pVisualizedPage: rPage });
  }
  for (const pObj of rPage) {
    if (!pObj.IsVisible() || (o.fnVisible && !o.fnVisible(pObj))) continue;
    const paint = () => ghosted(ctx, pObj, o, () => paintObject(ctx, m, rDoc, rPage, pObj, o));
    if (!o.fnAnimate?.(pObj, ctx, paint)) paint();
  }
}

/** Whether an object's text is edited by a click into it (a presentation object or a text frame; a shape's text by a double click). */
export const editsOnClick = (rPage: SdPage, pObj: SdrObject): boolean => pObj.IsTextObj() && !pObj.mpShape && (rPage.GetPresObjKind(pObj) !== PresObjKind.NONE || pObj.GetObjIdentifier() === SdrObjKind.Text || pObj.GetObjIdentifier() === SdrObjKind.TitleText || pObj.GetObjIdentifier() === SdrObjKind.OutlineText);
