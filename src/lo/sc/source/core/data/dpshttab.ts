// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpshttab.hxx faithful
// @upstream sc/source/core/data/dpshttab.cxx partial
// A pivot table's source in a sheet: the range (or range name) and its query, and the table data
// reading it through the shared cache. Left out: dumpAsXml, the debug dump and
// GetNumberFormatByIdx (no number formatter indexes), and the group dimension data passed to
// CreateCache (group dimensions, dpdimsave and dpgroup, are not ported). Query strings are recognised as numbers
// with the en-US number scanner.
import { ScRange } from '../../../inc/address.ts';
import { ScQueryEntry } from '../../../inc/queryentry.ts';
import { ScQueryParam } from '../../../inc/queryparam.ts';
import { IsNumberFormat } from '../../../../svl/source/numbers/zforlist.ts';
import type { ScDocument } from './document.ts';
import type { ScDPCache } from './dpcache.ts';
import { ScDPFilteredCache, type Criterion } from './dpfilteredcache.ts';
import { STR_ERR_DATAPILOTSOURCE, STR_PIVOT_DATA } from './dpstrings.ts';
import { ScDPTableData, type CalcInfo } from './dptabdat.ts';

/** ScQueryParam::operator== */
function lcl_QueryParamEqual(a: ScQueryParam, b: ScQueryParam): boolean {
  if (a.GetEntryCount() !== b.GetEntryCount()) return false;
  for (let i = 0; i < a.GetEntryCount(); ++i) if (!a.GetEntry(i).equals(b.GetEntry(i))) return false;
  return a.bHasHeader === b.bHasHeader && a.bCaseSens === b.bCaseSens && a.bInplace === b.bInplace && a.bDuplicate === b.bDuplicate;
}

/** This class contains authoritative information on the internal reference used as the data source
    for datapilot table. The range name takes precedence over the source range when it's non-empty.
    When the range name is empty, the source range gets used. */
export class ScSheetSourceDesc {
  private maSourceRange = new ScRange();
  private maRangeName = '';
  private maQueryParam = new ScQueryParam();
  private readonly mpDoc: ScDocument | null;

  constructor(pDoc: ScDocument | null) { this.mpDoc = pDoc; }

  SetSourceRange(rRange: ScRange): void {
    this.maSourceRange = rRange.clone();
    this.maRangeName = ''; // overwrite existing range name if any.
  }

  /** Get the range that contains the source data. In case the source data is referred to via a
      range name, it returns the range that the range name points to. Note that currently only a
      single range is supported; if the range name contains multiple ranges, only the first range is
      used. */
  GetSourceRange(): ScRange {
    if (this.maRangeName) {
      // Obtain the source range from the range name first.
      this.maSourceRange = new ScRange();
      const pRangeName = this.mpDoc!.GetRangeName();
      do {
        if (!pRangeName) break;

        const aUpper = this.maRangeName.toUpperCase();
        const pData = pRangeName.findByUpperName(aUpper);
        if (!pData) break;

        // range name found.  Fow now, we only use the first token and
        // ignore the rest.
        const aRange = pData.IsReference();
        if (!aRange) break;

        this.maSourceRange = aRange;
      } while (false);
    }
    return this.maSourceRange;
  }

  SetRangeName(rName: string): void { this.maRangeName = rName; }
  GetRangeName(): string { return this.maRangeName; }
  HasRangeName(): boolean { return !!this.maRangeName; }

  SetQueryParam(rParam: ScQueryParam): void { this.maQueryParam = rParam.clone(); }
  GetQueryParam(): ScQueryParam { return this.maQueryParam; }

  equals(rOther: ScSheetSourceDesc): boolean {
    return this.maSourceRange.equals(rOther.maSourceRange) && this.maRangeName === rOther.maRangeName && lcl_QueryParamEqual(this.maQueryParam, rOther.maQueryParam);
  }

  clone(): ScSheetSourceDesc {
    const r = new ScSheetSourceDesc(this.mpDoc);
    r.maSourceRange = this.maSourceRange.clone();
    r.maRangeName = this.maRangeName;
    r.maQueryParam = this.maQueryParam.clone();
    return r;
  }

  CreateCache(): ScDPCache | null {
    if (!this.mpDoc) return null;

    const pErrId = this.CheckSourceRange();
    if (pErrId) return null;

    // All cache instances are managed centrally by ScDPCollection.
    const pDPs = this.mpDoc.GetDPCollection();
    if (this.HasRangeName()) {
      // Name-based data source.
      const rCaches = pDPs.GetNameCaches();
      return rCaches.getCache(this.GetRangeName(), this.GetSourceRange());
    }

    const rCaches = pDPs.GetSheetCaches();
    return rCaches.getCache(this.GetSourceRange());
  }

