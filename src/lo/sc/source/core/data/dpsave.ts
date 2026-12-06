// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dpsave.hxx partial
// @upstream sc/source/core/data/dpsave.cxx partial
// The saved settings of a pivot table (its fields' orientation, functions, subtotals, member
// visibility and order, sorting, AutoShow and layout), written to the DataPilot source before each
// calculation. Left out: the group dimension data (dpdimsave, not ported), the pivot table formats
// (sc::PivotTableFormats), dumpAsXml and the debug dumps.
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import {
  DataPilotFieldOrientation, DataPilotFieldSortMode, SC_UNO_DP_AUTOSHOW, SC_UNO_DP_COLGRAND, SC_UNO_DP_FIELD_SUBTOTALNAME, SC_UNO_DP_FUNCTION2,
  SC_UNO_DP_GRANDTOTAL_NAME, SC_UNO_DP_HAS_HIDDEN_MEMBER, SC_UNO_DP_IGNOREEMPTY, SC_UNO_DP_ISDATALAYOUT, SC_UNO_DP_ISVISIBLE, SC_UNO_DP_LAYOUT,
  SC_UNO_DP_LAYOUTNAME, SC_UNO_DP_ORIENTATION, SC_UNO_DP_POSITION, SC_UNO_DP_REFVALUE, SC_UNO_DP_REPEATEMPTY, SC_UNO_DP_REPEATITEMLABELS,
  SC_UNO_DP_ROWGRAND, SC_UNO_DP_SHOWDETAILS, SC_UNO_DP_SHOWEMPTY, SC_UNO_DP_SORTING, SC_UNO_DP_SUBTOTAL2, SC_UNO_DP_USEDHIERARCHY,
  type DataPilotFieldAutoShowInfo, type DataPilotFieldLayoutInfo, type DataPilotFieldReference, type DataPilotFieldSortInfo,
} from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import type { ScDPTableData } from './dptabdat.ts';
import type { ScDPDimension, ScDPMember, ScDPSource } from './dptabsrc.ts';
import { ScDPUtil } from './dputil.ts';

const SC_DPSAVEMODE_DONTKNOW = 2;

interface PropertySet { setPropertyValue(aName: string, aValue: unknown): void }

function lcl_SetBoolProperty(xProp: PropertySet, rName: string, bValue: boolean): void {
  //TODO: move to ScUnoHelpFunctions?

  xProp.setPropertyValue(rName, bValue);
}

const shallowEqual = <T extends object>(a: T, b: T): boolean => (Object.keys(a) as (keyof T)[]).every((k) => a[k] === b[k]);

export class ScDPSaveMember {
  private aName: string;
  private mpLayoutName: string | null = null; // custom name to be displayed in the table.
  private nVisibleMode = SC_DPSAVEMODE_DONTKNOW;
  private nShowDetailsMode = SC_DPSAVEMODE_DONTKNOW;

  constructor(aName: string | ScDPSaveMember) {
    if (aName instanceof ScDPSaveMember) {
      const r = aName;
      this.aName = r.aName;
      this.mpLayoutName = r.mpLayoutName;
      this.nVisibleMode = r.nVisibleMode;
      this.nShowDetailsMode = r.nShowDetailsMode;
    } else this.aName = aName;
  }

  equals(r: ScDPSaveMember): boolean {
    return this.aName === r.aName && this.nVisibleMode === r.nVisibleMode && this.nShowDetailsMode === r.nShowDetailsMode;
  }

  GetName(): string { return this.aName; }

  HasIsVisible(): boolean { return this.nVisibleMode !== SC_DPSAVEMODE_DONTKNOW; }
  SetIsVisible(bSet: boolean): void { this.nVisibleMode = bSet ? 1 : 0; }
  GetIsVisible(): boolean { return !!this.nVisibleMode; }

  HasShowDetails(): boolean { return this.nShowDetailsMode !== SC_DPSAVEMODE_DONTKNOW; }
  SetShowDetails(bSet: boolean): void { this.nShowDetailsMode = bSet ? 1 : 0; }
  GetShowDetails(): boolean { return !!this.nShowDetailsMode; }

  SetName(rNew: string): void { // used if the source member was renamed (groups)
    // Used only if the source member was renamed (groups).
    // For UI renaming of members, a new member with the new name
    // is created, and the old one is deleted.
    this.aName = rNew;
  }

  SetLayoutName(rName: string): void { this.mpLayoutName = rName; }
  GetLayoutName(): string | null { return this.mpLayoutName; }
  RemoveLayoutName(): void { this.mpLayoutName = null; }

