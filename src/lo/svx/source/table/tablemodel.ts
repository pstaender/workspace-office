// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/table/tablemodel.cxx partial
// @upstream svx/source/table/tablerow.cxx partial
// @upstream svx/source/table/tablecolumn.cxx partial
// @upstream svx/source/table/tablelayouter.cxx partial
// TableModel: the rows with their cells and the columns of a table object, inserting and removing
// them with the merged cells kept right, merging and optimize(). Left out: UNO's interfaces and
// listeners (a change marks the table's layout as outdated), and the undo actions: the document's
// undo keeps clones of the pages. findMergeOrigin is tablelayouter.cxx's.
import { Cell } from './cell.ts';
import type { SdrTableObj } from './svdotable.ts';

/** CellPos (include/svx/svdotable.hxx) */
export interface CellPos { mnCol: number; mnRow: number }

export class TableColumn {
  mnColumn: number;
  private mnWidth = 0;
  private mbOptimalWidth = true;
  constructor(nColumn: number) { this.mnColumn = nColumn; }
  getWidth(): number { return this.mnWidth; }
  isOptimalWidth(): boolean { return this.mbOptimalWidth; }
  /** The property Width (Size) */
  setWidth(nWidth: number): void { if (nWidth !== this.mnWidth) { this.mnWidth = nWidth; this.mbOptimalWidth = nWidth === 0; } }
  setOptimalWidth(b: boolean): void { if (b !== this.mbOptimalWidth) { this.mbOptimalWidth = b; if (b) this.mnWidth = 0; } }
  assign(r: TableColumn): void { this.mnWidth = r.mnWidth; this.mbOptimalWidth = r.mbOptimalWidth; this.mnColumn = r.mnColumn; }
}

export class TableRow {
  mnRow: number;
  maCells: Cell[];
  private mnHeight = 0;
  private mbOptimalHeight = true;
  constructor(nRow: number, aCells: Cell[]) { this.mnRow = nRow; this.maCells = aCells; }
  getHeight(): number { return this.mnHeight; }
  isOptimalHeight(): boolean { return this.mbOptimalHeight; }
  /** The property Height (Size) */
  setHeight(nHeight: number): void { if (nHeight !== this.mnHeight) { this.mnHeight = nHeight; this.mbOptimalHeight = nHeight === 0; } }
  setOptimalHeight(b: boolean): void { if (b !== this.mbOptimalHeight) { this.mbOptimalHeight = b; if (b) this.mnHeight = 0; } }
  assign(r: TableRow): void { this.mnHeight = r.mnHeight; this.mbOptimalHeight = r.mbOptimalHeight; this.mnRow = r.mnRow; }
  insertColumns(nIndex: number, aCells: Cell[]): void { this.maCells.splice(Math.min(nIndex, this.maCells.length), 0, ...aCells); }
  removeColumns(nIndex: number, nCount: number): void { if (nCount >= 0 && nIndex >= 0) this.maCells.splice(nIndex, nCount); }
}

export class TableModel {
  private readonly mpTableObj: SdrTableObj;
  private maRows: TableRow[] = [];
  private maColumns: TableColumn[] = [];

  constructor(pTableObj: SdrTableObj, xSourceTable?: TableModel) {
    this.mpTableObj = pTableObj;
    if (!xSourceTable) return;
    this.init(xSourceTable.getColumnCount(), xSourceTable.getRowCount());
    this.maRows.forEach((r, n) => {
      const s = xSourceTable.maRows[n]!;
      r.assign(s);
      r.maCells.forEach((c, k) => c.cloneFrom(s.maCells[k]!));
    });
    this.maColumns.forEach((c, n) => c.assign(xSourceTable.maColumns[n]!));
    this.setModified();
  }

  init(nColumns: number, nRows: number): void {
    this.maRows = Array.from({ length: nRows }, (_, n) => new TableRow(n, Array.from({ length: nColumns }, () => this.createCell())));
    this.maColumns = Array.from({ length: nColumns }, (_, n) => new TableColumn(n));
  }

  getSdrTableObj(): SdrTableObj { return this.mpTableObj; }
  getRowCount(): number { return this.maRows.length; }
  getColumnCount(): number { return this.maColumns.length; }
  getRow(nRow: number): TableRow { return this.maRows[nRow]!; }
  getColumn(nColumn: number): TableColumn { return this.maColumns[nColumn]!; }
  getRows(): readonly TableRow[] { return this.maRows; }
  getColumns(): readonly TableColumn[] { return this.maColumns; }
  getCell(nCol: number, nRow: number): Cell | null { return this.maRows[nRow]?.maCells[nCol] ?? null; }
  /** The place of a cell. */
  findCell(pCell: Cell): CellPos | null {
    for (const r of this.maRows) { const n = r.maCells.indexOf(pCell); if (n >= 0) return { mnCol: n, mnRow: r.mnRow }; }
    return null;
  }

  private createCell(): Cell { return new Cell(this.mpTableObj); }
  setModified(): void { this.mpTableObj.setModified(); }

