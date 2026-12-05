// Formula to Value (with sc::UndoFormulaToValue), Goal Seek (ScDocument::Solver, the dialog's
// checks, ScViewFunc::Solve and EnterValue), Select Visible Rows/Columns and Value Highlighting.
import { describe, expect, test } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { CELLTYPE_FORMULA, CELLTYPE_STRING, CELLTYPE_VALUE } from '../../src/lo/sc/inc/cellvalue.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScSolverDlg, ScSolverErr } from '../../src/lo/sc/source/ui/miscdlgs/solvrdlg.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { SelectVisible } from '../../src/calc/smallcommands.ts';
import { putAll } from './calchelper.ts';

function shell() {
  const sh = new ScDocShell();
  const v = new ScTabViewShell(sh, () => new ScInputOptions());
  return { sh, v, doc: sh.GetDocument() };
}

describe('Formula to Value', () => {
  test('replaces the formulas of the selection by their results, with undo and redo', () => {
    const { sh, v, doc } = shell();
    putAll(doc, { A1: 2, A2: '=A1*3', A3: '="x"&A1', A4: '=1/0', B2: '=A2+1' });
    doc.CalcAll();
    expect(doc.HasFormulaCell(new ScRange(0, 0, 0, 0, 3, 0))).toBe(true);
    expect(doc.HasFormulaCell(new ScRange(0, 0, 0, 0, 0, 0))).toBe(false);
    v.MarkRange(new ScRange(0, 0, 0, 0, 3, 0));
    v.ConvertFormulaToValue();
    expect([doc.GetCellType(0, 1, 0), doc.GetValue(0, 1, 0)]).toEqual([CELLTYPE_VALUE, 6]);
    expect([doc.GetCellType(0, 2, 0), doc.GetString(0, 2, 0)]).toEqual([CELLTYPE_STRING, 'x2']);
    // an error becomes an empty string
    expect(doc.GetString(0, 3, 0)).toBe('');
    // the formula outside the selection still follows
    doc.SetValue(0, 0, 0, 5);
    doc.CalcAll();
    expect(doc.GetValue(1, 1, 0)).toBe(7);

    doc.SetValue(0, 0, 0, 2);
    sh.GetUndoManager().Undo();
    expect([doc.GetCellType(0, 1, 0), doc.GetFormula(0, 1, 0)]).toEqual([CELLTYPE_FORMULA, '=A1*3']);
    doc.CalcAll();
    expect([doc.GetValue(0, 1, 0), doc.GetValue(1, 1, 0)]).toEqual([6, 7]);
    sh.GetUndoManager().Redo();
    expect([doc.GetCellType(0, 1, 0), doc.GetValue(0, 1, 0)]).toEqual([CELLTYPE_VALUE, 6]);
  });
});

describe('Goal Seek', () => {
  test('finds the value for a linear and a nonlinear formula, and the closest value', () => {
    const { doc } = shell();
    putAll(doc, { A1: 1, B1: '=A1*2+3', A2: 1, B2: '=A2^2', A3: 1, B3: '=A3^2' });
    doc.CalcAll();
    expect(doc.Solver(1, 0, 0, 0, 0, 0, '13')).toEqual({ bRet: true, nX: 5 });
    // the variable cell is restored
    expect([doc.GetValue(0, 0, 0), doc.GetValue(1, 0, 0)]).toEqual([1, 5]);
    expect(doc.Solver(1, 1, 0, 0, 1, 0, '2')).toMatchObject({ bRet: true });
    expect(doc.Solver(1, 1, 0, 0, 1, 0, '2').nX).toBeCloseTo(Math.SQRT2, 3);
    const r = doc.Solver(1, 2, 0, 0, 2, 0, '-1');
    expect(r.bRet).toBe(false);
  });

  test('the dialog checks its fields and remembers them; Solve and EnterValue with undo', () => {
    const { sh, v, doc } = shell();
    putAll(doc, { A1: 1, B1: '=A1*2+3', C1: 'text' });
    doc.CalcAll();
    const dlg = new ScSolverDlg(doc, new ScAddress(1, 0, 0));
    expect(dlg.maFormulaCellText).toBe('$B$1');
    dlg.maTargetValText = 'abc';
    dlg.maVariableCellText = 'A1';
    expect(dlg.BtnHdl()).toMatchObject({ eError: ScSolverErr.SOLVERR_INVALID_TARGETVALUE });
    dlg.maTargetValText = '13';
    dlg.maFormulaCellText = 'C1';
    expect(dlg.BtnHdl()).toMatchObject({ eError: ScSolverErr.SOLVERR_NOFORMULA });
    dlg.maFormulaCellText = '??';
    expect(dlg.BtnHdl()).toMatchObject({ eError: ScSolverErr.SOLVERR_INVALID_FORMULA });
    dlg.maFormulaCellText = 'B1';
    const r = dlg.BtnHdl();
    expect('aOutParam' in r).toBe(true);
    const again = new ScSolverDlg(doc, new ScAddress(3, 3, 0));
    expect([again.maFormulaCellText, again.maTargetValText, again.maVariableCellText]).toEqual(['$B$1', '13', '$A$1']);

    if (!('aOutParam' in r)) return;
    const res = v.Solve(r.aOutParam)!;
    expect(res.bExact).toBe(true);
    expect(res.aMsgStr).toContain('Goal Seek succeeded. Result: 5');
    v.EnterValue(0, 0, 0, res.nSolveResult);
    doc.CalcAll();
    expect(doc.GetValue(1, 0, 0)).toBe(13);
    sh.GetUndoManager().Undo();
    doc.CalcAll();
    expect(doc.GetValue(1, 0, 0)).toBe(5);
  });
});

describe('Select Visible Rows and Columns', () => {
  test('takes the hidden rows or columns out of the selection', () => {
    const { v, doc } = shell();
    doc.SetRowHidden(2, 3, 0, true);
    doc.SetColHidden(1, 1, 0, true);
    v.MarkRange(new ScRange(0, 0, 0, 2, 5, 0));
    const vd = v.GetViewData();
    SelectVisible(vd, true);
    const m = vd.GetMarkData();
    expect(m.IsMultiMarked()).toBe(true);
    expect([m.IsCellMarked(0, 1), m.IsCellMarked(0, 2), m.IsCellMarked(0, 3), m.IsCellMarked(0, 4)]).toEqual([true, false, false, true]);
    SelectVisible(vd, false);
    expect([m.IsCellMarked(0, 0), m.IsCellMarked(1, 0), m.IsCellMarked(2, 0), m.IsCellMarked(2, 3)]).toEqual([true, false, true, false]);

    // nothing hidden: the selection stays simple
    v.MarkRange(new ScRange(4, 0, 0, 5, 1, 0));
    SelectVisible(vd, true);
    expect([m.IsMarked(), m.IsMultiMarked()]).toEqual([true, false]);
  });
});
