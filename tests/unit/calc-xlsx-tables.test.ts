// XLSX tables (tablebuffer.cxx, xedbdata.cxx) and structured references to them in formulas
// (ScCompiler::HandleTableRef): upstream's test documents with the assertions of
// subsequent_filters_test*.cxx and subsequent_export_test*.cxx, and the XML LibreOffice writes.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ExportXLSX } from '../../src/lo/sc/source/filter/excel/xestream.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { ScAddress, ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { ScDBData } from '../../src/lo/sc/source/core/tool/dbdata.ts';
import type { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';

const DATA = 'upstream/core/sc/qa/unit/data/xlsx/';
const xlsx = (f: string) => ImportXLSX(new Uint8Array(readFileSync(DATA + f)));
const table1 = async (sh: ScDocShell) => {
  const z = await readZip(await ExportXLSX(sh));
  return new TextDecoder().decode(z.get('xl/tables/table1.xml'));
};

describe('XLSX table import', () => {
  it('a table becomes a named database range with its columns, header and totals', async () => {
    const { doc, lost } = await xlsx('totalsRowFunction.xlsx');
    expect(lost).not.toContain('Tables (database ranges)');
    const p = doc.GetDocument().GetDBCollection().getNamedDBs().findByUpperName('PRESENTPLANNER')!;
    expect(p.GetArea()).toEqual(new ScRange(1, 1, 0, 6, 6, 0));
    expect([p.HasHeader(), p.HasTotals(), p.HasAutoFilter()]).toEqual([true, true, true]);
    expect(p.GetTableColumnNames()).toEqual(['WHEN', 'WHO', 'WHAT', 'WHERE', 'HOW MUCH', 'NOTES']);
    expect(p.GetTableColumnAttributes()[4]?.maTotalsFunction).toBe('sum');
  });

  it('testTableRefsNamedXLSX: a defined name refers to a table column', async () => {
    const { doc } = await xlsx('tablerefsnamed.xlsx');
    const rDoc = doc.GetDocument();
    for (let nRow = 1; nRow < 7; ++nRow) {
      // Without the fix there will be #REF in F2:F7.
      expect(rDoc.GetString(5, nRow, 0)).toBe(rDoc.GetString(0, nRow, 0));
      // Without the fix value will be 0 (FALSE).
      expect(rDoc.GetValue(6, nRow, 0)).toBe(1);
    }
  });

  it('structured references calculate and keep their case (testTdf105272)', async () => {
    const { doc } = await xlsx('tdf105272.xlsx');
    const rDoc = doc.GetDocument();
    rDoc.CalcAll();
    expect(rDoc.GetFormula(7, 3, 0)).toBe("=Table1[[#This Row],[Total]]/Table1[[#This Row],['# Athletes]]");
    expect(rDoc.GetValue(7, 3, 0)).toBeCloseTo(33 / 232, 10);
  });
});

describe('structured references', () => {
  const doc = () => {
    const rDoc = new ScDocument();
    rDoc.MakeTable(0);
    rDoc.SetAutoCalc(true);
    ['Name', 'Score', 'Bonus'].forEach((s, c) => rDoc.SetString(c, 0, 0, s));
    [['a', 1, 10], ['b', 2, 20], ['c', 3, 30]].forEach((r, i) => { rDoc.SetString(0, i + 1, 0, r[0] as string); rDoc.SetValue(1, i + 1, 0, r[1] as number); rDoc.SetValue(2, i + 1, 0, r[2] as number); });
    rDoc.SetString(0, 4, 0, 'Total');
    rDoc.SetValue(1, 4, 0, 6);
    const p = new ScDBData('Scores', 0, 0, 0, 2, 4, true, true, true);
    rDoc.GetDBCollection().getNamedDBs().insert(p);
    p.RefreshTableColumnNames(rDoc);
    return rDoc;
  };
  const calc = (rDoc: ScDocument, f: string, aPos = new ScAddress(5, 2, 0)) => {
    rDoc.SetString(aPos.Col(), aPos.Row(), 0, f);
    return { value: rDoc.GetString(aPos.Col(), aPos.Row(), 0), formula: rDoc.GetFormula(aPos.Col(), aPos.Row(), 0) };
  };

  it('resolves items and columns as HandleTableRef does', () => {
    const rDoc = doc();
    // the table name alone: the data rows, without header and totals
    expect(calc(rDoc, '=ROWS(Scores[])').value).toBe('3');
    expect(calc(rDoc, '=SUM(Scores[Score])').value).toBe('6');
    expect(calc(rDoc, '=SUM(Scores[[#All],[Score]])').value).toBe('12');
    expect(calc(rDoc, '=Scores[[#Totals],[Score]]').value).toBe('6');
    expect(calc(rDoc, '=Scores[[#Headers],[Bonus]]').value).toBe('Bonus');
    expect(calc(rDoc, '=SUM(Scores[[#Data],[Score]:[Bonus]])').value).toBe('66');
    // this row: F3 is on the table's second data row
    expect(calc(rDoc, '=Scores[[#This Row],[Bonus]]').value).toBe('20');
    // a column that does not exist
    expect(calc(rDoc, '=SUM(Scores[Nothing])').value).toBe('#NAME?');
  });

  it('writes the structured reference back, case-preserving and escaped', () => {
    const rDoc = doc();
    expect(calc(rDoc, '=SUM(scores[[#data],[score]])').formula).toBe('=SUM(Scores[[#Data],[Score]])');
    rDoc.SetString(1, 0, 0, '#Score');
    rDoc.GetDBCollection().getNamedDBs().findByUpperName('SCORES')!.RefreshTableColumnNames(rDoc);
    expect(calc(rDoc, "=SUM(Scores['#Score])")).toEqual({ value: '6', formula: "=SUM(Scores['#Score])" });
  });

  it('follows inserted columns', () => {
    const rDoc = doc();
    calc(rDoc, '=SUM(Scores[Bonus])');
    rDoc.InsertCol(0, 0, rDoc.MaxRow(), 0, 1, 1);
    expect(rDoc.GetString(6, 2, 0)).toBe('60');
  });
});

describe('XLSX table export (as LibreOffice writes it)', () => {
  it('testTotalsRowFunction', async () => {
    const { doc } = await xlsx('totalsRowFunction.xlsx');
    const again = await ImportXLSX(await ExportXLSX(doc));
    let xml = await table1(again.doc);
    expect(xml).toContain('<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="PresentPlanner" displayName="PresentPlanner" ref="B2:G7" headerRowCount="1" totalsRowCount="1" totalsRowShown="1"><autoFilter ref="B2:G7"></autoFilter><tableColumns count="6">');
    expect(xml).toContain('<tableColumn id="5" name="HOW MUCH" totalsRowFunction="sum"></tableColumn>');
    const rDoc = again.doc.GetDocument();
    rDoc.InsertCol(0, 0, rDoc.MaxRow(), 0, 3, 1); // Insert col 4
    xml = await table1((await ImportXLSX(await ExportXLSX(again.doc))).doc);
    // the new column D is the table's third: an empty header gets a generated name
    expect(xml).toContain('<tableColumn id="3" name="Column3"></tableColumn><tableColumn id="4" name="WHAT"></tableColumn><tableColumn id="5" name="WHERE"></tableColumn><tableColumn id="6" name="HOW MUCH" totalsRowFunction="sum"></tableColumn>');
  });

  it('testTdf167689_xmlMaps_and_xmlColumnPr: tableType, uniqueName and xmlColumnPr', async () => {
    const xml = await table1((await xlsx('tdf167689_xmlMaps_and_xmlColumnPr.xlsx')).doc);
    expect(xml).toContain('tableType="xml"');
    expect(xml).toContain('<tableColumn id="1" uniqueName="Code" name="Code"><xmlColumnPr mapId="1" xpath="/DataList/TransactionTypeList/TransactionType/Code" xmlDataType="string" denormalized="0"/></tableColumn>');
    expect(xml).toContain('<tableColumn id="2" uniqueName="Description" name="Description">');
  });

  it('testTdf167689_tableType: no tableType, no uniqueName', async () => {
    const xml = await table1((await xlsx('tdf167689_tableType.xlsx')).doc);
    expect(xml).not.toContain('tableType');
    expect(xml).not.toContain('uniqueName');
  });

  it('testAutofilterHiddenButton', async () => {
    const { doc } = await xlsx('hiddenButton.xlsx');
    const xml = await table1((await ImportXLSX(await ExportXLSX(doc))).doc);
    for (let i = 0; i < 5; i++) expect(xml).toContain(`<filterColumn colId="${i}" hiddenButton="1"></filterColumn>`);
  });

  it('a table part per named database range, related to its sheet', async () => {
    const { doc } = await xlsx('tdf105272.xlsx');
    const z = await readZip(await ExportXLSX(doc));
    const dec = (n: string) => new TextDecoder().decode(z.get(n));
    expect(dec('xl/worksheets/sheet1.xml')).toMatch(/<tableParts><tablePart r:id="rIdTable1"\/><\/tableParts>(<extLst>.*<\/extLst>)?<\/worksheet>/);
    expect(dec('xl/worksheets/_rels/sheet1.xml.rels')).toContain('Target="../tables/table1.xml"');
    expect(dec('[Content_Types].xml')).toContain('<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>');
    expect(dec('xl/worksheets/sheet1.xml')).toContain("<f aca=\"false\">Table1[[#This Row],[Total]]/Table1[[#This Row],['# Athletes]]</f>");
  });

  it('ODS gets the resolved references (as LibreOffice writes them)', async () => {
    const { doc } = await xlsx('tdf105272.xlsx');
    const ods = await ExportODS(doc);
    const z = await readZip(ods);
    expect(new TextDecoder().decode(z.get('content.xml'))).toContain(`table:formula="of:=[$'1'.$E4]/[$'1'.$G4]"`);
    const { doc: again } = await ImportODS(ods);
    again.GetDocument().CalcAll();
    expect(again.GetDocument().GetValue(7, 3, 0)).toBeCloseTo(33 / 232, 10);
  });
});
