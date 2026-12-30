// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/chart/SchXMLImport.cxx reduced
// @upstream xmloff/source/chart/SchXMLChartContext.cxx reduced
// @upstream xmloff/source/chart/SchXMLPlotAreaContext.cxx reduced
// @upstream xmloff/source/chart/SchXMLSeries2Context.cxx reduced
// @upstream xmloff/source/chart/SchXMLAxisContext.cxx reduced
// @upstream xmloff/source/chart/SchXMLLegendContext.cxx reduced
// @upstream xmloff/source/chart/SchXMLTableContext.cxx reduced
// @upstream xmloff/source/chart/SchXMLTools.cxx partial
// The import of an ODF chart document (office:chart) into the chart model: the chart class
// (chart:class with the plot area's chart:vertical, chart:stacked, chart:percentage, chart:lines,
// chart:symbol-type), the main title and subtitle, the legend, the X and Y axes with their titles,
// grids, scales and categories, the series with their ranges, colours, lines, symbols, data
// labels and attributed data points, the wall and the page background. A series' ranges are
// resolved through the document's data provider (Calc's cells); ranges of the chart's own table
// ("local-table.$B$2:.$B$4"), and ranges the provider cannot resolve, take the values cached in
// the local table (SchXMLTableHelper::applyTableToInternalDataProvider and
// switchRangesFromOuterToInternalIfNecessary, through the svg:desc of the table's cells).
// Reduced: the properties are read straight from the automatic styles (no property mapper);
// positions and sizes of the elements are left to the automatic layout; secondary axes, 3D,
// stock, bubble and net charts (imported as column charts and reported), regression curves, error
// bars, number formats of the axes (the source's are used), rich text titles, data label
// placement and custom label texts are not read.
import { child, childElements, parseXml, type XmlElement } from '../core/xmlparse.ts';
import {
  Axis, ChartModel, Diagram, DataSeries, Legend, Title, CHART2_SERVICE_NAME_CHARTTYPE_AREA, CHART2_SERVICE_NAME_CHARTTYPE_COLUMN,
  CHART2_SERVICE_NAME_CHARTTYPE_LINE, CHART2_SERVICE_NAME_CHARTTYPE_PIE, CHART2_SERVICE_NAME_CHARTTYPE_SCATTER,
  type ChartDataArguments, type ChartLine, type LabeledDataSequence, type LegendPosition, type XDataSequence,
} from '../../../chart2/source/model/main/ChartModel.ts';
import { CachedDataSequence } from '../../../chart2/source/tools/InternalDataProvider.ts';
import { getColorByIndex } from '../../../chart2/source/tools/ConfigColorScheme.ts';

/** The document's data provider as the import uses it (XDataProvider with XRangeXMLConversion). */
export interface SchXMLDataProvider {
  /** convertRangeFromXML: an ODF range list as the provider's representation. */
  convertRangeFromXML(sXMLRange: string): string;
  /** createDataSequenceByRangeRepresentation, null when the range is not valid. */
  createDataSequenceByRangeRepresentation(sRange: string): XDataSequence | null;
}

/** The result of the import: the model and the content it could not keep. */
export interface SchXMLImportResult { pModel: ChartModel; aLost: string[] }

/** The names of SymbolStyle_STANDARD's symbols (chart:symbol-name, XMLSymbolTypePropertyHdl). */
export const SYMBOL_NAMES = ['square', 'diamond', 'arrow-down', 'arrow-up', 'arrow-right', 'arrow-left', 'bow-tie', 'hourglass', 'circle', 'star', 'x', 'plus', 'asterisk', 'horizontal-bar', 'vertical-bar'];

/** An ODF measure (as svg:width) in 1/100 mm. */
function Mm100(s: string | undefined): number | undefined {
  const m = /^\s*(-?[\d.]+(?:e-?\d+)?)\s*(mm|cm|in|inch|pt|pc|px)?\s*$/i.exec(s ?? '');
  if (!m) return undefined;
  const f: Record<string, number> = { mm: 100, cm: 1000, in: 2540, inch: 2540, pt: 2540 / 72, pc: 2540 / 6, px: 2540 / 96 };
  return Math.round(parseFloat(m[1]!) * (f[(m[2] ?? 'cm').toLowerCase()] ?? 1000));
}

