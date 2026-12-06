// Pivot tables in XLSX (pivotcachebuffer.cxx, pivottablebuffer.cxx, xepivotxml.cxx): upstream's
// test documents with the assertions of pivottable_filters_test.cxx, after import and after saving
// and reloading, and on the XML of the export.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ExportXLSX } from '../../src/lo/sc/source/filter/excel/xestream.ts';
import { ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { childElements, parseXml, type XmlElement } from '../../src/lo/xmloff/source/core/xmlparse.ts';
import { ScAddress } from '../../src/lo/sc/inc/address.ts';
import { ScGeneralFunction } from '../../src/lo/sc/inc/generalfunction.ts';
import { DataPilotFieldOrientation } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';
import { ScDPUtil } from '../../src/lo/sc/source/core/data/dputil.ts';
import type { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';

const DATA = 'upstream/core/sc/qa/unit/data/';
const open = async (f: string) => (f.endsWith('.ods') ? ImportODS : ImportXLSX)(new Uint8Array(readFileSync(`${DATA}${f}`)));
let bReload = false;
/** createScDoc, and saveAndReload(XLSX) in the second run of the filter tests. */
const load = async (f: string): Promise<ScDocument> => {
  const { doc } = await open(f);
  return bReload ? (await ImportXLSX(await ExportXLSX(doc))).doc.GetDocument() : doc.GetDocument();
};
/** save(XLSX) and parseExport: the root element of a part. */
const exportPart = async (f: string, rPart: string): Promise<XmlElement> => {
  const z = await readZip(await ExportXLSX((await open(f)).doc));
  const b = z.get(rPart);
  expect(b, rPart).toBeTruthy();
  return childElements(parseXml(new TextDecoder().decode(b)))[0]!;
};
/** The elements at a path like "pivotFields/pivotField[3]/items" below the root. */
const at = (rRoot: XmlElement, rPath: string): XmlElement[] => {
  let a = [rRoot];
  for (const step of rPath.split('/').filter(Boolean)) {
    const m = /^([^[]+)(?:\[(\d+)\])?$/.exec(step)!;
    const k = a.flatMap((e) => childElements(e).filter((c) => c.name.replace(/^.*:/, '') === m[1]));
    a = m[2] ? (k[+m[2] - 1] ? [k[+m[2] - 1]!] : []) : k;
  }
  return a;
};
const attrAt = (rRoot: XmlElement, rPath: string, rAttr: string) => { const e = at(rRoot, rPath); expect(e.length, rPath).toBe(1); return e[0]!.attrs.get(rAttr); };

/** The visibility of a dimension's members, in their order: [name, visible]. */
const members = (pDoc: ScDocument, nDP: number, rDim: string) => {
  const pSaveDim = pDoc.GetDPCollection().at(nDP).GetSaveData()!.GetExistingDimensionByName(rDim)!;
  expect(pSaveDim).toBeTruthy();
  return pSaveDim.GetMembers().map((m) => { expect(m.HasIsVisible()).toBe(true); return [m.GetName(), m.GetIsVisible()]; });
};

for (const bRound of [false, true]) describe(`pivot tables in XLSX (pivottable_filters_test${bRound ? ', saved and reloaded' : ''})`, () => {
  beforeAll(() => { bReload = bRound; });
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

describe('pivot tables in XLSX, the export (pivottable_filters_test)', () => {
  it('testTdf89139PivotTable', async () => {
    const pTable = await exportPart('xlsx/tdf89139_pivot_table.xlsx', 'xl/pivotTables/pivotTable1.xml');
    expect(attrAt(pTable, 'pivotFields/pivotField[3]/items', 'count')).toBe('4');
    expect(at(pTable, 'pivotFields/pivotField[3]/items/item')).toHaveLength(4);
    expect(attrAt(pTable, 'pivotFields/pivotField[3]/items/item[3]', 'h')).toBe('1');
  });

  it('testPivotTableExportXLSXSingleDataField', async () => {
    const pTable = await exportPart('ods/tdf123421_1datafield.ods', 'xl/pivotTables/pivotTable1.xml');
    expect(attrAt(pTable, 'location', 'ref')).toBe('A3:B6');
    expect(attrAt(pTable, 'location', 'firstHeaderRow')).toBe('1');
    expect(attrAt(pTable, 'location', 'firstDataRow')).toBe('1');
    expect(attrAt(pTable, 'location', 'firstDataCol')).toBe('1');
    expect(attrAt(pTable, 'dataFields', 'count')).toBe('1');
    // There should not be any colFields tag, before the fix there used to be a singleton with
    // <field x="-2"/> as child node.
    expect(at(pTable, 'colFields')).toHaveLength(0);
  });

  it('testPivotTableExportXLSXMultipleDataFields', async () => {
    const pTable = await exportPart('ods/tdf123421_2datafields.ods', 'xl/pivotTables/pivotTable1.xml');
    expect(attrAt(pTable, 'location', 'ref')).toBe('A1:C6');
    expect(attrAt(pTable, 'location', 'firstHeaderRow')).toBe('1');
    expect(attrAt(pTable, 'location', 'firstDataRow')).toBe('2');
    expect(attrAt(pTable, 'location', 'firstDataCol')).toBe('1');
    expect(attrAt(pTable, 'dataFields', 'count')).toBe('2');
    // There should be a single colFields tag with sole child node <field x="-2"/>.
    expect(attrAt(pTable, 'colFields', 'count')).toBe('1');
    expect(attrAt(pTable, 'colFields/field', 'x')).toBe('-2');
  });

  it('testPivotCacheExportXLSX', async () => {
    const pCacheDef = await exportPart('xlsx/pivot-table/with-strings-integers-and-dates.xlsx', 'xl/pivotCache/pivotCacheDefinition1.xml');
    expect(at(pCacheDef, 'cacheFields/cacheField')).toHaveLength(6);
    const items = (n: number) => at(pCacheDef, `cacheFields/cacheField[${n}]/sharedItems`)[0]!.attrs;
    const check = (n: number, rName: string, aExpected: Record<string, string | undefined>) => {
      expect(attrAt(pCacheDef, `cacheFields/cacheField[${n}]`, 'name')).toBe(rName);
      const a = items(n);
      for (const k of ['containsBlank', 'containsMixedTypes', 'containsSemiMixedTypes', 'containsNonDate', 'containsDate', 'containsString', 'minDate', 'maxDate', 'containsNumber', 'containsInteger', 'minValue', 'maxValue', 'count'])
        expect(a.get(k), `${rName} ${k}`).toBe(aExpected[k]);
    };
    // Four strings and one empty field
    check(1, 'mixed strings and empty', { containsBlank: '1', count: '5' });
    // Two integers and one empty field
    check(2, 'mixed empty fields and integers', { containsBlank: '1', containsString: '0', containsNumber: '1', containsInteger: '1', minValue: '111', maxValue: '222', count: '3' });
    // Five integers
    check(3, 'all fields are integers', { containsSemiMixedTypes: '0', containsString: '0', containsNumber: '1', containsInteger: '1', minValue: '1111', maxValue: '5555', count: '5' });
  });

  it('testPivotTableFirstHeaderRowXLSX', async () => {
    for (const n of [1, 2, 3]) {
      const pTable = await exportPart('xlsx/pivot_table_first_header_row.xlsx', `xl/pivotTables/pivotTable${n}.xml`);
      expect(attrAt(pTable, 'location', 'firstHeaderRow')).toBe('1');
    }
  });

  it('testPivotTableOutlineModeXLSX and testPivotTableTabularModeXLSX', async () => {
    let pTable = await exportPart('xlsx/pivottable_outline_mode.xlsx', 'xl/pivotTables/pivotTable1.xml');
    // Next to the outline flags, compact flags also should be set (true is the default)
    expect(['outline', 'outlineData', 'compact', 'compactData'].map((k) => pTable.attrs.get(k))).toEqual(['1', '1', '0', '0']);
    expect(attrAt(pTable, 'pivotFields/pivotField[1]', 'compact')).toBe('0');

    pTable = await exportPart('xlsx/pivottable_tabular_mode.xlsx', 'xl/pivotTables/pivotTable1.xml');
    // In tabular mode both outline and compact flag should be false
    expect(['outline', 'outlineData', 'compact', 'compactData'].map((k) => pTable.attrs.get(k))).toEqual(['0', '0', '0', '0']);
    expect(attrAt(pTable, 'pivotFields/pivotField[1]', 'compact')).toBe('0');
    expect(attrAt(pTable, 'pivotFields/pivotField[1]', 'outline')).toBe('0');
  });

  it('testPivotTableDuplicatedMemberFilterXLSX', async () => {
    const pTable = await exportPart('xlsx/pivottable_duplicated_member_filter.xlsx', 'xl/pivotTables/pivotTable1.xml');
    // Check whether page field has the right number of items
    expect(attrAt(pTable, 'pivotFields/pivotField[5]', 'axis')).toBe('axisPage');
    expect(attrAt(pTable, 'pivotFields/pivotField[5]/items', 'count')).toBe('21');
  });

  it('Pivot_Table_with_No_Source_Data: round-trips', async () => {
    const pDoc = await load('xlsx/pivot-table/PivotTableWithNoSourceData.xlsx');
    const re = (await ImportXLSX(await ExportXLSX((await open('xlsx/pivot-table/PivotTableWithNoSourceData.xlsx')).doc))).doc.GetDocument();
    expect(re.GetDPCollection().GetCount()).toBe(pDoc.GetDPCollection().GetCount());
  });
});
