// Group and Outline: ScOutlineArray (olinetab.cxx), ScOutlineDocFunc with undo, the view's
// functions, AutoOutline, subtotals making groups, row insertion and deletion, and ODS
// (upstream's testOutlineODS and a round trip).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { ScRange } from '../../src/lo/sc/inc/address.ts';
import { DelCellCmd, InsCellCmd, ScSizeMode, ScSubTotalFunc } from '../../src/lo/sc/inc/global.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ScOutlineArray } from '../../src/lo/sc/source/core/data/olinetab.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ExportXLSX, ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ScDBDocFunc } from '../../src/lo/sc/source/ui/docshell/dbdocfun.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScOutlineDocFunc } from '../../src/lo/sc/source/ui/docshell/olinefun.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { putAll } from './calchelper.ts';

const DATA = new URL('../../upstream/core/sc/qa/unit/data/ods/', import.meta.url);
const XLSX_DATA = new URL('../../upstream/core/sc/qa/unit/data/xlsx/', import.meta.url);

/** The entries of an array as "start-end" per level, hidden ones marked with "h", invisible with "i". */
function dump(rArr: ScOutlineArray): string[][] {
  const out: string[][] = [];
  for (let l = 0; l < rArr.GetDepth(); l++) {
    const level: string[] = [];
    for (let i = 0; i < rArr.GetCount(l); i++) {
      const e = rArr.GetEntry(l, i)!;
      level.push(`${e.GetStart()}-${e.GetEnd()}${e.IsHidden() ? 'h' : ''}${e.IsVisible() ? '' : 'i'}`);
    }
    out.push(level);
  }
  return out;
}

function shell() {
  const sh = new ScDocShell();
  const v = new ScTabViewShell(sh, () => new ScInputOptions());
  return { sh, v, doc: sh.GetDocument() };
}

describe('ScOutlineArray', () => {
  test('Insert nests groups, moves enclosed ones down, refuses overlaps; Remove promotes', () => {
    const a = new ScOutlineArray();
    expect(a.Insert(2, 5)).toEqual({ bRet: true, rSizeChanged: true });
    expect(a.Insert(3, 4)).toEqual({ bRet: true, rSizeChanged: true });
    expect(dump(a)).toEqual([['2-5'], ['3-4']]);
    // a group around both moves them down
    expect(a.Insert(1, 8).bRet).toBe(true);
    expect(dump(a)).toEqual([['1-8'], ['2-5'], ['3-4']]);
    // a group crossing a group's border
    expect(a.Insert(4, 6).bRet).toBe(false);
    // a group beside, on the second level
    expect(a.Insert(7, 8).bRet).toBe(true);
    expect(dump(a)).toEqual([['1-8'], ['2-5', '7-8'], ['3-4']]);
    // removing the outer group promotes the inner ones
    expect(a.Remove(1, 1)).toEqual({ bRet: true, rSizeChanged: true });
    expect(dump(a)).toEqual([['2-5', '7-8'], ['3-4']]);
    expect(a.GetRange()).toEqual({ rStart: 2, rEnd: 8 });
    expect(new ScOutlineArray(a).dumpAsString()).toBe(a.dumpAsString());
  });

  test('InsertSpace and DeleteSpace move, grow, shrink and delete groups', () => {
    const a = new ScOutlineArray();
    a.Insert(2, 5);
    a.Insert(8, 9);
    a.InsertSpace(3, 2); // inside the first group: it grows, the second one moves
    expect(dump(a)).toEqual([['2-7', '10-11']]);
    a.InsertSpace(8, 1); // right after the first group (not hidden): it grows too
    expect(dump(a)).toEqual([['2-8', '11-12']]);
    expect(a.DeleteSpace(10, 3)).toBe(true); // the second group is deleted
    expect(dump(a)).toEqual([['2-8']]);
    expect(a.DeleteSpace(0, 1)).toBe(false);
    expect(dump(a)).toEqual([['1-7']]);
    expect(a.TestInsertSpace(8, 15)).toBe(true);
    expect(a.TestInsertSpace(9, 15)).toBe(false);
  });
});

