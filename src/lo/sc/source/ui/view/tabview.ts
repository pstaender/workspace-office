// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/tabview.hxx reduced
// @upstream sc/source/ui/view/tabview.cxx partial
// @upstream sc/source/ui/view/tabview2.cxx partial
// @upstream sc/source/ui/view/tabview3.cxx partial
// ScTabView: the view's cursor and selection logic: moving the cell cursor (MoveCursorRel,
// MoveCursorArea with Ctrl, MoveCursorPage, MoveCursorEnd, MoveCursorEnter), keeping it visible
// (AlignToCursor, ScrollX/ScrollY), the block selection (InitBlockMode, MarkCursor, ExpandBlock),
// marking whole columns, rows, the data area or everything, the reference input mode (formula
// references picked with the mouse or keyboard), switching sheets (SetTabNo, SelectNextTab), and
// splitting the window (SplitAtCursor, DoHSplit, DoVSplit) and freezing panes (FreezeSplitters). The windows (grid windows, headers, tab bar, scroll bars,
// overlays) are the web shell's: ScTabView tells them through its listeners that the cursor, the
// selection or the visible area changed (CursorPosChanged, SelectionChanged, the paint calls).
// Sheet protection's options to select locked or unlocked cells apply when moving the cursor; left
// out: the same for extending the selection (moveCursorByProtRule), the LibreOfficeKit paths, the hint windows of
// validation and the auto-fill mark's position caches. The page break preview keeps its page break
// data (UpdatePageBreakData); the grid window paints it. The drawing objects' view (pDrawView,
// MakeDrawView) drops its marks when the sheet changes.
import { ScRange, type SCCOL, type SCROW, type SCTAB } from '../../../inc/address.ts';
import { HasAttrFlags, ScDirection, ScMoveDirection } from '../../../inc/global.ts';
import { ScTableProtectionOption } from '../../../inc/tabprotection.ts';
import type { ScInputOptions } from '../../../inc/inputopt.ts';
import { ScRangeList } from '../../../inc/rangelst.ts';
import type { ScDocument } from '../../core/data/document.ts';
import type { ScDocShell } from '../docshell/docsh.ts';
import { ScPageBreakData } from '../docshell/pagedata.ts';
import { ScPrintFunc } from './printfun.ts';
import { ScDrawView } from './drawview.ts';
import { Point, Rectangle } from '../../../../tools/source/generic/gen.ts';
import type { SdrObject } from '../../../../svx/source/svdraw/svdobj.ts';
import {
  SC_SPLIT_BOTTOM, SC_SPLIT_BOTTOMLEFT, SC_SPLIT_BOTTOMRIGHT, SC_SPLIT_LEFT, SC_SPLIT_RIGHT, SC_SPLIT_TOP, SC_SPLIT_TOPLEFT, SC_SPLIT_TOPRIGHT,
  SPLIT_MARGIN, ScFollowMode, ScRefType, ScSplitMode, ScViewData, WhichH, WhichV, type ScHSplitPos, type ScSplitPos, type ScVSplitPos,
} from './viewdata.ts';

const { SC_FOLLOW_NONE, SC_FOLLOW_LINE, SC_FOLLOW_FIX, SC_FOLLOW_JUMP, SC_FOLLOW_JUMP_END } = ScFollowMode;

/** The block mode: none, a selection being marked (Normal), or one set from outside (Own). */
const BlockMode = { None: 0, Normal: 1, Own: 2 } as const;
type BlockMode = (typeof BlockMode)[keyof typeof BlockMode];

/** The modifier keys of MarkColumns/MarkRows (KEY_SHIFT, KEY_MOD1). */
export const KEY_SHIFT = 0x1000;
export const KEY_MOD1 = 0x2000;

/** SplitMethod of FreezeSplitters. */
export const SplitMethod = { SC_SPLIT_METHOD_COL: 0, SC_SPLIT_METHOD_ROW: 1, SC_SPLIT_METHOD_CURSOR: 2 } as const;
export type SplitMethod = (typeof SplitMethod)[keyof typeof SplitMethod];

// tabview2.cxx's helpers (sheet protection's selection options are not modelled).

function moveCursorByProtRule(rCol: SCCOL, rRow: SCROW, nMovX: SCCOL, nMovY: SCROW, nTab: SCTAB, pDoc: ScDocument): { rCol: SCCOL; rRow: SCROW } {
  if (nMovX > 0) {
    for (let i = 0; i < nMovX && rCol < pDoc.MaxCol(); ++i) {
      let nNewUnhiddenCol = rCol + 1;
      while (pDoc.ColHidden(nNewUnhiddenCol, nTab)) {
        if (nNewUnhiddenCol >= pDoc.MaxCol()) return { rCol, rRow };
        ++nNewUnhiddenCol;
        ++i;
      }
      rCol = nNewUnhiddenCol;
    }
  } else if (nMovX < 0) {
    for (let i = 0; i > nMovX && rCol > 0; --i) {
      let nNewUnhiddenCol = rCol - 1;
      while (pDoc.ColHidden(nNewUnhiddenCol, nTab)) {
        if (nNewUnhiddenCol <= 0) return { rCol, rRow };
        --nNewUnhiddenCol;
        --i;
      }
      rCol = nNewUnhiddenCol;
    }
  }

  if (nMovY > 0) {
    for (let i = 0; i < nMovY && rRow < pDoc.MaxRow(); ++i) {
      let nNewUnhiddenRow = rRow + 1;
      while (pDoc.RowHidden(nNewUnhiddenRow, nTab)) {
        if (nNewUnhiddenRow >= pDoc.MaxRow()) return { rCol, rRow };
        const nEndRow = pDoc.FetchTable(nTab)!.RowHiddenRange(nNewUnhiddenRow).nLastRow;
        i += nEndRow - nNewUnhiddenRow + 1;
        nNewUnhiddenRow = nEndRow + 1;
      }
      rRow = nNewUnhiddenRow;
    }
  } else if (nMovY < 0) {
    for (let i = 0; i > nMovY && rRow > 0; --i) {
      let nNewUnhiddenRow = rRow - 1;
      while (pDoc.RowHidden(nNewUnhiddenRow, nTab)) {
        if (nNewUnhiddenRow <= 0) return { rCol, rRow };
        const nStartRow = pDoc.FetchTable(nTab)!.RowHiddenRange(nNewUnhiddenRow).nFirstRow;
        i -= nNewUnhiddenRow - nStartRow + 1;
        nNewUnhiddenRow = nStartRow - 1;
      }
      rRow = nNewUnhiddenRow;
    }
  }
  return { rCol, rRow };
}

function checkBoundary(pDoc: ScDocument, r: { rCol: SCCOL; rRow: SCROW }): boolean {
  let bGood = true;
  if (r.rCol < 0) { r.rCol = 0; bGood = false; } else if (r.rCol > pDoc.MaxCol()) { r.rCol = pDoc.MaxCol(); bGood = false; }
  if (r.rRow < 0) { r.rRow = 0; bGood = false; } else if (r.rRow > pDoc.MaxRow()) { r.rRow = pDoc.MaxRow(); bGood = false; }
  return bGood;
}

function moveRefByCell(rNewX: SCCOL, rNewY: SCROW, nMovX: SCCOL, nMovY: SCROW, nRefTab: SCTAB, rDoc: ScDocument): { rCol: SCCOL; rRow: SCROW } {
  const nOldX = rNewX;
  const nOldY = rNewY;
  const r = moveCursorByProtRule(rNewX, rNewY, nMovX, nMovY, nRefTab, rDoc);
  checkBoundary(rDoc, r);

  if (nMovX) {
    const t = { rCol: r.rCol, rRow: r.rRow };
    while (rDoc.IsHorOverlapped(t.rCol, r.rRow, nRefTab)) {
      t.rCol = nMovX > 0 ? t.rCol + 1 : t.rCol - 1;
      if (!checkBoundary(rDoc, t)) break;
    }
    r.rCol = t.rCol;
    if (nMovX < 0 && r.rCol > 0) {
      const rMergeAttr = rDoc.GetPattern(r.rCol, r.rRow, nRefTab).GetItem('ATTR_MERGE');
      if ((rMergeAttr.nColMerge > 1 || rMergeAttr.nRowMerge > 1) && nOldX >= r.rCol && nOldX <= r.rCol + rMergeAttr.nRowMerge - 1) r.rCol = r.rCol - 1;
    }
  }

  if (nMovY) {
    const t = { rCol: r.rCol, rRow: r.rRow };
    while (rDoc.IsVerOverlapped(r.rCol, t.rRow, nRefTab)) {
      t.rRow = nMovY > 0 ? t.rRow + 1 : t.rRow - 1;
      if (!checkBoundary(rDoc, t)) break;
    }
    r.rRow = t.rRow;
    if (nMovY < 0 && r.rRow > 0) {
      const rMergeAttr = rDoc.GetPattern(r.rCol, r.rRow, nRefTab).GetItem('ATTR_MERGE');
      if ((rMergeAttr.nColMerge > 1 || rMergeAttr.nRowMerge > 1) && nOldY >= r.rRow && nOldY <= r.rRow + rMergeAttr.nRowMerge - 1) r.rRow = r.rRow - 1;
    }
  }

  return rDoc.SkipOverlapped(r.rCol, r.rRow, nRefTab);
}

export interface ScTabViewListener {
  /** The cell cursor moved. */
  CursorPosChanged?(): void;
  /** The selection changed. */
  SelectionChanged?(): void;
  /** The visible area (scroll position, panes, sheet, zoom) changed. */
  VisAreaChanged?(): void;
  /** The reference input mode's range changed (UpdateRef). */
  RefChanged?(): void;
  /** Another sheet is shown. */
  TabChanged?(): void;
}

export class ScTabView {
  protected aViewData: ScViewData;
  /** The input options (Enter's direction …), the module's (ScModule::GetInputOptions). */
  protected maInputOptions: () => ScInputOptions;

  private meBlockMode: BlockMode = BlockMode.None;
  private bBlockNeg = false;
  private bBlockCols = false;
  private bBlockRows = false;
  private nBlockStartX: SCCOL = 0;
  private nBlockStartXOrig: SCCOL = 0;
  private nBlockEndX: SCCOL = 0;
  private nBlockStartY: SCROW = 0;
  private nBlockStartYOrig: SCROW = 0;
  private nBlockEndY: SCROW = 0;
  private nBlockStartZ: SCTAB = 0;
  private nOldCurX: SCCOL = 0;
  private nOldCurY: SCROW = 0;
  /** in ScTabView, true while a Shift movement must not cancel the selection */
  protected bMoveIsShift = false;

  private maListeners: ScTabViewListener[] = [];
  /** The input handler's formula reference mode (ScModule::IsFormulaMode / IsRefInputMode). */
  fnIsFormulaMode: () => boolean = () => false;

  constructor(rDocSh: ScDocShell, fnInputOptions: () => ScInputOptions) {
    this.aViewData = new ScViewData(rDocSh);
    this.maInputOptions = fnInputOptions;
  }

  GetViewData(): ScViewData { return this.aViewData; }

  private pDrawView: ScDrawView | null = null;
  /** The drawing objects' view (made on first use, MakeDrawView). */
  GetScDrawView(): ScDrawView { return (this.pDrawView ??= new ScDrawView(this.aViewData)); }

  AddListener(l: ScTabViewListener): () => void {
    this.maListeners.push(l);
    return () => { this.maListeners = this.maListeners.filter((x) => x !== l); };
  }
  private fire(k: keyof ScTabViewListener): void { for (const l of [...this.maListeners]) l[k]?.(); }

