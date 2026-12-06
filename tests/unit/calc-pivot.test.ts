// Pivot tables: the core model, translated from upstream's sc/qa/unit/ucalc_pivottable.cxx.
import { describe, expect, it } from 'vitest';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScGeneralFunction } from '../../src/lo/sc/inc/generalfunction.ts';
import { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { ScSetStringParam, TextFormatPolicy } from '../../src/lo/sc/inc/stringutil.ts';
import { ScDPObject } from '../../src/lo/sc/source/core/data/dpobject.ts';
import { ScDPSaveData } from '../../src/lo/sc/source/core/data/dpsave.ts';
import { ScSheetSourceDesc } from '../../src/lo/sc/source/core/data/dpshttab.ts';
import { ScMF } from '../../src/lo/sc/inc/scitems.ts';
import { DataPilotFieldOrientation, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';

import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScDBDocFunc, STR_PIVOT_NOTEMPTY } from '../../src/lo/sc/source/ui/docshell/dbdocfun.ts';
import { type DPFieldDef, createDPFromRange, createDPFromSourceDesc, insertDPSourceData, insertRangeData, output, refresh } from './calcpivot.ts';

const newDoc = (): ScDocument => {
  const d = new ScDocument();
  d.InsertTab(0, 'Data');
  d.InsertTab(1, 'Table');
  return d;
};

describe('pivot tables (ucalc_pivottable)', () => {
  it('testPivotTable', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Group', eOrient: DataPilotFieldOrientation.COLUMN },
      { aName: 'Score', eOrient: DataPilotFieldOrientation.DATA },
    ];
    const aData = [['Andy', 'A', '30'], ['Bruce', 'A', '20'], ['Charlie', 'B', '45'], ['David', 'B', '12'], ['Edward', 'C', '8'], ['Frank', 'C', '15']];
    const aSrcRange = insertDPSourceData(m_pDoc, aFields, aData);

    let pDPObj = createDPFromRange(m_pDoc, aSrcRange, aFields);
    const pDPs = m_pDoc.GetDPCollection();
    pDPs.InsertNewTable(pDPObj);
    expect(pDPs.GetCount()).toBe(1);
    pDPObj.SetName(pDPs.CreateNewName());

    let aOutRange = refresh(pDPObj);
    expect(output(m_pDoc, aOutRange)).toEqual([
      ['Sum - Score', 'Group', null, null, null],
      ['Name', 'A', 'B', 'C', 'Total Result'],
      ['Andy', '30', null, null, '30'],
      ['Bruce', '20', null, null, '20'],
      ['Charlie', null, '45', null, '45'],
      ['David', null, '12', null, '12'],
      ['Edward', null, null, '8', '8'],
      ['Frank', null, null, '15', '15'],
      ['Total Result', '50', '57', '23', '130'],
    ]);
    expect(pDPs.GetSheetCaches().size()).toBe(1);

    // Update the cell values.
    [100, 200, 300, 400, 500, 600].forEach((v, i) => m_pDoc.SetValue(2, i + 1, 0, v));

    // A copy of the object uses the old data from the cache.
    const pDPObj2 = new ScDPObject(pDPObj);
    pDPs.InsertNewTable(pDPObj2);
    aOutRange = pDPObj2.GetOutRange();
    pDPObj2.ClearTableData();
    pDPObj2.Output(aOutRange.aStart);
    expect(output(m_pDoc, aOutRange)[8]).toEqual(['Total Result', '50', '57', '23', '130']);
    expect(pDPs.GetSheetCaches().size()).toBe(1);

    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetSheetCaches().size()).toBe(1);

    // This time clear the cache to refresh the data from the source range.
    expect(pDPObj2.IsSheetData()).toBe(true);
    const aRefs = new Set<ScDPObject>();
    expect(pDPs.ReloadCache(pDPObj2, aRefs)).toBeNull();
    expect(pDPs.GetSheetCaches().size()).toBe(1);

    pDPObj2.ClearTableData();
    pDPObj2.Output(aOutRange.aStart);
    expect(output(m_pDoc, aOutRange)).toEqual([
      ['Sum - Score', 'Group', null, null, null],
      ['Name', 'A', 'B', 'C', 'Total Result'],
      ['Andy', '100', null, null, '100'],
      ['Bruce', '200', null, null, '200'],
      ['Charlie', null, '300', null, '300'],
      ['David', null, '400', null, '400'],
      ['Edward', null, null, '500', '500'],
      ['Frank', null, null, '600', '600'],
      ['Total Result', '300', '700', '1100', '2100'],
    ]);
    expect(pDPs.GetSheetCaches().hasCache(aSrcRange)).toBe(true);

    // Swap the two sheets.
    m_pDoc.MoveTab(1, 0);
    expect(pDPs.GetSheetCaches().size()).toBe(1);
    expect(pDPs.GetSheetCaches().hasCache(aSrcRange)).toBe(false);
    const aMoved = new ScRange(aSrcRange.aStart.Col(), aSrcRange.aStart.Row(), 1, aSrcRange.aEnd.Col(), aSrcRange.aEnd.Row(), 1);
    expect(pDPs.GetSheetCaches().hasCache(aMoved)).toBe(true);

    pDPs.FreeTable(pDPObj2);
    expect(pDPs.GetCount()).toBe(0);
    expect(pDPs.GetSheetCaches().size()).toBe(0);

    // A new object without output has no cache, yet "refreshing" returns itself.
    m_pDoc.DeleteTab(1);
    m_pDoc.InsertTab(1, 'Table');
    pDPObj = createDPFromRange(m_pDoc, aSrcRange, aFields);
    pDPs.InsertNewTable(pDPObj);
    pDPObj.SetName(pDPs.CreateNewName());
    expect(pDPs.GetSheetCaches().size()).toBe(0);
    aRefs.clear();
    pDPs.ReloadCache(pDPObj, aRefs);
    expect([...aRefs]).toEqual([pDPObj]);
    pDPs.FreeTable(pDPObj);
  });

  it('testPivotTableLabels: no number detection on field names and members', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Software', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Version', eOrient: DataPilotFieldOrientation.COLUMN },
      { aName: '1.2.3', eOrient: DataPilotFieldOrientation.DATA },
    ];
    const aSrcRange = insertDPSourceData(m_pDoc, aFields, [['LibreOffice', '3.3.0', '30'], ['LibreOffice', '3.3.1', '20'], ['LibreOffice', '3.4.0', '45']]);
    const pDPObj = createDPFromRange(m_pDoc, aSrcRange, aFields);
    m_pDoc.GetDPCollection().InsertNewTable(pDPObj);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([
      ['Sum - 1.2.3', 'Version', null, null, null],
      ['Software', '3.3.0', '3.3.1', '3.4.0', 'Total Result'],
      ['LibreOffice', '30', '20', '45', '95'],
      ['Total Result', '30', '20', '45', '95'],
    ]);
  });

  it('testPivotTableFilters: page fields and the query filter', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.HIDDEN },
      { aName: 'Group1', eOrient: DataPilotFieldOrientation.HIDDEN },
      { aName: 'Group2', eOrient: DataPilotFieldOrientation.PAGE },
      { aName: 'Val1', eOrient: DataPilotFieldOrientation.DATA },
      { aName: 'Val2', eOrient: DataPilotFieldOrientation.DATA },
    ];
    const aData = [['A', '1', 'A', '1', '10'], ['B', '1', 'A', '1', '10'], ['C', '1', 'B', '1', '10'], ['D', '1', 'B', '1', '10'],
      ['E', '2', 'A', '1', '10'], ['F', '2', 'A', '1', '10'], ['G', '2', 'B', '1', '10'], ['H', '2', 'B', '1', '10']];
    const aSrcRange = insertDPSourceData(m_pDoc, aFields, aData);
    const pDPObj = createDPFromRange(m_pDoc, aSrcRange, aFields, true);
    const pDPs = m_pDoc.GetDPCollection();
    pDPs.InsertNewTable(pDPObj);
    let aOutRange = refresh(pDPObj);
    expect(output(m_pDoc, aOutRange)).toEqual([['Filter', null], ['Group2', '- all -'], [null, null], ['Data', null], ['Sum - Val1', '8'], ['Sum - Val2', '80']]);

    m_pDoc.SetAutoCalc(true);
    const aFormulaAddr = aOutRange.aEnd.clone();
    aFormulaAddr.IncRow(2);
    m_pDoc.SetString(aFormulaAddr.Col(), aFormulaAddr.Row(), aFormulaAddr.Tab(), '=B6');
    expect(m_pDoc.GetValue(aFormulaAddr)).toBe(80);

    // Set current page of 'Group2' to 'A'.
    pDPObj.BuildAllDimensionMembers();
    const aSaveData = pDPObj.GetSaveData()!.clone();
    const pPageDim = aSaveData.GetDimensionByName('Group2');
    pPageDim.SetCurrentPage('A');
    pDPObj.SetSaveData(aSaveData);
    aOutRange = refresh(pDPObj);
    expect(output(m_pDoc, aOutRange)).toEqual([['Filter', null], ['Group2', 'A'], [null, null], ['Data', null], ['Sum - Val1', '4'], ['Sum - Val2', '40']]);
    expect(m_pDoc.GetValue(aFormulaAddr)).toBe(40);

    // Set query filter.
    const aDesc = pDPObj.GetSheetDesc()!.clone();
    const aQueryParam = aDesc.GetQueryParam().clone();
    expect(aQueryParam.GetEntryCount()).toBeGreaterThan(0);
    const rEntry = aQueryParam.GetEntry(0);
    rEntry.bDoQuery = true;
    rEntry.nField = 1; // Group1
    rEntry.GetQueryItems()[0]!.mfVal = 1;
    aDesc.SetQueryParam(aQueryParam);
    pDPObj.SetSheetDesc(aDesc);
    aOutRange = refresh(pDPObj);
    expect(output(m_pDoc, aOutRange)).toEqual([['Filter', null], ['Group2', 'A'], [null, null], ['Data', null], ['Sum - Val1', '2'], ['Sum - Val2', '20']]);
    expect(m_pDoc.GetValue(aFormulaAddr)).toBe(20);

    // Set the current page of 'Group2' back to '- all -'. The query filter should still be in effect.
    pPageDim.SetCurrentPage(null);
    pDPObj.SetSaveData(aSaveData);
    aOutRange = refresh(pDPObj);
    expect(output(m_pDoc, aOutRange)).toEqual([['Filter', null], ['Group2', '- all -'], [null, null], ['Data', null], ['Sum - Val1', '4'], ['Sum - Val2', '40']]);

    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetCount()).toBe(0);
  });

  it('testPivotTableDuplicateDataFields', () => {
    const m_pDoc = newDoc();
    const aData = [['Name', 'Value'], ['A', '45'], ['A', '5'], ['A', '41'], ['A', '49'], ['A', '4'], ['B', '33'], ['B', '84'], ['B', '74'], ['B', '8'], ['B', '68']];
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Value', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.SUM },
      { aName: 'Value', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.COUNT },
    ];
    const aDataRange = insertRangeData(m_pDoc, new ScAddress(2, 2, 0), aData);
    const pDPObj = createDPFromRange(m_pDoc, aDataRange, aFields);
    const pDPs = m_pDoc.GetDPCollection();
    pDPs.InsertNewTable(pDPObj);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([
      ['Name', 'Data', null],
      ['A', 'Sum - Value', '144'],
      [null, 'Count - Value', '5'],
      ['B', 'Sum - Value', '267'],
      [null, 'Count - Value', '5'],
      ['Total Sum - Value', null, '411'],
      ['Total Count - Value', null, '10'],
    ]);

    const pSaveData = pDPObj.GetSaveData()!;
    pSaveData.GetDataLayoutDimension().SetOrientation(DataPilotFieldOrientation.COLUMN);
    pDPObj.SetSaveData(pSaveData);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([
      [null, 'Data', null],
      ['Name', 'Sum - Value', 'Count - Value'],
      ['A', '144', '5'],
      ['B', '267', '5'],
      ['Total Result', '411', '10'],
    ]);
    // 2 original, 1 data layout and 1 duplicate dimensions
    expect(pDPObj.GetDimCount()).toBe(4);

    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetCount()).toBe(0);
    expect(pDPs.GetSheetCaches().size()).toBe(0);
  });

  it('testPivotTableEmptyRows', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Value', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.SUM },
    ];
    const aDataRange = insertRangeData(m_pDoc, new ScAddress(1, 1, 0), [['Name', 'Value'], ['A', '1'], ['B', '2'], ['C', '3'], ['D', '4']]);
    // Extend the range downward to include some trailing empty rows.
    aDataRange.aEnd.IncRow(2);
    const pDPObj = createDPFromRange(m_pDoc, aDataRange, aFields);
    const pDPs = m_pDoc.GetDPCollection();
    pDPs.InsertNewTable(pDPObj);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([['Name', 'Sum - Value'], ['A', '1'], ['B', '2'], ['C', '3'], ['D', '4'], ['(empty)', null], ['Total Result', '10']]);

    // This time, ignore empty rows.
    pDPObj.GetSaveData()!.SetIgnoreEmptyRows(true);
    pDPObj.ClearTableData();
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([['Name', 'Sum - Value'], ['A', '1'], ['B', '2'], ['C', '3'], ['D', '4'], ['Total Result', '10']]);

    // Modify the source to remove member 'A', then refresh the table.
    m_pDoc.SetString(1, 2, 0, 'B');
    const aRefs = new Set<ScDPObject>();
    expect(pDPs.ReloadCache(pDPObj, aRefs)).toBeNull();
    expect([...aRefs]).toEqual([pDPObj]);
    pDPObj.ClearTableData();
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([['Name', 'Sum - Value'], ['B', '3'], ['C', '3'], ['D', '4'], ['Total Result', '10']]);

    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetSheetCaches().size()).toBe(0);
  });

  it('testPivotTableTextNumber', () => {
    const m_pDoc = newDoc();
    const aData = [['Name', 'Value'], ['0001', '1'], ['0002', '2'], ['0003', '3'], ['0004', '4']];
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Value', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.SUM },
    ];
    // Insert raw data such that the first column values are entered as text.
    aData.forEach((row, nRow) => {
      const aParam = new ScSetStringParam();
      aParam.mbDetectNumberFormat = false;
      aParam.meSetTextNumFormat = TextFormatPolicy.Always;
      m_pDoc.SetString(0, nRow, 0, row[0]!, aParam);
      aParam.meSetTextNumFormat = TextFormatPolicy.Never;
      m_pDoc.SetString(1, nRow, 0, row[1]!, aParam);
      if (nRow === 0) return;
      expect(m_pDoc.HasStringData(0, nRow, 0)).toBe(true);
      expect(m_pDoc.HasValueData(1, nRow, 0)).toBe(true);
    });
    const pDPObj = createDPFromRange(m_pDoc, new ScRange(0, 0, 0, 1, 4, 0), aFields);
    const pDPs = m_pDoc.GetDPCollection();
    pDPs.InsertNewTable(pDPObj);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([['Name', 'Sum - Value'], ['0001', '1'], ['0002', '2'], ['0003', '3'], ['0004', '4'], ['Total Result', '10']]);

    // Set the Name dimension to page dimension.
    pDPObj.BuildAllDimensionMembers();
    const aSaveData = pDPObj.GetSaveData()!.clone();
    const pDim = aSaveData.GetExistingDimensionByName('Name')!;
    pDim.SetOrientation(DataPilotFieldOrientation.PAGE);
    pDim.SetCurrentPage('0004');
    pDPObj.SetSaveData(aSaveData);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([['Name', '0004'], [null, null], ['Sum - Value', null], ['4', null]]);

    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetSheetCaches().size()).toBe(0);
  });

  it('testPivotTableCaseInsensitiveStrings', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Value', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.SUM },
    ];
    const aDataRange = insertRangeData(m_pDoc, new ScAddress(1, 1, 0), [['Name', 'Value'], ['A', '1'], ['a', '2']]);
    const pDPObj = createDPFromRange(m_pDoc, aDataRange, aFields);
    m_pDoc.GetDPCollection().InsertNewTable(pDPObj);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([['Name', 'Sum - Value'], ['A', '3'], ['Total Result', '3']]);
  });

  it('testPivotTableFieldReference', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Value', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.SUM },
    ];
    const aDataRange = insertRangeData(m_pDoc, new ScAddress(1, 1, 0), [['Name', 'Value'], ['A', '1'], ['B', '2'], ['C', '4'], ['D', '8']]);
    const pDPObj = createDPFromRange(m_pDoc, aDataRange, aFields);
    m_pDoc.GetDPCollection().InsertNewTable(pDPObj);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([['Name', 'Sum - Value'], ['A', '1'], ['B', '2'], ['C', '4'], ['D', '8'], ['Total Result', '15']]);

    const aSaveData = pDPObj.GetSaveData()!.clone();
    const aFieldRef = { ReferenceType: DataPilotFieldReferenceType.ITEM_DIFFERENCE, ReferenceField: 'Name', ReferenceItemType: DataPilotFieldReferenceItemType.NAMED, ReferenceItemName: 'A' };
    const pDim = aSaveData.GetDimensionByName('Value');
    const check = (nType: number, aExpected: (string | null)[][]): void => {
      aFieldRef.ReferenceType = nType as typeof aFieldRef.ReferenceType;
      pDim.SetReferenceValue(aFieldRef);
      pDPObj.SetSaveData(aSaveData);
      expect(output(m_pDoc, refresh(pDPObj)), String(nType)).toEqual(aExpected);
    };
    check(DataPilotFieldReferenceType.ITEM_DIFFERENCE, [['Name', 'Sum - Value'], ['A', null], ['B', '1'], ['C', '3'], ['D', '7'], ['Total Result', null]]);
    check(DataPilotFieldReferenceType.ITEM_PERCENTAGE, [['Name', 'Sum - Value'], ['A', '100.00%'], ['B', '200.00%'], ['C', '400.00%'], ['D', '800.00%'], ['Total Result', null]]);
    check(DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE, [['Name', 'Sum - Value'], ['A', null], ['B', '100.00%'], ['C', '300.00%'], ['D', '700.00%'], ['Total Result', null]]);
    check(DataPilotFieldReferenceType.RUNNING_TOTAL, [['Name', 'Sum - Value'], ['A', '1'], ['B', '3'], ['C', '7'], ['D', '15'], ['Total Result', null]]);
    check(DataPilotFieldReferenceType.COLUMN_PERCENTAGE, [['Name', 'Sum - Value'], ['A', '6.67%'], ['B', '13.33%'], ['C', '26.67%'], ['D', '53.33%'], ['Total Result', '100.00%']]);
  });

  it('testPivotTableRepeatItemLabels', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW, bRepeatItemLabels: true },
      { aName: 'Country', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Year', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Score', eOrient: DataPilotFieldOrientation.DATA },
    ];
    const aData = [['Andy', 'US', '1999', '30'], ['Andy', 'US', '2002', '20'], ['Andy', 'US', '2010', '45'], ['David', 'GB', '1998', '12'],
      ['Edward', 'NO', '2000', '8'], ['Frank', 'FR', '2009', '15'], ['Frank', 'FR', '2008', '45'], ['Frank', 'FR', '2007', '45']];
    const pDPObj = createDPFromRange(m_pDoc, insertDPSourceData(m_pDoc, aFields, aData), aFields);
    const pDPs = m_pDoc.GetDPCollection();
    pDPs.InsertNewTable(pDPObj);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([
      ['Name', 'Country', 'Year', 'Sum - Score'],
      ['Andy', 'US', '1999', '30'],
      ['Andy', null, '2002', '20'],
      ['Andy', null, '2010', '45'],
      ['David', 'GB', '1998', '12'],
      ['Edward', 'NO', '2000', '8'],
      ['Frank', 'FR', '2007', '45'],
      ['Frank', null, '2008', '45'],
      ['Frank', null, '2009', '15'],
      ['Total Result', null, null, '220'],
    ]);
    expect(pDPs.GetSheetCaches().size()).toBe(1);
    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetSheetCaches().size()).toBe(0);
  });

  it('testPivotTableDPCollection', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Software', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Version', eOrient: DataPilotFieldOrientation.COLUMN },
      { aName: '1.2.3', eOrient: DataPilotFieldOrientation.DATA },
    ];
    const aDataRange = insertDPSourceData(m_pDoc, aFields, [['LibreOffice', '3.3.0', '30'], ['LibreOffice', '3.3.1', '20'], ['LibreOffice', '3.4.0', '45']]);
    const pDPs = m_pDoc.GetDPCollection();
    expect(pDPs.GetCount()).toBe(0);
    expect(pDPs.GetByName('DP1')).toBeNull();
    const pDPObj = createDPFromRange(m_pDoc, aDataRange, aFields);
    pDPs.InsertNewTable(pDPObj);
    pDPObj.SetName('DP1');
    const pDPObj2 = createDPFromRange(m_pDoc, aDataRange, aFields);
    pDPs.InsertNewTable(pDPObj2);
    pDPObj2.SetName('DP2');
    expect(pDPs.GetCount()).toBe(2);
    expect(pDPs.GetByName('DP1')).toBe(pDPObj);
    expect(pDPs.GetByName('DP2')).toBe(pDPObj2);
    expect(pDPs.GetByName('')).toBeNull();
    expect(pDPs.GetByName('Non')).toBeNull();
    pDPs.FreeTable(pDPObj);
    expect(pDPs.GetCount()).toBe(1);
    expect(pDPs.GetByName('DP1')).toBeNull();
    expect(pDPs.GetByName('DP2')).toBe(pDPObj2);
    pDPs.FreeTable(pDPObj2);
    expect(pDPs.GetByName('DP2')).toBeNull();
  });

  it('testPivotTableMedianFunc', () => {
    const m_pDoc = newDoc();
    const aData = [['Condition', 'Day1Hit', 'Day1Miss', 'Day1FalseAlarm'],
      ['False Memory', '7', '3', '0'], ['Control', '10', '0', '1'], ['False Memory', '9', '1', '0'], ['Control', '9', '1', '2'],
      ['False Memory', '7', '3', '3'], ['Control', '10', '0', '0'], ['False Memory', '9', '1', '1'], ['Control', '6', '4', '2'],
      ['False Memory', '8', '2', '1'], ['Control', '7', '3', '3'], ['False Memory', '9', '1', '1'], ['Control', '10', '0', '0'],
      ['False Memory', '10', '0', '0'], ['Control', '10', '0', '0'], ['False Memory', '10', '0', '0'], ['Control', '9', '1', '1'],
      ['False Memory', '10', '0', '0'], ['Control', '10', '0', '0']];
    const aFields: DPFieldDef[] = [
      { aName: 'Condition', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Day1Hit', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.MEDIAN },
      { aName: 'Day1Miss', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.MEDIAN },
      { aName: 'Day1FalseAlarm', eOrient: DataPilotFieldOrientation.DATA, eFunc: ScGeneralFunction.MEDIAN },
    ];
    const pDPObj = createDPFromRange(m_pDoc, insertRangeData(m_pDoc, new ScAddress(1, 1, 0), aData), aFields);
    m_pDoc.GetDPCollection().InsertNewTable(pDPObj);
    expect(output(m_pDoc, refresh(pDPObj))).toEqual([
      ['Condition', 'Data', null],
      ['Control', 'Median - Day1Hit', '10'],
      [null, 'Median - Day1Miss', '0'],
      [null, 'Median - Day1FalseAlarm', '1'],
      ['False Memory', 'Median - Day1Hit', '9'],
      [null, 'Median - Day1Miss', '1'],
      [null, 'Median - Day1FalseAlarm', '0'],
      ['Total Median - Day1Hit', null, '9'],
      ['Total Median - Day1Miss', null, '1'],
      ['Total Median - Day1FalseAlarm', null, '0.5'],
    ]);
  });

  it('applies the pivot table styles, frames and button flags', () => {
    const m_pDoc = newDoc();
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Group', eOrient: DataPilotFieldOrientation.COLUMN },
      { aName: 'Score', eOrient: DataPilotFieldOrientation.DATA },
    ];
    const pDPObj = createDPFromRange(m_pDoc, insertDPSourceData(m_pDoc, aFields, [['Andy', 'A', '30'], ['Bruce', 'B', '20']]), aFields);
    m_pDoc.GetDPCollection().InsertNewTable(pDPObj);
    const r = refresh(pDPObj);
    // Name (row field) and Group (column field) are buttons with popups
    expect(m_pDoc.GetAttr(0, 1, 1, 'ATTR_MERGE_FLAG') & (ScMF.Button | ScMF.ButtonPopup)).toBe(ScMF.Button | ScMF.ButtonPopup);
    expect(m_pDoc.GetAttr(1, 0, 1, 'ATTR_MERGE_FLAG') & (ScMF.Button | ScMF.ButtonPopup)).toBe(ScMF.Button | ScMF.ButtonPopup);
    expect(m_pDoc.GetAttr(r.aEnd.Col(), r.aEnd.Row(), 1, 'ATTR_MERGE_FLAG') & ScMF.DpTable).toBe(ScMF.DpTable);
    expect(m_pDoc.GetStyle(1, 2, 1)?.GetName()).toBe('Pivot Table Value');
    expect(m_pDoc.GetStyle(0, 4, 1)?.GetName()).toBe('Pivot Table Title');
    expect(m_pDoc.GetStyle(1, 4, 1)?.GetName()).toBe('Pivot Table Result');
    expect(m_pDoc.GetDPAtCursor(1, 2, 1)).toBe(pDPObj);
    expect(m_pDoc.GetDPAtCursor(9, 9, 1)).toBeNull();
    // the outer frame
    expect(m_pDoc.GetAttr(0, 0, 1, 'ATTR_BORDER').top?.width).toBe(40);
  });
});

