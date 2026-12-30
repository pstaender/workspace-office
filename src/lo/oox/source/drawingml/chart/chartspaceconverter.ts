// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/chart/chartspacefragment.cxx reduced
// @upstream oox/source/drawingml/chart/chartspaceconverter.cxx reduced
// @upstream oox/source/drawingml/chart/plotareaconverter.cxx reduced
// @upstream oox/source/drawingml/chart/typegroupconverter.cxx reduced
// @upstream oox/source/drawingml/chart/seriesconverter.cxx reduced
// @upstream oox/source/drawingml/chart/axisconverter.cxx reduced
// @upstream oox/source/drawingml/chart/titleconverter.cxx reduced
// @upstream oox/source/drawingml/chart/objectformatter.cxx partial
// An OOXML chart part (c:chartSpace) as a chart model: the first type group of the plot area
// (c:barChart with c:barDir and c:grouping, c:lineChart, c:areaChart, c:pieChart,
// c:doughnutChart, c:scatterChart and their 3D variants drawn in 2D) with its series (name,
// categories, values, X values, colour, line, marker, data labels and data points), the category
// or date axis and the value axis (deleted, title, grids, scaling, text size), the chart title
// (or the automatic title of a single series, TypeGroupConverter::getSingleSeriesTitle), the
// legend and the page fill. A series' references (c:f) become the document's data sequences;
// those the document cannot resolve keep the cached values (c:strCache, c:numCache). Series
// without their own colour get the automatic format of chart style 2: the theme's accent colours,
// shaded and tinted per cycle (DetailFormatterBase::getPhColor).
// Reduced: the model and converter layers are one pass over the XML; only the first type group
// is read (combined charts, secondary axes and further type groups are reported); no rich text,
// manual layout, number formats of the axes, trendlines, error bars, data tables, gradient
// fills, or the chart styles other than 2.
import { childElements, type XmlElement } from '../../../../xmloff/source/core/xmlparse.ts';
import { GetColor, type ThemeColors } from '../color.ts';
import {
  ChartModel, DataSeries, Diagram, Legend, Title, CHART2_SERVICE_NAME_CHARTTYPE_AREA, CHART2_SERVICE_NAME_CHARTTYPE_LINE,
  CHART2_SERVICE_NAME_CHARTTYPE_PIE, CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, type Axis, type ChartLine, type XDataSequence,
} from '../../../../chart2/source/model/main/ChartModel.ts';
import { GetOutputString } from '../../../../svl/source/numbers/zforlist.ts';
import { CachedDataSequence } from '../../../../chart2/source/tools/InternalDataProvider.ts';

/** What the import needs from the document: a sequence of a formula reference (DataSourceConverter::createDataSequence). */
export interface ChartConverterContext {
  theme: ThemeColors;
  /**
   * A presentation's chart: its automatic area has no fill or border (tdf#150176), its texts keep
   * their colour and the chart space's text size, its cached values their number format (which shows
   * date categories as dates), and a pie of one colour stays so.
   */
  bPresentation?: boolean;
  /** Whether the chart shows hidden cells (set by the import from c:plotVisOnly). */
  bIncludeHiddenCells?: boolean;
  /** The document's data sequence of a reference (c:f, "Sheet1!$B$2:$B$5"), null when it cannot be resolved. */
  createDataSequence(sFormula: string, bIncludeHiddenCells: boolean): XDataSequence | null;
}

/** STR_DIAGRAM_TITLE */
const STR_DIAGRAM_TITLE = 'Chart Title';

/** The OOXML marker symbols (c:symbol) as chart2's standard symbols (SeriesConverter's lclConvertMarker). */
const MARKER_SYMBOLS: Record<string, number> = { square: 0, diamond: 1, triangle: 3, x: 10, star: 12, dot: 8, dash: 13, plus: 11, circle: 8 };

const ln = (e: XmlElement) => e.name.replace(/^.*:/, '');
const kid = (e: XmlElement | undefined, name: string) => (e ? childElements(e).find((c) => ln(c) === name) : undefined);
const kids = (e: XmlElement | undefined, name: string) => (e ? childElements(e).filter((c) => ln(c) === name) : []);
const val = (e: XmlElement | undefined) => e?.attrs.get('val');
/** A boolean element (CT_Boolean: val defaults to true). */
const bool = (e: XmlElement | undefined, bDefault: boolean) => (e ? !['0', 'false'].includes(val(e) ?? '1') : bDefault);
const textOf = (e: XmlElement | undefined): string => (e ? e.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('') : '');

