// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/dputil.hxx faithful
// @upstream sc/source/core/data/dputil.cxx faithful
// Helpers of the pivot table: duplicate dimension names, date and number group names, the
// displayed name of a data field. The locale is en-US (ScGlobal::eLnge), the null date
// 1899-12-30, as the number formatter here.
import { approxEqual, approxFloor, doubleToUString, rtl_math_StringFormat } from '../../../../sal/rtl/math.ts';
import { GetInputLineString, GetOutputString, GetStandardFormat, SvNumFormatType } from '../../../../svl/source/numbers/zforlist.ts';
import { ScSubTotalFunc } from '../../../inc/global.ts';
import { DataPilotFieldGroupBy, ScGeneralFunction } from '../../../inc/generalfunction.ts';
import type { ScDPNumGroupInfo } from './dpglobal.ts';
import { ScDPItemData } from './dpitemdata.ts';
import { STR_FUN_TEXT_AVG, STR_FUN_TEXT_COUNT, STR_FUN_TEXT_MAX, STR_FUN_TEXT_MEDIAN, STR_FUN_TEXT_MIN, STR_FUN_TEXT_PRODUCT, STR_FUN_TEXT_STDDEV, STR_FUN_TEXT_SUM, STR_FUN_TEXT_VAR } from './dpstrings.ts';

const LANG = 'en-US'; // ScGlobal::eLnge
const SC_DP_LEAPYEAR = 1648; // arbitrary leap year for date calculations
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NULL_DATE = Date.UTC(1899, 11, 30);
const DAY = 86400000;

/** rtl::math::doubleToUString(f, Automatic, DecimalPlaces_Max, cDecSep, true) */
export function doubleToAutomatic(f: number, cDecSep = '.'): string {
  return doubleToUString(f, rtl_math_StringFormat.Automatic, 17, cDecSep, true);
}

function getTwoDigitString(nValue: number): string {
  let aRet = String(nValue);
  if (aRet.length < 2) aRet = '0' + aRet;
  return aRet;
}

function appendDateStr(fValue: number): string {
  const nFormat = GetStandardFormat(SvNumFormatType.DATE, LANG);
  return GetInputLineString(fValue, nFormat, LANG);
}

function getSpecialDateName(fValue: number, bFirst: boolean): string {
  return (bFirst ? '<' : '>') + appendDateStr(fValue);
}

function lcl_GetSpecialNumGroupName(fValue: number, bFirst: boolean, cDecSeparator: string, bDateValues: boolean): string {
  let aBuffer = bFirst ? '<' : '>';
  if (bDateValues) aBuffer += appendDateStr(fValue);
  else aBuffer += doubleToAutomatic(fValue, cDecSeparator);
  return aBuffer;
}

function lcl_GetNumGroupName(fStartValue: number, rInfo: ScDPNumGroupInfo, cDecSep: string): string {
  const fStep = rInfo.mfStep;
  let fEndValue = fStartValue + fStep;
  if (rInfo.mbIntegerOnly && (rInfo.mbDateValues || !approxEqual(fEndValue, rInfo.mfEnd))) {
    //  The second number of the group label is
    //  (first number + size - 1) if there are only integer numbers,
    //  (first number + size) if any non-integer numbers are involved.
    //  Exception: The last group (containing the end value) is always
    //  shown as including the end value (but not for dates).
    fEndValue -= 1.0;
  }
  if (fEndValue > rInfo.mfEnd && !rInfo.mbAutoEnd) {
    // limit the last group to the end value
    fEndValue = rInfo.mfEnd;
  }
  if (rInfo.mbDateValues) return appendDateStr(fStartValue) + ' - ' + appendDateStr(fEndValue); // with spaces
  return doubleToAutomatic(fStartValue, cDecSep) + '-' + doubleToAutomatic(fEndValue, cDecSep);
}