  CursorPosChanged(): void { this.fire('CursorPosChanged'); }
  SelectionChanged(): void { this.fire('SelectionChanged'); }
  /** The visible area changed: the windows repaint (UpdateScrollBars, Paint…). */
  VisAreaChanged(): void { this.fire('VisAreaChanged'); }

  // --- page break preview (tabview2.cxx) -----------------------------------------------------------

  protected pPageBreakData: ScPageBreakData | null = null;
  GetPageBreakData(): ScPageBreakData | null { return this.pPageBreakData; }

  /** UpdatePageBreakData: in the page break mode, the print ranges and pages of the shown sheet. */
  UpdatePageBreakData(bForcePaint = false): void {
    let pNewData: ScPageBreakData | null = null;

    if (this.aViewData.IsPagebreakMode()) {
      const pDocSh = this.aViewData.GetDocShell();
      const rDoc = pDocSh.GetDocument();
      const nTab = this.aViewData.CurrentTabForData();

      let nCount = rDoc.GetPrintRangeCount(nTab);
      if (!nCount) nCount = 1;
      pNewData = new ScPageBreakData(nCount);

      const aPrintFunc = new ScPrintFunc(null, pDocSh, nTab, 0, 0, null, null, pNewData);
      // ScPrintFunc fills the PageBreakData in ctor
      if (nCount > 1) {
        aPrintFunc.ResetBreaks(nTab);
        pNewData.AddPages();
      }

      // print area changed?
      if (bForcePaint || (this.pPageBreakData && !this.pPageBreakData.equals(pNewData))) this.VisAreaChanged();
    }

    this.pPageBreakData = pNewData;
  }

  // --- block mode (tabview2.cxx) ---

  IsBlockMode(): boolean { return this.meBlockMode !== BlockMode.None; }

  IsMarking(nCol: SCCOL, nRow: SCROW, nTab: SCTAB): boolean {
    return this.IsBlockMode() && this.nBlockStartX === nCol && this.nBlockStartY === nRow && this.nBlockStartZ === nTab;
  }

  InitOwnBlockMode(rMarkRange: ScRange): void {
    if (this.IsBlockMode()) return;

    this.meBlockMode = BlockMode.Own;
    this.nBlockStartX = rMarkRange.aStart.Col();
    this.nBlockStartY = rMarkRange.aStart.Row();
    this.nBlockStartZ = rMarkRange.aStart.Tab();
    this.nBlockEndX = rMarkRange.aEnd.Col();
    this.nBlockEndY = rMarkRange.aEnd.Row();

    this.SelectionChanged(); // status is checked with mark set
  }

  InitBlockMode(nCurX: SCCOL, nCurY: SCROW, nCurZ: SCTAB, bTestNeg = false, bCols = false, bRows = false, bForceNeg = false): void {
    if (this.IsBlockMode()) return;

    const rDoc = this.aViewData.GetDocument();
    if (!rDoc.ValidCol(nCurX)) nCurX = rDoc.MaxCol();
    if (!rDoc.ValidRow(nCurY)) nCurY = rDoc.MaxRow();

    const rMark = this.aViewData.GetMarkData();
    const nTab = this.aViewData.CurrentTabForData();

    //  unmark part?
    if (bForceNeg) this.bBlockNeg = true;
    else if (bTestNeg) {
      if (bCols) this.bBlockNeg = rMark.IsColumnMarked(nCurX);
      else if (bRows) this.bBlockNeg = rMark.IsRowMarked(nCurY);
      else this.bBlockNeg = rMark.IsCellMarked(nCurX, nCurY);
    } else this.bBlockNeg = false;
    rMark.SetMarkNegative(this.bBlockNeg);

    this.meBlockMode = BlockMode.Normal;
    this.bBlockCols = bCols;
    this.bBlockRows = bRows;
    this.nBlockStartX = this.nBlockStartXOrig = nCurX;
    this.nBlockStartY = this.nBlockStartYOrig = nCurY;
    this.nBlockStartZ = nCurZ;
    this.nBlockEndX = this.nOldCurX = this.nBlockStartX;
    this.nBlockEndY = this.nOldCurY = this.nBlockStartY;

    if (this.bBlockCols) {
      this.nBlockStartY = this.nBlockStartYOrig = 0;
      this.nBlockEndY = rDoc.MaxRow();
    }

    if (this.bBlockRows) {
      this.nBlockStartX = this.nBlockStartXOrig = 0;
      this.nBlockEndX = rDoc.MaxCol();
    }

    rMark.SetMarkArea(new ScRange(this.nBlockStartX, this.nBlockStartY, nTab, this.nBlockEndX, this.nBlockEndY, nTab));
  }

  DoneBlockMode(bContinue = false): void {
    // When switching between sheet and header SelectionEngine DeselectAll may be called,
    // because the other engine does not have any anchor.
    // bMoveIsShift prevents the selection to be canceled.

    if (!this.IsBlockMode() || this.bMoveIsShift) return;

    const rMark = this.aViewData.GetMarkData();
    const bFlag = rMark.GetMarkingFlag();
    rMark.SetMarking(false);

    if (this.bBlockNeg && !bContinue) rMark.MarkToMulti();

    if (bContinue) rMark.MarkToMulti();
    else {
      // PaintBlock(true): the block is deleted
      rMark.ResetMark();
    }
    this.meBlockMode = BlockMode.None;

    rMark.SetMarking(bFlag);
    rMark.SetMarkNegative(false);
  }

  MarkCursor(nCurX: SCCOL, nCurY: SCROW, nCurZ: SCTAB, bCols = false, bRows = false, bCellSelection = false): void {
    const rDocument = this.aViewData.GetDocument();
    if (!rDocument.ValidCol(nCurX)) nCurX = rDocument.MaxCol();
    if (!rDocument.ValidRow(nCurY)) nCurY = rDocument.MaxRow();

    if (!this.IsBlockMode()) this.InitBlockMode(nCurX, nCurY, nCurZ, false, bCols, bRows);

    if (bCols) nCurY = rDocument.MaxRow();
    if (bRows) nCurX = rDocument.MaxCol();

    const rMark = this.aViewData.GetMarkData();
    const aMarkRange = rMark.GetMarkArea();
    if ((aMarkRange.aStart.Col() !== this.nBlockStartX && aMarkRange.aEnd.Col() !== this.nBlockStartX) ||
        (aMarkRange.aStart.Row() !== this.nBlockStartY && aMarkRange.aEnd.Row() !== this.nBlockStartY) ||
        this.meBlockMode === BlockMode.Own) {
      //  Mark has been changed
      // (Eg MarkToSimple if by negative everything was erased, except for a rectangle)
      // or after InitOwnBlockMode is further marked with shift-
      const bOldShift = this.bMoveIsShift;
      this.bMoveIsShift = false; //  really move
      this.DoneBlockMode(); //! Set variables directly? (-> no flicker)
      this.bMoveIsShift = bOldShift;

      this.InitBlockMode(aMarkRange.aStart.Col(), aMarkRange.aStart.Row(), this.nBlockStartZ, rMark.IsMarkNegative(), bCols, bRows);
    }

    if (nCurX !== this.nOldCurX || nCurY !== this.nOldCurY) {
      // Current cursor has moved

      const nTab = nCurZ;

      if (bCellSelection) {
        // Expand selection area accordingly when the current selection cuts
        // through a merged cell.
        let cellSel = new ScRange(this.nBlockStartXOrig, this.nBlockStartYOrig, nTab, nCurX, nCurY, nTab);
        cellSel.PutInOrder();
        let oldSel: ScRange;
        do {
          oldSel = cellSel.clone();
          rDocument.ExtendOverlapped(cellSel);
          const r = rDocument.ExtendMerge(cellSel);
          cellSel = new ScRange(cellSel.aStart.Col(), cellSel.aStart.Row(), nTab, Math.max(r.nEndCol, cellSel.aEnd.Col()), Math.max(r.nEndRow, cellSel.aEnd.Row()), nTab);
        } while (!oldSel.equals(cellSel));

        // Preserve the directionality of the selection
        if (nCurX >= this.nBlockStartXOrig) {
          this.nBlockStartX = cellSel.aStart.Col();
          this.nBlockEndX = cellSel.aEnd.Col();
        } else {
          this.nBlockStartX = cellSel.aEnd.Col();
          this.nBlockEndX = cellSel.aStart.Col();
        }
        if (nCurY >= this.nBlockStartYOrig) {
          this.nBlockStartY = cellSel.aStart.Row();
          this.nBlockEndY = cellSel.aEnd.Row();
        } else {
          this.nBlockStartY = cellSel.aEnd.Row();
          this.nBlockEndY = cellSel.aStart.Row();
        }
      } else {
        this.nBlockEndX = nCurX;
        this.nBlockEndY = nCurY;
      }

      // Set new selection area
      const aNew = new ScRange(this.nBlockStartX, this.nBlockStartY, nTab, this.nBlockEndX, this.nBlockEndY, nTab);
      aNew.PutInOrder();
      rMark.SetMarkArea(aNew);

      this.SelectionChanged();

      this.nOldCurX = this.nBlockEndX;
      this.nOldCurY = this.nBlockEndY;
    }
  }

  /** The block's moving end (nBlockEndX/Y), for the status and the keyboard. */
  GetBlockEnd(): { nBlockEndX: SCCOL; nBlockEndY: SCROW } { return { nBlockEndX: this.nBlockEndX, nBlockEndY: this.nBlockEndY }; }

  GetPageMoveEndPosition(nMovX: SCCOL, nMovY: SCROW): { rPageX: SCCOL; rPageY: SCROW } {
    let nCurX: SCCOL;
    let nCurY: SCROW;
    if (this.aViewData.IsRefMode()) {
      nCurX = this.aViewData.GetRefEndX();
      nCurY = this.aViewData.GetRefEndY();
    } else if (this.IsBlockMode()) {
      // block end position.
      nCurX = this.nBlockEndX;
      nCurY = this.nBlockEndY;
    } else {
      // cursor position
      nCurX = this.aViewData.GetCurX();
      nCurY = this.aViewData.GetCurY();
    }

    const eWhich = this.aViewData.GetActivePart();
    const eWhichX = WhichH(eWhich);
    const eWhichY = WhichV(eWhich);

    let nPageX: SCCOL;
    let nPageY: SCROW;
    if (nMovX >= 0) nPageX = this.aViewData.CellsAtX(nCurX, 1, eWhichX) * nMovX;
    else nPageX = this.aViewData.CellsAtX(nCurX, -1, eWhichX) * nMovX;

    if (nMovY >= 0) nPageY = this.aViewData.CellsAtY(nCurY, 1, eWhichY) * nMovY;
    else nPageY = this.aViewData.CellsAtY(nCurY, -1, eWhichY) * nMovY;

    if (nMovX !== 0 && nPageX === 0) nPageX = nMovX > 0 ? 1 : -1;
    if (nMovY !== 0 && nPageY === 0) nPageY = nMovY > 0 ? 1 : -1;

    return { rPageX: nPageX, rPageY: nPageY };
  }

