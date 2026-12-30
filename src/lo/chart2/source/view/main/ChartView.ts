// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/view/main/ChartView.cxx reduced
// @upstream chart2/source/view/main/VLegend.cxx reduced
// @upstream chart2/source/view/main/VTitle.cxx reduced
// @upstream chart2/source/view/axes/VCartesianAxis.cxx reduced
// @upstream chart2/source/view/axes/VCartesianGrid.cxx reduced
// @upstream chart2/source/view/charttypes/VSeriesPlotter.cxx reduced
// @upstream chart2/source/view/charttypes/BarChart.cxx reduced
// @upstream chart2/source/view/charttypes/AreaChart.cxx reduced
// @upstream chart2/source/view/charttypes/PieChart.cxx reduced
// ChartView: a chart model painted onto a canvas-like device, laid out for its visual area in
// 1/100 mm as ChartView::createShapes2D does: the page background, the main title and subtitle at
// the top (lcl_createTitle), the legend (lcl_createLegend, at its position with the page layout
// distance of 2%), the diagram in the remaining space less the page distances
// (getAvailablePosAndSizeForDiagram) and less the space of the axes' labels and titles, the wall,
// the grids and axes with their scales from ScaleAutomatism, and the series: columns and bars
// (BarChart, with CategoryPositionHelper's slots, stacked and percent stacked), lines with their
// symbols and areas (AreaChart), pies and donuts (PieChart, clockwise from the starting angle,
// one colour per point) and XY charts, with their data labels (value, percent, category).
// Reduced: the shapes are painted directly rather than created as drawing shapes; text is one
// font (Liberation Sans) in the model's character heights; category labels that do not fit are
// broken at spaces and then thinned out (no staggering or rotation); no 3D, no automatic
// diagram positions from the file (RelativePosition and RelativeSize), no error bars, trend lines,
// data tables or label placement other than the default.
import { cssFont, type FontDesc, type TextMeasurer } from '../../../../vcl/source/outdev/text.ts';
import {
  CHART2_SERVICE_NAME_CHARTTYPE_AREA, CHART2_SERVICE_NAME_CHARTTYPE_COLUMN, CHART2_SERVICE_NAME_CHARTTYPE_LINE, CHART2_SERVICE_NAME_CHARTTYPE_PIE,
  CHART2_SERVICE_NAME_CHARTTYPE_SCATTER, type Axis, type ChartModel, type DataSeries, type Diagram, type Title,
} from '../../model/main/ChartModel.ts';
import { getColorByIndex } from '../../tools/ConfigColorScheme.ts';
import { ScaleAutomatism, type ExplicitIncrementData, type ExplicitScaleData } from '../axes/ScaleAutomatism.ts';
import { CategoryPositionHelper } from '../charttypes/CategoryPositionHelper.ts';

/** The device: a canvas 2D context, an SVG or a PDF page. */
export interface ChartRenderContext {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  font: string;
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  fill(): void;
  stroke(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  setLineDash(segments: number[]): void;
}

/** What painting needs from the application: measuring text and formatting numbers (XNumberFormatsSupplier). */
export interface ChartViewEnvironment {
  pMeasurer: TextMeasurer;
  /** A value in a number format code (null: the standard format; "percent": 0%). */
  fnFormat(fValue: number, sFormat: string | null | 'percent'): string;
  /** The chart's text colour (set from the model by PaintChart). */
  sTextColor?: string;
}

/** constPageLayoutDistancePercentage, constPageLayoutFixedDistance */
const constPageLayoutDistancePercentage = 0.02;
const constPageLayoutFixedDistance = 350;
/** AXIS2D_TICKLENGTH, AXIS2D_TICKLABELSPACING (1/100 mm) */
const AXIS2D_TICKLENGTH = 150;
const AXIS2D_TICKLABELSPACING = 100;
const FONT_FAMILY = 'Liberation Sans';
/** One point in 1/100 mm. */
const PT = 2540 / 72;

interface Rect { X: number; Y: number; Width: number; Height: number }

const font = (fPt: number, bBold = false): FontDesc => ({ family: FONT_FAMILY, size: fPt * PT, bold: bBold, italic: false });

/** The values of the diagram as the plotters see them. */
interface ExplicitData {
  aSeries: { pSeries: DataSeries; aY: number[]; aX: number[] | null; nIndex: number }[];
  aCategories: string[];
  nPoints: number;
}

function GetExplicitData(rDiagram: Diagram): ExplicitData {
  const aSeries = rDiagram.maSeries.map((pSeries, nIndex) => {
    const aY = pSeries.GetValues();
    const pX = pSeries.GetSequence('values-x')?.mxValues;
    return { pSeries, aY, aX: pX ? pX.getNumericalData() : null, nIndex };
  });
  const aCategories = rDiagram.mxCategories?.getTextualData() ?? [];
  const nPoints = Math.max(aCategories.length, ...aSeries.map((s) => s.aY.length), 0);
  // ExplicitCategoriesProvider: without categories, the points are numbered
  const aCat = Array.from({ length: nPoints }, (_, i) => aCategories[i] ?? String(i + 1));
  return { aSeries, aCategories: aCat, nPoints };
}

/** A stroked or filled path of points. */
function PolyPath(ctx: ChartRenderContext, aPts: readonly [number, number][], bClose: boolean): void {
  ctx.beginPath();
  aPts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (bClose) ctx.closePath();
}

/** An arc as Bézier curves (at most a quarter circle each), from angle a0 to a1 (radians, screen coordinates). */
function ArcTo(ctx: ChartRenderContext, cx: number, cy: number, r: number, a0: number, a1: number): void {
  const nSegs = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2)));
  const da = (a1 - a0) / nSegs;
  const k = (4 / 3) * Math.tan(da / 4);
  for (let i = 0; i < nSegs; i++) {
    const s = a0 + i * da, e = s + da;
    const x0 = cx + r * Math.cos(s), y0 = cy + r * Math.sin(s), x3 = cx + r * Math.cos(e), y3 = cy + r * Math.sin(e);
    ctx.bezierCurveTo(x0 - k * r * Math.sin(s), y0 + k * r * Math.cos(s), x3 + k * r * Math.sin(e), y3 - k * r * Math.cos(e), x3, y3);
  }
}

