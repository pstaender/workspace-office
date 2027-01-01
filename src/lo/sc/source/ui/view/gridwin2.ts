// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/view/gridwin2.cxx partial
// @upstream sc/source/ui/inc/gridwin.hxx partial
// Dragging the page breaks and the edges of the print ranges in the page break view
// (ScGridWindow::HitPageBreak and PagebreakMove with their members), without the window: the web
// shell hands in the mouse position in the pane's pixels, repeats PagebreakMove while it returns
// true (the timer for scrolling) and paints GetDragRange (bPagebreakDrawn and aPagebreakDrag).
// Two things differ from upstream: on right-to-left sheets the tolerances and the scrolling are
// mirrored, and dragging an edge of the automatic range (the entire sheet is printed) defines a
// print range, while upstream keeps the entire sheet and so ignores it. The pivot table, AutoFilter and
// range finder functions of gridwin2.cxx are not here (see gridwin.ts).
import { ScAddress, ScRange, ScRefFlags, type SCCOL, type SCCOLROW, type SCROW } from '../../../inc/address.ts';
import { ScBreakType } from '../../../inc/global.ts';
import type { ScTabViewShell } from './tabvwsh.ts';
import { SC_SPLIT_BOTTOMLEFT, SC_SPLIT_BOTTOMRIGHT, SC_SPLIT_TOPLEFT, SC_SPLIT_TOPRIGHT, ScSplitMode, WhichH, WhichV, type Point, type ScSplitPos } from './viewdata.ts';

export const SC_PD_NONE = 0;
export const SC_PD_RANGE_L = 1;
export const SC_PD_RANGE_R = 2;
export const SC_PD_RANGE_T = 4;
export const SC_PD_RANGE_B = 8;
export const SC_PD_RANGE_TL = SC_PD_RANGE_T | SC_PD_RANGE_L;
export const SC_PD_RANGE_TR = SC_PD_RANGE_T | SC_PD_RANGE_R;
export const SC_PD_RANGE_BL = SC_PD_RANGE_B | SC_PD_RANGE_L;
export const SC_PD_RANGE_BR = SC_PD_RANGE_B | SC_PD_RANGE_R;
export const SC_PD_BREAK_H = 16;
export const SC_PD_BREAK_V = 32;

const STR_UNDO_DRAG_BREAK = 'Move Page Break';

export interface PageBreakHit {
  /** What is at the position (SC_PD_…). */
  nFound: number;
  /** print break */
  aSource: ScRange;
  /** X/Y position of the moved page break */
  nBreak: SCCOLROW;
  /** X/Y beginning of the page, which is above the break */
  nPrev: SCCOLROW;
}

