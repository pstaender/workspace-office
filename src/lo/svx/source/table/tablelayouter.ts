// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/table/tablelayouter.cxx partial
// @upstream svx/source/table/tablelayouter.hxx partial
// TableLayouter: the widths of the columns, the heights of the rows (at least their cells' texts),
// the cells' rectangles and the borders, where of two cells' lines at an edge the wider one wins.
// Left out: tables written from right to left, and findMergeOrigin, which is in tablemodel.ts.
import { Rectangle } from '../../../tools/source/generic/gen.ts';
import type { Cell } from './cell.ts';
import type { SvxBorderLine } from './tabledesign.ts';
import type { CellPos, TableModel } from './tablemodel.ts';

interface Layout { mnPos: number; mnSize: number; mnMinSize: number }
/** EdgeInfo: an edge's place in the table and how far it can go. */
export interface EdgeInfo { nIndex: number; nPosition: number; nMin: number; nMax: number }
/** gEmptyBorder: an edge without a line, which a missing cell border sets. */
const gEmptyBorder: SvxBorderLine = { nWidth: 0, aColor: '', eStyle: 'solid' };
type BorderLineMap = (SvxBorderLine | null)[][];

const openWidth = (r: Rectangle): number => r.Right() - r.Left();
const openHeight = (r: Rectangle): number => r.Bottom() - r.Top();

export class TableLayouter {
  private readonly mxTable: TableModel;
  private maColumns: Layout[] = [];
  private maRows: Layout[] = [];
  private maHorizontalBorders: BorderLineMap = [];
  private maVerticalBorders: BorderLineMap = [];

  constructor(xTableModel: TableModel) { this.mxTable = xTableModel; }

  private getRowCount(): number { return this.mxTable.getRowCount(); }
  private getColumnCount(): number { return this.mxTable.getColumnCount(); }

  getCellSize(xCell: Cell, rPos: CellPos): { width: number; height: number } {
    let width = 0, height = 0;
    if (!xCell.isMerged()) {
      for (let n = 0; n < Math.max(xCell.getRowSpan(), 1); n++) height += this.maRows[rPos.mnRow + n]?.mnSize ?? 0;
      for (let n = 0; n < Math.max(xCell.getColumnSpan(), 1); n++) width += this.maColumns[rPos.mnCol + n]?.mnSize ?? 0;
    }
    return { width, height };
  }

  /** The cell's area relative to the table (its right and bottom are its last points' ends), null for a merged one. */
  getCellArea(xCell: Cell, rPos: CellPos): { x: number; y: number; width: number; height: number } | null {
    if (xCell.isMerged() || !this.maColumns[rPos.mnCol] || !this.maRows[rPos.mnRow]) return null;
    return { x: this.maColumns[rPos.mnCol]!.mnPos, y: this.maRows[rPos.mnRow]!.mnPos, ...this.getCellSize(xCell, rPos) };
  }

  getRowHeight(nRow: number): number { return this.maRows[nRow]?.mnSize ?? 0; }
  getColumnWidth(nColumn: number): number { return this.maColumns[nColumn]?.mnSize ?? 0; }
  getMinimumColumnWidth(nColumn: number): number { return this.maColumns[nColumn]?.mnMinSize ?? 0; }

  calcPreferredColumnWidth(nColumn: number): number {
    let nRet = 0;
    for (let nRow = 0; nRow < this.maRows.length; ++nRow) {
      // Account for the space desired by spanned columns.
      // Only the last spanned cell will try to ensure sufficient space,
      // by looping through the previous columns, subtracting their portion.
      let nWish = 0;
      let nSpannedColumn = nColumn;
      let bFindSpan = true;
      while (bFindSpan && nSpannedColumn >= 0 && nSpannedColumn < this.maColumns.length) {
        // recursive function call gets earlier portion of spanned column.
        if (nSpannedColumn < nColumn) nWish -= this.calcPreferredColumnWidth(nSpannedColumn);
        let xCell = this.mxTable.getCell(nSpannedColumn, nRow);
        if (xCell && !xCell.isMerged() && (xCell.getColumnSpan() === 1 || nSpannedColumn < nColumn)) {
          nWish += xCell.calcPreferredWidth();
          bFindSpan = false;
        } else if (xCell && xCell.isMerged() && nColumn === nSpannedColumn && nColumn + 1 < this.maColumns.length) {
          xCell = this.mxTable.getCell(nColumn + 1, nRow);
          bFindSpan = !!xCell && !xCell.isMerged();
        }
        nSpannedColumn--;
      }
      nRet = Math.max(nRet, nWish);
    }
    return Math.ceil(nRet);
  }