/** The text of an element (its text:p paragraphs, one line each). */
function TextOf(e: XmlElement): string {
  const flat = (n: XmlElement): string => n.children.map((c) => (typeof c === 'string' ? c : c.name === 'text:s' ? ' '.repeat(Number(c.attrs.get('text:c') ?? 1)) : c.name === 'text:line-break' ? '\n' : c.name === 'text:tab' ? '\t' : flat(c))).join('');
  return childElements(e).filter((p) => p.name === 'text:p').map(flat).join('\n');
}

/** The chart's styles: one property of a style (graphic, chart or text properties), through its parents. */
class StyleTable {
  private readonly maStyles = new Map<string, XmlElement>();
  constructor(aRoots: (XmlElement | undefined)[]) {
    for (const r of aRoots) {
      for (const sName of ['office:automatic-styles', 'office:styles']) {
        const st = child(r, sName);
        if (st) for (const s of childElements(st)) if (s.name === 'style:style' && s.attrs.get('style:name')) this.maStyles.set(s.attrs.get('style:name')!, s);
      }
    }
  }
  Get(sStyle: string | undefined, sKey: string): string | undefined {
    for (let n = 0, s = sStyle; s && n < 20; n++) {
      const e = this.maStyles.get(s);
      if (!e) return undefined;
      for (const p of childElements(e)) { const v = p.attrs.get(sKey); if (v !== undefined) return v; }
      s = e.attrs.get('style:parent-style-name');
    }
    return undefined;
  }
}

/** SchXMLTableContext: the cached cells of the chart's local table (header row and column included). */
class LocalTable {
  readonly maCells: (number | string | null)[][] = [];
  /** The cells of a range description (svg:desc of a cell's draw:g): the first cell of the cached values. */
  readonly maDescs = new Map<string, { nRow: number; nCol: number }>();
  constructor(pTable: XmlElement | undefined) {
    if (!pTable) return;
    const rows = (e: XmlElement): void => {
      for (const k of childElements(e)) {
        if (k.name === 'table:table-row') {
          const nRepeat = Math.min(Number(k.attrs.get('table:number-rows-repeated') ?? 1), 10000);
          for (let r = 0; r < nRepeat; r++) {
            const aRow: (number | string | null)[] = [];
            const nRow = this.maCells.length;
            for (const c of childElements(k)) {
              if (c.name !== 'table:table-cell' && c.name !== 'table:covered-table-cell') continue;
              const nCols = Math.min(Number(c.attrs.get('table:number-columns-repeated') ?? 1), 1000);
              const t = c.attrs.get('office:value-type');
              const v = t === 'float' || t === 'percentage' || t === 'currency' ? Number(c.attrs.get('office:value')) : t ? TextOf(c) : null;
              const desc = childElements(c).find((g) => g.name === 'draw:g');
              const pDesc = desc ? child(desc, 'svg:desc') : undefined;
              const sDesc = pDesc ? pDesc.children.filter((t): t is string => typeof t === 'string').join('') : '';
              if (sDesc && r === 0) for (const s of sDesc.split(/\s+/)) if (s) this.maDescs.set(s, { nRow, nCol: aRow.length });
              for (let i = 0; i < nCols; i++) aRow.push(v);
            }
            this.maCells.push(aRow);
          }
        } else if (k.name === 'table:table-header-rows' || k.name === 'table:table-rows' || k.name === 'table:table-row-group') rows(k);
      }
    };
    rows(pTable);
  }
  /** A cell range of the table ("local-table.$B$2:.$B$4"), in order (down a column, then the next). */
  Range(sRange: string): (number | string)[] | null {
    const m = /^(?:'?local-table'?)?\.\$?([A-Z]+)\$?(\d+)(?::(?:'?local-table'?)?\.?\$?([A-Z]+)\$?(\d+))?$/.exec(sRange.trim());
    if (!m) return null;
    const col = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const c1 = col(m[1]!), r1 = Number(m[2]) - 1, c2 = m[3] ? col(m[3]) : c1, r2 = m[4] ? Number(m[4]) - 1 : r1;
    const out: (number | string)[] = [];
    for (let c = c1; c <= c2; c++) for (let r = r1; r <= r2; r++) { const v = this.maCells[r]?.[c]; out.push(v ?? ''); }
    return out;
  }
  /** The cached values of a range of the document by its description: a label cell, or values down a column (across a row). */
  ByDesc(sXMLRange: string, bColumns: boolean, bLabel: boolean): (number | string)[] | null {
    const p = this.maDescs.get(sXMLRange.split(/\s+/)[0] ?? '');
    if (!p) return null;
    if (bLabel) return [this.maCells[p.nRow]?.[p.nCol] ?? ''];
    const out: (number | string)[] = [];
    if (bColumns) for (let r = p.nRow; r < this.maCells.length; r++) out.push(this.maCells[r]?.[p.nCol] ?? '');
    else for (let c = p.nCol; c < (this.maCells[p.nRow]?.length ?? 0); c++) out.push(this.maCells[p.nRow]?.[c] ?? '');
    return out;
  }
}

