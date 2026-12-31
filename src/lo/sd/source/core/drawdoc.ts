// SPDX-License-Identifier: MPL-2.0
// @upstream sd/inc/drawdoc.hxx reduced
// @upstream sd/source/core/drawdoc.cxx reduced
// @upstream sd/source/core/drawdoc2.cxx partial
// @upstream sd/source/core/drawdoc3.cxx partial
// @upstream svx/source/svdraw/svdmodel.cxx reduced
// SdDrawDocument, the model of a presentation (with the share of SdrModel it uses): its pages
// (the handout page, then each slide followed by its notes page) and master pages, the style
// sheet pool, and the page functions of drawdoc2.cxx (GetSdPage and its counts, CreateFirstPages,
// CreatePage, DuplicatePage, InsertPageSet, SetupNewPage, MovePages, the page selection) and
// GetPageByName of drawdoc3.cxx. The master page functions of drawdoc3.cxx and drawdoc4.cxx are in
// drawdoc3.ts and drawdoc4.ts.
// Reduced: there is no item pool, layer admin (the master page's objects are on the background
// objects layer by its id), links, or UNO model; the default page sizes are
// PAPER_SCREEN_16_9 for slides and A4 for notes and handouts (SvxPaperInfo::GetDefaultPaperSize
// depends on the locale upstream).
// Undo: where upstream records an SdrUndo action for each change, BegUndo keeps a snapshot of the
// pages, master pages and styles, and EndUndo adds one action that restores it (SdUndoModelState,
// not upstream). Undo therefore replaces the page objects: views hold page numbers, not pages.
import { Size } from '../../../tools/source/generic/gen.ts';
import { SfxUndoAction, type SfxUndoManager } from '../../../svl/source/undo/undo.ts';
import { AutoLayout } from '../../../include/xmloff/autolayout.ts';
import { DocumentType, PageKind } from '../../inc/pres.ts';
import { SdPage } from './sdpage.ts';
import type { SdCustomShow } from './cusshow.ts';
import { SdStyleSheetPool } from './stlpool.ts';
import { STR_HANDOUT, STR_LAYOUT_DEFAULT_NAME, STR_UNDO_MOVEPAGES } from '../../inc/strings.ts';
import { SdResId } from '../ui/app/sdmod.ts';
import { CreateTableDesignFamily, type TableDesignFamily } from '../../../svx/source/table/tabledesign.ts';
import type { CellOutliner, SdrTableHost } from '../../../svx/source/table/svdotable.ts';

/** SvxPaperInfo::GetPaperSize(PAPER_SCREEN_16_9), portrait, 1/100 mm */
export const PAPER_SCREEN_16_9 = new Size(15750, 28000);
/** The default paper (A4), 1/100 mm */
const DEFAULT_PAPER = new Size(21000, 29700);

/** The layer ids of sd's layer admin (SdDrawDocument's constructor adds them in this order). */
const LAYER_LAYOUT = 0, LAYER_BACKGROUND = 1, LAYER_BACKGROUNDOBJECTS = 2;

/** What undo restores: the pages, master pages and styles. */
/** sd::PresentationSettings: Slide Show > Slide Show Settings. */
export class PresentationSettings {
  maPresPage = '';
  mbAll = true;
  mbEndless = false;
  mbCustomShow = false;
  mbManual = false;
  mbMouseVisible = false;
  mbMouseAsPen = false;
  mbLockedPages = false;
  mbAlwaysOnTop = false;
  mbFullScreen = true;
  mbAnimationAllowed = true;
  mnPauseTimeout = 0;
  mbShowPauseLogo = false;
}

interface SdModelState { aPages: SdPage[]; aMasterPages: SdPage[]; xPool: SdStyleSheetPool }

/** Not upstream: the undo of a change of the model, restoring the state before or after it. */
export class SdUndoModelState extends SfxUndoAction {
  private readonly mrDoc: SdDrawDocument;
  private readonly maBefore: SdModelState;
  private maAfter: SdModelState;
  private readonly mnMergeId: number;
  private readonly maComment: string;
  constructor(rDoc: SdDrawDocument, aBefore: SdModelState, aAfter: SdModelState, rComment: string, nMergeId = 0) {
    super();
    this.mrDoc = rDoc;
    this.maBefore = aBefore;
    this.maAfter = aAfter;
    this.maComment = rComment;
    this.mnMergeId = nMergeId;
  }
  /** Changes with the same merge id become one (typing in the outline view, OutlineView::TryToMergeUndoActions). */
  override Merge(pNextAction: SfxUndoAction): boolean {
    if (!this.mnMergeId || !(pNextAction instanceof SdUndoModelState) || pNextAction.mnMergeId !== this.mnMergeId) return false;
    this.maAfter = pNextAction.maAfter;
    return true;
  }
  override Undo(): void { this.mrDoc.RestoreState(this.maBefore); }
  override Redo(): void { this.mrDoc.RestoreState(this.maAfter); }
  override GetComment(): string { return this.maComment; }
}

