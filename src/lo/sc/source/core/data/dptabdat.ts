// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dptabdat.hxx faithful
// @upstream sc/source/core/data/dptabdat.cxx partial
// The base class of a pivot table's data source: it walks the filtered cache table and feeds each
// row's member ids and values into the result tree. Left out: dumpAsXml and the debug dump.
// Number formats are format codes (strings), not number formatter keys.
import { MAXCOL, type SCROW } from '../../../inc/address.ts';
import type { ScDocument } from './document.ts';
import type { Criterion, ScDPFilteredCache } from './dpfilteredcache.ts';
import { ScDPValue } from './dpglobal.ts';
import type { ScDPItemData } from './dpitemdata.ts';
import { LateInitParams, type ScDPInitState, type ScDPResultMember } from './dptabres.ts';
import type { ScDPDimension, ScDPLevel } from './dptabsrc.ts';

export const SC_DAPI_HIERARCHY_FLAT = 0;
export const SC_DAPI_HIERARCHY_QUARTER = 1;
export const SC_DAPI_HIERARCHY_WEEK = 2;

export const SC_DAPI_FLAT_LEVELS = 1; // single level for flat dates
export const SC_DAPI_QUARTER_LEVELS = 4; // levels in year/quarter/month/day hierarchy
export const SC_DAPI_WEEK_LEVELS = 3; // levels in year/week/day hierarchy

export const SC_DAPI_LEVEL_YEAR = 0;
export const SC_DAPI_LEVEL_QUARTER = 1;
export const SC_DAPI_LEVEL_MONTH = 2;
export const SC_DAPI_LEVEL_DAY = 3;
export const SC_DAPI_LEVEL_WEEK = 4;
export const SC_DAPI_LEVEL_WEEKDAY = 5;

/** This structure stores dimension information used when calculating results. These data are read
    only during result calculation, so it should be passed as a const instance. */
export class CalcInfo {
  aColLevelDims: number[] = [];
  aColDims: ScDPDimension[] = [];
  aColLevels: ScDPLevel[] = [];
  aRowLevelDims: number[] = [];
  aRowDims: ScDPDimension[] = [];
  aRowLevels: ScDPLevel[] = [];
  aPageDims: number[] = [];
  aDataSrcCols: number[] = [];

  pInitState: ScDPInitState | null = null;
  pColRoot: ScDPResultMember | null = null;
  pRowRoot: ScDPResultMember | null = null;
}

/** This structure stores vector arrays that hold intermediate data for each row during cache table
    iteration. */
class CalcRowData {
  readonly aColData: SCROW[] = [];
  readonly aRowData: SCROW[] = [];
  readonly aPageData: SCROW[] = [];
  readonly aValues: ScDPValue[] = [];
}

/** Base class that abstracts different data source types of a datapilot table. */
export abstract class ScDPTableData {
  //  cached data for GetDatePart
  private nLastDateVal = -1;
  private nLastHier = -1;
  private nLastLevel = -1;
  private nLastRet = -1;
  protected readonly mpDoc: ScDocument | null;

  constructor(pDoc: ScDocument | null) {
    this.mpDoc = pDoc;
    //TODO: reset before new calculation (in case the base date is changed)
  }

  GetFormattedString(nDim: number, rItem: ScDPItemData, bLocaleIndependent: boolean): string {
    const rCache = this.GetCacheTable().getCache();
    return rCache.GetFormattedString(nDim, rItem, bLocaleIndependent);
  }

