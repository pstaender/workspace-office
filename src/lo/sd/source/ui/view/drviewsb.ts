// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/drviewsb.cxx reduced
// DrawViewShell::RenameSlide for slides (EditMode::Page), with the document's snapshot undo in
// place of ModifyPageUndoAction; the tab control, navigator and slide sorter updates and the
// renaming of master pages (RenameLayoutTemplate) are left out. The slide is given by its index
// among the standard pages rather than by the tab control's page id.
import { PageKind } from '../../../inc/pres.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import { SdResId } from '../app/sdmod.ts';
import { STR_UNDO_MODIFY_PAGE } from '../../../inc/strings.ts';

export function RenameSlide(pDoc: SdDrawDocument, nPage: number, rName: string): boolean {
  if (pDoc.GetPageByName(rName) !== -1) return false;
  const ePageKind = PageKind.Standard;
  const pPageToRename = pDoc.GetSdPage(nPage, ePageKind);
  if (!pPageToRename) return false;

  // Undo
  pDoc.BegUndo(SdResId(STR_UNDO_MODIFY_PAGE));
  // rename
  pPageToRename.SetName(rName);
  // also rename notes-page
  pDoc.GetSdPage(nPage, PageKind.Notes)?.SetName(rName);

  const bSuccess = rName === pPageToRename.GetName();
  // set document to modified state
  if (bSuccess) pDoc.SetChanged();
  pDoc.EndUndo();
  return bSuccess;
}

/** The check of the Rename Slide dialog: a name no other page has (the slide's own is fine). */
export function IsValidSlideName(pDoc: SdDrawDocument, nPage: number, rName: string): boolean {
  const pPage = pDoc.GetSdPage(nPage, PageKind.Standard);
  if (pPage && pPage.GetName() === rName) return true;
  return !!rName && pDoc.GetPageByName(rName) === -1;
}
