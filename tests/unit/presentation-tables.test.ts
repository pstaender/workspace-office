// Tables on slides: svx's table model (merging, inserting and removing with spans), its layout,
// styles, controller, and undo.
import { describe, expect, it } from 'vitest';
import { Point, Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { SdrTableObj, type CellOutliner } from '../../src/lo/svx/source/table/svdotable.ts';
import { SvxTableController } from '../../src/lo/svx/source/table/tablecontroller.ts';
import { CellCursor } from '../../src/lo/svx/source/table/cellcursor.ts';
import type { CellPos } from '../../src/lo/svx/source/table/tablemodel.ts';
import { SdrEditView } from '../../src/lo/svx/source/svdraw/svdedtv.ts';
import { InsertTableImpl } from '../../src/lo/sd/source/ui/table/tablefunction.ts';
import { OutlinerMode, OutlinerParaObject } from '../../src/lo/editeng/source/outliner/outlobj.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';

const text = (s: string) => new OutlinerParaObject(s.split('\n').map((aText) => ({ aText, nDepth: 0 })), OutlinerMode.TextObject);
/** 500 per paragraph, and a character 100 wide. */
const outliner: CellOutliner = {
  nVersion: 0,
  GetTextHeight: (c, w) => (c.GetOutlinerParaObject()?.GetParagraphs() ?? [{ aText: '' }]).reduce((n, p) => n + 500 * Math.max(1, Math.ceil(p.aText.length * 100 / w)), 0),
  GetTextWidth: (c) => Math.max(0, ...(c.GetOutlinerParaObject()?.GetParagraphs() ?? []).map((p) => p.aText.length * 100)),
};
function setup(nCols: number, nRows: number, w = 9000, h = 3000) {
  const sh = new DrawDocShell();
  const doc = sh.GetDoc();
  doc.SetCellOutliner(outliner);
  const page = doc.GetSdPage(0, PageKind.Standard)!;
  const t = new SdrTableObj(doc, new Rectangle(1000, 1000, 1000 + w, 1000 + h), nCols, nRows);
  t.setTableStyle(doc.GetTableDesignFamily().getByName('default'));
  page.InsertObject(t);
  const n = page.GetOrdNum(t);
  const table = () => page0().GetObj(n) as SdrTableObj;
  const page0 = () => doc.GetSdPage(0, PageKind.Standard)!;
  let edited: CellPos | null = null;
  const ctl = new SvxTableController({
    GetTable: () => table() ?? null, GetEditedCell: () => edited, EditCell: (p) => { edited = p; }, SdrEndTextEdit: () => { edited = null; },
    DeleteTable: () => { const p = page0(); doc.BegUndo('x'); p.RemoveObject(n); doc.EndUndo(); },
  }, doc);
  return { sh, doc, table, ctl, page0, edited: () => edited };
}
const cell = (t: SdrTableObj, x: number, y: number) => t.getTable().getCell(x, y)!;
const map = (t: SdrTableObj) => t.getTable().getRows().map((r) => r.maCells.map((c) => (c.isMerged() ? '.' : c.getColumnSpan() * c.getRowSpan() > 1 ? `${c.getColumnSpan()}x${c.getRowSpan()}` : c.GetOutlinerParaObject()?.GetText() || '-')).join(' '));
const widths = (t: SdrTableObj) => t.getTable().getColumns().map((_c, i) => t.getTableLayouter().getColumnWidth(i));
const heights = (t: SdrTableObj) => t.getTable().getRows().map((_c, i) => t.getTableLayouter().getRowHeight(i));

describe('the table model and layout', () => {
  it('lays a new table out in its rectangle, rows at least as high as their text', () => {
    const { table } = setup(3, 2);
    const t = table();
    expect(widths(t)).toEqual([3000, 3000, 3000]);
    expect(heights(t)).toEqual([1500, 1500]);
    cell(t, 1, 0).SetOutlinerParaObject(text('a\nb\nc\nd'));
    // four lines of 500, 1, and the cell style's distances of 100 above and below
    expect(heights(t)).toEqual([2201, 1500]);
    expect(t.GetSnapRect().Bottom()).toBe(1000 + 3700);
    expect(cell(t, 1, 1).GetLogicRect().Top()).toBe(1000 + 2201);
  });
  it('merges and splits cells', () => {
    const { table } = setup(3, 3);
    const t = table(), m = t.getTable();
    cell(t, 0, 0).SetOutlinerParaObject(text('a'));
    cell(t, 1, 1).SetOutlinerParaObject(text('b'));
    new CellCursor(m, 0, 0, 1, 1).merge();
    expect(map(t)).toEqual(['2x2 . -', '. . -', '- - -']);
    expect(cell(t, 0, 0).GetOutlinerParaObject()!.GetText()).toBe('a\nb');
    // a range starting in a merged cell grows to it, one cutting it cannot be merged
    expect(new CellCursor(m, 1, 1, 2, 1).GetMergedSelection()).toEqual({ aStart: { mnCol: 0, mnRow: 0 }, aEnd: { mnCol: 2, mnRow: 1 } });
    const m2 = setup(3, 3).table().getTable();
    new CellCursor(m2, 0, 1, 1, 2).merge();
    expect(new CellCursor(m2, 1, 0, 2, 1).isMergeable()).toBe(false);
    new CellCursor(m, 0, 0, 0, 0).split(1, 0);
    expect(map(t)).toEqual(['1x2 1x2 -', '. . -', '- - -']);
    new CellCursor(m, 2, 2, 2, 2).split(0, 1);
    expect(map(t)).toEqual(['1x2 1x2 -', '. . -', '1x2 1x2 -', '. . -']);
  });
  it('merging whole rows removes the row that is left without cells', () => {
    const { table } = setup(2, 2);
    const t = table();
    new CellCursor(t.getTable(), 0, 0, 1, 1).merge();
    expect([t.getColumnCount(), t.getRowCount()]).toEqual([1, 1]);
    expect(widths(t)).toEqual([9000]);
  });
  it('keeps spans right when columns and rows are inserted and removed', () => {
    const { table } = setup(4, 3);
    const t = table(), m = t.getTable();
    m.merge(1, 0, 2, 2);
    m.insertColumns(2, 1);
    expect(map(t)).toEqual(['- 3x2 . . -', '- . . . -', '- - - - -']);
    m.removeColumns(1, 1);
    expect(map(t)).toEqual(['- 2x2 . -', '- . . -', '- - - -']);
    m.removeRows(0, 1);
    expect(map(t)).toEqual(['- 2x1 . -', '- - - -']);
  });
  it('the wider of two cells\' borders wins at their edge', () => {
    const { table } = setup(2, 1);
    const t = table();
    cell(t, 1, 0).SetCellItems({ SDRATTR_TABLE_BORDER: { pLeft: { nWidth: 100, aColor: '#ff0000', eStyle: 'solid' }, pRight: null, pTop: null, pBottom: null } });
    const l = t.getTableLayouter();
    expect(l.getBorderLine(1, 0, false)!.aColor).toBe('#ff0000');
    expect(l.getBorderLine(0, 0, false)!.aColor).toBe('#000000');
    expect(l.getBorderLine(2, 0, false)).toBeNull();
  });
  it('applies the table style by its settings', () => {
    const { table, doc } = setup(2, 3);
    const t = table();
    t.setTableStyle(doc.GetTableDesignFamily().getByName('blue-dark'));
    t.ensureLayout();
    const fills = () => t.getTable().getRows().map((r) => r.maCells.map((c) => c.GetItemSet().XATTR_FILLCOLOR));
    expect(fills()).toEqual([['#5983b0', '#5983b0'], ['#b4c7dc', '#b4c7dc'], ['#dee6ef', '#dee6ef']]);
    t.setTableStyleSettings({ mbUseFirstRow: false, mbUseLastRow: false, mbUseFirstColumn: true, mbUseLastColumn: false, mbUseRowBanding: false, mbUseColumnBanding: false });
    t.ensureLayout();
    expect(fills()[1]).toEqual(['#5983b0', '#dee6ef']);
  });
  it('resizes, drags edges and finds the cell at a point', () => {
    const { table } = setup(3, 2);
    const t = table();
    t.SetLogicRect(new Rectangle(0, 0, 6000, 4000));
    expect(widths(t)).toEqual([2000, 2000, 2000]);
    expect(heights(t)).toEqual([2000, 2000]);
    t.DragEdge(false, 1, 500);
    expect(widths(t)).toEqual([2500, 1500, 2000]);
    t.DragEdge(true, 1, 300);
    expect(heights(t)).toEqual([2300, 2000]);
    expect(t.CheckTableHit(new Point(3000, 3000), 10)).toEqual({ eKind: 'CellTextArea', aPos: { mnCol: 1, mnRow: 1 } });
    expect(t.CheckTableHit(new Point(2505, 1000), 10).eKind).toBe('VerticallBorder');
    expect(t.CheckTableHit(new Point(9000, 1000), 10).eKind).toBe('NONE');
    t.NbcMove(100, 100);
    expect(cell(t, 0, 0).GetLogicRect().TopLeft()).toEqual(new Point(100, 100));
  });
});

describe('the table controller', () => {
  it('inserts, deletes, merges and splits, each undone in one step', () => {
    const { table, ctl, sh } = setup(2, 2);
    const undo = () => sh.GetUndoManager().Undo();
    ctl.setSelectedCells({ mnCol: 0, mnRow: 0 }, { mnCol: 0, mnRow: 1 });
    ctl.onInsert('column');
    expect(widths(table())).toEqual([4500, 4500, 4500]);
    expect(ctl.getSelectedCells()).toEqual({ rFirst: { mnCol: 1, mnRow: 0 }, rLast: { mnCol: 1, mnRow: 1 } });
    undo();
    expect(table().getColumnCount()).toBe(2);
    ctl.setSelectedCells({ mnCol: 0, mnRow: 0 }, { mnCol: 1, mnRow: 0 });
    expect(ctl.canMerge()).toBe(true);
    ctl.MergeMarkedCells();
    expect(map(table())).toEqual(['2x1 .', '- -']);
    // a new row below the merged one repeats its spans
    ctl.onInsert('row');
    expect(map(table())).toEqual(['2x1 .', '2x1 .', '- -']);
    undo(); undo();
    expect(map(table())).toEqual(['- -', '- -']);
    ctl.setSelectedCells({ mnCol: 1, mnRow: 1 }, { mnCol: 1, mnRow: 1 });
    ctl.SplitMarkedCells(3, false);
    expect(map(table())).toEqual(['- 3x1 . .', '- - - -']);
    undo();
    ctl.setSelectedCells({ mnCol: 0, mnRow: 1 }, { mnCol: 0, mnRow: 1 });
    ctl.onDelete('row');
    expect(table().getRowCount()).toBe(1);
  });
  it('Tab goes through the cells and adds a row after the last one', () => {
    const { table, ctl, edited } = setup(2, 1);
    const key = (key: string, bShift = false) => ctl.executeAction(ctl.getKeyboardAction({ key, bShift, bMod1: false, bMod2: false }, () => true), bShift);
    key('Enter');
    expect(edited()).toEqual({ mnCol: 0, mnRow: 0 });
    key('Tab');
    expect(edited()).toEqual({ mnCol: 1, mnRow: 0 });
    key('Tab');
    expect(table().getRowCount()).toBe(2);
    expect(edited()).toEqual({ mnCol: 0, mnRow: 1 });
    key('Tab', true);
    expect(edited()).toEqual({ mnCol: 1, mnRow: 0 });
    key('ArrowDown', true);
    expect(edited()).toBeNull();
    expect(ctl.getSelectedCells()).toEqual({ rFirst: { mnCol: 1, mnRow: 0 }, rLast: { mnCol: 1, mnRow: 1 } });
    key('Escape');
    expect(ctl.isCellSelectionMode()).toBe(false);
  });
  it('sets borders on the outside and the inside of the selection', () => {
    const { table, ctl } = setup(3, 1);
    const l = { nWidth: 50, aColor: '#00ff00', eStyle: 'solid' } as const;
    ctl.setSelectedCells({ mnCol: 0, mnRow: 0 }, { mnCol: 1, mnRow: 0 });
    ctl.ApplyBorderAttr({ pLeft: l, pRight: l, pTop: l, pBottom: l, pVert: null });
    const lay = table().getTableLayouter();
    expect([0, 1, 2, 3].map((x) => lay.getBorderLine(x, 0, false)?.aColor ?? null)).toEqual(['#00ff00', null, '#00ff00', '#000000']);
  });
  it('deletes the contents of the selected cells, or the table when all are selected', () => {
    const { table, ctl, page0 } = setup(2, 1);
    cell(table(), 0, 0).SetOutlinerParaObject(text('x'));
    ctl.setSelectedCells({ mnCol: 0, mnRow: 0 }, { mnCol: 0, mnRow: 0 });
    ctl.DeleteMarked();
    expect(map(table())).toEqual(['- -']);
    const n = page0().GetObjCount();
    ctl.selectAll();
    ctl.DeleteMarked();
    expect(page0().GetObjCount()).toBe(n - 1);
  });
});

describe('Insert > Table', () => {
  it('takes the place of an empty content placeholder, else the middle of the view', () => {
    const doc = new DrawDocShell().GetDoc();
    doc.SetCellOutliner(outliner);
    const page = () => doc.GetSdPage(0, PageKind.Standard)!;
    const view = new SdrEditView(doc, page);
    // (a title slide has a subtitle, which a table does not replace)
    const a = InsertTableImpl(doc, view, page(), new Rectangle(0, 0, 28000, 15750), 5, 2, 'Table');
    expect(page().GetPresObjKind(a)).toBe(PresObjKind.NONE);
    expect(Math.abs(a.GetSnapRect().Center().X() - 14000)).toBeLessThan(3);
    expect(view.GetMarkedObj()).toBe(a);
  });
});