export class SdDrawDocument implements SdrTableHost {
  private maPages: SdPage[] = [];
  private maMasterPages: SdPage[] = [];
  private meDocType: DocumentType;
  private mxStyleSheetPool = new SdStyleSheetPool();
  private mpUndoManager: SfxUndoManager | null = null;
  private mnUndoLevel = 0;
  private maUndoBefore: SdModelState | null = null;
  private maUndoComment = '';
  /** What the fields of the texts show of the application: its language, the user's name and the document's file name. */
  maFieldInfo = { eLanguage: 'en-US', aAuthor: '', aFileName: '' };
  /** m_nDefaultTabulator: officecfg's Impress/Layout/Other/TabStop/Metric */
  private mnDefaultTabulator = 1250;
  private mbSummationOfParagraphs = false;
  /** Broadcasts SdrModel::SetChanged (the document shell sets the modified flag). */
  private maChangeListeners: (() => void)[] = [];

  /** The table styles (upstream the style sheet pool's table family); not part of undo, as nothing edits them. */
  private mxTableFamily: TableDesignFamily | null = null;
  GetTableDesignFamily(): TableDesignFamily { return (this.mxTableFamily ??= CreateTableDesignFamily()); }
  /** What measures the texts of tables' cells (the draw outliner), set by what shows the document. */
  private mpCellOutliner: CellOutliner | null = null;
  GetCellOutliner(): CellOutliner | null { return this.mpCellOutliner; }
  SetCellOutliner(p: CellOutliner | null): void { this.mpCellOutliner = p; }

  constructor(eType: DocumentType = DocumentType.Impress) {
    this.meDocType = eType;
    // Initialize the style sheets: the default drawing style and the presentation styles of the default layout
    this.mxStyleSheetPool.CreateLayoutTemplates();
    this.mxStyleSheetPool.CreateLayoutStyleSheets(STR_LAYOUT_DEFAULT_NAME);
  }

  GetDocumentType(): DocumentType { return this.meDocType; }
  GetStyleSheetPool(): SdStyleSheetPool { return this.mxStyleSheetPool; }
  GetDefaultTabulator(): number { return this.mnDefaultTabulator; }
  SetDefaultTabulator(nTab: number): void { this.mnDefaultTabulator = nTab; }
  IsSummationOfParagraphs(): boolean { return this.mbSummationOfParagraphs; }
  SetSummationOfParagraphs(bOn = true): void { this.mbSummationOfParagraphs = bOn; }
  GetLayerIDBackgroundObjects(): number { return LAYER_BACKGROUNDOBJECTS; }
  GetLayerIDBackground(): number { return LAYER_BACKGROUND; }
  GetLayerIDLayout(): number { return LAYER_LAYOUT; }

  // --- the slide show's settings and the custom slide shows (not part of undo, as upstream) ---
  private maPresentationSettings = new PresentationSettings();
  getPresentationSettings(): PresentationSettings { return this.maPresentationSettings; }
  /** SdCustomShowList, and its current position (the show Slide Show Settings chooses). */
  private mpCustomShowList: SdCustomShow[] = [];
  private mnCurCustomShow = 0;
  GetCustomShowList(): SdCustomShow[] { return this.mpCustomShowList; }
  SetCustomShowList(aList: SdCustomShow[], nCurPos = 0): void { this.mpCustomShowList = aList; this.SeekCustomShow(nCurPos); }
  SeekCustomShow(nPos: number): void { this.mnCurCustomShow = Math.max(0, Math.min(nPos, this.mpCustomShowList.length - 1)); }
  GetCurCustomShowPos(): number { return this.mnCurCustomShow; }
  GetCurCustomShow(): SdCustomShow | null { return this.mpCustomShowList[this.mnCurCustomShow] ?? null; }

  // --- SdrModel's pages ---

  GetPageCount(): number { return this.maPages.length; }
  GetPage(nPgNum: number): SdPage | null { return this.maPages[nPgNum] ?? null; }
  GetPageNum(pPage: SdPage): number { return this.maPages.indexOf(pPage); }
  GetMasterPageCount(): number { return this.maMasterPages.length; }
  GetMasterPage(nPgNum: number): SdPage | null { return this.maMasterPages[nPgNum] ?? null; }
  GetMasterPageNum(pPage: SdPage): number { return this.maMasterPages.indexOf(pPage); }

