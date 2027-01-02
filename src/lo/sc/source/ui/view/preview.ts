// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/preview.hxx reduced
// @upstream sc/source/ui/view/preview.cxx reduced
// ScPreview: the print preview's window. It counts the pages of the selected sheets, paints the
// current one through ScPrintFunc, and lets the margins, the header and footer height and the
// column widths be dragged (Margins).
// Reduced: positions on the page are in twips, where upstream has 1/100 mm; the offset is the
// page's position at the window's origin. Scrolling repaints the window. The lines upstream inverts
// (DrawInvert) are drawn with each paint, the dragged one from aButtonDownChangePoint. A margin
// cannot be dragged past the opposite one, which upstream only checks for left and right. Left out:
// the drawing view and form controls, the accessibility's data, keys and the context menu (the
// window's owner handles them) and the date and time kept for the fields.
import { ScAddress, ScRange, type SCCOL, type SCTAB } from '../../../inc/address.ts';
import { GetPrintOptions } from '../../../inc/printopt.ts';
import type { ScItemSet } from '../../../inc/scitems.ts';
import { ScSizeMode } from '../../../inc/global.ts';
import { SfxStyleFamily, type ScStyleSheet } from '../../../inc/stlsheet.ts';
import type { SdrGraphic } from '../../../../svx/source/svdraw/svdobj.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import type { ScRenderContext } from './output.ts';
import { PageRange, ScPrintFunc, ScPrintState } from './printfun.ts';
import { ScPreviewLocationData } from './prevloc.ts';

const SC_PREVIEW_SHADOWSIZE = 2;
/** ScGlobal::nScreenPPTX and nScreenPPTY: the pixels of a twip at 100%. */
const PPT = 1 / 15;
const MINZOOM = 20, MAXZOOM = 400;

export type PointerStyle = 'Arrow' | 'HSizeBar' | 'VSizeBar' | 'HSplit';
interface Point { X: number; Y: number }

/** What painting the preview needs from the window: its colours, texts and images. */
export interface ScPreviewPaintOptions {
  /** svtools::APPBACKGROUND */
  aBackColor: string;
  /** svtools::FONTCOLOR: the page's border and shadow */
  aBorderColor: string;
  /** STR_PRINT_PREVIEW_NODATA and STR_PRINT_PREVIEW_EMPTY_RANGE */
  aNoData: string;
  aEmptyRange: string;
  /** The device's pixels in one of the window's. */
  nPixelRatio: number;
  fnGraphic?: (g: SdrGraphic) => CanvasImageSource | null;
  fnIconSet?: (sName: string) => CanvasImageSource | null;
}

function lcl_GetDisplayStart(nTab: SCTAB, pDoc: ScDocument, nPages: readonly number[]): number {
  let nDisplayStart = 0;
  for (let i = 0; i < nTab; i++) {
    if (pDoc.NeedPageResetAfterTab(i)) nDisplayStart = 0;
    else nDisplayStart += nPages[i]!;
  }
  return nDisplayStart;
}

function lcl_GetPageStyle(pDoc: ScDocument, nTab: SCTAB): ScStyleSheet | null {
  return pDoc.GetStyleSheetPool().Find(pDoc.GetPageStyle(nTab), SfxStyleFamily.Page);
}

function lcl_GetDocPageSize(pDoc: ScDocument, nTab: SCTAB): { Width: number; Height: number } {
  const aSize = lcl_GetPageStyle(pDoc, nTab)?.GetItem('ATTR_PAGE_SIZE');
  return { Width: aSize?.nWidth ?? 0, Height: aSize?.nHeight ?? 0 };
}

export class ScPreview {
  private nPageNo = 0; // page in the document
  private nZoom = 100;
  private nTabCount = 0;
  private nTabsTested = 0; // for how many tables nPages is set
  private nPages: number[] = [];
  private nFirstAttr: number[] = [];
  private nTab: SCTAB = 0; // current table
  private nTabStart = 0; // first page of this table
  private nDisplayStart = 0; // same, relative to beginning of page numbers
  private aState = new ScPrintState();
  private nTotalPages = 0;
  private readonly pDocShell: ScDocShell;
  /** Invalidate: the window needs painting. */
  private readonly Invalidate: () => void;

