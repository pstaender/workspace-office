// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/prevwsh.hxx reduced
// @upstream sc/source/ui/view/prevwsh.cxx reduced
// ScPreviewShell: the view shell of the print preview: its commands for pages, zoom, margins and the
// scaling factor, and scrolling.
// Reduced: each slot of Execute and GetState is a method; the scroll bars are plain values
// (range, page, line and thumb position in twips) that the window's owner shows, and only those of a
// page larger than the window (a page that fits has none, as upstream hides them then). The scaling
// factor is changed with undo (upstream without). Left out: the Zoom dialog, the user data (the
// zoom and page kept in the document), accessibility and the header and footer's field data.
import * as zoomtools from '../../../../basegfx/source/tools/zoomtools.ts';
import type { SCTAB } from '../../../inc/address.ts';
import { SfxStyleFamily } from '../../../inc/stlsheet.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import { ScPreview } from './preview.ts';
import type { ScTabViewShell } from './tabvwsh.ts';

export const MINZOOM = 20;
export const MAXZOOM = 400;
export const MINZOOM_SLIDER = 10;
export const MAXZOOM_SLIDER = 400;

export type SvxZoomType = 'PERCENT' | 'WHOLEPAGE' | 'PAGEWIDTH';
/** SID_CURSORUP and the other slots of DoScroll. */
export type ScPreviewScroll = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' | 'PAGEUP' | 'PAGEDOWN' | 'HOME' | 'END';

/** A scroll bar (ScrollAdaptor), in twips of the page. */
interface ScrollBar { nRange: number; nPageSize: number; nLineSize: number; nThumbPos: number }
const NewScrollBar = (): ScrollBar => ({ nRange: 0, nPageSize: 0, nLineSize: 0, nThumbPos: 0 });

export class ScPreviewShell {
  private readonly pDocShell: ScDocShell;
  private readonly pPreview: ScPreview;
  private eZoom: SvxZoomType = 'WHOLEPAGE';
  private nMaxVertPos = 0;
  readonly pHorScroll = NewScrollBar();
  readonly pVerScroll = NewScrollBar();

  /** The preview of the sheets selected in pOldSh, at the shown one; fnInvalidate: the window needs painting. */
  constructor(pOldSh: ScTabViewShell, pDocSh: ScDocShell, fnInvalidate: () => void) {
    this.pDocShell = pDocSh;
    this.pPreview = new ScPreview(pDocSh, fnInvalidate);
    const rData = pOldSh.GetViewData();
    const rMark = rData.GetMarkData();
    this.pPreview.SetSelectedTabs(rMark.GetSelectCount() ? rMark.GetSelectedTabs() : [rData.GetTabNo()]);
    this.InitStartTable(rData.CurrentTabForData());
  }

  private InitStartTable(nTab: SCTAB): void { this.pPreview.SetPageNo(this.pPreview.GetFirstPage(nTab)); }

  GetPreview(): ScPreview { return this.pPreview; }

  /** The window has a new size (pixels). */
  AdjustPosSizePixel(nWidth: number, nHeight: number): void {
    this.pPreview.SetOutputSizePixel(nWidth, nHeight);

    if (this.eZoom === 'WHOLEPAGE') this.pPreview.SetZoom(this.pPreview.GetOptimalZoom(false));
    else if (this.eZoom === 'PAGEWIDTH') this.pPreview.SetZoom(this.pPreview.GetOptimalZoom(true));

    this.UpdateScrollBars();
  }