  /** Insert page */
  InsertPage(pPage: SdPage, nPos = 0xffff): void {
    if (nPos > this.maPages.length) nPos = this.maPages.length;
    this.maPages.splice(nPos, 0, pPage);
    this.SetChanged();
  }
  /** Delete page */
  DeletePage(nPgNum: number): void { this.RemovePage(nPgNum); }
  /** Remove page */
  RemovePage(nPgNum: number): SdPage | null {
    const [pPage] = this.maPages.splice(nPgNum, 1);
    this.SetChanged();
    return pPage ?? null;
  }
  /** Move page */
  MovePage(nPgNum: number, nNewPos: number): void {
    const [pPg] = this.maPages.splice(nPgNum, 1);
    if (!pPg) return;
    this.maPages.splice(Math.min(nNewPos, this.maPages.length), 0, pPg);
    this.SetChanged();
  }
  InsertMasterPage(pPage: SdPage, nPos = 0xffff): void {
    if (nPos > this.maMasterPages.length) nPos = this.maMasterPages.length;
    this.maMasterPages.splice(nPos, 0, pPage);
    // new master page created, add its style family
    if (pPage.IsMasterPage() && pPage.GetPageKind() === PageKind.Standard) this.mxStyleSheetPool.CreateLayoutStyleSheets(pPage.GetName());
    this.SetChanged();
  }
  RemoveMasterPage(nPgNum: number): SdPage | null {
    const [pPage] = this.maMasterPages.splice(nPgNum, 1);
    this.SetChanged();
    return pPage ?? null;
  }

  /** Number of pages that reference a master page (drawdoc4.cxx) */
  GetMasterPageUserCount(pMaster: SdPage): number {
    return this.maPages.filter((pPage) => pPage.TRG_HasMasterPage() && pPage.TRG_GetMasterPage() === pMaster).length;
  }

  // --- DrawPageListWatcher: the pages of a kind ---

  private pagesOf(aList: SdPage[], ePgKind: PageKind): SdPage[] { return aList.filter((p) => p.GetPageKind() === ePgKind); }
  GetSdPage(nPgNum: number, ePgKind: PageKind): SdPage | null { return this.pagesOf(this.maPages, ePgKind)[nPgNum] ?? null; }
  GetSdPageCount(ePgKind: PageKind): number { return this.pagesOf(this.maPages, ePgKind).length; }
  GetMasterSdPage(nPgNum: number, ePgKind: PageKind): SdPage | null { return this.pagesOf(this.maMasterPages, ePgKind)[nPgNum] ?? null; }
  GetMasterSdPageCount(ePgKind: PageKind): number { return this.pagesOf(this.maMasterPages, ePgKind).length; }
  /** The slides shown in the slide show (not excluded). */
  GetActiveSdPageCount(): number { return this.pagesOf(this.maPages, PageKind.Standard).filter((p) => !p.IsExcluded()).length; }

  /**
   * The number of the page (or master page, rbIsMasterPage.value set) named rPgName; -1
   * (SDRPAGE_NOTFOUND) if there is none.
   */
  GetPageByName(rPgName: string, rbIsMasterPage: { value: boolean } = { value: false }): number {
    let nPage = 0;
    const nMaxPages = this.GetPageCount();
    let nPageNum = -1;
    rbIsMasterPage.value = false;
    // Search all regular pages and all notes pages (handout pages are
    // ignored)
    while (nPage < nMaxPages && nPageNum === -1) {
      const pPage = this.GetPage(nPage);
      if (pPage && pPage.GetPageKind() !== PageKind.Handout && pPage.GetName() === rPgName) nPageNum = nPage;
      nPage++;
    }
    // Search all master pages when not found among non-master pages
    const nMaxMasterPages = this.GetMasterPageCount();
    nPage = 0;
    while (nPage < nMaxMasterPages && nPageNum === -1) {
      const pPage = this.GetMasterPage(nPage);
      if (pPage && pPage.GetName() === rPgName) {
        nPageNum = nPage;
        rbIsMasterPage.value = true;
      }
      nPage++;
    }
    return nPageNum;
  }

  AllocSdPage(bMasterPage: boolean): SdPage { return new SdPage(this, bMasterPage); }

