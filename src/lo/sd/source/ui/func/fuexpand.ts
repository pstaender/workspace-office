// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/func/fuexpand.cxx reduced
// FuExpandPage (Slide > Expand Slide): a new slide after the selected one for each paragraph of the
// first level of its outline, the paragraph as the title and those below it as the outline. The
// pages are made by SdDrawDocument::CreatePage.
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { OutlinerMode, OutlinerParaObject } from '../../../../editeng/source/outliner/outlobj.ts';
import { PageKind, PresObjKind } from '../../../inc/pres.ts';
import { STR_UNDO_EXPAND_PAGE } from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import { DefaultHeaderFooterSettings, type SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';
import { RemoveHardAttribs } from './fusumry.ts';

export function FuExpandPage(mrDoc: SdDrawDocument): void {
  // find selected page (only standard pages)
  let pActualPage: SdPage | null = null;
  let i = 0;
  const nCount = mrDoc.GetSdPageCount(PageKind.Standard);

  while (!pActualPage && i < nCount) {
    if (mrDoc.GetSdPage(i, PageKind.Standard)!.IsSelected()) pActualPage = mrDoc.GetSdPage(i, PageKind.Standard);
    i++;
  }

  const aParas = pActualPage?.GetPresObj(PresObjKind.Outline)?.GetOutlinerParaObject()?.GetParagraphs();
  if (!pActualPage || !aParas) return;

  mrDoc.BegUndo(SdResId(STR_UNDO_EXPAND_PAGE));

  const nActualPageNum = pActualPage.GetPageNum();
  const pActualNotesPage = mrDoc.GetPage(nActualPageNum + 1)!;
  let nPos = 2;
  for (let nParaPos = 0; nParaPos < aParas.length; nParaPos++) {
    if (aParas[nParaPos]!.nDepth !== 0) continue;

    // page with title & structuring! insert page after current page
    const nPage = mrDoc.CreatePage(pActualPage, PageKind.Standard, '', '', AutoLayout.AUTOLAYOUT_TITLE_CONTENT, pActualNotesPage.GetAutoLayout(),
      pActualPage.IsMasterBackgroundVisible(), pActualPage.IsMasterObjectsVisible(), nActualPageNum + nPos);
    nPos += 2;
    const pPage = mrDoc.GetSdPage(nPage, PageKind.Standard)!;
    // (upstream leaves the new pages' header and footer settings as they are for a new page)
    pPage.setHeaderFooterSettings(DefaultHeaderFooterSettings);
    mrDoc.GetSdPage(nPage, PageKind.Notes)!.setHeaderFooterSettings(DefaultHeaderFooterSettings);

    // create title text objects
    const pTextObj = pPage.GetPresObj(PresObjKind.Title);
    if (!pTextObj) continue;
    pTextObj.SetOutlinerParaObject(new OutlinerParaObject([RemoveHardAttribs(aParas[nParaPos]!, -1)], OutlinerMode.TitleObject));
    pTextObj.SetEmptyPresObj(false);

    let nChildCount = 0;
    while (nParaPos + 1 + nChildCount < aParas.length && aParas[nParaPos + 1 + nChildCount]!.nDepth > 0) nChildCount++;
    const pOutlineObj = nChildCount > 0 ? pPage.GetPresObj(PresObjKind.Outline) : null;
    if (pOutlineObj) {
      // create structuring text objects
      pOutlineObj.SetOutlinerParaObject(new OutlinerParaObject(aParas.slice(nParaPos + 1, nParaPos + 1 + nChildCount).map((p) => RemoveHardAttribs(p, p.nDepth - 1)), OutlinerMode.OutlineObject));
      pOutlineObj.SetEmptyPresObj(false);
    }
  }

  mrDoc.EndUndo();
}