  WriteToSource(xMember: ScDPMember, nPosition: number): void {
    const xMembProp = xMember;
    if (!xMembProp) return;

    // exceptions are caught at ScDPSaveData::WriteToSource

    if (this.nVisibleMode !== SC_DPSAVEMODE_DONTKNOW) lcl_SetBoolProperty(xMembProp, SC_UNO_DP_ISVISIBLE, !!this.nVisibleMode);

    if (this.nShowDetailsMode !== SC_DPSAVEMODE_DONTKNOW) lcl_SetBoolProperty(xMembProp, SC_UNO_DP_SHOWDETAILS, !!this.nShowDetailsMode);

    if (this.mpLayoutName !== null) xMembProp.setPropertyValue(SC_UNO_DP_LAYOUTNAME, this.mpLayoutName);

    if (nPosition >= 0) xMembProp.setPropertyValue(SC_UNO_DP_POSITION, nPosition);
  }
}

export class ScDPSaveDimension {
  private aName: string;
  private mpLayoutName: string | null = null;
  private mpSubtotalName: string | null = null;
  private readonly bIsDataLayout: boolean;
  private bDupFlag = false;
  private nOrientation: DataPilotFieldOrientation = DataPilotFieldOrientation.HIDDEN;
  private nFunction: ScGeneralFunction = ScGeneralFunction.AUTO; // for data dimensions
  private nUsedHierarchy = -1;
  private nShowEmptyMode = SC_DPSAVEMODE_DONTKNOW; //! at level
  private bRepeatItemLabels = false; //! at level
  private bSubTotalDefault = true; //! at level
  private maSubTotalFuncs: ScGeneralFunction[] = [];
  private pReferenceValue: DataPilotFieldReference | null = null;
  private pSortInfo: DataPilotFieldSortInfo | null = null; // (level)
  private pAutoShowInfo: DataPilotFieldAutoShowInfo | null = null; // (level)
  private pLayoutInfo: DataPilotFieldLayoutInfo | null = null; // (level)

  private readonly maMemberHash = new Map<string, ScDPSaveMember>();
  private maMemberList: ScDPSaveMember[] = [];

  constructor(aName: string | ScDPSaveDimension, bDataLayout = false) {
    if (aName instanceof ScDPSaveDimension) {
      const r = aName;
      this.aName = r.aName;
      this.mpLayoutName = r.mpLayoutName;
      this.mpSubtotalName = r.mpSubtotalName;
      this.bIsDataLayout = r.bIsDataLayout;
      this.bDupFlag = r.bDupFlag;
      this.nOrientation = r.nOrientation;
      this.nFunction = r.nFunction;
      this.nUsedHierarchy = r.nUsedHierarchy;
      this.nShowEmptyMode = r.nShowEmptyMode;
      this.bRepeatItemLabels = r.bRepeatItemLabels;
      this.bSubTotalDefault = r.bSubTotalDefault;
      this.maSubTotalFuncs = [...r.maSubTotalFuncs];
      for (const pMem of r.maMemberList) {
        const rName = pMem.GetName();
        const pNew = new ScDPSaveMember(pMem);
        this.maMemberList.push(pNew);
        this.maMemberHash.set(rName, pNew);
      }
      if (r.pReferenceValue) this.pReferenceValue = { ...r.pReferenceValue };
      if (r.pSortInfo) this.pSortInfo = { ...r.pSortInfo };
      if (r.pAutoShowInfo) this.pAutoShowInfo = { ...r.pAutoShowInfo };
      if (r.pLayoutInfo) this.pLayoutInfo = { ...r.pLayoutInfo };
    } else {
      this.aName = aName;
      this.bIsDataLayout = bDataLayout;
    }
  }

  equals(r: ScDPSaveDimension): boolean {
    if (this.aName !== r.aName || this.bIsDataLayout !== r.bIsDataLayout || this.bDupFlag !== r.bDupFlag || this.nOrientation !== r.nOrientation ||
        this.nFunction !== r.nFunction || this.nUsedHierarchy !== r.nUsedHierarchy || this.nShowEmptyMode !== r.nShowEmptyMode ||
        this.bRepeatItemLabels !== r.bRepeatItemLabels || this.bSubTotalDefault !== r.bSubTotalDefault ||
        this.maSubTotalFuncs.length !== r.maSubTotalFuncs.length || this.maSubTotalFuncs.some((f, i) => f !== r.maSubTotalFuncs[i]))
      return false;

    if (this.maMemberHash.size !== r.maMemberHash.size) return false;

    if (this.maMemberList.length !== r.maMemberList.length || !this.maMemberList.every((a, i) => a.equals(r.maMemberList[i]!))) return false;

    for (const [a, b] of [[this.pReferenceValue, r.pReferenceValue], [this.pSortInfo, r.pSortInfo], [this.pAutoShowInfo, r.pAutoShowInfo]] as [object | null, object | null][]) {
      if (a && b) {
        if (!shallowEqual(a, b)) return false;
      } else if (a || b) return false;
    }

    return true;
  }

