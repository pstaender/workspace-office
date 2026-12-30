// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/tools/InternalData.cxx reduced
// The default data of a chart with a data table of its own (InternalData::createDefaultData): three
// columns of four rows, as the labeled sequences a chart is made of. Reduced: the table itself is not
// kept; the sequences hold their values (InternalDataProvider.ts) and DataBrowserModel.ts edits them.
import type { LabeledDataSequence } from '../model/main/ChartModel.ts';
import { CachedDataSequence } from './InternalDataProvider.ts';

const fDefaultData = [
  9.10, 3.20, 4.54,
  2.40, 8.80, 9.65,
  3.10, 1.50, 3.70,
  4.30, 9.02, 6.20,
];

/** STR_ROW_LABEL and STR_COLUMN_LABEL, which the application translates. */
export interface DefaultDataLabels { sRow: string; sColumn: string }
export const STR_ROW_LABEL = 'Row %ROWNUMBER';
export const STR_COLUMN_LABEL = 'Column %COLUMNNUMBER';

export function createDefaultData(rLabels: DefaultDataLabels = { sRow: STR_ROW_LABEL, sColumn: STR_COLUMN_LABEL }): LabeledDataSequence[] {
  const nRowCount = 4;
  const nColumnCount = 3;
  const aRows = Array.from({ length: nRowCount }, (_, i) => rLabels.sRow.replace('%ROWNUMBER', String(i + 1)));
  const aColumns = Array.from({ length: nColumnCount }, (_, i) => rLabels.sColumn.replace('%COLUMNNUMBER', String(i + 1)));
  return [
    { mxLabel: null, mxValues: new CachedDataSequence(aRows), meRole: 'categories' },
    ...aColumns.map((s, nCol): LabeledDataSequence => ({
      mxLabel: new CachedDataSequence([s]),
      mxValues: new CachedDataSequence(aRows.map((_, nRow) => fDefaultData[nRow * nColumnCount + nCol]!)),
      meRole: 'values-y',
    })),
  ];
}
