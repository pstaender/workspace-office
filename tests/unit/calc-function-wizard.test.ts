// The Function Wizard (formula/source/ui/dlg/formula.cxx with ScFormulaDlg): FormulaHelper's
// parsing of formula strings, the wizard's functions, arguments and results, the structure tree,
// the last used functions, and ScSimpleFormulaCalculator.
import { describe, expect, test } from 'vitest';
import { ScAddress } from '../../src/lo/sc/inc/address.ts';
import { ScAppOptions } from '../../src/lo/sc/inc/appoptio.ts';
import { ScFunctionMgr } from '../../src/lo/sc/source/core/data/funcdesc.ts';
import { ScSimpleFormulaCalculator } from '../../src/lo/sc/source/core/data/simpleformulacalc.ts';
import { FormulaHelper } from '../../src/lo/formula/source/ui/dlg/FormulaHelper.ts';
import { ALL_CATEGORY, LRU_CATEGORY } from '../../src/lo/formula/source/ui/dlg/funcpage.ts';
import type { StructEntry } from '../../src/lo/formula/source/ui/dlg/structpg.ts';
import { ScFormulaDlg, type ScFormulaDlgResult } from '../../src/lo/sc/source/ui/formdlg/formula.ts';
import { newDoc } from './calchelper.ts';

function docWithValues() {
  const doc = newDoc();
  [1, 2, 3].forEach((v, i) => doc.SetValue(0, i, 0, v));
  return doc;
}

function open(doc: ReturnType<typeof newDoc>, aPos = new ScAddress(1, 0, 0), aOpt = new ScAppOptions()) {
  let aResult: ScFormulaDlgResult | null = null;
  const dlg = new ScFormulaDlg(doc, aPos, aOpt, () => {}, (r) => { aResult = r; });
  return { dlg, impl: dlg.m_pImpl, result: () => aResult };
}

/** Selects a function in the list by searching for its name, as typing in the search does. */
function selectFunction(impl: ScFormulaDlg['m_pImpl'], aName: string) {
  const page = impl.m_xFuncPage;
  page.SetCategoryByUser(ALL_CATEGORY);
  page.SetSearchByUser(aName);
  const pRow = page.VisibleRows().find((r) => r.aText === aName && r.pDesc)!;
  expect(pRow, aName).toBeTruthy();
  page.SelectRow(pRow);
}

const tree = (a: StructEntry[]): unknown[] => a.map((e) => (e.aChildren.length ? [e.aText, tree(e.aChildren)] : e.aText));

describe('FormulaHelper', () => {
  const h = new FormulaHelper(ScFunctionMgr.Get());
  test('functions, their ends and arguments', () => {
    const f = '=SUM(A1,MAX(B1:B3,"a(;)"),2)+1';
    const r = h.GetNextFunc(f, false, 0, true, true);
    expect(r.bFound).toBe(true);
    expect(r.rFStart).toBe(1);
    expect(f.slice(r.rFStart, r.pFEnd)).toBe('SUM(A1,MAX(B1:B3,"a(;)"),2)');
    expect(r.ppFDesc!.getFunctionName()).toBe('SUM');
    expect(r.pArgs.slice(0, 4)).toEqual(['A1', 'MAX(B1:B3,"a(;)")', '2', '']);
    // the next function inside SUM's arguments
    const r2 = h.GetNextFunc(f, false, h.GetArgStart(f, 1, 0));
    expect(f.slice(r2.rFStart, r2.pFEnd)).toBe('MAX(B1:B3,"a(;)")');
    // backwards from the end: the innermost function before
    const r3 = h.GetNextFunc(f, true, f.length - 1);
    expect(f.slice(r3.rFStart, r3.pFEnd)).toBe('MAX(B1:B3,"a(;)")');
    // brackets without a function are skipped
    expect(h.GetFunctionStart('=(1+2)', 0, false)).toBe(-1);
    expect(h.GetArgStart('=IF(A1,{1,2},3)', 1, 2)).toBe(13);
  });
});

