// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/drviews4.cxx reduced
// @upstream sd/source/ui/unoidl/unomodel.cxx partial
// DrawViewShell::DeleteActualPage: the selected slides are removed in one undo action, each as
// SdDrawPagesAccess::remove removes it (the slide and its notes page; the last slide is never
// removed). The UNO draw pages, the tab control and the text edit are left out.
import { PageKind } from '../../../inc/pres.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';
import { STR_UNDO_DELETEPAGES } from '../../../inc/strings.ts';

export function DeleteActualPage(pDoc: SdDrawDocument, ePageKind: PageKind = PageKind.Standard): void {
  const nPageCount = pDoc.GetSdPageCount(ePageKind);
  const pagesToDelete: SdPage[] = [];
  pDoc.BegUndo(SdResId(STR_UNDO_DELETEPAGES));
  for (let i = 0; i < nPageCount; i++) {
    const pPage = pDoc.GetSdPage(i, ePageKind)!;
    if (pPage.IsSelected()) pagesToDelete.push(pPage);
  }
  for (const xPage of pagesToDelete) SdDrawPagesAccess_remove(pDoc, xPage);
  pDoc.EndUndo();
}

/** SdDrawPagesAccess::remove */
export function SdDrawPagesAccess_remove(rDoc: SdDrawDocument, pPage: SdPage): void {
  const nPageCount = rDoc.GetSdPageCount(PageKind.Standard);
  if (nPageCount > 1) {
    if (pPage.GetPageKind() === PageKind.Standard) {
      const nPage = pPage.GetPageNum();
      const pNotesPage = rDoc.GetPage(nPage + 1);
      rDoc.BegUndo(SdResId(STR_UNDO_DELETEPAGES));
      rDoc.RemovePage(nPage); // the page
      if (pNotesPage) rDoc.RemovePage(nPage); // the notes page
      rDoc.EndUndo();
    }
  }
}
