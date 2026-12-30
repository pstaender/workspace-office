// SPDX-License-Identifier: MPL-2.0
// @upstream include/svx/svdotable.hxx reduced
// @upstream svx/source/table/svdotable.cxx reduced
// SdrTableObj with its SdrTableObjImpl: a table on a page, its model, its layout, its table style
// with the style settings, moving between its cells, the hit test, and dragging its edges.
// Reduced: the layout is made when it is asked for (ensureLayout) after a change of the model, of
// the text being edited or of the fonts, instead of by listeners; there are no tables written from
// right to left or top to bottom, no listeners of the table style, and undo keeps clones. The
// document gives the outliner that measures the cells' texts; without one (a document not shown)
// the rows have their set heights.
import { Rectangle, type Point } from '../../../tools/source/generic/gen.ts';
import { SdrObjKind, SdrObject } from '../svdraw/svdobj.ts';
import type { Cell } from './cell.ts';
import type { TableDesignStyle } from './tabledesign.ts';
import { TableLayouter } from './tablelayouter.ts';
import { TableModel, findMergeOrigin, type CellPos } from './tablemodel.ts';

/** Measures cells' texts (the draw outliner of the model, and the edit outliner of the cell being edited). */
export interface CellOutliner {
  /** Changes when the measures do (fonts loaded). */
  readonly nVersion: number;
  /** The height of the cell's text in a width, 1/100 mm. */
  GetTextHeight(rCell: Cell, nWidth: number): number;
  /** The width of the cell's text without wrapping (EditEngine::CalcTextWidth). */
  GetTextWidth(rCell: Cell): number;
}
/** What a table object needs from its document (SdrModel). */
export interface SdrTableHost { GetCellOutliner(): CellOutliner | null }

export interface TableStyleSettings {
  mbUseFirstRow: boolean;
  mbUseLastRow: boolean;
  mbUseFirstColumn: boolean;
  mbUseLastColumn: boolean;
  mbUseRowBanding: boolean;
  mbUseColumnBanding: boolean;
}
export const DEFAULT_TABLE_STYLE_SETTINGS: Readonly<TableStyleSettings> = { mbUseFirstRow: true, mbUseLastRow: false, mbUseFirstColumn: false, mbUseLastColumn: false, mbUseRowBanding: true, mbUseColumnBanding: false };

export type TableHitKind = 'NONE' | 'Cell' | 'CellTextArea' | 'HorizontalBorder' | 'VerticallBorder';

export class SdrTableObj extends SdrObject {
  private mpModel: SdrTableHost | null;
  private mxTable: TableModel;
  private mpLayouter: TableLayouter;
  private maTableStyle: Readonly<TableStyleSettings> = DEFAULT_TABLE_STYLE_SETTINGS;
  private mxTableStyle: TableDesignStyle | null = null;
  /** SdrTableObj::maLogicRect: the rectangle asked for; the layout may be larger. */
  private maTableRect: Rectangle;
  /** getRectangle(): the rectangle of the layout. */
  private maRectangle: Rectangle;
  private mbDirty = true;
  private mbInLayout = false;
  private mnOutlinerVersion = -1;

  constructor(rSdrModel: SdrTableHost | null, rNewRect: Rectangle, nColumns: number, nRows: number, pSource?: SdrTableObj) {
    super(SdrObjKind.Table, rNewRect);
    this.mpModel = rSdrModel;
    this.maTableRect = rNewRect.clone();
    this.maRectangle = rNewRect.clone();
    if (pSource) {
      this.maTableStyle = pSource.maTableStyle;
      this.mxTableStyle = pSource.mxTableStyle;
      this.mxTable = new TableModel(this, pSource.mxTable);
      this.mpLayouter = new TableLayouter(this.mxTable);
    } else {
      this.mxTable = new TableModel(this);
      this.mxTable.init(Math.max(1, nColumns), Math.max(1, nRows));
      this.mpLayouter = new TableLayouter(this.mxTable);
      this.maRectangle = this.mpLayouter.LayoutTable(this.maRectangle, true, true);
      this.maTableRect = this.maRectangle.clone();
    }
  }

  /** The document (getSdrModelFromSdrObject); an object pasted into another document gets that one. */
  SetSdrModel(p: SdrTableHost | null): void { this.mpModel = p; this.mbDirty = true; }
  getOutliner(): CellOutliner | null { return this.mpModel?.GetCellOutliner() ?? null; }