  // --- borders ---

  isEdgeVisible(nEdgeX: number, nEdgeY: number, bHorizontal: boolean): boolean {
    return !!(bHorizontal ? this.maHorizontalBorders : this.maVerticalBorders)[nEdgeX]?.[nEdgeY];
  }
  /** returns the requested borderline or a null pointer if there is no border at this edge */
  getBorderLine(nEdgeX: number, nEdgeY: number, bHorizontal: boolean): SvxBorderLine | null {
    const p = (bHorizontal ? this.maHorizontalBorders : this.maVerticalBorders)[nEdgeX]?.[nEdgeY] ?? null;
    return p === gEmptyBorder ? null : p;
  }

  getHorizontalEdges(): EdgeInfo[] {
    const aReturn: EdgeInfo[] = [];
    const nRowSize = this.maRows.length;
    for (let i = 0; i <= nRowSize; i++) {
      const nEdge = i === nRowSize ? this.maRows[i - 1]!.mnPos + this.maRows[i - 1]!.mnSize : this.maRows[i]!.mnPos;
      // (upstream's minimum is a constant 600; the row's own minimum is kept by the layout)
      aReturn.push({ nIndex: i, nPosition: nEdge, nMin: i > 0 ? this.maRows[i - 1]!.mnPos + 600 : nEdge, nMax: 0x0fffffff });
    }
    return aReturn;
  }
  getVerticalEdges(): EdgeInfo[] {
    const aReturn: EdgeInfo[] = [];
    const nColCount = this.maColumns.length;
    for (let i = 0; i <= nColCount; i++) {
      const nEdge = i === nColCount ? this.maColumns[i - 1]!.mnPos + this.maColumns[i - 1]!.mnSize : this.maColumns[i]!.mnPos;
      const nMin = i > 0 ? this.maColumns[i - 1]!.mnPos + this.getMinimumColumnWidth(i - 1) : nEdge;
      const nMax = i < nColCount ? this.maColumns[i]!.mnPos + this.maColumns[i]!.mnSize - this.getMinimumColumnWidth(i) : 0x0fffffff;
      aReturn.push({ nIndex: i, nPosition: nEdge, nMin, nMax });
    }
    return aReturn;
  }

  // --- layout ---

  private distribute(rLayouts: Layout[], nDistribute: number): number {
    // break loops after 100 runs to avoid freezing office due to developer error
    let nSafe = 100;
    const nCount = rLayouts.length;
    let bConstrainsBroken = false;
    do {
      bConstrainsBroken = false;
      // first enforce minimum size constrains on all entities
      for (const rLayout of rLayouts) {
        if (rLayout.mnSize < rLayout.mnMinSize) {
          nDistribute -= rLayout.mnMinSize - rLayout.mnSize;
          rLayout.mnSize = rLayout.mnMinSize;
        }
      }
      // calculate current width
      // if nDistribute is < 0 (shrinking), entities that are already
      // at minimum width are not counted
      let nCurrentWidth = 0;
      for (const rLayout of rLayouts) if (nDistribute > 0 || rLayout.mnSize > rLayout.mnMinSize) nCurrentWidth += rLayout.mnSize;
      // now distribute over entities
      if (nCurrentWidth !== 0 && nDistribute !== 0) {
        let nDistributed = nDistribute;
        for (let nIndex = 0; nIndex < nCount; ++nIndex) {
          const rLayout = rLayouts[nIndex]!;
          if (nDistribute > 0 || rLayout.mnSize > rLayout.mnMinSize) {
            let n = nDistributed; // for last entity use up rest
            if (nIndex !== nCount - 1) n = Math.trunc((nDistribute * rLayout.mnSize) / nCurrentWidth);
            rLayout.mnSize += n;
            nDistributed -= n;
            if (rLayout.mnSize < rLayout.mnMinSize) bConstrainsBroken = true;
          }
        }
      }
    } while (bConstrainsBroken && --nSafe);
    return rLayouts.reduce((s, l) => s + l.mnSize, 0);
  }

