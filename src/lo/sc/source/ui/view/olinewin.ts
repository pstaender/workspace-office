// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/ui/inc/olinewin.hxx reduced
// @upstream sc/source/ui/view/olinewin.cxx reduced
// ScOutlineWindow: the outline bar of a pane beside the row headers or above the column headers:
// the level buttons in the header area, a +/- button at the start of each group and the line of
// each expanded group. Painted on a CanvasRenderingContext2D-shaped context in pixels; the window
// is described by its position in the canvas and its size instead of being a vcl window.
// Reduced: right-to-left sheets are not mirrored (mbMirrorEntries and mbMirrorLevels stay false);
// the buttons are drawn (a box with the level's digit, a plus or a minus) instead of the stock
// bitmaps; the keyboard focus (ShowFocus, the MoveFocus functions and KeyInput) is left out; the
// mouse tracking keeps its state here, and the web shell calls MouseButtonDown, MouseMove and
// MouseButtonUp; DoFunction takes the view (upstream's mrViewData.GetView()).
import type { SCCOLROW } from '../../../inc/address.ts';
import type { ScOutlineArray, ScOutlineEntry } from '../../core/data/olinetab.ts';
import type { ScRenderContext } from './output.ts';
import { WhichH, WhichV, type ScSplitPos, type ScViewData } from './viewdata.ts';
import type { ScDBFunc } from './dbfunc.ts';

const SC_OL_BITMAPSIZE = 12;
const SC_OL_POSOFFSET = 2;

export const SC_OL_NOLEVEL = -1;
export const SC_OL_HEADERENTRY = -1;

/** The colours of the outline window (the face colour of the style settings, maLineColor = the button text colour). */
export interface ScOutlineColors { face: string; line: string; text: string }
export const DEFAULT_OUTLINE_COLORS: ScOutlineColors = { face: '#f2f2f2', line: '#6b6b6b', text: '#333333' };

export const ScOutlineMode = { SC_OUTLINE_HOR: 0, SC_OUTLINE_VER: 1 } as const;
export type ScOutlineMode = (typeof ScOutlineMode)[keyof typeof ScOutlineMode];

export class ScOutlineWindow {
  private readonly mrViewData: ScViewData;
  private readonly meWhich: ScSplitPos;
  private readonly mbHoriz: boolean;
  private readonly mbMirrorEntries = false;
  private readonly mbMirrorLevels = false;

  /** The window's size in pixels (GetOutputSizePixel). */
  private readonly mnWidth: number;
  private readonly mnHeight: number;

  private mnHeaderSize = 0;
  private mnHeaderPos = 0;
  private mnMainFirstPos = 0;
  private mnMainLastPos = 0;

  // mouse tracking
  private static mbMTActive = false;
  private static mbMTPressed = false;
  private static mnMTLevel = SC_OL_NOLEVEL;
  private static mnMTEntry = SC_OL_HEADERENTRY;
  private static mbMTHoriz = false;

  /** eMode: horizontal above the column headers, vertical beside the row headers; nWidth and nHeight: the window's size. */
  constructor(rViewData: ScViewData, eMode: ScOutlineMode, eWhich: ScSplitPos, nWidth: number, nHeight: number, nHeaderSize = 0) {
    this.mrViewData = rViewData;
    this.meWhich = eWhich;
    this.mbHoriz = eMode === ScOutlineMode.SC_OUTLINE_HOR;
    this.mnWidth = nWidth;
    this.mnHeight = nHeight;
    this.SetHeaderSize(nHeaderSize);
  }

  private GetDoc() { return this.mrViewData.GetDocument(); }
  private GetTab() { return this.mrViewData.GetTabNo(); }

  SetHeaderSize(nNewSize: number): void {
    this.mnHeaderSize = nNewSize;
    this.mnHeaderPos = this.mbMirrorEntries ? this.GetOutputSizeEntry() - this.mnHeaderSize : 0;
    this.mnMainFirstPos = this.mbMirrorEntries ? 0 : this.mnHeaderSize;
    this.mnMainLastPos = this.GetOutputSizeEntry() - (this.mbMirrorEntries ? this.mnHeaderSize : 0) - 1;
  }

