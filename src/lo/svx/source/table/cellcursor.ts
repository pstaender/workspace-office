// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/table/cellcursor.cxx partial
// CellCursor: merging and splitting a range of cells of a table model. Left out: the cursor's
// movements (XCellCursor) and the undo brackets, which the callers make.
import { findMergeOrigin, type CellPos, type TableModel } from './tablemodel.ts';

export class CellCursor {
  private readonly mxTable: TableModel;
  private readonly mnLeft: number;
  private readonly mnTop: number;
  private mnRight: number;
  private mnBottom: number;

  constructor(xTable: TableModel, nLeft: number, nTop: number, nRight: number, nBottom: number) {
    this.mxTable = xTable;
    this.mnLeft = nLeft;
    this.mnTop = nTop;
    this.mnRight = nRight;
    this.mnBottom = nBottom;
  }

  /** GetMergedSelection: the range with the merged cells it starts and ends in, null when it cannot be merged. */
  GetMergedSelection(): { aStart: CellPos; aEnd: CellPos } | null {
    let aStart: CellPos = { mnCol: this.mnLeft, mnRow: this.mnTop };
    let aEnd: CellPos = { mnCol: this.mnRight, mnRow: this.mnBottom };
    // single cell merge is never valid
    if (this.mnLeft === this.mnRight && this.mnTop === this.mnBottom) return null;
    // check if first cell is merged
    if (this.mxTable.getCell(this.mnLeft, this.mnTop)?.isMerged()) aStart = findMergeOrigin(this.mxTable, this.mnLeft, this.mnTop);
    // check if last cell is merged
    let xCell = this.mxTable.getCell(this.mnRight, this.mnBottom);
    if (xCell?.isMerged()) {
      aEnd = findMergeOrigin(this.mxTable, this.mnRight, this.mnBottom);
      // merge not possible if selection is only one cell and all its merges
      if (aEnd.mnCol === aStart.mnCol && aEnd.mnRow === aStart.mnRow) return null;
      xCell = this.mxTable.getCell(aEnd.mnCol, aEnd.mnRow);
    }
    if (xCell) aEnd = { mnCol: aEnd.mnCol + xCell.getColumnSpan() - 1, mnRow: aEnd.mnRow + xCell.getRowSpan() - 1 };

    // now check if everything is inside the given bounds
    for (let nRow = aStart.mnRow; nRow <= aEnd.mnRow; nRow++) {
      for (let nCol = aStart.mnCol; nCol <= aEnd.mnCol; nCol++) {
        xCell = this.mxTable.getCell(nCol, nRow);
        if (!xCell) continue;
        if (xCell.isMerged()) {
          const o = findMergeOrigin(this.mxTable, nCol, nRow);
          if (o.mnCol < aStart.mnCol || o.mnRow < aStart.mnRow) return null;
          xCell = this.mxTable.getCell(o.mnCol, o.mnRow);
          if (xCell && (o.mnCol + xCell.getColumnSpan() - 1 > aEnd.mnCol || o.mnRow + xCell.getRowSpan() - 1 > aEnd.mnRow)) return null;
        } else if (nCol + xCell.getColumnSpan() - 1 > aEnd.mnCol || nRow + xCell.getRowSpan() - 1 > aEnd.mnRow) {
          return null;
        }
      }
    }
    return { aStart, aEnd };
  }
  isMergeable(): boolean { return !!this.GetMergedSelection(); }

  merge(): void {
    const s = this.GetMergedSelection();
    if (!s) return;
    this.mxTable.merge(s.aStart.mnCol, s.aStart.mnRow, s.aEnd.mnCol - s.aStart.mnCol + 1, s.aEnd.mnRow - s.aStart.mnRow + 1);
    this.mxTable.optimize();
    this.mxTable.setModified();
  }