  insertColumns(nIndex: number, nCount: number): void {
    if (!nCount) return;
    nIndex = Math.min(nIndex, this.maColumns.length);
    this.maColumns.splice(nIndex, 0, ...Array.from({ length: nCount }, (_, n) => new TableColumn(nIndex + n)));
    for (const r of this.maRows) r.insertColumns(nIndex, Array.from({ length: nCount }, () => this.createCell()));

    const nRowCount = this.getRowCount();
    // check if cells merge over new columns
    for (let nCol = 0; nCol < nIndex; ++nCol) {
      for (let nRow = 0; nRow < nRowCount; ++nRow) {
        const xCell = this.getCell(nCol, nRow);
        let nColSpan = xCell && !xCell.isMerged() ? xCell.getColumnSpan() : 1;
        if (nColSpan !== 1 && nColSpan + nCol > nIndex) {
          // cell merges over newly created columns, so add the new columns to the merged cell
          const nRowSpan = xCell!.getRowSpan();
          nColSpan += nCount;
          this.merge(nCol, nRow, nColSpan, nRowSpan);
        }
      }
    }
    this.updateColumns();
    this.setModified();
  }

  removeColumns(nIndex: number, nCount: number): void {
    let nColCount = this.getColumnCount();
    if (!(nCount && nIndex >= 0 && nIndex < nColCount)) return;
    // clip removed columns to columns actually available
    if (nIndex + nCount > nColCount) nCount = nColCount - nIndex;
    // only rows before and inside the removed rows are considered
    nColCount = nIndex + nCount + 1;
    const nRowCount = this.getRowCount();

    // first check merged cells before and inside the removed rows
    for (let nCol = 0; nCol < nColCount; ++nCol) {
      for (let nRow = 0; nRow < nRowCount; ++nRow) {
        const xCell = this.getCell(nCol, nRow);
        const nColSpan = xCell && !xCell.isMerged() ? xCell.getColumnSpan() : 1;
        if (nColSpan <= 1) continue;
        if (nCol >= nIndex) {
          // current cell is inside the removed columns
          if (nCol + nColSpan > nIndex + nCount) {
            // current cells merges with columns after the removed columns
            const nRemove = nCount - nCol + nIndex;
            const xTargetCell = this.getCell(nIndex + nCount, nRow);
            if (xTargetCell) {
              xTargetCell.merge(nColSpan - nRemove, xCell!.getRowSpan());
              xTargetCell.replaceContentAndFormatting(xCell);
            }
          }
        } else if (nColSpan > nIndex - nCol) {
          // current cells spans inside the removed columns, so adjust
          const nRemove = Math.min(nCount, nCol + nColSpan - nIndex);
          xCell!.merge(nColSpan - nRemove, xCell!.getRowSpan());
        }
      }
    }

    // now remove the columns
    this.maColumns.splice(nIndex, nCount);
    for (const r of this.maRows) r.removeColumns(nIndex, nCount);
    this.updateColumns();
    this.setModified();
  }

  insertRows(nIndex: number, nCount: number): void {
    if (!nCount) return;
    nIndex = Math.min(nIndex, this.maRows.length);
    const nColCount = this.getColumnCount();
    this.maRows.splice(nIndex, 0, ...Array.from({ length: nCount }, (_, n) => new TableRow(nIndex + n, Array.from({ length: nColCount }, () => this.createCell()))));

    // check if cells merge over new columns
    for (let nRow = 0; nRow < nIndex; ++nRow) {
      for (let nCol = 0; nCol < nColCount; ++nCol) {
        const xCell = this.getCell(nCol, nRow);
        let nRowSpan = xCell && !xCell.isMerged() ? xCell.getRowSpan() : 1;
        if (nRowSpan > 1 && nRowSpan + nRow > nIndex) {
          // cell merges over newly created columns, so add the new columns to the merged cell
          const nColSpan = xCell!.getColumnSpan();
          nRowSpan += nCount;
          this.merge(nCol, nRow, nColSpan, nRowSpan);
        }
      }
    }
    this.updateRows();
    this.setModified();
  }

  removeRows(nIndex: number, nCount: number): void {
    let nRowCount = this.getRowCount();
    if (!(nCount && nIndex >= 0 && nIndex < nRowCount)) return;
    // clip removed rows to rows actually available
    if (nIndex + nCount > nRowCount) nCount = nRowCount - nIndex;
    // only rows before and inside the removed rows are considered
    nRowCount = nIndex + nCount + 1;
    const nColCount = this.getColumnCount();

    // first check merged cells before and inside the removed rows
    for (let nRow = 0; nRow < nRowCount; ++nRow) {
      for (let nCol = 0; nCol < nColCount; ++nCol) {
        const xCell = this.getCell(nCol, nRow);
        const nRowSpan = xCell && !xCell.isMerged() ? xCell.getRowSpan() : 1;
        if (nRowSpan <= 1) continue;
        if (nRow >= nIndex) {
          // current cell is inside the removed rows
          if (nRow + nRowSpan > nIndex + nCount) {
            // current cells merges with rows after the removed rows
            const nRemove = nCount - nRow + nIndex;
            const xTargetCell = this.getCell(nCol, nIndex + nCount);
            if (xTargetCell) {
              xTargetCell.merge(xCell!.getColumnSpan(), nRowSpan - nRemove);
              xTargetCell.replaceContentAndFormatting(xCell);
            }
          }
        } else if (nRowSpan > nIndex - nRow) {
          // current cells spans inside the removed rows, so adjust
          const nRemove = Math.min(nCount, nRow + nRowSpan - nIndex);
          xCell!.merge(xCell!.getColumnSpan(), nRowSpan - nRemove);
        }
      }
    }

    // now remove the rows
    this.maRows.splice(nIndex, nCount);
    this.updateRows();
    this.setModified();
  }