/** XMLLegendPositionPropertyHdl, with the corner positions of ODF 1.2 taken to their side. */
function LegendPositionOf(s: string | undefined): LegendPosition {
  switch (s) {
    case 'start': case 'top-start': case 'bottom-start': return 'start';
    case 'top': return 'top';
    case 'bottom': return 'bottom';
    default: return 'end';
  }
}

/**
 * SchXMLImport for a chart document: `pDocument` is office:document-content (or the office:document
 * of a flat file or of an embedded object), `pStyles` the chart's office:document-styles.
 */
export function ImportChart(pDocument: XmlElement, pStyles: XmlElement | undefined, pProvider: SchXMLDataProvider | null): SchXMLImportResult {
  const aLost = new Set<string>();
  const pModel = new ChartModel();
  const st = new StyleTable([pDocument, pStyles]);
  const pChart = child(child(child(pDocument, 'office:body'), 'office:chart'), 'chart:chart');
  if (!pChart) return { pModel, aLost: ['Charts'] };
  const a = (e: XmlElement, k: string) => e.attrs.get(k);

  // SchXMLChartContext::startFastElement
  const w = Mm100(a(pChart, 'svg:width')), h = Mm100(a(pChart, 'svg:height'));
  if (w && h) pModel.maVisualAreaSize = { Width: w, Height: h };
  const sChartStyle = a(pChart, 'chart:style-name');
  pModel.maPageFill = Fill(st, sChartStyle, '#ffffff');
  pModel.maPageLine = Line(st, sChartStyle, null);
  // (the texts of a chart with data of its own; Calc shows them in black)
  if (!pProvider) pModel.maTextColor = TextColor(st, pChart);
  const sClass = (a(pChart, 'chart:class') ?? 'chart:bar').replace(/^chart:/, '');

  const d = new Diagram();
  pModel.mxDiagram = d;
  d.maXAxis.mbShow = d.maYAxis.mbShow = false;
  d.maYAxis.mbMajorGrid = false;
  d.mxLegend = null;
  switch (sClass) {
    case 'line': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_LINE; break;
    case 'area': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_AREA; break;
    case 'circle': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_PIE; break;
    case 'ring': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_PIE; d.mbUseRings = true; break;
    case 'scatter': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_SCATTER; break;
    case 'bar': break;
    default: aLost.add('Chart types other than column, bar, pie, area, line and XY (shown as column charts)');
  }
  d.mbVaryColorsByPoint = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_PIE;

  const pTable = new LocalTable(childElements(pChart).find((e) => e.name === 'table:table'));
  const pPlotArea = child(pChart, 'chart:plot-area');
  const sPlotStyle = pPlotArea ? a(pPlotArea, 'chart:style-name') : undefined;
  const pp = (k: string) => st.Get(sPlotStyle, k);
  const bColumns = (pPlotArea ? a(pPlotArea, 'chart:series-source') : undefined) !== 'rows';

  /** A sequence of a range: the provider's cells, else the local table's cache. */
  const sequence = (sXMLRange: string | undefined, bLabel = false): XDataSequence | null => {
    if (!sXMLRange) return null;
    if (/^'?local-table'?\./.test(sXMLRange.trim()) || !pProvider) {
      const v = pTable.Range(sXMLRange) ?? pTable.ByDesc(sXMLRange, bColumns, bLabel);
      return v ? new CachedDataSequence(v) : null;
    }
    let p: XDataSequence | null = null;
    try { p = pProvider.createDataSequenceByRangeRepresentation(pProvider.convertRangeFromXML(sXMLRange)); } catch { p = null; }
    if (p) return p;
    const v = pTable.ByDesc(sXMLRange, bColumns, bLabel);
    return v ? new CachedDataSequence(v) : null;
  };

  for (const e of childElements(pChart)) {
    if (e.name === 'chart:title') pModel.mxTitle = ImportTitle(st, e, 13);
    else if (e.name === 'chart:subtitle') pModel.mxSubTitle = ImportTitle(st, e, 11);
    else if (e.name === 'chart:legend') {
      // SchXMLLegendContext
      const l = new Legend();
      l.mePosition = LegendPositionOf(a(e, 'chart:legend-position'));
      l.mfCharHeight = FontSize(st, a(e, 'chart:style-name')) ?? 10;
      d.mxLegend = l;
    }
  }

  if (pPlotArea) {
    // SchXMLPlotAreaContext: the chart type's options from the plot area's style
    if (d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_COLUMN && pp('chart:vertical') === 'true') d.mbSwapXAndY = true;
    if (pp('chart:percentage') === 'true') d.meStacking = 'percent';
    else if (pp('chart:stacked') === 'true') d.meStacking = 'stacked';
    if (d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_PIE || d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER) d.meStacking = 'none';
    const nGap = Number(pp('chart:gap-width')), nOverlap = Number(pp('chart:overlap')), nAngle = Number(pp('chart:angle-offset'));
    if (Number.isFinite(nGap) && pp('chart:gap-width') !== undefined) d.mnGapWidth = nGap;
    if (Number.isFinite(nOverlap) && pp('chart:overlap') !== undefined) d.mnOverlap = nOverlap;
    if (Number.isFinite(nAngle) && pp('chart:angle-offset') !== undefined) d.mnStartingAngle = nAngle;
    pModel.mbIncludeHiddenCells = pp('chart:include-hidden-cells') === 'true';
    if (pp('chart:three-dimensional') === 'true') aLost.add('3D charts (shown in 2D)');

    // the data's arguments (chart:data-source-has-labels: "row" the first row, "column" the first column)
    const sRange = a(pPlotArea, 'table:cell-range-address');
    if (sRange && pProvider) {
      const sLabels = a(pPlotArea, 'chart:data-source-has-labels') ?? 'none';
      const bRow = sLabels === 'row' || sLabels === 'both', bCol = sLabels === 'column' || sLabels === 'both';
      let sRepr = '';
      try { sRepr = pProvider.convertRangeFromXML(sRange); } catch { sRepr = ''; }
      if (sRepr) {
        const args: ChartDataArguments = { CellRangeRepresentation: sRepr, DataRowSource: bColumns ? 'columns' : 'rows', FirstCellAsLabel: bColumns ? bRow : bCol, HasCategories: bColumns ? bCol : bRow };
        pModel.maArguments = args;
      }
    }

    let nSeries = 0;
    let xDomain: LabeledDataSequence | null = null;
    for (const e of childElements(pPlotArea)) {
      switch (e.name) {
        case 'chart:axis': {
          // SchXMLAxisContext
          const sDim = a(e, 'chart:dimension');
          const sName = a(e, 'chart:name') ?? '';
          if (sDim !== 'x' && sDim !== 'y') break;
          if (sName.startsWith('secondary')) { aLost.add('Secondary axes'); break; }
          const ax = sDim === 'x' ? d.maXAxis : d.maYAxis;
          ImportAxis(st, e, ax);
          const pCat = child(e, 'chart:categories');
          if (pCat && sDim === 'x') d.mxCategories = sequence(a(pCat, 'table:cell-range-address'));
          break;
        }
        case 'chart:series': {
          // SchXMLSeries2Context
          const sSeriesClass = a(e, 'chart:class')?.replace(/^chart:/, '');
          if (sSeriesClass && sSeriesClass !== sClass) aLost.add('Combined chart types (shown as one type)');
          if (a(e, 'chart:attached-axis')?.startsWith('secondary')) aLost.add('Secondary axes');
          const sStyle = a(e, 'chart:style-name');
          const sp = (k: string) => st.Get(sStyle, k) ?? pp(k);
          const bLine = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_LINE || d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;
          const sColor = bLine ? st.Get(sStyle, 'svg:stroke-color') : st.Get(sStyle, 'draw:fill-color');
          const pSeries = new DataSeries(sColor ?? getColorByIndex(nSeries));
          pSeries.maSequences.push({ mxLabel: sequence(a(e, 'chart:label-cell-address'), true), mxValues: sequence(a(e, 'chart:values-cell-range-address')), meRole: 'values-y' });
          // the X values of an XY chart: the series' chart:domain, else the first series' (SchXMLSeries2Context's domain handling)
          const pDomain = childElements(e).find((k) => k.name === 'chart:domain');
          if (pDomain) xDomain = { mxLabel: null, mxValues: sequence(a(pDomain, 'table:cell-range-address')), meRole: 'values-x' };
          if (d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER && xDomain) pSeries.maSequences.push(xDomain);
          if (bLine) {
            const nWidth = Mm100(st.Get(sStyle, 'svg:stroke-width'));
            pSeries.mnLineWidth = nWidth !== undefined && nWidth > 0 ? nWidth : 80;
            pSeries.mbLines = st.Get(sStyle, 'draw:stroke') !== 'none' && !(d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER && pp('chart:lines') === 'false');
            const sSymbol = sp('chart:symbol-type');
            if (sSymbol === 'automatic') pSeries.maSymbol = { meStyle: 'standard', mnStandardSymbol: nSeries, mnSize: 250 };
            else if (sSymbol === 'named-symbol') pSeries.maSymbol = { meStyle: 'standard', mnStandardSymbol: Math.max(0, SYMBOL_NAMES.indexOf(sp('chart:symbol-name') ?? '')), mnSize: 250 };
            const nSize = Mm100(sp('chart:symbol-width'));
            if (nSize) pSeries.maSymbol.mnSize = nSize;
          }
          const sNumber = sp('chart:data-label-number');
          pSeries.mbShowNumber = sNumber === 'value' || sNumber === 'value-and-percentage';
          pSeries.mbShowPercent = sNumber === 'percentage' || sNumber === 'value-and-percentage';
          pSeries.mbShowCategory = sp('chart:data-label-text') === 'true';
          // the attributed data points (chart:data-point with chart:repeated)
          let nPoint = 0;
          for (const p of childElements(e)) {
            if (p.name !== 'chart:data-point') continue;
            const n = Math.max(1, Math.min(Number(p.attrs.get('chart:repeated') ?? 1), 100000));
            const sPointStyle = p.attrs.get('chart:style-name');
            const sPointColor = sPointStyle ? (bLine ? st.Get(sPointStyle, 'svg:stroke-color') : st.Get(sPointStyle, 'draw:fill-color')) : undefined;
            if (sPointColor) for (let i = 0; i < n; i++) pSeries.maPointColors.set(nPoint + i, sPointColor);
            nPoint += n;
          }
          d.maSeries.push(pSeries);
          nSeries++;
          break;
        }
        case 'chart:wall': {
          const sStyle = a(e, 'chart:style-name');
          d.maWallFill = Fill(st, sStyle, null);
          d.maWallLine = Line(st, sStyle, { maColor: '#b3b3b3', mnWidth: 0 });
          break;
        }
        case 'chart:stock-gain-marker': case 'chart:stock-loss-marker': case 'chart:stock-range-line':
          break;
      }
    }
    // an XY chart without chart:domain: the categories are the X values (XYDataInterpreter)
    if (d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER && !xDomain && d.mxCategories) {
      for (const s of d.maSeries) s.maSequences.push({ mxLabel: null, mxValues: d.mxCategories, meRole: 'values-x' });
    }
  }
  return { pModel, aLost: [...aLost] };
}