/** The page break or edge of a print range at a position in a pane (ScGridWindow::HitPageBreak). */
export function HitPageBreak(rView: ScTabViewShell, rMouse: Point, eWhich: ScSplitPos): PageBreakHit {
  const mrViewData = rView.GetViewData();
  let nFound = SC_PD_NONE; // 0
  let aSource = new ScRange();
  let nBreak: SCCOLROW = 0;
  let nPrev: SCCOLROW = 0;

  const pPageData = rView.GetPageBreakData();
  if (pPageData) {
    let bHori = false;
    let bVert = false;
    let nHitX: SCCOL = 0;
    let nHitY: SCROW = 0;

    const nLayoutSign = mrViewData.GetDocument().IsLayoutRTL(mrViewData.CurrentTabForData()) ? -1 : 1;
    const nMouseX = rMouse.X;
    const nMouseY = rMouse.Y;
    const { rPosX: nPosX, rPosY: nPosY } = mrViewData.GetPosFromPixel(nMouseX, nMouseY, eWhich);
    const aTL = mrViewData.GetScrPos(nPosX, nPosY, eWhich);
    const aBR = mrViewData.GetScrPos(nPosX + 1, nPosY + 1, eWhich);

    //  Horizontal more tolerances as for vertical, because there is more space
    if ((nMouseX - aTL.X) * nLayoutSign <= 4) {
      bHori = true;
      nHitX = nPosX;
    } else if ((nMouseX - aBR.X) * nLayoutSign >= -6) {
      bHori = true;
      nHitX = nPosX + 1; // left edge of the next cell
    }
    if (nMouseY <= aTL.Y + 2) {
      bVert = true;
      nHitY = nPosY;
    } else if (nMouseY >= aBR.Y - 4) {
      bVert = true;
      nHitY = nPosY + 1; // upper edge of the next cell
    }

    if (bHori || bVert) {
      const nCount = pPageData.GetCount();
      for (let nPos = 0; nPos < nCount && !nFound; nPos++) {
        const rData = pPageData.GetData(nPos);
        const aRange = rData.GetPrintRange();
        const bLHit = bHori && nHitX === aRange.aStart.Col();
        const bRHit = bHori && nHitX === aRange.aEnd.Col() + 1;
        const bTHit = bVert && nHitY === aRange.aStart.Row();
        const bBHit = bVert && nHitY === aRange.aEnd.Row() + 1;
        const bInsideH = nPosX >= aRange.aStart.Col() && nPosX <= aRange.aEnd.Col();
        const bInsideV = nPosY >= aRange.aStart.Row() && nPosY <= aRange.aEnd.Row();

        if (bLHit) {
          if (bTHit) nFound = SC_PD_RANGE_TL;
          else if (bBHit) nFound = SC_PD_RANGE_BL;
          else if (bInsideV) nFound = SC_PD_RANGE_L;
        } else if (bRHit) {
          if (bTHit) nFound = SC_PD_RANGE_TR;
          else if (bBHit) nFound = SC_PD_RANGE_BR;
          else if (bInsideV) nFound = SC_PD_RANGE_R;
        } else if (bTHit && bInsideH) nFound = SC_PD_RANGE_T;
        else if (bBHit && bInsideH) nFound = SC_PD_RANGE_B;
        if (nFound) aSource = aRange;

        //  breaks

        if (bVert && bInsideH && !nFound) {
          const nRowCount = rData.GetPagesY();
          const pRowEnd = rData.GetPageEndY();
          for (let nRowPos = 0; nRowPos + 1 < nRowCount; nRowPos++)
            if (pRowEnd[nRowPos]! + 1 === nHitY) {
              nFound = SC_PD_BREAK_V;
              aSource = aRange;
              nBreak = nHitY;
              if (nRowPos) nPrev = pRowEnd[nRowPos - 1]! + 1;
              else nPrev = aRange.aStart.Row();
            }
        }
        if (bHori && bInsideV && !nFound) {
          const nColCount = rData.GetPagesX();
          const pColEnd = rData.GetPageEndX();
          for (let nColPos = 0; nColPos + 1 < nColCount; nColPos++)
            if (pColEnd[nColPos]! + 1 === nHitX) {
              nFound = SC_PD_BREAK_H;
              aSource = aRange;
              nBreak = nHitX;
              if (nColPos) nPrev = pColEnd[nColPos - 1]! + 1;
              else nPrev = aRange.aStart.Col();
            }
        }
      }
    }
  }

  return { nFound, aSource: aSource.clone(), nBreak, nPrev };
}

/** A page break or an edge of a print range being dragged (the nPagebreak… members of ScGridWindow). */
export class ScPagebreakDrag {
  private readonly rView: ScTabViewShell;
  /** The pane (the grid window) the positions are in: changes when the drag goes on into the scrolling pane. */
  eWhich: ScSplitPos;
  readonly nPagebreakMouse: number; // Pagebreak-Modus Drag
  private readonly nPagebreakBreak: SCCOLROW;
  private readonly nPagebreakPrev: SCCOLROW;
  private readonly aPagebreakSource: ScRange;
  private aPagebreakDrag: ScRange;
  private bPagebreakDrawn = false;

  constructor(rView: ScTabViewShell, eWhich: ScSplitPos, rHit: PageBreakHit) {
    this.rView = rView;
    this.eWhich = eWhich;
    this.nPagebreakMouse = rHit.nFound;
    this.aPagebreakSource = rHit.aSource;
    this.nPagebreakBreak = rHit.nBreak;
    this.nPagebreakPrev = rHit.nPrev;
    this.aPagebreakDrag = rHit.aSource;
  }

  /** The range to outline while dragging (a break: an empty one, its end before its start), null for none. */
  GetDragRange(): ScRange | null { return this.bPagebreakDrawn ? this.aPagebreakDrag : null; }

