// The data table of a chart with data of its own (chart2's Data Table dialog, chartdatadialog.ui), as
// a page of the chart dialog: the categories (or X values) and a column for each series with its name
// above, edited in place; rows and series are inserted, deleted and moved at the cell last used.
import { useState } from 'react';
import { DataBrowserModel, type CellValue } from '@lo/chart2/source/controller/dialogs/DataBrowserModel.ts';
import { FormatValue } from '@lo/chart2/source/tools/InternalDataProvider.ts';
import type { ChartModel } from '@lo/chart2/source/model/main/ChartModel.ts';
import { GetLocaleNotation } from '@lo/svl/source/numbers/zformat.ts';
import { t, uiLanguage } from '../i18n.ts';

const textOf = (v: CellValue): string => (typeof v === 'number' ? FormatValue(v).replace('.', GetLocaleNotation(uiLanguage()).decimal) : v);
/** A number as typed, with the language's decimal separator or a point; NaN for an empty cell, null for no number. */
function numberOf(s: string): number | null {
  const x = s.trim().replace(GetLocaleNotation(uiLanguage()).decimal, '.');
  if (!x) return NaN;
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(x) ? Number(x) : null;
}

/** A cell: what is being typed stays as typed, also while it is not yet a number. */
function Cell({ value, bNumber, label, id, onValue, onFocus }: { value: CellValue; bNumber: boolean; label: string; id: string; onValue: (v: CellValue) => void; onFocus: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input value={draft ?? textOf(value)} aria-label={label} data-testid={id} inputMode={bNumber ? 'decimal' : undefined}
      aria-invalid={bNumber && draft !== null && numberOf(draft) === null}
      onFocus={(e) => { e.currentTarget.select(); onFocus(); }}
      onChange={(e) => { const s = e.target.value; setDraft(s); const v = bNumber ? numberOf(s) : s; if (v !== null) onValue(v); }}
      onBlur={() => setDraft(null)} />
  );
}

export function ChartData({ m, onChange }: { m: ChartModel; onChange: (m: ChartModel) => void }) {
  const [cur, setCur] = useState({ col: 0, row: 0 });
  const p = new DataBrowserModel(m);
  const nCols = p.getColumnCount(), nRows = p.getMaxRowCount();
  const col = Math.min(cur.col, nCols - 1), row = Math.min(Math.max(cur.row, 0), nRows - 1);
  const change = (f: (p: DataBrowserModel) => void) => { const x = m.Clone(); f(new DataBrowserModel(x)); onChange(x); };
  const xSeries = p.getDataSeriesByColumn(col), aSeries = m.mxDiagram.maSeries, nSeries = xSeries ? aSeries.indexOf(xSeries) : -1;
  const nameOf = (c: number): string => {
    const s = p.getDataSeriesByColumn(c);
    if (!s) return t(p.getRoleOfColumn(c) === 'values-x' ? 'chart.data.x' : 'chart.data.categories');
    return s.GetLabel(aSeries.indexOf(s)) + (p.getRoleOfColumn(c) === 'values-x' ? ` (${t('chart.data.x')})` : '');
  };
  /** The column of a series after it moved by n places: its last one, the Y values. */
  const columnOf = (n: number): number => { const s = aSeries[n]; for (let c = nCols - 1; c >= 0; c--) if (p.getDataSeriesByColumn(c) === s) return c; return col; };
  const button = (id: string, enabled: boolean, f: () => void) => <button key={id} type="button" data-testid={`chart-data-${id}`} disabled={!enabled} onClick={f}>{t(`chart.data.${id}`)}</button>;
  return (
    <>
      <div className="chart-data-bar" role="toolbar" aria-label={t('chart.data')}>
        {button('insertRow', true, () => { change((x) => x.insertDataPointForAllSeries(row)); setCur({ col, row: row + 1 }); })}
        {button('insertSeries', true, () => { change((x) => x.insertDataSeries(col)); })}
        {button('deleteRow', nRows > 1, () => change((x) => x.removeDataPointForAllSeries(row)))}
        {button('deleteSeries', nSeries >= 0 && aSeries.length > 1, () => change((x) => x.removeDataSeries(col)))}
        {button('moveSeriesLeft', nSeries > 0, () => { change((x) => x.swapDataSeries(columnOf(nSeries - 1))); setCur({ col: columnOf(nSeries - 1), row }); })}
        {button('moveSeriesRight', nSeries >= 0 && nSeries < aSeries.length - 1, () => { change((x) => x.swapDataSeries(col)); setCur({ col: columnOf(nSeries + 1), row }); })}
        {button('moveRowUp', row > 0, () => { change((x) => x.swapDataPointForAllSeries(row - 1)); setCur({ col, row: row - 1 }); })}
        {button('moveRowDown', row < nRows - 1, () => { change((x) => x.swapDataPointForAllSeries(row)); setCur({ col, row: row + 1 }); })}
      </div>
      <div className="chart-data" data-testid="chart-data">
        <table>
          <thead><tr><th />{Array.from({ length: nCols }, (_, c) => (
            <th key={c} scope="col">{p.getDataSeriesByColumn(c) && p.getRoleOfColumn(c) !== 'values-x'
              ? <Cell value={p.getCellAny(c, -1)} bNumber={false} label={t('chart.data.seriesName')} id={`chart-cell-${c}-label`} onFocus={() => setCur({ col: c, row })} onValue={(v) => change((x) => x.setCellAny(c, -1, v))} />
              : nameOf(c)}</th>
          ))}</tr></thead>
          <tbody>{Array.from({ length: nRows }, (_, r) => (
            <tr key={r}><th scope="row">{r + 1}</th>{Array.from({ length: nCols }, (_, c) => {
              const bNumber = p.getCellType(c) === 'NUMBER';
              return (
                <td key={c} className={bNumber ? 'num' : undefined}>
                  <Cell value={p.getCellAny(c, r)} bNumber={bNumber} label={`${nameOf(c)}, ${r + 1}`} id={`chart-cell-${c}-${r}`} onFocus={() => setCur({ col: c, row: r })} onValue={(v) => change((x) => x.setCellAny(c, r, v))} />
                </td>
              );
            })}</tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
