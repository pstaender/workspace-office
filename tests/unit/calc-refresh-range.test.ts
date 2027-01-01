// Data > Refresh Range (ScDBDocFunc::RepeatDB, ScUndoRepeatDB), the sorting and subtotals a database range remembers, and both in ODS.
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScAddress } from '../../src/lo/sc/inc/address.ts';
import { ScQueryOp, ScSubTotalFunc } from '../../src/lo/sc/inc/global.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ScColorSortMode, ScSortNumberBehavior, ScSortParam } from '../../src/lo/sc/inc/sortparam.ts';
import { ScQueryEntry } from '../../src/lo/sc/inc/queryentry.ts';
import { ScDBData } from '../../src/lo/sc/source/core/tool/dbdata.ts';
import { ExportFODS, ImportFODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ScDBDocFunc } from '../../src/lo/sc/source/ui/docshell/dbdocfun.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { putAll } from './calchelper.ts';

function shell(cells: Record<string, string | number>, nTabs = 1) {
  const sh = new ScDocShell(), doc = sh.GetDocument();
  for (let i = 1; i < nTabs; i++) doc.InsertTab(i, `Sheet${i + 1}`);
  putAll(doc, cells);
  doc.CalcAll();
  const v = new ScTabViewShell(sh, () => new ScInputOptions());
  const col = (c: number, n: number, nTab = 0, r1 = 0) => Array.from({ length: n }, (_, r) => doc.GetString(c, r1 + r, nTab));
  return { sh, doc, v, col };
}
const FRUIT = { A1: 'Fruit', B1: 'Count', A2: 'pear', B2: 5, A3: 'apple', B3: 3, A4: 'plum', B4: 2 };

function sort(v: ScTabViewShell, nField: number, o: Partial<ScSortParam> = {}) {
  const r = v.GetDBData(false)!.GetArea();
  const p = Object.assign(new ScSortParam(), { nCol1: r.aStart.Col(), nRow1: r.aStart.Row(), nCol2: r.aEnd.Col(), nRow2: r.aEnd.Row(), bHasHeader: true }, o);
  p.maKeyState = [{ nField, bDoSort: true, bAscending: true, aColorSortMode: ScColorSortMode.None, aColorSortColor: null }];
  return v.Sort(p);
}
function subtotals(sh: ScDocShell, v: ScTabViewShell) {
  const p = v.GetDBData(false)!.GetSubTotalParam();
  p.aGroups[0]!.bActive = true;
  p.aGroups[0]!.nField = 0;
  p.SetSubTotals(1, [1], [ScSubTotalFunc.SUBTOTAL_FUNC_SUM], 1);
  new ScDBDocFunc(sh).DoSubTotals(0, p, true, false);
}

