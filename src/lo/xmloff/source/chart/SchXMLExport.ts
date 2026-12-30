// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/chart/SchXMLExport.cxx reduced
// @upstream xmloff/source/chart/SchXMLAutoStylePoolP.cxx reduced
// The export of a chart model as an ODF chart document (SchXMLExportHelper_Impl::parseDocument):
// chart:chart with its class, the main title and subtitle, the legend, the plot area with its
// data range (table:cell-range-address, chart:data-source-has-labels), the X and Y axes with their
// titles, grids, scales and categories, the series with their ranges, styles and attributed data
// points, the wall and floor, and the local table caching the data (exportTable), whose ranges
// the series of a chart without a data provider use. The styles are automatic chart styles
// written as LibreOffice writes them.
// Reduced: no element positions (the automatic layout is written), no number styles (the axes
// and labels link to the source format), no rich text, no 3D, stock or secondary axis properties,
// and no replacement image of the object.
import { escapeXml } from '../core/xmlparse.ts';
import {
  CHART2_SERVICE_NAME_CHARTTYPE_AREA, CHART2_SERVICE_NAME_CHARTTYPE_LINE, CHART2_SERVICE_NAME_CHARTTYPE_PIE, CHART2_SERVICE_NAME_CHARTTYPE_SCATTER,
  type Axis, type ChartLine, type ChartModel, type Title, type XDataSequence,
} from '../../../chart2/source/model/main/ChartModel.ts';
import { FormatValue } from '../../../chart2/source/tools/InternalDataProvider.ts';
import { getColorByIndex } from '../../../chart2/source/tools/ConfigColorScheme.ts';
import { SYMBOL_NAMES } from './SchXMLImport.ts';

/** The document's data provider as the export uses it (XRangeXMLConversion). */
export interface SchXMLRangeConversion { convertRangeToXML(sRange: string): string }

export const CHART_NAMESPACES = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:chart="urn:oasis:names:tc:opendocument:xmlns:chart:1.0" xmlns:dr3d="urn:oasis:names:tc:opendocument:xmlns:dr3d:1.0" xmlns:chartooo="http://openoffice.org/2010/chart" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"';

/** The media type of a chart object (manifest entry of "Object N/"). */
export const CHART_MEDIA_TYPE = 'application/vnd.oasis.opendocument.chart';

const cm = (n: number) => `${Math.round(n) / 1000}cm`;

