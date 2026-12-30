// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/slidesorter/inc/view/SlsLayouter.hxx reduced
// @upstream sd/source/ui/slidesorter/view/SlsLayouter.cxx reduced
// Layouter: where the slides of the slide sorter are, as a grid (the Slide Sorter view) or in one
// column (the slide pane), which slide is at a point and where slides dropped at a point go.
// Reduced: the implementation classes are one class with the orientation; the horizontal layout,
// the geometrical part of the insert position (slides making room for the insertion indicator)
// and the valid size ranges are left out; there is no window, the caller gives the size of the
// page number area.
import { Point, Rectangle, Size } from '../../../../../tools/source/generic/gen.ts';
import { PageObjectLayouter, PageObjectLayouterPart, Theme_FocusIndicatorWidth } from './SlsPageObjectLayouter.ts';

export const LayouterOrientation = { VERTICAL: 0, GRID: 1 } as const;
export type LayouterOrientation = (typeof LayouterOrientation)[keyof typeof LayouterOrientation];

/** Specify how the gap between two page objects is associated with the page objects. */
const GapMembership = {
  None: 0, // Gap is not associated with any page object.
  Previous: 1, // The whole gap is associated with the previous page object (left or above the gap.)
  Both: 2, // Half of the gap is associated with previous, half with the next page object.
  Next: 3, // The whole gap is associated with the next page object (right or below the gap.)
} as const;
type GapMembership = (typeof GapMembership)[keyof typeof GapMembership];

const mnRequestedLeftBorder = 5;
const mnRequestedRightBorder = 5;
const mnRequestedTopBorder = 5;
const mnRequestedBottomBorder = 5;
const gnVerticalGap = 10 - 2 * Theme_FocusIndicatorWidth;
const gnHorizontalGap = 10 - 2 * Theme_FocusIndicatorWidth;

const div = (a: number, b: number): number => Math.trunc(a / b);

/** The page before which to insert, and its row and column (at a run's end those after the last page of the row). */
export interface InsertPosition { mnRow: number; mnColumn: number; mnIndex: number; mbIsAtRunStart: boolean; mbIsAtRunEnd: boolean }

export class Layouter {
  private meOrientation: LayouterOrientation = LayouterOrientation.GRID;
  private mnLeftBorder = 5;
  private mnRightBorder = 5;
  private mnTopBorder = 5;
  private mnBottomBorder = 5;
  private maMinimalSize = new Size(132, 98);
  private maPreferredSize = new Size(200, 150);
  private maMaximalSize = new Size(600, 400);
  private mnMinimalColumnCount = 1;
  private mnMaximalColumnCount = 15;
  private mnPageCount = 0;
  private mnColumnCount = 1;
  private mnRowCount = 0;
  private maPageObjectSize = new Size(1, 1);
  private mpPageObjectLayouter: PageObjectLayouter | null = null;

  GetPageObjectLayouter(): PageObjectLayouter { return this.mpPageObjectLayouter!; }

  SetColumnCount(nMinimalColumnCount: number, nMaximalColumnCount: number): void {
    if (nMinimalColumnCount <= nMaximalColumnCount) {
      this.mnMinimalColumnCount = nMinimalColumnCount;
      this.mnMaximalColumnCount = nMaximalColumnCount;
    }
  }

