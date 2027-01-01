// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/tabopdlg.hxx reduced
// @upstream sc/source/ui/miscdlgs/tabopdlg.cxx reduced
// ScTabOpDlg: the logic of Data > Multiple Operations. The web shell renders its fields (formulas,
// row input cell, column input cell) and calls BtnHdl for OK. Reduced: the reference fields are typed
// (no reference input by selecting cells: SetReference, RefButton, focus handlers), the error is
// returned instead of shown in a message box (RaiseError), and OK returns the parameter instead of
// dispatching SID_TABOP. A cell typed without $ is taken as absolute: upstream's fields are filled with
// absolute references by selecting, and a relative input cell would move along with every result.
import { ConvertDoubleRef, ConvertSingleRef, ScAddress, ScRefAddress, type SCTAB } from '../../../inc/address.ts';
import { ScTabOpMode, ScTabOpParam } from '../../../inc/paramisc.ts';
import type { ScDocument } from '../../core/data/document.ts';

export const ScTabOpErr = {
  TABOPERR_NOFORMULA: 1, TABOPERR_NOCOLROW: 2, TABOPERR_WRONGFORMULA: 3, TABOPERR_WRONGROW: 4,
  TABOPERR_NOCOLFORMULA: 5, TABOPERR_WRONGCOL: 6, TABOPERR_NOROWFORMULA: 7,
} as const;
export type ScTabOpErr = (typeof ScTabOpErr)[keyof typeof ScTabOpErr];

function lcl_Parse(rString: string, rDoc: ScDocument, nCurTab: SCTAB, rStart: ScRefAddress, rEnd: ScRefAddress): boolean {
  const eConv = ScAddress.detailsOOOa1;
  if (rString.includes(':')) return ConvertDoubleRef(rDoc, rString, nCurTab, rStart, rEnd, eConv);
  return ConvertSingleRef(rDoc, rString, nCurTab, rStart, eConv) && ConvertSingleRef(rDoc, rString, nCurTab, rEnd, eConv);
}

export class ScTabOpDlg {
  private readonly pDoc: ScDocument;
  private readonly nCurTab: SCTAB;

  /** The fields' texts (formulas, row, col). */
  maFormulaRangeText = '';
  maRowCellText = '';
  maColCellText = '';

  constructor(pDocument: ScDocument, nTab: SCTAB) {
    this.pDoc = pDocument;
    this.nCurTab = nTab;
  }

  /** OK: the parameter, or the error to show. */
  BtnHdl(): { aOutParam: ScTabOpParam } | { eError: ScTabOpErr } {
    const { pDoc, nCurTab } = this;
    const eConv = ScAddress.detailsOOOa1;
    const aFormulaText = this.maFormulaRangeText.trim(), aRowText = this.maRowCellText.trim(), aColText = this.maColCellText.trim();
    const p = new ScTabOpParam();
    let eMode: ScTabOpMode = ScTabOpMode.Column;
    let nError: ScTabOpErr | 0 = 0;

    // The following code checks:
    // 1. do the strings contain correct cell references / defined names?
    // 2. is formula range row if row is empty or column if column is empty
    //    or single reference if both?
    // 3. is at least one of row or column non-empty?

    if (!aFormulaText) nError = ScTabOpErr.TABOPERR_NOFORMULA;
    else if (!aRowText && !aColText) nError = ScTabOpErr.TABOPERR_NOCOLROW;
    else if (!lcl_Parse(aFormulaText, pDoc, nCurTab, p.aRefFormulaCell, p.aRefFormulaEnd)) nError = ScTabOpErr.TABOPERR_WRONGFORMULA;
    else {
      if (aRowText) {
        if (!ConvertSingleRef(pDoc, aRowText, nCurTab, p.aRefRowCell, eConv)) nError = ScTabOpErr.TABOPERR_WRONGROW;
        else if (!aColText && p.aRefFormulaCell.Col() !== p.aRefFormulaEnd.Col()) nError = ScTabOpErr.TABOPERR_NOCOLFORMULA;
        else eMode = ScTabOpMode.Row;
      }
      if (aColText) {
        if (!ConvertSingleRef(pDoc, aColText, nCurTab, p.aRefColCell, eConv)) nError = ScTabOpErr.TABOPERR_WRONGCOL;
        else if (eMode === ScTabOpMode.Row) eMode = ScTabOpMode.Both; // both
        else if (p.aRefFormulaCell.Row() !== p.aRefFormulaEnd.Row()) nError ||= ScTabOpErr.TABOPERR_NOROWFORMULA;
        else eMode = ScTabOpMode.Column;
      }
    }

    if (nError) return { eError: nError };
    p.meMode = eMode;
    for (const r of [p.aRefFormulaCell, p.aRefFormulaEnd, p.aRefRowCell, p.aRefColCell]) r.Set(r.GetAddress(), false, false, false);
    return { aOutParam: p };
  }
}