  private bValid = false; // the following values are set
  private bStateValid = false;
  private bLocationValid = false;
  private mbHasEmptyRangeTable = false;
  private pLocationData: ScPreviewLocationData | null = null;

  private aOffset: Point = { X: 0, Y: 0 };
  private aWinSize = { Width: 0, Height: 0 };
  private maSelectedTabs = new Set<SCTAB>();

  // --- the margins' lines and what is dragged ---
  private bPageMargin = false;
  private ePointer: PointerStyle = 'Arrow';
  private aButtonDownChangePoint: Point = { X: 0, Y: 0 };
  private aButtonDownPt: Point = { X: 0, Y: 0 };
  private aButtonUpPt: Point = { X: 0, Y: 0 };
  private bLeftRulerMove = false;
  private bRightRulerMove = false;
  private bTopRulerMove = false;
  private bBottomRulerMove = false;
  private bHeaderRulerMove = false;
  private bFooterRulerMove = false;
  private bLeftRulerChange = false;
  private bRightRulerChange = false;
  private bTopRulerChange = false;
  private bBottomRulerChange = false;
  private bHeaderRulerChange = false;
  private bFooterRulerChange = false;
  private bColRulerMove = false;
  private aPageArea: ScRange | null = null;
  private mvRight: number[] = [];
  private nLeftPosition = 0;
  private mnScale = 0;
  private nColNumberButtonDown: SCCOL = 0;
  /** The positions of the lines on the page (from its left and top edge), set by DoPrint. */
  private aLines: { nLeft: number; nRight: number; nTop: number; nBottom: number; nHeader: number | null; nFooter: number | null } | null = null;

  constructor(pDocSh: ScDocShell, fnInvalidate: () => void) {
    this.pDocShell = pDocSh;
    this.Invalidate = fnInvalidate;
  }

  private GetDocument(): ScDocument { return this.pDocShell.GetDocument(); }

  // --- logic and pixels: twips of the page from the window's origin ---

  private LogicToPixel(n: number): number { return (n * PPT * this.nZoom) / 100; }
  private PixelToLogic(n: number): number { return (n * 100) / (PPT * this.nZoom); }
  private PointToLogic(rPosPixel: Point): Point { return { X: this.PixelToLogic(rPosPixel.X), Y: this.PixelToLogic(rPosPixel.Y) }; }

  /** The window's size in pixels. */
  SetOutputSizePixel(nWidth: number, nHeight: number): void { this.aWinSize = { Width: nWidth, Height: nHeight }; this.bLocationValid = false; }
  /** The window's size in twips of the page. */
  GetOutputSize(): { Width: number; Height: number } { return { Width: this.PixelToLogic(this.aWinSize.Width), Height: this.PixelToLogic(this.aWinSize.Height) }; }

  // --- pages ---

  private TestLastPage(): void {
    if (this.nPageNo < this.nTotalPages) return;

    if (this.nTotalPages) {
      this.nPageNo = this.nTotalPages - 1;
      this.nTab = this.nPages.length - 1;
      while (this.nTab > 0 && !this.nPages[this.nTab]) --this.nTab; // not the last empty Table
      this.nTabStart = 0;
      for (let i = 0; i < this.nTab; i++) this.nTabStart += this.nPages[i]!;

      this.nDisplayStart = lcl_GetDisplayStart(this.nTab, this.GetDocument(), this.nPages);
    } else { // empty Document
      this.nTab = 0;
      this.nPageNo = this.nTabStart = this.nDisplayStart = 0;
      this.aState = new ScPrintState();
    }
  }

