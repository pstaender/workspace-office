// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/solvrdlg.hxx reduced
// @upstream sc/source/ui/miscdlgs/solvrdlg.cxx reduced
// ScSolverDlg: the logic of Tools > Goal Seek. The web shell renders its fields (formula cell,
// target value, variable cell) and calls BtnHdl for OK. Reduced: the reference fields are typed
// (no reference input by selecting cells: SetReference, RefButton, focus handlers), the error is
// returned instead of shown in a message box (RaiseError), and OK returns the parameter instead
// of dispatching SID_SOLVE.
import { ScRefFlags, type ScAddress, type SCTAB } from '../../../inc/address.ts';
import { CELLTYPE_FORMULA } from '../../../inc/cellvalue.ts';
import { ScSolveParam, type ScGoalSeekSettings } from '../../../inc/paramisc.ts';
import { IsNumberFormat } from '../../../../svl/source/numbers/zforlist.ts';
import type { ScDocument } from '../../core/data/document.ts';

export const ScSolverErr = { SOLVERR_NOFORMULA: 1, SOLVERR_INVALID_FORMULA: 2, SOLVERR_INVALID_VARIABLE: 3, SOLVERR_INVALID_TARGETVALUE: 4 } as const;
export type ScSolverErr = (typeof ScSolverErr)[keyof typeof ScSolverErr];

export const STR_INVALIDVAL = 'Invalid target value.';
export const STR_INVALIDVAR = 'Undefined name for variable cell.';
export const STR_INVALIDFORM = 'Undefined name as formula cell.';
export const STR_NOFORMULA = 'Formula cell must contain a formula.';

export class ScSolverDlg {
  theFormulaCell: ScAddress;
  theVariableCell: ScAddress;
  theTargetValStr = '';
  private readonly pDoc: ScDocument;
  private readonly nCurTab: SCTAB;

  /** The fields' texts (formulaedit, target, varedit). */
  maFormulaCellText = '';
  maTargetValText = '';
  maVariableCellText = '';

  constructor(pDocument: ScDocument, aCursorPos: ScAddress) {
    this.theFormulaCell = aCursorPos.clone();
    this.theVariableCell = aCursorPos.clone();
    this.pDoc = pDocument;
    this.nCurTab = aCursorPos.Tab();
    this.Init();
  }

  private Init(): void {
    const aStr = this.theFormulaCell.Format(ScRefFlags.ADDR_ABS, this.pDoc);

    // If Goal Seek settings are stored in the document, restore them
    const rSettings = this.pDoc.GetGoalSeekSettings();
    if (rSettings.bDefined) {
      this.maFormulaCellText = this.FormatRef(rSettings.aFormulaCell);
      this.maVariableCellText = this.FormatRef(rSettings.aVariableCell);
      this.maTargetValText = rSettings.sTargetValue;
    } else {
      this.maFormulaCellText = aStr;
    }
  }

  /** Upstream formats the kept cells with ADDR_ABS (no sheet); a cell on another sheet needs it. */
  private FormatRef(aAdr: ScAddress): string {
    return aAdr.Format(aAdr.Tab() === this.nCurTab ? ScRefFlags.ADDR_ABS : ScRefFlags.ADDR_ABS_3D, this.pDoc);
  }

  CheckTargetValue(rStrVal: string): boolean {
    const aLang = this.pDoc.GetDefPattern().GetItem('ATTR_LANGUAGE_FORMAT') || 'en-US';
    return IsNumberFormat(rStrVal, aLang) !== null;
  }

  /** OK (BtnHdl): the parameter for SID_SOLVE, or the error to show. */
  BtnHdl(): { aOutParam: ScSolveParam } | { eError: ScSolverErr; sMessage: string } {
    this.theTargetValStr = this.maTargetValText;

    // The following code checks:
    // 1. do the strings contain correct references / defined names?
    // 2. does the formula coordinate refer to a cell containing a formula?
    // 3. has a valid target value been entered?

    const nRes1 = this.theFormulaCell.Parse(this.maFormulaCellText.trim(), this.pDoc);
    const nRes2 = this.theVariableCell.Parse(this.maVariableCellText.trim(), this.pDoc);

    // Remember Goal Seek settings for the next time the dialog opens
    const aSettings: ScGoalSeekSettings = {
      bDefined: true,
      aFormulaCell: this.theFormulaCell.clone(),
      aVariableCell: this.theVariableCell.clone(),
      sTargetValue: this.theTargetValStr,
    };
    this.pDoc.SetGoalSeekSettings(aSettings);

    if ((nRes1 & ScRefFlags.VALID) === ScRefFlags.VALID) {
      if ((nRes2 & ScRefFlags.VALID) === ScRefFlags.VALID) {
        if (this.CheckTargetValue(this.theTargetValStr)) {
          const eType = this.pDoc.GetCellType(this.theFormulaCell.Col(), this.theFormulaCell.Row(), this.theFormulaCell.Tab());

          if (CELLTYPE_FORMULA === eType) {
            const aOutParam = new ScSolveParam(this.theFormulaCell, this.theVariableCell, this.theTargetValStr);
            return { aOutParam };
          } else return this.RaiseError(ScSolverErr.SOLVERR_NOFORMULA);
        } else return this.RaiseError(ScSolverErr.SOLVERR_INVALID_TARGETVALUE);
      } else return this.RaiseError(ScSolverErr.SOLVERR_INVALID_VARIABLE);
    } else return this.RaiseError(ScSolverErr.SOLVERR_INVALID_FORMULA);
  }

  RaiseError(eError: ScSolverErr): { eError: ScSolverErr; sMessage: string } {
    let sMessage = '';
    switch (eError) {
      case ScSolverErr.SOLVERR_NOFORMULA: sMessage = STR_NOFORMULA; break;
      case ScSolverErr.SOLVERR_INVALID_FORMULA: sMessage = STR_INVALIDFORM; break;
      case ScSolverErr.SOLVERR_INVALID_VARIABLE: sMessage = STR_INVALIDVAR; break;
      case ScSolverErr.SOLVERR_INVALID_TARGETVALUE: sMessage = STR_INVALIDVAL; break;
    }
    return { eError, sMessage };
  }
}
