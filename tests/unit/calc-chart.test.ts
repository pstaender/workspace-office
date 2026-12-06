// Charts in Calc: chart2's scaling (ScaleAutomatism), the data source of a range
// (ScChart2DataProvider::createDataSource with ScChartPositioner's header detection), the
// sequences following inserted and deleted rows, and round trips through ODS, FODS and XLSX
// (SchXMLImport/SchXMLExport, oox's chart import and ChartExport), with upstream's chart document.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScRange } from '../../src/lo/sc/inc/address.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { ScChartPositioner } from '../../src/lo/sc/source/core/tool/chartpos.ts';
import { ScChart2DataProvider, ScChart2DataSequence } from '../../src/lo/sc/source/ui/unoobj/chart2uno.ts';
import { ScaleAutomatism } from '../../src/lo/chart2/source/view/axes/ScaleAutomatism.ts';
import { ChartModel, Title, CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, CHART2_SERVICE_NAME_CHARTTYPE_LINE, CHART2_SERVICE_NAME_CHARTTYPE_PIE } from '../../src/lo/chart2/source/model/main/ChartModel.ts';
import { createDiagramByDataSource, getTemplateForDiagram } from '../../src/lo/chart2/source/model/template/ChartTypeManager.ts';
import { ExportFODS, ExportODS, ImportFODS, ImportODS } from '../../src/lo/sc/source/filter/xml/ods.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import type { ScDocument } from '../../src/lo/sc/source/core/data/document.ts';
import { newDoc, putAll } from './calchelper.ts';

const T = 'com.sun.star.chart2.template.';

/** A sheet with a table of two series in B and C, categories in A, headers in row 1. */
function data(): ScDocument {
  const doc = newDoc(1);
  doc.RenameTab(0, 'Sheet1');
  putAll(doc, { B1: 'North', C1: 'South', A2: 'Q1', A3: 'Q2', A4: 'Q3', B2: 10, B3: 30, B4: 25, C2: 20, C3: 15, C4: 40 });
  return doc;
}

/** A document with a chart of A1:C4 (the default column chart, with a title). */
function sample(sTemplate = `${T}Column`): ScDocShell {
  const doc = data();
  const args = { CellRangeRepresentation: '$Sheet1.$A$1:$C$4', DataRowSource: 'columns' as const, FirstCellAsLabel: true, HasCategories: true };
  const m = new ChartModel();
  m.mxDiagram = createDiagramByDataSource(sTemplate, new ScChart2DataProvider(doc).createDataSource(args));
  m.maArguments = args;
  m.mxTitle = new Title('Sales');
  const pObj = new SdrObject(SdrObjKind.OLE2, new Rectangle(5000, 1000, 5000 + 15999, 1000 + 8999));
  pObj.mpChart = m;
  pObj.maPersistName = 'Object 1';
  pObj.SetName('Chart 1');
  doc.InitDrawLayer().GetPage(0)!.InsertObject(pObj);
  return new ScDocShell(doc);
}

const chartOf = (doc: ScDocument) => [...doc.GetDrawLayer()!.GetPage(0)!].find((o) => o.IsChart())!;
const summary = (m: ChartModel) => ({
  type: m.mxDiagram.meChartType,
  template: getTemplateForDiagram(m.mxDiagram),
  title: m.mxTitle?.maText ?? null,
  labels: m.mxDiagram.maSeries.map((s, i) => s.GetLabel(i)),
  values: m.mxDiagram.maSeries.map((s) => s.GetValues()),
  categories: m.mxDiagram.mxCategories?.getTextualData() ?? null,
  colors: m.mxDiagram.maSeries.map((s) => s.maColor),
  legend: m.mxDiagram.mxLegend?.mbShow ? m.mxDiagram.mxLegend.mePosition : null,
});

describe('ScaleAutomatism', () => {
  it('finds the scale of a value axis as LibreOffice does', () => {
    const scale = (fMin: number, fMax: number) => {
      const a = new ScaleAutomatism({ AxisType: 'realnumber', ShiftedCategoryPosition: false });
      a.expandValueRange(fMin, fMax);
      a.setAutoScalingOptions(true, true, true, true);
      a.setMaximumAutoMainIncrementCount(10);
      const r = a.calculateExplicitScaleAndIncrement();
      return [r.rExplicitScale.Minimum, r.rExplicitScale.Maximum, r.rExplicitIncrement.Distance];
    };
    expect(scale(10, 40)).toEqual([0, 45, 5]);
    expect(scale(0, 1)).toEqual([0, 1.2, 0.2]);
    expect(scale(-3, 7)).toEqual([-4, 8, 2]);
  });
});