  GetMembers(): readonly ScDPSaveMember[] { return this.maMemberList; }

  AddMember(pMember: ScDPSaveMember): void {
    const rName = pMember.GetName();
    const aExisting = this.maMemberHash.get(rName);
    if (!aExisting) {
      this.maMemberHash.set(rName, pMember);
    } else {
      this.maMemberList = this.maMemberList.filter((p) => p !== aExisting);
      this.maMemberHash.set(rName, pMember);
    }
    this.maMemberList.push(pMember);
  }

  SetDupFlag(bSet: boolean): void { this.bDupFlag = bSet; }
  GetDupFlag(): boolean { return this.bDupFlag; }

  GetName(): string { return this.aName; }
  IsDataLayout(): boolean { return this.bIsDataLayout; }

  SetName(rNew: string): void { // used if the source dim was renamed (groups)
    // Used only if the source dim was renamed (groups).
    // For UI renaming of dimensions, the layout name must be used.
    this.aName = rNew;
  }

  SetOrientation(nNew: DataPilotFieldOrientation): void { this.nOrientation = nNew; }

  SetSubTotals(rFuncs: ScGeneralFunction[]): void {
    this.maSubTotalFuncs = [...rFuncs];
    this.bSubTotalDefault = false;
  }

  GetSubTotalsCount(): number { return this.maSubTotalFuncs.length; }
  GetSubTotalFunc(nIndex: number): ScGeneralFunction { return this.maSubTotalFuncs[nIndex]!; }

  HasShowEmpty(): boolean { return this.nShowEmptyMode !== SC_DPSAVEMODE_DONTKNOW; }
  SetShowEmpty(bSet: boolean): void { this.nShowEmptyMode = bSet ? 1 : 0; }
  GetShowEmpty(): boolean { return !!this.nShowEmptyMode; }

  SetRepeatItemLabels(bSet: boolean): void { this.bRepeatItemLabels = bSet; }
  GetRepeatItemLabels(): boolean { return this.bRepeatItemLabels; }

  SetFunction(nNew: ScGeneralFunction): void { this.nFunction = nNew; }
  GetFunction(): ScGeneralFunction { return this.nFunction; }

  SetUsedHierarchy(nNew: number): void { this.nUsedHierarchy = nNew; }
  GetUsedHierarchy(): number { return this.nUsedHierarchy; }

  SetLayoutName(rName: string): void { this.mpLayoutName = rName; }
  GetLayoutName(): string | null { return this.mpLayoutName; }
  RemoveLayoutName(): void { this.mpLayoutName = null; }

  SetSubtotalName(rName: string): void { this.mpSubtotalName = rName; }
  GetSubtotalName(): string | null { return this.mpSubtotalName; }
  RemoveSubtotalName(): void { this.mpSubtotalName = null; }

  IsMemberNameInUse(rName: string): boolean {
    const eq = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase(); // equalsIgnoreAsciiCase
    return this.maMemberList.some((pMem) => {
      if (eq(rName, pMem.GetName())) return true;

      const pLayoutName = pMem.GetLayoutName();
      return pLayoutName !== null && eq(rName, pLayoutName);
    });
  }

  GetReferenceValue(): DataPilotFieldReference | null { return this.pReferenceValue; }
  SetReferenceValue(pNew: DataPilotFieldReference | null): void { this.pReferenceValue = pNew ? { ...pNew } : null; }

  GetSortInfo(): DataPilotFieldSortInfo | null { return this.pSortInfo; }
  SetSortInfo(pNew: DataPilotFieldSortInfo | null): void { this.pSortInfo = pNew ? { ...pNew } : null; }

  GetAutoShowInfo(): DataPilotFieldAutoShowInfo | null { return this.pAutoShowInfo; }
  SetAutoShowInfo(pNew: DataPilotFieldAutoShowInfo | null): void { this.pAutoShowInfo = pNew ? { ...pNew } : null; }

  GetLayoutInfo(): DataPilotFieldLayoutInfo | null { return this.pLayoutInfo; }
  SetLayoutInfo(pNew: DataPilotFieldLayoutInfo | null): void { this.pLayoutInfo = pNew ? { ...pNew } : null; }

  SetCurrentPage(pPage: string | null): void { // NULL = no selection (all)
    // We use member's visibility attribute to filter by page dimension.

    // pPage == nullptr -> all members visible.
    for (const pMem of this.maMemberList) {
      const bVisible = pPage === null || pMem.GetName() === pPage;
      pMem.SetIsVisible(bVisible);
    }
  }

  GetCurrentPage(): string { // only for ODF compatibility
    const it = this.maMemberList.find((pMem) => pMem.GetIsVisible());
    if (it) return it.GetName();

    return '';
  }

  GetOrientation(): DataPilotFieldOrientation { return this.nOrientation; }

