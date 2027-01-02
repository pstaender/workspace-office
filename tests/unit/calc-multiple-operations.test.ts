// Data > Multiple Operations (ScInterpreter::ScTableOp, ScDocument::InsertTableOp, ScDocFunc::TabOp,
// ScTabOpDlg) and the data tables of XLSX files. The first tests are upstream's
// (ucalc_formula.cxx's testMultipleOperations, calc_tests6/multipleOperations.py,
// subsequent_filters_test.cxx's testDataTable*).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ScDocOptions } from '../../src/lo/sc/inc/docoptio.ts';
import type { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScTabOpDlg, ScTabOpErr } from '../../src/lo/sc/source/ui/miscdlgs/tabopdlg.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { ExportFODS, ImportFODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ExportXLSX, ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { putAll } from './calchelper.ts';

const A = (s: string) => { const a = new ScAddress(); a.Parse(s, new ScDocShell().GetDocument()); return a; };
const R = (s: string) => { const r = new ScRange(); r.ParseAny(s, new ScDocShell().GetDocument()); return r; };

function shell(cells: Record<string, string | number>) {
  const sh = new ScDocShell(), doc = sh.GetDocument();
  putAll(doc, cells);
  doc.CalcAll();
  const v = new ScTabViewShell(sh, () => new ScInputOptions());
  return { sh, doc, v, ...of(doc), op: (sRange: string, sFormulas: string, sRow: string, sCol: string) => {
    const dlg = new ScTabOpDlg(doc, 0);
    dlg.maFormulaRangeText = sFormulas; dlg.maRowCellText = sRow; dlg.maColCellText = sCol;
    const r = dlg.BtnHdl();
    if ('eError' in r) return r.eError;
    return sh.GetDocFunc().TabOp(R(sRange), null, r.aOutParam, true, false);
  } };
}
const of = (doc: ScDocument) => ({
  s: (c: string) => { const a = A(c); return doc.GetString(a.Col(), a.Row(), a.Tab()); },
  n: (c: string) => doc.GetValue(A(c).Col(), A(c).Row(), 0),
  f: (c: string) => doc.GetFormula(A(c).Col(), A(c).Row(), 0),
  col: (c: string, r1: number, r2: number) => Array.from({ length: r2 - r1 + 1 }, (_, i) => Number(doc.GetValue(A(c + '1').Col(), r1 - 1 + i, 0).toFixed(2))),
});
const PROFIT = {
  B1: 10, B2: 2, B3: 10000, B4: 2000, B5: '=B4*(B1-B2)-B3', C5: '=B5/B4',
  D2: 500, D3: 1000, D4: 1500, D5: 2000, D6: 2500, D7: 3000, D8: 3500, D9: 4000, D10: 4500, D11: 5000,
};