function StrokeLine(ctx: ChartRenderContext, x1: number, y1: number, x2: number, y2: number, sColor: string, nWidth: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = sColor;
  // a hairline is one device pixel; at least 1/100 mm here (2.5 at 100%)
  ctx.lineWidth = Math.max(nWidth, 18);
  ctx.stroke();
}

/** The standard symbols (Symbol StandardSymbol 0…), drawn centred at x, y. */
function PaintSymbol(ctx: ChartRenderContext, nSymbol: number, x: number, y: number, nSize: number, sColor: string): void {
  const h = nSize / 2;
  const shapes: [number, number][][] = [
    [[-h, -h], [h, -h], [h, h], [-h, h]], // square
    [[0, -h], [h, 0], [0, h], [-h, 0]], // diamond
    [[-h, -h], [h, -h], [0, h]], // down arrow
    [[0, -h], [h, h], [-h, h]], // up arrow
    [[-h, -h], [h, 0], [-h, h]], // right arrow
    [[h, -h], [h, h], [-h, 0]], // left arrow
    [[-h, -h], [h, h], [h, -h], [-h, h]], // bowtie
    [[-h, -h], [h, -h], [-h, h], [h, h]], // sandglass
  ];
  ctx.fillStyle = sColor;
  const n = ((nSymbol % 15) + 15) % 15;
  if (n === 8) {
    // circle
    ctx.beginPath();
    ctx.moveTo(x + h, y);
    ArcTo(ctx, x, y, h, 0, 2 * Math.PI);
    ctx.closePath();
    ctx.fill();
    return;
  }
  const pts = shapes[n] ?? shapes[n % 8]!;
  PolyPath(ctx, pts.map(([dx, dy]) => [x + dx, y + dy]), true);
  ctx.fill();
}

/** Text drawn with its top left at x, y. */
function DrawText(ctx: ChartRenderContext, env: ChartViewEnvironment, f: FontDesc, s: string, x: number, y: number, sColor = env.sTextColor ?? '#000000'): void {
  const m = env.pMeasurer.GetFontMetric(f);
  ctx.font = cssFont(f);
  ctx.fillStyle = sColor;
  ctx.fillText(s, x, y + m.ascent);
}

const TextHeight = (env: ChartViewEnvironment, f: FontDesc): number => { const m = env.pMeasurer.GetFontMetric(f); return m.ascent + m.descent; };
const TextWidth = (env: ChartViewEnvironment, f: FontDesc, s: string): number => env.pMeasurer.GetTextWidth(f, s);

/** Breaks a text at spaces into lines no wider than nWidth (the axis' TextBreak). */
function BreakText(env: ChartViewEnvironment, f: FontDesc, s: string, nWidth: number): string[] {
  const aWords = s.split(' ');
  const aLines: string[] = [];
  let sLine = '';
  for (const w of aWords) {
    const t = sLine ? `${sLine} ${w}` : w;
    if (sLine && TextWidth(env, f, t) > nWidth) { aLines.push(sLine); sLine = w; } else sLine = t;
  }
  aLines.push(sLine);
  return aLines;
}

/** The size of a title's text (VTitle). */
function TitleSize(env: ChartViewEnvironment, t: Title): { Width: number; Height: number } {
  const f = font(t.mfCharHeight, t.mbBold);
  const aLines = t.maText.split('\n');
  return { Width: Math.max(...aLines.map((l) => TextWidth(env, f, l))), Height: aLines.length * TextHeight(env, f) };
}

function DrawTitle(ctx: ChartRenderContext, env: ChartViewEnvironment, t: Title, cx: number, cy: number, bVertical = false): void {
  const f = font(t.mfCharHeight, t.mbBold);
  const aLines = t.maText.split('\n');
  const nLine = TextHeight(env, f);
  const { Height } = TitleSize(env, t);
  ctx.save();
  if (bVertical) {
    // rotated by 90 degrees counter-clockwise around the centre
    ctx.transform(0, -1, 1, 0, cx, cy);
    cx = 0; cy = 0;
  }
  aLines.forEach((l, i) => DrawText(ctx, env, f, l, cx - TextWidth(env, f, l) / 2, cy - Height / 2 + i * nLine));
  ctx.restore();
}

/**
 * lcl_createTitle: a title at the top of the remaining space, which shrinks by its height and
 * the distance.
 */
function PlaceTopTitle(ctx: ChartRenderContext, env: ChartViewEnvironment, t: Title | null, bMain: boolean, rRemainingSpace: Rect, rPageSize: { Width: number; Height: number }): void {
  if (!t || !t.maText) return;
  let nYDistance = Math.trunc(rPageSize.Height * constPageLayoutDistancePercentage);
  if (bMain) nYDistance += 135; // 1/100 mm
  const aTitleSize = TitleSize(env, t);
  DrawTitle(ctx, env, t, rRemainingSpace.X + rRemainingSpace.Width / 2, rRemainingSpace.Y + aTitleSize.Height / 2 + nYDistance);
  rRemainingSpace.Y += aTitleSize.Height + nYDistance;
  rRemainingSpace.Height -= aTitleSize.Height + nYDistance;
}

/** The legend entries: the series, or a pie's points (VSeriesPlotter::createLegendEntries). */
function LegendEntries(rDiagram: Diagram, rData: ExplicitData): { sText: string; sColor: string; pSeries: DataSeries }[] {
  if (rDiagram.mbVaryColorsByPoint && rData.aSeries.length) {
    const s = rData.aSeries[0]!;
    return rData.aCategories.map((c, i) => ({ sText: c, sColor: PointColor(s.pSeries, i, true), pSeries: s.pSeries }));
  }
  return rData.aSeries.map((s) => ({ sText: s.pSeries.GetLabel(s.nIndex), sColor: s.pSeries.maColor, pSeries: s.pSeries }));
}

/** The colour of a point: its own, the scheme's for a pie, or the series'. */
function PointColor(pSeries: DataSeries, nPoint: number, bVary: boolean): string {
  return pSeries.maPointColors.get(nPoint) ?? (bVary ? getColorByIndex(nPoint) : pSeries.maColor);
}