  GetExistingMemberByName(rName: string): ScDPSaveMember | null { return this.maMemberHash.get(rName) ?? null; }

  GetMemberByName(rName: string): ScDPSaveMember {
    //TODO: return null if not found?
    let pResult = this.GetExistingMemberByName(rName);
    if (pResult) return pResult;

    pResult = new ScDPSaveMember(rName);
    this.maMemberHash.set(rName, pResult);
    this.maMemberList.push(pResult);
    return pResult;
  }

  SetMemberPosition(rName: string, nNewPos: number): void {
    const pMember = this.GetMemberByName(rName); // make sure it exists and is in the hash

    this.maMemberList = this.maMemberList.filter((p) => p !== pMember);

    this.maMemberList.splice(nNewPos, 0, pMember);
  }

  WriteToSource(xDim: ScDPDimension): void {
    const xDimProp = xDim;
    if (xDimProp) {
      // exceptions are caught at ScDPSaveData::WriteToSource

      const eOrient = this.nOrientation;
      xDimProp.setPropertyValue(SC_UNO_DP_ORIENTATION, eOrient);

      const eFunc = this.nFunction;
      xDimProp.setPropertyValue(SC_UNO_DP_FUNCTION2, eFunc);

      if (this.nUsedHierarchy >= 0) xDimProp.setPropertyValue(SC_UNO_DP_USEDHIERARCHY, this.nUsedHierarchy);

      if (this.pReferenceValue) xDimProp.setPropertyValue(SC_UNO_DP_REFVALUE, this.pReferenceValue);

      if (this.mpLayoutName !== null) xDimProp.setPropertyValue(SC_UNO_DP_LAYOUTNAME, this.mpLayoutName);

      const pSubTotalName = this.GetSubtotalName();
      if (pSubTotalName !== null)
        // Custom subtotal name, with '?' being replaced by the visible field name later.
        xDimProp.setPropertyValue(SC_UNO_DP_FIELD_SUBTOTALNAME, pSubTotalName);
    }

    // Level loop outside of maMemberList loop
    // because SubTotals have to be set independently of known members

    const nCount = this.maMemberHash.size;

    let nHierCount = 0;
    const xHiers = xDim.getHierarchies();
    nHierCount = xHiers.getElementNames().length;

    let bHasHiddenMember = false;

    for (let nHier = 0; nHier < nHierCount; nHier++) {
      let nLevCount = 0;
      const xLevels = xHiers.getByIndex(nHier)!.getLevels();
      nLevCount = xLevels.getCount();

      for (let nLev = 0; nLev < nLevCount; nLev++) {
        const xLevel = xLevels.getByIndex(nLev)!;
        const xLevProp = xLevel;
        if (xLevProp) {
          if (!this.bSubTotalDefault) xLevProp.setPropertyValue(SC_UNO_DP_SUBTOTAL2, [...this.maSubTotalFuncs]);
          if (this.nShowEmptyMode !== SC_DPSAVEMODE_DONTKNOW) lcl_SetBoolProperty(xLevProp, SC_UNO_DP_SHOWEMPTY, !!this.nShowEmptyMode);

          lcl_SetBoolProperty(xLevProp, SC_UNO_DP_REPEATITEMLABELS, this.bRepeatItemLabels);

          if (this.pSortInfo) xLevProp.setPropertyValue(SC_UNO_DP_SORTING, this.pSortInfo);

          if (this.pAutoShowInfo) xLevProp.setPropertyValue(SC_UNO_DP_AUTOSHOW, this.pAutoShowInfo);

          if (this.pLayoutInfo) xLevProp.setPropertyValue(SC_UNO_DP_LAYOUT, this.pLayoutInfo);

          // exceptions are caught at ScDPSaveData::WriteToSource
        }

        if (nCount > 0) {
          const xMembers = xLevel.getMembers();
          if (xMembers) {
            let nPosition = -1; // set position only in manual mode
            if (!this.pSortInfo || this.pSortInfo.Mode === DataPilotFieldSortMode.MANUAL) nPosition = 0;

            for (const pMember of this.maMemberList) {
              if (!pMember.GetIsVisible()) bHasHiddenMember = true;
              const aMemberName = pMember.GetName();
              if (xMembers.hasByName(aMemberName)) {
                const xMemberInt = xMembers.getByName(aMemberName)!;
                pMember.WriteToSource(xMemberInt, nPosition);

                if (nPosition >= 0) ++nPosition; // increase if initialized
              }
              // missing member is no error
            }
          }
        }
      }
    }

    xDimProp.setPropertyValue(SC_UNO_DP_HAS_HIDDEN_MEMBER, bHasHiddenMember);
  }