  Rearrange(eOrientation: LayouterOrientation, rWindowSize: Size, rPreviewModelSize: Size, nPageCount: number, rPageNumberAreaSize: Size): boolean {
    this.meOrientation = eOrientation;
    this.mnPageCount = nPageCount;

    // Return early when the window or the model have not yet been initialized.
    if (!rWindowSize.Width() || !rWindowSize.Height()) return false;
    if (!rPreviewModelSize.Width() || !rPreviewModelSize.Height()) return false;

    this.CalculateRowAndColumnCount(rWindowSize);

    // Update the border values.
    this.mnLeftBorder = mnRequestedLeftBorder;
    this.mnTopBorder = mnRequestedTopBorder;
    this.mnRightBorder = mnRequestedRightBorder;
    this.mnBottomBorder = mnRequestedBottomBorder;
    if (this.mnColumnCount > 1) {
      const nMinimumBorderWidth = div(gnHorizontalGap, 2);
      if (this.mnLeftBorder < nMinimumBorderWidth) this.mnLeftBorder = nMinimumBorderWidth;
      if (this.mnRightBorder < nMinimumBorderWidth) this.mnRightBorder = nMinimumBorderWidth;
    } else {
      const nMinimumBorderHeight = div(gnVerticalGap, 2);
      if (this.mnTopBorder < nMinimumBorderHeight) this.mnTopBorder = nMinimumBorderHeight;
      if (this.mnBottomBorder < nMinimumBorderHeight) this.mnBottomBorder = nMinimumBorderHeight;
    }

    this.mpPageObjectLayouter = new PageObjectLayouter(this.GetTargetSize(rWindowSize), rPreviewModelSize, rPageNumberAreaSize);
    this.maPageObjectSize = this.mpPageObjectLayouter.GetGridMaxSize();
    return true;
  }

  GetColumnCount(): number { return this.mnColumnCount; }
  GetPageObjectSize(): Size { return this.maPageObjectSize; }

  private CalculateRowAndColumnCount(rWindowSize: Size): void {
    if (this.meOrientation === LayouterOrientation.VERTICAL) {
      // Row and column count are fixed (for a given page count.)
      this.mnRowCount = this.mnPageCount;
      this.mnColumnCount = 1;
      return;
    }
    // Calculate the column count.
    this.mnColumnCount = div(rWindowSize.Width() - mnRequestedLeftBorder - mnRequestedRightBorder, this.maPreferredSize.Width() + gnHorizontalGap);
    if (this.mnColumnCount < this.mnMinimalColumnCount) this.mnColumnCount = this.mnMinimalColumnCount;
    if (this.mnColumnCount > this.mnMaximalColumnCount) this.mnColumnCount = this.mnMaximalColumnCount;
    this.mnRowCount = div(this.mnPageCount + this.mnColumnCount - 1, this.mnColumnCount);
  }

  private GetTargetSize(rWindowSize: Size): Size {
    if (this.mnColumnCount <= 0 || this.mnRowCount <= 0) return this.maPreferredSize;
    // Calculate the width of each page object.
    const aTargetSize = new Size(0, 0);
    aTargetSize.setWidth(div(rWindowSize.Width() - this.mnLeftBorder - this.mnRightBorder - (this.mnColumnCount - 1) * gnHorizontalGap, this.mnColumnCount));
    if (aTargetSize.Width() < this.maMinimalSize.Width()) aTargetSize.setWidth(this.maMinimalSize.Width());
    else if (aTargetSize.Width() > this.maMaximalSize.Width()) aTargetSize.setWidth(this.maMaximalSize.Width());
    return aTargetSize;
  }

  /** Calculate the row that the point with the given vertical coordinate is over. */
  private GetRowAtPosition(nYPosition: number, bIncludeBordersAndGaps: boolean, eGapMembership: GapMembership): number {
    let nRow = -1;

    const nY = nYPosition - this.mnTopBorder;
    if (nY >= 0) {
      // Vertical distance from one row to the next.
      const nRowOffset = this.maPageObjectSize.Height() + gnVerticalGap;

      // Calculate row consisting of page objects and gap below.
      nRow = div(nY, nRowOffset);

      const nDistanceIntoGap = nY - nRow * nRowOffset - this.maPageObjectSize.Height();
      // When inside the gap below then nYPosition is not over a page
      // object.
      if (nDistanceIntoGap > 0) {
        const nResolvedRow = Layouter.ResolvePositionInGap(nDistanceIntoGap, eGapMembership, nRow, gnVerticalGap);
        if (!bIncludeBordersAndGaps || nResolvedRow !== -1) nRow = nResolvedRow;
      }
    } else if (bIncludeBordersAndGaps) {
      // We are in the top border area.  Set nRow to the first row when
      // the top border shall be considered to belong to the first row.
      nRow = 0;
    }

    return nRow;
  }