describe('ScOutlineDocFunc', () => {
  test('MakeOutline, HideOutline, ShowOutline, SelectLevel and RemoveOutline with undo', () => {
    const { sh, doc } = shell();
    const f = new ScOutlineDocFunc(sh);
    const undo = sh.GetUndoManager();
    f.MakeOutline(new ScRange(0, 1, 0, 0, 4, 0), false, true, false);
    f.MakeOutline(new ScRange(0, 2, 0, 0, 3, 0), false, true, false);
    const rows = () => dump(doc.GetOutlineTable(0)!.GetRowArray());
    expect(rows()).toEqual([['1-4'], ['2-3']]);

    // hide the outer group: its rows are hidden, the inner group's button too
    f.HideOutline(0, false, 0, 0, true, true);
    expect([1, 2, 3, 4, 5].map((r) => doc.RowHidden(r, 0))).toEqual([true, true, true, true, false]);
    expect(rows()).toEqual([['1-4h'], ['2-3i']]);
    undo.Undo();
    expect([1, 2, 3, 4].map((r) => doc.RowHidden(r, 0))).toEqual([false, false, false, false]);
    expect(rows()).toEqual([['1-4'], ['2-3']]);
    undo.Redo();
    expect(doc.RowHidden(2, 0)).toBe(true);
    f.ShowOutline(0, false, 0, 0, true, true);
    expect(doc.RowHidden(2, 0)).toBe(false);

    // level 1: only the first level's groups are shown, the second level's collapsed
    f.SelectLevel(0, false, 1, true, true);
    expect([1, 2, 3, 4].map((r) => doc.RowHidden(r, 0))).toEqual([false, true, true, false]);
    expect(rows()).toEqual([['1-4'], ['2-3h']]);
    undo.Undo();
    expect(doc.RowHidden(2, 0)).toBe(false);
    expect(rows()).toEqual([['1-4'], ['2-3']]);

    // ungroup the inner group, then undo
    f.RemoveOutline(new ScRange(0, 2, 0, 0, 3, 0), false, true, false);
    expect(rows()).toEqual([['1-4']]);
    undo.Undo();
    expect(rows()).toEqual([['1-4'], ['2-3']]);

    // remove all, which shows the hidden rows again
    f.HideOutline(0, false, 1, 0, true, true);
    f.RemoveAllOutlines(0, true);
    expect(doc.GetOutlineTable(0)).toBeNull();
    expect(doc.RowHidden(2, 0)).toBe(false);
    undo.Undo();
    expect(rows()).toEqual([['1-4'], ['2-3h']]);
    expect(doc.RowHidden(2, 0)).toBe(true);
  });

  test('grouping columns; inserting and deleting columns moves the groups, undo brings them back', () => {
    const { sh, v, doc } = shell();
    v.MarkRange(new ScRange(1, 0, 0, 3, doc.MaxRow(), 0));
    v.MakeOutline(true);
    expect(dump(doc.GetOutlineTable(0)!.GetColArray())).toEqual([['1-3']]);
    expect(v.TestRemoveOutline()).toEqual({ rCol: true, rRow: false });
    sh.GetDocFunc().InsertCells(new ScRange(0, 0, 0, 0, doc.MaxRow(), 0), null, InsCellCmd.INS_INSCOLS_BEFORE, true, true);
    expect(dump(doc.GetOutlineTable(0)!.GetColArray())).toEqual([['2-4']]);
    sh.GetDocFunc().DeleteCells(new ScRange(2, 0, 0, 4, doc.MaxRow(), 0), null, DelCellCmd.Cols, true);
    expect(doc.GetOutlineTable(0)!.GetColArray().GetDepth()).toBe(0);
    sh.GetUndoManager().Undo();
    expect(dump(doc.GetOutlineTable(0)!.GetColArray())).toEqual([['2-4']]);
  });

  test('hiding the rows of a group collapses it (UpdateOutlineRow)', () => {
    const { sh, v, doc } = shell();
    new ScOutlineDocFunc(sh).MakeOutline(new ScRange(0, 1, 0, 0, 2, 0), false, false, false);
    v.SetWidthOrHeight(false, [{ mnStart: 1, mnEnd: 2 }], ScSizeMode.SC_SIZE_DIRECT, 0);
    expect(dump(doc.GetOutlineTable(0)!.GetRowArray())).toEqual([['1-2h']]);
    sh.GetUndoManager().Undo();
    expect(dump(doc.GetOutlineTable(0)!.GetRowArray())).toEqual([['1-2']]);
    expect(doc.RowHidden(1, 0)).toBe(false);
  });

  test('ShowMarkedOutlines and HideMarkedOutlines (Show and Hide Details)', () => {
    const { sh, v, doc } = shell();
    const f = new ScOutlineDocFunc(sh);
    f.MakeOutline(new ScRange(0, 1, 0, 0, 3, 0), false, false, false);
    f.MakeOutline(new ScRange(0, 5, 0, 0, 6, 0), false, false, false);
    v.MarkRange(new ScRange(0, 2, 0, 0, 2, 0));
    expect(v.OutlinePossible(true)).toBe(true);
    v.HideMarkedOutlines();
    expect([1, 2, 3, 5].map((r) => doc.RowHidden(r, 0))).toEqual([true, true, true, false]);
    v.MarkRange(new ScRange(0, 0, 0, 0, 4, 0));
    expect(v.OutlinePossible(false)).toBe(true);
    v.ShowMarkedOutlines();
    expect(doc.RowHidden(2, 0)).toBe(false);
    sh.GetUndoManager().Undo();
    expect(doc.RowHidden(2, 0)).toBe(true);
  });

  test('AutoOutline groups the rows and columns a formula sums up', () => {
    const { sh, v, doc } = shell();
    putAll(doc, { A1: 1, A2: 2, A3: 3, A4: '=SUM(A1:A3)', B1: 4, C1: '=SUM(A1:B1)' });
    v.AutoOutline();
    const t = doc.GetOutlineTable(0)!;
    expect(dump(t.GetRowArray())).toEqual([['0-2']]);
    expect(dump(t.GetColArray())).toEqual([['0-1']]);
    sh.GetUndoManager().Undo();
    expect(doc.GetOutlineTable(0)).toBeNull();
  });

  test('subtotals group the rows of each group and of the whole range; undo removes them', () => {
    const { sh, v, doc } = shell();
    putAll(doc, { A1: 'Fruit', B1: 'Count', A2: 'pear', B2: 5, A3: 'apple', B3: 3, A4: 'pear', B4: 2, A5: 'apple', B5: 1 });
    v.SetCursor(0, 0);
    const aParam = v.GetDBData(false)!.GetSubTotalParam();
    aParam.aGroups[0]!.bActive = true;
    aParam.aGroups[0]!.nField = 0;
    aParam.SetSubTotals(1, [1], [ScSubTotalFunc.SUBTOTAL_FUNC_SUM], 1);
    new ScDBDocFunc(sh).DoSubTotals(0, aParam, true, false);
    // apple 1-2, sum 3; pear 4-5, sum 6; the grand sum (row 7) sums up rows 1-5, as upstream's
    expect(dump(doc.GetOutlineTable(0)!.GetRowArray())).toEqual([['1-5'], ['1-2', '4-5']]);
    sh.GetUndoManager().Undo();
    expect(doc.GetOutlineTable(0)?.GetRowArray().GetDepth() ?? 0).toBe(0);
  });
});

