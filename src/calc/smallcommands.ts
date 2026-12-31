// Small Calc commands: View > Value Highlighting (FID_TOGGLESYNTAX), Data > Calculate > Formula to
// Value (SID_CONVERT_FORMULA_TO_VALUE), Edit > Select > Select Visible Rows/Columns
// (SID_SELECT_VISIBLE_ROWS/COLUMNS, ScCellShell::ExecuteEdit in cellsh1.cxx) and Tools > Goal Seek
// (SID_OPENDLG_SOLVE, then SID_SOLVE), Format > Text's change of case (ScCellShell::ExecuteTrans) and
// Insert > Special Character and Formatting Mark.
import type { CommandTable } from '@shell/commands.ts';
import { insertCharCommands } from '@shell/specialchars.ts';
import { TransliterationFlags } from '@lo/i18npool/source/transliteration/transliteration_body.ts';
import { RotateTransliteration } from '@lo/unotools/source/i18n/caserotate.ts';
import { ScRange } from '@lo/sc/inc/address.ts';
import { ViewOption } from '@lo/sc/inc/viewopti.ts';
import type { ScViewData } from '@lo/sc/source/ui/view/viewdata.ts';
import type { Controller } from './controller.ts';

/** SID_SELECT_VISIBLE_ROWS and SID_SELECT_VISIBLE_COLUMNS: the hidden rows (columns) are taken out
    of the selection. */
export function SelectVisible(rData: ScViewData, bRows: boolean): void {
  const rMark = rData.GetMarkData();
  const rDoc = rData.GetDocument();

  rMark.MarkToMulti();

  const aMultiArea = rMark.GetMultiMarkArea().clone();
  const nStartCol = aMultiArea.aStart.Col();
  const nStartRow = aMultiArea.aStart.Row();
  const nEndCol = aMultiArea.aEnd.Col();
  const nEndRow = aMultiArea.aEnd.Row();

  let bChanged = false;
  for (const nTab of rMark) {
    if (bRows) {
      for (let nRow = nStartRow; nRow <= nEndRow; ++nRow) {
        const nLastRow = { value: nRow };
        if (rDoc.RowHidden(nRow, nTab, null, nLastRow)) {
          rMark.SetMultiMarkArea(new ScRange(nStartCol, nRow, nTab, nEndCol, nLastRow.value, nTab), false);
          bChanged = true;
          nRow = nLastRow.value;
        }
      }
    } else {
      for (let nCol = nStartCol; nCol <= nEndCol; ++nCol) {
        const nLastCol = { value: nCol };
        if (rDoc.ColHidden(nCol, nTab, null, nLastCol)) {
          rMark.SetMultiMarkArea(new ScRange(nCol, nStartRow, nTab, nLastCol.value, nEndRow, nTab), false);
          bChanged = true;
          nCol = nLastCol.value;
        }
      }
    }
  }

  if (bChanged && !rMark.HasAnyMultiMarks()) rMark.ResetMark();

  rMark.MarkToSimple();
}

/** The marked range, or the cursor's cell (GetMarkData().GetMarkArea / the cursor in GetState). */
function markRange(c: Controller): ScRange {
  return c.view.GetViewData().GetSimpleArea().rRange;
}

/** ScCellShell's m_aRotateCase. */
const aRotateCase = new RotateTransliteration();
const transliterate = (fnMode: () => TransliterationFlags) => ({
  exec: (c: Controller) => {
    c.view.TransliterateText(fnMode());
    const e = c.sh.GetLastError();
    if (e) { c.setMessage(e); c.sh.ClearLastError(); }
    c.notify();
  },
  enabled: (c: Controller) => !c.edit,
});

export const SMALL_COMMANDS: CommandTable<Controller> = {
  ...insertCharCommands<Controller>((c, s) => c.insertInInput(s)),
  '.uno:ChangeCaseToUpper': transliterate(() => TransliterationFlags.LOWERCASE_UPPERCASE),
  '.uno:ChangeCaseToLower': transliterate(() => TransliterationFlags.UPPERCASE_LOWERCASE),
  '.uno:ChangeCaseRotateCase': transliterate(() => aRotateCase.getNextMode()),
  '.uno:ChangeCaseToSentenceCase': transliterate(() => TransliterationFlags.SENTENCE_CASE),
  '.uno:ChangeCaseToTitleCase': transliterate(() => TransliterationFlags.TITLE_CASE),
  '.uno:ChangeCaseToToggleCase': transliterate(() => TransliterationFlags.TOGGLE_CASE),
  '.uno:ChangeCaseToHalfWidth': transliterate(() => TransliterationFlags.FULLWIDTH_HALFWIDTH),
  '.uno:ChangeCaseToFullWidth': transliterate(() => TransliterationFlags.HALFWIDTH_FULLWIDTH),
  '.uno:ChangeCaseToHiragana': transliterate(() => TransliterationFlags.KATAKANA_HIRAGANA),
  '.uno:ChangeCaseToKatakana': transliterate(() => TransliterationFlags.HIRAGANA_KATAKANA),
  '.uno:ViewValueHighlighting': {
    exec: (c) => { c.viewOptions.SetOption(ViewOption.SYNTAX, !c.viewOptions.GetOption(ViewOption.SYNTAX)); c.saveOptions(); },
    checked: (c) => c.viewOptions.GetOption(ViewOption.SYNTAX),
  },
  '.uno:ConvertFormulaToValue': {
    exec: (c) => {
      c.view.ConvertFormulaToValue();
      const e = c.sh.GetLastError();
      if (e) { c.setMessage(e); c.sh.ClearLastError(); }
      c.notify();
    },
    // Check and see if the marked range has at least one formula cell.
    enabled: (c) => !c.edit && c.sh.GetDocument().HasFormulaCell(markRange(c)),
  },
  '.uno:SelectVisibleRows': {
    exec: (c) => { SelectVisible(c.view.GetViewData(), true); c.view.SelectionChanged(); c.notify(); },
    enabled: (c) => !c.edit,
  },
  '.uno:SelectVisibleColumns': {
    exec: (c) => { SelectVisible(c.view.GetViewData(), false); c.view.SelectionChanged(); c.notify(); },
    enabled: (c) => !c.edit,
  },
  '.uno:GoalSeekDialog': { exec: (c) => { if (c.edit) c.commitEdit('none'); c.setDialog('goalseek'); } },
  // SID_OPENDLG_FUNCTION: the Function Wizard; the pending input is entered first (ScFormulaDlg's
  // InputEnterHandler). Disabled where the selection or the cell may not be edited (ScCellShell::GetState).
  '.uno:FunctionDialog': {
    exec: (c) => { if (c.edit) c.commitEdit('none'); c.setDialog('functionwizard'); },
    enabled: (c) => {
      const vd = c.view.GetViewData();
      const aMarkData = vd.GetMarkData().clone();
      aMarkData.MarkToSimple();
      const aRange = aMarkData.GetMarkArea();
      if (aMarkData.IsMarked()) return c.sh.GetDocument().IsBlockEditable(vd.GetTabNo(), aRange.aStart.Col(), aRange.aStart.Row(), aRange.aEnd.Col(), aRange.aEnd.Row());
      return c.sh.GetDocument().IsBlockEditable(vd.GetTabNo(), vd.GetCurX(), vd.GetCurY(), vd.GetCurX(), vd.GetCurY());
    },
  },
};
