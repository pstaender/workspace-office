// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpfilteredcache.hxx partial
// @upstream sc/source/core/data/dpfilteredcache.cxx partial
// The rows of the pivot cache that the source's filter and the page fields let through, and the
// items each field shows. The row flags are a flag per row instead of segment trees (so
// isRowActive reports each row as its own segment); the debug dumps are left out.
import type { SCCOL, SCROW } from '../../../inc/address.ts';
import type { ScQueryParam } from '../../../inc/queryparam.ts';
import type { ScDPCache } from './dpcache.ts';
import { ScDPValue } from './dpglobal.ts';
import type { ScDPItemData } from './dpitemdata.ts';

/** Interface for a single filter condition. */
export interface FilterBase {
  /** Returns true if the matching condition is met for a single cell value, or false otherwise. */
  match(rCellData: ScDPItemData): boolean;
  getMatchValues(): ScDPItemData[];
}

/** ordinary single-item filter. */
export class SingleFilter implements FilterBase {
  private readonly maItem: ScDPItemData;
  constructor(rItem: ScDPItemData) { this.maItem = rItem.clone(); }
  match(rCellData: ScDPItemData): boolean { return this.maItem.equals(rCellData); }
  getMatchValues(): ScDPItemData[] { return [this.maItem]; }
}

/** multi-item (group) filter. */
export class GroupFilter implements FilterBase {
  private readonly maItems: ScDPItemData[] = [];
  match(rCellData: ScDPItemData): boolean { return this.maItems.some((r) => r.equals(rCellData)); }
  getMatchValues(): ScDPItemData[] { return this.maItems; }
  addMatchItem(rItem: ScDPItemData): void { this.maItems.push(rItem.clone()); }
  getMatchItemCount(): number { return this.maItems.length; }
}

/** Single filtering criterion. */
export class Criterion {
  mnFieldIndex = -1;
  mpFilter: FilterBase | null = null;
}

export class ScDPFilteredCache {
  /** unique field entries for each field (column). */
  private maFieldEntries: SCROW[][] = [];
  /** Rows visible by standard filter query (by row). */
  private maShowByFilter = new Uint8Array(0);
  /** Rows visible by page dimension filtering (0 = hidden; rows past the array are shown). */
  private maShowByPage: Uint8Array | null = null;
  private readonly mrCache: ScDPCache;

  constructor(rCache: ScDPCache) { this.mrCache = rCache; }

  getRowSize(): number { return this.mrCache.GetRowCount(); }
  getColSize(): number { return this.mrCache.GetColumnCount(); }
  getCache(): ScDPCache { return this.mrCache; }

  /** Fill the internal table from the cell range provided. This function assumes that the first
      row is the column header. With no query, every row is taken. */
  fillTable(rQuery?: ScQueryParam, bIgnoreEmptyRows = false, bRepeatIfEmpty = false): void {
    const nRowCount = this.getRowSize();
    const nDataSize = this.mrCache.GetDataSize();
    const nColCount = this.getColSize();
    if (nRowCount <= 0 || nColCount <= 0) return;

    this.maShowByPage = null;
    this.maShowByFilter = new Uint8Array(nRowCount);

    if (!rQuery) {
      this.maShowByFilter.fill(1);
      // Initialize field entries container.
      this.maFieldEntries = [];
      // Data rows
      for (let nCol = 0; nCol < nColCount; ++nCol) {
        const aEntries: SCROW[] = [];
        this.maFieldEntries.push(aEntries);
        const nMemCount = this.getCache().GetDimMemberCount(nCol);
        if (!nMemCount) continue;
        const aAdded: SCROW[] = new Array(nMemCount).fill(-1);
        for (let nRow = 0; nRow < nRowCount; ++nRow) {
          const nIndex = this.getCache().GetItemDataId(nCol, nRow, false);
          aAdded[nIndex] = nIndex;
        }
        for (let nRow = 0; nRow < nMemCount; ++nRow) if (aAdded[nRow] !== -1) aEntries.push(aAdded[nRow]!);
      }
      return;
    }

    // Process the non-empty data rows.
    for (let nRow = 0; nRow < nDataSize; ++nRow) {
      if (!this.getCache().ValidQuery(nRow, rQuery)) continue;
      if (bIgnoreEmptyRows && this.getCache().IsRowEmpty(nRow)) continue;
      this.maShowByFilter[nRow] = 1;
    }

    // Process the trailing empty rows.
    if (!bIgnoreEmptyRows) this.maShowByFilter.fill(1, nDataSize, nRowCount);

    // Initialize field entries container.
    this.maFieldEntries = [];

    // Build unique field entries.
    for (let nCol = 0; nCol < nColCount; ++nCol) {
      const aEntries: SCROW[] = [];
      this.maFieldEntries.push(aEntries);
      const nMemCount = this.getCache().GetDimMemberCount(nCol);
      if (!nMemCount) continue;

      const aAdded: SCROW[] = new Array(nMemCount).fill(-1);
      for (let nRow = 0; nRow < nRowCount; ++nRow) {
        if (!this.maShowByFilter[nRow]) continue;
        const nIndex = this.getCache().GetItemDataId(nCol, nRow, bRepeatIfEmpty);
        aAdded[nIndex] = nIndex;
        // tdf#96588 - large numbers of trailing identical empty
        // rows generate the same nIndex & nOrder.
        if (nRow === nDataSize) break;
      }
      for (let nRow = 0; nRow < nMemCount; ++nRow) if (aAdded[nRow] !== -1) aEntries.push(aAdded[nRow]!);
    }
  }

