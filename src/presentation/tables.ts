// Tables on slides in the web shell: the view svx's table controller works on (the marked table or
// the one whose cell is edited), its commands (Insert > Table, the table context menu and the table
// bar, as sd's tablefunction.cxx passes them to the controller), and the clipboard of the selected
// cells' texts.
import type { CommandTable } from '@shell/commands.ts';
import { t } from '@shell/i18n.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import { SdrTextVertAdjust } from '@lo/svx/source/svdraw/svdobj.ts';
import { Cell } from '@lo/svx/source/table/cell.ts';
import { SdrTableObj } from '@lo/svx/source/table/svdotable.ts';
import type { CellPos } from '@lo/svx/source/table/tablemodel.ts';
import { SvxTableController, type SvxTableView, type TableKey, type TblAction } from '@lo/svx/source/table/tablecontroller.ts';
import { InsertTableImpl } from '@lo/sd/source/ui/table/tablefunction.ts';
import { OutlinerMode, OutlinerParaObject } from '@lo/editeng/source/outliner/outlobj.ts';
import { STR_ObjNameSingulTable } from '@lo/include/svx/strings.ts';
import { escapeXml } from '@lo/xmloff/source/core/xmlparse.ts';
import type { Controller } from './controller.ts';
import { objectPath } from './objectpath.ts';

export class SlideTables implements SvxTableView {
  private readonly c: Controller;
  private readonly ctl: SvxTableController;
  /** The table the cell selection is of (its page and place). */
  private sKey = '';

  constructor(c: Controller) {
    this.c = c;
    this.ctl = new SvxTableController(this, { BegUndo: (s) => c.doc.BegUndo(s), EndUndo: () => c.doc.EndUndo(), SetChanged: () => c.doc.SetChanged() });
  }

  /** The table controller; another table's selection does not count for this one. */
  get controller(): SvxTableController {
    const pTable = this.GetTable();
    const p = pTable && objectPath(this.c.slide(), pTable);
    const sKey = p ? `${this.c.mainView}/${this.c.editMode}/${this.c.curPage}/${p.nObj}/${p.aPath ?? ''}` : '';
    if (sKey !== this.sKey) { this.sKey = sKey; this.ctl.RemoveSelection(); }
    return this.ctl;
  }

  // --- SvxTableView ---

  GetTable(): SdrTableObj | null {
    const e = this.c.editedObject();
    if (e) return e instanceof Cell ? e.GetObject() : null;
    const o = this.c.view.GetMarkedObj();
    return o instanceof SdrTableObj ? o : null;
  }
  GetEditedCell(): CellPos | null { return this.c.textEdit?.aCell ?? null; }
  EditCell(rPos: CellPos, nAction: TblAction): void {
    const pCell = this.GetTable()?.getCell(rPos);
    if (!pCell) return;
    this.c.beginTextEdit(pCell);
    const te = this.c.textEdit?.edit;
    if (te && nAction === 'GotoLeftCell') te.setCaret(te.end(), false);
    this.c.notify();
  }
  SdrEndTextEdit(): void { if (this.c.textEdit) this.c.endTextEdit(); }
  DeleteTable(): void { this.c.view.DeleteMarked(); this.c.notify(); }

  // --- the keys and the mouse ---

  /** onKeyInput: whether the table takes the key. */
  onKeyInput(rKey: TableKey, fnTextMove: () => boolean = () => false): boolean {
    if (!this.GetTable()) return false;
    const b = this.controller.executeAction(this.controller.getKeyboardAction(rKey, fnTextMove), rKey.bShift);
    if (b) this.c.notify();
    return b;
  }
  /** Dragging from a cell to another selects the cells between. */
  dragTo(aFrom: CellPos, aTo: CellPos): boolean {
    if (!this.controller.isCellSelectionMode() && aFrom.mnCol === aTo.mnCol && aFrom.mnRow === aTo.mnRow) return false;
    this.controller.setSelectedCells(aFrom, aTo);
    this.c.notify();
    return true;
  }
  /** The rectangle of the selected cells (the selection overlay), null without a cell selection. */
  selectionRect(): Rectangle | null {
    const p = this.GetTable();
    if (!p || !this.controller.isCellSelectionMode()) return null;
    let r: Rectangle | null = null;
    for (const x of this.controller.selectedCells()) {
      const q = x.GetLogicRect();
      r = r ? new Rectangle(Math.min(r.Left(), q.Left()), Math.min(r.Top(), q.Top()), Math.max(r.Right(), q.Right()), Math.max(r.Bottom(), q.Bottom())) : q;
    }
    return r;
  }