describe('the data of a chart', () => {
  it('detects the headers and splits the range into series (createDataSource)', () => {
    const doc = data();
    const aPos = new ScChartPositioner(doc, new ScRange(0, 0, 0, 2, 3, 0));
    expect([aPos.HasColHeaders(), aPos.HasRowHeaders()]).toEqual([true, true]);
    const m = summary(chartOf(sample().GetDocument()).mpChart!);
    expect(m).toMatchObject({ type: CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, labels: ['North', 'South'], values: [[10, 30, 25], [20, 15, 40]], categories: ['Q1', 'Q2', 'Q3'] });
    // series in rows: one per row, the first column their labels
    const aRows = new ScChart2DataProvider(doc).createDataSource({ CellRangeRepresentation: '$Sheet1.$A$1:$C$4', DataRowSource: 'rows', FirstCellAsLabel: true, HasCategories: true });
    expect(aRows.filter((s) => s.meRole === 'values-y').map((s) => s.mxLabel?.getTextualData())).toEqual([['Q1'], ['Q2'], ['Q3']]);
    expect(aRows.find((s) => s.meRole === 'categories')!.mxValues!.getTextualData()).toEqual(['North', 'South']);
  });

  it('follows inserted and deleted rows, and changed cells', () => {
    const sh = sample();
    const doc = sh.GetDocument();
    doc.InsertRow(0, 0, doc.MaxCol(), 0, 2, 1);
    doc.SetValue(1, 2, 0, 99);
    const m = chartOf(doc).mpChart!;
    expect(m.mxDiagram.maSeries[0]!.GetValues()).toEqual([10, 99, 30, 25]);
    expect(m.mxDiagram.maSeries[0]!.GetSequence('values-y')!.mxValues!.getSourceRangeRepresentation()).toBe('$Sheet1.$B$2:$B$5');
    doc.DeleteRow(0, 0, doc.MaxCol(), 0, 1, 2);
    expect(chartOf(doc).mpChart!.mxDiagram.maSeries[1]!.GetValues()).toEqual([15, 40]);
    // hidden rows are left out
    doc.SetRowHidden(1, 1, 0, true);
    expect(chartOf(doc).mpChart!.mxDiagram.maSeries[1]!.GetValues()).toEqual([40]);
  });
});

describe('charts in ODF', () => {
  it('keeps a chart through ODS', async () => {
    const sh = sample();
    const before = summary(chartOf(sh.GetDocument()).mpChart!);
    const { doc: sh2, lost } = await ImportODS(await ExportODS(sh));
    expect(lost).toEqual([]);
    const pObj = chartOf(sh2.GetDocument());
    expect(pObj.GetName()).toBe('Chart 1');
    expect(pObj.maPersistName).toBe('Object 1');
    expect(summary(pObj.mpChart!)).toEqual(before);
    expect(pObj.mpChart!.maArguments).toEqual(chartOf(sh.GetDocument()).mpChart!.maArguments);
    // the chart still reads the cells
    sh2.GetDocument().SetValue(1, 1, 0, 11);
    expect(pObj.mpChart!.mxDiagram.maSeries[0]!.GetValues()).toEqual([11, 30, 25]);
  });

  it('keeps pie, line and bar charts through FODS', () => {
    for (const sTemplate of ['Pie', 'Donut', 'LineSymbol', 'Line', 'StackedBar', 'PercentStackedArea', 'ScatterLineSymbol']) {
      const sh = sample(T + sTemplate);
      const { doc: sh2 } = ImportFODS(ExportFODS(sh));
      const a = summary(chartOf(sh.GetDocument()).mpChart!), b = summary(chartOf(sh2.GetDocument()).mpChart!);
      expect(b.template).toBe(T + sTemplate);
      expect(b.values).toEqual(a.values);
    }
  });

  it('reads upstream\'s chart-import-basic.ods', async () => {
    const { doc, lost } = await ImportODS(new Uint8Array(readFileSync(new URL('../../upstream/core/sc/qa/unit/data/ods/chart-import-basic.ods', import.meta.url))));
    expect(lost).toEqual([]);
    const d = doc.GetDocument();
    const pObj = [...d.GetDrawLayer()!.GetPage(d.GetTable('Chart'))!].find((o) => o.IsChart())!;
    const m = pObj.mpChart!;
    expect(m.mxDiagram.meChartType).toBe(CHART2_SERVICE_NAME_CHARTTYPE_COLUMN);
    expect(m.mxDiagram.mxLegend?.mePosition).toBe('bottom');
    expect(m.mxDiagram.maSeries.map((s, i) => s.GetLabel(i))).toEqual(['Average Score']);
    expect(m.mxDiagram.maSeries[0]!.GetValues()).toEqual([10, 20, 30]);
    expect(m.mxDiagram.mxCategories!.getTextualData()).toEqual(['Andy', 'Bruce', 'Charlie']);
  });
});

describe('charts in XLSX', () => {
  it('keeps a chart through XLSX', async () => {
    const { ExportXLSX, ImportXLSX } = await import('../../src/lo/sc/source/filter/oox/xlsx.ts');
    for (const sTemplate of ['Column', 'Pie', 'LineSymbol', 'Bar']) {
      const sh = sample(T + sTemplate);
      const before = summary(chartOf(sh.GetDocument()).mpChart!);
      const { doc: sh2, lost } = await ImportXLSX(await ExportXLSX(sh));
      expect(lost).toEqual([]);
      const after = summary(chartOf(sh2.GetDocument()).mpChart!);
      expect(after).toMatchObject({ type: before.type, template: before.template, title: 'Sales', labels: before.labels, values: before.values, categories: before.categories, legend: 'end' });
      expect(after.colors).toEqual(before.colors);
      // the series read the cells
      expect(chartOf(sh2.GetDocument()).mpChart!.mxDiagram.maSeries[0]!.GetSequence('values-y')!.mxValues).toBeInstanceOf(ScChart2DataSequence);
      expect(after.type === CHART2_SERVICE_NAME_CHARTTYPE_LINE || after.type === CHART2_SERVICE_NAME_CHARTTYPE_PIE || after.type === CHART2_SERVICE_NAME_CHARTTYPE_COLUMN).toBe(true);
    }
  });
});
