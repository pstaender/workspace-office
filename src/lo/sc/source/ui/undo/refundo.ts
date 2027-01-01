// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/refundo.hxx reduced
// @upstream sc/source/ui/undo/refundo.cxx reduced
// ScRefUndoData: the document-level data with references that an insertion or deletion of cells
// or sheets may change, saved for undo. Reduced to the global named expressions, the Detective's
// operations and the sheets with circles around invalid data; the database ranges, print ranges, pivot tables, chart listeners, area links and UNO
// references are not in the model. Two name lists are equal when they hold the same names with
// the same symbols.
import type { ScDetOpList } from '../../../inc/detdata.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { ScRangeName } from '../../core/tool/rangenam.ts';

function lcl_Equal(a: ScRangeName, b: ScRangeName): boolean {
  if (a.size() !== b.size()) return false;
  const m = new Map<string, string>();
  for (const d of a.begin()) m.set(d.GetUpperName(), d.GetSymbol());
  for (const d of b.begin()) if (m.get(d.GetUpperName()) !== d.GetSymbol()) return false;
  return true;
}

export class ScRefUndoData {
  private pRangeName: ScRangeName | null = null;
  private pDetOpList: ScDetOpList | null = null;
  private aMarkInvalid: number[];

  constructor(rDoc: ScDocument) {
    const pOldRanges = rDoc.GetRangeName();
    if (pOldRanges && !pOldRanges.empty()) this.pRangeName = pOldRanges.clone(rDoc);
    this.pDetOpList = rDoc.GetDetOpList()?.clone() ?? null;
    this.aMarkInvalid = rDoc.maTabs.flatMap((t, i) => (t?.m_bMarkInvalid ? [i] : []));
  }

  DeleteUnchanged(rDoc: ScDocument): void {
    if (this.pRangeName) {
      const pNewRanges = rDoc.GetRangeName();
      if (pNewRanges && lcl_Equal(this.pRangeName, pNewRanges)) this.pRangeName = null;
    }
    if (this.pDetOpList) {
      const pNewDetOp = rDoc.GetDetOpList();
      if (pNewDetOp && this.pDetOpList.equals(pNewDetOp)) this.pDetOpList = null;
    }
  }

  DoUndo(rDoc: ScDocument, bUndoRefFirst: boolean): void {
    void bUndoRefFirst;
    if (this.pDetOpList) rDoc.SetDetOpList(this.pDetOpList.clone());
    for (const nTab of this.aMarkInvalid) { const pTab = rDoc.FetchTable(nTab); if (pTab) pTab.m_bMarkInvalid = true; }
    if (this.pRangeName) {
      rDoc.SetRangeName(this.pRangeName.clone(rDoc));
      // CompileAll: the formulas look their names up again when calculated
      rDoc.SetAllFormulasDirty();
    }
  }
}
