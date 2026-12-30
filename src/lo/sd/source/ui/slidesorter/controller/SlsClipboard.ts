// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/slidesorter/controller/SlsClipboard.cxx reduced
// @upstream sd/source/core/drawdoc2.cxx partial
// The slide sorter's clipboard: CreateSlideTransferable keeps the selected slides (with their notes
// pages and masters) in a work document, PasteTransferable inserts them, SelectPageRange selects
// what was pasted. Reduced: the work document is a copy of the document's pages (which upstream
// refers to by page bookmarks); PasteBookmarkAsPage is reduced to inserting pages with their
// notes pages, taking the document's master of the same name when it is the same document or looks
// alike, else bringing the slides' master in under a new name (upstream asks whether to scale
// objects for another slide size and whether to keep unused masters; both are left out). Dragging
// moves slides without a transferable (SdDrawDocument.MovePages).
import { PageKind } from '../../../../inc/pres.ts';
import { STR_LAYOUT_OUTLINE, SD_LT_SEPARATOR, STR_UNDO_INSERTPAGES } from '../../../../inc/strings.ts';
import { SdDrawDocument } from '../../../core/drawdoc.ts';
import { GenerateNewLayoutName, GetBaseLayoutName, isMasterPageLayoutNameUnique } from '../../../core/drawdoc3.ts';
import type { SdPage } from '../../../core/sdpage.ts';
import { SdResId } from '../../app/sdmod.ts';

/** Slides on the clipboard: a document with the pages copied, which of them, and the document they come from. */
export interface SlideTransferable { pWorkDoc: SdDrawDocument; aPageBookmarks: number[]; pSourceDoc: SdDrawDocument }

export function CreateSlideTransferable(pDocument: SdDrawDocument, aPages: readonly number[]): SlideTransferable | null {
  if (!aPages.length) return null;
  const pWorkDoc = new SdDrawDocument(pDocument.GetDocumentType());
  pWorkDoc.RestoreState(pDocument.CaptureState());
  return { pWorkDoc, aPageBookmarks: [...aPages], pSourceDoc: pDocument };
}

/** The text of the slides on the clipboard (their titles and outlines), for other applications. */
export function GetTransferableText(t: SlideTransferable): string {
  return t.aPageBookmarks.map((n) => [...t.pWorkDoc.GetSdPage(n, PageKind.Standard)!]
    .filter((o) => !o.IsEmptyPresObj())
    .map((o) => o.GetOutlinerParaObject()?.GetParagraphs().map((p) => '\t'.repeat(Math.max(0, p.nDepth)) + p.aText).join('\n') ?? '')
    .filter(Boolean).join('\n')).join('\n');
}

/** Whether a layout looks the same in two documents: its styles, and the objects of its slide master. */
function IsSameLayout(rDocA: SdDrawDocument, pA: SdPage, rDocB: SdDrawDocument, pB: SdPage): boolean {
  const styles = (d: SdDrawDocument, p: SdPage) => JSON.stringify(d.GetStyleSheetPool().GetLayoutStyles(GetBaseLayoutName(p.GetLayoutName())).map((s) => [s.GetName(), s.GetItemSet()]).sort((a, b) => (a[0]! < b[0]! ? -1 : 1)));
  const objects = (p: SdPage) => JSON.stringify([...p].map((o) => { const r = o.GetLogicRect(); return [p.GetPresObjKind(o), r.Left(), r.Top(), r.Right(), r.Bottom()]; }));
  const fill = (p: SdPage) => { const { XATTR_FILLBITMAP: g, ...f } = p.getSdrPageProperties().GetItemSet(); return JSON.stringify([f, g?.maData.length]); };
  return objects(pA) === objects(pB) && fill(pA) === fill(pB) && styles(rDocA, pA) === styles(rDocB, pB);
}

const findMaster = (rDoc: SdDrawDocument, rLayoutName: string, eKind: PageKind): SdPage | null => {
  for (let i = 0; i < rDoc.GetMasterSdPageCount(eKind); i++) {
    const p = rDoc.GetMasterSdPage(i, eKind)!;
    if (p.GetLayoutName() === rLayoutName) return p;
  }
  return null;
};