  private CalcPages(): void {
    const rDoc = this.GetDocument();
    this.nTabCount = rDoc.GetTableCount();

    if (!this.maSelectedTabs.size) this.maSelectedTabs.add(0);

    let nStart = this.nTabsTested;
    if (!this.bValid) {
      nStart = 0;
      this.nTotalPages = 0;
      this.nTabsTested = 0;
      this.nPages.length = Math.min(this.nPages.length, this.nTabCount); // sheets deleted meanwhile
      this.nFirstAttr.length = Math.min(this.nFirstAttr.length, this.nTabCount);
      this.mbHasEmptyRangeTable = false;
    }

    //  PrintOptions is passed to PrintFunc for SkipEmpty flag,
    //  but always all sheets are used (there is no selected sheet)
    const aOptions = GetPrintOptions();

    let bState = false;
    for (let i = nStart; i < this.nTabCount; i++) {
      if (!aOptions.GetAllSheets() && !this.maSelectedTabs.has(i)) {
        this.nPages[i] = 0;
        this.nFirstAttr[i] = 1;
        continue;
      }

      const nAttrPage = i > 0 ? this.nFirstAttr[i - 1]! : 1;

      const nThisStart = this.nTotalPages;
      const aPrintFunc = new ScPrintFunc(null, this.pDocShell, i, nAttrPage, 0, null, aOptions);
      const nThisTab = aPrintFunc.GetTotalPages();
      if (!aPrintFunc.HasPrintRange()) this.mbHasEmptyRangeTable = true;

      this.nPages[i] = nThisTab;
      this.nTotalPages += nThisTab;
      this.nFirstAttr[i] = aPrintFunc.GetFirstPageNo(); // to keep or from template

      if (this.nPageNo >= nThisStart && this.nPageNo < this.nTotalPages) {
        this.nTab = i;
        this.nTabStart = nThisStart;

        this.aState = aPrintFunc.GetPrintState();
        bState = true;
      }
    }

    this.nDisplayStart = lcl_GetDisplayStart(Math.min(this.nTab, this.nTabCount - 1), rDoc, this.nPages);

    if (this.nTabCount > this.nTabsTested) this.nTabsTested = this.nTabCount;

    this.TestLastPage();

    this.aState.nDocPages = this.nTotalPages;

    this.bValid = true;
    // (upstream takes the state as valid also when TestLastPage went to another sheet)
    this.bStateValid = bState;
  }

  private RecalcPages(): void { // only nPageNo is changed
    if (!this.bValid) return; // then CalcPages is called

    const nOldTab = this.nTab;

    let nPartPages = 0;
    for (let i = 0; i < this.nTabsTested && this.nTab < this.nPages.length; i++) {
      const nThisStart = nPartPages;
      nPartPages += this.nPages[i]!;

      if (this.nPageNo >= nThisStart && this.nPageNo < nPartPages) {
        this.nTab = i;
        this.nTabStart = nThisStart;
      }
    }

    this.nDisplayStart = lcl_GetDisplayStart(this.nTab, this.GetDocument(), this.nPages);

    this.TestLastPage(); // to test, if after last page

    if (this.nTab !== nOldTab) this.bStateValid = false;
  }

  private Validate(): void {
    if (this.bValid) return;
    this.CalcPages();
    this.RecalcPages();
  }

  /** ScPreview::SetSelectedTabs: the sheets to show, those selected in the view. */
  SetSelectedTabs(rTabs: Iterable<SCTAB>): void { this.maSelectedTabs = new Set(rTabs); this.bValid = false; }

  GetPageNo(): number { this.Validate(); return this.nPageNo; }
  GetTotalPages(): number { this.Validate(); return this.nTotalPages; }
  GetTab(): SCTAB { this.Validate(); return this.nTab; }
  GetZoom(): number { return this.nZoom; }
  GetOffset(): Point { return this.aOffset; }
  /** The current sheet's page size in twips. */
  GetPageSize(): { Width: number; Height: number } { return lcl_GetDocPageSize(this.GetDocument(), this.GetTab()); }

  /** "Page 1 / 3" */
  GetPosString(aStrPage: string): string {
    this.Validate();
    return `${aStrPage} ${this.nPageNo + 1} / ${this.nTotalPages}`;
  }

  SetPageNo(nPage: number): void {
    this.nPageNo = nPage;
    this.RecalcPages();
    this.bLocationValid = false;
    this.Invalidate();
  }

  GetFirstPage(nTabP: SCTAB): number {
    const nDocTabCount = this.GetDocument().GetTableCount();
    if (nTabP >= nDocTabCount) nTabP = nDocTabCount - 1;

    let nPage = 0;
    if (nTabP > 0) {
      this.CalcPages();

      for (let i = 0; i < nTabP; i++) nPage += this.nPages[i]!;

      // An empty Table on the previous Page
      if (this.nPages[nTabP] === 0 && nPage > 0) --nPage;
    }

    return nPage;
  }

  /** The document changed: count the pages again. */
  DataChanged(): void {
    this.bValid = false;
    this.bLocationValid = false;
    this.Invalidate();
  }

