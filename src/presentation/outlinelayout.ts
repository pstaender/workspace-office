// The layout of View > Outline's text (the Outliner's of sd's OutlineView): the slides' titles and
// outlines one below the other, each paragraph in the style of its object on its slide, at the
// width of the window, with room on the left for the slides' numbers and icons
// (OutlineView::maLRSpaceItem). Each slide's bullets and numbers are counted on their own.
import type { Controller } from './controller.ts';
import { FormatDoc, type LayoutParagraph, type TextLayout } from '@lo/editeng/source/editeng/impedit3.ts';
import { GetNumberFormat, ImplCalcBulletText } from '@lo/editeng/source/outliner/outliner.ts';
import type { OutlinerParagraph } from '@lo/editeng/source/outliner/outlobj.ts';
import { GetField } from '@lo/editeng/source/editeng/ContentNode.ts';
import { CalcFieldValue } from '@lo/sd/source/ui/app/sdmod2.ts';
import { paragraphStyle, resolvedParaItems, styleNumRule } from './render.ts';

/** The indent of the text, for the slides' numbers and icons (1/100 mm). */
export const OUTLINE_LEFT = 2000;
/** The space above a slide's title. */
const TITLE_SPACE = 300;

/** Lays out the outline's paragraphs, nWidth wide (1/100 mm, with the left indent). */
export function layoutOutline(c: Controller, nWidth: number): TextLayout {
  const o = c.outline!, l = o.edit.paras, rDoc = c.doc;
  const out: TextLayout = { lines: [], height: 0 };
  const settings = { nWidth: Math.max(1000, nWidth - OUTLINE_LEFT), fScale: 1, bULSpaceSummation: rDoc.IsSummationOfParagraphs(), nDefTab: rDoc.GetDefaultTabulator() };
  const add = (nFirst: number, paras: readonly OutlinerParagraph[]): void => {
    if (!paras.length) return;
    const { pPage, eKind, pObj } = o.sourceOf(nFirst);
    const own = pObj?.GetMergedItemSet() ?? {};
    const fnRule = styleNumRule(rDoc, pPage, eKind, own);
    const lay = FormatDoc(c.measurer, paras.map((p, i): LayoutParagraph => {
      const st = paragraphStyle(rDoc, pPage, eKind, p.nDepth);
      const pFmt = p.bBulletState === false && p.nDepth <= 0 ? null : GetNumberFormat(p, fnRule);
      return {
        aText: p.aText, ...(p.maCharAttribs ? { maCharAttribs: p.maCharAttribs } : {}),
        fnField: (n) => { const f = GetField(p.maCharAttribs, p.aText, n); return f && CalcFieldValue(rDoc, f, pPage); },
        aStyle: own.EE_CHAR_FONTHEIGHT !== undefined ? { ...st, EE_CHAR_FONTHEIGHT: own.EE_CHAR_FONTHEIGHT } : st,
        aItems: resolvedParaItems(st, own, p), pFmt, aBulletText: pFmt && p.bBulletState !== false ? ImplCalcBulletText(paras, i, pFmt, fnRule) : '',
      };
    }), settings);
    for (const x of lay.lines) out.lines.push({ ...x, nPara: x.nPara + nFirst, x: x.x + OUTLINE_LEFT, y: x.y + out.height, ...(x.bullet ? { bullet: { ...x.bullet, x: x.bullet.x + OUTLINE_LEFT } } : {}) });
    out.height += lay.height;
  };
  for (let i = 0; i < l.length;) {
    let n = i + 1;
    while (n < l.length && l[n]!.nPage === undefined) n++;
    out.height += TITLE_SPACE;
    add(i, [l[i]!]);
    add(i + 1, l.slice(i + 1, n));
    i = n;
  }
  return out;
}