/** VLegend: its entries in rows (left and right) or columns (top and bottom), placed at its position. */
function PlaceLegend(ctx: ChartRenderContext, env: ChartViewEnvironment, rModel: ChartModel, rData: ExplicitData, rRemainingSpace: Rect, rPageSize: { Width: number; Height: number }): void {
  const rDiagram = rModel.mxDiagram;
  const pLegend = rDiagram.mxLegend;
  if (!pLegend || !pLegend.mbShow) return;
  const aEntries = LegendEntries(rDiagram, rData);
  if (!aEntries.length) return;
  const f = font(pLegend.mfCharHeight);
  const nLine = TextHeight(env, f);
  const bLineSymbol = (rDiagram.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_LINE || rDiagram.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER);
  const nSymbolH = Math.round(nLine * 0.7);
  const nSymbolW = bLineSymbol ? nSymbolH * 3 : nSymbolH;
  const nXPadding = Math.max(100, Math.round(pLegend.mfCharHeight * PT * 0.33));
  const nYPadding = 100;
  const nXOffset = 100; // between the symbol and its text
  const nRowGap = Math.round(nLine * 0.2);
  const nColGap = nXPadding * 2;
  const bHorizontal = pLegend.mePosition === 'top' || pLegend.mePosition === 'bottom';
  const aWidths = aEntries.map((e) => nSymbolW + nXOffset + TextWidth(env, f, e.sText));
  const nXDistance = Math.trunc(rPageSize.Width * constPageLayoutDistancePercentage);
  const nYDistance = Math.trunc(rPageSize.Height * constPageLayoutDistancePercentage);
  // the entries in columns (horizontal legends wrap into rows)
  let aRows: number[][];
  if (bHorizontal) {
    aRows = [[]];
    let w = 0;
    const nMax = rRemainingSpace.Width - 2 * nXPadding;
    aEntries.forEach((_, i) => {
      const ew = aWidths[i]! + (aRows[aRows.length - 1]!.length ? nColGap : 0);
      if (w + ew > nMax && aRows[aRows.length - 1]!.length) { aRows.push([]); w = 0; }
      aRows[aRows.length - 1]!.push(i);
      w += aWidths[i]! + (aRows[aRows.length - 1]!.length > 1 ? nColGap : 0);
    });
  } else aRows = aEntries.map((_, i) => [i]);
  const nRowH = Math.max(nLine, nSymbolH);
  const nW = (bHorizontal ? Math.max(...aRows.map((r) => r.reduce((a, i, k) => a + aWidths[i]! + (k ? nColGap : 0), 0))) : Math.max(...aWidths)) + 2 * nXPadding;
  const nH = aRows.length * nRowH + (aRows.length - 1) * nRowGap + 2 * nYPadding;
  let x: number, y: number;
  switch (pLegend.mePosition) {
    case 'start':
      x = rRemainingSpace.X + nXDistance; y = rRemainingSpace.Y + (rRemainingSpace.Height - nH) / 2;
      rRemainingSpace.X += nW + nXDistance; rRemainingSpace.Width -= nW + nXDistance;
      break;
    case 'top':
      x = rRemainingSpace.X + (rRemainingSpace.Width - nW) / 2; y = rRemainingSpace.Y + nYDistance;
      rRemainingSpace.Y += nH + nYDistance; rRemainingSpace.Height -= nH + nYDistance;
      break;
    case 'bottom':
      x = rRemainingSpace.X + (rRemainingSpace.Width - nW) / 2; y = rRemainingSpace.Y + rRemainingSpace.Height - nH - nYDistance;
      rRemainingSpace.Height -= nH + nYDistance;
      break;
    default:
      x = rRemainingSpace.X + rRemainingSpace.Width - nW - nXDistance; y = rRemainingSpace.Y + (rRemainingSpace.Height - nH) / 2;
      rRemainingSpace.Width -= nW + nXDistance;
  }
  aRows.forEach((r, nRow) => {
    let ex = x + nXPadding;
    const ey = y + nYPadding + nRow * (nRowH + nRowGap);
    for (const i of r) {
      const e = aEntries[i]!;
      const sy = ey + (nRowH - nSymbolH) / 2;
      if (bLineSymbol) {
        if (e.pSeries.mbLines) StrokeLine(ctx, ex, sy + nSymbolH / 2, ex + nSymbolW, sy + nSymbolH / 2, e.sColor, e.pSeries.mnLineWidth);
        if (e.pSeries.maSymbol.meStyle !== 'none') PaintSymbol(ctx, e.pSeries.maSymbol.mnStandardSymbol, ex + nSymbolW / 2, sy + nSymbolH / 2, nSymbolH, e.sColor);
      } else {
        ctx.fillStyle = e.sColor;
        ctx.fillRect(ex, sy, nSymbolW, nSymbolH);
      }
      DrawText(ctx, env, f, e.sText, ex + nSymbolW + nXOffset, ey + (nRowH - nLine) / 2);
      ex += aWidths[i]! + nColGap;
    }
  });
}

/** An axis' scale and labels: the explicit scale and increment and the ticks with their texts. */
interface AxisScale { scale: ExplicitScaleData; incr: ExplicitIncrementData; aTicks: number[]; aLabels: string[] }

/** The minimum and maximum of the values a plotter shows on the Y axis (MinimumAndMaximumSupplier). */
function ValueRange(rDiagram: Diagram, rData: ExplicitData): { fMin: number; fMax: number } {
  let fMin = NaN, fMax = NaN;
  const expand = (v: number) => { if (!Number.isFinite(v)) return; if (Number.isNaN(fMin) || v < fMin) fMin = v; if (Number.isNaN(fMax) || v > fMax) fMax = v; };
  if (rDiagram.meStacking === 'percent') return { fMin: 0, fMax: 1 };
  if (rDiagram.meStacking === 'stacked' && rDiagram.meChartType !== CHART2_SERVICE_NAME_CHARTTYPE_SCATTER) {
    for (let i = 0; i < rData.nPoints; i++) {
      let fPos = 0, fNeg = 0;
      for (const s of rData.aSeries) { const v = s.aY[i] ?? NaN; if (!Number.isFinite(v)) continue; if (v >= 0) fPos += v; else fNeg += v; }
      expand(fPos); expand(fNeg);
    }
  } else for (const s of rData.aSeries) s.aY.forEach(expand);
  return { fMin, fMax };
}

