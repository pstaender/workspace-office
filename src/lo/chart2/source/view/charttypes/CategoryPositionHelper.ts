// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/view/charttypes/CategoryPositionHelper.cxx faithful
// The slots of the bars of a category: their width and position from the number of series, the
// gap between categories (outer distance) and the overlap of the bars (inner distance).

export class CategoryPositionHelper {
  protected m_fSeriesCount: number;
  protected m_fCategoryWidth: number;
  //Distance between two neighboring DataPoints in the same category, seen relative to width
  protected m_fInnerDistance = 0.0;
  //Distance between the last DataPoint of one category and the first DataPoint of the next category, seen relative to width
  protected m_fOuterDistance = 1.0;

  constructor(fSeriesCount: number, fCategoryWidth = 1.0) {
    this.m_fSeriesCount = fSeriesCount;
    this.m_fCategoryWidth = fCategoryWidth;
  }

  getScaledSlotWidth(): number {
    const fWidth = this.m_fCategoryWidth / (this.m_fSeriesCount + this.m_fOuterDistance + this.m_fInnerDistance * (this.m_fSeriesCount - 1.0));
    return fWidth;
  }

  getScaledSlotPos(fScaledXPos: number, fSeriesNumber: number): number {
    //the returned position is in the middle of the rect
    //fSeriesNumber 0...n-1
    const fPos = fScaledXPos
      - this.m_fCategoryWidth / 2.0
      + (this.m_fOuterDistance / 2.0 + fSeriesNumber * (1.0 + this.m_fInnerDistance)) * this.getScaledSlotWidth()
      + this.getScaledSlotWidth() / 2.0;
    return fPos;
  }

  setInnerDistance(fInnerDistance: number): void {
    if (fInnerDistance < -1.0) fInnerDistance = -1.0;
    if (fInnerDistance > 1.0) fInnerDistance = 1.0;
    this.m_fInnerDistance = fInnerDistance;
  }

  setOuterDistance(fOuterDistance: number): void {
    if (fOuterDistance < 0.0) fOuterDistance = 0.0;
    if (fOuterDistance > 6.0) fOuterDistance = 6.0;
    this.m_fOuterDistance = fOuterDistance;
  }

  setCategoryWidth(fCategoryWidth: number): void {
    this.m_fCategoryWidth = fCategoryWidth;
  }
}