  getTable(): TableModel { return this.mxTable; }
  getTableLayouter(): TableLayouter { this.ensureLayout(); return this.mpLayouter; }
  getColumnCount(): number { return this.mxTable.getColumnCount(); }
  getRowCount(): number { return this.mxTable.getRowCount(); }
  getCell(rPos: CellPos): Cell | null { return this.mxTable.getCell(rPos.mnCol, rPos.mnRow); }

  // --- layout ---

  /** The model, a cell or the edited text changed: the table is laid out again when it is next asked for. */
  setModified(): void { if (!this.mbInLayout) this.mbDirty = true; }

  ensureLayout(): void {
    if (this.mbInLayout) return;
    const nVersion = this.getOutliner()?.nVersion ?? -1;
    if (!this.mbDirty && nVersion === this.mnOutlinerVersion) return;
    this.mnOutlinerVersion = nVersion;
    // SdrTableObjImpl::update
    this.Layout(() => {
      this.ApplyCellStyles();
      return this.mpLayouter.LayoutTable(this.maTableRect, false, false);
    });
  }
  private Layout(f: () => Rectangle): void {
    this.mbInLayout = true;
    try { this.maRectangle = f(); } finally { this.mbInLayout = false; }
    this.mbDirty = false;
  }

  private ApplyCellStyles(): void {
    if (!this.mxTableStyle) return;
    const nColCount = this.getColumnCount();
    const nRowCount = this.getRowCount();
    const rStyle = this.maTableStyle;
    const t = this.mxTableStyle;
    for (let mnRow = 0; mnRow < nRowCount; ++mnRow) {
      const bFirstRow = mnRow === 0 && rStyle.mbUseFirstRow;
      const bLastRow = mnRow === nRowCount - 1 && rStyle.mbUseLastRow;
      for (let mnCol = 0; mnCol < nColCount; ++mnCol) {
        // first and last row win first, if used and available
        let xStyle = bFirstRow ? t.getByName('first-row') : bLastRow ? t.getByName('last-row') : null;
        // next come first and last column, if used and available
        if (!xStyle) {
          if (rStyle.mbUseFirstColumn && mnCol === 0) xStyle = t.getByName('first-column');
          else if (rStyle.mbUseLastColumn && mnCol === nColCount - 1) xStyle = t.getByName('last-column');
        }
        if (!xStyle && rStyle.mbUseRowBanding) xStyle = t.getByName((mnRow & 1) === 0 ? 'even-rows' : 'odd-rows');
        if (!xStyle && rStyle.mbUseColumnBanding) xStyle = t.getByName((mnCol & 1) === 0 ? 'even-columns' : 'odd-columns');
        // use default cell style if non found yet
        xStyle ??= t.getByName('body');
        if (xStyle) this.mxTable.getCell(mnCol, mnRow)!.SetCellStyleSheet(xStyle);
      }
    }
  }

  getTableStyle(): TableDesignStyle | null { return this.mxTableStyle; }
  setTableStyle(p: TableDesignStyle | null): void { this.mxTableStyle = p; if (!p) for (const r of this.mxTable.getRows()) for (const c of r.maCells) c.SetCellStyleSheet(null); this.mbDirty = true; }
  getTableStyleSettings(): Readonly<TableStyleSettings> { return this.maTableStyle; }
  setTableStyleSettings(r: Readonly<TableStyleSettings>): void { this.maTableStyle = r; this.mbDirty = true; }

  // --- the rectangle ---

