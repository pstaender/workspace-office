// SPDX-License-Identifier: MPL-2.0
// @upstream include/svx/sdr/table/tablecontroller.hxx reduced
// @upstream svx/source/table/tablecontroller.cxx reduced
// SvxTableController: the cell selection of the table being worked on, the keys that move in it,
// and its commands: inserting and deleting rows and columns, merging and splitting cells,
// distributing and minimising widths and heights, the cells' attributes and borders, the vertical
// adjustment, deleting the contents. Reduced: the view and the text edit are the host's, the
// dialogs the application's, the selection is painted by the application; left out are the
// clipboard of cells, the format paintbrush and the selection through UNO. The undo actions are the
// model's brackets.
import { STR_TABLE_DELETE_CELL_CONTENTS, STR_TABLE_DISTRIBUTE_COLUMNS, STR_TABLE_DISTRIBUTE_ROWS, STR_TABLE_INSCOL, STR_TABLE_INSROW, STR_TABLE_MERGE, STR_TABLE_NUMFORMAT, STR_TABLE_SPLIT, STR_TABLE_STYLE, STR_TABLE_STYLE_SETTINGS, STR_UNDO_COL_DELETE, STR_UNDO_ROW_DELETE } from '../../../include/svx/strings.ts';
import type { SdrTextVertAdjust } from '../svdraw/svdobj.ts';
import type { SdrEditModel } from '../svdraw/svdedtv.ts';
import type { Cell } from './cell.ts';
import { CellCursor } from './cellcursor.ts';
import { SdrTableObj, type TableStyleSettings } from './svdotable.ts';
import type { CellItems, SvxBorderLine, SvxBoxLines, TableDesignStyle } from './tabledesign.ts';
import { findMergeOrigin, type CellPos } from './tablemodel.ts';

export type TblAction =
  | 'HandledByView' | 'NONE' | 'GotoFirstCell' | 'GotoFirstColumn' | 'GotoFirstRow' | 'GotoLeftCell' | 'GotoUpCell' | 'GotoRightCell'
  | 'GotoDownCell' | 'GotoLastCell' | 'GotoLastColumn' | 'GotoLastRow' | 'EditCell' | 'StopTextEdit' | 'RemoveSelection' | 'Tab';

/** The view of the table (SdrView). */
export interface SvxTableView {
  /** The table worked on: the marked one, or the one whose cell is edited. */
  GetTable(): SdrTableObj | null;
  /** The cell whose text is edited. */
  GetEditedCell(): CellPos | null;
  /** SdrBeginTextEdit of a cell; the caret goes to where the action comes from. */
  EditCell(rPos: CellPos, nAction: TblAction): void;
  SdrEndTextEdit(): void;
  /** DeleteMarkedObj: the table itself. */
  DeleteTable(): void;
}

/** What a border command changes: lines of the selection's outside and between its cells; undefined keeps, null removes. */
export interface TableBorders {
  pLeft?: SvxBorderLine | null; pRight?: SvxBorderLine | null; pTop?: SvxBorderLine | null; pBottom?: SvxBorderLine | null;
  pHori?: SvxBorderLine | null; pVert?: SvxBorderLine | null;
}

/** A key, as getKeyboardAction asks for it (KeyboardEvent.key). */
export interface TableKey { key: string; bShift: boolean; bMod1: boolean; bMod2: boolean }

export class SvxTableController {
  private readonly mrView: SvxTableView;
  private readonly mrModel: SdrEditModel;
  private mbCellSelectionMode = false;
  private maCursorFirstPos: CellPos = { mnCol: 0, mnRow: 0 };
  private maCursorLastPos: CellPos = { mnCol: 0, mnRow: 0 };

  constructor(rView: SvxTableView, rModel: SdrEditModel) {
    this.mrView = rView;
    this.mrModel = rModel;
  }

  // --- the selection ---

  isCellSelectionMode(): boolean { return this.mbCellSelectionMode && !!this.mrView.GetTable(); }
  hasSelectedCells(): boolean { return this.isCellSelectionMode() || !!this.mrView.GetEditedCell(); }