describe('Multiple Operations', () => {
  it('calculates a column for one variable, also through another formula (testMultipleOperations)', () => {
    const { op, col, f, n } = shell({ A1: 1, B1: '=A1*10', C1: '=B1', A3: 2, A4: 3, A5: 4 });
    expect(op('A3:B5', 'B1', '', 'A1')).toBe(true);
    expect(f('B4')).toBe('=MULTIPLE.OPERATIONS(B$1,$A$1,$A4)');
    expect(col('B', 3, 5)).toEqual([20, 30, 40]);
    op('A3:B5', 'C1', '', 'A1');
    expect(col('B', 3, 5)).toEqual([20, 30, 40]);
    expect([n('A1'), n('B1'), n('C1')]).toEqual([1, 10, 10]);
  });

  it('calculates several formulas (test_multiple_operations_several_formulas), and undoes', () => {
    const { sh, op, col, s } = shell({ ...PROFIT, E2: 'old' });
    op('D2:F11', '$B$5:$C$5', '', '$B$4');
    const e = [-6000, -2000, 2000, 6000, 10000, 14000, 18000, 22000, 26000, 30000], c = [-12, -2, 1.33, 3, 4, 4.67, 5.14, 5.5, 5.78, 6];
    expect(col('E', 2, 11)).toEqual(e);
    expect(col('F', 2, 11)).toEqual(c);
    expect([s('B5'), s('C5')]).toEqual(['6000', '3']);
    sh.GetUndoManager().Undo();
    expect([s('D2'), s('E2'), s('F2'), s('E3')]).toEqual(['500', 'old', '', '']);
    sh.GetUndoManager().Redo();
    expect(col('E', 2, 11)).toEqual(e);
    expect(col('F', 2, 11)).toEqual(c);
  });

  it('calculates a row, and a table of two variables', () => {
    const { op, n, f } = shell({ A1: 2, A2: 3, A3: '=A1*10+A2', C1: 5, D1: 6, B6: 7, B7: 8, C5: 1, D5: 2 });
    op('C1:D2', 'A3', 'A1', '');
    expect([f('D2'), n('C2'), n('D2')]).toEqual(['=MULTIPLE.OPERATIONS($A3,$A$1,D$1)', 53, 63]);
    op('B5:D7', 'A3', 'A1', 'A2'); // the row's values for A1, the column's for A2
    expect(f('C6')).toBe('=MULTIPLE.OPERATIONS($A$3,$A$2,$B6,$A$1,C$5)');
    expect([n('C6'), n('D6'), n('C7'), n('D7')]).toEqual([17, 27, 18, 28]);
  });

  it('follows changes of the formula, its cells and the values', () => {
    const { sh, doc, op, col, n } = shell({ A1: 1, A2: 5, B1: '=C1+A2', C1: '=A1*10', A3: 2, A4: 3, E1: '=SUM(B3:B4)' });
    op('A3:B4', 'B1', '', 'A1');
    expect([col('B', 3, 4), n('E1')]).toEqual([[25, 35], 60]);
    const set = (c: string, v: number) => sh.GetDocFunc().SetValueCell(A(c), v);
    set('A2', 6);
    expect([col('B', 3, 4), n('E1')]).toEqual([[26, 36], 62]);
    set('A4', 4);
    expect([col('B', 3, 4), n('E1')]).toEqual([[26, 46], 72]);
    set('A1', 7); // does not matter for the results, but for the formula
    expect([col('B', 3, 4), n('C1'), n('B1')]).toEqual([[26, 46], 70, 76]);
    doc.SetString(2, 0, 0, '=A1*100');
    expect([col('B', 3, 4), n('C1'), n('B1')]).toEqual([[206, 406], 700, 706]);
  });

  it('leaves the cells of the branch the original does not take as they were', () => {
    const { op, col, n, doc } = shell({ A1: 2, B1: '=A1*2', C1: '=A1*3', D1: '=IF(A1=1;B1;C1)', A3: 1, A4: 5 });
    op('A3:B4', 'D1', '', 'A1');
    expect(col('B', 3, 4)).toEqual([2, 15]);
    expect([n('B1'), n('C1'), n('D1')]).toEqual([4, 6, 6]);
    doc.CalcAll();
    expect(col('B', 3, 4)).toEqual([2, 15]);
    expect([n('B1'), n('C1'), n('D1')]).toEqual([4, 6, 6]);
  });

  it('can be nested, gives texts and errors, and refuses ranges with the cell', () => {
    const { op, doc, n, s } = shell({ A1: 1, B1: 2, C1: '=A1*10+B1', D1: '=MULTIPLE.OPERATIONS(C1,A1,A5)', A5: 7, E1: '=D1+C1', B5: 3, F1: '="n"&A1', G1: '=1/(A1-3)', H1: '=SUM(A1:B1)', A10: 3 });
    expect(n('D1')).toBe(72);
    op('B5:C5', 'E1', '', 'B1'); // (73 + 13)
    expect([n('C5'), n('D1'), n('C1'), n('E1')]).toEqual([86, 72, 12, 84]);
    op('A10:D10', 'F1:H1', '', 'A1');
    expect([s('B10'), s('C10'), s('D10')]).toEqual(['n3', '#DIV/0!', 'Err:504']);
    expect([s('F1'), s('G1'), s('H1')]).toEqual(['n1', '-0.5', '3']);
    doc.SetString(0, 11, 0, '=MULTIPLE.OPERATIONS(C1,A1)');
    expect(s('A12')).toBe('Err:504');
  });

  it('works through chains longer than the recursion limit, and ends circles', () => {
    const cells: Record<string, string | number> = { A1: 1, D1: 5 };
    for (let i = 2; i <= 1500; i++) cells[`A${i}`] = `=A${i - 1}+1`;
    const { op, doc, n } = shell(cells);
    op('D1:E1', 'A1500', '', 'A1');
    doc.CalcAll();
    expect([n('E1'), n('A1500'), n('A700')]).toEqual([1504, 1500, 700]);
    for (const bIter of [false, true]) {
      const c = shell({ A1: 1, B1: '=A1+E3', D3: 2 });
      const o = new ScDocOptions(); o.SetIter(bIter); c.doc.SetDocOptions(o);
      c.op('D3:E3', 'B1', '', 'A1');
      c.doc.CalcAll();
      expect(c.s('E3')).toMatch(/^Err:52[23]$/);
    }
  });

  it('calculates a big table quickly', () => {
    const cells: Record<string, string | number> = { A1: 1, B1: 1, C1: '=A1*B1' };
    for (let i = 1; i <= 40; i++) { cells[`E${i + 1}`] = i; }
    const { doc, op, n } = shell(cells);
    for (let i = 1; i <= 40; i++) doc.SetValue(4 + i, 0, 0, i);
    const t = performance.now();
    op('E1:AS41', 'C1', 'A1', 'B1');
    expect(n('AS41')).toBe(1600);
    doc.SetValue(0, 0, 0, 2);
    expect(n('AS41')).toBe(1600);
    expect(performance.now() - t).toBeLessThan(10000);
  });

  it('checks the references of the dialog', () => {
    const { op } = shell({ A1: 1 });
    const E = ScTabOpErr;
    expect([op('A3:B5', '', '', 'A1'), op('A3:B5', 'B1', '', ''), op('A3:B5', '?', '', 'A1'), op('A3:B5', 'B1', '?', ''), op('A3:B5', 'B1', '', '?'), op('A3:B5', 'B1:C1', 'A1', ''), op('A3:B5', 'B1:B2', '', 'A1')])
      .toEqual([E.TABOPERR_NOFORMULA, E.TABOPERR_NOCOLROW, E.TABOPERR_WRONGFORMULA, E.TABOPERR_WRONGROW, E.TABOPERR_WRONGCOL, E.TABOPERR_NOCOLFORMULA, E.TABOPERR_NOROWFORMULA]);
  });

  it('is kept in ODS and XLSX files', async () => {
    const { sh, op } = shell(PROFIT);
    op('D2:F11', 'B5:C5', '', 'B4');
    const fods = ExportFODS(sh);
    expect(fods).toContain('of:=MULTIPLE.OPERATIONS([.B$5];[.$B$4];[.$D2])');
    for (const doc of [ImportFODS(fods).doc.GetDocument(), (await ImportXLSX(await ExportXLSX(sh))).doc.GetDocument()]) {
      expect(of(doc).f('F11')).toBe('=MULTIPLE.OPERATIONS(C$5,$B$4,$D11)');
      expect([of(doc).n('E2'), of(doc).n('F11')]).toEqual([-6000, 6]);
    }
  });
});

