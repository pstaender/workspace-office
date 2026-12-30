// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/sidebar/DocumentHelper.cxx partial
// DocumentHelper::AssignMasterPageToPageList and AssignMasterPageToPage for the master pages of
// the document itself (those of other documents, copied into it first, are left out).
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import { GetBaseLayoutName, SetMasterPage } from '../../core/drawdoc3.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { STR_UNDO_SET_PRESLAYOUT } from '../../../inc/strings.ts';
import { SdResId } from '../app/sdmod.ts';

export function AssignMasterPageToPageList(rTargetDocument: SdDrawDocument, pMasterPage: SdPage, rpPageList: readonly SdPage[]): void {
  if (!pMasterPage.IsMasterPage()) return;
  // Make the layout name by stripping ouf the layout postfix from the
  // layout name of the given master page.
  const sFullLayoutName = pMasterPage.GetLayoutName();
  const sBaseLayoutName = GetBaseLayoutName(sFullLayoutName);
  if (!rpPageList.length) return;

  // Create a second list that contains only the valid pages (those that do not use the master page yet).
  const aCleanedList = rpPageList.filter((pPage) => pPage.GetLayoutName() !== sFullLayoutName);
  if (!aCleanedList.length) return;

  rTargetDocument.BegUndo(SdResId(STR_UNDO_SET_PRESLAYOUT));
  for (const pPage of aCleanedList) AssignMasterPageToPage(rTargetDocument, sBaseLayoutName, pPage);
  rTargetDocument.EndUndo();
}

function AssignMasterPageToPage(rDocument: SdDrawDocument, rsBaseLayoutName: string, pPage: SdPage): void {
  // 1. Remove the background object (so that that, if it exists, does
  // not override the new master page) and assign the master page to the
  // regular slide.
  pPage.getSdrPageProperties().ClearItem();
  SetMasterPage(rDocument, (pPage.GetPageNum() - 1) / 2, rsBaseLayoutName, rDocument, false, false);
}
