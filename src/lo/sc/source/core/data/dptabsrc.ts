// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dptabsrc.hxx partial
// @upstream sc/source/core/data/dptabsrc.cxx partial
// The DataPilot source: the dimensions, hierarchies, levels and members of a pivot table's data
// and the calculation of its results (CreateRes_Impl). Upstream these are UNO objects; here they are
// plain classes, and their property sets are kept as setPropertyValue/getPropertyValue with the
// property names, so ScDPSaveData::WriteToSource stays a faithful translation.
// Left out: the UNO service info, property set info and listeners, the debug dump, and the date
// hierarchies (quarter, week): every dimension uses hierarchy 0, the flat one (getUsedHierarchy is
// always 0 upstream too), so their levels and members are never created. Number format properties
// are format codes: the "show data as" percentage formats are '0.00%', the index 'General'.
import { MAXCOLCOUNT, type SCROW } from '../../../inc/address.ts';
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import { ScSubTotalFunc } from '../../../inc/global.ts';
import {
  DataPilotFieldOrientation, DataPilotFieldReferenceType, DataPilotFieldSortMode, FilterConnection, FilterOperator, newDataPilotFieldAutoShowInfo,
  newDataPilotFieldReference, SC_UNO_DP_AUTOSHOW, SC_UNO_DP_COLGRAND, SC_UNO_DP_COLUMNFIELDCOUNT, SC_UNO_DP_DATADESC, SC_UNO_DP_DATAFIELDCOUNT,
  SC_UNO_DP_FIELD_SUBTOTALNAME, SC_UNO_DP_FILTER, SC_UNO_DP_FLAGS, SC_UNO_DP_FUNCTION, SC_UNO_DP_FUNCTION2, SC_UNO_DP_GRANDTOTAL_NAME,
  SC_UNO_DP_HAS_HIDDEN_MEMBER, SC_UNO_DP_IGNOREEMPTY, SC_UNO_DP_ISDATALAYOUT, SC_UNO_DP_ISVISIBLE, SC_UNO_DP_LAYOUT, SC_UNO_DP_LAYOUTNAME,
  SC_UNO_DP_NUMBERFO, SC_UNO_DP_ORIENTATION, SC_UNO_DP_ORIGINAL, SC_UNO_DP_ORIGINAL_POS, SC_UNO_DP_POSITION, SC_UNO_DP_REFVALUE,
  SC_UNO_DP_REPEATEMPTY, SC_UNO_DP_REPEATITEMLABELS, SC_UNO_DP_ROWFIELDCOUNT, SC_UNO_DP_ROWGRAND, SC_UNO_DP_SHOWDETAILS, SC_UNO_DP_SHOWEMPTY,
  SC_UNO_DP_SORTING, SC_UNO_DP_SUBTOTAL, SC_UNO_DP_SUBTOTAL2, SC_UNO_DP_USEDHIERARCHY,
  type DataPilotFieldAutoShowInfo, type DataPilotFieldFilter, type DataPilotFieldLayoutInfo, type DataPilotFieldReference,
  newMemberResult, type DataPilotFieldSortInfo, type DataResult, type MemberResult, type TableFilterField,
} from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import type { ScDPCache } from './dpcache.ts';
import { Criterion, GroupFilter, SingleFilter } from './dpfilteredcache.ts';
import { ScDPItemData } from './dpitemdata.ts';
import { ScDPResultFilterContext, ScDPResultTree } from './dpresfilter.ts';
import { CalcInfo, SC_DAPI_HIERARCHY_FLAT, type ScDPTableData } from './dptabdat.ts';
import { ScDPInitState, ScDPResultData, ScDPResultMember, ScDPResultVisibilityData, ScDPRowTotals, ScDPRunningTotalState, type MemberResultSequences } from './dptabres.ts';
import { ScDPUtil } from './dputil.ts';

type Any = unknown;

const SC_MINCOUNT_LIMIT = 1000000;
const LONG_MAX = 0x7fffffff;

function lcl_GetBoolFromAny(aAny: Any): boolean { return aAny === true; }

export class ScDPSource {
  private readonly mpData: ScDPTableData; // data source (ScDPObject manages its life time)
  private mpDimensions: ScDPDimensions | null = null; // api objects
  // settings
  private readonly maColDims: number[] = [];
  private readonly maRowDims: number[] = [];
  private readonly maDataDims: number[] = [];
  private readonly maPageDims: number[] = [];
  private readonly maResFilterSet = new ScDPResultTree();

  private mbColumnGrand = true;
  private mbRowGrand = true;
  private mbIgnoreEmptyRows = false;
  private mbRepeatIfEmpty = false;

  private mnDupCount = 0;

  // results
  private mpResultData: ScDPResultData | null = null; // keep the rest in this!
  private mpColumnResultRoot: ScDPResultMember | null = null;
  private mpRowResultRoot: ScDPResultMember | null = null;
  private mpColumnResults: MemberResultSequences | null = null;
  private mpRowResults: MemberResultSequences | null = null;
  private readonly maColumnLevelList: ScDPLevel[] = [];
  private readonly maRowLevelList: ScDPLevel[] = [];
  private mbResultOverflow = false;
  private mbPageFiltered = false; // set if page field filters have been applied to cache table

  private mpGrandTotalName: string | null = null;

  constructor(pData: ScDPTableData) {
    this.mpData = pData;
    this.mpData.SetEmptyFlags(this.mbIgnoreEmptyRows, this.mbRepeatIfEmpty);
  }

  GetData(): ScDPTableData { return this.mpData; }

  GetGrandTotalName(): string | null { return this.mpGrandTotalName; }

  GetOrientation(nColumn: number): DataPilotFieldOrientation {
    if (this.maColDims.includes(nColumn)) return DataPilotFieldOrientation.COLUMN;
    if (this.maRowDims.includes(nColumn)) return DataPilotFieldOrientation.ROW;
    if (this.maDataDims.includes(nColumn)) return DataPilotFieldOrientation.DATA;
    if (this.maPageDims.includes(nColumn)) return DataPilotFieldOrientation.PAGE;
    return DataPilotFieldOrientation.HIDDEN;
  }

  GetDataDimensionCount(): number { return this.maDataDims.length; }

  GetDataDimension(nIndex: number): ScDPDimension | null {
    if (nIndex < 0 || nIndex >= this.maDataDims.length) return null;

    const nDimIndex = this.maDataDims[nIndex]!;
    return this.GetDimensionsObject().getByIndex(nDimIndex);
  }

  GetDataDimName(nIndex: number): string {
    let aRet = '';
    const pDim = this.GetDataDimension(nIndex);
    if (pDim) aRet = pDim.getName();
    return aRet;
  }

  GetPosition(nColumn: number): number {
    for (const rDims of [this.maColDims, this.maRowDims, this.maDataDims, this.maPageDims]) {
      const it = rDims.indexOf(nColumn);
      if (it >= 0) return it;
    }
    return 0;
  }

  SubTotalAllowed(nColumn: number): boolean {
    //TODO: cache this at ScDPResultData
    const r = { bAllowed: true };
    if (testSubTotal(r, nColumn, this.maColDims, this)) return r.bAllowed;
    if (testSubTotal(r, nColumn, this.maRowDims, this)) return r.bAllowed;
    return r.bAllowed;
  }

  SetOrientation(nColumn: number, nNew: DataPilotFieldOrientation): void {
    //TODO: change to no-op if new orientation is equal to old?

    // remove from old list
    removeDim(nColumn, this.maColDims);
    removeDim(nColumn, this.maRowDims);
    removeDim(nColumn, this.maDataDims);
    removeDim(nColumn, this.maPageDims);

    // add to new list
    switch (nNew) {
      case DataPilotFieldOrientation.COLUMN: this.maColDims.push(nColumn); break;
      case DataPilotFieldOrientation.ROW: this.maRowDims.push(nColumn); break;
      case DataPilotFieldOrientation.DATA: this.maDataDims.push(nColumn); break;
      case DataPilotFieldOrientation.PAGE: this.maPageDims.push(nColumn); break;
      // DataPilot Migration - Cache&&Performance
      case DataPilotFieldOrientation.HIDDEN: break;
    }
  }

  IsDataLayoutDimension(nDim: number): boolean { return nDim === this.mpData.GetColumnCount(); }

  GetDataLayoutOrientation(): DataPilotFieldOrientation { return this.GetOrientation(this.mpData.GetColumnCount()); }

  IsDateDimension(nDim: number): boolean { return this.mpData.IsDateDimension(nDim); }

  GetDimensionsObject(): ScDPDimensions {
    if (!this.mpDimensions) this.mpDimensions = new ScDPDimensions(this);
    return this.mpDimensions;
  }

  getDimensions(): ScDPDimensions { return this.GetDimensionsObject(); }

  private SetDupCount(nNew: number): void { this.mnDupCount = nNew; }
  GetDupCount(): number { return this.mnDupCount; }