/** VCoordinateSystem::prepareAutomaticAxisScaling with ScaleAutomatism: a value axis' scale. */
function ValueScale(rAxis: Axis, fMin: number, fMax: number, bYDimension: boolean, bPercent: boolean, nAxisLength: number, nLabelSize: number): ExplicitScaleData & { incr: ExplicitIncrementData } {
  const aAuto = new ScaleAutomatism({ ...rAxis.maScale, AxisType: bPercent ? 'percent' : 'realnumber', ShiftedCategoryPosition: false });
  if (Number.isFinite(fMin)) aAuto.expandValueRange(fMin, fMax);
  // VSeriesPlotter::isExpand…: the borders at the increment rhythm and away from the values for
  // value axes; towards zero for the Y axis only
  aAuto.setAutoScalingOptions(true, true, bYDimension, bYDimension);
  // VCartesianAxis::estimateMaximumAutoMainIncrementCount
  if (nLabelSize > 0) aAuto.setMaximumAutoMainIncrementCount(Math.trunc(nAxisLength / nLabelSize));
  const { rExplicitScale, rExplicitIncrement } = aAuto.calculateExplicitScaleAndIncrement();
  return { ...rExplicitScale, incr: rExplicitIncrement };
}

function MakeTicks(s: ExplicitScaleData & { incr: ExplicitIncrementData }, env: ChartViewEnvironment, nFormat: string | null | 'percent'): AxisScale {
  const aTicks: number[] = [];
  const d = s.incr.Distance;
  if (d > 0) {
    let v = s.incr.BaseValue + Math.ceil((s.Minimum - s.incr.BaseValue) / d - 1e-9) * d;
    for (let n = 0; v <= s.Maximum + d * 1e-9 && n < 1000; n++, v += d) aTicks.push(Math.abs(v) < d * 1e-9 ? 0 : v);
  }
  return { scale: s, incr: s.incr, aTicks, aLabels: aTicks.map((v) => env.fnFormat(Number(v.toPrecision(12)), nFormat)) };
}

/** Paints a chart model into the rectangle (x, y, w, h) of the device, its size in 1/100 mm given by rSize. */
export function PaintChart(ctx: ChartRenderContext, rModel: ChartModel, x: number, y: number, w: number, h: number, rSize: { Width: number; Height: number }, env: ChartViewEnvironment): void {
  const nW = Math.max(1, rSize.Width), nH = Math.max(1, rSize.Height);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / nW, h / nH);
  ctx.beginPath();
  ctx.rect(0, 0, nW, nH);
  ctx.clip();
  try {
    createShapes2D(ctx, rModel, { Width: nW, Height: nH }, rModel.maTextColor ? { ...env, sTextColor: rModel.maTextColor } : env);
  } finally {
    ctx.restore();
  }
}

/** ChartView::createShapes2D */
function createShapes2D(ctx: ChartRenderContext, rModel: ChartModel, rPageSize: { Width: number; Height: number }, env: ChartViewEnvironment): void {
  // the page background
  if (rModel.maPageFill) { ctx.fillStyle = rModel.maPageFill; ctx.fillRect(0, 0, rPageSize.Width, rPageSize.Height); }
  if (rModel.maPageLine) {
    // the border inside the page, which is clipped at its edge
    const lw = Math.max(18, rModel.maPageLine.mnWidth);
    ctx.beginPath(); ctx.rect(lw / 2, lw / 2, rPageSize.Width - lw, rPageSize.Height - lw); ctx.strokeStyle = rModel.maPageLine.maColor; ctx.lineWidth = lw; ctx.stroke();
  }

  const rDiagram = rModel.mxDiagram;
  const rData = GetExplicitData(rDiagram);
  const aRemainingSpace: Rect = { X: 0, Y: 0, Width: rPageSize.Width, Height: rPageSize.Height };

  //create the main title and subtitle
  PlaceTopTitle(ctx, env, rModel.mxTitle, true, aRemainingSpace, rPageSize);
  PlaceTopTitle(ctx, env, rModel.mxSubTitle, false, aRemainingSpace, rPageSize);
  if (aRemainingSpace.Width <= 0 || aRemainingSpace.Height <= 0) return;

  //create legend
  PlaceLegend(ctx, env, rModel, rData, aRemainingSpace, rPageSize);
  if (aRemainingSpace.Width <= 0 || aRemainingSpace.Height <= 0) return;

  // getAvailablePosAndSizeForDiagram
  const bPie = rDiagram.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_PIE;
  let nXDistance = Math.trunc(rPageSize.Width * constPageLayoutDistancePercentage);
  let nYDistance = Math.trunc(rPageSize.Height * constPageLayoutDistancePercentage);
  // Only pie chart uses fixed size margins
  if (bPie) { nXDistance = constPageLayoutFixedDistance; nYDistance = constPageLayoutFixedDistance; }
  const aDiagram: Rect = { X: aRemainingSpace.X + nXDistance, Y: aRemainingSpace.Y + nYDistance, Width: aRemainingSpace.Width - 2 * nXDistance, Height: aRemainingSpace.Height - 2 * nYDistance };
  if (aDiagram.Width <= 0 || aDiagram.Height <= 0) return;

  if (bPie) PaintPie(ctx, env, rDiagram, rData, aDiagram);
  else PaintCartesian(ctx, env, rDiagram, rData, aDiagram, rPageSize);
}

