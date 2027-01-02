// Printing and PDF export of spreadsheets: ScModelObj's renderer (docuno) paints each page of
// the sheets being printed through ScPrintFunc onto an SVG page, which the shell's print container
// shows to the browser's print dialog, or onto a page of the PDF writer.
import { DateTimeNow } from '@lo/sfx2/source/doc/SfxDocumentMetaData.ts';
import { SVGContext } from '@lo/filter/source/svg/svgwriter.ts';
import { PDFWriterImpl } from '@lo/vcl/source/pdf/pdfwriter_impl.ts';
import { ScModelObj, type ScRenderOptions } from '@lo/sc/source/ui/unoobj/docuno.ts';
import type { ScRenderContext } from '@lo/sc/source/ui/view/output.ts';
import { ScMarkType } from '@lo/sc/source/ui/view/viewdata.ts';
import { PDFExportEnvironment, PrintSVGPages, SVGPrintEnvironment, type PrintPage } from '@shell/print.ts';
import type { Controller } from './controller.ts';
import { t } from '@shell/i18n.ts';
import { BrowserBlob, ImportBitmap } from '@lo/vcl/source/graphic/Manager.ts';
import type { PDFImage } from '@lo/vcl/source/pdf/pdfwriter_impl.ts';
import type { SdrGraphic } from '@lo/svx/source/svdraw/svdobj.ts';
import { iconSetPDFImages, iconSetSvgImage } from './iconsets.ts';
import { ScFormatEntryType } from '@lo/sc/source/core/data/conditio.ts';

/** The graphics of the drawing layers. */
function DocumentGraphics(c: Controller): SdrGraphic[] {
  const rDoc = c.sh.GetDocument();
  const pLayer = rDoc.GetDrawLayer();
  const out = new Set<SdrGraphic>();
  for (let nTab = 0; pLayer && nTab < rDoc.GetTableCount(); nTab++) for (const pObj of pLayer.GetPage(nTab) ?? []) for (const g of [pObj.mpGraphic, pObj.mpShape?.m_aFillBitmap?.aGraphic]) if (g) out.add(g);
  return [...out];
}

/** The graphics as blob: URLs for the SVG pages' images (revoke them after printing). */
async function GraphicURLs(c: Controller): Promise<Map<SdrGraphic, string>> {
  const urls = new Map<SdrGraphic, string>();
  for (const g of DocumentGraphics(c)) {
    try { urls.set(g, URL.createObjectURL(await BrowserBlob(g.maData, g.maMimeType))); } catch { /* an image the browser cannot read is left out */ }
  }
  return urls;
}

/** The graphics as the PDF writer's images (their pixels, with the alpha channel). */
async function GraphicPDFImages(c: Controller): Promise<Map<SdrGraphic, PDFImage>> {
  const out = new Map<SdrGraphic, PDFImage>();
  for (const g of DocumentGraphics(c)) {
    try {
      const b = await ImportBitmap(g.maData, g.maMimeType);
      const cv = new OffscreenCanvas(b.width, b.height);
      const cx = cv.getContext('2d')!;
      cx.drawImage(b, 0, 0);
      b.close();
      const data = cx.getImageData(0, 0, cv.width, cv.height).data;
      const n = cv.width * cv.height, rgb = new Uint8Array(n * 3), alpha = new Uint8Array(n);
      for (let i = 0; i < n; i++) { rgb[i * 3] = data[i * 4]!; rgb[i * 3 + 1] = data[i * 4 + 1]!; rgb[i * 3 + 2] = data[i * 4 + 2]!; alpha[i] = data[i * 4 + 3]!; }
      out.set(g, { width: cv.width, height: cv.height, rgb, alpha });
    } catch { /* left out */ }
  }
  return out;
}

/** Whether a sheet has a conditional format with an icon set. */
function HasIconSets(c: Controller): boolean {
  const rDoc = c.sh.GetDocument();
  for (let nTab = 0; nTab < rDoc.GetTableCount(); nTab++) {
    for (const f of rDoc.GetCondFormList(nTab) ?? []) {
      for (let i = 0; i < f.size(); i++) if (f.GetEntry(i)?.GetType() === ScFormatEntryType.Iconset) return true;
    }
  }
  return false;
}