  /** deletes rows and columns that are completely merged. Must be called between BegUndo/EndUndo! */
  optimize(): void {
    if (!this.maRows.length || !this.maColumns.length) return;
    for (let nCol = this.getColumnCount() - 1; nCol > 0; nCol--) {
      if (this.maRows.every((r) => r.maCells[nCol]!.isMerged())) {
        const p = this.maColumns[nCol - 1]!;
        p.setWidth(this.maColumns[nCol]!.getWidth() + p.getWidth());
        this.removeColumns(nCol, 1);
      }
    }
    for (let nRow = this.getRowCount() - 1; nRow > 0; nRow--) {
      if (this.maRows[nRow]!.maCells.every((c) => c.isMerged())) {
        const p = this.maRows[nRow - 1]!;
        p.setHeight(this.maRows[nRow]!.getHeight() + p.getHeight());
        this.removeRows(nRow, 1);
      }
    }
  }

  merge(nCol: number, nRow: number, nColSpan: number, nRowSpan: number): void {
    const nLastRow = nRow + nRowSpan;
    const nLastCol = nCol + nColSpan;
    // merge first cell
    const xOriginCell = this.getCell(nCol, nRow);
    if (!xOriginCell) return;
    xOriginCell.merge(nColSpan, nRowSpan);
    let nTempCol = nCol + 1;
    // merge remaining cells
    for (; nRow < nLastRow; nRow++) {
      for (; nTempCol < nLastCol; nTempCol++) {
        const xCell = this.getCell(nTempCol, nRow);
        if (xCell && !xCell.isMerged()) {
          xCell.setMerged();
          xOriginCell.mergeContent(xCell);
        }
      }
      nTempCol = nCol;
    }
  }

  private updateRows(): void { this.maRows.forEach((r, n) => { r.mnRow = n; }); }
  private updateColumns(): void { this.maColumns.forEach((c, n) => { c.mnColumn = n; }); }
}

/**
 * The origin (top left cell) of the merge the cell (nMergedX, nMergedY) belongs to, or the cell
 * itself (tablelayouter.cxx).
 */
export function findMergeOrigin(xTable: TableModel, nMergedX: number, nMergedY: number): CellPos {
  // check if this cell already the origin or not merged at all
  if (!xTable.getCell(nMergedX, nMergedY)?.isMerged()) return { mnCol: nMergedX, mnRow: nMergedY };
  let bCheckVert = true, bCheckHorz = true;
  let nMinCol = 0, nMinRow = 0;
  let nStep = 1;
  /** checkMergeOrigin: true when the cell is the origin; null when it is a cell that ends the run. */
  const check = (nCellX: number, nCellY: number): boolean | null => {
    const xCell = xTable.getCell(nCellX, nCellY);
    if (xCell && !xCell.isMerged()) {
      if (nMergedX < xCell.getColumnSpan() + nCellX && nMergedY < xCell.getRowSpan() + nCellY) return true;
      return null;
    }
    return false;
  };
  do {
    if (bCheckVert) {
      const nRow = nMergedY - nStep;
      if (nRow >= nMinRow) {
        let nCol = nMergedX;
        for (let i = 0; i <= nStep && nCol >= nMinCol; i++, nCol--) {
          const b = check(nCol, nRow);
          if (b) return { mnCol: nCol, mnRow: nRow };
          if (b === null) {
            if (nCol === nMergedX) { nMinRow = nRow + 1; bCheckVert = false; }
            break;
          }
        }
      } else bCheckVert = false;
    }
    if (bCheckHorz) {
      const nCol = nMergedX - nStep;
      if (nCol >= nMinCol) {
        let nRow = nMergedY;
        for (let i = 0; i < nStep && nRow >= nMinRow; i++, nRow--) {
          const b = check(nCol, nRow);
          if (b) return { mnCol: nCol, mnRow: nRow };
          if (b === null) {
            if (nRow === nMergedY) { nMinCol = nCol + 1; bCheckHorz = false; }
            break;
          }
        }
      } else bCheckHorz = false;
    }
    nStep++;
  } while (bCheckVert || bCheckHorz);
  return { mnCol: nMergedX, mnRow: nMergedY };
}
