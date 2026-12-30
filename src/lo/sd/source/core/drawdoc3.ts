// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/core/drawdoc3.cxx partial
// The master page functions of SdDrawDocument (as functions of the document): SetMasterPage,
// RemoveUnnecessaryMasterPages, AddNewMasterPageFromExisting, GetBaseLayoutName and
// GenerateNewLayoutName. Undo is the document's snapshot in place of an action per change.
// Left out of SetMasterPage: a master page from another document (pSourceDoc != this, with its
// style replacement); here the source is this document, or null for a new, empty master page.
import { AutoLayout } from '../../../include/xmloff/autolayout.ts';
import { PageKind } from '../../inc/pres.ts';
import { SD_LT_SEPARATOR, STR_INSERTPAGE, STR_LAYOUT_DEFAULT_NAME, STR_LAYOUT_OUTLINE, STR_UNDO_SET_PRESLAYOUT } from '../../inc/strings.ts';
import { SdResId } from '../ui/app/sdmod.ts';
import type { SdDrawDocument } from './drawdoc.ts';
import type { SdPage } from './sdpage.ts';

export function GetBaseLayoutName(rLayoutName: string): string {
  let aBaseName = rLayoutName;
  const nIndex = aBaseName.indexOf(SD_LT_SEPARATOR);
  if (nIndex !== -1) aBaseName = aBaseName.slice(0, nIndex);
  return aBaseName;
}

export function GenerateNewLayoutName(rOriginalName: string): string {
  // Generate a new name with incremented numeric prefix
  // Check if name already has a number prefix
  const m = /^(\d+)_(.*)$/s.exec(rOriginalName);
  // If it is a number, increment it
  if (m) return `${Number(m[1]) + 1}_${m[2]}`;
  // If no number prefix, just append "1_"
  return `1_${rOriginalName}`;
}

/** Removes the unused master pages (or pMasterPage when it is unused) that are not precious, and their styles. */
export function RemoveUnnecessaryMasterPages(rDoc: SdDrawDocument, pMasterPage: SdPage | null = null, bOnlyDuplicatePages = false): void {
  // Check all master pages
  const nSdMasterPageCount = rDoc.GetMasterSdPageCount(PageKind.Standard);
  for (let nMPage = nSdMasterPageCount - 1; nMPage >= 0; nMPage--) {
    const pMaster = pMasterPage ?? rDoc.GetMasterSdPage(nMPage, PageKind.Standard);
    const pNotesMaster = pMaster ? rDoc.GetMasterPage(pMaster.GetPageNum() + 1) : null;
    if (pMaster && pMaster.GetPageKind() === PageKind.Standard && rDoc.GetMasterPageUserCount(pMaster) === 0 && pNotesMaster) {
      // Do not delete master pages that have their precious flag set
      let bDeleteMaster = !pMaster.IsPrecious();
      const aLayoutName = pMaster.GetLayoutName();
      if (bOnlyDuplicatePages) {
        // remove only duplicate pages
        bDeleteMaster = false;
        for (let i = 0; i < rDoc.GetMasterSdPageCount(PageKind.Standard); i++) {
          const pMPg = rDoc.GetMasterSdPage(i, PageKind.Standard)!;
          // duplicate page found -> remove it
          if (pMPg !== pMaster && pMPg.GetLayoutName() === aLayoutName) bDeleteMaster = true;
        }
      }
      if (bDeleteMaster) {
        rDoc.BegUndo(SdResId(STR_UNDO_SET_PRESLAYOUT));
        rDoc.RemoveMasterPage(pNotesMaster.GetPageNum());
        rDoc.RemoveMasterPage(pMaster.GetPageNum());
        // Delete old, unused layout stylesheets
        let bDeleteOldStyleSheets = true;
        for (let nMPg = 0; nMPg < rDoc.GetMasterPageCount() && bDeleteOldStyleSheets; nMPg++) {
          if (rDoc.GetMasterPage(nMPg)!.GetLayoutName() === aLayoutName) bDeleteOldStyleSheets = false;
        }
        if (bDeleteOldStyleSheets) {
          const rPool = rDoc.GetStyleSheetPool();
          for (const a of rPool.GetLayoutStyles(GetBaseLayoutName(aLayoutName))) rPool.Remove(a);
        }
        rDoc.EndUndo();
      }
    }
    if (pMasterPage) break; // Just this one master page!
  }
}

// #i121863# factored out functionality
/**
 * Runs an importer's step that sets a page's layout, which may add title and outline objects to the
 * page's master, and removes those again (as PresentationFragmentHandler::importSlide does: a
 * master has the objects its file has).
 */
