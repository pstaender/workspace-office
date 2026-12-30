// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/export/chartexport.cxx reduced
// ChartExport: a chart model as an OOXML chart part (c:chartSpace): the title (or
// c:autoTitleDeleted), the plot area with one type group (exportBarChart, exportLineChart,
// exportAreaChart, exportPieChart, exportDoughnutChart, exportScatterChart) and its series
// (exportSeries: name, colour, line, marker, data points, data labels, categories, values or X
// and Y values, each as a reference with its cache), the category and value axes (exportAxes:
// deletion, scaling, grids, title, text size, line), the wall, the legend, the hidden cells option
// and the page. References are the document's (Excel A1 with the sheet), else the cached values
// are written as literals.
// Reduced: no manual layout, rich text, number formats of the axes (linked to the source), 3D,
// trendlines, error bars, data tables or custom label texts; the elements are written in the
// order of the schema, with Excel's defaults for what the model does not have.
import { escapeXml } from '../../../xmloff/source/core/xmlparse.ts';
import {
  CHART2_SERVICE_NAME_CHARTTYPE_AREA, CHART2_SERVICE_NAME_CHARTTYPE_LINE, CHART2_SERVICE_NAME_CHARTTYPE_PIE, CHART2_SERVICE_NAME_CHARTTYPE_SCATTER,
  type Axis, type ChartLine, type ChartModel, type Title, type XDataSequence,
} from '../../../chart2/source/model/main/ChartModel.ts';
import { CachedDataSequence, FormatValue } from '../../../chart2/source/tools/InternalDataProvider.ts';

/** The content type of a chart part. */
export const CHART_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';

/** chart2's standard symbols as OOXML markers (lcl_getSymbolName's mapping, reduced to OOXML's set). */
const SYMBOLS = ['square', 'diamond', 'triangle', 'triangle', 'triangle', 'triangle', 'diamond', 'diamond', 'circle', 'star', 'x', 'plus', 'star', 'dash', 'dash'];

const hex = (c: string) => c.replace('#', '').toUpperCase();
const emu = (n: number) => Math.round(n * 360);