  /** The scroll bars after the page, the zoom or the window changed; also before each paint. */
  UpdateScrollBars(): void {
    const aPageSize = this.pPreview.GetPageSize();

    //  for centering, page size without the shadow is used

    const aWindowSize = this.pPreview.GetOutputSize();

    const aOfs = { ...this.pPreview.GetOffset() };

    const pHorScroll = this.pHorScroll, pVerScroll = this.pVerScroll;
    pHorScroll.nRange = aPageSize.Width;
    pHorScroll.nLineSize = aWindowSize.Width / 16;
    pHorScroll.nPageSize = aWindowSize.Width;
    const nMaxPos = aPageSize.Width - aWindowSize.Width;
    if (nMaxPos < 0) {
      //  page smaller than window -> center (but put scrollbar to 0)
      aOfs.X = 0;
      this.pPreview.SetXOffset(nMaxPos / 2);
    } else {
      //  page larger than window -> never use negative offset, and
      //  limit offset to align with right edge of window
      aOfs.X = Math.max(0, Math.min(aOfs.X, nMaxPos));
      this.pPreview.SetXOffset(aOfs.X);
    }
    pHorScroll.nThumbPos = aOfs.X;

    this.nMaxVertPos = aPageSize.Height - aWindowSize.Height;
    pVerScroll.nRange = aPageSize.Height;
    pVerScroll.nLineSize = aWindowSize.Height / 16;
    pVerScroll.nPageSize = aWindowSize.Height;
    if (this.nMaxVertPos < 0) {
      //  page smaller than window -> center (but put scrollbar to 0)
      aOfs.Y = 0;
      this.pPreview.SetYOffset(this.nMaxVertPos / 2);
    } else {
      aOfs.Y = Math.max(0, Math.min(aOfs.Y, this.nMaxVertPos));
      this.pPreview.SetYOffset(aOfs.Y);
    }
    pVerScroll.nThumbPos = aOfs.Y;
  }

  /** Whether the whole height of the page is in the window, where scrolling goes through the pages. */
  IsPageFit(): boolean { return this.nMaxVertPos < 0; }

  /** ScrollHandler of the scroll bars of a page larger than the window. */
  ScrollHandler(nPosX: number, nPosY: number): void {
    if (this.pHorScroll.nRange > this.pHorScroll.nPageSize) this.pPreview.SetXOffset(nPosX);
    if (this.nMaxVertPos > 0) this.pPreview.SetYOffset(nPosY);
    this.UpdateScrollBars();
  }

  /** ScrollCommand of the wheel with Ctrl: a zoom step. */
  ScrollZoom(nDelta: number): void {
    const nOld = this.pPreview.GetZoom();
    const nNew = nDelta < 0 ? Math.max(MINZOOM, zoomtools.zoomOut(nOld)) : Math.min(MAXZOOM, zoomtools.zoomIn(nOld));
    if (nNew !== nOld) this.SetZoom('PERCENT', nNew);
  }

  // --- Execute and GetState ---

  IsFirstPage(): boolean { return !this.pPreview.GetTotalPages() || this.pPreview.GetPageNo() === 0; }
  IsLastPage(): boolean { const nTotal = this.pPreview.GetTotalPages(); return !nTotal || this.pPreview.GetPageNo() === nTotal - 1; }

  /** SID_PREVIEW_PREVIOUS */
  PreviousPage(): void { if (!this.IsFirstPage()) this.pPreview.SetPageNo(this.pPreview.GetPageNo() - 1); }
  /** SID_PREVIEW_NEXT */
  NextPage(): void { if (!this.IsLastPage()) this.pPreview.SetPageNo(this.pPreview.GetPageNo() + 1); }
  /** SID_PREVIEW_FIRST */
  FirstPage(): void { if (!this.IsFirstPage()) this.pPreview.SetPageNo(0); }
  /** SID_PREVIEW_LAST */
  LastPage(): void { if (!this.IsLastPage()) this.pPreview.SetPageNo(this.pPreview.GetTotalPages() - 1); }

  GetZoomType(): SvxZoomType { return this.eZoom; }

  /** SID_ATTR_ZOOM, SID_ATTR_ZOOMSLIDER */
  SetZoom(eZoom: SvxZoomType, nZoom = 100): void {
    this.eZoom = eZoom;
    if (eZoom === 'WHOLEPAGE') nZoom = this.pPreview.GetOptimalZoom(false);
    else if (eZoom === 'PAGEWIDTH') nZoom = this.pPreview.GetOptimalZoom(true);
    this.pPreview.SetZoom(nZoom);
    this.UpdateScrollBars();
  }
  /** SID_ZOOM_IN */
  ZoomIn(): void { this.SetZoom('PERCENT', zoomtools.zoomIn(this.pPreview.GetZoom())); }
  /** SID_ZOOM_OUT */
  ZoomOut(): void { this.SetZoom('PERCENT', zoomtools.zoomOut(this.pPreview.GetZoom())); }