  GetAreaMoveEndPosition(nMovX: SCCOL, nMovY: SCROW, eMode: ScFollowMode): { rAreaX: SCCOL; rAreaY: SCROW; rMode: ScFollowMode } {
    let nNewX = -1;
    let nNewY = -1;

    // current cursor position.
    let nCurX = this.aViewData.GetCurX();
    let nCurY = this.aViewData.GetCurY();

    const bLegacyCellSelection = this.maInputOptions().GetLegacyCellSelection();

    if (this.aViewData.IsRefMode()) {
      nNewX = this.aViewData.GetRefEndX();
      nNewY = this.aViewData.GetRefEndY();
      nCurX = this.aViewData.GetRefStartX();
      nCurY = this.aViewData.GetRefStartY();
    } else if (this.IsBlockMode()) {
      // block end position.
      nNewX = this.nBlockEndX;
      nNewY = this.nBlockEndY;
    } else {
      nNewX = nCurX;
      nNewY = nCurY;
    }

    const rDoc = this.aViewData.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();

    // FindAreaPos knows only -1 or 1 as direction
    const nVirtualX = bLegacyCellSelection ? nNewX : nCurX;
    const nVirtualY = bLegacyCellSelection ? nNewY : nCurY;

    if (nMovX > 0) for (let i = 0; i < nMovX; i++) nNewX = rDoc.FindAreaPos(nNewX, nVirtualY, nTab, ScMoveDirection.SC_MOVE_RIGHT).rCol;
    if (nMovX < 0) for (let i = 0; i < -nMovX; i++) nNewX = rDoc.FindAreaPos(nNewX, nVirtualY, nTab, ScMoveDirection.SC_MOVE_LEFT).rCol;
    if (nMovY > 0) for (let i = 0; i < nMovY; i++) nNewY = rDoc.FindAreaPos(nVirtualX, nNewY, nTab, ScMoveDirection.SC_MOVE_DOWN).rRow;
    if (nMovY < 0) for (let i = 0; i < -nMovY; i++) nNewY = rDoc.FindAreaPos(nVirtualX, nNewY, nTab, ScMoveDirection.SC_MOVE_UP).rRow;

    if (eMode === SC_FOLLOW_JUMP) {
      // bottom right do not show too much grey
      if (nMovX !== 0 && nNewX === rDoc.MaxCol()) eMode = SC_FOLLOW_LINE;
      if (nMovY !== 0 && nNewY === rDoc.MaxRow()) eMode = SC_FOLLOW_LINE;
    }

    let rAreaX: SCCOL, rAreaY: SCROW;
    if (this.aViewData.IsRefMode()) {
      rAreaX = nNewX - this.aViewData.GetRefEndX();
      rAreaY = nNewY - this.aViewData.GetRefEndY();
    } else if (this.IsBlockMode()) {
      rAreaX = nNewX - this.nBlockEndX;
      rAreaY = nNewY - this.nBlockEndY;
    } else {
      rAreaX = nNewX - nCurX;
      rAreaY = nNewY - nCurY;
    }
    return { rAreaX, rAreaY, rMode: eMode };
  }

  /** ScViewFunctionSet::SetCursorAtCell's protection check (select.cxx): whether a protected
      sheet's options allow the cursor on the cell. */
  CanSetCursorAtCell(nPosX: SCCOL, nPosY: SCROW): boolean {
    const nTab = this.aViewData.CurrentTabForData();
    const rDoc = this.aViewData.GetDocument();

    if (rDoc.IsTabProtected(nTab)) {
      if (nPosX < 0 || nPosY < 0) return false;

      const pProtect = rDoc.GetTabProtection(nTab);
      if (!pProtect) return false;

      const bSkipProtected = !pProtect.isOptionEnabled(ScTableProtectionOption.SELECT_LOCKED_CELLS);
      const bSkipUnprotected = !pProtect.isOptionEnabled(ScTableProtectionOption.SELECT_UNLOCKED_CELLS);

      if (bSkipProtected && bSkipUnprotected) return false;

      const bCellProtected = rDoc.HasAttrib(nPosX, nPosY, nTab, nPosX, nPosY, nTab, HasAttrFlags.Protected);
      if ((bCellProtected && bSkipProtected) || (!bCellProtected && bSkipUnprotected))
        // Don't select this cell!
        return false;
    }
    return true;
  }

  SkipCursorHorizontal(rCurX: SCCOL, rCurY: SCROW, nOldX: SCCOL, nMovX: SCCOL): { rCurX: SCCOL; rCurY: SCROW } {
    const rDoc = this.aViewData.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();

    let bSkipProtected = false, bSkipUnprotected = false;
    const pProtect = rDoc.GetTabProtection(nTab);
    if (pProtect && pProtect.isProtected()) {
      bSkipProtected = !pProtect.isOptionEnabled(ScTableProtectionOption.SELECT_LOCKED_CELLS);
      bSkipUnprotected = !pProtect.isOptionEnabled(ScTableProtectionOption.SELECT_UNLOCKED_CELLS);
    }

    let bSkipCell = false;
    let bHFlip = false;
    // If a number of last columns are hidden, search up to and including the first of them,
    // because after it nothing changes.
    let nMaxCol = rDoc.MaxCol();
    if (rDoc.ColHidden(rDoc.MaxCol(), nTab)) nMaxCol = rDoc.FetchTable(nTab)!.ColHiddenRange(rDoc.MaxCol()).nFirstCol + 1;
    // Search also at least up to and including the first unallocated column (all unallocated columns
    // share a set of attrs).
    nMaxCol = Math.max(nMaxCol, Math.min(rDoc.GetAllocatedColumnsCount(nTab) + 1, rDoc.MaxCol()));
    do {
      bSkipCell = rDoc.ColHidden(rCurX, nTab) || rDoc.IsHorOverlapped(rCurX, rCurY, nTab);
      if (bSkipProtected && !bSkipCell) bSkipCell = rDoc.HasAttrib(rCurX, rCurY, nTab, rCurX, rCurY, nTab, HasAttrFlags.Protected);
      if (bSkipUnprotected && !bSkipCell) bSkipCell = !rDoc.HasAttrib(rCurX, rCurY, nTab, rCurX, rCurY, nTab, HasAttrFlags.Protected);

      if (bSkipCell) {
        if (rCurX <= 0 || rCurX >= nMaxCol) {
          if (bHFlip) {
            rCurX = nOldX;
            bSkipCell = false;
          } else {
            nMovX = -nMovX;
            if (nMovX > 0) ++rCurX;
            else --rCurX;
            bHFlip = true;
          }
        } else if (nMovX > 0) ++rCurX;
        else --rCurX;
      }
    } while (bSkipCell);

    if (rDoc.IsVerOverlapped(rCurX, rCurY, nTab)) {
      this.aViewData.SetOldCursor(rCurX, rCurY);
      while (rDoc.IsVerOverlapped(rCurX, rCurY, nTab)) --rCurY;
    }
    return { rCurX, rCurY };
  }

  SkipCursorVertical(rCurX: SCCOL, rCurY: SCROW, nOldY: SCROW, nMovY: SCROW): { rCurX: SCCOL; rCurY: SCROW } {
    const rDoc = this.aViewData.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();

    let bSkipProtected = false, bSkipUnprotected = false;
    const pProtect = rDoc.GetTabProtection(nTab);
    if (pProtect && pProtect.isProtected()) {
      bSkipProtected = !pProtect.isOptionEnabled(ScTableProtectionOption.SELECT_LOCKED_CELLS);
      bSkipUnprotected = !pProtect.isOptionEnabled(ScTableProtectionOption.SELECT_UNLOCKED_CELLS);
    }

    let bSkipCell = false;
    let bVFlip = false;
    do {
      bSkipCell = rDoc.RowHidden(rCurY, nTab) || rDoc.IsVerOverlapped(rCurX, rCurY, nTab);
      if (bSkipProtected && !bSkipCell) bSkipCell = rDoc.HasAttrib(rCurX, rCurY, nTab, rCurX, rCurY, nTab, HasAttrFlags.Protected);
      if (bSkipUnprotected && !bSkipCell) bSkipCell = !rDoc.HasAttrib(rCurX, rCurY, nTab, rCurX, rCurY, nTab, HasAttrFlags.Protected);

      if (bSkipCell) {
        if (rCurY <= 0 || rCurY >= rDoc.MaxRow()) {
          if (bVFlip) {
            rCurY = nOldY;
            bSkipCell = false;
          } else {
            nMovY = -nMovY;
            if (nMovY > 0) ++rCurY;
            else --rCurY;
            bVFlip = true;
          }
        } else if (nMovY > 0) ++rCurY;
        else --rCurY;
      }
    } while (bSkipCell);

    if (rDoc.IsHorOverlapped(rCurX, rCurY, nTab)) {
      this.aViewData.SetOldCursor(rCurX, rCurY);
      while (rDoc.IsHorOverlapped(rCurX, rCurY, nTab)) --rCurX;
    }
    return { rCurX, rCurY };
  }

  ExpandBlock(nMovX: SCCOL, nMovY: SCROW, eMode: ScFollowMode): void {
    if (!nMovX && !nMovY) return; // Nothing to do.  Bail out.

    const bRefInputMode = this.fnIsFormulaMode();
    if (bRefInputMode && !this.aViewData.IsRefMode()) {
      // initialize formula reference mode if it hasn't already.
      this.InitRefMode(this.aViewData.GetCurX(), this.aViewData.GetCurY(), this.aViewData.CurrentTabForData(), ScRefType.SC_REFTYPE_REF);
    }

    const rDoc = this.aViewData.GetDocument();

    if (this.aViewData.IsRefMode()) {
      // formula reference mode

      const nRefTab = this.aViewData.GetRefEndZ();
      const r = moveRefByCell(this.aViewData.GetRefEndX(), this.aViewData.GetRefEndY(), nMovX, nMovY, nRefTab, rDoc);
      const nNewX = r.rCol, nNewY = r.rRow;

      this.UpdateRef(nNewX, nNewY, nRefTab);
      let nTargetCol = nNewX;
      let nTargetRow = nNewY;
      if ((this.aViewData.GetRefStartX() === 0 || this.aViewData.GetRefStartY() === 0) && (nNewX !== rDoc.MaxCol() || nNewY !== rDoc.MaxRow())) {
        // Row selection
        if (this.aViewData.GetRefStartX() === 0 && nNewX === rDoc.MaxCol()) nTargetCol = this.aViewData.GetCurX();
        // Column selection
        if (this.aViewData.GetRefStartY() === 0 && nNewY === rDoc.MaxRow()) nTargetRow = this.aViewData.GetCurY();
      }
      this.AlignToCursor(nTargetCol, nTargetRow, eMode);
    } else {
      // normal selection mode

      const nTab = this.aViewData.CurrentTabForData();
      const nOrigX = this.aViewData.GetCurX();
      const nOrigY = this.aViewData.GetCurY();

      // Note that the origin position *never* moves during selection.

      if (!this.IsBlockMode()) {
        this.InitBlockMode(nOrigX, nOrigY, nTab, true);
        const rMergeAttr = rDoc.GetPattern(nOrigX, nOrigY, nTab).GetItem('ATTR_MERGE');
        if (rMergeAttr.nColMerge > 1 || rMergeAttr.nRowMerge > 1) {
          this.nBlockEndX = nOrigX + rMergeAttr.nColMerge - 1;
          this.nBlockEndY = nOrigY + rMergeAttr.nRowMerge - 1;
        }
      }

      const r = moveCursorByProtRule(this.nBlockEndX, this.nBlockEndY, nMovX, nMovY, nTab, rDoc);
      checkBoundary(rDoc, r);
      this.MarkCursor(r.rCol, r.rRow, nTab, false, false, true);

      // Check if the entire row(s) or column(s) are selected.
      const eActive = this.aViewData.GetActivePart();
      const bRowSelected = this.nBlockStartX === 0 && this.nBlockEndX === rDoc.MaxCol();
      const bColSelected = this.nBlockStartY === 0 && this.nBlockEndY === rDoc.MaxRow();
      const nAlignX = bRowSelected ? this.aViewData.GetPosX(WhichH(eActive)) : this.nBlockEndX;
      const nAlignY = bColSelected ? this.aViewData.GetPosY(WhichV(eActive)) : this.nBlockEndY;
      this.AlignToCursor(nAlignX, nAlignY, eMode);

      this.SelectionChanged();
    }
  }

