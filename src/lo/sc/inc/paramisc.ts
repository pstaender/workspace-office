// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/paramisc.hxx partial
// ScSolveParam (Goal Seek's formula cell, variable cell and target value) and ScGoalSeekSettings
// (document.hxx: the dialog's last entries, kept with the document while it is open).
import { ScAddress } from './address.ts';

export class ScSolveParam {
  aRefFormulaCell: ScAddress;
  aRefVariableCell: ScAddress;
  pStrTargetVal: string | null;

  constructor(rFormulaCell?: ScAddress, rVariableCell?: ScAddress, rTargetValStr?: string) {
    this.aRefFormulaCell = rFormulaCell?.clone() ?? new ScAddress();
    this.aRefVariableCell = rVariableCell?.clone() ?? new ScAddress();
    this.pStrTargetVal = rTargetValStr ?? null;
  }

  equals(r: ScSolveParam): boolean {
    let bEqual = this.aRefFormulaCell.equals(r.aRefFormulaCell) && this.aRefVariableCell.equals(r.aRefVariableCell);

    if (bEqual) {
      if (this.pStrTargetVal === null && r.pStrTargetVal === null) bEqual = true;
      else if (this.pStrTargetVal === null || r.pStrTargetVal === null) bEqual = false;
      else bEqual = this.pStrTargetVal === r.pStrTargetVal;
    }

    return bEqual;
  }
}

export interface ScGoalSeekSettings {
  bDefined: boolean;
  aFormulaCell: ScAddress;
  aVariableCell: ScAddress;
  sTargetValue: string;
}
