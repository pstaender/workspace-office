// The Pivot Table Layout dialog's state (src/calc/pivotlayout.ts) with ScDBFunc::MakePivotTable.
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScDPObject } from '../../src/lo/sc/source/core/data/dpobject.ts';
import { ScSheetSourceDesc } from '../../src/lo/sc/source/core/data/dpshttab.ts';
import { PivotFunc } from '../../src/lo/sc/source/core/data/dpglobal.ts';
import { ScGeneralFunction } from '../../src/lo/sc/inc/generalfunction.ts';
import { DataPilotFieldOrientation, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';
import { PivotLayout } from '../../src/calc/pivotlayout.ts';
import { ScDBDocFunc } from '../../src/lo/sc/source/ui/docshell/dbdocfun.ts';
import { output } from './calcpivot.ts';
import { lcl_FillDPFieldPopupData, UpdateDPFromFieldPopupMenu } from '../../src/lo/sc/source/ui/view/gridwin.ts';
import type { ScViewData } from '../../src/lo/sc/source/ui/view/viewdata.ts';

function setup() {
  const pDoc = new ScDocument();
  pDoc.InsertTab(0, 'Data');
  pDoc.EnableUndo(true);
  const aData = [['Name', 'Group', 'Score'], ['Andy', 'A', '30'], ['Bruce', 'A', '20'], ['Charlie', 'B', '45'], ['David', 'B', '12']];
  aData.forEach((row, r) => row.forEach((v, c) => pDoc.SetString(c, r, 0, v)));
  const sh = new ScDocShell(pDoc);
  const aDesc = new ScSheetSourceDesc(pDoc);
  aDesc.SetSourceRange(new ScRange(0, 0, 0, 2, 4, 0));
  const pNew = new ScDPObject(pDoc);
  pNew.SetSheetDesc(aDesc);
  pNew.SetOutRange(new ScRange(new ScAddress(0, 6, 0)));
  return { pDoc, sh, pNew };
}

const names = (l: PivotLayout, e: Parameters<PivotLayout['entryText']>[0]) => l.lists[e].map((p) => l.entryText(e, p));

describe('Pivot Table Layout dialog state', () => {
  it('lists the fields of a new table and builds the save data from the areas', () => {
    const { pDoc, pNew } = setup();
    const l = new PivotLayout(pDoc, pNew, true);
    expect(names(l, 'label')).toEqual(['Name', 'Group', 'Score']);
    // a new table: the "Data" field in the columns (FillOldParam's bAddData), to a new sheet
    expect(l.lists.column.map((p) => p.maFunctionData.mnCol)).toEqual([-1]);
    expect(l.destMode).toBe('newsheet');
    expect(l.sourceText).toBe('$Data.$A$1:$C$5');

    l.InsertEntryForSourceTarget('label', 0, 'row');
    l.InsertEntryForSourceTarget('label', 1, 'column', 0);
    l.InsertEntryForSourceTarget('label', 2, 'data');
    l.InsertEntryForSourceTarget('label', 2, 'data');
    expect(names(l, 'data')).toEqual(['Sum - Score', 'Sum - Score 1']);
    l.SetDataFunction(1, PivotFunc.Count, { ReferenceType: DataPilotFieldReferenceType.NONE, ReferenceField: '', ReferenceItemType: DataPilotFieldReferenceItemType.NAMED, ReferenceItemName: '' });
    expect(names(l, 'data')).toEqual(['Sum - Score', 'Count - Score']);
    // a field moves between the row, column and filter areas
    l.InsertEntryForSourceTarget('label', 0, 'page');
    expect(names(l, 'row')).toEqual([]);
    l.InsertEntryForSourceTarget('page', 0, 'row');
    expect(names(l, 'page')).toEqual([]);

    const aSave = l.SaveData();
    const dims = (o: DataPilotFieldOrientation) => aSave.GetAllDimensionsByOrientation(o).map((d) => d.GetName());
    expect(dims(DataPilotFieldOrientation.ROW)).toEqual(['Name']);
    expect(dims(DataPilotFieldOrientation.COLUMN)).toEqual(['Group', '']); // the data layout dimension has no name
    expect(dims(DataPilotFieldOrientation.DATA)).toEqual(['Score', 'Score*']);
    expect(aSave.GetAllDimensionsByOrientation(DataPilotFieldOrientation.DATA).map((d) => d.GetFunction())).toEqual([ScGeneralFunction.SUM, ScGeneralFunction.COUNT]);
  });

  it('creates the table on a new sheet with MakePivotTable and edits it again', async () => {
    const { pDoc, sh, pNew } = setup();
    const l = new PivotLayout(pDoc, pNew, true);
    l.InsertEntryForSourceTarget('label', 0, 'row');
    l.InsertEntryForSourceTarget('label', 2, 'data');
    const dest = l.GetDestination()!;
    expect(dest.bToNewSheet).toBe(true);

    // MakePivotTable without a view: what it does for a new sheet, through the doc func
    pDoc.InsertTab(1, 'Pivot Table_Data_1');
    const aObj = new ScDPObject(l.maPivotTableObject);
    aObj.SetOutRange(new ScRange(0, 0, 1));
    aObj.SetSaveData(l.SaveData());
    expect(await new ScDBDocFunc(sh).DataPilotUpdate(null, aObj, true, false)).toBe(true);
    const pTab = pDoc.GetDPCollection().at(0);
    expect(output(pDoc, pTab.GetOutRange())).toEqual([
      ['Name', 'Sum - Score'], ['Andy', '30'], ['Bruce', '20'], ['Charlie', '45'], ['David', '12'], ['Total Result', '107'],
    ]);

    // editing: the dialog shows the table's fields and its position
    const l2 = new PivotLayout(pDoc, pTab, false);
    expect(names(l2, 'row')).toEqual(['Name']);
    expect(names(l2, 'data')).toEqual(['Sum - Score']);
    expect(l2.destMode).toBe('selection');
    expect(l2.destText).toBe("$'Pivot Table_Data_1'.$A$1");
    l2.InsertEntryForSourceTarget('label', 1, 'column');
    l2.bTotalRows = false;
    const aObj2 = new ScDPObject(l2.maPivotTableObject);
    aObj2.SetOutRange(l2.GetDestination()!.aDestinationRange);
    aObj2.SetSaveData(l2.SaveData());
    expect(await new ScDBDocFunc(sh).DataPilotUpdate(pTab, aObj2, true, false, true)).toBe(true);
    // without the totals row
    expect(output(pDoc, pTab.GetOutRange())).toEqual([
      ['Sum - Score', 'Group', null, null], ['Name', 'A', 'B', 'Total Result'],
      ['Andy', '30', null, '30'], ['Bruce', '20', null, '20'], ['Charlie', null, '45', '45'], ['David', null, '12', '12'],
    ]);
    expect(sh.GetUndoManager().Undo()).toBe(true);
    expect(output(pDoc, pDoc.GetDPCollection().at(0).GetOutRange())[0]).toEqual(['Name', 'Sum - Score']);
  });

  it('refreshes the edited table, not the copies the dialogs left behind', async () => {
    const { pDoc, sh, pNew } = setup();
    const l = new PivotLayout(pDoc, pNew, true);
    l.InsertEntryForSourceTarget('label', 1, 'row');
    l.InsertEntryForSourceTarget('label', 2, 'data');
    const aObj = new ScDPObject(l.maPivotTableObject);
    aObj.SetSaveData(l.SaveData());
    await new ScDBDocFunc(sh).DataPilotUpdate(null, aObj, true, false);
    const pTab = pDoc.GetDPCollection().at(0);
    // the second dialog's copy (still with Sum) refers to the cache too
    const l2 = new PivotLayout(pDoc, pTab, false);
    l2.SetDataFunction(0, PivotFunc.Count, l2.lists.data[0]!.maFunctionData.maFieldRef);
    const aObj2 = new ScDPObject(l2.maPivotTableObject);
    aObj2.SetOutRange(l2.GetDestination()!.aDestinationRange);
    aObj2.SetSaveData(l2.SaveData());
    await new ScDBDocFunc(sh).DataPilotUpdate(pTab, aObj2, true, false, true);
    pDoc.SetString(1, 4, 0, 'A');
    await new ScDBDocFunc(sh).RefreshPivotTables(pTab, false);
    expect(output(pDoc, pTab.GetOutRange())).toEqual([['Group', 'Count - Score'], ['A', '3'], ['B', '1'], ['Total Result', '4']]);
  });

  it('changes the source range and refills the fields', () => {
    const { pDoc, pNew } = setup();
    const l = new PivotLayout(pDoc, pNew, true);
    l.sourceText = '$Data.$A$1:$B$5';
    expect(l.UpdateSourceRange()).toBe(true);
    expect(names(l, 'label')).toEqual(['Name', 'Group']);
    l.sourceText = 'nonsense';
    expect(l.UpdateSourceRange()).toBe(false);
  });

  it('the field popup lists the members and hides the unchecked ones', async () => {
    const { pDoc, sh, pNew } = setup();
    pDoc.SetString(1, 5, 0, ''); pDoc.SetString(0, 5, 0, 'Eve'); pDoc.SetString(2, 5, 0, '5'); // a row without group
    const aDesc = pNew.GetSheetDesc()!.clone();
    aDesc.SetSourceRange(new ScRange(0, 0, 0, 2, 5, 0));
    pNew.SetSheetDesc(aDesc);
    const l = new PivotLayout(pDoc, pNew, true);
    l.InsertEntryForSourceTarget('label', 1, 'row');
    l.InsertEntryForSourceTarget('label', 2, 'data');
    const aObj = new ScDPObject(l.maPivotTableObject);
    aObj.SetSaveData(l.SaveData());
    await new ScDBDocFunc(sh).DataPilotUpdate(null, aObj, true, false);
    const pTab = pDoc.GetDPCollection().at(0);

    const data = lcl_FillDPFieldPopupData(1, pTab)!;
    expect(data.bDimOrientNotPage).toBe(true);
    expect(data.maMembers.map((m) => [m.maName, m.maRealName, m.mbVisible])).toEqual([['A', 'A', true], ['B', 'B', true], ['', '(empty)', true]]);
    const rViewData = { GetDocShell: () => sh } as unknown as ScViewData;
    UpdateDPFromFieldPopupMenu(rViewData, data, data.maMembers.map((m) => ({ ...m, mbVisible: m.maName !== 'B' })));
    expect(output(pDoc, pTab.GetOutRange())).toEqual([['Group', 'Sum - Score'], ['A', '50'], ['(empty)', '5'], ['Total Result', '55']]);
    // shown again, and undo
    expect(lcl_FillDPFieldPopupData(1, pTab)!.maMembers.map((m) => m.mbVisible)).toEqual([true, false, true]);
    sh.GetUndoManager().Undo();
    expect(output(pDoc, pDoc.GetDPCollection().at(0).GetOutRange())[2]).toEqual(['B', '57']);
  });
});
