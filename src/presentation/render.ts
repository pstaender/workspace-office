// Paints a slide on a canvas: the slide's presentation objects with their text laid out from the
// presentation styles (the outline's levels with their bullets, the title and subtitle centred),
// as Impress's edit view, slide sorter and slide show show them. Lengths are the model's 1/100 mm
// throughout: text is measured with the font size in 1/100 mm, so lines break the same at every
// zoom, and the canvas is scaled once.
import type { CanvasTextMeasurer, FontDesc } from '@lo/vcl/source/outdev/text.ts';
import { cssFont } from '@lo/vcl/source/outdev/text.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import type { SdDrawDocument } from '@lo/sd/source/core/drawdoc.ts';
import { PresObjKind } from '@lo/sd/inc/pres.ts';
import { SfxStyleFamily, type SdStyleItems } from '@lo/sd/source/core/stlpool.ts';
import { SdrTextVertAdjust, SvxAdjust, type SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import type { OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import * as S from '@lo/sd/inc/strings.ts';

/** SdrTextObj's default text distances (SDRATTR_TEXT_LEFTDIST and so on), 1/100 mm. */
export const TEXT_LEFT_DIST = 250, TEXT_RIGHT_DIST = 250, TEXT_UPPER_DIST = 125, TEXT_LOWER_DIST = 125;

/** A laid out line: where it starts, its baseline, its text and font; the bullet on a paragraph's first line. */
export interface TextLine { x: number; y: number; text: string; font: FontDesc; color: string; bullet?: { x: number; char: string; font: FontDesc } }
export interface TextLayout { lines: TextLine[]; height: number }

/** The style of a presentation object's paragraph (SdPage::GetStyleSheetForPresObj, by outline level). */
export function paragraphStyle(rDoc: SdDrawDocument, rPage: SdPage, eKind: PresObjKind, nDepth: number): SdStyleItems {
  const pPool = rDoc.GetStyleSheetPool();
  const sLayout = rPage.GetLayoutName();
  const sPrefix = sLayout.slice(0, sLayout.indexOf(S.SD_LT_SEPARATOR) + S.SD_LT_SEPARATOR.length);
  let sName: string;
  switch (eKind) {
    case PresObjKind.Title: sName = sPrefix + S.STR_LAYOUT_TITLE; break;
    case PresObjKind.Text: sName = sPrefix + S.STR_LAYOUT_SUBTITLE; break;
    case PresObjKind.Outline: sName = `${sPrefix}${S.STR_LAYOUT_OUTLINE} ${Math.min(9, Math.max(1, nDepth + 1))}`; break;
    case PresObjKind.Notes: sName = sPrefix + S.STR_LAYOUT_NOTES; break;
    default: sName = sPrefix + S.STR_LAYOUT_BACKGROUNDOBJECTS;
  }
  return pPool.GetResolvedItems(pPool.Find(sName, SfxStyleFamily.Page) ?? pPool.Find('standard', SfxStyleFamily.Frame));
}

/** The outline's bullet of a level (the first outline style's SvxNumBulletItem). */
function bulletOf(rDoc: SdDrawDocument, rPage: SdPage, nDepth: number) {
  return paragraphStyle(rDoc, rPage, PresObjKind.Outline, 0).EE_PARA_NUMBULLET?.[Math.min(nDepth, 8)] ?? null;
}

/** Breaks a text into lines of a width (at spaces; a word longer than the width is broken where it must). */
function wrap(m: CanvasTextMeasurer, font: FontDesc, text: string, width: number): string[] {
  if (!text) return [''];
  const words = text.split(/(?<= )/);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    if (m.GetTextWidth(font, (line + w).trimEnd()) <= width || !line) {
      line += w;
      // a single word wider than the line is broken by characters
      while (m.GetTextWidth(font, line.trimEnd()) > width && line.length > 1) {
        let n = line.length - 1;
        while (n > 1 && m.GetTextWidth(font, line.slice(0, n)) > width) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    } else {
      out.push(line);
      line = w;
    }
  }
  out.push(line);
  return out;
}

/** Lays out paragraphs in an object's text area, the fonts scaled by fScale (autofit). */
function layoutParagraphs(m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, paras: readonly OutlinerParagraph[], eKind: PresObjKind, fScale: number): TextLayout {
  const r = pObj.GetLogicRect();
  const own = pObj.GetMergedItemSet();
  const nWidth = r.GetWidth() - TEXT_LEFT_DIST - TEXT_RIGHT_DIST;
  const lines: TextLine[] = [];
  let y = 0;
  paras.forEach((p, i) => {
    const st = paragraphStyle(rDoc, rPage, eKind, p.nDepth);
    const size = (own.EE_CHAR_FONTHEIGHT ?? st.EE_CHAR_FONTHEIGHT ?? 635) * fScale;
    const font: FontDesc = { family: st.EE_CHAR_FONTINFO ?? 'Liberation Sans', size, bold: !!st.EE_CHAR_WEIGHT, italic: !!st.EE_CHAR_ITALIC };
    const color = st.EE_CHAR_COLOR ?? '#000000';
    const adjust = own.EE_PARA_JUST ?? st.EE_PARA_JUST ?? SvxAdjust.Left;
    if (i > 0 || eKind === PresObjKind.Outline) y += (st.EE_PARA_ULSPACE_UPPER ?? 0) * fScale;
    // the outline's bullet and indent (SvxNumberFormat's absolute indent and first line offset)
    let indent = 0;
    let bullet: TextLine['bullet'];
    const fmt = eKind === PresObjKind.Outline ? bulletOf(rDoc, rPage, p.nDepth) : null;
    if (fmt && !(p.bBulletState === false && p.nDepth <= 0)) {
      indent = fmt.nAbsLSpace;
      if (p.bBulletState !== false) bullet = { x: fmt.nAbsLSpace + fmt.nFirstLineOffset, char: fmt.cBullet, font: { ...font, family: 'OpenSymbol', size: size * fmt.nBulletRelSize / 100 } };
    }
    const metric = m.GetFontMetric(font);
    const lineHeight = metric.ascent + metric.descent;
    const parts = p.aText.split('\t').join('    ');
    wrap(m, font, parts, Math.max(1, nWidth - indent)).forEach((text, j) => {
      const w = m.GetTextWidth(font, text.trimEnd());
      const free = nWidth - indent - w;
      const dx = adjust === SvxAdjust.Center ? free / 2 : adjust === SvxAdjust.Right ? free : 0;
      lines.push({ x: indent + dx, y: y + metric.ascent, text: text.trimEnd(), font, color, ...(j === 0 && bullet ? { bullet } : {}) });
      y += lineHeight;
    });
  });
  return { lines, height: y };
}

/**
 * The text of an object laid out in its frame: the lines' positions relative to the frame's top
 * left, after the vertical adjustment; the outline shrinks to fit (SdrTextFitToSizeTypeItem AUTOFIT).
 */
export function layoutText(m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, pObj: SdrObject, paras?: readonly OutlinerParagraph[]): TextLayout {
  const eKind = rPage.GetPresObjKind(pObj);
  const opo = pObj.GetOutlinerParaObject();
  const list = paras ?? opo?.GetParagraphs() ?? [];
  const r = pObj.GetLogicRect();
  const st = paragraphStyle(rDoc, rPage, eKind, 0);
  const nHeight = r.GetHeight() - TEXT_UPPER_DIST - TEXT_LOWER_DIST;
  let lay = layoutParagraphs(m, rDoc, rPage, pObj, list, eKind, 1);
  if (st.SDRATTR_TEXT_FITTOSIZE_AUTOFIT && lay.height > nHeight) {
    // the largest scale (in steps) at which the text fits
    let lo = 0.25, hi = 1;
    for (let k = 0; k < 8; k++) {
      const mid = (lo + hi) / 2;
      if (layoutParagraphs(m, rDoc, rPage, pObj, list, eKind, mid).height > nHeight) hi = mid; else lo = mid;
    }
    lay = layoutParagraphs(m, rDoc, rPage, pObj, list, eKind, lo);
  }
  const eV = pObj.GetMergedItemSet().SDRATTR_TEXT_VERTADJUST ?? st.SDRATTR_TEXT_VERTADJUST ?? SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP;
  const free = nHeight - lay.height;
  const dy = TEXT_UPPER_DIST + (eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER ? free / 2 : eV === SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM ? free : 0);
  return { lines: lay.lines.map((l) => ({ ...l, x: l.x + TEXT_LEFT_DIST, y: l.y + dy, ...(l.bullet ? { bullet: { ...l.bullet, x: l.bullet.x + TEXT_LEFT_DIST } } : {}) })), height: lay.height };
}

export interface PaintOptions {
  /** The edit view: empty placeholders show their prompt and outline. */
  bEditView: boolean;
  /** The object whose text is being edited (its text is the editor's). */
  pEdited?: SdrObject | null;
}

/** Paints a slide into a canvas context whose transform maps the slide's 1/100 mm. */
export function paintSlide(ctx: CanvasRenderingContext2D, m: CanvasTextMeasurer, rDoc: SdDrawDocument, rPage: SdPage, o: PaintOptions): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, rPage.GetWidth(), rPage.GetHeight());
  for (const pObj of rPage) {
    if (!pObj.IsTextObj()) continue;
    const r = pObj.GetLogicRect();
    const bEmpty = pObj.IsEmptyPresObj();
    if (bEmpty && !o.bEditView) continue;
    if (bEmpty) {
      // the placeholder's outline (Impress's dashed frame of an empty presentation object)
      ctx.save();
      ctx.strokeStyle = '#a0a0a0';
      ctx.lineWidth = 2 * (ctx.getTransform().a ? 1 / ctx.getTransform().a : 1);
      ctx.setLineDash([60, 60]);
      ctx.strokeRect(r.Left(), r.Top(), r.GetWidth(), r.GetHeight());
      ctx.restore();
    }
    if (pObj === o.pEdited) continue;
    const lay = layoutText(m, rDoc, rPage, pObj);
    ctx.save();
    ctx.beginPath();
    ctx.textBaseline = 'alphabetic';
    for (const l of lay.lines) {
      ctx.fillStyle = l.color;
      if (l.bullet) {
        ctx.font = cssFont(l.bullet.font);
        // the bullet is centred on the line's middle height (as editeng places a relative-size bullet)
        const bm = m.GetFontMetric(l.bullet.font);
        const lm = m.GetFontMetric(l.font);
        ctx.fillText(l.bullet.char, r.Left() + l.bullet.x, r.Top() + l.y - (lm.ascent - lm.descent) / 2 + (bm.ascent - bm.descent) / 2);
      }
      ctx.font = cssFont(l.font);
      ctx.fillText(l.text, r.Left() + l.x, r.Top() + l.y);
    }
    ctx.restore();
  }
}

/** The topmost text object at a point of the slide (1/100 mm). */
export function hitObject(rPage: SdPage, x: number, y: number): SdrObject | null {
  const objs = [...rPage];
  for (let i = objs.length - 1; i >= 0; i--) {
    const o = objs[i]!;
    const r = o.GetLogicRect();
    if (o.IsTextObj() && x >= r.Left() && x <= r.Left() + r.GetWidth() && y >= r.Top() && y <= r.Top() + r.GetHeight()) return o;
  }
  return null;
}