/** ChartExport::exportChartSpace: the chart part; `fnRef` gives a sequence's reference ("Sheet1!$B$2:$B$5"), or null. */
export function ExportChartSpace(m: ChartModel, fnRef: (q: XDataSequence) => string | null): string {
  const d = m.mxDiagram;
  const bPie = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_PIE;
  const bXY = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;
  const bLineType = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_LINE;
  const bArea = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_AREA;
  const bBar = !bPie && !bXY && !bLineType && !bArea;

  const solid = (c: string) => `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>`;
  const lnXml = (l: ChartLine | null) => (l ? `<a:ln w="${emu(l.mnWidth || 26)}">${solid(l.maColor)}</a:ln>` : '<a:ln><a:noFill/></a:ln>');
  /** A run property element with the texts' colour, when it is not automatic. */
  const rPr = (sElement: string, sAttrs: string) => (m.maTextColor ? `<${sElement} ${sAttrs}>${solid(m.maTextColor)}</${sElement}>` : `<${sElement} ${sAttrs}/>`);
  const txPr = (pt: number, bBold = false) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${rPr('a:defRPr', `sz="${Math.round(pt * 100)}" b="${bBold ? 1 : 0}"`)}</a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  const title = (t: Title) => `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/>${t.maText.split('\n').map((l) => `<a:p><a:pPr>${rPr('a:defRPr', `sz="${Math.round(t.mfCharHeight * 100)}" b="${t.mbBold ? 1 : 0}"`)}</a:pPr><a:r>${rPr('a:rPr', `lang="en-US" sz="${Math.round(t.mfCharHeight * 100)}" b="${t.mbBold ? 1 : 0}"`)}<a:t>${escapeXml(l)}</a:t></a:r></a:p>`).join('')}</c:rich></c:tx><c:overlay val="0"/></c:title>`;

  /** A data source: the reference with its cache, else the cache as a literal (exportDataSeq). */
  const source = (q: XDataSequence | null | undefined, bNum: boolean): string => {
    if (!q) return '';
    const sRef = fnRef(q);
    const pts = bNum
      ? q.getNumericalData().map((v, i) => (Number.isNaN(v) ? '' : `<c:pt idx="${i}"><c:v>${FormatValue(v)}</c:v></c:pt>`)).join('')
      : q.getTextualData().map((v, i) => `<c:pt idx="${i}"><c:v>${escapeXml(v)}</c:v></c:pt>`).join('');
    const n = bNum ? q.getNumericalData().length : q.getTextualData().length;
    const cache = `${bNum ? `<c:formatCode>${escapeXml(q instanceof CachedDataSequence ? q.getNumberFormatByIndex() : 'General')}</c:formatCode>` : ''}<c:ptCount val="${n}"/>${pts}`;
    if (sRef) return bNum ? `<c:numRef><c:f>${escapeXml(sRef)}</c:f><c:numCache>${cache}</c:numCache></c:numRef>` : `<c:strRef><c:f>${escapeXml(sRef)}</c:f><c:strCache>${cache}</c:strCache></c:strRef>`;
    return bNum ? `<c:numLit>${cache}</c:numLit>` : `<c:strLit>${cache}</c:strLit>`;
  };
  /** Whether a sequence holds numbers (categories that are all numbers are written as numbers). */
  const isNum = (q: XDataSequence) => { const v = q.getNumericalData(); return v.length > 0 && v.every((x) => !Number.isNaN(x)); };

  // the series
  let sSeries = '';
  d.maSeries.forEach((s, i) => {
    const q = s.GetSequence('values-y');
    let x = `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>`;
    if (q?.mxLabel) {
      const sRef = fnRef(q.mxLabel);
      x += sRef ? `<c:tx>${source(q.mxLabel, false)}</c:tx>` : `<c:tx><c:v>${escapeXml(q.mxLabel.getTextualData().join(' '))}</c:v></c:tx>`;
    }
    if (bLineType || bXY) {
      x += `<c:spPr>${s.mbLines ? `<a:ln w="${emu(s.mnLineWidth || 26)}" cap="rnd">${solid(s.maColor)}<a:round/></a:ln>` : '<a:ln><a:noFill/></a:ln>'}</c:spPr>`;
      x += s.maSymbol.meStyle === 'none' ? '<c:marker><c:symbol val="none"/></c:marker>'
        : `<c:marker><c:symbol val="${SYMBOLS[s.maSymbol.mnStandardSymbol % SYMBOLS.length]}"/><c:size val="${Math.max(2, Math.min(72, Math.round((s.maSymbol.mnSize * 72) / 2540)))}"/><c:spPr>${solid(s.maColor)}<a:ln>${solid(s.maColor)}</a:ln></c:spPr></c:marker>`;
    } else x += `<c:spPr>${solid(s.maColor)}<a:ln><a:noFill/></a:ln></c:spPr>`;
    if (bBar) x += '<c:invertIfNegative val="0"/>';
    for (const [n, c] of [...s.maPointColors].sort((a, b) => a[0] - b[0])) {
      x += `<c:dPt><c:idx val="${n}"/>${bBar ? '<c:invertIfNegative val="0"/>' : ''}${bPie ? '<c:bubble3D val="0"/>' : ''}<c:spPr>${bLineType || bXY ? `<a:ln>${solid(c)}</a:ln>` : `${solid(c)}<a:ln><a:noFill/></a:ln>`}</c:spPr></c:dPt>`;
    }
    if (s.mbShowNumber || s.mbShowPercent || s.mbShowCategory) {
      x += `<c:dLbls><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:showLegendKey val="0"/><c:showVal val="${s.mbShowNumber ? 1 : 0}"/><c:showCatName val="${s.mbShowCategory ? 1 : 0}"/><c:showSerName val="0"/><c:showPercent val="${s.mbShowPercent ? 1 : 0}"/><c:showBubbleSize val="0"/></c:dLbls>`;
    }
    if (bXY) {
      const xX = s.GetSequence('values-x')?.mxValues;
      if (xX) x += `<c:xVal>${source(xX, isNum(xX))}</c:xVal>`;
      x += `<c:yVal>${source(q?.mxValues, true)}</c:yVal><c:smooth val="0"/>`;
    } else {
      if (d.mxCategories) x += `<c:cat>${source(d.mxCategories, isNum(d.mxCategories))}</c:cat>`;
      x += `<c:val>${source(q?.mxValues, true)}</c:val>`;
      if (bLineType) x += '<c:smooth val="0"/>';
    }
    sSeries += `${x}</c:ser>`;
  });

  // the type group
  const grouping = d.meStacking === 'stacked' ? 'stacked' : d.meStacking === 'percent' ? 'percentStacked' : bBar ? 'clustered' : 'standard';
  const axIds = '<c:axId val="100000001"/><c:axId val="100000002"/>';
  let sGroup: string;
  if (bBar) sGroup = `<c:barChart><c:barDir val="${d.mbSwapXAndY ? 'bar' : 'col'}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${sSeries}<c:gapWidth val="${d.mnGapWidth}"/>${d.mnOverlap || d.meStacking !== 'none' ? `<c:overlap val="${d.meStacking !== 'none' ? 100 : d.mnOverlap}"/>` : ''}${axIds}</c:barChart>`;
  else if (bLineType) sGroup = `<c:lineChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${sSeries}<c:marker val="1"/>${axIds}</c:lineChart>`;
  else if (bArea) sGroup = `<c:areaChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${sSeries}${axIds}</c:areaChart>`;
  else if (bXY) sGroup = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${sSeries}${axIds}</c:scatterChart>`;
  else {
    // chart2's starting angle runs counter-clockwise from 3 o'clock, OOXML's clockwise from 12 o'clock
    const nAngle = ((90 - d.mnStartingAngle) % 360 + 360) % 360;
    sGroup = d.mbUseRings
      ? `<c:doughnutChart><c:varyColors val="${d.mbVaryColorsByPoint ? 1 : 0}"/>${sSeries}<c:firstSliceAng val="${nAngle}"/><c:holeSize val="50"/></c:doughnutChart>`
      : `<c:pieChart><c:varyColors val="${d.mbVaryColorsByPoint ? 1 : 0}"/>${sSeries}<c:firstSliceAng val="${nAngle}"/></c:pieChart>`;
  }

  // the axes (exportAxis)
  const axis = (ax: Axis, sKind: 'catAx' | 'valAx', nId: number, nCross: number, sPos: string, sTail: string) => {
    const sc = ax.maScale;
    const scaling = `<c:scaling>${sc.Logarithmic ? '<c:logBase val="10"/>' : ''}<c:orientation val="${sc.Reverse ? 'maxMin' : 'minMax'}"/>${sc.Maximum !== undefined ? `<c:max val="${sc.Maximum}"/>` : ''}${sc.Minimum !== undefined ? `<c:min val="${sc.Minimum}"/>` : ''}</c:scaling>`;
    const grid = (b: boolean, sName: string) => (b ? `<c:${sName}><c:spPr>${lnXml({ maColor: ax.maGridColor, mnWidth: 0 })}</c:spPr></c:${sName}>` : '');
    const nf = ax.maNumberFormat ? `<c:numFmt formatCode="${escapeXml(ax.maNumberFormat)}" sourceLinked="0"/>` : '<c:numFmt formatCode="General" sourceLinked="1"/>';
    return `<c:${sKind}><c:axId val="${nId}"/>${scaling}<c:delete val="${ax.mbShow ? 0 : 1}"/><c:axPos val="${sPos}"/>${grid(ax.mbMajorGrid, 'majorGridlines')}${grid(ax.mbMinorGrid, 'minorGridlines')}${ax.mxTitle ? title(ax.mxTitle) : ''}${nf}<c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr>${lnXml(ax.mbShowLine ? ax.maLine : null)}</c:spPr>${txPr(ax.mfCharHeight)}<c:crossAx val="${nCross}"/><c:crosses val="autoZero"/>${sTail}</c:${sKind}>`;
  };
  let sAxes = '';
  if (!bPie) {
    const sCatPos = d.mbSwapXAndY ? 'l' : 'b', sValPos = d.mbSwapXAndY ? 'b' : 'l';
    const unit = d.maYAxis.maScale.Distance !== undefined ? `<c:majorUnit val="${d.maYAxis.maScale.Distance}"/>` : '';
    const xunit = d.maXAxis.maScale.Distance !== undefined ? `<c:majorUnit val="${d.maXAxis.maScale.Distance}"/>` : '';
    sAxes = bXY
      ? axis(d.maXAxis, 'valAx', 100000001, 100000002, 'b', `<c:crossBetween val="midCat"/>${xunit}`) + axis(d.maYAxis, 'valAx', 100000002, 100000001, 'l', `<c:crossBetween val="midCat"/>${unit}`)
      : axis(d.maXAxis, 'catAx', 100000001, 100000002, sCatPos, '<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/>')
        + axis(d.maYAxis, 'valAx', 100000002, 100000001, sValPos, `<c:crossBetween val="${bArea ? 'midCat' : 'between'}"/>${unit}`);
  }
  const sWall = bPie ? '' : `<c:spPr>${d.maWallFill ? solid(d.maWallFill) : '<a:noFill/>'}${lnXml(d.maWallLine)}</c:spPr>`;

  let s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">';
  s += '<c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart>';
  s += m.mxTitle ? `${title(m.mxTitle)}<c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
  s += `<c:plotArea><c:layout/>${sGroup}${sAxes}${sWall}</c:plotArea>`;
  const l = d.mxLegend;
  if (l?.mbShow) s += `<c:legend><c:legendPos val="${l.mePosition === 'start' ? 'l' : l.mePosition === 'top' ? 't' : l.mePosition === 'bottom' ? 'b' : 'r'}"/><c:overlay val="0"/>${txPr(l.mfCharHeight)}</c:legend>`;
  s += `<c:plotVisOnly val="${m.mbIncludeHiddenCells ? 0 : 1}"/><c:dispBlanksAs val="gap"/></c:chart>`;
  s += `<c:spPr>${m.maPageFill ? solid(m.maPageFill) : '<a:noFill/>'}${lnXml(m.maPageLine)}</c:spPr>`;
  if (m.maTextColor) s += txPr(10);
  return `${s}</c:chartSpace>`;
}