  ExpandBlockPage(nMovX: SCCOL, nMovY: SCROW): void {
    const { rPageX, rPageY } = this.GetPageMoveEndPosition(nMovX, nMovY);
    this.ExpandBlock(rPageX, rPageY, SC_FOLLOW_FIX);
  }

  ExpandBlockArea(nMovX: SCCOL, nMovY: SCROW): void {
    const { rAreaX, rAreaY, rMode } = this.GetAreaMoveEndPosition(nMovX, nMovY, SC_FOLLOW_JUMP);
    this.ExpandBlock(rAreaX, rAreaY, rMode);
  }

  SelectAll(bContinue = false): void {
    const rDoc = this.aViewData.GetDocument();
    const rMark = this.aViewData.GetMarkData();
    const nTab = this.aViewData.CurrentTabForData();

    if (rMark.IsMarked()) {
      if (rMark.GetMarkArea().equals(new ScRange(0, 0, nTab, rDoc.MaxCol(), rDoc.MaxRow(), nTab))) return;
    }

    this.DoneBlockMode(bContinue);
    this.InitBlockMode(0, 0, nTab);
    this.MarkCursor(rDoc.MaxCol(), rDoc.MaxRow(), nTab);

    this.SelectionChanged();
  }

  // --- reference input mode (tabview4.cxx) ---

  InitRefMode(nCurX: SCCOL, nCurY: SCROW, nCurZ: SCTAB, eType: ScRefType): void {
    const rDoc = this.aViewData.GetDocument();
    if (!this.aViewData.IsRefMode()) {
      this.aViewData.SetRefMode(true, eType);
      this.aViewData.SetRefStart(nCurX, nCurY, nCurZ);
      this.aViewData.SetRefEnd(nCurX, nCurY, nCurZ);

      // A merged cell is referenced as its whole area.
      const r = rDoc.ExtendMerge(nCurX, nCurY, nCurX, nCurY, nCurZ);
      if (r.nEndCol !== nCurX || r.nEndRow !== nCurY) this.aViewData.SetRefEnd(r.nEndCol, r.nEndRow, nCurZ);
      this.fire('RefChanged');
    }
  }

  UpdateRef(nCurX: SCCOL, nCurY: SCROW, nCurZ: SCTAB): void {
    const rDoc = this.aViewData.GetDocument();
    if (!this.aViewData.IsRefMode()) {
      //  This will happen, when first at a reference dialog with Control in
      //  the table is clicked. Then append the new reference to the old content:
      this.InitRefMode(nCurX, nCurY, nCurZ, ScRefType.SC_REFTYPE_REF);
      this.fire('RefChanged');
      return;
    }

    if (nCurX !== this.aViewData.GetRefEndX() || nCurY !== this.aViewData.GetRefEndY() || nCurZ !== this.aViewData.GetRefEndZ()) {
      const aRange = new ScRange(this.aViewData.GetRefStartX(), this.aViewData.GetRefStartY(), nCurZ, nCurX, nCurY, nCurZ);
      aRange.PutInOrder();
      // ExtendMerge: a reference that cuts through a merged cell takes all of it.
      rDoc.ExtendOverlapped(aRange);
      const r = rDoc.ExtendMerge(aRange);
      if (this.aViewData.GetRefType() === ScRefType.SC_REFTYPE_REF && (r.nEndCol > aRange.aEnd.Col() || r.nEndRow > aRange.aEnd.Row() || aRange.aStart.Col() < Math.min(this.aViewData.GetRefStartX(), nCurX))) {
        // keep the drag direction
        if (nCurX >= this.aViewData.GetRefStartX()) nCurX = Math.max(nCurX, r.nEndCol);
        if (nCurY >= this.aViewData.GetRefStartY()) nCurY = Math.max(nCurY, r.nEndRow);
      }
      this.aViewData.SetRefEnd(nCurX, nCurY, nCurZ);
      this.fire('RefChanged');
    }
  }

  DoneRefMode(bContinue = false): void {
    void bContinue;
    if (this.aViewData.IsRefMode()) {
      this.aViewData.SetRefMode(false, ScRefType.SC_REFTYPE_NONE);
      this.fire('RefChanged');
    }
  }

  // --- tabview3.cxx ---

  /** The cursor is set where the mouse was clicked (ClickCursor). */
  ClickCursor(nPosX: SCCOL, nPosY: SCROW): void {
    const rDoc = this.aViewData.GetDocument();
    const r = rDoc.SkipOverlapped(nPosX, nPosY, this.aViewData.CurrentTabForData());
    this.aViewData.ResetOldCursor();
    this.SetCursor(r.rCol, r.rRow);
  }

  SetCursor(nPosX: SCCOL, nPosY: SCROW, bNew = false): void {
    const nOldX = this.aViewData.GetCurX();
    const nOldY = this.aViewData.GetCurY();

    if (!(nPosX !== nOldX || nPosY !== nOldY || bNew)) return;

    this.aViewData.SetCurX(nPosX);
    this.aViewData.SetCurY(nPosY);

    this.CursorPosChanged();
  }

  AlignToCursor(nCurX: SCCOL, nCurY: SCROW, eMode: ScFollowMode, pWhich?: ScSplitPos): void {
    // now switch active part here

    const eActive = this.aViewData.GetActivePart();
    let eActiveX = WhichH(eActive);
    let eActiveY = WhichV(eActive);
    const bHFix = this.aViewData.GetHSplitMode() === ScSplitMode.SC_SPLIT_FIX;
    const bVFix = this.aViewData.GetVSplitMode() === ScSplitMode.SC_SPLIT_FIX;
    if (bHFix && eActiveX === SC_SPLIT_LEFT && nCurX >= this.aViewData.GetFixPosX()) {
      this.ActivatePart(eActiveY === SC_SPLIT_TOP ? SC_SPLIT_TOPRIGHT : SC_SPLIT_BOTTOMRIGHT);
      eActiveX = SC_SPLIT_RIGHT;
    }
    if (bVFix && eActiveY === SC_SPLIT_TOP && nCurY >= this.aViewData.GetFixPosY()) {
      this.ActivatePart(eActiveX === SC_SPLIT_LEFT ? SC_SPLIT_BOTTOMLEFT : SC_SPLIT_BOTTOMRIGHT);
      eActiveY = SC_SPLIT_BOTTOM;
    }

    // actual align

    if (eMode !== SC_FOLLOW_NONE) {
      const eAlign = pWhich ?? this.aViewData.GetActivePart();
      const eAlignX = WhichH(eAlign);
      const eAlignY = WhichV(eAlign);

      const nDeltaX = this.aViewData.GetPosX(eAlignX);
      const nDeltaY = this.aViewData.GetPosY(eAlignY);
      let nSizeX = this.aViewData.VisibleCellsX(eAlignX);
      let nSizeY = this.aViewData.VisibleCellsY(eAlignY);

      let nCellSizeX: number;
      let nCellSizeY: number;
      if (nCurX >= 0 && nCurY >= 0) {
        const s = this.aViewData.GetMergeSizePixel(nCurX, nCurY);
        nCellSizeX = s.rSizeXPix;
        nCellSizeY = s.rSizeYPix;
      } else nCellSizeX = nCellSizeY = 0;
      const aScrSize = { Width: this.aViewData.GetGridWidth(eAlignX), Height: this.aViewData.GetGridHeight(eAlignY) };

      let nDenom: number;
      if (eMode === SC_FOLLOW_JUMP_END && nCurX > this.aViewData.GetRefStartX() && nCurY > this.aViewData.GetRefStartY())
        nDenom = 1; // tdf#154271 Selected cell will be at the bottom corner to maximize the visible/usable area
      else nDenom = 2; // Selected cell will be at the center of the screen, so that it will be visible.
      const nSpaceX = Math.trunc((aScrSize.Width - nCellSizeX) / nDenom);
      const nSpaceY = Math.trunc((aScrSize.Height - nCellSizeY) / nDenom);
      //  nSpaceY: desired start position of cell for FOLLOW_JUMP, modified if dialog interferes

      let nNewDeltaX = nDeltaX;
      let nNewDeltaY = nDeltaY;
      let bDoLine = false;

      switch (eMode) {
        case SC_FOLLOW_JUMP:
        case SC_FOLLOW_JUMP_END:
          if (nCurX < nDeltaX || nCurX >= nDeltaX + nSizeX) {
            nNewDeltaX = nCurX - this.aViewData.CellsAtX(nCurX, -1, eAlignX, nSpaceX);
            if (nNewDeltaX < 0) nNewDeltaX = 0;
            nSizeX = this.aViewData.CellsAtX(nNewDeltaX, 1, eAlignX);
          }
          if (nCurY < nDeltaY || nCurY >= nDeltaY + nSizeY) {
            nNewDeltaY = nCurY - this.aViewData.CellsAtY(nCurY, -1, eAlignY, nSpaceY);
            if (nNewDeltaY < 0) nNewDeltaY = 0;
            nSizeY = this.aViewData.CellsAtY(nNewDeltaY, 1, eAlignY);
          }
          bDoLine = true;
          break;

        case SC_FOLLOW_LINE:
          bDoLine = true;
          break;

        case SC_FOLLOW_FIX:
          if (nCurX < nDeltaX || nCurX >= nDeltaX + nSizeX) {
            nNewDeltaX = nDeltaX + nCurX - this.aViewData.GetCurX();
            if (nNewDeltaX < 0) nNewDeltaX = 0;
            nSizeX = this.aViewData.CellsAtX(nNewDeltaX, 1, eAlignX);
          }
          if (nCurY < nDeltaY || nCurY >= nDeltaY + nSizeY) {
            nNewDeltaY = nDeltaY + nCurY - this.aViewData.GetCurY();
            if (nNewDeltaY < 0) nNewDeltaY = 0;
            nSizeY = this.aViewData.CellsAtY(nNewDeltaY, 1, eAlignY);
          }

          //  like old version of SC_FOLLOW_JUMP:

          if (nCurX < nNewDeltaX || nCurX >= nNewDeltaX + nSizeX) {
            nNewDeltaX = nCurX - Math.trunc(nSizeX / 2);
            if (nNewDeltaX < 0) nNewDeltaX = 0;
            nSizeX = this.aViewData.CellsAtX(nNewDeltaX, 1, eAlignX);
          }
          if (nCurY < nNewDeltaY || nCurY >= nNewDeltaY + nSizeY) {
            nNewDeltaY = nCurY - Math.trunc(nSizeY / 2);
            if (nNewDeltaY < 0) nNewDeltaY = 0;
            nSizeY = this.aViewData.CellsAtY(nNewDeltaY, 1, eAlignY);
          }

          bDoLine = true;
          break;

        default:
          break;
      }

      const rDoc = this.aViewData.GetDocument();
      const nTab = this.aViewData.CurrentTabForData();
      if (bDoLine) {
        while (nCurX >= nNewDeltaX + nSizeX && nSizeX >= 0) {
          nNewDeltaX = nCurX - nSizeX + 1;
          while (nNewDeltaX < rDoc.MaxCol() && !rDoc.GetColWidth(nNewDeltaX, nTab)) ++nNewDeltaX;
          nSizeX = this.aViewData.CellsAtX(nNewDeltaX, 1, eAlignX);
          if (nSizeX === 0) break;
        }
        while (nCurY >= nNewDeltaY + nSizeY && nSizeY >= 0) {
          nNewDeltaY = nCurY - nSizeY + 1;
          while (nNewDeltaY < rDoc.MaxRow() && !rDoc.GetRowHeight(nNewDeltaY, nTab)) ++nNewDeltaY;
          nSizeY = this.aViewData.CellsAtY(nNewDeltaY, 1, eAlignY);
          if (nSizeY === 0) break;
        }
        if (nCurX < nNewDeltaX) nNewDeltaX = nCurX;
        if (nCurY < nNewDeltaY) nNewDeltaY = nCurY;
      }

      if (nNewDeltaX !== nDeltaX) nSizeX = this.aViewData.CellsAtX(nNewDeltaX, 1, eAlignX);
      if (nNewDeltaX + nSizeX - 1 > rDoc.MaxCol()) nNewDeltaX = rDoc.MaxCol() - nSizeX + 1;
      if (nNewDeltaX < 0) nNewDeltaX = 0;

      if (nNewDeltaY !== nDeltaY) nSizeY = this.aViewData.CellsAtY(nNewDeltaY, 1, eAlignY);
      if (nNewDeltaY + nSizeY - 1 > rDoc.MaxRow()) nNewDeltaY = rDoc.MaxRow() - nSizeY + 1;
      if (nNewDeltaY < 0) nNewDeltaY = 0;

      if (nNewDeltaX !== nDeltaX) this.ScrollX(nNewDeltaX - nDeltaX, eAlignX);
      if (nNewDeltaY !== nDeltaY) this.ScrollY(nNewDeltaY - nDeltaY, eAlignY);
    }

    // switch active part again

    if (bHFix && eActiveX === SC_SPLIT_RIGHT && nCurX < this.aViewData.GetFixPosX()) {
      this.ActivatePart(eActiveY === SC_SPLIT_TOP ? SC_SPLIT_TOPLEFT : SC_SPLIT_BOTTOMLEFT);
      eActiveX = SC_SPLIT_LEFT;
    }
    if (bVFix && eActiveY === SC_SPLIT_BOTTOM && nCurY < this.aViewData.GetFixPosY()) {
      this.ActivatePart(eActiveX === SC_SPLIT_LEFT ? SC_SPLIT_TOPLEFT : SC_SPLIT_TOPRIGHT);
    }
  }