/** A rich text's plain text (a:p paragraphs of a:r runs), one line per paragraph. */
function RichText(e: XmlElement | undefined): string {
  return kids(e, 'p').map((p) => childElements(p).filter((r) => ln(r) === 'r' || ln(r) === 'fld').map((r) => textOf(kid(r, 't'))).join('')).join('\n');
}

/** The character height (pt) of a text: its first run's, else the defaults of its paragraphs (a:defRPr sz in 1/100 pt). */
function CharHeight(e: XmlElement | undefined): number | undefined {
  if (!e) return undefined;
  const find = (x: XmlElement): number | undefined => {
    for (const c of childElements(x)) {
      if ((ln(c) === 'rPr' || ln(c) === 'defRPr') && c.attrs.get('sz')) return Number(c.attrs.get('sz')) / 100;
      const n = find(c);
      if (n !== undefined) return n;
    }
    return undefined;
  };
  return find(e);
}

/** The colour of a chart's texts: the chart space's, else an axis', legend's or title's, else the theme's first text colour; null for black. */
function TextColor(space: XmlElement, theme: ThemeColors): string | null {
  const chart = kid(space, 'chart');
  const aAxes = childElements(kid(chart, 'plotArea') ?? space).filter((e) => /Ax$/.test(ln(e)));
  const find = (e: XmlElement | undefined): string | null => {
    for (const c of e ? childElements(e) : []) {
      const s = ln(c) === 'defRPr' || ln(c) === 'rPr' ? GetColor(kid(c, 'solidFill'), theme) : find(c);
      if (s) return s;
    }
    return null;
  };
  let s: string | null = null;
  for (const e of [kid(space, 'txPr'), ...aAxes.map((a) => kid(a, 'txPr')), kid(kid(chart, 'legend'), 'txPr'), kid(chart, 'title')]) s ??= find(e);
  s ??= GetColor({ name: 'a:solidFill', attrs: new Map(), children: [{ name: 'a:schemeClr', attrs: new Map([['val', 'tx1']]), children: [] }] }, theme) ?? null;
  return s && s.toLowerCase() !== '#000000' ? s.toLowerCase() : null;
}

/** Whether a text is bold (a:defRPr or a:rPr b), undefined when it does not say. */
function Bold(e: XmlElement | undefined): boolean | undefined {
  if (!e) return undefined;
  for (const c of childElements(e)) {
    if ((ln(c) === 'rPr' || ln(c) === 'defRPr') && c.attrs.has('b')) return ['1', 'true'].includes(c.attrs.get('b')!);
    const b = Bold(c);
    if (b !== undefined) return b;
  }
  return undefined;
}

/** The fill of shape properties (c:spPr): a colour, null for none, undefined when it does not say. */
function SpFill(spPr: XmlElement | undefined, theme: ThemeColors): string | null | undefined {
  if (!spPr) return undefined;
  if (kid(spPr, 'noFill')) return null;
  const s = kid(spPr, 'solidFill');
  if (s) return GetColor(s, theme) ?? undefined;
  const g = kid(spPr, 'gradFill');
  // a gradient: its first stop's colour
  if (g) return GetColor(kid(kid(g, 'gsLst'), 'gs'), theme) ?? undefined;
  return undefined;
}

/** The line of shape properties (a:ln): null for none, undefined when it does not say. */
function SpLine(spPr: XmlElement | undefined, theme: ThemeColors): { color?: string; width?: number } | null | undefined {
  const l = kid(spPr, 'ln');
  if (!l) return undefined;
  if (kid(l, 'noFill')) return null;
  const w = l.attrs.get('w');
  return { color: GetColor(kid(l, 'solidFill'), theme) ?? undefined, width: w ? Math.round(Number(w) / 360) : undefined };
}

