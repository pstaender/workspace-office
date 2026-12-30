// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/inc/ChartModel.hxx reduced
// @upstream chart2/source/model/main/ChartModel.cxx reduced
// @upstream chart2/source/model/main/ChartModel_Persistence.cxx partial
// @upstream chart2/source/model/main/Diagram.cxx reduced
// @upstream chart2/source/model/main/DataSeries.cxx reduced
// @upstream chart2/source/model/main/Axis.cxx reduced
// @upstream chart2/source/model/main/Title.cxx reduced
// @upstream chart2/source/model/main/Legend.cxx reduced
// The chart document model: ChartModel with its visual area, main title and subtitle, page
// background and the diagram, which holds one 2D cartesian coordinate system (or the polar one of
// a pie) with one chart type, its data series, its categories, an X and a Y axis (scale, title,
// grids, number format), the legend and the wall. Reduced from the UNO object model to plain
// classes: there are no property sets, listeners or modify broadcasting; one diagram has one chart
// type (no combined column and line charts), no secondary axes, no 3D, no error bars, regression
// curves or data tables; a data point keeps only its colour. Models are treated as values: a
// change is made on a clone (Clone()), so that undo can keep the old one.
// The data comes from data sequences (XDataSequence) created by a data provider: Calc's cell
// ranges (ScChart2DataProvider) or the chart's own table (InternalDataProvider).

/** com.sun.star.chart2.data.XDataSequence, reduced: a sequence of values from a source range. */
export interface XDataSequence {
  /** The range as the data provider writes it ("$Sheet1.$B$2:$B$5"), empty for internal data. */
  getSourceRangeRepresentation(): string;
  /** XNumericalDataSequence: the values as numbers (NaN for text and empty cells). */
  getNumericalData(): number[];
  /** XTextualDataSequence: the values as text, formatted as shown. */
  getTextualData(): string[];
  /** The number format code of a value (the cell's), for labels using the source format (getNumberFormatKeyByIndex). */
  getNumberFormatByIndex(nIndex: number): string;
}

/** The role of a sequence in a series (DataSequenceRole). */
export type DataSequenceRole = 'values-y' | 'values-x' | 'categories' | 'values-first' | 'values-last';

/** com.sun.star.chart2.data.XLabeledDataSequence: values and the label (series name) cell. */
export interface LabeledDataSequence {
  mxLabel: XDataSequence | null;
  mxValues: XDataSequence | null;
  meRole: DataSequenceRole;
}

/** The chart types (CHART2_SERVICE_NAME_CHARTTYPE_*). */
export const CHART2_SERVICE_NAME_CHARTTYPE_COLUMN = 'com.sun.star.chart2.ColumnChartType';
export const CHART2_SERVICE_NAME_CHARTTYPE_LINE = 'com.sun.star.chart2.LineChartType';
export const CHART2_SERVICE_NAME_CHARTTYPE_AREA = 'com.sun.star.chart2.AreaChartType';
export const CHART2_SERVICE_NAME_CHARTTYPE_PIE = 'com.sun.star.chart2.PieChartType';
export const CHART2_SERVICE_NAME_CHARTTYPE_SCATTER = 'com.sun.star.chart2.ScatterChartType';
export type ChartTypeName = typeof CHART2_SERVICE_NAME_CHARTTYPE_COLUMN | typeof CHART2_SERVICE_NAME_CHARTTYPE_LINE
  | typeof CHART2_SERVICE_NAME_CHARTTYPE_AREA | typeof CHART2_SERVICE_NAME_CHARTTYPE_PIE | typeof CHART2_SERVICE_NAME_CHARTTYPE_SCATTER;

/** StackingDirection with the percent stacking of the Y axis (AxisType::PERCENT). */
export type ChartStacking = 'none' | 'stacked' | 'percent';

/** LegendPosition (LINE_START, LINE_END, PAGE_START, PAGE_END) */
export type LegendPosition = 'start' | 'end' | 'top' | 'bottom';

/** DEFAULT_PAGE_WIDTH, DEFAULT_PAGE_HEIGHT: the size of a new chart (1/100 mm). */
export const DEFAULT_PAGE_WIDTH = 16000;
export const DEFAULT_PAGE_HEIGHT = 9000;

/** A line's colour and width (LineStyle SOLID), null for none. */
export interface ChartLine { maColor: string; mnWidth: number }

/** Title: one text, its character height (pt) and weight. */
export class Title {
  maText: string;
  mfCharHeight: number;
  mbBold = false;
  constructor(maText: string, mfCharHeight = 13) { this.maText = maText; this.mfCharHeight = mfCharHeight; }
  Clone(): Title { const t = new Title(this.maText, this.mfCharHeight); t.mbBold = this.mbBold; return t; }
}

