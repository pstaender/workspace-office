// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/cellvalues.hxx reduced
// @upstream sc/source/core/data/cellvalues.cxx reduced
// sc::TableValues: the cells of a range kept aside (Convert Formula to Value's undo storage), swapped
// with the document's cells by ScDocument::SwapNonEmpty. Reduced: the cells are ScCellValue by
// position instead of sc::CellValues blocks per column, and only the non-empty ones are kept.
import type { ScAddress, ScRange } from './address.ts';
import type { ScCellValue } from './cellvalue.ts';

export class TableValues {
  private readonly maRange: ScRange;
  /** The kept cells by "tab/col/row". */
  readonly maCells = new Map<string, { aPos: ScAddress; aVal: ScCellValue }>();

  constructor(rRange: ScRange) { this.maRange = rRange.clone(); }

  getRange(): ScRange { return this.maRange; }

  /** Keep a cell (CellValues::setValue and TableValues::swap). */
  set(aPos: ScAddress, aVal: ScCellValue): void { this.maCells.set(`${aPos.Tab()}/${aPos.Col()}/${aPos.Row()}`, { aPos: aPos.clone(), aVal }); }

  swap(r: TableValues): void {
    const a = [...this.maCells.entries()];
    this.maCells.clear();
    for (const [k, v] of r.maCells) this.maCells.set(k, v);
    r.maCells.clear();
    for (const [k, v] of a) r.maCells.set(k, v);
  }
}