  AddDuplicated(rNewName: string): ScDPDimension {
    const pDimensions = this.mpDimensions!;
    // re-use

    const nOldDimCount = pDimensions.getCount();
    for (let i = 0; i < nOldDimCount; i++) {
      const pDim = pDimensions.getByIndex(i);
      if (pDim && pDim.getName() === rNewName) {
        //TODO: test if pDim is a duplicate of source
        return pDim;
      }
    }

    this.SetDupCount(this.mnDupCount + 1);
    pDimensions.CountChanged(); // uses mnDupCount

    return pDimensions.getByIndex(pDimensions.getCount() - 1)!;
  }

  GetSourceDim(nDim: number): number {
    //  original source dimension or data layout dimension?
    if (nDim <= this.mpData.GetColumnCount()) return nDim;

    if (nDim < this.mpDimensions!.getCount()) {
      const pDimObj = this.mpDimensions!.getByIndex(nDim);
      if (pDimObj) {
        const nSource = pDimObj.GetSourceDim();
        if (nSource >= 0) return nSource;
      }
    }

    return nDim;
  }

  getResults(): DataResult[][] {
    this.CreateRes_Impl(); // create mpColumnResultRoot and mpRowResultRoot

    if (this.mbResultOverflow) { // set in CreateRes_Impl
      //  no results available
      throw new Error('DataPilot result overflow');
    }

    const nColCount = this.mpColumnResultRoot!.GetSize(this.mpResultData!.GetColStartMeasure());
    const nRowCount = this.mpRowResultRoot!.GetSize(this.mpResultData!.GetRowStartMeasure());

    //  allocate full sequence
    //TODO: leave out empty rows???

    const aSeq: DataResult[][] = [];
    for (let nRow = 0; nRow < nRowCount; nRow++) {
      const aRow: DataResult[] = [];
      for (let nCol = 0; nCol < nColCount; nCol++) aRow.push({ Flags: 0, Value: 0 });
      aSeq.push(aRow);
    }

    const aFilterCxt = new ScDPResultFilterContext();
    this.mpRowResultRoot!.FillDataResults(this.mpColumnResultRoot!, aFilterCxt, aSeq, this.mpResultData!.GetRowStartMeasure());

    this.maResFilterSet.swap(aFilterCxt.maFilterSet); // Keep this data for GETPIVOTDATA.

    return aSeq;
  }

  getFilteredResults(aFilters: DataPilotFieldFilter[]): number[] {
    if (this.maResFilterSet.empty()) this.getResults(); // Build result tree first.

    // Get result values from the tree.
    const pVals = this.maResFilterSet.getResults(aFilters);
    if (pVals && pVals.length) return [...pVals];

    if (aFilters.length === 1) {
      // Try to get result from the leaf nodes.
      const fVal = this.maResFilterSet.getLeafResult(aFilters[0]!);
      if (!Number.isNaN(fVal)) return [fVal];
    }

    return [];
  }

  refresh(): void { this.disposeData(); }

  getDrillDownData(aFilters: DataPilotFieldFilter[]): (string | number)[][] {
    const nColumnCount = this.GetData().GetColumnCount();

    const aFilterCriteria: Criterion[] = [];
    for (const rFilter of aFilters) {
      const aFieldName = rFilter.FieldName;
      for (let nCol = 0; nCol < nColumnCount; ++nCol) {
        if (aFieldName === this.mpData.getDimensionName(nCol)) {
          const pDim = this.GetDimensionsObject().getByIndex(nCol)!;
          const pMembers = pDim.GetHierarchiesObject().getByIndex(0)!.GetLevelsObject().getByIndex(0)!.GetMembersObject();
          const nIndex = pMembers.GetIndexFromName(rFilter.MatchValueName);
          if (nIndex >= 0) {
            const aItem = pMembers.getByIndex(nIndex)!.FillItemData();
            const aCri = new Criterion();
            aCri.mnFieldIndex = nCol;
            aCri.mpFilter = new SingleFilter(aItem);
            aFilterCriteria.push(aCri);
          }
        }
      }
    }

    // Take into account the visibilities of field members.
    const aResVisData = new ScDPResultVisibilityData(this);
    this.mpRowResultRoot!.FillVisibilityData(aResVisData);
    this.mpColumnResultRoot!.FillVisibilityData(aResVisData);
    aResVisData.fillFieldFilters(aFilterCriteria);

    const aCatDims = this.GetCategoryDimensionIndices();
    return this.mpData.GetDrillDownData(aFilterCriteria, aCatDims);
  }

  private getDataDescription(): string { //! ???
    this.CreateRes_Impl(); // create mpResultData

    let aRet = '';
    if (this.mpResultData!.GetMeasureCount() === 1) {
      aRet = this.mpResultData!.GetMeasureString(0, true, ScSubTotalFunc.SUBTOTAL_FUNC_NONE);
    }

    //  empty for more than one measure

    return aRet;
  }

  private setIgnoreEmptyRows(bSet: boolean): void {
    this.mbIgnoreEmptyRows = bSet;
    this.mpData.SetEmptyFlags(this.mbIgnoreEmptyRows, this.mbRepeatIfEmpty);
  }

  private setRepeatIfEmpty(bSet: boolean): void {
    this.mbRepeatIfEmpty = bSet;
    this.mpData.SetEmptyFlags(this.mbIgnoreEmptyRows, this.mbRepeatIfEmpty);
  }

  private disposeData(): void {
    this.maResFilterSet.clear();

    if (this.mpResultData) {
      //  reset all data...

      this.mpColumnResultRoot = null;
      this.mpRowResultRoot = null;
      this.mpResultData = null;
      this.mpColumnResults = null;
      this.mpRowResults = null;
      this.maColumnLevelList.length = 0;
      this.maRowLevelList.length = 0;
    }

    this.mpDimensions = null; // settings have to be applied (from SaveData) again!
    this.SetDupCount(0);

    this.maColDims.length = 0;
    this.maRowDims.length = 0;
    this.maDataDims.length = 0;
    this.maPageDims.length = 0;

    this.mpData.DisposeData(); // cached entries etc.
    this.mbPageFiltered = false;
    this.mbResultOverflow = false;
  }

  private FillCalcInfo(bIsRow: boolean, rInfo: CalcInfo, rHasAutoShow: { value: boolean }): void {
    const rDims = bIsRow ? this.maRowDims : this.maColDims;
    for (const rDimIndex of rDims) {
      const pDim = this.GetDimensionsObject().getByIndex(rDimIndex)!;
      let nHierarchy = ScDPDimension.getUsedHierarchy();
      if (nHierarchy >= ScDPHierarchies.getCount()) nHierarchy = 0;
      const pLevels = pDim.GetHierarchiesObject().getByIndex(nHierarchy)!.GetLevelsObject();
      let nCount = pLevels.getCount();

      //TODO: Test
      if (pDim.getIsDataLayoutDimension() && this.maDataDims.length < 2) nCount = 0;
      //TODO: Test

      for (let j = 0; j < nCount; ++j) {
        const pLevel = pLevels.getByIndex(j)!;
        pLevel.EvaluateSortOrder();

        // no layout flags for column fields, only for row fields
        pLevel.SetEnableLayout(bIsRow);

        if (pLevel.GetAutoShow().IsEnabled) rHasAutoShow.value = true;

        if (bIsRow) {
          rInfo.aRowLevelDims.push(rDimIndex);
          rInfo.aRowDims.push(pDim);
          rInfo.aRowLevels.push(pLevel);
        } else {
          rInfo.aColLevelDims.push(rDimIndex);
          rInfo.aColDims.push(pDim);
          rInfo.aColLevels.push(pLevel);
        }

        pLevel.GetMembersObject(); // initialize for groups
      }
    }
  }

  private GetCategoryDimensionIndices(): Set<number> {
    const aCatDims = new Set<number>();
    const aInserter = (nDim: number): void => { if (!this.IsDataLayoutDimension(nDim)) aCatDims.add(nDim); };
    this.maColDims.forEach(aInserter);
    this.maRowDims.forEach(aInserter);
    this.maPageDims.forEach(aInserter);
    return aCatDims;
  }

