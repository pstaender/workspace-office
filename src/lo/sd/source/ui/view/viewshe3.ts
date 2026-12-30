// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/viewshe3.cxx reduced
// ViewShell::CreateOrDuplicatePage, reduced to its argument forms without a request (Slide >
// New Slide, Duplicate Slide) and to the standard pages: the new slide takes the layout of the
// slide it follows (a title slide's follower gets Title, Content) or the layout given, and is
// inserted after it with undo. The view's current function and the layer visibility arguments
// are left out; new master pages are made by SdMasterPagesAccess (unomodel.ts).
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { PageKind } from '../../../inc/pres.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';
import { STR_INSERTPAGE } from '../../../inc/strings.ts';

/**
 * Inserts a slide after pPage (a new one, or a copy of pPage with bDuplicate), with eLayout
 * when given; returns the new slide's index among the standard pages.
 */
export function CreateOrDuplicatePage(pDocument: SdDrawDocument, pPage: SdPage | null, bDuplicate: boolean, eLayout?: AutoLayout): number {
  const ePageKind = PageKind.Standard;
  // When the given page is NULL then use the first page of the document.
  let pTemplatePage = pPage;
  if (pTemplatePage === null) pTemplatePage = pDocument.GetSdPage(0, ePageKind);

  const aStandardPageName = '';
  const aNotesPageName = '';
  let eStandardLayout: AutoLayout = AutoLayout.AUTOLAYOUT_NONE;
  let eNotesLayout: AutoLayout = AutoLayout.AUTOLAYOUT_NOTES;
  const bIsPageBack = pTemplatePage?.IsMasterBackgroundVisible() ?? true;
  const bIsPageObj = pTemplatePage?.IsMasterObjectsVisible() ?? true;

  // 1. Process the arguments.
  // AutoLayouts must be ready
  pDocument.StopWorkStartupDelay();
  if (eLayout === undefined) {
    // Use the layouts of the previous page and notes page as template.
    if (pTemplatePage !== null) {
      eStandardLayout = pTemplatePage.GetAutoLayout();
      if (eStandardLayout === AutoLayout.AUTOLAYOUT_TITLE) eStandardLayout = AutoLayout.AUTOLAYOUT_TITLE_CONTENT;
      const pNotesTemplatePage = pDocument.GetPage(pTemplatePage.GetPageNum() + 1);
      if (pNotesTemplatePage !== null) eNotesLayout = pNotesTemplatePage.GetAutoLayout();
    }
  } else {
    eStandardLayout = eLayout;
  }

  // 2. Create a new page or duplicate an existing one.
  const bUndo = pDocument.IsUndoEnabled();
  if (bUndo) pDocument.BegUndo(SdResId(STR_INSERTPAGE));

  let nNewPageIndex = 0xffff;
  if (!bDuplicate) {
    // There are three cases.  a) pPage is not NULL: we use it as a
    // template and create a new slide behind it. b) pPage is NULL
    // but the document is not empty: we use the first slide/notes
    // page as template, create a new slide after it and move it
    // then to the head of the document. c) pPage is NULL and the
    // document is empty: We use CreateFirstPages to create the
    // first page of the document.
    if (pPage === null) {
      if (pTemplatePage === null) {
        pDocument.CreateFirstPages();
        nNewPageIndex = 0;
      } else {
        // Create a new page with the first page as template and
        // insert it after the first page.
        nNewPageIndex = pDocument.CreatePage(pTemplatePage, ePageKind, aStandardPageName, aNotesPageName, eStandardLayout, eNotesLayout, bIsPageBack, bIsPageObj);
        // Select exactly the new page.
        const nPageCount = pDocument.GetSdPageCount(ePageKind);
        for (let i = 0; i < nPageCount; i++) {
          pDocument.GetSdPage(i, PageKind.Standard)!.SetSelected(i === nNewPageIndex);
          pDocument.GetSdPage(i, PageKind.Notes)!.SetSelected(i === nNewPageIndex);
        }
        // Move the selected page to the head of the document
        pDocument.MoveSelectedPages(-1);
        nNewPageIndex = 0;
      }
    } else {
      nNewPageIndex = pDocument.CreatePage(pPage, ePageKind, aStandardPageName, aNotesPageName, eStandardLayout, eNotesLayout, bIsPageBack, bIsPageObj);
    }
  } else {
    // SID_DUPLICATE_PAGE
    // Duplication makes no sense when pPage is NULL.
    if (pPage !== null) nNewPageIndex = pDocument.DuplicatePageOf(pPage, ePageKind, aStandardPageName, aNotesPageName, bIsPageBack, bIsPageObj);
  }

  // 3. Undo
  if (bUndo) pDocument.EndUndo();
  return nNewPageIndex;
}