  // --- Insert > Table ---

  insert(nColumns: number, nRows: number, sStyle = 'default'): void {
    const c = this.c;
    c.endTextEdit();
    InsertTableImpl(c.doc, c.view, c.slide(), visibleRect(c), nColumns, nRows, STR_ObjNameSingulTable, sStyle);
    c.drawTool = null;
    c.notify();
  }

  // --- the clipboard: the selected cells' texts, tab and line separated and as an HTML table ---

  copyCells(d: DataTransfer, bCut: boolean): boolean {
    const p = this.GetTable();
    if (!p || !this.controller.isCellSelectionMode()) return false;
    const { rFirst, rLast } = this.controller.getSelectedCells();
    const rows: string[][] = [];
    for (let y = rFirst.mnRow; y <= rLast.mnRow; y++) {
      rows.push([]);
      for (let x = rFirst.mnCol; x <= rLast.mnCol; x++) rows.at(-1)!.push(p.getTable().getCell(x, y)?.GetOutlinerParaObject()?.GetText().replace(/\n/g, ' ') ?? '');
    }
    d.setData('text/plain', rows.map((r) => r.join('\t')).join('\n'));
    d.setData('text/html', `<table>${rows.map((r) => `<tr>${r.map((s) => `<td>${escapeXml(s)}</td>`).join('')}</tr>`).join('')}</table>`);
    if (bCut) { this.controller.ChangeSelectedCells((x) => x.SetOutlinerParaObject(null)); this.c.notify(); }
    return true;
  }
  /** Text pasted over a cell selection goes into the cells from its first one, tabs and lines separating them. */
  pasteCells(sText: string): boolean {
    const p = this.GetTable();
    if (!p || !this.controller.isCellSelectionMode() || !sText) return false;
    const { rFirst } = this.controller.getSelectedCells();
    const rows = sText.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((r) => r.split('\t'));
    this.controller.setSelectedCells(rFirst, { mnCol: Math.min(p.getColumnCount(), rFirst.mnCol + Math.max(...rows.map((r) => r.length))) - 1, mnRow: Math.min(p.getRowCount(), rFirst.mnRow + rows.length) - 1 });
    this.controller.ChangeSelectedCells((x) => {
      const q = x.GetObject().getTable().findCell(x)!;
      const s = rows[q.mnRow - rFirst.mnRow]?.[q.mnCol - rFirst.mnCol];
      if (s !== undefined) x.SetOutlinerParaObject(s ? new OutlinerParaObject([{ aText: s, nDepth: -1 }], OutlinerMode.TextObject) : null);
    });
    this.c.notify();
    return true;
  }
}

/** The part of the slide that is visible (1/100 mm). */
export function visibleRect(c: Controller): Rectangle {
  const pPage = c.slide(), f = 1 / (c.viewZoom() * (96 / 2540));
  const p = c.visibleCenter() ?? { x: pPage.GetWidth() / 2, y: pPage.GetHeight() / 2 };
  const w = Math.min(pPage.GetWidth(), c.viewSize.w * f), h = Math.min(pPage.GetHeight(), c.viewSize.h * f);
  return new Rectangle(Math.round(p.x - w / 2), Math.round(p.y - h / 2), Math.round(p.x + w / 2), Math.round(p.y + h / 2));
}