  /** SID_PREVIEW_MARGIN */
  ToggleMargins(): void {
    this.pPreview.SetPageMargins(!this.pPreview.GetPageMargins());
    this.pPreview.DataChanged();
  }

  /** SID_PREVIEW_SCALINGFACTOR's state: the page style's scaling, null (disabled) when it has another scaling mode. */
  GetScalingFactor(): number | null {
    const rDoc = this.pDocShell.GetDocument();
    const pStyleSheet = rDoc.GetStyleSheetPool().Find(rDoc.GetPageStyle(this.pPreview.GetTab()), SfxStyleFamily.Page);
    if (!pStyleSheet) return null;
    // (upstream's other modes leave ATTR_PAGE_SCALE at 0)
    const aScaleTo = pStyleSheet.GetItem('ATTR_PAGE_SCALETO');
    if (pStyleSheet.GetItem('ATTR_PAGE_SCALETOPAGES') || aScaleTo.nWidth || aScaleTo.nHeight) return null;
    return pStyleSheet.GetItem('ATTR_PAGE_SCALE') || null;
  }
  /** SID_PREVIEW_SCALINGFACTOR */
  SetScalingFactor(nCurrentZoom: number): void {
    if (this.GetScalingFactor() === null || this.GetScalingFactor() === nCurrentZoom) return;
    this.pDocShell.ModifyPageStyle(this.pPreview.GetTab(), { ATTR_PAGE_SCALE: Math.max(MINZOOM_SLIDER, Math.min(MAXZOOM_SLIDER, nCurrentZoom)) });
  }

  /** SID_CURSORUP … SID_CURSOREND: scrolls the page, or goes through the pages when it fits or ends. */
  DoScroll(nMode: ScPreviewScroll): void {
    this.UpdateScrollBars();
    const { nRange: nHRange, nLineSize: nHLine, nPageSize: nHPage } = this.pHorScroll;
    const { nRange: nVRange, nLineSize: nVLine, nPageSize: nVPage } = this.pVerScroll;

    const aCurPos = { X: this.pHorScroll.nThumbPos, Y: this.pVerScroll.nThumbPos };
    const nThumbPos = this.pVerScroll.nThumbPos;
    const nMaxVertPos = this.nMaxVertPos;

    switch (nMode) {
      case 'UP':
        if (nMaxVertPos < 0) this.PreviousPage();
        else aCurPos.Y -= nVLine;
        break;
      case 'DOWN':
        if (nMaxVertPos < 0) this.NextPage();
        else aCurPos.Y += nVLine;
        break;
      case 'LEFT':
        aCurPos.X -= nHLine;
        break;
      case 'RIGHT':
        aCurPos.X += nHLine;
        break;
      case 'PAGEUP':
        if (nThumbPos === 0 || nMaxVertPos < 0) {
          if (!this.IsFirstPage()) {
            this.PreviousPage();
            aCurPos.Y = nVRange;
          }
        } else aCurPos.Y -= nVPage;
        break;
      case 'PAGEDOWN':
        if (Math.abs(nVPage + nThumbPos - nVRange) < 10 || nMaxVertPos < 0) {
          if (!this.IsLastPage()) {
            this.NextPage();
            aCurPos.Y = 0;
          }
        } else aCurPos.Y += nVPage;
        break;
      case 'HOME':
        if (nMaxVertPos < 0) this.FirstPage();
        else {
          aCurPos.Y = 0;
          aCurPos.X = 0;
        }
        break;
      case 'END':
        if (nMaxVertPos < 0) this.LastPage();
        else {
          aCurPos.Y = nVRange;
          aCurPos.X = nHRange;
        }
        break;
    }

    // nHRange-nHPage might be negative, that's why we check for < 0 afterwards

    if (aCurPos.Y > nVRange - nVPage) aCurPos.Y = nVRange - nVPage;
    if (aCurPos.Y < 0) aCurPos.Y = 0;
    if (aCurPos.X > nHRange - nHPage) aCurPos.X = nHRange - nHPage;
    if (aCurPos.X < 0) aCurPos.X = 0;

    this.ScrollHandler(aCurPos.X, aCurPos.Y);
  }
}