  private checkCell(rPos: CellPos): CellPos {
    const t = this.mrView.GetTable();
    if (!t) return { mnCol: 0, mnRow: 0 };
    return { mnCol: Math.max(0, Math.min(rPos.mnCol, t.getColumnCount() - 1)), mnRow: Math.max(0, Math.min(rPos.mnRow, t.getRowCount() - 1)) };
  }
  getSelectionStart(): CellPos { return this.checkCell(this.mrView.GetEditedCell() ?? this.maCursorFirstPos); }
  getSelectionEnd(): CellPos { return this.checkCell(this.mrView.GetEditedCell() ?? this.maCursorLastPos); }

  /** The range of selected cells, grown to whole merged cells; the edited cell, or else all cells. */
  getSelectedCells(): { rFirst: CellPos; rLast: CellPos } {
    const t = this.mrView.GetTable();
    if (!t) return { rFirst: { mnCol: 0, mnRow: 0 }, rLast: { mnCol: 0, mnRow: 0 } };
    const aEdited = this.mrView.GetEditedCell();
    if (this.mbCellSelectionMode) {
      const a = this.checkCell(this.maCursorFirstPos), b = this.checkCell(this.maCursorLastPos);
      const rFirst = { mnCol: Math.min(a.mnCol, b.mnCol), mnRow: Math.min(a.mnRow, b.mnRow) };
      const rLast = { mnCol: Math.max(a.mnCol, b.mnCol), mnRow: Math.max(a.mnRow, b.mnRow) };
      let bExt = false;
      do {
        bExt = false;
        for (let nRow = rFirst.mnRow; nRow <= rLast.mnRow && !bExt; nRow++) {
          for (let nCol = rFirst.mnCol; nCol <= rLast.mnCol && !bExt; nCol++) {
            const xCell = t.getTable().getCell(nCol, nRow);
            if (!xCell) continue;
            if (xCell.isMerged()) {
              const aPos = findMergeOrigin(t.getTable(), nCol, nRow);
              if (aPos.mnCol < rFirst.mnCol || aPos.mnRow < rFirst.mnRow) {
                rFirst.mnCol = Math.min(rFirst.mnCol, aPos.mnCol);
                rFirst.mnRow = Math.min(rFirst.mnRow, aPos.mnRow);
                bExt = true;
              }
            } else if (nCol + xCell.getColumnSpan() - 1 > rLast.mnCol || nRow + xCell.getRowSpan() - 1 > rLast.mnRow) {
              rLast.mnCol = Math.max(rLast.mnCol, nCol + xCell.getColumnSpan() - 1);
              rLast.mnRow = Math.max(rLast.mnRow, nRow + xCell.getRowSpan() - 1);
              bExt = true;
            }
          }
        }
      } while (bExt);
      return { rFirst, rLast };
    }
    if (aEdited) {
      const rFirst = findMergeOrigin(t.getTable(), aEdited.mnCol, aEdited.mnRow);
      const xCell = t.getCell(rFirst);
      return { rFirst, rLast: { mnCol: rFirst.mnCol + (xCell?.getColumnSpan() ?? 1) - 1, mnRow: rFirst.mnRow + (xCell?.getRowSpan() ?? 1) - 1 } };
    }
    return { rFirst: { mnCol: 0, mnRow: 0 }, rLast: t.getLastCell() };
  }
  /** The cells of the selection that are shown (not merged into another). */
  selectedCells(): Cell[] {
    const t = this.mrView.GetTable();
    if (!t) return [];
    const { rFirst, rLast } = this.getSelectedCells();
    const out: Cell[] = [];
    for (let nRow = rFirst.mnRow; nRow <= rLast.mnRow; nRow++) for (let nCol = rFirst.mnCol; nCol <= rLast.mnCol; nCol++) { const c = t.getTable().getCell(nCol, nRow); if (c && !c.isMerged()) out.push(c); }
    return out;
  }

  StartSelection(rPos: CellPos): void {
    this.mrView.SdrEndTextEdit();
    this.mbCellSelectionMode = true;
    this.maCursorFirstPos = this.maCursorLastPos = rPos;
  }
  setSelectedCells(rStart: CellPos, rEnd: CellPos): void {
    this.StartSelection(rStart);
    this.UpdateSelection(rEnd);
  }
  UpdateSelection(rPos: CellPos): void { this.maCursorLastPos = rPos; }
  RemoveSelection(): void { this.mbCellSelectionMode = false; }
  /** The mouse went down in a cell: where a selection made by dragging starts. */
  setSelectionStart(rPos: CellPos): void { this.maCursorFirstPos = this.maCursorLastPos = rPos; }
  selectAll(): void { const t = this.mrView.GetTable(); if (t) this.setSelectedCells(SdrTableObj.getFirstCell(), t.getLastCell()); }