/** The name of the layout (master) in the document for a slide pasted from another one; its master is inserted if need be. */
function ImportLayout(rDoc: SdDrawDocument, rSource: SdDrawDocument, pPage: SdPage, bMergeMasterPages: boolean): string {
  const aLayoutName = pPage.GetLayoutName();
  const sBase = GetBaseLayoutName(aLayoutName);
  const pMaster = pPage.TRG_GetMasterPage();
  const pHave = findMaster(rDoc, aLayoutName, PageKind.Standard);
  if (pHave && (!bMergeMasterPages || IsSameLayout(rDoc, pHave, rSource, pMaster))) return sBase;
  let aName = sBase;
  while (!isMasterPageLayoutNameUnique(rDoc, aName)) aName = GenerateNewLayoutName(aName);
  rDoc.GetStyleSheetPool().CopyLayoutSheets(sBase, rSource.GetStyleSheetPool(), aName);
  for (const pSource of [pMaster, findMaster(rSource, aLayoutName, PageKind.Notes)]) {
    if (!pSource) continue;
    const pNew = pSource.CloneSdrPage(rDoc);
    pNew.SetSelected(false);
    pNew.SetName(aName);
    pNew.SetPresentationLayout(aName);
    pNew.SetLayoutName(aName + SD_LT_SEPARATOR + STR_LAYOUT_OUTLINE);
    rDoc.InsertMasterPage(pNew);
  }
  return aName;
}

/** Inserts the slides before slide nInsertPosition, as one undo action; how many. */
export function PasteTransferable(rDoc: SdDrawDocument, t: SlideTransferable, nInsertPosition: number): number {
  const bMergeMasterPages = t.pSourceDoc !== rDoc;
  rDoc.BegUndo(SdResId(STR_UNDO_INSERTPAGES));
  // (a master brought in is used by all the pasted slides that had it)
  const aLayouts = new Map<string, string>();
  const bNameTaken = (sName: string): boolean => {
    for (let i = 0; i < rDoc.GetSdPageCount(PageKind.Standard); i++) if (rDoc.GetSdPage(i, PageKind.Standard)!.GetRealName() === sName) return true;
    return false;
  };
  t.aPageBookmarks.forEach((n, i) => {
    const pSource = t.pWorkDoc.GetSdPage(n, PageKind.Standard)!;
    const pSourceNotes = t.pWorkDoc.GetSdPage(n, PageKind.Notes)!;
    let sLayout = aLayouts.get(pSource.GetLayoutName());
    if (sLayout === undefined) aLayouts.set(pSource.GetLayoutName(), sLayout = ImportLayout(rDoc, t.pWorkDoc, pSource, bMergeMasterPages));
    const pStandardPage = pSource.CloneSdrPage(rDoc);
    const pNotesPage = pSourceNotes.CloneSdrPage(rDoc);
    pStandardPage.SetPresentationLayout(sLayout);
    pNotesPage.SetPresentationLayout(sLayout);
    // a name that is taken goes: the slide is called by its number
    const sName = bNameTaken(pSource.GetRealName()) ? '' : pSource.GetRealName();
    const pActual = rDoc.GetSdPage(Math.max(0, nInsertPosition + i - 1), PageKind.Standard)!;
    rDoc.InsertPageSet(pActual, PageKind.Standard, sName, sName, pSource.IsMasterBackgroundVisible(), pSource.IsMasterObjectsVisible(),
      pStandardPage, pNotesPage, 2 * (nInsertPosition + i) + 1);
  });
  rDoc.EndUndo();
  return t.aPageBookmarks.length;
}

/** Selects the slides from nFirstIndex on. */
export function SelectPageRange(rDoc: SdDrawDocument, nFirstIndex: number, nPageCount: number): void {
  rDoc.UnselectAllPages();
  for (let i = 0; i < nPageCount; i++) {
    const p = rDoc.GetSdPage(nFirstIndex + i, PageKind.Standard);
    if (p) rDoc.SetSelected(p, true);
  }
}
