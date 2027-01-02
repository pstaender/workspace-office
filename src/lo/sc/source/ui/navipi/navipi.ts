// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/navipi/navipi.cxx reduced
//
// The Navigator window's own controls (ScNavigatorDlg): the column and row to go to, and Data
// Range, Start and End, as functions of the view. Left out: the scenarios, the drag mode, the
// list of open documents, and the window itself (src/calc/ui/Navigator.tsx).
import { AlphaToCol, ScRange, type SCCOL, type SCROW } from '../../../inc/address.ts';
import type { ScDocument } from '../../core/data/document.ts';
import { ScFollowMode } from '../view/viewdata.ts';
import type { ScTabView } from '../view/tabview.ts';

/** ParseRowInputHdl (NumToAlpha, AlphaToNum): a column's letters or number, as its number from 1; 0 when it is neither. */
export function ParseColumnInput(rDoc: ScDocument, rStrCol: string): number {
  const nMaxCol = rDoc.MaxCol() + 1;
  if (/^[0-9]+$/.test(rStrCol)) return Math.max(1, Math.min(nMaxCol, parseInt(rStrCol, 10)));
  if (!/^[A-Za-z]+$/.test(rStrCol)) return 0;
  const nColumn = AlphaToCol(rDoc, rStrCol.toUpperCase()) as number;
  return nColumn < 0 ? nMaxCol : nColumn + 1;
}

/** SetCurrentCell: the cursor to a cell; a selection with the cell in it stays. */
export function SetCurrentCell(rView: ScTabView, nColNo: SCCOL, nRowNo: SCROW): void {
  const rData = rView.GetViewData();
  if (nColNo === rData.GetCurX() && nRowNo === rData.GetCurY()) return;
  const bUnmark = !rData.GetMarkData().IsCellMarked(nColNo, nRowNo); // cancel selection
  rView.MoveCursorAbs(nColNo, nRowNo, ScFollowMode.SC_FOLLOW_JUMP, false, false, false, !bUnmark);
}

/** The selection, or without one the data area around the cursor (which Data Range would select). */
function GetDataArea(rView: ScTabView): ScRange {
  const rData = rView.GetViewData();
  const rMark = rData.GetMarkData();
  if (rMark.IsMarked()) return rMark.GetMarkArea();
  const nTab = rData.CurrentTabForData(), nCol = rData.GetCurX(), nRow = rData.GetCurY();
  const r = rData.GetDocument().GetDataArea(nTab, nCol, nRow, nCol, nRow, true, false);
  return new ScRange(r.nStartCol, r.nStartRow, nTab, r.nEndCol, r.nEndRow, nTab);
}

export function StartOfDataArea(rView: ScTabView): void {
  const { aStart } = GetDataArea(rView);
  SetCurrentCell(rView, aStart.Col(), aStart.Row());
}

export function EndOfDataArea(rView: ScTabView): void {
  const { aEnd } = GetDataArea(rView);
  SetCurrentCell(rView, aEnd.Col(), aEnd.Row());
}