describe('Data tables in XLSX', () => {
  const load = async (name: string) => ImportXLSX(new Uint8Array(readFileSync(new URL(`../../upstream/core/sc/qa/unit/data/xlsx/data-table/${name}`, import.meta.url))));

  it('with one variable (testDataTableOneVarXLSX)', async () => {
    const r = await load('one-variable.xlsx'), { f, n } = of(r.doc.GetDocument());
    expect([f('B5'), n('B5'), f('B11'), n('B11')]).toEqual(['=MULTIPLE.OPERATIONS(B$4,$A$2,$A5)', 2, '=MULTIPLE.OPERATIONS(B$4,$A$2,$A11)', 14]);
    expect([f('E5'), n('E5'), f('I5'), n('I5')]).toEqual(['=MULTIPLE.OPERATIONS($D5,$B$2,E$4)', 10, '=MULTIPLE.OPERATIONS($D5,$B$2,I$4)', 50]);
    expect(r.lost).toEqual([]);
  });

  it('with two variables (testDataTableMultiTableXLSX)', async () => {
    const { f, n } = of((await load('multi-table.xlsx')).doc.GetDocument());
    expect([f('B4'), n('B4'), f('M15'), n('M15')]).toEqual(['=MULTIPLE.OPERATIONS($A$3,$E$1,$A4,$D$1,B$3)', 1, '=MULTIPLE.OPERATIONS($A$3,$E$1,$A15,$D$1,M$3)', 144]);
  });

  const sheetXml = async (sh: ScDocShell) => new TextDecoder().decode((await readZip(await ExportXLSX(sh))).get('xl/worksheets/sheet1.xml')!);
  const fOf = (xml: string) => [...xml.matchAll(/<c r="(\w+)"[^>]*><f ([^>]*)>/g)].filter((m) => m[2]!.includes('dataTable')).map((m) => `${m[1]} ${m[2]}`);

  it('are written as Excel writes them, and read again', async () => {
    for (const [name, aExpected] of [
      ['one-variable.xlsx', ['B5 t="dataTable" ref="B5:B11" dt2D="0" dtr="0" r1="A2"/', 'E5 t="dataTable" ref="E5:I5" dt2D="0" dtr="1" r1="B2"/']],
      ['multi-table.xlsx', ['B4 t="dataTable" ref="B4:M15" dt2D="1" dtr="1" r1="D1" r2="E1"/']],
    ] as const) {
      const a = (await load(name)).doc, xml = await sheetXml(a);
      expect(fOf(xml)).toEqual(aExpected);
      expect(xml).not.toContain('TABLE(');
      const b = (await ImportXLSX(await ExportXLSX(a))).doc.GetDocument();
      for (let nCol = 0; nCol < 14; nCol++) for (let nRow = 0; nRow < 16; nRow++) {
        expect(b.GetFormula(nCol, nRow, 0)).toBe(a.GetDocument().GetFormula(nCol, nRow, 0));
        expect(b.GetString(nCol, nRow, 0)).toBe(a.GetDocument().GetString(nCol, nRow, 0));
      }
    }
  });

  it('take several formulas above or left of the results', async () => {
    const aCells = { A1: 2, A2: 10, D1: '=A1*A2', E1: '=A1+A2', C2: 1, C3: 2, C4: 3 };
    const { sh, op } = shell(aCells);
    expect(op('C2:E4', 'D1:E1', '', 'A1')).toBe(true);
    const xml = await sheetXml(sh);
    expect(fOf(xml)).toEqual(['D2 t="dataTable" ref="D2:E4" dt2D="0" dtr="0" r1="A1"/']);
    expect(xml).toMatch(/<c r="E4"[^>]*><v>13<\/v>/);
    const { f, n } = of((await ImportXLSX(await ExportXLSX(sh))).doc.GetDocument());
    expect([f('E4'), n('D4'), n('E4')]).toEqual(['=MULTIPLE.OPERATIONS(E$1,$A$1,$C4)', 30, 13]);

    const r = shell({ A1: 2, A2: 10, C5: '=A1*A2', C6: '=A1+A2', D4: 1, E4: 2, F4: 3 });
    expect(r.op('D4:F6', 'C5:C6', 'A1', '')).toBe(true);
    expect(fOf(await sheetXml(r.sh))).toEqual(['D5 t="dataTable" ref="D5:F6" dt2D="0" dtr="1" r1="A1"/']);
  });

  it('keep the formulas Excel has no data table for', async () => {
    // the formula is not above the results
    const a = shell({ A1: 2, B1: '=A1*10', C2: 1, C3: 2 });
    a.op('C2:D3', 'B1', '', 'A1');
    let xml = await sheetXml(a.sh);
    expect(fOf(xml)).toEqual([]);
    expect(xml.match(/<f [^>]*>TABLE\(/g)).toHaveLength(2);

    // an input cell within the table
    const b = shell({ D1: '=C2*10', C2: 1, C3: 2 });
    b.op('C2:D3', 'D1', '', 'C2');
    expect(fOf(await sheetXml(b.sh))).toEqual([]);

    // a result replaced by a value: the complete rows before it are the table, the others formulas
    const c = shell({ A1: 2, D1: '=A1*10', E1: '=A1+1', C2: 1, C3: 2, C4: 3, C5: 4 });
    c.op('C2:E5', 'D1:E1', '', 'A1');
    putAll(c.doc, { E4: 7 });
    xml = await sheetXml(c.sh);
    expect(fOf(xml)).toEqual(['D2 t="dataTable" ref="D2:E3" dt2D="0" dtr="0" r1="A1"/']);
    expect(xml.match(/<f [^>]*>TABLE\(/g)).toHaveLength(3); // D4, D5, E5
    const { f, n } = of((await ImportXLSX(await ExportXLSX(c.sh))).doc.GetDocument());
    expect([f('D5'), n('D5'), f('E4'), n('E4')]).toEqual(['=MULTIPLE.OPERATIONS(D$1,$A$1,$C5)', 40, '', 7]);
  });
});
