// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/model/main/ChartModel_Persistence.cxx reduced
// ChartModel::insertDefaultChart: a new chart with data of its own, in the default chart type.
// Reduced: only this function; the wall, legend and axes are the model's defaults (ChartModel.ts),
// the legend is at the right also in a right-to-left interface, and there is no floor or 3D look.
import { createDefaultData, type DefaultDataLabels } from '../../tools/InternalData.ts';
import { createDiagramByDataSource, DEFAULT_CHART_TEMPLATE } from '../template/ChartTypeManager.ts';
import { ChartModel } from './ChartModel.ts';

export function insertDefaultChart(rLabels?: DefaultDataLabels): ChartModel {
  const m = new ChartModel();
  // the values of the diagram's own axes, legend and wall stay; the series are the template's
  m.mxDiagram = createDiagramByDataSource(DEFAULT_CHART_TEMPLATE, createDefaultData(rLabels));
  return m;
}
