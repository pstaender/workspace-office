// Slide > Insert Slide from File (FuInsertFile::InsSDDinDrMode): the slides of another presentation,
// which its dialog (SdInsertPagesObjsDlg) lists, inserted after the current one.
import { ImportODP } from '@lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ImportPPTX } from '@lo/oox/source/ppt/pptimport.ts';
import { PageKind } from '@lo/sd/inc/pres.ts';
import { RemoveUnnecessaryMasterPages } from '@lo/sd/source/core/drawdoc3.ts';
import type { SdDrawDocument } from '@lo/sd/source/core/drawdoc.ts';
import { CreateSlideTransferable } from '@lo/sd/source/ui/slidesorter/controller/SlsClipboard.ts';
import * as S from '@lo/sd/inc/strings.ts';
import { sdTranslate, type Controller } from './controller.ts';

/** A presentation read for its slides: their names, and what the import left out. */
export interface SlideSource { name: string; doc: SdDrawDocument; aNames: string[]; lost: string[] }

export const INSERT_SLIDES_ACCEPT = '.odp,.otp,.pptx,.pptm,.ppsx,.potx,.potm';

/** Reads a file's slides; throws for one that is no presentation (or is encrypted). */
export async function readSlideSource(name: string, bytes: Uint8Array): Promise<SlideSource> {
  const r = /\.p(pt|ot)[xm]$|\.ppsx$/i.test(name) ? await ImportPPTX(bytes) : await ImportODP(bytes);
  const doc = r.doc.GetDoc();
  return { name, doc, aNames: Array.from({ length: doc.GetSdPageCount(PageKind.Standard) }, (_, i) => doc.GetSdPage(i, PageKind.Standard)!.GetName()), lost: [...r.lost] };
}

/** InsertFileAsPage: the chosen slides after the current one, scaled to the size of the slides here, as one undo step. */
export function insertSlidesFromFile(c: Controller, src: SlideSource, aPages: readonly number[], bRemoveUnnecessaryMasterPages: boolean): void {
  const pHere = c.slide(), pThere = src.doc.GetSdPage(0, PageKind.Standard)!;
  if (pHere.GetWidth() !== pThere.GetWidth() || pHere.GetHeight() !== pThere.GetHeight()) {
    src.doc.AdaptPageSizeForAllPages(pHere.GetSize(), PageKind.Standard, pHere.GetLeftBorder(), pHere.GetRightBorder(), pHere.GetUpperBorder(), pHere.GetLowerBorder(), true);
  }
  const clip = CreateSlideTransferable(src.doc, aPages);
  if (!clip) return;
  c.endTextEdit();
  c.doc.BegUndo(sdTranslate(S.STR_UNDO_INSERTPAGES));
  c.insertSlidesFrom(clip, c.curPage + 1);
  if (bRemoveUnnecessaryMasterPages) RemoveUnnecessaryMasterPages(c.doc);
  c.doc.EndUndo();
  c.notify();
}
