// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dptabres.hxx partial
// @upstream sc/source/core/data/dptabres.cxx partial
// The pivot table's result calculation: the result members of the column and row dimensions,
// the data members holding the aggregates of each combination, subtotals, sorting, AutoShow and
// the "show data as" reference values (running totals, percentages, differences). Left out: the
// debug dumps. The member and data results are filled into plain arrays instead of UNO sequences.
import { approxEqual } from '../../../../sal/rtl/math.ts';
import { ScSubTotalFunc } from '../../../inc/global.ts';
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import {
  DataPilotFieldOrientation, DataPilotFieldReferenceItemType, DataPilotFieldReferenceType, DataPilotFieldShowItemsMode, DataPilotFieldSortMode,
  DataResultFlags, MemberResultFlags, newDataPilotFieldReference, type DataPilotFieldReference, type DataResult, type MemberResult,
} from '../../../../offapi/com/sun/star/sheet/datapilot.ts';
import type { SCROW } from '../../../inc/address.ts';
import { SubTotal, WelfordRunner } from '../tool/subtotal.ts';
import { Criterion, GroupFilter } from './dpfilteredcache.ts';
import { ScDPValue } from './dpglobal.ts';
import { ScDPItemData } from './dpitemdata.ts';
import { ScDPResultFilter, type ScDPResultFilterContext } from './dpresfilter.ts';
import { STR_EMPTYDATA, STR_FUN_TEXT_AVG, STR_FUN_TEXT_COUNT, STR_FUN_TEXT_MAX, STR_FUN_TEXT_MEDIAN, STR_FUN_TEXT_MIN, STR_FUN_TEXT_PRODUCT, STR_FUN_TEXT_STDDEV, STR_FUN_TEXT_SUM, STR_FUN_TEXT_VAR, STR_PIVOT_TOTAL, STR_TABLE_ERGEBNIS } from './dpstrings.ts';
import type { ScDPDimension, ScDPLevel, ScDPMember, ScDPSource } from './dptabsrc.ts';
import { ScDPUtil } from './dputil.ts';

const {
  SUBTOTAL_FUNC_NONE, SUBTOTAL_FUNC_AVE, SUBTOTAL_FUNC_CNT, SUBTOTAL_FUNC_CNT2, SUBTOTAL_FUNC_MAX, SUBTOTAL_FUNC_MIN, SUBTOTAL_FUNC_PROD,
  SUBTOTAL_FUNC_STD, SUBTOTAL_FUNC_STDP, SUBTOTAL_FUNC_SUM, SUBTOTAL_FUNC_VAR, SUBTOTAL_FUNC_VARP, SUBTOTAL_FUNC_MED,
} = ScSubTotalFunc;

const aFuncStrIds: (string | null)[] = [ // matching enum ScSubTotalFunc
  null, // SUBTOTAL_FUNC_NONE
  STR_FUN_TEXT_AVG, // SUBTOTAL_FUNC_AVE
  STR_FUN_TEXT_COUNT, // SUBTOTAL_FUNC_CNT
  STR_FUN_TEXT_COUNT, // SUBTOTAL_FUNC_CNT2
  STR_FUN_TEXT_MAX, // SUBTOTAL_FUNC_MAX
  STR_FUN_TEXT_MIN, // SUBTOTAL_FUNC_MIN
  STR_FUN_TEXT_PRODUCT, // SUBTOTAL_FUNC_PROD
  STR_FUN_TEXT_STDDEV, // SUBTOTAL_FUNC_STD
  STR_FUN_TEXT_STDDEV, // SUBTOTAL_FUNC_STDP
  STR_FUN_TEXT_SUM, // SUBTOTAL_FUNC_SUM
  STR_FUN_TEXT_VAR, // SUBTOTAL_FUNC_VAR
  STR_FUN_TEXT_VAR, // SUBTOTAL_FUNC_VARP
  STR_FUN_TEXT_MEDIAN, // SUBTOTAL_FUNC_MED
  null, // SUBTOTAL_FUNC_SELECTION_COUNT - not used for pivot table
];

function lcl_SearchMember(list: ScDPResultMember[], nOrder: SCROW): { bFound: boolean; rIndex: SCROW } {
  let bFound = false;
  let nLo = 0;
  let nHi = list.length - 1;
  while (nLo <= nHi) {
    const nIndex = (nLo + nHi) >> 1;
    if (list[nIndex]!.GetOrder() < nOrder) nLo = nIndex + 1;
    else {
      nHi = nIndex - 1;
      if (list[nIndex]!.GetOrder() === nOrder) {
        bFound = true;
        nLo = nIndex;
      }
    }
  }
  return { bFound, rIndex: nLo };
}

/** FilterStack: pushes a filter on construction and pops it (or its value) in dispose(). */
class FilterStack {
  private readonly mrFilters: ScDPResultFilter[];
  constructor(rFilters: ScDPResultFilter[]) { this.mrFilters = rFilters; }
  pushDimName(rName: string, bDataLayout: boolean): void { this.mrFilters.push(new ScDPResultFilter(rName, bDataLayout)); }
  pushDimValue(rValueName: string, rValue: string): void {
    const rFilter = this.mrFilters[this.mrFilters.length - 1]!;
    rFilter.maValueName = rValueName;
    rFilter.maValue = rValue;
    rFilter.mbHasValue = true;
  }
  dispose(): void {
    const rFilter = this.mrFilters[this.mrFilters.length - 1]!;
    if (rFilter.mbHasValue) rFilter.mbHasValue = false;
    else this.mrFilters.pop();
  }
}

function lcl_IsLess(pDataMember1: ScDPDataMember | null, pDataMember2: ScDPDataMember | null, nMeasure: number, bAscending: boolean): boolean {
  const aEmptyState = new ScDPSubTotalState();
  const pAgg1 = pDataMember1 ? pDataMember1.GetConstAggData(nMeasure, aEmptyState) : null;
  const pAgg2 = pDataMember2 ? pDataMember2.GetConstAggData(nMeasure, aEmptyState) : null;

  const bError1 = !!pAgg1 && pAgg1.HasError();
  const bError2 = !!pAgg2 && pAgg2.HasError();
  if (bError1) return false; // errors are always sorted at the end
  else if (bError2) return true; // errors are always sorted at the end
  const fVal1 = (pAgg1 && pAgg1.HasData()) ? pAgg1.GetResult() : 0.0; // no data is sorted as 0
  const fVal2 = (pAgg2 && pAgg2.HasData()) ? pAgg2.GetResult() : 0.0;
  return bAscending ? (fVal1 < fVal2) : (fVal1 > fVal2);
}

function lcl_IsEqual(pDataMember1: ScDPDataMember | null, pDataMember2: ScDPDataMember | null, nMeasure: number): boolean {
  const aEmptyState = new ScDPSubTotalState();
  const pAgg1 = pDataMember1 ? pDataMember1.GetConstAggData(nMeasure, aEmptyState) : null;
  const pAgg2 = pDataMember2 ? pDataMember2.GetConstAggData(nMeasure, aEmptyState) : null;

  const bError1 = !!pAgg1 && pAgg1.HasError();
  const bError2 = !!pAgg2 && pAgg2.HasError();
  if (bError1) return bError2; // equal if both are errors
  else if (bError2) return false;
  const fVal1 = (pAgg1 && pAgg1.HasData()) ? pAgg1.GetResult() : 0.0; // no data is sorted as 0
  const fVal2 = (pAgg2 && pAgg2.HasData()) ? pAgg2.GetResult() : 0.0;
  return approxEqual(fVal1, fVal2);
}

/** ScDPRowMembersOrder: a strict weak ordering turned into a comparator. */
function ScDPRowMembersOrder(rDimension: ScDPResultDimension, nMeasure: number, bAscending: boolean): (a: number, b: number) => number {
  const less = (nIndex1: number, nIndex2: number): boolean => {
    const pMember1 = rDimension.GetMember(nIndex1)!;
    const pMember2 = rDimension.GetMember(nIndex2)!;
    // make the hide item to the largest order.
    if (!pMember1.IsVisible() || !pMember2.IsVisible()) return pMember1.IsVisible();
    const pDataMember1 = pMember1.GetDataRoot();
    const pDataMember2 = pMember2.GetDataRoot();
    // GetDataRoot can be NULL if there was no data.
    // IsVisible == false can happen after AutoShow.
    return lcl_IsLess(pDataMember1, pDataMember2, nMeasure, bAscending);
  };
  return (a, b) => less(a, b) ? -1 : less(b, a) ? 1 : 0;
}

function ScDPColMembersOrder(rDimension: ScDPDataDimension, nMeasure: number, bAscending: boolean): (a: number, b: number) => number {
  const less = (nIndex1: number, nIndex2: number): boolean => {
    const pDataMember1 = rDimension.GetMember(nIndex1);
    const pDataMember2 = rDimension.GetMember(nIndex2);
    const bHide1 = !!pDataMember1 && !pDataMember1.IsVisible();
    const bHide2 = !!pDataMember2 && !pDataMember2.IsVisible();
    if (bHide1 || bHide2) return !bHide1;
    return lcl_IsLess(pDataMember1, pDataMember2, nMeasure, bAscending);
  };
  return (a, b) => less(a, b) ? -1 : less(b, a) ? 1 : 0;
}

/** Member names that are being processed for InitFrom/LateInitFrom (needed for initialization of grouped items). */
export class ScDPInitState {
  private readonly maMembers: { mnSrcIndex: number; mnNameIndex: SCROW }[] = [];
  AddMember(nSourceIndex: number, nMember: SCROW): void { this.maMembers.push({ mnSrcIndex: nSourceIndex, mnNameIndex: nMember }); }
  RemoveMember(): void { if (this.maMembers.length) this.maMembers.pop(); }
  GetMembers(): readonly { mnSrcIndex: number; mnNameIndex: SCROW }[] { return this.maMembers; }
}

export type ScMemberSortOrder = number[];

/** Select subtotal information, passed down the dimensions. */
export class ScDPSubTotalState {
  eColForce: ScSubTotalFunc = SUBTOTAL_FUNC_NONE;
  eRowForce: ScSubTotalFunc = SUBTOTAL_FUNC_NONE;
  nColSubTotalFunc = -1;
  nRowSubTotalFunc = -1;
  clone(): ScDPSubTotalState { return Object.assign(new ScDPSubTotalState(), this); }
}

/** indexes when calculating running totals. Col/RowVisible: simple counts from 0 - without sort
    order applied - visible index (only used for running total). Col/RowSorted: with sort order
    applied - member index (used otherwise - so other members' children can be accessed). */
export class ScDPRunningTotalState {
  private readonly pColResRoot: ScDPResultMember;
  private readonly pRowResRoot: ScDPResultMember;
  /** arrays of sal_Int32 terminated by -1. */
  private readonly maColVisible: number[] = [-1];
  private readonly maColSorted: number[] = [-1];
  private readonly maRowVisible: number[] = [-1];
  private readonly maRowSorted: number[] = [-1];
  constructor(pColRoot: ScDPResultMember, pRowRoot: ScDPResultMember) {
    this.pColResRoot = pColRoot;
    this.pRowResRoot = pRowRoot;
  }
  GetColResRoot(): ScDPResultMember { return this.pColResRoot; }
  GetRowResRoot(): ScDPResultMember { return this.pRowResRoot; }
  GetColVisible(): number[] { return this.maColVisible; }
  GetColSorted(): number[] { return this.maColSorted; }
  GetRowVisible(): number[] { return this.maRowVisible; }
  GetRowSorted(): number[] { return this.maRowSorted; }
  AddColIndex(nVisible: number, nSorted: number): void {
    this.maColVisible[this.maColVisible.length - 1] = nVisible;
    this.maColVisible.push(-1);
    this.maColSorted[this.maColSorted.length - 1] = nSorted;
    this.maColSorted.push(-1);
  }
  AddRowIndex(nVisible: number, nSorted: number): void {
    this.maRowVisible[this.maRowVisible.length - 1] = nVisible;
    this.maRowVisible.push(-1);
    this.maRowSorted[this.maRowSorted.length - 1] = nSorted;
    this.maRowSorted.push(-1);
  }
  RemoveColIndex(): void {
    if (this.maColVisible.length >= 2) { this.maColVisible.pop(); this.maColVisible[this.maColVisible.length - 1] = -1; }
    if (this.maColSorted.length >= 2) { this.maColSorted.pop(); this.maColSorted[this.maColSorted.length - 1] = -1; }
  }
  RemoveRowIndex(): void {
    if (this.maRowVisible.length >= 2) { this.maRowVisible.pop(); this.maRowVisible[this.maRowVisible.length - 1] = -1; }
    if (this.maRowSorted.length >= 2) { this.maRowSorted.pop(); this.maRowSorted[this.maRowSorted.length - 1] = -1; }
  }
}

export class ScDPRelativePos {
  nBasePos: number; // simple count, without sort order applied
  nDirection: number;
  constructor(nBase: number, nDir: number) { this.nBasePos = nBase; this.nDirection = nDir; }
}

//  aggregated data
//! separate header file?

//  Possible values for the nCount member:
//  (greater than 0 counts the collected values)
export const SC_DPAGG_EMPTY = 0; // empty during data collection
export const SC_DPAGG_DATA_ERROR = -1; // error during data collection
export const SC_DPAGG_RESULT_EMPTY = -2; // empty result calculated
export const SC_DPAGG_RESULT_VALID = -3; // valid result calculated
export const SC_DPAGG_RESULT_ERROR = -4; // error in calculated result

export class ScDPAggData {
  private maWelford = new WelfordRunner();
  private fVal = 0.0;
  private fAux = 0.0;
  private nCount = SC_DPAGG_EMPTY;
  private pChild: ScDPAggData | null = null;
  private mSortedValues: number[] = [];

