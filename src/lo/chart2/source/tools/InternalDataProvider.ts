// SPDX-License-Identifier: MPL-2.0
// @upstream chart2/source/tools/InternalDataProvider.cxx reduced
// @upstream chart2/source/tools/CachedDataSequence.cxx reduced
// The chart's own data: a sequence of cached values, used when a chart has no data provider of
// its document (its table in the file, local-table of ODF or the caches of OOXML), or when its
// range cannot be resolved. Reduced: the internal data table (InternalData) with its row and
// column operations, used by the chart's data table dialog, is not ported; each sequence keeps its
// values.
import type { XDataSequence } from '../model/main/ChartModel.ts';

/** CachedDataSequence: values (numbers or text) and the range they came from. */
export class CachedDataSequence implements XDataSequence {
  private readonly maValues: readonly (number | string)[];
  private readonly maRange: string;
  private readonly maNumberFormat: string;
  constructor(aValues: readonly (number | string)[], sRange = '', sNumberFormat = 'General') { this.maValues = aValues; this.maRange = sRange; this.maNumberFormat = sNumberFormat; }
  getSourceRangeRepresentation(): string { return this.maRange; }
  getNumericalData(): number[] { return this.maValues.map((v) => (typeof v === 'number' ? v : NaN)); }
  getTextualData(): string[] { return this.maValues.map((v) => (typeof v === 'number' ? FormatValue(v) : v)); }
  getNumberFormatByIndex(): string { return this.maNumberFormat; }
  /** The values (for writing the cache). */
  getData(): readonly (number | string)[] { return this.maValues; }
}

/** A number as text in the standard format (rtl::math's G format with up to 15 digits). */
export function FormatValue(v: number): string {
  if (!Number.isFinite(v)) return '';
  return String(Number(v.toPrecision(15)));
}