  /** What is left goes to the columns or rows of optimal size. */
  private static distributeOptimal(rLayouts: Layout[], aOptimal: number[], nLeft: number): void {
    let nDistribute = Math.trunc(nLeft / aOptimal.length);
    aOptimal.forEach((n, i) => {
      if (i === aOptimal.length - 1) nDistribute = nLeft;
      rLayouts[n]!.mnSize += nDistribute;
      nLeft -= nDistribute;
    });
  }

  private LayoutTableWidth(rArea: Rectangle, bFit: boolean): Rectangle {
    const nColCount = this.getColumnCount();
    const nRowCount = this.getRowCount();
    if (nColCount === 0) return rArea;
    const aMergedCells: Cell[][] = Array.from({ length: nColCount }, () => []);
    const aOptimalColumns: number[] = [];

    // first calculate current width and initial minimum width per column,
    // merged cells will be counted later
    let nCurrentWidth = 0;
    for (let nCol = 0; nCol < nColCount; nCol++) {
      let nMinWidth = 0;
      let bIsEmpty = true; // check if all cells in this column are merged
      for (let nRow = 0; nRow < nRowCount; ++nRow) {
        const xCell = this.mxTable.getCell(nCol, nRow);
        if (xCell && !xCell.isMerged()) {
          bIsEmpty = false;
          const nColSpan = xCell.getColumnSpan();
          // merged cells will be evaluated later
          if (nColSpan > 1) aMergedCells[Math.min(nCol + nColSpan, nColCount) - 1]!.push(xCell);
          else nMinWidth = Math.max(nMinWidth, xCell.getMinimumWidth());
        }
      }
      const l = this.maColumns[nCol]!;
      l.mnMinSize = nMinWidth;
      if (bIsEmpty) {
        l.mnSize = 0;
      } else {
        const c = this.mxTable.getColumn(nCol);
        let nColWidth = 0;
        if (c.isOptimalWidth()) aOptimalColumns.push(nCol);
        else nColWidth = c.getWidth();
        l.mnSize = Math.max(nColWidth, nMinWidth);
        nCurrentWidth += l.mnSize;
      }
    }

    // if we have optimal sized rows, distribute what is given (left)
    if (!bFit && aOptimalColumns.length && nCurrentWidth < openWidth(rArea)) TableLayouter.distributeOptimal(this.maColumns, aOptimalColumns, openWidth(rArea) - nCurrentWidth);

    // now check if merged cells fit
    for (let nCol = 1; nCol < nColCount; ++nCol) {
      let bChanges = false;
      const l = this.maColumns[nCol]!;
      const nOldSize = l.mnSize;
      for (const xCell of aMergedCells[nCol]!) {
        let nMinWidth = xCell.getMinimumWidth();
        for (let nMCol = nCol - xCell.getColumnSpan() + 1; nMCol > 0 && nMCol < nCol; ++nMCol) nMinWidth -= this.maColumns[nMCol]!.mnSize;
        if (nMinWidth > l.mnMinSize) l.mnMinSize = nMinWidth;
        if (nMinWidth > l.mnSize) { l.mnSize = nMinWidth; bChanges = true; }
      }
      if (bChanges) nCurrentWidth += l.mnSize - nOldSize;
    }

    // now scale if wanted and needed
    if (bFit && nCurrentWidth !== openWidth(rArea)) this.distribute(this.maColumns, openWidth(rArea) - nCurrentWidth);

    // last step, update left edges
    let nNewWidth = 0;
    for (let nCol = 0; nCol < nColCount; ++nCol) {
      const l = this.maColumns[nCol]!;
      l.mnPos = nNewWidth;
      nNewWidth += l.mnSize;
      if (bFit) this.mxTable.getColumn(nCol).setWidth(l.mnSize);
    }
    const aArea = new Rectangle(rArea.Left(), rArea.Top(), rArea.Left() + nNewWidth - 1, rArea.Bottom());
    this.updateCells(aArea);
    return aArea;
  }