/** Legend: its position and whether it is shown (Show). */
export class Legend {
  mePosition: LegendPosition = 'end';
  mbShow = true;
  mfCharHeight = 10;
  Clone(): Legend { const l = new Legend(); l.mePosition = this.mePosition; l.mbShow = this.mbShow; l.mfCharHeight = this.mfCharHeight; return l; }
}

/** ScaleData, reduced: the explicit minimum, maximum, main interval and origin (undefined: automatic). */
export interface ScaleData { Minimum?: number; Maximum?: number; Distance?: number; Origin?: number; Logarithmic?: boolean; Reverse?: boolean }

/** Axis: shown, its title, grids, scale and label number format. */
export class Axis {
  mbShow = true;
  mxTitle: Title | null = null;
  mbMajorGrid = false;
  mbMinorGrid = false;
  maScale: ScaleData = {};
  /** The labels' number format code; null: the source format (LinkNumberFormatToSource). */
  maNumberFormat: string | null = null;
  mfCharHeight = 10;
  maLine: ChartLine = { maColor: '#b3b3b3', mnWidth: 0 };
  /** The axis line's LineStyle (false: NONE, the labels without a line). */
  mbShowLine = true;
  /** The grids' line colour (GridProperties LineColor). */
  maGridColor = '#b3b3b3';
  Clone(): Axis {
    const a = new Axis();
    a.mbShow = this.mbShow;
    a.mxTitle = this.mxTitle?.Clone() ?? null;
    a.mbMajorGrid = this.mbMajorGrid;
    a.mbMinorGrid = this.mbMinorGrid;
    a.maScale = { ...this.maScale };
    a.maNumberFormat = this.maNumberFormat;
    a.mfCharHeight = this.mfCharHeight;
    a.maLine = { ...this.maLine };
    a.mbShowLine = this.mbShowLine;
    a.maGridColor = this.maGridColor;
    return a;
  }
}

/** The symbol of a line or scatter series (Symbol with SymbolStyle NONE, STANDARD). */
export interface ChartSymbol { meStyle: 'none' | 'standard'; mnStandardSymbol: number; mnSize: number }

/** DataSeries: its sequences, colour, line, symbol and data labels; data points with their own colour. */
export class DataSeries {
  maSequences: LabeledDataSequence[] = [];
  /** Color (FillColor of bars, areas and wedges, LineColor of lines). */
  maColor: string;
  /** LineWidth (1/100 mm) of lines; 0 is a hairline. */
  mnLineWidth = 0;
  /** LineStyle NONE: a scatter series of symbols only. */
  mbLines = true;
  maSymbol: ChartSymbol = { meStyle: 'none', mnStandardSymbol: 0, mnSize: 250 };
  /** Label (DataPointLabel): ShowNumber, ShowNumberInPercent, ShowCategoryName, ShowSeriesName */
  mbShowNumber = false;
  mbShowPercent = false;
  mbShowCategory = false;
  /** The colours of attributed data points (by index). */
  maPointColors = new Map<number, string>();
  constructor(maColor: string) { this.maColor = maColor; }

  /** The sequence of a role. */
  GetSequence(eRole: DataSequenceRole): LabeledDataSequence | undefined { return this.maSequences.find((s) => s.meRole === eRole); }
  /** The values (role values-y). */
  GetValues(): number[] { return this.GetSequence('values-y')?.mxValues?.getNumericalData() ?? []; }
  /** DataSeriesHelper::getDataSeriesLabel: the label cell's text. */
  GetLabel(nIndex: number): string {
    const pLabel = this.GetSequence('values-y')?.mxLabel;
    const s = pLabel?.getTextualData().filter((t) => t !== '').join(' ');
    return s || `Column ${String.fromCharCode(65 + (nIndex % 26))}`;
  }
  Clone(): DataSeries {
    const s = new DataSeries(this.maColor);
    s.maSequences = this.maSequences.map((q) => ({ ...q }));
    s.mnLineWidth = this.mnLineWidth;
    s.mbLines = this.mbLines;
    s.maSymbol = { ...this.maSymbol };
    s.mbShowNumber = this.mbShowNumber;
    s.mbShowPercent = this.mbShowPercent;
    s.mbShowCategory = this.mbShowCategory;
    s.maPointColors = new Map(this.maPointColors);
    return s;
  }
}

/** Diagram: the chart type with its options, the series, categories, axes, legend and wall. */
export class Diagram {
  meChartType: ChartTypeName = CHART2_SERVICE_NAME_CHARTTYPE_COLUMN;
  /** SwapXAndY: horizontal bars. */
  mbSwapXAndY = false;
  meStacking: ChartStacking = 'none';
  /** GapwidthSequence and OverlapSequence (percent) of column charts. */
  mnGapWidth = 100;
  mnOverlap = 0;
  /** VaryColorsByPoint: each wedge of a pie in its own colour. */
  mbVaryColorsByPoint = false;
  /** UseRings: a donut. */
  mbUseRings = false;
  /** StartingAngle of a pie (degrees, counter-clockwise from 3 o'clock). */
  mnStartingAngle = 90;
  maSeries: DataSeries[] = [];
  mxCategories: XDataSequence | null = null;
  maXAxis = new Axis();
  maYAxis = new Axis();
  mxLegend: Legend | null = new Legend();
  /** The wall's fill and border (insertDefaultChart: no fill, gray30 border). */
  maWallFill: string | null = null;
  maWallLine: ChartLine | null = { maColor: '#b3b3b3', mnWidth: 0 };

