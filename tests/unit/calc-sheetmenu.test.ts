// The Sheet menu: Insert Sheet at End (AppendTable), Right-To-Left (ScDocFunc::SetLayoutRTL with
// ScUndoLayoutRTL, in ODS and XLSX), Fill Series (the dialog's preset and checks), Fill Sheets
// (FillTab with ScUndoFillTable) and the Random Number Generator (with sc::UndoSetCells).
import { describe, expect, test } from 'vitest';
import { ScRange } from '../../src/lo/sc/inc/address.ts';
import { FillCmd, FillDateCmd, FillDir, InsertDeleteFlags } from '../../src/lo/sc/inc/global.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ExportXLSX, ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { FDS_OPT_VERT } from '../../src/lo/sc/source/ui/miscdlgs/filldlg.ts';
import { DIST_NORMAL, DIST_UNIFORM_INTEGER, mt19937, ScRandomNumberGeneratorDialog } from '../../src/lo/sc/source/ui/StatisticsDialogs/RandomNumberGeneratorDialog.ts';
import { CreateFillSeriesDlg, ExecuteFillSeries } from '../../src/lo/sc/source/ui/view/cellsh1.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { putAll } from './calchelper.ts';

function shell() {
  const sh = new ScDocShell();
  const v = new ScTabViewShell(sh, () => new ScInputOptions());
  return { sh, v, doc: sh.GetDocument() };
}
const col = (doc: ReturnType<typeof shell>['doc'], nCol: number, n: number, nTab = 0) => Array.from({ length: n }, (_, r) => doc.GetString(nCol, r, nTab));

describe('sheets', () => {
  test('Insert Sheet at End, undo and redo', () => {
    const { sh, v, doc } = shell();
    doc.InsertTab(1, 'Two');
    v.SetTabNo(0);
    expect(v.AppendTable('Last')).toBe(true);
    expect(doc.GetAllTableNames()).toEqual(['Sheet1', 'Two', 'Last']);
    expect(v.GetViewData().GetTabNo()).toBe(2);
    expect(v.AppendTable('Two')).toBe(false);
    sh.GetUndoManager().Undo();
    expect(doc.GetAllTableNames()).toEqual(['Sheet1', 'Two']);
    sh.GetUndoManager().Redo();
    expect(doc.GetAllTableNames()).toEqual(['Sheet1', 'Two', 'Last']);
  });

  test('Right-To-Left with undo, in ODS and XLSX', async () => {
    const { sh, doc } = shell();
    doc.InsertTab(1, 'Two');
    sh.GetDocFunc().SetLayoutRTL(1, true);
    expect(doc.IsLayoutRTL(1)).toBe(true);
    expect(sh.GetUndoManager().GetUndoActionComment()).toBe('Flip sheet');
    sh.GetUndoManager().Undo();
    expect(doc.IsLayoutRTL(1)).toBe(false);
    sh.GetUndoManager().Redo();
    const ods = (await ImportODS(await ExportODS(sh))).doc.GetDocument();
    expect([ods.IsLayoutRTL(0), ods.IsLayoutRTL(1)]).toEqual([false, true]);
    const xlsx = (await ImportXLSX(await ExportXLSX(sh))).doc.GetDocument();
    expect([xlsx.IsLayoutRTL(0), xlsx.IsLayoutRTL(1)]).toEqual([false, true]);
  });
});