  /** Calculate the column that the point with the given horizontal coordinate is over. */
  private GetColumnAtPosition(nXPosition: number, bIncludeBordersAndGaps: boolean, eGapMembership: GapMembership): number {
    let nColumn = -1;

    const nX = nXPosition - this.mnLeftBorder;
    if (nX >= 0) {
      // Horizontal distance from one column to the next.
      const nColumnOffset = this.maPageObjectSize.Width() + gnHorizontalGap;

      // Calculate row consisting of page objects and gap below.
      nColumn = div(nX, nColumnOffset);
      if (nColumn < 0) nColumn = 0;
      else if (nColumn >= this.mnColumnCount) nColumn = this.mnColumnCount - 1;

      const nDistanceIntoGap = nX - nColumn * nColumnOffset - this.maPageObjectSize.Width();
      // When inside the gap at the right then nXPosition is not over a
      // page object.
      if (nDistanceIntoGap > 0) {
        const nResolvedColumn = Layouter.ResolvePositionInGap(nDistanceIntoGap, eGapMembership, nColumn, gnHorizontalGap);
        if (!bIncludeBordersAndGaps || nResolvedColumn !== -1) nColumn = nResolvedColumn;
      }
    } else if (bIncludeBordersAndGaps) {
      // We are in the left border area.  Set nColumn to the first column
      // when the left border shall be considered to belong to the first
      // column.
      nColumn = 0;
    }
    return nColumn;
  }

  private static ResolvePositionInGap(nDistanceIntoGap: number, eGapMembership: GapMembership, nIndex: number, nGap: number): number {
    switch (eGapMembership) {
      case GapMembership.None:
        // The gap is no man's land.
        nIndex = -1;
        break;
      case GapMembership.Both: {
        // The lower half of the gap belongs to the next row or column.
        const nFirstHalfGapWidth = div(nGap, 2);
        if (nDistanceIntoGap > nFirstHalfGapWidth) nIndex++;
        break;
      }
      case GapMembership.Previous:
        // Row or column already at correct value.
        break;
      case GapMembership.Next:
        // The complete gap belongs to the next row or column.
        nIndex++;
        break;
      default:
        nIndex = -1;
    }
    return nIndex;
  }

  GetIndex(nRow: number, nColumn: number, bClampToValidRange = true): number {
    if (nRow >= 0 && nColumn >= 0) {
      const nIndex = nRow * this.mnColumnCount + nColumn;
      if (nIndex >= this.mnPageCount) return bClampToValidRange ? this.mnPageCount - 1 : -1;
      return nIndex;
    }
    return bClampToValidRange ? 0 : -1;
  }

  /** The page object (with its focus indicator) of a page. */
  GetPageObjectBox(nIndex: number): Rectangle {
    const nRow = div(nIndex, this.mnColumnCount);
    const nColumn = nIndex % this.mnColumnCount;
    return Rectangle.FromPointSize(
      new Point(
        this.mnLeftBorder + nColumn * this.maPageObjectSize.Width() + Math.max(nColumn, 0) * gnHorizontalGap,
        this.mnTopBorder + nRow * this.maPageObjectSize.Height() + Math.max(nRow, 0) * gnVerticalGap),
      this.maPageObjectSize);
  }

  /** A part of a page object (PageObjectLayouter::GetBoundingBox at the page's location). */
  GetPartBox(nIndex: number, ePart: PageObjectLayouterPart): Rectangle {
    return this.GetPageObjectLayouter().GetBoundingBox(this.GetPageObjectBox(nIndex).TopLeft(), ePart);
  }

