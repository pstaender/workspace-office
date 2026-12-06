// Pivot tables in ODS: upstream's test documents (sc/qa/unit/data/ods) with the assertions of
// pivottable_filters_test.cxx, and round trips through ExportODS.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScAddress } from '../../src/lo/sc/inc/address.ts';
import { ScGeneralFunction } from '../../src/lo/sc/inc/generalfunction.ts';
import { ScMF } from '../../src/lo/sc/inc/scitems.ts';
import { DataPilotFieldOrientation } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';
import { ExportODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ExportDataPilotTables } from '../../src/lo/sc/source/filter/xml/XMLExportDataPilot.ts';
import type { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import type { ScDPSaveData } from '../../src/lo/sc/source/core/data/dpsave.ts';
import { ScSheetSourceDesc } from '../../src/lo/sc/source/core/data/dpshttab.ts';
import { InsertDeleteFlags, ScQueryConnect, ScQueryOp } from '../../src/lo/sc/inc/global.ts';
import { QueryType } from '../../src/lo/sc/inc/queryentry.ts';
import { ScQueryParam } from '../../src/lo/sc/inc/queryparam.ts';
import { DataPilotFieldLayoutMode, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType, DataPilotFieldSortMode } from '../../src/lo/offapi/com/sun/star/sheet/datapilot.ts';

const DATA = new URL('../../upstream/core/sc/qa/unit/data/ods/', import.meta.url);
const load = (name: string) => ImportODS(new Uint8Array(readFileSync(new URL(name, DATA))));
const PIVOT_DOCS = readdirSync(DATA).filter((n) => /pivot/i.test(n));
const hasDimension = (aDims: { GetName(): string }[], aName: string) => aDims.some((d) => d.GetName() === aName);

describe('pivot tables in ODS (pivottable_filters_test)', () => {
  it('testPivotTableBasicODS', async () => {
    const { doc } = await load('pivot-table-basic.ods');
    const pDoc = doc.GetDocument();
    expect(pDoc.GetTableCount()).toBe(2);
    const pDPs = pDoc.GetDPCollection();
    expect(pDPs.GetCount()).toBe(1);
    const pSaveData = pDPs.at(0).GetSaveData()!;

    // Row fields: 2 normal dimensions and 1 layout dimension
    let aDims = pSaveData.GetAllDimensionsByOrientation(DataPilotFieldOrientation.ROW);
    expect(aDims.length).toBe(3);
    expect(hasDimension(aDims, 'Row1') && hasDimension(aDims, 'Row2')).toBe(true);
    expect(pSaveData.GetExistingDataLayoutDimension()?.GetOrientation()).toBe(DataPilotFieldOrientation.ROW);

    aDims = pSaveData.GetAllDimensionsByOrientation(DataPilotFieldOrientation.COLUMN);
    expect(aDims.length).toBe(2);
    expect(hasDimension(aDims, 'Col1') && hasDimension(aDims, 'Col2')).toBe(true);

    aDims = pSaveData.GetAllDimensionsByOrientation(DataPilotFieldOrientation.PAGE);
    expect(aDims.length).toBe(2);
    expect(hasDimension(aDims, 'Page1') && hasDimension(aDims, 'Page2')).toBe(true);

    aDims = pSaveData.GetAllDimensionsByOrientation(DataPilotFieldOrientation.DATA);
    expect(aDims.length).toBe(1);
    expect(aDims[0]!.GetFunction()).toBe(ScGeneralFunction.COUNT);
  });

  it('testPivotTableNamedRangeSourceODS', async () => {
    const { doc } = await load('pivot-table-named-range-source.ods');
    const pDPs = doc.GetDocument().GetDPCollection();
    expect(pDPs.GetCount()).toBe(1);
    const pDP = pDPs.at(0);
    // Make sure this pivot table is based on a named range source.
    expect(pDP.GetSheetDesc()?.GetRangeName()).toBe('MyRange');
    const { nDim, rOrient } = pDP.GetHeaderDim(new ScAddress(0, 1, 1));
    expect(nDim).toBe(0);
    expect(rOrient).toBe(DataPilotFieldOrientation.PAGE);
  });

  it('testPivotTableSharedCacheGroupODS: page field member visibility', async () => {
    const { doc, lost } = await load('pivot-table-shared-cache-with-group.ods');
    expect(lost).toContain('Pivot table field groups');
    const pDoc = doc.GetDocument();
    const pDPObj = pDoc.GetDPAtCursor(0, 0, 1)!; // A1 on 2nd sheet
    const pDim = pDPObj.GetSaveData()!.GetExistingDimensionByName('Project Name')!;
    const pMembers = pDim.GetMembers();
    expect(pMembers.length).toBe(14);
    // checkVisiblePageFieldMember
    expect(pMembers.filter((m) => m.GetIsVisible()).map((m) => m.GetName())).toEqual(['APL-01-1']);
    const pDPObj2 = pDoc.GetDPAtCursor(0, 1, 2)!; // A2 on 3rd sheet
    const pMembers2 = pDPObj2.GetSaveData()!.GetExistingDimensionByName('Project Name')!.GetMembers();
    expect(pMembers2.length).toBe(14);
    expect(pMembers2.filter((m) => m.GetIsVisible()).map((m) => m.GetName())).toEqual(['VEN-01-1']);

    // These two pivot tables share the same data range. We should only have one pivot cache.
    const rSheetCaches = pDoc.GetDPCollection().GetSheetCaches();
    expect(rSheetCaches.size()).toBe(1);
    const pCache = rSheetCaches.getExistingCache(pDPObj2.GetSheetDesc()!.GetSourceRange());
    // The group fields (StartDate grouped by days, 2 group fields) are not ported.
    expect(pCache?.GetFieldCount()).toBe(9);
  });

  it('testPivotTableNoColumnsLayout (tdf#113268): popup buttons', async () => {
    const { doc } = await load('pivottable_no_columns_layout.ods');
    const pDoc = doc.GetDocument();
    expect(pDoc.GetDPCollection().GetCount()).toBe(2);
    expect(pDoc.GetAttr(0, 1, 1, 'ATTR_MERGE_FLAG') & ScMF.ButtonPopup).toBeTruthy();
    expect(pDoc.GetAttr(3, 0, 1, 'ATTR_MERGE_FLAG') & ScMF.ButtonPopup).toBeTruthy();
  });

  it('testPivotTableMedianODS: after a round trip', async () => {
    const { doc } = await load('pivot-table-median.ods');
    const { doc: again } = await ImportODS(await ExportODS(doc));
    const pDoc = again.GetDocument();
    expect(pDoc.GetTableCount()).toBe(1);
    const pDPs = pDoc.GetDPCollection();
    expect(pDPs.GetCount()).toBe(1);
    const aDims = pDPs.at(0).GetSaveData()!.GetAllDimensionsByOrientation(DataPilotFieldOrientation.DATA);
    expect(aDims.length).toBe(1);
    expect(aDims[0]!.GetFunction()).toBe(ScGeneralFunction.MEDIAN);
  });

  it('testTdf73845: the query filter of the source is restored', async () => {
    const check = (pDoc: ScDocument) => {
      const pDPs = pDoc.GetDPCollection();
      expect(pDPs.GetCount()).toBe(3);
      const nConfirmedDateCol = 2;
      let n = 0;
      for (let i = 0; i < pDPs.GetCount(); i++) {
        const aQueryParam = pDPs.at(i).GetSheetDesc()!.GetQueryParam();
        for (let j = 0; j < aQueryParam.GetEntryCount(); j++) {
          const rEntry = aQueryParam.GetEntry(j);
          if (rEntry.IsQueryByEmpty() || rEntry.IsQueryByNonEmpty()) {
            expect(rEntry.nField, `entry ${j} of table ${i}`).toBe(nConfirmedDateCol);
            n++;
          }
        }
      }
      expect(n).toBe(3);
    };
    const { doc } = await load('pivottable_restore_query_filter.ods');
    check(doc.GetDocument());
    check((await ImportODS(await ExportODS(doc))).doc.GetDocument());
  });
});

/** What a pivot table's description holds, for comparing two documents. */
function describeSaveData(p: ScDPSaveData): unknown {
  return {
    rowGrand: p.GetRowGrand(), colGrand: p.GetColumnGrand(), ignoreEmpty: p.GetIgnoreEmptyRows(), repeat: p.GetRepeatIfEmpty(),
    filterButton: p.GetFilterButton(), drillDown: p.GetDrillDown(), expandCollapse: p.GetExpandCollapse(), grandTotalName: p.GetGrandTotalName(),
    dims: p.GetDimensions().map((d) => ({
      name: d.GetName(), dataLayout: d.IsDataLayout(), orient: d.GetOrientation(), func: d.GetFunction(), layoutName: d.GetLayoutName(),
      subtotals: Array.from({ length: d.GetSubTotalsCount() }, (_, i) => d.GetSubTotalFunc(i)), subtotalName: d.GetSubtotalName(),
      showEmpty: d.HasShowEmpty() ? d.GetShowEmpty() : null, repeatItemLabels: d.GetRepeatItemLabels(),
      members: d.GetMembers().map((m) => [m.GetName(), m.GetIsVisible(), m.GetShowDetails(), m.GetLayoutName()]),
      sort: d.GetSortInfo(), autoShow: d.GetAutoShowInfo(), layout: d.GetLayoutInfo(), ref: d.GetReferenceValue(),
    })),
  };
}

/** The cells (with their button flags) and the description of every pivot table. HiddenMember is left
    out: a page field read with table:selected-page hides its other members only after the buttons
    are set (sc::PivotTableSources::process), while the export writes them hidden, as upstream. */
function describeDoc(pDoc: ScDocument): unknown {
  const pDPs = pDoc.GetDPCollection();
  return Array.from({ length: pDPs.GetCount() }, (_, i) => {
    const o = pDPs.at(i);
    const r = o.GetOutRange();
    const cells: string[] = [];
    for (let row = r.aStart.Row(); row <= r.aEnd.Row(); row++) for (let col = r.aStart.Col(); col <= r.aEnd.Col(); col++) cells.push(`${pDoc.GetString(col, row, r.aStart.Tab())}|${pDoc.GetAttr(col, row, r.aStart.Tab(), 'ATTR_MERGE_FLAG') & ~ScMF.HiddenMember}`);
    const desc = o.GetSheetDesc();
    return {
      name: o.GetName(), tag: o.GetTag(), out: [r.aStart.Col(), r.aStart.Row(), r.aStart.Tab(), r.aEnd.Col(), r.aEnd.Row()], headerLayout: o.GetHeaderLayout(),
      source: desc ? [desc.GetRangeName(), desc.GetSourceRange().aStart.Col(), desc.GetSourceRange().aEnd.Row(), desc.GetQueryParam().GetEntryCount()] : null,
      save: describeSaveData(o.GetSaveData()!), cells,
    };
  });
}

describe('pivot tables in ODS: round trips', () => {
  for (const f of PIVOT_DOCS) {
    it(`keeps the pivot tables of ${f}`, async () => {
      const { doc } = await load(f);
      const bytes = await ExportODS(doc);
      const { doc: again, lost } = await ImportODS(bytes);
      expect(lost.filter((l) => /Pivot/.test(l) && l !== 'Pivot table field groups')).toEqual([]);
      expect(describeDoc(again.GetDocument())).toEqual(describeDoc(doc.GetDocument()));
      // The export of the reloaded document is the same.
      expect(ExportDataPilotTables(again.GetDocument())).toBe(ExportDataPilotTables(doc.GetDocument()));
    });
  }

  it('refreshes a reloaded pivot table to the same output', async () => {
    const { doc } = await load('tdf124651_simplePivotTable.ods');
    const pDoc = doc.GetDocument();
    const pDP = pDoc.GetDPCollection().at(0);
    const before = describeDoc(pDoc);
    pDP.InvalidateData();
    const { range } = pDP.GetNewOutputRange();
    pDP.Output(range.aStart);
    expect(describeDoc(pDoc)).toEqual(before);
  });

  it('keeps options, names, references, compact layout and a mixed filter', async () => {
    const { doc } = await load('tdf124651_simplePivotTable.ods');
    const pDoc = doc.GetDocument();
    const pDP = pDoc.GetDPCollection().at(0);
    const pSave = pDP.GetSaveData()!;
    pSave.SetGrandTotalName('Everything');
    pSave.SetRowGrand(false);
    pSave.SetIgnoreEmptyRows(true);
    pSave.SetRepeatIfEmpty(true);
    pSave.SetExpandCollapse(true);
    const pWho = pSave.GetExistingDimensionByName('who')!;
    pWho.SetLayoutName('Person');
    pWho.SetSubTotals([ScGeneralFunction.AUTO, ScGeneralFunction.MAX]);
    pWho.SetSubtotalName('Subtotal of people');
    pWho.SetRepeatItemLabels(true);
    pWho.SetLayoutInfo({ LayoutMode: DataPilotFieldLayoutMode.COMPACT_LAYOUT, AddEmptyLines: true });
    pWho.SetSortInfo({ Field: 'num', IsAscending: false, Mode: DataPilotFieldSortMode.DATA });
    pWho.GetMembers()[1]!.SetLayoutName('Bee');
    pWho.GetMembers()[1]!.SetShowDetails(false);
    const pNum = pSave.GetExistingDimensionByName('num')!;
    pNum.SetReferenceValue({ ReferenceType: DataPilotFieldReferenceType.ITEM_PERCENTAGE, ReferenceField: 'who', ReferenceItemType: DataPilotFieldReferenceItemType.NAMED, ReferenceItemName: 'a' });
    pDP.SetHeaderLayout(true);
    // who = "a" OR (num > 1 AND num <= 10)
    const aParam = new ScQueryParam();
    const entry = (j: number, nField: number, eOp: number, eConnect: number, v: string, bNum: boolean) => {
      const e = aParam.GetEntry(j);
      e.bDoQuery = true; e.nField = nField; e.eOp = eOp as typeof e.eOp; e.eConnect = eConnect as typeof e.eConnect;
      const it = e.GetQueryItems()[0]!;
      it.meType = bNum ? QueryType.ByValue : QueryType.ByString; it.maString = v; it.mfVal = bNum ? Number(v) : 0;
    };
    entry(0, 1, ScQueryOp.SC_EQUAL, ScQueryConnect.SC_AND, 'a', false);
    entry(1, 2, ScQueryOp.SC_GREATER, ScQueryConnect.SC_OR, '1', true);
    entry(2, 2, ScQueryOp.SC_LESS_EQUAL, ScQueryConnect.SC_AND, '10', true);
    aParam.bDuplicate = false;
    const aDesc = new ScSheetSourceDesc(pDoc);
    aDesc.SetSourceRange(pDP.GetSheetDesc()!.GetSourceRange());
    aDesc.SetQueryParam(aParam);
    pDP.SetSheetDesc(aDesc);
    // refresh the output for the new settings, as the UI does
    pDP.InvalidateData();
    pDoc.DeleteAreaTab(pDP.GetOutRange(), InsertDeleteFlags.ALL);
    pDP.Output(pDP.GetNewOutputRange().range.aStart);

    const sXml = ExportDataPilotTables(pDoc);
    expect(sXml).toContain('<table:filter table:display-duplicates="false"><table:filter-or>');
    expect(sXml).toContain('loext:layout-mode="compact-layout"');
    expect(sXml).toContain('<tableooo:data-pilot-grand-total table:display="false" table:orientation="row" tableooo:display-name="Everything"/>');
    const { doc: again } = await ImportODS(await ExportODS(doc));
    const pAgain = again.GetDocument();
    // As upstream, the importer gives every field button ButtonPopup2 when a field is compact
    // (ScXMLDataPilotTableContext::SetButtons), the output only the compact "Row Labels" cell
    // (ScDPOutput::MultiFieldCell): compare after a refresh.
    expect(pAgain.GetAttr(1, 0, pDP.GetOutRange().aStart.Tab(), 'ATTR_MERGE_FLAG') & ScMF.ButtonPopup2).toBeTruthy();
    const pDPAgain = pAgain.GetDPCollection().at(0);
    pDPAgain.InvalidateData();
    pAgain.DeleteAreaTab(pDPAgain.GetOutRange(), InsertDeleteFlags.ALL);
    pDPAgain.Output(pDPAgain.GetNewOutputRange().range.aStart);
    expect(describeDoc(pAgain)).toEqual(describeDoc(pDoc));
    const aBack = pAgain.GetDPCollection().at(0).GetSheetDesc()!.GetQueryParam();
    const aEntries = [0, 1, 2].map((j) => aBack.GetEntry(j)).map((e) => [e.bDoQuery, e.nField, e.eOp, e.eConnect, e.GetQueryItems()[0]!.maString, e.GetQueryItems()[0]!.meType]);
    expect(aEntries).toEqual([
      [true, 1, ScQueryOp.SC_EQUAL, ScQueryConnect.SC_AND, 'a', QueryType.ByString],
      [true, 2, ScQueryOp.SC_GREATER, ScQueryConnect.SC_OR, '1', QueryType.ByValue],
      [true, 2, ScQueryOp.SC_LESS_EQUAL, ScQueryConnect.SC_AND, '10', QueryType.ByValue],
    ]);
    expect(aBack.bDuplicate).toBe(false);
    expect(ExportDataPilotTables(pAgain)).toBe(sXml);
  });
});