/** A data source (c:tx, c:cat, c:val, c:xVal, c:yVal): the document's cells, else its cached values. */
function DataSequence(rCxt: ChartConverterContext, e: XmlElement | undefined): XDataSequence | null {
  if (!e) return null;
  const ref = kid(e, 'strRef') ?? kid(e, 'numRef') ?? kid(e, 'multiLvlStrRef');
  const sFormula = textOf(kid(ref, 'f')).trim();
  if (sFormula) {
    const p = rCxt.createDataSequence(sFormula, rCxt.bIncludeHiddenCells ?? false);
    if (p) return p;
  }
  // the cache (or the literal c:strLit, c:numLit, c:v)
  const cache = kid(ref, 'strCache') ?? kid(ref, 'numCache') ?? kid(ref, 'multiLvlStrCache') ?? kid(e, 'strLit') ?? kid(e, 'numLit');
  if (cache) {
    const bNum = ln(cache).startsWith('num');
    // multi-level categories: the innermost level
    const lvl = ln(cache) === 'multiLvlStrCache' ? kid(cache, 'lvl') : cache;
    const n = Number(val(kid(cache, 'ptCount')) ?? 0);
    const out: (number | string)[] = Array.from({ length: n }, () => (bNum ? NaN : ''));
    for (const pt of kids(lvl, 'pt')) {
      const i = Number(pt.attrs.get('idx') ?? 0);
      const s = textOf(kid(pt, 'v'));
      if (i >= 0 && i < 100000) out[i] = bNum ? Number(s) : s;
    }
    const sFormat = rCxt.bPresentation ? textOf(kid(cache, 'formatCode')) : '';
    if (sFormat && sFormat !== 'General') {
      // categories show their text: dates as such
      if (ln(e) === 'cat') return new CachedDataSequence(out.map((v) => (typeof v === 'number' && !Number.isNaN(v) ? GetOutputString(v, sFormat, 'en-US').text : '')));
      return new CachedDataSequence(out, '', sFormat);
    }
    return new CachedDataSequence(out);
  }
  const v = kid(e, 'v');
  return v ? new CachedDataSequence([textOf(v)]) : null;
}

