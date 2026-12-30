// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/controller/dialogs/DataBrowserModel.cxx reduced
// The data of a chart as the columns of its data table (Data Table dialog): the categories, the X
// values the series share, and each series' own values, with a label above each. Series and rows are
// inserted, removed and moved, and cells changed, in the chart model given (a clone: models are
// values). Reduced: a column's sequence is replaced by one with the new values, as the port keeps no
// internal data table; there are no categories of several levels, error bars, bubble sizes, stock
// roles or number formats, and one chart type per chart.
import { ChartModel, DataSeries, type DataSequenceRole, type LabeledDataSequence, type XDataSequence } from '../../model/main/ChartModel.ts';
import { CachedDataSequence } from '../../tools/InternalDataProvider.ts';
import { getColorByIndex } from '../../tools/ConfigColorScheme.ts';

export type CellValue = number | string;
export type CellType = 'NUMBER' | 'TEXT';

interface tDataColumn {
  /** The series, null for the categories and for shared X values. */
  m_xDataSeries: DataSeries | null;
  m_eRole: DataSequenceRole;
  /** The sequence, null for categories the chart does not have yet. */
  m_xValues: XDataSequence | null;
  m_xLabel: XDataSequence | null;
  m_eCellType: CellType;
}

/** The values of a sequence, numbers where they are ones. */
function ValuesOf(q: XDataSequence | null): CellValue[] {
  if (!q) return [];
  if (q instanceof CachedDataSequence) return [...q.getData()];
  const t = q.getTextualData();
  return q.getNumericalData().map((v, i) => (Number.isNaN(v) ? t[i] ?? '' : v));
}

/** lcl_RepresentationsOfLSeqMatch: the same sequence (the port's cached ones have no representation: equal values). */
function Matches(a: XDataSequence | null | undefined, b: XDataSequence | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const x = ValuesOf(a), y = ValuesOf(b);
  return x.length === y.length && x.every((v, i) => Object.is(v, y[i]));
}

export class DataBrowserModel {
  private readonly m_xChartDocument: ChartModel;
  private m_aColumns: tDataColumn[] = [];

  constructor(xChartDoc: ChartModel) {
    this.m_xChartDocument = xChartDoc;
    this.updateFromModel();
  }

  // --- the series ---

  /** A new series after the one of a column (after the categories: in front), without values. */
  insertDataSeries(nAfterColumnIndex: number): void {
    const d = this.m_xChartDocument.mxDiagram;
    const xSeries = this.m_aColumns[nAfterColumnIndex]?.m_xDataSeries ?? null;
    const xLike = xSeries ?? d.maSeries[0];
    const xNewSeries = xLike ? xLike.Clone() : new DataSeries('');
    // DialogModel::insertSeriesAfter: the colour scheme's colour of the number of series
    xNewSeries.maColor = getColorByIndex(d.maSeries.length);
    xNewSeries.maPointColors = new Map();
    const nRows = this.getMaxRowCount();
    const bShared = this.sharedX() !== null;
    xNewSeries.maSequences = xNewSeries.maSequences.filter((q) => q.meRole === 'values-x').map((q) => (bShared ? q : { ...q, mxValues: new CachedDataSequence(Array<number>(nRows).fill(NaN)) }));
    xNewSeries.maSequences.unshift({ mxLabel: new CachedDataSequence(['']), mxValues: new CachedDataSequence(Array<number>(nRows).fill(NaN)), meRole: 'values-y' });
    d.maSeries.splice(xSeries ? d.maSeries.indexOf(xSeries) + 1 : 0, 0, xNewSeries);
    this.updateFromModel();
  }

  removeDataSeries(nAtColumnIndex: number): void {
    const d = this.m_xChartDocument.mxDiagram;
    const xSeries = this.m_aColumns[nAtColumnIndex]?.m_xDataSeries;
    if (!xSeries) return;
    d.maSeries = d.maSeries.filter((s) => s !== xSeries);
    this.updateFromModel();
  }

  /** The series of a column behind the next one. */
  swapDataSeries(nFirstColumnIndex: number): void {
    const a = this.m_xChartDocument.mxDiagram.maSeries;
    const xSeries = this.m_aColumns[nFirstColumnIndex]?.m_xDataSeries;
    const n = xSeries ? a.indexOf(xSeries) : -1;
    if (n < 0 || n >= a.length - 1) return;
    [a[n], a[n + 1]] = [a[n + 1]!, a[n]!];
    this.updateFromModel();
  }

  // --- the rows ---

  insertDataPointForAllSeries(nAfterIndex: number): void { this.changeAll((v, xEmpty) => { v.splice(nAfterIndex + 1, 0, xEmpty); }); }
  removeDataPointForAllSeries(nAtIndex: number): void { this.changeAll((v) => { v.splice(nAtIndex, 1); }); }
  swapDataPointForAllSeries(nFirstIndex: number): void {
    if (nFirstIndex < 0 || nFirstIndex >= this.getMaxRowCount() - 1) return;
    this.changeAll((v) => { [v[nFirstIndex], v[nFirstIndex + 1]] = [v[nFirstIndex + 1]!, v[nFirstIndex]!]; });
  }

  // --- the cells ---