  GetDatePart(nDateVal: number, nHierarchy: number, nLevel: number): number {
    if (nDateVal === this.nLastDateVal && nHierarchy === this.nLastHier && nLevel === this.nLastLevel) return this.nLastRet;

    const aDate = new Date(Date.UTC(1899, 11, 30) + nDateVal * 86400000); //TODO: get from source data (and cache here)

    let nRet = 0;
    switch (nHierarchy) {
      case SC_DAPI_HIERARCHY_QUARTER:
        switch (nLevel) {
          case 0: nRet = aDate.getUTCFullYear(); break;
          case 1: nRet = Math.trunc(aDate.getUTCMonth() / 3) + 1; break;
          case 2: nRet = aDate.getUTCMonth() + 1; break;
          case 3: nRet = aDate.getUTCDate(); break;
        }
        break;
      case SC_DAPI_HIERARCHY_WEEK:
        switch (nLevel) {
          //TODO: use settings for different definitions
          case 0: nRet = aDate.getUTCFullYear(); break; //!...
          case 1: { // Date::GetWeekOfYear (ISO 8601, Monday first)
            const d = new Date(Date.UTC(aDate.getUTCFullYear(), aDate.getUTCMonth(), aDate.getUTCDate()));
            d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
            nRet = Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
            break;
          }
          case 2: nRet = (aDate.getUTCDay() + 6) % 7; break; // DayOfWeek: MONDAY = 0
        }
        break;
    }

    this.nLastDateVal = nDateVal;
    this.nLastHier = nHierarchy;
    this.nLastLevel = nLevel;
    this.nLastRet = nRet;

    return nRet;
  }

  abstract GetColumnCount(): number;
  GetColumnEntries(nColumn: number): SCROW[] { return this.GetCacheTable().getFieldEntries(nColumn); }
  abstract getDimensionName(nColumn: number): string;
  abstract getIsDataLayoutDimension(nColumn: number): boolean;
  abstract IsDateDimension(nDim: number): boolean;
  GetNumberFormat(_nDim: number): string { return 'General'; } // default format
  abstract DisposeData(): void;
  abstract SetEmptyFlags(bIgnoreEmptyRows: boolean, bRepeatIfEmpty: boolean): void;

  IsRepeatIfEmpty(): boolean { return false; }

  abstract CreateCacheTable(): void;
  abstract FilterCacheTable(rCriteria: Criterion[], rDataDims: Set<number>): void;
  abstract GetDrillDownData(rCriteria: Criterion[], rCatDims: Set<number>): (string | number)[][];
  abstract CalcResults(rInfo: CalcInfo, bAutoShow: boolean): void;
  abstract GetCacheTable(): ScDPFilteredCache;
  abstract ReloadCacheTable(): void;

  // override in ScDPGroupTableData:
  IsBaseForGroup(_nDim: number): boolean { return false; } // always false
  GetGroupBase(_nGroupDim: number): number { return -1; } // always none
  IsNumOrDateGroup(_nDim: number): boolean { return false; } // always false
  IsInGroup(_rGroupData: ScDPItemData, _nGroupIndex: number, _rBaseData: ScDPItemData, _nBaseIndex: number): boolean {
    // IsInGroup shouldn't be called for non-group data
    return false;
  }
  HasCommonElement(_rFirstData: ScDPItemData, _nFirstIndex: number, _rSecondData: ScDPItemData, _nSecondIndex: number): boolean {
    // HasCommonElement shouldn't be called for non-group data
    return false;
  }

  protected FillRowDataFromCacheTable(nRow: number, rCacheTable: ScDPFilteredCache, rInfo: CalcInfo, rData: CalcRowData): void {
    // column dimensions
    this.GetItemData(rCacheTable, nRow, rInfo.aColLevelDims, rData.aColData);

    // row dimensions
    this.GetItemData(rCacheTable, nRow, rInfo.aRowLevelDims, rData.aRowData);

    // page dimensions
    this.GetItemData(rCacheTable, nRow, rInfo.aPageDims, rData.aPageData);

    const nCacheColumnCount = rCacheTable.getCache().GetColumnCount();
    const n = rInfo.aDataSrcCols.length;
    for (let i = 0; i < n; ++i) {
      const nDim = rInfo.aDataSrcCols[i]!;
      const rVal = new ScDPValue();
      rData.aValues.push(rVal);
      // #i111435# GetItemData needs dimension indexes including groups,
      // so the index must be checked here (groups aren't useful as data fields).
      if (nDim < nCacheColumnCount) rCacheTable.getValue(rVal, nDim, nRow);
    }
  }