/** ChartSpaceConverter::convertFromModel for a c:chartSpace (the root of the chart part); `aLost` gets what is left out. */
export function ImportChartSpace(rCxt: ChartConverterContext, rRoot: XmlElement, aLost: Set<string>): ChartModel {
  const { theme } = rCxt;
  const m = new ChartModel();
  const space = ln(rRoot) === 'chartSpace' ? rRoot : childElements(rRoot).find((c) => ln(c) === 'chartSpace') ?? rRoot;
  const chart = kid(space, 'chart');
  const d = new Diagram();
  m.mxDiagram = d;
  d.mxLegend = null;
  d.maXAxis.mbShow = d.maYAxis.mbShow = false;
  d.maYAxis.mbMajorGrid = false;
  // the page: the chart space's fill (white by default)
  const pageFill = SpFill(kid(space, 'spPr'), theme);
  m.maPageFill = pageFill === undefined ? (rCxt.bPresentation ? null : '#ffffff') : pageFill;
  const pageLine = SpLine(kid(space, 'spPr'), theme);
  m.maPageLine = pageLine && (pageLine.color || !rCxt.bPresentation) ? { maColor: pageLine.color ?? '#d9d9d9', mnWidth: pageLine.width ?? 0 } : pageLine === null || rCxt.bPresentation ? null : { maColor: '#d9d9d9', mnWidth: 0 };
  if (rCxt.bPresentation) m.maTextColor = TextColor(space, theme);
  // TextFormatter: the chart space's text size, a title's 120% of it
  const fHeight = rCxt.bPresentation ? CharHeight(kid(space, 'txPr')) : undefined;
  const fTitleHeight = fHeight === undefined ? 18 : fHeight * 1.2;
  if (!chart) return m;
  // c:plotVisOnly: hidden cells are left out
  m.mbIncludeHiddenCells = !bool(kid(chart, 'plotVisOnly'), true);
  rCxt.bIncludeHiddenCells = m.mbIncludeHiddenCells;

  // automatic formats: text colour 1 with 75% tint for axes and grids (spAxisLines, spMajorGridLines)
  const sAxisColor = GetColor({ name: 'a:schemeClr', attrs: new Map([['val', 'tx1']]), children: [{ name: 'a:tint', attrs: new Map([['val', '75000']]), children: [] }] }, theme) ?? '#404040';

  const plot = kid(chart, 'plotArea');
  const TYPES = ['barChart', 'bar3DChart', 'lineChart', 'line3DChart', 'areaChart', 'area3DChart', 'pieChart', 'pie3DChart', 'doughnutChart', 'ofPieChart', 'scatterChart', 'radarChart', 'stockChart', 'bubbleChart', 'surfaceChart', 'surface3DChart'];
  const groups = plot ? childElements(plot).filter((c) => TYPES.includes(ln(c))) : [];
  const group = groups[0];
  if (groups.length > 1) aLost.add('Combined chart types (shown as one type)');
  const sType = group ? ln(group) : 'barChart';
  if (/3D/.test(sType)) aLost.add('3D charts (shown in 2D)');
  switch (sType) {
    case 'lineChart': case 'line3DChart': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_LINE; break;
    case 'areaChart': case 'area3DChart': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_AREA; break;
    case 'pieChart': case 'pie3DChart': case 'ofPieChart': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_PIE; break;
    case 'doughnutChart': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_PIE; d.mbUseRings = true; break;
    case 'scatterChart': d.meChartType = CHART2_SERVICE_NAME_CHARTTYPE_SCATTER; break;
    case 'barChart': case 'bar3DChart': break;
    default: aLost.add('Chart types other than column, bar, pie, area, line and XY (shown as column charts)');
  }
  const bPie = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_PIE;
  const bXY = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;
  const bLine = d.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_LINE || bXY;
  if (group) {
    // TypeGroupConverter: the bar direction, grouping, gap width, overlap, first slice angle, vary colours
    if (val(kid(group, 'barDir')) === 'bar') d.mbSwapXAndY = true;
    const sGrouping = val(kid(group, 'grouping')) ?? (sType.startsWith('bar') ? 'clustered' : 'standard');
    d.meStacking = sGrouping === 'stacked' ? 'stacked' : sGrouping === 'percentStacked' ? 'percent' : 'none';
    if (bPie || bXY) d.meStacking = 'none';
    const gap = val(kid(group, 'gapWidth')), ov = val(kid(group, 'overlap'));
    // Excel's default gap width is 150 (CT_GapAmount)
    d.mnGapWidth = gap !== undefined ? Number(gap) : 150;
    // stacked bars overlap completely unless the file says otherwise
    d.mnOverlap = ov !== undefined ? Number(ov) : d.meStacking !== 'none' ? 100 : 0;
    const angle = val(kid(group, 'firstSliceAng'));
    // OOXML: clockwise from 12 o'clock; chart2: counter-clockwise from 3 o'clock
    if (bPie) d.mnStartingAngle = ((90 - Number(angle ?? 0)) % 360 + 360) % 360;
    d.mbVaryColorsByPoint = bool(kid(group, 'varyColors'), bPie) && bPie;
  }

  // the series, in their order (c:order)
  const sers = kids(group, 'ser').sort((x, y) => Number(val(kid(x, 'order')) ?? 0) - Number(val(kid(y, 'order')) ?? 0));
  const nMaxSeriesIdx = sers.length - 1;
  // DetailFormatterBase::getPhColor for chart style 2: the accent colours, shaded and tinted per cycle
  const accents = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  const OFFICE = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'];
  const phColor = (nSeriesIdx: number, nMax: number): string => {
    const k = nSeriesIdx % accents.length;
    const nCycleIdx = Math.floor(nSeriesIdx / accents.length), nMaxCycleIdx = Math.floor(nMax / accents.length);
    const fShadeTint = ((nCycleIdx + 1) / (nMaxCycleIdx + 2)) * 1.4 - 0.7;
    const nValue = Math.max(-100000, Math.min(100000, Math.floor(fShadeTint * 100000 + 0.5)));
    const tr = nValue < 0 ? [{ name: 'a:shade', attrs: new Map([['val', String(nValue + 100000)]]), children: [] }] : nValue > 0 ? [{ name: 'a:tint', attrs: new Map([['val', String(100000 - nValue)]]), children: [] }] : [];
    const base = theme[accents[k]!] ? { name: 'a:schemeClr', attrs: new Map([['val', accents[k]!]]), children: tr } : { name: 'a:srgbClr', attrs: new Map([['val', OFFICE[k]!.slice(1)]]), children: tr };
    return GetColor(base, theme) ?? OFFICE[k]!;
  };
  let xFirstX: XDataSequence | null = null;
  let sSingleTitle = '';
  sers.forEach((s, i) => {
    const spPr = kid(s, 'spPr');
    const fillColor = SpFill(spPr, theme), line = SpLine(spPr, theme);
    const sAuto = phColor(i, nMaxSeriesIdx);
    const sColor = bLine ? line?.color ?? sAuto : fillColor ?? sAuto;
    const p = new DataSeries(sColor);
    const tx = kid(s, 'tx');
    const xLabel = DataSequence(rCxt, tx);
    if (i === 0 && xLabel) sSingleTitle = xLabel.getTextualData().join(' ');
    const xValues = DataSequence(rCxt, kid(s, bXY ? 'yVal' : 'val') ?? kid(s, 'val'));
    p.maSequences.push({ mxLabel: xLabel, mxValues: xValues, meRole: 'values-y' });
    if (!bXY && i === 0) d.mxCategories = DataSequence(rCxt, kid(s, 'cat'));
    if (bXY) {
      const xX = DataSequence(rCxt, kid(s, 'xVal'));
      if (xX) { if (!xFirstX) xFirstX = xX; p.maSequences.push({ mxLabel: null, mxValues: xX, meRole: 'values-x' }); }
    }
    if (bLine) {
      // Excel's lines are 2.25pt (28575 EMU) by default
      p.mnLineWidth = line?.width ?? 79;
      const sScatterStyle = bXY ? val(kid(group, 'scatterStyle')) ?? 'marker' : undefined;
      p.mbLines = line !== null && !(bXY && (sScatterStyle === 'marker' || sScatterStyle === 'none') && line === undefined);
      const marker = kid(s, 'marker');
      const sSymbol = val(kid(marker, 'symbol'));
      const bMarkers = sSymbol ? sSymbol !== 'none' : !(group && kid(group, 'marker') && !bool(kid(group, 'marker'), true));
      if (bMarkers) {
        // the automatic symbol of a series is its index's (as chart2's standard symbols)
        p.maSymbol = { meStyle: 'standard', mnStandardSymbol: sSymbol && sSymbol !== 'auto' ? MARKER_SYMBOLS[sSymbol] ?? i : i, mnSize: Math.round(Number(val(kid(marker, 'size')) ?? 5) * 2540 / 72) };
      }
    }
    // the data labels (c:dLbls: c:showVal, c:showPercent, c:showCatName)
    const dl = kid(s, 'dLbls') ?? kid(group, 'dLbls');
    if (dl && !bool(kid(dl, 'delete'), false)) {
      p.mbShowNumber = bool(kid(dl, 'showVal'), false);
      p.mbShowPercent = bool(kid(dl, 'showPercent'), false);
      p.mbShowCategory = bool(kid(dl, 'showCatName'), false);
    }
    // the data points (c:dPt) with their own colour; a pie's others get the automatic colours of their index
    for (const pt of kids(s, 'dPt')) {
      const n = Number(val(kid(pt, 'idx')) ?? -1);
      const ptSp = kid(pt, 'spPr');
      const c = bLine ? SpLine(ptSp, theme)?.color : SpFill(ptSp, theme);
      if (n >= 0 && c) p.maPointColors.set(n, c);
    }
    if (bPie && d.mbVaryColorsByPoint) {
      const nPoints = xValues?.getNumericalData().length ?? 0;
      for (let n = 0; n < nPoints; n++) if (!p.maPointColors.has(n)) p.maPointColors.set(n, (rCxt.bPresentation && fillColor) || phColor(n, nPoints - 1));
    }
    d.maSeries.push(p);
  });
  if (bXY && !xFirstX && d.mxCategories) for (const p of d.maSeries) p.maSequences.push({ mxLabel: null, mxValues: d.mxCategories, meRole: 'values-x' });

  // the axes: the first category (or date) axis is X, the first value axis Y (an XY chart's first value axis is X)
  if (plot && !bPie) {
    const aAxes = childElements(plot).filter((c) => ['catAx', 'dateAx', 'valAx', 'serAx'].includes(ln(c)));
    const ids = new Set(kids(group, 'axId').map((a) => val(a)));
    const own = aAxes.filter((a) => ids.size === 0 || ids.has(val(kid(a, 'axId'))));
    const xAx = bXY ? own.find((a) => ln(a) === 'valAx' && ['b', 't'].includes(val(kid(a, 'axPos')) ?? 'b')) ?? own.filter((a) => ln(a) === 'valAx')[0] : own.find((a) => ln(a) === 'catAx' || ln(a) === 'dateAx');
    const yAx = own.find((a) => ln(a) === 'valAx' && a !== xAx);
    if (aAxes.length > own.length + (aAxes.some((a) => ln(a) === 'serAx') ? 1 : 0)) aLost.add('Secondary axes');
    const axis = (e: XmlElement | undefined, ax: Axis) => {
      if (!e) return;
      // AxisConverter: c:delete hides the axis, its labels and line
      ax.mbShow = !bool(kid(e, 'delete'), false);
      ax.mbMajorGrid = !!kid(e, 'majorGridlines');
      ax.mbMinorGrid = !!kid(e, 'minorGridlines');
      const t = kid(e, 'title');
      if (t) ax.mxTitle = ImportTitle(t, fHeight ?? 10, true, '');
      const sc = kid(e, 'scaling');
      const num = (x: XmlElement | undefined) => { const v = Number(val(x)); return x && Number.isFinite(v) ? v : undefined; };
      const sMin = num(kid(sc, 'min')), sMax = num(kid(sc, 'max')), sUnit = num(kid(e, 'majorUnit'));
      ax.maScale = {};
      if (sMin !== undefined) ax.maScale.Minimum = sMin;
      if (sMax !== undefined) ax.maScale.Maximum = sMax;
      if (sUnit !== undefined) ax.maScale.Distance = sUnit;
      if (kid(sc, 'logBase')) ax.maScale.Logarithmic = true;
      if (val(kid(sc, 'orientation')) === 'maxMin') ax.maScale.Reverse = true;
      ax.mfCharHeight = CharHeight(kid(e, 'txPr')) ?? fHeight ?? 10;
      const l = SpLine(kid(e, 'spPr'), theme);
      ax.maLine = { maColor: l?.color ?? sAxisColor, mnWidth: l?.width ?? 0 };
      ax.mbShowLine = l !== null;
      ax.maGridColor = SpLine(kid(kid(e, 'majorGridlines'), 'spPr'), theme)?.color ?? sAxisColor;
      const nf = kid(e, 'numFmt');
      if (nf && ['0', 'false'].includes(nf.attrs.get('sourceLinked') ?? '1')) {
        const sCode = nf.attrs.get('formatCode');
        if (sCode && sCode !== 'General') ax.maNumberFormat = sCode;
      }
    };
    axis(xAx, d.maXAxis);
    axis(yAx, d.maYAxis);
  }

  // the title: its own, or the automatic one (the name of a single series, or of a pie's first
  // series: getSingleSeriesTitle) unless deleted; a title without text says "Chart Title"
  const title = kid(chart, 'title');
  const bAutoTitleDel = bool(kid(chart, 'autoTitleDeleted'), false);
  const sAutoTitle = groups.length === 1 && (bPie || sers.length === 1) ? sSingleTitle : '';
  if (!bAutoTitleDel || title) {
    if (title || sAutoTitle) {
      const t = title ? ImportTitle(title, fTitleHeight, true, sAutoTitle) : new Title(sAutoTitle, fTitleHeight);
      if (!title) t.mbBold = true;
      if (!t.maText) t.maText = STR_DIAGRAM_TITLE;
      m.mxTitle = t;
    }
  }

  // the legend (c:legendPos: r, l, t, b, tr)
  const legend = kid(chart, 'legend');
  if (legend) {
    const l = new Legend();
    const pos = val(kid(legend, 'legendPos')) ?? 'r';
    l.mePosition = pos === 'l' ? 'start' : pos === 't' ? 'top' : pos === 'b' ? 'bottom' : 'end';
    l.mfCharHeight = CharHeight(kid(legend, 'txPr')) ?? fHeight ?? 10;
    d.mxLegend = l;
  }
  // the wall: the plot area's fill and border
  const wallSp = kid(plot, 'spPr');
  const wf = SpFill(wallSp, theme), wl = SpLine(wallSp, theme);
  d.maWallFill = wf ?? null;
  d.maWallLine = wl ? { maColor: wl.color ?? sAxisColor, mnWidth: wl.width ?? 0 } as ChartLine : null;
  return m;
}

/** TitleConverter: the text (rich text, or a reference's or the automatic text) and its character height. */
function ImportTitle(t: XmlElement, fDefault: number, bDefaultBold: boolean, sAuto: string): Title {
  const tx = kid(t, 'tx');
  const rich = kid(tx, 'rich');
  let s = rich ? RichText(rich) : '';
  if (!s && tx) s = textOf(kid(kid(kid(tx, 'strRef'), 'strCache'), 'pt'));
  if (!s) s = sAuto;
  const p = new Title(s, CharHeight(rich) ?? CharHeight(kid(t, 'txPr')) ?? fDefault);
  p.mbBold = Bold(rich) ?? Bold(kid(t, 'txPr')) ?? bDefaultBold;
  return p;
}
