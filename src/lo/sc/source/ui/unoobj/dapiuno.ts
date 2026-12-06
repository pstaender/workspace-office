// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/unoobj/dapiuno.cxx partial
// ScDataPilotConversion: between the functions and the function bits of the dialogs.
import { ScGeneralFunction } from '../../../inc/generalfunction.ts';
import { PivotFunc } from '../../core/data/dpglobal.ts';

export const ScDataPilotConversion = {
  FirstFunc(nBits: PivotFunc): ScGeneralFunction {
    if (nBits & PivotFunc.Sum) return ScGeneralFunction.SUM;
    if (nBits & PivotFunc.Count) return ScGeneralFunction.COUNT;
    if (nBits & PivotFunc.Average) return ScGeneralFunction.AVERAGE;
    if (nBits & PivotFunc.Median) return ScGeneralFunction.MEDIAN;
    if (nBits & PivotFunc.Max) return ScGeneralFunction.MAX;
    if (nBits & PivotFunc.Min) return ScGeneralFunction.MIN;
    if (nBits & PivotFunc.Product) return ScGeneralFunction.PRODUCT;
    if (nBits & PivotFunc.CountNum) return ScGeneralFunction.COUNTNUMS;
    if (nBits & PivotFunc.StdDev) return ScGeneralFunction.STDEV;
    if (nBits & PivotFunc.StdDevP) return ScGeneralFunction.STDEVP;
    if (nBits & PivotFunc.StdVar) return ScGeneralFunction.VAR;
    if (nBits & PivotFunc.StdVarP) return ScGeneralFunction.VARP;
    if (nBits & PivotFunc.Auto) return ScGeneralFunction.AUTO;
    return ScGeneralFunction.NONE;
  },

  FunctionBit(eFunc: ScGeneralFunction): PivotFunc {
    let nRet: PivotFunc = PivotFunc.NONE; // 0
    switch (eFunc) {
      case ScGeneralFunction.SUM: nRet = PivotFunc.Sum; break;
      case ScGeneralFunction.COUNT: nRet = PivotFunc.Count; break;
      case ScGeneralFunction.AVERAGE: nRet = PivotFunc.Average; break;
      case ScGeneralFunction.MEDIAN: nRet = PivotFunc.Median; break;
      case ScGeneralFunction.MAX: nRet = PivotFunc.Max; break;
      case ScGeneralFunction.MIN: nRet = PivotFunc.Min; break;
      case ScGeneralFunction.PRODUCT: nRet = PivotFunc.Product; break;
      case ScGeneralFunction.COUNTNUMS: nRet = PivotFunc.CountNum; break;
      case ScGeneralFunction.STDEV: nRet = PivotFunc.StdDev; break;
      case ScGeneralFunction.STDEVP: nRet = PivotFunc.StdDevP; break;
      case ScGeneralFunction.VAR: nRet = PivotFunc.StdVar; break;
      case ScGeneralFunction.VARP: nRet = PivotFunc.StdVarP; break;
      case ScGeneralFunction.AUTO: nRet = PivotFunc.Auto; break;
      default: break;
    }
    return nRet;
  },
};
