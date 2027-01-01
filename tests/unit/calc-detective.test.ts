// The Detective (ScDetectiveFunc, ScDetOpList, ScDocFunc::Detective*): arrows, circles, undo,
// reference updates, painting and files.
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { InsCellCmd } from '../../src/lo/sc/inc/global.ts';
import { GetDetectiveObjects } from '../../src/lo/sc/source/core/tool/detfunc.ts';
import { ScConditionMode } from '../../src/lo/sc/source/core/data/conditio.ts';
import { ScValidationData, ScValidationMode } from '../../src/lo/sc/source/core/data/validat.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { DrawDetective, TestDetective } from '../../src/lo/sc/source/ui/view/gridwin4.ts';
import type { ScRenderContext } from '../../src/lo/sc/source/ui/view/output.ts';
import { ExportFODS, ExportODS, ImportFODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { SC_SPLIT_BOTTOMLEFT } from '../../src/lo/sc/source/ui/view/viewdata.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { addr, putAll } from './calchelper.ts';

function shell(cells: Record<string, string | number>, nTabs = 1) {
  const sh = new ScDocShell(), doc = sh.GetDocument();
  for (let i = 1; i < nTabs; i++) doc.InsertTab(i, `Sheet${i + 1}`);
  putAll(doc, cells);
  doc.CalcAll();
  return { sh, doc, f: sh.GetDocFunc(), at: (s: string) => addr(doc, s) };
}
const name = (a: ScAddress | null) => (a ? String.fromCharCode(65 + a.Col()) + (a.Row() + 1) : '*');
/** The objects as text: "A1>B1", "A1:A3" (a box), "(A1)" (a circle); "!" marks an error's arrow. */
const shown = (sh: ScDocShell, nTab = 0) => GetDetectiveObjects(sh.GetDocument(), nTab).map((o) => (o.kind === 'arrow' ? `${name(o.aStart)}>${name(o.aEnd)}${o.bRed ? '!' : ''}`
  : o.kind === 'box' ? `${name(o.aRef.aStart)}:${name(o.aRef.aEnd)}` : `(${name(o.aPos)})`)).sort();

const CHAIN = { A1: 1, B1: '=A1*2', C1: '=B1+1', D1: '=SUM(A1:C1)' };

describe('Detective', () => {
  it('traces precedents level by level and removes them from the last', () => {
    const { sh, f, at } = shell(CHAIN);
    expect(f.DetectiveAddPred(at('C1'))).toBe(true);
    expect(shown(sh)).toEqual(['B1>C1']);
    f.DetectiveAddPred(at('C1'));
    expect(shown(sh)).toEqual(['A1>B1', 'B1>C1']);
    expect(f.DetectiveAddPred(at('C1'))).toBe(false); // nothing more
    f.DetectiveDelPred(at('C1'));
    expect(shown(sh)).toEqual(['B1>C1']);
    expect(f.DetectiveAddPred(at('A1'))).toBe(false); // no formula
  });

  it('frames a range, traces dependents, and undoes each step', () => {
    const { sh, f, at } = shell(CHAIN);
    f.DetectiveAddPred(at('D1'));
    expect(shown(sh)).toEqual(['A1:C1', 'A1>D1']);
    f.DetectiveAddSucc(at('B1'));
    expect(shown(sh)).toEqual(['A1:C1', 'A1>D1', 'B1>C1']);
    f.DetectiveDelAll(0);
    expect(shown(sh)).toEqual([]);
    const u = sh.GetUndoManager();
    u.Undo();
    expect(shown(sh)).toEqual(['A1:C1', 'A1>D1', 'B1>C1']);
    u.Undo();
    expect(shown(sh)).toEqual(['A1:C1', 'A1>D1']);
    u.Redo();
    u.Redo();
    expect(shown(sh)).toEqual([]);
  });

  it('follows errors to their source in red', () => {
    const { sh, f, at } = shell({ A1: 0, B1: '=1/A1', C1: '=B1+1' });
    expect(f.DetectiveAddError(at('A1'))).toBe(false);
    f.DetectiveAddError(at('C1'));
    expect(shown(sh)).toEqual(['A1>B1', 'B1>C1!']);
  });

  it('shows references to and from other sheets on both', () => {
    const { sh, f, at } = shell({ A1: 1, 'Sheet2.B2': '=Sheet1.A1' }, 2);
    f.DetectiveAddSucc(at('A1'));
    f.DetectiveAddPred(at('Sheet2.B2'));
    expect(shown(sh, 0)).toEqual(['A1>*']);
    expect(shown(sh, 1)).toEqual(['*>B2']);
  });

  it('follows changed formulas and moved cells, and restores a deleted sheet', () => {
    const { sh, doc, f, at } = shell({ ...CHAIN, A2: 5 }, 2);
    f.DetectiveAddPred(at('B1'));
    putAll(doc, { B1: '=A2' });
    expect(shown(sh)).toEqual(['A2>B1']);
    f.InsertCells(new ScRange(0, 0, 0, doc.MaxCol(), 0, 0), null, InsCellCmd.INS_INSROWS_BEFORE);
    expect(shown(sh)).toEqual(['A3>B2']);
    sh.GetUndoManager().Undo();
    expect(shown(sh)).toEqual(['A2>B1']);
    f.DeleteTable(0);
    expect(doc.HasDetectiveOperations()).toBe(false);
    sh.GetUndoManager().Undo();
    expect(shown(sh)).toEqual(['A2>B1']);
  });

  it('survives a circular reference', () => {
    const { sh, f, at } = shell({ A1: '=B1', B1: '=A1' });
    for (let i = 0; i < 4; i++) f.DetectiveAddPred(at('A1'));
    expect(shown(sh)).toEqual(['A1>B1!', 'B1>A1!']);
  });

  it('is kept in ODS and flat files, with the order of the operations', async () => {
    const { sh, f, at } = shell({ ...CHAIN, 'Sheet2.C3': '=Sheet1.A1' }, 2);
    f.DetectiveAddPred(at('D1'));
    f.DetectiveAddSucc(at('A1'));
    f.DetectiveAddPred(at('Sheet2.C3'));
    const a = shown(sh);
    expect(a.length).toBeGreaterThan(3);
    const xml = ExportFODS(sh);
    expect(xml).toContain('<table:operation table:name="trace-precedents" table:index="0"/>');
    expect(xml).toContain('table:direction="to-another-table"');
    for (const r of [ImportFODS(xml), await ImportODS(await ExportODS(sh))]) {
      expect([...r.lost]).toEqual([]);
      expect(shown(r.doc)).toEqual(a);
      expect(shown(r.doc, 1)).toEqual(['*>C3']);
    }
  });

  it('circles invalid data, as long as it is invalid, with undo and in files', () => {
    const { sh, doc, f, at } = shell({ A1: 5, A2: 50 });
    const nIndex = doc.AddValidationEntry(new ScValidationData(ScValidationMode.SC_VALID_WHOLE, ScConditionMode.Between, '1', '10', doc, at('A1')));
    for (let r = 0; r < 2; r++) doc.ApplyAttr(0, r, 0, { ATTR_VALIDDATA: nIndex });
    expect(f.DetectiveMarkInvalid(0)).toBe(true);
    expect(shown(sh)).toEqual(['(A2)']);
    const r = ImportFODS(ExportFODS(sh));
    expect([shown(r.doc), [...r.lost]]).toEqual([['(A2)'], []]);
    sh.GetUndoManager().Undo();
    expect(shown(sh)).toEqual([]);
    sh.GetUndoManager().Redo();
    f.SetValueCell(at('A2'), 7);
    expect(shown(sh)).toEqual([]);
    sh.GetUndoManager().Undo();
    f.DetectiveDelAll(0);
    expect(shown(sh)).toEqual([]);
    sh.GetUndoManager().Undo();
    expect(shown(sh)).toEqual(['(A2)']);
  });

  it('paints an arrow from a quarter of the cell', () => {
    const { sh, doc, f, at } = shell(CHAIN);
    f.DetectiveAddPred(at('B1'));
    const aMoves: [number, number][] = [];
    const ctx = new Proxy({ moveTo: (x: number, y: number) => { aMoves.push([x, y]); } } as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (() => {}) }) as unknown as ScRenderContext;
    DrawDetective(ctx, doc, 0, 1, { detective: 'blue', detectiveError: 'red' }, (x, y) => ({ x, y }));
    expect(aMoves[0]).toEqual([doc.GetColWidth(0, 0) / 4, doc.GetRowHeight(0, 0) / 2]);
    expect(aMoves[2]).toEqual([doc.GetColOffset(1, 0) + doc.GetColWidth(1, 0) / 4, doc.GetRowHeight(0, 0) / 2]);
    expect(shown(sh)).toEqual(['A1>B1']);
  });

  const view = (sh: ScDocShell) => {
    const v = new ScTabViewShell(sh, () => new ScInputOptions());
    const vd = v.GetViewData(), doc = sh.GetDocument();
    /** The shown sheet, the cursor and the marked ranges. */
    const sel = () => `${vd.GetTabNo()} ${name(new ScAddress(vd.GetCurX(), vd.GetCurY(), 0))} ${[...vd.GetMarkData().GetMarkedRanges()].map((r) => r.aStart.equals(r.aEnd) ? name(r.aStart) : `${name(r.aStart)}:${name(r.aEnd)}`).sort().join(' ')}`.trim();
    const go = (s: string) => { const a = addr(doc, s); v.SetTabNo(a.Tab()); v.MoveCursorAbs(a.Col(), a.Row(), 0, false, false); };
    return { v, vd, sel, go };
  };

  it('selects the precedents and the dependents', () => {
    const { sh } = shell({ A1: 1, A2: 2, A3: 3, C1: '=SUM(A1:A2)+A3+B5', C2: '=A1', C4: '=A1+Sheet2.A1', D9: '=Sheet2.B2+A1', 'Sheet2.C3': '=Sheet1.A1' }, 2);
    const { v, sel, go } = view(sh);
    go('C1');
    v.DetectiveMarkPred();
    expect(sel()).toBe('0 A1 A1:A3 B5'); // adjacent references are joined
    go('A1');
    v.DetectiveMarkSucc();
    expect(sel()).toBe('0 C1 C1:C2 C4 D9'); // this sheet's formulas
    go('D9');
    v.DetectiveMarkPred(); // the first one is on another sheet
    expect(sel()).toBe('1 B2');
    v.DetectiveMarkPred(); // no formula: nothing happens
    expect(sel()).toBe('1 B2');
  });

  it('follows an arrow to its other end', () => {
    const { sh, doc, f, at } = shell({ A1: 1, D5: '=A1', E1: '=Sheet2.A1' }, 2);
    const { vd, go } = view(sh);
    f.DetectiveAddPred(at('D5'));
    f.DetectiveAddPred(at('E1'));
    const pos = (s: string) => { const a = at(s), p = vd.GetScrPos(a.Col(), a.Row(), SC_SPLIT_BOTTOMLEFT, true); return [p.X + doc.GetColWidth(a.Col(), 0) / 4 * vd.GetPPTX(), p.Y + doc.GetRowHeight(a.Row(), 0) / 2 * vd.GetPPTY()] as const; };
    const [x1, y1] = pos('A1'), [x2, y2] = pos('D5');
    const test = (t: number, dy = 0) => name(TestDetective(vd, SC_SPLIT_BOTTOMLEFT, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t + dy));
    go('C9');
    expect([test(0.2), test(0.8), test(0.5, 10)]).toEqual(['D5', 'A1', '*']); // the farther end
    go('A1');
    expect([test(0.2), test(0.8)]).toEqual(['D5', 'D5']);
    go('D5');
    expect([test(0.2), test(0.8)]).toEqual(['A1', 'A1']);
    const [x, y] = pos('E1');
    expect(name(TestDetective(vd, SC_SPLIT_BOTTOMLEFT, x - 3, y))).toBe('*'); // from another sheet
  });
});