  Update(rNext: ScDPValue, eFunc: ScSubTotalFunc, rSubState: ScDPSubTotalState): void {
    if (this.nCount < 0) // error?
      return; // nothing more...

    if (rNext.meType === ScDPValue.Empty) return;

    if (rSubState.eColForce !== SUBTOTAL_FUNC_NONE && rSubState.eRowForce !== SUBTOTAL_FUNC_NONE && rSubState.eColForce !== rSubState.eRowForce) return;
    if (rSubState.eColForce !== SUBTOTAL_FUNC_NONE) eFunc = rSubState.eColForce;
    if (rSubState.eRowForce !== SUBTOTAL_FUNC_NONE) eFunc = rSubState.eRowForce;

    if (eFunc === SUBTOTAL_FUNC_NONE) return;

    if (eFunc !== SUBTOTAL_FUNC_CNT2) { // CNT2 counts everything, incl. strings and errors
      if (rNext.meType === ScDPValue.Error) {
        this.nCount = -1; // -1 for error (not for CNT2)
        return;
      }
      if (rNext.meType === ScDPValue.String) return; // ignore
    }

    ++this.nCount; // for all functions

    switch (eFunc) {
      case SUBTOTAL_FUNC_SUM:
      case SUBTOTAL_FUNC_AVE: {
        const r = SubTotal.SafePlus(this.fVal, rNext.mfValue);
        this.fVal = r.fVal;
        if (!r.bOk) this.nCount = -1; // -1 for error
        break;
      }
      case SUBTOTAL_FUNC_PROD:
        if (this.nCount === 1) // copy first value (fVal is initialized to 0)
          this.fVal = rNext.mfValue;
        else {
          const r = SubTotal.SafeMult(this.fVal, rNext.mfValue);
          this.fVal = r.fVal;
          if (!r.bOk) this.nCount = -1; // -1 for error
        }
        break;
      case SUBTOTAL_FUNC_CNT:
      case SUBTOTAL_FUNC_CNT2:
        // nothing more than incrementing nCount
        break;
      case SUBTOTAL_FUNC_MAX:
        if (this.nCount === 1 || rNext.mfValue > this.fVal) this.fVal = rNext.mfValue;
        break;
      case SUBTOTAL_FUNC_MIN:
        if (this.nCount === 1 || rNext.mfValue < this.fVal) this.fVal = rNext.mfValue;
        break;
      case SUBTOTAL_FUNC_STD:
      case SUBTOTAL_FUNC_STDP:
      case SUBTOTAL_FUNC_VAR:
      case SUBTOTAL_FUNC_VARP:
        this.maWelford.update(rNext.mfValue);
        break;
      case SUBTOTAL_FUNC_MED: {
        let i = this.mSortedValues.length;
        // std::upper_bound
        let lo = 0, hi = this.mSortedValues.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (rNext.mfValue < this.mSortedValues[m]!) hi = m; else lo = m + 1; }
        i = lo;
        this.mSortedValues.splice(i, 0, rNext.mfValue);
        break;
      }
      default:
    }
  }

  Calculate(eFunc: ScSubTotalFunc, rSubState: ScDPSubTotalState): void {
    // calculate the original result
    // (without reference value, used as the basis for reference value calculation)

    // called several times at the cross-section of several subtotals - don't calculate twice then
    if (this.IsCalculated()) return;

    if (rSubState.eColForce !== SUBTOTAL_FUNC_NONE) eFunc = rSubState.eColForce;
    if (rSubState.eRowForce !== SUBTOTAL_FUNC_NONE) eFunc = rSubState.eRowForce;

    if (eFunc === SUBTOTAL_FUNC_NONE) { // this happens when there is no data dimension
      this.nCount = SC_DPAGG_RESULT_EMPTY; // make sure there's a valid state for HasData etc.
      return;
    }

    //  check the error conditions for the selected function

    let bError = false;
    switch (eFunc) {
      case SUBTOTAL_FUNC_SUM:
      case SUBTOTAL_FUNC_PROD:
      case SUBTOTAL_FUNC_CNT:
      case SUBTOTAL_FUNC_CNT2:
        bError = this.nCount < 0; // only real errors
        break;
      case SUBTOTAL_FUNC_AVE:
      case SUBTOTAL_FUNC_MED:
      case SUBTOTAL_FUNC_MAX:
      case SUBTOTAL_FUNC_MIN:
        bError = this.nCount <= 0; // no data is an error
        break;
      case SUBTOTAL_FUNC_STDP:
      case SUBTOTAL_FUNC_VARP:
        bError = this.nCount <= 0; // no data is an error
        break;
      case SUBTOTAL_FUNC_STD:
      case SUBTOTAL_FUNC_VAR:
        bError = this.nCount < 2; // need at least 2 values
        break;
      default:
    }

    //  calculate the selected function

    let fResult = 0.0;
    if (!bError) {
      switch (eFunc) {
        case SUBTOTAL_FUNC_MAX:
        case SUBTOTAL_FUNC_MIN:
        case SUBTOTAL_FUNC_SUM:
        case SUBTOTAL_FUNC_PROD:
          // different error conditions are handled above
          fResult = this.fVal;
          break;
        case SUBTOTAL_FUNC_CNT:
        case SUBTOTAL_FUNC_CNT2:
          fResult = this.nCount;
          break;
        case SUBTOTAL_FUNC_AVE:
          if (this.nCount > 0) fResult = this.fVal / this.nCount;
          break;
        case SUBTOTAL_FUNC_STD:
          if (this.nCount >= 2) {
            fResult = this.maWelford.getVarianceSample();
            if (fResult < 0.0) bError = true;
            else fResult = Math.sqrt(fResult);
          }
          break;
        case SUBTOTAL_FUNC_VAR:
          if (this.nCount >= 2) fResult = this.maWelford.getVarianceSample();
          break;
        case SUBTOTAL_FUNC_STDP:
          if (this.nCount > 0) {
            fResult = this.maWelford.getVariancePopulation();
            if (fResult < 0.0) bError = true;
            else fResult = Math.sqrt(fResult);
          }
          break;
        case SUBTOTAL_FUNC_VARP:
          if (this.nCount > 0) fResult = this.maWelford.getVariancePopulation();
          break;
        case SUBTOTAL_FUNC_MED: {
          const nSize = this.mSortedValues.length;
          if (nSize > 0) {
            if ((nSize % 2) === 1) fResult = this.mSortedValues[Math.trunc(nSize / 2)]!;
            else fResult = (this.mSortedValues[nSize / 2 - 1]! + this.mSortedValues[nSize / 2]!) / 2.0;
          }
          break;
        }
        default:
      }
    }

    const bEmpty = this.nCount === 0; // no data

    //  store the result
    //  Empty is checked first, so empty results are shown empty even for "average" etc.
    //  If these results should be treated as errors in reference value calculations,
    //  a separate state value (EMPTY_ERROR) is needed.
    //  Now, for compatibility, empty "average" results are counted as 0.

    if (bEmpty) this.nCount = SC_DPAGG_RESULT_EMPTY;
    else if (bError) this.nCount = SC_DPAGG_RESULT_ERROR;
    else this.nCount = SC_DPAGG_RESULT_VALID;

    if (bEmpty || bError) fResult = 0.0; // default, in case the state is later modified

    this.fVal = fResult; // used directly from now on
    this.fAux = 0.0; // used for running total or original result of reference value
  }

  IsCalculated(): boolean { return this.nCount <= SC_DPAGG_RESULT_EMPTY; }
  GetResult(): number { return this.fVal; } // use calculated value
  HasError(): boolean { return this.nCount === SC_DPAGG_RESULT_ERROR; }
  HasData(): boolean { return this.nCount !== SC_DPAGG_RESULT_EMPTY; } // values or error
  SetResult(fNew: number): void { this.fVal = fNew; } // don't reset error flag
  SetError(): void { this.nCount = SC_DPAGG_RESULT_ERROR; }
  SetEmpty(bSet: boolean): void { this.nCount = bSet ? SC_DPAGG_RESULT_EMPTY : SC_DPAGG_RESULT_VALID; }
  GetAuxiliary(): number { return this.fAux; }
  SetAuxiliary(fNew: number): void { this.fAux = fNew; }
  /** also deletes children */
  Reset(): void {
    this.maWelford = new WelfordRunner();
    this.fVal = 0.0;
    this.fAux = 0.0;
    this.nCount = SC_DPAGG_EMPTY;
    this.pChild = null;
    this.mSortedValues = [];
  }
  GetExistingChild(): ScDPAggData | null { return this.pChild; }
  GetChild(): ScDPAggData {
    if (!this.pChild) this.pChild = new ScDPAggData();
    return this.pChild;
  }
}

function lcl_GetChildTotal(pFirst: ScDPAggData, nMeasure: number): ScDPAggData {
  let pAgg = pFirst;
  const nSkip = nMeasure;
  // subtotal settings are ignored - column/row totals exist once per measure
  for (let nPos = 0; nPos < nSkip; nPos++) pAgg = pAgg.GetChild(); // column total is constructed empty - children need to be created
  if (!pAgg.IsCalculated()) {
    // for first use, simulate an empty calculation (empty result is 0.0)
    const aEmptyState = new ScDPSubTotalState();
    pAgg.Calculate(SUBTOTAL_FUNC_SUM, aEmptyState);
  }
  return pAgg;
}

/** Row and grand total state, passed down (column total is at result member). */
export class ScDPRowTotals {
  private readonly aRowTotal = new ScDPAggData();
  private readonly aGrandTotal = new ScDPAggData();
  private bIsInColRoot = false;
  GetRowTotal(nMeasure: number): ScDPAggData { return lcl_GetChildTotal(this.aRowTotal, nMeasure); }
  GetGrandTotal(nMeasure: number): ScDPAggData { return lcl_GetChildTotal(this.aGrandTotal, nMeasure); }
  IsInColRoot(): boolean { return this.bIsInColRoot; }
  SetInColRoot(bSet: boolean): void { this.bIsInColRoot = bSet; }
}

function lcl_GetForceFunc(pLevel: ScDPLevel | null, nFuncNo: number): ScSubTotalFunc {
  let eRet: ScSubTotalFunc = SUBTOTAL_FUNC_NONE;
  if (pLevel) {
    //TODO: direct access via ScDPLevel
    const aSeq = pLevel.getSubTotals();
    const nSequence = aSeq.length;
    if (nSequence && aSeq[0] !== ScGeneralFunction.AUTO) {
      // For manual subtotals, "automatic" is added as first function.
      // ScDPResultMember::GetSubTotalCount adds to the count, here NONE has to be
      // returned as the first function then.
      --nFuncNo; // keep NONE for first (check below), move the other entries
    }
    if (nFuncNo >= 0 && nFuncNo < nSequence) {
      const eUser = aSeq[nFuncNo] as ScGeneralFunction;
      if (eUser !== ScGeneralFunction.AUTO) eRet = ScDPUtil.toSubTotalFunc(eUser);
    }
  }
  return eRet;
}

export const SC_DPMEASURE_ALL = -1;
export const SC_DPMEASURE_ANY = -2;

export class ScDPParentDimData {
  readonly mnOrder: SCROW; //! Ref
  readonly mpParentDim: ScDPDimension | null; //! Ref
  readonly mpParentLevel: ScDPLevel | null; //! Ref
  readonly mpMemberDesc: ScDPMember | null; //! Ref
  constructor(nIndex = -1, pDim: ScDPDimension | null = null, pLev: ScDPLevel | null = null, pMember: ScDPMember | null = null) {
    this.mnOrder = nIndex;
    this.mpParentDim = pDim;
    this.mpParentLevel = pLev;
    this.mpMemberDesc = pMember;
  }
}

export class ResultMembers {
  private readonly maMemberHash = new Map<SCROW, ScDPParentDimData>();
  private mbHasHideDetailsMember = false;
  FindMember(nIndex: SCROW): ScDPParentDimData | null {
    const aRes = this.maMemberHash.get(nIndex);
    if (aRes) {
      if (aRes.mpMemberDesc && aRes.mpMemberDesc.GetItemDataId() === nIndex) return aRes;
    }
    return null;
  }
  InsertMember(rNew: ScDPParentDimData): void {
    if (!rNew.mpMemberDesc!.getShowDetails()) this.mbHasHideDetailsMember = true;
    const nId = rNew.mpMemberDesc!.GetItemDataId();
    if (!this.maMemberHash.has(nId)) this.maMemberHash.set(nId, rNew);
  }
  IsHasHideDetailsMembers(): boolean { return this.mbHasHideDetailsMember; }
  SetHasHideDetailsMembers(b: boolean): void { this.mbHasHideDetailsMember = b; }
}

export class LateInitParams {
  private readonly mppDim: ScDPDimension[];
  private readonly mppLev: ScDPLevel[];
  private readonly mbRow: boolean;
  private mbInitChild = true;
  private mbAllChildren = false;
  constructor(ppDim: ScDPDimension[], ppLev: ScDPLevel[], bRow: boolean) {
    this.mppDim = ppDim;
    this.mppLev = ppLev;
    this.mbRow = bRow;
  }
  SetInitChild(b: boolean): void { this.mbInitChild = b; }
  SetInitAllChildren(b: boolean): void { this.mbAllChildren = b; }
  GetDim(nPos: number): ScDPDimension { return this.mppDim[nPos]!; }
  GetLevel(nPos: number): ScDPLevel { return this.mppLev[nPos]!; }
  GetInitChild(): boolean { return this.mbInitChild; }
  GetInitAllChild(): boolean { return this.mbAllChildren; }
  IsRow(): boolean { return this.mbRow; }
  IsEnd(nPos: number): boolean { return nPos >= this.mppDim.length; }
}

/** The term 'measure' here roughly equals "data dimension" ? */
export class ScDPResultData {
  private readonly mrSource: ScDPSource;
  //! keep things like measure lists here
  private maMeasureFuncs: ScSubTotalFunc[] = [];
  private maMeasureRefs: DataPilotFieldReference[] = [];
  private maMeasureRefOrients: DataPilotFieldOrientation[] = [];
  private maMeasureNames: string[] = [];
  //! add "displayed values" settings
  private bLateInit = false;
  private bDataAtCol = false;
  private bDataAtRow = false;
  private readonly maDimMembers: (ResultMembers | undefined)[] = [];

  constructor(rSrc: ScDPSource) { this.mrSource = rSrc; }

  SetMeasureData(rFunctions: ScSubTotalFunc[], rRefs: DataPilotFieldReference[], rRefOrient: DataPilotFieldOrientation[], rNames: string[]): void {
    // We need to have at least one measure data at all times.
    this.maMeasureFuncs = rFunctions;
    if (!this.maMeasureFuncs.length) this.maMeasureFuncs.push(SUBTOTAL_FUNC_NONE);
    this.maMeasureRefs = rRefs;
    if (!this.maMeasureRefs.length) this.maMeasureRefs.push(newDataPilotFieldReference()); // default ctor is ok.
    this.maMeasureRefOrients = rRefOrient;
    if (!this.maMeasureRefOrients.length) this.maMeasureRefOrients.push(DataPilotFieldOrientation.HIDDEN);
    this.maMeasureNames = rNames;
    if (!this.maMeasureNames.length) this.maMeasureNames.push(STR_EMPTYDATA);
  }

  SetDataLayoutOrientation(nOrient: DataPilotFieldOrientation): void {
    this.bDataAtCol = nOrient === DataPilotFieldOrientation.COLUMN;
    this.bDataAtRow = nOrient === DataPilotFieldOrientation.ROW;
  }

  SetLateInit(bSet: boolean): void { this.bLateInit = bSet; }

  GetMeasureCount(): number { return this.maMeasureFuncs.length; }

  GetColStartMeasure(): number {
    if (this.maMeasureFuncs.length === 1) return 0;
    return this.bDataAtCol ? SC_DPMEASURE_ALL : SC_DPMEASURE_ANY;
  }

  GetRowStartMeasure(): number {
    if (this.maMeasureFuncs.length === 1) return 0;
    return this.bDataAtRow ? SC_DPMEASURE_ALL : SC_DPMEASURE_ANY;
  }

  GetMeasureFunction(nMeasure: number): ScSubTotalFunc { return this.maMeasureFuncs[nMeasure]!; }
  GetMeasureRefVal(nMeasure: number): DataPilotFieldReference { return this.maMeasureRefs[nMeasure]!; }
  GetMeasureRefOrient(nMeasure: number): DataPilotFieldOrientation { return this.maMeasureRefOrients[nMeasure]!; }

  /** rbTotalResult is set when the result is the plain "Result" string. */
  GetMeasureString(nMeasure: number, bForce: boolean, eForceFunc: ScSubTotalFunc, rbTotalResult?: { value: boolean }): string {
    //  with bForce==true, return function instead of "result" for single measure
    //  with eForceFunc != SUBTOTAL_FUNC_NONE, always use eForceFunc
    if (rbTotalResult) rbTotalResult.value = false;
    if (nMeasure < 0 || (this.maMeasureFuncs.length === 1 && !bForce && eForceFunc === SUBTOTAL_FUNC_NONE)) {
      //  for user-specified subtotal function with all measures,
      //  display only function name
      if (eForceFunc !== SUBTOTAL_FUNC_NONE) return aFuncStrIds[eForceFunc]!;
      if (rbTotalResult) rbTotalResult.value = true;
      return STR_TABLE_ERGEBNIS;
    }
    const pDataDim = this.mrSource.GetDataDimension(nMeasure);
    if (pDataDim) {
      const pLayoutName = pDataDim.GetLayoutName();
      if (pLayoutName !== null) return pLayoutName;
    }
    const eFunc = eForceFunc === SUBTOTAL_FUNC_NONE ? this.GetMeasureFunction(nMeasure) : eForceFunc;
    return ScDPUtil.getDisplayedMeasureName(this.maMeasureNames[nMeasure]!, eFunc);
  }

  GetMeasureDimensionName(nMeasure: number): string {
    if (nMeasure < 0) return '***';
    return this.mrSource.GetDataDimName(nMeasure);
  }

  IsLateInit(): boolean { return this.bLateInit; }

  GetCountForMeasure(nMeas: number): number { return nMeas === SC_DPMEASURE_ALL ? this.maMeasureFuncs.length : 1; }

  IsBaseForGroup(nDim: number): boolean { return this.mrSource.GetData().IsBaseForGroup(nDim); } // any group
  GetGroupBase(nGroupDim: number): number { return this.mrSource.GetData().GetGroupBase(nGroupDim); }
  IsNumOrDateGroup(nDim: number): boolean { return this.mrSource.GetData().IsNumOrDateGroup(nDim); }

  IsInGroup(nGroupDataId: SCROW, nGroupIndex: number, rBaseData: ScDPItemData, nBaseIndex: number): boolean {
    const pGroupData = this.mrSource.GetItemDataById(nGroupIndex, nGroupDataId);
    if (pGroupData) return this.mrSource.GetData().IsInGroup(pGroupData, nGroupIndex, rBaseData, nBaseIndex);
    return false;
  }

  HasCommonElement(nFirstDataId: SCROW, nFirstIndex: number, rSecondData: ScDPItemData, nSecondIndex: number): boolean {
    const pFirstData = this.mrSource.GetItemDataById(nFirstIndex, nFirstDataId);
    if (pFirstData) return this.mrSource.GetData().HasCommonElement(pFirstData, nFirstIndex, rSecondData, nSecondIndex);
    return false;
  }