  ActivatePart(eWhich: ScSplitPos): void {
    this.aViewData.SetActivePart(eWhich);
  }

  ScrollX(nDeltaX: number, eWhich: ScHSplitPos): void {
    const rDoc = this.aViewData.GetDocument();
    const nOldX = this.aViewData.GetPosX(eWhich);
    let nNewX = nOldX + nDeltaX;
    if (nNewX < 0) {
      nDeltaX -= nNewX;
      nNewX = 0;
    }
    if (nNewX > rDoc.MaxCol()) {
      nDeltaX -= nNewX - rDoc.MaxCol();
      nNewX = rDoc.MaxCol();
    }

    const nDir = nDeltaX > 0 ? 1 : -1;
    const nTab = this.aViewData.CurrentTabForData();
    while (rDoc.ColHidden(nNewX, nTab) && nNewX + nDir >= 0 && nNewX + nDir <= rDoc.MaxCol()) nNewX = nNewX + nDir;

    // freeze

    if (this.aViewData.GetHSplitMode() === ScSplitMode.SC_SPLIT_FIX) {
      if (eWhich === SC_SPLIT_LEFT) nNewX = nOldX; // always keep the left part
      else {
        const nFixX = this.aViewData.GetFixPosX();
        if (nNewX < nFixX) nNewX = nFixX;
      }
    }
    if (nNewX === nOldX) return;

    this.aViewData.SetPosX(eWhich, nNewX);
    this.VisAreaChanged();
  }

  ScrollY(nDeltaY: number, eWhich: ScVSplitPos): void {
    const rDoc = this.aViewData.GetDocument();
    const nOldY = this.aViewData.GetPosY(eWhich);
    let nNewY = nOldY + nDeltaY;
    if (nNewY < 0) {
      nDeltaY -= nNewY;
      nNewY = 0;
    }
    if (nNewY > rDoc.MaxRow()) {
      nDeltaY -= nNewY - rDoc.MaxRow();
      nNewY = rDoc.MaxRow();
    }

    const nDir = nDeltaY > 0 ? 1 : -1;
    const nTab = this.aViewData.CurrentTabForData();
    while (rDoc.RowHidden(nNewY, nTab) && nNewY + nDir >= 0 && nNewY + nDir <= rDoc.MaxRow()) nNewY += nDir;

    // freeze

    if (this.aViewData.GetVSplitMode() === ScSplitMode.SC_SPLIT_FIX) {
      if (eWhich === SC_SPLIT_TOP) nNewY = nOldY; // always keep the upper part
      else {
        const nFixY = this.aViewData.GetFixPosY();
        if (nNewY < nFixY) nNewY = nFixY;
      }
    }
    if (nNewY === nOldY) return;

    this.aViewData.SetPosY(eWhich, nNewY);
    this.VisAreaChanged();
  }

  /** ScrollLines: scrolls the active part (the mouse wheel, the scroll bars). */
  ScrollLines(nDeltaX: number, nDeltaY: number): void {
    const eWhich = this.aViewData.GetActivePart();
    if (nDeltaX) this.ScrollX(nDeltaX, WhichH(eWhich));
    if (nDeltaY) this.ScrollY(nDeltaY, WhichV(eWhich));
  }

  MoveCursorAbs(nCurX: SCCOL, nCurY: SCROW, eMode: ScFollowMode, bShift: boolean, bControl: boolean, bKeepOld = false, bKeepSel = false): void {
    void bControl;
    if (!bKeepOld) this.aViewData.ResetOldCursor();

    const rDoc = this.aViewData.GetDocument();

    if (nCurX < 0) nCurX = 0;
    if (nCurY < 0) nCurY = 0;
    if (nCurX > rDoc.MaxCol()) nCurX = rDoc.MaxCol();
    if (nCurY > rDoc.MaxRow()) nCurY = rDoc.MaxRow();

    // switch of active now in AlignToCursor

    this.AlignToCursor(nCurX, nCurY, eMode);

    if (bKeepSel) {
      this.SetCursor(nCurX, nCurY); // keep selection

      // If the cursor is in existing selection, it's a cursor movement by
      // ENTER or TAB.  If not, then it's a new selection during ADD
      // selection mode.

      const rMark = this.aViewData.GetMarkData();
      const aSelList = new ScRangeList();
      rMark.FillRangeListWithMarks(aSelList, false);
      if (!aSelList.Contains(new ScRange(nCurX, nCurY, this.aViewData.CurrentTabForData()))) {
        // Cursor not in existing selection.  Start a new selection.
        this.DoneBlockMode(true);
      }
    } else {
      if (!bShift) {
        // Remove all marked data on cursor movement unless the Shift is
        // locked or while editing a formula. It is cheaper to check for
        // marks first and then formula mode.
        const rMark = this.aViewData.GetMarkData();
        const bMarked = rMark.IsMarked() || rMark.IsMultiMarked();
        if (bMarked && !this.fnIsFormulaMode()) {
          rMark.ResetMark();
          this.DoneBlockMode();
          this.InitOwnBlockMode(new ScRange(nCurX, nCurY, this.aViewData.CurrentTabForData()));
          this.MarkDataChanged();
        }
        this.meBlockMode = BlockMode.None;
      }

      const bSame = nCurX === this.aViewData.GetCurX() && nCurY === this.aViewData.GetCurY();
      this.bMoveIsShift = bShift;
      // pSelEngine->CursorPosChanging and aFunctionSet.SetCursorAtCell: with Shift, the block
      // follows the cursor from the anchor.
      if (bShift) {
        const nTab = this.aViewData.CurrentTabForData();
        if (!this.IsBlockMode()) this.InitBlockMode(this.aViewData.GetCurX(), this.aViewData.GetCurY(), nTab, true);
        this.MarkCursor(nCurX, nCurY, nTab, false, false, true);
      }
      this.bMoveIsShift = false;
      this.SetCursor(nCurX, nCurY);

      // If the cursor has not been moved, the SelectionChanged for canceling the
      // selection has to happen here individually:
      if (bSame) this.SelectionChanged();
    }
  }

  MoveCursorRel(nMovX: SCCOL, nMovY: SCROW, eMode: ScFollowMode, bShift: boolean, bKeepSel = false): void {
    {
      const rDoc = this.aViewData.GetDocument();
      const nTab = this.aViewData.CurrentTabForData();

      let bSkipProtected = false, bSkipUnprotected = false;
      const pProtect = rDoc.GetTabProtection(nTab);
      if (pProtect && pProtect.isProtected()) {
        bSkipProtected = !pProtect.isOptionEnabled(ScTableProtectionOption.SELECT_LOCKED_CELLS);
        bSkipUnprotected = !pProtect.isOptionEnabled(ScTableProtectionOption.SELECT_UNLOCKED_CELLS);
      }

      if (bSkipProtected && bSkipUnprotected) return;
    }

    let nOldX: SCCOL;
    let nOldY: SCROW;
    let nCurX: SCCOL;
    let nCurY: SCROW;
    if (this.aViewData.IsRefMode()) {
      nOldX = this.aViewData.GetRefEndX();
      nOldY = this.aViewData.GetRefEndY();
      nCurX = nOldX + nMovX;
      nCurY = nOldY + nMovY;
    } else {
      nOldX = this.aViewData.GetCurX();
      nOldY = this.aViewData.GetCurY();
      nCurX = nMovX !== 0 ? nOldX + nMovX : this.aViewData.GetOldCurX();
      nCurY = nMovY !== 0 ? nOldY + nMovY : this.aViewData.GetOldCurY();
    }

    if (nMovX < 0 && nOldX === 0) {
      // trying to go left from 1st column
      if (nMovY === 0) return; // done, because no vertical move is requested
    }
    if (nMovY < 0 && nOldY === 0) {
      // trying to go up from 1st row
      if (nMovX === 0) return; // done, because no horizontal move is requested
    }

    this.aViewData.ResetOldCursor();

    const rDoc = this.aViewData.GetDocument();
    if (nMovX !== 0 && rDoc.ValidColRow(nCurX, nCurY)) ({ rCurX: nCurX, rCurY: nCurY } = this.SkipCursorHorizontal(nCurX, nCurY, nOldX, nMovX));

    if (nMovY !== 0 && rDoc.ValidColRow(nCurX, nCurY)) ({ rCurX: nCurX, rCurY: nCurY } = this.SkipCursorVertical(nCurX, nCurY, nOldY, nMovY));

    this.MoveCursorAbs(nCurX, nCurY, eMode, bShift, false, true, bKeepSel);
  }

  MoveCursorPage(nMovX: SCCOL, nMovY: SCROW, eMode: ScFollowMode, bShift: boolean, bKeepSel = false): void {
    const { rPageX, rPageY } = this.GetPageMoveEndPosition(nMovX, nMovY);
    this.MoveCursorRel(rPageX, rPageY, eMode, bShift, bKeepSel);
  }