export function KeepMasterObjects<T>(rDoc: SdDrawDocument, fn: () => T): T {
  const aCounts = Array.from({ length: rDoc.GetMasterPageCount() }, (_, i) => rDoc.GetMasterPage(i)!.GetObjCount());
  const aResult = fn();
  aCounts.forEach((nCount, i) => { const p = rDoc.GetMasterPage(i)!; while (p.GetObjCount() > nCount) p.RemoveObject(p.GetObjCount() - 1); });
  return aResult;
}

export function isMasterPageLayoutNameUnique(rDoc: SdDrawDocument, rCandidate: string): boolean {
  if (!rCandidate) return false;
  const nPageCount = rDoc.GetMasterPageCount();
  for (let a = 0; a < nPageCount; a++) {
    if (GetBaseLayoutName(rDoc.GetMasterPage(a)!.GetLayoutName()) === rCandidate) return false;
  }
  return true;
}

// #i121863# factored out functionality
function createNewMasterPageLayoutName(rDoc: SdDrawDocument): string {
  const aBaseName = SdResId(STR_LAYOUT_DEFAULT_NAME);
  let nCount = 0;
  for (;;) {
    const aRetval = nCount ? aBaseName + String(nCount) : aBaseName;
    if (isMasterPageLayoutNameUnique(rDoc, aRetval)) return aRetval;
    nCount++;
  }
}

/**
 * Exchange master page
 *
 * Either the nSdPageNum gets a new, own master page or the master page is
 * exchanged completely (which then applies to all pages).
 *
 * nSdPageNum   : page number that the new master page should get.
 * rLayoutName  : LayoutName of the new master page
 * pSourceDoc   : the document itself
 * bMaster      : exchange the master page of nSdPageNum
 * bCheckMasters: remove unused master pages
 *
 * If pSourceDoc == NULL, an empty master page is applied.
 * If rLayoutName is empty, the first master page is used.
 */