  // --- zoom and offset ---

  SetZoom(nNewZoom: number): void {
    if (nNewZoom < MINZOOM) nNewZoom = MINZOOM;
    if (nNewZoom > MAXZOOM) nNewZoom = MAXZOOM;
    if (nNewZoom === this.nZoom) return;

    this.nZoom = nNewZoom;

    this.bLocationValid = false;
    this.Invalidate();
  }

  GetOptimalZoom(bWidthOnly: boolean): number {
    //  desired margin is 0.25cm in default MapMode (like Writer),
    //  but some additional margin is introduced by integer scale values
    //  -> add only 0.10cm, so there is some margin in all cases.
    const nMarginSize = (1440 / 25.4) * PPT;
    const nWinWidth = this.aWinSize.Width - 2 * nMarginSize, nWinHeight = this.aWinSize.Height - 2 * nMarginSize;

    const aLocalPageSize = this.GetPageSize();
    if (aLocalPageSize.Width && aLocalPageSize.Height) {
      const nZoomX = Math.trunc((nWinWidth * 100) / (aLocalPageSize.Width * PPT));
      const nZoomY = Math.trunc((nWinHeight * 100) / (aLocalPageSize.Height * PPT));

      let nOptimal = nZoomX;
      if (!bWidthOnly && nZoomY < nOptimal) nOptimal = nZoomY;

      if (nOptimal < MINZOOM) nOptimal = MINZOOM;
      if (nOptimal > MAXZOOM) nOptimal = MAXZOOM;

      return nOptimal;
    } else return this.nZoom;
  }

  SetXOffset(nX: number): void {
    if (this.aOffset.X === nX) return;
    this.aOffset = { X: nX, Y: this.aOffset.Y };
    this.bLocationValid = false;
    this.Invalidate();
  }

  SetYOffset(nY: number): void {
    if (this.aOffset.Y === nY) return;
    this.aOffset = { X: this.aOffset.X, Y: nY };
    this.bLocationValid = false;
    this.Invalidate();
  }

  // --- painting ---

  GetPageMargins(): boolean { return this.bPageMargin; }
  SetPageMargins(bVal: boolean): void {
    this.bPageMargin = bVal;
    if (!bVal) { this.ResetMoves(); this.ePointer = 'Arrow'; }
  }
  GetPointer(): PointerStyle { return this.ePointer; }

  private GetLocationData(): ScPreviewLocationData {
    this.pLocationData ??= new ScPreviewLocationData(this.GetDocument(), (nX, nY) => ({ X: this.LogicToPixel(nX - this.aOffset.X), Y: this.LogicToPixel(nY - this.aOffset.Y) }));
    if (!this.bLocationValid) {
      this.pLocationData.Clear();
      this.DoPrint(null, null, this.pLocationData);
      this.bLocationValid = true;
    }
    return this.pLocationData;
  }

  /** Paints the window on pDev, whose unit is the window's pixel. */
  Paint(pDev: ScRenderContext, rOptions: ScPreviewPaintOptions): void {
    if (this.bPageMargin) this.UpdateColumnPositions(); // fill location data for column positions
    this.DoPrint(pDev, rOptions, null);
  }

  /** The columns' right edges in the window (on a right-to-left sheet their left edges), from the location data. */
  private UpdateColumnPositions(): void {
    this.Validate();
    const pLocationData = this.GetLocationData();
    const aMain = pLocationData.GetMainCellRange();
    this.aPageArea = aMain?.rRange ?? null;
    this.mvRight = [];
    if (!this.aPageArea) return;
    const { aStart, aEnd } = this.aPageArea;
    if (!this.GetDocument().IsLayoutRTL(this.nTab)) {
      this.nLeftPosition = pLocationData.GetCellPosition(aStart).nLeft;
      for (let i = aStart.Col(); i <= aEnd.Col(); i++) this.mvRight[i] = pLocationData.GetCellPosition(new ScAddress(i, aStart.Row(), aStart.Tab())).nRight;
    } else {
      this.nLeftPosition = pLocationData.GetCellPosition(aEnd).nRight;

      this.mvRight[aEnd.Col()] = pLocationData.GetCellPosition(aStart).nLeft;
      for (let i = aEnd.Col(); i > aStart.Col(); i--) {
        const r = pLocationData.GetCellPosition(new ScAddress(i, aEnd.Row(), aEnd.Tab()));
        this.mvRight[i - 1] = this.mvRight[i]! + r.nRight - r.nLeft;
      }
    }
  }