  private LayoutTableHeight(rArea: Rectangle, bFit: boolean): Rectangle {
    const nColCount = this.getColumnCount();
    const nRowCount = this.getRowCount();
    if (nRowCount === 0) return rArea;
    const aMergedCells: Cell[][] = Array.from({ length: nRowCount }, () => []);
    const aOptimalRows: number[] = [];

    // first calculate current height and initial minimum size per column,
    // merged cells will be counted later
    let nCurrentHeight = 0;
    for (let nRow = 0; nRow < nRowCount; ++nRow) {
      let nMinHeight = 0;
      let bIsEmpty = true; // check if all cells in this row are merged
      for (let nCol = 0; nCol < nColCount; ++nCol) {
        const xCell = this.mxTable.getCell(nCol, nRow);
        if (xCell && !xCell.isMerged()) {
          bIsEmpty = false;
          const nRowSpan = xCell.getRowSpan();
          // merged cells will be evaluated later
          if (nRowSpan > 1) aMergedCells[Math.min(nRow + nRowSpan, nRowCount) - 1]!.push(xCell);
          else nMinHeight = Math.max(nMinHeight, xCell.getMinimumHeight());
        }
      }
      const l = this.maRows[nRow]!;
      l.mnMinSize = nMinHeight;
      if (bIsEmpty) {
        l.mnSize = 0;
      } else {
        const r = this.mxTable.getRow(nRow);
        let nRowHeight = 0;
        if (r.isOptimalHeight()) aOptimalRows.push(nRow);
        else nRowHeight = r.getHeight();
        l.mnSize = Math.max(nRowHeight, nMinHeight);
        nCurrentHeight += l.mnSize;
      }
    }

    // if we have optimal sized rows, distribute what is given (left)
    if (!bFit && aOptimalRows.length && nCurrentHeight < openHeight(rArea)) TableLayouter.distributeOptimal(this.maRows, aOptimalRows, openHeight(rArea) - nCurrentHeight);

    // now check if merged cells fit
    for (let nRow = 1; nRow < nRowCount; ++nRow) {
      let bChanges = false;
      const l = this.maRows[nRow]!;
      const nOldSize = l.mnSize;
      for (const xCell of aMergedCells[nRow]!) {
        let nMinHeight = xCell.getMinimumHeight();
        for (let nMRow = nRow - xCell.getRowSpan() + 1; nMRow > 0 && nMRow < nRow; ++nMRow) nMinHeight -= this.maRows[nMRow]!.mnSize;
        if (nMinHeight > l.mnMinSize) l.mnMinSize = nMinHeight;
        if (nMinHeight > l.mnSize) { l.mnSize = nMinHeight; bChanges = true; }
      }
      if (bChanges) nCurrentHeight += l.mnSize - nOldSize;
    }

    // now scale if wanted and needed
    if (bFit && nCurrentHeight !== openHeight(rArea)) this.distribute(this.maRows, openHeight(rArea) - nCurrentHeight);

    // last step, update left edges
    let nNewHeight = 0;
    for (let nRow = 0; nRow < nRowCount; ++nRow) {
      const l = this.maRows[nRow]!;
      l.mnPos = nNewHeight;
      nNewHeight += l.mnSize;
      if (bFit) this.mxTable.getRow(nRow).setHeight(l.mnSize);
    }
    const aArea = new Rectangle(rArea.Left(), rArea.Top(), rArea.Right(), rArea.Top() + nNewHeight - 1);
    this.updateCells(aArea);
    return aArea;
  }

  /** try to fit the table into the given rectangle.
      If the rectangle is too small, it will be grown to fit the table. */
  LayoutTable(rRectangle: Rectangle, bFitWidth: boolean, bFitHeight: boolean): Rectangle {
    const empty = (n: number): Layout[] => Array.from({ length: n }, () => ({ mnPos: 0, mnSize: 0, mnMinSize: 0 }));
    if (this.maRows.length !== this.getRowCount()) this.maRows = empty(this.getRowCount());
    if (this.maColumns.length !== this.getColumnCount()) this.maColumns = empty(this.getColumnCount());
    let r = this.LayoutTableWidth(rRectangle, bFitWidth);
    r = this.LayoutTableHeight(r, bFitHeight);
    this.UpdateBorderLayout();
    return r;
  }