  /** If no page exists yet in the model, (File -> New), insert a page */
  CreateFirstPages(pRefDocument: SdDrawDocument | null = null): void {
    const nPageCount = this.GetPageCount();
    if (nPageCount > 1) return;

    // #i57181# Paper size depends on Language, like in Writer
    const aDefSize = DEFAULT_PAPER.clone();

    // Insert handout page
    const pHandoutPage = this.AllocSdPage(false);
    let pRefPage: SdPage | null = null;
    if (pRefDocument) pRefPage = pRefDocument.GetSdPage(0, PageKind.Handout);
    if (pRefPage) {
      pHandoutPage.SetSize(pRefPage.GetSize());
      pHandoutPage.SetBorder(pRefPage.GetLeftBorder(), pRefPage.GetUpperBorder(), pRefPage.GetRightBorder(), pRefPage.GetLowerBorder());
    } else {
      pHandoutPage.SetSize(aDefSize);
      pHandoutPage.SetBorder(0, 0, 0, 0);
    }
    pHandoutPage.SetPageKind(PageKind.Handout);
    pHandoutPage.SetName(SdResId(STR_HANDOUT));
    this.InsertPage(pHandoutPage, 0);

    // Insert master page and register this with the handout page
    const pHandoutMPage = this.AllocSdPage(true);
    pHandoutMPage.SetSize(pHandoutPage.GetSize());
    pHandoutMPage.SetPageKind(PageKind.Handout);
    pHandoutMPage.SetBorder(pHandoutPage.GetLeftBorder(), pHandoutPage.GetUpperBorder(), pHandoutPage.GetRightBorder(), pHandoutPage.GetLowerBorder());
    this.InsertMasterPage(pHandoutMPage, 0);
    pHandoutPage.TRG_SetMasterPage(pHandoutMPage);

    // Insert page
    // If nPageCount==1 is, the model for the clipboard was created, thus a
    // default page must already exist
    let pPage: SdPage;
    let bClipboard = false;
    if (pRefDocument) pRefPage = pRefDocument.GetSdPage(0, PageKind.Standard);
    if (nPageCount === 0) {
      pPage = this.AllocSdPage(false);
      if (pRefPage) {
        pPage.SetSize(pRefPage.GetSize());
        pPage.SetBorder(pRefPage.GetLeftBorder(), pRefPage.GetUpperBorder(), pRefPage.GetRightBorder(), pRefPage.GetLowerBorder());
      } else if (this.meDocType === DocumentType.Draw) {
        // Draw: always use default size with margins
        pPage.SetSize(aDefSize);
        // The printer is not available.  Use a border of 10mm on each side instead.
        pPage.SetBorder(1000, 1000, 1000, 1000);
      } else {
        // Impress: always use screen format, landscape.
        const aSz = PAPER_SCREEN_16_9;
        pPage.SetSize(new Size(aSz.Height(), aSz.Width()));
        pPage.SetBorder(0, 0, 0, 0);
      }
      this.InsertPage(pPage, 1);
    } else {
      bClipboard = true;
      pPage = this.GetPage(1)!;
    }

    // Insert master page, then register this with the page
    const pMPage = this.AllocSdPage(true);
    pMPage.SetSize(pPage.GetSize());
    pMPage.SetBorder(pPage.GetLeftBorder(), pPage.GetUpperBorder(), pPage.GetRightBorder(), pPage.GetLowerBorder());
    this.InsertMasterPage(pMPage, 1);
    pPage.TRG_SetMasterPage(pMPage);
    if (bClipboard) pMPage.SetLayoutName(pPage.GetLayoutName());

    // Insert notes page
    const pNotesPage = this.AllocSdPage(false);
    if (pRefDocument) pRefPage = pRefDocument.GetSdPage(0, PageKind.Notes);
    if (pRefPage) {
      pNotesPage.SetSize(pRefPage.GetSize());
      pNotesPage.SetBorder(pRefPage.GetLeftBorder(), pRefPage.GetUpperBorder(), pRefPage.GetRightBorder(), pRefPage.GetLowerBorder());
    } else {
      // Always use portrait format
      if (aDefSize.Height() >= aDefSize.Width()) pNotesPage.SetSize(aDefSize);
      else pNotesPage.SetSize(new Size(aDefSize.Height(), aDefSize.Width()));
      pNotesPage.SetBorder(0, 0, 0, 0);
    }
    pNotesPage.SetPageKind(PageKind.Notes);
    this.InsertPage(pNotesPage, 2);
    if (bClipboard) pNotesPage.SetLayoutName(pPage.GetLayoutName());

    // Insert master page, then register this with the notes page
    const pNotesMPage = this.AllocSdPage(true);
    pNotesMPage.SetSize(pNotesPage.GetSize());
    pNotesMPage.SetPageKind(PageKind.Notes);
    pNotesMPage.SetBorder(pNotesPage.GetLeftBorder(), pNotesPage.GetUpperBorder(), pNotesPage.GetRightBorder(), pNotesPage.GetLowerBorder());
    this.InsertMasterPage(pNotesMPage, 2);
    pNotesPage.TRG_SetMasterPage(pNotesMPage);
    if (bClipboard) pNotesMPage.SetLayoutName(pPage.GetLayoutName());

    if (!pRefPage && this.meDocType !== DocumentType.Draw) pPage.SetAutoLayout(AutoLayout.AUTOLAYOUT_TITLE, true, true);
    // (mpWorkStartupTimer: the work startup is done at once)
    this.StopWorkStartupDelay();
  }

