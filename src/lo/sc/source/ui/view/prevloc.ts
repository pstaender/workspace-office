// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/view/prevloc.cxx reduced
// ScPreviewLocationData: where the cells of the page shown in the print preview are in the window.
// Only the cell ranges are kept, which dragging column widths needs; headers, footers, notes, the
// column and row headers, the drawing ranges and the table info of the accessibility are left out.
import { ScAddress, ScRange } from '../../../inc/address.ts';
import type { ScDocument } from '../../core/data/document.ts';

/** A pixel rectangle; the right and bottom edges belong to it, as tools::Rectangle's. */
export interface PixelRect { nLeft: number; nTop: number; nRight: number; nBottom: number }

interface ScPreviewLocationEntry { aPixelRect: PixelRect; aCellRange: ScRange; bRepeatCol: boolean; bRepeatRow: boolean }

const Contains = (r: ScRange, a: ScAddress): boolean =>
  a.Tab() === r.aStart.Tab() && a.Col() >= r.aStart.Col() && a.Col() <= r.aEnd.Col() && a.Row() >= r.aStart.Row() && a.Row() <= r.aEnd.Row();

export class ScPreviewLocationData {
  private readonly pDoc: ScDocument;
  /** pWindow->LogicToPixel: a point of the page (twips) in the window. */
  private readonly LogicToPixel: (nX: number, nY: number) => { X: number; Y: number };
  /** aCellMapMode: the pixels of a twip of the sheet. */
  private nCellScale = 1;
  private m_Entries: ScPreviewLocationEntry[] = [];

  constructor(pDocument: ScDocument, fnLogicToPixel: (nX: number, nY: number) => { X: number; Y: number }) {
    this.pDoc = pDocument;
    this.LogicToPixel = fnLogicToPixel;
  }

  SetCellMapMode(nPixelsPerTwip: number): void { this.nCellScale = nPixelsPerTwip; }

  Clear(): void { this.m_Entries = []; }

  /** rRect is on the page, in twips. */
  AddCellRange(rRect: PixelRect, rRange: ScRange, bRepCol: boolean, bRepRow: boolean): void {
    const aTL = this.LogicToPixel(rRect.nLeft, rRect.nTop), aBR = this.LogicToPixel(rRect.nRight, rRect.nBottom);
    this.m_Entries.unshift({ aPixelRect: { nLeft: aTL.X, nTop: aTL.Y, nRight: aBR.X, nBottom: aBR.Y }, aCellRange: rRange, bRepeatCol: bRepCol, bRepeatRow: bRepRow });
  }

  private GetOffsetPixel(rCellPos: ScAddress, rRange: ScRange): PixelRect {
    const nTab = rRange.aStart.Tab();

    let nPosX = 0;
    const nEndCol = rCellPos.Col();
    for (let nCol = rRange.aStart.Col(); nCol < nEndCol; nCol++) nPosX += this.pDoc.GetColWidth(nCol, nTab);
    const nSizeX = this.pDoc.GetColWidth(nEndCol, nTab);

    const nEndRow = rCellPos.Row();
    const nPosY = nEndRow > rRange.aStart.Row() ? this.pDoc.GetRowHeightRange(rRange.aStart.Row(), nEndRow - 1, nTab) : 0;
    const nSizeY = this.pDoc.GetRowHeightRange(nEndRow, nEndRow, nTab);

    const s = this.nCellScale;
    return { nLeft: nPosX * s, nTop: nPosY * s, nRight: (nPosX + nSizeX) * s, nBottom: (nPosY + nSizeY) * s };
  }

  GetCellPosition(rCellPos: ScAddress): PixelRect {
    const pEntry = this.m_Entries.find((it) => Contains(it.aCellRange, rCellPos));
    if (!pEntry) return { nLeft: 0, nTop: 0, nRight: 0, nBottom: 0 };

    const aOffsetRect = this.GetOffsetPixel(rCellPos, pEntry.aCellRange);
    return {
      nLeft: aOffsetRect.nLeft + pEntry.aPixelRect.nLeft, nTop: aOffsetRect.nTop + pEntry.aPixelRect.nTop,
      nRight: aOffsetRect.nRight + pEntry.aPixelRect.nLeft, nBottom: aOffsetRect.nBottom + pEntry.aPixelRect.nTop,
    };
  }

  /** The cells of the page without the repeated rows and columns. */
  GetMainCellRange(): { rRange: ScRange; rPixRect: PixelRect } | null {
    for (const it of this.m_Entries) if (!it.bRepeatCol && !it.bRepeatRow) return { rRange: it.aCellRange, rPixRect: it.aPixelRect };
    return null;
  }
}
