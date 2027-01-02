// The Data Field Options of a pivot table's field (ScDPSubtotalOptDlg) and the table's filter.
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScQueryConnect, ScQueryOp } from '../../src/lo/sc/inc/global.ts';
import { ScQueryEntry } from '../../src/lo/sc/inc/queryentry.ts';
import { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScDPObject } from '../../src/lo/sc/source/core/data/dpobject.ts';
import { ScSheetSourceDesc } from '../../src/lo/sc/source/core/data/dpshttab.ts';
import { PivotFunc } from '../../src/lo/sc/source/core/data/dpglobal.ts';
import { DataPilotFieldLayoutMode, DataPilotFieldShowItemsMode } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';
import { ScDBDocFunc } from '../../src/lo/sc/source/ui/docshell/dbdocfun.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { FillLabelData, InitFieldOptions, PivotLayout, type FieldOptions } from '../../src/calc/pivotlayout.ts';
import { output } from './calcpivot.ts';

const DATA = [['Name', 'Group', 'Score'], ['Andy', 'A', '30'], ['Bruce', 'A', '20'], ['Charlie', 'B', '45'], ['David', 'B', '12']];

function setup(rows: number[], data = DATA) {
  const pDoc = new ScDocument();
  pDoc.InsertTab(0, 'Data');
  pDoc.EnableUndo(true);
  data.forEach((row, r) => row.forEach((v, c) => pDoc.SetString(c, r, 0, v)));
  const sh = new ScDocShell(pDoc);
  const aDesc = new ScSheetSourceDesc(pDoc);
  aDesc.SetSourceRange(new ScRange(0, 0, 0, 2, 4, 0));
  const pNew = new ScDPObject(pDoc);
  pNew.SetSheetDesc(aDesc);
  pNew.SetOutRange(new ScRange(new ScAddress(0, 6, 0)));
  const l = new PivotLayout(pDoc, pNew, true);
  for (const r of rows) l.InsertEntryForSourceTarget('label', r, 'row');
  l.InsertEntryForSourceTarget('label', 2, 'data');
  return { pDoc, sh, l };
}

/** Sets options of field nCol, makes the table and returns its cells. */
async function make({ pDoc, sh, l }: ReturnType<typeof setup>, nCol: number, p: Partial<FieldOptions>) {
  const rLabel = l.GetLabelData(nCol), fields = l.PushDataFieldNames();
  FillLabelData(rLabel, { ...InitFieldOptions(rLabel, fields), ...p }, fields);
  const pObj = new ScDPObject(l.maPivotTableObject);
  pObj.SetSaveData(l.SaveData());
  await new ScDBDocFunc(sh).DataPilotUpdate(null, pObj, true, false);
  return table(pDoc);
}
const table = (pDoc: ScDocument) => output(pDoc, pDoc.GetDPCollection().at(0).GetOutRange()).map((r) => r.map((s) => s ?? ''));
const firstCol = (t: string[][]) => t.map((r) => r[0]);