  /** StopWorkStartupDelay with WorkStartupHdl: the first pages get their AutoLayouts. */
  StopWorkStartupDelay(): void {
    const pHandoutMPage = this.GetMasterSdPage(0, PageKind.Handout);
    if (pHandoutMPage && pHandoutMPage.GetAutoLayout() === AutoLayout.AUTOLAYOUT_NONE) {
      // No AutoLayout yet -> initialize
      pHandoutMPage.SetAutoLayout(AutoLayout.AUTOLAYOUT_HANDOUT6, true, true);
    }
    const pPage = this.GetSdPage(0, PageKind.Standard);
    if (pPage && pPage.GetAutoLayout() === AutoLayout.AUTOLAYOUT_NONE) {
      // No AutoLayout yet -> initialize
      pPage.SetAutoLayout(AutoLayout.AUTOLAYOUT_NONE, true, true);
    }
    const pNotesPage = this.GetSdPage(0, PageKind.Notes);
    if (pNotesPage && pNotesPage.GetAutoLayout() === AutoLayout.AUTOLAYOUT_NONE) {
      // No AutoLayout yet -> initialize
      pNotesPage.SetAutoLayout(AutoLayout.AUTOLAYOUT_NOTES, true, true);
    }
  }

  // --- page selection ---

  /** Select pages */
  SetSelected(pPage: SdPage, bSelect: boolean): void {
    const ePageKind = pPage.GetPageKind();
    if (ePageKind === PageKind.Standard) {
      pPage.SetSelected(bSelect);
      const nDestPageNum = pPage.GetPageNum() + 1;
      const pNotesPage = nDestPageNum < this.GetPageCount() ? this.GetPage(nDestPageNum) : null;
      if (pNotesPage && pNotesPage.GetPageKind() === PageKind.Notes) pNotesPage.SetSelected(bSelect);
    } else if (ePageKind === PageKind.Notes) {
      pPage.SetSelected(bSelect);
      const pStandardPage = this.GetPage(pPage.GetPageNum() - 1);
      if (pStandardPage && pStandardPage.GetPageKind() === PageKind.Standard) pStandardPage.SetSelected(bSelect);
    }
  }

  UnselectAllPages(): void {
    const nNoOfPages = this.GetSdPageCount(PageKind.Standard);
    for (let nPage = 0; nPage < nNoOfPages; ++nPage) this.GetSdPage(nPage, PageKind.Standard)!.SetSelected(false);
  }

  MoveSelectedPages(nTargetPage: number): boolean {
    const nNoOfPages = this.GetSdPageCount(PageKind.Standard);
    const aPageList: SdPage[] = [];
    for (let nPage = 0; nPage < nNoOfPages; nPage++) {
      const pPage = this.GetSdPage(nPage, PageKind.Standard)!;
      if (pPage.IsSelected()) aPageList.push(pPage);
    }
    return this.MovePages(nTargetPage, aPageList);
  }

