// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/unoidl/unomodel.cxx partial
// SdMasterPagesAccess: inserting a new master page with its notes master and styles
// (insertNewByIndex) and removing an unused one (remove, with the styles of the layout, which
// upstream leaves behind).
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { PageKind } from '../../../inc/pres.ts';
import { SD_LT_SEPARATOR, STR_LAYOUT_DEFAULT_NAME, STR_LAYOUT_OUTLINE, STR_UNDO_DELETEPAGES, STR_UNDO_INSERTPAGES } from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import { GetBaseLayoutName } from '../../core/drawdoc3.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';

/** SdMasterPagesAccess::insertNewImpl: a new master page at nInsertPos among the slide masters. */
export function SdMasterPagesAccess_insertNew(pDoc: SdDrawDocument, nInsertPos: number, oPageName?: string): SdPage {
  // calculate internal index and check for range errors
  const nMPageCount = pDoc.GetMasterPageCount();
  nInsertPos = nInsertPos * 2 + 1;
  if (nInsertPos < 0 || nInsertPos > nMPageCount) nInsertPos = nMPageCount;

  // now generate a unique name for the new masterpage
  let aPrefix: string;
  if (oPageName) aPrefix = oPageName;
  else {
    const aStdPrefix = SdResId(STR_LAYOUT_DEFAULT_NAME);
    aPrefix = aStdPrefix;
    const aPageNames: string[] = [];
    for (let nMaster = 1; nMaster < nMPageCount; ++nMaster) aPageNames.push(GetBaseLayoutName(pDoc.GetMasterPage(nMaster)!.GetLayoutName()));
    let i = 0;
    while (aPageNames.includes(aPrefix)) aPrefix = `${aStdPrefix} ${++i}`;
  }
  const aLayoutName = aPrefix + SD_LT_SEPARATOR + STR_LAYOUT_OUTLINE;

  pDoc.BegUndo(SdResId(STR_UNDO_INSERTPAGES));
  // create styles
  pDoc.GetStyleSheetPool().CreateLayoutStyleSheets(aPrefix);

  // get the first page for initial size and border settings
  const pPage = pDoc.GetSdPage(0, PageKind.Standard)!;
  const pRefNotesPage = pDoc.GetSdPage(0, PageKind.Notes)!;

  // create and insert new draw masterpage
  const pMPage = pDoc.AllocSdPage(true);
  pMPage.SetSize(pPage.GetSize());
  pMPage.SetBorder(pPage.GetLeftBorder(), pPage.GetUpperBorder(), pPage.GetRightBorder(), pPage.GetLowerBorder());
  pMPage.SetLayoutName(aLayoutName);
  pDoc.InsertMasterPage(pMPage, nInsertPos);

  // create and insert new notes masterpage
  const pMNotesPage = pDoc.AllocSdPage(true);
  pMNotesPage.SetSize(pRefNotesPage.GetSize());
  pMNotesPage.SetPageKind(PageKind.Notes);
  pMNotesPage.SetBorder(pRefNotesPage.GetLeftBorder(), pRefNotesPage.GetUpperBorder(), pRefNotesPage.GetRightBorder(), pRefNotesPage.GetLowerBorder());
  pMNotesPage.SetLayoutName(aLayoutName);
  pDoc.InsertMasterPage(pMNotesPage, nInsertPos + 1);
  pMNotesPage.SetAutoLayout(AutoLayout.AUTOLAYOUT_NOTES, true, true);
  pDoc.EndUndo();
  return pMPage;
}

/** SdMasterPagesAccess::remove; returns whether the master page was removed. */
export function SdMasterPagesAccess_remove(rDoc: SdDrawDocument, pPage: SdPage): boolean {
  if (!pPage.IsMasterPage() || rDoc.GetMasterPageUserCount(pPage) > 0) return false;
  // only standard pages can be removed directly
  if (pPage.GetPageKind() !== PageKind.Standard) return false;
  const nPage = pPage.GetPageNum();
  const aLayoutName = GetBaseLayoutName(pPage.GetLayoutName());
  rDoc.BegUndo(SdResId(STR_UNDO_DELETEPAGES));
  // remove both pages
  rDoc.RemoveMasterPage(nPage);
  rDoc.RemoveMasterPage(nPage);
  const rPool = rDoc.GetStyleSheetPool();
  for (const a of rPool.GetLayoutStyles(aLayoutName)) rPool.Remove(a);
  rDoc.EndUndo();
  return true;
}