  UpdateMemberVisibility(rData: Map<string, boolean>): void {
    for (const pMem of this.maMemberList) {
      const rMemName = pMem.GetName();
      const itr = rData.get(rMemName);
      if (itr !== undefined) pMem.SetIsVisible(itr);
    }
  }

  HasInvisibleMember(): boolean { return this.maMemberList.some((pMem) => !pMem.GetIsVisible()); }

  RemoveObsoleteMembers(rMembers: Set<string>): void {
    const aNew: ScDPSaveMember[] = [];
    for (const pMem of this.maMemberList) {
      if (rMembers.has(pMem.GetName())) {
        // This member still exists.
        aNew.push(pMem);
      } else {
        this.maMemberHash.delete(pMem.GetName());
      }
    }

    this.maMemberList = aNew;
  }
}

export class ScDPSaveData {
  private m_DimList: ScDPSaveDimension[] = [];
  private maDupNameCounts = new Map<string, number>(); /// keep track of number of duplicates in each name.
  private mnColumnGrandMode = SC_DPSAVEMODE_DONTKNOW;
  private mnRowGrandMode = SC_DPSAVEMODE_DONTKNOW;
  private mnIgnoreEmptyMode = SC_DPSAVEMODE_DONTKNOW;
  private mnRepeatEmptyMode = SC_DPSAVEMODE_DONTKNOW;
  private mbFilterButton = true; // not passed to DataPilotSource
  private mbDrillDown = true; // not passed to DataPilotSource
  private mbExpandCollapse = false; // not passed to DataPilotSource

  /** if true, all dimensions already have all of their member instances created. */
  private mbDimensionMembersBuilt = false;

  private mpGrandTotalName: string | null = null;
  private mpDimOrder: Map<string, number> | null = null; // dimension order for row and column dimensions, to traverse result tree.

  constructor(rOther?: ScDPSaveData) {
    if (!rOther) return;
    this.mnColumnGrandMode = rOther.mnColumnGrandMode;
    this.mnRowGrandMode = rOther.mnRowGrandMode;
    this.mnIgnoreEmptyMode = rOther.mnIgnoreEmptyMode;
    this.mnRepeatEmptyMode = rOther.mnRepeatEmptyMode;
    this.mbFilterButton = rOther.mbFilterButton;
    this.mbDrillDown = rOther.mbDrillDown;
    this.mbExpandCollapse = rOther.mbExpandCollapse;
    this.mbDimensionMembersBuilt = rOther.mbDimensionMembersBuilt;
    this.mpGrandTotalName = rOther.mpGrandTotalName;

    for (const rOtherSaveDimension of rOther.m_DimList) this.m_DimList.push(new ScDPSaveDimension(rOtherSaveDimension));
  }

  clone(): ScDPSaveData { return new ScDPSaveData(this); }

  equals(rOther: ScDPSaveData): boolean {
    if (this.mnColumnGrandMode !== rOther.mnColumnGrandMode || this.mnRowGrandMode !== rOther.mnRowGrandMode ||
        this.mnIgnoreEmptyMode !== rOther.mnIgnoreEmptyMode || this.mnRepeatEmptyMode !== rOther.mnRepeatEmptyMode ||
        this.mbFilterButton !== rOther.mbFilterButton || this.mbDrillDown !== rOther.mbDrillDown ||
        this.mbDimensionMembersBuilt !== rOther.mbDimensionMembersBuilt)
      return false;

    if (this.m_DimList.length !== rOther.m_DimList.length || !this.m_DimList.every((d, i) => d.equals(rOther.m_DimList[i]!))) return false;

    if (this.mpGrandTotalName !== null) {
      if (rOther.mpGrandTotalName === null) return false;
      if (this.mpGrandTotalName !== rOther.mpGrandTotalName) return false;
    } else if (rOther.mpGrandTotalName !== null) return false;

    return true;
  }

  SetGrandTotalName(rName: string): void { this.mpGrandTotalName = rName; }
  GetGrandTotalName(): string | null { return this.mpGrandTotalName; }

  GetDimensions(): readonly ScDPSaveDimension[] { return this.m_DimList; }

  /** Get sort order map to sort row and column dimensions in order of appearance. Row dimensions
      get sorted before column dimensions. */
  GetDimensionSortOrder(): Map<string, number> {
    if (!this.mpDimOrder) {
      const mpDimOrder = new Map<string, number>();
      this.mpDimOrder = mpDimOrder;
      const aRowDims = this.GetAllDimensionsByOrientation(DataPilotFieldOrientation.ROW);
      const aColDims = this.GetAllDimensionsByOrientation(DataPilotFieldOrientation.COLUMN);

      const DimOrderInserter = (pDim: ScDPSaveDimension): void => {
        const nRank = mpDimOrder.size;
        const aKey = pDim.GetName().toUpperCase();
        if (!mpDimOrder.has(aKey)) mpDimOrder.set(aKey, nRank);
      };
      aRowDims.forEach(DimOrderInserter);
      aColDims.forEach(DimOrderInserter);
    }
    return this.mpDimOrder;
  }

