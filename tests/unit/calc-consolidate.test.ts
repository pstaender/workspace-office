// Data > Consolidate (ScConsData, ScDocShell::DoConsolidate, ScUndoConsolidate, table:consolidation)
// and Data > Handle Duplicate Records (ScTabViewShell::HandleDuplicateRecords).
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScSubTotalFunc } from '../../src/lo/sc/inc/global.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { DefaultConsolidateParam, type ScConsolidateParam } from '../../src/lo/sc/inc/paramisc.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { ExportFODS, ImportFODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { putAll } from './calchelper.ts';

function shell(cells: Record<string, string | number>) {
  const sh = new ScDocShell(), doc = sh.GetDocument();
  putAll(doc, cells);
  doc.CalcAll();
  const grid = (c1: number, r1: number, c2: number, r2: number) => Array.from({ length: r2 - r1 + 1 }, (_, r) => Array.from({ length: c2 - c1 + 1 }, (_, c) => doc.GetString(c1 + c, r1 + r, 0)));
  return { sh, doc, v: new ScTabViewShell(sh, () => new ScInputOptions()), grid };
}
const LABELLED = { A1: 'x', B1: 'Jan', C1: 'Feb', A2: 'Ann', B2: 1, C2: 2, A3: 'Bob', B3: 3, C3: 4, A5: 'x', B5: 'Feb', C5: 'Mar', A6: 'Bob', B6: 10, C6: 20, A7: 'Cem', B7: 30, C7: 40 };
const AREAS = [new ScRange(0, 0, 0, 2, 2, 0), new ScRange(0, 4, 0, 2, 6, 0)];
const param = (o: Partial<ScConsolidateParam>): ScConsolidateParam => ({ ...DefaultConsolidateParam(0, 9, 0), pDataAreas: AREAS, ...o });

describe('Consolidate', () => {
  it('adds by position, with the other functions, and undoes', () => {
    const { sh, doc, grid } = shell({ A1: 1, B1: 2, A3: 10, B3: 20, A10: 'old' });
    const pDataAreas = [new ScRange(0, 0, 0, 1, 0, 0), new ScRange(0, 2, 0, 1, 2, 0)];
    sh.DoConsolidate(param({ pDataAreas }));
    expect(grid(0, 9, 1, 9)).toEqual([['11', '22']]);
    sh.GetUndoManager().Undo();
    expect(grid(0, 9, 1, 9)).toEqual([['old', '']]);
    for (const [f, r] of [['AVE', 5.5], ['CNT', 2], ['MAX', 10], ['MIN', 1], ['PROD', 10], ['VARP', 20.25], ['STDP', 4.5], ['VAR', 40.5]] as const) {
      sh.DoConsolidate(param({ pDataAreas, eFunction: ScSubTotalFunc[`SUBTOTAL_FUNC_${f}`] }));
      expect([f, doc.GetValue(0, 9, 0)]).toEqual([f, r]);
    }
  });

  it('brings labels together, and undo restores the last row and column too', () => {
    const { sh, grid } = shell({ ...LABELLED, D13: 'keep', A13: 'keep' });
    sh.DoConsolidate(param({ bByCol: true, bByRow: true }));
    const result = [['x', 'Jan', 'Feb', 'Mar'], ['Ann', '1', '2', ''], ['Bob', '3', '14', '20'], ['Cem', '', '30', '40']];
    expect(grid(0, 9, 3, 12)).toEqual(result);
    sh.GetUndoManager().Undo();
    expect(grid(0, 9, 3, 12)).toEqual([['', '', '', ''], ['', '', '', ''], ['', '', '', ''], ['keep', '', '', 'keep']]);
    sh.GetUndoManager().Redo();
    expect(grid(0, 9, 3, 12)).toEqual(result);
  });

  it('links to the source data in hidden, outlined rows', () => {
    const { sh, doc, grid } = shell({ ...LABELLED, A20: '=A1', F20: '=F21' });
    expect(sh.DoConsolidate(param({ nRow: 2, bReferenceData: true }))).toBe(false); // above the source data
    const before = ExportFODS(sh);
    expect(sh.DoConsolidate(param({ bByCol: true, bByRow: true, bReferenceData: true }))).toBe(true);
    const totals = Array.from({ length: 30 }, (_, r) => r + 9).filter((r) => /^=SUM/.test(doc.GetFormula(2, r, 0)));
    expect(totals.map((r) => [doc.GetString(0, r, 0), doc.GetString(2, r, 0)])).toEqual([['Ann', '2'], ['Bob', '14'], ['Cem', '30']]);
    expect(doc.RowHidden(totals[1]! - 1, 0)).toBe(true);
    expect(doc.RowHidden(totals[1]!, 0)).toBe(false);
    expect(doc.GetString(0, totals[1]! - 2, 0)).toBe('Bob / Sheet1');
    sh.GetDocFunc().SetValueCell(AREAS[1]!.aStart.clone(), 5);
    doc.SetValue(1, 5, 0, 100);
    sh.SetDocumentModified();
    expect(doc.GetValue(2, totals[1]!, 0)).toBe(104);
    doc.SetValue(1, 5, 0, 10);
    sh.GetUndoManager().Undo();
    sh.GetUndoManager().Undo();
    expect(grid(0, 9, 3, 12).flat().join('')).toBe('');
    expect(doc.GetFormula(5, 19, 0)).toBe('=F21');
    expect(ExportFODS(sh).replace(/<meta:.*?<\/office:meta>/s, '')).toBe(before.replace(/<meta:.*?<\/office:meta>/s, ''));
  });

  it('writes the function names as LibreOffice does', () => {
    const { doc, sh } = shell(LABELLED);
    const names = { AVE: 'average', CNT: 'count', CNT2: 'countnums', MAX: 'max', MIN: 'min', PROD: 'product', STD: 'stdev', STDP: 'stdevp', SUM: 'sum', VAR: 'var', VARP: 'varp' } as const;
    for (const [f, s] of Object.entries(names)) {
      const eFunction = ScSubTotalFunc[`SUBTOTAL_FUNC_${f as keyof typeof names}`];
      doc.SetConsolidateDlgData(param({ eFunction }));
      const xml = ExportFODS(sh);
      expect(/<table:consolidation table:function="(\w+)"/.exec(xml)?.[1]).toBe(s);
      expect(ImportFODS(xml).doc.GetDocument().GetConsolidateDlgData()!.eFunction).toBe(eFunction);
    }
    if (process.env.FODS_OUT) { doc.SetConsolidateDlgData(param({ bByCol: true, bByRow: true, bReferenceData: true, eFunction: ScSubTotalFunc.SUBTOTAL_FUNC_CNT2 })); writeFileSync(process.env.FODS_OUT, ExportFODS(sh)); }
  });

  it('keeps the settings in files', () => {
    const { v, sh } = shell(LABELLED);
    v.Consolidate(param({ bByRow: true, eFunction: ScSubTotalFunc.SUBTOTAL_FUNC_MAX }));
    const r = ImportFODS(ExportFODS(sh));
    expect(r.lost).toEqual([]);
    const p = r.doc.GetDocument().GetConsolidateDlgData()!;
    expect([p.nRow, p.bByRow, p.bByCol, p.bReferenceData, p.eFunction, p.pDataAreas.map((a) => a.aEnd.Row())]).toEqual([9, true, false, false, ScSubTotalFunc.SUBTOTAL_FUNC_MAX, [2, 6]]);
  });
});

describe('Handle Duplicate Records', () => {
  const ROWS = { A1: 'n', B1: 'v', A2: 1, B2: 'a', A3: 1, B3: 'a', A4: 1, B4: 'b', A5: 1, B5: 'a', A6: "'1", B6: 'a', A7: 'below' };
  const aRange = new ScRange(0, 0, 0, 1, 5, 0);
  it('removes repeated rows in one undo step, telling numbers from texts', () => {
    const { v, sh, grid } = shell(ROWS);
    v.HandleDuplicateRecords(aRange, true, true, true, [0, 1]);
    expect(grid(0, 0, 1, 5)).toEqual([['n', 'v'], ['1', 'a'], ['1', 'b'], ['1', 'a'], ['below', ''], ['', '']]);
    sh.GetUndoManager().Undo();
    expect(grid(0, 2, 1, 6)).toEqual([['1', 'a'], ['1', 'b'], ['1', 'a'], ['1', 'a'], ['below', '']]);
  });
  it('compares by some columns only, and selects', () => {
    const { v } = shell(ROWS);
    v.HandleDuplicateRecords(aRange, false, false, true, [1]);
    const m = v.GetViewData().GetMarkData();
    expect([0, 1, 2, 3, 4, 5].filter((r) => m.IsCellMarked(0, r, true) && m.IsCellMarked(1, r, true))).toEqual([2, 4, 5]);
  });
  it('removes repeated columns', () => {
    const { v, grid } = shell({ A1: 1, B1: 2, C1: 1, D1: 3, A2: 5, B2: 6, C2: 5, D2: 7 });
    v.HandleDuplicateRecords(new ScRange(0, 0, 0, 3, 1, 0), true, false, false, [0, 1]);
    expect(grid(0, 0, 3, 1)).toEqual([['1', '2', '3', ''], ['5', '6', '7', '']]);
  });
});
