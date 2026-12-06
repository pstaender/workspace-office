// Calc's charts in the web shell: Insert > Chart (FuInsertChart with lcl_ChartInit: the selection
// or the data area around the cursor, its headers detected by ScChartPositioner, a column chart of
// the default size placed beside the data by GetChartInsertPos) and the chart dialog's settings,
// which build a chart model from a range (ScChart2DataProvider::createDataSource and the template's
// createDiagramByDataSource) and edit a chart's type, data, titles, legend and grids.
import { ScRange } from '@lo/sc/inc/address.ts';
import { ScChartPositioner } from '@lo/sc/source/core/tool/chartpos.ts';
import { ScChart2DataProvider, ScChart2DataSequence } from '@lo/sc/source/ui/unoobj/chart2uno.ts';
import { ScMarkType } from '@lo/sc/source/ui/view/viewdata.ts';
import { WhichH, WhichV } from '@lo/sc/source/ui/view/viewdata.ts';
import { convertTwipToMm100 } from '@lo/sc/source/core/data/drwlayer.ts';
import { Rectangle } from '@lo/tools/source/generic/gen.ts';
import { SdrObject, SdrObjKind } from '@lo/svx/source/svdraw/svdobj.ts';
import { ChartModel, Legend, Title, type ChartDataArguments, type LegendPosition } from '@lo/chart2/source/model/main/ChartModel.ts';
import { createDiagramByDataSource, DEFAULT_CHART_TEMPLATE, getTemplateForDiagram, changeDiagram } from '@lo/chart2/source/model/template/ChartTypeManager.ts';
import { t } from '@shell/i18n.ts';
import type { Controller } from './controller.ts';

/** What the chart dialog edits. */
export interface ChartSettings {
  sTemplate: string;
  /** The data range as Calc references ("$Sheet1.$A$1:$C$5"). */
  sRange: string;
  eRowSource: 'columns' | 'rows';
  bFirstRowAsLabel: boolean;
  bFirstColumnAsLabel: boolean;
  sTitle: string;
  sSubTitle: string;
  sXTitle: string;
  sYTitle: string;
  bLegend: boolean;
  eLegendPosition: LegendPosition;
  bGridX: boolean;
  bGridY: boolean;
  bDataLabels: boolean;
}

/** The chart being inserted or edited: its object and its model before the dialog. */
export interface ChartEdit { pObj: SdrObject; pOriginal: ChartModel; bNew: boolean; aInitial: ChartSettings }

/** The arguments of the settings' range (lcl_ChartInit's HasCategories and FirstCellAsLabel by the series direction). */
function ArgumentsOf(s: ChartSettings): ChartDataArguments {
  const bColumns = s.eRowSource === 'columns';
  return {
    CellRangeRepresentation: s.sRange,
    DataRowSource: s.eRowSource,
    FirstCellAsLabel: bColumns ? s.bFirstRowAsLabel : s.bFirstColumnAsLabel,
    HasCategories: bColumns ? s.bFirstColumnAsLabel : s.bFirstRowAsLabel,
  };
}

/** The range of a chart without arguments: the ranges of its sequences. */
function RangeOfSequences(m: ChartModel): string {
  const a: string[] = [];
  for (const q of m.GetDataSequences()) if (q instanceof ScChart2DataSequence) { const s = q.getSourceRangeRepresentation(); if (s && !a.includes(s)) a.push(s); }
  return a.join(';');
}

/** The dialog's settings of a chart. */
export function ChartSettingsOf(m: ChartModel): ChartSettings {
  const d = m.mxDiagram;
  const args = m.maArguments;
  const bColumns = (args?.DataRowSource ?? 'columns') === 'columns';
  return {
    sTemplate: getTemplateForDiagram(d),
    sRange: args?.CellRangeRepresentation ?? RangeOfSequences(m),
    eRowSource: args?.DataRowSource ?? 'columns',
    bFirstRowAsLabel: args ? (bColumns ? args.FirstCellAsLabel : args.HasCategories) : true,
    bFirstColumnAsLabel: args ? (bColumns ? args.HasCategories : args.FirstCellAsLabel) : true,
    sTitle: m.mxTitle?.maText ?? '',
    sSubTitle: m.mxSubTitle?.maText ?? '',
    sXTitle: d.maXAxis.mxTitle?.maText ?? '',
    sYTitle: d.maYAxis.mxTitle?.maText ?? '',
    bLegend: !!d.mxLegend?.mbShow,
    eLegendPosition: d.mxLegend?.mePosition ?? 'end',
    bGridX: d.maXAxis.mbMajorGrid,
    bGridY: d.maYAxis.mbMajorGrid,
    bDataLabels: d.maSeries.length > 0 && d.maSeries.every((s) => s.mbShowNumber),
  };
}