  override GetSnapRect(): Rectangle { this.ensureLayout(); return this.maRectangle.clone(); }
  override GetLogicRect(): Rectangle { return this.GetSnapRect(); }
  /** NbcSetLogicRect: a changed width or height is distributed over the columns or rows. */
  override SetLogicRect(rRect: Rectangle): void {
    this.ensureLayout();
    const bWidth = rRect.Right() - rRect.Left() !== this.maRectangle.Right() - this.maRectangle.Left();
    const bHeight = rRect.Bottom() - rRect.Top() !== this.maRectangle.Bottom() - this.maRectangle.Top();
    this.maTableRect = rRect.clone();
    this.Layout(() => this.mpLayouter.LayoutTable(this.maTableRect, bWidth, bHeight));
  }
  override SetSnapRect(rRect: Rectangle): void { this.SetLogicRect(rRect); }
  /** The rectangle without distributing it (SetSkipChangeLayout: an importer's position and size, the columns and rows having theirs). */
  SetRectangle(rRect: Rectangle): void { this.maTableRect = rRect.clone(); this.mbDirty = true; }
  override NbcMove(nDx: number, nDy: number): void {
    const move = (r: Rectangle): Rectangle => new Rectangle(r.Left() + nDx, r.Top() + nDy, r.Right() + nDx, r.Bottom() + nDy);
    this.maTableRect = move(this.maTableRect);
    this.maRectangle = move(this.maRectangle);
    if (!this.mbDirty) { this.mbInLayout = true; this.mpLayouter.updateCells(this.maRectangle); this.mbInLayout = false; }
  }

  DistributeColumns(nFirstCol: number, nLastCol: number, bOptimize: boolean, bMinimize: boolean): void {
    this.ensureLayout();
    this.Layout(() => this.mpLayouter.DistributeColumns(this.maRectangle, nFirstCol, nLastCol, bOptimize, bMinimize));
    this.mbDirty = true;
  }
  DistributeRows(nFirstRow: number, nLastRow: number, bOptimize: boolean, bMinimize: boolean): void {
    this.ensureLayout();
    this.Layout(() => this.mpLayouter.DistributeRows(this.maRectangle, nFirstRow, nLastRow, bOptimize, bMinimize));
    this.mbDirty = true;
  }

  /** SdrTableObjImpl::DragEdge: an edge moved by nOffset, the column or row before it (and the column after it) changing. */
  DragEdge(bHorizontal: boolean, nEdge: number, nOffset: number): void {
    this.ensureLayout();
    if (nEdge < 0) return;
    if (bHorizontal) {
      if (nEdge <= this.getRowCount()) {
        const n = !nEdge ? nEdge : nEdge - 1;
        let nHeight = this.mpLayouter.getRowHeight(n);
        if (nEdge === 0) nHeight -= nOffset; else nHeight += nOffset;
        this.mxTable.getRow(n).setHeight(nHeight);
      }
    } else if (nEdge <= this.getColumnCount()) {
      if (nEdge > 0) this.mxTable.getColumn(nEdge - 1).setWidth(this.mpLayouter.getColumnWidth(nEdge - 1) + nOffset);
      /* To prevent the table resizing on edge dragging */
      if (nEdge > 0 && nEdge < this.getColumnCount()) this.mxTable.getColumn(nEdge).setWidth(Math.max(this.mpLayouter.getColumnWidth(nEdge) - nOffset, 0));
    }
    this.mbDirty = true;
  }

  // --- moving between the cells ---

  static getFirstCell(): CellPos { return { mnCol: 0, mnRow: 0 }; }
  getLastCell(): CellPos { return { mnCol: this.getColumnCount() - 1, mnRow: this.getRowCount() - 1 }; }