/** What to print: Calc's print options of the print dialog (ScPrintUIOptions). */
export interface CalcPrintChoice {
  /** 0 all sheets, 1 selected sheets, 2 selected cells */
  content: 0 | 1 | 2;
  /** Suppress output of empty pages */
  suppressEmpty: boolean;
}

/** The render options for the view: its selected sheets and, for selected cells, its marked range. */
export function RenderOptions(c: Controller, choice: CalcPrintChoice): ScRenderOptions {
  const vd = c.view.GetViewData();
  const rMark = vd.GetMarkData();
  const aSelectedTabs = rMark.GetSelectCount() ? [...rMark.GetSelectedTabs()] : [vd.GetTabNo()];
  const { eMarkType, rRange } = vd.GetSimpleArea();
  const bMarked = eMarkType !== ScMarkType.SC_MARK_NONE;
  return { nPrintContent: choice.content, bSuppressEmptyPages: choice.suppressEmpty, aSelectedTabs, aSelection: bMarked ? rRange.clone() : null };
}

/** The page's file name fields show the document's file name; printing refreshes the document info. */
export function PreparePrint(c: Controller): void {
  c.sh.SetTitle(c.handle?.name ?? c.name);
  c.sh.GetDocument().SetRefDevice(c.measurer);
  // SfxPrinterController: refresh document info (PrintingModifiesDocument is off: not modified).
  c.sh.m_xDocProps.setPrintedBy(c.sh.m_bUseUserData ? c.userFullName : '');
  c.sh.m_xDocProps.setPrintDate(DateTimeNow());
}

/** The pages as SVG documents, each of its size in twips. */
export function RenderSVGPages(c: Controller, options: ScRenderOptions): PrintPage[] {
  const model = new ScModelObj(c.sh);
  const env = SVGPrintEnvironment();
  const n = model.getRendererCount(options);
  const pages: PrintPage[] = [];
  for (let k = 0; k < n; k++) {
    const { Width: w, Height: h } = model.getRenderer(k, options);
    const ctx = new SVGContext(env, `p${k}`);
    model.render(k, options, ctx as unknown as ScRenderContext);
    pages.push({ width: w, height: h, svg: ctx.Emit([0, 0, w, h], `${w / 15}px`, `${h / 15}px`) });
  }
  return pages;
}

/** File > Print: the pages in the browser's print dialog. */
export async function PrintDocument(c: Controller, choice: CalcPrintChoice): Promise<void> {
  if (c.edit) c.commitEdit('none');
  await document.fonts.ready;
  PreparePrint(c);
  const urls = await GraphicURLs(c);
  const options = { ...RenderOptions(c, choice), fnGraphic: (g: SdrGraphic) => { const href = urls.get(g); return href ? ({ svgHref: href } as unknown as CanvasImageSource) : null; }, fnIconSet: iconSetSvgImage };
  const pages = RenderSVGPages(c, options);
  if (!pages.length) { urls.forEach((u) => URL.revokeObjectURL(u)); c.setMessage(t('calc.print.nothing')); return; }
  await PrintSVGPages(pages, () => urls.forEach((u) => URL.revokeObjectURL(u)));
}

/** File > Export as PDF: the pages through the PDF writer. */
export async function ExportPDF(c: Controller, choice: CalcPrintChoice): Promise<Uint8Array> {
  if (c.edit) c.commitEdit('none');
  await document.fonts.ready;
  PreparePrint(c);
  const images = await GraphicPDFImages(c);
  const icons = HasIconSets(c) ? await iconSetPDFImages() : new Map<string, PDFImage>();
  const options = {
    ...RenderOptions(c, choice),
    fnGraphic: (g: SdrGraphic) => { const i = images.get(g); return i ? ({ pdfImage: i } as unknown as CanvasImageSource) : null; },
    fnIconSet: (sName: string) => { const i = icons.get(sName); return i ? ({ pdfImage: i } as unknown as CanvasImageSource) : null; },
  };
  const model = new ScModelObj(c.sh);
  const writer = new PDFWriterImpl(PDFExportEnvironment(), c.sh.m_xDocProps.getTitle() || c.name);
  const n = model.getRendererCount(options);
  for (let k = 0; k < n; k++) {
    const { Width: w, Height: h } = model.getRenderer(k, options);
    const ctx = writer.NewPage(w, h, 0, 0);
    model.render(k, options, ctx as unknown as ScRenderContext);
  }
  return writer.Emit();
}