/** Whether two settings take the same data. */
const SameData = (a: ChartSettings, b: ChartSettings) =>
  a.sRange === b.sRange && a.eRowSource === b.eRowSource && a.bFirstRowAsLabel === b.bFirstRowAsLabel && a.bFirstColumnAsLabel === b.bFirstColumnAsLabel;

/**
 * The chart of the settings, built on a base chart: its data comes from the range when that
 * changed (or there is no base), otherwise the base's series are kept with their colours;
 * the type, titles, legend, grids and data labels are the settings'. An error message when the
 * range is not valid.
 */
export function BuildChart(c: Controller, s: ChartSettings, pBase: ChartModel | null, aBaseSettings: ChartSettings | null): ChartModel | string {
  const m = pBase ? pBase.Clone() : new ChartModel();
  const d = m.mxDiagram;
  if (!pBase || !aBaseSettings || !SameData(s, aBaseSettings)) {
    const provider = new ScChart2DataProvider(c.sh.GetDocument());
    provider.m_bIncludeHiddenCells = m.mbIncludeHiddenCells;
    const args = ArgumentsOf(s);
    let aData;
    try { aData = provider.createDataSource(args); } catch { return t('calc.chart.invalidRange'); }
    const pNew = createDiagramByDataSource(s.sTemplate, aData);
    // the old series' colours stay with their places
    pNew.maSeries.forEach((p, i) => { const o = d.maSeries[i]; if (o) p.maColor = o.maColor; });
    pNew.maXAxis = d.maXAxis; pNew.maYAxis = d.maYAxis; pNew.mxLegend = d.mxLegend;
    m.mxDiagram = pNew;
    m.maArguments = args;
  }
  const md = m.mxDiagram;
  changeDiagram(md, s.sTemplate);
  const title = (sText: string, fHeight: number, pOld: Title | null) => {
    if (!sText) return null;
    const p = pOld?.Clone() ?? new Title(sText, fHeight);
    p.maText = sText;
    return p;
  };
  // TitleHelper's default heights: 13pt the main title, 11pt the subtitle and the axes' titles
  m.mxTitle = title(s.sTitle, 13, m.mxTitle);
  m.mxSubTitle = title(s.sSubTitle, 11, m.mxSubTitle);
  md.maXAxis.mxTitle = title(s.sXTitle, 11, md.maXAxis.mxTitle);
  md.maYAxis.mxTitle = title(s.sYTitle, 11, md.maYAxis.mxTitle);
  if (!md.mxLegend) md.mxLegend = new Legend();
  md.mxLegend.mbShow = s.bLegend;
  md.mxLegend.mePosition = s.eLegendPosition;
  md.maXAxis.mbMajorGrid = s.bGridX;
  md.maYAxis.mbMajorGrid = s.bGridY;
  for (const p of md.maSeries) p.mbShowNumber = s.bDataLabels;
  return m;
}

/** The visible area of the active pane (1/100 mm), as the grid window gives it upstream. */
function VisibleArea(c: Controller): Rectangle {
  const vd = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const nTab = vd.CurrentTabForData();
  const e = vd.GetActivePart();
  const nLeft = convertTwipToMm100(rDoc.GetColOffset(vd.GetPosX(WhichH(e)), nTab));
  const nTop = convertTwipToMm100(rDoc.GetRowOffset(vd.GetPosY(WhichV(e)), nTab));
  const nW = convertTwipToMm100(vd.GetGridWidth(WhichH(e)) / vd.GetPPTX()), nH = convertTwipToMm100(vd.GetGridHeight(WhichV(e)) / vd.GetPPTY());
  return new Rectangle(nLeft, nTop, nLeft + Math.max(1, nW) - 1, nTop + Math.max(1, nH) - 1);
}

/**
 * FuInsertChart: a column chart of the selection (or the data area around the cursor, limited to
 * its cells with data) with its headers detected, beside the data, marked; then the chart dialog.
 * The chart is put on the page without undo until the dialog's OK (Cancel removes it again).
 */
