// SPDX-License-Identifier: MPL-2.0
// @upstream sd/source/ui/slidesorter/inc/view/SlsPageObjectLayouter.hxx reduced
// @upstream sd/source/ui/slidesorter/view/SlsPageObjectLayouter.cxx reduced
// PageObjectLayouter: where the parts of a slide in the slide sorter are (its preview, its number,
// the focus indicator around it). Reduced: there is no window, so the size of the page number area
// is given by the caller and locations stay model coordinates (pixels from the top left of all
// slides); the transition and animation icons are not shown, their size only keeps the left area
// as wide as Impress's.
import { Point, Rectangle, Size } from '../../../../../tools/source/generic/gen.ts';

/** view/SlsTheme.hxx */
export const Theme_FocusIndicatorWidth = 3;

const gnLeftPageNumberOffset = 2;
const gnRightPageNumberOffset = 5;
const gnOuterBorderWidth = 5;
const gnInfoAreaMinWidth = 26;

export const PageObjectLayouterPart = {
  // The focus indicator is painted outside the actual page object.
  FocusIndicator: 0,
  // This includes the outer border, the preview and the page number.
  PageObject: 1,
  // Bounding box of the actual preview.
  Preview: 2,
  // Bounding box of the page number.
  PageNumber: 3,
} as const;
export type PageObjectLayouterPart = (typeof PageObjectLayouterPart)[keyof typeof PageObjectLayouterPart];

export class PageObjectLayouter {
  private maFocusIndicatorBoundingBox: Rectangle;
  private maPageObjectBoundingBox: Rectangle;
  private maPageNumberAreaBoundingBox: Rectangle;
  private maPreviewBoundingBox: Rectangle;

  constructor(rPageObjectWindowSize: Size, rPageSize: Size, aPageNumberAreaSize: Size) {
    const nMaximumBorderWidth = gnOuterBorderWidth;
    const nFocusIndicatorWidth = Theme_FocusIndicatorWidth;

    const aPageObjectSize = rPageObjectWindowSize.clone();
    this.maPreviewBoundingBox = this.CalculatePreviewBoundingBox(aPageObjectSize, rPageSize, aPageNumberAreaSize.Width(), nFocusIndicatorWidth);
    this.maFocusIndicatorBoundingBox = Rectangle.FromPointSize(new Point(0, 0), aPageObjectSize);
    this.maPageObjectBoundingBox = Rectangle.FromPointSize(
      new Point(nFocusIndicatorWidth, nFocusIndicatorWidth),
      new Size(aPageObjectSize.Width() - 2 * nFocusIndicatorWidth, aPageObjectSize.Height() - 2 * nFocusIndicatorWidth));

    this.maPageNumberAreaBoundingBox = Rectangle.FromPointSize(
      new Point(
        Math.max(gnLeftPageNumberOffset, this.maPreviewBoundingBox.Left() - gnRightPageNumberOffset - aPageNumberAreaSize.Width()),
        nMaximumBorderWidth),
      aPageNumberAreaSize);
  }

  private CalculatePreviewBoundingBox(rPageObjectSize: Size, rPageSize: Size, nPageNumberAreaWidth: number, nFocusIndicatorWidth: number): Rectangle {
    const nIconWidth = 16;
    const nLeftAreaWidth = Math.max(gnInfoAreaMinWidth, gnRightPageNumberOffset + Math.max(nPageNumberAreaWidth, nIconWidth));
    let nPreviewWidth: number;
    let nPreviewHeight: number;
    const nPageAspectRatio = rPageSize.Width() / rPageSize.Height();
    if (rPageObjectSize.Height() === 0) {
      // Calculate height so that the preview fills the available
      // horizontal space completely while observing the aspect ratio of
      // the preview.
      nPreviewWidth = rPageObjectSize.Width() - nLeftAreaWidth - gnOuterBorderWidth - 2 * nFocusIndicatorWidth - 1;
      nPreviewHeight = Math.round(nPreviewWidth / nPageAspectRatio);
      rPageObjectSize.setHeight(nPreviewHeight + 2 * gnOuterBorderWidth + 2 * nFocusIndicatorWidth + 1);
    } else if (rPageObjectSize.Width() === 0) {
      // Calculate the width of the page object so that the preview fills
      // the available vertical space completely while observing the
      // aspect ratio of the preview.
      nPreviewHeight = rPageObjectSize.Height() - 2 * gnOuterBorderWidth - 2 * nFocusIndicatorWidth - 1;
      nPreviewWidth = Math.round(nPreviewHeight * nPageAspectRatio);
      rPageObjectSize.setWidth(nPreviewWidth + nLeftAreaWidth + gnOuterBorderWidth + 2 * nFocusIndicatorWidth + 1);
    } else {
      // The size of the page object is given.  Calculate the size of the
      // preview.
      nPreviewWidth = rPageObjectSize.Width() - nLeftAreaWidth - gnOuterBorderWidth - 2 * nFocusIndicatorWidth - 1;
      nPreviewHeight = rPageObjectSize.Height() - gnOuterBorderWidth - 2 * nFocusIndicatorWidth - 1;
      if (nPreviewWidth / nPreviewHeight > nPageAspectRatio) nPreviewWidth = Math.round(nPreviewHeight * nPageAspectRatio);
      else nPreviewHeight = Math.round(nPreviewWidth / nPageAspectRatio);
    }
    // When the preview does not fill the available space completely then
    // place it flush right and vertically centered.
    const nLeft = rPageObjectSize.Width() - gnOuterBorderWidth - nPreviewWidth - nFocusIndicatorWidth - 1;
    const nTop = Math.trunc((rPageObjectSize.Height() - nPreviewHeight) / 2);
    return new Rectangle(nLeft, nTop, nLeft + nPreviewWidth, nTop + nPreviewHeight);
  }

  GetBoundingBox(rPageObjectLocation: Point, ePart: PageObjectLayouterPart): Rectangle {
    const aBoundingBox = ePart === PageObjectLayouterPart.FocusIndicator ? this.maFocusIndicatorBoundingBox
      : ePart === PageObjectLayouterPart.PageObject ? this.maPageObjectBoundingBox
      : ePart === PageObjectLayouterPart.Preview ? this.maPreviewBoundingBox : this.maPageNumberAreaBoundingBox;
    const x = rPageObjectLocation.X(), y = rPageObjectLocation.Y();
    return new Rectangle(aBoundingBox.Left() + x, aBoundingBox.Top() + y, aBoundingBox.Right() + x, aBoundingBox.Bottom() + y);
  }

  GetPreviewSize(): Size { return this.GetBoundingBox(new Point(0, 0), PageObjectLayouterPart.Preview).GetSize(); }

  GetGridMaxSize(): Size { return this.GetBoundingBox(new Point(0, 0), PageObjectLayouterPart.FocusIndicator).GetSize(); }

  /** The text whose size is the page number area's (GetPageNumberAreaSize). */
  static GetPageNumberTemplate(nPageCount: number): string {
    if (nPageCount < 10) return '9';
    if (nPageCount < 100) return '99';
    // Just for the case that 1 is narrower than 9.
    if (nPageCount < 200) return '199';
    if (nPageCount < 1000) return '999';
    return '9999';
    // More than 9999 pages are not handled.
  }
}
