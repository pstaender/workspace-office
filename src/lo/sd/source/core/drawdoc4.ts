// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/core/drawdoc4.cxx partial
// SdDrawDocument::RenameLayoutTemplate (as a function of the document): a master page's styles, the
// pages using it and its own pages take the new name. The objects hold their style by its full
// name, so theirs is changed instead of the style names inside the texts (ChangeStyleSheets).
import { IterNoGroups } from '../../../svx/source/svdraw/svdogrp.ts';
import { SD_LT_SEPARATOR, STR_LAYOUT_OUTLINE } from '../../inc/strings.ts';
import type { SdDrawDocument } from './drawdoc.ts';
import type { SdPage } from './sdpage.ts';

// Rename layout template
// Keep in mind that rOldLayoutName contains the _complete_ name of the layout
// (including ~LT~). This is unlike rNewName.
export function RenameLayoutTemplate(rDoc: SdDrawDocument, rOldLayoutName: string, rNewName: string): void {
  let aOldName = rOldLayoutName;
  const nPos = aOldName.indexOf(SD_LT_SEPARATOR);
  // erase everything after '~LT~'
  if (nPos !== -1) aOldName = aOldName.slice(0, nPos);
  if (aOldName === rNewName) return;

  const rPool = rDoc.GetStyleSheetPool();
  const aOld = rPool.GetLayoutStyles(aOldName);
  rPool.CopyLayoutSheets(aOldName, rPool, rNewName);
  for (const pSheet of aOld) rPool.Remove(pSheet);

  // Now set the layout name of the drawing and the notes page, as well as
  // their master pages.
  const aPageLayoutName = rNewName + SD_LT_SEPARATOR + STR_LAYOUT_OUTLINE;
  const renamePage = (pPage: SdPage): void => {
    pPage.SetLayoutName(aPageLayoutName);
    for (const pObj of IterNoGroups(pPage)) {
      const aSheetName = pObj.GetStyleSheetName();
      if (aSheetName?.startsWith(aOldName + SD_LT_SEPARATOR)) pObj.SetStyleSheet(rNewName + aSheetName.slice(aOldName.length));
    }
  };

  // Inform all text objects on pages that use the renamed layout and set the
  // new name.
  for (let nPage = 0; nPage < rDoc.GetPageCount(); nPage++) {
    const pPage = rDoc.GetPage(nPage)!;
    if (pPage.GetLayoutName() === rOldLayoutName) renamePage(pPage);
  }

  // Now do this again for all master pages.
  // The affected master pages get the name of the layout as their page name.
  for (let nPage = 0; nPage < rDoc.GetMasterPageCount(); nPage++) {
    const pPage = rDoc.GetMasterPage(nPage)!;
    if (pPage.GetLayoutName() === rOldLayoutName) {
      renamePage(pPage);
      pPage.SetName(rNewName);
    }
  }
  rDoc.SetChanged();
}