  GetDimResultMembers(nDim: number, pDim: ScDPDimension, pLevel: ScDPLevel): ResultMembers {
    const pExisting = this.maDimMembers[nDim];
    if (pExisting) return pExisting;

    const pResultMembers = new ResultMembers();
    // global order is used to initialize aMembers, so it doesn't have to be looked at later
    const rGlobalOrder = pLevel.GetGlobalOrder();

    const pMembers = pLevel.GetMembersObject();
    const nMembCount = pMembers.getCount();
    for (let i = 0; i < nMembCount; ++i) {
      const nSorted = !rGlobalOrder.length ? i : rGlobalOrder[i]!;
      const pMember = pMembers.getByIndex(nSorted)!;
      if (!pResultMembers.FindMember(pMember.GetItemDataId())) {
        const aNew = new ScDPParentDimData(i, pDim, pLevel, pMember);
        pResultMembers.InsertMember(aNew);
      }
    }

    this.maDimMembers[nDim] = pResultMembers;
    return pResultMembers;
  }

  GetSource(): ScDPSource { return this.mrSource; }
}

/** Parse subtotal string and replace all occurrences of '?' with the caption string. Do ensure
    that escaped characters are not translated. */
function lcl_parseSubtotalName(rSubStr: string, rCaption: string): string {
  let aNewStr = '';
  const n = rSubStr.length;
  let bEscaped = false;
  for (let i = 0; i < n; ++i) {
    const c = rSubStr[i]!;
    if (!bEscaped && c === '\\') {
      bEscaped = true;
      continue;
    }
    if (!bEscaped && c === '?') aNewStr += rCaption;
    else aNewStr += c;
    bEscaped = false;
  }
  return aNewStr;
}

/** The member results of the levels: one array per level. A sub-array (pSequences + n upstream)
    is pSequences.slice(n), sharing the level arrays. */
export type MemberResultSequences = MemberResult[][];

export class ScDPResultMember {
  private readonly pResultData: ScDPResultData;
  private readonly aParentDimData: ScDPParentDimData;
  private pChildDimension: ScDPResultDimension | null = null;
  private pDataRoot: ScDPDataMember | null = null;
  private bHasElements = false;
  private readonly bForceSubTotal: boolean;
  private bHasHiddenDetails = false;
  private bInitialized = false;
  private bAutoHidden = false;
  private readonly aColTotal = new ScDPAggData(); // to store column totals
  private nMemberStep = 1; // step to show details

  /** ScDPResultMember(pData, rParentDimData) and ScDPResultMember(pData, bForceSub) */
  constructor(pData: ScDPResultData, rParentDimData: ScDPParentDimData | boolean) {
    this.pResultData = pData;
    if (typeof rParentDimData === 'boolean') {
      this.aParentDimData = new ScDPParentDimData();
      this.bForceSubTotal = rParentDimData;
    } else {
      this.aParentDimData = rParentDimData;
      this.bForceSubTotal = false;
    }
  }

  GetName(): string {
    const pMemberDesc = this.GetDPMember();
    if (pMemberDesc) return pMemberDesc.GetNameStr(false);
    return STR_PIVOT_TOTAL; // root member
  }

  GetDisplayName(bLocaleIndependent: boolean): string {
    const pDPMember = this.GetDPMember();
    if (!pDPMember) return '';
    const aItem = pDPMember.FillItemData();
    if (this.aParentDimData.mpParentDim) {
      const nDim = this.aParentDimData.mpParentDim.GetDimension();
      return this.pResultData.GetSource().GetData().GetFormattedString(nDim, aItem, bLocaleIndependent);
    }
    return aItem.GetString();
  }

  FillItemData(): ScDPItemData {
    const pMemberDesc = this.GetDPMember();
    if (pMemberDesc) return pMemberDesc.FillItemData();
    return new ScDPItemData(STR_PIVOT_TOTAL); // root member
  }

  IsNamedItem(nIndex: SCROW): boolean {
    //TODO: store ScDPMember pointer instead of ScDPMember ???
    const pMemberDesc = this.GetDPMember();
    if (pMemberDesc) return pMemberDesc.IsNamedItem(nIndex);
    return false;
  }

  IsValidEntry(aMembers: SCROW[]): boolean {
    if (!this.IsValid()) return false;
    const pChildDim = this.GetChildDimension();
    if (pChildDim) {
      if (aMembers.length < 2) return false;
      return pChildDim.IsValidEntry(aMembers.slice(1));
    }
    return true;
  }

  InitFrom(ppDim: ScDPDimension[], ppLev: ScDPLevel[], nPos: number, rInitState: ScDPInitState, bInitChild = true): void {
    //  with LateInit, initialize only those members that have data
    if (this.pResultData.IsLateInit()) return;

    this.bInitialized = true;

    if (nPos >= ppDim.length) return;

    //  skip child dimension if details are not shown
    if (this.GetDPMember() && !this.GetDPMember()!.getShowDetails()) {
      // Show DataLayout dimension
      this.nMemberStep = 1;
      while (nPos < ppDim.length) {
        if (ppDim[nPos]!.getIsDataLayoutDimension()) {
          if (!this.pChildDimension) this.pChildDimension = new ScDPResultDimension(this.pResultData);
          this.pChildDimension.InitFrom(ppDim, ppLev, nPos, rInitState, false);
          return;
        } else { //find next dim
          nPos++;
          this.nMemberStep++;
        }
      }
      this.bHasHiddenDetails = true; // only if there is a next dimension
      return;
    }

    if (bInitChild) {
      this.pChildDimension = new ScDPResultDimension(this.pResultData);
      this.pChildDimension.InitFrom(ppDim, ppLev, nPos, rInitState);
    }
  }

  LateInitFrom(rParams: LateInitParams, pItemData: SCROW[], nPos: number, rInitState: ScDPInitState): void {
    //  without LateInit, everything has already been initialized
    if (!this.pResultData.IsLateInit()) return;

    this.bInitialized = true;

    if (rParams.IsEnd(nPos) /*nPos >= ppDim.size()*/)
      // No next dimension.  Bail out.
      return;

    //  skip child dimension if details are not shown
    if (this.GetDPMember() && !this.GetDPMember()!.getShowDetails()) {
      // Show DataLayout dimension
      this.nMemberStep = 1;
      while (!rParams.IsEnd(nPos)) {
        if (rParams.GetDim(nPos).getIsDataLayoutDimension()) {
          if (!this.pChildDimension) this.pChildDimension = new ScDPResultDimension(this.pResultData);

          // #i111462# reset InitChild flag only for this child dimension's LateInitFrom call,
          // not for following members of parent dimensions
          const bWasInitChild = rParams.GetInitChild();
          rParams.SetInitChild(false);
          this.pChildDimension.LateInitFrom(rParams, pItemData, nPos, rInitState);
          rParams.SetInitChild(bWasInitChild);
          return;
        } else { //find next dim
          nPos++;
          this.nMemberStep++;
        }
      }
      this.bHasHiddenDetails = true; // only if there is a next dimension
      return;
    }

    //  LateInitFrom is called several times...
    if (rParams.GetInitChild()) {
      if (!this.pChildDimension) this.pChildDimension = new ScDPResultDimension(this.pResultData);
      this.pChildDimension.LateInitFrom(rParams, pItemData, nPos, rInitState);
    }
  }

  IsSubTotalInTitle(nMeasure: number): boolean {
    let bRet = false;
    const pParentLevel = this.GetParentLevel();
    if (this.pChildDimension && pParentLevel && pParentLevel.IsOutlineLayout() && pParentLevel.IsSubtotalsAtTop()) {
      const r = this.GetSubTotalCountEx();
      let nSubTotals = r.nCount - r.nUserSubStart; // visible count
      if (nSubTotals) {
        if (nMeasure === SC_DPMEASURE_ALL) nSubTotals *= this.pResultData.GetMeasureCount(); // number of subtotals that will be inserted

        // only a single subtotal row will be shown in the outline title row
        if (nSubTotals === 1) bRet = true;
      }
    }
    return bRet;
  }

  GetSize(nMeasure: number): number {
    if (!this.IsVisible()) return 0;
    const pParentLevel = this.GetParentLevel();
    let nExtraSpace = 0;
    if (pParentLevel && pParentLevel.IsAddEmpty()) ++nExtraSpace;

    if (this.pChildDimension) {
      //  outline layout takes up an extra row for the title only if subtotals aren't shown in that row
      if (pParentLevel && pParentLevel.IsOutlineLayout() && !this.IsSubTotalInTitle(nMeasure)) ++nExtraSpace;

      let nSize = this.pChildDimension.GetSize(nMeasure);
      const r = this.GetSubTotalCountEx();
      const nUserSubCount = r.nCount - r.nUserSubStart; // for output size, use visible count
      if (nUserSubCount) {
        if (nMeasure === SC_DPMEASURE_ALL) nSize += this.pResultData.GetMeasureCount() * nUserSubCount;
        else nSize += nUserSubCount;
      }
      return nSize + nExtraSpace;
    }
    if (nMeasure === SC_DPMEASURE_ALL) return this.pResultData.GetMeasureCount() + nExtraSpace;
    return 1 + nExtraSpace;
  }

  IsVisible(): boolean {
    if (!this.bInitialized) return false;
    if (!this.IsValid()) return false;
    if (this.bHasElements) return true;

    //  not initialized -> shouldn't be there at all
    //  (allocated only to preserve ordering)
    const pParentLevel = this.GetParentLevel();
    return !!pParentLevel && pParentLevel.getShowEmpty();
  }

  IsValid(): boolean {
    //  non-Valid members are left out of calculation

    //  was member set no invisible at the DataPilotSource?
    const pMemberDesc = this.GetDPMember();
    if (pMemberDesc && !pMemberDesc.isVisible()) return false;
    if (this.bAutoHidden) return false;
    return true;
  }

  HasHiddenDetails(): boolean { return this.bHasHiddenDetails; }

  GetSubTotalCount(): number { return this.GetSubTotalCountEx().nCount; }

  /** GetSubTotalCount(&nUserSubStart) */
  GetSubTotalCountEx(): { nCount: number; nUserSubStart: number } {
    let nUserSubStart = 0; // default
    const pParentLevel = this.GetParentLevel();

    if (this.bForceSubTotal) // set if needed for root members
      return { nCount: 1, nUserSubStart }; // grand total is always "automatic"
    else if (pParentLevel) {
      //TODO: direct access via ScDPLevel
      const aSeq = pParentLevel.getSubTotals();
      let nSequence = aSeq.length;
      if (nSequence && aSeq[0] !== ScGeneralFunction.AUTO) {
        // For manual subtotals, always add "automatic" as first function
        // (used for calculation, but not for display, needed for sorting, see lcl_GetForceFunc)
        ++nSequence;
        nUserSubStart = 1; // visible subtotals start at 1
      }
      return { nCount: nSequence, nUserSubStart };
    }
    return { nCount: 0, nUserSubStart };
  }

  SetHasElements(): void { this.bHasElements = true; }
  SetAutoHidden(): void { this.bAutoHidden = true; }

  ProcessData(aChildMembers: SCROW[], pDataDim: ScDPResultDimension | null, aDataMembers: SCROW[], aValues: ScDPValue[]): void {
    this.SetHasElements();

    if (this.pChildDimension) this.pChildDimension.ProcessData(aChildMembers, pDataDim, aDataMembers, aValues);

    if (!this.pDataRoot) {
      this.pDataRoot = new ScDPDataMember(this.pResultData, null);
      if (pDataDim) this.pDataRoot.InitFrom(pDataDim); // recursive
    }

    const aSubState = new ScDPSubTotalState(); // initial state

    let nUserSubCount = this.GetSubTotalCount();

    // Calculate at least automatic if no subtotals are selected,
    // show only own values if there's no child dimension (innermost).
    if (!nUserSubCount || !this.pChildDimension) nUserSubCount = 1;

    const pParentLevel = this.GetParentLevel();

    for (let nUserPos = 0; nUserPos < nUserSubCount; nUserPos++) { // including hidden "automatic"
      // #i68338# if nUserSubCount is 1 (automatic only), don't set nRowSubTotalFunc
      if (this.pChildDimension && nUserSubCount > 1) {
        aSubState.nRowSubTotalFunc = nUserPos;
        aSubState.eRowForce = lcl_GetForceFunc(pParentLevel, nUserPos);
      }
      this.pDataRoot.ProcessData(aDataMembers, aValues, aSubState);
    }
  }

  FillMemberResults(pSequences: MemberResultSequences, rPos: { value: number }, nMeasure: number, bRoot: boolean, pMemberName: string | null, pMemberCaption: string | null): void {
    //  IsVisible() test is in ScDPResultDimension::FillMemberResults
    //  (not on data layout dimension)

    if (!pSequences[0]?.length)
      // empty sequence.  Bail out.
      return;

    const nSize = this.GetSize(nMeasure);
    const pArray = pSequences[0];

    let bIsNumeric = false;
    let fValue = NaN;
    let aName: string;
    if (pMemberName !== null) { // if pMemberName != NULL, use instead of real member name
      aName = pMemberName;
    } else {
      const aItemData = this.FillItemData();
      if (this.aParentDimData.mpParentDim) {
        const nDim = this.aParentDimData.mpParentDim.GetDimension();
        aName = this.pResultData.GetSource().GetData().GetFormattedString(nDim, aItemData, false);
      } else {
        let nDim = -1;
        const pMem = this.GetDPMember();
        if (pMem) nDim = pMem.GetDim();
        aName = this.pResultData.GetSource().GetData().GetFormattedString(nDim, aItemData, false);
      }

      const eType = aItemData.GetType();
      bIsNumeric = eType === ScDPItemData.Value || eType === ScDPItemData.GroupValue;
      // IsValue() is not identical to bIsNumeric, i.e.
      // ScDPItemData::GroupValue is excluded and not stored in the double,
      // so even if the item is numeric the Value may be NaN.
      if (aItemData.IsValue()) fValue = aItemData.GetValue();
    }

    const pParentDim = this.GetParentDim();
    if (bIsNumeric && pParentDim && this.pResultData.IsNumOrDateGroup(pParentDim.GetDimension())) {
      // Numeric group dimensions use numeric entries for proper sorting,
      // but the group titles must be output as text.
      bIsNumeric = false;
    }

    let aCaption = aName;
    const pMemberDesc = this.GetDPMember();
    if (pMemberDesc) {
      const pLayoutName = pMemberDesc.GetLayoutName();
      if (pLayoutName !== null) {
        aCaption = pLayoutName;
        bIsNumeric = false; // layout name is always non-numeric.
      }
    }

    if (pMemberCaption !== null) // use pMemberCaption if != NULL
      aCaption = pMemberCaption;
    if (!aCaption) aCaption = STR_EMPTYDATA;

    if (bIsNumeric) pArray[rPos.value]!.Flags |= MemberResultFlags.NUMERIC;
    else pArray[rPos.value]!.Flags &= ~MemberResultFlags.NUMERIC;

    const pParentLevel = this.GetParentLevel();
    if (nSize && !bRoot) { // root is overwritten by first dimension
      pArray[rPos.value]!.Name = aName;
      pArray[rPos.value]!.Caption = aCaption;
      pArray[rPos.value]!.Flags |= MemberResultFlags.HASMEMBER;
      pArray[rPos.value]!.Value = fValue;

      //  set "continue" flag (removed for subtotals later)
      for (let i = 1; i < nSize; i++) {
        pArray[rPos.value + i]!.Flags |= MemberResultFlags.CONTINUE;
        // tdf#113002 - Add numeric flag to recurring data fields
        if (bIsNumeric) pArray[rPos.value + i]!.Flags |= MemberResultFlags.NUMERIC;
      }

      if (pParentLevel && pParentLevel.getRepeatItemLabels()) {
        let nSizeNonEmpty = nSize;
        if (pParentLevel.IsAddEmpty()) --nSizeNonEmpty;
        for (let i = 1; i < nSizeNonEmpty; i++) {
          pArray[rPos.value + i]!.Name = aName;
          pArray[rPos.value + i]!.Caption = aCaption;
          pArray[rPos.value + i]!.Flags |= MemberResultFlags.HASMEMBER;
          pArray[rPos.value + i]!.Value = fValue;
        }
      }
    }

    let nExtraSpace = 0;
    if (pParentLevel && pParentLevel.IsAddEmpty()) ++nExtraSpace;

    let bTitleLine = false;
    if (pParentLevel && pParentLevel.IsOutlineLayout()) bTitleLine = true;

    // if the subtotals are shown at the top (title row) in outline layout,
    // no extra row for the subtotals is needed
    const bSubTotalInTitle = this.IsSubTotalInTitle(nMeasure);

    const bHasChild = this.pChildDimension !== null;
    if (bHasChild) {
      if (bTitleLine) // in tabular layout the title is on a separate row
        ++rPos.value; // -> fill child dimension one row below

      if (bRoot) // same sequence for root member
        this.pChildDimension!.FillMemberResults(pSequences, rPos.value, nMeasure);
      else this.pChildDimension!.FillMemberResults(pSequences.slice(this.nMemberStep /*1*/), rPos.value, nMeasure);

      if (bTitleLine) // title row is included in GetSize, so the following
        --rPos.value; // positions are calculated with the normal values
    }

    rPos.value += nSize;

    const { nCount: nUserSubCount, nUserSubStart } = this.GetSubTotalCountEx();
    if (!nUserSubCount || !this.pChildDimension || bSubTotalInTitle) return;

    let nMemberMeasure = nMeasure;
    const nSubSize = this.pResultData.GetCountForMeasure(nMeasure);

    rPos.value -= nSubSize * (nUserSubCount - nUserSubStart); // GetSize includes space for SubTotal
    rPos.value -= nExtraSpace; // GetSize includes the empty line

    for (let nUserPos = nUserSubStart; nUserPos < nUserSubCount; nUserPos++) {
      for (let nSubCount = 0; nSubCount < nSubSize; nSubCount++) {
        if (nMeasure === SC_DPMEASURE_ALL) nMemberMeasure = nSubCount;

        let eForce: ScSubTotalFunc = SUBTOTAL_FUNC_NONE;
        if (bHasChild) eForce = lcl_GetForceFunc(pParentLevel, nUserPos);

        const bTotalResult = { value: false };
        let aSubStr = aCaption + ' ' + this.pResultData.GetMeasureString(nMemberMeasure, false, eForce, bTotalResult);

        if (bTotalResult.value) {
          if (pMemberDesc) {
            // single data field layout.
            const pSubtotalName = pParentDim!.GetSubtotalName();
            if (pSubtotalName !== null) aSubStr = lcl_parseSubtotalName(pSubtotalName, aCaption);
            pArray[rPos.value]!.Flags &= ~MemberResultFlags.GRANDTOTAL;
          } else {
            // root member - subtotal (grand total?) for multi-data field layout.
            const pGrandTotalName = this.pResultData.GetSource().GetGrandTotalName();
            if (pGrandTotalName !== null) aSubStr = pGrandTotalName;
            pArray[rPos.value]!.Flags |= MemberResultFlags.GRANDTOTAL;
          }
        }

        fValue = NaN; /* TODO: any numeric value to obtain? */
        pArray[rPos.value]!.Name = aName;
        pArray[rPos.value]!.Caption = aSubStr;
        pArray[rPos.value]!.Flags = (pArray[rPos.value]!.Flags | (MemberResultFlags.HASMEMBER | MemberResultFlags.SUBTOTAL)) & ~MemberResultFlags.CONTINUE;
        pArray[rPos.value]!.Value = fValue;

        if (nMeasure === SC_DPMEASURE_ALL) {
          //  data layout dimension is (direct/indirect) child of this.
          //  data layout dimension must have name for all entries.
          let nLayoutSeq = 0;
          if (!bRoot) ++nLayoutSeq;
          let pLayoutDim: ScDPResultDimension | null = this.pChildDimension;
          while (pLayoutDim && !pLayoutDim.IsDataLayout()) {
            pLayoutDim = pLayoutDim.GetFirstChildDimension();
            ++nLayoutSeq;
          }
          if (pLayoutDim) {
            const pLayoutArray = pSequences[nLayoutSeq]!;
            pLayoutArray[rPos.value]!.Name = this.pResultData.GetMeasureDimensionName(nMemberMeasure);
          }
        }

        rPos.value += 1;
      }
    }

    rPos.value += nExtraSpace; // add again (subtracted above)
  }