  private DoPrint(pDev: ScRenderContext | null, rOptions: ScPreviewPaintOptions | null, pFillLocation: ScPreviewLocationData | null): void {
    this.Validate();

    const bDoPrint = !!pDev && !!rOptions;
    const bValidPage = this.nPageNo < this.nTotalPages;
    const aWin = this.aWinSize;

    if (bDoPrint) {
      pDev.fillStyle = rOptions.aBackColor;
      pDev.fillRect(0, 0, aWin.Width, aWin.Height);
    }

    let aLocalPageSize = { Width: 0, Height: 0 };
    if (bValidPage) {
      const aOptions = GetPrintOptions();

      const pPrintFunc = this.bStateValid
        ? new ScPrintFunc(pDev, this.pDocShell, this.aState, 0, 0, null, aOptions)
        : new ScPrintFunc(pDev, this.pDocShell, this.nTab, this.nFirstAttr[this.nTab]!, this.nTotalPages, null, aOptions);

      pPrintFunc.SetManualZoom(100); // the device is scaled
      pPrintFunc.SetClearFlag(true);
      pPrintFunc.SetUseStyleColor(false); // tdf#101142 print preview should use a white background
      if (rOptions) {
        pPrintFunc.fnGraphic = rOptions.fnGraphic;
        pPrintFunc.fnIconSet = rOptions.fnIconSet;
      }
      pPrintFunc.SetPixelTwips(this.PixelToLogic(1 / (rOptions?.nPixelRatio ?? 1)));

      aLocalPageSize = pPrintFunc.GetPageSize();
      if (bDoPrint) {
        // aMMMode, with the offset
        pDev.save();
        pDev.translate(-this.LogicToPixel(this.aOffset.X), -this.LogicToPixel(this.aOffset.Y));
        pDev.scale(this.LogicToPixel(1), this.LogicToPixel(1));
        pDev.beginPath();
        pDev.rect(0, 0, aLocalPageSize.Width, aLocalPageSize.Height);
        pDev.clip();
      }

      pFillLocation?.SetCellMapMode(this.LogicToPixel(pPrintFunc.GetZoom() / 100));
      pPrintFunc.DoPrint(PageRange(this.nPageNo + 1), this.nTabStart, this.nDisplayStart, bDoPrint, pFillLocation);

      if (bDoPrint) pDev.restore();

      this.mnScale = pPrintFunc.GetZoom();
      const aHeader = pPrintFunc.GetHeader(), aFooter = pPrintFunc.GetFooter();
      const nTop = pPrintFunc.GetTopMargin(), nBottom = aLocalPageSize.Height - pPrintFunc.GetBottomMargin();
      this.aLines = {
        nLeft: pPrintFunc.GetLeftMargin(), nRight: aLocalPageSize.Width - pPrintFunc.GetRightMargin(), nTop, nBottom,
        nHeader: aHeader.bEnable ? nTop + (aHeader.nHeight * this.mnScale) / 100 : null,
        nFooter: aFooter.bEnable ? nBottom - (aFooter.nHeight * this.mnScale) / 100 : null,
      };

      if (!this.bStateValid) {
        pPrintFunc.GetPrintState(this.aState);
        this.aState.nDocPages = this.nTotalPages;
        this.bStateValid = true;
      }
    } else this.aLines = null;

    if (!bDoPrint) return;

    if (!this.nTotalPages) {
      // There is no data to print. Print a friendly warning message and
      // bail out.
      const aEmptyMsg = this.mbHasEmptyRangeTable ? rOptions.aEmptyRange : rOptions.aNoData;
      const nHeight = Math.min(this.LogicToPixel(1701), aWin.Width / 8); // 3 cm, as wide as the window allows
      const aCtx = pDev as ScRenderContext & { textAlign?: string; textBaseline?: string };
      pDev.save();
      pDev.font = `${nHeight}px sans-serif`;
      pDev.fillStyle = '#c0c0c0';
      aCtx.textAlign = 'center';
      aCtx.textBaseline = 'middle';
      pDev.fillText(aEmptyMsg, aWin.Width / 2, aWin.Height / 2);
      pDev.restore();
      return;
    }
    if (!bValidPage) return;

    const nPageX = this.LogicToPixel(-this.aOffset.X), nPageY = this.LogicToPixel(-this.aOffset.Y);
    const nPageEndX = this.LogicToPixel(aLocalPageSize.Width - this.aOffset.X), nPageEndY = this.LogicToPixel(aLocalPageSize.Height - this.aOffset.Y);

    if (this.bPageMargin && this.aLines) {
      const l = this.aLines;
      const aX = [l.nLeft, l.nRight], aY = [l.nTop, l.nBottom, l.nHeader, l.nFooter];
      pDev.fillStyle = 'rgba(0, 0, 0, 0.5)';
      for (const x of aX) pDev.fillRect(Math.round(this.LogicToPixel(x - this.aOffset.X)), nPageY, 1, nPageEndY - nPageY);
      for (const y of aY) if (y !== null) pDev.fillRect(nPageX, Math.round(this.LogicToPixel(y - this.aOffset.Y)), nPageEndX - nPageX, 1);

      pDev.fillStyle = '#000000';
      if (this.aPageArea) {
        for (let i = this.aPageArea.aStart.Col(); i <= this.aPageArea.aEnd.Col(); i++) {
          const nRight = Math.round(this.mvRight[i]!);
          pDev.fillRect(nRight - 2, nPageY, 5, 5);
          pDev.fillRect(nRight, nPageY, 1, 11);
        }
      }

      // what is dragged (DragMove)
      pDev.fillStyle = '#1a73e8';
      if (this.bColRulerMove) {
        const nStart = this.nColNumberButtonDown === this.aPageArea?.aStart.Col() ? this.nLeftPosition : this.mvRight[this.nColNumberButtonDown - 1]!;
        pDev.fillRect(Math.round(nStart), nPageY, 1, nPageEndY - nPageY);
      }
      if (this.bColRulerMove || this.bLeftRulerMove || this.bRightRulerMove) pDev.fillRect(Math.round(this.LogicToPixel(this.aButtonDownChangePoint.X)), nPageY, 2, nPageEndY - nPageY);
      else if (this.IsVerticalMove()) pDev.fillRect(nPageX, Math.round(this.LogicToPixel(this.aButtonDownChangePoint.Y)), nPageEndX - nPageX, 2);
    }

    //  draw border
    pDev.fillStyle = rOptions.aBorderColor;
    pDev.fillRect(nPageX - 1, nPageY - 1, nPageEndX - nPageX + 2, 1);
    pDev.fillRect(nPageX - 1, nPageY - 1, 1, nPageEndY - nPageY + 2);
    //  draw shadow
    pDev.fillRect(nPageEndX, nPageY - 1, 1, 1 + SC_PREVIEW_SHADOWSIZE);
    pDev.fillRect(nPageX - 1, nPageEndY, 1 + SC_PREVIEW_SHADOWSIZE, 1);
    pDev.fillRect(nPageEndX, nPageY + SC_PREVIEW_SHADOWSIZE, SC_PREVIEW_SHADOWSIZE, nPageEndY - nPageY);
    pDev.fillRect(nPageX + SC_PREVIEW_SHADOWSIZE, nPageEndY, nPageEndX - nPageX, SC_PREVIEW_SHADOWSIZE);
  }