  /** onSelect: the table's, or the selection's whole columns or rows. */
  onSelect(eWhat: 'all' | 'column' | 'row'): void {
    const t = this.mrView.GetTable();
    if (!t) return;
    let { rFirst: aStart, rLast: aEnd } = this.getSelectedCells();
    switch (eWhat) {
      case 'all': aEnd = t.getLastCell(); aStart = { mnCol: 0, mnRow: 0 }; break;
      case 'column': aEnd = { ...aEnd, mnRow: t.getRowCount() - 1 }; aStart = { ...aStart, mnRow: 0 }; break;
      case 'row': aEnd = { ...aEnd, mnCol: t.getColumnCount() - 1 }; aStart = { ...aStart, mnCol: 0 }; break;
    }
    this.setSelectedCells(aStart, aEnd);
  }

  // --- the keys ---

  /** fnTextMove: whether an arrow key would leave the edited text (its caret does not move). */
  getKeyboardAction(rKey: TableKey, fnTextMove: () => boolean): TblAction {
    const bTextEdit = !!this.mrView.GetEditedCell();
    const { bMod1, bMod2 } = rKey;
    const bInCells = bTextEdit || this.mbCellSelectionMode;
    if (!this.mrView.GetTable()) return 'HandledByView';
    switch (rKey.key) {
      case 'Escape':
        if (this.mbCellSelectionMode) return 'RemoveSelection';
        return bTextEdit ? 'StopTextEdit' : 'HandledByView';
      case 'Enter':
        if (!bMod1 && !bMod2 && !bTextEdit) { this.setSelectionStart(this.mbCellSelectionMode ? this.maCursorFirstPos : SdrTableObj.getFirstCell()); return 'EditCell'; }
        break;
      case 'F2':
        if (bMod1 || bMod2) break;
        if (bTextEdit) return 'StopTextEdit';
        if (this.mbCellSelectionMode) return 'RemoveSelection';
        this.setSelectionStart(SdrTableObj.getFirstCell());
        return 'EditCell';
      case 'Home':
        if (bInCells && bMod1 && !bMod2) return 'GotoFirstCell';
        if (bInCells && !bMod1 && bMod2) return 'GotoFirstColumn';
        break;
      case 'End':
        if (bInCells && bMod1 && !bMod2) return 'GotoLastCell';
        if (bInCells && !bMod1 && bMod2) return 'GotoLastColumn';
        break;
      case 'Tab':
        if (bInCells && !bMod1 && !bMod2) return 'Tab';
        break;
      case 'ArrowUp': case 'ArrowDown': case 'ArrowLeft': case 'ArrowRight': {
        if (!bMod1 && bMod2 && bInCells) {
          if (rKey.key === 'ArrowUp') return 'GotoLeftCell';
          if (rKey.key === 'ArrowDown') return 'GotoRightCell';
        }
        if (this.mbCellSelectionMode || (bTextEdit && !bMod1 && !bMod2 && fnTextMove())) {
          return ({ ArrowLeft: 'GotoLeftCell', ArrowRight: 'GotoRightCell', ArrowDown: 'GotoDownCell', ArrowUp: 'GotoUpCell' } as const)[rKey.key];
        }
        break;
      }
      case 'PageUp': if (bMod2) return 'GotoFirstRow'; break;
      case 'PageDown': if (bMod2) return 'GotoLastRow'; break;
    }
    return 'HandledByView';
  }