  /**
   * + Move selected pages after said page
   *   (nTargetPage = -1  --> move before first page)
   * + Returns true when the page has been moved
   */
  MovePages(nTargetPage: number, rSelectedPages: readonly SdPage[]): boolean {
    let pPage: SdPage | null = null;
    let nPage: number;
    let bSomethingHappened = false;
    const bUndo = this.IsUndoEnabled();
    if (bUndo) this.BegUndo(SdResId(STR_UNDO_MOVEPAGES));

    // If necessary, look backwards, until we find a page that wasn't selected
    nPage = nTargetPage;
    if (nPage !== -1) {
      pPage = this.GetSdPage(nPage, PageKind.Standard)!;
      while (nPage > 0 && pPage.IsSelected()) {
        nPage--;
        pPage = this.GetSdPage(nPage, PageKind.Standard)!;
      }
      if (pPage.IsSelected()) nPage = -1;
    }

    // Insert before the first page
    if (nPage === -1) {
      for (const p of [...rSelectedPages].reverse()) {
        nPage = p.GetPageNum();
        if (nPage !== 0) {
          this.MovePage(nPage, 1);
          this.MovePage(nPage + 1, 2);
          bSomethingHappened = true;
        }
      }
    } else {
      // Insert after <nPage>
      nTargetPage = 2 * nPage + 1; // PageKind::Standard --> absolute
      for (const rpPage of rSelectedPages) {
        nPage = rpPage.GetPageNum();
        if (nPage > nTargetPage) {
          nTargetPage += 2; // Insert _after_ the page
          if (nPage !== nTargetPage) {
            this.MovePage(nPage, nTargetPage);
            this.MovePage(nPage + 1, nTargetPage + 1);
            bSomethingHappened = true;
          }
        } else {
          if (nPage !== nTargetPage) {
            this.MovePage(nPage + 1, nTargetPage + 1);
            this.MovePage(nPage, nTargetPage);
            bSomethingHappened = true;
          }
        }
        nTargetPage = rpPage.GetPageNum();
      }
    }

    if (bUndo) this.EndUndo();
    return bSomethingHappened;
  }

  // --- new and duplicated slides ---

  CreatePage(pActualPage: SdPage, ePageKind: PageKind, sStandardPageName: string, sNotesPageName: string,
    eStandardLayout: AutoLayout, eNotesLayout: AutoLayout, bIsPageBack: boolean, bIsPageObj: boolean, nInsertPosition = -1): number {
    let pPreviousStandardPage: SdPage;
    let pPreviousNotesPage: SdPage;

    // From the given page determine the standard page and notes page of which
    // to take the layout and the position where to insert the new pages.
    if (ePageKind === PageKind.Notes) {
      pPreviousNotesPage = pActualPage;
      const nNotesPageNum = pPreviousNotesPage.GetPageNum() + 2;
      pPreviousStandardPage = this.GetPage(nNotesPageNum - 3)!;
      eStandardLayout = pPreviousStandardPage.GetAutoLayout();
    } else {
      pPreviousStandardPage = pActualPage;
      const nStandardPageNum = pPreviousStandardPage.GetPageNum() + 2;
      pPreviousNotesPage = this.GetPage(nStandardPageNum - 1)!;
      eNotesLayout = pPreviousNotesPage.GetAutoLayout();
    }

    // Create new standard page and set it up
    const pStandardPage = this.AllocSdPage(false);
    // Set the size here since else the presobj autolayout will be wrong.
    pStandardPage.SetSize(pPreviousStandardPage.GetSize());
    pStandardPage.SetBorder(pPreviousStandardPage.GetLeftBorder(), pPreviousStandardPage.GetUpperBorder(), pPreviousStandardPage.GetRightBorder(), pPreviousStandardPage.GetLowerBorder());
    // Use master page of current page.
    pStandardPage.TRG_SetMasterPage(pPreviousStandardPage.TRG_GetMasterPage());
    // User layout of current standard page
    pStandardPage.SetLayoutName(pPreviousStandardPage.GetLayoutName());
    pStandardPage.SetAutoLayout(eStandardLayout, true);
    pStandardPage.setHeaderFooterSettings(pPreviousStandardPage.getHeaderFooterSettings());

    // Create new notes page and set it up
    const pNotesPage = this.AllocSdPage(false);
    pNotesPage.SetPageKind(PageKind.Notes);
    // Use master page of current page
    pNotesPage.TRG_SetMasterPage(pPreviousNotesPage.TRG_GetMasterPage());
    // Use layout of current notes page
    pNotesPage.SetLayoutName(pPreviousNotesPage.GetLayoutName());
    pNotesPage.SetAutoLayout(eNotesLayout, true);
    pNotesPage.setHeaderFooterSettings(pPreviousNotesPage.getHeaderFooterSettings());

    return this.InsertPageSet(pActualPage, ePageKind, sStandardPageName, sNotesPageName, bIsPageBack, bIsPageObj, pStandardPage, pNotesPage, nInsertPosition);
  }