  private FilterCacheByPageDimensions(): void {
    // #i117661# Repeated calls to ScDPFilteredCache::filterByPageDimension
    // are invalid because rows are only hidden, never shown again. If
    // FilterCacheByPageDimensions is called again, the cache table must
    // be re-initialized. Currently, CreateRes_Impl always uses a fresh cache
    // because ScDBDocFunc::DataPilotUpdate calls InvalidateData.

    if (this.mbPageFiltered) {
      this.mpData.DisposeData();
      this.mpData.CreateCacheTable(); // re-initialize the cache table
      this.mbPageFiltered = false;
    }

    // filter table by page dimensions.
    const aCriteria: Criterion[] = [];
    for (const rDimIndex of this.maPageDims) {
      const pDim = this.GetDimensionsObject().getByIndex(rDimIndex)!;
      const nField = pDim.GetDimension();

      const pMems = pDim.GetHierarchiesObject().getByIndex(0)!.GetLevelsObject().getByIndex(0)!.GetMembersObject();

      const nMemCount = pMems.getCount();
      const aFilter = new Criterion();
      aFilter.mnFieldIndex = nField;
      const pGrpFilter = new GroupFilter();
      aFilter.mpFilter = pGrpFilter;

      for (let j = 0; j < nMemCount; ++j) {
        const pMem = pMems.getByIndex(j)!;
        if (pMem.isVisible()) {
          const aData = pMem.FillItemData();
          pGrpFilter.addMatchItem(aData);
        }
      }
      if (pGrpFilter.getMatchItemCount() < nMemCount)
        // there is at least one invisible item.  Add this filter criterion to the mix.
        aCriteria.push(aFilter);

      if (!pDim.HasSelectedPage()) continue;

      const rData = pDim.GetSelectedData();
      const r = new Criterion();
      r.mnFieldIndex = nField;
      r.mpFilter = new SingleFilter(rData);
      aCriteria.push(r);
    }
    if (aCriteria.length) {
      const aCatDims = this.GetCategoryDimensionIndices();
      this.mpData.FilterCacheTable(aCriteria, aCatDims);
      this.mbPageFiltered = true;
    }
  }

  private CreateRes_Impl(): void {
    if (this.mpResultData) return;

    let nDataOrient = this.GetDataLayoutOrientation();
    if (this.maDataDims.length > 1 && (nDataOrient !== DataPilotFieldOrientation.COLUMN && nDataOrient !== DataPilotFieldOrientation.ROW)) {
      //  if more than one data dimension, data layout orientation must be set
      this.SetOrientation(this.mpData.GetColumnCount(), DataPilotFieldOrientation.ROW);
      nDataOrient = DataPilotFieldOrientation.ROW;
    }

    // TODO: Aggregate pDataNames, pDataRefValues, nDataRefOrient, and
    // eDataFunctions into a structure and use vector instead of static
    // or pointer arrays.
    const aDataNames: string[] = [];
    const aDataRefValues: DataPilotFieldReference[] = [];
    const aDataFunctions: ScSubTotalFunc[] = [];
    const aDataRefOrient: DataPilotFieldOrientation[] = [];

    const aInfo = new CalcInfo();

    //  LateInit (initialize only those rows/children that are used) can be used unless
    //  any data dimension needs reference values from column/row dimensions
    let bLateInit = true;

    // Go through all data dimensions (i.e. fields) and build their meta data
    // so that they can be passed on to ScDPResultData instance later.
    // TODO: aggregate all of data dimension info into a structure.
    for (const nDimIndex of this.maDataDims) {
      // Get function for each data field.
      const pDim = this.GetDimensionsObject().getByIndex(nDimIndex)!;
      let eUser = pDim.getFunction();
      if (eUser === ScGeneralFunction.AUTO) {
        //TODO: test for numeric data
        eUser = ScGeneralFunction.SUM;
      }

      // Map UNO's enum to internal enum ScSubTotalFunc.
      aDataFunctions.push(ScDPUtil.toSubTotalFunc(eUser));

      // Get reference field/item information.
      aDataRefValues.push(pDim.GetReferenceValue());
      let nDataRefOrient: DataPilotFieldOrientation = DataPilotFieldOrientation.HIDDEN; // default if not used
      const eRefType = aDataRefValues[aDataRefValues.length - 1]!.ReferenceType;
      if (eRefType === DataPilotFieldReferenceType.ITEM_DIFFERENCE || eRefType === DataPilotFieldReferenceType.ITEM_PERCENTAGE ||
          eRefType === DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE || eRefType === DataPilotFieldReferenceType.RUNNING_TOTAL) {
        const nColumn = this.GetDimensionsObject().getElementNames().indexOf(aDataRefValues[aDataRefValues.length - 1]!.ReferenceField);
        if (nColumn >= 0) {
          nDataRefOrient = this.GetOrientation(nColumn);
          //  need fully initialized results to find reference values
          //  (both in column or row dimensions), so updated values or
          //  differences to 0 can be displayed even for empty results.
          bLateInit = false;
        }
      }

      aDataRefOrient.push(nDataRefOrient);

      aDataNames.push(ScDPUtil.getSourceDimensionName(pDim.getName()));

      //TODO: modify user visible strings as in ScDPResultData::GetMeasureString instead!

      //TODO: if the name is overridden by user, a flag must be set
      //TODO: so the user defined name replaces the function string and field name.

      //TODO: the complete name (function and field) must be stored at the dimension

      const nSource = pDim.GetSourceDim();
      if (nSource >= 0) aInfo.aDataSrcCols.push(nSource);
      else aInfo.aDataSrcCols.push(nDimIndex);
    }

    this.mpResultData = new ScDPResultData(this);
    this.mpResultData.SetMeasureData(aDataFunctions, aDataRefValues, aDataRefOrient, aDataNames);
    this.mpResultData.SetDataLayoutOrientation(nDataOrient);
    this.mpResultData.SetLateInit(bLateInit);

    const bHasAutoShow = { value: false };

    const aInitState = new ScDPInitState();

    // Page field selections restrict the members shown in related fields
    // (both in column and row fields). aInitState is filled with the page
    // field selections, they are kept across the data iterator loop.

    for (const rDimIndex of this.maPageDims) {
      const pDim = this.GetDimensionsObject().getByIndex(rDimIndex)!;
      if (pDim.HasSelectedPage()) aInitState.AddMember(rDimIndex, this.GetCache().GetIdByItemData(rDimIndex, pDim.GetSelectedData()));
    }

    // Show grand total columns only when the option is set *and* there is at
    // least one column field.  Same for the grand total rows.
    const nDataLayoutOrient = this.GetDataLayoutOrientation();
    const nColDimCount2 = this.maColDims.length - (nDataLayoutOrient === DataPilotFieldOrientation.COLUMN ? 1 : 0);
    const nRowDimCount2 = this.maRowDims.length - (nDataLayoutOrient === DataPilotFieldOrientation.ROW ? 1 : 0);
    const bShowColGrand = this.mbColumnGrand && nColDimCount2 > 0;
    const bShowRowGrand = this.mbRowGrand && nRowDimCount2 > 0;
    const pColumnResultRoot = new ScDPResultMember(this.mpResultData, bShowColGrand);
    const pRowResultRoot = new ScDPResultMember(this.mpResultData, bShowRowGrand);
    this.mpColumnResultRoot = pColumnResultRoot;
    this.mpRowResultRoot = pRowResultRoot;

    this.FillCalcInfo(false, aInfo, bHasAutoShow);
    const nColLevelCount = aInfo.aColLevels.length;

    pColumnResultRoot.InitFrom(aInfo.aColDims, aInfo.aColLevels, 0, aInitState);
    pColumnResultRoot.SetHasElements();

    this.FillCalcInfo(true, aInfo, bHasAutoShow);
    const nRowLevelCount = aInfo.aRowLevels.length;
    if (nRowLevelCount > 0) {
      // disable layout flags for the innermost row field (level)
      aInfo.aRowLevels[nRowLevelCount - 1]!.SetEnableLayout(false);
    }

    pRowResultRoot.InitFrom(aInfo.aRowDims, aInfo.aRowLevels, 0, aInitState);
    pRowResultRoot.SetHasElements();

    // initialize members object also for all page dimensions (needed for numeric groups)
    for (const rDimIndex of this.maPageDims) {
      const pDim = this.GetDimensionsObject().getByIndex(rDimIndex)!;
      let nHierarchy = ScDPDimension.getUsedHierarchy();
      if (nHierarchy >= ScDPHierarchies.getCount()) nHierarchy = 0;

      const pLevels = pDim.GetHierarchiesObject().getByIndex(nHierarchy)!.GetLevelsObject();
      const nCount = pLevels.getCount();
      for (let j = 0; j < nCount; j++) pLevels.getByIndex(j)!.GetMembersObject(); // initialize for groups
    }

    //  pre-check: calculate minimum number of result columns / rows from
    //  levels that have the "show all" flag set

    const nMinColMembers = lcl_CountMinMembers(aInfo.aColDims, aInfo.aColLevels, nColLevelCount);
    const nMinRowMembers = lcl_CountMinMembers(aInfo.aRowDims, aInfo.aRowLevels, nRowLevelCount);

    if (nMinColMembers > MAXCOLCOUNT /*SC_MINCOUNT_LIMIT*/ || nMinRowMembers > SC_MINCOUNT_LIMIT) {
      //  resulting table is too big -> abort before calculating
      //  (this relies on late init, so no members are allocated in InitFrom above)

      this.mbResultOverflow = true;
      return;
    }

    this.FilterCacheByPageDimensions();

    aInfo.aPageDims = [...this.maPageDims];
    aInfo.pInitState = aInitState;
    aInfo.pColRoot = pColumnResultRoot;
    aInfo.pRowRoot = pRowResultRoot;
    this.mpData.CalcResults(aInfo, false);

    pColumnResultRoot.CheckShowEmpty();
    pRowResultRoot.CheckShowEmpty();

    //  With all data processed, calculate the final results:

    //  UpdateDataResults calculates all original results from the collected values,
    //  and stores them as reference values if needed.
    pRowResultRoot.UpdateDataResults(pColumnResultRoot, this.mpResultData.GetRowStartMeasure());

    if (bHasAutoShow.value) { // do the double calculation only if AutoShow is used
      //  Find the desired members and set bAutoHidden flag for the others
      pRowResultRoot.DoAutoShow(pColumnResultRoot);

      //  Reset all results to empty, so they can be built again with data for the
      //  desired members only.
      pColumnResultRoot.ResetResults();
      pRowResultRoot.ResetResults();
      this.mpData.CalcResults(aInfo, true);

      //  Call UpdateDataResults again, with the new (limited) values.
      pRowResultRoot.UpdateDataResults(pColumnResultRoot, this.mpResultData.GetRowStartMeasure());
    }

    //  SortMembers does the sorting by a result dimension, using the original results,
    //  but not running totals etc.
    pRowResultRoot.SortMembers(pColumnResultRoot);

    //  UpdateRunningTotals calculates running totals along column/row dimensions,
    //  differences from other members (named or relative), and column/row percentages
    //  or index values.
    //  Running totals and relative differences need to be done using the sorted values.
    //  Column/row percentages and index values must be done after sorting, because the
    //  results may no longer be in the right order (row total for percentage of row is
    //  always 1).
    const aRunning = new ScDPRunningTotalState(pColumnResultRoot, pRowResultRoot);
    const aTotals = new ScDPRowTotals();
    pRowResultRoot.UpdateRunningTotals(pColumnResultRoot, this.mpResultData.GetRowStartMeasure(), aRunning, aTotals);
  }