  FillDataResults(pRefMember: ScDPResultMember, rFilterCxt: ScDPResultFilterContext, rSequence: DataResult[][], nMeasure: number): void {
    let pFilterStack: FilterStack | null = null;
    const pDPMember = this.GetDPMember();
    if (pDPMember) {
      // Root result has no corresponding DP member. Only non-root results
      // have one.
      pFilterStack = new FilterStack(rFilterCxt.maFilters);
      pFilterStack.pushDimValue(this.GetDisplayName(false), this.GetDisplayName(true));
    }

    //  IsVisible() test is in ScDPResultDimension::FillDataResults
    //  (not on data layout dimension)
    const pParentLevel = this.GetParentLevel();
    const nStartRow = rFilterCxt.mnRow;

    let nExtraSpace = 0;
    if (pParentLevel && pParentLevel.IsAddEmpty()) ++nExtraSpace;

    let bTitleLine = false;
    if (pParentLevel && pParentLevel.IsOutlineLayout()) bTitleLine = true;

    const bSubTotalInTitle = this.IsSubTotalInTitle(nMeasure);

    const bHasChild = this.pChildDimension !== null;
    if (bHasChild) {
      if (bTitleLine) // in tabular layout the title is on a separate row
        ++rFilterCxt.mnRow; // -> fill child dimension one row below

      const nOldRow = rFilterCxt.mnRow;
      this.pChildDimension!.FillDataResults(pRefMember, rFilterCxt, rSequence, nMeasure);
      rFilterCxt.mnRow = nOldRow; // Revert to the original row before the call.

      rFilterCxt.mnRow += this.GetSize(nMeasure);

      if (bTitleLine) // title row is included in GetSize, so the following
        --rFilterCxt.mnRow; // positions are calculated with the normal values
    }

    let { nCount: nUserSubCount, nUserSubStart } = this.GetSubTotalCountEx();
    if (!nUserSubCount && bHasChild) { pFilterStack?.dispose(); return; }

    // Calculate at least automatic if no subtotals are selected,
    // show only own values if there's no child dimension (innermost).
    if (!nUserSubCount || !bHasChild) {
      nUserSubCount = 1;
      nUserSubStart = 0;
    }

    let nMemberMeasure = nMeasure;
    const nSubSize = this.pResultData.GetCountForMeasure(nMeasure);
    if (bHasChild) {
      rFilterCxt.mnRow -= nSubSize * (nUserSubCount - nUserSubStart); // GetSize includes space for SubTotal
      rFilterCxt.mnRow -= nExtraSpace; // GetSize includes the empty line
    }

    let nMoveSubTotal = 0;
    if (bSubTotalInTitle) {
      nMoveSubTotal = rFilterCxt.mnRow - nStartRow; // force to first (title) row
      rFilterCxt.mnRow = nStartRow;
    }

    if (this.pDataRoot) {
      const aSubState = new ScDPSubTotalState(); // initial state

      for (let nUserPos = nUserSubStart; nUserPos < nUserSubCount; nUserPos++) {
        if (bHasChild && nUserSubCount > 1) {
          aSubState.nRowSubTotalFunc = nUserPos;
          aSubState.eRowForce = lcl_GetForceFunc(/*pParentLevel*/this.GetParentLevel(), nUserPos);
        }

        for (let nSubCount = 0; nSubCount < nSubSize; nSubCount++) {
          if (nMeasure === SC_DPMEASURE_ALL) nMemberMeasure = nSubCount;
          else if (this.pResultData.GetColStartMeasure() === SC_DPMEASURE_ALL) nMemberMeasure = SC_DPMEASURE_ALL;

          rFilterCxt.mnCol = 0;
          if (pRefMember.IsVisible()) {
            const rSubSeq = rSequence[rFilterCxt.mnRow]!;
            this.pDataRoot.FillDataRow(pRefMember, rFilterCxt, rSubSeq, nMemberMeasure, bHasChild, aSubState);
          }
          rFilterCxt.mnRow += 1;
        }
      }
    } else rFilterCxt.mnRow += nSubSize * (nUserSubCount - nUserSubStart); // empty rows occur when ShowEmpty is true

    // add extra space again if subtracted from GetSize above,
    // add to own size if no children
    rFilterCxt.mnRow += nExtraSpace;
    rFilterCxt.mnRow += nMoveSubTotal;
    pFilterStack?.dispose();
  }

  UpdateDataResults(pRefMember: ScDPResultMember, nMeasure: number): void {
    //  IsVisible() test is in ScDPResultDimension::FillDataResults
    //  (not on data layout dimension)

    const bHasChild = this.pChildDimension !== null;

    let nUserSubCount = this.GetSubTotalCount();

    // process subtotals even if not shown

    // Calculate at least automatic if no subtotals are selected,
    // show only own values if there's no child dimension (innermost).
    if (!nUserSubCount || !bHasChild) nUserSubCount = 1;

    let nMemberMeasure = nMeasure;
    const nSubSize = this.pResultData.GetCountForMeasure(nMeasure);

    if (this.pDataRoot) {
      const aSubState = new ScDPSubTotalState(); // initial state

      for (let nUserPos = 0; nUserPos < nUserSubCount; ++nUserPos) { // including hidden "automatic"
        if (bHasChild && nUserSubCount > 1) {
          aSubState.nRowSubTotalFunc = nUserPos;
          aSubState.eRowForce = lcl_GetForceFunc(this.GetParentLevel(), nUserPos);
        }

        for (let nSubCount = 0; nSubCount < nSubSize; ++nSubCount) {
          if (nMeasure === SC_DPMEASURE_ALL) nMemberMeasure = nSubCount;
          else if (this.pResultData.GetColStartMeasure() === SC_DPMEASURE_ALL) nMemberMeasure = SC_DPMEASURE_ALL;

          this.pDataRoot.UpdateDataRow(pRefMember, nMemberMeasure, bHasChild, aSubState);
        }
      }
    }

    if (bHasChild) // child dimension must be processed last, so the column total is known
      this.pChildDimension!.UpdateDataResults(pRefMember, nMeasure);
  }

  SortMembers(pRefMember: ScDPResultMember): void {
    const bHasChild = this.pChildDimension !== null;
    if (bHasChild) this.pChildDimension!.SortMembers(pRefMember); // sorting is done at the dimension

    if (this.IsRoot() && this.pDataRoot) {
      // use the row root member to sort columns
      // sub total count is always 1
      this.pDataRoot.SortMembers(pRefMember);
    }
  }

  DoAutoShow(pRefMember: ScDPResultMember): void {
    const bHasChild = this.pChildDimension !== null;
    if (bHasChild) this.pChildDimension!.DoAutoShow(pRefMember); // sorting is done at the dimension

    if (this.IsRoot() && this.pDataRoot) {
      // use the row root member to sort columns
      // sub total count is always 1
      this.pDataRoot.DoAutoShow(pRefMember);
    }
  }

  ResetResults(): void {
    if (this.pDataRoot) this.pDataRoot.ResetResults();
    if (this.pChildDimension) this.pChildDimension.ResetResults();
  }

  UpdateRunningTotals(pRefMember: ScDPResultMember, nMeasure: number, rRunning: ScDPRunningTotalState, rTotals: ScDPRowTotals): void {
    //  IsVisible() test is in ScDPResultDimension::FillDataResults
    //  (not on data layout dimension)

    rTotals.SetInColRoot(this.IsRoot());

    const bHasChild = this.pChildDimension !== null;

    let nUserSubCount = this.GetSubTotalCount();
    //if ( nUserSubCount || !bHasChild )
    {
      // Calculate at least automatic if no subtotals are selected,
      // show only own values if there's no child dimension (innermost).
      if (!nUserSubCount || !bHasChild) nUserSubCount = 1;

      let nMemberMeasure = nMeasure;
      const nSubSize = this.pResultData.GetCountForMeasure(nMeasure);

      if (this.pDataRoot) {
        const aSubState = new ScDPSubTotalState(); // initial state

        for (let nUserPos = 0; nUserPos < nUserSubCount; nUserPos++) { // including hidden "automatic"
          if (bHasChild && nUserSubCount > 1) {
            aSubState.nRowSubTotalFunc = nUserPos;
            aSubState.eRowForce = lcl_GetForceFunc(this.GetParentLevel(), nUserPos);
          }

          for (let nSubCount = 0; nSubCount < nSubSize; nSubCount++) {
            if (nMeasure === SC_DPMEASURE_ALL) nMemberMeasure = nSubCount;
            else if (this.pResultData.GetColStartMeasure() === SC_DPMEASURE_ALL) nMemberMeasure = SC_DPMEASURE_ALL;

            if (pRefMember.IsVisible()) this.pDataRoot.UpdateRunningTotals(pRefMember, nMemberMeasure, bHasChild, aSubState, rRunning, rTotals, this);
          }
        }
      }
    }

    if (bHasChild) // child dimension must be processed last, so the column total is known
      this.pChildDimension!.UpdateRunningTotals(pRefMember, nMeasure, rRunning, rTotals);
  }

  CheckShowEmpty(bShow = false): void {
    if (this.bHasElements) {
      const pChildDim = this.GetChildDimension();
      if (pChildDim) pChildDim.CheckShowEmpty();
    } else if (this.IsValid() && this.bInitialized) {
      bShow = bShow || (!!this.GetParentLevel() && this.GetParentLevel()!.getShowEmpty());
      if (bShow) {
        this.SetHasElements();
        const pChildDim = this.GetChildDimension();
        if (pChildDim) pChildDim.CheckShowEmpty(true);
      }
    }
  }

  GetChildDimension(): ScDPResultDimension | null { return this.pChildDimension; }
  GetDataRoot(): ScDPDataMember | null { return this.pDataRoot; }
  GetParentDim(): ScDPDimension | null { return this.aParentDimData.mpParentDim; } //! Ref
  GetParentLevel(): ScDPLevel | null { return this.aParentDimData.mpParentLevel; } //! Ref
  GetDPMember(): ScDPMember | null { return this.aParentDimData.mpMemberDesc; } //! Ref
  GetOrder(): SCROW { return this.aParentDimData.mnOrder; } //! Ref
  IsRoot(): boolean { return this.GetParentLevel() === null; }

  GetDataId(): SCROW {
    const pMemberDesc = this.GetDPMember();
    if (pMemberDesc) return pMemberDesc.GetItemDataId();
    return -1;
  }

  GetColTotal(nMeasure: number): ScDPAggData { return lcl_GetChildTotal(this.aColTotal, nMeasure); }

  FillVisibilityData(rData: ScDPResultVisibilityData): void {
    if (this.pChildDimension) this.pChildDimension.FillVisibilityData(rData);
  }
}

const SC_SUBTOTALPOS_AUTO = -1; // default
const SC_SUBTOTALPOS_SKIP = -2; // don't use

function lcl_GetSubTotalPos(rSubState: ScDPSubTotalState): number {
  if (rSubState.nColSubTotalFunc >= 0 && rSubState.nRowSubTotalFunc >= 0 && rSubState.nColSubTotalFunc !== rSubState.nRowSubTotalFunc) {
    // #i68338# don't return the first function in case of different col/row settings
    return SC_SUBTOTALPOS_SKIP;
  }
  let nRet = SC_SUBTOTALPOS_AUTO;
  if (rSubState.nColSubTotalFunc >= 0) nRet = rSubState.nColSubTotalFunc;
  if (rSubState.nRowSubTotalFunc >= 0) nRet = rSubState.nRowSubTotalFunc;
  return nRet;
}

export class ScDPDataMember {
  private readonly pResultData: ScDPResultData;
  private readonly pResultMember: ScDPResultMember | null; //! Ref?
  private pChildDimension: ScDPDataDimension | null = null;
  private readonly aAggregate = new ScDPAggData();

  constructor(pData: ScDPResultData, pRes: ScDPResultMember | null) {
    this.pResultData = pData;
    this.pResultMember = pRes;
  }

  InitFrom(pDim: ScDPResultDimension): void {
    if (!this.pChildDimension) this.pChildDimension = new ScDPDataDimension(this.pResultData);
    this.pChildDimension.InitFrom(pDim);
  }

  GetName(): string { return this.pResultMember ? this.pResultMember.GetName() : ''; }
  IsVisible(): boolean { return this.pResultMember ? this.pResultMember.IsVisible() : false; }
  IsNamedItem(nRow: SCROW): boolean { return this.pResultMember ? this.pResultMember.IsNamedItem(nRow) : false; }
  HasHiddenDetails(): boolean { return this.pResultMember ? this.pResultMember.HasHiddenDetails() : false; }