const aFuncStrIds: (string | null)[] = [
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

export const ScDPUtil = {
  isDuplicateDimension(rName: string): boolean { return rName.endsWith('*'); },

  getSourceDimensionName(rName: string): string { return rName.replace(/\*+$/, ''); },

  /** Get a duplicate index in case the dimension is a duplicate. It returns 0 in case it's an original dimension. */
  getDuplicateIndex(rName: string): number {
    // Count all trailing '*'s.
    const n = rName.length;
    if (!n) return 0;
    let nDupCount = 0;
    for (let p = n - 1; p !== 0; --p, ++nDupCount) if (rName[p] !== '*') break;
    return nDupCount;
  },

  createDuplicateDimensionName(rOriginal: string, nDupCount: number): string {
    if (!nDupCount) return rOriginal;
    return rOriginal + '*'.repeat(nDupCount);
  },

  getDateGroupName(nDatePart: number, nValue: number, fStart: number, fEnd: number): string {
    if (nValue === ScDPItemData.DateFirst) return getSpecialDateName(fStart, true);
    if (nValue === ScDPItemData.DateLast) return getSpecialDateName(fEnd, false);
    switch (nDatePart) {
      case DataPilotFieldGroupBy.YEARS:
        return String(nValue);
      case DataPilotFieldGroupBy.QUARTERS:
        return 'Q' + String(nValue); // getQuarterAbbreviation(nValue-1): nValue is 1-based
      case DataPilotFieldGroupBy.MONTHS:
        return MONTHS_SHORT[nValue - 1] ?? ''; // 0-based, get short name
      case DataPilotFieldGroupBy.DAYS: {
        const aDate = Date.UTC(SC_DP_LEAPYEAR, 0, 1) + (nValue - 1) * DAY; // nValue is 1-based
        const nDays = Math.round((aDate - NULL_DATE) / DAY);
        return GetOutputString(nDays, 'DD MMM', LANG).text; // NF_DATE_SYS_DDMMM
      }
      case DataPilotFieldGroupBy.HOURS:
        //TODO: allow am/pm format?
        return getTwoDigitString(nValue);
      case DataPilotFieldGroupBy.MINUTES:
      case DataPilotFieldGroupBy.SECONDS:
        return ':' + getTwoDigitString(nValue);
      default:
    }
    return 'FIXME: unhandled value';
  },

  getNumGroupStartValue(fValue: number, rInfo: ScDPNumGroupInfo): number {
    if (fValue < rInfo.mfStart && !approxEqual(fValue, rInfo.mfStart)) return -Infinity;
    if (fValue > rInfo.mfEnd && !approxEqual(fValue, rInfo.mfEnd)) return Infinity;
    const fDiff = fValue - rInfo.mfStart;
    let fDiv = approxFloor(fDiff / rInfo.mfStep);
    const fGroupStart = rInfo.mfStart + fDiv * rInfo.mfStep;
    if (approxEqual(fGroupStart, rInfo.mfEnd) && !approxEqual(fGroupStart, rInfo.mfStart)) {
      if (!rInfo.mbDateValues) {
        // A group that would consist only of the end value is not
        // created, instead the value is included in the last group
        // before. So the previous group is used if the calculated group
        // start value is the selected end value.
        fDiv -= 1.0;
        return rInfo.mfStart + fDiv * rInfo.mfStep;
      }
      // For date values, the end value is instead treated as above the
      // limit if it would be a group of its own.
      return rInfo.mfEnd + rInfo.mfStep;
    }
    return fGroupStart;
  },

  getNumGroupName(fValue: number, rInfo: ScDPNumGroupInfo, cDecSep: string): string {
    if (fValue < rInfo.mfStart && !approxEqual(fValue, rInfo.mfStart)) return lcl_GetSpecialNumGroupName(rInfo.mfStart, true, cDecSep, rInfo.mbDateValues);
    if (fValue > rInfo.mfEnd && !approxEqual(fValue, rInfo.mfEnd)) return lcl_GetSpecialNumGroupName(rInfo.mfEnd, false, cDecSep, rInfo.mbDateValues);
    const fDiff = fValue - rInfo.mfStart;
    const fDiv = approxFloor(fDiff / rInfo.mfStep);
    const fGroupStart = rInfo.mfStart + fDiv * rInfo.mfStep;
    if (approxEqual(fGroupStart, rInfo.mfEnd) && !approxEqual(fGroupStart, rInfo.mfStart)) {
      if (rInfo.mbDateValues) {
        //  For date values, the end value is instead treated as above the limit
        //  if it would be a group of its own.
        return lcl_GetSpecialNumGroupName(rInfo.mfEnd, false, cDecSep, rInfo.mbDateValues);
      }
    }
    return lcl_GetNumGroupName(fGroupStart, rInfo, cDecSep);
  },

  getDatePartValue(fValue: number, pInfo: ScDPNumGroupInfo | null, nDatePart: number): number {
    // Start and end are inclusive
    // (End date without a time value is included, with a time value it's not)
    if (pInfo) {
      if (fValue < pInfo.mfStart && !approxEqual(fValue, pInfo.mfStart)) return ScDPItemData.DateFirst;
      if (fValue > pInfo.mfEnd && !approxEqual(fValue, pInfo.mfEnd)) return ScDPItemData.DateLast;
    }
    let nResult = 0;
    if (nDatePart === DataPilotFieldGroupBy.HOURS || nDatePart === DataPilotFieldGroupBy.MINUTES || nDatePart === DataPilotFieldGroupBy.SECONDS) {
      // handle time
      // (do as in the cell functions, ScInterpreter::ScGetHour() etc.)
      // tools::Time::GetClock(fValue, ..., 0): round to whole seconds
      const fTime = fValue - Math.floor(fValue);
      const nSecs = Math.round(fTime * 86400) % 86400;
      const nHour = Math.floor(nSecs / 3600), nMinute = Math.floor((nSecs % 3600) / 60), nSecond = nSecs % 60;
      switch (nDatePart) {
        case DataPilotFieldGroupBy.HOURS: nResult = nHour; break;
        case DataPilotFieldGroupBy.MINUTES: nResult = nMinute; break;
        case DataPilotFieldGroupBy.SECONDS: nResult = nSecond; break;
      }
    } else {
      const aDate = new Date(NULL_DATE + approxFloor(fValue) * DAY);
      switch (nDatePart) {
        case DataPilotFieldGroupBy.YEARS:
          nResult = aDate.getUTCFullYear();
          break;
        case DataPilotFieldGroupBy.QUARTERS:
          nResult = 1 + Math.trunc(aDate.getUTCMonth() / 3); // 1..4
          break;
        case DataPilotFieldGroupBy.MONTHS:
          nResult = aDate.getUTCMonth() + 1; // 1..12
          break;
        case DataPilotFieldGroupBy.DAYS: {
          const nYear = aDate.getUTCFullYear();
          const aYearStart = Date.UTC(nYear, 0, 1);
          nResult = Math.round((aDate.getTime() - aYearStart) / DAY) + 1; // Jan 01 has value 1
          const bLeap = (nYear % 4 === 0 && nYear % 100 !== 0) || nYear % 400 === 0;
          if (nResult >= 60 && !bLeap) {
            // days are counted from 1 to 366 - if not from a leap year, adjust
            ++nResult;
          }
          break;
        }
        default:
      }
    }
    return nResult;
  },

  getDisplayedMeasureName(rName: string, eFunc: ScSubTotalFunc): string {
    const pId = aFuncStrIds[eFunc];
    if (!pId) return rName;
    return pId + // function name
      ' - ' +
      rName; // field name
  },

  toSubTotalFunc(eGenFunc: ScGeneralFunction): ScSubTotalFunc {
    switch (eGenFunc) {
      case ScGeneralFunction.NONE: return ScSubTotalFunc.SUBTOTAL_FUNC_NONE;
      case ScGeneralFunction.SUM: return ScSubTotalFunc.SUBTOTAL_FUNC_SUM;
      case ScGeneralFunction.COUNT: return ScSubTotalFunc.SUBTOTAL_FUNC_CNT2;
      case ScGeneralFunction.AVERAGE: return ScSubTotalFunc.SUBTOTAL_FUNC_AVE;
      case ScGeneralFunction.MEDIAN: return ScSubTotalFunc.SUBTOTAL_FUNC_MED;
      case ScGeneralFunction.MAX: return ScSubTotalFunc.SUBTOTAL_FUNC_MAX;
      case ScGeneralFunction.MIN: return ScSubTotalFunc.SUBTOTAL_FUNC_MIN;
      case ScGeneralFunction.PRODUCT: return ScSubTotalFunc.SUBTOTAL_FUNC_PROD;
      case ScGeneralFunction.COUNTNUMS: return ScSubTotalFunc.SUBTOTAL_FUNC_CNT;
      case ScGeneralFunction.STDEV: return ScSubTotalFunc.SUBTOTAL_FUNC_STD;
      case ScGeneralFunction.STDEVP: return ScSubTotalFunc.SUBTOTAL_FUNC_STDP;
      case ScGeneralFunction.VAR: return ScSubTotalFunc.SUBTOTAL_FUNC_VAR;
      case ScGeneralFunction.VARP: return ScSubTotalFunc.SUBTOTAL_FUNC_VARP;
      case ScGeneralFunction.AUTO: return ScSubTotalFunc.SUBTOTAL_FUNC_NONE;
      default: return ScSubTotalFunc.SUBTOTAL_FUNC_NONE;
    }
  },
};