  private split_column(nCol: number, nColumns: number, rLeftOvers: number[]): void {
    const nRowCount = this.mxTable.getRowCount();
    let nNewCols = 0, nRow: number;
    // first check how many columns we need to add
    for (nRow = this.mnTop; nRow <= this.mnBottom; ++nRow) {
      const xCell = this.mxTable.getCell(nCol, nRow);
      if (xCell && !xCell.isMerged()) nNewCols = Math.max(nNewCols, nColumns - xCell.getColumnSpan() + 1 - rLeftOvers[nRow]!);
    }
    if (nNewCols > 0) {
      const xRefColumn = this.mxTable.getColumn(nCol);
      const nWidth = xRefColumn.getWidth();
      const nNewWidth = Math.trunc(nWidth / (nNewCols + 1));
      // reference column gets new width + rounding errors
      xRefColumn.setWidth(nWidth - nNewWidth * nNewCols);
      this.mxTable.insertColumns(nCol + 1, nNewCols);
      this.mnRight += nNewCols;
      // distribute new width
      for (let nNewCol = nCol + nNewCols; nNewCol > nCol; --nNewCol) this.mxTable.getColumn(nNewCol).setWidth(nNewWidth);
    }
    for (nRow = 0; nRow < nRowCount; ++nRow) {
      let xCell = this.mxTable.getCell(nCol, nRow);
      if (!xCell || xCell.isMerged()) {
        if (nNewCols > 0) {
          // merged cells are ignored, but newly added columns will be added to leftovers
          xCell = this.mxTable.getCell(nCol + 1, nRow);
          if (!xCell || !xCell.isMerged()) rLeftOvers[nRow]! += nNewCols;
        }
      } else {
        let nRowSpan = xCell.getRowSpan() - 1;
        const nColSpan = xCell.getColumnSpan() - 1;
        if (nRow >= this.mnTop && nRow <= this.mnBottom) {
          let nCellsAvailable = 1 + nColSpan + rLeftOvers[nRow]!;
          if (nColSpan === 0) nCellsAvailable += nNewCols;
          let nSplitSpan = Math.trunc(nCellsAvailable / (nColumns + 1)) - 1;
          let nSplitCol = nCol;
          let nSplits = nColumns + 1;
          while (nSplits--) {
            // last split eats rounding cells
            if (nSplits === 0) nSplitSpan = nCellsAvailable - (nSplitSpan + 1) * nColumns - 1;
            this.mxTable.merge(nSplitCol, nRow, nSplitSpan + 1, nRowSpan + 1);
            if (nSplits > 0) nSplitCol += nSplitSpan + 1;
          }
          do { rLeftOvers[nRow++] = 0; } while (nRowSpan--);
          --nRow;
        } else {
          // cope with outside cells, merge if needed
          if (nColSpan < rLeftOvers[nRow]! + nNewCols) this.mxTable.merge(nCol, nRow, rLeftOvers[nRow]! + nNewCols + 1, nRowSpan + 1);
          do { rLeftOvers[nRow++] = 0; /* consumed */ } while (nRowSpan--);
          --nRow;
        }
      }
    }
  }
  private split_horizontal(nColumns: number): void {
    const aLeftOvers = new Array<number>(this.mxTable.getRowCount()).fill(0);
    for (let nCol = this.mnRight; nCol >= this.mnLeft; --nCol) this.split_column(nCol, nColumns, aLeftOvers);
  }

  private split_row(nRow: number, nRows: number, rLeftOvers: number[]): void {
    const nColCount = this.mxTable.getColumnCount();
    let nNewRows = 0, nCol: number;
    // first check how many columns we need to add
    for (nCol = this.mnLeft; nCol <= this.mnRight; ++nCol) {
      const xCell = this.mxTable.getCell(nCol, nRow);
      if (xCell && !xCell.isMerged()) nNewRows = Math.max(nNewRows, nRows - xCell.getRowSpan() + 1 - rLeftOvers[nCol]!);
    }
    if (nNewRows > 0) {
      const xRefRow = this.mxTable.getRow(nRow);
      const nHeight = xRefRow.getHeight();
      const nNewHeight = Math.trunc(nHeight / (nNewRows + 1));
      // reference row gets new height + rounding errors
      xRefRow.setHeight(nHeight - nNewHeight * nNewRows);
      this.mxTable.insertRows(nRow + 1, nNewRows);
      this.mnBottom += nNewRows;
      // distribute new width
      for (let nNewRow = nRow + nNewRows; nNewRow > nRow; --nNewRow) this.mxTable.getRow(nNewRow).setHeight(nNewHeight);
    }
    for (nCol = 0; nCol < nColCount; ++nCol) {
      let xCell = this.mxTable.getCell(nCol, nRow);
      if (!xCell || xCell.isMerged()) {
        if (nNewRows) {
          // merged cells are ignored, but newly added columns will be added to leftovers
          xCell = this.mxTable.getCell(nCol, nRow + 1);
          if (!xCell || !xCell.isMerged()) rLeftOvers[nCol]! += nNewRows;
        }
      } else {
        const nRowSpan = xCell.getRowSpan() - 1;
        let nColSpan = xCell.getColumnSpan() - 1;
        if (nCol >= this.mnLeft && nCol <= this.mnRight) {
          let nCellsAvailable = 1 + nRowSpan + rLeftOvers[nCol]!;
          if (nRowSpan === 0) nCellsAvailable += nNewRows;
          let nSplitSpan = Math.trunc(nCellsAvailable / (nRows + 1)) - 1;
          let nSplitRow = nRow;
          let nSplits = nRows + 1;
          while (nSplits--) {
            // last split eats rounding cells
            if (nSplits === 0) nSplitSpan = nCellsAvailable - (nSplitSpan + 1) * nRows - 1;
            this.mxTable.merge(nCol, nSplitRow, nColSpan + 1, nSplitSpan + 1);
            if (nSplits > 0) nSplitRow += nSplitSpan + 1;
          }
          do { rLeftOvers[nCol++] = 0; } while (nColSpan--);
          --nCol;
        } else {
          // cope with outside cells, merge if needed
          if (nRowSpan < rLeftOvers[nCol]! + nNewRows) this.mxTable.merge(nCol, nRow, nColSpan + 1, rLeftOvers[nCol]! + nNewRows + 1);
          do { rLeftOvers[nCol++] = 0; /* consumed */ } while (nColSpan--);
          --nCol;
        }
      }
    }
  }
  private split_vertical(nRows: number): void {
    const aLeftOvers = new Array<number>(this.mxTable.getColumnCount()).fill(0);
    for (let nRow = this.mnBottom; nRow >= this.mnTop; --nRow) this.split_row(nRow, nRows, aLeftOvers);
  }

  split(nColumns: number, nRows: number): void {
    if (nColumns > 0) this.split_horizontal(nColumns);
    if (nRows > 0) this.split_vertical(nRows);
    if (nColumns > 0 || nRows > 0) this.mxTable.setModified();
  }
}
