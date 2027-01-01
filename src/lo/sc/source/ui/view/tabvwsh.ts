// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/tabvwsh.hxx reduced
// ScTabViewShell: the spreadsheet view as the application drives it, the top of the view's class
// chain (ScTabView, ScViewFunc, ScDBFunc). The SfxViewShell machinery (slots, dispatcher, shells
// for drawing objects and the edit engine, the sidebar) is the web shell's command table; the
// state the cell and format shells read (GetState) is read by the commands directly.
import { ScRange } from '../../../inc/address.ts';
import type { ScConsolidateParam } from '../../../inc/paramisc.ts';
import { DelCellCmd } from '../../../inc/global.ts';
import type { ScInputOptions } from '../../../inc/inputopt.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import { ScDBFunc } from './dbfunc.ts';

export class ScTabViewShell extends ScDBFunc {
  constructor(rDocSh: ScDocShell, fnInputOptions: () => ScInputOptions) {
    super(rDocSh, fnInputOptions);
  }

  /**
   * HandleDuplicateRecords (tabvwsh4.cxx): the rows (or columns) of a range that repeat an earlier one
   * in the chosen columns (rows), counted from the range's start, removed or selected.
   */
  HandleDuplicateRecords(aRange: ScRange, bRemove: boolean, bIncludesHeaders: boolean, bDuplicateRows: boolean, rSelectedEntries: readonly number[]): void {
    this.Unmark();
    if (!rSelectedEntries.length) return;
    const rDocSh = this.GetViewData().GetDocShell();
    const rDoc = rDocSh.GetDocument();
    const nTab = aRange.aStart.Tab(), nCol1 = aRange.aStart.Col(), nRow1 = aRange.aStart.Row(), nCol2 = aRange.aEnd.Col(), nRow2 = aRange.aEnd.Row();
    /** XCellRangeData::getDataArray: a cell as a number or a text. */
    const data = (nCol: number, nRow: number): number | string => (rDoc.HasValueData(nCol, nRow, nTab) ? rDoc.GetValue(nCol, nRow, nTab) : rDoc.GetString(nCol, nRow, nTab));
    const aFound: number[] = [];
    const aUnion = new Set<string>(); // lcl_CheckInArray
    for (let n = bIncludesHeaders ? 1 : 0; n <= (bDuplicateRows ? nRow2 - nRow1 : nCol2 - nCol1); n++) {
      const aKey = JSON.stringify(rSelectedEntries.map((e) => (bDuplicateRows ? data(nCol1 + e, nRow1 + n) : data(nCol1 + n, nRow1 + e))));
      if (aUnion.has(aKey)) aFound.push(n);
      else aUnion.add(aKey);
    }
    const record = (n: number) => (bDuplicateRows ? new ScRange(nCol1, nRow1 + n, nTab, nCol2, nRow1 + n, nTab) : new ScRange(nCol1 + n, nRow1, nTab, nCol1 + n, nRow2, nTab));
    if (!aFound.length) return;
    if (!bRemove) {
      for (const n of aFound) this.GetViewData().GetMarkData().SetMultiMarkArea(record(n));
      this.GetViewData().GetMarkData().MarkToSimple();
      return;
    }
    const pUndoMgr = rDocSh.GetUndoManager();
    const aUndo = 'Handle Duplicate Records';
    pUndoMgr.EnterListAction(aUndo, aUndo, 0);
    // (from the last one, so that the others keep their places; upstream counts the deleted ones)
    for (const n of aFound.reverse()) {
      if (!rDocSh.GetDocFunc().DeleteCells(record(n), null, bDuplicateRows ? DelCellCmd.CellsUp : DelCellCmd.CellsLeft)) break;
    }
    pUndoMgr.LeaveListAction();
  }

  /** ScDBFunc::Consolidate, and SID_CONSOLIDATE's keeping of the settings. */
  Consolidate(rParam: ScConsolidateParam): boolean {
    const rDocSh = this.GetViewData().GetDocShell();
    if (!rDocSh.DoConsolidate(rParam)) return false;
    this.SetTabNo(rParam.nTab, true);
    rDocSh.GetDocument().SetConsolidateDlgData(rParam);
    return true;
  }

  GetViewShell(): ScTabViewShell { return this; }
}
