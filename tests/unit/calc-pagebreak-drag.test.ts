// Dragging page breaks and print range edges in the page break view (gridwin2.cxx: HitPageBreak,
// PagebreakMove; docsh4.cxx: AdjustPrintZoom, SetPrintZoom).
import { describe, expect, it } from 'vitest';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ScRange } from '../../src/lo/sc/inc/address.ts';
import { SfxStyleFamily } from '../../src/lo/sc/inc/stlsheet.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import {
  HitPageBreak, ScPagebreakDrag, SC_PD_BREAK_H, SC_PD_BREAK_V, SC_PD_NONE, SC_PD_RANGE_B, SC_PD_RANGE_BR, SC_PD_RANGE_L, SC_PD_RANGE_R, SC_PD_RANGE_TL,
} from '../../src/lo/sc/source/ui/view/gridwin2.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { SC_SPLIT_BOTTOMLEFT as P } from '../../src/lo/sc/source/ui/view/viewdata.ts';
import { newDoc } from './calchelper.ts';

const SIZE = { Width: 3000, Height: 3000 };

/** A sheet of nCols × nRows numbers in the page break view. */
function setup(nCols = 3, nRows = 120, rtl = false) {
  const doc = newDoc(1), sh = new ScDocShell(doc);
  for (let c = 0; c < nCols; c++) for (let r = 0; r < nRows; r++) doc.SetValue(c, r, 0, r + 1);
  if (rtl) doc.SetLayoutRTL(0, true);
  const view = new ScTabViewShell(sh, () => new ScInputOptions()), vd = view.GetViewData();
  vd.SetScrSize(SIZE.Width, SIZE.Height);
  vd.SetPagebreakMode(true);
  view.UpdatePageBreakData();
  /** The pixel at the top left of a cell. */
  const at = (nCol: number, nRow: number, dx = 0, dy = 0) => { const p = vd.GetScrPos(nCol, nRow, P, true); return { X: p.X + dx, Y: p.Y + dy }; };
  const data = (i = 0) => view.GetPageBreakData()!.GetData(i);
  const drag = (from: { X: number; Y: number }, to: { X: number; Y: number }) => {
    const hit = HitPageBreak(view, from, P);
    expect(hit.nFound).not.toBe(SC_PD_NONE);
    const d = new ScPagebreakDrag(view, P, hit);
    d.PagebreakMove(to, SIZE, false);
    const r = d.GetDragRange();
    d.PagebreakMove(to, SIZE, true);
    return r;
  };
  const undo = () => { sh.GetUndoManager().Undo(); view.UpdatePageBreakData(); };
  const scale = () => doc.GetStyleSheetPool().Find('Default', SfxStyleFamily.Page)!.GetItem('ATTR_PAGE_SCALE');
  const ranges = () => Array.from({ length: doc.GetPrintRangeCount(0) }, (_, i) => doc.GetPrintRange(0, i)!.Format(doc, 0x8000));
  return { doc, sh, view, vd, at, data, drag, undo, scale, ranges };
}

describe('HitPageBreak', () => {
  it('finds the edges, corners and breaks within its tolerances', () => {
    const { view, at, data } = setup();
    const brk = data().GetPageEndY()[0]! + 1;
    const hit = (p: { X: number; Y: number }) => HitPageBreak(view, p, P).nFound;
    expect(hit(at(0, 0, 1, 1))).toBe(SC_PD_RANGE_TL);
    expect(hit(at(0, 5, 2, 8))).toBe(SC_PD_RANGE_L);
    expect(hit(at(3, 5, -2, 8))).toBe(SC_PD_RANGE_R);
    expect(hit(at(3, 120, -2, -2))).toBe(SC_PD_RANGE_BR);
    expect(hit(at(1, 120, 20, -2))).toBe(SC_PD_RANGE_B);
    expect(hit(at(1, brk, 20, -3))).toBe(SC_PD_BREAK_V);
    expect(hit(at(1, brk, 20, 1))).toBe(SC_PD_BREAK_V);
    expect(hit(at(1, brk, 20, 8))).toBe(SC_PD_NONE);
    expect(hit(at(1, 5, 1, 8))).toBe(SC_PD_NONE);
    expect(HitPageBreak(view, at(1, brk, 20, 0), P)).toMatchObject({ nBreak: brk, nPrev: 0 });
  });

  it('nothing without the page break view', () => {
    const { view, vd, at } = setup();
    vd.SetPagebreakMode(false);
    view.UpdatePageBreakData();
    expect(HitPageBreak(view, at(0, 0), P).nFound).toBe(SC_PD_NONE);
  });

  it('is mirrored on a right-to-left sheet', () => {
    const { view, at } = setup(3, 20, true);
    expect(HitPageBreak(view, at(0, 5, -2, 8), P).nFound).toBe(SC_PD_RANGE_L);
    expect(HitPageBreak(view, at(0, 5, -30, 8), P).nFound).toBe(SC_PD_NONE);
    expect(HitPageBreak(view, at(3, 5, 2, 8), P).nFound).toBe(SC_PD_RANGE_R);
  });
});

