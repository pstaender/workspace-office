// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/model/template/ChartTypeManager.cxx reduced
// @upstream chart2/source/model/template/ChartTypeTemplate.cxx reduced
// @upstream chart2/source/model/template/DataInterpreter.cxx reduced
// @upstream chart2/source/model/template/XYDataInterpreter.cxx reduced
// The chart type templates (com.sun.star.chart2.template.*) of the 2D column, bar, line, area,
// pie, donut and XY charts: creating a diagram from a data source (createDiagramByDataSource with
// the DataInterpreter: the categories, then one series per values sequence; the XY interpreter
// takes the first sequence as the X values of all series), changing a diagram to another template
// (changeDiagram, keeping its series) and finding the template of a diagram
// (getTemplateForDiagram). Each template's applyStyle sets the series' colours from the default
// colour scheme, the symbols and lines, and the thick lines of 2D line charts
// (DataSeries::switchSymbolsOnOrOff, switchLinesOnOrOff, makeLinesThickOrThin). Not ported: 3D,
// net, stock, bubble, combined column and line, bar-of-pie and exploded pie templates.
import {
  CHART2_SERVICE_NAME_CHARTTYPE_AREA, CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, CHART2_SERVICE_NAME_CHARTTYPE_LINE, CHART2_SERVICE_NAME_CHARTTYPE_PIE,
  CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, DataSeries, Diagram, type ChartStacking, type ChartTypeName, type LabeledDataSequence,
} from '../main/ChartModel.ts';
import { getColorByIndex } from '../../tools/ConfigColorScheme.ts';

const T = 'com.sun.star.chart2.template.';

interface TemplateProps { meChartType: ChartTypeName; mbSwapXAndY?: boolean; meStacking?: ChartStacking; mbLines?: boolean; mbSymbols?: boolean; mbUseRings?: boolean }

/** The templates by service name (ChartTypeManager's TEMPLATE_* of the ported types). */
export const CHART_TYPE_TEMPLATES: Record<string, TemplateProps> = {
  [`${T}Column`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_COLUMN },
  [`${T}StackedColumn`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, meStacking: 'stacked' },
  [`${T}PercentStackedColumn`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, meStacking: 'percent' },
  [`${T}Bar`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, mbSwapXAndY: true },
  [`${T}StackedBar`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, mbSwapXAndY: true, meStacking: 'stacked' },
  [`${T}PercentStackedBar`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, mbSwapXAndY: true, meStacking: 'percent' },
  [`${T}Pie`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_PIE },
  [`${T}Donut`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_PIE, mbUseRings: true },
  [`${T}Area`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_AREA },
  [`${T}StackedArea`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_AREA, meStacking: 'stacked' },
  [`${T}PercentStackedArea`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_AREA, meStacking: 'percent' },
  [`${T}Line`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_LINE, mbLines: true, mbSymbols: false },
  [`${T}Symbol`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_LINE, mbLines: false, mbSymbols: true },
  [`${T}LineSymbol`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_LINE, mbLines: true, mbSymbols: true },
  [`${T}StackedLine`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_LINE, meStacking: 'stacked', mbLines: true, mbSymbols: false },
  [`${T}StackedLineSymbol`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_LINE, meStacking: 'stacked', mbLines: true, mbSymbols: true },
  [`${T}PercentStackedLine`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_LINE, meStacking: 'percent', mbLines: true, mbSymbols: false },
  [`${T}PercentStackedLineSymbol`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_LINE, meStacking: 'percent', mbLines: true, mbSymbols: true },
  [`${T}ScatterSymbol`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, mbLines: false, mbSymbols: true },
  [`${T}ScatterLine`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, mbLines: true, mbSymbols: false },
  [`${T}ScatterLineSymbol`]: { meChartType: CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, mbLines: true, mbSymbols: true },
};

/** The template of a new chart (ChartModel::impl_createDefaultChartTypeTemplate). */
export const DEFAULT_CHART_TEMPLATE = `${T}Column`;

/** ChartTypeTemplate::supportsCategories */
export function supportsCategories(sTemplate: string): boolean {
  return CHART_TYPE_TEMPLATES[sTemplate]?.meChartType !== CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;
}

/** ChartTypeTemplate::applyStyle with the template's own applyStyle2: the look of each series. */
function applyStyle(rDiagram: Diagram, p: TemplateProps): void {
  rDiagram.maSeries.forEach((xSeries, nSeriesIndex) => {
    // the colour scheme's colour of the series
    if (!xSeries.maColor) xSeries.maColor = getColorByIndex(nSeriesIndex);
    if (p.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_LINE || p.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER) {
      // switchSymbolsOnOrOff
      if (!p.mbSymbols) xSeries.maSymbol = { ...xSeries.maSymbol, meStyle: 'none' };
      else if (xSeries.maSymbol.meStyle === 'none') xSeries.maSymbol = { ...xSeries.maSymbol, meStyle: 'standard', mnStandardSymbol: nSeriesIndex };
      // switchLinesOnOrOff
      xSeries.mbLines = !!p.mbLines;
      // makeLinesThickOrThin( m_nDim==2 )
      if (!(xSeries.mnLineWidth > 0)) xSeries.mnLineWidth = 80;
    }
  });
}