  MoveCursorArea(nMovX: SCCOL, nMovY: SCROW, eMode: ScFollowMode, bShift: boolean, bKeepSel = false): void {
    const { rAreaX, rAreaY } = this.GetAreaMoveEndPosition(nMovX, nMovY, eMode);
    this.MoveCursorRel(rAreaX, rAreaY, eMode, bShift, bKeepSel);
  }

  MoveCursorEnd(nMovX: SCCOL, nMovY: SCROW, eMode: ScFollowMode, bShift: boolean, bKeepSel = false): void {
    const rDoc = this.aViewData.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();

    const { nCurX, nCurY } = this.aViewData.GetMoveCursor();
    let nNewX = nCurX;
    let nNewY = nCurY;

    let nUsedX = 0;
    let nUsedY = 0;
    if (nMovX > 0 || nMovY > 0) {
      const a = rDoc.GetPrintArea(nTab); // get end
      nUsedX = a.nEndCol;
      nUsedY = a.nEndRow;
    }

    if (nMovX < 0) nNewX = 0;
    else if (nMovX > 0) nNewX = nUsedX; // last used range

    if (nMovY < 0) nNewY = 0;
    else if (nMovY > 0) nNewY = nUsedY;

    this.aViewData.ResetOldCursor();
    this.MoveCursorRel(nNewX - nCurX, nNewY - nCurY, eMode, bShift, bKeepSel);
  }

  /** bShift -> up/down */
  MoveCursorEnter(bShift: boolean): boolean {
    const rOpt = this.maInputOptions();
    if (!rOpt.GetMoveSelection()) return false;

    let nMoveX = 0;
    let nMoveY = 0;
    switch (rOpt.GetMoveDir()) {
      case ScDirection.DIR_BOTTOM: nMoveY = bShift ? -1 : 1; break;
      case ScDirection.DIR_RIGHT: nMoveX = bShift ? -1 : 1; break;
      case ScDirection.DIR_TOP: nMoveY = bShift ? 1 : -1; break;
      case ScDirection.DIR_LEFT: nMoveX = bShift ? 1 : -1; break;
    }

    const { nCurX, nCurY } = this.aViewData.GetMoveCursor();
    const nTab = this.aViewData.CurrentTabForData();

    const rMark = this.aViewData.GetMarkData();
    const rDoc = this.aViewData.GetDocument();

    if (rMark.IsMarked() || rMark.IsMultiMarked()) {
      const r = rDoc.GetNextPos(nCurX, nCurY, nTab, nMoveX, nMoveY, true, false, rMark);
      this.MoveCursorRel(r.rCol - nCurX, r.rRow - nCurY, SC_FOLLOW_LINE, false, true);
    } else {
      // After Tab and Enter back to the starting column again.
      const nTabStartCol = nMoveY !== 0 && !nMoveX && this.aViewData.GetTabStartCol() >= 0 ? this.aViewData.GetTabStartCol() : 0x7fff;
      const r = rDoc.GetNextPos(nCurX, nCurY, nTab, nMoveX, nMoveY, false, true, rMark, nTabStartCol);
      this.MoveCursorRel(r.rCol - nCurX, r.rRow - nCurY, SC_FOLLOW_LINE, false);
    }
    return true;
  }

  /** ScCellShell's SID_CURSORENTERUP/DOWN with Tab (FindNextUnprot's bShift): Tab and Shift+Tab. */
  MoveCursorTab(bShift: boolean): void {
    const { nCurX, nCurY } = this.aViewData.GetMoveCursor();
    const nTab = this.aViewData.CurrentTabForData();
    const rMark = this.aViewData.GetMarkData();
    const rDoc = this.aViewData.GetDocument();
    const nMoveX = bShift ? -1 : 1;
    if (rMark.IsMarked() || rMark.IsMultiMarked()) {
      const r = rDoc.GetNextPos(nCurX, nCurY, nTab, nMoveX, 0, true, false, rMark);
      this.MoveCursorRel(r.rCol - nCurX, r.rRow - nCurY, SC_FOLLOW_LINE, false, true);
    } else {
      // Remember where Tab started, for Enter back to that column.
      if (this.aViewData.GetTabStartCol() < 0) this.aViewData.SetTabStartCol(nCurX);
      const r = rDoc.GetNextPos(nCurX, nCurY, nTab, nMoveX, 0, false, true, rMark);
      this.MoveCursorRel(r.rCol - nCurX, r.rRow - nCurY, SC_FOLLOW_LINE, false);
    }
  }

  MarkColumns(nCol: SCCOL, nModifier = 0): void {
    const rDoc = this.aViewData.GetDocument();
    const nStartCol = nCol;
    const nTab = this.aViewData.CurrentTabForData();

    if ((nModifier & KEY_SHIFT) === KEY_SHIFT) this.bMoveIsShift = true;

    if (this.fnIsFormulaMode()) {
      this.DoneRefMode(nModifier !== 0);
      this.InitRefMode(nCol, 0, nTab, ScRefType.SC_REFTYPE_REF);
      this.UpdateRef(nCol, rDoc.MaxRow(), nTab);
      this.bMoveIsShift = false;
    } else {
      this.DoneBlockMode(nModifier !== 0);
      this.InitBlockMode(nStartCol, 0, nTab, true, true);
      this.MarkCursor(nCol, rDoc.MaxRow(), nTab);
      this.bMoveIsShift = false;
      this.SetCursor(nCol, 0);
      this.SelectionChanged();
    }
  }

  MarkRows(nRow: SCROW, nModifier = 0): void {
    const rDoc = this.aViewData.GetDocument();
    const nStartRow = nRow;
    const nTab = this.aViewData.CurrentTabForData();

    if ((nModifier & KEY_SHIFT) === KEY_SHIFT) this.bMoveIsShift = true;

    if (this.fnIsFormulaMode()) {
      this.DoneRefMode(nModifier !== 0);
      this.InitRefMode(0, nRow, nTab, ScRefType.SC_REFTYPE_REF);
      this.UpdateRef(rDoc.MaxCol(), nRow, nTab);
      this.bMoveIsShift = false;
    } else {
      this.DoneBlockMode(nModifier !== 0);
      this.InitBlockMode(0, nStartRow, nTab, true, false, true);
      this.MarkCursor(rDoc.MaxCol(), nRow, nTab);
      this.bMoveIsShift = false;
      this.SetCursor(0, nRow);
      this.SelectionChanged();
    }
  }

  /** MarkColumns() and MarkRows() without arguments: the selection's columns or rows (Ctrl+Space, Shift+Space). */
  MarkSelectionColumns(bColumns: boolean): void {
    const rMark = this.aViewData.GetMarkData();
    const rDoc = this.aViewData.GetDocument();
    let nStart: number, nEnd: number;
    if (rMark.IsMarked()) {
      const aMarkRange = rMark.GetMarkArea();
      nStart = bColumns ? aMarkRange.aStart.Col() : aMarkRange.aStart.Row();
      nEnd = bColumns ? aMarkRange.aEnd.Col() : aMarkRange.aEnd.Row();
    } else {
      const { nCurX, nCurY } = this.aViewData.GetMoveCursor();
      nStart = nEnd = bColumns ? nCurX : nCurY;
    }
    const nTab = this.aViewData.CurrentTabForData();
    this.DoneBlockMode();
    if (bColumns) {
      this.InitBlockMode(nStart, 0, nTab);
      this.MarkCursor(nEnd, rDoc.MaxRow(), nTab);
    } else {
      this.InitBlockMode(0, nStart, nTab);
      this.MarkCursor(rDoc.MaxCol(), nEnd, nTab);
    }
    this.SelectionChanged();
  }

  /**
   * GetChartInsertPos: where a chart of rSize (1/100 mm) goes, beside the cells it shows: left or
   * right of them if it fits the visible area aVisible (1/100 mm), else above or below, else to
   * the right and moved into the visible area; 1 mm from its border. The caller gives the visible
   * area (upstream asks the grid window).
   */
  GetChartInsertPos(rSize: { Width: number; Height: number }, rCellRange: ScRange, aVisible: Rectangle): Point {
    const aInsertPos = new Point();
    const nBorder = 100; // leave 1mm for border
    const nNeededWidth = rSize.Width + 2 * nBorder;
    const nNeededHeight = rSize.Height + 2 * nBorder;

    const rDoc = this.aViewData.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();
    const bLayoutRTL = rDoc.IsLayoutRTL(nTab);

    //  get the logic position of the selection

    const aSelection = rDoc.GetMMRect(rCellRange.aStart.Col(), rCellRange.aStart.Row(), rCellRange.aEnd.Col(), rCellRange.aEnd.Row(), nTab);

    const nLeftSpace = aSelection.Left() - aVisible.Left();
    const nRightSpace = aVisible.Right() - aSelection.Right();
    const nTopSpace = aSelection.Top() - aVisible.Top();
    const nBottomSpace = aVisible.Bottom() - aSelection.Bottom();

    const bFitLeft = nLeftSpace >= nNeededWidth;
    const bFitRight = nRightSpace >= nNeededWidth;

    if (bFitLeft || bFitRight) {
      // first preference: completely left or right of the selection

      // if both fit, prefer left in RTL mode, right otherwise
      const bPutLeft = bFitLeft && (bLayoutRTL || !bFitRight);

      if (bPutLeft) aInsertPos.setX(aSelection.Left() - nNeededWidth);
      else aInsertPos.setX(aSelection.Right() + 1);

      // align with top of selection (is moved again if it doesn't fit)
      aInsertPos.setY(Math.max(aSelection.Top(), aVisible.Top()));
    } else if (nTopSpace >= nNeededHeight || nBottomSpace >= nNeededHeight) {
      // second preference: completely above or below the selection
      if (nBottomSpace > nNeededHeight) // bottom is preferred
        aInsertPos.setY(aSelection.Bottom() + 1);
      else aInsertPos.setY(aSelection.Top() - nNeededHeight);

      // align with (logic) left edge of selection (moved again if it doesn't fit)
      if (bLayoutRTL) aInsertPos.setX(Math.min(aSelection.Right(), aVisible.Right()) - nNeededWidth + 1);
      else aInsertPos.setX(Math.max(aSelection.Left(), aVisible.Left()));
    } else {
      // place to the (logic) right of the selection and move so it fits

      if (bLayoutRTL) aInsertPos.setX(aSelection.Left() - nNeededWidth);
      else aInsertPos.setX(aSelection.Right() + 1);
      aInsertPos.setY(Math.max(aSelection.Top(), aVisible.Top()));
    }

    // move the position if the object doesn't fit in the screen

    const aCompareRect = new Rectangle(aInsertPos.X(), aInsertPos.Y(), aInsertPos.X() + nNeededWidth - 1, aInsertPos.Y() + nNeededHeight - 1);
    if (aCompareRect.Right() > aVisible.Right()) aInsertPos.AdjustX(-(aCompareRect.Right() - aVisible.Right()));
    if (aCompareRect.Bottom() > aVisible.Bottom()) aInsertPos.AdjustY(-(aCompareRect.Bottom() - aVisible.Bottom()));

    if (aInsertPos.X() < aVisible.Left()) aInsertPos.setX(aVisible.Left());
    if (aInsertPos.Y() < aVisible.Top()) aInsertPos.setY(aVisible.Top());

    // nNeededWidth / nNeededHeight includes all borders - move aInsertPos to the
    // object position, inside the border

    aInsertPos.AdjustX(nBorder);
    aInsertPos.AdjustY(nBorder);
    return aInsertPos;
  }