const onPage = (c: Controller): boolean => c.showsPage();
const inTable = (c: Controller): boolean => onPage(c) && !!c.tables.GetTable();
const inCells = (c: Controller): boolean => inTable(c) && c.tables.controller.hasSelectedCells();
/** A command of the table controller (SvxTableController::Execute, its states GetState's). */
const cmd = (f: (t: SvxTableController) => void, enabled: (c: Controller) => boolean = inTable) => ({ exec: (c: Controller) => { f(c.tables.controller); c.notify(); }, enabled });
const several = (k: 'mnCol' | 'mnRow') => (c: Controller): boolean => { if (!inTable(c)) return false; const { rFirst, rLast } = c.tables.controller.getSelectedCells(); return rFirst[k] !== rLast[k]; };
const vert = (e: SdrTextVertAdjust) => ({
  ...cmd((x) => x.SetVertical(e)),
  checked: (c: Controller): boolean => inTable(c) && c.tables.controller.selectedCells().every((x) => x.GetTextVerticalAdjust() === e),
});
/** The dialogs keep the cell selection: the edit ends, its cell is selected instead. */
function openDialog(c: Controller, id: 'splitcell' | 'insertrows' | 'insertcolumns' | 'tableproperties'): void {
  const p = c.tables.GetEditedCell();
  if (p) c.tables.controller.setSelectedCells(p, p);
  c.setDialog(id);
}

export const TABLE_COMMANDS: CommandTable<Controller> = {
  '.uno:InsertTable': {
    exec: (c, a) => { if (a?.Columns && a.Rows) c.tables.insert(a.Columns, a.Rows); else { c.endTextEdit(); c.setDialog('inserttable'); } },
    enabled: onPage,
  },
  '.uno:InsertRowsBefore': cmd((x) => x.onInsert('row', 0, false)),
  '.uno:InsertRowsAfter': cmd((x) => x.onInsert('row')),
  '.uno:InsertColumnsBefore': cmd((x) => x.onInsert('column', 0, false)),
  '.uno:InsertColumnsAfter': cmd((x) => x.onInsert('column')),
  '.uno:InsertRowDialog': { exec: (c) => openDialog(c, 'insertrows'), enabled: inTable },
  '.uno:InsertColumnDialog': { exec: (c) => openDialog(c, 'insertcolumns'), enabled: inTable },
  '.uno:DeleteRows': cmd((x) => x.onDelete('row'), (c) => inCells(c) && c.tables.GetTable()!.getRowCount() > 1),
  '.uno:DeleteColumns': cmd((x) => x.onDelete('column'), (c) => inCells(c) && c.tables.GetTable()!.getColumnCount() > 1),
  '.uno:DeleteTable': cmd((x) => x.onDelete('table')),
  '.uno:SelectTable': cmd((x) => x.onSelect('all')),
  '.uno:EntireColumn': cmd((x) => x.onSelect('column')),
  '.uno:EntireRow': cmd((x) => x.onSelect('row')),
  '.uno:MergeCells': cmd((x) => x.MergeMarkedCells(), (c) => inTable(c) && c.tables.controller.canMerge()),
  '.uno:SplitCell': { exec: (c) => openDialog(c, 'splitcell'), enabled: inCells },
  '.uno:SetMinimalColumnWidth': cmd((x) => x.DistributeColumns(false, true)),
  '.uno:SetOptimalColumnWidth': cmd((x) => x.DistributeColumns(true, false)),
  '.uno:DistributeColumns': cmd((x) => x.DistributeColumns(false, false), several('mnCol')),
  '.uno:SetMinimalRowHeight': cmd((x) => x.DistributeRows(false, true)),
  '.uno:SetOptimalRowHeight': cmd((x) => x.DistributeRows(true, false), several('mnRow')),
  '.uno:DistributeRows': cmd((x) => x.DistributeRows(false, false), several('mnRow')),
  '.uno:CellVertTop': vert(SdrTextVertAdjust.SDRTEXTVERTADJUST_TOP),
  '.uno:CellVertCenter': vert(SdrTextVertAdjust.SDRTEXTVERTADJUST_CENTER),
  '.uno:CellVertBottom': vert(SdrTextVertAdjust.SDRTEXTVERTADJUST_BOTTOM),
  '.uno:TableDialog': { exec: (c) => openDialog(c, 'tableproperties'), enabled: inTable },
  '.uno:TableDesign': { exec: (c) => { c.endTextEdit(); c.setDialog('tabledesign'); }, enabled: inTable },
};

/** A table style's name (sd's names of its own styles are not translated: they are ids). */
export const tableStyleName = (s: string): string => t(`presentation.tableStyle.${s}`);