/** PieChart: the wedges of the first series (a donut: one ring per series), clockwise from the starting angle. */
function PaintPie(ctx: ChartRenderContext, env: ChartViewEnvironment, rDiagram: Diagram, rData: ExplicitData, r: Rect): void {
  const aSeries = rDiagram.mbUseRings ? rData.aSeries : rData.aSeries.slice(0, 1);
  if (!aSeries.length) return;
  const fRadius = Math.min(r.Width, r.Height) / 2;
  const cx = r.X + r.Width / 2, cy = r.Y + r.Height / 2;
  const nRings = aSeries.length;
  // a donut's hole is half of the radius split among the rings (the inner ring starts at 0.5)
  const fInner = rDiagram.mbUseRings ? 0.5 : 0;
  const aLabels: { x: number; y: number; s: string }[] = [];
  aSeries.forEach((s, nRing) => {
    const fOuterR = fRadius * (fInner + ((1 - fInner) * (nRing + 1)) / nRings);
    const fInnerR = fRadius * (fInner + ((1 - fInner) * nRing) / nRings);
    const aVals = s.aY.map((v) => (Number.isFinite(v) ? Math.abs(v) : 0));
    const fSum = aVals.reduce((a, b) => a + b, 0);
    if (fSum <= 0) return;
    // the starting angle counts counter-clockwise from 3 o'clock; screen angles run clockwise
    let a = (-rDiagram.mnStartingAngle * Math.PI) / 180;
    aVals.forEach((v, i) => {
      const da = (v / fSum) * 2 * Math.PI;
      if (da <= 0) return;
      ctx.beginPath();
      if (fInnerR > 0) {
        ctx.moveTo(cx + fInnerR * Math.cos(a), cy + fInnerR * Math.sin(a));
        ctx.lineTo(cx + fOuterR * Math.cos(a), cy + fOuterR * Math.sin(a));
        ArcTo(ctx, cx, cy, fOuterR, a, a + da);
        ctx.lineTo(cx + fInnerR * Math.cos(a + da), cy + fInnerR * Math.sin(a + da));
        ArcTo(ctx, cx, cy, fInnerR, a + da, a);
      } else {
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + fOuterR * Math.cos(a), cy + fOuterR * Math.sin(a));
        ArcTo(ctx, cx, cy, fOuterR, a, a + da);
      }
      ctx.closePath();
      ctx.fillStyle = PointColor(s.pSeries, i, rDiagram.mbVaryColorsByPoint);
      ctx.fill();
      const sLabel = DataLabel(env, s.pSeries, s.aY[i]!, v / fSum, rData.aCategories[i] ?? '');
      if (sLabel) {
        const fMid = a + da / 2, fR = fInnerR > 0 ? (fInnerR + fOuterR) / 2 : fOuterR * 0.65;
        aLabels.push({ x: cx + fR * Math.cos(fMid), y: cy + fR * Math.sin(fMid), s: sLabel });
      }
      a += da;
    });
  });
  const f = font(10);
  for (const l of aLabels) DrawText(ctx, env, f, l.s, l.x - TextWidth(env, f, l.s) / 2, l.y - TextHeight(env, f) / 2);
}

/** The text of a data label (VSeriesPlotter::getLabelTextForValue), empty when none is shown. */
function DataLabel(env: ChartViewEnvironment, pSeries: DataSeries, fValue: number, fPercent: number, sCategory: string): string {
  const a: string[] = [];
  if (pSeries.mbShowCategory) a.push(sCategory);
  if (pSeries.mbShowNumber && Number.isFinite(fValue)) a.push(env.fnFormat(fValue, pSeries.GetSequence('values-y')?.mxValues?.getNumberFormatByIndex(0) ?? null));
  if (pSeries.mbShowPercent && Number.isFinite(fPercent)) a.push(env.fnFormat(fPercent, 'percent'));
  return a.join(' ');
}

/**
 * The cartesian charts: the axes' scales, the space of their labels and titles, the wall, the grids,
 * the axes and the series.
 */
