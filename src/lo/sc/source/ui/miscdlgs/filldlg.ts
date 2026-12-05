// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/filldlg.hxx reduced
// @upstream sc/source/ui/miscdlgs/filldlg.cxx reduced
// ScFillSeriesDlg (Sheet > Fill Cells > Fill Series): the direction, the series type, the time
// unit, and the start, end and increment values. The weld controls are fields the web shell shows
// and edits; Init's enabled states are flags (mbStartEnabled, the directions' mnPossDir, the time
// unit and the increment/end following the type as DisableHdl does), and OKHdl answers whether
// the values are valid (else the shell shows SCSTR_VALERR and focuses the wrong field).
import { FillCmd, FillDateCmd, FillDir } from '../../../inc/global.ts';
import { GetInputLineString, IsNumberFormat } from '../../../../svl/source/numbers/zforlist.ts';
import { MAXDOUBLE } from '../../core/data/table4.ts';
import type { ScDocument } from '../../core/data/document.ts';

export const SCSTR_VALERR = 'Invalid value';

// scui_def.hxx ("from filldlg.hxx")
export const FDS_OPT_NONE = 0;
export const FDS_OPT_HORZ = 1;
export const FDS_OPT_VERT = 2;

export class ScFillSeriesDlg {
  private readonly aStartStrVal: string;
  private readonly rDoc: ScDocument;
  private readonly m_nSelectHeight: number;
  private readonly m_nSelectWidth: number;
  private readonly aLang: string;

  theFillDir: FillDir;
  theFillCmd: FillCmd;
  theFillDateCmd: FillDateCmd;
  fStartVal = MAXDOUBLE;
  fIncrement: number;
  fEndVal: number;

  // the controls
  maStartVal = '';
  maEndVal = '';
  maIncrement = '';
  /** which directions can be chosen (FDS_OPT_*) */
  readonly mnPossDir: number;
  mbStartEnabled = true;

  constructor(rDocument: ScDocument, eFillDir: FillDir, eFillCmd: FillCmd, eFillDateCmd: FillDateCmd, aStartStr: string, fStep: number, fMax: number, nSelectHeight: number, nSelectWidth: number, nPossDir: number) {
    this.aStartStrVal = aStartStr;
    this.rDoc = rDocument;
    this.theFillDir = eFillDir;
    this.theFillCmd = eFillCmd;
    this.theFillDateCmd = eFillDateCmd;
    this.fIncrement = fStep;
    this.fEndVal = fMax;
    this.m_nSelectHeight = nSelectHeight;
    this.m_nSelectWidth = nSelectWidth;
    this.mnPossDir = nPossDir;
    this.aLang = rDocument.GetDefPattern().GetItem('ATTR_LANGUAGE_FORMAT') || 'en-US';
    this.Init();
  }

  SetEdStartValEnabled(bFlag: boolean): void { this.mbStartEnabled = bFlag; }

  /** Whether a direction's radio button is enabled. */
  IsDirEnabled(eDir: FillDir): boolean {
    if (this.mnPossDir === FDS_OPT_NONE) return false;
    if (this.mnPossDir === FDS_OPT_HORZ) return eDir === FillDir.FILL_TO_LEFT || eDir === FillDir.FILL_TO_RIGHT;
    if (this.mnPossDir === FDS_OPT_VERT) return eDir === FillDir.FILL_TO_BOTTOM || eDir === FillDir.FILL_TO_TOP;
    return true;
  }

  /** DisableHdl: the time unit only for dates, the increment and end value not for AutoFill. */
  IsTimeUnitEnabled(): boolean { return this.theFillCmd === FillCmd.FILL_DATE; }
  IsIncrementEnabled(): boolean { return this.theFillCmd !== FillCmd.FILL_AUTO; }

  private Init(): void {
    this.fStartVal = MAXDOUBLE;

    this.maStartVal = this.aStartStrVal;

    const aIncrTxt = GetInputLineString(this.fIncrement, 'General', this.aLang);
    this.maIncrement = aIncrTxt;

    let aEndTxt = '';
    if (this.fEndVal !== MAXDOUBLE) aEndTxt = GetInputLineString(this.fEndVal, 'General', this.aLang);
    this.maEndVal = aEndTxt;
  }

  private IsNumber(s: string): number | null { return IsNumberFormat(s, this.aLang)?.value ?? null; }

  /** The wrong field ('start', 'increment', 'end'), or null when the values are valid. */
  CheckValues(): 'start' | 'increment' | 'end' | null {
    const aStartStr = this.maStartVal;
    const aIncStr = this.maIncrement;
    const aEndStr = this.maEndVal;
    let v: number | null;

    // If entry is filled, capture value before handling special cases.
    if (aStartStr && this.theFillCmd !== FillCmd.FILL_AUTO) {
      if ((v = this.IsNumber(aStartStr)) === null) return 'start';
      this.fStartVal = v;
    }
    if (aIncStr) {
      if ((v = this.IsNumber(aIncStr)) === null) return 'increment';
      this.fIncrement = v;
    }
    if (aEndStr) {
      if ((v = this.IsNumber(aEndStr)) === null) return 'end';
      this.fEndVal = v;
    }

    if (this.theFillCmd === FillCmd.FILL_LINEAR && aEndStr && !aStartStr !== !aIncStr && ((this.m_nSelectHeight === 1) !== (this.m_nSelectWidth === 1))) {
      const nStepAmount = (this.theFillDir === FillDir.FILL_TO_BOTTOM || this.theFillDir === FillDir.FILL_TO_TOP) ? this.m_nSelectHeight - 1 : this.m_nSelectWidth - 1;
      if (!aStartStr) this.fStartVal = this.fEndVal - this.fIncrement * nStepAmount;
      if (!aIncStr && nStepAmount !== 0) this.fIncrement = (this.fEndVal - this.fStartVal) / nStepAmount;
    } else {
      if (!aStartStr || this.theFillCmd === FillCmd.FILL_AUTO) this.fStartVal = MAXDOUBLE;
      if (!aIncStr) return 'increment';
      if (!aEndStr) this.fEndVal = (this.fIncrement < 0) ? -MAXDOUBLE : MAXDOUBLE;
    }
    return null;
  }

  /** OKHdl with the chosen buttons already in theFillDir, theFillCmd and theFillDateCmd. */
  OKHdl(): 'start' | 'increment' | 'end' | null { return this.CheckValues(); }

  GetFillDir(): FillDir { return this.theFillDir; }
  GetFillCmd(): FillCmd { return this.theFillCmd; }
  GetFillDateCmd(): FillDateCmd { return this.theFillDateCmd; }
  GetStart(): number { return this.fStartVal; }
  GetStep(): number { return this.fIncrement; }
  GetMax(): number { return this.fEndVal; }
  GetStartStr(): string { return this.maStartVal; }
}