describe('Insert Sheet from File', () => {
  test('two sheets of another document after the current one, with formulas, undo and redo', async () => {
    const src = shell();
    src.doc.RenameTab(0, 'Data');
    src.doc.InsertTab(1, 'Calc');
    putAll(src.doc, { A1: 3, A2: 4, B1: '=A1+A2' });
    src.doc.SetString(0, 0, 1, '=$Data.A1*10');
    src.doc.SetTabBgColor(1, '#ff0000');
    const file = (await ImportODS(await ExportODS(src.sh))).doc;

    const { sh, v, doc } = shell();
    doc.SetString(0, 0, 0, 'mine');
    v.ImportTables(file, [0, 1], false, 1);
    expect(doc.GetAllTableNames()).toEqual(['Sheet1', 'Data', 'Calc']);
    doc.CalcAll();
    expect([doc.GetString(1, 0, 1), doc.GetFormula(1, 0, 1)]).toEqual(['7', '=A1+A2']);
    expect([doc.GetString(0, 0, 2), doc.GetFormula(0, 0, 2)]).toEqual(['30', '=$Data.A1*10']);
    expect(doc.GetTabBgColor(2)).toBe('#ff0000');
    expect(v.GetViewData().GetTabNo()).toBe(1);
    // the reference follows the sheet it names
    doc.SetValue(0, 0, 1, 5);
    doc.CalcAll();
    expect(doc.GetString(0, 0, 2)).toBe('50');

    sh.GetUndoManager().Undo();
    expect(doc.GetAllTableNames()).toEqual(['Sheet1']);
    sh.GetUndoManager().Redo();
    expect(doc.GetAllTableNames()).toEqual(['Sheet1', 'Data', 'Calc']);
    doc.CalcAll();
    expect(doc.GetString(0, 0, 2)).toBe('50');
  });

  test('a sheet whose name exists gets another name', async () => {
    const src = shell();
    src.doc.SetString(0, 0, 0, 'x');
    const { v, doc } = shell();
    v.ImportTables(src.sh, [0], false, 0);
    expect(doc.GetAllTableNames()).toEqual(['Sheet1_2', 'Sheet1']);
    expect(doc.GetString(0, 0, 0)).toBe('x');
  });
});

describe('Fill Series', () => {
  test('the preset from two numbers, a linear series down, undo', () => {
    const { sh, v, doc } = shell();
    putAll(doc, { A1: 2, A2: 5 });
    v.MarkRange(new ScRange(0, 0, 0, 0, 5, 0));
    const dlg = CreateFillSeriesDlg(v)!;
    expect(dlg.mnPossDir).toBe(FDS_OPT_VERT);
    expect([dlg.theFillDir, dlg.theFillCmd, dlg.maStartVal, dlg.maIncrement, dlg.maEndVal]).toEqual([FillDir.FILL_TO_BOTTOM, FillCmd.FILL_LINEAR, '2', '3', '']);
    expect(dlg.OKHdl()).toBeNull();
    ExecuteFillSeries(v, dlg);
    expect(col(doc, 0, 6)).toEqual(['2', '5', '8', '11', '14', '17']);
    sh.GetUndoManager().Undo();
    expect(col(doc, 0, 6)).toEqual(['2', '5', '', '', '', '']);
  });

  test('an end value with an empty increment, growth, invalid values', () => {
    const { v, doc } = shell();
    v.MarkRange(new ScRange(1, 0, 0, 1, 4, 0));
    let dlg = CreateFillSeriesDlg(v)!;
    dlg.maStartVal = '0';
    dlg.maIncrement = '';
    dlg.maEndVal = '100';
    expect(dlg.OKHdl()).toBeNull();
    expect(dlg.GetStep()).toBe(25);
    ExecuteFillSeries(v, dlg);
    expect(col(doc, 1, 5)).toEqual(['0', '25', '50', '75', '100']);

    v.MarkRange(new ScRange(2, 0, 0, 2, 4, 0));
    dlg = CreateFillSeriesDlg(v)!;
    dlg.theFillCmd = FillCmd.FILL_GROWTH;
    dlg.maStartVal = '1';
    dlg.maIncrement = '2';
    dlg.maEndVal = '10';
    expect(dlg.OKHdl()).toBeNull();
    ExecuteFillSeries(v, dlg);
    expect(col(doc, 2, 5)).toEqual(['1', '2', '4', '8', '']);

    dlg = CreateFillSeriesDlg(v)!;
    dlg.maIncrement = 'x';
    expect(dlg.OKHdl()).toBe('increment');
  });

  test('a date start presets a date series by month', () => {
    const { v, doc } = shell();
    putAll(doc, { A1: '2024-01-15', A2: '2024-02-15' });
    v.MarkRange(new ScRange(0, 0, 0, 0, 3, 0));
    const dlg = CreateFillSeriesDlg(v)!;
    expect([dlg.theFillCmd, dlg.theFillDateCmd, dlg.maIncrement]).toEqual([FillCmd.FILL_DATE, FillDateCmd.FILL_MONTH, '1']);
    expect(dlg.OKHdl()).toBeNull();
    ExecuteFillSeries(v, dlg);
    expect(doc.GetValue(0, 3, 0) - doc.GetValue(0, 2, 0)).toBe(31); // 2024-03-15 to 2024-04-15
  });
});