  /** The window's breadth for the current depth (0 without groups). */
  GetDepthSize(): number {
    let nSize = this.GetLevelCount() * SC_OL_BITMAPSIZE;
    if (nSize > 0) nSize += 2 * SC_OL_POSOFFSET + 1;
    return nSize;
  }

  private GetOutlineArray(): ScOutlineArray | null {
    const pTable = this.GetDoc().GetOutlineTable(this.GetTab());
    if (!pTable) return null;
    return this.mbHoriz ? pTable.GetColArray() : pTable.GetRowArray();
  }

  private GetOutlineEntry(nLevel: number, nEntry: number): ScOutlineEntry | null {
    const pArray = this.GetOutlineArray();
    return pArray ? pArray.GetEntry(nLevel, nEntry) ?? null : null;
  }

  private IsHidden(nColRowIndex: SCCOLROW): boolean {
    return this.mbHoriz ? this.GetDoc().ColHidden(nColRowIndex, this.GetTab()) : this.GetDoc().RowHidden(nColRowIndex, this.GetTab());
  }

  private IsFiltered(nColRowIndex: SCCOLROW): boolean {
    // columns cannot be filtered
    return !this.mbHoriz && this.GetDoc().RowFiltered(nColRowIndex, this.GetTab());
  }

  private IsFirstVisible(nColRowIndex: SCCOLROW): boolean {
    let bAllHidden = true;
    for (let nPos = 0; nPos < nColRowIndex && bAllHidden; ++nPos) bAllHidden = this.IsHidden(nPos);
    return bAllHidden;
  }

  private GetVisibleRange(): { rnColRowStart: SCCOLROW; rnColRowEnd: SCCOLROW } {
    let rnColRowStart: SCCOLROW, rnColRowEnd: SCCOLROW;
    if (this.mbHoriz) {
      rnColRowStart = this.mrViewData.GetPosX(WhichH(this.meWhich));
      rnColRowEnd = rnColRowStart + this.mrViewData.VisibleCellsX(WhichH(this.meWhich));
    } else {
      rnColRowStart = this.mrViewData.GetPosY(WhichV(this.meWhich));
      rnColRowEnd = rnColRowStart + this.mrViewData.VisibleCellsY(WhichV(this.meWhich));
    }

    // include collapsed columns/rows in front of visible range
    while (rnColRowStart > 0 && this.IsHidden(rnColRowStart - 1)) --rnColRowStart;
    return { rnColRowStart, rnColRowEnd };
  }

  private GetPoint(nLevelPos: number, nEntryPos: number): { x: number; y: number } {
    return this.mbHoriz ? { x: nEntryPos, y: nLevelPos } : { x: nLevelPos, y: nEntryPos };
  }

  private GetOutputSizeLevel(): number { return this.mbHoriz ? this.mnHeight : this.mnWidth; }
  private GetOutputSizeEntry(): number { return this.mbHoriz ? this.mnWidth : this.mnHeight; }

  private GetLevelCount(): number {
    const pArray = this.GetOutlineArray();
    const nLevelCount = pArray ? pArray.GetDepth() : 0;
    return nLevelCount ? nLevelCount + 1 : 0;
  }

  private GetLevelPos(nLevel: number): number {
    // #i51970# must always return the *left* edge of the area used by a level
    const nPos = SC_OL_POSOFFSET + nLevel * SC_OL_BITMAPSIZE;
    return this.mbMirrorLevels ? this.GetOutputSizeLevel() - nPos - SC_OL_BITMAPSIZE : nPos;
  }

  private GetLevelFromPos(nLevelPos: number): number {
    if (this.mbMirrorLevels) nLevelPos = this.GetOutputSizeLevel() - nLevelPos - 1;
    const nStart = SC_OL_POSOFFSET;
    if (nLevelPos < nStart) return SC_OL_NOLEVEL;
    const nLevel = Math.trunc((nLevelPos - nStart) / SC_OL_BITMAPSIZE);
    return nLevel < this.GetLevelCount() ? nLevel : SC_OL_NOLEVEL;
  }

  private GetColRowPos(nColRowIndex: SCCOLROW): number {
    const nDocPos = this.mbHoriz
      ? this.mrViewData.GetScrPos(nColRowIndex, 0, this.meWhich, true).X
      : this.mrViewData.GetScrPos(0, nColRowIndex, this.meWhich, true).Y;
    return this.mnMainFirstPos + nDocPos;
  }