describe('Refresh Range', () => {
  it('sorts again, with undo and redo', () => {
    const { sh, doc, v, col } = shell(FRUIT);
    v.SetCursor(0, 1);
    sort(v, 1);
    expect(col(0, 4)).toEqual(['Fruit', 'plum', 'apple', 'pear']);
    doc.SetValue(new ScAddress(1, 1, 0), 9); // plum
    v.RepeatDB();
    expect(col(0, 4)).toEqual(['Fruit', 'apple', 'pear', 'plum']);
    sh.GetUndoManager().Undo();
    expect(col(1, 4)).toEqual(['Count', '9', '3', '5']);
    sh.GetUndoManager().Redo();
    expect(col(0, 4)).toEqual(['Fruit', 'apple', 'pear', 'plum']);
  });

  it('filters again', () => {
    const { sh, doc, v } = shell(FRUIT);
    v.SetCursor(0, 0);
    const p = v.GetDBData(false)!.GetQueryParam();
    const e = p.GetEntry(0);
    e.bDoQuery = true; e.nField = 1; e.eOp = ScQueryOp.SC_GREATER;
    e.GetQueryItem().mfVal = 2; e.GetQueryItem().meType = ScQueryEntry.ByValue;
    v.Query(p);
    const hidden = () => [1, 2, 3].filter((r) => doc.RowHidden(r, 0));
    expect(hidden()).toEqual([3]);
    doc.SetValue(new ScAddress(1, 3, 0), 7);
    doc.SetValue(new ScAddress(1, 1, 0), 1);
    v.RepeatDB();
    expect(hidden()).toEqual([1]);
    sh.GetUndoManager().Undo();
    expect(hidden()).toEqual([3]);
  });

  it('takes subtotals away to sort, and undo restores references to what follows', () => {
    const { sh, doc, v, col } = shell({ A1: 'Fruit', B1: 'Count', A2: 'pear', B2: 5, A3: 'apple', B3: 3, A4: 'pear', B4: 2, A12: 'end', 'Sheet2.A1': '=Sheet1.A12' }, 2);
    v.SetCursor(0, 0);
    subtotals(sh, v);
    const before = col(0, 9);
    expect(before).toEqual(['Fruit', 'apple', 'apple Sum', 'pear', 'pear', 'pear Sum', 'Grand Sum', '', '']);
    const ref = () => doc.GetFormula(new ScAddress(0, 0, 1));
    const refBefore = ref();
    doc.SetString(new ScAddress(0, 1, 0), 'zucchini');
    v.SetCursor(0, 1);
    v.RepeatDB();
    expect(col(0, 7)).toEqual(['Fruit', 'pear', 'pear', 'pear Sum', 'zucchini', 'zucchini Sum', 'Grand Sum']);
    expect(ref()).toBe(refBefore);
    sh.GetUndoManager().Undo();
    expect(col(0, 7)).toEqual(['Fruit', 'zucchini', 'apple Sum', 'pear', 'pear', 'pear Sum', 'Grand Sum']);
    expect(ref()).toBe(refBefore);
    sh.GetUndoManager().Undo(); // the subtotals themselves
    expect(ref()).toBe('=Sheet1.A12');
    expect(doc.GetString(0, 0, 1)).toBe('end');
  });

  it('repeats a sorting to another sheet without touching the source, and undoes both', () => {
    const { sh, doc, v, col } = shell({ ...FRUIT, 'Sheet2.A3': 'old' }, 2);
    v.SetCursor(0, 0);
    const pData = v.GetDBData(false)!;
    const p = pData.GetSortParam();
    Object.assign(p, { bInplace: false, nDestTab: 1, nDestCol: 0, nDestRow: 0, bHasHeader: true });
    p.maKeyState = [{ nField: 0, bDoSort: true, bAscending: true, aColorSortMode: ScColorSortMode.None, aColorSortColor: null }];
    pData.SetSortParam(p);
    v.RepeatDB();
    expect(col(0, 4)).toEqual(['Fruit', 'pear', 'apple', 'plum']);
    expect(col(0, 4, 1)).toEqual(['Fruit', 'apple', 'pear', 'plum']);
    sh.GetUndoManager().Undo();
    expect(col(0, 4, 1)).toEqual(['', '', 'old', '']);
    expect(doc.GetValue(1, 1, 0)).toBe(5);
  });

  it('says when there is nothing to do', () => {
    const { sh, doc, v } = shell(FRUIT);
    doc.GetDBCollection().getNamedDBs().insert(new ScDBData('fruits', 0, 0, 0, 1, 3));
    v.SetCursor(0, 0);
    v.RepeatDB();
    expect(sh.GetLastError()).toBe('No operations to execute');
    expect(sh.GetUndoManager().GetUndoActionCount()).toBe(0);
  });

  it('keeps sorting and subtotals in files', () => {
    const { sh, v } = shell(FRUIT);
    v.SetCursor(0, 0);
    sort(v, 1, { bCaseSens: true, eSortNumberBehavior: ScSortNumberBehavior.DOUBLE });
    subtotals(sh, v);
    const x = ExportFODS(sh);
    if (process.env.REFRESH_OUT) writeFileSync(process.env.REFRESH_OUT, x);
    const r = ImportFODS(x), sh2 = r.doc;
    expect(r.lost).toEqual([]);
    const a = sh.GetDocument().GetDBAtArea(0, 0, 0, 1, 7)!, b = sh2.GetDocument().GetDBAtArea(0, 0, 0, 1, 7)!;
    expect(b.GetArea().equals(a.GetArea())).toBe(true);
    expect(b.HasSortParam()).toBe(true);
    expect(b.GetSortParam().maKeyState[0]).toEqual(a.GetSortParam().maKeyState[0]);
    expect(b.GetSubTotalParam().equals(a.GetSubTotalParam())).toBe(true);
    expect(ExportFODS(sh2).match(/<table:database-ranges>.*<\/table:database-ranges>/s)![0]).toBe(x.match(/<table:database-ranges>.*<\/table:database-ranges>/s)![0]);
    const v2 = new ScTabViewShell(sh2, () => new ScInputOptions());
    v2.SetCursor(0, 2);
    sh2.GetDocument().SetString(new ScAddress(0, 1, 0), 'zucchini');
    v2.RepeatDB();
    expect(Array.from({ length: 8 }, (_, r) => sh2.GetDocument().GetString(0, r, 0))).toEqual(['Fruit', 'pear', 'pear Sum', 'plum', 'plum Sum', 'zucchini', 'zucchini Sum', 'Grand Sum']);
  });
});