describe('ODS', () => {
  test('testOutlineODS: the nested row groups of outline.ods', async () => {
    const { doc: dsh } = await ImportODS(new Uint8Array(readFileSync(new URL('outline.ods', DATA))));
    const doc = dsh.GetDocument();
    const rArr = doc.GetOutlineTable(0)!.GetRowArray();
    expect(rArr.GetDepth()).toBe(4);
    for (let i = 0; i < 4; i++) expect(rArr.GetCount(i)).toBe(1);
    const aRow = [[1, 29, false, true], [2, 26, false, true], [4, 23, false, true], [6, 20, true, true]];
    aRow.forEach(([nStart, nEnd, bHidden, bVisible], i) => {
      const e = rArr.GetEntry(i, 0)!;
      expect([e.GetStart(), e.GetEnd(), e.IsHidden(), e.IsVisible()]).toEqual([nStart, nEnd, bHidden, bVisible]);
    });
  });

  test('row and column groups, nested and collapsed, survive a round trip', async () => {
    const { sh, doc } = shell();
    putAll(doc, { A1: 'x', D10: 'y' });
    const f = new ScOutlineDocFunc(sh);
    f.MakeOutline(new ScRange(0, 1, 0, 0, 8, 0), false, false, false);
    f.MakeOutline(new ScRange(0, 2, 0, 0, 4, 0), false, false, false);
    f.MakeOutline(new ScRange(0, 6, 0, 0, 7, 0), false, false, false);
    f.MakeOutline(new ScRange(1, 0, 0, 2, 0, 0), true, false, false);
    f.HideOutline(0, false, 1, 1, false, false);
    doc.SetRepeatRowRange(0, new ScRange(0, 0, 0, doc.MaxCol(), 0, 0));
    const d2 = (await ImportODS(await ExportODS(sh))).doc.GetDocument();
    const t = d2.GetOutlineTable(0)!;
    expect(dump(t.GetRowArray())).toEqual([['1-8'], ['2-4', '6-7h']]);
    expect(dump(t.GetColArray())).toEqual([['1-2']]);
    expect(d2.RowHidden(6, 0)).toBe(true);
    expect(d2.GetString(3, 9, 0)).toBe('y');
    expect(d2.GetRepeatRowRange(0)?.aEnd.Row()).toBe(0);
  });
});

