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
import { PageKind, PresObjKind } from '@lo/sd/inc/pres.ts';
import { SD_STANDARD_STYLESHEET_NAME, SdStyleSheetPool, SfxStyleFamily, type SdStyleItems } from '@lo/sd/source/core/stlpool.ts';
import { FillStyle, SDR_TEXT_DIST_ITEMS, SdrObjKind, SdrTextVertAdjust, SvxAdjust, type SdrGraphic, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { createGradientSteps } from '@lo/basegfx/source/tools/gradienttools.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import { PaintShape, PaintWithShadow, ShapeBounds } from '@lo/svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.ts';
import { GraphicLogicSize } from '@lo/drawinglayer/source/attribute/sdrfillgraphicattribute.ts';
import type { SdrShape } from '@lo/sw/inc/frmfmt.ts';
import { EnhancedCustomShape2d } from '@lo/svx/source/customshapes/EnhancedCustomShape2d.ts';
import { GetCustomShapeContent } from '@lo/svx/source/customshapes/EnhancedCustomShapeGeometry.ts';
import { EDIT_PARA_ITEMS, type EditParaItems, type OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import { GetField } from '@lo/editeng/source/editeng/ContentNode.ts';
import { GetNumberFormat, ImplCalcBulletText } from '@lo/editeng/source/outliner/outliner.ts';
import { CH_LINEBR, FormatDoc, GetPortionWidth, type LayoutParagraph, type TextLayout, type TextLine } from '@lo/editeng/source/editeng/impedit3.ts';
import type { SvxNumRule } from '@lo/editeng/source/items/numitem.ts';
import { CalcFieldValue } from '@lo/sd/source/ui/app/sdmod2.ts';
import { paintPortion } from './textpaint.ts';
import * as S from '@lo/sd/inc/strings.ts';
import type { TextPos } from './textedit.ts';
import { Cell } from '@lo/svx/source/table/cell.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import { paintTable } from './tablepaint.ts';
import { PaintChart, type ChartRenderContext } from '@lo/chart2/source/view/main/ChartView.ts';
import { GetOutputString } from '@lo/svl/source/numbers/zforlist.ts';

/** SdrTextObj's text distances (SDRATTR_TEXT_LEFTDIST and so on), 1/100 mm. */
export interface TextDistances { left: number; upper: number; right: number; lower: number }

/**
 * The space around an object's text in its text area: its own items, else its style's (only the
 * default drawing style has any), else none; distances wider than the area are reduced by half
 * the excess each (getTextAnchorRange of sdrdecompositiontools.cxx).
 */
export function textDistances(rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, nWidth: number, nHeight: number): TextDistances {
  const own = pObj.GetMergedItemSet(), st = paragraphStyle(rDoc, rPage, rPage.GetPresObjKind(pObj), 0);
  // (a table's cell has the distances of its cell style)
  const [left, upper, right, lower] = (pObj instanceof Cell ? [pObj.GetTextLeftDistance(), pObj.GetTextUpperDistance(), pObj.GetTextRightDistance(), pObj.GetTextLowerDistance()] : SDR_TEXT_DIST_ITEMS.map((k) => own[k] ?? st[k] ?? 0)) as [number, number, number, number];
  const fit = (a: number, b: number, n: number): [number, number] => {
    if (n <= 0 || a + b < n) return [a, b];
    const f = (a + b - n) / 2;
    return [Math.max(a - f, 0), Math.max(b - f, 0)];
  };
  const [l, r] = fit(left, right, nWidth), [u, d] = fit(upper, lower, nHeight);
  return { left: l, right: r, upper: u, lower: d };
}

export type { TextLayout, TextLine, TextPortion } from '@lo/editeng/source/editeng/impedit3.ts';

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

/** The turn of a cell's text (SvxTextRotateItem), clockwise degrees. */
export const cellRotation = (pObj: SdrObject): number => (pObj instanceof Cell ? (360 - (pObj.GetItemSet().SDRATTR_TABLE_TEXT_ROTATION ?? 0)) % 360 : 0);

/** The rule of a paragraph without its own: its style's, else the default drawing style's bullets. */
export function styleNumRule(rDoc: SdDrawDocument, rPage: SdPage, eKind: PresObjKind, own?: EditParaItems): (p: OutlinerParagraph) => SvxNumRule {
  const rule = own?.EE_PARA_NUMBULLET ?? paragraphStyle(rDoc, rPage, eKind, 0).EE_PARA_NUMBULLET ?? SdStyleSheetPool.GetStandardNumRule();
  return () => rule;
}

/** The paragraph items as they apply: the paragraph's own, else the object's, else its style's. */
export function resolvedParaItems(st: SdStyleItems, own: EditParaItems, p: OutlinerParagraph | undefined): EditParaItems {
  const out: Record<string, unknown> = {};
  for (const k of EDIT_PARA_ITEMS) out[k] = p?.maParaAttribs?.[k] ?? own[k] ?? st[k];
  return out as EditParaItems;
}

/** Lays out paragraphs in an object's text area, the fonts scaled by fScale (autofit). */
function layoutParagraphs(m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, nWidth: number, paras: readonly OutlinerParagraph[], eKind: PresObjKind, fScale: number, pVisualized: SdPage): TextLayout {
  const own = pObj.GetMergedItemSet();
  const fnRule = styleNumRule(rDoc, rPage, eKind, own);
  return FormatDoc(m, paras.map((p, i): LayoutParagraph => {
    const st = paragraphStyle(rDoc, rPage, eKind, p.nDepth, pObj);
    // a paragraph of an outline without a level or its bullet has no indent
    const pFmt = p.bBulletState === false && p.nDepth <= 0 ? null : GetNumberFormat(p, fnRule);
    return {
      aText: p.aText, ...(p.maCharAttribs ? { maCharAttribs: p.maCharAttribs } : {}),
      fnField: (n) => { const f = GetField(p.maCharAttribs, p.aText, n); return f && CalcFieldValue(rDoc, f, pVisualized); },
      aStyle: own.EE_CHAR_FONTHEIGHT !== undefined ? { ...st, EE_CHAR_FONTHEIGHT: own.EE_CHAR_FONTHEIGHT } : st,
      aItems: resolvedParaItems(st, own, p), pFmt, aBulletText: pFmt && p.bBulletState !== false ? ImplCalcBulletText(paras, i, pFmt, fnRule) : '',
    };
  }), { nWidth, fScale, bULSpaceSummation: rDoc.IsSummationOfParagraphs(), nDefTab: rDoc.GetDefaultTabulator(), bFixedCellHeight: !!pObj.GetMergedItemSet().SDRATTR_TEXT_USEFIXEDCELLHEIGHT });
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
  const st = paragraphStyle(rDoc, rPage, eKind, 0, pObj);
  // (the height of a frame growing with its text does not reduce the distances)
  const aDist = textDistances(rDoc, rPage, pObj, r.GetWidth(), autoGrows(pObj) ? 0 : r.GetHeight());
  const own = pObj.GetMergedItemSet();
  let nWidth = r.GetWidth() - aDist.left - aDist.right;
  let nMoveX = 0;
  if (own.SDRATTR_TEXT_WORDWRAP === false && list.length) {
    // SdrTextWordWrapItem off: the text as wide as its longest line, at its horizontal place (the object's width by default)
    const nText = Math.ceil(Math.max(1, ...layoutParagraphs(m, rDoc, rPage, pObj, 1e6, list.map((q) => ({ ...q, maParaAttribs: { ...q.maParaAttribs, EE_PARA_JUST: SvxAdjust.Left } })), eKind, 1, pVisualized).lines.map((l) => l.x + (l.portions.at(-1) ? l.portions.at(-1)!.x + l.portions.at(-1)!.width : 0)))) + 1;
    const eH = own.SDRATTR_TEXT_HORZADJUST ?? 'block';
    if (eH !== 'block' || nText > nWidth) {
      nMoveX = eH === 'left' ? 0 : eH === 'right' ? nWidth - nText : (nWidth - nText) / 2;
      nWidth = nText;
    }
  }
  let lay = layoutParagraphs(m, rDoc, rPage, pObj, nWidth, list, eKind, 1, pVisualized);
  if (autoGrows(pObj)) {
    const nMin = pObj.GetMergedItemSet().SDRATTR_TEXT_MINFRAMEHEIGHT ?? 0;
    const lh = list.length ? lay.height : layoutParagraphs(m, rDoc, rPage, pObj, nWidth, [{ aText: '', nDepth: eKind === PresObjKind.Outline ? 0 : -1 }], eKind, 1, pVisualized).height;
    const h = Math.max(nMin, Math.round(lh) + aDist.upper + aDist.lower);
    r = new Rectangle(r.Left(), r.Top(), r.Right(), r.Top() + h - 1);
  }
  const nHeight = r.GetHeight() - aDist.upper - aDist.lower;
  if ((own.SDRATTR_TEXT_FITTOSIZE_AUTOFIT ?? st.SDRATTR_TEXT_FITTOSIZE_AUTOFIT) && lay.height > nHeight) {
    // the largest scale (in steps) at which the text fits
    let lo = 0.25, hi = 1;
    for (let k = 0; k < 8; k++) {
      const mid = (lo + hi) / 2;
      if (layoutParagraphs(m, rDoc, rPage, pObj, nWidth, list, eKind, mid, pVisualized).height > nHeight) hi = mid; else lo = mid;
    }
    lay = layoutParagraphs(m, rDoc, rPage, pObj, nWidth, list, eKind, lo, pVisualized);
  }
  const sv = pObj.mpShape?.m_eTextVertAdjust;
  const eShapeV = sv === 'top' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP : sv === 'bottom' ? SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM : pObj.mpShape ? SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER : undefined;
  const eV = pObj.GetMergedItemSet().SDRATTR_TEXT_VERTADJUST ?? eShapeV ?? st.SDRATTR_TEXT_VERTADJUST ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
  const free = nHeight - lay.height;
  const dy = aDist.upper + (eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? free / 2 : eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? free : 0);
  return { frame: r, lines: lay.lines.map((l) => ({ ...l, x: l.x + aDist.left + nMoveX, y: l.y + dy, ...(l.bullet ? { bullet: { ...l.bullet, x: l.bullet.x + aDist.left + nMoveX } } : {}) })), height: lay.height };
}

/** The height of a cell's text (or of paras, being edited) in a width, and its width without wrapping (the table layout's outliner). */
export function cellTextSize(m: CanvasTextMeasurer, rDoc: SdDrawDocument, pCell: Cell, paras: readonly OutlinerParagraph[] | null, nWidth: number, bWidth = false): { width: number; height: number } {
  const rPage = rDoc.GetPage(0);
  if (!rPage) return { width: 0, height: 0 };
  const list = paras ?? pCell.GetOutlinerParaObject()?.GetParagraphs() ?? [];
  const aParas = (list.length ? list : [{ aText: '', nDepth: -1 }]).map((p) => (bWidth ? { ...p, maParaAttribs: { ...p.maParaAttribs, EE_PARA_JUST: SvxAdjust.Left } } : p));
  const lay = layoutParagraphs(m, rDoc, rPage, pCell, nWidth, aParas, PresObjKind.NONE, 1, rPage);
  return { width: Math.ceil(Math.max(0, ...lay.lines.map((l) => l.x + (l.portions.at(-1)?.x ?? 0) + (l.portions.at(-1)?.width ?? 0)))), height: lay.height };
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
    x = l.x + q.x + (nIndex >= q.nEnd ? q.width : GetPortionWidth(m, paraText, q, q.nStart, nIndex));
  }
  return x;
}

/** The position nearest to a point of a line (x relative to the frame). */
export function indexAtX(m: CanvasTextMeasurer, l: TextLine, x: number, paraText: string): number {
  // the end of a wrapped line is the start of the next: its last position is before its last character
  const bWrapped = l.nEnd < paraText.length || paraText[l.nEnd - 1] === CH_LINEBR;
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
export function paintEdit(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, lay: TextLayout, e: NonNullable<PaintOptions['edit']>, left: number, top: number): void {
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
function paintShape(ctx: CanvasRenderingContext2D, pObj: SdrObject, sh: SdrShape, o: PaintOptions): void {
  const r = pObj.GetLogicRect();
  // twips per 1/100 mm
  const f = 72 / 127;
  const w = Math.max(1, r.GetWidth() * f), h = Math.max(1, r.GetHeight() * f);
  ctx.save();
  ctx.translate(r.Left(), r.Top());
  ctx.scale(1 / f, 1 / f);
  PaintShape(ctx, sh, 0, 0, w, h, { fnGraphic: o.fnGraphic, eDefaultJoint: 'round', bNoShadow: true, bUprightFill: true });
  ctx.restore();
}

/** A graphic scaled to its rectangle; while it is not decoded (or cannot be), a grey placeholder. */
function paintGraphic(ctx: CanvasRenderingContext2D, pObj: SdrObject, o: PaintOptions): void {
  const r = pObj.GetLogicRect();
  const img = o.fnGraphic?.(pObj.mpGraphic!) ?? null;
  const own = pObj.GetMergedItemSet();
  if (img && typeof ctx.drawImage === 'function') {
    const crop = own.SDRATTR_GRAFCROP, mir = own.SDRATTR_GRAFMIRROR, nTrans = own.SDRATTR_GRAFTRANSPARENCE ?? 0;
    const nPixW = (img as HTMLImageElement).naturalWidth || (img as { width: number }).width, nPixH = (img as HTMLImageElement).naturalHeight || (img as { height: number }).height;
    const size = GraphicLogicSize(pObj.mpGraphic!) ?? { width: (nPixW * 2540) / 96, height: (nPixH * 2540) / 96 };
    ctx.save();
    if (nTrans) ctx.globalAlpha *= Math.max(0, 1 - nTrans / 100);
    if (mir) {
      const c = r.Center();
      ctx.translate(c.X(), c.Y());
      ctx.scale(mir.bHori ? -1 : 1, mir.bVert ? -1 : 1);
      ctx.translate(-c.X(), -c.Y());
    }
    const l = crop ? crop.nLeft / size.width : 0, t = crop ? crop.nTop / size.height : 0, w = crop ? 1 - l - crop.nRight / size.width : 1, h = crop ? 1 - t - crop.nBottom / size.height : 1;
    if (crop && w > 0 && h > 0 && nPixW && nPixH) {
      // GraphicCropPrimitive2D: the part of the image left; a negative crop leaves room around it
      const x0 = Math.max(0, l), y0 = Math.max(0, t), x1 = Math.min(1, l + w), y1 = Math.min(1, t + h);
      if (x1 > x0 && y1 > y0) ctx.drawImage(img, x0 * nPixW, y0 * nPixH, (x1 - x0) * nPixW, (y1 - y0) * nPixH, r.Left() + ((x0 - l) / w) * r.GetWidth(), r.Top() + ((y0 - t) / h) * r.GetHeight(), ((x1 - x0) / w) * r.GetWidth(), ((y1 - y0) / h) * r.GetHeight());
    } else ctx.drawImage(img, r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
    ctx.restore();
  } else {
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
  // a rotated object's text (and a cell's turned one) turns with it (around its centre), except while it is edited
  const nRotate = !e ? pObj.GetRotateAngle() || cellRotation(pObj) : 0;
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
      if (l.bullet) {
        ctx.fillStyle = l.bullet.color;
        ctx.font = cssFont(l.bullet.font);
        ctx.fillText(l.bullet.char, r.Left() + l.bullet.x, r.Top() + l.y + l.bullet.dy);
      }
      const text = (e?.paras ?? pObj.GetOutlinerParaObject()?.GetParagraphs() ?? [])[l.nPara]?.aText ?? '';
      for (const q of l.portions) {
        // the line's trailing spaces are not shown
        let nEnd = q.nEnd;
        if (q === l.portions.at(-1)) while (nEnd > q.nStart && text[nEnd - 1] === ' ') nEnd--;
        paintPortion(ctx, m, l, q, text, nEnd, r.Left() + l.x + q.x, r.Top() + l.y);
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

/** The slide a page object (SdrPageObj) shows: the slide of a notes page, or the slide master of a notes master. */
function shownPage(rDoc: SdDrawDocument, rPage: SdPage): SdPage | null {
  if (rPage.GetPageKind() !== PageKind.Notes) return null;
  if (!rPage.IsMasterPage()) return rDoc.GetPage(rPage.GetPageNum() - 1);
  for (let i = 0; i < rDoc.GetMasterSdPageCount(PageKind.Standard); i++) {
    const p = rDoc.GetMasterSdPage(i, PageKind.Standard)!;
    if (p.GetLayoutName() === rPage.GetLayoutName()) return p;
  }
  return null;
}

/** The slide on a notes page (ViewContactOfPageObj): the slide fitted into the object, with a frame. */
function paintPageObject(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, o: PaintOptions): void {
  const p = shownPage(rDoc, rPage), r = pObj.GetLogicRect();
  if (!p) return;
  const s = Math.min(r.GetWidth() / p.GetWidth(), r.GetHeight() / p.GetHeight());
  const w = p.GetWidth() * s, h = p.GetHeight() * s;
  ctx.save();
  ctx.translate(r.Left() + (r.GetWidth() - w) / 2, r.Top() + (r.GetHeight() - h) / 2);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.rect(0, 0, p.GetWidth(), p.GetHeight());
  ctx.clip();
  paintSlide(ctx, m, rDoc, p, { bEditView: false, fnGraphic: o.fnGraphic });
  ctx.strokeStyle = '#808080';
  ctx.lineWidth = 60;
  ctx.setLineDash([]);
  ctx.strokeRect(0, 0, p.GetWidth(), p.GetHeight());
  ctx.restore();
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
  if (pObj.GetObjIdentifier() === SdrObjKind.Page) { paintPageObject(ctx, m, rDoc, rPage, pObj, o); return; }
  // a group: its objects
  const pSub = pObj.GetSubList();
  if (pSub) { for (const p of pSub) if (p.IsVisible()) ghosted(ctx, p, o, () => paintObject(ctx, m, rDoc, rPage, p, o)); return; }
  if (pObj instanceof SdrTableObj) { paintTable(ctx, pObj, (pCell) => paintText(ctx, m, rDoc, rPage, pCell, o)); return; }
  if (pObj.mpChart) { paintChart(ctx, m, rDoc, pObj); return; }
  if (pObj.IsEmptyPresObj() && !pObj.IsTextObj() && !pObj.mpGraphic) { if (o.bEditView) paintEmptyObject(ctx, rPage, pObj); return; }
  const sh = pObj.mpShape ?? rectAttr(rDoc, rPage, pObj);
  // (an empty placeholder shows in the edit view only)
  const bShown = !!pObj.mpShape || !pObj.IsEmptyPresObj() || o.bEditView || rPage.IsMasterPage();
  const paintBody = (c: CanvasRenderingContext2D): void => turned(c, pObj, () => {
    if (sh && bShown && !pObj.mpShape) paintShape(c, pObj, sh, o);
    if (pObj.mpGraphic) paintGraphic(c, pObj, o);
  });
  const paint = (c: CanvasRenderingContext2D): void => { if (pObj.mpShape) paintShape(c, pObj, pObj.mpShape, o); else paintBody(c); };
  const bText = pObj.IsTextObj();
  const pShadow = bShown ? sh?.m_aShadow : undefined;
  if (pShadow) {
    // the shadow of the object with its text, which shows where the object has no fill
    const r = pObj.GetLogicRect(), f = 72 / 127, b = ShapeBounds({ ...sh!, ...(pObj.mpShape ? {} : { m_nRotate: pObj.GetRotateAngle() }) }, r.Left() * f, r.Top() * f, r.GetWidth() * f, r.GetHeight() * f);
    const bWithText = bText && !sh!.m_aFill && pObj !== o.pEdited && !pObj.IsEmptyPresObj();
    PaintWithShadow(ctx, pShadow, sh!.m_nFillTransparence ?? 0, [b[0] / f, b[1] / f, b[2] / f, b[3] / f], r.Left(), r.Top(), 1, (c, bShadow) => {
      paint(c);
      if (bWithText && bShadow) paintText(c, m, rDoc, rPage, pObj, { ...o, bEditView: false, fnParagraph: undefined });
    });
  } else paint(ctx);
  if (bText) paintText(ctx, m, rDoc, rPage, pObj, o);
}

/** The line, fill and shadow of an object without a shape: its own, else its presentation style's. */
export function rectAttr(rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject): SdrShape | undefined {
  const own = pObj.GetMergedItemSet().XATTR_RECT;
  if (own || pObj.mpShape) return own;
  const eKind = rPage.GetPresObjKind(pObj);
  return eKind === PresObjKind.NONE ? undefined : paragraphStyle(rDoc, rPage, eKind, 0).XATTR_RECT;
}

/** Paints turned about the centre of an object without a shape (a shape turns its own points). */
function turned(ctx: CanvasRenderingContext2D, pObj: SdrObject, fnPaint: () => void): void {
  const n = pObj.GetRotateAngle();
  if (!n) { fnPaint(); return; }
  const c = pObj.GetLogicRect().Center();
  ctx.save();
  ctx.translate(c.X(), c.Y());
  ctx.rotate((n * Math.PI) / 180);
  ctx.translate(-c.X(), -c.Y());
  fnPaint();
  ctx.restore();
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
