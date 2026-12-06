// The AutoFilter in XLSX (autofilterbuffer.cxx, excrecds.cxx): upstream's test documents with the
// assertions of subsequent_filters_test*.cxx and subsequent_export_test*.cxx, and the XML
// LibreOffice writes for them.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ImportXLSX } from '../../src/lo/sc/source/filter/oox/xlsx.ts';
import { ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ExportXLSX } from '../../src/lo/sc/source/filter/excel/xestream.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';
import { ScRange } from '../../src/lo/sc/inc/address.ts';
import { ScQueryOp } from '../../src/lo/sc/inc/global.ts';
import { ScQueryEntry } from '../../src/lo/sc/inc/queryentry.ts';
import type { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';

const DATA = 'upstream/core/sc/qa/unit/data/';
const xlsx = (f: string) => ImportXLSX(new Uint8Array(readFileSync(`${DATA}xlsx/${f}`)));
const exported = async (sh: ScDocShell) => {
  const z = await readZip(await ExportXLSX(sh));
  const dec = (n: string) => new TextDecoder().decode(z.get(n));
  return { workbook: dec('xl/workbook.xml'), sheet: dec('xl/worksheets/sheet1.xml') };
};
const entries = (sh: ScDocShell) => {
  const q = sh.GetDocument().GetAnonymousDBData(0)!.GetQueryParam();
  const out: [number, number, [number, string][]][] = [];
  for (let i = 0; i < q.GetEntryCount() && q.GetEntry(i).bDoQuery; i++) {
    const e = q.GetEntry(i);
    out.push([e.nField, e.eOp, e.GetQueryItems().map((x) => [x.meType, x.maString])]);
  }
  return out;
};
const filtered = (sh: ScDocShell, n: number) => [...Array(n).keys()].filter((r) => sh.GetDocument().RowFiltered(r, 0));

describe('XLSX AutoFilter import', () => {
  it('testAutofilterXLSX: the sheet database range, its filter and filtered rows', async () => {
    const { doc, lost } = await xlsx('autofilter.xlsx');
    expect(lost).toEqual([]);
    const pData = doc.GetDocument().GetDBCollection().GetDBNearCursor(0, 0, 0)!;
    expect(pData.GetArea()).toEqual(new ScRange(0, 0, 0, 2, 4, 0));
    expect(pData.HasAutoFilter()).toBe(true);
    // as LibreOffice's filter descriptor gives it: column C equal to 4
    expect(entries(doc)).toEqual([[2, ScQueryOp.SC_EQUAL, [[ScQueryEntry.ByString, '4']]]]);
    // tdf#99913 rows hidden by filter need extra flag
    expect(filtered(doc, 6)).toEqual([1, 3]);
  });

  it('testAutofilterNamedRangesXLSX: values of a list', async () => {
    const { doc } = await xlsx('autofilternamedrange.xlsx');
    expect(doc.GetDocument().GetDBCollection().GetDBNearCursor(0, 0, 0)!.GetArea()).toEqual(new ScRange(0, 0, 0, 0, 3, 0));
    expect(entries(doc)).toEqual([[0, ScQueryOp.SC_EQUAL, [[ScQueryEntry.ByString, '1'], [ScQueryEntry.ByString, '2']]]]);
  });

  it('dates grouped by year become the dates of the column', async () => {
    const { doc } = await xlsx('dateAutofilter.xlsx');
    expect(entries(doc)).toEqual([[1, ScQueryOp.SC_EQUAL, [[ScQueryEntry.ByDate, '2017-03-02'], [ScQueryEntry.ByDate, '2014-10-01']]]]);
  });

  it('top 10', async () => {
    const { doc } = await xlsx('tdf143068_top10filter.xlsx');
    expect(entries(doc)).toEqual([[0, ScQueryOp.SC_TOPVAL, [[ScQueryEntry.ByValue, '4']]]]);
  });
});

describe('XLSX AutoFilter export (as LibreOffice writes it)', () => {
  it('testAutofilterXLSX', async () => {
    const { workbook, sheet } = await exported((await xlsx('autofilter.xlsx')).doc);
    expect(workbook).toContain('<definedName hidden="true" localSheetId="0" name="_xlnm._FilterDatabase">Sheet1!$A$1:$C$5</definedName>');
    expect(sheet).toContain('<sheetPr filterMode="true">');
    expect(sheet).toContain('<autoFilter ref="A1:C5"><filterColumn colId="2"><filters><filter val="4"/></filters></filterColumn></autoFilter>');
  });

  it('testDateAutofilterXLSX', async () => {
    const { sheet } = await exported((await xlsx('dateAutofilter.xlsx')).doc);
    expect(sheet).toContain('<autoFilter ref="A1:B4"><filterColumn colId="1"><filters><dateGroupItem year="2017" month="03" day="02" dateTimeGrouping="day"/><dateGroupItem year="2014" month="10" day="01" dateTimeGrouping="day"/></filters></filterColumn></autoFilter>');
  });

  it('testAutofilterTop10XLSX', async () => {
    const { sheet } = await exported((await xlsx('tdf143068_top10filter.xlsx')).doc);
    expect(sheet).toContain('<filterColumn colId="0"><top10 top="true" percent="false" val="4"/></filterColumn>');
  });

  it('testAutofilterShowButton: hidden buttons', async () => {
    const { doc } = await xlsx('autofilterShowButton.xlsx');
    const again = await ImportXLSX(await ExportXLSX(doc));
    const { sheet } = await exported(again.doc);
    expect(sheet).toContain('<autoFilter ref="A1:K1"><filterColumn colId="4" hiddenButton="1"></filterColumn><filterColumn colId="9" hiddenButton="1"></filterColumn></autoFilter>');
  });

  it('testAutofilterColButton: an ODS filter for empty cells, no hidden buttons', async () => {
    const { doc } = await ImportODS(new Uint8Array(readFileSync(`${DATA}ods/autofilter-colbutton.ods`)));
    const { sheet } = await exported(doc);
    expect(sheet).toContain('<autoFilter ref="B1:C4"><filterColumn colId="0"><filters blank="1"></filters></filterColumn></autoFilter>');
  });

  it('saved and loaded again: the filter and the filtered rows', async () => {
    const { doc } = await xlsx('autofilter.xlsx');
    const again = await ImportXLSX(await ExportXLSX(doc));
    expect(entries(again.doc)).toEqual(entries(doc));
    expect(filtered(again.doc, 6)).toEqual([1, 3]);
  });
});