  private GetHeaderEntryPos(): number {
    return this.mnHeaderPos + Math.trunc((this.mnHeaderSize - SC_OL_BITMAPSIZE) / 2);
  }

  private GetEntryPos(nLevel: number, nEntry: number): { bVisible: boolean; rnStartPos: number; rnEndPos: number; rnImagePos: number } | null {
    const pEntry = this.GetOutlineEntry(nLevel, nEntry);
    if (!pEntry || !pEntry.IsVisible()) return null;

    const nStart = pEntry.GetStart();
    const nEnd = pEntry.GetEnd();

    const nEntriesSign = this.mbMirrorEntries ? -1 : 1;

    // --- common calculation ---

    let rnStartPos = this.GetColRowPos(nStart);
    let rnEndPos = this.GetColRowPos(nEnd + 1);

    const bHidden = this.IsHidden(nStart);
    let rnImagePos = bHidden ? rnStartPos - Math.trunc(SC_OL_BITMAPSIZE / 2) * nEntriesSign : rnStartPos + nEntriesSign;
    const nCenter = Math.trunc((rnStartPos + rnEndPos - SC_OL_BITMAPSIZE * nEntriesSign + (this.mbMirrorEntries ? 1 : 0)) / 2);
    rnImagePos = this.mbMirrorEntries ? Math.max(rnImagePos, nCenter) : Math.min(rnImagePos, nCenter);

    // --- refinements ---

    // do not cut leftmost/topmost image
    if (bHidden && this.IsFirstVisible(nStart)) rnImagePos = rnStartPos;

    // do not cover previous collapsed image
    const bDoNoCover = !bHidden && nEntry !== 0;
    const pPrevEntry = bDoNoCover ? this.GetOutlineEntry(nLevel, nEntry - 1) : null;
    if (pPrevEntry) {
      const nPrevEnd = pPrevEntry.GetEnd();
      if (nPrevEnd + 1 === nStart && this.IsHidden(nPrevEnd)) {
        if (this.IsFirstVisible(pPrevEntry.GetStart())) rnStartPos += SC_OL_BITMAPSIZE * nEntriesSign;
        else rnStartPos += Math.trunc(SC_OL_BITMAPSIZE / 2) * nEntriesSign;
        rnImagePos = rnStartPos;
      }
    }

    // restrict rnStartPos...rnEndPos to valid area
    rnStartPos = Math.max(rnStartPos, this.mnMainFirstPos);
    rnEndPos = Math.max(rnEndPos, this.mnMainFirstPos);

    if (this.mbMirrorEntries) rnImagePos -= SC_OL_BITMAPSIZE - 1; // start pos aligns with right edge of bitmap

    // --- all rows filtered? ---

    let bVisible = true;
    if (!this.mbHoriz) {
      bVisible = false;
      for (let nRow = nStart; nRow <= nEnd && !bVisible; ++nRow) bVisible = !this.IsFiltered(nRow);
    }
    return { bVisible, rnStartPos, rnEndPos, rnImagePos };
  }

  private GetImagePos(nLevel: number, nEntry: number): { x: number; y: number } | null {
    if (nLevel >= this.GetLevelCount()) return null;
    const nLevelPos = this.GetLevelPos(nLevel);
    if (nEntry === SC_OL_HEADERENTRY) return this.GetPoint(nLevelPos, this.GetHeaderEntryPos());
    const p = this.GetEntryPos(nLevel, nEntry);
    return p && p.bVisible ? this.GetPoint(nLevelPos, p.rnImagePos) : null;
  }