  // --- dragging margins and columns (positions in the window's pixels) ---

  private IsVerticalMove(): boolean { return this.bTopRulerMove || this.bBottomRulerMove || this.bHeaderRulerMove || this.bFooterRulerMove; }
  IsDragging(): boolean { return this.bColRulerMove || this.bLeftRulerMove || this.bRightRulerMove || this.IsVerticalMove(); }
  private ResetMoves(): void {
    this.bLeftRulerMove = this.bRightRulerMove = this.bTopRulerMove = this.bBottomRulerMove = this.bHeaderRulerMove = this.bFooterRulerMove = this.bColRulerMove = false;
  }
  /** Not upstream: Escape or a lost pointer drops what is dragged. */
  CancelDrag(): void { if (this.IsDragging()) { this.ResetMoves(); this.ePointer = 'Arrow'; this.Invalidate(); } }

  MouseButtonDown(rPosPixel: Point): void {
    this.aButtonDownChangePoint = this.PointToLogic(rPosPixel);
    this.aButtonDownPt = this.PointToLogic(rPosPixel);

    if (this.ePointer === 'HSizeBar') {
      if (this.bLeftRulerChange) this.bLeftRulerMove = true;
      else if (this.bRightRulerChange) this.bRightRulerMove = true;
    }

    if (this.ePointer === 'VSizeBar') {
      if (this.bTopRulerChange) this.bTopRulerMove = true;
      else if (this.bBottomRulerChange) this.bBottomRulerMove = true;
      else if (this.bHeaderRulerChange) this.bHeaderRulerMove = true;
      else if (this.bFooterRulerChange) this.bFooterRulerMove = true;
    }

    if (this.ePointer === 'HSplit' && this.aPageArea) {
      for (let i = this.aPageArea.aStart.Col(); i <= this.aPageArea.aEnd.Col(); i++) {
        if (rPosPixel.X < this.mvRight[i]! + 2 && rPosPixel.X > this.mvRight[i]! - 2) {
          this.nColNumberButtonDown = i;
          this.bColRulerMove = true;
          break;
        }
      }
    }
    if (this.IsDragging()) this.Invalidate();
  }