export function insertChart(c: Controller): void {
  if (c.edit) c.commitEdit('none');
  const vd = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const nTab = vd.CurrentTabForData();
  const rMark = vd.GetMarkData();
  let bAutomaticMark = false;
  if (!rMark.IsMarked() && !rMark.IsMultiMarked()) { c.view.MarkDataArea(); bAutomaticMark = true; }
  const { eMarkType, rRange } = vd.GetSimpleArea();
  let aRange: ScRange | null = null;
  if (eMarkType === ScMarkType.SC_MARK_SIMPLE || eMarkType === ScMarkType.SC_MARK_SIMPLE_FILTERED) {
    const r = { nStartCol: rRange.aStart.Col(), nStartRow: rRange.aStart.Row(), nEndCol: rRange.aEnd.Col(), nEndRow: rRange.aEnd.Row() };
    rDoc.LimitChartArea(nTab, r);
    aRange = new ScRange(r.nStartCol, r.nStartRow, nTab, r.nEndCol, r.nEndRow, nTab);
  }
  if (bAutomaticMark) c.view.Unmark();
  const pView = c.view.GetScDrawView();
  pView.UnmarkAll();

  let aSettings: ChartSettings = {
    sTemplate: DEFAULT_CHART_TEMPLATE, sRange: '', eRowSource: 'columns', bFirstRowAsLabel: false, bFirstColumnAsLabel: false,
    sTitle: '', sSubTitle: '', sXTitle: '', sYTitle: '', bLegend: true, eLegendPosition: 'end', bGridX: false, bGridY: true, bDataLabels: false,
  };
  let pModel = new ChartModel();
  if (aRange) {
    // ScChartPositioner: the headers; a single row has its series in rows
    const aPos = new ScChartPositioner(rDoc, aRange);
    const bRows = aRange.aStart.Row() === aRange.aEnd.Row() || (aPos.HasColHeaders() && aRange.aEnd.Row() === aRange.aStart.Row() + 1);
    aSettings = { ...aSettings, sRange: new ScChart2DataSequence(rDoc, [aRange]).getSourceRangeRepresentation(), eRowSource: bRows ? 'rows' : 'columns', bFirstRowAsLabel: aPos.HasColHeaders(), bFirstColumnAsLabel: aPos.HasRowHeaders() };
    const m = BuildChart(c, aSettings, null, null);
    if (typeof m !== 'string') pModel = m;
  }
  const aSize = { Width: pModel.maVisualAreaSize.Width, Height: pModel.maVisualAreaSize.Height };
  const aStart = c.view.GetChartInsertPos(aSize, aRange ?? new ScRange(vd.GetCurX(), vd.GetCurY(), nTab), VisibleArea(c));
  const pObj = new SdrObject(SdrObjKind.OLE2, new Rectangle(aStart.X(), aStart.Y(), aStart.X() + aSize.Width - 1, aStart.Y() + aSize.Height - 1));
  pObj.mpChart = pModel;
  const pLayer = rDoc.InitDrawLayer();
  pObj.maPersistName = pLayer.GetNewPersistName();
  pObj.SetName(pLayer.GetNewGraphicName(undefined, true));
  // use the page instead of the view to insert, so no undo action is created yet
  pLayer.GetPage(nTab)!.InsertObject(pObj);
  pView.MarkObj(pObj);
  c.chartEdit = { pObj, pOriginal: pModel, bNew: true, aInitial: aSettings };
  c.setDialog('chart');
  c.notify();
}

/** Editing the marked chart (double-click: the object's activation) in the chart dialog. */
export function editChart(c: Controller, pObj: SdrObject): void {
  if (!pObj.mpChart) return;
  if (c.sh.GetDocument().IsTabProtected(c.view.GetViewData().GetTabNo())) return;
  c.chartEdit = { pObj, pOriginal: pObj.mpChart, bNew: false, aInitial: ChartSettingsOf(pObj.mpChart) };
  c.setDialog('chart');
  c.notify();
}

/** Shows the dialog's chart in the object while the dialog is open. */
export function previewChart(c: Controller, m: ChartModel): void {
  if (!c.chartEdit) return;
  c.chartEdit.pObj.mpChart = m;
  c.onRepaint();
}

/**
 * The dialog's OK: a new chart is inserted with undo (SdrUndoNewObj), an edited one changes
 * as one undo action.
 */
export function finishChart(c: Controller, m: ChartModel): void {
  const e = c.chartEdit;
  if (!e) return;
  c.chartEdit = null;
  const pView = c.view.GetScDrawView();
  const pPage = pView.GetPage();
  e.pObj.mpChart = e.pOriginal;
  if (e.bNew) {
    const n = pPage?.GetOrdNum(e.pObj) ?? -1;
    if (n >= 0) pPage!.RemoveObject(n);
    e.pObj.mpChart = m;
    pView.UnmarkAll();
    pView.InsertObjectSafe(e.pObj);
  } else {
    pView.UnmarkAll();
    pView.MarkObj(e.pObj);
    pView.SetMarkedAttributes(t('calc.chart.undo'), (p) => { p.mpChart = m; });
  }
  c.notify();
  c.onRepaint();
}

/** The dialog's Cancel: a new chart is removed, an edited one gets its model back. */
export function cancelChart(c: Controller): void {
  const e = c.chartEdit;
  if (!e) return;
  c.chartEdit = null;
  e.pObj.mpChart = e.pOriginal;
  if (e.bNew) {
    const pView = c.view.GetScDrawView();
    const pPage = pView.GetPage();
    const n = pPage?.GetOrdNum(e.pObj) ?? -1;
    if (n >= 0) pPage!.RemoveObject(n);
    pView.UnmarkAll();
  }
  c.notify();
  c.onRepaint();
}