  private UpdateValues(aValues: ScDPValue[], rSubState: ScDPSubTotalState): void {
    //TODO: find out how many and which subtotals are used

    let pAgg = this.aAggregate;

    const nSubPos = lcl_GetSubTotalPos(rSubState);
    if (nSubPos === SC_SUBTOTALPOS_SKIP) return;
    if (nSubPos > 0) {
      const nSkip = nSubPos * this.pResultData.GetMeasureCount();
      for (let i = 0; i < nSkip; i++) pAgg = pAgg.GetChild(); // created if not there
    }

    const nCount = aValues.length;
    for (let nPos = 0; nPos < nCount; ++nPos) {
      pAgg.Update(aValues[nPos]!, this.pResultData.GetMeasureFunction(nPos), rSubState);
      pAgg = pAgg.GetChild();
    }
  }

  ProcessData(aChildMembers: SCROW[], aValues: ScDPValue[], rSubState: ScDPSubTotalState): void {
    if (this.pResultData.IsLateInit() && !this.pChildDimension && this.pResultMember && this.pResultMember.GetChildDimension()) {
      //  if this DataMember doesn't have a child dimension because the ResultMember's
      //  child dimension wasn't there yet during this DataMembers's creation,
      //  create the child dimension now
      this.InitFrom(this.pResultMember.GetChildDimension()!);
    }

    let nUserSubCount = this.pResultMember ? this.pResultMember.GetSubTotalCount() : 0;

    // Calculate at least automatic if no subtotals are selected,
    // show only own values if there's no child dimension (innermost).
    if (!nUserSubCount || !this.pChildDimension) nUserSubCount = 1;

    const aLocalSubState = rSubState.clone(); // keep row state, modify column
    for (let nUserPos = 0; nUserPos < nUserSubCount; nUserPos++) { // including hidden "automatic"
      if (this.pChildDimension && nUserSubCount > 1) {
        const pForceLevel = this.pResultMember ? this.pResultMember.GetParentLevel() : null;
        aLocalSubState.nColSubTotalFunc = nUserPos;
        aLocalSubState.eColForce = lcl_GetForceFunc(pForceLevel, nUserPos);
      }
      this.UpdateValues(aValues, aLocalSubState);
    }

    if (this.pChildDimension) this.pChildDimension.ProcessData(aChildMembers, aValues, rSubState); // with unmodified subtotal state
  }

  HasData(nMeasure: number, rSubState: ScDPSubTotalState): boolean {
    if (rSubState.eColForce !== SUBTOTAL_FUNC_NONE && rSubState.eRowForce !== SUBTOTAL_FUNC_NONE && rSubState.eColForce !== rSubState.eRowForce) return false;

    //  HasData can be different between measures!
    const pAgg = this.GetConstAggData(nMeasure, rSubState);
    if (!pAgg) return false; //TODO: error?
    return pAgg.HasData();
  }

  HasError(nMeasure: number, rSubState: ScDPSubTotalState): boolean {
    const pAgg = this.GetConstAggData(nMeasure, rSubState);
    if (!pAgg) return true;
    return pAgg.HasError();
  }

  GetAggregate(nMeasure: number, rSubState: ScDPSubTotalState): number {
    const pAgg = this.GetConstAggData(nMeasure, rSubState);
    if (!pAgg) return Number.MAX_VALUE; //TODO: error?
    return pAgg.GetResult();
  }

  GetAggData(nMeasure: number, rSubState: ScDPSubTotalState): ScDPAggData | null {
    let pAgg = this.aAggregate;
    let nSkip = nMeasure;
    const nSubPos = lcl_GetSubTotalPos(rSubState);
    if (nSubPos === SC_SUBTOTALPOS_SKIP) return null;
    if (nSubPos > 0) nSkip += nSubPos * this.pResultData.GetMeasureCount();

    for (let nPos = 0; nPos < nSkip; nPos++) pAgg = pAgg.GetChild(); //TODO: need to create children here?
    return pAgg;
  }

  GetConstAggData(nMeasure: number, rSubState: ScDPSubTotalState): ScDPAggData | null {
    let pAgg: ScDPAggData | null = this.aAggregate;
    let nSkip = nMeasure;
    const nSubPos = lcl_GetSubTotalPos(rSubState);
    if (nSubPos === SC_SUBTOTALPOS_SKIP) return null;
    if (nSubPos > 0) nSkip += nSubPos * this.pResultData.GetMeasureCount();

    for (let nPos = 0; nPos < nSkip; nPos++) {
      pAgg = pAgg!.GetExistingChild();
      if (!pAgg) return null;
    }
    return pAgg;
  }

  FillDataRow(pRefMember: ScDPResultMember, rFilterCxt: ScDPResultFilterContext, rSequence: DataResult[], nMeasure: number, bIsSubTotalRow: boolean, rSubState: ScDPSubTotalState): void {
    let pFilterStack: FilterStack | null = null;
    if (this.pResultMember) {
      // Topmost data member (pResultMember=NULL) doesn't need to be handled
      // since its immediate parent result member is linked to the same
      // dimension member.
      pFilterStack = new FilterStack(rFilterCxt.maFilters);
      pFilterStack.pushDimValue(this.pResultMember.GetDisplayName(false), this.pResultMember.GetDisplayName(true));
    }

    const nStartCol = rFilterCxt.mnCol;

    const pDataChild = this.GetChildDimension();
    const pRefChild = pRefMember.GetChildDimension();

    const pRefParentLevel = pRefMember.GetParentLevel();

    let nExtraSpace = 0;
    if (pRefParentLevel && pRefParentLevel.IsAddEmpty()) ++nExtraSpace;

    let bTitleLine = false;
    if (pRefParentLevel && pRefParentLevel.IsOutlineLayout()) bTitleLine = true;

    const bSubTotalInTitle = pRefMember.IsSubTotalInTitle(nMeasure);

    //  leave space for children even if the DataMember hasn't been initialized
    //  (pDataChild is null then, this happens when no values for it are in this row)
    const bHasChild = pRefChild !== null;

    if (bHasChild) {
      if (bTitleLine) // in tabular layout the title is on a separate column
        ++rFilterCxt.mnCol; // -> fill child dimension one column below

      if (pDataChild) {
        const nOldCol = rFilterCxt.mnCol;
        pDataChild.FillDataRow(pRefChild!, rFilterCxt, rSequence, nMeasure, bIsSubTotalRow, rSubState);
        rFilterCxt.mnCol = nOldCol; // Revert to the old column value before the call.
      }
      rFilterCxt.mnCol += pRefMember.GetSize(nMeasure) & 0xffff;

      if (bTitleLine) // title column is included in GetSize, so the following
        --rFilterCxt.mnCol; // positions are calculated with the normal values
    }

    let { nCount: nUserSubCount, nUserSubStart } = pRefMember.GetSubTotalCountEx();
    if (!nUserSubCount && bHasChild) { pFilterStack?.dispose(); return; }

    // Calculate at least automatic if no subtotals are selected,
    // show only own values if there's no child dimension (innermost).
    if (!nUserSubCount || !bHasChild) {
      nUserSubCount = 1;
      nUserSubStart = 0;
    }

    const aLocalSubState = rSubState.clone(); // keep row state, modify column

    let nMemberMeasure = nMeasure;
    const nSubSize = this.pResultData.GetCountForMeasure(nMeasure);
    if (bHasChild) {
      rFilterCxt.mnCol -= nSubSize * (nUserSubCount - nUserSubStart); // GetSize includes space for SubTotal
      rFilterCxt.mnCol -= nExtraSpace; // GetSize includes the empty line
    }

    let nMoveSubTotal = 0;
    if (bSubTotalInTitle) {
      nMoveSubTotal = rFilterCxt.mnCol - nStartCol; // force to first (title) column
      rFilterCxt.mnCol = nStartCol;
    }

    for (let nUserPos = nUserSubStart; nUserPos < nUserSubCount; nUserPos++) {
      if (this.pChildDimension && nUserSubCount > 1) {
        const pForceLevel = this.pResultMember ? this.pResultMember.GetParentLevel() : null;
        aLocalSubState.nColSubTotalFunc = nUserPos;
        aLocalSubState.eColForce = lcl_GetForceFunc(pForceLevel, nUserPos);
      }

      for (let nSubCount = 0; nSubCount < nSubSize; nSubCount++) {
        if (nMeasure === SC_DPMEASURE_ALL) nMemberMeasure = nSubCount;

        const rRes = rSequence[rFilterCxt.mnCol]!;

        if (this.HasData(nMemberMeasure, aLocalSubState)) {
          if (this.HasError(nMemberMeasure, aLocalSubState)) {
            rRes.Value = 0;
            rRes.Flags |= DataResultFlags.ERROR;
          } else {
            rRes.Value = this.GetAggregate(nMemberMeasure, aLocalSubState);
            rRes.Flags |= DataResultFlags.HASDATA;
          }
        }

        if (bHasChild || bIsSubTotalRow) rRes.Flags |= DataResultFlags.SUBTOTAL;

        rFilterCxt.maFilterSet.add(rFilterCxt.maFilters, rRes.Value);
        rFilterCxt.mnCol += 1;
      }
    }

    // add extra space again if subtracted from GetSize above,
    // add to own size if no children
    rFilterCxt.mnCol += nExtraSpace;
    rFilterCxt.mnCol += nMoveSubTotal;
    pFilterStack?.dispose();
  }

  UpdateDataRow(pRefMember: ScDPResultMember, nMeasure: number, bIsSubTotalRow: boolean, rSubState: ScDPSubTotalState): void {
    // Calculate must be called even if not visible (for use as reference value)
    const pDataChild = this.GetChildDimension();
    const pRefChild = pRefMember.GetChildDimension();

    //  leave space for children even if the DataMember hasn't been initialized
    //  (pDataChild is null then, this happens when no values for it are in this row)
    const bHasChild = pRefChild !== null;

    // process subtotals even if not shown
    let nUserSubCount = pRefMember.GetSubTotalCount();

    // Calculate at least automatic if no subtotals are selected,
    // show only own values if there's no child dimension (innermost).
    if (!nUserSubCount || !bHasChild) nUserSubCount = 1;

    const aLocalSubState = rSubState.clone(); // keep row state, modify column

    let nMemberMeasure = nMeasure;
    const nSubSize = this.pResultData.GetCountForMeasure(nMeasure);

    for (let nUserPos = 0; nUserPos < nUserSubCount; nUserPos++) { // including hidden "automatic"
      if (this.pChildDimension && nUserSubCount > 1) {
        const pForceLevel = this.pResultMember ? this.pResultMember.GetParentLevel() : null;
        aLocalSubState.nColSubTotalFunc = nUserPos;
        aLocalSubState.eColForce = lcl_GetForceFunc(pForceLevel, nUserPos);
      }

      for (let nSubCount = 0; nSubCount < nSubSize; nSubCount++) {
        if (nMeasure === SC_DPMEASURE_ALL) nMemberMeasure = nSubCount;

        // update data...
        const pAggData = this.GetAggData(nMemberMeasure, aLocalSubState);
        if (pAggData) {
          //TODO: aLocalSubState?
          const eFunc = this.pResultData.GetMeasureFunction(nMemberMeasure);
          const aReferenceValue = this.pResultData.GetMeasureRefVal(nMemberMeasure);
          const eRefType = aReferenceValue.ReferenceType;

          // calculate the result first - for all members, regardless of reference value
          pAggData.Calculate(eFunc, aLocalSubState);

          if (eRefType === DataPilotFieldReferenceType.ITEM_DIFFERENCE || eRefType === DataPilotFieldReferenceType.ITEM_PERCENTAGE || eRefType === DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE) {
            // copy the result into auxiliary value, so differences can be
            // calculated in any order
            pAggData.SetAuxiliary(pAggData.GetResult());
          }
          // column/row percentage/index is now in UpdateRunningTotals, so it doesn't disturb sorting
        }
      }
    }

    if (bHasChild) { // child dimension must be processed last, so the row total is known
      if (pDataChild) pDataChild.UpdateDataRow(pRefChild!, nMeasure, bIsSubTotalRow, rSubState);
    }
  }

  SortMembers(pRefMember: ScDPResultMember): void {
    if (pRefMember.IsVisible()) { //TODO: here or in ScDPDataDimension ???
      const pDataChild = this.GetChildDimension();
      const pRefChild = pRefMember.GetChildDimension();
      if (pRefChild && pDataChild) pDataChild.SortMembers(pRefChild); // sorting is done at the dimension
    }
  }

  DoAutoShow(pRefMember: ScDPResultMember): void {
    if (pRefMember.IsVisible()) { //TODO: here or in ScDPDataDimension ???
      const pDataChild = this.GetChildDimension();
      const pRefChild = pRefMember.GetChildDimension();
      if (pRefChild && pDataChild) pDataChild.DoAutoShow(pRefChild); // sorting is done at the dimension
    }
  }

  ResetResults(): void {
    this.aAggregate.Reset();
    const pDataChild = this.GetChildDimension();
    if (pDataChild) pDataChild.ResetResults();
  }