function PaintCartesian(ctx: ChartRenderContext, env: ChartViewEnvironment, rDiagram: Diagram, rData: ExplicitData, aSpace: Rect, rPageSize: { Width: number; Height: number }): void {
  const bSwap = rDiagram.mbSwapXAndY;
  const bXY = rDiagram.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;
  const bColumn = rDiagram.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_COLUMN;
  const bPercent = rDiagram.meStacking === 'percent' && !bXY;
  const xAxis = rDiagram.maXAxis, yAxis = rDiagram.maYAxis;
  const fX = font(xAxis.mfCharHeight), fY = font(yAxis.mfCharHeight);
  const nLineX = TextHeight(env, fX), nLineY = TextHeight(env, fY);

  // The value axis (Y) and, for XY charts, the X axis: first with the whole space as length
  const { fMin, fMax } = ValueRange(rDiagram, rData);
  const yFormat = bPercent ? 'percent' : yAxis.maNumberFormat ?? rData.aSeries[0]?.pSeries.GetSequence('values-y')?.mxValues?.getNumberFormatByIndex(0) ?? null;
  const yLen0 = bSwap ? aSpace.Width : aSpace.Height;
  let yScale = MakeTicks(ValueScale(yAxis, fMin, fMax, true, bPercent, yLen0, bSwap ? 0 : nLineY), env, yFormat);
  if (bSwap) {
    // horizontal value axis: as many labels as fit side by side
    const nMaxW = Math.max(1, ...yScale.aLabels.map((l) => TextWidth(env, fY, l))) + 200;
    yScale = MakeTicks(ValueScale(yAxis, fMin, fMax, true, bPercent, yLen0, nMaxW), env, yFormat);
  }
  let xScale: AxisScale | null = null;
  if (bXY) {
    let fXMin = NaN, fXMax = NaN;
    for (const s of rData.aSeries) (s.aX ?? s.aY.map((_, i) => i + 1)).forEach((v) => { if (!Number.isFinite(v)) return; if (Number.isNaN(fXMin) || v < fXMin) fXMin = v; if (Number.isNaN(fXMax) || v > fXMax) fXMax = v; });
    const xFormat = xAxis.maNumberFormat ?? rData.aSeries[0]?.pSeries.GetSequence('values-x')?.mxValues?.getNumberFormatByIndex(0) ?? null;
    xScale = MakeTicks(ValueScale(xAxis, fXMin, fXMax, false, false, aSpace.Width, 0), env, xFormat);
    const nMaxW = Math.max(1, ...xScale.aLabels.map((l) => TextWidth(env, fX, l))) + 200;
    xScale = MakeTicks(ValueScale(xAxis, fXMin, fXMax, false, false, aSpace.Width, nMaxW), env, xFormat);
  }
  const nCat = Math.max(1, rData.nPoints);
  const bShifted = bColumn; // ChartTypeTemplate::adaptScales: shifted for columns and bars

  // the axes' sizes: the labels outside the diagram, and the titles beyond them
  const vertAxis = bSwap ? xAxis : yAxis, horzAxis = bSwap ? yAxis : xAxis;
  const fVert = bSwap ? fX : fY, fHorz = bSwap ? fY : fX;
  const vertLabels = bSwap ? (bXY ? xScale!.aLabels : rData.aCategories) : yScale.aLabels;
  const nVertLabelW = vertAxis.mbShow ? Math.max(0, ...vertLabels.map((l) => TextWidth(env, fVert, l))) + AXIS2D_TICKLENGTH + AXIS2D_TICKLABELSPACING : 0;
  const vTitle = vertAxis.mxTitle?.maText ? vertAxis.mxTitle : null, hTitle = horzAxis.mxTitle?.maText ? horzAxis.mxTitle : null;
  const vTitleSize = vTitle ? TitleSize(env, vTitle) : null, hTitleSize = hTitle ? TitleSize(env, hTitle) : null;
  // TITLE_AT_STANDARD_Y_AXIS_POSITION: 450 from the axis' labels; X: 420
  const nLeft = nVertLabelW + (vTitleSize ? vTitleSize.Height + 450 : 0);
  const plotW0 = aSpace.Width - nLeft - 100;
  // the horizontal axis' labels: broken into lines when they do not fit their slot
  const horzIsCategory = !bSwap && !bXY;
  const nSlot = horzIsCategory ? plotW0 / nCat : 0;
  const horzLabels = !bSwap ? (bXY ? xScale!.aLabels : rData.aCategories) : yScale.aLabels;
  const aHorzLines = horzIsCategory ? horzLabels.map((l) => BreakText(env, fHorz, l, Math.max(1, nSlot * 0.9))) : horzLabels.map((l) => [l]);
  const nHorzLines = Math.max(1, ...aHorzLines.map((l) => l.length));
  const nHorzLabelH = horzAxis.mbShow ? nHorzLines * (bSwap ? nLineY : nLineX) + AXIS2D_TICKLENGTH + AXIS2D_TICKLABELSPACING : 0;
  const nBottom = nHorzLabelH + (hTitleSize ? hTitleSize.Height + 420 - Math.trunc(rPageSize.Height * constPageLayoutDistancePercentage) : 0);
  // the top half of the highest vertical label sticks out above the diagram
  const plot: Rect = { X: aSpace.X + nLeft, Y: aSpace.Y + (vertAxis.mbShow ? nLineY / 2 : 0), Width: Math.max(1, plotW0), Height: 0 };
  plot.Height = Math.max(1, aSpace.Y + aSpace.Height - nBottom - plot.Y);

  // the scales again for the axes' real lengths
  if (!bSwap) {
    yScale = MakeTicks(ValueScale(yAxis, fMin, fMax, true, bPercent, plot.Height, nLineY), env, yFormat);
  }

  // value ↔ position
  const yMin = yScale.scale.Minimum, yMax = yScale.scale.Maximum;
  const bReverseY = !!yAxis.maScale.Reverse;
  const posY = (v: number): number => {
    const t = (v - yMin) / (yMax - yMin || 1);
    const tt = bReverseY ? 1 - t : t;
    return bSwap ? plot.X + tt * plot.Width : plot.Y + plot.Height - tt * plot.Height;
  };
  const catMin = 0, catMax = bShifted ? nCat : Math.max(1, nCat - 1);
  const bReverseX = !!xAxis.maScale.Reverse;
  const posCat = (fCat: number): number => {
    let t: number;
    if (xScale) t = (fCat - xScale.scale.Minimum) / (xScale.scale.Maximum - xScale.scale.Minimum || 1);
    else t = nCat === 1 && !bShifted ? 0.5 : (fCat - catMin) / (catMax - catMin || 1);
    if (bReverseX) t = 1 - t;
    return bSwap ? plot.Y + plot.Height - t * plot.Height : plot.X + t * plot.Width;
  };
  // the position of a category's middle
  const catPos = (i: number): number => posCat(bShifted ? i + 0.5 : i);
  const catLen = bSwap ? plot.Height : plot.Width;

  // the wall
  if (rDiagram.maWallFill) { ctx.fillStyle = rDiagram.maWallFill; ctx.fillRect(plot.X, plot.Y, plot.Width, plot.Height); }

  // the grids (VCartesianGrid): main lines at the ticks, minor ones halfway
  const valueGrid = (a: Axis, sc: AxisScale, pos: (v: number) => number, bVertLines: boolean) => {
    const gridColor = a.maGridColor;
    if (a.mbMinorGrid) for (let k = 0; k + 1 < sc.aTicks.length; k++) {
      const p = pos((sc.aTicks[k]! + sc.aTicks[k + 1]!) / 2);
      if (bVertLines) StrokeLine(ctx, p, plot.Y, p, plot.Y + plot.Height, '#dddddd', 0); else StrokeLine(ctx, plot.X, p, plot.X + plot.Width, p, '#dddddd', 0);
    }
    if (a.mbMajorGrid) for (const v of sc.aTicks) {
      const p = pos(v);
      if (bVertLines) StrokeLine(ctx, p, plot.Y, p, plot.Y + plot.Height, gridColor, 0); else StrokeLine(ctx, plot.X, p, plot.X + plot.Width, p, gridColor, 0);
    }
  };
  valueGrid(yAxis, yScale, posY, bSwap);
  if (xScale) valueGrid(xAxis, xScale, posCat, bSwap);
  else if (xAxis.mbMajorGrid) for (let i = 0; i <= (bShifted ? nCat : nCat - 1); i++) {
    const p = posCat(i);
    const gridColor = xAxis.maGridColor;
    if (bSwap) StrokeLine(ctx, plot.X, p, plot.X + plot.Width, p, gridColor, 0); else StrokeLine(ctx, p, plot.Y, p, plot.Y + plot.Height, gridColor, 0);
  }
  if (rDiagram.maWallLine) { ctx.beginPath(); ctx.rect(plot.X, plot.Y, plot.Width, plot.Height); ctx.strokeStyle = rDiagram.maWallLine.maColor; ctx.lineWidth = Math.max(18, rDiagram.maWallLine.mnWidth); ctx.stroke(); }

  // the series, clipped to the diagram
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.X - 1, plot.Y - 1, plot.Width + 2, plot.Height + 2);
  ctx.clip();
  const aLabels: { x: number; y: number; s: string; bCentre: boolean }[] = [];
  const fOrigin = Math.min(Math.max(yScale.scale.Origin, yMin), yMax);
  if (bColumn) PaintColumns(ctx, env, rDiagram, rData, posY, catPos, catLen / nCat, fOrigin, bSwap, aLabels);
  else if (rDiagram.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_AREA) PaintAreas(ctx, rDiagram, rData, posY, catPos, fOrigin, bSwap);
  if (rDiagram.meChartType === CHART2_SERVICE_NAME_CHARTTYPE_LINE || bXY) PaintLines(ctx, env, rDiagram, rData, posY, bXY ? posCat : catPos, bSwap, bXY, aLabels);
  ctx.restore();

  // the axes: lines, tick marks and labels (VCartesianAxis)
  const axisColor = '#b3b3b3';
  // the value axis crosses the category axis at the origin; the category axis is at the bottom (left for bars)
  const crossY = posY(fOrigin);
  if (horzAxis.mbShow) {
    const yLine = bSwap ? plot.Y + plot.Height : (xScale ? plot.Y + plot.Height : crossY);
    if (horzAxis.mbShowLine) StrokeLine(ctx, plot.X, yLine, plot.X + plot.Width, yLine, horzAxis.maLine.maColor || axisColor, horzAxis.maLine.mnWidth);
    const nLine = bSwap ? nLineY : nLineX;
    const yLabel = plot.Y + plot.Height + AXIS2D_TICKLENGTH + AXIS2D_TICKLABELSPACING;
    if (bSwap || xScale) {
      const sc = bSwap ? yScale : xScale!, pos = bSwap ? posY : posCat;
      let nLastRight = -Infinity;
      sc.aTicks.forEach((v, k) => {
        const p = pos(v);
        StrokeLine(ctx, p, plot.Y + plot.Height, p, plot.Y + plot.Height + AXIS2D_TICKLENGTH, axisColor, 0);
        const l = sc.aLabels[k]!, lw = TextWidth(env, fHorz, l);
        if (p - lw / 2 < nLastRight + 50) return;
        DrawText(ctx, env, fHorz, l, p - lw / 2, yLabel);
        nLastRight = p + lw / 2;
      });
    } else {
      for (let i = 0; i <= (bShifted ? nCat : nCat - 1); i++) { const p = posCat(i); StrokeLine(ctx, p, yLine, p, yLine + AXIS2D_TICKLENGTH, axisColor, 0); }
      // labels that still overlap are thinned out
      const nMaxW = Math.max(1, ...aHorzLines.map((ls) => Math.max(...ls.map((l) => TextWidth(env, fHorz, l)))));
      const nStep = Math.max(1, Math.ceil(nMaxW / Math.max(1, catLen / nCat) - 0.0001));
      for (let i = 0; i < nCat; i += nStep) {
        const p = catPos(i);
        aHorzLines[i]?.forEach((l, k) => DrawText(ctx, env, fHorz, l, p - TextWidth(env, fHorz, l) / 2, yLine + AXIS2D_TICKLENGTH + AXIS2D_TICKLABELSPACING + k * nLine));
      }
    }
    if (hTitle && hTitleSize) DrawTitle(ctx, env, hTitle, plot.X + plot.Width / 2, plot.Y + plot.Height + nHorzLabelH + 420 - Math.trunc(rPageSize.Height * constPageLayoutDistancePercentage) + hTitleSize.Height / 2 - 200);
  }
  if (vertAxis.mbShow) {
    const xLine = bSwap ? (xScale ? plot.X : crossY) : plot.X;
    if (vertAxis.mbShowLine) StrokeLine(ctx, xLine, plot.Y, xLine, plot.Y + plot.Height, vertAxis.maLine.maColor || axisColor, vertAxis.maLine.mnWidth);
    const xRight = plot.X - AXIS2D_TICKLENGTH - AXIS2D_TICKLABELSPACING;
    if (!bSwap || xScale) {
      const sc = bSwap ? xScale! : yScale, pos = bSwap ? posCat : posY;
      sc.aTicks.forEach((v, k) => {
        const p = pos(v);
        StrokeLine(ctx, plot.X - AXIS2D_TICKLENGTH, p, plot.X, p, axisColor, 0);
        const l = sc.aLabels[k]!;
        DrawText(ctx, env, fVert, l, xRight - TextWidth(env, fVert, l), p - nLineY / 2);
      });
    } else {
      for (let i = 0; i <= nCat; i++) { const p = posCat(i); StrokeLine(ctx, xLine - AXIS2D_TICKLENGTH, p, xLine, p, axisColor, 0); }
      const nStep = Math.max(1, Math.ceil(nLineX / Math.max(1, catLen / nCat)));
      for (let i = 0; i < nCat; i += nStep) {
        const l = rData.aCategories[i] ?? '';
        DrawText(ctx, env, fVert, l, xRight - TextWidth(env, fVert, l), catPos(i) - nLineX / 2);
      }
    }
    if (vTitle && vTitleSize) DrawTitle(ctx, env, vTitle, plot.X - nVertLabelW - 450 + vTitleSize.Height / 2 - 100, plot.Y + plot.Height / 2, true);
  }

  // the data labels over everything
  const fl = font(10);
  for (const l of aLabels) {
    const lw = TextWidth(env, fl, l.s), lh = TextHeight(env, fl);
    DrawText(ctx, env, fl, l.s, l.x - lw / 2, l.bCentre ? l.y - lh / 2 : l.y - lh - 50);
  }
}