  GetTotalBoundingBox(): Rectangle {
    let nHorizontalSize = 0;
    let nVerticalSize = 0;
    if (this.mnColumnCount > 0) {
      const nRowCount = div(this.mnPageCount + this.mnColumnCount - 1, this.mnColumnCount);
      nHorizontalSize = this.mnLeftBorder + this.mnRightBorder + this.mnColumnCount * this.maPageObjectSize.Width();
      if (this.mnColumnCount > 1) nHorizontalSize += (this.mnColumnCount - 1) * gnHorizontalGap;
      nVerticalSize = this.mnTopBorder + this.mnBottomBorder + nRowCount * this.maPageObjectSize.Height();
      if (nRowCount > 1) nVerticalSize += (nRowCount - 1) * gnVerticalGap;
    }
    return Rectangle.FromPointSize(new Point(0, 0), new Size(nHorizontalSize, nVerticalSize));
  }

  /** The first and last page (at least partly) in an area; [-1, -1] without pages. */
  GetRangeOfVisiblePageObjects(aVisibleArea: Rectangle): [number, number] {
    if (aVisibleArea.IsEmpty() || !this.mnPageCount) return [-1, -1];

    const nRow0 = this.GetRowAtPosition(aVisibleArea.Top(), true, GapMembership.Next);
    const nCol0 = this.GetColumnAtPosition(aVisibleArea.Left(), true, GapMembership.Next);
    const nRow1 = this.GetRowAtPosition(aVisibleArea.Bottom(), true, GapMembership.Previous);
    const nCol1 = this.GetColumnAtPosition(aVisibleArea.Right(), true, GapMembership.Previous);

    // When start and end lie in different rows then the range may include
    // slides outside (left or right of) the given area.
    return [this.GetIndex(nRow0, nCol0, true), this.GetIndex(nRow1, nCol1, true)];
  }

  /** The page at a point, or -1. */
  GetIndexAtPoint(rPosition: Point): number {
    const nRow = this.GetRowAtPosition(rPosition.Y(), false, GapMembership.None);
    const nColumn = this.GetColumnAtPosition(rPosition.X(), false, GapMembership.None);
    return this.GetIndex(nRow, nColumn, false);
  }

  /** Where pages dropped at a point are inserted (the logical part, CalculateLogicalInsertPosition). */
  GetInsertPosition(rModelPosition: Point): InsertPosition {
    if (this.meOrientation === LayouterOrientation.VERTICAL || this.mnColumnCount === 1) {
      const nY = rModelPosition.Y() - this.mnTopBorder + div(this.maPageObjectSize.Height(), 2);
      const nRowHeight = this.maPageObjectSize.Height() + gnVerticalGap;
      const nRow = Math.max(0, Math.min(this.mnPageCount, div(nY, nRowHeight)));
      return { mnRow: nRow, mnColumn: 0, mnIndex: nRow, mbIsAtRunStart: nRow === 0, mbIsAtRunEnd: nRow === this.mnRowCount };
    }
    // Handle the general case of more than one column.
    let nRow = Math.min(this.mnRowCount - 1, this.GetRowAtPosition(rModelPosition.Y(), true, GapMembership.Both));
    const nX = rModelPosition.X() - this.mnLeftBorder + div(this.maPageObjectSize.Width(), 2);
    const nColumnWidth = this.maPageObjectSize.Width() + gnHorizontalGap;
    let nColumn = Math.max(0, Math.min(this.mnColumnCount, div(nX, nColumnWidth)));
    let nIndex = nRow * this.mnColumnCount + nColumn;
    let bIsAtRunEnd = nColumn === this.mnColumnCount;

    if (nIndex >= this.mnPageCount) {
      nIndex = this.mnPageCount;
      nRow = this.mnRowCount - 1;
      nColumn = Math.min(Math.min(this.mnPageCount, this.mnColumnCount), nColumn);
      bIsAtRunEnd = true;
    }
    return { mnRow: nRow, mnColumn: nColumn, mnIndex: nIndex, mbIsAtRunStart: nColumn === 0, mbIsAtRunEnd: bIsAtRunEnd };
  }
}