describe('Data Field Options', () => {
  it('sorts by the names or by a data field, also a field used twice', async () => {
    expect(firstCol(await make(setup([0]), 0, { eSort: 'descending' })).filter((s) => DATA.some((r) => r[0] === s))).toEqual(['Name', 'David', 'Charlie', 'Bruce', 'Andy']);
    const names = (t: string[][]) => t.map((r) => r[0]).filter((s) => ['Andy', 'Bruce', 'Charlie', 'David'].includes(s!));
    expect(names(await make(setup([0]), 0, { eSort: 'ascending', nSortBy: 0 }))).toEqual(['David', 'Bruce', 'Andy', 'Charlie']);
    const s = setup([1]);
    s.pDoc.SetString(1, 2, 0, 'B'); // A: 30 in one row, B: 77 in three
    s.l.InsertEntryForSourceTarget('label', 2, 'data');
    s.l.SetDataFunction(1, PivotFunc.Min, s.l.lists.data[1]!.maFunctionData.maFieldRef);
    expect(s.l.PushDataFieldNames().map((d) => [d.maLayoutName, d.mnDupCount])).toEqual([['Sum - Score', 0], ['Min - Score', 1]]);
    // by the sum A comes first, by the minimum (A 30, B 12) B
    expect((await make(s, 1, { eSort: 'ascending', nSortBy: 1 })).map((r) => r[0]).filter((x) => x === 'A' || x === 'B')).toEqual(['B', 'A']);
  });

  it('shows the top items of a data field and hides items', async () => {
    const col = (t: string[][]) => firstCol(t).filter((s) => ['Andy', 'Bruce', 'Charlie', 'David'].includes(s!));
    expect(col(await make(setup([0]), 0, { bShow: true, nShow: 2 }))).toEqual(['Andy', 'Charlie']);
    expect(col(await make(setup([0]), 0, { bShow: true, nShow: 1, nShowFrom: DataPilotFieldShowItemsMode.FROM_BOTTOM }))).toEqual(['David']);
    expect(col(await make(setup([0]), 0, { aHidden: [false, true, false, true] }))).toEqual(['Andy', 'Charlie']);
  });

  it('lays the field out: repeated labels, empty lines, outline', async () => {
    const col = (t: string[][]) => firstCol(t);
    const plain = col(await make(setup([1, 0]), 1, {}));
    expect(plain.filter((s) => s === 'A')).toHaveLength(1);
    expect(col(await make(setup([1, 0]), 1, { bRepeatItemLabels: true })).filter((s) => s === 'A')).toHaveLength(2);
    expect(col(await make(setup([1, 0]), 1, { bEmptyLine: true })).length).toBe(plain.length + 2);
    expect(col(await make(setup([1, 0]), 1, { nLayoutMode: DataPilotFieldLayoutMode.OUTLINE_SUBTOTALS_TOP })).length).toBe(plain.length + 2);
  });

  it('shows the options again when the table is edited, also from an ODS file', async () => {
    const s = setup([0]);
    await make(s, 0, { eSort: 'descending', nSortBy: 0, bShow: true, nShow: 3, bEmptyLine: true, aHidden: [true, false, false, false] });
    for (const pDoc of [s.pDoc, (await ImportODS(await ExportODS(s.sh))).doc.GetDocument()]) {
      const l = new PivotLayout(pDoc, pDoc.GetDPCollection().at(0), false);
      const o = InitFieldOptions(l.GetLabelData(0), l.PushDataFieldNames());
      expect(o).toMatchObject({ eSort: 'descending', nSortBy: 0, bShow: true, nShow: 3, bEmptyLine: true });
      expect(l.GetLabelData(0).maMembers.filter((_, n) => o.aHidden[n]).map((m) => m.maName)).toEqual(['Andy']);
    }
  });
});

describe('the filter of a pivot table', () => {
  it('leaves out source rows, with undo, and is kept in ODS', async () => {
    const s = setup([1]);
    await make(s, 1, {});
    const pObj = s.pDoc.GetDPCollection().at(0);
    const aDesc = pObj.GetSheetDesc()!.clone(), p = aDesc.GetQueryParam().clone();
    Object.assign(p.GetEntry(0), { bDoQuery: true, nField: 2, eOp: ScQueryOp.SC_GREATER });
    Object.assign(p.GetEntry(0).GetQueryItem(), { maString: '15', meType: ScQueryEntry.ByString });
    Object.assign(p.GetEntry(1), { bDoQuery: true, nField: 0, eOp: ScQueryOp.SC_NOT_EQUAL, eConnect: ScQueryConnect.SC_AND });
    Object.assign(p.GetEntry(1).GetQueryItem(), { maString: 'Andy', meType: ScQueryEntry.ByString });
    aDesc.SetQueryParam(p);
    const pNew = new ScDPObject(pObj);
    pNew.SetSheetDesc(aDesc);
    await new ScDBDocFunc(s.sh).DataPilotUpdate(pObj, pNew, true, false);
    const sums = (d: ScDocument) => table(d).filter((r) => ['A', 'B'].includes(r[0]!)).map((r) => r.slice(0, 2));
    expect(sums(s.pDoc)).toEqual([['A', '20'], ['B', '45']]);
    const doc = (await ImportODS(await ExportODS(s.sh))).doc.GetDocument();
    expect(doc.GetDPCollection().at(0).GetSheetDesc()!.GetQueryParam().GetEntry(1).bDoQuery).toBe(true);
    s.sh.GetUndoManager().Undo();
    expect(sums(s.pDoc)).toEqual([['A', '50'], ['B', '57']]);
  });
});