  /** Check the sanity of the data source range.
      @return null if the source range is sane, otherwise an error message is returned. */
  CheckSourceRange(): string | null {
    if (!this.mpDoc) return STR_ERR_DATAPILOTSOURCE;

    // Make sure the range is valid and sane.
    const rSrcRange = this.GetSourceRange();
    if (!rSrcRange.IsValid()) return STR_ERR_DATAPILOTSOURCE;

    if (rSrcRange.aStart.Col() > rSrcRange.aEnd.Col() || rSrcRange.aStart.Row() > rSrcRange.aEnd.Row()) return STR_ERR_DATAPILOTSOURCE;

    return null;
  }
}

/** Implementation of ScDPTableData with sheet data. */
export class ScSheetDPData extends ScDPTableData {
  private readonly aQuery: ScQueryParam;
  private bIgnoreEmptyRows = false;
  private bRepeatIfEmpty = false;
  private readonly aCacheTable: ScDPFilteredCache;

  constructor(pD: ScDocument | null, rDesc: ScSheetSourceDesc, rCache: ScDPCache) {
    super(pD);
    this.aQuery = rDesc.GetQueryParam().clone();
    this.aCacheTable = new ScDPFilteredCache(rCache);
    const nEntryCount = this.aQuery.GetEntryCount();
    for (let j = 0; j < nEntryCount; ++j) {
      const rEntry = this.aQuery.GetEntry(j);
      if (rEntry.bDoQuery) {
        const rItem = rEntry.GetQueryItem();
        if (rItem.meType === ScQueryEntry.ByString) {
          const r = IsNumberFormat(rItem.maString, 'en-US');
          if (r) rItem.mfVal = r.value;
          rItem.meType = r ? ScQueryEntry.ByValue : ScQueryEntry.ByString;
        }
      }
    }
  }

  DisposeData(): void { this.aCacheTable.clear(); }

  GetColumnCount(): number {
    this.CreateCacheTable();
    return this.aCacheTable.getColSize();
  }

  getDimensionName(nColumn: number): string {
    this.CreateCacheTable();
    if (this.getIsDataLayoutDimension(nColumn)) {
      //TODO: different internal and display names?
      //return "Data";
      return STR_PIVOT_DATA;
    } else if (nColumn >= this.aCacheTable.getColSize()) {
      return '';
    } else {
      return this.aCacheTable.getFieldName(nColumn);
    }
  }

  IsDateDimension(nDim: number): boolean {
    this.CreateCacheTable();
    const nColCount = this.aCacheTable.getColSize();
    if (this.getIsDataLayoutDimension(nDim)) return false;
    else if (nDim >= nColCount) return false;
    else return this.GetCacheTable().getCache().IsDateDimension(nDim);
  }

  override GetNumberFormat(nDim: number): string {
    this.CreateCacheTable();
    if (this.getIsDataLayoutDimension(nDim)) return 'General';
    else if (nDim >= this.GetCacheTable().getColSize()) return 'General';
    else return this.GetCacheTable().getCache().GetNumberFormat(nDim);
  }

  getIsDataLayoutDimension(nColumn: number): boolean {
    this.CreateCacheTable();
    return nColumn === this.aCacheTable.getColSize();
  }

  SetEmptyFlags(bIgnoreEmptyRowsP: boolean, bRepeatIfEmptyP: boolean): void {
    this.bIgnoreEmptyRows = bIgnoreEmptyRowsP;
    this.bRepeatIfEmpty = bRepeatIfEmptyP;
  }

  override IsRepeatIfEmpty(): boolean { return this.bRepeatIfEmpty; }

  CreateCacheTable(): void {
    // Scan and store the data from the source range.
    if (!this.aCacheTable.empty())
      // already cached.
      return;

    this.aCacheTable.fillTable(this.aQuery, this.bIgnoreEmptyRows, this.bRepeatIfEmpty);
  }

  FilterCacheTable(rCriteria: Criterion[], rCatDims: Set<number>): void {
    this.CreateCacheTable();
    this.aCacheTable.filterByPageDimension(rCriteria, this.IsRepeatIfEmpty() ? rCatDims : new Set<number>());
  }

  GetDrillDownData(rCriteria: Criterion[], rCatDims: Set<number>): (string | number)[][] {
    this.CreateCacheTable();
    const rData: (string | number)[][] = [];
    const nRowSize = this.aCacheTable.getRowSize();
    if (!nRowSize) return rData;

    this.aCacheTable.filterTable(rCriteria, rData, this.IsRepeatIfEmpty() ? rCatDims : new Set<number>());
    return rData;
  }

  CalcResults(rInfo: CalcInfo, bAutoShow: boolean): void {
    this.CreateCacheTable();
    this.CalcResultsFromCacheTable(this.aCacheTable, rInfo, bAutoShow);
  }

  GetCacheTable(): ScDPFilteredCache { return this.aCacheTable; }

  ReloadCacheTable(): void {
    this.aCacheTable.clear();
    this.CreateCacheTable();
  }
}
