// SPDX-License-Identifier: MPL-2.0
// @upstream sc/inc/undorangename.hxx faithful
// @upstream sc/source/ui/undo/undorangename.cxx faithful
// ScUndoAllRangeNames: the names of the document and of every sheet before and after the Manage
// Names dialog; ScUndoAddRangeData: one name added by the Define Name dialog. The range name maps
// are JS maps keyed by the sheet's name or STR_GLOBAL_RANGE_NAME; the ScAreasChanged broadcast is
// the document shell's repaint.
import type { SCTAB } from '../../../inc/address.ts';
import type { ScRangeData, ScRangeName } from '../../core/tool/rangenam.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import { ScSimpleUndo } from './undobase.ts';

/** STR_UNDO_RANGENAMES */
export const STR_UNDO_RANGENAMES = 'Edit range names';

/**
 * Undo for named ranges, both of global and sheet-local scopes.
 */
export class ScUndoAllRangeNames extends ScSimpleUndo {
  private m_OldNames = new Map<string, ScRangeName>();
  private m_NewNames = new Map<string, ScRangeName>();

  constructor(rDocSh: ScDocShell, rOldNames: Map<string, ScRangeName>, rNewNames: Map<string, ScRangeName>) {
    super(rDocSh);
    const rDoc = rDocSh.GetDocument();
    for (const [rName, pRangeName] of rOldNames) this.m_OldNames.set(rName, pRangeName.clone(rDoc));

    for (const [rName, it] of rNewNames) this.m_NewNames.set(rName, it.clone(rDoc));
  }

  override Undo(): void {
    this.DoChange(this.m_OldNames);
  }

  override Redo(): void {
    this.DoChange(this.m_NewNames);
  }

  override GetComment(): string { return STR_UNDO_RANGENAMES; }

  private DoChange(rNames: Map<string, ScRangeName>): void {
    const rDoc = this.rDocShell.GetDocument();

    rDoc.PreprocessAllRangeNamesUpdate(rNames);
    rDoc.SetAllRangeNames(rNames);
    rDoc.CompileHybridFormula();

    this.rDocShell.PostDataChanged();
  }
}

export class ScUndoAddRangeData extends ScSimpleUndo {
  private mpRangeData: ScRangeData;
  private mnTab: SCTAB;

  /** nTab: the sheet of a sheet-local name, -1 for a global one. */
  constructor(rDocSh: ScDocShell, pRangeData: ScRangeData, nTab: SCTAB) {
    super(rDocSh);
    this.mpRangeData = pRangeData.clone();
    this.mnTab = nTab;
  }

  override Undo(): void {
    const rDoc = this.rDocShell.GetDocument();
    let pRangeName: ScRangeName | null = null;
    if (this.mnTab === -1) pRangeName = rDoc.GetRangeName();
    else pRangeName = rDoc.GetRangeName(this.mnTab);
    pRangeName!.erase(this.mpRangeData);
    this.rDocShell.PostDataChanged();
  }

  override Redo(): void {
    const rDoc = this.rDocShell.GetDocument();
    let pRangeName: ScRangeName | null = null;
    if (this.mnTab === -1) pRangeName = rDoc.GetRangeName();
    else pRangeName = rDoc.GetRangeName(this.mnTab);
    pRangeName!.insert(this.mpRangeData.clone());
    this.rDocShell.PostDataChanged();
  }

  override GetComment(): string { return STR_UNDO_RANGENAMES; }
}
