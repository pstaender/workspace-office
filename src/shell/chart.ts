// The charts of the suite's apps in the web shell: what the chart dialog (ui/ChartDialog.tsx) edits
// of a chart whatever its data comes from (the type, titles, legend, grids and data labels), and for
// apps whose charts have data of their own (Presentation) the settings with that data. Calc adds its
// cell range (src/calc/chart.ts).
import type { SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import { CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, Legend, Title, type ChartModel, type LegendPosition } from '@lo/chart2/source/model/main/ChartModel.ts';
import { changeDiagram, getTemplateForDiagram } from '@lo/chart2/source/model/template/ChartTypeManager.ts';
import { CachedDataSequence } from '@lo/chart2/source/tools/InternalDataProvider.ts';

/** What the chart dialog edits. */
export interface ChartSettings {
  sTemplate: string;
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
export interface ChartEdit<S extends ChartSettings> { pObj: SdrObject; pOriginal: ChartModel; bNew: boolean; aInitial: S }

/** The dialog's settings of a chart. */
export function ChartSettingsOf(m: ChartModel): ChartSettings {
  const d = m.mxDiagram;
  return {
    sTemplate: getTemplateForDiagram(d),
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

/** Gives a chart (changed in place, a clone) the settings' type, titles, legend, grids and data labels. */
export function ApplyChartSettings(m: ChartModel, s: ChartSettings): ChartModel {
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

// ---- charts with data of their own ----

/** The settings of a chart with data of its own: the chart holding the data as edited so far. */
export interface OwnDataChartSettings extends ChartSettings { pData: ChartModel }

export const OwnDataChartSettingsOf = (m: ChartModel): OwnDataChartSettings => ({ ...ChartSettingsOf(m), pData: m });

/** The chart of the settings. Texts are no X values of an XY chart: its points are numbered instead. */
export function BuildOwnDataChart(s: OwnDataChartSettings): ChartModel {
  const m = ApplyChartSettings(s.pData.Clone(), s);
  const d = m.mxDiagram;
  if (d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER) {
    for (const p of d.maSeries) {
      const q = p.GetSequence('values-x');
      if (q?.mxValues?.getNumericalData().every((v) => Number.isNaN(v))) q.mxValues = new CachedDataSequence((p.GetValues()).map((_, i) => i + 1));
    }
  }
  return m;
}