  /** Get all dimensions in a given orientation. The order represents the actual order of
      occurrence. The returned list also includes data layout dimension. */
  GetAllDimensionsByOrientation(eOrientation: DataPilotFieldOrientation): ScDPSaveDimension[] {
    return this.m_DimList.filter((rDim) => rDim.GetOrientation() === eOrientation);
  }

  AddDimension(pDim: ScDPSaveDimension | null): void {
    if (!pDim) return;

    this.CheckDuplicateName(pDim);
    this.m_DimList.push(pDim);

    this.DimensionsChanged();
  }

  /** Get a dimension object by its name. If one doesn't exist for the given name, it creates a
      new one. */
  GetDimensionByName(rName: string): ScDPSaveDimension {
    for (const iter of this.m_DimList) {
      if (iter.GetName() === rName && !iter.IsDataLayout()) return iter;
    }

    return this.AppendNewDimension(rName, false)!;
  }

  GetDataLayoutDimension(): ScDPSaveDimension {
    const pDim = this.GetExistingDataLayoutDimension();
    if (pDim) return pDim;

    return this.AppendNewDimension('', true)!;
  }

  GetExistingDataLayoutDimension(): ScDPSaveDimension | null {
    for (const iter of this.m_DimList) {
      if (iter.IsDataLayout()) return iter;
    }
    return null;
  }

  DuplicateDimension(rName: string | ScDPSaveDimension): ScDPSaveDimension | null {
    if (rName instanceof ScDPSaveDimension) {
      const pNew = new ScDPSaveDimension(rName);
      this.AddDimension(pNew);
      return pNew;
    }
    // always insert new

    const pOld = this.GetExistingDimensionByName(rName);
    if (!pOld) return null;

    const pNew = new ScDPSaveDimension(pOld);
    this.AddDimension(pNew);
    return pNew;
  }

  GetExistingDimensionByName(rName: string): ScDPSaveDimension | null {
    for (const iter of this.m_DimList) {
      if (iter.GetName() === rName && !iter.IsDataLayout()) return iter;
    }
    return null; // don't create new
  }

  /** Get a dimension object by its name. If one doesn't exist for the given name, it creates a
      new one. If one exists, a duplicate is created. */
  GetNewDimensionByName(rName: string): ScDPSaveDimension | null {
    for (const iter of this.m_DimList) {
      if (iter.GetName() === rName && !iter.IsDataLayout()) return this.DuplicateDimension(rName);
    }

    return this.AppendNewDimension(rName, false);
  }

  RemoveDimensionByName(rName: string): void {
    const iter = this.m_DimList.findIndex((rxDim) => rxDim.GetName() === rName && !rxDim.IsDataLayout());
    if (iter >= 0) {
      this.m_DimList.splice(iter, 1);
      this.RemoveDuplicateNameCount(rName);
      this.DimensionsChanged();
    }
  }

  GetInnermostDimension(nOrientation: DataPilotFieldOrientation): ScDPSaveDimension | null {
    // return the innermost dimension for the given orientation,
    // excluding data layout dimension

    for (let i = this.m_DimList.length - 1; i >= 0; --i) {
      const rxDim = this.m_DimList[i]!;
      if (rxDim.GetOrientation() === nOrientation && !rxDim.IsDataLayout()) return rxDim;
    }

    return null;
  }

  GetFirstDimension(eOrientation: DataPilotFieldOrientation): ScDPSaveDimension | null {
    for (const iter of this.m_DimList) {
      if (iter.GetOrientation() === eOrientation && !iter.IsDataLayout()) return iter;
    }
    return null;
  }

  GetDataDimensionCount(): number {
    let nDataCount = 0;

    for (const iter of this.m_DimList) {
      if (iter.GetOrientation() === DataPilotFieldOrientation.DATA) ++nDataCount;
    }

    return nDataCount;
  }

  SetPosition(pDim: ScDPSaveDimension, nNew: number): void {
    // position (nNew) is counted within dimensions of the same orientation

    const nOrient = pDim.GetOrientation();

    const it = this.m_DimList.indexOf(pDim);
    if (it >= 0) this.m_DimList.splice(it, 1);

    let iterInsert = this.m_DimList.findIndex((rxDim) => {
      if (rxDim.GetOrientation() === nOrient) --nNew;
      return nNew <= 0;
    });
    if (iterInsert < 0) iterInsert = this.m_DimList.length;

    this.m_DimList.splice(iterInsert, 0, pDim);
    this.DimensionsChanged();
  }

  SetColumnGrand(bSet: boolean): void { this.mnColumnGrandMode = bSet ? 1 : 0; }
  GetColumnGrand(): boolean { return !!this.mnColumnGrandMode; }