  MouseButtonUp(rPosPixel: Point): void {
    if (!this.IsDragging()) return;
    this.aButtonUpPt = this.PointToLogic(rPosPixel);

    const { Width: nWidth, Height: nHeight } = this.GetPageSize();
    /** The position on the page. */
    const nX = Math.round(this.aButtonUpPt.X + this.aOffset.X), nY = Math.round(this.aButtonUpPt.Y + this.aOffset.Y);
    const pStyleSheet = lcl_GetPageStyle(this.GetDocument(), this.nTab);

    if ((this.bLeftRulerMove || this.bRightRulerMove) && pStyleSheet) {
      const aLRItem = pStyleSheet.GetItem('ATTR_LRSPACE');
      let bMoveRulerAction = true;
      if (nX <= 0 || nX > nWidth) bMoveRulerAction = false;
      else if (this.bLeftRulerMove && nX >= nWidth - aLRItem.nRight) bMoveRulerAction = false;
      else if (this.bRightRulerMove && nX <= aLRItem.nLeft) bMoveRulerAction = false;
      else if (this.aButtonDownPt.X === this.aButtonUpPt.X) bMoveRulerAction = false;
      if (bMoveRulerAction) this.ModifyPageStyle({ ATTR_LRSPACE: this.bLeftRulerMove ? { ...aLRItem, nLeft: nX } : { ...aLRItem, nRight: nWidth - nX } });
    }

    if (this.IsVerticalMove() && pStyleSheet) {
      const aULItem = pStyleSheet.GetItem('ATTR_ULSPACE');
      let bMoveRulerAction = true;
      if (nY <= 0 || nY > nHeight) bMoveRulerAction = false;
      else if ((this.bTopRulerMove || this.bHeaderRulerMove) && nY >= nHeight - aULItem.nLower) bMoveRulerAction = false;
      else if ((this.bBottomRulerMove || this.bFooterRulerMove) && nY <= aULItem.nUpper) bMoveRulerAction = false;
      else if (this.aButtonDownPt.Y === this.aButtonUpPt.Y) bMoveRulerAction = false;
      if (bMoveRulerAction) {
        if (this.bTopRulerMove) this.ModifyPageStyle({ ATTR_ULSPACE: { ...aULItem, nUpper: nY } });
        else if (this.bBottomRulerMove) this.ModifyPageStyle({ ATTR_ULSPACE: { ...aULItem, nLower: nHeight - nY } });
        else {
          const bHeader = this.bHeaderRulerMove;
          // (a height below 0 is upstream's for a line dragged into the margin)
          const nSize = Math.max(0, bHeader ? nY - aULItem.nUpper : nHeight - nY - aULItem.nLower);
          const nNew = Math.trunc((nSize * 100) / this.mnScale);
          this.ModifyPageStyle(bHeader ? { ATTR_PAGE_HEADERSET: { ...pStyleSheet.GetItem('ATTR_PAGE_HEADERSET'), nHeight: nNew } } : { ATTR_PAGE_FOOTERSET: { ...pStyleSheet.GetItem('ATTR_PAGE_FOOTERSET'), nHeight: nNew } });
        }
      }
    }

    if (this.bColRulerMove && this.aButtonDownPt.X !== this.aButtonUpPt.X) {
      const nCol = this.nColNumberButtonDown;
      const rDoc = this.GetDocument();
      let nDelta = rPosPixel.X - this.mvRight[nCol]!;
      if (rDoc.IsLayoutRTL(this.nTab)) nDelta = -nDelta;
      const nNewColWidth = Math.trunc((this.PixelToLogic(nDelta) * 100) / this.mnScale) + rDoc.GetColWidth(nCol, this.nTab);

      if (nNewColWidth >= 0) this.pDocShell.GetDocFunc().SetWidthOrHeight(true, [{ mnStart: nCol, mnEnd: nCol }], this.nTab, ScSizeMode.SC_SIZE_DIRECT, nNewColWidth, true, true);
      new ScPrintFunc(null, this.pDocShell, this.nTab).UpdatePages();
    }

    this.ResetMoves(); // (upstream only with the pointer still over the page)
    this.ePointer = 'Arrow';
    this.DataChanged();
  }

