// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/chart/chartspacefragment.cxx reduced
// @upstream oox/source/drawingml/graphicshapecontext.cxx reduced
// ChartGraphicDataContext and importing the chart part it names: a graphic frame's c:chart, by its
// relation, as a chart model. Reduced: the part is parsed to a tree, which chartspaceconverter.ts
// converts without a model of its own between; the chart's style, colour and theme override parts,
// its drawing (c:userShapes) and its embedded workbook are not read.
import { childElements, parseXml, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import type { ChartModel } from '../../../../chart2/source/model/main/ChartModel.ts';
import { findDeep, type ShapeImportContext } from '../shape.ts';
import { ImportChartSpace, type ChartConverterContext } from './chartspaceconverter.ts';

/** The chart of a graphic frame (a:graphicData with c:chart), null when it is not one or cannot be read. */
export function ImportGraphicFrameChart(rCxt: Pick<ShapeImportContext, 'rels' | 'bytes' | 'lost'> & ChartConverterContext, e: XmlElement): ChartModel | null {
  const gd = findDeep(e, 'graphicData');
  if (!/chart$/.test(gd?.attrs.get('uri') ?? '')) return null;
  const sId = childElements(gd!).find((k) => k.name.replace(/^.*:/, '') === 'chart')?.attrs.get('r:id');
  const rel = sId ? rCxt.rels.get(sId) : undefined;
  const data = rel && !rel.external ? rCxt.bytes(rel.target) : undefined;
  if (!data) return null;
  try { return ImportChartSpace(rCxt, parseXml(new TextDecoder().decode(data)), rCxt.lost); } catch { return null; }
}