  executeAction(nAction: TblAction, bSelect: boolean): boolean {
    const t = this.mrView.GetTable();
    if (!t) return false;
    const aEnd = this.getSelectionEnd();
    const go = (rPos: CellPos): void => this.gotoCell(rPos, bSelect, nAction);
    switch (nAction) {
      case 'GotoFirstCell': go(SdrTableObj.getFirstCell()); break;
      case 'GotoLeftCell': go(t.getPreviousCell(aEnd, !bSelect)); break;
      case 'GotoRightCell': go(t.getNextCell(aEnd, !bSelect)); break;
      case 'GotoLastCell': go(t.getLastCell()); break;
      case 'GotoFirstColumn': go({ mnCol: 0, mnRow: aEnd.mnRow }); break;
      case 'GotoLastColumn': go({ mnCol: t.getLastCell().mnCol, mnRow: aEnd.mnRow }); break;
      case 'GotoFirstRow': go({ mnCol: aEnd.mnCol, mnRow: 0 }); break;
      case 'GotoUpCell': go(t.getPreviousRow(aEnd, !bSelect)); break;
      case 'GotoDownCell': go(t.getNextRow(aEnd, !bSelect)); break;
      case 'GotoLastRow': go({ mnCol: aEnd.mnCol, mnRow: t.getLastCell().mnRow }); break;
      case 'EditCell': { const aPos = this.getSelectionStart(); this.RemoveSelection(); this.EditCell(aPos, nAction); break; }
      case 'StopTextEdit': this.mrView.SdrEndTextEdit(); break;
      case 'RemoveSelection': this.RemoveSelection(); break;
      case 'Tab':
        if (bSelect) this.gotoCell(t.getPreviousCell(aEnd, true), false, nAction);
        else {
          let aNextCell = t.getNextCell(aEnd, true);
          if (aNextCell.mnCol === aEnd.mnCol && aNextCell.mnRow === aEnd.mnRow) {
            this.onInsert('row');
            aNextCell = this.mrView.GetTable()!.getNextCell(aEnd, true);
          }
          this.gotoCell(aNextCell, false, nAction);
        }
        break;
      default: break;
    }
    return nAction !== 'HandledByView';
  }

  gotoCell(rPos: CellPos, bSelect: boolean, nAction: TblAction = 'NONE'): void {
    const aEdited = this.mrView.GetEditedCell();
    this.mrView.SdrEndTextEdit();
    if (bSelect) {
      if (!this.mbCellSelectionMode) this.setSelectedCells(aEdited ?? this.maCursorFirstPos, rPos);
      else this.UpdateSelection(rPos);
    } else {
      this.RemoveSelection();
      this.EditCell(rPos, nAction);
    }
  }
  private EditCell(rPos: CellPos, nAction: TblAction): void {
    const t = this.mrView.GetTable();
    if (!t) return;
    const aPos = findMergeOrigin(t.getTable(), rPos.mnCol, rPos.mnRow);
    this.maCursorFirstPos = this.maCursorLastPos = aPos;
    this.mrView.EditCell(aPos, nAction);
  }

  // --- the commands ---

  /** One undo action; the text edit ends before it, as it is one of its own. */
  private edit(rComment: string, f: (t: SdrTableObj) => void): void {
    this.mrView.SdrEndTextEdit();
    const t = this.mrView.GetTable();
    if (!t) return;
    this.mrModel.BegUndo(rComment);
    f(t);
    t.setModified();
    this.mrModel.SetChanged();
    this.mrModel.EndUndo();
  }

