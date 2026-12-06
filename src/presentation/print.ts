// File > Print: the slides shown in the slide show (hidden slides are left out, as Impress's print
// dialog does by default), each painted as the slide show paints it onto an SVG page of the
// slide's size, which the shell's print container shows to the browser's print dialog.
import { SVGContext } from '@lo/filter/source/svg/svgwriter.ts';
import { PrintSVGPages, SVGPrintEnvironment, type PrintPage } from '@shell/print.ts';
import { PageKind } from '@lo/sd/inc/pres.ts';
import { t } from '@shell/i18n.ts';
import type { Controller } from './controller.ts';
import { paintSlide } from './render.ts';

/** 1/100 mm in twips (the print pages' unit) and in CSS pixels. */
const twips = (n: number) => Math.round((n * 1440) / 2540);
const px = (n: number) => `${(n * 96) / 2540}px`;

/** The slides as SVG pages. */
export function RenderSlidePages(c: Controller): PrintPage[] {
  const env = SVGPrintEnvironment();
  const pages: PrintPage[] = [];
  const rDoc = c.doc;
  for (let i = 0; i < rDoc.GetSdPageCount(PageKind.Standard); i++) {
    const p = rDoc.GetSdPage(i, PageKind.Standard)!;
    if (p.IsExcluded()) continue;
    const ctx = new SVGContext(env, `s${i}`);
    paintSlide(ctx as unknown as CanvasRenderingContext2D, c.measurer, rDoc, p, { bEditView: false });
    pages.push({ width: twips(p.GetWidth()), height: twips(p.GetHeight()), svg: ctx.Emit([0, 0, p.GetWidth(), p.GetHeight()], px(p.GetWidth()), px(p.GetHeight())) });
  }
  return pages;
}

export async function printSlides(c: Controller): Promise<void> {
  c.endTextEdit();
  await document.fonts.ready;
  const pages = RenderSlidePages(c);
  if (!pages.length) { c.setMessage(t('presentation.noSlidesToShow')); return; }
  await PrintSVGPages(pages);
}