  UpdateRunningTotals(pRefMember: ScDPResultMember, nMeasure: number, bIsSubTotalRow: boolean, rSubState: ScDPSubTotalState, rRunning: ScDPRunningTotalState, rTotals: ScDPRowTotals, rRowParent: ScDPResultMember): void {
    const pDataChild = this.GetChildDimension();
    const pRefChild = pRefMember.GetChildDimension();

    const bIsRoot = this.pResultMember === null || this.pResultMember.GetParentLevel() === null;

    //  leave space for children even if the DataMember hasn't been initialized
    //  (pDataChild is null then, this happens when no values for it are in this row)
    const bHasChild = pRefChild !== null;

    let nUserSubCount = pRefMember.GetSubTotalCount();
    {
      // Calculate at least automatic if no subtotals are selected,
      // show only own values if there's no child dimension (innermost).
      if (!nUserSubCount || !bHasChild) nUserSubCount = 1;

      const aLocalSubState = rSubState.clone(); // keep row state, modify column

      let nMemberMeasure = nMeasure;
      const nSubSize = this.pResultData.GetCountForMeasure(nMeasure);

      for (let nUserPos = 0; nUserPos < nUserSubCount; nUserPos++) { // including hidden "automatic"
        if (this.pChildDimension && nUserSubCount > 1) {
          const pForceLevel = this.pResultMember ? this.pResultMember.GetParentLevel() : null;
          aLocalSubState.nColSubTotalFunc = nUserPos;
          aLocalSubState.eColForce = lcl_GetForceFunc(pForceLevel, nUserPos);
        }

        for (let nSubCount = 0; nSubCount < nSubSize; nSubCount++) {
          if (nMeasure === SC_DPMEASURE_ALL) nMemberMeasure = nSubCount;

          // update data...
          const pAggData = this.GetAggData(nMemberMeasure, aLocalSubState);
          if (!pAggData) continue;
          //TODO: aLocalSubState?
          const aReferenceValue = this.pResultData.GetMeasureRefVal(nMemberMeasure);
          const eRefType = aReferenceValue.ReferenceType;

          if (eRefType === DataPilotFieldReferenceType.RUNNING_TOTAL || eRefType === DataPilotFieldReferenceType.ITEM_DIFFERENCE || eRefType === DataPilotFieldReferenceType.ITEM_PERCENTAGE || eRefType === DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE) {
            const bRunningTotal = eRefType === DataPilotFieldReferenceType.RUNNING_TOTAL;
            const bRelative = aReferenceValue.ReferenceItemType !== DataPilotFieldReferenceItemType.NAMED && !bRunningTotal;
            const nRelativeDir = bRelative ? (aReferenceValue.ReferenceItemType === DataPilotFieldReferenceItemType.PREVIOUS ? -1 : 1) : 0;

            const rColVisible = rRunning.GetColVisible();
            const rColSorted = rRunning.GetColSorted();
            const rRowVisible = rRunning.GetRowVisible();
            const rRowSorted = rRunning.GetRowSorted();

            const aRefFieldName = aReferenceValue.ReferenceField;

            //TODO: aLocalSubState?
            const nRefOrient = this.pResultData.GetMeasureRefOrient(nMemberMeasure);
            const bRefDimInCol = nRefOrient === DataPilotFieldOrientation.COLUMN;
            const bRefDimInRow = nRefOrient === DataPilotFieldOrientation.ROW;

            let pSelectDim: ScDPResultDimension | null = null;
            let nRowPos = 0;
            let nColPos = 0;

            //  find the reference field in column or row dimensions

            if (bRefDimInRow) { //  look in row dimensions
              pSelectDim = rRunning.GetRowResRoot().GetChildDimension();
              while (pSelectDim && pSelectDim.GetName() !== aRefFieldName) {
                const nIndex = rRowSorted[nRowPos]!;
                if (nIndex >= 0 && nIndex < pSelectDim.GetMemberCount()) pSelectDim = pSelectDim.GetMember(nIndex)!.GetChildDimension();
                else pSelectDim = null;
                ++nRowPos;
              }
              // child dimension of innermost member?
              if (pSelectDim && rRowSorted[nRowPos]! < 0) pSelectDim = null;
            }

            if (bRefDimInCol) { //  look in column dimensions
              pSelectDim = rRunning.GetColResRoot().GetChildDimension();
              while (pSelectDim && pSelectDim.GetName() !== aRefFieldName) {
                const nIndex = rColSorted[nColPos]!;
                if (nIndex >= 0 && nIndex < pSelectDim.GetMemberCount()) pSelectDim = pSelectDim.GetMember(nIndex)!.GetChildDimension();
                else pSelectDim = null;
                ++nColPos;
              }
              // child dimension of innermost member?
              if (pSelectDim && rColSorted[nColPos]! < 0) pSelectDim = null;
            }

            let bNoDetailsInRef = false;
            if (pSelectDim && bRunningTotal) {
              //  Running totals:
              //  If details are hidden for this member in the reference dimension,
              //  don't show or sum up the value. Otherwise, for following members,
              //  the running totals of details and subtotals wouldn't match.

              const nMyIndex = bRefDimInCol ? rColSorted[nColPos]! : rRowSorted[nRowPos]!;
              if (nMyIndex >= 0 && nMyIndex < pSelectDim.GetMemberCount()) {
                const pMyRefMember = pSelectDim.GetMember(nMyIndex);
                if (pMyRefMember && pMyRefMember.HasHiddenDetails()) {
                  pSelectDim = null; // don't calculate
                  bNoDetailsInRef = true; // show error, not empty
                }
              }
            }

            if (bRelative) {
              //  Difference/Percentage from previous/next:
              //  If details are hidden for this member in the innermost column/row
              //  dimension (the orientation of the reference dimension), show an
              //  error value.
              //  - If the no-details dimension is the reference dimension, its
              //    members will be skipped when finding the previous/next member,
              //    so there must be no results for its members.
              //  - If the no-details dimension is outside of the reference dimension,
              //    no calculation in the reference dimension is possible.
              //  - Otherwise, the error isn't strictly necessary, but shown for
              //    consistency.

              const bInnerNoDetails = bRefDimInCol ? this.HasHiddenDetails() : (!bRefDimInRow || rRowParent.HasHiddenDetails());
              if (bInnerNoDetails) {
                pSelectDim = null;
                bNoDetailsInRef = true; // show error, not empty
              }
            }

            if (!bRefDimInCol && !bRefDimInRow) // invalid dimension specified
              bNoDetailsInRef = true; // pSelectDim is then already NULL

            //  get the member for the reference item and do the calculation

            if (bRunningTotal) {
              // running total in (dimension) -> find first existing member

              if (pSelectDim) {
                let pSelectMember: ScDPDataMember | null;
                if (bRefDimInCol) pSelectMember = ScDPResultDimension.GetColReferenceMember(null, null, nColPos, rRunning);
                else {
                  const pRowSorted = rRowSorted.slice(nRowPos + 1); // including the reference dimension
                  pSelectMember = pSelectDim.GetRowReferenceMember(null, null, pRowSorted, rColSorted);
                }

                // pSelectMember is the member at the position of the running total,
                // its auxiliary value is used for the running total
                if (pSelectMember) {
                  const pSelectData = pSelectMember.GetAggData(nMemberMeasure, aLocalSubState);
                  if (pSelectData) {
                    let fTotal = pSelectData.GetAuxiliary();
                    fTotal += pAggData.GetResult();
                    pSelectData.SetAuxiliary(fTotal);
                    pAggData.SetResult(fTotal);
                    pAggData.SetEmpty(false); // always display
                  }
                } else pAggData.SetError();
              } else if (bNoDetailsInRef) pAggData.SetError();
              else pAggData.SetEmpty(true); // empty (dim set to 0 above)
            } else {
              // difference/percentage -> find specified member

              if (pSelectDim) {
                const aRefItemName = aReferenceValue.ReferenceItemName;
                const aRefItemPos = new ScDPRelativePos(0, nRelativeDir); // nBasePos is modified later

                let pRefName: string | null = null;
                let pRefPos: ScDPRelativePos | null = null;
                if (bRelative) pRefPos = aRefItemPos;
                else pRefName = aRefItemName;

                let pSelectMember: ScDPDataMember | null;
                if (bRefDimInCol) {
                  aRefItemPos.nBasePos = rColVisible[nColPos]!; // without sort order applied
                  pSelectMember = ScDPResultDimension.GetColReferenceMember(pRefPos, pRefName, nColPos, rRunning);
                } else {
                  aRefItemPos.nBasePos = rRowVisible[nRowPos]!; // without sort order applied
                  const pRowSorted = rRowSorted.slice(nRowPos + 1); // including the reference dimension
                  pSelectMember = pSelectDim.GetRowReferenceMember(pRefPos, pRefName, pRowSorted, rColSorted);
                }

                // difference or perc.difference is empty for the reference item itself
                if (pSelectMember === this && eRefType !== DataPilotFieldReferenceType.ITEM_PERCENTAGE) {
                  pAggData.SetEmpty(true);
                } else if (pSelectMember) {
                  const pOtherAggData = pSelectMember.GetConstAggData(nMemberMeasure, aLocalSubState);
                  if (pOtherAggData) {
                    // Calculate even if the reference item is empty, because
                    // the reference item's auxiliary value is the original result.
                    const fOtherResult = pOtherAggData.GetAuxiliary();
                    let fThisResult = pAggData.GetResult();
                    let bError = false;
                    switch (eRefType) {
                      case DataPilotFieldReferenceType.ITEM_DIFFERENCE:
                        fThisResult = fThisResult - fOtherResult;
                        break;
                      case DataPilotFieldReferenceType.ITEM_PERCENTAGE:
                        if (fOtherResult === 0.0) bError = true;
                        else fThisResult = fThisResult / fOtherResult;
                        break;
                      case DataPilotFieldReferenceType.ITEM_PERCENTAGE_DIFFERENCE:
                        if (fOtherResult === 0.0) bError = true;
                        else fThisResult = (fThisResult - fOtherResult) / fOtherResult;
                        break;
                      default:
                    }
                    if (bError) {
                      pAggData.SetError();
                    } else {
                      pAggData.SetResult(fThisResult);
                      pAggData.SetEmpty(false); // always display
                    }
                    //TODO: errors in data?
                  }
                } else if (bRelative && !bNoDetailsInRef) pAggData.SetEmpty(true); // empty
                else pAggData.SetError(); // error
              } else if (bNoDetailsInRef) pAggData.SetError(); // error
              else pAggData.SetEmpty(true); // empty
            }
          } else if (eRefType === DataPilotFieldReferenceType.ROW_PERCENTAGE || eRefType === DataPilotFieldReferenceType.COLUMN_PERCENTAGE || eRefType === DataPilotFieldReferenceType.TOTAL_PERCENTAGE || eRefType === DataPilotFieldReferenceType.INDEX) {
            //  set total values when they are encountered (always before their use)

            const pColTotalData = pRefMember.GetColTotal(nMemberMeasure);
            const pRowTotalData = rTotals.GetRowTotal(nMemberMeasure);
            const pGrandTotalData = rTotals.GetGrandTotal(nMemberMeasure);

            const fTotalValue = pAggData.HasError() ? 0 : pAggData.GetResult();

            if (bIsRoot && rTotals.IsInColRoot() && pGrandTotalData) pGrandTotalData.SetAuxiliary(fTotalValue);
            if (bIsRoot && pRowTotalData) pRowTotalData.SetAuxiliary(fTotalValue);
            if (rTotals.IsInColRoot() && pColTotalData) pColTotalData.SetAuxiliary(fTotalValue);

            //  find relation to total values

            switch (eRefType) {
              case DataPilotFieldReferenceType.ROW_PERCENTAGE:
              case DataPilotFieldReferenceType.COLUMN_PERCENTAGE:
              case DataPilotFieldReferenceType.TOTAL_PERCENTAGE: {
                let nTotal: number;
                if (eRefType === DataPilotFieldReferenceType.ROW_PERCENTAGE) nTotal = pRowTotalData ? pRowTotalData.GetAuxiliary() : 0.0;
                else if (eRefType === DataPilotFieldReferenceType.COLUMN_PERCENTAGE) nTotal = pColTotalData ? pColTotalData.GetAuxiliary() : 0.0;
                else nTotal = pGrandTotalData ? pGrandTotalData.GetAuxiliary() : 0.0;

                if (nTotal === 0.0) pAggData.SetError();
                else pAggData.SetResult(pAggData.GetResult() / nTotal);
                break;
              }
              case DataPilotFieldReferenceType.INDEX: {
                const nColTotal = pColTotalData ? pColTotalData.GetAuxiliary() : 0.0;
                const nRowTotal = pRowTotalData ? pRowTotalData.GetAuxiliary() : 0.0;
                const nGrandTotal = pGrandTotalData ? pGrandTotalData.GetAuxiliary() : 0.0;
                if (nRowTotal === 0.0 || nColTotal === 0.0) pAggData.SetError();
                else pAggData.SetResult((pAggData.GetResult() * nGrandTotal) / (nRowTotal * nColTotal));
                break;
              }
            }
          }
        }
      }
    }

    if (bHasChild) { // child dimension must be processed last, so the row total is known
      if (pDataChild) pDataChild.UpdateRunningTotals(pRefChild!, nMeasure, bIsSubTotalRow, rSubState, rRunning, rTotals, rRowParent);
    }
  }

  GetChildDimension(): ScDPDataDimension | null { return this.pChildDimension; }
}

/** Helper class to select the members to include in ScDPResultDimension::InitFrom or LateInitFrom
    if groups are used */
class ScDPGroupCompare {
  private readonly pResultData: ScDPResultData;
  private readonly rInitState: ScDPInitState;
  private readonly nDimSource: number;
  private readonly bIncludeAll: boolean;
  private readonly bIsBase: boolean;
  private readonly nGroupBase: number;

  constructor(pData: ScDPResultData, rState: ScDPInitState, nDimension: number) {
    this.pResultData = pData;
    this.rInitState = rState;
    this.nDimSource = nDimension;
    this.bIsBase = this.pResultData.IsBaseForGroup(this.nDimSource);
    this.nGroupBase = this.pResultData.GetGroupBase(this.nDimSource); //TODO: get together in one call?

    // if bIncludeAll is set, TestIncluded doesn't need to be called
    this.bIncludeAll = !(this.bIsBase || this.nGroupBase >= 0);
  }

  IsIncluded(rMember: ScDPMember): boolean { return this.bIncludeAll || this.TestIncluded(rMember); }

  TestIncluded(rMember: ScDPMember): boolean {
    let bInclude = true;
    if (this.bIsBase) {
      // need to check all previous groups
      //TODO: get array of groups (or indexes) before loop?
      const aMemberData = rMember.FillItemData();
      bInclude = this.rInitState.GetMembers().every((rMem) =>
        this.pResultData.GetGroupBase(rMem.mnSrcIndex) !== this.nDimSource || this.pResultData.IsInGroup(rMem.mnNameIndex, rMem.mnSrcIndex, aMemberData, this.nDimSource));
    } else if (this.nGroupBase >= 0) {
      // base isn't used in preceding fields
      // -> look for other groups using the same base

      //TODO: get array of groups (or indexes) before loop?
      const aMemberData = rMember.FillItemData();
      bInclude = this.rInitState.GetMembers().every((rMem) =>
        // coverity[copy_paste_error : FALSE] - same base (hierarchy between
        // the two groups is irrelevant)
        this.pResultData.GetGroupBase(rMem.mnSrcIndex) !== this.nGroupBase || this.pResultData.HasCommonElement(rMem.mnNameIndex, rMem.mnSrcIndex, aMemberData, this.nDimSource));
    }
    return bInclude;
  }
}

/** the result (data) of a dimension, (columns or rows) */
export class ScDPResultDimension {
  private readonly pResultData: ScDPResultData;
  private readonly maMemberArray: ScDPResultMember[] = [];
  private readonly maMemberHash = new Map<SCROW, ScDPResultMember>();
  private aDimensionName = ''; //! or ptr to IntDimension?
  private nSortMeasure = 0;
  private aMemberOrder: ScMemberSortOrder = []; // used when sorted by measure
  private bIsDataLayout = false; //! or ptr to IntDimension?
  private bSortByData = false;
  private bSortAscending = false;
  private bAutoShow = false;
  private bAutoTopItems = false;
  private bInitialized = false;
  private nAutoMeasure = 0;
  private nAutoCount = 0;

  constructor(pData: ScDPResultData) { this.pResultData = pData; }

  private FindMember(iData: SCROW): ScDPResultMember | null {
    if (this.bIsDataLayout) return this.maMemberArray.length ? this.maMemberArray[0]! : null;

    const aRes = this.maMemberHash.get(iData);
    if (aRes) {
      if (aRes.IsNamedItem(iData)) return aRes;
    }

    for (const pResultMember of this.maMemberArray) if (pResultMember.IsNamedItem(iData)) return pResultMember;
    return null;
  }

  private AddMember(aData: ScDPParentDimData): ScDPResultMember {
    const pMember = new ScDPResultMember(this.pResultData, aData);
    const nDataIndex = pMember.GetDataId();
    this.maMemberArray.push(pMember);
    if (!this.maMemberHash.has(nDataIndex)) this.maMemberHash.set(nDataIndex, pMember);
    return pMember;
  }

  private InsertMember(pMemberData: ScDPParentDimData): ScDPResultMember {
    const { bFound, rIndex: nInsert } = lcl_SearchMember(this.maMemberArray, pMemberData.mnOrder);
    if (!bFound) {
      const pNew = new ScDPResultMember(this.pResultData, pMemberData);
      this.maMemberArray.splice(nInsert, 0, pNew);

      const nDataIndex = pMemberData.mpMemberDesc!.GetItemDataId();
      if (!this.maMemberHash.has(nDataIndex)) this.maMemberHash.set(nDataIndex, pNew);
      return pNew;
    }
    return this.maMemberArray[nInsert]!;
  }

  private InitWithMembers(rParams: LateInitParams, pItemData: SCROW[], nPos: number, rInitState: ScDPInitState): void {
    if (rParams.IsEnd(nPos)) return;
    const pThisDim = rParams.GetDim(nPos);
    const pThisLevel = rParams.GetLevel(nPos);
    const nDataID = pItemData[nPos]!;

    if (!(pThisDim && pThisLevel)) return;

    const nDimSource = pThisDim.GetDimension(); //TODO: check GetSourceDim?

    const rMembers = this.pResultData.GetDimResultMembers(nDimSource, pThisDim, pThisLevel);
    const aCompare = new ScDPGroupCompare(this.pResultData, rInitState, nDimSource);

    // Now, see if this member is already in the list...
    let pResultMember: ScDPResultMember | null = null;
    if (this.bInitialized) pResultMember = this.FindMember(nDataID);
    else this.bInitialized = true;

    if (pResultMember === null) { //only insert found item
      const pMemberData = rMembers.FindMember(nDataID);
      if (pMemberData && aCompare.IsIncluded(pMemberData.mpMemberDesc!)) pResultMember = this.InsertMember(pMemberData);
    }
    if (pResultMember) {
      rInitState.AddMember(nDimSource, pResultMember.GetDataId());
      pResultMember.LateInitFrom(rParams, pItemData, nPos + 1, rInitState);
      rInitState.RemoveMember();
    }
  }