/** BarChart: the bars of each category in their slots (stacked in one slot), from the origin to the value. */
function PaintColumns(ctx: ChartRenderContext, env: ChartViewEnvironment, rDiagram: Diagram, rData: ExplicitData, posY: (v: number) => number, catPos: (i: number) => number,
  fCatLen: number, fOrigin: number, bSwap: boolean, aLabels: { x: number; y: number; s: string; bCentre: boolean }[]): void {
  const bStacked = rDiagram.meStacking !== 'none';
  const nSeries = rData.aSeries.length;
  const aPos = new CategoryPositionHelper(bStacked ? 1 : nSeries, 1.0);
  aPos.setOuterDistance(rDiagram.mnGapWidth / 100);
  aPos.setInnerDistance(-rDiagram.mnOverlap / 100);
  const fSlot = aPos.getScaledSlotWidth() * fCatLen;
  const aSums = Array.from({ length: rData.nPoints }, (_, i) => rData.aSeries.reduce((a, s) => a + (Number.isFinite(s.aY[i]!) ? Math.abs(s.aY[i]!) : 0), 0));
  const aPosBase = new Array<number>(rData.nPoints).fill(0), aNegBase = new Array<number>(rData.nPoints).fill(0);
  rData.aSeries.forEach((s, nSeriesIndex) => {
    for (let i = 0; i < rData.nPoints; i++) {
      let v = s.aY[i] ?? NaN;
      if (!Number.isFinite(v)) continue;
      const fRaw = v;
      if (rDiagram.meStacking === 'percent') v = aSums[i] ? v / aSums[i]! : 0;
      let f0 = fOrigin, f1 = v;
      if (bStacked) {
        // isSeparateStackingForDifferentSigns: positive values stack up, negative ones down
        if (v >= 0) { f0 = aPosBase[i]!; f1 = f0 + v; aPosBase[i] = f1; } else { f0 = aNegBase[i]!; f1 = f0 + v; aNegBase[i] = f1; }
      }
      const fCentreUnit = aPos.getScaledSlotPos(0, bStacked ? 0 : nSeriesIndex);
      const c = catPos(i) + fCentreUnit * fCatLen * (bSwap ? -1 : 1);
      const p0 = posY(f0), p1 = posY(f1);
      ctx.fillStyle = PointColor(s.pSeries, i, rDiagram.mbVaryColorsByPoint);
      if (bSwap) ctx.fillRect(Math.min(p0, p1), c - fSlot / 2, Math.abs(p1 - p0), fSlot);
      else ctx.fillRect(c - fSlot / 2, Math.min(p0, p1), fSlot, Math.abs(p1 - p0));
      const sLabel = DataLabel(env, s.pSeries, fRaw, aSums[i] ? Math.abs(fRaw) / aSums[i]! : NaN, rData.aCategories[i] ?? '');
      if (sLabel) {
        if (bSwap) aLabels.push({ x: bStacked ? (p0 + p1) / 2 : p1 + 300, y: c, s: sLabel, bCentre: true });
        else aLabels.push({ x: c, y: bStacked ? (p0 + p1) / 2 : p1, s: sLabel, bCentre: bStacked });
      }
    }
  });
}