  getPreviousCell(rPos: CellPos, bEdgeTravel: boolean): CellPos {
    const aPos = { ...rPos };
    if (this.getCell(aPos)?.isMerged()) aPos.mnCol = findMergeOrigin(this.mxTable, aPos.mnCol, aPos.mnRow).mnCol;
    if (aPos.mnCol > 0) --aPos.mnCol;
    else if (bEdgeTravel && aPos.mnRow > 0) {
      aPos.mnCol = this.getColumnCount() - 1;
      --aPos.mnRow;
    }
    return aPos;
  }
  getNextCell(rPos: CellPos, bEdgeTravel: boolean): CellPos {
    let aPos = { ...rPos };
    let xCell = this.getCell(aPos);
    if (xCell) {
      if (xCell.isMerged()) {
        aPos = findMergeOrigin(this.mxTable, aPos.mnCol, aPos.mnRow);
        xCell = this.getCell(aPos);
        if (xCell) {
          aPos.mnCol += xCell.getColumnSpan();
          aPos.mnRow = rPos.mnRow;
        }
      } else {
        aPos.mnCol += xCell.getColumnSpan();
      }
      if (aPos.mnCol < this.getColumnCount()) return aPos;
      if (bEdgeTravel && aPos.mnRow + 1 < this.getRowCount()) return { mnCol: 0, mnRow: aPos.mnRow + 1 };
    }
    // last cell reached, no traveling possible
    return rPos;
  }
  getPreviousRow(rPos: CellPos, bEdgeTravel: boolean): CellPos {
    const aPos = { ...rPos };
    if (this.getCell(aPos)?.isMerged()) aPos.mnRow = findMergeOrigin(this.mxTable, aPos.mnCol, aPos.mnRow).mnRow;
    if (aPos.mnRow > 0) --aPos.mnRow;
    else if (bEdgeTravel && aPos.mnCol > 0) {
      aPos.mnRow = this.getRowCount() - 1;
      --aPos.mnCol;
    }
    return aPos;
  }
  getNextRow(rPos: CellPos, bEdgeTravel: boolean): CellPos {
    let aPos = { ...rPos };
    let xCell = this.getCell(rPos);
    if (xCell) {
      if (xCell.isMerged()) {
        aPos = findMergeOrigin(this.mxTable, aPos.mnCol, aPos.mnRow);
        xCell = this.getCell(aPos);
        aPos.mnCol = rPos.mnCol;
      }
      if (xCell) aPos.mnRow += xCell.getRowSpan();
      if (aPos.mnRow < this.getRowCount()) return aPos;
      if (bEdgeTravel && aPos.mnCol + 1 < this.getColumnCount()) {
        aPos.mnRow = 0;
        aPos.mnCol += 1;
        while (aPos.mnCol < this.getColumnCount()) {
          xCell = this.getCell(aPos);
          if (xCell && !xCell.isMerged()) return aPos;
          aPos.mnCol += 1;
        }
      }
    }
    // last position reached, no more traveling possible
    return rPos;
  }

  /**
   * CheckTableHit: what of the table is at a point (1/100 mm) and its cell, or its edge (the
   * number of the edge in rnX or rnY).
   */
  CheckTableHit(rPos: Point, aTol: number): { eKind: TableHitKind; aPos: CellPos } {
    this.ensureLayout();
    const nColCount = this.getColumnCount();
    const nRowCount = this.getRowCount();
    let rnX = 0, rnY = 0;
    let nX = rPos.X() - this.maRectangle.Left();
    let nY = rPos.Y() - this.maRectangle.Top();
    if (nX < -aTol || nX > this.maRectangle.GetWidth() + aTol || nY < -aTol || nY > this.maRectangle.GetHeight() + aTol) return { eKind: 'NONE', aPos: { mnCol: 0, mnRow: 0 } };

    // get vertical edge number and check for a hit
    let bVrtHit = false;
    while (rnX <= nColCount) {
      if (Math.abs(nX) <= aTol) { bVrtHit = true; break; }
      if (rnX === nColCount || nX < 0) break;
      if (nX - this.mpLayouter.getColumnWidth(rnX) < -aTol) break;
      nX -= this.mpLayouter.getColumnWidth(rnX);
      rnX++;
    }
    // get horizontal edge number and check for a hit
    let bHrzHit = false;
    while (rnY <= nRowCount) {
      if (Math.abs(nY) <= aTol) { bHrzHit = true; break; }
      if (rnY === nRowCount || nY < 0) break;
      if (nY - this.mpLayouter.getRowHeight(rnY) < -aTol) break;
      nY -= this.mpLayouter.getRowHeight(rnY);
      rnY++;
    }
    const nCellY = Math.min(rnY, nRowCount - 1), nCellX = Math.min(rnX, nColCount - 1);
    if (bVrtHit && this.mpLayouter.isEdgeVisible(rnX, nCellY, false)) return { eKind: 'VerticallBorder', aPos: { mnCol: rnX, mnRow: nCellY } };
    if (bHrzHit && this.mpLayouter.isEdgeVisible(nCellX, rnY, true)) return { eKind: 'HorizontalBorder', aPos: { mnCol: nCellX, mnRow: rnY } };
    const aPos = findMergeOrigin(this.mxTable, nCellX, nCellY);
    return { eKind: 'CellTextArea', aPos };
  }

  /** The table has text when a cell has. */
  override HasText(): boolean { return this.mxTable.getRows().some((r) => r.maCells.some((c) => c.hasText())); }

  override CloneSdrObject(): SdrObject {
    const p = new SdrTableObj(this.mpModel, this.maTableRect, 0, 0, this);
    this.CopyMembersTo(p);
    return p;
  }
}
