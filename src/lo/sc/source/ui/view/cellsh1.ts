// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/view/cellsh1.cxx reduced
// Cases of ScCellShell::ExecuteEdit whose logic is more than a call: FID_FILL_SERIES (the Fill
// Series dialog's preset from the selection, then ScViewFunc::FillSeries). The web shell shows the
// dialog between CreateFillSeriesDlg and ExecuteFillSeries; recording the request is left out.
import { CELLTYPE_STRING } from '../../../inc/cellvalue.ts';
import { FillCmd, FillDateCmd, FillDir } from '../../../inc/global.ts';
import { GetType, SvNumFormatType } from '../../../../svl/source/numbers/zforlist.ts';
import { Date as ToolsDate } from '../../../../tools/source/datetime/tdate.ts';
import { MAXDOUBLE } from '../../core/data/table4.ts';
import { FDS_OPT_HORZ, FDS_OPT_NONE, FDS_OPT_VERT, ScFillSeriesDlg } from '../miscdlgs/filldlg.ts';
import type { ScTabViewShell } from './tabvwsh.ts';

/** FID_FILL_SERIES up to the dialog: null when the selection forbids filling. */
export function CreateFillSeriesDlg(pTabViewShell: ScTabViewShell): ScFillSeriesDlg | null {
  const rViewData = pTabViewShell.GetViewData();
  if (rViewData.SelectionForbidsCellFill())
    // Slot should be already disabled, but in case it wasn't
    // don't even attempt to do the evaluation and popup a
    // dialog.
    return null;

  let nPossDir = FDS_OPT_NONE;
  let eFillDir: FillDir = FillDir.FILL_TO_BOTTOM;
  let eFillCmd: FillCmd = FillCmd.FILL_LINEAR;
  let eFillDateCmd: FillDateCmd = FillDateCmd.FILL_DAY;
  let fStartVal = MAXDOUBLE;
  let fIncVal = 1;
  const fMaxVal = MAXDOUBLE;
  void fStartVal;

  const aRange = rViewData.GetSimpleArea().rRange;
  const nStartCol = aRange.aStart.Col(), nStartRow = aRange.aStart.Row(), nStartTab = aRange.aStart.Tab();
  const nEndCol = aRange.aEnd.Col(), nEndRow = aRange.aEnd.Row();

  if (nStartCol !== nEndCol) {
    nPossDir |= FDS_OPT_HORZ;
    eFillDir = FillDir.FILL_TO_RIGHT;
  }

  if (nStartRow !== nEndRow) {
    nPossDir |= FDS_OPT_VERT;
    eFillDir = FillDir.FILL_TO_BOTTOM;
  }

  const rDoc = rViewData.GetDocument();
  const aLang = rDoc.GetDefPattern().GetItem('ATTR_LANGUAGE_FORMAT') || 'en-US';

  const aPrivFormat = rDoc.GetNumberFormat(nStartCol, nStartRow, nStartTab);
  const eCellType = rDoc.GetCellType(nStartCol, nStartRow, nStartTab);
  const nSelectHeight = nEndRow - nStartRow + 1;
  const nSelectWidth = nEndCol - nStartCol + 1;

  const nPrivType = GetType(aPrivFormat, aLang);
  if (nPrivType === SvNumFormatType.DATE || nPrivType === SvNumFormatType.DATETIME) { // nPrivType & SvNumFormatType::DATE
    eFillCmd = FillCmd.FILL_DATE;
  } else if (eCellType === CELLTYPE_STRING) {
    eFillCmd = FillCmd.FILL_AUTO;
  }

  let aStartStr = '';

  //  suggest default Startvalue only, when just 1 row or column
  if (nStartCol === nEndCol || nStartRow === nEndRow) {
    let fInputEndVal = 0.0;
    let aEndStr = '';

    aStartStr = rDoc.GetInputString(nStartCol, nStartRow, nStartTab);
    fStartVal = rDoc.GetValue(nStartCol, nStartRow, nStartTab);

    if (eFillDir === FillDir.FILL_TO_BOTTOM && nStartRow < nEndRow) {
      aEndStr = rDoc.GetInputString(nStartCol, nStartRow + 1, nStartTab);
      if (aEndStr) {
        fInputEndVal = rDoc.GetValue(nStartCol, nStartRow + 1, nStartTab);
        fIncVal = fInputEndVal - fStartVal;
      }
    } else {
      if (nStartCol < nEndCol) {
        aEndStr = rDoc.GetInputString(nStartCol + 1, nStartRow, nStartTab);
        if (aEndStr) {
          fInputEndVal = rDoc.GetValue(nStartCol + 1, nStartRow, nStartTab);
          fIncVal = fInputEndVal - fStartVal;
        }
      }
    }
    if (eFillCmd === FillCmd.FILL_DATE) {
      const rNullDate = new ToolsDate(30, 12, 1899);
      const aStartDate = new ToolsDate(rNullDate);
      aStartDate.AddDays(fStartVal);
      const aEndDate = new ToolsDate(rNullDate);
      aEndDate.AddDays(fInputEndVal);
      let fTempDate = 0;

      if (aStartDate.GetYear() !== aEndDate.GetYear()) {
        eFillDateCmd = FillDateCmd.FILL_YEAR;
        fTempDate = aEndDate.GetYear() - aStartDate.GetYear();
      }
      if (aStartDate.GetMonth() !== aEndDate.GetMonth()) {
        eFillDateCmd = FillDateCmd.FILL_MONTH;
        fTempDate = fTempDate * 12 + aEndDate.GetMonth() - aStartDate.GetMonth();
      }
      if (aStartDate.GetDay() === aEndDate.GetDay()) {
        fIncVal = fTempDate;
      }
    }
  }
  const pDlg = new ScFillSeriesDlg(rDoc, eFillDir, eFillCmd, eFillDateCmd, aStartStr, fIncVal, fMaxVal, nSelectHeight, nSelectWidth, nPossDir);

  if (nStartCol !== nEndCol && nStartRow !== nEndRow) {
    pDlg.SetEdStartValEnabled(false);
  }
  return pDlg;
}

/** FID_FILL_SERIES after the dialog's OK. */
export function ExecuteFillSeries(pTabViewShell: ScTabViewShell, pDlg: ScFillSeriesDlg): void {
  const aRange = pTabViewShell.GetViewData().GetSimpleArea().rRange;
  const eFillDir = pDlg.GetFillDir();
  const eFillCmd = pDlg.GetFillCmd();
  const eFillDateCmd = pDlg.GetFillDateCmd();

  if (eFillCmd === FillCmd.FILL_AUTO) {
    const aStr = pDlg.GetStartStr();
    if (aStr) pTabViewShell.EnterData(aRange.aStart.Col(), aRange.aStart.Row(), aRange.aStart.Tab(), aStr);
  }
  const fStartVal = pDlg.GetStart();
  const fIncVal = pDlg.GetStep();
  const fMaxVal = pDlg.GetMax();

  //nScFillModeMouseModifier = 0; // no Ctrl/Copy
  pTabViewShell.FillSeries(eFillDir, eFillCmd, eFillDateCmd, fStartVal, fIncVal, fMaxVal);
}
