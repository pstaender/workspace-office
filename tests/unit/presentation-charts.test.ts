// Charts on slides: the default chart and its data table (chart2's InternalData, DataBrowserModel),
// inserting and editing one with undo, and charts in ODP and PPTX files.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { insertDefaultChart } from '../../src/lo/chart2/source/model/main/ChartModel_Persistence.ts';
import { DataBrowserModel } from '../../src/lo/chart2/source/controller/dialogs/DataBrowserModel.ts';
import { CHART2_SERVICE_NAME_CHARTTYPE_PIE, CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, type ChartModel } from '../../src/lo/chart2/source/model/main/ChartModel.ts';
import { CachedDataSequence } from '../../src/lo/chart2/source/tools/InternalDataProvider.ts';
import { BuildOwnDataChart, OwnDataChartSettingsOf } from '../../src/shell/chart.ts';
import { ExportODP, ImportODP } from '../../src/lo/sd/source/filter/xml/sdxmlwrp.ts';
import { ExportPPTX } from '../../src/lo/sd/source/filter/eppt/pptx-epptooxml.ts';
import { ImportPPTX } from '../../src/lo/oox/source/ppt/pptimport.ts';
import { DrawDocShell } from '../../src/lo/sd/source/ui/docshell/docshell.ts';
import { PageKind, PresObjKind } from '../../src/lo/sd/inc/pres.ts';
import { AutoLayout } from '../../src/lo/include/xmloff/autolayout.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { SdrObjGroup } from '../../src/lo/svx/source/svdraw/svdogrp.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { readZip } from '../../src/lo/package/source/zipapi/zip.ts';

const T = 'com.sun.star.chart2.template.';
const data = (m: ChartModel) => m.mxDiagram.maSeries.map((s) => `${s.GetLabel(0)}: ${s.GetValues().join(' ')}`);
const cats = (m: ChartModel) => m.mxDiagram.mxCategories?.getTextualData();
const DEFAULT = ['Column 1: 9.1 2.4 3.1 4.3', 'Column 2: 3.2 8.8 1.5 9.02', 'Column 3: 4.54 9.65 3.7 6.2'];

describe('the data of a new chart', () => {
  it('is chart2\'s default data', () => {
    const m = insertDefaultChart();
    expect(data(m)).toEqual(DEFAULT);
    expect(cats(m)).toEqual(['Row 1', 'Row 2', 'Row 3', 'Row 4']);
    expect(m.mxDiagram.mxLegend?.mbShow).toBe(true);
    expect(new Set(m.mxDiagram.maSeries.map((s) => s.maColor)).size).toBe(3);
  });

  it('is edited as a table: cells, rows and series', () => {
    const m0 = insertDefaultChart(), m = m0.Clone();
    const p = new DataBrowserModel(m);
    expect([p.getColumnCount(), p.getMaxRowCount()]).toEqual([4, 4]);
    expect([p.getCellAny(0, 1), p.getCellAny(2, 1), p.getCellAny(2, -1)]).toEqual(['Row 2', 8.8, 'Column 2']);
    expect(p.setCellAny(1, 0, 'x')).toBe(false);
    p.setCellAny(1, 0, 5); p.setCellAny(0, 0, 'First'); p.setCellAny(1, -1, 'North');
    p.insertDataPointForAllSeries(0);
    expect(cats(m)).toEqual(['First', '', 'Row 2', 'Row 3', 'Row 4']);
    expect(data(m)[0]).toBe('North: 5 NaN 2.4 3.1 4.3');
    p.removeDataPointForAllSeries(1);
    p.swapDataPointForAllSeries(0);
    expect([cats(m)![0], data(m)[0]]).toEqual(['Row 2', 'North: 2.4 5 3.1 4.3']);
    p.insertDataSeries(1);
    expect(m.mxDiagram.maSeries).toHaveLength(4);
    expect(p.getCellAny(2, 0)).toBeNaN();
    p.removeDataSeries(2);
    p.swapDataSeries(1);
    expect(data(m).map((s) => s.slice(0, 8))).toEqual(['Column 2', 'North: 2', 'Column 3']);
    // the model it was cloned from is as it was
    expect(data(m0)).toEqual(DEFAULT);
  });

  it('has X values in an XY chart, shared or each series its own', () => {
    const s = { ...OwnDataChartSettingsOf(insertDefaultChart()), sTemplate: `${T}ScatterSymbol` };
    const m = BuildOwnDataChart(s);
    expect(m.mxDiagram.meChartType).toBe(CHART2_SERVICE_NAME_CHARTTYPE_SCATTER);
    const p = new DataBrowserModel(m);
    expect(p.getRoleOfColumn(0)).toBe('values-x');
    expect([0, 1, 2, 3].map((r) => p.getCellAny(0, r))).toEqual([1, 2, 3, 4]);
    p.setCellAny(0, 1, 2.5);
    expect(m.mxDiagram.maSeries.map((x) => x.GetSequence('values-x')!.mxValues!.getNumericalData()[1])).toEqual([2.5, 2.5, 2.5]);
    m.mxDiagram = m.mxDiagram.Clone(); // the series no longer share their X sequence
    m.mxDiagram.maSeries[1]!.GetSequence('values-x')!.mxValues = new CachedDataSequence([10, 20, 30, 40]);
    p.updateFromModel();
    expect([0, 1, 2, 3, 4, 5].map((c) => p.getRoleOfColumn(c))).toEqual(['values-x', 'values-y', 'values-x', 'values-y', 'values-x', 'values-y']);
  });
});