describe('PagebreakMove', () => {
  it('a break moved up becomes a manual one there, undone in one step', () => {
    const { doc, sh, at, data, drag, undo, scale } = setup();
    const brk = data().GetPageEndY()[0]! + 1;
    const r = drag(at(1, brk, 20), at(1, 30, 20))!;
    expect([r.aStart.Row(), r.aEnd.Row()]).toEqual([30, 29]);
    expect(doc.GetRowManualBreaks(0)).toEqual([30]);
    expect(data().GetPageEndY()[0]).toBe(29);
    expect(scale()).toBe(100);
    expect(sh.GetUndoManager().GetUndoActionComment()).toBe('Move Page Break');
    // the manual break on: up again
    drag(at(1, 30, 20), at(1, 10, 20));
    expect(doc.GetRowManualBreaks(0)).toEqual([10]);
    undo();
    expect(doc.GetRowManualBreaks(0)).toEqual([30]);
    undo();
    expect(doc.GetRowManualBreaks(0)).toEqual([]);
    expect(data().GetPageEndY()[0]).toBe(brk - 1);
  });

  it('a break moved down scales the page to fit, and Reset Scale undoes that', () => {
    const { doc, view, at, data, drag, undo, scale } = setup();
    const brk = data().GetPageEndY()[0]! + 1;
    drag(at(1, brk, 20), at(1, brk + 20, 20));
    expect(doc.GetRowManualBreaks(0)).toEqual([brk + 20]);
    expect(scale()).toBeLessThan(100);
    expect(scale()).toBeGreaterThan(50);
    expect(data().GetPageEndY()[0]).toBe(brk + 19);
    const s = scale();
    view.SetPrintZoom(100);
    expect(scale()).toBe(100);
    undo();
    expect(scale()).toBe(s);
    undo();
    expect(scale()).toBe(100);
    expect(doc.GetRowManualBreaks(0)).toEqual([]);
    expect(data().GetPageEndY()[0]).toBe(brk - 1);
  });

  it('a manual break moved out of the range is deleted', () => {
    const { doc, view, at, drag } = setup(3, 20);
    doc.SetColBreak(2, 0, false, true);
    view.UpdatePageBreakData();
    expect(HitPageBreak(view, at(2, 5, 0, 8), P).nFound).toBe(SC_PD_BREAK_H);
    expect(drag(at(2, 5, 0, 8), at(6, 5, 0, 8))).toBeNull();
    expect(doc.GetColManualBreaks(0)).toEqual([]);
  });

  it('a break let go where it was changes nothing', () => {
    const { sh, at, data, drag } = setup();
    const brk = data().GetPageEndY()[0]! + 1;
    drag(at(1, brk, 20), at(1, brk, 20, 3));
    expect(sh.GetUndoManager().GetUndoActionCount()).toBe(0);
  });

  it('dragging an edge changes that print range only, or deletes it', () => {
    const { doc, view, at, drag, undo, ranges } = setup(6, 20);
    doc.ClearPrintRanges(0);
    doc.AddPrintRange(0, new ScRange(0, 0, 0, 1, 9, 0));
    doc.AddPrintRange(0, new ScRange(3, 0, 0, 4, 9, 0));
    view.UpdatePageBreakData();
    drag(at(5, 10, -2, -2), at(6, 15, -2, -2));
    expect(ranges()).toEqual(['A1:B10', 'D1:F15']);
    drag(at(2, 5, -2, 8), at(0, 5, 0, 8)); // shut
    expect(ranges()).toEqual(['D1:F15']);
    undo();
    undo();
    expect(ranges()).toEqual(['A1:B10', 'D1:E10']);
  });

  it('dragging an edge of the entire sheet defines a print range', () => {
    const { doc, at, drag, undo, ranges } = setup(3, 20);
    expect(doc.IsPrintEntireSheet(0)).toBe(true);
    drag(at(3, 5, -2, 8), at(2, 5, 0, 8));
    expect([ranges(), doc.IsPrintEntireSheet(0)]).toEqual([['A1:B20'], false]);
    undo();
    expect([ranges(), doc.IsPrintEntireSheet(0)]).toEqual([[], true]);
  });

  it('scrolls while the pointer is outside the pane', () => {
    const { view, vd, at, data } = setup();
    const brk = data().GetPageEndY()[0]! + 1;
    const p = at(1, brk, 20);
    const d = new ScPagebreakDrag(view, P, HitPageBreak(view, p, P));
    expect(d.PagebreakMove(p, SIZE, false)).toBe(false);
    expect(d.PagebreakMove({ X: p.X, Y: SIZE.Height + 5 }, SIZE, false)).toBe(true);
    expect(vd.GetPosY(1)).toBe(1);
    expect(d.PagebreakMove({ X: p.X, Y: -5 }, SIZE, false)).toBe(true);
    expect(vd.GetPosY(1)).toBe(0);
    expect(d.PagebreakMove({ X: p.X, Y: -5 }, SIZE, true)).toBe(false);
  });
});