  updateCells(rRectangle: Rectangle): void {
    for (let mnRow = 0; mnRow < this.getRowCount(); mnRow++) {
      for (let mnCol = 0; mnCol < this.getColumnCount(); mnCol++) {
        const xCell = this.mxTable.getCell(mnCol, mnRow)!;
        const a = this.getCellArea(xCell, { mnCol, mnRow });
        if (a) xCell.setCellRect(new Rectangle(rRectangle.Left() + a.x, rRectangle.Top() + a.y, rRectangle.Left() + a.x + a.width, rRectangle.Top() + a.y + a.height));
      }
    }
  }

  private static HasPriority(pThis: SvxBorderLine, pOther: SvxBorderLine | null): boolean {
    if (pThis === gEmptyBorder && pOther !== null) return false;
    if (!pOther || pOther === gEmptyBorder) return true;
    if (pThis.nWidth > pOther.nWidth) return true;
    if (pThis.nWidth < pOther.nWidth) return false;
    // (a double line has an inner width)
    return !(pThis.eStyle === 'double' && pOther.eStyle !== 'double');
  }
  private static SetBorder(rMap: BorderLineMap, nCol: number, nRow: number, pLine: SvxBorderLine | null): void {
    const p = pLine ?? gEmptyBorder;
    const c = rMap[nCol];
    if (c && nRow < c.length && TableLayouter.HasPriority(p, c[nRow]!)) c[nRow] = p;
  }

  UpdateBorderLayout(): void {
    const nColCount = this.getColumnCount();
    const nRowCount = this.getRowCount();
    const make = (): BorderLineMap => Array.from({ length: nColCount + 1 }, () => new Array<SvxBorderLine | null>(nRowCount + 1).fill(null));
    this.maHorizontalBorders = make();
    this.maVerticalBorders = make();
    for (let mnRow = 0; mnRow < nRowCount; mnRow++) {
      for (let mnCol = 0; mnCol < nColCount; mnCol++) {
        const xCell = this.mxTable.getCell(mnCol, mnRow)!;
        // (a merged cell's lines would lie inside the merged one's area, which its painting leaves out)
        if (xCell.isMerged()) continue;
        const a = xCell.GetBox();
        const nLastRow = xCell.getRowSpan() + mnRow;
        const nLastCol = xCell.getColumnSpan() + mnCol;
        for (let nRow = mnRow; nRow < nLastRow; nRow++) {
          TableLayouter.SetBorder(this.maVerticalBorders, mnCol, nRow, a.pLeft);
          TableLayouter.SetBorder(this.maVerticalBorders, nLastCol, nRow, a.pRight);
        }
        for (let nCol = mnCol; nCol < nLastCol; nCol++) {
          TableLayouter.SetBorder(this.maHorizontalBorders, nCol, mnRow, a.pTop);
          TableLayouter.SetBorder(this.maHorizontalBorders, nCol, nLastRow, a.pBottom);
        }
      }
    }
  }

