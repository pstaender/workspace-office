// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/view/outlview.cxx reduced
// OutlineView: the titles and outlines of all slides as the paragraphs of one text (FillOutliner), and
// the slides made, removed and moved as its title paragraphs are. Reduced: there is no Outliner
// whose handlers report each change; a changed text is put into the document as a whole
// (UpdateDocument), which works out from the title paragraphs (OutlinerParagraph.nPage) which
// slides are new, gone or moved (ParagraphInsertedHdl, ParagraphRemovingHdl, EndMovingHdl). A
// title of several paragraphs is one paragraph with line breaks here, as each title paragraph is a
// slide. Links, the progress window, collapsed paragraphs and vertical text are left out.
import { AutoLayout } from '../../../../include/xmloff/autolayout.ts';
import { SdrObjKind, type SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import { CleanParagraph, type OutlinerParagraph } from '../../../../editeng/source/outliner/outlobj.ts';
import { AppendAttribs } from '../../../../editeng/source/editeng/ContentNode.ts';
import { CH_LINEBR } from '../../../../editeng/source/editeng/impedit3.ts';
import { PageKind, PresObjKind } from '../../../inc/pres.ts';
import { STR_UNDO_CHANGE_TITLE_AND_LAYOUT } from '../../../inc/strings.ts';
import type { SdDrawDocument } from '../../core/drawdoc.ts';
import type { SdPage } from '../../core/sdpage.ts';
import { SdResId } from '../app/sdmod.ts';
import { UpdateOutlineObject, UpdateTitleObject } from './outlnvsh.ts';

/** The title text object of a page. */
export function GetTitleTextObject(pPage: SdPage): SdrObject | null {
  for (const pObject of pPage) if (pObject.GetObjIdentifier() === SdrObjKind.TitleText) return pObject;
  return null;
}

/** The outline text object of a page. */
export function GetOutlineTextObject(pPage: SdPage): SdrObject | null {
  for (const pObject of pPage) if (pObject.GetObjIdentifier() === SdrObjKind.OutlineText) return pObject;
  return null;
}

/** creates a title text object on the page */
export function CreateTitleTextObject(pPage: SdPage): SdrObject | null {
  if (pPage.GetAutoLayout() === AutoLayout.AUTOLAYOUT_NONE) {
    // simple case
    pPage.SetAutoLayout(AutoLayout.AUTOLAYOUT_TITLE_ONLY, true);
  } else {
    // we already have a layout with a title but the title
    // object was deleted, create a new one
    pPage.InsertAutoLayoutShape(null, PresObjKind.Title, false, pPage.GetTitleRect(), true);
  }
  return GetTitleTextObject(pPage);
}

/** creates a outline text object on the page */
export function CreateOutlineTextObject(pPage: SdPage): SdrObject | null {
  let eNewLayout = pPage.GetAutoLayout();
  switch (eNewLayout) {
    case AutoLayout.AUTOLAYOUT_NONE:
    case AutoLayout.AUTOLAYOUT_TITLE_ONLY:
    case AutoLayout.AUTOLAYOUT_TITLE: eNewLayout = AutoLayout.AUTOLAYOUT_TITLE_CONTENT; break;

    case AutoLayout.AUTOLAYOUT_CHART: eNewLayout = AutoLayout.AUTOLAYOUT_CHARTTEXT; break;

    case AutoLayout.AUTOLAYOUT_ORG:
    case AutoLayout.AUTOLAYOUT_TAB:
    case AutoLayout.AUTOLAYOUT_OBJ: eNewLayout = AutoLayout.AUTOLAYOUT_OBJTEXT; break;
    default: break;
  }

  if (eNewLayout !== pPage.GetAutoLayout()) {
    pPage.SetAutoLayout(eNewLayout, true);
  } else {
    // we already have a layout with a text but the text
    // object was deleted, create a new one
    pPage.InsertAutoLayoutShape(null, PresObjKind.Outline, false, pPage.GetLayoutRect(), true);
  }
  return GetOutlineTextObject(pPage);
}

/** The paragraphs of a title as the one paragraph the outline shows. */
export function TitleParagraph(aParas: readonly OutlinerParagraph[], nPage: number): OutlinerParagraph {
  let p: OutlinerParagraph = { ...aParas[0]!, nDepth: -1, nPage };
  for (const q of aParas.slice(1)) {
    const n = p.aText.length + 1;
    p = { ...p, aText: p.aText + CH_LINEBR + q.aText, maCharAttribs: AppendAttribs(p.maCharAttribs ?? [], n, q.maCharAttribs ?? [], q.aText.length) };
  }
  return CleanParagraph(p);
}

/** fill outliner with paragraphs from slides title & (outlines|subtitles) */
export function FillOutliner(rDoc: SdDrawDocument): OutlinerParagraph[] {
  const aParas: OutlinerParagraph[] = [];
  const nPageCount = rDoc.GetSdPageCount(PageKind.Standard);
  for (let nPage = 0; nPage < nPageCount; nPage++) {
    const pPage = rDoc.GetSdPage(nPage, PageKind.Standard)!;

    // take text from title shape
    let pTO = GetTitleTextObject(pPage);
    const pOPO = pTO && !pTO.IsEmptyPresObj() ? pTO.GetOutlinerParaObject() : null;
    // no title, insert an empty paragraph
    aParas.push(pOPO ? TitleParagraph(pOPO.GetParagraphs(), nPage) : { aText: '', nDepth: -1, nPage });

    // take text from subtitle or outline
    pTO = pPage.GetPresObj(PresObjKind.Text);
    const bSubTitle = pTO !== null;

    if (!pTO) // if no subtile found, try outline
      pTO = GetOutlineTextObject(pPage);

    if (pTO && !pTO.IsEmptyPresObj()) { // found some text
      for (const p of pTO.GetOutlinerParaObject()?.GetParagraphs() ?? []) aParas.push(bSubTitle && p.nDepth > 0 ? { ...p, nDepth: 0 } : p);
    }
  }
  return aParas;
}

/**
 * creates and inserts an empty slide for the given paragraph: at a position among the slides, the
 * previous slide (else the first) being its example; returns its number.
 */
export function InsertSlideForParagraph(rDoc: SdDrawDocument, nTarget: number): number {
  // the "example" page is the previous page - if it is available
  let nExample = 0;
  if (nTarget > 0) nExample = Math.min(nTarget - 1, rDoc.GetSdPageCount(PageKind.Standard) - 1);

  /**********************************************************************
   * All the time, a standard page is created before a notes page.
   * It is ensured that after each standard page the corresponding notes page
   * follows. A handout page is exactly one handout page.
   **********************************************************************/

  // this page is exemplary
  let pExample = rDoc.GetSdPage(nExample, PageKind.Standard)!;
  const pNotesExample = rDoc.GetSdPage(nExample, PageKind.Notes)!;
  const insert = (pPage: SdPage, nPos: number): void => {
    pPage.SetLayoutName(pExample.GetLayoutName());
    // insert (page)
    rDoc.InsertPage(pPage, nPos);
    // assign a master page to the standard page
    pPage.TRG_SetMasterPage(pExample.TRG_GetMasterPage());
    // set page size
    pPage.SetSize(pExample.GetSize());
    pPage.SetBorder(pExample.GetLeftBorder(), pExample.GetUpperBorder(), pExample.GetRightBorder(), pExample.GetLowerBorder());
  };
  const pPage = rDoc.AllocSdPage(false);
  insert(pPage, nTarget * 2 + 1);

  // create new presentation objects (after <Title> or <Title with subtitle>
  // follows <Title with outline>, otherwise apply the layout of the previous
  // page
  const eAutoLayout = pExample.GetAutoLayout();
  if (eAutoLayout === AutoLayout.AUTOLAYOUT_TITLE || eAutoLayout === AutoLayout.AUTOLAYOUT_TITLE_ONLY) {
    pPage.SetAutoLayout(AutoLayout.AUTOLAYOUT_TITLE_CONTENT, true);
  } else {
    pPage.SetAutoLayout(pExample.GetAutoLayout(), true);
  }

  /**********************************************************************
  |* now the notes page
  \*********************************************************************/
  pExample = pNotesExample;
  const pNotesPage = rDoc.AllocSdPage(false);
  pNotesPage.SetPageKind(PageKind.Notes);
  insert(pNotesPage, nTarget * 2 + 2);
  // create presentation objects
  pNotesPage.SetAutoLayout(pExample.GetAutoLayout(), true);

  return nTarget;
}

/**
 * Writes the text into the document as one undo action (merged into the one before with the same
 * nMergeId): slides are made for new title paragraphs, removed for titles gone and moved into the
 * titles' order, then each slide gets its title and outline. Returns the paragraphs with their
 * slides' new numbers.
 */
export function UpdateDocument(rDoc: SdDrawDocument, rParas: readonly OutlinerParagraph[], nMergeId = 0): OutlinerParagraph[] {
  rDoc.BegUndo(SdResId(STR_UNDO_CHANGE_TITLE_AND_LAYOUT));
  // the slides as they were, by the numbers the paragraphs have
  const aOld = Array.from({ length: rDoc.GetSdPageCount(PageKind.Standard) }, (_, i) => rDoc.GetSdPage(i, PageKind.Standard)!);
  const aUsed = new Set<SdPage>();
  const aTitles: { nPara: number; pPage: SdPage | null }[] = [];
  rParas.forEach((p, nPara) => {
    if (p.nPage === undefined && nPara !== 0) return;
    const pPage = p.nPage !== undefined && p.nPage >= 0 ? aOld[p.nPage] ?? null : null;
    aTitles.push({ nPara, pPage: pPage && !aUsed.has(pPage) ? pPage : null });
    if (pPage) aUsed.add(pPage);
  });

  // the slides moved into the order of the titles (EndMovingHdl), those of new titles made on the way (InsertSlideForParagraph)
  aTitles.forEach((a, nPage) => {
    if (!a.pPage) { InsertSlideForParagraph(rDoc, nPage); a.pPage = rDoc.GetSdPage(nPage, PageKind.Standard)!; return; }
    const nFrom = a.pPage.GetPageNum(), nTo = 2 * nPage + 1;
    if (nFrom === nTo) return;
    // (a slide only moves up here: the ones before it are in their places)
    rDoc.MovePage(nFrom, nTo);
    rDoc.MovePage(nFrom + 1, nTo + 1);
  });
  // the slides left behind have no title any more (ParagraphRemovingHdl)
  while (rDoc.GetSdPageCount(PageKind.Standard) > aTitles.length) {
    const nAbsPos = 2 * aTitles.length + 1;
    rDoc.RemovePage(nAbsPos);
    rDoc.RemovePage(nAbsPos);
  }

  aTitles.forEach((a, nPage) => {
    const nEnd = aTitles[nPage + 1]?.nPara ?? rParas.length;
    UpdateTitleObject(a.pPage!, rParas[a.nPara]!);
    UpdateOutlineObject(a.pPage!, rParas.slice(a.nPara + 1, nEnd));
  });
  rDoc.EndUndo(nMergeId);

  const aNumbers = new Map(aTitles.map((a, i) => [a.nPara, i]));
  return rParas.map((p, i) => { const n = aNumbers.get(i); return p.nPage === n ? p : { ...p, nPage: n }; });
}
