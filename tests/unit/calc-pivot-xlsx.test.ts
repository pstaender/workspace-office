// Pivot tables in XLSX (pivotcachebuffer.cxx, pivottablebuffer.cxx): upstream's test documents with
// the assertions of pivottable_filters_test.cxx.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ScAddress } from '../../src/lo/sc/inc/address.ts';
import { ScGeneralFunction } from '../../src/lo/sc/inc/generalfunction.ts';
import { DataPilotFieldOrientation } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';
import { ScDPUtil } from '../../src/lo/sc/source/core/data/dputil.ts';
import type { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';

const DATA = 'upstream/core/sc/qa/unit/data/';
const load = async (f: string): Promise<ScDocument> => (await ImportXLSX(new Uint8Array(readFileSync(`${DATA}${f}`)))).doc.GetDocument();

/** The visibility of a dimension's members, in their order: [name, visible]. */
const members = (pDoc: ScDocument, nDP: number, rDim: string) => {
  const pSaveDim = pDoc.GetDPCollection().at(nDP).GetSaveData()!.GetExistingDimensionByName(rDim)!;
  expect(pSaveDim).toBeTruthy();
  return pSaveDim.GetMembers().map((m) => { expect(m.HasIsVisible()).toBe(true); return [m.GetName(), m.GetIsVisible()]; });
};

describe('pivot tables in XLSX (pivottable_filters_test)', () => {
  it('testPivotTableDoubleFieldFilterXLSX', async () => {
    const pDoc = await load('xlsx/pivottable_double_field_filter.xlsx');
    expect(pDoc.GetDPCollection().GetCount()).toBe(3);
    // Field with general formatting
    expect(members(pDoc, 0, 'Double field1').map((m) => m[1])).toEqual([false, true, true]);
    // Number formatting
    expect(members(pDoc, 1, 'Double field2').map((m) => m[1])).toEqual([true, false, false]);
    // With thousand separator
    expect(members(pDoc, 2, 'Double field3').map((m) => m[1])).toEqual([true, false, true]);
  });

  it('testPivotTableStringFieldFilterXLSX', async () => {
    const pDoc = await load('xlsx/pivottable_string_field_filter.xlsx');
    expect(pDoc.GetDPCollection().GetCount()).toBe(1);
    expect(new Map(members(pDoc, 0, 'Country') as [string, boolean][])).toEqual(new Map([['United Kingdom', false], ['United States', true]]));
  });

  it('testPivotTableDateFieldFilterXLSX', async () => {
    const pDoc = await load('xlsx/pivottable_date_field_filter.xlsx');
    // (upstream checks these after saving and reloading; these are the items of the file)
    expect(members(pDoc, 0, 'Date').map((m) => m[1])).toEqual([true, true, false]);
    expect(members(pDoc, 0, 'Date2').map((m) => m[1])).toEqual([true, true, false]);
    expect(members(pDoc, 0, 'Date3').map((m) => m[1])).toEqual([true, false, true]);
  });

  it('testPivotTableBoolFieldFilterXLSX', async () => {
    const pDoc = await load('xlsx/pivottable_bool_field_filter.xlsx');
    expect(pDoc.GetDPCollection().GetCount()).toBe(1);
    expect(pDoc.GetString(new ScAddress(0, 1, 0))).toBe('TRUE'); // A2
    expect(new Map(members(pDoc, 0, 'Bool field') as [string, boolean][])).toEqual(new Map([['FALSE', false], ['TRUE', true]]));
  });

  it('testPivotTableRowColPageFieldFilterXLSX', async () => {
    const pDoc = await load('xlsx/pivottable_rowcolpage_field_filter.xlsx');
    const pSaveData = pDoc.GetDPCollection().at(0).GetSaveData()!;
    const check = (rDim: string, eOrient: number, aExpected: [string, boolean][]) => {
      const pSaveDim = pSaveData.GetExistingDimensionByName(rDim)!;
      expect(pSaveDim.GetOrientation()).toBe(eOrient);
      expect(pSaveDim.GetMembers()).toHaveLength(3);
      for (const [n, b] of aExpected) expect(pSaveDim.GetExistingMemberByName(n)?.GetIsVisible(), `${rDim} ${n}`).toBe(b);
    };
    check('Order ID', DataPilotFieldOrientation.ROW, [['1', true], ['2', true], ['3', false]]);
    check('Double2 field', DataPilotFieldOrientation.COLUMN, [['2', true], ['3', true], ['4', false]]);
    check('Double3 field', DataPilotFieldOrientation.PAGE, [['5', true], ['6', false], ['7', true]]);
  });

  it('testPivotTableErrorItemFilterXLSX and testPivotTableErrorItem2FilterXLSX', async () => {
    let pDoc = await load('xlsx/pivottable_error_item_filter.xlsx');
    const pSaveDim = pDoc.GetDPCollection().at(0).GetSaveData()!.GetExistingDimensionByName('b')!;
    expect(pSaveDim.GetMembers()).toHaveLength(4);
    expect(pSaveDim.GetExistingMemberByName('#DIV/0!')!.GetIsVisible()).toBe(false);

    pDoc = await load('xlsx/tdf122471.xlsx');
    expect(pDoc.GetDPCollection().at(0).GetSaveData()!.GetExistingDimensionByName('PPP')!.GetMembers()).toHaveLength(21);
  });

  it('testPivotTableTwoDataFieldsXLSX', async () => {
    const pDoc = await load('xlsx/pivot-table/two-data-fields.xlsx');
    const pDPs = pDoc.GetDPCollection();
    expect(pDPs.GetCount()).toBe(1);
    const pSaveData = pDPs.at(0).GetSaveData()!;
    const aRow = pSaveData.GetAllDimensionsByOrientation(DataPilotFieldOrientation.ROW);
    expect(aRow.map((d) => d.GetName())).toEqual(['Name']);
    const aData = pSaveData.GetAllDimensionsByOrientation(DataPilotFieldOrientation.DATA);
    expect(aData.map((d) => ScDPUtil.getSourceDimensionName(d.GetName()))).toEqual(['Value', 'Value']);
    expect(aData.map((d) => d.GetFunction())).toEqual([ScGeneralFunction.SUM, ScGeneralFunction.COUNT]);
    const aCol = pSaveData.GetAllDimensionsByOrientation(DataPilotFieldOrientation.COLUMN);
    expect(aCol.length === 1 && aCol[0]!.IsDataLayout()).toBe(true);
  });
});