  /** onInsert: nCount columns or rows (as many as selected without it) after or before the selection. */
  onInsert(eWhat: 'column' | 'row', nCount = 0, bInsertAfter = true): void {
    const t0 = this.mrView.GetTable();
    if (!t0) return;
    let aStart: CellPos = { mnCol: 0, mnRow: 0 }, aEnd: CellPos = { mnCol: 0, mnRow: 0 };
    if (this.hasSelectedCells()) ({ rFirst: aStart, rLast: aEnd } = this.getSelectedCells());
    else if (bInsertAfter) aStart = aEnd = t0.getLastCell();
    this.mrView.SdrEndTextEdit();
    this.RemoveSelection();
    if (eWhat === 'column') {
      this.edit(STR_TABLE_INSCOL, (t) => {
        const m = t.getTable();
        const nNew = nCount === 0 ? aEnd.mnCol - aStart.mnCol + 1 : nCount;
        const nNewStart = aEnd.mnCol + (bInsertAfter ? 1 : 0);
        m.insertColumns(nNewStart, nNew);
        for (let n = 0; n < nNew; n++) m.getColumn(nNewStart + n).setWidth(m.getColumn(bInsertAfter ? nNewStart - 1 : nNewStart + nNew).getWidth());
        // Copy cell properties
        const nSrc = bInsertAfter ? aEnd.mnCol : aStart.mnCol + nNew;
        let nRowSpan = 0;
        let bNewSpan = false;
        for (let nRow = 0; nRow < m.getRowCount(); ++nRow) {
          const xSource = m.getCell(nSrc, nRow);
          // When we insert new COLUMNs, we want to copy ROW spans.
          if (xSource && nRowSpan === 0) {
            let nColSpan = 0, nInfo = 0;
            if (xSource.getRowSpan() > 1) {
              nRowSpan = xSource.getRowSpan();
              nColSpan = xSource.getColumnSpan();
              nInfo = nSrc;
            } else if (xSource.isMerged()) {
              // The current cell is a middle cell in a 2D span.
              for (nInfo = nSrc - 1; nInfo >= 0; --nInfo) {
                const x = m.getCell(nInfo, nRow);
                if (x && !x.isMerged()) { nRowSpan = x.getRowSpan(); nColSpan = x.getColumnSpan(); break; }
              }
              if (nRowSpan === 1) nRowSpan = 0;
            }
            // The target columns are outside the span; Start a new span.
            if (nRowSpan > 0 && (nNewStart < nInfo || nInfo + nColSpan <= nNewStart)) bNewSpan = true;
          }
          for (let n = 0; n < nNew; n++) {
            const xTarget = m.getCell(nNewStart + n, nRow);
            if (!xTarget) continue;
            if (nRowSpan > 0) { if (bNewSpan) xTarget.merge(1, nRowSpan); else xTarget.setMerged(); }
            xTarget.copyFormatFrom(xSource);
          }
          if (nRowSpan > 0) { --nRowSpan; bNewSpan = false; }
        }
        aStart = { mnCol: nNewStart, mnRow: 0 };
        aEnd = { mnCol: nNewStart + nNew - 1, mnRow: m.getRowCount() - 1 };
      });
    } else {
      this.edit(STR_TABLE_INSROW, (t) => {
        const m = t.getTable();
        const nNew = nCount === 0 ? aEnd.mnRow - aStart.mnRow + 1 : nCount;
        const nNewStart = aEnd.mnRow + (bInsertAfter ? 1 : 0);
        m.insertRows(nNewStart, nNew);
        for (let n = 0; n < nNew; n++) m.getRow(aEnd.mnRow + n + 1).setHeight(m.getRow(aStart.mnRow + n).getHeight());
        // Copy the cell properties
        const nSrc = bInsertAfter ? aEnd.mnRow : aStart.mnRow + nNew;
        let nColSpan = 0;
        let bNewSpan = false;
        for (let nCol = 0; nCol < m.getColumnCount(); ++nCol) {
          const xSource = m.getCell(nCol, nSrc);
          if (!xSource) continue;
          // When we insert new ROWs, we want to copy COLUMN spans.
          if (nColSpan === 0) {
            let nRowSpan = 0, nInfo = 0;
            if (xSource.getColumnSpan() > 1) {
              nColSpan = xSource.getColumnSpan();
              nRowSpan = xSource.getRowSpan();
              nInfo = nSrc;
            } else if (xSource.isMerged()) {
              for (nInfo = nSrc - 1; nInfo >= 0; --nInfo) {
                const x = m.getCell(nCol, nInfo);
                if (x && !x.isMerged()) { nColSpan = x.getColumnSpan(); nRowSpan = x.getRowSpan(); break; }
              }
              if (nColSpan === 1) nColSpan = 0;
            }
            // Inserted rows are outside the span; Start a new span.
            if (nColSpan > 0 && (nNewStart < nInfo || nInfo + nRowSpan <= nNewStart)) bNewSpan = true;
          }
          for (let n = 0; n < nNew; ++n) {
            const xTarget = m.getCell(nCol, nNewStart + n);
            if (!xTarget) continue;
            if (nColSpan > 0) { if (bNewSpan) xTarget.merge(nColSpan, 1); else xTarget.setMerged(); }
            xTarget.copyFormatFrom(xSource);
          }
          if (nColSpan > 0) { --nColSpan; bNewSpan = false; }
        }
        aStart = { mnCol: 0, mnRow: nNewStart };
        aEnd = { mnCol: m.getColumnCount() - 1, mnRow: nNewStart + nNew - 1 };
      });
    }
    this.setSelectedCells(aStart, aEnd);
  }