  private FillLevelList(nOrientation: DataPilotFieldOrientation, rList: ScDPLevel[]): void {
    rList.length = 0;

    let pDimIndex: number[] | null = null;
    switch (nOrientation) {
      case DataPilotFieldOrientation.COLUMN: pDimIndex = this.maColDims; break;
      case DataPilotFieldOrientation.ROW: pDimIndex = this.maRowDims; break;
      case DataPilotFieldOrientation.DATA: pDimIndex = this.maDataDims; break;
      case DataPilotFieldOrientation.PAGE: pDimIndex = this.maPageDims; break;
    }
    if (!pDimIndex) return;

    const pDims = this.GetDimensionsObject();
    for (const rIndex of pDimIndex) {
      const pDim = pDims.getByIndex(rIndex)!;

      const pHiers = pDim.GetHierarchiesObject();
      let nHierarchy = ScDPDimension.getUsedHierarchy();
      if (nHierarchy >= ScDPHierarchies.getCount()) nHierarchy = 0;
      const pHier = pHiers.getByIndex(nHierarchy)!;
      const pLevels = pHier.GetLevelsObject();
      const nLevCount = pLevels.getCount();
      for (let nLev = 0; nLev < nLevCount; nLev++) rList.push(pLevels.getByIndex(nLev)!);
    }
  }

  private FillMemberResults(): void {
    if (this.mpColumnResults || this.mpRowResults) return;

    this.CreateRes_Impl();

    if (this.mbResultOverflow) { // set in CreateRes_Impl
      //  no results available -> abort (leave empty)
      //  exception is thrown in ScDPSource::getResults
      return;
    }

    this.FillLevelList(DataPilotFieldOrientation.COLUMN, this.maColumnLevelList);
    const nColLevelCount = this.maColumnLevelList.length;
    if (nColLevelCount) {
      const nColDimSize = this.mpColumnResultRoot!.GetSize(this.mpResultData!.GetColStartMeasure());
      this.mpColumnResults = lcl_AllocResults(nColLevelCount, nColDimSize);

      const nPos = { value: 0 };
      this.mpColumnResultRoot!.FillMemberResults(this.mpColumnResults, nPos, this.mpResultData!.GetColStartMeasure(), true, null, null);
    }

    this.FillLevelList(DataPilotFieldOrientation.ROW, this.maRowLevelList);
    const nRowLevelCount = this.maRowLevelList.length;
    if (nRowLevelCount) {
      const nRowDimSize = this.mpRowResultRoot!.GetSize(this.mpResultData!.GetRowStartMeasure());
      this.mpRowResults = lcl_AllocResults(nRowLevelCount, nRowDimSize);

      const nPos = { value: 0 };
      this.mpRowResultRoot!.FillMemberResults(this.mpRowResults, nPos, this.mpResultData!.GetRowStartMeasure(), true, null, null);
    }
  }

  GetMemberResults(pLevel: ScDPLevel): MemberResult[] | null {
    this.FillMemberResults();

    const nColCount = this.maColumnLevelList.length;
    for (let i = 0; i < nColCount; i++) {
      if (this.maColumnLevelList[i] === pLevel) return this.mpColumnResults![i]!;
    }
    const nRowCount = this.maRowLevelList.length;
    for (let i = 0; i < nRowCount; i++) {
      if (this.maRowLevelList[i] === pLevel) return this.mpRowResults![i]!;
    }
    return null;
  }

  setPropertyValue(aPropertyName: string, aValue: Any): void {
    if (aPropertyName === SC_UNO_DP_COLGRAND) this.mbColumnGrand = lcl_GetBoolFromAny(aValue);
    else if (aPropertyName === SC_UNO_DP_ROWGRAND) this.mbRowGrand = lcl_GetBoolFromAny(aValue);
    else if (aPropertyName === SC_UNO_DP_IGNOREEMPTY) this.setIgnoreEmptyRows(lcl_GetBoolFromAny(aValue));
    else if (aPropertyName === SC_UNO_DP_REPEATEMPTY) this.setRepeatIfEmpty(lcl_GetBoolFromAny(aValue));
    else if (aPropertyName === SC_UNO_DP_GRANDTOTAL_NAME) {
      if (typeof aValue === 'string') this.mpGrandTotalName = aValue;
    }
  }

  getPropertyValue(aPropertyName: string): Any {
    let aRet: Any;
    if (aPropertyName === SC_UNO_DP_COLGRAND) aRet = this.mbColumnGrand;
    else if (aPropertyName === SC_UNO_DP_ROWGRAND) aRet = this.mbRowGrand;
    else if (aPropertyName === SC_UNO_DP_IGNOREEMPTY) aRet = this.mbIgnoreEmptyRows;
    else if (aPropertyName === SC_UNO_DP_REPEATEMPTY) aRet = this.mbRepeatIfEmpty;
    else if (aPropertyName === SC_UNO_DP_DATADESC) aRet = this.getDataDescription(); // read-only
    else if (aPropertyName === SC_UNO_DP_ROWFIELDCOUNT) aRet = this.maRowDims.length; // read-only
    else if (aPropertyName === SC_UNO_DP_COLUMNFIELDCOUNT) aRet = this.maColDims.length; // read-only
    else if (aPropertyName === SC_UNO_DP_DATAFIELDCOUNT) aRet = this.maDataDims.length; // read-only
    else if (aPropertyName === SC_UNO_DP_GRANDTOTAL_NAME) {
      if (this.mpGrandTotalName !== null) aRet = this.mpGrandTotalName;
    }
    return aRet;
  }

  GetCache(): ScDPCache { return this.GetData().GetCacheTable().getCache(); }

  GetItemDataById(nDim: number, nId: number): ScDPItemData | null { return this.GetData().GetMemberById(nDim, nId); }
}

function lcl_AllocResults(nLevelCount: number, nSize: number): MemberResultSequences {
  const r: MemberResultSequences = [];
  for (let i = 0; i < nLevelCount; i++) {
    const a: MemberResult[] = [];
    for (let j = 0; j < nSize; j++) a.push(newMemberResult());
    r.push(a);
  }
  return r;
}

function testSubTotal(rAllowed: { bAllowed: boolean }, nColumn: number, rDims: number[], pSource: ScDPSource): boolean {
  rAllowed.bAllowed = true;
  for (let it = 0; it < rDims.length; ++it) {
    if (rDims[it] !== nColumn) continue;

    if (pSource.IsDataLayoutDimension(nColumn)) {
      //  no subtotals for data layout dim, no matter where
      rAllowed.bAllowed = false;
      return true;
    }

    //  no subtotals if no other dim but data layout follows
    ++it;
    if (it < rDims.length && pSource.IsDataLayoutDimension(rDims[it]!)) ++it;
    if (it === rDims.length) rAllowed.bAllowed = false;

    return true; // found
  }

  return false;
}

