// The range Data > Handle Duplicate Records works on.
import { ScRange } from '@lo/sc/inc/address.ts';
import type { Controller } from './controller.ts';

/** The selection shrunk to its data, a single cell extended to the data around it; null without data
    (ScTabViewShell::GetRangeWithSheet and ExtendSingleSelection). */
export function duplicateRecordsRange(c: Controller): ScRange | null {
  const vd = c.view.GetViewData();
  const rDoc = c.sh.GetDocument();
  const nTab = vd.CurrentTabForData();
  const r = vd.GetSimpleArea().rRange;
  if (!vd.GetMarkData().IsMarked()) {
    const a = rDoc.GetDataArea(nTab, r.aStart.Col(), r.aStart.Row(), r.aEnd.Col(), r.aEnd.Row(), true, false);
    const aRange = new ScRange(a.nStartCol, a.nStartRow, nTab, a.nEndCol, a.nEndRow, nTab);
    if (rDoc.IsBlockEmpty(aRange.aStart.Col(), aRange.aStart.Row(), aRange.aEnd.Col(), aRange.aEnd.Row(), nTab)) return null;
    c.view.MarkRange(aRange, false);
    return aRange;
  }
  const s = { rStartCol: r.aStart.Col(), rStartRow: r.aStart.Row(), rEndCol: r.aEnd.Col(), rEndRow: r.aEnd.Row() };
  return rDoc.ShrinkToDataArea(nTab, s) ? new ScRange(s.rStartCol, s.rStartRow, nTab, s.rEndCol, s.rEndRow, nTab) : null;
}