  onDelete(eWhat: 'column' | 'row' | 'table'): void {
    const t0 = this.mrView.GetTable();
    if (!t0) return;
    if (eWhat === 'table') { this.mrView.SdrEndTextEdit(); this.RemoveSelection(); this.mrView.DeleteTable(); return; }
    if (!this.hasSelectedCells()) return;
    const { rFirst: aStart, rLast: aEnd } = this.getSelectedCells();
    this.mrView.SdrEndTextEdit();
    this.RemoveSelection();
    const nRemoved = eWhat === 'column' ? aEnd.mnCol - aStart.mnCol + 1 : aEnd.mnRow - aStart.mnRow + 1;
    if (nRemoved === (eWhat === 'column' ? t0.getColumnCount() : t0.getRowCount())) { this.mrView.DeleteTable(); return; }
    this.edit(eWhat === 'column' ? STR_UNDO_COL_DELETE : STR_UNDO_ROW_DELETE, (t) => {
      if (eWhat === 'column') t.getTable().removeColumns(aStart.mnCol, nRemoved);
      else t.getTable().removeRows(aStart.mnRow, nRemoved);
    });
    this.EditCell(this.checkCell(aStart), 'NONE');
  }

  /** Whether the selected cells can be merged (GetState's SID_TABLE_MERGE_CELLS). */
  canMerge(): boolean {
    const t = this.mrView.GetTable();
    if (!t || !this.isCellSelectionMode()) return false;
    const { rFirst, rLast } = this.getSelectedCells();
    return new CellCursor(t.getTable(), rFirst.mnCol, rFirst.mnRow, rLast.mnCol, rLast.mnRow).isMergeable();
  }
  MergeMarkedCells(): void {
    if (!this.canMerge()) return;
    const { rFirst, rLast } = this.getSelectedCells();
    this.edit(STR_TABLE_MERGE, (t) => new CellCursor(t.getTable(), rFirst.mnCol, rFirst.mnRow, rLast.mnCol, rLast.mnRow).merge());
    this.setSelectedCells(rFirst, rFirst);
  }
  /** nCount: how many cells each becomes; bHorizontal splits into rows. */
  SplitMarkedCells(nCount: number, bHorizontal: boolean): void {
    if (--nCount < 1) return;
    const { rFirst, rLast } = this.getSelectedCells();
    const aEnd = { ...rLast };
    this.edit(STR_TABLE_SPLIT, (t) => {
      const m = t.getTable(), nRowCount = m.getRowCount(), nColCount = m.getColumnCount();
      const xRange = new CellCursor(m, rFirst.mnCol, rFirst.mnRow, rLast.mnCol, rLast.mnRow);
      if (bHorizontal) xRange.split(0, nCount); else xRange.split(nCount, 0);
      aEnd.mnRow += m.getRowCount() - nRowCount;
      aEnd.mnCol += m.getColumnCount() - nColCount;
    });
    this.setSelectedCells(rFirst, aEnd);
  }

  DistributeColumns(bOptimize: boolean, bMinimize: boolean): void {
    const { rFirst, rLast } = this.getSelectedCells();
    this.edit(STR_TABLE_DISTRIBUTE_COLUMNS, (t) => t.DistributeColumns(rFirst.mnCol, rLast.mnCol, bOptimize, bMinimize));
  }
  DistributeRows(bOptimize: boolean, bMinimize: boolean): void {
    const { rFirst, rLast } = this.getSelectedCells();
    this.edit(STR_TABLE_DISTRIBUTE_ROWS, (t) => t.DistributeRows(rFirst.mnRow, rLast.mnRow, bOptimize, bMinimize));
  }