function removeDim(nRemove: number, rDims: number[]): void {
  const it = rDims.indexOf(nRemove);
  if (it >= 0) rDims.splice(it, 1);
}

function lcl_CountMinMembers(ppDim: ScDPDimension[], ppLevel: ScDPLevel[], nLevels: number): number {
  //  Calculate the product of the member count for those consecutive levels that
  //  have the "show all" flag, one following level, and the data layout dimension.

  let nTotal = 1;
  let nDataCount = 1;
  let bWasShowAll = true;
  let nPos = nLevels;
  while (nPos > 0) {
    --nPos;

    if (nPos + 1 < nLevels && ppDim[nPos] === ppDim[nPos + 1]) {
      // multiple levels from one dimension not implemented
      return 0;
    }

    let bDo = false;
    if (ppDim[nPos]!.getIsDataLayoutDimension()) {
      //  data layout dim doesn't interfere with "show all" flags
      nDataCount = ppLevel[nPos]!.GetMembersObject().getCount();
      if (nDataCount === 0) nDataCount = 1;
    } else if (bWasShowAll) { // "show all" set for all following levels?
      bDo = true;
      if (!ppLevel[nPos]!.getShowEmpty()) {
        //  this level is counted, following ones are not
        bWasShowAll = false;
      }
    }
    if (bDo) {
      const nThisCount = ppLevel[nPos]!.GetMembersObject().getMinMembers();
      if (nThisCount === 0) {
        nTotal = 1; //  empty level -> start counting from here
        //TODO: start with visible elements in this level?
      } else {
        if (nTotal >= LONG_MAX / nThisCount) return LONG_MAX; //  overflow
        nTotal *= nThisCount;
      }
    }
  }

  //  always include data layout dim, even after restarting
  if (nTotal >= LONG_MAX / nDataCount) return LONG_MAX; //  overflow
  nTotal *= nDataCount;

  return nTotal;
}

export class ScDPDimensions {
  private readonly pSource: ScDPSource;
  private nDimCount: number;
  private ppDims: (ScDPDimension | null)[] | null = null;

  constructor(pSrc: ScDPSource) {
    this.pSource = pSrc;
    //TODO: hold pSource

    // include data layout dimension and duplicated dimensions
    this.nDimCount = this.pSource.GetData().GetColumnCount() + 1 + this.pSource.GetDupCount();
  }

  CountChanged(): void {
    // include data layout dimension and duplicated dimensions
    const nNewCount = this.pSource.GetData().GetColumnCount() + 1 + this.pSource.GetDupCount();
    if (this.ppDims) {
      const nCopy = Math.min(nNewCount, this.nDimCount);
      const ppNew: (ScDPDimension | null)[] = [];
      for (let i = 0; i < nCopy; i++) ppNew.push(this.ppDims[i]!); // copy existing dims
      for (let i = nCopy; i < nNewCount; i++) ppNew.push(null); // clear additional pointers
      this.ppDims = ppNew;
    }
    this.nDimCount = nNewCount;
  }

  getByName(aName: string): ScDPDimension | null {
    const nCount = this.getCount();
    for (let i = 0; i < nCount; i++) if (this.getByIndex(i)!.getName() === aName) return this.getByIndex(i);
    return null; // NoSuchElementException
  }

  getElementNames(): string[] {
    const nCount = this.getCount();
    const aSeq: string[] = [];
    for (let i = 0; i < nCount; i++) aSeq.push(this.getByIndex(i)!.getName());
    return aSeq;
  }

  hasByName(aName: string): boolean {
    const nCount = this.getCount();
    for (let i = 0; i < nCount; i++) if (this.getByIndex(i)!.getName() === aName) return true;
    return false;
  }

  hasElements(): boolean { return this.getCount() > 0; }

  getCount(): number {
    //  in tabular data, every column of source data is a dimension
    return this.nDimCount;
  }

  getByIndex(nIndex: number): ScDPDimension | null {
    if (nIndex >= 0 && nIndex < this.nDimCount) {
      if (!this.ppDims) {
        this.ppDims = [];
        for (let i = 0; i < this.nDimCount; i++) this.ppDims.push(null);
      }
      if (!this.ppDims[nIndex]) this.ppDims[nIndex] = new ScDPDimension(this.pSource, nIndex);

      return this.ppDims[nIndex];
    }

    return null; //TODO: exception?
  }
}

export class ScDPDimension {
  private readonly pSource: ScDPSource;
  private readonly nDim: number; // dimension index (== column ID)
  private mxHierarchies: ScDPHierarchies | null = null;
  private nFunction: ScGeneralFunction = ScGeneralFunction.SUM; // sum is default
  private aName = ''; // if empty, take from source
  private mpLayoutName: string | null = null;
  private mpSubtotalName: string | null = null;
  private nSourceDim = -1; // >=0 if dup'ed
  private aReferenceValue: DataPilotFieldReference = newDataPilotFieldReference(); // settings for "show data as" / "displayed value"
  private bHasSelectedPage = false;
  private aSelectedPage = '';
  private pSelectedData: ScDPItemData | null = null; // internal, temporary, created from aSelectedPage
  private mbHasHiddenMember = false;

  constructor(pSrc: ScDPSource, nD: number) {
    this.pSource = pSrc;
    this.nDim = nD;
  }

  GetDimension(): number { return this.nDim; } // dimension index in source
  GetSourceDim(): number { return this.nSourceDim; } // >=0 if dup'ed

  CreateCloneObject(): ScDPDimension {
    //TODO: recursive duplicate - not implemented
    const aNewName = this.aName;
    const pNew = this.pSource.AddDuplicated(aNewName);

    pNew.aName = aNewName; //TODO: here or in source?
    pNew.nSourceDim = this.nDim; //TODO: recursive?

    return pNew;
  }

  createClone(): ScDPDimension { return this.CreateCloneObject(); }

  GetHierarchiesObject(): ScDPHierarchies {
    if (!this.mxHierarchies) this.mxHierarchies = new ScDPHierarchies(this.pSource, this.nDim);
    return this.mxHierarchies;
  }

  getHierarchies(): ScDPHierarchies { return this.GetHierarchiesObject(); }

  GetLayoutName(): string | null { return this.mpLayoutName; }
  GetSubtotalName(): string | null { return this.mpSubtotalName; }

  getName(): string {
    if (this.aName) return this.aName;
    else return this.pSource.GetData().getDimensionName(this.nDim);
  }

  setName(rNewName: string): void {
    //  used after cloning
    this.aName = rNewName;
  }

  getOrientation(): DataPilotFieldOrientation { return this.pSource.GetOrientation(this.nDim); }

  getIsDataLayoutDimension(): boolean { return this.pSource.GetData().getIsDataLayoutDimension(this.nDim); }

  getFunction(): ScGeneralFunction { return this.nFunction; }
  setFunction(nNew: ScGeneralFunction): void { this.nFunction = nNew; } // for data dimension

  static getUsedHierarchy(): number { return 0; }

  HasSelectedPage(): boolean { return this.bHasSelectedPage; }

  GetSelectedData(): ScDPItemData {
    if (!this.pSelectedData) {
      // find the named member to initialize pSelectedData from it, with name and value

      const nLevel = 0;

      let nHierarchy = ScDPDimension.getUsedHierarchy();
      if (nHierarchy >= ScDPHierarchies.getCount()) nHierarchy = 0;
      const pLevels = this.GetHierarchiesObject().getByIndex(nHierarchy)!.GetLevelsObject();
      const nLevCount = pLevels.getCount();
      if (nLevel < nLevCount) {
        const pMembers = pLevels.getByIndex(nLevel)!.GetMembersObject();

        //TODO: merge with ScDPMembers::getByName
        const nCount = pMembers.getCount();
        for (let i = 0; i < nCount && !this.pSelectedData; i++) {
          const pMember = pMembers.getByIndex(i)!;
          if (this.aSelectedPage === pMember.GetNameStr(false)) this.pSelectedData = pMember.FillItemData();
        }
      }

      if (!this.pSelectedData) this.pSelectedData = new ScDPItemData(this.aSelectedPage); // default - name only
    }

    return this.pSelectedData;
  }

  GetReferenceValue(): DataPilotFieldReference { return this.aReferenceValue; }