/** The colour of the chart's texts: the first axis', the legend's or the title's; null when automatic or black. */
function TextColor(st: StyleTable, pChart: XmlElement): string | null {
  const aTexts = [...childElements(child(pChart, 'chart:plot-area') ?? pChart).filter((e) => e.name === 'chart:axis'), child(pChart, 'chart:legend'), child(pChart, 'chart:title')];
  for (const e of aTexts) {
    const sStyle = e?.attrs.get('chart:style-name');
    if (st.Get(sStyle, 'style:use-window-font-color') === 'true') continue;
    const s = st.Get(sStyle, 'fo:color');
    if (s) return s.toLowerCase() === '#000000' ? null : s.toLowerCase();
  }
  return null;
}

/**
 * The chart of a draw:object: its package streams ("Object 1/content.xml" and styles.xml, read by
 * fnStream), or the office:document inside it (flat XML); null for an object that is not a chart.
 */
export function ImportChartObject(pObject: XmlElement, fnStream: (sPath: string) => Uint8Array | null | undefined, pProvider: SchXMLDataProvider | null): SchXMLImportResult | null {
  let pDocument = child(pObject, 'office:document');
  let pStyles: XmlElement | undefined;
  if (!pDocument) {
    const sHref = pObject.attrs.get('xlink:href')?.replace(/^\.\//, '').replace(/\/$/, '');
    const read = (sName: string) => { const b = sHref ? fnStream(`${sHref}/${sName}`) : null; try { return b ? parseXml(new TextDecoder().decode(b)) : undefined; } catch { return undefined; } };
    pDocument = child(read('content.xml'), 'office:document-content');
    pStyles = child(read('styles.xml'), 'office:document-styles');
  }
  if (!pDocument || !child(child(pDocument, 'office:body'), 'office:chart')) return null;
  return ImportChart(pDocument, pStyles, pProvider);
}

/** A title (SchXMLTitleContext): its text and character height. */
function ImportTitle(st: StyleTable, e: XmlElement, fDefault: number): Title {
  const t = new Title(TextOf(e), FontSize(st, e.attrs.get('chart:style-name')) ?? fDefault);
  t.mbBold = st.Get(e.attrs.get('chart:style-name'), 'fo:font-weight') === 'bold';
  return t;
}

/** SchXMLAxisContext: shown, its title, grids, scale and line. */
function ImportAxis(st: StyleTable, e: XmlElement, ax: Axis): void {
  const sStyle = e.attrs.get('chart:style-name');
  const g = (k: string) => st.Get(sStyle, k);
  ax.mbShow = g('chart:display-label') !== 'false' || g('draw:stroke') !== 'none';
  const num = (k: string) => { const v = g(k); const n = v === undefined ? NaN : Number(v); return Number.isFinite(n) ? n : undefined; };
  ax.maScale = { Minimum: num('chart:minimum'), Maximum: num('chart:maximum'), Distance: num('chart:interval-major'), Origin: num('chart:origin'), Logarithmic: g('chart:logarithmic') === 'true', Reverse: g('chart:reverse-direction') === 'true' };
  for (const k of Object.keys(ax.maScale) as (keyof typeof ax.maScale)[]) if (ax.maScale[k] === undefined || ax.maScale[k] === false) delete ax.maScale[k];
  ax.mfCharHeight = FontSize(st, sStyle) ?? 10;
  ax.maLine = { maColor: g('svg:stroke-color') ?? '#b3b3b3', mnWidth: Mm100(g('svg:stroke-width')) ?? 0 };
  ax.mbShowLine = g('draw:stroke') !== 'none';
  for (const k of childElements(e)) {
    if (k.name === 'chart:title') ax.mxTitle = ImportTitle(st, k, 9);
    else if (k.name === 'chart:grid') {
      const sColor = st.Get(k.attrs.get('chart:style-name'), 'svg:stroke-color');
      if (sColor && k.attrs.get('chart:class') !== 'minor') ax.maGridColor = sColor;
      if (k.attrs.get('chart:class') === 'minor') ax.mbMinorGrid = true;
      else ax.mbMajorGrid = true;
    }
  }
}

/** A style's character height (fo:font-size in pt). */
function FontSize(st: StyleTable, sStyle: string | undefined): number | undefined {
  const m = /^([\d.]+)pt$/.exec(st.Get(sStyle, 'fo:font-size') ?? '');
  return m ? parseFloat(m[1]!) : undefined;
}

/** A style's solid fill (draw:fill, draw:fill-color), null for none. */
function Fill(st: StyleTable, sStyle: string | undefined, sDefault: string | null): string | null {
  const f = st.Get(sStyle, 'draw:fill');
  if (f === 'none') return null;
  const c = st.Get(sStyle, 'draw:fill-color');
  return f === undefined && !c ? sDefault : c ?? sDefault ?? '#ffffff';
}

/** A style's line (draw:stroke, svg:stroke-color, svg:stroke-width), null for none. */
function Line(st: StyleTable, sStyle: string | undefined, rDefault: ChartLine | null): ChartLine | null {
  const s = st.Get(sStyle, 'draw:stroke');
  if (s === 'none') return null;
  const c = st.Get(sStyle, 'svg:stroke-color');
  if (s === undefined && !c) return rDefault;
  return { maColor: c ?? rDefault?.maColor ?? '#000000', mnWidth: Mm100(st.Get(sStyle, 'svg:stroke-width')) ?? 0 };
}