  getCellType(nAtColumn: number): CellType { return this.m_aColumns[nAtColumn]?.m_eCellType ?? 'TEXT'; }
  /** A cell's value: NaN for an empty number, '' for an empty text; row -1 is the label. */
  getCellAny(nAtColumn: number, nAtRow: number): CellValue {
    const c = this.m_aColumns[nAtColumn];
    if (!c) return '';
    if (nAtRow === -1) return c.m_xLabel?.getTextualData().filter((s) => s !== '').join(' ') ?? '';
    if (c.m_eCellType === 'TEXT') return c.m_xValues?.getTextualData()[nAtRow] ?? '';
    return c.m_xValues?.getNumericalData()[nAtRow] ?? NaN;
  }
  /** Changes a cell; row -1 is the label. False for a text in a column of numbers. */
  setCellAny(nAtColumn: number, nAtRow: number, rValue: CellValue): boolean {
    const c = this.m_aColumns[nAtColumn];
    if (!c || (nAtRow >= 0 && c.m_eCellType === 'NUMBER' && typeof rValue !== 'number')) return false;
    if (nAtRow === -1) {
      const s = c.m_xDataSeries?.GetSequence(c.m_eRole);
      if (!s) return false;
      s.mxLabel = new CachedDataSequence([rValue]);
    } else {
      const v = this.padded(c);
      while (v.length <= nAtRow) v.push(c.m_eCellType === 'NUMBER' ? NaN : '');
      v[nAtRow] = rValue;
      this.replace(c, v);
    }
    this.updateFromModel();
    return true;
  }

  // --- the columns ---

  getColumnCount(): number { return this.m_aColumns.length; }
  getMaxRowCount(): number { return Math.max(0, ...this.m_aColumns.map((c) => ValuesOf(c.m_xValues).length)); }
  getRoleOfColumn(nColumnIndex: number): DataSequenceRole | '' { return this.m_aColumns[nColumnIndex]?.m_eRole ?? ''; }
  getDataSeriesByColumn(nColumn: number): DataSeries | null { return this.m_aColumns[nColumn]?.m_xDataSeries ?? null; }
  isCategoriesColumn(nColumnIndex: number): boolean { const c = this.m_aColumns[nColumnIndex]; return !!c && !c.m_xDataSeries; }

  /** lcl_getSharedSequences: the X values, when there are several series and all have the same. */
  private sharedX(): LabeledDataSequence | null {
    const a = this.m_xChartDocument.mxDiagram.maSeries.map((s) => s.GetSequence('values-x'));
    return a[0] && a.length > 1 && a.every((q) => Matches(q?.mxValues, a[0]!.mxValues)) ? a[0] : null;
  }

  updateFromModel(): void {
    const d = this.m_xChartDocument.mxDiagram;
    this.m_aColumns = [];
    if (d.IsCategoryXAxis()) this.m_aColumns.push({ m_xDataSeries: null, m_eRole: 'categories', m_xValues: d.mxCategories, m_xLabel: null, m_eCellType: 'TEXT' });
    const xShared = d.IsCategoryXAxis() ? null : this.sharedX();
    if (xShared) this.m_aColumns.push({ m_xDataSeries: null, m_eRole: 'values-x', m_xValues: xShared.mxValues, m_xLabel: null, m_eCellType: 'NUMBER' });
    for (const s of d.maSeries) {
      // implColumnLess: the X values in front of the Y values
      for (const eRole of (d.IsCategoryXAxis() || xShared ? ['values-y'] : ['values-x', 'values-y']) as DataSequenceRole[]) {
        const q = s.GetSequence(eRole);
        if (q) this.m_aColumns.push({ m_xDataSeries: s, m_eRole: eRole, m_xValues: q.mxValues, m_xLabel: q.mxLabel, m_eCellType: 'NUMBER' });
      }
    }
  }

  /** A column's values in the table's length. */
  private padded(c: tDataColumn): CellValue[] {
    const v = ValuesOf(c.m_xValues).map((x) => (c.m_eCellType === 'NUMBER' && typeof x !== 'number' ? NaN : x));
    for (let n = this.getMaxRowCount(); v.length < n;) v.push(c.m_eCellType === 'NUMBER' ? NaN : '');
    return v;
  }
  /** Puts a new sequence in the place of a column's, in every series that shares it. */
  private replace(c: tDataColumn, aValues: CellValue[]): void {
    const xNew = new CachedDataSequence(aValues, '', c.m_xValues?.getNumberFormatByIndex(0));
    const d = this.m_xChartDocument.mxDiagram;
    if (c.m_eRole === 'categories') d.mxCategories = xNew;
    else for (const s of c.m_xDataSeries ? [c.m_xDataSeries] : d.maSeries) { const q = s.GetSequence(c.m_eRole); if (q) q.mxValues = xNew; }
  }
  private changeAll(fn: (v: CellValue[], xEmpty: CellValue) => void): void {
    const aNew = this.m_aColumns.map((c) => { const v = this.padded(c); fn(v, c.m_eCellType === 'NUMBER' ? NaN : ''); return v; });
    this.m_aColumns.forEach((c, i) => this.replace(c, aNew[i]!));
    this.updateFromModel();
  }
}