  setPropertyValue(aPropertyName: string, aValue: Any): void {
    if (aPropertyName === SC_UNO_DP_USEDHIERARCHY) {
      // #i52547# don't use the incomplete date hierarchy implementation - ignore the call
    } else if (aPropertyName === SC_UNO_DP_ORIENTATION) {
      if (typeof aValue === 'number') this.pSource.SetOrientation(this.nDim, aValue as DataPilotFieldOrientation);
    } else if (aPropertyName === SC_UNO_DP_FUNCTION) {
      if (typeof aValue === 'number') this.setFunction(aValue as ScGeneralFunction);
    } else if (aPropertyName === SC_UNO_DP_FUNCTION2) {
      if (typeof aValue === 'number') this.setFunction(aValue as ScGeneralFunction);
    } else if (aPropertyName === SC_UNO_DP_REFVALUE) {
      if (aValue) this.aReferenceValue = { ...(aValue as DataPilotFieldReference) };
    } else if (aPropertyName === SC_UNO_DP_FILTER) {
      let bDone = false;
      if (Array.isArray(aValue)) {
        const aSeq = aValue as TableFilterField[];
        const nLength = aSeq.length;
        if (nLength === 0) {
          this.aSelectedPage = '';
          this.bHasSelectedPage = false;
          bDone = true;
        } else if (nLength === 1) {
          const rField = aSeq[0]!;
          if (rField.Field === 0 && rField.Operator === FilterOperator.EQUAL && !rField.IsNumeric) {
            this.aSelectedPage = rField.StringValue;
            this.bHasSelectedPage = true;
            bDone = true;
          }
        }
      }
      if (!bDone) throw new Error('Filter property is not a single string'); // IllegalArgumentException
      this.pSelectedData = null; // invalid after changing aSelectedPage
    } else if (aPropertyName === SC_UNO_DP_LAYOUTNAME) {
      if (typeof aValue === 'string') this.mpLayoutName = aValue;
    } else if (aPropertyName === SC_UNO_DP_FIELD_SUBTOTALNAME) {
      if (typeof aValue === 'string') this.mpSubtotalName = aValue;
    } else if (aPropertyName === SC_UNO_DP_HAS_HIDDEN_MEMBER) {
      this.mbHasHiddenMember = aValue === true;
    }
  }

  getPropertyValue(aPropertyName: string): Any {
    let aRet: Any;
    if (aPropertyName === SC_UNO_DP_POSITION) aRet = this.pSource.GetPosition(this.nDim);
    else if (aPropertyName === SC_UNO_DP_USEDHIERARCHY) aRet = ScDPDimension.getUsedHierarchy();
    else if (aPropertyName === SC_UNO_DP_ORIENTATION) aRet = this.getOrientation();
    else if (aPropertyName === SC_UNO_DP_FUNCTION) {
      let nVal = this.getFunction();
      if (nVal === ScGeneralFunction.MEDIAN) nVal = ScGeneralFunction.NONE;
      aRet = nVal;
    } else if (aPropertyName === SC_UNO_DP_FUNCTION2) aRet = this.getFunction();
    else if (aPropertyName === SC_UNO_DP_REFVALUE) aRet = this.aReferenceValue;
    else if (aPropertyName === SC_UNO_DP_ISDATALAYOUT) aRet = this.getIsDataLayoutDimension(); // read-only properties
    else if (aPropertyName === SC_UNO_DP_NUMBERFO) {
      let nFormat = 'General';
      const eFunc = this.getFunction();
      // #i63745# don't use source format for "count"
      if (eFunc !== ScGeneralFunction.COUNT && eFunc !== ScGeneralFunction.COUNTNUMS) nFormat = this.pSource.GetData().GetNumberFormat(this.nSourceDim >= 0 ? this.nSourceDim : this.nDim);

      switch (this.aReferenceValue.ReferenceType) {
        case DataPilotFieldReferenceType.ITEM_PERCENTAGE:
        case DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE:
        case DataPilotFieldReferenceType.ROW_PERCENTAGE:
        case DataPilotFieldReferenceType.COLUMN_PERCENTAGE:
        case DataPilotFieldReferenceType.TOTAL_PERCENTAGE:
          nFormat = '0.00%'; // NF_PERCENT_DEC2
          break;
        case DataPilotFieldReferenceType.INDEX:
          nFormat = 'General'; // NF_NUMBER_SYSTEM
          break;
        default:
          break;
      }

      aRet = nFormat;
    } else if (aPropertyName === SC_UNO_DP_ORIGINAL) {
      let xOriginal: ScDPDimension | null = null;
      if (this.nSourceDim >= 0) xOriginal = this.pSource.GetDimensionsObject().getByIndex(this.nSourceDim);
      aRet = xOriginal;
    } else if (aPropertyName === SC_UNO_DP_ORIGINAL_POS) aRet = this.nSourceDim;
    else if (aPropertyName === SC_UNO_DP_FILTER) {
      if (this.bHasSelectedPage) {
        // single filter field: first field equal to selected string
        const aField: TableFilterField = { Connection: FilterConnection.AND, Field: 0, Operator: FilterOperator.EQUAL, IsNumeric: false, NumericValue: 0.0, StringValue: this.aSelectedPage };
        aRet = [aField];
      } else aRet = [];
    } else if (aPropertyName === SC_UNO_DP_LAYOUTNAME) aRet = this.mpLayoutName ?? '';
    else if (aPropertyName === SC_UNO_DP_FIELD_SUBTOTALNAME) aRet = this.mpSubtotalName ?? '';
    else if (aPropertyName === SC_UNO_DP_HAS_HIDDEN_MEMBER) aRet = this.mbHasHiddenMember;
    else if (aPropertyName === SC_UNO_DP_FLAGS) aRet = 0; // tabular data: all orientations are possible
    return aRet;
  }
}

export class ScDPHierarchies {
  private readonly pSource: ScDPSource;
  private readonly nDim: number;
  //  date columns have 3 hierarchies (flat/quarter/week), other columns only one
  // #i52547# don't offer the incomplete date hierarchy implementation
  private static readonly nHierCount = 1;
  private ppHiers: (ScDPHierarchy | null)[] | null = null;

  constructor(pSrc: ScDPSource, nD: number) {
    this.pSource = pSrc;
    this.nDim = nD;
  }

  getByName(aName: string): ScDPHierarchy | null {
    const nCount = ScDPHierarchies.getCount();
    for (let i = 0; i < nCount; i++) if (this.getByIndex(i)!.getName() === aName) return this.getByIndex(i);
    return null;
  }

  getElementNames(): string[] {
    const aSeq: string[] = [];
    for (let i = 0; i < ScDPHierarchies.getCount(); i++) aSeq.push(this.getByIndex(i)!.getName());
    return aSeq;
  }

  hasByName(aName: string): boolean { return this.getElementNames().includes(aName); }
  hasElements(): boolean { return ScDPHierarchies.getCount() > 0; }

  static getCount(): number { return ScDPHierarchies.nHierCount; }

  getByIndex(nIndex: number): ScDPHierarchy | null {
    //  pass hierarchy index to new object in case the implementation
    //  will be extended to more than one hierarchy

    if (nIndex >= 0 && nIndex < ScDPHierarchies.nHierCount) {
      if (!this.ppHiers) {
        this.ppHiers = [];
        for (let i = 0; i < ScDPHierarchies.nHierCount; i++) this.ppHiers.push(null);
      }
      if (!this.ppHiers[nIndex]) this.ppHiers[nIndex] = new ScDPHierarchy(this.pSource, this.nDim, nIndex);

      return this.ppHiers[nIndex];
    }

    return null; //TODO: exception?
  }
}

export class ScDPHierarchy {
  private readonly pSource: ScDPSource;
  private readonly nDim: number;
  private readonly nHier: number;
  private mxLevels: ScDPLevels | null = null;

  constructor(pSrc: ScDPSource, nD: number, nH: number) {
    this.pSource = pSrc;
    this.nDim = nD;
    this.nHier = nH;
  }

  GetLevelsObject(): ScDPLevels {
    if (!this.mxLevels) this.mxLevels = new ScDPLevels(this.pSource, this.nDim, this.nHier);
    return this.mxLevels;
  }

  getLevels(): ScDPLevels { return this.GetLevelsObject(); }

  getName(): string {
    let aRet = ''; //TODO: globstr-ID !!!!
    switch (this.nHier) {
      case SC_DAPI_HIERARCHY_FLAT: aRet = 'flat'; break; //TODO: name ???????
      case 1: aRet = 'Quarter'; break; //TODO: name ???????
      case 2: aRet = 'Week'; break; //TODO: name ???????
    }
    return aRet;
  }
}

export class ScDPLevels {
  private readonly pSource: ScDPSource;
  private readonly nDim: number;
  private readonly nHier: number;
  private readonly nLevCount: number;
  private ppLevs: (ScDPLevel | null)[] | null = null;

  constructor(pSrc: ScDPSource, nD: number, nH: number) {
    this.pSource = pSrc;
    this.nDim = nD;
    this.nHier = nH;
    //TODO: hold pSource

    //  text columns have only one level; the date hierarchies (quarter, week) are not ported
    this.nLevCount = 1;
  }

  getByName(aName: string): ScDPLevel | null {
    const nCount = this.getCount();
    for (let i = 0; i < nCount; i++) if (this.getByIndex(i)!.getName() === aName) return this.getByIndex(i);
    return null;
  }

