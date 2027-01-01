// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/paramisc.hxx partial
// ScSolveParam (Goal Seek's formula cell, variable cell and target value) and ScGoalSeekSettings
// (document.hxx: the dialog's last entries, kept with the document while it is open), and
// ScConsolidateParam (its areas as ranges), ScTabOpParam (Multiple Operations).
import { ScAddress, ScRefAddress, type ScRange } from './address.ts';
import { ScSubTotalFunc } from './global.ts';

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

export interface ScConsolidateParam {
  /** Cursor Position / or start of destination area respectively */
  nCol: number;
  nRow: number;
  nTab: number;
  eFunction: ScSubTotalFunc;
  pDataAreas: ScRange[];
  bByCol: boolean;
  bByRow: boolean;
  /** reference source data */
  bReferenceData: boolean;
}
export const DefaultConsolidateParam = (nCol = 0, nRow = 0, nTab = 0): ScConsolidateParam =>
  ({ nCol, nRow, nTab, eFunction: ScSubTotalFunc.SUBTOTAL_FUNC_SUM, pDataAreas: [], bByCol: false, bByRow: false, bReferenceData: false });

export const ScTabOpMode = { Column: 0, Row: 1, Both: 2 } as const;
export type ScTabOpMode = (typeof ScTabOpMode)[keyof typeof ScTabOpMode];

export class ScTabOpParam {
  aRefFormulaCell = new ScRefAddress();
  aRefFormulaEnd = new ScRefAddress();
  aRefRowCell = new ScRefAddress();
  aRefColCell = new ScRefAddress();
  meMode: ScTabOpMode = ScTabOpMode.Column;
}