export function SetMasterPage(rDoc: SdDrawDocument, nSdPageNum: number, rLayoutName: string, pSourceDoc: SdDrawDocument | null, bMaster: boolean, bCheckMasters: boolean): void {
  rDoc.BegUndo(SdResId(STR_UNDO_SET_PRESLAYOUT));
  const pSelectedPage = rDoc.GetSdPage(nSdPageNum, PageKind.Standard)!;
  const pNotes = rDoc.GetPage(pSelectedPage.GetPageNum() + 1)!;
  const rOldMaster = pSelectedPage.TRG_GetMasterPage();
  const aOldPageLayoutName = pSelectedPage.GetLayoutName();

  /** The selected page and its notes page, or all pages of the layout exchanged. */
  const fillPageList = (bAll: boolean): SdPage[] => {
    if (!bAll) return [pSelectedPage, pNotes];
    const aPageList: SdPage[] = [];
    for (let nPage = 1; nPage < rDoc.GetPageCount(); nPage++) {
      const pPage = rDoc.GetPage(nPage)!;
      if (pPage.GetLayoutName() === aOldPageLayoutName) aPageList.push(pPage);
    }
    return aPageList;
  };

  if (pSourceDoc) {
    // LayoutName, Page and Notes page
    let pMaster: SdPage | null = null;
    let pNotesMaster: SdPage | null = null;
    if (rLayoutName) {
      const aSearchFor = rLayoutName + SD_LT_SEPARATOR + STR_LAYOUT_OUTLINE;
      for (let nMP = 0; nMP < rDoc.GetMasterPageCount(); ++nMP) {
        const pMP = rDoc.GetMasterPage(nMP)!;
        if (pMP.GetLayoutName() === aSearchFor) {
          if (pMP.GetPageKind() === PageKind.Standard) pMaster = pMP;
          if (pMP.GetPageKind() === PageKind.Notes) pNotesMaster = pMP;
        }
        if (pMaster && pNotesMaster) break;
      }
    }
    // this should not happen, but looking at crash reports, it does
    if (pMaster === null || pNotesMaster === null) {
      // so take the first MasterPage
      pMaster = rDoc.GetMasterSdPage(0, PageKind.Standard);
      pNotesMaster = rDoc.GetMasterSdPage(0, PageKind.Notes);
    }
    if (pMaster && pNotesMaster) {
      // Create layout name based upon the name of the page layout of the
      // master page
      const aLayoutName = GetBaseLayoutName(pMaster.GetLayoutName());
      for (const pPage of fillPageList(bMaster)) {
        const eAutoLayout = pPage.GetAutoLayout();
        pPage.SetPresentationLayout(aLayoutName);
        pPage.SetAutoLayout(eAutoLayout);
      }
    }
  } else {
    // Find a new name for the layout
    const aName = createNewMasterPageLayoutName(rDoc);
    const aPageLayoutName = aName + SD_LT_SEPARATOR + STR_LAYOUT_OUTLINE;

    // Generate new stylesheets
    rDoc.GetStyleSheetPool().CreateLayoutStyleSheets(aName);

    const pMaster = rDoc.AllocSdPage(true);
    pMaster.SetSize(pSelectedPage.GetSize());
    pMaster.SetBorder(pSelectedPage.GetLeftBorder(), pSelectedPage.GetUpperBorder(), pSelectedPage.GetRightBorder(), pSelectedPage.GetLowerBorder());
    pMaster.SetName(aName);
    pMaster.SetLayoutName(aPageLayoutName);
    rDoc.InsertMasterPage(pMaster);
    pMaster.SetAutoLayout(AutoLayout.AUTOLAYOUT_NONE, true, true);

    const pNotesMaster = rDoc.AllocSdPage(true);
    pNotesMaster.SetPageKind(PageKind.Notes);
    pNotesMaster.SetSize(pNotes.GetSize());
    pNotesMaster.SetBorder(pNotes.GetLeftBorder(), pNotes.GetUpperBorder(), pNotes.GetRightBorder(), pNotes.GetLowerBorder());
    pNotesMaster.SetName(aName);
    pNotesMaster.SetLayoutName(aPageLayoutName);
    rDoc.InsertMasterPage(pNotesMaster);
    pNotesMaster.SetAutoLayout(AutoLayout.AUTOLAYOUT_NOTES, true, true);

    // Set presentation layout and AutoLayout for the affected pages
    for (const rpPage of fillPageList(bMaster)) {
      const eNewAutoLayout = rpPage.GetPageKind() === PageKind.Standard ? AutoLayout.AUTOLAYOUT_NONE : AutoLayout.AUTOLAYOUT_NOTES;
      rpPage.SetPresentationLayout(aName);
      rpPage.SetAutoLayout(eNewAutoLayout);
    }
  }

  // If the old master pages aren't used anymore, they and their styles have
  // to be removed.
  // Check all, or only the master page that was replaced
  RemoveUnnecessaryMasterPages(rDoc, bCheckMasters ? null : rOldMaster);
  rDoc.EndUndo();
}

/** A copy of a master page and its notes master with its styles, as a new layout; returns the new master page. */
export function AddNewMasterPageFromExisting(rDoc: SdDrawDocument, pSourceMasterPage: SdPage, sNewName = ''): SdPage {
  // Find a new name for the layout or use provided name
  let aName = sNewName || createNewMasterPageLayoutName(rDoc);
  // Check if the layout name is unique
  // If not, generate a new name until it is unique
  while (!isMasterPageLayoutNameUnique(rDoc, aName)) aName = GenerateNewLayoutName(aName);
  const aPageLayoutName = aName + SD_LT_SEPARATOR + STR_LAYOUT_OUTLINE;
  const sSourceLayoutName = GetBaseLayoutName(pSourceMasterPage.GetLayoutName());

  rDoc.BegUndo(SdResId(STR_INSERTPAGE));
  // Copy layout sheets from the source page's name to the new name
  rDoc.GetStyleSheetPool().CopyLayoutSheets(sSourceLayoutName, rDoc.GetStyleSheetPool(), aName);

  // Clone the master slide page, then its notes master
  const add = (pSource: SdPage): SdPage => {
    const pNew = pSource.CloneSdrPage(rDoc);
    pNew.SetSelected(false);
    pNew.SetName(aName);
    pNew.SetPresentationLayout(aName);
    rDoc.InsertMasterPage(pNew);
    return pNew;
  };
  const pMaster = add(pSourceMasterPage);
  pMaster.SetLayoutName(aPageLayoutName);
  // Find the notes master page that corresponds to the source master page
  for (let i = 0; i < rDoc.GetMasterPageCount(); i++) {
    const pPage = rDoc.GetMasterPage(i)!;
    if (pPage.GetPageKind() === PageKind.Notes && pPage.GetLayoutName() === pSourceMasterPage.GetLayoutName()) { add(pPage); break; }
  }
  rDoc.EndUndo();
  return pMaster;
}