  constructor() { this.maYAxis.mbMajorGrid = true; }

  Clone(): Diagram {
    const d = new Diagram();
    d.meChartType = this.meChartType;
    d.mbSwapXAndY = this.mbSwapXAndY;
    d.meStacking = this.meStacking;
    d.mnGapWidth = this.mnGapWidth;
    d.mnOverlap = this.mnOverlap;
    d.mbVaryColorsByPoint = this.mbVaryColorsByPoint;
    d.mbUseRings = this.mbUseRings;
    d.mnStartingAngle = this.mnStartingAngle;
    d.maSeries = this.maSeries.map((s) => s.Clone());
    d.mxCategories = this.mxCategories;
    d.maXAxis = this.maXAxis.Clone();
    d.maYAxis = this.maYAxis.Clone();
    d.mxLegend = this.mxLegend?.Clone() ?? null;
    d.maWallFill = this.maWallFill;
    d.maWallLine = this.maWallLine ? { ...this.maWallLine } : null;
    return d;
  }

  /** Whether the chart type has axes (not a pie). */
  HasAxes(): boolean { return this.meChartType !== CHART2_SERVICE_NAME_CHARTTYPE_PIE; }
  /** Whether the X axis shows categories (not a scatter chart). */
  IsCategoryXAxis(): boolean { return this.meChartType !== CHART2_SERVICE_NAME_CHARTTYPE_SCATTER; }
}

/** The arguments the data was taken with (XDataReceiver::setArguments). */
export interface ChartDataArguments {
  CellRangeRepresentation: string;
  /** ChartDataRowSource: the series in columns or rows. */
  DataRowSource: 'columns' | 'rows';
  FirstCellAsLabel: boolean;
  HasCategories: boolean;
}

export class ChartModel {
  /** The visual area (1/100 mm), the size the chart is laid out for. */
  maVisualAreaSize = { Width: DEFAULT_PAGE_WIDTH, Height: DEFAULT_PAGE_HEIGHT };
  mxTitle: Title | null = null;
  mxSubTitle: Title | null = null;
  mxDiagram = new Diagram();
  /** The page background (PageBackground: white fill, no border). */
  maPageFill: string | null = '#ffffff';
  maPageLine: ChartLine | null = null;
  /** The colour of the texts (their CharColor, one for the chart); null: automatic, black. */
  maTextColor: string | null = null;
  /** The arguments of the data; null for a chart with its own data. */
  maArguments: ChartDataArguments | null = null;
  /** IncludeHiddenCells */
  mbIncludeHiddenCells = false;

  Clone(): ChartModel {
    const m = new ChartModel();
    m.maVisualAreaSize = { ...this.maVisualAreaSize };
    m.mxTitle = this.mxTitle?.Clone() ?? null;
    m.mxSubTitle = this.mxSubTitle?.Clone() ?? null;
    m.mxDiagram = this.mxDiagram.Clone();
    m.maPageFill = this.maPageFill;
    m.maPageLine = this.maPageLine ? { ...this.maPageLine } : null;
    m.maTextColor = this.maTextColor;
    m.maArguments = this.maArguments ? { ...this.maArguments } : null;
    m.mbIncludeHiddenCells = this.mbIncludeHiddenCells;
    return m;
  }

  /** All the data sequences of the model (the categories and the series'). */
  GetDataSequences(): XDataSequence[] {
    const d = this.mxDiagram;
    const out: XDataSequence[] = [];
    if (d.mxCategories) out.push(d.mxCategories);
    for (const s of d.maSeries) for (const q of s.maSequences) { if (q.mxLabel) out.push(q.mxLabel); if (q.mxValues) out.push(q.mxValues); }
    return out;
  }

  /** A copy with each data sequence replaced by fn's (a reference update), or this one when none changed. */
  MapDataSequences(fn: (s: XDataSequence) => XDataSequence): ChartModel {
    let bChanged = false;
    const map = (s: XDataSequence | null) => { if (!s) return s; const n = fn(s); if (n !== s) bChanged = true; return n; };
    const m = this.Clone();
    const d = m.mxDiagram;
    d.mxCategories = map(d.mxCategories);
    for (const s of d.maSeries) for (const q of s.maSequences) { q.mxLabel = map(q.mxLabel); q.mxValues = map(q.mxValues); }
    return bChanged ? m : this;
  }
}