  /**
   * The mouse is at aPos in the pane eWhich of the given size (PagebreakMove); bUp: released there, which
   * changes the breaks or print ranges. Returns whether to call it again after a while to scroll on.
   */
  PagebreakMove(aPos: Point, aSize: { Width: number; Height: number }, bUp: boolean): boolean {
    const pView = this.rView;
    const mrViewData = pView.GetViewData();
    const nLayoutSign = mrViewData.GetDocument().IsLayoutRTL(mrViewData.CurrentTabForData()) ? -1 : 1;

    //  Scrolling

    let bTimer = false;
    let nDx = 0;
    let nDy = 0;
    if (aPos.X < 0) nDx = -nLayoutSign;
    if (aPos.Y < 0) nDy = -1;
    if (aPos.X >= aSize.Width) nDx = nLayoutSign;
    if (aPos.Y >= aSize.Height) nDy = 1;
    if (nDx !== 0 || nDy !== 0) {
      this.bPagebreakDrawn = false; // invert

      if (nDx !== 0) pView.ScrollX(nDx, WhichH(this.eWhich));
      if (nDy !== 0) pView.ScrollY(nDy, WhichV(this.eWhich));
      bTimer = true;
    }

    // Searching for a position between the cells (before nPosX / nPosY)
    const aCell = mrViewData.GetPosFromPixel(aPos.X, aPos.Y, this.eWhich);
    let nPosX: SCCOL = aCell.rPosX;
    let nPosY: SCROW = aCell.rPosY;
    const { rLeft: bLeft, rTop: bTop } = mrViewData.GetMouseQuadrant(aPos, this.eWhich, nPosX, nPosY);
    if (!bLeft) ++nPosX;
    if (!bTop) ++nPosY;

    // Switching when fixating (so Scrolling works)
    // (upstream before the position, which is then still taken from the old window)

    if (this.eWhich === mrViewData.GetActivePart()) { //??
      if (mrViewData.GetHSplitMode() === ScSplitMode.SC_SPLIT_FIX)
        if (nDx > 0) {
          if (this.eWhich === SC_SPLIT_TOPLEFT) this.ActivatePart(SC_SPLIT_TOPRIGHT);
          else if (this.eWhich === SC_SPLIT_BOTTOMLEFT) this.ActivatePart(SC_SPLIT_BOTTOMRIGHT);
        }

      if (mrViewData.GetVSplitMode() === ScSplitMode.SC_SPLIT_FIX)
        if (nDy > 0) {
          if (this.eWhich === SC_SPLIT_TOPLEFT) this.ActivatePart(SC_SPLIT_BOTTOMLEFT);
          else if (this.eWhich === SC_SPLIT_TOPRIGHT) this.ActivatePart(SC_SPLIT_BOTTOMRIGHT);
        }
    }

    const aPagebreakSource = this.aPagebreakSource;
    const nPagebreakMouse = this.nPagebreakMouse;
    const bBreak = nPagebreakMouse === SC_PD_BREAK_H || nPagebreakMouse === SC_PD_BREAK_V;
    let bHide = false;
    let bToEnd = false;
    const aDrawRange = aPagebreakSource.clone();
    if (bBreak) {
      if (nPagebreakMouse === SC_PD_BREAK_H) {
        if (nPosX > aPagebreakSource.aStart.Col() && nPosX <= aPagebreakSource.aEnd.Col() + 1) { // to the end is also allowed
          bToEnd = nPosX === aPagebreakSource.aEnd.Col() + 1;
          aDrawRange.aStart.SetCol(nPosX);
          aDrawRange.aEnd.SetCol(nPosX - 1);
        } else bHide = true;
      } else {
        if (nPosY > aPagebreakSource.aStart.Row() && nPosY <= aPagebreakSource.aEnd.Row() + 1) { //  to the end is also allowed
          bToEnd = nPosY === aPagebreakSource.aEnd.Row() + 1;
          aDrawRange.aStart.SetRow(nPosY);
          aDrawRange.aEnd.SetRow(nPosY - 1);
        } else bHide = true;
      }
    } else {
      if (nPagebreakMouse & SC_PD_RANGE_L) aDrawRange.aStart.SetCol(nPosX);
      if (nPagebreakMouse & SC_PD_RANGE_T) aDrawRange.aStart.SetRow(nPosY);
      if (nPagebreakMouse & SC_PD_RANGE_R) {
        if (nPosX > 0) aDrawRange.aEnd.SetCol(nPosX - 1);
        else bHide = true;
      }
      if (nPagebreakMouse & SC_PD_RANGE_B) {
        if (nPosY > 0) aDrawRange.aEnd.SetRow(nPosY - 1);
        else bHide = true;
      }
      if (aDrawRange.aStart.Col() > aDrawRange.aEnd.Col() || aDrawRange.aStart.Row() > aDrawRange.aEnd.Row()) bHide = true;
    }

    // draw...
    this.aPagebreakDrag = aDrawRange;
    this.bPagebreakDrawn = !bUp && !bHide;

    // when ButtonUp execute the changes

    if (bUp) {
      const pDocSh = mrViewData.GetDocShell();
      const rDoc = pDocSh.GetDocument();
      const nTab = mrViewData.CurrentTabForData();
      const bUndo = rDoc.IsUndoEnabled();
      const { nPagebreakBreak, nPagebreakPrev } = this;

      if (bBreak) {
        const bColumn = nPagebreakMouse === SC_PD_BREAK_H;
        const nNew: SCCOLROW = bColumn ? nPosX : nPosY;
        if (nNew !== nPagebreakBreak) {
          if (bUndo) pDocSh.GetUndoManager().EnterListAction(STR_UNDO_DRAG_BREAK, STR_UNDO_DRAG_BREAK, 0);

          let bGrow = !bHide && nNew > nPagebreakBreak;
          if (bColumn) {
            if (rDoc.HasColBreak(nPagebreakBreak, nTab) & ScBreakType.Manual) {
              const aOldAddr = new ScAddress(nPagebreakBreak, nPosY, nTab);
              pView.DeletePageBreak(true, true, aOldAddr, false);
            }
            if (!bHide && !bToEnd) { // not at the end
              const aNewAddr = new ScAddress(nNew, nPosY, nTab);
              pView.InsertPageBreak(true, true, aNewAddr, false);
            }
            if (bGrow) {
              // change last break to hard, and change scaling
              const bManualBreak = !!(rDoc.HasColBreak(nPagebreakPrev, nTab) & ScBreakType.Manual);
              if (nPagebreakPrev > aPagebreakSource.aStart.Col() && !bManualBreak) {
                const aPrev = new ScAddress(nPagebreakPrev, nPosY, nTab);
                pView.InsertPageBreak(true, true, aPrev, false);
              }

              if (!pDocSh.AdjustPrintZoom(new ScRange(nPagebreakPrev, 0, nTab, nNew - 1, 0, nTab))) bGrow = false;
            }
          } else {
            if (rDoc.HasRowBreak(nPagebreakBreak, nTab) & ScBreakType.Manual) {
              const aOldAddr = new ScAddress(nPosX, nPagebreakBreak, nTab);
              pView.DeletePageBreak(false, true, aOldAddr, false);
            }
            if (!bHide && !bToEnd) { // not at the end
              const aNewAddr = new ScAddress(nPosX, nNew, nTab);
              pView.InsertPageBreak(false, true, aNewAddr, false);
            }
            if (bGrow) {
              // change last break to hard, and change scaling
              const bManualBreak = !!(rDoc.HasRowBreak(nPagebreakPrev, nTab) & ScBreakType.Manual);
              if (nPagebreakPrev > aPagebreakSource.aStart.Row() && !bManualBreak) {
                const aPrev = new ScAddress(nPosX, nPagebreakPrev, nTab);
                pView.InsertPageBreak(false, true, aPrev, false);
              }

              if (!pDocSh.AdjustPrintZoom(new ScRange(0, nPagebreakPrev, nTab, 0, nNew - 1, nTab))) bGrow = false;
            }
          }

          if (bUndo) pDocSh.GetUndoManager().LeaveListAction();

          // (upstream only without bGrow, otherwise AdjustPrintZoom's paint has updated the view)
          pView.UpdatePageBreakData(true);
          if (!bGrow) pDocSh.SetDocumentModified();
        }
      } else if (bHide || !aDrawRange.equals(aPagebreakSource)) {
        // set print range

        const aNewRanges: string[] = [];
        const nOldCount = rDoc.GetPrintRangeCount(nTab);
        if (nOldCount) {
          for (let nPos = 0; nPos < nOldCount; nPos++) {
            const pOld = rDoc.GetPrintRange(nTab, nPos);
            if (pOld) {
              if (!pOld.equals(aPagebreakSource)) aNewRanges.push(pOld.Format(rDoc, ScRefFlags.VALID));
              else if (!bHide) aNewRanges.push(aDrawRange.Format(rDoc, ScRefFlags.VALID));
            }
          }
        } else if (!bHide) aNewRanges.push(aDrawRange.Format(rDoc, ScRefFlags.VALID));

        // the entire sheet is printed and the range dragged shut: nothing changes
        if (nOldCount || aNewRanges.length) pView.SetPrintRanges(false, aNewRanges.join(';'), null, null, false);
      }
    }

    //  Timer for Scrolling

    return bTimer && !bUp;
  }

  private ActivatePart(eNew: ScSplitPos): void {
    this.rView.ActivatePart(eNew);
    this.eWhich = eNew;
  }
}