  /** Check whether a specified row is active or not. When a row is active, it is used in
      calculation of the results data. A row becomes inactive when it is filtered out by page field. */
  isRowActive(nRow: number): boolean {
    const bFilter = nRow < this.maShowByFilter.length && this.maShowByFilter[nRow] === 1;
    const bPage = !this.maShowByPage || nRow >= this.maShowByPage.length || this.maShowByPage[nRow] === 1;
    return bFilter && bPage;
  }

  /** Set filter on/off flag to each row to control visibility. The caller must ensure that the
      table is filled before calling this function. */
  filterByPageDimension(rCriteria: Criterion[], rRepeatIfEmptyDims: ReadonlySet<number>): void {
    const nRowSize = this.getRowSize();
    const nDataSize = this.mrCache.GetDataSize();

    this.maShowByPage = new Uint8Array(nRowSize).fill(1);
    for (let nRow = 0; nRow < nDataSize; ++nRow) this.maShowByPage[nRow] = this.isRowQualified(nRow, rCriteria, rRepeatIfEmptyDims) ? 1 : 0;

    // tdf#96588 - rapidly extend for blank rows with identical data
    if (nDataSize < nRowSize) {
      const bBlankShow = this.isRowQualified(nDataSize, rCriteria, rRepeatIfEmptyDims);
      this.maShowByPage.fill(bBlankShow ? 1 : 0, nDataSize, nRowSize);
    }
  }

  /** Get the cell instance at specified location within the data grid. Note that the data grid
      doesn't include the header row. */
  getCell(nCol: SCCOL, nRow: SCROW, bRepeatIfEmpty: boolean): ScDPItemData | null {
    const nId = this.mrCache.GetItemDataId(nCol, nRow, bRepeatIfEmpty);
    return this.mrCache.GetItemDataById(nCol, nId);
  }

  getValue(rVal: ScDPValue, nCol: SCCOL, nRow: SCROW): void {
    const pData = this.getCell(nCol, nRow, false /*bRepeatIfEmpty*/);
    if (pData) {
      rVal.mfValue = pData.IsValue() ? pData.GetValue() : 0.0;
      rVal.meType = pData.GetCellType();
    } else rVal.Set(0.0, ScDPValue.Empty);
  }

  /** Get the field name at the specified index. Column index is 0-based. */
  getFieldName(nIndex: SCCOL): string { return this.mrCache.GetDimensionName(nIndex); }

  /** Get the unique entries for a field specified by index. The caller must make sure that the
      table is filled before calling function, or it will get an empty collection. */
  getFieldEntries(nColumn: number): SCROW[] {
    if (nColumn < 0 || nColumn >= this.maFieldEntries.length) {
      // index out of bound.  Hopefully this code will never be reached.
      return [];
    }
    return this.maFieldEntries[nColumn]!;
  }

  /** Filter the table based on the specified criteria, and copy the result to rTabData. This
      method is used, for example, to generate a drill-down data table. */
  filterTable(rCriteria: Criterion[], rTabData: (string | number)[][], rRepeatIfEmptyDims: ReadonlySet<number>): void {
    const nRowSize = this.getRowSize();
    const nColSize = this.getColSize();

    if (!nRowSize)
      // no data to filter.
      return;

    // Row first, then column.
    rTabData.length = 0;

    // Header first.
    const headerRow: string[] = [];
    for (let nCol = 0; nCol < nColSize; ++nCol) headerRow.push(this.getFieldName(nCol));
    rTabData.push(headerRow);

    for (let nRow = 0; nRow < nRowSize; ++nRow) {
      if (!this.isRowActive(nRow))
        // This row is filtered out.
        continue;

      if (!this.isRowQualified(nRow, rCriteria, rRepeatIfEmptyDims)) continue;

      // Insert this row into table.
      const row: (string | number)[] = [];
      for (let nCol = 0; nCol < nColSize; ++nCol) {
        const bRepeatIfEmpty = rRepeatIfEmptyDims.has(nCol);
        const pData = this.getCell(nCol, nRow, bRepeatIfEmpty)!;
        row.push(pData.IsValue() ? pData.GetValue() : pData.GetString());
      }
      rTabData.push(row);
    }
  }

  clear(): void {
    this.maFieldEntries = [];
    this.maShowByFilter = new Uint8Array(0);
    this.maShowByPage = null;
  }

  empty(): boolean { return !this.maFieldEntries.length; }

  private isRowQualified(nRow: number, rCriteria: Criterion[], rRepeatIfEmptyDims: ReadonlySet<number>): boolean {
    const nColSize = this.getColSize();
    for (const rCriterion of rCriteria) {
      if (rCriterion.mnFieldIndex >= nColSize)
        // specified field is outside the source data columns.  Don't
        // use this criterion.
        continue;

      // Check if the 'repeat if empty' flag is set for this field.
      const bRepeatIfEmpty = rRepeatIfEmptyDims.has(rCriterion.mnFieldIndex);
      const pCellData = this.getCell(rCriterion.mnFieldIndex, nRow, bRepeatIfEmpty)!;
      if (!rCriterion.mpFilter!.match(pCellData)) return false;
    }
    return true;
  }
}