  /** The page style's items changed with undo, and the pages of its sheets updated. */
  private ModifyPageStyle(rSet: ScItemSet): void { this.pDocShell.ModifyPageStyle(this.nTab, rSet); }

  /** The pointer over the margins' lines, or the line dragged on. */
  MouseMove(rPosPixel: Point): void {
    const l = this.aLines;
    if (!this.bPageMargin || !l) { this.ePointer = 'Arrow'; return; }

    const aPageSize = this.GetPageSize();
    const x = (n: number) => this.LogicToPixel(n - this.aOffset.X), y = (n: number) => this.LogicToPixel(n - this.aOffset.Y);
    const on = (nPos: number, nLine: number) => nPos < nLine + 2 && nPos > nLine - 2;
    const nLeft = x(0), nRight = x(aPageSize.Width), nTop = y(0), nBottom = y(aPageSize.Height);

    if (this.IsDragging()) {
      // DragMove: within the page
      const aPt = this.PointToLogic(rPosPixel);
      const bInX = rPosPixel.X > nLeft && rPosPixel.X < nRight, bInY = rPosPixel.Y > nTop && rPosPixel.Y < nBottom;
      this.aButtonDownChangePoint = { X: bInX ? aPt.X : this.aButtonDownChangePoint.X, Y: bInY ? aPt.Y : this.aButtonDownChangePoint.Y };
      this.Invalidate();
      return;
    }

    this.bLeftRulerChange = this.bRightRulerChange = this.bTopRulerChange = this.bBottomRulerChange = this.bHeaderRulerChange = this.bFooterRulerChange = false;
    this.ePointer = 'Arrow';
    if (rPosPixel.X <= nLeft || rPosPixel.X >= nRight || rPosPixel.Y <= nTop || rPosPixel.Y >= nBottom) return;

    let bOnColRulerChange = false;
    if (this.aPageArea && rPosPixel.X > x(l.nLeft) && rPosPixel.X < x(l.nRight)) {
      for (let i = this.aPageArea.aStart.Col(); i <= this.aPageArea.aEnd.Col() && !bOnColRulerChange; i++) bOnColRulerChange = on(rPosPixel.X, this.mvRight[i]!);
    }

    if (bOnColRulerChange) this.ePointer = 'HSplit';
    else if (on(rPosPixel.X, x(l.nLeft))) { this.bLeftRulerChange = true; this.ePointer = 'HSizeBar'; }
    else if (on(rPosPixel.X, x(l.nRight))) { this.bRightRulerChange = true; this.ePointer = 'HSizeBar'; }
    else {
      if (on(rPosPixel.Y, y(l.nTop))) this.bTopRulerChange = true;
      else if (on(rPosPixel.Y, y(l.nBottom))) this.bBottomRulerChange = true;
      else if (l.nHeader !== null && on(rPosPixel.Y, y(l.nHeader))) this.bHeaderRulerChange = true;
      else if (l.nFooter !== null && on(rPosPixel.Y, y(l.nFooter))) this.bFooterRulerChange = true;
      else return;
      this.ePointer = 'VSizeBar';
    }
  }
}
