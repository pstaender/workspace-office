// File > Print: the slides shown in the slide show (hidden slides are left out, as Impress's print
// dialog does by default), each painted as the slide show paints it onto an SVG page of the
// slide's size, which the shell's print container shows to the browser's print dialog; pictures are
// blob: URLs for the time of printing. From the Notes view the notes pages are printed
// (DocumentRenderer's document choice, which is the view's by default).
import { SVGContext } from '@lo/filter/source/svg/svgwriter.ts';
import { PrintSVGPages, SVGPrintEnvironment, type PrintPage } from '@shell/print.ts';
import { PageKind } from '@lo/sd/inc/pres.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import { t } from '@shell/i18n.ts';
import type { Controller } from './controller.ts';
import { IterTextObjects } from './objectpath.ts';
import { paintSlide, rectAttr } from './render.ts';
import { BrowserBlob } from '@lo/vcl/source/graphic/Manager.ts';
import type { SdrGraphic } from '@lo/svx/source/svdraw/svdobj.ts';

/** The pixel sizes of the images, which tiling and cropping need (an SVG image reference has none). */
const aSizes = new WeakMap<SdrGraphic, { width: number; height: number }>();

/** The size of an image in pixels (an SVG image's too, which createImageBitmap refuses). */
async function imageSize(url: string): Promise<{ width: number; height: number } | null> {
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch { return null; }
  return img.naturalWidth && img.naturalHeight ? { width: img.naturalWidth, height: img.naturalHeight } : null;
}

/** The presentation's graphics as blob: URLs for the SVG pages' images (revoke them after printing). */
async function GraphicURLs(c: Controller): Promise<Map<SdrGraphic, string>> {
  const urls = new Map<SdrGraphic, string>();
  const rDoc = c.doc;
  // the slides' pictures, their masters', and the background images
  const pages: SdPage[] = [];
  for (const eKind of new Set([PageKind.Standard, c.pageKind()])) for (let i = 0; i < rDoc.GetSdPageCount(eKind); i++) pages.push(rDoc.GetSdPage(i, eKind)!);
  for (const p of [...pages, ...new Set(pages.map((x) => x.TRG_GetMasterPage()))]) {
    for (const g of [p.getSdrPageProperties().GetItemSet().XATTR_FILLBITMAP, ...[...IterTextObjects(p)].flatMap((o) => [o.mpGraphic, o.mpShape?.m_aFillBitmap?.aGraphic, rectAttr(rDoc, p, o)?.m_aFillBitmap?.aGraphic])]) {
      if (!g || urls.has(g)) continue;
      try {
        const blob = await BrowserBlob(g.maData, g.maMimeType);
        urls.set(g, URL.createObjectURL(blob));
        const size = await imageSize(urls.get(g)!);
        if (size) aSizes.set(g, size);
      } catch { /* an image the browser cannot read is left out */ }
    }
  }
  return urls;
}

/** 1/100 mm in twips (the print pages' unit) and in CSS pixels. */
const twips = (n: number) => Math.round((n * 1440) / 2540);
const px = (n: number) => `${(n * 96) / 2540}px`;

/** The slides, or in the Notes view their notes pages, as SVG pages. */
export function RenderSlidePages(c: Controller, urls: Map<SdrGraphic, string> = new Map()): PrintPage[] {
  const fnGraphic = (g: SdrGraphic) => { const href = urls.get(g); return href ? ({ svgHref: href, ...aSizes.get(g) } as unknown as CanvasImageSource) : null; };
  const env = SVGPrintEnvironment();
  const pages: PrintPage[] = [];
  const rDoc = c.doc;
  for (let i = 0; i < rDoc.GetSdPageCount(PageKind.Standard); i++) {
    let p = rDoc.GetSdPage(i, PageKind.Standard)!;
    if (p.IsExcluded()) continue;
    p = rDoc.GetSdPage(i, c.pageKind())!;
    const ctx = new SVGContext(env, `s${i}`);
    paintSlide(ctx as unknown as CanvasRenderingContext2D, c.measurer, rDoc, p, { bEditView: false, fnGraphic });
    pages.push({ width: twips(p.GetWidth()), height: twips(p.GetHeight()), svg: ctx.Emit([0, 0, p.GetWidth(), p.GetHeight()], px(p.GetWidth()), px(p.GetHeight())) });
  }
  return pages;
}

export async function printSlides(c: Controller): Promise<void> {
  c.endTextEdit();
  await document.fonts.ready;
  const urls = await GraphicURLs(c);
  const pages = RenderSlidePages(c, urls);
  if (!pages.length) { urls.forEach((u) => URL.revokeObjectURL(u)); c.setMessage(t('presentation.noSlidesToShow')); return; }
  await PrintSVGPages(pages, () => urls.forEach((u) => URL.revokeObjectURL(u)));
}