  /** ItemHit: the level button, +/- button or line at a point of the window. */
  ItemHit(rPosX: number, rPosY: number): { rnLevel: number; rnEntry: number; rbButton: boolean } | null {
    const pArray = this.GetOutlineArray();
    if (!pArray) return null;

    const { rnColRowStart: nStartIndex, rnColRowEnd: nEndIndex } = this.GetVisibleRange();

    const nLevel = this.GetLevelFromPos(this.mbHoriz ? rPosY : rPosX);
    if (nLevel === SC_OL_NOLEVEL) return null;

    const nEntryMousePos = this.mbHoriz ? rPosX : rPosY;

    // --- level buttons ---

    if (this.mnHeaderSize > 0) {
      const nImagePos = this.GetHeaderEntryPos();
      if (nImagePos <= nEntryMousePos && nEntryMousePos < nImagePos + SC_OL_BITMAPSIZE) return { rnLevel: nLevel, rnEntry: SC_OL_HEADERENTRY, rbButton: true };
    }

    // --- expand/collapse buttons and expanded lines ---

    // search outline entries backwards
    let nEntry = pArray.GetCount(nLevel);
    while (nEntry) {
      --nEntry;

      const pEntry = pArray.GetEntry(nLevel, nEntry)!;
      const nStart = pEntry.GetStart();
      const nEnd = pEntry.GetEnd();

      if (nEnd >= nStartIndex && nStart <= nEndIndex) {
        const p = this.GetEntryPos(nLevel, nEntry);
        if (p && p.bVisible) {
          let { rnStartPos: nStartPos, rnEndPos: nEndPos } = p;
          const nImagePos = p.rnImagePos;

          // button?
          if (nStart >= nStartIndex && nImagePos <= nEntryMousePos && nEntryMousePos < nImagePos + SC_OL_BITMAPSIZE) return { rnLevel: nLevel, rnEntry: nEntry, rbButton: true };

          // line?
          if (this.mbMirrorEntries) [nStartPos, nEndPos] = [nEndPos, nStartPos]; // in RTL mode, nStartPos is the larger value
          if (nStartPos <= nEntryMousePos && nEntryMousePos <= nEndPos) return { rnLevel: nLevel, rnEntry: nEntry, rbButton: false };
        }
      }
    }

    return null;
  }

  ButtonHit(x: number, y: number): { rnLevel: number; rnEntry: number } | null {
    const r = this.ItemHit(x, y);
    return r && r.rbButton ? r : null;
  }

  LineHit(x: number, y: number): { rnLevel: number; rnEntry: number } | null {
    const r = this.ItemHit(x, y);
    return r && !r.rbButton ? r : null;
  }

  DoFunction(rFunc: ScDBFunc, nLevel: number, nEntry: number): void {
    if (nEntry === SC_OL_HEADERENTRY) rFunc.SelectLevel(this.mbHoriz, nLevel);
    else {
      const pEntry = this.GetOutlineEntry(nLevel, nEntry);
      if (pEntry) {
        if (pEntry.IsHidden()) rFunc.ShowOutline(this.mbHoriz, nLevel, nEntry);
        else rFunc.HideOutline(this.mbHoriz, nLevel, nEntry);
      }
    }
  }

  DoExpand(rFunc: ScDBFunc, nLevel: number, nEntry: number): void {
    const pEntry = this.GetOutlineEntry(nLevel, nEntry);
    if (pEntry && pEntry.IsHidden()) this.DoFunction(rFunc, nLevel, nEntry);
  }

  DoCollapse(rFunc: ScDBFunc, nLevel: number, nEntry: number): void {
    const pEntry = this.GetOutlineEntry(nLevel, nEntry);
    if (pEntry && !pEntry.IsHidden()) this.DoFunction(rFunc, nLevel, nEntry);
  }

  // --- drawing -------------------------------------------------------------------------------

  private DrawLineRel(ctx: ScRenderContext, nLevelStart: number, nEntryStart: number, nLevelEnd: number, nEntryEnd: number): void {
    this.DrawRectRel(ctx, nLevelStart, nEntryStart, nLevelEnd, nEntryEnd);
  }

  /** A filled rectangle between two inclusive corners (vcl's DrawRect with the fill colour). */
  private DrawRectRel(ctx: ScRenderContext, nLevelStart: number, nEntryStart: number, nLevelEnd: number, nEntryEnd: number): void {
    const a = this.GetPoint(nLevelStart, nEntryStart), b = this.GetPoint(nLevelEnd, nEntryEnd);
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    ctx.fillRect(x, y, Math.abs(b.x - a.x) + 1, Math.abs(b.y - a.y) + 1);
  }