/**
 * DataInterpreter::interpretDataSource: the labeled sequences as series. Those with the role
 * "categories" become the categories; for XY charts (XYDataInterpreter) the first values
 * sequence is the X values of all series.
 */
export function interpretDataSource(aData: readonly LabeledDataSequence[], bXY: boolean, rDiagram: Diagram): void {
  const aSequences = aData.filter((d) => d.meRole !== 'categories');
  rDiagram.mxCategories = aData.find((d) => d.meRole === 'categories')?.mxValues ?? null;
  rDiagram.maSeries = [];
  let xX: LabeledDataSequence | null = null;
  if (bXY) {
    if (aSequences.length > 1) xX = { ...aSequences.shift()!, meRole: 'values-x' };
    else if (rDiagram.mxCategories) xX = { mxLabel: null, mxValues: rDiagram.mxCategories, meRole: 'values-x' };
  }
  for (const s of aSequences) {
    const pSeries = new DataSeries('');
    pSeries.maSequences.push({ ...s, meRole: 'values-y' });
    if (xX) pSeries.maSequences.push(xX);
    rDiagram.maSeries.push(pSeries);
  }
}

/** ChartTypeTemplate::createDiagramByDataSource */
export function createDiagramByDataSource(sTemplate: string, aData: readonly LabeledDataSequence[]): Diagram {
  const p = CHART_TYPE_TEMPLATES[sTemplate] ?? CHART_TYPE_TEMPLATES[DEFAULT_CHART_TEMPLATE]!;
  const xDiagram = new Diagram();
  interpretDataSource(aData, p.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, xDiagram);
  changeDiagram(xDiagram, sTemplate);
  return xDiagram;
}

/**
 * ChartTypeTemplate::changeDiagram: the diagram (changed in place, a clone of the model's) gets
 * the template's chart type and options; its series and their data are kept. Changing between XY
 * and category charts moves the X values to the categories and back.
 */
export function changeDiagram(xDiagram: Diagram, sTemplate: string): void {
  const p = CHART_TYPE_TEMPLATES[sTemplate];
  if (!p) return;
  const bWasXY = xDiagram.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;
  const bXY = p.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;
  if (bXY && !bWasXY && xDiagram.mxCategories) {
    const xX: LabeledDataSequence = { mxLabel: null, mxValues: xDiagram.mxCategories, meRole: 'values-x' };
    for (const s of xDiagram.maSeries) if (!s.GetSequence('values-x')) s.maSequences.push(xX);
  } else if (!bXY && bWasXY) {
    const xX = xDiagram.maSeries[0]?.GetSequence('values-x');
    if (xX?.mxValues && !xDiagram.mxCategories) xDiagram.mxCategories = xX.mxValues;
    for (const s of xDiagram.maSeries) s.maSequences = s.maSequences.filter((q) => q.meRole !== 'values-x');
  }
  xDiagram.meChartType = p.meChartType;
  xDiagram.mbSwapXAndY = !!p.mbSwapXAndY;
  xDiagram.meStacking = p.meStacking ?? 'none';
  xDiagram.mbUseRings = !!p.mbUseRings;
  // PieChartTypeTemplate: VaryColorsByPoint
  xDiagram.mbVaryColorsByPoint = p.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_PIE;
  applyStyle(xDiagram, p);
}

/** ChartTypeManager / DiagramHelper::getTemplate: the template whose settings the diagram has. */
export function getTemplateForDiagram(xDiagram: Diagram): string {
  const s0 = xDiagram.maSeries[0];
  const bLines = s0 ? s0.mbLines : true, bSymbols = s0 ? s0.maSymbol.meStyle !== 'none' : false;
  for (const [sName, p] of Object.entries(CHART_TYPE_TEMPLATES)) {
    if (p.meChartType !== xDiagram.meChartType) continue;
    if (!!p.mbSwapXAndY !== xDiagram.mbSwapXAndY || (p.meStacking ?? 'none') !== (p.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER ? 'none' : xDiagram.meStacking)) continue;
    if (p.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_PIE && !!p.mbUseRings !== xDiagram.mbUseRings) continue;
    if (p.mbLines !== undefined && (p.mbLines !== bLines || p.mbSymbols !== bSymbols)) continue;
    return sName;
  }
  return DEFAULT_CHART_TEMPLATE;
}
