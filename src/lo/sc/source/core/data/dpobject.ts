// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpobject.hxx partial
// @upstream sc/source/core/data/dpobject.cxx partial
// A pivot table (ScDPObject: its settings, source and output) and the document's collection of
// them with the caches of their source data (ScDPCollection, SheetCaches and NameCaches).
// Left out: database and external service sources (ScImportSourceDesc, ScDPServiceDesc, DBCaches),
// group dimensions (ReloadGroupTableData, ReloadGroupsInCache, GetReferenceGroups), pivot table
// formats and style info and the XML dump. The source is the ScDPSource itself, without the UNO interfaces.
import { ScAddress, ScRange, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import { UpdateRefMode } from '../../../inc/refupdatecontext.ts';
import { ScMF } from '../../../inc/scitems.ts';
import { DataPilotFieldOrientation, DataPilotFieldReferenceType, DataPilotOutputRangeType, DataPilotTablePositionType, SC_UNO_DP_AUTOSHOW, SC_UNO_DP_COLGRAND, SC_UNO_DP_FIELD_SUBTOTALNAME, SC_UNO_DP_FUNCTION2, SC_UNO_DP_IGNOREEMPTY, SC_UNO_DP_LAYOUT, SC_UNO_DP_ORIENTATION, SC_UNO_DP_ORIGINAL_POS, SC_UNO_DP_POSITION, SC_UNO_DP_REFVALUE, SC_UNO_DP_REPEATEMPTY, SC_UNO_DP_REPEATITEMLABELS, SC_UNO_DP_ROWGRAND, SC_UNO_DP_SHOWEMPTY, SC_UNO_DP_SORTING, SC_UNO_DP_SUBTOTAL2, SC_UNO_DP_FLAGS,
  type DataPilotFieldAutoShowInfo, type DataPilotFieldLayoutInfo, type DataPilotFieldReference, type DataPilotFieldSortInfo, SC_UNO_DP_ISDATALAYOUT, SC_UNO_DP_ISVISIBLE, SC_UNO_DP_LAYOUTNAME, SC_UNO_DP_ORIGINAL, SC_UNO_DP_SHOWDETAILS, SC_UNO_DP_USEDHIERARCHY,
  type DataPilotFieldFilter, type DataPilotTableHeaderData, type DataPilotTablePositionData } from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import { ScRefUpdate, ScRefUpdateRes, type RefCoords } from '../tool/refupdat.ts';
import { ScDPCache } from './dpcache.ts';
import { ScDPItemData } from './dpitemdata.ts';
import { ScDPOutput } from './dpoutput.ts';
import type { ScDPSaveData, ScDPSaveDimension } from './dpsave.ts';
import { PivotFunc } from './dpglobal.ts';
import { ScSheetDPData, ScSheetSourceDesc } from './dpshttab.ts';
import { STR_ERR_DATAPILOTSOURCE } from './dpstrings.ts';
import type { ScDPTableData } from './dptabdat.ts';
import { ScDPSource, type ScDPDimension, type ScDPMembers } from './dptabsrc.ts';
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import { ScDPUtil } from './dputil.ts';
import { PIVOT_DATA_FIELD, ScDPLabelData, ScDPLabelDataMember, ScPivotField, type ScDPLabelDataVector, type ScPivotFieldVector, type ScPivotParam } from '../../../inc/pivot.ts';
import { ScDataPilotConversion } from '../../ui/unoobj/dapiuno.ts';
import { IsNumberFormat as NFIsNumberFormat } from '../../../../svl/source/numbers/zforlist.ts';
import type { ScDocument } from './document.ts';

/** ScDPLabelData::Member: a member of a dimension as the dialogs see it. */

export class ScDPObject {
  private mpDocument: ScDocument;
  // settings
  private mpSaveData: ScDPSaveData | null = null;
  private mpSheetDescription: ScSheetSourceDesc | null = null;
  private maTableName = '';
  private maTableTag = '';
  private maOutputRange = new ScRange();
  // cached data
  private mxSource: ScDPSource | null = null;
  private mpOutput: ScDPOutput | null = null;

  // index to table data object (collection)
  private mpTableData: ScDPTableData | null = null;

  private mnHeaderRows = 0; // page fields plus filter button
  private mbHeaderLayout = false; // true : grid, false : standard
  private mbAllowMove = false;
  private mbSettingsChanged = false;
  private mbEnableGetPivotData = true;
  private mbHideHeader = false;

  constructor(pDocument: ScDocument | ScDPObject) {
    if (pDocument instanceof ScDPObject) {
      const rOther = pDocument;
      this.mpDocument = rOther.mpDocument;
      this.maTableName = rOther.maTableName;
      this.maTableTag = rOther.maTableTag;
      this.maOutputRange = rOther.maOutputRange.clone();
      this.mnHeaderRows = rOther.mnHeaderRows;
      this.mbHeaderLayout = rOther.mbHeaderLayout;
      this.mbEnableGetPivotData = rOther.mbEnableGetPivotData;
      this.mbHideHeader = rOther.mbHideHeader;
      if (rOther.mpSaveData) this.mpSaveData = rOther.mpSaveData.clone();
      if (rOther.mpSheetDescription) this.mpSheetDescription = rOther.mpSheetDescription.clone();
      // mxSource (and mpOutput) is not copied
    } else {
      this.mpDocument = pDocument;
    }
  }

  /** ScDPObject::operator= */
  assign(rOther: ScDPObject): this {
    if (this !== rOther) {
      this.Clear();

      this.mpDocument = rOther.mpDocument;
      this.maTableName = rOther.maTableName;
      this.maTableTag = rOther.maTableTag;
      this.maOutputRange = rOther.maOutputRange.clone();
      this.mnHeaderRows = rOther.mnHeaderRows;
      this.mbHeaderLayout = rOther.mbHeaderLayout;
      this.mbAllowMove = false;
      this.mbSettingsChanged = false;
      this.mbEnableGetPivotData = rOther.mbEnableGetPivotData;
      this.mbHideHeader = rOther.mbHideHeader;

      if (rOther.mpSaveData) this.mpSaveData = rOther.mpSaveData.clone();
      if (rOther.mpSheetDescription) this.mpSheetDescription = rOther.mpSheetDescription.clone();
    }
    return this;
  }

  EnableGetPivotData(b: boolean): void { this.mbEnableGetPivotData = b; }

  SetAllowMove(bSet: boolean): void { this.mbAllowMove = bSet; }

  InvalidateData(): void { this.mbSettingsChanged = true; }

  Clear(): void {
    this.mpOutput = null;
    this.mpSaveData = null;
    this.mpSheetDescription = null;
    this.ClearTableData();
  }

  ClearTableData(): void {
    this.ClearSource();

    if (this.mpTableData) this.mpTableData.GetCacheTable().getCache().RemoveReference(this, (p) => this.mpDocument.GetDPCollection().RemoveCache(p));
    this.mpTableData = null;
  }

  ClearSource(): void { this.mxSource = null; }

  IsDataDescriptionCell(rPos: ScAddress): boolean {
    if (!this.mpSaveData) return false;

    const nDataDimCount = this.mpSaveData.GetDataDimensionCount();
    if (nDataDimCount !== 1)
      // There has to be exactly one data dimension for the description to
      // appear at top-left corner.
      return false;

    this.CreateOutput();
    const aTabRange = this.mpOutput!.GetOutputRange(DataPilotOutputRangeType.TABLE);
    return rPos.equals(aTabRange.aStart);
  }

  Output(rPos: ScAddress): void {
    //  clear old output area
    this.mpDocument.DeleteAreaTab(this.maOutputRange.aStart.Col(), this.maOutputRange.aStart.Row(), this.maOutputRange.aEnd.Col(), this.maOutputRange.aEnd.Row(), this.maOutputRange.aStart.Tab(), 0xffff /* InsertDeleteFlags::ALL */);
    this.mpDocument.RemoveFlagsTab(this.maOutputRange.aStart.Col(), this.maOutputRange.aStart.Row(), this.maOutputRange.aEnd.Col(), this.maOutputRange.aEnd.Row(), this.maOutputRange.aStart.Tab(), ScMF.Auto);

    this.CreateOutput(); // create mxSource and mpOutput if not already done

    this.mpOutput!.SetPosition(rPos);

    this.mpOutput!.Output();

    // maOutputRange is always the range that was last output to the document
    this.maOutputRange = this.mpOutput!.GetOutputRange();
    const s = this.maOutputRange.aStart;
    const e = this.maOutputRange.aEnd;
    this.mpDocument.ApplyFlagsTab(s.Col(), s.Row(), e.Col(), e.Row(), s.Tab(), ScMF.DpTable);
  }

  /** The range the table would occupy; rOverflow when it does not fit the sheet. */
  GetNewOutputRange(): { range: ScRange; rOverflow: boolean } {
    this.CreateOutput(); // create mxSource and mpOutput if not already done

    const rOverflow = this.mpOutput!.HasError(); // range overflow or exception from source
    if (rOverflow) return { range: new ScRange(this.maOutputRange.aStart), rOverflow };
    //  don't store the result in maOutputRange, because nothing has been output yet
    return { range: this.mpOutput!.GetOutputRange(), rOverflow };
  }

  GetOutputRangeByType(nType: number): ScRange {
    this.CreateOutput();

    if (this.mpOutput!.HasError()) return new ScRange(this.maOutputRange.aStart);

    return this.mpOutput!.GetOutputRange(nType);
  }

  SetSaveData(rData: ScDPSaveData): void {
    if (this.mpSaveData !== rData) { // API implementation modifies the original SaveData object
      this.mpSaveData = rData.clone();
    }

    this.InvalidateData(); // re-init source from SaveData
  }

  GetSaveData(): ScDPSaveData | null { return this.mpSaveData; }

  SetOutRange(rRange: ScRange): void {
    this.maOutputRange = rRange.clone();

    if (this.mpOutput) this.mpOutput.SetPosition(rRange.aStart);
  }

  GetOutRange(): ScRange { return this.maOutputRange; }

  SetHeaderLayout(bUseGrid: boolean): void { this.mbHeaderLayout = bUseGrid; }

  GetHeaderLayout(): boolean { return this.mbHeaderLayout; }

  SetHideHeader(bHideHeader: boolean): void { this.mbHideHeader = bHideHeader; }

  GetHideHeader(): boolean { return this.mbHideHeader; }

  SetSheetDesc(rDesc: ScSheetSourceDesc): void {
    if (this.mpSheetDescription && rDesc.equals(this.mpSheetDescription)) return; // nothing to do

    this.mpSheetDescription = rDesc.clone();

    //  make valid QueryParam

    const rSrcRange = this.mpSheetDescription.GetSourceRange();
    const aParam = this.mpSheetDescription.GetQueryParam().clone();
    aParam.nCol1 = rSrcRange.aStart.Col();
    aParam.nRow1 = rSrcRange.aStart.Row();
    aParam.nCol2 = rSrcRange.aEnd.Col();
    aParam.nRow2 = rSrcRange.aEnd.Row();
    aParam.bHasHeader = true;
    this.mpSheetDescription.SetQueryParam(aParam);

    this.ClearTableData(); // new source must be created
  }

  WriteSourceDataTo(rDest: ScDPObject): void {
    if (this.mpSheetDescription) rDest.SetSheetDesc(this.mpSheetDescription);

    //  name/tag are not source data, but needed along with source data

    rDest.maTableName = this.maTableName;
    rDest.maTableTag = this.maTableTag;
  }

  WriteTempDataTo(rDest: ScDPObject): void { rDest.mnHeaderRows = this.mnHeaderRows; }

  GetSheetDesc(): ScSheetSourceDesc | null { return this.mpSheetDescription; }

  IsSheetData(): boolean { return this.mpSheetDescription !== null; }
  IsImportData(): boolean { return false; }

  GetName(): string { return this.maTableName; }
  SetName(rNew: string): void { this.maTableName = rNew; }
  GetTag(): string { return this.maTableTag; }
  SetTag(rNew: string): void { this.maTableTag = rNew; }

  GetSource(): ScDPSource | null {
    this.CreateObjects();
    return this.mxSource;
  }

  CreateOutput(): void {
    this.CreateObjects();
    if (this.mpOutput) return;

    const bFilterButton = this.IsSheetData() && !!this.mpSaveData && this.mpSaveData.GetFilterButton();
    const bExpandCollapse = this.mpSaveData ? this.mpSaveData.GetExpandCollapse() : false;
    this.mpOutput = new ScDPOutput(this.mpDocument, this.mxSource!, this.maOutputRange.aStart, bFilterButton, bExpandCollapse, this.mbHideHeader);
    this.mpOutput.SetHeaderLayout(this.mbHeaderLayout);

    const nOldRows = this.mnHeaderRows;
    this.mnHeaderRows = this.mpOutput.GetHeaderRows();

    if (!(this.mbAllowMove && this.mnHeaderRows !== nOldRows)) return;

    let nDiff = nOldRows - this.mnHeaderRows;
    if (nOldRows === 0) --nDiff;
    if (this.mnHeaderRows === 0) ++nDiff;

    let nNewRow = this.maOutputRange.aStart.Row() + nDiff;
    if (nNewRow < 0) nNewRow = 0;

    const aStart = this.maOutputRange.aStart.clone();
    aStart.SetRow(nNewRow);
    this.mpOutput.SetPosition(aStart);

    //TODO: modify maOutputRange?

    this.mbAllowMove = false; // use only once
  }

  GetTableData(): ScDPTableData | null {
    if (!this.mpTableData) {
      let pData: ScDPTableData | null = null;
      // cell data
      if (!this.mpSheetDescription) {
        this.mpSheetDescription = new ScSheetSourceDesc(this.mpDocument); // dummy defaults
      }

      {
        // Temporarily disable GETPIVOTDATA to avoid having
        // GETPIVOTDATA called onto itself from within the source
        // range.
        const bOld = this.mbEnableGetPivotData;
        this.EnableGetPivotData(false);
        try {
          const pCache = this.mpSheetDescription.CreateCache();
          if (pCache) {
            pCache.AddReference(this);
            pData = new ScSheetDPData(this.mpDocument, this.mpSheetDescription, pCache);
          }
        } finally {
          this.EnableGetPivotData(bOld);
        }
      }

      this.mpTableData = pData; // after SetCacheId
    }

    return this.mpTableData;
  }

  CreateObjects(): void {
    if (!this.mxSource) {
      this.mpOutput = null; // not valid when mxSource is changed

      // database or sheet data
      const pData = this.GetTableData();
      if (pData) {
        if (this.mpSaveData)
          // Make sure to transfer these flags to the table data
          // since they may have changed.
          pData.SetEmptyFlags(this.mpSaveData.GetIgnoreEmptyRows(), this.mpSaveData.GetRepeatIfEmpty());

        pData.ReloadCacheTable();
        this.mxSource = new ScDPSource(pData);
      }

      if (this.mpSaveData) this.mpSaveData.WriteToSource(this.mxSource);
    } else if (this.mbSettingsChanged) {
      this.mpOutput = null; // not valid when mxSource is changed

      this.mxSource.refresh();

      if (this.mpSaveData) this.mpSaveData.WriteToSource(this.mxSource);
    }
    this.mbSettingsChanged = false;
  }

  RefreshAfterLoad(): void {
    // apply drop-down attribute, initialize mnHeaderRows, without accessing the source
    // (button attribute must be present)

    // simple test: block of button cells at the top, followed by an empty cell

    const nFirstCol = this.maOutputRange.aStart.Col();
    const nFirstRow = this.maOutputRange.aStart.Row();
    const nTab = this.maOutputRange.aStart.Tab();

    let nInitial = 0;
    const nOutRows = this.maOutputRange.aEnd.Row() + 1 - this.maOutputRange.aStart.Row();
    while (nInitial + 1 < nOutRows && lcl_HasButton(this.mpDocument, nFirstCol, nFirstRow + nInitial, nTab)) ++nInitial;

    if (nInitial + 1 < nOutRows && this.mpDocument.IsBlockEmpty(nFirstCol, nFirstRow + nInitial, nFirstCol, nFirstRow + nInitial, nTab) && this.maOutputRange.aEnd.Col() > nFirstCol) {
      this.mnHeaderRows = nInitial;
    } else this.mnHeaderRows = 0; // nothing found, no drop-down lists
  }

  BuildAllDimensionMembers(): void {
    if (!this.mpSaveData) return;

    const pTableData = this.GetTableData();
    if (pTableData) this.mpSaveData.BuildAllDimensionMembers(pTableData);
  }

  /** Remove in the save data entries for members that don't exist anymore. This is called
      during pivot table refresh. */
  SyncAllDimensionMembers(): boolean {
    if (!this.mpSaveData) return false;

    const pData = this.GetTableData();
    if (!pData)
      // No table data exists.  This can happen when refreshing from an
      // external source which doesn't exist.
      return false;

    // Refresh the cache wrapper since the cache may have changed.
    pData.SetEmptyFlags(this.mpSaveData.GetIgnoreEmptyRows(), this.mpSaveData.GetRepeatIfEmpty());
    pData.ReloadCacheTable();
    this.mpSaveData.SyncAllDimensionMembers(pData);
    return true;
  }

  GetMemberNames(nDim: number): string[] | null {
    const aMembers = this.GetMembers(nDim, this.GetUsedHierarchy(nDim));
    if (!aMembers) return null;
    return aMembers.map((m) => m.maName);
  }

  GetMembers(nDim: number, nHier: number): ScDPLabelDataMember[] | null {
    const xMembersNA = this.GetMembersNA(nDim, nHier);
    if (!xMembersNA) return null;

    const nCount = xMembersNA.getCount();
    const aMembers: ScDPLabelDataMember[] = [];

    for (let i = 0; i < nCount; ++i) {
      const xMember = xMembersNA.getByIndex(i);
      const aMem = new ScDPLabelDataMember();

      if (xMember) {
        aMem.maName = xMember.getName();
        aMem.mbVisible = xMember.getPropertyValue(SC_UNO_DP_ISVISIBLE) === true;
        aMem.mbShowDetails = xMember.getPropertyValue(SC_UNO_DP_SHOWDETAILS) === true;
        aMem.maLayoutName = (xMember.getPropertyValue(SC_UNO_DP_LAYOUTNAME) as string | undefined) ?? '';
      }

      aMembers.push(aMem);
    }
    return aMembers;
  }

  GetUsedHierarchy(nDim: number): number {
    const xDim = this.GetSource()?.getDimensions().getByIndex(nDim);
    return xDim ? ((xDim.getPropertyValue(SC_UNO_DP_USEDHIERARCHY) as number | undefined) ?? 0) : 0;
  }

  GetMembersNA(nDim: number, nHier?: number): ScDPMembers | null {
    const xDim = this.GetSource()?.getDimensions().getByIndex(nDim);
    if (!xDim) return null;
    if (nHier === undefined) nHier = (xDim.getPropertyValue(SC_UNO_DP_USEDHIERARCHY) as number | undefined) ?? 0;
    const xHier = xDim.GetHierarchiesObject().getByIndex(nHier);
    if (!xHier) return null;
    const xLevel = xHier.GetLevelsObject().getByIndex(0);
    return xLevel ? xLevel.GetMembersObject() : null;
  }

  FillOldParam(rParam: ScPivotParam): void {
    this.CreateObjects(); // mxSource is needed for field numbers
    if (!this.mxSource) return;

    rParam.nCol = this.maOutputRange.aStart.Col();
    rParam.nRow = this.maOutputRange.aStart.Row();
    rParam.nTab = this.maOutputRange.aStart.Tab();
    // ppLabelArr / nLabels is not changed

    const bAddData = lcl_GetDataGetOrientation(this.mxSource) === DataPilotFieldOrientation.HIDDEN;
    rParam.maPageFields = lcl_FillOldFields(this.mxSource, DataPilotFieldOrientation.PAGE, false);
    rParam.maColFields = lcl_FillOldFields(this.mxSource, DataPilotFieldOrientation.COLUMN, bAddData);
    rParam.maRowFields = lcl_FillOldFields(this.mxSource, DataPilotFieldOrientation.ROW, false);
    rParam.maDataFields = lcl_FillOldFields(this.mxSource, DataPilotFieldOrientation.DATA, false);

    const xProp = this.mxSource;
    rParam.bMakeTotalCol = (xProp.getPropertyValue(SC_UNO_DP_COLGRAND) as boolean | undefined) ?? true;
    rParam.bMakeTotalRow = (xProp.getPropertyValue(SC_UNO_DP_ROWGRAND) as boolean | undefined) ?? true;

    // following properties may be missing for external sources
    rParam.bIgnoreEmptyRows = xProp.getPropertyValue(SC_UNO_DP_IGNOREEMPTY) === true;
    rParam.bDetectCategories = xProp.getPropertyValue(SC_UNO_DP_REPEATEMPTY) === true;
  }

  private FillLabelDataForDimension(nDim: number, rLabelData: ScDPLabelData): void {
    const xDimProp = this.mxSource!.getDimensions().getByIndex(nDim);
    if (!xDimProp) return;

    const bData = xDimProp.getPropertyValue(SC_UNO_DP_ISDATALAYOUT) === true;
    //TODO: error checking -- is "IsDataLayoutDimension" property required??

    let aFieldName = xDimProp.getName();
    const nOrigPos = (xDimProp.getPropertyValue(SC_UNO_DP_ORIGINAL_POS) as number | undefined) ?? -1;

    const aLayoutName = (xDimProp.getPropertyValue(SC_UNO_DP_LAYOUTNAME) as string | undefined) ?? '';

    const aSubtotalName = (xDimProp.getPropertyValue(SC_UNO_DP_FIELD_SUBTOTALNAME) as string | undefined) ?? '';

    // Name from the UNO dimension object may have trailing '*'s in which
    // case it's a duplicate dimension. Convert that to a duplicate index.
    const nDupCount = ScDPUtil.getDuplicateIndex(aFieldName);
    aFieldName = ScDPUtil.getSourceDimensionName(aFieldName);

    rLabelData.maName = aFieldName;
    rLabelData.mnCol = nDim;
    rLabelData.mnDupCount = nDupCount;
    rLabelData.mbDataLayout = bData;
    rLabelData.mbIsValue = true; //TODO: check

    if (bData) return;

    rLabelData.mnOriginalDim = nOrigPos;
    rLabelData.maLayoutName = aLayoutName;
    rLabelData.maSubtotalName = aSubtotalName;
    if (nOrigPos >= 0)
      // This is a duplicated dimension. Use the original dimension index.
      nDim = nOrigPos;
    rLabelData.maHiers = this.GetHierarchies(nDim);
    rLabelData.maMembers = this.GetMembers(nDim, this.GetUsedHierarchy(nDim)) ?? [];
    lcl_FillLabelData(rLabelData, xDimProp);
    rLabelData.mnFlags = (xDimProp.getPropertyValue(SC_UNO_DP_FLAGS) as number | undefined) ?? 0;
  }

  /** FillLabelData(nDim, rLabels) with a dimension, FillLabelData(rParam) with the parameters. */
  FillLabelData(nDim: number | ScPivotParam, rLabels?: ScDPLabelData): void {
    if (typeof nDim !== 'number') {
      const rParam = nDim;
      rParam.maLabelArray = [];

      this.CreateObjects();
      if (!this.mxSource) return;

      const nDimCount = this.mxSource.getDimensions().getCount();
      if (nDimCount <= 0) return;

      for (let nDim2 = 0; nDim2 < nDimCount; ++nDim2) {
        const pNewLabel = new ScDPLabelData();
        this.FillLabelDataForDimension(nDim2, pNewLabel);
        rParam.maLabelArray.push(pNewLabel);
      }
      return;
    }
    this.CreateObjects();
    if (!this.mxSource) return;

    const nDimCount = this.mxSource.getDimensions().getCount();
    if (nDimCount <= 0 || nDim >= nDimCount) return;

    this.FillLabelDataForDimension(nDim, rLabels!);
  }

  GetHierarchies(nDim: number): string[] {
    const xDim = this.GetSource()?.getDimensions().getByIndex(nDim);
    return xDim ? xDim.GetHierarchiesObject().getElementNames() : [];
  }

  /** Puts the fields of one area of the dialog into the save data (the source's dimensions name
      the fields; a data field also used in another area, or twice, becomes a duplicate). */
  static ConvertOrientation(rSaveData: ScDPSaveData, rFields: ScPivotFieldVector, nOrient: DataPilotFieldOrientation, xSource: ScDPSource | null, rLabels: ScDPLabelDataVector,
    pRefColFields: ScPivotFieldVector | null = null, pRefRowFields: ScPivotFieldVector | null = null, pRefPageFields: ScPivotFieldVector | null = null): void {
    for (let itr = 0; itr < rFields.length; ++itr) {
      const rField = rFields[itr]!;
      const nCol = rField.getOriginalDim();
      const nFuncs = rField.nFuncMask;
      const rFieldRef = rField.maFieldRef;

      let pDim: ScDPSaveDimension | null = null;
      if (nCol === PIVOT_DATA_FIELD) pDim = rSaveData.GetDataLayoutDimension();
      else {
        const aDocStr = lcl_GetDimName(xSource, nCol); // cols must start at 0
        if (aDocStr) pDim = rSaveData.GetDimensionByName(aDocStr);
        else pDim = null;
      }

      if (!pDim) continue;

      if (nOrient === DataPilotFieldOrientation.DATA) {
        // set summary function
        //  generate an individual entry for each function
        let bFirst = true;

        //  if a dimension is used for column/row/page and data,
        //  use duplicated dimensions for all data occurrences
        if (hasFieldColumn(pRefColFields, nCol)) bFirst = false;

        if (bFirst && hasFieldColumn(pRefRowFields, nCol)) bFirst = false;

        if (bFirst && hasFieldColumn(pRefPageFields, nCol)) bFirst = false;

        if (bFirst) {
          //  if set via api, a data column may occur several times
          //  (if the function hasn't been changed yet) -> also look for duplicate data column
          bFirst = !rFields.slice(0, itr).some((r) => nCol === r.getOriginalDim());
        }

        const eFunc = ScDataPilotConversion.FirstFunc(rField.nFuncMask);
        if (!bFirst) pDim = rSaveData.DuplicateDimension(pDim.GetName())!;
        pDim.SetOrientation(nOrient);
        pDim.SetFunction(eFunc);

        if (rFieldRef.ReferenceType === DataPilotFieldReferenceType.NONE) pDim.SetReferenceValue(null);
        else pDim.SetReferenceValue(rFieldRef);
      } else {
        // set SubTotals
        pDim.SetOrientation(nOrient);

        const nSubTotalFuncs: ScGeneralFunction[] = [];
        let nMask = 1;
        for (let nBit = 0; nBit < 16; nBit++) {
          if (nFuncs & nMask) nSubTotalFuncs.push(ScDataPilotConversion.FirstFunc(nMask));
          nMask *= 2;
        }
        pDim.SetSubTotals(nSubTotalFuncs);

        //  ShowEmpty was implicit in old tables,
        //  must be set for data layout dimension (not accessible in dialog)
        if (nCol === PIVOT_DATA_FIELD) pDim.SetShowEmpty(true);
      }

      const nDimIndex = rField.nCol;
      pDim.RemoveLayoutName();
      pDim.RemoveSubtotalName();
      if (nDimIndex >= 0 && nDimIndex < rLabels.length) {
        const rLabel = rLabels[nDimIndex]!;
        if (rLabel.maLayoutName) pDim.SetLayoutName(rLabel.maLayoutName);
        if (rLabel.maSubtotalName) pDim.SetSubtotalName(rLabel.maSubtotalName);
      }
    }
  }

  UpdateReference(eUpdateRefMode: UpdateRefMode, rRange: ScRange, nDx: SCCOL, nDy: SCROW, nDz: SCTAB): void {
    // Output area

    const r: RefCoords = {
      theCol1: this.maOutputRange.aStart.Col(), theRow1: this.maOutputRange.aStart.Row(), theTab1: this.maOutputRange.aStart.Tab(),
      theCol2: this.maOutputRange.aEnd.Col(), theRow2: this.maOutputRange.aEnd.Row(), theTab2: this.maOutputRange.aEnd.Tab(),
    };
    let eRes = ScRefUpdate.Update(this.mpDocument, eUpdateRefMode, rRange.aStart.Col(), rRange.aStart.Row(), rRange.aStart.Tab(), rRange.aEnd.Col(), rRange.aEnd.Row(), rRange.aEnd.Tab(), nDx, nDy, nDz, r);
    if (eRes !== ScRefUpdateRes.UR_NOTHING) this.SetOutRange(new ScRange(r.theCol1, r.theRow1, r.theTab1, r.theCol2, r.theRow2, r.theTab2));

    // sheet source data

    if (!this.mpSheetDescription) return;

    const rRangeName = this.mpSheetDescription.GetRangeName();
    if (rRangeName)
      // Source range is a named range.  No need to update.
      return;

    const rSrcRange = this.mpSheetDescription.GetSourceRange();
    const s: RefCoords = {
      theCol1: rSrcRange.aStart.Col(), theRow1: rSrcRange.aStart.Row(), theTab1: rSrcRange.aStart.Tab(),
      theCol2: rSrcRange.aEnd.Col(), theRow2: rSrcRange.aEnd.Row(), theTab2: rSrcRange.aEnd.Tab(),
    };
    eRes = ScRefUpdate.Update(this.mpDocument, eUpdateRefMode, rRange.aStart.Col(), rRange.aStart.Row(), rRange.aStart.Tab(), rRange.aEnd.Col(), rRange.aEnd.Row(), rRange.aEnd.Tab(), nDx, nDy, nDz, s);
    if (eRes === ScRefUpdateRes.UR_NOTHING) return;

    const nDiffX = s.theCol1 - this.mpSheetDescription.GetSourceRange().aStart.Col();
    const nDiffY = s.theRow1 - this.mpSheetDescription.GetSourceRange().aStart.Row();

    const aParam = this.mpSheetDescription.GetQueryParam().clone();
    aParam.nCol1 = aParam.nCol1 + nDiffX;
    aParam.nCol2 = aParam.nCol2 + nDiffX;
    aParam.nRow1 += nDiffY; //TODO: used?
    aParam.nRow2 += nDiffY; //TODO: used?
    const nEC = aParam.GetEntryCount();
    for (let i = 0; i < nEC; i++) if (aParam.GetEntry(i).bDoQuery) aParam.GetEntry(i).nField += nDiffX;

    this.mpSheetDescription.SetQueryParam(aParam);
    this.mpSheetDescription.SetSourceRange(new ScRange(s.theCol1, s.theRow1, s.theTab1, s.theCol2, s.theRow2, s.theTab2));
  }

  RefsEqual(rOther: ScDPObject): boolean {
    if (!this.maOutputRange.equals(rOther.maOutputRange)) return false;

    if (this.mpSheetDescription && rOther.mpSheetDescription) {
      if (!this.mpSheetDescription.GetSourceRange().equals(rOther.mpSheetDescription.GetSourceRange())) return false;
    } else if (this.mpSheetDescription || rOther.mpSheetDescription) {
      return false; // RefsEqual: SheetDesc set at only one object
    }

    return true;
  }

  WriteRefsTo(rObject: ScDPObject): void {
    rObject.SetOutRange(this.maOutputRange);
    if (this.mpSheetDescription) rObject.SetSheetDesc(this.mpSheetDescription);
  }

  GetPositionData(rPos: ScAddress): DataPilotTablePositionData {
    this.CreateOutput();
    const rPosData: DataPilotTablePositionData = { PositionType: DataPilotTablePositionType.NOT_IN_TABLE, PositionData: null };
    this.mpOutput!.GetPositionData(rPos, rPosData);
    return rPosData;
  }

  GetDataFieldPositionData(rPos: ScAddress): DataPilotFieldFilter[] | null {
    this.CreateOutput();

    const aFilters: DataPilotFieldFilter[] = [];
    if (!this.mpOutput!.GetDataResultPositionData(aFilters, rPos)) return null;
    return aFilters;
  }

  GetDrillDownData(rPos: ScAddress): (string | number)[][] {
    this.CreateOutput();

    const xDrillDownData = this.mxSource;
    if (!xDrillDownData) return [];

    const filters = this.GetDataFieldPositionData(rPos);
    if (!filters) return [];

    return xDrillDownData.getDrillDownData(filters);
  }

  IsDimNameInUse(rName: string): boolean {
    if (!this.mxSource) return false;

    const xDims = this.mxSource.getDimensions();
    const aDimNames = xDims.getElementNames();
    const u = rName.toUpperCase();
    for (const rDimName of aDimNames) {
      if (rDimName.toUpperCase() === u) return true;

      const xPropSet = xDims.getByName(rDimName);
      if (!xPropSet) continue;

      const aLayoutName = (xPropSet.getPropertyValue(SC_UNO_DP_LAYOUTNAME) as string | undefined) ?? '';
      if (aLayoutName.toUpperCase() === u) return true;
    }
    return false;
  }

  /** The dimension's name, empty for the data layout dimension (rIsDataLayout) and its flags. */
  GetDimName(nDim: number): { name: string; rIsDataLayout: boolean; nFlags: number } {
    let rIsDataLayout = false;
    let aRet = '';
    let nFlags = 0;

    if (this.mxSource) {
      const xDims = this.mxSource.getDimensions();
      const nDimCount = xDims.getCount();
      if (nDim < nDimCount) {
        const xDim = xDims.getByIndex(nDim);
        if (xDim) {
          const bData = xDim.getPropertyValue(SC_UNO_DP_ISDATALAYOUT) === true;
          //TODO: error checking -- is "IsDataLayoutDimension" property required??

          const aName = xDim.getName();
          if (bData) rIsDataLayout = true;
          else aRet = aName;

          nFlags = (xDim.getPropertyValue(SC_UNO_DP_FLAGS) as number | undefined) ?? 0;
        }
      }
    } else {
      const pData = this.GetTableData();
      if (pData) {
        aRet = pData.getDimensionName(nDim);
        rIsDataLayout = pData.getIsDataLayoutDimension(nDim);
      }
    }

    return { name: aRet, rIsDataLayout, nFlags };
  }

  IsDuplicated(nDim: number): boolean {
    let bDuplicated = false;
    if (this.mxSource) {
      const xDims = this.mxSource.getDimensions();
      const nDimCount = xDims.getCount();
      if (nDim < nDimCount) {
        const xDimProp = xDims.getByIndex(nDim);
        if (xDimProp) {
          const aOrigAny = xDimProp.getPropertyValue(SC_UNO_DP_ORIGINAL);
          if (aOrigAny) bDuplicated = true;
        }
      }
    }
    return bDuplicated;
  }

  GetDimCount(): number {
    let nRet = 0;
    if (this.mxSource) nRet = this.mxSource.getDimensions().getElementNames().length;
    return nRet;
  }

  GetHeaderPositionData(rPos: ScAddress): DataPilotTableHeaderData {
    this.CreateOutput(); // create mxSource and mpOutput if not already done

    // Reset member values to invalid state.
    let rData: DataPilotTableHeaderData = { Dimension: -1, Hierarchy: -1, Level: -1, Flags: 0, MemberName: '' };

    const aPosData = this.GetPositionData(rPos);
    const nPosType = aPosData.PositionType;
    if (nPosType === DataPilotTablePositionType.COLUMN_HEADER || nPosType === DataPilotTablePositionType.ROW_HEADER) rData = aPosData.PositionData as DataPilotTableHeaderData;
    return rData;
  }

  GetPivotData(rDataFieldName: string, rFilters: DataPilotFieldFilter[]): number {
    if (!this.mbEnableGetPivotData) return NaN;

    this.CreateObjects();

    const aDataDims = this.mpSaveData!.GetAllDimensionsByOrientation(DataPilotFieldOrientation.DATA);
    if (!aDataDims.length) return NaN;

    const nDataIndex = aDataDims.findIndex(FindByName(rDataFieldName.toUpperCase()));
    if (nDataIndex < 0) return NaN;

    const xDPResults = this.mxSource;
    if (!xDPResults) return NaN;

    // Dimensions must be sorted in order of appearance, and row dimensions
    // must come before column dimensions.
    const mrDimOrder = this.mpSaveData!.GetDimensionSortOrder();
    const rank = (r: DataPilotFieldFilter): number => mrDimOrder.get(r.FieldName.toUpperCase()) ?? mrDimOrder.size;
    rFilters.sort((r1, r2) => rank(r1) - rank(r2));

    const aRes = xDPResults.getFilteredResults(rFilters);
    if (nDataIndex >= aRes.length) return NaN;

    return aRes[nDataIndex]!;
  }

  /** Parses the string rFilterList (GETPIVOTDATA's old syntax) into the data field name and the
      filters for GetPivotData. Null when it cannot be parsed. */
  ParseFilters(rFilterList: string): { rDataFieldName: string; rFilters: DataPilotFieldFilter[]; rFilterFuncs: number[] } | null {
    // parse the string rFilterList into parameters for GetPivotData

    this.CreateObjects(); // create mxSource if not already done

    let rDataFieldName = '';
    const rFilters: DataPilotFieldFilter[] = [];
    const rFilterFuncs: number[] = [];

    const aDataNames: string[] = []; // data fields (source name)
    const aGivenNames: string[] = []; // data fields (compound name)
    const aFieldNames: string[] = []; // column/row/data fields
    const aFieldValueNames: string[][] = [];
    const aFieldValues: string[][] = [];

    // get all the field and item names

    const xIntDims = this.mxSource!.getDimensions();
    const nDimCount = xIntDims.getCount();
    for (let nDim = 0; nDim < nDimCount; nDim++) {
      const xIntDim = xIntDims.getByIndex(nDim)!;
      const xDimProp = xIntDim;
      const bDataLayout = xDimProp.getPropertyValue(SC_UNO_DP_ISDATALAYOUT) === true;
      const nOrient = (xDimProp.getPropertyValue(SC_UNO_DP_ORIENTATION) as DataPilotFieldOrientation | undefined) ?? DataPilotFieldOrientation.HIDDEN;
      if (!bDataLayout) {
        if (nOrient === DataPilotFieldOrientation.DATA) {
          const { rSourceName: aSourceName, rGivenName: aGivenName } = ScDPOutput.GetDataDimensionNames(xIntDim);
          aDataNames.push(aSourceName);
          aGivenNames.push(aGivenName);
        } else if (nOrient !== DataPilotFieldOrientation.HIDDEN) {
          // get level names, as in ScDPOutput

          const xHiers = xIntDim.GetHierarchiesObject();
          let nHierarchy = (xDimProp.getPropertyValue(SC_UNO_DP_USEDHIERARCHY) as number | undefined) ?? 0;
          if (nHierarchy >= xHiers.getElementNames().length) nHierarchy = 0;

          const xHierSupp = xHiers.getByIndex(nHierarchy);
          if (xHierSupp) {
            const xLevels = xHierSupp.GetLevelsObject();
            const nLevCount = xLevels.getCount();
            for (let nLev = 0; nLev < nLevCount; nLev++) {
              const xLevel = xLevels.getByIndex(nLev);
              if (xLevel) {
                const xMembers = xLevel.getMembers();

                const aFieldName = xLevel.getName();
                // getElementNames() and getLocaleIndependentElementNames()
                // must be consecutive calls to obtain strings in matching order.
                const aMemberValueNames = xMembers.getElementNames();
                const aMemberValues = xMembers.getLocaleIndependentElementNames();

                aFieldNames.push(aFieldName);
                aFieldValueNames.push(aMemberValueNames);
                aFieldValues.push(aMemberValues);
              }
            }
          }
        }
      }
    }

    // compare and build filters

    const nDataFields = aDataNames.length;
    const nFieldCount = aFieldNames.length;

    let bError = false;
    let bHasData = false;
    let aRemaining = rFilterList.replace(/^ +| +$/g, '');
    while (aRemaining && !bError) {
      let bUsed = false;

      // look for data field name

      for (let nDataPos = 0; nDataPos < nDataFields && !bUsed; nDataPos++) {
        let aFound = '';
        let r = isAtStart(aRemaining, aDataNames[nDataPos]!, false, null);
        if (r !== null) aFound = aDataNames[nDataPos]!;
        else {
          r = isAtStart(aRemaining, aGivenNames[nDataPos]!, false, null);
          if (r !== null) aFound = aGivenNames[nDataPos]!;
        }

        if (aFound) {
          rDataFieldName = aFound;
          aRemaining = aRemaining.slice(r!);
          bHasData = true;
          bUsed = true;
        }
      }

      // look for field name

      let aSpecField = '';
      let bHasFieldName = false;
      if (!bUsed) {
        for (let nField = 0; nField < nFieldCount && !bHasFieldName; nField++) {
          const nMatched = isAtStart(aRemaining, aFieldNames[nField]!, true, null);
          if (nMatched !== null) {
            aSpecField = aFieldNames[nField]!;
            aRemaining = aRemaining.slice(nMatched);
            aRemaining = aRemaining.replace(/^ +/, '');

            // field name has to be followed by item name in brackets
            if (aRemaining.startsWith('[')) {
              bHasFieldName = true;
              // bUsed remains false - still need the item
            } else {
              bUsed = true;
              bError = true;
            }
          }
        }
      }

      // look for field item

      if (!bUsed) {
        let bItemFound = false;
        let nMatched = 0;
        let aFoundName = '';
        let aFoundValueName = '';
        let aFoundValue = '';
        const eFunc = { value: ScGeneralFunction.NONE as number };
        let eFoundFunc: number = ScGeneralFunction.NONE;

        const aQuery = extractAtStart(aRemaining, false, eFunc);
        const bHasQuery = aQuery !== null;
        const aQueryValueName = aQuery?.rDequoted ?? '';
        if (aQuery) nMatched = aQuery.rMatched;

        let aQueryValue = aQueryValueName;
        if (this.mpTableData) {
          // Parse possible number from aQueryValueName and format
          // locale independent as aQueryValue.
          const r = NFIsNumberFormat(aQueryValueName, 'en-US');
          if (r) aQueryValue = ScDPCache.GetLocaleIndependentFormattedString(r.value, r.code);
        }

        for (let nField = 0; nField < nFieldCount; nField++) {
          // If a field name is given, look in that field only, otherwise in all fields.
          // aSpecField is initialized from aFieldNames array, so exact comparison can be used.
          if (!bHasFieldName || aFieldNames[nField] === aSpecField) {
            const pItemNamesArr = aFieldValueNames[nField]!;
            const pItemValuesArr = aFieldValues[nField]!;
            const nItemCount = pItemNamesArr.length;
            for (let nItem = 0; nItem < nItemCount; nItem++) {
              let bThisItemFound: boolean;
              if (bHasQuery) {
                // First check given value name against both.
                bThisItemFound = isEqual(aQueryValueName, pItemNamesArr[nItem]!);
                if (!bThisItemFound && pItemValuesArr[nItem] !== pItemNamesArr[nItem]) bThisItemFound = isEqual(aQueryValueName, pItemValuesArr[nItem]!);
                if (!bThisItemFound && aQueryValueName !== aQueryValue) {
                  // Second check locale independent value
                  // against both.
                  /* TODO: or check only value string against
                   * value string, not against the value name? */
                  bThisItemFound = isEqual(aQueryValue, pItemNamesArr[nItem]!);
                  if (!bThisItemFound && pItemValuesArr[nItem] !== pItemNamesArr[nItem]) bThisItemFound = isEqual(aQueryValue, pItemValuesArr[nItem]!);
                }
              } else {
                let r = isAtStart(aRemaining, pItemNamesArr[nItem]!, false, eFunc);
                if (r === null && pItemValuesArr[nItem] !== pItemNamesArr[nItem]) r = isAtStart(aRemaining, pItemValuesArr[nItem]!, false, eFunc);
                bThisItemFound = r !== null;
                if (r !== null) nMatched = r;
              }
              if (bThisItemFound) {
                if (bItemFound) bError = true; // duplicate (also across fields)
                else {
                  aFoundName = aFieldNames[nField]!;
                  aFoundValueName = pItemNamesArr[nItem]!;
                  aFoundValue = pItemValuesArr[nItem]!;
                  eFoundFunc = eFunc.value;
                  bItemFound = true;
                  bUsed = true;
                }
              }
            }
          }
        }

        if (bItemFound && !bError) {
          rFilters.push({ FieldName: aFoundName, MatchValueName: aFoundValueName, MatchValue: aFoundValue });
          rFilterFuncs.push(eFoundFunc);
          aRemaining = aRemaining.slice(nMatched);
        }
      }

      if (!bUsed) bError = true;

      // remove any number of spaces between entries
      aRemaining = aRemaining.replace(/^ +/, '');
    }

    if (!bError && !bHasData && aDataNames.length === 1) {
      // if there's only one data field, its name need not be specified
      rDataFieldName = aDataNames[0]!;
      bHasData = true;
    }

    return bHasData && !bError ? { rDataFieldName, rFilters, rFilterFuncs } : null;
  }

  IsFilterButton(rPos: ScAddress): boolean {
    this.CreateOutput(); // create mxSource and mpOutput if not already done

    return this.mpOutput!.IsFilterButton(rPos);
  }

  GetHeaderDim(rPos: ScAddress): { nDim: number; rOrient: DataPilotFieldOrientation } {
    this.CreateOutput(); // create mxSource and mpOutput if not already done

    return this.mpOutput!.GetHeaderDim(rPos);
  }

  GetHeaderDrag(rPos: ScAddress, bMouseLeft: boolean, bMouseTop: boolean, nDragDim: number): ReturnType<ScDPOutput['GetHeaderDrag']> {
    this.CreateOutput(); // create mxSource and mpOutput if not already done

    return this.mpOutput!.GetHeaderDrag(rPos, bMouseLeft, bMouseTop, nDragDim);
  }

  GetMemberResultNames(rNames: Set<string>, nDimension: number): void {
    this.CreateOutput(); // create mxSource and mpOutput if not already done

    this.mpOutput!.GetMemberResultNames(rNames, nDimension); // used only with table data -> level not needed
  }

  static GetFormattedStringFor(pTableData: ScDPTableData, nDimension: number, fValue: number): string {
    const aItemData = new ScDPItemData();
    aItemData.SetValue(fValue);
    return pTableData.GetFormattedString(nDimension, aItemData, false);
  }

  GetFormattedString(rDimName: string, fValue: number): string {
    const pTableData = this.GetTableData();
    if (!pTableData) return '';

    let nDim: number;
    for (nDim = 0; nDim < pTableData.GetColumnCount(); ++nDim) {
      if (rDimName === pTableData.getDimensionName(nDim)) break;
    }
    return ScDPObject.GetFormattedStringFor(pTableData, nDim, fValue);
  }
}

function lcl_GetDataGetOrientation(xSource: ScDPSource | null): DataPilotFieldOrientation {
  let nRet: DataPilotFieldOrientation = DataPilotFieldOrientation.HIDDEN;
  if (xSource) {
    const xDimNameAccess = xSource.getDimensions();
    for (const rDimName of xDimNameAccess.getElementNames()) {
      const xDimProp = xDimNameAccess.getByName(rDimName);
      if (xDimProp) {
        const bFound = xDimProp.getPropertyValue(SC_UNO_DP_ISDATALAYOUT) === true;
        //TODO: error checking -- is "IsDataLayoutDimension" property required??
        if (bFound) {
          nRet = (xDimProp.getPropertyValue(SC_UNO_DP_ORIENTATION) as DataPilotFieldOrientation | undefined) ?? DataPilotFieldOrientation.HIDDEN;
          break;
        }
      }
    }
  }
  return nRet;
}

function lcl_FirstSubTotal(xDimProp: ScDPDimension): PivotFunc {
  // PIVOT_FUNC mask
  const xHiers = xDimProp.GetHierarchiesObject();
  let nHierarchy = (xDimProp.getPropertyValue(SC_UNO_DP_USEDHIERARCHY) as number | undefined) ?? 0;
  if (nHierarchy >= xHiers.getElementNames().length) nHierarchy = 0;

  const xHierSupp = xHiers.getByIndex(nHierarchy);
  if (xHierSupp) {
    const xLevProp = xHierSupp.GetLevelsObject().getByIndex(0);
    if (xLevProp) {
      const aSeq = xLevProp.getPropertyValue(SC_UNO_DP_SUBTOTAL2) as ScGeneralFunction[] | undefined;
      if (aSeq) {
        let nMask: PivotFunc = PivotFunc.NONE;
        for (const nElem of aSeq) nMask |= ScDataPilotConversion.FunctionBit(nElem);
        return nMask;
      }
    }
  }

  return PivotFunc.NONE; // FirstSubTotal: NULL
}

function lcl_FillOldFields(xSource: ScDPSource, nOrient: DataPilotFieldOrientation, bAddData: boolean): ScPivotFieldVector {
  let aFields: ScPivotFieldVector = [];
  let bDataFound = false;

  //TODO: merge multiple occurrences (data field with different functions)
  //TODO: force data field in one dimension

  const aPos: number[] = [];

  const xDims = xSource.getDimensions();
  const nDimCount = xDims.getCount();
  for (let nDim = 0; nDim < nDimCount; ++nDim) {
    // dimension properties
    const xDimProp = xDims.getByIndex(nDim);

    // dimension orientation, hidden by default.
    const nDimOrient = (xDimProp?.getPropertyValue(SC_UNO_DP_ORIENTATION) as DataPilotFieldOrientation | undefined) ?? DataPilotFieldOrientation.HIDDEN;

    if (xDimProp && nDimOrient === nOrient) {
      // Let's take this dimension.

      // function mask.
      let nMask: PivotFunc = PivotFunc.NONE;
      if (nOrient === DataPilotFieldOrientation.DATA) {
        let eFunc = (xDimProp.getPropertyValue(SC_UNO_DP_FUNCTION2) as ScGeneralFunction | undefined) ?? ScGeneralFunction.NONE;
        if (eFunc === ScGeneralFunction.AUTO) {
          //TODO: test for numeric data
          eFunc = ScGeneralFunction.SUM;
        }
        nMask = ScDataPilotConversion.FunctionBit(eFunc);
      } else nMask = lcl_FirstSubTotal(xDimProp); // from first hierarchy

      // is this data layout dimension?
      const bDataLayout = xDimProp.getPropertyValue(SC_UNO_DP_ISDATALAYOUT) === true;

      // is this dimension cloned?
      const nDupSource = (xDimProp.getPropertyValue(SC_UNO_DP_ORIGINAL_POS) as number | undefined) ?? -1;

      let nDupCount = 0;
      if (nDupSource >= 0) {
        // this dimension is cloned.

        let nCompCol: SCCOL; // ID of the original dimension.
        if (bDataLayout) nCompCol = PIVOT_DATA_FIELD;
        else nCompCol = nDupSource; //TODO: seek source column from name

        const it = aFields.find((r) => r.nCol === nCompCol && r.nFuncMask === nMask);
        if (it) nDupCount = it.mnDupCount + 1;
      }

      const rField = new ScPivotField();
      aFields.push(rField);
      if (bDataLayout) {
        rField.nCol = PIVOT_DATA_FIELD;
        bDataFound = true;
      } else {
        rField.mnOriginalDim = nDupSource;
        rField.nCol = nDim; //TODO: seek source column from name
      }

      rField.nFuncMask = nMask;
      rField.mnDupCount = nDupCount;
      const nPos = (xDimProp.getPropertyValue(SC_UNO_DP_POSITION) as number | undefined) ?? 0;
      aPos.push(nPos);

      if (nOrient === DataPilotFieldOrientation.DATA) {
        const r = xDimProp.getPropertyValue(SC_UNO_DP_REFVALUE) as DataPilotFieldReference | undefined;
        if (r) rField.maFieldRef = { ...r };
      }
    }
  }

  //  sort by getPosition() value

  const nOutCount = aFields.length;
  if (nOutCount >= 1) {
    for (let i = 0; i < nOutCount - 1; ++i) {
      for (let j = 0; j + i < nOutCount - 1; ++j) {
        if (aPos[j + 1]! < aPos[j]!) {
          [aPos[j], aPos[j + 1]] = [aPos[j + 1]!, aPos[j]!];
          [aFields[j], aFields[j + 1]] = [aFields[j + 1]!, aFields[j]!];
        }
      }
    }
  }

  if (bAddData && !bDataFound) aFields.push(new ScPivotField(PIVOT_DATA_FIELD));

  aFields = [...aFields];
  return aFields;
}

function lcl_FillLabelData(rData: ScDPLabelData, xDimProp: ScDPDimension): void {
  const xHiers = xDimProp.GetHierarchiesObject();
  let nHierarchy = (xDimProp.getPropertyValue(SC_UNO_DP_USEDHIERARCHY) as number | undefined) ?? 0;
  if (nHierarchy >= xHiers.getElementNames().length) nHierarchy = 0;
  rData.mnUsedHier = nHierarchy;

  const xHierSupp = xHiers.getByIndex(nHierarchy);
  if (!xHierSupp) return;

  const xLevProp = xHierSupp.GetLevelsObject().getByIndex(0);
  if (!xLevProp) return;

  rData.mbShowAll = xLevProp.getPropertyValue(SC_UNO_DP_SHOWEMPTY) === true;

  rData.mbRepeatItemLabels = xLevProp.getPropertyValue(SC_UNO_DP_REPEATITEMLABELS) === true;

  const aSort = xLevProp.getPropertyValue(SC_UNO_DP_SORTING) as DataPilotFieldSortInfo | undefined;
  if (aSort) rData.maSortInfo = { ...aSort };
  const aLayout = xLevProp.getPropertyValue(SC_UNO_DP_LAYOUT) as DataPilotFieldLayoutInfo | undefined;
  if (aLayout) rData.maLayoutInfo = { ...aLayout };
  const aShow = xLevProp.getPropertyValue(SC_UNO_DP_AUTOSHOW) as DataPilotFieldAutoShowInfo | undefined;
  if (aShow) rData.maShowInfo = { ...aShow };
}

//  convert old pivot tables into new datapilot tables

function lcl_GetDimName(xSource: ScDPSource | null, nDim: number): string {
  let aName = '';
  if (xSource) {
    const xDims = xSource.getDimensions();
    const nDimCount = xDims.getCount();
    if (nDim < nDimCount) {
      const xDimName = xDims.getByIndex(nDim);
      if (xDimName) aName = xDimName.getName();
    }
  }
  return aName;
}

function hasFieldColumn(pRefFields: ScPivotFieldVector | null, nCol: number): boolean {
  if (!pRefFields) return false;

  // This array of fields contains the specified column.
  return pRefFields.some((rField) => rField.nCol === nCol);
}

function lcl_HasButton(pDoc: ScDocument, nCol: SCCOL, nRow: SCROW, nTab: SCTAB): boolean {
  return (pDoc.GetAttr(nCol, nRow, nTab, 'ATTR_MERGE_FLAG') & ScMF.Button) !== 0; // HasPivotButton
}

function FindByName(maName: string /* must be all uppercase */): (pDim: ScDPSaveDimension) => boolean {
  return (pDim) => {
    // Layout name takes precedence.
    const pLayoutName = pDim.GetLayoutName();
    if (pLayoutName && pLayoutName.toUpperCase() === maName) return true;

    const eGenFunc = pDim.GetFunction();
    const eFunc = ScDPUtil.toSubTotalFunc(eGenFunc);
    const aSrcName = ScDPUtil.getSourceDimensionName(pDim.GetName());
    const aFuncName = ScDPUtil.getDisplayedMeasureName(aSrcName, eFunc);
    if (maName === aFuncName.toUpperCase()) return true;

    return maName === aSrcName.toUpperCase();
  };
}

/** Stores and manages all caches from internal sheets. */
export class SheetCaches {
  private readonly m_Caches = new Map<number, ScDPCache>();
  private readonly maRanges: ScRange[] = [];
  private readonly mrDoc: ScDocument;

  constructor(rDoc: ScDocument) { this.mrDoc = rDoc; }

  private indexOf(rRange: ScRange): number { return this.maRanges.findIndex((r) => r.equals(rRange)); }

  hasCache(rRange: ScRange): boolean {
    const nIndex = this.indexOf(rRange);
    if (nIndex < 0) return false;

    // Already cached.
    return this.m_Caches.has(nIndex);
  }

  getCache(rRange: ScRange): ScDPCache | null {
    let nIndex = this.indexOf(rRange);
    if (nIndex >= 0) {
      // Already cached.
      const itCache = this.m_Caches.get(nIndex);
      if (!itCache) return null; // Cache pool and index pool out-of-sync !!!
      return itCache;
    }

    // Not cached.  Create a new cache.
    const pCache = new ScDPCache(this.mrDoc);
    pCache.InitFromDoc(this.mrDoc, rRange);

    // Get the smallest available range index.
    const it = this.maRanges.findIndex((r) => !r.IsValid());

    nIndex = this.maRanges.length;
    if (it < 0) {
      // All range indices are valid.  Append a new index.
      this.maRanges.push(rRange.clone());
    } else {
      // Slot with invalid range.  Re-use this slot.
      this.maRanges[it] = rRange.clone();
      nIndex = it;
    }

    this.m_Caches.set(nIndex, pCache);
    return pCache;
  }

  getExistingCache(rRange: ScRange): ScDPCache | null {
    const nIndex = this.indexOf(rRange);
    if (nIndex < 0)
      // Not cached.
      return null;

    // Already cached.
    return this.m_Caches.get(nIndex) ?? null;
  }

  size(): number { return this.m_Caches.size; }

  updateReference(eMode: UpdateRefMode, r: ScRange, nDx: SCCOL, nDy: SCROW, nDz: SCTAB): void {
    if (!this.maRanges.length)
      // No caches.
      return;

    for (let i = 0; i < this.maRanges.length; i++) {
      const rKeyRange = this.maRanges[i]!;
      const c: RefCoords = {
        theCol1: rKeyRange.aStart.Col(), theRow1: rKeyRange.aStart.Row(), theTab1: rKeyRange.aStart.Tab(),
        theCol2: rKeyRange.aEnd.Col(), theRow2: rKeyRange.aEnd.Row(), theTab2: rKeyRange.aEnd.Tab(),
      };
      const eRes = ScRefUpdate.Update(this.mrDoc, eMode, r.aStart.Col(), r.aStart.Row(), r.aStart.Tab(), r.aEnd.Col(), r.aEnd.Row(), r.aEnd.Tab(), nDx, nDy, nDz, c);

      if (eRes !== ScRefUpdateRes.UR_NOTHING) {
        // range updated.
        this.maRanges[i] = new ScRange(c.theCol1, c.theRow1, c.theTab1, c.theCol2, c.theRow2, c.theTab2);
      }
    }
  }

  updateCache(rRange: ScRange, rRefs: Set<ScDPObject>): void {
    rRefs.clear();
    const nIndex = this.indexOf(rRange);
    if (nIndex < 0)
      // Not cached.  Nothing to do.
      return;

    const rCache = this.m_Caches.get(nIndex);
    if (!rCache) return; // Cache pool and index pool out-of-sync !!!

    // Update the cache with new cell values. This will clear all group dimension info.
    rCache.InitFromDoc(this.mrDoc, rRange);

    for (const p of rCache.GetAllReferences()) rRefs.add(p as ScDPObject);
  }

  remove(p: ScDPCache): boolean {
    for (const [idx, c] of this.m_Caches) {
      if (c === p) {
        this.m_Caches.delete(idx);
        this.maRanges[idx]!.SetInvalid();
        return true;
      }
    }
    return false;
  }

  getAllRanges(): readonly ScRange[] { return this.maRanges; }
}

/** Data caches for range name based source data. */
export class NameCaches {
  private readonly m_Caches = new Map<string, ScDPCache>();
  private readonly mrDoc: ScDocument;

  constructor(rDoc: ScDocument) { this.mrDoc = rDoc; }

  hasCache(rName: string): boolean { return this.m_Caches.has(rName); }

  getCache(rName: string, rRange: ScRange): ScDPCache {
    const itr = this.m_Caches.get(rName);
    if (itr)
      // already cached.
      return itr;

    const pCache = new ScDPCache(this.mrDoc);
    pCache.InitFromDoc(this.mrDoc, rRange);
    this.m_Caches.set(rName, pCache);
    return pCache;
  }

  getExistingCache(rName: string): ScDPCache | null { return this.m_Caches.get(rName) ?? null; }

  size(): number { return this.m_Caches.size; }

  updateCache(rName: string, rRange: ScRange, rRefs: Set<ScDPObject>): void {
    rRefs.clear();
    const rCache = this.m_Caches.get(rName);
    if (!rCache) return;

    // Update the cache with new cell values. This will clear all group dimension info.
    rCache.InitFromDoc(this.mrDoc, rRange);

    for (const p of rCache.GetAllReferences()) rRefs.add(p as ScDPObject);
  }

  remove(p: ScDPCache): boolean {
    for (const [name, c] of this.m_Caches) {
      if (c === p) {
        this.m_Caches.delete(name);
        return true;
      }
    }
    return false;
  }
}

export class ScDPCollection {
  private readonly mrDoc: ScDocument;
  private maTables: ScDPObject[] = [];
  private readonly maSheetCaches: SheetCaches;
  private readonly maNameCaches: NameCaches;

  constructor(rDocument: ScDocument | ScDPCollection) {
    if (rDocument instanceof ScDPCollection) {
      this.mrDoc = rDocument.mrDoc;
      this.maSheetCaches = new SheetCaches(this.mrDoc);
      this.maNameCaches = new NameCaches(this.mrDoc);
      for (const rTable of rDocument.maTables) this.maTables.push(new ScDPObject(rTable));
    } else {
      this.mrDoc = rDocument;
      this.maSheetCaches = new SheetCaches(rDocument);
      this.maNameCaches = new NameCaches(rDocument);
    }
  }

  /** Reload the cache of a table's source; rRefs gets the tables that use it. Returns an error
      message or null. */
  ReloadCache(pDPObj: ScDPObject | null, rRefs: Set<ScDPObject>): string | null {
    if (!pDPObj) return STR_ERR_DATAPILOTSOURCE;

    if (pDPObj.IsSheetData()) {
      // data source is internal sheet.
      const pDesc = pDPObj.GetSheetDesc();
      if (!pDesc) return STR_ERR_DATAPILOTSOURCE;

      const pErrId = pDesc.CheckSourceRange();
      if (pErrId) return pErrId;

      if (pDesc.HasRangeName()) {
        // cache by named range
        const rCaches = this.GetNameCaches();
        if (rCaches.hasCache(pDesc.GetRangeName())) rCaches.updateCache(pDesc.GetRangeName(), pDesc.GetSourceRange(), rRefs);
        else {
          // Not cached yet.  Collect all tables that use this named
          // range as data source.
          this.GetAllTablesByName(pDesc.GetRangeName(), rRefs);
        }
      } else {
        // cache by cell range
        const rCaches = this.GetSheetCaches();
        if (rCaches.hasCache(pDesc.GetSourceRange())) rCaches.updateCache(pDesc.GetSourceRange(), rRefs);
        else {
          // Not cached yet.  Collect all tables that use this range as
          // data source.
          this.GetAllTables(pDesc.GetSourceRange(), rRefs);
        }
      }
    }
    // Without destructors, copies of a table that were never freed (a dialog's, an undo action's)
    // are still references of the cache: only the document's tables are refreshed.
    for (const p of [...rRefs]) if (!this.HasTable(p)) rRefs.delete(p);
    return null;
  }

  DeleteOnTab(nTab: SCTAB): void {
    for (const rObj of this.maTables) if (rObj.GetOutRange().aStart.Tab() === nTab) rObj.ClearTableData(); // ~ScDPObject
    this.maTables = this.maTables.filter((rObj) => rObj.GetOutRange().aStart.Tab() !== nTab);
  }

  UpdateReference(eUpdateRefMode: UpdateRefMode, r: ScRange, nDx: SCCOL, nDy: SCROW, nDz: SCTAB): void {
    for (const rxTable of this.maTables) rxTable.UpdateReference(eUpdateRefMode, r, nDx, nDy, nDz);

    // Update the source ranges of the caches.
    this.maSheetCaches.updateReference(eUpdateRefMode, r, nDx, nDy, nDz);
  }

  CopyToTab(nOld: SCTAB, nNew: SCTAB): void {
    const aAdded: ScDPObject[] = [];
    for (const rObj of this.maTables) {
      const maOutputRange = rObj.GetOutRange().clone();
      if (maOutputRange.aStart.Tab() !== nOld) continue;

      const start = maOutputRange.aStart;
      const end = maOutputRange.aEnd;
      start.SetTab(nNew);
      end.SetTab(nNew);
      const pNew = new ScDPObject(rObj);
      pNew.SetOutRange(maOutputRange);
      this.mrDoc.ApplyFlagsTab(start.Col(), start.Row(), end.Col(), end.Row(), start.Tab(), ScMF.DpTable);
      aAdded.push(pNew);
    }

    this.maTables.push(...aAdded);
  }

  RefsEqual(r: ScDPCollection): boolean {
    return this.maTables.length === r.maTables.length && this.maTables.every((a, i) => a.RefsEqual(r.maTables[i]!));
  }

  WriteRefsTo(r: ScDPCollection): void {
    if (this.maTables.length === r.maTables.length) {
      //TODO: assert equal names?
      this.maTables.forEach((rxTable, i) => rxTable.WriteRefsTo(r.maTables[i]!));
    } else {
      // #i8180# If data pilot tables were deleted with their sheet,
      // this collection contains extra entries that must be restored.
      // Matching objects are found by their names.
      const nSrcSize = this.maTables.length;
      const nDestSize = r.maTables.length;
      for (let nSrcPos = 0; nSrcPos < nSrcSize; ++nSrcPos) {
        const rSrcObj = this.maTables[nSrcPos]!;
        const aName = rSrcObj.GetName();
        let bFound = false;
        for (let nDestPos = 0; nDestPos < nDestSize && !bFound; ++nDestPos) {
          const rDestObj = r.maTables[nDestPos]!;
          if (rDestObj.GetName() === aName) {
            rSrcObj.WriteRefsTo(rDestObj); // found object, copy refs
            bFound = true;
          }
        }

        if (!bFound) {
          // none found, re-insert deleted object (see ScUndoDataPilot::Undo)
          r.InsertNewTable(new ScDPObject(rSrcObj));
        }
      }
    }
  }

  GetCount(): number { return this.maTables.length; }

  /** operator[] */
  at(nIndex: number): ScDPObject { return this.maTables[nIndex]!; }

  GetByName(rName: string): ScDPObject | null {
    return this.maTables.find((pObject) => pObject.GetName() === rName) ?? null;
  }

  /** Create a new name that's not yet used by any existing data pilot objects. All data pilot
      names are 'DataPilot' + <num>. */
  CreateNewName(): string {
    const n = this.maTables.length;
    for (let nAdd = 0; nAdd <= n; ++nAdd) { //  nCount+1 tries
      const aNewName = 'DataPilot' + String(1 + nAdd);
      if (!this.maTables.some((rxObj) => rxObj.GetName() === aNewName)) return aNewName; // found unused Name
    }
    return ''; // should not happen
  }

  FreeTable(pDPObject: ScDPObject): void {
    const rOutRange = pDPObject.GetOutRange();
    const s = rOutRange.aStart;
    const e = rOutRange.aEnd;
    this.mrDoc.RemoveFlagsTab(s.Col(), s.Row(), e.Col(), e.Row(), s.Tab(), ScMF.DpTable);

    this.maTables = this.maTables.filter((pCurrent) => pCurrent !== pDPObject);
    pDPObject.ClearTableData(); // ~ScDPObject: release the cache
  }

  InsertNewTable(pDPObj: ScDPObject): ScDPObject {
    const rOutRange = pDPObj.GetOutRange();
    const s = rOutRange.aStart;
    const e = rOutRange.aEnd;
    this.mrDoc.ApplyFlagsTab(s.Col(), s.Row(), e.Col(), e.Row(), s.Tab(), ScMF.DpTable);

    this.maTables.push(pDPObj);
    return pDPObj;
  }

  HasTable(pDPObj: ScDPObject | ScRange): boolean {
    if (pDPObj instanceof ScRange) {
      const rRange = pDPObj;
      return this.maTables.some((rObj) => rRange.Intersects(rObj.GetOutRange()));
    }
    return this.maTables.includes(pDPObj);
  }

  GetSheetCaches(): SheetCaches { return this.maSheetCaches; }
  GetNameCaches(): NameCaches { return this.maNameCaches; }

  GetAllTableRanges(nTab: SCTAB): ScRangeList {
    const maRanges = new ScRangeList();
    for (const rObj of this.maTables) {
      const rRange = rObj.GetOutRange();
      if (nTab !== rRange.aStart.Tab())
        // Not on this sheet.
        continue;
      maRanges.Join(rRange);
    }
    return maRanges;
  }

  IntersectsTableByColumns(nCol1: SCCOL, nCol2: SCCOL, nRow: SCROW, nTab: SCTAB): boolean {
    return this.maTables.some((rObj) => {
      const rRange = rObj.GetOutRange();
      if (nTab !== rRange.aStart.Tab())
        // Not on this sheet.
        return false;

      if (rRange.aEnd.Row() < nRow)
        // This table is above the row.  It's safe.
        return false;

      if (nCol1 <= rRange.aStart.Col() && rRange.aEnd.Col() <= nCol2)
        // This table is fully enclosed in this column range.
        return false;

      if (rRange.aEnd.Col() < nCol1 || nCol2 < rRange.aStart.Col())
        // This table is entirely outside this column range.
        return false;

      // This table must be intersected by this column range.
      return true;
    });
  }

  IntersectsTableByRows(nCol: SCCOL, nRow1: SCROW, nRow2: SCROW, nTab: SCTAB): boolean {
    return this.maTables.some((rObj) => {
      const rRange = rObj.GetOutRange();
      if (nTab !== rRange.aStart.Tab())
        // Not on this sheet.
        return false;

      if (rRange.aEnd.Col() < nCol)
        // This table is to the left of the column.  It's safe.
        return false;

      if (nRow1 <= rRange.aStart.Row() && rRange.aEnd.Row() <= nRow2)
        // This table is fully enclosed in this row range.
        return false;

      if (rRange.aEnd.Row() < nRow1 || nRow2 < rRange.aStart.Row())
        // This table is entirely outside this row range.
        return false;

      // This table must be intersected by this row range.
      return true;
    });
  }

  RemoveCache(pCache: ScDPCache): void {
    if (this.maSheetCaches.remove(pCache))
      // sheet cache removed.
      return;

    if (this.maNameCaches.remove(pCache))
      // named range cache removed.
      return;
  }

  /** The tables whose source is the cell range rSrcRange. */
  GetAllTables(rSrcRange: ScRange, rRefs: Set<ScDPObject>): void {
    rRefs.clear();
    for (const rObj of this.maTables) {
      if (!rObj.IsSheetData())
        // Source is not a sheet range.
        continue;

      const pDesc = rObj.GetSheetDesc();
      if (!pDesc) continue;

      if (pDesc.HasRangeName())
        // This table has a range name as its source.
        continue;

      if (!pDesc.GetSourceRange().equals(rSrcRange))
        // Different source range.
        continue;

      rRefs.add(rObj);
    }
  }

  /** GetAllTables(rSrcName): the tables whose source is the named range rSrcName. */
  GetAllTablesByName(rSrcName: string, rRefs: Set<ScDPObject>): void {
    rRefs.clear();
    for (const rObj of this.maTables) {
      if (!rObj.IsSheetData())
        // Source is not a sheet range.
        continue;

      const pDesc = rObj.GetSheetDesc();
      if (!pDesc) continue;

      if (!pDesc.HasRangeName())
        // This table probably has a sheet range as its source.
        continue;

      if (pDesc.GetRangeName() !== rSrcName)
        // Different source name.
        continue;

      rRefs.add(rObj);
    }
  }

  [Symbol.iterator](): Iterator<ScDPObject> { return this.maTables[Symbol.iterator](); }
}

// ParseFilters' helpers

/** ScGlobal::GetTransliteration().isEqual: case-insensitive. */
const isEqual = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** nStartPos has to point to opening quote: the dequoted string and the position behind the
    closing quote, null without a closing quote. */
function dequote(rSource: string, nStartPos: number): { rEndPos: number; rResult: string } | null {
  const cQuote = "'";

  if (rSource[nStartPos] === cQuote) {
    let aBuffer = '';
    let nPos = nStartPos + 1;
    const nLen = rSource.length;

    while (nPos < nLen) {
      const cNext = rSource[nPos]!;
      if (cNext === cQuote) {
        if (nPos + 1 < nLen && rSource[nPos + 1] === cQuote) {
          // double quote is used for an embedded quote
          aBuffer += cNext; // append one quote
          ++nPos; // skip the next one
        } else {
          // end of quoted string
          return { rEndPos: nPos + 1, rResult: aBuffer }; // behind closing quote
        }
      } else aBuffer += cNext;

      ++nPos;
    }
    // no closing quote before the end of the string -> error (bRet still false)
  }

  return null;
}

const aFunctions: [string, number][] = [
  // our names
  ['Sum', ScGeneralFunction.SUM], ['Count', ScGeneralFunction.COUNT], ['Average', ScGeneralFunction.AVERAGE], ['Max', ScGeneralFunction.MAX],
  ['Min', ScGeneralFunction.MIN], ['Product', ScGeneralFunction.PRODUCT], ['CountNums', ScGeneralFunction.COUNTNUMS], ['StDev', ScGeneralFunction.STDEV],
  ['StDevp', ScGeneralFunction.STDEVP], ['Var', ScGeneralFunction.VAR], ['VarP', ScGeneralFunction.VARP],
  // compatibility names
  ['Count Nums', ScGeneralFunction.COUNTNUMS], ['StdDev', ScGeneralFunction.STDEV], ['StdDevp', ScGeneralFunction.STDEVP],
];

/** A function name ("Sum", "Count", ...) at nStartPos: the position behind it (and the spaces after it). */
function parseFunction(rList: string, nStartPos: number, rFunc: { value: number }): number | null {
  const nListLen = rList.length;
  while (nStartPos < nListLen && rList[nStartPos] === ' ') ++nStartPos;

  let bParsed = false;
  let aFuncStr = '';
  let nFuncEnd = 0;
  if (nStartPos < nListLen && rList[nStartPos] === "'") {
    const r = dequote(rList, nStartPos);
    if (r) { bParsed = true; nFuncEnd = r.rEndPos; aFuncStr = r.rResult; }
  } else {
    nFuncEnd = rList.indexOf(']', nStartPos);
    if (nFuncEnd >= 0) {
      aFuncStr = rList.slice(nStartPos, nFuncEnd);
      bParsed = true;
    }
  }

  if (bParsed) {
    aFuncStr = aFuncStr.replace(/^ +| +$/g, '');

    for (const [pName, eFunc] of aFunctions) {
      if (aFuncStr.toUpperCase() === pName.toUpperCase()) {
        rFunc.value = eFunc;

        while (nFuncEnd < nListLen && rList[nFuncEnd] === ' ') ++nFuncEnd;
        return nFuncEnd;
      }
    }
  }

  return null;
}

/** A quoted string or a string in brackets at the start of rList: its text and the matched length. */
function extractAtStart(rList: string, bAllowBracket: boolean, pFunc: { value: number } | null): { rMatched: number; rDequoted: string } | null {
  let nMatchList = 0;
  const cFirst = rList[0];
  let bParsed = false;
  let rDequoted = '';
  if (cFirst === "'" || cFirst === '[') {
    // quoted string or string in brackets must match completely

    let aDequoted = '';
    let nQuoteEnd = 0;

    if (cFirst === "'") {
      const r = dequote(rList, 0);
      if (r) { bParsed = true; nQuoteEnd = r.rEndPos; aDequoted = r.rResult; }
    } else if (cFirst === '[') {
      // skip spaces after the opening bracket

      let nStartPos = 1;
      const nListLen = rList.length;
      while (nStartPos < nListLen && rList[nStartPos] === ' ') ++nStartPos;

      if (nStartPos < nListLen && rList[nStartPos] === "'") { // quoted within the brackets?
        const r = dequote(rList, nStartPos);
        if (r) {
          nQuoteEnd = r.rEndPos;
          aDequoted = r.rResult;
          // after the quoted string, there must be the closing bracket, optionally preceded by spaces,
          // and/or a function name
          while (nQuoteEnd < nListLen && rList[nQuoteEnd] === ' ') ++nQuoteEnd;

          // semicolon separates function name
          if (nQuoteEnd < nListLen && rList[nQuoteEnd] === ';' && pFunc) {
            const nFuncEnd = parseFunction(rList, nQuoteEnd + 1, pFunc);
            if (nFuncEnd !== null) nQuoteEnd = nFuncEnd;
          }
          if (nQuoteEnd < nListLen && rList[nQuoteEnd] === ']') {
            ++nQuoteEnd; // include the closing bracket for the matched length
            bParsed = true;
          }
        }
      } else {
        // implicit quoting to the closing bracket

        const nClosePos = rList.indexOf(']', nStartPos);
        if (nClosePos >= 0) {
          let nNameEnd = nClosePos;
          const nSemiPos = rList.indexOf(';', nStartPos);
          if (nSemiPos >= 0 && nSemiPos < nClosePos && pFunc) {
            if (parseFunction(rList, nSemiPos + 1, pFunc) !== null) nNameEnd = nSemiPos;
          }

          aDequoted = rList.slice(nStartPos, nNameEnd);
          // spaces before the closing bracket or semicolon
          aDequoted = aDequoted.replace(/ +$/, '');
          nQuoteEnd = nClosePos + 1;
          bParsed = true;
        }
      }
    }

    if (bParsed) {
      nMatchList = nQuoteEnd; // match count in the list string, including quotes
      rDequoted = aDequoted;
    }
  }

  if (bParsed) {
    // look for following space or end of string

    let bValid = false;
    if (nMatchList >= rList.length) bValid = true;
    else {
      const cNext = rList[nMatchList];
      if (cNext === ' ' || (bAllowBracket && cNext === '[')) bValid = true;
    }

    if (bValid) return { rMatched: nMatchList, rDequoted };
  }

  return null;
}

/** Whether rSearch is at the start of rList (quoted, in brackets or plain), followed by a space or
    the end: the matched length in rList. */
function isAtStart(rList: string, rSearch: string, bAllowBracket: boolean, pFunc: { value: number } | null): number | null {
  let nMatchList = 0;
  let nMatchSearch = 0;
  const cFirst = rList[0];
  if (cFirst === "'" || cFirst === '[') {
    const r = extractAtStart(rList, bAllowBracket, pFunc);
    if (r && isEqual(r.rDequoted, rSearch)) {
      nMatchList = r.rMatched; // match count in the list string, including quotes
      nMatchSearch = rSearch.length;
    }
  } else {
    // otherwise look for search string at the start of rList
    if (rList.slice(0, rSearch.length).toUpperCase() === rSearch.toUpperCase()) {
      nMatchList = rSearch.length;
      nMatchSearch = rSearch.length;
    }
  }

  if (nMatchSearch === rSearch.length) {
    // search string is at start of rList - look for following space or end of string

    let bValid = false;
    if (nMatchList >= rList.length) bValid = true;
    else {
      const cNext = rList[nMatchList];
      if (cNext === ' ' || (bAllowBracket && cNext === '[')) bValid = true;
    }

    if (bValid) return nMatchList;
  }

  return null;
}