  /** DrawImageRel: the button's face and its symbol (a level's digit, plus or minus). */
  private DrawImageRel(ctx: ScRenderContext, c: ScOutlineColors, nLevelPos: number, nEntryPos: number, sId: string, bPressed = false): void {
    const p = this.GetPoint(nLevelPos, nEntryPos);
    const s = SC_OL_BITMAPSIZE;
    ctx.fillStyle = c.face;
    ctx.fillRect(p.x, p.y, s, s);
    ctx.strokeStyle = bPressed ? c.text : c.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(p.x + 1.5, p.y + 1.5, s - 3, s - 3);
    ctx.stroke();
    ctx.fillStyle = c.text;
    if (sId === '+' || sId === '-') {
      ctx.fillRect(p.x + 4, p.y + 5, s - 8, 2);
      if (sId === '+') ctx.fillRect(p.x + 5, p.y + 4, 2, s - 8);
    } else {
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.fillText(sId, p.x + 3.5, p.y + 9.5);
    }
  }

  /**
   * Paint: the window at a position of the canvas; the mouse tracking's pressed button is drawn
   * pressed.
   */
  Paint(ctx: ScRenderContext, nX: number, nY: number, c: ScOutlineColors = DEFAULT_OUTLINE_COLORS): void {
    const nEntriesSign = this.mbMirrorEntries ? -1 : 1;
    const nLevelsSign = this.mbMirrorLevels ? -1 : 1;

    ctx.save();
    ctx.translate(nX, nY);
    ctx.beginPath();
    ctx.rect(0, 0, this.mnWidth, this.mnHeight);
    ctx.clip();
    ctx.fillStyle = c.face;
    ctx.fillRect(0, 0, this.mnWidth, this.mnHeight);

    const nLevelEnd = (this.mbHoriz ? this.mnHeight : this.mnWidth) - 1;
    const nEntryEnd = (this.mbHoriz ? this.mnWidth : this.mnHeight) - 1;

    ctx.fillStyle = c.line;
    const nBorderPos = this.mbMirrorLevels ? 0 : nLevelEnd;
    this.DrawLineRel(ctx, nBorderPos, 0, nBorderPos, nEntryEnd);

    const pArray = this.GetOutlineArray();
    if (!pArray) { ctx.restore(); return; }

    const nLevelCount = this.GetLevelCount();
    const bPressed = (nLevel: number, nEntry: number) => ScOutlineWindow.mbMTActive && ScOutlineWindow.mbMTPressed && ScOutlineWindow.mbMTHoriz === this.mbHoriz && ScOutlineWindow.mnMTLevel === nLevel && ScOutlineWindow.mnMTEntry === nEntry;

    // --- draw header images ---

    if (this.mnHeaderSize > 0) {
      const nEntryPos = this.GetHeaderEntryPos();
      for (let nLevel = 0; nLevel < nLevelCount; ++nLevel) this.DrawImageRel(ctx, c, this.GetLevelPos(nLevel), nEntryPos, String(nLevel + 1), bPressed(nLevel, SC_OL_HEADERENTRY));

      ctx.fillStyle = c.line;
      const nLinePos = this.mnHeaderPos + (this.mbMirrorEntries ? 0 : this.mnHeaderSize - 1);
      this.DrawLineRel(ctx, 0, nLinePos, nLevelEnd, nLinePos);
    }

    // --- draw lines & collapse/expand images ---

    // SetEntryAreaClipRegion
    ctx.beginPath();
    const a = this.GetPoint(0, this.mnMainFirstPos), b = this.GetPoint(this.GetOutputSizeLevel() - 1, this.mnMainLastPos);
    ctx.rect(a.x, a.y, b.x - a.x + 1, b.y - a.y + 1);
    ctx.clip();

    const { rnColRowStart: nStartIndex, rnColRowEnd: nEndIndex } = this.GetVisibleRange();

    for (let nLevel = 0; nLevel + 1 < nLevelCount; ++nLevel) {
      const nLevelPos = this.GetLevelPos(nLevel);

      const nEntryCount = pArray.GetCount(nLevel);
      let nEntry: number;

      // first draw all lines in the current level
      ctx.fillStyle = c.line;
      for (nEntry = 0; nEntry < nEntryCount; ++nEntry) {
        const pEntry = pArray.GetEntry(nLevel, nEntry)!;
        const nStart = pEntry.GetStart();
        const nEnd = pEntry.GetEnd();

        // visible range?
        let bDraw = nEnd >= nStartIndex && nStart <= nEndIndex;
        // find output coordinates
        const p = bDraw ? this.GetEntryPos(nLevel, nEntry) : null;
        bDraw = !!p && p.bVisible;
        // draw, if not collapsed
        if (bDraw && !pEntry.IsHidden()) {
          let nEntryPos1 = p!.rnStartPos, nEntryPos2 = p!.rnEndPos;
          if (nStart >= nStartIndex) nEntryPos1 += nEntriesSign;
          nEntryPos2 -= 2 * nEntriesSign;
          let nLinePos = nLevelPos;
          if (this.mbMirrorLevels) nLinePos += SC_OL_BITMAPSIZE - 1; // align with right edge of bitmap
          this.DrawRectRel(ctx, nLinePos, nEntryPos1, nLinePos + nLevelsSign, nEntryPos2);

          if (nEnd <= nEndIndex) this.DrawRectRel(ctx, nLinePos, nEntryPos2 - nEntriesSign, nLinePos + Math.trunc(SC_OL_BITMAPSIZE / 3) * nLevelsSign, nEntryPos2);
        }
      }

      // draw all images in the level from last to first
      nEntry = nEntryCount;
      while (nEntry) {
        --nEntry;

        const pEntry = pArray.GetEntry(nLevel, nEntry)!;
        const nStart = pEntry.GetStart();

        // visible range?
        const bDraw = nStartIndex <= nStart && nStart <= nEndIndex + 1;
        // find output coordinates
        const p = bDraw ? this.GetEntryPos(nLevel, nEntry) : null;
        // draw, if not hidden by higher levels
        if (p && p.bVisible) this.DrawImageRel(ctx, c, nLevelPos, p.rnImagePos, pEntry.IsHidden() ? '+' : '-', bPressed(nLevel, nEntry));
      }
    }

    ctx.restore();
  }