  protected static ProcessRowData(rInfo: CalcInfo, rData: CalcRowData, bAutoShow: boolean): void {
    const pColRoot = rInfo.pColRoot!;
    const pRowRoot = rInfo.pRowRoot!;
    if (!bAutoShow) {
      const aColParams = new LateInitParams(rInfo.aColDims, rInfo.aColLevels, false);
      const aRowParams = new LateInitParams(rInfo.aRowDims, rInfo.aRowLevels, true);
      // root always init child
      aColParams.SetInitChild(true);
      aColParams.SetInitAllChildren(false);
      aRowParams.SetInitChild(true);
      aRowParams.SetInitAllChildren(false);

      pColRoot.LateInitFrom(aColParams, rData.aColData, 0, rInfo.pInitState!);
      pRowRoot.LateInitFrom(aRowParams, rData.aRowData, 0, rInfo.pInitState!);
    }

    if ((!pColRoot.GetChildDimension() || pColRoot.GetChildDimension()!.IsValidEntry(rData.aColData)) &&
        (!pRowRoot.GetChildDimension() || pRowRoot.GetChildDimension()!.IsValidEntry(rData.aRowData))) {
      //TODO: single process method with ColMembers, RowMembers and data !!!
      if (pColRoot.GetChildDimension()) {
        const aEmptyData: SCROW[] = [];
        pColRoot.GetChildDimension()!.ProcessData(rData.aColData, null, aEmptyData, rData.aValues);
      }

      pRowRoot.ProcessData(rData.aRowData, pColRoot.GetChildDimension(), rData.aColData, rData.aValues);
    }
  }

  protected CalcResultsFromCacheTable(rCacheTable: ScDPFilteredCache, rInfo: CalcInfo, bAutoShow: boolean): void {
    const nRowSize = rCacheTable.getRowSize();
    for (let nRow = 0; nRow < nRowSize; ++nRow) {
      if (!rCacheTable.isRowActive(nRow)) continue;

      const aData = new CalcRowData();
      this.FillRowDataFromCacheTable(nRow, rCacheTable, rInfo, aData);
      ScDPTableData.ProcessRowData(rInfo, aData, bAutoShow);
    }
  }

  private GetItemData(rCacheTable: ScDPFilteredCache, nRow: number, rDims: number[], rItemData: SCROW[]): void {
    const nDimSize = rDims.length;
    for (let i = 0; i < nDimSize; ++i) {
      let nDim = rDims[i]!;

      if (this.getIsDataLayoutDimension(nDim)) {
        rItemData.push(-1);
        continue;
      }

      nDim = this.GetSourceDim(nDim);
      if (nDim >= rCacheTable.getCache().GetColumnCount()) continue;

      const nId = rCacheTable.getCache().GetItemDataId(nDim, nRow, this.IsRepeatIfEmpty());
      rItemData.push(nId);
    }
  }

  GetMembersCount(nDim: number): number {
    if (nDim > MAXCOL) return 0;
    return this.GetCacheTable().getFieldEntries(nDim).length;
  }

  GetMemberByIndex(nDim: number, nIndex: number): ScDPItemData | null {
    if (nIndex >= this.GetMembersCount(nDim)) return null;

    const nMembers = this.GetCacheTable().getFieldEntries(nDim);

    return this.GetCacheTable().getCache().GetItemDataById(nDim, nMembers[nIndex]!);
  }

  GetMemberById(nDim: number, nId: number): ScDPItemData | null {
    return this.GetCacheTable().getCache().GetItemDataById(nDim, nId);
  }

  GetSourceDim(nDim: number): number { return nDim; }

  Compare(nDim: number, nDataId1: number, nDataId2: number): number {
    if (this.getIsDataLayoutDimension(nDim)) return 0;

    if (nDataId1 > nDataId2) return 1;
    else if (nDataId1 === nDataId2) return 0;
    else return -1;
  }
}