  ScrollToObject(pDrawObj: SdrObject): void { this.MakeVisible(pDrawObj.GetSnapRect()); }

  /**
   * MakeVisible: scrolls until the rectangle is in the active part: its right and bottom edge, then
   * its left and top, which win when it is too big. Here with the cells it covers, by AlignToCursor.
   */
  MakeVisible(rHMMRect: Rectangle): void {
    const aRange = this.aViewData.GetDocument().GetRange(this.aViewData.CurrentTabForData(), rHMMRect);
    this.AlignToCursor(aRange.aEnd.Col(), aRange.aEnd.Row(), SC_FOLLOW_LINE);
    this.AlignToCursor(aRange.aStart.Col(), aRange.aStart.Row(), SC_FOLLOW_LINE);
  }

  MarkDataArea(bIncludeCursor = true): void {
    const rDoc = this.aViewData.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();
    const nStartCol = this.aViewData.GetCurX();
    const nStartRow = this.aViewData.GetCurY();
    const r = rDoc.GetDataArea(nTab, nStartCol, nStartRow, nStartCol, nStartRow, bIncludeCursor, false);

    this.DoneBlockMode();
    this.InitBlockMode(r.nStartCol, r.nStartRow, nTab);
    this.MarkCursor(r.nEndCol, r.nEndRow, nTab);
    this.SelectionChanged();
  }

  MarkRange(rRange: ScRange, bSetCursor = true, bContinue = false): void {
    const rDoc = this.aViewData.GetDocument();
    const nTab = rRange.aStart.Tab();
    this.SetTabNo(nTab);

    this.DoneBlockMode(bContinue); // bContinue==true -> clear old mark
    if (bSetCursor) {
      // if Cursor is set, also always align
      let nAlignX = rRange.aStart.Col();
      let nAlignY = rRange.aStart.Row();
      const bCol = rRange.aStart.Col() === 0 && rRange.aEnd.Col() === rDoc.MaxCol();
      const bRow = rRange.aStart.Row() === 0 && rRange.aEnd.Row() === rDoc.MaxRow();
      if (bCol) nAlignX = this.aViewData.GetPosX(WhichH(this.aViewData.GetActivePart()));
      if (bRow) nAlignY = this.aViewData.GetPosY(WhichV(this.aViewData.GetActivePart()));
      this.AlignToCursor(nAlignX, nAlignY, SC_FOLLOW_JUMP);
    }
    this.InitBlockMode(rRange.aStart.Col(), rRange.aStart.Row(), nTab);
    this.MarkCursor(rRange.aEnd.Col(), rRange.aEnd.Row(), nTab);
    if (bSetCursor) {
      const r = rDoc.SkipOverlapped(rRange.aStart.Col(), rRange.aStart.Row(), nTab);
      this.aViewData.ResetOldCursor();
      this.SetCursor(r.rCol, r.rRow);
    }
    this.SelectionChanged();
  }

  Unmark(): void {
    const rMark = this.aViewData.GetMarkData();
    if (rMark.IsMarked() || rMark.IsMultiMarked()) {
      const { nCurX, nCurY } = this.aViewData.GetMoveCursor();
      this.MoveCursorAbs(nCurX, nCurY, SC_FOLLOW_NONE, false, false);
      this.SelectionChanged();
    }
  }

  SetMarkData(rNew: import('../../../inc/markdata.ts').ScMarkData): void {
    this.DoneBlockMode();
    this.InitOwnBlockMode(rNew.GetMarkArea());
    this.aViewData.SetMarkData(rNew.clone());
    this.MarkDataChanged();
  }

  /** has to be called after making direct changes to mark data (not via MarkCursor etc) */
  MarkDataChanged(): void { this.SelectionChanged(); }

  SelectNextTab(nDir: number, bExtendSelection = false): void {
    if (!nDir) return;

    const rDoc = this.aViewData.GetDocument();
    const nTab = this.aViewData.CurrentTabForData();
    let nNextTab = nTab;
    const nCount = rDoc.GetTableCount();
    if (nDir < 0) {
      do {
        --nNextTab;
        if (nNextTab < 0) return; // Input::WrapNextPrevSheetTab is off by default
        if (rDoc.IsVisible(nNextTab)) break;
      } while (nNextTab !== nTab);
    } else {
      do {
        ++nNextTab;
        if (nNextTab >= nCount) return;
        if (rDoc.IsVisible(nNextTab)) break;
      } while (nNextTab !== nTab);
    }
    if (nNextTab === nTab) return;

    this.SetTabNo(nNextTab, false, bExtendSelection);
  }

  /** SetTabNo - set the displayed sheet */
  SetTabNo(nTab: SCTAB, bNew = false, bExtendSelection = false): void {
    const rDoc = this.aViewData.GetDocument();
    if (nTab < 0 || nTab >= rDoc.GetTableCount()) return;
    if (nTab === this.aViewData.GetTabNo() && !bNew) return;

    if (!rDoc.IsVisible(nTab)) {
      // a hidden sheet: the next visible one
      let nNext = nTab;
      while (nNext < rDoc.GetTableCount() && !rDoc.IsVisible(nNext)) ++nNext;
      if (nNext >= rDoc.GetTableCount()) { nNext = nTab; while (nNext >= 0 && !rDoc.IsVisible(nNext)) --nNext; }
      if (nNext < 0) return;
      nTab = nNext;
    }

    this.DoneBlockMode();
    this.pDrawView?.UnmarkAll(); // the page shown changes (HideSdrPage, ShowSdrPage)
    this.aViewData.SetTabNo(nTab);
    const rMark = this.aViewData.GetMarkData();
    if (bExtendSelection) rMark.SelectTable(nTab, true);
    else {
      rMark.ResetMark();
      rMark.SelectOneTable(nTab);
    }
    this.fire('TabChanged');
    this.VisAreaChanged();
    this.CursorPosChanged();
    this.SelectionChanged();
  }

  // --- tabview.cxx ---

  /** SplitHdl: the split was dragged to a position in the frame window (the logical one on a right-to-left sheet). */
  SplitHdl(bHorizontal: boolean, nSplitPos: number): void {
    if (bHorizontal) this.DoHSplit(nSplitPos);
    else this.DoVSplit(nSplitPos);

    if (this.HasFrozenPanes()) this.FreezeSplitters(true);

    this.VisAreaChanged();
  }

  /** DoResize's check of the splits: one the window has become too small for is removed (upstream also unfreezes panes then). */
  DoResize(): boolean {
    const v = this.aViewData;
    const aSize = v.GetFrameScrSize();
    if (aSize.Width <= 0 || aSize.Height <= 0) return false; // bMinimized
    let bChanged = false;
    if (v.GetHSplitMode() === ScSplitMode.SC_SPLIT_NORMAL && v.GetHSplitPos() > aSize.Width - SPLIT_MARGIN) {
      v.SetHSplitMode(ScSplitMode.SC_SPLIT_NONE);
      if (WhichH(v.GetActivePart()) === SC_SPLIT_RIGHT) this.ActivatePart(SC_SPLIT_BOTTOMLEFT);
      bChanged = true;
    }
    if (v.GetVSplitMode() === ScSplitMode.SC_SPLIT_NORMAL && v.GetVSplitPos() > aSize.Height - SPLIT_MARGIN) {
      v.SetVSplitMode(ScSplitMode.SC_SPLIT_NONE);
      if (WhichV(v.GetActivePart()) === SC_SPLIT_TOP) this.ActivatePart(SC_SPLIT_BOTTOMLEFT);
      bChanged = true;
    }
    // a horizontal split alone has no top panes, a vertical one no right panes
    if (bChanged) this.ActivatePart(v.GetTabData(v.GetTabNo()).SanitizeWhichActive());
    return bChanged;
  }

  DoHSplit(nSplitPos: number): void {
    //  nSplitPos is the real pixel position on the frame window,
    //  mirroring for RTL is done by the caller.
    const aWinStart = this.aViewData.GetWinStart();

    let nMinPos = SPLIT_MARGIN;
    if (aWinStart.X >= nMinPos) nMinPos = aWinStart.X + 1;
    const nMaxPos = aWinStart.X + this.aViewData.GetFrameScrSize().Width - SPLIT_MARGIN;

    const aOldMode = this.aViewData.GetHSplitMode();
    let aNewMode: ScSplitMode = ScSplitMode.SC_SPLIT_NORMAL;

    this.aViewData.SetHSplitPos(nSplitPos - aWinStart.X);
    if (nSplitPos < nMinPos || nSplitPos > nMaxPos) aNewMode = ScSplitMode.SC_SPLIT_NONE;

    this.aViewData.SetHSplitMode(aNewMode);

    if (aNewMode === aOldMode) return;

    if (aNewMode === ScSplitMode.SC_SPLIT_NONE) {
      if (this.aViewData.GetActivePart() === SC_SPLIT_TOPRIGHT) this.ActivatePart(SC_SPLIT_TOPLEFT);
      if (this.aViewData.GetActivePart() === SC_SPLIT_BOTTOMRIGHT) this.ActivatePart(SC_SPLIT_BOTTOMLEFT);
    } else {
      const nOldDelta = this.aViewData.GetPosX(SC_SPLIT_LEFT);
      let nLeftWidth = nSplitPos - aWinStart.X;
      if (nLeftWidth < 0) nLeftWidth = 0;
      let nNewDelta = nOldDelta + this.aViewData.CellsAtX(nOldDelta, 1, SC_SPLIT_LEFT, nLeftWidth);

      const rDoc = this.aViewData.GetDocument();
      if (nNewDelta > rDoc.MaxCol()) nNewDelta = rDoc.MaxCol();
      this.aViewData.SetPosX(SC_SPLIT_RIGHT, nNewDelta);
      if (nNewDelta > this.aViewData.GetCurX())
        this.ActivatePart(WhichV(this.aViewData.GetActivePart()) === SC_SPLIT_BOTTOM ? SC_SPLIT_BOTTOMLEFT : SC_SPLIT_TOPLEFT);
      else
        this.ActivatePart(WhichV(this.aViewData.GetActivePart()) === SC_SPLIT_BOTTOM ? SC_SPLIT_BOTTOMRIGHT : SC_SPLIT_TOPRIGHT);
    }

    this.VisAreaChanged();
  }