/** AreaChart's areas: each series down to the origin or to the series below it when stacked. */
function PaintAreas(ctx: ChartRenderContext, rDiagram: Diagram, rData: ExplicitData, posY: (v: number) => number, catPos: (i: number) => number, fOrigin: number, bSwap: boolean): void {
  const n = rData.nPoints;
  if (!n) return;
  const aSums = Array.from({ length: n }, (_, i) => rData.aSeries.reduce((a, s) => a + (Number.isFinite(s.aY[i]!) ? Math.abs(s.aY[i]!) : 0), 0));
  let aBase = new Array<number>(n).fill(fOrigin);
  const pt = (c: number, v: number): [number, number] => (bSwap ? [posY(v), c] : [c, posY(v)]);
  const aPolys: { pts: [number, number][]; sColor: string }[] = [];
  for (const s of rData.aSeries) {
    const aTop = aBase.map((b, i) => {
      let v = s.aY[i] ?? NaN;
      if (!Number.isFinite(v)) v = 0;
      if (rDiagram.meStacking === 'percent') v = aSums[i] ? v / aSums[i]! : 0;
      return rDiagram.meStacking !== 'none' ? b + v : v;
    });
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) pts.push(pt(catPos(i), aTop[i]!));
    for (let i = n - 1; i >= 0; i--) pts.push(pt(catPos(i), rDiagram.meStacking !== 'none' ? aBase[i]! : fOrigin));
    aPolys.push({ pts, sColor: s.pSeries.maColor });
    if (rDiagram.meStacking !== 'none') aBase = aTop;
  }
  for (const p of aPolys) { PolyPath(ctx, p.pts, true); ctx.fillStyle = p.sColor; ctx.fill(); }
}

/** The lines and symbols of line and XY charts (AreaChart with lines). */
function PaintLines(ctx: ChartRenderContext, env: ChartViewEnvironment, rDiagram: Diagram, rData: ExplicitData, posY: (v: number) => number, posX: (i: number) => number,
  bSwap: boolean, bXY: boolean, aLabels: { x: number; y: number; s: string; bCentre: boolean }[]): void {
  const n = rData.nPoints;
  const aSums = Array.from({ length: n }, (_, i) => rData.aSeries.reduce((a, s) => a + (Number.isFinite(s.aY[i]!) ? Math.abs(s.aY[i]!) : 0), 0));
  let aBase = new Array<number>(n).fill(0);
  for (const s of rData.aSeries) {
    const aPts: ([number, number] | null)[] = [];
    const aTop: number[] = [];
    for (let i = 0; i < n; i++) {
      let v = s.aY[i] ?? NaN;
      const fx = bXY ? (s.aX ? s.aX[i] ?? NaN : i + 1) : i;
      if (!bXY && rDiagram.meStacking !== 'none') {
        if (rDiagram.meStacking === 'percent') v = aSums[i] ? (Number.isFinite(v) ? v : 0) / aSums[i]! : NaN;
        v = (Number.isFinite(v) ? v : 0) + aBase[i]!;
      }
      aTop.push(v);
      if (!Number.isFinite(v) || !Number.isFinite(fx)) { aPts.push(null); continue; }
      const c = posX(fx), p = posY(v);
      aPts.push(bSwap ? [p, c] : [c, p]);
    }
    if (!bXY && rDiagram.meStacking !== 'none') aBase = aTop.map((v) => (Number.isFinite(v) ? v : 0));
    // the line, with a gap at missing values (MissingValueTreatment LEAVE_GAP)
    if (s.pSeries.mbLines) {
      ctx.strokeStyle = s.pSeries.maColor;
      ctx.lineWidth = Math.max(18, s.pSeries.mnLineWidth);
      ctx.beginPath();
      let bPen = false;
      for (const p of aPts) {
        if (!p) { bPen = false; continue; }
        if (bPen) ctx.lineTo(p[0], p[1]); else { ctx.moveTo(p[0], p[1]); bPen = true; }
      }
      ctx.stroke();
    }
    if (s.pSeries.maSymbol.meStyle !== 'none') for (const p of aPts) if (p) PaintSymbol(ctx, s.pSeries.maSymbol.mnStandardSymbol, p[0], p[1], s.pSeries.maSymbol.mnSize, s.pSeries.maColor);
    aPts.forEach((p, i) => {
      if (!p) return;
      const sLabel = DataLabel(env, s.pSeries, s.aY[i]!, aSums[i] ? Math.abs(s.aY[i]!) / aSums[i]! : NaN, rData.aCategories[i] ?? '');
      if (sLabel) aLabels.push({ x: p[0], y: p[1] - 100, s: sLabel, bCentre: false });
    });
  }
}