/** A document with a slide of a chart in a chart placeholder, one in a group and one on its own. */
function document(): DrawDocShell {
  const sh = new DrawDocShell();
  const pPage = sh.GetDoc().GetSdPage(0, PageKind.Standard)!;
  pPage.SetAutoLayout(AutoLayout.AUTOLAYOUT_NONE, true);
  const chart = (x: number, f: (m: ChartModel) => void) => {
    const o = new SdrObject(SdrObjKind.OLE2, new Rectangle(x, 2000, x + 7999, 7999));
    o.mpChart = insertDefaultChart();
    o.mpChart.maPageFill = null;
    f(o.mpChart);
    return o;
  };
  const a = chart(1000, (m) => { m.maTextColor = '#ffffff'; });
  a.SetName('Sales');
  pPage.InsertObject(a);
  pPage.InsertPresObj(a, PresObjKind.Chart);
  const g = new SdrObjGroup();
  g.GetSubList().InsertObject(chart(10000, (m) => { Object.assign(m, BuildOwnDataChart({ ...OwnDataChartSettingsOf(m), sTemplate: `${T}Pie`, sTitle: 'Shares' })); }));
  pPage.InsertObject(g);
  pPage.InsertObject(chart(19000, (m) => {
    Object.assign(m, BuildOwnDataChart({ ...OwnDataChartSettingsOf(m), sTemplate: `${T}ScatterLineSymbol` }).Clone());
    m.mxDiagram.maSeries[1]!.GetSequence('values-x')!.mxValues = new CachedDataSequence([10, 20, 30, 40]);
  }));
  return sh;
}

function check(doc: DrawDocShell, lost: string[]): void {
  expect(lost).toEqual([]);
  const pPage = doc.GetDoc().GetSdPage(0, PageKind.Standard)!;
  const [a, g, x] = [...pPage] as [SdrObject, SdrObject, SdrObject];
  expect(pPage.GetObjCount()).toBe(3);
  expect(a.GetName()).toBe('Sales');
  expect(pPage.GetPresObjKind(a)).toBe(PresObjKind.Chart);
  expect(a.IsEmptyPresObj()).toBe(false);
  expect(data(a.mpChart!)).toEqual(DEFAULT);
  expect(cats(a.mpChart!)).toEqual(['Row 1', 'Row 2', 'Row 3', 'Row 4']);
  expect([a.mpChart!.maPageFill, a.mpChart!.maTextColor]).toEqual([null, '#ffffff']);
  const r = a.GetLogicRect();
  expect([r.Left(), r.Top(), r.GetWidth(), r.GetHeight()]).toEqual([1000, 2000, 8000, 6000]);
  const pie = g.GetSubList()!.GetObj(0)!.mpChart!;
  expect([pie.mxDiagram.meChartType, pie.mxTitle?.maText, pie.maTextColor]).toEqual([CHART2_SERVICE_NAME_CHARTTYPE_PIE, 'Shares', null]);
  expect(x.mpChart!.mxDiagram.maSeries.map((s) => s.GetSequence('values-x')!.mxValues!.getNumericalData())).toEqual([[1, 2, 3, 4], [10, 20, 30, 40], [1, 2, 3, 4]]);
}