/** A column's letters (local table addresses). */
function ColName(n: number): string { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

/** The chart as office:automatic-styles and office:body (the parts of content.xml and of a flat object). */
export function ExportChart(m: ChartModel, pConv: SchXMLRangeConversion | null): { sAutoStyles: string; sBody: string } {
  const aStyles: string[] = [];
  const style = (sProps: string): string => {
    const n = `ch${aStyles.length + 1}`;
    aStyles.push(`<style:style style:name="${n}" style:family="chart">${sProps}</style:style>`);
    return n;
  };
  const fill = (c: string | null) => (c ? `draw:fill="solid" draw:fill-color="${c}"` : 'draw:fill="none"');
  const line = (l: ChartLine | null) => (l ? `draw:stroke="solid" svg:stroke-color="${l.maColor}"${l.mnWidth ? ` svg:stroke-width="${cm(l.mnWidth)}"` : ''}` : 'draw:stroke="none"');
  const text = (pt: number, bBold = false) => `<style:text-properties fo:font-size="${pt}pt" style:font-size-asian="${pt}pt" style:font-size-complex="${pt}pt"${m.maTextColor ? ` fo:color="${m.maTextColor}"` : ''}${bBold ? ' fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"' : ''}/>`;
  const title = (sElement: string, t: Title | null) => (t ? `<${sElement} chart:style-name="${style(text(t.mfCharHeight, t.mbBold))}">${t.maText.split('\n').map((l) => `<text:p>${escapeXml(l)}</text:p>`).join('')}</${sElement}>` : '');

  const d = m.mxDiagram;
  const bPie = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_PIE;
  const bXY = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;
  const bLine = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_LINE || bXY;
  const sClass = bPie ? (d.mbUseRings ? 'ring' : 'circle') : bXY ? 'scatter' : d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_LINE ? 'line' : d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_AREA ? 'area' : 'bar';

  // the local table (exportTable): the categories (or X values) in the first column, a series per column, their labels in the first row
  const xFirst = bXY ? d.maSeries[0]?.GetSequence('values-x')?.mxValues ?? d.mxCategories : d.mxCategories;
  const aColumns: { label: XDataSequence | null; values: XDataSequence | null }[] = d.maSeries.map((s) => {
    const q = s.GetSequence('values-y');
    return { label: q?.mxLabel ?? null, values: q?.mxValues ?? null };
  });
  // the X values of series with their own ones, in columns behind the series'
  const aOwnX = new Map<XDataSequence, number>();
  if (bXY) for (const s of d.maSeries) { const x = s.GetSequence('values-x')?.mxValues; if (x && x !== xFirst && !aOwnX.has(x)) { aOwnX.set(x, aColumns.length + 1); aColumns.push({ label: null, values: x }); } }
  const aFirst = xFirst ? (bXY ? xFirst.getNumericalData().map((v, i) => (Number.isNaN(v) ? xFirst.getTextualData()[i] ?? '' : v)) : xFirst.getTextualData()) : [];
  const aData = aColumns.map((c) => c.values?.getNumericalData() ?? []);
  const nRows = Math.max(aFirst.length, ...aData.map((v) => v.length), 0);
  /** A sequence's range: the provider's in ODF, else the local table's. */
  const range = (q: XDataSequence | null | undefined, sLocal: string): string => {
    const sRepr = q?.getSourceRangeRepresentation();
    if (sRepr && pConv) { try { const s = pConv.convertRangeToXML(sRepr); if (s) return s; } catch { /* the local table */ } }
    return sLocal;
  };
  const localCol = (nCol: number) => `local-table.$${ColName(nCol)}$2:.$${ColName(nCol)}$${nRows + 1}`;

  // the page (chart:chart's style)
  const sChartStyle = style(`<style:graphic-properties ${line(m.maPageLine)} ${fill(m.maPageFill)}/>`);
  let sBody = `<chart:chart svg:width="${cm(m.maVisualAreaSize.Width)}" svg:height="${cm(m.maVisualAreaSize.Height)}" xlink:href=".." xlink:type="simple" chart:class="chart:${sClass}" chart:style-name="${sChartStyle}">`;
  sBody += title('chart:title', m.mxTitle) + title('chart:subtitle', m.mxSubTitle);
  if (d.mxLegend?.mbShow) {
    const l = d.mxLegend;
    sBody += `<chart:legend chart:legend-position="${l.mePosition}" style:legend-expansion="${l.mePosition === 'top' || l.mePosition === 'bottom' ? 'wide' : 'high'}" chart:style-name="${style(`<style:chart-properties chart:auto-position="true"/><style:graphic-properties draw:stroke="none" draw:fill="none"/>${text(l.mfCharHeight)}`)}"/>`;
  }

  // the plot area: the chart type's options and the data's range
  const plotProps = [
    `chart:include-hidden-cells="${m.mbIncludeHiddenCells}"`, 'chart:auto-position="true"', 'chart:auto-size="true"', 'chart:treat-empty-cells="leave-gap"', 'chart:right-angled-axes="true"',
    d.mbSwapXAndY ? 'chart:vertical="true"' : '', d.meStacking === 'stacked' ? 'chart:stacked="true"' : '', d.meStacking === 'percent' ? 'chart:percentage="true"' : '',
    !bPie && !bXY && !bLine ? `chart:gap-width="${d.mnGapWidth}" chart:overlap="${d.mnOverlap}"` : '',
    bPie ? `chart:angle-offset="${d.mnStartingAngle}"` : '', bXY ? `chart:lines="${d.maSeries.some((s) => s.mbLines)}"` : '',
  ].filter(Boolean).join(' ');
  const args = m.maArguments;
  let sPlot = `<chart:plot-area chart:style-name="${style(`<style:chart-properties ${plotProps}/>`)}"`;
  if (args && pConv) {
    let sXML = '';
    try { sXML = pConv.convertRangeToXML(args.CellRangeRepresentation); } catch { sXML = ''; }
    const bColumns = args.DataRowSource === 'columns';
    const bRow = bColumns ? args.FirstCellAsLabel : args.HasCategories, bCol = bColumns ? args.HasCategories : args.FirstCellAsLabel;
    if (sXML) sPlot += ` table:cell-range-address="${escapeXml(sXML)}" chart:data-source-has-labels="${bRow && bCol ? 'both' : bRow ? 'row' : bCol ? 'column' : 'none'}"`;
    if (!bColumns) sPlot += ' chart:series-source="rows"';
  }
  sPlot += '>';
  if (!bPie) {
    const axis = (ax: Axis, sDim: 'x' | 'y', sInner: string) => {
      const sc = ax.maScale;
      const props = [`chart:display-label="${ax.mbShow}"`, `chart:logarithmic="${!!sc.Logarithmic}"`, `chart:reverse-direction="${!!sc.Reverse}"`, 'text:line-break="false"',
        sc.Minimum !== undefined ? `chart:minimum="${sc.Minimum}"` : '', sc.Maximum !== undefined ? `chart:maximum="${sc.Maximum}"` : '',
        sc.Distance !== undefined ? `chart:interval-major="${sc.Distance}"` : '', sc.Origin !== undefined ? `chart:origin="${sc.Origin}"` : '', 'chart:link-data-style-to-source="true"'].filter(Boolean).join(' ');
      const s = style(`<style:chart-properties ${props}/><style:graphic-properties ${ax.mbShow && ax.mbShowLine ? line(ax.maLine) : 'draw:stroke="none"'}/>${text(ax.mfCharHeight)}`);
      const grid = (b: boolean, sKind: string) => (b ? `<chart:grid chart:style-name="${style(`<style:graphic-properties svg:stroke-color="${ax.maGridColor}"/>`)}" chart:class="${sKind}"/>` : '');
      return `<chart:axis chart:dimension="${sDim}" chart:name="primary-${sDim}" chart:style-name="${s}">${title('chart:title', ax.mxTitle)}${sInner}${grid(ax.mbMajorGrid, 'major')}${grid(ax.mbMinorGrid, 'minor')}</chart:axis>`;
    };
    sPlot += axis(d.maXAxis, 'x', !bXY && d.mxCategories ? `<chart:categories table:cell-range-address="${escapeXml(range(d.mxCategories, localCol(0)))}"/>` : '');
    sPlot += axis(d.maYAxis, 'y', '');
  } else if (d.mxCategories) {
    // a pie keeps its categories on the (invisible) X axis
    sPlot += `<chart:axis chart:dimension="x" chart:name="primary-x" chart:style-name="${style('<style:chart-properties chart:display-label="false"/><style:graphic-properties draw:stroke="none"/>')}"><chart:categories table:cell-range-address="${escapeXml(range(d.mxCategories, localCol(0)))}"/></chart:axis>`;
  }
  d.maSeries.forEach((s, i) => {
    const q = s.GetSequence('values-y');
    const props: string[] = [];
    if (bLine) {
      props.push(s.maSymbol.meStyle === 'none' ? 'chart:symbol-type="none"' : `chart:symbol-type="named-symbol" chart:symbol-name="${SYMBOL_NAMES[s.maSymbol.mnStandardSymbol % SYMBOL_NAMES.length]}" chart:symbol-width="${cm(s.maSymbol.mnSize)}" chart:symbol-height="${cm(s.maSymbol.mnSize)}"`);
    }
    const sNumber = s.mbShowNumber && s.mbShowPercent ? 'value-and-percentage' : s.mbShowNumber ? 'value' : s.mbShowPercent ? 'percentage' : '';
    if (sNumber) props.push(`chart:data-label-number="${sNumber}"`);
    if (s.mbShowCategory) props.push('chart:data-label-text="true"');
    props.push('chart:link-data-style-to-source="true"');
    const g = bLine ? `${s.mbLines ? `draw:stroke="solid" svg:stroke-color="${s.maColor}" svg:stroke-width="${cm(s.mnLineWidth)}"` : `draw:stroke="none" svg:stroke-color="${s.maColor}"`} draw:fill-color="${s.maColor}"` : `draw:stroke="none" draw:fill-color="${s.maColor}"`;
    const sStyle = style(`<style:chart-properties ${props.join(' ')}/><style:graphic-properties ${g}/>${text(10)}`);
    let sSeries = `<chart:series chart:style-name="${sStyle}" chart:values-cell-range-address="${escapeXml(range(q?.mxValues, localCol(i + 1)))}"`;
    if (q?.mxLabel) sSeries += ` chart:label-cell-address="${escapeXml(range(q.mxLabel, `local-table.$${ColName(i + 1)}$1`))}"`;
    sSeries += ` chart:class="chart:${sClass}">`;
    const x = s.GetSequence('values-x');
    if (bXY && x?.mxValues) sSeries += `<chart:domain table:cell-range-address="${escapeXml(range(x.mxValues, localCol(aOwnX.get(x.mxValues) ?? 0)))}"/>`;
    // the data points: those with their own colour get a style, the others are repeated
    const nPoints = q?.mxValues?.getNumericalData().length ?? 0;
    const aPointStyles = new Map<string, string>();
    let nRun = 0;
    const flush = () => { if (nRun) { sSeries += `<chart:data-point${nRun > 1 ? ` chart:repeated="${nRun}"` : ''}/>`; nRun = 0; } };
    for (let p = 0; p < nPoints; p++) {
      const c = s.maPointColors.get(p) ?? (d.mbVaryColorsByPoint && bPie ? null : undefined);
      if (c === undefined) { nRun++; continue; }
      flush();
      const sColor = c ?? getColorByIndex(p);
      let sp = aPointStyles.get(sColor);
      if (!sp) { sp = style(`<style:graphic-properties draw:stroke="none" draw:fill-color="${sColor}"/>`); aPointStyles.set(sColor, sp); }
      sSeries += `<chart:data-point chart:style-name="${sp}"/>`;
    }
    flush();
    sPlot += `${sSeries}</chart:series>`;
  });
  if (!bPie) sPlot += `<chart:wall chart:style-name="${style(`<style:graphic-properties ${line(d.maWallLine)} ${fill(d.maWallFill)}/>`)}"/><chart:floor chart:style-name="${style('<style:graphic-properties draw:fill="none"/>')}"/>`;
  sBody += `${sPlot}</chart:plot-area>`;

  // exportTable
  const cell = (v: number | string | undefined) => (typeof v === 'number' && !Number.isNaN(v)
    ? `<table:table-cell office:value-type="float" office:value="${v}"><text:p>${FormatValue(v)}</text:p></table:table-cell>`
    : typeof v === 'string' && v !== '' ? `<table:table-cell office:value-type="string"><text:p>${escapeXml(v)}</text:p></table:table-cell>` : '<table:table-cell><text:p/></table:table-cell>');
  let sTable = '<table:table table:name="local-table"><table:table-header-columns><table:table-column/></table:table-header-columns>';
  sTable += `<table:table-columns><table:table-column${aColumns.length > 1 ? ` table:number-columns-repeated="${aColumns.length}"` : ''}/></table:table-columns>`;
  sTable += `<table:table-header-rows><table:table-row>${cell('')}${aColumns.map((c, i) => cell(c.label?.getTextualData().join(' ') || `Column ${ColName(i)}`)).join('')}</table:table-row></table:table-header-rows><table:table-rows>`;
  for (let r = 0; r < nRows; r++) sTable += `<table:table-row>${cell(aFirst[r] ?? '')}${aData.map((v) => cell(v[r])).join('')}</table:table-row>`;
  sTable += '</table:table-rows></table:table>';
  sBody += `${sTable}</chart:chart>`;
  return { sAutoStyles: aStyles.join(''), sBody: `<office:body><office:chart>${sBody}</office:chart></office:body>` };
}

/** The streams of an embedded chart object ("Object N/content.xml", "Object N/styles.xml"). */
export function ExportChartStreams(m: ChartModel, pConv: SchXMLRangeConversion | null): { content: string; styles: string } {
  const head = '<?xml version="1.0" encoding="UTF-8"?>';
  const { sAutoStyles, sBody } = ExportChart(m, pConv);
  return {
    content: `${head}<office:document-content ${CHART_NAMESPACES} office:version="1.3"><office:automatic-styles>${sAutoStyles}</office:automatic-styles>${sBody}</office:document-content>`,
    styles: `${head}<office:document-styles ${CHART_NAMESPACES} office:version="1.3"><office:styles/></office:document-styles>`,
  };
}

/** The chart as the office:document inside draw:object (a flat file's embedded object). */
export function ExportChartFlat(m: ChartModel, pConv: SchXMLRangeConversion | null): string {
  const { sAutoStyles, sBody } = ExportChart(m, pConv);
  return `<office:document office:mimetype="${CHART_MEDIA_TYPE}" office:version="1.3"><office:automatic-styles>${sAutoStyles}</office:automatic-styles>${sBody}</office:document>`;
}