describe('pivot tables: ScDBDocFunc with undo', () => {
  const setup = () => {
    const sh = new ScDocShell(newDoc());
    const pDoc = sh.GetDocument();
    pDoc.EnableUndo(true);
    const aFields: DPFieldDef[] = [
      { aName: 'Name', eOrient: DataPilotFieldOrientation.ROW },
      { aName: 'Group', eOrient: DataPilotFieldOrientation.COLUMN },
      { aName: 'Score', eOrient: DataPilotFieldOrientation.DATA },
    ];
    const aSrcRange = insertDPSourceData(pDoc, aFields, [['Andy', 'A', '30'], ['Bruce', 'A', '20'], ['Charlie', 'B', '45']]);
    const pDPObj = createDPFromRange(pDoc, aSrcRange, aFields);
    pDPObj.SetOutRange(new ScRange(new ScAddress(0, 0, 1)));
    return { sh, pDoc, pDPObj, aFields, aSrcRange };
  };

  it('creates, changes and removes a table; undo and redo restore each step', async () => {
    const { sh, pDoc, pDPObj } = setup();
    const aFunc = new ScDBDocFunc(sh);
    const pDPs = pDoc.GetDPCollection();
    const rUndo = sh.GetUndoManager();

    expect(await aFunc.CreatePivotTable(pDPObj, true, false)).toBe(true);
    expect(pDPs.GetCount()).toBe(1);
    const pTab = pDPs.at(0);
    expect(pTab.GetName()).toBe('DataPilot1');
    const aCreated = output(pDoc, pTab.GetOutRange());
    expect(aCreated[0]).toEqual(['Sum - Score', 'Group', null, null]);
    expect(aCreated.at(-1)).toEqual(['Total Result', '50', '45', '95']);

    // change: the totals off
    const pNew = new ScDPObject(pTab);
    pNew.GetSaveData()!.SetColumnGrand(false);
    pNew.GetSaveData()!.SetRowGrand(false);
    expect(await aFunc.DataPilotUpdate(pTab, pNew, true, false)).toBe(true);
    const aChanged = output(pDoc, pDPs.at(0).GetOutRange());
    expect(aChanged.flat()).not.toContain('Total Result');
    expect(pDoc.GetString(0, 6, 1)).toBe('');

    expect(rUndo.Undo()).toBe(true);
    expect(output(pDoc, pDPs.at(0).GetOutRange())).toEqual(aCreated);
    expect(rUndo.Redo()).toBe(true);
    expect(output(pDoc, pDPs.at(0).GetOutRange())).toEqual(aChanged);

    // remove
    expect(aFunc.RemovePivotTable(pDPs.at(0), true, false)).toBe(true);
    expect(pDPs.GetCount()).toBe(0);
    expect(pDoc.GetString(0, 0, 1)).toBe('');
    expect(rUndo.Undo()).toBe(true);
    expect(pDPs.GetCount()).toBe(1);
    expect(output(pDoc, pDPs.at(0).GetOutRange())).toEqual(aChanged);

    // undo the change and the creation
    expect(rUndo.Undo()).toBe(true);
    expect(rUndo.Undo()).toBe(true);
    expect(pDPs.GetCount()).toBe(0);
    expect(pDoc.GetString(0, 0, 1)).toBe('');
    expect(rUndo.Redo()).toBe(true);
    expect(pDPs.GetCount()).toBe(1);
    expect(output(pDoc, pDPs.at(0).GetOutRange())).toEqual(aCreated);
  });

  it('asks before overwriting cells and refreshes from changed source data', async () => {
    const { sh, pDoc, pDPObj } = setup();
    const aFunc = new ScDBDocFunc(sh);
    pDoc.SetString(2, 2, 1, 'in the way');
    const asked: string[] = [];
    expect(await aFunc.CreatePivotTable(pDPObj, true, false, async (m) => { asked.push(m); return false; })).toBe(false);
    expect(asked).toEqual([STR_PIVOT_NOTEMPTY]);
    expect(pDoc.GetDPCollection().GetCount()).toBe(0);
    expect(pDoc.GetString(2, 2, 1)).toBe('in the way');
    expect(await aFunc.CreatePivotTable(pDPObj, true, false, async () => true)).toBe(true);

    // Refresh: the cache is reloaded from the changed source.
    pDoc.SetValue(2, 1, 0, 100);
    const pTab = pDoc.GetDPCollection().at(0);
    await aFunc.RefreshPivotTables(pTab, false);
    expect(output(pDoc, pTab.GetOutRange()).at(-1)).toEqual(['Total Result', '120', '45', '165']);
  });
});