describe('Fill Sheets', () => {
  test('the selection into the other selected sheets, undo and redo', () => {
    const { sh, v, doc } = shell();
    doc.InsertTab(1, 'Two');
    doc.InsertTab(2, 'Three');
    putAll(doc, { A1: 1, B1: '=A1*2', A2: 'x' });
    doc.SetString(0, 0, 2, 'old');
    v.MarkRange(new ScRange(0, 0, 0, 1, 1, 0));
    const rMark = v.GetViewData().GetMarkData();
    rMark.SelectTable(2, true);
    v.FillTab(InsertDeleteFlags.ALL);
    expect([doc.GetString(0, 0, 2), doc.GetFormula(1, 0, 2), doc.GetString(0, 1, 2)]).toEqual(['1', '=A1*2', 'x']);
    expect(doc.GetString(0, 0, 1)).toBe(''); // not selected
    sh.GetUndoManager().Undo();
    expect([doc.GetString(0, 0, 2), doc.GetString(1, 0, 2)]).toEqual(['old', '']);
    sh.GetUndoManager().Redo();
    expect(doc.GetString(0, 0, 2)).toBe('1');
  });
});

describe('Random Number Generator', () => {
  test('std::mt19937', () => {
    const g = new mt19937(5489); // the default seed: the 10000th number is 4123659995
    let n = 0;
    for (let i = 0; i < 10000; i++) n = g.next();
    expect(n).toBe(4123659995);
  });

  test('integers in the range with a seed, as one undo action', () => {
    const { sh, v, doc } = shell();
    doc.SetString(0, 0, 0, 'keep');
    v.MarkRange(new ScRange(0, 0, 0, 2, 9, 0));
    const dlg = new ScRandomNumberGeneratorDialog(v.GetViewData());
    expect(dlg.maInputRangeText).toBe('$Sheet1.$A$1:$C$10');
    dlg.mnDistribution = DIST_UNIFORM_INTEGER;
    dlg.DistributionChanged();
    dlg.mxParameter1Value.value = 1;
    dlg.mxParameter2Value.value = 6;
    dlg.mbEnableSeed = true;
    dlg.mnSeed = 42;
    dlg.ApplyClicked();
    const vals = [0, 1, 2].flatMap((c) => col(doc, c, 10).map(Number));
    expect(vals.every((x) => Number.isInteger(x) && x >= 1 && x <= 6)).toBe(true);
    expect(new Set(vals).size).toBeGreaterThan(3);
    expect(sh.GetUndoManager().GetUndoActionComment()).toBe('Random (Uniform Integer)');
    const first = vals.slice();
    sh.GetUndoManager().Undo();
    expect(doc.GetString(0, 0, 0)).toBe('keep');
    expect(doc.GetString(1, 5, 0)).toBe('');
    // the same seed gives the same numbers
    dlg.ApplyClicked();
    expect([0, 1, 2].flatMap((c) => col(doc, c, 10).map(Number))).toEqual(first);
  });

  test('normal numbers rounded; an invalid range disables', () => {
    const { v, doc } = shell();
    v.MarkRange(new ScRange(0, 0, 0, 0, 199, 0));
    const dlg = new ScRandomNumberGeneratorDialog(v.GetViewData());
    dlg.mnDistribution = DIST_NORMAL;
    dlg.DistributionChanged();
    dlg.mxParameter1Value.value = 100000; // mean 10
    dlg.mxParameter2Value.value = 10000; // sd 1
    dlg.mbEnableRounding = true;
    dlg.mnDecimalPlaces = 2;
    dlg.ApplyClicked();
    const vals = col(doc, 0, 200).map(Number);
    const mean = vals.reduce((a, b) => a + b) / vals.length;
    expect(Math.abs(mean - 10)).toBeLessThan(0.5);
    expect(vals.every((x) => Math.round(x * 100) === x * 100 || Math.abs(Math.round(x * 100) - x * 100) < 1e-6)).toBe(true);
    dlg.maInputRangeText = 'nonsense';
    dlg.InputRangeModified();
    expect(dlg.mbInputValid).toBe(false);
  });
});
