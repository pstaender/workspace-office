// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/undoconvert.hxx faithful
// @upstream sc/source/ui/undo/undoconvert.cxx reduced
// sc::UndoFormulaToValue: undo of Data > Calculate > Formula to Value, which swaps the kept formulas
// with the values in the document. Reduced: the view does not select the block
// (ScUndoUtil::MarkSimpleBlock).
import { TableValues } from '../../../inc/cellvalues.ts';
import { PaintPartFlags, type ScDocShell } from '../docshell/docsh.ts';
import { ScSimpleUndo } from './undobase.ts';

export const STR_UNDO_FORMULA_TO_VALUE = 'Convert Formula To Value';

export class UndoFormulaToValue extends ScSimpleUndo {
  private maUndoValues: TableValues;

  constructor(rDocSh: ScDocShell, rUndoValues: TableValues) {
    super(rDocSh);
    this.maUndoValues = new TableValues(rUndoValues.getRange());
    this.maUndoValues.swap(rUndoValues);
  }

  override GetComment(): string { return STR_UNDO_FORMULA_TO_VALUE; }

  override Undo(): void { this.Execute(); }

  override Redo(): void { this.Execute(); }

  private Execute(): void {
    const rDoc = this.rDocShell.GetDocument();
    rDoc.SwapNonEmpty(this.maUndoValues);

    const r = this.maUndoValues.getRange();
    this.rDocShell.PostPaint(r, PaintPartFlags.Grid);
    this.rDocShell.PostDataChanged();
    for (let nTab = r.aStart.Tab(); nTab <= r.aEnd.Tab(); ++nTab) rDoc.BroadcastRange(nTab, r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row());
  }
}