describe('XLSX', () => {
  test('the outline levels of subtotal-above.xlsx become nested row groups', async () => {
    const r = await ImportXLSX(new Uint8Array(readFileSync(new URL('subtotal-above.xlsx', XLSX_DATA))));
    expect(r.lost).not.toContain('Outline (grouped rows and columns)');
    const rArr = r.doc.GetDocument().GetOutlineTable(0)!.GetRowArray();
    expect(rArr.GetDepth()).toBe(2);
    const d = dump(rArr);
    expect(d[1]!.slice(0, 2)).toEqual(['3-4', '6-7']);
    expect(d[0]![0]!.startsWith('2-')).toBe(true);
  });

  test('row and column groups, collapsed too, survive a round trip', async () => {
    const { sh, doc } = shell();
    putAll(doc, { A1: 'x', A12: 'y' });
    const f = new ScOutlineDocFunc(sh);
    f.MakeOutline(new ScRange(0, 1, 0, 0, 8, 0), false, false, false);
    f.MakeOutline(new ScRange(0, 2, 0, 0, 4, 0), false, false, false);
    f.MakeOutline(new ScRange(0, 6, 0, 0, 7, 0), false, false, false);
    f.MakeOutline(new ScRange(2, 0, 0, 3, 0, 0), true, false, false);
    f.HideOutline(0, false, 1, 1, false, false);
    f.HideOutline(0, true, 0, 0, false, false);
    const d2 = (await ImportXLSX(await ExportXLSX(sh))).doc.GetDocument();
    const t = d2.GetOutlineTable(0)!;
    expect(dump(t.GetRowArray())).toEqual([['1-8'], ['2-4', '6-7h']]);
    // as upstream's XclExpOutlineBuffer, a collapsed group of the first level gets no collapsed
    // flag (LibreOffice's own export does the same): the columns stay hidden in an open group
    expect(dump(t.GetColArray())).toEqual([['2-3']]);
    expect(d2.RowHidden(6, 0)).toBe(true);
    expect(d2.ColHidden(2, 0)).toBe(true);
    expect(d2.GetString(0, 11, 0)).toBe('y');
  });
});