describe('ScSimpleFormulaCalculator', () => {
  test('values, strings, errors and arrays', () => {
    const doc = docWithValues();
    const at = new ScAddress(1, 0, 0);
    expect(new ScSimpleFormulaCalculator(doc, at, '=SUM(A1:A3)', false).GetValue()).toBe(6);
    const s = new ScSimpleFormulaCalculator(doc, at, '="a"&"b"', false);
    expect(s.IsValue()).toBe(false);
    expect(s.GetString()).toBe('ab');
    expect(new ScSimpleFormulaCalculator(doc, at, '=1/0', false).GetErrCode()).not.toBe(0);
    const m = new ScSimpleFormulaCalculator(doc, at, '=A1:A3*2', true);
    expect(m.IsMatrix()).toBe(true);
    expect(m.GetString()).toBe('{2;4;6}');
  });
});

describe('the Function Wizard', () => {
  test('a new formula: choose SUM, enter its arguments, OK', () => {
    const doc = docWithValues();
    const { impl, result } = open(doc);
    expect(impl.m_aMEdit).toBe('=');
    expect(impl.m_xFuncPage.GetCategory()).toBe(ALL_CATEGORY);

    selectFunction(impl, 'SUM');
    expect(impl.m_aFtHeadLine).toBe('SUM');
    expect(impl.m_aFtFuncName.replaceAll('\u00a0', ' ')).toBe('SUM( Number 1, Number 2, ...  )');
    impl.BtnHdl('next');
    expect(impl.m_aMEdit).toBe('=SUM()');
    expect(impl.m_bParaWinBoxVisible).toBe(true);
    expect(impl.m_aFtEditName).toBe('SUM');
    const pw = impl.m_xParaWin;
    expect(pw.aArgInput.map((a) => [a.aName, a.bVisible])).toEqual([['Number 1', true], ['Number 2', true], ['Number 3', true], ['Number 4', true]]);
    expect(pw.mbSliderVisible).toBe(true);
    expect(pw.maArgName).toBe('Number 1 (required)');

    pw.GetEdFocusHdl(0);
    pw.ModifyHdl(0, 'A1:A3');
    expect(impl.m_aMEdit).toBe('=SUM(A1:A3)');
    expect(impl.m_aWndResult).toBe('6');
    expect(impl.m_aWndFormResult).toBe('6');
    pw.GetEdFocusHdl(1);
    expect(pw.maArgName).toBe('Number 2 (optional)');
    pw.ModifyHdl(1, '4');
    expect(impl.m_aMEdit).toBe('=SUM(A1:A3,4)');
    expect(impl.m_aWndFormResult).toBe('10');
    // the structure: a range shows its array, after its value where its parameter takes one
    // (MakeTree classifies the parameter through the previous sibling, as upstream does)
    expect(tree(impl.m_xStructPage.maEntries)).toEqual([['SUM = 10', ['A1:A3 = 1  {1;2;3}', '4']]]);

    impl.BtnHdl('ok');
    expect(result()).toEqual({ bOk: true, aFormula: '=SUM(A1:A3,4)', bMatrix: false });
  });

  test('an existing formula opens with its function and arguments', () => {
    const doc = docWithValues();
    doc.SetString(new ScAddress(1, 0, 0), '=ROUND(SUM(A1:A3)/7,2)');
    const { impl } = open(doc);
    expect(impl.m_aMEdit).toBe('=ROUND(SUM(A1:A3)/7,2)');
    expect(impl.m_aFtEditName).toBe('ROUND');
    expect(impl.m_xParaWin.aArgInput.slice(0, 2).map((a) => [a.aName, a.aVal])).toEqual([['Number', 'SUM(A1:A3)/7'], ['Count', '2']]);
    expect(impl.m_aWndResult).toBe('0.86');
    expect(impl.m_xTabCtrl).toBe('structtab');
    expect(tree(impl.m_xStructPage.maEntries)).toEqual([['ROUND = 0.86', [['/', [['SUM = 6', ['A1:A3 = {1;2;3}']], '7']], '2']]]);
    // Next goes into the function's arguments: SUM
    expect(impl.m_bBtnForwardSensitive).toBe(true);
    impl.BtnHdl('next');
    expect(impl.m_aFtEditName).toBe('SUM');
    expect(impl.m_xParaWin.aArgInput[0]!.aVal).toBe('A1:A3');
    expect(impl.m_aWndResult).toBe('6');
    // and Back to ROUND
    impl.BtnHdl('back');
    expect(impl.m_aFtEditName).toBe('ROUND');
  });

  test('fx inserts a function into an argument', () => {
    const doc = docWithValues();
    const { impl, result } = open(doc);
    selectFunction(impl, 'ABS');
    impl.BtnHdl('next');
    expect(impl.m_aMEdit).toBe('=ABS()');
    impl.m_xParaWin.GetFxHdl(0);
    expect(impl.m_xTabCtrl).toBe('functiontab');
    expect(impl.m_bParaWinBoxVisible).toBe(false);
    selectFunction(impl, 'MIN');
    impl.BtnHdl('next');
    expect(impl.m_aMEdit).toBe('=ABS(MIN())');
    expect(impl.m_aFtEditName).toBe('MIN');
    impl.m_xParaWin.ModifyHdl(0, 'A2:A3');
    expect(impl.m_aMEdit).toBe('=ABS(MIN(A2:A3))');
    expect(impl.m_aWndResult).toBe('2');
    impl.BtnHdl('ok');
    expect(result()!.aFormula).toBe('=ABS(MIN(A2:A3))');
  });

  test('typing in the formula edit finds the function at the cursor', () => {
    const doc = docWithValues();
    const { impl } = open(doc);
    impl.m_aMEdit = '=MAX(A1:A3)+COUNT(A1:A2)';
    impl.m_nMEditSelStart = impl.m_nMEditSelEnd = 20;
    impl.FormulaHdl();
    expect(impl.m_aFtEditName).toBe('COUNT');
    expect(impl.m_aWndFormResult).toBe('5');
    impl.m_nMEditSelStart = impl.m_nMEditSelEnd = 6;
    impl.FormulaCursorHdl();
    expect(impl.m_aFtEditName).toBe('MAX');
    expect(impl.m_xParaWin.aArgInput[0]!.aVal).toBe('A1:A3');
  });

  test('Array, Cancel and the last used functions', () => {
    const doc = docWithValues();
    const aOpt = new ScAppOptions();
    const { impl, result } = open(doc, undefined, aOpt);
    selectFunction(impl, 'TRANSPOSE');
    impl.BtnHdl('next');
    impl.m_xParaWin.ModifyHdl(0, 'A1:A3');
    impl.m_bBtnMatrixActive = true;
    impl.MatrixHdl();
    expect(impl.m_aWndFormResult).toBe('{1,2,3}');
    impl.BtnHdl('ok');
    expect(result()).toEqual({ bOk: true, aFormula: '=TRANSPOSE(A1:A3)', bMatrix: true });
    expect(ScFunctionMgr.Get().Get(aOpt.GetLRUFuncList()[0]!)!.getFunctionName()).toBe('TRANSPOSE');
    expect(aOpt.GetLRUFuncListCount()).toBe(6);

    const o2 = open(doc, undefined, aOpt);
    o2.impl.m_xFuncPage.SetCategoryByUser(LRU_CATEGORY);
    expect(o2.impl.m_xFuncPage.VisibleRows().map((r) => r.aText)).toEqual(['TRANSPOSE', 'SUM', 'AVERAGE', 'MIN', 'MAX', 'IF']);
    o2.impl.BtnHdl('cancel');
    expect(o2.result()!.bOk).toBe(false);
  });
});