  // --- mouse ---------------------------------------------------------------------------------

  static IsMouseTracking(): boolean { return ScOutlineWindow.mbMTActive; }

  private StartMouseTracking(nLevel: number, nEntry: number): void {
    ScOutlineWindow.mbMTActive = true;
    ScOutlineWindow.mbMTHoriz = this.mbHoriz;
    ScOutlineWindow.mnMTLevel = nLevel;
    ScOutlineWindow.mnMTEntry = nEntry;
    ScOutlineWindow.mbMTPressed = !!this.GetImagePos(nLevel, nEntry);
  }

  static EndMouseTracking(): void {
    ScOutlineWindow.mbMTPressed = false;
    ScOutlineWindow.mbMTActive = false;
  }

  /** MouseMove while tracking: whether the pressed state changed (the window needs painting). */
  MouseMove(x: number, y: number): boolean {
    if (!ScOutlineWindow.IsMouseTracking() || ScOutlineWindow.mbMTHoriz !== this.mbHoriz) return false;
    let bHit = false;
    const h = this.ButtonHit(x, y);
    if (h) bHit = h.rnLevel === ScOutlineWindow.mnMTLevel && h.rnEntry === ScOutlineWindow.mnMTEntry;
    if (bHit !== ScOutlineWindow.mbMTPressed) {
      ScOutlineWindow.mbMTPressed = bHit;
      return true;
    }
    return false;
  }

  MouseButtonUp(rFunc: ScDBFunc, x: number, y: number): void {
    if (ScOutlineWindow.IsMouseTracking()) {
      const bSame = ScOutlineWindow.mbMTHoriz === this.mbHoriz;
      const nMTLevel = ScOutlineWindow.mnMTLevel, nMTEntry = ScOutlineWindow.mnMTEntry;
      ScOutlineWindow.EndMouseTracking();

      const h = bSame ? this.ButtonHit(x, y) : null;
      if (h && h.rnLevel === nMTLevel && h.rnEntry === nMTEntry) this.DoFunction(rFunc, h.rnLevel, h.rnEntry);
    }
  }

  /** MouseButtonDown: whether an item was hit. */
  MouseButtonDown(rFunc: ScDBFunc, x: number, y: number, nClicks: number): boolean {
    let h = this.ButtonHit(x, y);
    if (h) this.StartMouseTracking(h.rnLevel, h.rnEntry);
    else if (nClicks === 2) {
      h = this.LineHit(x, y);
      if (h) this.DoFunction(rFunc, h.rnLevel, h.rnEntry);
    }
    return !!h;
  }
}