  DistributeColumns(rArea: Rectangle, nFirstCol: number, nLastCol: number, bOptimize: boolean, bMinimize: boolean): Rectangle {
    const nColCount = this.getColumnCount();
    // special case - optimize a single column
    if ((bOptimize || bMinimize) && nFirstCol === nLastCol) {
      const nWish = this.calcPreferredColumnWidth(nFirstCol);
      if (nWish < this.getColumnWidth(nFirstCol)) {
        this.mxTable.getColumn(nFirstCol).setWidth(nWish);
        // FitWidth automatically distributes the new excess space
        rArea = this.LayoutTable(rArea, !bMinimize, false);
      }
    }
    if (nFirstCol < 0 || nFirstCol >= nLastCol || nLastCol >= nColCount) return rArea;

    let nAllWidth = 0;
    let fAllWish = 0;
    let nUnused = 0;
    const aWish: number[] = [];
    for (let nCol = nFirstCol; nCol <= nLastCol; ++nCol) nAllWidth += this.getColumnWidth(nCol);
    const nEqualWidth = Math.trunc(nAllWidth / (nLastCol - nFirstCol + 1));

    // pass 1 - collect unneeded space (from an equal width perspective)
    if (bMinimize || bOptimize) {
      for (let nCol = nFirstCol; nCol <= nLastCol; ++nCol) {
        const n = this.calcPreferredColumnWidth(nCol);
        aWish.push(n);
        fAllWish += n;
        if (n < nEqualWidth) nUnused += nEqualWidth - n;
      }
    }
    const nDistributeExcess = nAllWidth - fAllWish;

    let nWidth = nEqualWidth;
    for (let nCol = nFirstCol; nCol <= nLastCol; ++nCol) {
      if (!bMinimize && nCol === nLastCol) {
        nWidth = nAllWidth; // last column gets rounding/logic errors
      } else if ((bMinimize || bOptimize) && fAllWish) {
        // pass 2 - first come, first served when requesting from the
        //  unneeded pool, or proportionally allocate excess.
        const n = aWish[nCol - nFirstCol]!;
        if (n > nEqualWidth + nUnused) {
          nWidth = nEqualWidth + nUnused;
          nUnused = 0;
        } else {
          nWidth = n;
          if (n > nEqualWidth) nUnused -= n - nEqualWidth;
          if (!bMinimize && nDistributeExcess > 0) nWidth = Math.trunc(nWidth + (nWidth / fAllWish) * nDistributeExcess);
        }
      }
      this.mxTable.getColumn(nCol).setWidth(nWidth);
      nAllWidth -= nWidth;
    }
    return this.LayoutTable(rArea, !bMinimize, false);
  }

  DistributeRows(rArea: Rectangle, nFirstRow: number, nLastRow: number, bOptimize: boolean, bMinimize: boolean): Rectangle {
    const nRowCount = this.getRowCount();
    let nMinHeight = 0;
    // special case - minimize a single row
    if (bMinimize && nFirstRow === nLastRow) {
      const nWish = Math.max(this.maRows[nFirstRow]!.mnMinSize, nMinHeight);
      if (nWish < this.getRowHeight(nFirstRow)) {
        this.mxTable.getRow(nFirstRow).setHeight(nWish);
        rArea = this.LayoutTable(rArea, false, !bMinimize);
      }
    }
    if (nFirstRow < 0 || nFirstRow >= nLastRow || nLastRow >= nRowCount) return rArea;

    let nAllHeight = 0;
    let nMaxHeight = 0;
    for (let nRow = nFirstRow; nRow <= nLastRow; ++nRow) {
      nMinHeight = Math.max(this.maRows[nRow]!.mnMinSize, nMinHeight);
      nMaxHeight = Math.max(this.maRows[nRow]!.mnSize, nMaxHeight);
      nAllHeight += this.maRows[nRow]!.mnSize;
    }
    const nRows = nLastRow - nFirstRow + 1;
    let nHeight = Math.trunc(nAllHeight / nRows);
    const grow = (n: number): void => { rArea = new Rectangle(rArea.Left(), rArea.Top(), rArea.Right(), rArea.Bottom() + n); };
    if (!bMinimize && nHeight < nMaxHeight) {
      if (!bOptimize) {
        grow(nRows * nMaxHeight - nAllHeight);
        nHeight = nMaxHeight;
        nAllHeight = nRows * nMaxHeight;
      } else if (nHeight < nMinHeight) {
        grow(nRows * nMinHeight - nAllHeight);
        nHeight = nMinHeight;
        nAllHeight = nRows * nMinHeight;
      }
    }
    for (let nRow = nFirstRow; nRow <= nLastRow; ++nRow) {
      if (bMinimize) nHeight = this.maRows[nRow]!.mnMinSize;
      else if (nRow === nLastRow) nHeight = nAllHeight; // last row get round errors
      this.mxTable.getRow(nRow).setHeight(nHeight);
      nAllHeight -= nHeight;
    }
    return this.LayoutTable(rArea, false, !bMinimize);
  }
}