  getElementNames(): string[] {
    const aSeq: string[] = [];
    for (let i = 0; i < this.getCount(); i++) aSeq.push(this.getByIndex(i)!.getName());
    return aSeq;
  }

  hasByName(aName: string): boolean { return this.getElementNames().includes(aName); }
  hasElements(): boolean { return this.getCount() > 0; }

  getCount(): number { return this.nLevCount; }

  getByIndex(nIndex: number): ScDPLevel | null {
    if (nIndex >= 0 && nIndex < this.nLevCount) {
      if (!this.ppLevs) {
        this.ppLevs = [];
        for (let i = 0; i < this.nLevCount; i++) this.ppLevs.push(null);
      }
      if (!this.ppLevs[nIndex]) this.ppLevs[nIndex] = new ScDPLevel(this.pSource, this.nDim, this.nHier, nIndex);

      return this.ppLevs[nIndex];
    }

    return null; //TODO: exception?
  }
}

/** ScDPGlobalMembersOrder: a comparator for std::sort, returned as a compare function. */
function ScDPGlobalMembersOrder(rLevel: ScDPLevel, bAscending: boolean): (a: number, b: number) => number {
  const less = (nIndex1: number, nIndex2: number): boolean => {
    let nCompare = 0;
    if (nIndex1 !== nIndex2) {
      const pMembers = rLevel.GetMembersObject();
      const pMember1 = pMembers.getByIndex(nIndex1)!;
      const pMember2 = pMembers.getByIndex(nIndex2)!;
      nCompare = pMember1.Compare(pMember2);
    }
    return bAscending ? nCompare < 0 : nCompare > 0;
  };
  return (a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0);
}

export class ScDPLevel {
  private readonly pSource: ScDPSource;
  private readonly nDim: number;
  private readonly nHier: number;
  private readonly nLev: number;
  private mxMembers: ScDPMembers | null = null;
  private aSubTotals: number[] = [];
  private aSortInfo: DataPilotFieldSortInfo = { Field: '', IsAscending: true, Mode: DataPilotFieldSortMode.NAME }; // stored user settings; default: sort by name
  private aAutoShowInfo: DataPilotFieldAutoShowInfo = newDataPilotFieldAutoShowInfo(); // stored user settings
  private aLayoutInfo: DataPilotFieldLayoutInfo = { LayoutMode: 0, AddEmptyLines: false }; // stored user settings
  // environment
  private aGlobalOrder: number[] = []; // result of sorting by name or position
  private nSortMeasure = 0; // measure (index of data dimension) to sort by
  private nAutoMeasure = 0; // measure (index of data dimension) for AutoShow
  private bShowEmpty = false;
  private bEnableLayout = false; // enabled only for row fields, not for the innermost one
  private bRepeatItemLabels = false;

  constructor(pSrc: ScDPSource, nD: number, nH: number, nL: number) {
    this.pSource = pSrc;
    this.nDim = nD;
    this.nHier = nH;
    this.nLev = nL;
    //TODO: hold pSource
    //  aSubTotals is empty
  }

  EvaluateSortOrder(): void {
    switch (this.aSortInfo.Mode) {
      case DataPilotFieldSortMode.DATA: {
        // find index of measure (index among data dimensions)

        const nMeasureCount = this.pSource.GetDataDimensionCount();
        for (let nMeasure = 0; nMeasure < nMeasureCount; nMeasure++) {
          if (this.pSource.GetDataDimName(nMeasure) === this.aSortInfo.Field) {
            this.nSortMeasure = nMeasure;
            break;
          }
        }

        //TODO: error if not found?
        break;
      }
      case DataPilotFieldSortMode.MANUAL:
      case DataPilotFieldSortMode.NAME: {
        const pLocalMembers = this.GetMembersObject();
        const nCount = pLocalMembers.getCount();

        this.aGlobalOrder = [];
        for (let nPos = 0; nPos < nCount; nPos++) this.aGlobalOrder.push(nPos);

        // allow manual or name (manual is always ascending)
        const bAscending = this.aSortInfo.Mode === DataPilotFieldSortMode.MANUAL || this.aSortInfo.IsAscending;
        this.aGlobalOrder.sort(ScDPGlobalMembersOrder(this, bAscending));
        break;
      }
    }

    if (!this.aAutoShowInfo.IsEnabled) return;

    // find index of measure (index among data dimensions)

    const nMeasureCount = this.pSource.GetDataDimensionCount();
    for (let nMeasure = 0; nMeasure < nMeasureCount; nMeasure++) {
      if (this.pSource.GetDataDimName(nMeasure) === this.aAutoShowInfo.DataField) {
        this.nAutoMeasure = nMeasure;
        break;
      }
    }

    //TODO: error if not found?
  }

  SetEnableLayout(bSet: boolean): void { this.bEnableLayout = bSet; }

  GetMembersObject(): ScDPMembers {
    if (!this.mxMembers) this.mxMembers = new ScDPMembers(this.pSource, this.nDim, this.nHier, this.nLev);
    return this.mxMembers;
  }

  getMembers(): ScDPMembers { return this.GetMembersObject(); }

  getResults(): MemberResult[] {
    const pRes = this.pSource.GetMemberResults(this);
    if (pRes) return pRes;

    return []; //TODO: Error?
  }

  getName(): string {
    const nSrcDim = this.pSource.GetSourceDim(this.nDim);
    // (the level names of the date hierarchies are not ported)

    const pDim = this.pSource.GetDimensionsObject().getByIndex(nSrcDim);
    if (!pDim) return '';

    return pDim.getName();
  }

  getSubTotals(): number[] {
    //TODO: separate functions for settings and evaluation?

    const nSrcDim = this.pSource.GetSourceDim(this.nDim);
    if (!this.pSource.SubTotalAllowed(nSrcDim)) return [];

    return this.aSubTotals;
  }

  getShowEmpty(): boolean { return this.bShowEmpty; }
  getRepeatItemLabels(): boolean { return this.bRepeatItemLabels; }

  GetSortInfo(): DataPilotFieldSortInfo { return this.aSortInfo; }
  GetAutoShow(): DataPilotFieldAutoShowInfo { return this.aAutoShowInfo; }

  GetGlobalOrder(): number[] { return this.aGlobalOrder; }
  GetSortMeasure(): number { return this.nSortMeasure; }
  GetAutoMeasure(): number { return this.nAutoMeasure; }

  IsOutlineLayout(): boolean { return this.bEnableLayout && this.aLayoutInfo.LayoutMode !== 0; /* TABULAR_LAYOUT */ }

  IsSubtotalsAtTop(): boolean {
    return this.bEnableLayout && (this.aLayoutInfo.LayoutMode === 1 /* OUTLINE_SUBTOTALS_TOP */ || this.aLayoutInfo.LayoutMode === 3 /* COMPACT_LAYOUT */);
  }

  IsAddEmpty(): boolean { return this.bEnableLayout && this.aLayoutInfo.AddEmptyLines; }

  setPropertyValue(aPropertyName: string, aValue: Any): void {
    if (aPropertyName === SC_UNO_DP_SHOWEMPTY) this.bShowEmpty = lcl_GetBoolFromAny(aValue);
    else if (aPropertyName === SC_UNO_DP_REPEATITEMLABELS) this.bRepeatItemLabels = lcl_GetBoolFromAny(aValue);
    else if (aPropertyName === SC_UNO_DP_SUBTOTAL) {
      if (Array.isArray(aValue)) this.aSubTotals = [...(aValue as number[])];
    } else if (aPropertyName === SC_UNO_DP_SUBTOTAL2) {
      if (Array.isArray(aValue)) this.aSubTotals = [...(aValue as number[])];
    } else if (aPropertyName === SC_UNO_DP_SORTING) {
      if (aValue) this.aSortInfo = { ...(aValue as DataPilotFieldSortInfo) };
    } else if (aPropertyName === SC_UNO_DP_AUTOSHOW) {
      if (aValue) this.aAutoShowInfo = { ...(aValue as DataPilotFieldAutoShowInfo) };
    } else if (aPropertyName === SC_UNO_DP_LAYOUT) {
      if (aValue) this.aLayoutInfo = { ...(aValue as DataPilotFieldLayoutInfo) };
    }
  }