  DoVSplit(nSplitPos: number): void {
    const aWinStart = this.aViewData.GetWinStart();
    let nOldDelta: SCROW;

    let nMinPos = SPLIT_MARGIN;
    if (aWinStart.Y >= nMinPos) nMinPos = aWinStart.Y + 1;
    const nMaxPos = aWinStart.Y + this.aViewData.GetFrameScrSize().Height - SPLIT_MARGIN;

    const aOldMode = this.aViewData.GetVSplitMode();
    let aNewMode: ScSplitMode = ScSplitMode.SC_SPLIT_NORMAL;

    this.aViewData.SetVSplitPos(nSplitPos - aWinStart.Y);
    if (nSplitPos < nMinPos || nSplitPos > nMaxPos) aNewMode = ScSplitMode.SC_SPLIT_NONE;

    this.aViewData.SetVSplitMode(aNewMode);

    if (aNewMode === aOldMode) return;

    if (aNewMode === ScSplitMode.SC_SPLIT_NONE) {
      nOldDelta = this.aViewData.GetPosY(SC_SPLIT_TOP);
      this.aViewData.SetPosY(SC_SPLIT_BOTTOM, nOldDelta);

      if (this.aViewData.GetActivePart() === SC_SPLIT_TOPLEFT) this.ActivatePart(SC_SPLIT_BOTTOMLEFT);
      if (this.aViewData.GetActivePart() === SC_SPLIT_TOPRIGHT) this.ActivatePart(SC_SPLIT_BOTTOMRIGHT);
    } else {
      if (aOldMode === ScSplitMode.SC_SPLIT_NONE) nOldDelta = this.aViewData.GetPosY(SC_SPLIT_BOTTOM);
      else nOldDelta = this.aViewData.GetPosY(SC_SPLIT_TOP);

      this.aViewData.SetPosY(SC_SPLIT_TOP, nOldDelta);
      let nTopHeight = nSplitPos - aWinStart.Y;
      if (nTopHeight < 0) nTopHeight = 0;
      let nNewDelta = nOldDelta + this.aViewData.CellsAtY(nOldDelta, 1, SC_SPLIT_TOP, nTopHeight);

      const rDoc = this.aViewData.GetDocument();
      if (nNewDelta > rDoc.MaxRow()) nNewDelta = rDoc.MaxRow();
      this.aViewData.SetPosY(SC_SPLIT_BOTTOM, nNewDelta);
      if (nNewDelta > this.aViewData.GetCurY())
        this.ActivatePart(WhichH(this.aViewData.GetActivePart()) === SC_SPLIT_LEFT ? SC_SPLIT_TOPLEFT : SC_SPLIT_TOPRIGHT);
      else
        this.ActivatePart(WhichH(this.aViewData.GetActivePart()) === SC_SPLIT_LEFT ? SC_SPLIT_BOTTOMLEFT : SC_SPLIT_BOTTOMRIGHT);
    }

    this.VisAreaChanged();
  }

  /** A pane's horizontal position counted from its first column's side (GetScrPos mirrors it on a right-to-left sheet). */
  private UnmirrorX(nPosX: number, ePos: ScSplitPos): number {
    return this.aViewData.GetDocument().IsLayoutRTL(this.aViewData.CurrentTabForData()) ? this.aViewData.GetGridWidth(WhichH(ePos)) - 1 - nPosX : nPosX;
  }

  FreezeSplitters(bFreeze: boolean, eSplitMethod: SplitMethod = SplitMethod.SC_SPLIT_METHOD_CURSOR, nFreezeIndex = -1): void {
    const { SC_SPLIT_METHOD_ROW, SC_SPLIT_METHOD_COL, SC_SPLIT_METHOD_CURSOR } = SplitMethod;
    if ((eSplitMethod === SC_SPLIT_METHOD_COL || eSplitMethod === SC_SPLIT_METHOD_ROW) && nFreezeIndex < 0) nFreezeIndex = 0;

    const eOldH = this.aViewData.GetHSplitMode();
    const eOldV = this.aViewData.GetVSplitMode();

    let ePos: ScSplitPos = SC_SPLIT_BOTTOMLEFT;
    if (eOldV !== ScSplitMode.SC_SPLIT_NONE) ePos = SC_SPLIT_TOPLEFT;

    if (bFreeze) {
      this.aViewData.GetDocShell().SetDocumentModified();

      let nPosX: SCCOL = 1;
      let nPosY: SCROW = 1;
      if (eOldV !== ScSplitMode.SC_SPLIT_NONE || eOldH !== ScSplitMode.SC_SPLIT_NONE) {
        const aSplit = { X: 0, Y: 0 };
        if (eOldV !== ScSplitMode.SC_SPLIT_NONE && (eSplitMethod === SC_SPLIT_METHOD_ROW || eSplitMethod === SC_SPLIT_METHOD_CURSOR))
          aSplit.Y = this.aViewData.GetVSplitPos();
        if (eOldH !== ScSplitMode.SC_SPLIT_NONE && (eSplitMethod === SC_SPLIT_METHOD_COL || eSplitMethod === SC_SPLIT_METHOD_CURSOR))
          aSplit.X = this.aViewData.GetHSplitPos();
        aSplit.X = this.UnmirrorX(aSplit.X, ePos);

        const aPos = this.aViewData.GetPosFromPixel(aSplit.X, aSplit.Y, ePos);
        nPosX = aPos.rPosX;
        nPosY = aPos.rPosY;
        const { rLeft: bLeft, rTop: bTop } = this.aViewData.GetMouseQuadrant(aSplit, ePos, nPosX, nPosY);
        if (eSplitMethod === SC_SPLIT_METHOD_COL) nPosX = nFreezeIndex;
        else if (!bLeft) ++nPosX;
        if (eSplitMethod === SC_SPLIT_METHOD_ROW) nPosY = nFreezeIndex;
        else if (!bTop) ++nPosY;
      } else {
        switch (eSplitMethod) {
          case SC_SPLIT_METHOD_ROW:
            nPosX = 0;
            nPosY = nFreezeIndex;
            break;
          case SC_SPLIT_METHOD_COL:
            nPosX = nFreezeIndex;
            nPosY = 0;
            break;
          case SC_SPLIT_METHOD_CURSOR:
            nPosX = this.aViewData.GetCurX();
            nPosY = this.aViewData.GetCurY();
            break;
        }
      }

      let nTopPos = this.aViewData.GetPosY(SC_SPLIT_BOTTOM);
      let nBottomPos = nPosY;
      const nLeftPos = this.aViewData.GetPosX(SC_SPLIT_LEFT);
      let nRightPos = nPosX;

      if (eSplitMethod === SC_SPLIT_METHOD_ROW || eSplitMethod === SC_SPLIT_METHOD_CURSOR) {
        if (eOldV !== ScSplitMode.SC_SPLIT_NONE) {
          nTopPos = this.aViewData.GetPosY(SC_SPLIT_TOP);
          nBottomPos = Math.max(this.aViewData.GetPosY(SC_SPLIT_BOTTOM), nBottomPos);
        }
        const aSplit = this.aViewData.GetScrPos(nPosX, nPosY, ePos, true);
        if (aSplit.Y > 0) {
          this.aViewData.SetVSplitMode(ScSplitMode.SC_SPLIT_FIX);
          this.aViewData.SetVSplitPos(aSplit.Y);
          this.aViewData.SetFixPosY(nPosY);
          this.aViewData.SetPosY(SC_SPLIT_TOP, nTopPos);
          this.aViewData.SetPosY(SC_SPLIT_BOTTOM, nBottomPos);
        } else this.aViewData.SetVSplitMode(ScSplitMode.SC_SPLIT_NONE);
      }

      if (eSplitMethod === SC_SPLIT_METHOD_COL || eSplitMethod === SC_SPLIT_METHOD_CURSOR) {
        if (eOldH !== ScSplitMode.SC_SPLIT_NONE && this.aViewData.GetPosX(SC_SPLIT_RIGHT) > nRightPos) nRightPos = this.aViewData.GetPosX(SC_SPLIT_RIGHT);
        const nSplitX = this.UnmirrorX(this.aViewData.GetScrPos(nPosX, nPosY, ePos, true).X, ePos);
        if (nPosX > this.aViewData.GetPosX(SC_SPLIT_LEFT)) {
          this.aViewData.SetHSplitMode(ScSplitMode.SC_SPLIT_FIX);
          this.aViewData.SetHSplitPos(nSplitX);
          this.aViewData.SetFixPosX(nPosX);
          this.aViewData.SetPosX(SC_SPLIT_LEFT, nLeftPos);
          this.aViewData.SetPosX(SC_SPLIT_RIGHT, nRightPos);
        } else this.aViewData.SetHSplitMode(ScSplitMode.SC_SPLIT_NONE);
      }
    } else {
      // unfreeze
      if (eOldH === ScSplitMode.SC_SPLIT_FIX) this.aViewData.SetHSplitMode(ScSplitMode.SC_SPLIT_NORMAL);
      if (eOldV === ScSplitMode.SC_SPLIT_FIX) this.aViewData.SetVSplitMode(ScSplitMode.SC_SPLIT_NORMAL);
    }

    this.aViewData.SetActivePart(this.aViewData.GetTabData(this.aViewData.GetTabNo()).SanitizeWhichActive());
    //  SC_FOLLOW_NONE: only update active part
    this.AlignToCursor(this.aViewData.GetCurX(), this.aViewData.GetCurY(), SC_FOLLOW_NONE);
    this.VisAreaChanged();
  }

  RemoveSplit(): void {
    if (this.aViewData.GetHSplitMode() === ScSplitMode.SC_SPLIT_FIX || this.aViewData.GetVSplitMode() === ScSplitMode.SC_SPLIT_FIX)
      this.aViewData.GetDocShell().SetDocumentModified();
    this.DoHSplit(0);
    this.DoVSplit(0);
  }

  SplitAtCursor(): void {
    let ePos: ScSplitPos = SC_SPLIT_BOTTOMLEFT;
    if (this.aViewData.GetVSplitMode() !== ScSplitMode.SC_SPLIT_NONE) ePos = SC_SPLIT_TOPLEFT;
    const aWinStart = this.aViewData.GetWinStart();

    const nPosX = this.aViewData.GetCurX();
    const nPosY = this.aViewData.GetCurY();
    const aSplit = this.aViewData.GetScrPos(nPosX, nPosY, ePos, true);
    aSplit.X = this.UnmirrorX(aSplit.X, ePos);
    if (nPosX > 0) this.DoHSplit(aSplit.X + aWinStart.X);
    else this.DoHSplit(0);
    if (nPosY > 0) this.DoVSplit(aSplit.Y + aWinStart.Y);
    else this.DoVSplit(0);
  }

  /** Whether panes are frozen (FN_FREEZE's state). */
  HasFrozenPanes(): boolean {
    return this.aViewData.GetHSplitMode() === ScSplitMode.SC_SPLIT_FIX || this.aViewData.GetVSplitMode() === ScSplitMode.SC_SPLIT_FIX;
  }

  /** ZoomChanged: the pixel positions follow the new scale. */
  ZoomChanged(): void {
    const v = this.aViewData;
    // the split positions are pixels: recompute them from the fixed cells
    if (v.GetHSplitMode() === ScSplitMode.SC_SPLIT_FIX) v.SetHSplitPos(this.UnmirrorX(v.GetScrPos(v.GetFixPosX(), 0, SC_SPLIT_TOPLEFT, true).X, SC_SPLIT_TOPLEFT));
    if (v.GetVSplitMode() === ScSplitMode.SC_SPLIT_FIX) v.SetVSplitPos(v.GetScrPos(0, v.GetFixPosY(), SC_SPLIT_TOPLEFT, true).Y);
    this.AlignToCursor(v.GetCurX(), v.GetCurY(), SC_FOLLOW_LINE);
    this.VisAreaChanged();
  }

  /** The panes that are shown (one, two or four). */
  GetVisibleParts(): ScSplitPos[] {
    const v = this.aViewData;
    const bH = v.GetHSplitMode() !== ScSplitMode.SC_SPLIT_NONE, bV = v.GetVSplitMode() !== ScSplitMode.SC_SPLIT_NONE;
    const out: ScSplitPos[] = [SC_SPLIT_BOTTOMLEFT];
    if (bH) out.push(SC_SPLIT_BOTTOMRIGHT);
    if (bV) out.push(SC_SPLIT_TOPLEFT);
    if (bH && bV) out.push(SC_SPLIT_TOPRIGHT);
    return out;
  }
}

export { SC_FOLLOW_FIX, SC_FOLLOW_JUMP, SC_FOLLOW_JUMP_END, SC_FOLLOW_LINE, SC_FOLLOW_NONE };
