// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/func/fusumry.cxx reduced
// FuSummaryPage (Slide > Summary Slide): a slide at the end with the titles of the slides from the
// selected one on, or of the selected slides when there are several. The new slide and its notes
// page are made by SdDrawDocument::CreatePage, which sets what upstream sets here one by one.
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { OutlinerMode, OutlinerParaObject, type OutlinerParagraph } from '../../../../editeng/source/outliner/outlobj.ts';
import { PageKind, PresObjKind } from '../../../inc/pres.ts';
import { STR_UNDO_SUMMARY_PAGE } from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';

/** A paragraph without its character and paragraph attributes (its fields stay), at a depth. */
export function RemoveHardAttribs(p: OutlinerParagraph, nDepth: number): OutlinerParagraph {
  const maCharAttribs = p.maCharAttribs?.flatMap((a) => {
    const { EE_FEATURE_FIELD, EE_FEATURE_URLFIELD } = a.aItems;
    if (!EE_FEATURE_FIELD && !EE_FEATURE_URLFIELD) return [];
    return [{ ...a, aItems: { ...(EE_FEATURE_FIELD && { EE_FEATURE_FIELD }), ...(EE_FEATURE_URLFIELD && { EE_FEATURE_URLFIELD }) } }];
  });
  return { aText: p.aText, nDepth, ...(maCharAttribs?.length ? { maCharAttribs } : {}) };
}

/** Returns the new slide's index among the slides, or -1 when no slide has a title. */
export function FuSummaryPage(mrDoc: SdDrawDocument): number {
  let pSummaryPage: SdPage | null = null;
  let i = 0;
  let nFirstPage = -1;
  let nSelectedPages = 0;
  const nCount = mrDoc.GetSdPageCount(PageKind.Standard);

  while (i < nCount && nSelectedPages <= 1) {
    /* How many pages are selected?
         exactly one: pool everything from this page
         otherwise:   only pool the selected pages  */
    if (mrDoc.GetSdPage(i, PageKind.Standard)!.IsSelected()) {
      if (nFirstPage === -1) nFirstPage = i;
      nSelectedPages++;
    }
    i++;
  }
  if (nFirstPage === -1) return -1;

  const aParas: OutlinerParagraph[] = [];
  let nSummary = -1;

  for (i = nFirstPage; i < nCount; i++) {
    const pActualPage = mrDoc.GetSdPage(i, PageKind.Standard)!;

    if (nSelectedPages <= 1 || pActualPage.IsSelected()) {
      const pTextObj = pActualPage.GetPresObj(PresObjKind.Title);

      if (pTextObj && !pTextObj.IsEmptyPresObj()) {
        if (!pSummaryPage) {
          // insert "table of content"-page and create outliner
          mrDoc.BegUndo(SdResId(STR_UNDO_SUMMARY_PAGE));
          const pActualNotesPage = mrDoc.GetSdPage(i, PageKind.Notes)!;
          // page with title & structuring! insert page at the back
          nSummary = mrDoc.CreatePage(pActualPage, PageKind.Standard, '', '', AutoLayout.AUTOLAYOUT_TITLE_CONTENT, pActualNotesPage.GetAutoLayout(),
            pActualPage.IsMasterBackgroundVisible(), pActualPage.IsMasterObjectsVisible(), nCount * 2 + 1);
          pSummaryPage = mrDoc.GetSdPage(nSummary, PageKind.Standard)!;
        }

        // add text
        // remove hard break- and character attributes
        for (const p of pTextObj.GetOutlinerParaObject()?.GetParagraphs() ?? []) aParas.push(RemoveHardAttribs(p, 0));
      }
    }
  }

  if (!pSummaryPage) return -1;

  const pTextObj = pSummaryPage.GetPresObj(PresObjKind.Outline);
  if (pTextObj) {
    pTextObj.SetOutlinerParaObject(new OutlinerParaObject(aParas, OutlinerMode.OutlineObject));
    pTextObj.SetEmptyPresObj(false);
  }

  mrDoc.EndUndo();
  return nSummary;
}