  SetRowGrand(bSet: boolean): void { this.mnRowGrandMode = bSet ? 1 : 0; }
  GetRowGrand(): boolean { return !!this.mnRowGrandMode; }

  SetIgnoreEmptyRows(bSet: boolean): void { this.mnIgnoreEmptyMode = bSet ? 1 : 0; }
  GetIgnoreEmptyRows(): boolean { return !!this.mnIgnoreEmptyMode; }

  SetRepeatIfEmpty(bSet: boolean): void { this.mnRepeatEmptyMode = bSet ? 1 : 0; }
  GetRepeatIfEmpty(): boolean { return !!this.mnRepeatEmptyMode; }

  SetFilterButton(bSet: boolean): void { this.mbFilterButton = bSet; }
  GetFilterButton(): boolean { return this.mbFilterButton; }

  SetDrillDown(bSet: boolean): void { this.mbDrillDown = bSet; }
  GetDrillDown(): boolean { return this.mbDrillDown; }

  SetExpandCollapse(bSet: boolean): void { this.mbExpandCollapse = bSet; }
  GetExpandCollapse(): boolean { return this.mbExpandCollapse; }

  WriteToSource(xSource: ScDPSource | null): void {
    if (!xSource) return;

    // source options must be first!

    const xSourceProp = xSource;
    if (xSourceProp) {
      // source options are not available for external sources
      //TODO: use XPropertySetInfo to test for availability?

      if (this.mnIgnoreEmptyMode !== SC_DPSAVEMODE_DONTKNOW) lcl_SetBoolProperty(xSourceProp, SC_UNO_DP_IGNOREEMPTY, !!this.mnIgnoreEmptyMode);
      if (this.mnRepeatEmptyMode !== SC_DPSAVEMODE_DONTKNOW) lcl_SetBoolProperty(xSourceProp, SC_UNO_DP_REPEATEMPTY, !!this.mnRepeatEmptyMode);

      const pGrandTotalName = this.GetGrandTotalName();
      if (pGrandTotalName !== null) xSourceProp.setPropertyValue(SC_UNO_DP_GRANDTOTAL_NAME, pGrandTotalName);
    }

    // exceptions in the other calls are errors
    try {
      // reset all orientations
      //TODO: "forgetSettings" or similar at source ?????
      //TODO: reset all duplicated dimensions, or reuse them below !!!

      lcl_ResetOrient(xSource);

      const xIntDims = xSource.getDimensions();
      const nIntCount = xIntDims.getCount();

      for (const rxDim of this.m_DimList) {
        const aName = rxDim.GetName();
        const aCoreName = ScDPUtil.getSourceDimensionName(aName);

        const bData = rxDim.IsDataLayout();

        //TODO: getByName for ScDPSource, including DataLayoutDimension !!!!!!!!

        let bFound = false;
        for (let nIntDim = 0; nIntDim < nIntCount && !bFound; nIntDim++) {
          const xIntDim = xIntDims.getByIndex(nIntDim)!;
          if (bData) {
            bFound = xIntDim.getPropertyValue(SC_UNO_DP_ISDATALAYOUT) === true;
            //TODO: error checking -- is "IsDataLayoutDimension" property required??
          } else {
            if (xIntDim.getName() === aCoreName) bFound = true;
          }

          if (bFound) {
            if (rxDim.GetDupFlag()) {
              const xNew = xIntDim.createClone();
              xNew.setName(aName);
              rxDim.WriteToSource(xNew);
            } else rxDim.WriteToSource(xIntDim);
          }
        }
      }

      if (xSourceProp) {
        if (this.mnColumnGrandMode !== SC_DPSAVEMODE_DONTKNOW) lcl_SetBoolProperty(xSourceProp, SC_UNO_DP_COLGRAND, !!this.mnColumnGrandMode);
        if (this.mnRowGrandMode !== SC_DPSAVEMODE_DONTKNOW) lcl_SetBoolProperty(xSourceProp, SC_UNO_DP_ROWGRAND, !!this.mnRowGrandMode);
      }
    } catch {
      // WriteToSource
    }
  }

  IsEmpty(): boolean {
    for (const iter of this.m_DimList) {
      if (iter.GetOrientation() !== DataPilotFieldOrientation.HIDDEN && !iter.IsDataLayout()) return false;
    }
    return true; // no entries that are not hidden
  }