  /** The size and borders of all pages of a kind and their masters (rNewSize.Width() <= 0: the size stays; a border < 0 stays). */
  AdaptPageSizeForAllPages(rNewSize: Size, ePageKind: PageKind, nLeft: number, nRight: number, nUpper: number, nLower: number, bScaleAll: boolean): void {
    const adapt = (pPage: SdPage): void => {
      if (rNewSize.Width() > 0 || nLeft >= 0 || nRight >= 0 || nUpper >= 0 || nLower >= 0) {
        pPage.ScaleObjects(rNewSize, { nLeft, nRight, nUpper, nLower }, bScaleAll);
        if (rNewSize.Width() > 0) pPage.SetSize(rNewSize);
      }
      if (nLeft >= 0 || nRight >= 0 || nUpper >= 0 || nLower >= 0) pPage.SetBorder(nLeft, nUpper, nRight, nLower);
    };

    // first, handle all master pages
    for (let i = 0; i < this.GetMasterSdPageCount(ePageKind); i++) {
      const pPage = this.GetMasterSdPage(i, ePageKind)!;
      adapt(pPage);
      if (ePageKind === PageKind.Standard) this.GetMasterSdPage(i, PageKind.Notes)?.CreateTitleAndLayout();
      pPage.CreateTitleAndLayout();
    }

    // then, handle all pages
    for (let i = 0; i < this.GetSdPageCount(ePageKind); i++) {
      const pPage = this.GetSdPage(i, ePageKind)!;
      adapt(pPage);
      if (ePageKind === PageKind.Standard) {
        const pNotesPage = this.GetSdPage(i, PageKind.Notes);
        pNotesPage?.SetAutoLayout(pNotesPage.GetAutoLayout());
      }
      pPage.SetAutoLayout(pPage.GetAutoLayout());
    }
  }

  /** The slide nPageNum (of the standard pages) duplicated after it. */
  DuplicatePage(nPageNum: number): number {
    const ePageKind = PageKind.Standard;
    // Get current page
    const pActualPage = this.GetSdPage(nPageNum, ePageKind)!;
    return this.DuplicatePageOf(pActualPage, ePageKind,
      // No names for the new slides
      '', '', pActualPage.IsMasterBackgroundVisible(), pActualPage.IsMasterObjectsVisible(), -1);
  }

  /** DuplicatePage(SdPage*, PageKind, ...) */
  DuplicatePageOf(pActualPage: SdPage, ePageKind: PageKind, sStandardPageName: string, sNotesPageName: string, bIsPageBack: boolean, bIsPageObj: boolean, nInsertPosition = -1): number {
    let pPreviousStandardPage: SdPage;
    let pPreviousNotesPage: SdPage;
    // From the given page determine the standard page and the notes page of which to make copies.
    if (ePageKind === PageKind.Notes) {
      pPreviousNotesPage = pActualPage;
      const nNotesPageNum = pPreviousNotesPage.GetPageNum() + 2;
      pPreviousStandardPage = this.GetPage(nNotesPageNum - 3)!;
    } else {
      pPreviousStandardPage = pActualPage;
      const nStandardPageNum = pPreviousStandardPage.GetPageNum() + 2;
      pPreviousNotesPage = this.GetPage(nStandardPageNum - 1)!;
    }
    // Create duplicates of a standard page and the associated notes page
    const pStandardPage = pPreviousStandardPage.CloneSdrPage(this);
    const pNotesPage = pPreviousNotesPage.CloneSdrPage(this);
    return this.InsertPageSet(pActualPage, ePageKind, sStandardPageName, sNotesPageName, bIsPageBack, bIsPageObj, pStandardPage, pNotesPage, nInsertPosition);
  }

  InsertPageSet(pActualPage: SdPage, ePageKind: PageKind, sStandardPageName: string, sNotesPageName: string,
    bIsPageBack: boolean, bIsPageObj: boolean, pStandardPage: SdPage, pNotesPage: SdPage, nInsertPosition = -1): number {
    let pPreviousStandardPage: SdPage;
    let pPreviousNotesPage: SdPage;
    let nStandardPageNum: number;
    let aNotesPageName = sNotesPageName;

    // Gather some information about the standard page and the notes page
    // that are to be inserted. This makes sure that there is always one
    // standard page followed by one notes page.
    if (ePageKind === PageKind.Notes) {
      pPreviousNotesPage = pActualPage;
      const nNotesPageNum = pPreviousNotesPage.GetPageNum() + 2;
      pPreviousStandardPage = this.GetPage(nNotesPageNum - 3)!;
      nStandardPageNum = nNotesPageNum - 1;
    } else {
      pPreviousStandardPage = pActualPage;
      nStandardPageNum = pPreviousStandardPage.GetPageNum() + 2;
      pPreviousNotesPage = this.GetPage(nStandardPageNum - 1)!;
      aNotesPageName = sStandardPageName;
    }

    if (nInsertPosition < 0) nInsertPosition = nStandardPageNum;

    // Set up and insert the standard page
    this.SetupNewPage(pPreviousStandardPage, pStandardPage, sStandardPageName, nInsertPosition, bIsPageBack, bIsPageObj);

    // Set up and insert the notes page
    pNotesPage.SetPageKind(PageKind.Notes);
    this.SetupNewPage(pPreviousNotesPage, pNotesPage, aNotesPageName, nInsertPosition + 1, bIsPageBack, bIsPageObj);

    // Return an index that allows the caller to access the newly inserted
    // pages by using GetSdPage()
    return Math.trunc(pStandardPage.GetPageNum() / 2);
  }

