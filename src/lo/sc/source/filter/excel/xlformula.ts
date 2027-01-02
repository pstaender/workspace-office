// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/xlformula.cxx partial
// @upstream sc/source/filter/inc/xlformula.hxx partial
// XclTokenArrayHelper::GetMultipleOpRefs: the cells of a MULTIPLE.OPERATIONS formula.
import type { FormulaToken } from '../../../../formula/source/core/api/token.ts';
import { ocClose, ocOpen, ocPush, ocSep, ocSpaces, ocTableOp, ocWhitespace } from '../../../../include/formula/opcode.ts';
import { svSingleRef } from '../../../../formula/source/core/api/token.ts';
import { ScAddress } from '../../../inc/address.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { ScTokenArray } from '../../core/tool/token.ts';

/** Contains all cell references that can be extracted from a multiple operations formula. */
export class XclMultipleOpRefs {
  maFmlaScPos = new ScAddress(); /// Position of the (first) formula cell.
  maColFirstScPos = new ScAddress();
  maColRelScPos = new ScAddress();
  maRowFirstScPos = new ScAddress();
  maRowRelScPos = new ScAddress();
  mbDblRefMode = false; /// true = One formula with row and column values.
}

function lclGetAddress(rDoc: ScDocument, rToken: FormulaToken, rPos: ScAddress): ScAddress | null {
  const bIsSingleRef = rToken.GetOpCode() === ocPush && rToken.GetType() === svSingleRef;
  if (!bIsSingleRef) return null;
  const rRef = rToken.GetSingleRef()!;
  return rRef.IsDeleted() ? null : rRef.toAbs(rDoc, rPos);
}

/** XclTokenArrayHelper::GetMultipleOpRefs: the references if the token array is one
    MULTIPLE.OPERATIONS call on single cells and nothing else, otherwise null. */
export function GetMultipleOpRefs(rDoc: ScDocument, rScTokArr: ScTokenArray, rScPos: ScAddress): XclMultipleOpRefs | null {
  const aCode = rScTokArr.GetArray();
  if (!aCode.some((t) => t.GetOpCode() === ocTableOp)) return null;
  const aTokens = aCode.filter((t) => t.GetOpCode() !== ocSpaces && t.GetOpCode() !== ocWhitespace);
  // TableOp ( formula ; colfirst ; colrel [; rowfirst ; rowrel] )
  if (aTokens.length !== 8 && aTokens.length !== 12) return null;
  if (aTokens[0]!.GetOpCode() !== ocTableOp || aTokens[1]!.GetOpCode() !== ocOpen) return null;
  const aRefs: ScAddress[] = [];
  for (let i = 2; i < aTokens.length; i += 2) {
    const aAddr = lclGetAddress(rDoc, aTokens[i]!, rScPos);
    if (!aAddr || aTokens[i + 1]!.GetOpCode() !== (i + 2 === aTokens.length ? ocClose : ocSep)) return null;
    aRefs.push(aAddr);
  }
  const rRefs = new XclMultipleOpRefs();
  rRefs.maFmlaScPos = aRefs[0]!;
  rRefs.maColFirstScPos = aRefs[1]!;
  rRefs.maColRelScPos = aRefs[2]!;
  rRefs.mbDblRefMode = aRefs.length === 5;
  if (rRefs.mbDblRefMode) {
    rRefs.maRowFirstScPos = aRefs[3]!;
    rRefs.maRowRelScPos = aRefs[4]!;
  }
  return rRefs;
}