  /** DeleteMarked: the selected cells' texts; with all cells selected the table. */
  DeleteMarked(): boolean {
    const t0 = this.mrView.GetTable();
    if (!t0 || !this.isCellSelectionMode()) return false;
    const { rFirst, rLast } = this.getSelectedCells();
    if (rLast.mnCol - rFirst.mnCol + 1 === t0.getColumnCount() && rLast.mnRow - rFirst.mnRow + 1 === t0.getRowCount()) { this.onDelete('table'); return true; }
    this.edit(STR_TABLE_DELETE_CELL_CONTENTS, () => { for (const c of this.selectedCells()) if (c.hasText()) c.SetOutlinerParaObject(null); });
    return true;
  }

  /** SetAttrToSelectedCells */
  SetAttrToSelectedCells(rAttr: Readonly<CellItems>): void {
    this.edit(STR_TABLE_NUMFORMAT, () => { for (const c of this.selectedCells()) c.SetCellItems(rAttr); });
  }
  /** A change of each selected cell (fnChange), one undo action. */
  ChangeSelectedCells(fnChange: (rCell: Cell) => void): void {
    this.edit(STR_TABLE_NUMFORMAT, () => { for (const c of this.selectedCells()) fnChange(c); });
  }
  SetVertical(eAdj: SdrTextVertAdjust): void { this.SetAttrToSelectedCells({ SDRATTR_TEXT_VERTADJUST: eAdj }); }

  /** ApplyBorderAttr: the borders of the selection; the cells around it lose their lines at its edges. */
  ApplyBorderAttr(r: TableBorders): void {
    const { rFirst: aStart, rLast: aEnd } = this.getSelectedCells();
    this.edit(STR_TABLE_NUMFORMAT, (t) => {
      const m = t.getTable();
      const nLastRow = Math.min(aEnd.mnRow + 2, m.getRowCount());
      const nLastCol = Math.min(aEnd.mnCol + 2, m.getColumnCount());
      for (let nRow = Math.max(aStart.mnRow - 1, 0); nRow < nLastRow; nRow++) {
        for (let nCol = Math.max(aStart.mnCol - 1, 0); nCol < nLastCol; nCol++) {
          const xCell = m.getCell(nCol, nRow)!;
          if (xCell.isMerged()) continue;
          const pOldOuter = xCell.GetBox();
          const f: { -readonly [K in keyof SvxBoxLines]: SvxBoxLines[K] } = { ...pOldOuter };
          // (a merged cell reaches to the last row and column it covers)
          const nEndRow = nRow + xCell.getRowSpan() - 1, nEndCol = nCol + xCell.getColumnSpan() - 1;
          const bUpper = nEndRow < aStart.mnRow, bLower = nRow > aEnd.mnRow, bBefore = nEndCol < aStart.mnCol, bAfter = nCol > aEnd.mnCol;
          if (bUpper || bLower || bBefore || bAfter) {
            if (!(bBefore || bAfter)) {
              if (bUpper && r.pTop !== undefined) f.pBottom = null;
              else if (bLower && r.pBottom !== undefined) f.pTop = null;
            } else if (!(bUpper || bLower)) {
              if (bBefore && r.pLeft !== undefined) f.pRight = null;
              else if (bAfter && r.pRight !== undefined) f.pLeft = null;
            }
          } else {
            const l = nCol === aStart.mnCol ? r.pLeft : r.pVert, rt = nEndCol === aEnd.mnCol ? r.pRight : r.pVert;
            const tp = nRow === aStart.mnRow ? r.pTop : r.pHori, b = nEndRow === aEnd.mnRow ? r.pBottom : r.pHori;
            if (l !== undefined) f.pLeft = l;
            if (rt !== undefined) f.pRight = rt;
            if (tp !== undefined) f.pTop = tp;
            if (b !== undefined) f.pBottom = b;
          }
          if ((['pLeft', 'pRight', 'pTop', 'pBottom'] as const).some((k) => f[k] !== pOldOuter[k])) xCell.SetCellItems({ SDRATTR_TABLE_BORDER: f });
        }
      }
    });
  }

  /** SetTableStyle; the cells' own attributes the style sets stay (as when the style is chosen in the sidebar). */
  SetTableStyle(pStyle: TableDesignStyle): void { this.edit(STR_TABLE_STYLE, (t) => t.setTableStyle(pStyle)); }
  SetTableStyleSettings(r: Readonly<TableStyleSettings>): void { this.edit(STR_TABLE_STYLE_SETTINGS, (t) => t.setTableStyleSettings(r)); }
}
