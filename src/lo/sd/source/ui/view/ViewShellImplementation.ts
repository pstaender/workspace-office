// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/ViewShellImplementation.cxx reduced
// ViewShell::Implementation::AssignLayout and ProcessModifyPageSlot, reduced to their four
// argument form on a standard page: the slide gets a name and an AutoLayout, with undo (the
// document's snapshot undo in place of ModifyPageUndoAction and UndoAutoLayoutPosAndSize). The
// layer visibility arguments, the handout page and the sidebar opened by the argument-less
// form are left out.
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { PageKind } from '../../../inc/pres.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';
import { STR_UNDO_MODIFY_PAGE } from '../../../inc/strings.ts';

/** AssignLayout: the page (pPage) gets the layout eLayout (its own when not given). */
export function AssignLayout(pDocument: SdDrawDocument, pPage: SdPage | null, eWhatLayout?: AutoLayout): void {
  if (!pPage) return;
  let eLayout = pPage.GetAutoLayout();
  if (eWhatLayout !== undefined) eLayout = eWhatLayout;
  // Forward the call with the new arguments.
  ProcessModifyPageSlot(pDocument, pPage, pPage.GetPageKind(), pPage.GetName(), eLayout);
}

export function ProcessModifyPageSlot(pDocument: SdDrawDocument, pCurrentPage: SdPage | null, ePageKind: PageKind, aNewName: string, aNewAutoLayout: AutoLayout): boolean {
  if (pCurrentPage === null) return false;
  if (!(aNewAutoLayout >= AutoLayout.AUTOLAYOUT_START && aNewAutoLayout < AutoLayout.AUTOLAYOUT_END)) return false;
  if (ePageKind === PageKind.Handout) return false;

  pDocument.BegUndo(SdResId(STR_UNDO_MODIFY_PAGE));
  if (pCurrentPage.GetName() !== aNewName) {
    pCurrentPage.SetName(aNewName);
    if (ePageKind === PageKind.Standard) {
      const nPage = Math.trunc((pCurrentPage.GetPageNum() - 1) / 2);
      const pNotesPage = pDocument.GetSdPage(nPage, PageKind.Notes);
      if (pNotesPage !== null) pNotesPage.SetName(aNewName);
    }
  }
  pCurrentPage.SetAutoLayout(aNewAutoLayout, true);
  pDocument.SetChanged();
  pDocument.EndUndo();
  return true;
}