describe('charts in files', () => {
  it('ODP: an object of the package, with its media type and its placeholder', async () => {
    const aData = await ExportODP(document());
    const files = await readZip(aData);
    const text = (s: string) => new TextDecoder().decode(files.get(s));
    expect(text('META-INF/manifest.xml')).toContain('manifest:full-path="Object 1/" manifest:version="1.3" manifest:media-type="application/vnd.oasis.opendocument.chart"');
    expect(text('content.xml')).toContain('presentation:class="chart"');
    expect(text('Object 1/content.xml')).toContain('svg:width="8cm" svg:height="6cm"');
    const { doc, lost } = await ImportODP(aData);
    check(doc, lost);
    // written again under the same names
    expect([...(await readZip(await ExportODP(doc))).keys()].filter((s) => s.endsWith('/content.xml'))).toEqual(['Object 1/content.xml', 'Object 2/content.xml', 'Object 3/content.xml']);
  });

  it('PPTX: a graphic frame and a chart part', async () => {
    const aData = await ExportPPTX(document());
    const files = await readZip(aData);
    expect([...files.keys()].filter((s) => s.startsWith('ppt/charts/'))).toEqual(['ppt/charts/chart1.xml', 'ppt/charts/chart2.xml', 'ppt/charts/chart3.xml']);
    expect(new TextDecoder().decode(files.get('ppt/slides/slide1.xml'))).toContain('<p:ph type="chart"/>');
    const { doc, lost } = await ImportPPTX(aData);
    check(doc, lost);
  });

  const DIR = new URL('../../upstream/core/sd/qa/unit/data/', import.meta.url);
  it.skipIf(!existsSync(DIR))('upstream\'s presentations with charts', async () => {
    const charts = (sh: DrawDocShell) => {
      const out: ChartModel[] = [];
      for (let i = 0; i < sh.GetDoc().GetSdPageCount(PageKind.Standard); i++) for (const o of sh.GetDoc().GetSdPage(i, PageKind.Standard)!) if (o.mpChart) out.push(o.mpChart);
      return out;
    };
    const pptx = await ImportPPTX(new Uint8Array(readFileSync(new URL('pptx/chart_pt_color_bg1.pptx', DIR))));
    expect(charts(pptx.doc).length).toBeGreaterThan(0);
    expect(charts(pptx.doc)[0]!.mxDiagram.maSeries.length).toBeGreaterThan(0);
    expect(pptx.lost).not.toContain('Charts');
    // tdf#150176: no automatic border on a slide, one colour for the pie's points without their own; dates as categories
    const CH = new URL('../../upstream/core/chart2/qa/extras/data/pptx/', import.meta.url);
    const pie = charts((await ImportPPTX(new Uint8Array(readFileSync(new URL('tdf150176.pptx', CH))))).doc)[0]!;
    expect([pie.maPageLine, pie.mxDiagram.maSeries[0]!.maPointColors.get(0)]).toEqual([null, '#e7e6e6']);
    const dates = charts((await ImportPPTX(new Uint8Array(readFileSync(new URL('tdf127811.pptx', CH))))).doc)[0]!;
    expect(cats(dates)![0]).toMatch(/2002/);
  });
});