  getPropertyValue(aPropertyName: string): Any {
    let aRet: Any;
    if (aPropertyName === SC_UNO_DP_SHOWEMPTY) aRet = this.bShowEmpty;
    else if (aPropertyName === SC_UNO_DP_REPEATITEMLABELS) aRet = this.bRepeatItemLabels;
    else if (aPropertyName === SC_UNO_DP_SUBTOTAL) {
      aRet = this.getSubTotals().map((nFunc) => (nFunc === ScGeneralFunction.MEDIAN ? ScGeneralFunction.NONE : nFunc));
    } else if (aPropertyName === SC_UNO_DP_SUBTOTAL2) aRet = [...this.getSubTotals()];
    else if (aPropertyName === SC_UNO_DP_SORTING) aRet = this.aSortInfo;
    else if (aPropertyName === SC_UNO_DP_AUTOSHOW) aRet = this.aAutoShowInfo;
    else if (aPropertyName === SC_UNO_DP_LAYOUT) aRet = this.aLayoutInfo;
    else if (aPropertyName === SC_UNO_DP_LAYOUTNAME) {
      // read only property
      const nSrcDim = this.pSource.GetSourceDim(this.nDim);
      const pDim = this.pSource.GetDimensionsObject().getByIndex(nSrcDim);
      if (!pDim) return aRet;

      const pLayoutName = pDim.GetLayoutName();
      if (pLayoutName === null) return aRet;

      aRet = pLayoutName;
    }
    return aRet;
  }
}

export class ScDPMembers {
  private readonly pSource: ScDPSource;
  private readonly nDim: number;
  private readonly nHier: number;
  private readonly nLev: number;
  private readonly nMbrCount: number;
  private maMembers: (ScDPMember | null)[] = [];
  private readonly aHashMap = new Map<string, number>();

  constructor(pSrc: ScDPSource, nD: number, nH: number, nL: number) {
    this.pSource = pSrc;
    this.nDim = nD;
    this.nHier = nH;
    this.nLev = nL;
    //TODO: hold pSource

    const nSrcDim = this.pSource.GetSourceDim(this.nDim);
    if (this.pSource.IsDataLayoutDimension(nSrcDim)) this.nMbrCount = this.pSource.GetDataDimensionCount();
    else {
      // (the members of the date hierarchies are not ported)
      this.nMbrCount = this.pSource.GetData().GetMembersCount(nSrcDim);
    }
  }

  getCount(): number { return this.nMbrCount; }

  GetIndexFromName(rName: string): number { // <0 if not found
    if (!this.aHashMap.size) {
      // store the index for each name

      const nCount = this.getCount();
      for (let i = 0; i < nCount; i++) this.aHashMap.set(this.getByIndex(i)!.getName(), i);
    }

    const aIter = this.aHashMap.get(rName);
    if (aIter !== undefined) return aIter; // found index
    else return -1; // not found
  }

  getByName(aName: string): ScDPMember | null {
    const nIndex = this.GetIndexFromName(aName);
    if (nIndex >= 0) return this.getByIndex(nIndex);

    return null; // NoSuchElementException
  }

  getElementNames(bLocaleIndependent = false): string[] {
    // Return list of names in sorted order,
    // so it's displayed in that order in the field options dialog.
    // Sorting is done at the level object (parent of this).

    const pLevel = this.pSource.GetDimensionsObject().getByIndex(this.nDim)!.GetHierarchiesObject().getByIndex(this.nHier)!.GetLevelsObject().getByIndex(this.nLev)!;
    pLevel.EvaluateSortOrder();
    const rGlobalOrder = pLevel.GetGlobalOrder();
    const bSort = rGlobalOrder.length > 0;

    const nCount = this.getCount();
    const aSeq: string[] = [];
    for (let i = 0; i < nCount; i++) aSeq.push(this.getByIndex(bSort ? rGlobalOrder[i]! : i)!.GetNameStr(bLocaleIndependent));
    return aSeq;
  }

  getLocaleIndependentElementNames(): string[] { return this.getElementNames(true); }

  hasByName(aName: string): boolean { return this.GetIndexFromName(aName) >= 0; }
  hasElements(): boolean { return this.getCount() > 0; }

  getMinMembers(): number {
    // used in lcl_CountMinMembers

    let nVisCount = 0;
    if (this.maMembers.length) nVisCount = this.maMembers.filter((pMbr) => !pMbr || (pMbr.isVisible() && pMbr.getShowDetails())).length;
    else nVisCount = this.nMbrCount; // default for all

    return nVisCount;
  }

  getByIndex(nIndex: number): ScDPMember | null {
    //  result of GetColumnEntries must not change between ScDPMembers ctor
    //  and all calls to getByIndex

    if (nIndex >= 0 && nIndex < this.nMbrCount) {
      if (!this.maMembers.length) this.maMembers = new Array<ScDPMember | null>(this.nMbrCount).fill(null);

      if (!this.maMembers[nIndex]) {
        let pNew: ScDPMember;
        const nSrcDim = this.pSource.GetSourceDim(this.nDim);
        if (this.pSource.IsDataLayoutDimension(nSrcDim)) {
          // empty name (never shown, not used for lookup)
          pNew = new ScDPMember(this.pSource, this.nDim, this.nHier, this.nLev, 0);
        } else {
          const memberIndexs = this.pSource.GetData().GetColumnEntries(nSrcDim);
          pNew = new ScDPMember(this.pSource, this.nDim, this.nHier, this.nLev, memberIndexs[nIndex]!);
        }
        this.maMembers[nIndex] = pNew;
      }

      return this.maMembers[nIndex];
    }

    return null; //TODO: exception?
  }

  GetSrcItemDataByIndex(nIndex: SCROW): ScDPItemData | null {
    const memberIds = this.pSource.GetData().GetColumnEntries(this.nDim);
    if (nIndex < 0 || nIndex >= memberIds.length) return null;
    const nId = memberIds[nIndex]!;
    return this.pSource.GetItemDataById(this.nDim, nId);
  }
}

export class ScDPMember {
  private readonly pSource: ScDPSource;
  private readonly nDim: number;
  private readonly nHier: number;
  private readonly nLev: number;

  private readonly mnDataId: SCROW;
  private mpLayoutName: string | null = null;

  private nPosition = -1; // manual sorting
  private bVisible = true;
  private bShowDet = true;

  constructor(pSrc: ScDPSource, nD: number, nH: number, nL: number, nIndex: SCROW) {
    this.pSource = pSrc;
    this.nDim = nD;
    this.nHier = nH;
    this.nLev = nL;
    this.mnDataId = nIndex;
    //TODO: hold pSource
  }

  IsNamedItem(nIndex: SCROW): boolean {
    // (the date hierarchies, which compare date parts here, are not ported)
    return nIndex === this.mnDataId;
  }

  Compare(rOther: ScDPMember): number { // visible order
    if (this.nPosition >= 0) {
      if (rOther.nPosition >= 0) return this.nPosition < rOther.nPosition ? -1 : 1;
      else {
        // only this has a position - members with specified positions come before those without
        return -1;
      }
    } else if (rOther.nPosition >= 0) {
      // only rOther has a position
      return 1;
    }

    // no positions set - compare names
    return this.pSource.GetData().Compare(this.pSource.GetSourceDim(this.nDim), this.mnDataId, rOther.GetItemDataId());
  }

  FillItemData(): ScDPItemData {
    //TODO: handle date hierarchy...

    const pData = this.GetItemData();
    return pData ? new ScDPItemData(pData) : new ScDPItemData();
  }

  GetLayoutName(): string | null { return this.mpLayoutName; }

  GetNameStr(bLocaleIndependent: boolean): string {
    const pData = this.GetItemData();
    if (pData) return this.pSource.GetData().GetFormattedString(this.nDim, pData, bLocaleIndependent);
    return '';
  }

  getName(): string { return this.GetNameStr(false); }

  GetItemData(): ScDPItemData | null { return this.pSource.GetItemDataById(this.nDim, this.mnDataId); }
  GetItemDataId(): SCROW { return this.mnDataId; }
  GetDim(): number { return this.nDim; }

  isVisible(): boolean { return this.bVisible; }
  getShowDetails(): boolean { return this.bShowDet; }

  setPropertyValue(aPropertyName: string, aValue: Any): void {
    if (aPropertyName === SC_UNO_DP_ISVISIBLE) this.bVisible = lcl_GetBoolFromAny(aValue);
    else if (aPropertyName === SC_UNO_DP_SHOWDETAILS) this.bShowDet = lcl_GetBoolFromAny(aValue);
    else if (aPropertyName === SC_UNO_DP_POSITION) {
      if (typeof aValue === 'number') this.nPosition = aValue;
    } else if (aPropertyName === SC_UNO_DP_LAYOUTNAME) {
      if (typeof aValue === 'string') this.mpLayoutName = aValue;
    }
  }

  getPropertyValue(aPropertyName: string): Any {
    let aRet: Any;
    if (aPropertyName === SC_UNO_DP_ISVISIBLE) aRet = this.bVisible;
    else if (aPropertyName === SC_UNO_DP_SHOWDETAILS) aRet = this.bShowDet;
    else if (aPropertyName === SC_UNO_DP_POSITION) aRet = this.nPosition;
    else if (aPropertyName === SC_UNO_DP_LAYOUTNAME) aRet = this.mpLayoutName ?? '';
    return aRet;
  }
}