  InitFrom(ppDim: ScDPDimension[], ppLev: ScDPLevel[], nPos: number, rInitState: ScDPInitState, bInitChild = true): void {
    if (nPos >= ppDim.length || nPos >= ppLev.length) {
      this.bInitialized = true;
      return;
    }

    const pThisDim = ppDim[nPos];
    const pThisLevel = ppLev[nPos];

    if (!pThisDim || !pThisLevel) {
      this.bInitialized = true;
      return;
    }

    this.bIsDataLayout = pThisDim.getIsDataLayoutDimension(); // member
    this.aDimensionName = pThisDim.getName(); // member

    // Check the autoshow setting.  If it's enabled, store the settings.
    const rAutoInfo = pThisLevel.GetAutoShow();
    if (rAutoInfo.IsEnabled) {
      this.bAutoShow = true;
      this.bAutoTopItems = rAutoInfo.ShowItemsMode === DataPilotFieldShowItemsMode.FROM_TOP;
      this.nAutoMeasure = pThisLevel.GetAutoMeasure();
      this.nAutoCount = rAutoInfo.ItemCount;
    }

    // Check the sort info, and store the settings if appropriate.
    const rSortInfo = pThisLevel.GetSortInfo();
    if (rSortInfo.Mode === DataPilotFieldSortMode.DATA) {
      this.bSortByData = true;
      this.bSortAscending = rSortInfo.IsAscending;
      this.nSortMeasure = pThisLevel.GetSortMeasure();
    }

    // global order is used to initialize aMembers, so it doesn't have to be looked at later
    const rGlobalOrder = pThisLevel.GetGlobalOrder();

    const nDimSource = pThisDim.GetDimension(); //TODO: check GetSourceDim?
    const aCompare = new ScDPGroupCompare(this.pResultData, rInitState, nDimSource);

    // Now, go through all members and initialize them.
    const pMembers = pThisLevel.GetMembersObject();
    const nMembCount = pMembers.getCount();
    for (let i = 0; i < nMembCount; i++) {
      const nSorted = !rGlobalOrder.length ? i : rGlobalOrder[i]!;

      const pMember = pMembers.getByIndex(nSorted)!;
      if (aCompare.IsIncluded(pMember)) {
        const aData = new ScDPParentDimData(i, pThisDim, pThisLevel, pMember);
        const pNew = this.AddMember(aData);

        rInitState.AddMember(nDimSource, pNew.GetDataId());
        pNew.InitFrom(ppDim, ppLev, nPos + 1, rInitState, bInitChild);
        rInitState.RemoveMember();
      }
    }
    this.bInitialized = true;
  }

  LateInitFrom(rParams: LateInitParams, pItemData: SCROW[], nPos: number, rInitState: ScDPInitState): void {
    if (rParams.IsEnd(nPos)) return;

    if (nPos >= pItemData.length) return;

    const rThisData = pItemData[nPos]!;
    const pThisDim = rParams.GetDim(nPos);
    const pThisLevel = rParams.GetLevel(nPos);

    if (!pThisDim || !pThisLevel) return;

    const nDimSource = pThisDim.GetDimension(); //TODO: check GetSourceDim?

    const bShowEmpty = pThisLevel.getShowEmpty();

    if (!this.bInitialized) { // init some values
      //  create all members at the first call (preserve order)
      this.bIsDataLayout = pThisDim.getIsDataLayoutDimension();
      this.aDimensionName = pThisDim.getName();

      const rAutoInfo = pThisLevel.GetAutoShow();
      if (rAutoInfo.IsEnabled) {
        this.bAutoShow = true;
        this.bAutoTopItems = rAutoInfo.ShowItemsMode === DataPilotFieldShowItemsMode.FROM_TOP;
        this.nAutoMeasure = pThisLevel.GetAutoMeasure();
        this.nAutoCount = rAutoInfo.ItemCount;
      }

      const rSortInfo = pThisLevel.GetSortInfo();
      if (rSortInfo.Mode === DataPilotFieldSortMode.DATA) {
        this.bSortByData = true;
        this.bSortAscending = rSortInfo.IsAscending;
        this.nSortMeasure = pThisLevel.GetSortMeasure();
      }
    }

    let bLateInitAllMembers = this.bIsDataLayout || rParams.GetInitAllChild() || bShowEmpty;

    if (!bLateInitAllMembers) {
      const rMembers = this.pResultData.GetDimResultMembers(nDimSource, pThisDim, pThisLevel);
      bLateInitAllMembers = rMembers.IsHasHideDetailsMembers();

      rMembers.SetHasHideDetailsMembers(false);
    }

    const bNewAllMembers = (!rParams.IsRow()) || nPos === 0 || bLateInitAllMembers;

    if (bNewAllMembers) {
      // global order is used to initialize aMembers, so it doesn't have to be looked at later
      if (!this.bInitialized) { //init all members
        const rGlobalOrder = pThisLevel.GetGlobalOrder();

        const aCompare = new ScDPGroupCompare(this.pResultData, rInitState, nDimSource);
        const pMembers = pThisLevel.GetMembersObject();
        const nMembCount = pMembers.getCount();
        for (let i = 0; i < nMembCount; i++) {
          const nSorted = !rGlobalOrder.length ? i : rGlobalOrder[i]!;

          const pMember = pMembers.getByIndex(nSorted)!;
          if (aCompare.IsIncluded(pMember)) { // add all members
            const aData = new ScDPParentDimData(i, pThisDim, pThisLevel, pMember);
            this.AddMember(aData);
          }
        }
        this.bInitialized = true; // don't call again, even if no members were included
      }
      //  initialize only specific member (or all if "show empty" flag is set)
      if (bLateInitAllMembers) {
        const nCount = this.maMemberArray.length;
        for (let i = 0; i < nCount; i++) {
          const pResultMember = this.maMemberArray[i]!;

          // check show empty
          let bAllChildren = false;
          if (bShowEmpty) bAllChildren = !pResultMember.IsNamedItem(rThisData);
          rParams.SetInitAllChildren(bAllChildren);
          rInitState.AddMember(nDimSource, pResultMember.GetDataId());
          pResultMember.LateInitFrom(rParams, pItemData, nPos + 1, rInitState);
          rInitState.RemoveMember();
        }
      } else {
        const pResultMember = this.FindMember(rThisData);
        if (pResultMember !== null) {
          rInitState.AddMember(nDimSource, pResultMember.GetDataId());
          pResultMember.LateInitFrom(rParams, pItemData, nPos + 1, rInitState);
          rInitState.RemoveMember();
        }
      }
    } else this.InitWithMembers(rParams, pItemData, nPos, rInitState);
  }

  CheckShowEmpty(bShow = false): void {
    for (const pMember of this.maMemberArray) pMember.CheckShowEmpty(bShow);
  }

  GetSize(nMeasure: number): number {
    const nMemberCount = this.maMemberArray.length;
    if (!nMemberCount) return 0;

    let nTotal = 0;
    if (this.bIsDataLayout) {
      //  repeat first member...
      nTotal = nMemberCount * this.maMemberArray[0]!.GetSize(0); // all measures have equal size
    } else {
      //  add all members
      for (let nMem = 0; nMem < nMemberCount; nMem++) nTotal += this.maMemberArray[nMem]!.GetSize(nMeasure);
    }
    return nTotal;
  }

  IsValidEntry(aMembers: SCROW[]): boolean {
    if (!aMembers.length) return false;

    const pMember = this.FindMember(aMembers[0]!);
    if (pMember !== null) return pMember.IsValidEntry(aMembers);
    return false;
  }

  ProcessData(aMembers: SCROW[], pDataDim: ScDPResultDimension | null, aDataMembers: SCROW[], aValues: ScDPValue[]): void {
    if (!aMembers.length) return;

    const pMember = this.FindMember(aMembers[0]!);
    if (pMember !== null) {
      const aChildMembers = aMembers.length > 1 ? aMembers.slice(1) : [];
      pMember.ProcessData(aChildMembers, pDataDim, aDataMembers, aValues);
    }
  }

  FillMemberResults(pSequences: MemberResultSequences, nStart: number, nMeasure: number): void {
    const nPos = { value: nStart };
    const nCount = this.maMemberArray.length;

    for (let i = 0; i < nCount; i++) {
      const nSorted = !this.aMemberOrder.length ? i : this.aMemberOrder[i]!;

      const pMember = this.maMemberArray[nSorted]!;
      //  in data layout dimension, use first member with different measures/names
      if (this.bIsDataLayout) {
        const aMbrName = this.pResultData.GetMeasureDimensionName(nSorted);
        const aMbrCapt = this.pResultData.GetMeasureString(nSorted, false, SUBTOTAL_FUNC_NONE);
        this.maMemberArray[0]!.FillMemberResults(pSequences, nPos, nSorted, false, aMbrName, aMbrCapt);
      } else if (pMember.IsVisible()) {
        pMember.FillMemberResults(pSequences, nPos, nMeasure, false, null, null);
      }
      // nPos is modified
    }
  }

  FillDataResults(pRefMember: ScDPResultMember, rFilterCxt: ScDPResultFilterContext, rSequence: DataResult[][], nMeasure: number): void {
    const aFilterStack = new FilterStack(rFilterCxt.maFilters);
    aFilterStack.pushDimName(this.GetName(), this.bIsDataLayout);

    let nMemberMeasure = nMeasure;
    const nCount = this.maMemberArray.length;
    for (let i = 0; i < nCount; i++) {
      const nSorted = !this.aMemberOrder.length ? i : this.aMemberOrder[i]!;

      let pMember: ScDPResultMember;
      if (this.bIsDataLayout) {
        pMember = this.maMemberArray[0]!;
        nMemberMeasure = nSorted;
      } else pMember = this.maMemberArray[nSorted]!;

      if (pMember.IsVisible()) pMember.FillDataResults(pRefMember, rFilterCxt, rSequence, nMemberMeasure);
    }
    aFilterStack.dispose();
  }

  UpdateDataResults(pRefMember: ScDPResultMember, nMeasure: number): void {
    let nMemberMeasure = nMeasure;
    const nCount = this.maMemberArray.length;
    for (let i = 0; i < nCount; i++) {
      let pMember: ScDPResultMember;
      if (this.bIsDataLayout) {
        pMember = this.maMemberArray[0]!;
        nMemberMeasure = i;
      } else pMember = this.maMemberArray[i]!;

      if (pMember.IsVisible()) pMember.UpdateDataResults(pRefMember, nMemberMeasure);
    }
  }

  SortMembers(pRefMember: ScDPResultMember): void {
    const nCount = this.maMemberArray.length;

    if (this.bSortByData) {
      // sort members
      this.aMemberOrder = [];
      for (let nPos = 0; nPos < nCount; nPos++) this.aMemberOrder.push(nPos);
      this.aMemberOrder.sort(ScDPRowMembersOrder(this, this.nSortMeasure, this.bSortAscending));
    }

    // handle children

    // for data layout, call only once - sorting measure is always taken from settings
    const nLoopCount = this.bIsDataLayout ? Math.min(1, nCount) : nCount;
    for (let i = 0; i < nLoopCount; i++) {
      const pMember = this.maMemberArray[i]!;
      if (pMember.IsVisible()) pMember.SortMembers(pRefMember);
    }
  }

  GetSortedIndex(nUnsorted: number): number { return !this.aMemberOrder.length ? nUnsorted : this.aMemberOrder[nUnsorted]!; }

  DoAutoShow(pRefMember: ScDPResultMember): void {
    const nCount = this.maMemberArray.length;

    // handle children first, before changing the visible state

    // for data layout, call only once - sorting measure is always taken from settings
    const nLoopCount = this.bIsDataLayout ? 1 : nCount;
    for (let i = 0; i < nLoopCount; i++) {
      const pMember = this.maMemberArray[i]!;
      if (pMember.IsVisible()) pMember.DoAutoShow(pRefMember);
    }

    if (!(this.bAutoShow && this.nAutoCount > 0 && this.nAutoCount < nCount)) return;

    // establish temporary order, hide remaining members

    const aAutoOrder: ScMemberSortOrder = [];
    for (let nPos = 0; nPos < nCount; nPos++) aAutoOrder.push(nPos);

    aAutoOrder.sort(ScDPRowMembersOrder(this, this.nAutoMeasure, !this.bAutoTopItems));

    // look for equal values to the last included one

    let nIncluded = this.nAutoCount;
    const pMember1 = this.maMemberArray[aAutoOrder[nIncluded - 1]!]!;
    const pDataMember1 = pMember1.IsVisible() ? pMember1.GetDataRoot() : null;
    let bContinue = true;
    while (bContinue) {
      bContinue = false;
      if (nIncluded < nCount) {
        const pMember2 = this.maMemberArray[aAutoOrder[nIncluded]!]!;
        const pDataMember2 = pMember2.IsVisible() ? pMember2.GetDataRoot() : null;

        if (lcl_IsEqual(pDataMember1, pDataMember2, this.nAutoMeasure)) {
          ++nIncluded; // include more members if values are equal
          bContinue = true;
        }
      }
    }

    // hide the remaining members

    for (let nPos = nIncluded; nPos < nCount; nPos++) this.maMemberArray[aAutoOrder[nPos]!]!.SetAutoHidden();
  }

  ResetResults(): void {
    const nCount = this.maMemberArray.length;
    for (let i = 0; i < nCount; i++) {
      // sort order doesn't matter
      const pMember = this.maMemberArray[this.bIsDataLayout ? 0 : i]!;
      pMember.ResetResults();
    }
  }

  UpdateRunningTotals(pRefMember: ScDPResultMember, nMeasure: number, rRunning: ScDPRunningTotalState, rTotals: ScDPRowTotals): void {
    let pMember: ScDPResultMember;
    let nMemberMeasure = nMeasure;
    const nCount = this.maMemberArray.length;
    for (let i = 0; i < nCount; i++) {
      const nSorted = !this.aMemberOrder.length ? i : this.aMemberOrder[i]!;

      if (this.bIsDataLayout) {
        pMember = this.maMemberArray[0]!;
        nMemberMeasure = nSorted;
      } else pMember = this.maMemberArray[nSorted]!;

      if (pMember.IsVisible()) {
        if (this.bIsDataLayout) rRunning.AddRowIndex(0, 0);
        else rRunning.AddRowIndex(i, nSorted);
        pMember.UpdateRunningTotals(pRefMember, nMemberMeasure, rRunning, rTotals);
        rRunning.RemoveRowIndex();
      }
    }
  }

  /** pRowIndexes and pColIndexes are -1 terminated arrays (from their start). */
  GetRowReferenceMember(pRelativePos: ScDPRelativePos | null, pName: string | null, pRowIndexes: number[], pColIndexes: number[]): ScDPDataMember | null {
    // get named, previous/next, or first member of this dimension (first existing if pRelativePos and pName are NULL)

    let pColMember: ScDPDataMember | null = null;

    const bFirstExisting = pRelativePos === null && pName === null;
    const nMemberCount = this.maMemberArray.length;
    let nMemberIndex = 0; // unsorted
    let nDirection = 1; // forward if no relative position is used
    if (pRelativePos) {
      nDirection = pRelativePos.nDirection;
      nMemberIndex = pRelativePos.nBasePos + nDirection; // bounds are handled below
    } else if (pName !== null) {
      // search for named member

      let pRowMember: ScDPResultMember | null = this.maMemberArray[this.GetSortedIndex(nMemberIndex)]!;

      //TODO: use ScDPItemData, as in ScDPDimension::IsValidPage?
      while (pRowMember && pRowMember.GetName() !== pName) {
        ++nMemberIndex;
        if (nMemberIndex < nMemberCount) pRowMember = this.maMemberArray[this.GetSortedIndex(nMemberIndex)]!;
        else pRowMember = null;
      }
    }

    let bContinue = true;
    while (bContinue && nMemberIndex >= 0 && nMemberIndex < nMemberCount) {
      let pRowMember: ScDPResultMember | null = this.maMemberArray[this.GetSortedIndex(nMemberIndex)]!;

      // get child members by given indexes

      let nNextRowIndex = 0;
      while ((pRowIndexes[nNextRowIndex] ?? -1) >= 0 && pRowMember) {
        const pRowChild: ScDPResultDimension | null = pRowMember.GetChildDimension();
        if (pRowChild && pRowIndexes[nNextRowIndex]! < pRowChild.GetMemberCount()) pRowMember = pRowChild.GetMember(pRowIndexes[nNextRowIndex]!);
        else pRowMember = null;
        ++nNextRowIndex;
      }

      if (pRowMember && pRelativePos) {
        //  Skip the member if it has hidden details
        //  (because when looking for the details, it is skipped, too).
        //  Also skip if the member is invisible because it has no data,
        //  for consistent ordering.
        if (pRowMember.HasHiddenDetails() || !pRowMember.IsVisible()) pRowMember = null;
      }

      if (pRowMember) {
        pColMember = pRowMember.GetDataRoot();

        let nNextColIndex = 0;
        while ((pColIndexes[nNextColIndex] ?? -1) >= 0 && pColMember) {
          const pColChild: ScDPDataDimension | null = pColMember.GetChildDimension();
          if (pColChild && pColIndexes[nNextColIndex]! < pColChild.GetMemberCount()) pColMember = pColChild.GetMember(pColIndexes[nNextColIndex]!);
          else pColMember = null;
          ++nNextColIndex;
        }
      }

      // continue searching only if looking for first existing or relative position
      bContinue = pColMember === null && (bFirstExisting || pRelativePos !== null);
      nMemberIndex += nDirection;
    }

    return pColMember;
  }