  BuildAllDimensionMembers(pData: ScDPTableData): void {
    if (this.mbDimensionMembersBuilt) return;

    // Name to index map.
    const aMap = new Map<string, number>();
    const nColCount = pData.GetColumnCount();
    for (let i = 0; i < nColCount; ++i) if (!aMap.has(pData.getDimensionName(i))) aMap.set(pData.getDimensionName(i), i);

    for (const iter of this.m_DimList) {
      const rDimName = iter.GetName();
      if (!rDimName)
        // empty dimension name. It must be data layout.
        continue;

      const nDimIndex = aMap.get(rDimName);
      if (nDimIndex === undefined)
        // dimension name not in the data. This should never happen!
        continue;

      const rMembers = pData.GetColumnEntries(nDimIndex);
      const nMemberCount = rMembers.length;
      for (let j = 0; j < nMemberCount; ++j) {
        const pMemberData = pData.GetMemberById(nDimIndex, rMembers[j]!)!;
        const aMemName = pData.GetFormattedString(nDimIndex, pMemberData, false);
        if (iter.GetExistingMemberByName(aMemName))
          // this member instance already exists. nothing to do.
          continue;

        const pNewMember = new ScDPSaveMember(aMemName);
        pNewMember.SetIsVisible(true);
        iter.AddMember(pNewMember);
      }
    }

    this.mbDimensionMembersBuilt = true;
  }

  SyncAllDimensionMembers(pData: ScDPTableData): void {
    const aMap = new Map<string, number>();
    const nColCount = pData.GetColumnCount();
    for (let i = 0; i < nColCount; ++i) if (!aMap.has(pData.getDimensionName(i))) aMap.set(pData.getDimensionName(i), i);

    for (const it of this.m_DimList) {
      const rDimName = it.GetName();
      if (!rDimName)
        // empty dimension name. It must be data layout.
        continue;

      const nDimIndex = aMap.get(rDimName);
      if (nDimIndex === undefined)
        // dimension name not in the data. This should never happen!
        continue;

      const aMemNames = new Set<string>();
      const rMembers = pData.GetColumnEntries(nDimIndex);
      const nMemberCount = rMembers.length;
      for (let j = 0; j < nMemberCount; ++j) {
        const pMemberData = pData.GetMemberById(nDimIndex, rMembers[j]!);
        // ScDPCache::GetItemDataById() (via
        // ScDPTableData::GetMemberById(),
        // ScDPGroupTableData::GetMemberById() through
        // GetCacheTable().getCache()) may return nullptr.
        if (pMemberData) {
          const aMemName = pData.GetFormattedString(nDimIndex, pMemberData, false);
          aMemNames.add(aMemName);
        }
      }

      it.RemoveObsoleteMembers(aMemNames);
    }
  }

  HasInvisibleMember(rDimName: string): boolean {
    const pDim = this.GetExistingDimensionByName(rDimName);
    if (!pDim) return false;

    return pDim.HasInvisibleMember();
  }

  /** Append a new original dimension. Not to be called to insert a duplicate dimension. */
  private CheckDuplicateName(rDim: ScDPSaveDimension): void {
    const aName = ScDPUtil.getSourceDimensionName(rDim.GetName());
    const it = this.maDupNameCounts.get(aName);
    if (it !== undefined) {
      this.maDupNameCounts.set(aName, it + 1);
      rDim.SetName(ScDPUtil.createDuplicateDimensionName(aName, it + 1));
      rDim.SetDupFlag(true);
    } else
      // New name.
      this.maDupNameCounts.set(aName, 0);
  }

  private RemoveDuplicateNameCount(rName: string): void {
    let aCoreName = rName;
    if (ScDPUtil.isDuplicateDimension(rName)) aCoreName = ScDPUtil.getSourceDimensionName(rName);

    const it = this.maDupNameCounts.get(aCoreName);
    if (it === undefined) return;

    if (!it) {
      this.maDupNameCounts.delete(aCoreName);
      return;
    }

    this.maDupNameCounts.set(aCoreName, it - 1);
  }

  /** Append a new original dimension. Not to be called to insert a duplicate dimension. */
  private AppendNewDimension(rName: string, bDataLayout: boolean): ScDPSaveDimension | null {
    if (ScDPUtil.isDuplicateDimension(rName))
      // This call is for original dimensions only.
      return null;

    const pNew = new ScDPSaveDimension(rName, bDataLayout);
    this.m_DimList.push(pNew);
    if (!this.maDupNameCounts.has(rName)) this.maDupNameCounts.set(rName, 0);

    this.DimensionsChanged();
    return pNew;
  }

  private DimensionsChanged(): void { this.mpDimOrder = null; }
}

function lcl_ResetOrient(xSource: ScDPSource): void {
  const xIntDims = xSource.getDimensions();
  const nIntCount = xIntDims.getCount();
  for (let nIntDim = 0; nIntDim < nIntCount; nIntDim++) {
    const xDimProp = xIntDims.getByIndex(nIntDim);
    if (xDimProp) xDimProp.setPropertyValue(SC_UNO_DP_ORIENTATION, DataPilotFieldOrientation.HIDDEN);
  }
}
