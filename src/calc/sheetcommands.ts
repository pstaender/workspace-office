// The Sheet menu's commands beyond the basic sheet operations: Insert Sheet at End (FID_TAB_APPEND),
// Go to Sheet (SID_CURRENTTAB), Right-To-Left (FID_TAB_RTL) from ScTabViewShell::ExecuteTable
// (tabvwshf.cxx, tabvwsh3.cxx), and Fill Sheets (FID_FILL_TAB), Fill Series (FID_FILL_SERIES)
// and Fill Random Number (SID_RANDOM_NUMBER_GENERATOR_DIALOG) from ScCellShell (cellsh1.cxx),
// with their states (tabvwshf.cxx's GetStateTable, cellsh.cxx's GetBlockState / GetState).
import type { CommandTable } from '@shell/commands.ts';
import type { Controller } from './controller.ts';
import { ScMarkType } from '@lo/sc/source/ui/view/viewdata.ts';

const notEditing = (c: Controller) => !c.edit;

/** FID_FILL_SERIES: a simple area of more than one cell that does not forbid filling. */
export function fillSeriesEnabled(c: Controller): boolean {
  const v = c.view.GetViewData();
  const { eMarkType, rRange } = v.GetSimpleArea();
  const bSimpleArea = eMarkType === ScMarkType.SC_MARK_SIMPLE;
  let bDisable = !bSimpleArea || (rRange.aStart.Col() === rRange.aEnd.Col() && rRange.aStart.Row() === rRange.aEnd.Row());
  if (!bDisable && v.SelectionForbidsCellFill()) bDisable = true;
  return !bDisable;
}

export const SHEET_COMMANDS: CommandTable<Controller> = {
  // FID_TAB_APPEND: Insert Sheet at End
  '.uno:Add': { exec: (c) => c.setDialog('appendsheet'), enabled: (c) => notEditing(c) && c.sh.GetDocument().IsDocEditable() },
  // FID_INS_TABLE_EXT: Insert Sheet from File (the Insert Sheet dialog with From file chosen)
  '.uno:InsertSheetFromFile': { exec: (c) => c.setDialog('insertsheetfile'), enabled: (c) => notEditing(c) && c.sh.GetDocument().IsDocEditable() },
  // SID_CURRENTTAB: Go to Sheet
  '.uno:JumpToTable': { exec: (c) => { c.cancelEdit(); c.setDialog('gototab'); } },
  // FID_TAB_RTL: the selected sheets' direction, one undo list action
  '.uno:SheetRightToLeft': {
    exec: (c) => {
      const v = c.view.GetViewData();
      const rDoc = c.sh.GetDocument();
      const nCurrentTab = v.GetTabNo();
      const rFunc = c.sh.GetDocFunc();
      const bSet = !rDoc.IsLayoutRTL(nCurrentTab);
      const rMark = v.GetMarkData();
      if (rMark.GetSelectCount() !== 0) {
        //  handle several sheets
        const pUndoManager = c.sh.GetUndoManager();
        const aUndo = 'Flip sheet'; // STR_UNDO_TAB_RTL
        pUndoManager.EnterListAction(aUndo, aUndo, 0);
        for (const rTab of rMark) rFunc.SetLayoutRTL(rTab, bSet);
        pUndoManager.LeaveListAction();
      } else rFunc.SetLayoutRTL(nCurrentTab, bSet);
      c.notify();
    },
    enabled: notEditing,
    checked: (c) => c.sh.GetDocument().IsLayoutRTL(c.view.GetViewData().GetTabNo()),
  },
  // FID_FILL_TAB: Fill Sheets, with at least two sheets selected
  '.uno:FillTable': { exec: (c) => c.setDialog('filltable'), enabled: (c) => notEditing(c) && c.view.GetViewData().GetMarkData().GetSelectCount() >= 2 },
  // FID_FILL_SERIES
  '.uno:FillSeries': { exec: (c) => c.setDialog('fillseries'), enabled: (c) => notEditing(c) && fillSeriesEnabled(c) },
  // SID_RANDOM_NUMBER_GENERATOR_DIALOG
  '.uno:RandomNumberGeneratorDialog': {
    exec: (c) => c.setDialog('randomnumber'),
    enabled: (c) => { const v = c.view.GetViewData(); return notEditing(c) && v.GetSimpleArea().eMarkType === ScMarkType.SC_MARK_SIMPLE && !v.SelectionForbidsCellFill(); },
  },
};