  static GetColReferenceMember(pRelativePos: ScDPRelativePos | null, pName: string | null, nRefDimPos: number, rRunning: ScDPRunningTotalState): ScDPDataMember | null {
    const pColIndexes = rRunning.GetColSorted();
    const pRowIndexes = rRunning.GetRowSorted();

    // get own row member using all indexes

    let pRowMember: ScDPResultMember | null = rRunning.GetRowResRoot();
    let pColMember: ScDPDataMember | null = null;

    let nNextRowIndex = 0;
    while ((pRowIndexes[nNextRowIndex] ?? -1) >= 0 && pRowMember) {
      const pRowChild: ScDPResultDimension | null = pRowMember.GetChildDimension();
      if (pRowChild && pRowIndexes[nNextRowIndex]! < pRowChild.GetMemberCount()) pRowMember = pRowChild.GetMember(pRowIndexes[nNextRowIndex]!);
      else pRowMember = null;
      ++nNextRowIndex;
    }

    // get column (data) members before the reference field
    //TODO: pass rRowParent from ScDPDataMember::UpdateRunningTotals instead

    if (pRowMember) {
      pColMember = pRowMember.GetDataRoot();

      let nNextColIndex = 0;
      let nColSkipped = 0;
      while ((pColIndexes[nNextColIndex] ?? -1) >= 0 && pColMember && nColSkipped < nRefDimPos) {
        const pColChild: ScDPDataDimension | null = pColMember.GetChildDimension();
        if (pColChild && pColIndexes[nNextColIndex]! < pColChild.GetMemberCount()) pColMember = pColChild.GetMember(pColIndexes[nNextColIndex]!);
        else pColMember = null;
        ++nNextColIndex;
        ++nColSkipped;
      }
    }

    // get column member for the reference field

    if (pColMember) {
      const pReferenceDim = pColMember.GetChildDimension();
      if (pReferenceDim) {
        const nReferenceCount = pReferenceDim.GetMemberCount();

        const bFirstExisting = pRelativePos === null && pName === null;
        let nMemberIndex = 0; // unsorted
        let nDirection = 1; // forward if no relative position is used
        pColMember = null; // don't use parent dimension's member if none found
        if (pRelativePos) {
          nDirection = pRelativePos.nDirection;
          nMemberIndex = pRelativePos.nBasePos + nDirection; // bounds are handled below
        } else if (pName !== null) {
          // search for named member

          pColMember = pReferenceDim.GetMember(pReferenceDim.GetSortedIndex(nMemberIndex));

          //TODO: use ScDPItemData, as in ScDPDimension::IsValidPage?
          while (pColMember && pColMember.GetName() !== pName) {
            ++nMemberIndex;
            if (nMemberIndex < nReferenceCount) pColMember = pReferenceDim.GetMember(pReferenceDim.GetSortedIndex(nMemberIndex));
            else pColMember = null;
          }
        }

        let bContinue = true;
        while (bContinue && nMemberIndex >= 0 && nMemberIndex < nReferenceCount) {
          pColMember = pReferenceDim.GetMember(pReferenceDim.GetSortedIndex(nMemberIndex));

          // get column members below the reference field

          let nNextColIndex = nRefDimPos + 1;
          while ((pColIndexes[nNextColIndex] ?? -1) >= 0 && pColMember) {
            const pColChild: ScDPDataDimension | null = pColMember.GetChildDimension();
            if (pColChild && pColIndexes[nNextColIndex]! < pColChild.GetMemberCount()) pColMember = pColChild.GetMember(pColIndexes[nNextColIndex]!);
            else pColMember = null;
            ++nNextColIndex;
          }

          if (pColMember && pRelativePos) {
            //  Skip the member if it has hidden details
            //  (because when looking for the details, it is skipped, too).
            //  Also skip if the member is invisible because it has no data,
            //  for consistent ordering.
            if (pColMember.HasHiddenDetails() || !pColMember.IsVisible()) pColMember = null;
          }

          // continue searching only if looking for first existing or relative position
          bContinue = pColMember === null && (bFirstExisting || pRelativePos !== null);
          nMemberIndex += nDirection;
        }
      } else pColMember = null;
    }

    return pColMember;
  }

  GetMemberCount(): number { return this.maMemberArray.length; }
  GetMember(n: number): ScDPResultMember | null { return this.maMemberArray[n] ?? null; }
  GetMemberOrder(): ScMemberSortOrder { return this.aMemberOrder; }
  SetMemberOrder(r: ScMemberSortOrder): void { this.aMemberOrder = r; }
  IsDataLayout(): boolean { return this.bIsDataLayout; }
  GetName(): string { return this.aDimensionName; }
  IsSortByData(): boolean { return this.bSortByData; }
  IsSortAscending(): boolean { return this.bSortAscending; }
  GetSortMeasure(): number { return this.nSortMeasure; }
  IsAutoShow(): boolean { return this.bAutoShow; }
  IsAutoTopItems(): boolean { return this.bAutoTopItems; }
  GetAutoMeasure(): number { return this.nAutoMeasure; }
  GetAutoCount(): number { return this.nAutoCount; }

  GetFirstChildDimension(): ScDPResultDimension | null {
    if (this.maMemberArray.length) return this.maMemberArray[0]!.GetChildDimension();
    return null;
  }

  FillVisibilityData(rData: ScDPResultVisibilityData): void {
    if (this.IsDataLayout()) return;

    for (const pMember of this.maMemberArray) {
      if (pMember.IsValid()) {
        const aItem = pMember.FillItemData();
        rData.addVisibleMember(this.GetName(), aItem);
        pMember.FillVisibilityData(rData);
      }
    }
  }
}

/** result dimension, data dimension: the data of a dimension (columns or rows) */
export class ScDPDataDimension {
  private readonly pResultData: ScDPResultData;
  private pResultDimension: ScDPResultDimension | null = null; // column
  private readonly maMembers: ScDPDataMember[] = [];
  private bIsDataLayout = false; //! or ptr to IntDimension?

  constructor(pData: ScDPResultData) { this.pResultData = pData; }

  InitFrom(pDim: ScDPResultDimension | null): void { // recursive
    if (!pDim) return;

    this.pResultDimension = pDim;
    this.bIsDataLayout = pDim.IsDataLayout();

    // Go through all result members under the given result dimension, and
    // create a new data member instance for each result member.
    const nCount = pDim.GetMemberCount();
    for (let i = 0; i < nCount; i++) {
      const pResMem = pDim.GetMember(i)!;

      const pNew = new ScDPDataMember(this.pResultData, pResMem);
      this.maMembers.push(pNew);

      if (!this.pResultData.IsLateInit()) {
        //  with LateInit, pResMem hasn't necessarily been initialized yet,
        //  so InitFrom for the new result member is called from its ProcessData method

        const pChildDim = pResMem.GetChildDimension();
        if (pChildDim) pNew.InitFrom(pChildDim);
      }
    }
  }

  ProcessData(aDataMembers: SCROW[], aValues: ScDPValue[], rSubState: ScDPSubTotalState): void {
    // the ScDPItemData array may be modified when stored in ScDPDataMember::ProcessData
    const nCount = this.maMembers.length;
    for (let i = 0; i < nCount; i++) {
      const pMember = this.maMembers[i & 0xffff]!;

      // always first member for data layout dim
      if (this.bIsDataLayout || (aDataMembers.length && pMember.IsNamedItem(aDataMembers[0]!))) {
        const aChildDataMembers = aDataMembers.length > 1 ? aDataMembers.slice(1) : [];
        pMember.ProcessData(aChildDataMembers, aValues, rSubState);
        return;
      }
    }
  }

  FillDataRow(pRefDim: ScDPResultDimension, rFilterCxt: ScDPResultFilterContext, rSequence: DataResult[], nMeasure: number, bIsSubTotalRow: boolean, rSubState: ScDPSubTotalState): void {
    let aDimName = '';
    let bDataLayout = false;
    if (this.pResultDimension) {
      aDimName = this.pResultDimension.GetName();
      bDataLayout = this.pResultDimension.IsDataLayout();
    }

    const aFilterStack = new FilterStack(rFilterCxt.maFilters);
    aFilterStack.pushDimName(aDimName, bDataLayout);

    const rMemberOrder = pRefDim.GetMemberOrder();

    let nMemberMeasure = nMeasure;
    const nCount = this.maMembers.length;
    for (let i = 0; i < nCount; i++) {
      const nSorted = !rMemberOrder.length ? i : rMemberOrder[i]!;

      let nMemberPos = nSorted;
      if (this.bIsDataLayout) {
        nMemberPos = 0;
        nMemberMeasure = nSorted;
      }

      const pRefMember = pRefDim.GetMember(nMemberPos)!;
      if (pRefMember.IsVisible()) { //TODO: here or in ScDPDataMember::FillDataRow ???
        const pDataMember = this.maMembers[nMemberPos & 0xffff]!;
        pDataMember.FillDataRow(pRefMember, rFilterCxt, rSequence, nMemberMeasure, bIsSubTotalRow, rSubState);
      }
    }
    aFilterStack.dispose();
  }

  UpdateDataRow(pRefDim: ScDPResultDimension, nMeasure: number, bIsSubTotalRow: boolean, rSubState: ScDPSubTotalState): void {
    let nMemberMeasure = nMeasure;
    const nCount = this.maMembers.length;
    for (let i = 0; i < nCount; i++) {
      let nMemberPos = i;
      if (this.bIsDataLayout) {
        nMemberPos = 0;
        nMemberMeasure = i;
      }

      // Calculate must be called even if the member is not visible (for use as reference value)
      const pRefMember = pRefDim.GetMember(nMemberPos)!;
      const pDataMember = this.maMembers[nMemberPos & 0xffff]!;
      pDataMember.UpdateDataRow(pRefMember, nMemberMeasure, bIsSubTotalRow, rSubState);
    }
  }

  SortMembers(pRefDim: ScDPResultDimension): void {
    const nCount = this.maMembers.length;

    if (pRefDim.IsSortByData()) {
      // sort members
      const rMemberOrder: ScMemberSortOrder = [];
      for (let nPos = 0; nPos < nCount; nPos++) rMemberOrder.push(nPos);
      rMemberOrder.sort(ScDPColMembersOrder(this, pRefDim.GetSortMeasure(), pRefDim.IsSortAscending()));
      pRefDim.SetMemberOrder(rMemberOrder);
    }

    // handle children

    // for data layout, call only once - sorting measure is always taken from settings
    const nLoopCount = this.bIsDataLayout ? 1 : nCount;
    for (let i = 0; i < nLoopCount; i++) {
      const pRefMember = pRefDim.GetMember(i)!;
      if (pRefMember.IsVisible()) { //TODO: here or in ScDPDataMember ???
        const pDataMember = this.maMembers[i & 0xffff]!;
        pDataMember.SortMembers(pRefMember);
      }
    }
  }

  DoAutoShow(pRefDim: ScDPResultDimension): void {
    const nCount = this.maMembers.length;

    // handle children first, before changing the visible state

    // for data layout, call only once - sorting measure is always taken from settings
    const nLoopCount = this.bIsDataLayout ? 1 : nCount;
    for (let i = 0; i < nLoopCount; i++) {
      const pRefMember = pRefDim.GetMember(i)!;
      if (pRefMember.IsVisible()) { //TODO: here or in ScDPDataMember ???
        const pDataMember = this.maMembers[i]!;
        pDataMember.DoAutoShow(pRefMember);
      }
    }

    if (!(pRefDim.IsAutoShow() && pRefDim.GetAutoCount() > 0 && pRefDim.GetAutoCount() < nCount)) return;

    // establish temporary order, hide remaining members

    const aAutoOrder: ScMemberSortOrder = [];
    for (let nPos = 0; nPos < nCount; nPos++) aAutoOrder.push(nPos);

    aAutoOrder.sort(ScDPColMembersOrder(this, pRefDim.GetAutoMeasure(), !pRefDim.IsAutoTopItems()));

    // look for equal values to the last included one

    let nIncluded = pRefDim.GetAutoCount();
    let pDataMember1: ScDPDataMember | null = this.maMembers[aAutoOrder[nIncluded - 1]!]!;
    if (!pDataMember1.IsVisible()) pDataMember1 = null;
    let bContinue = true;
    while (bContinue) {
      bContinue = false;
      if (nIncluded < nCount) {
        let pDataMember2: ScDPDataMember | null = this.maMembers[aAutoOrder[nIncluded]!]!;
        if (!pDataMember2.IsVisible()) pDataMember2 = null;

        if (lcl_IsEqual(pDataMember1, pDataMember2, pRefDim.GetAutoMeasure())) {
          ++nIncluded; // include more members if values are equal
          bContinue = true;
        }
      }
    }

    // hide the remaining members

    for (let nPos = nIncluded; nPos < nCount; nPos++) pRefDim.GetMember(aAutoOrder[nPos]!)!.SetAutoHidden();
  }

  ResetResults(): void {
    const nCount = this.maMembers.length;
    for (let i = 0; i < nCount; i++) {
      //  sort order doesn't matter
      const nMemberPos = this.bIsDataLayout ? 0 : i;
      this.maMembers[nMemberPos]!.ResetResults();
    }
  }

  GetSortedIndex(nUnsorted: number): number {
    if (!this.pResultDimension) return nUnsorted;
    const rMemberOrder = this.pResultDimension.GetMemberOrder();
    return !rMemberOrder.length ? nUnsorted : rMemberOrder[nUnsorted]!;
  }

  UpdateRunningTotals(pRefDim: ScDPResultDimension, nMeasure: number, bIsSubTotalRow: boolean, rSubState: ScDPSubTotalState, rRunning: ScDPRunningTotalState, rTotals: ScDPRowTotals, rRowParent: ScDPResultMember): void {
    let nMemberMeasure = nMeasure;
    const nCount = this.maMembers.length;
    for (let i = 0; i < nCount; i++) {
      const rMemberOrder = pRefDim.GetMemberOrder();
      const nSorted = !rMemberOrder.length ? i : rMemberOrder[i]!;

      let nMemberPos = nSorted;
      if (this.bIsDataLayout) {
        nMemberPos = 0;
        nMemberMeasure = nSorted;
      }

      const pRefMember = pRefDim.GetMember(nMemberPos)!;
      if (pRefMember.IsVisible()) {
        if (this.bIsDataLayout) rRunning.AddColIndex(0, 0);
        else rRunning.AddColIndex(i, nSorted);

        const pDataMember = this.maMembers[nMemberPos]!;
        pDataMember.UpdateRunningTotals(pRefMember, nMemberMeasure, bIsSubTotalRow, rSubState, rRunning, rTotals, rRowParent);

        rRunning.RemoveColIndex();
      }
    }
  }

  GetMemberCount(): number { return this.maMembers.length; }
  GetMember(n: number): ScDPDataMember | null { return this.maMembers[n] ?? null; }
}

/** This class collects visible members of each dimension and uses that information to create
    filtering criteria (e.g. for drill-down data). */
export class ScDPResultVisibilityData {
  private readonly maDimensions = new Map<string, Map<string, ScDPItemData>>();
  private readonly mpSource: ScDPSource;

  constructor(pSource: ScDPSource) { this.mpSource = pSource; }

  addVisibleMember(rDimName: string, rMemberItem: ScDPItemData): void {
    let rMem = this.maDimensions.get(rDimName);
    if (!rMem) { rMem = new Map(); this.maDimensions.set(rDimName, rMem); }
    rMem.set(rMemberItem.HashKey(), rMemberItem);
  }

  fillFieldFilters(rFilters: Criterion[]): void {
    const aFieldNames = new Map<string, number>();
    const pData = this.mpSource.GetData();
    const nColumnCount = pData.GetColumnCount();
    for (let i = 0; i < nColumnCount; ++i) if (!aFieldNames.has(pData.getDimensionName(i))) aFieldNames.set(pData.getDimensionName(i), i);

    const pDims = this.mpSource.GetDimensionsObject();
    for (const [rDimName, rMem] of this.maDimensions) {
      const aCri = new Criterion();
      const nDimIndex = aFieldNames.get(rDimName);
      if (nDimIndex === undefined)
        // This should never happen!
        continue;

      aCri.mnFieldIndex = nDimIndex;
      const pGrpFilter = new GroupFilter();
      aCri.mpFilter = pGrpFilter;
      for (const rMemItem of rMem.values()) pGrpFilter.addMatchItem(rMemItem);

      const pDim = pDims.getByIndex(nDimIndex)!;
      const pMembers = pDim.GetHierarchiesObject().getByIndex(0)!.GetLevelsObject().getByIndex(0)!.GetMembersObject();
      if (pGrpFilter.getMatchItemCount() < pMembers.getCount()) rFilters.push(aCri);
    }
  }
}