  SetupNewPage(pPreviousPage: SdPage | null, pPage: SdPage, sPageName: string, nInsertionPoint: number, bIsPageBack: boolean, bIsPageObj: boolean): void {
    if (pPreviousPage) {
      pPage.SetSize(pPreviousPage.GetSize());
      pPage.SetBorder(pPreviousPage.GetLeftBorder(), pPreviousPage.GetUpperBorder(), pPreviousPage.GetRightBorder(), pPreviousPage.GetLowerBorder());
    }
    pPage.SetName(sPageName);
    this.InsertPage(pPage, nInsertionPoint);
    if (pPreviousPage) {
      // (TRG_SetMasterPageVisibleLayers: the master page's background and background objects)
      pPage.SetMasterBackgroundVisible(bIsPageBack);
      pPage.SetMasterObjectsVisible(bIsPageObj);
    }
  }

  // --- changes and undo (SdrModel) ---

  /** SdrModel::SetChanged: the model was changed. */
  SetChanged(): void { if (!this.mnUndoLevel) this.Broadcast(); }
  private Broadcast(): void { for (const f of [...this.maChangeListeners]) f(); }
  AddChangeListener(f: () => void): () => void {
    this.maChangeListeners.push(f);
    return () => { this.maChangeListeners = this.maChangeListeners.filter((g) => g !== f); };
  }

  SetUndoManager(pUndoManager: SfxUndoManager | null): void { this.mpUndoManager = pUndoManager; }
  GetUndoManager(): SfxUndoManager | null { return this.mpUndoManager; }
  IsUndoEnabled(): boolean { return !!this.mpUndoManager && this.mpUndoManager.IsUndoEnabled() && !this.mpUndoManager.IsDoing(); }

  /** SdrModel::BegUndo: changes until the matching EndUndo are one undo action. */
  BegUndo(rComment = ''): void {
    if (this.mnUndoLevel++ === 0) {
      this.maUndoBefore = this.CaptureState();
      this.maUndoComment = rComment;
    }
  }

  /** SdrModel::EndUndo: the action is added if anything changed (merged into the one before it with the same nMergeId); the change is broadcast. */
  EndUndo(nMergeId = 0): void {
    if (this.mnUndoLevel === 0) return;
    if (--this.mnUndoLevel > 0) return;
    const aBefore = this.maUndoBefore!;
    this.maUndoBefore = null;
    if (this.IsUndoEnabled()) {
      const aAfter = this.CaptureState();
      this.mpUndoManager!.AddUndoAction(new SdUndoModelState(this, aBefore, aAfter, this.maUndoComment, nMergeId), nMergeId !== 0);
    }
    this.Broadcast();
  }

  /** A snapshot of the pages, master pages and styles (copies, which the model never shares). */
  CaptureState(): SdModelState {
    const aMap = new Map<SdPage, SdPage>();
    const aMasterPages = this.maMasterPages.map((p) => { const n = p.CloneSdrPage(this); aMap.set(p, n); return n; });
    const aPages = this.maPages.map((p) => { const n = p.CloneSdrPage(this); n.mnPageId = p.mnPageId; n.ReplaceMasterPage(aMap); return n; });
    return { aPages, aMasterPages, xPool: this.mxStyleSheetPool.Clone() };
  }

  /** Puts a snapshot in place (copied again, so that the snapshot stays as it is). */
  RestoreState(r: SdModelState): void {
    const aMap = new Map<SdPage, SdPage>();
    this.maMasterPages = r.aMasterPages.map((p) => { const n = p.CloneSdrPage(this); aMap.set(p, n); return n; });
    this.maPages = r.aPages.map((p) => { const n = p.CloneSdrPage(this); n.mnPageId = p.mnPageId; n.ReplaceMasterPage(aMap); return n; });
    this.mxStyleSheetPool = r.xPool.Clone();
    this.Broadcast();
  }
}
