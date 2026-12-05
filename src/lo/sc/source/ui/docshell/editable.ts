// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/editable.hxx faithful
// @upstream sc/source/ui/docshell/editable.cxx partial
// ScEditableTester: whether cells may be changed (sheet protection, parts of array formulas).
// Left out: CreateAndTestView (ScViewFunc::SelectionEditable); the message is the English text
// of the message id.
import type { SCCOL, SCROW, SCTAB, ScRange } from '../../../inc/address.ts';
import { EditAction } from '../../../inc/global.ts';
import type { ScMarkData } from '../../../inc/markdata.ts';
import type { ScDocument } from '../../core/data/document.ts';

export const STR_PROTECTIONERR = 'Protected cells can not be modified.';
export const STR_MATRIXFRAGMENTERR = 'You cannot change only part of an array.';

export class ScEditableTester {
  private mbIsEditable = true;
  private mbOnlyMatrix = true;

  /** @param bNoMatrixAtAll TRUE if there must not be any matrix, not even entirely contained;
      for example in sorting. */
  static CreateAndTestBlock(rDoc: ScDocument, nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, bNoMatrixAtAll = false): ScEditableTester {
    const aTester = new ScEditableTester();
    aTester.TestBlock(rDoc, nTab, nStartCol, nStartRow, nEndCol, nEndRow, bNoMatrixAtAll);
    return aTester;
  }

  static CreateAndTestSelectedBlock(rDoc: ScDocument, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, rMark: ScMarkData): ScEditableTester {
    const aTester = new ScEditableTester();
    aTester.TestSelectedBlock(rDoc, nStartCol, nStartRow, nEndCol, nEndRow, rMark);
    return aTester;
  }

  static CreateAndTestRange(rDoc: ScDocument, rRange: ScRange, eAction: EditAction): ScEditableTester {
    const aTester = new ScEditableTester();
    if (eAction === EditAction.Unknown) aTester.TestRange(rDoc, rRange);
    else aTester.TestRangeForAction(rDoc, rRange, eAction);
    return aTester;
  }

  static CreateAndTestSelection(rDoc: ScDocument, rMark: ScMarkData): ScEditableTester {
    const aTester = new ScEditableTester();
    aTester.TestSelection(rDoc, rMark);
    return aTester;
  }

  static CreateAndTestBlockForAction(rDoc: ScDocument, eAction: EditAction, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, rMark: ScMarkData): ScEditableTester {
    const aTester = new ScEditableTester();
    aTester.TestBlockForActionMark(rDoc, eAction, nStartCol, nStartRow, nEndCol, nEndRow, rMark);
    return aTester;
  }

  // Several calls to the Test... methods check if *all* of the ranges
  // are editable. For several independent checks, Reset() has to be used.
  TestBlock(rDoc: ScDocument, nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, bNoMatrixAtAll = false): void {
    if (this.mbIsEditable || this.mbOnlyMatrix) {
      const bThisMatrix = { v: false };
      if (!rDoc.IsBlockEditable(nTab, nStartCol, nStartRow, nEndCol, nEndRow, bThisMatrix, bNoMatrixAtAll)) {
        this.mbIsEditable = false;
        if (!bThisMatrix.v) this.mbOnlyMatrix = false;
      }
    }
  }

  TestBlockForAction(rDoc: ScDocument, nTab: SCTAB, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, eAction: EditAction): void {
    if (this.mbIsEditable || this.mbOnlyMatrix) {
      this.mbIsEditable = rDoc.IsEditActionAllowed(eAction, nTab, nStartCol, nStartRow, nEndCol, nEndRow);
    }
  }

  TestSelectedBlock(rDoc: ScDocument, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, rMark: ScMarkData): void {
    const nTabCount = rDoc.GetTableCount();
    for (const rTab of rMark) {
      if (rTab >= nTabCount) break;
      this.TestBlock(rDoc, rTab, nStartCol, nStartRow, nEndCol, nEndRow, false);
    }
  }

  TestRange(rDoc: ScDocument, rRange: ScRange): void {
    const nStartCol = rRange.aStart.Col();
    const nStartRow = rRange.aStart.Row();
    const nStartTab = rRange.aStart.Tab();
    const nEndCol = rRange.aEnd.Col();
    const nEndRow = rRange.aEnd.Row();
    const nEndTab = rRange.aEnd.Tab();
    for (let nTab = nStartTab; nTab <= nEndTab; nTab++) this.TestBlock(rDoc, nTab, nStartCol, nStartRow, nEndCol, nEndRow, false);
  }

  TestRangeForAction(rDoc: ScDocument, rRange: ScRange, eAction: EditAction): void {
    const nStartCol = rRange.aStart.Col();
    const nStartRow = rRange.aStart.Row();
    const nStartTab = rRange.aStart.Tab();
    const nEndCol = rRange.aEnd.Col();
    const nEndRow = rRange.aEnd.Row();
    const nEndTab = rRange.aEnd.Tab();
    for (let nTab = nStartTab; nTab <= nEndTab; nTab++) this.TestBlockForAction(rDoc, nTab, nStartCol, nStartRow, nEndCol, nEndRow, eAction);
  }

  TestSelection(rDoc: ScDocument, rMark: ScMarkData): void {
    if (this.mbIsEditable || this.mbOnlyMatrix) {
      const bThisMatrix = { v: false };
      if (!rDoc.IsSelectionEditable(rMark, bThisMatrix)) {
        this.mbIsEditable = false;
        if (!bThisMatrix.v) this.mbOnlyMatrix = false;
      }
    }
  }

  /** TestBlockForAction(rDoc, eAction, nStartCol, nStartRow, nEndCol, nEndRow, rMark) */
  TestBlockForActionMark(rDoc: ScDocument, eAction: EditAction, nStartCol: SCCOL, nStartRow: SCROW, nEndCol: SCCOL, nEndRow: SCROW, rMark: ScMarkData): void {
    this.mbOnlyMatrix = false;
    for (const rTab of rMark) {
      if (!this.mbIsEditable) return;
      this.mbIsEditable = rDoc.IsEditActionAllowed(eAction, rTab, nStartCol, nStartRow, nEndCol, nEndRow);
    }
  }

  IsEditable(): boolean { return this.mbIsEditable; }
  IsFormatEditable(): boolean { return this.mbIsEditable || this.mbOnlyMatrix; }

  GetMessageId(): string {
    if (this.mbIsEditable) return '';
    else if (this.mbOnlyMatrix) return STR_MATRIXFRAGMENTERR;
    else return STR_PROTECTIONERR;
  }
}
