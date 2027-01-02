// The print preview (sc/source/ui/view/preview.cxx, prevwsh.cxx, prevloc.cxx): its pages, zoom and
// scrolling, and dragging the margins, the header's height and column widths.
import { describe, expect, it } from 'vitest';
import { zoomIn, zoomOut } from '../../src/lo/basegfx/source/tools/zoomtools.ts';
import { ScAddress } from '../../src/lo/sc/inc/address.ts';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { SfxStyleFamily } from '../../src/lo/sc/inc/stlsheet.ts';
import type { ScItemSet } from '../../src/lo/sc/inc/scitems.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import type { ScRenderContext } from '../../src/lo/sc/source/ui/view/output.ts';
import type { ScPreviewPaintOptions } from '../../src/lo/sc/source/ui/view/preview.ts';
import { ScPreviewShell } from '../../src/lo/sc/source/ui/view/prevwsh.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { newDoc } from './calchelper.ts';

const OPTS: ScPreviewPaintOptions = { aBackColor: '#ddd', aBorderColor: '#000', aNoData: 'No Data', aEmptyRange: 'Print Range Empty', nPixelRatio: 1 };

function recorder() {
  const texts: string[] = [];
  const nop = () => {};
  const ctx: ScRenderContext = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    save: nop, restore: nop, beginPath: nop, closePath: nop, rect: nop, clip: nop, fill: nop, stroke: nop, moveTo: nop, lineTo: nop, fillRect: nop, setLineDash: nop,
    translate: nop, rotate: nop, scale: nop, fillText: (s) => { texts.push(s); },
  };
  return { ctx, texts };
}

/** A preview of sheets with so many rows each, the first one shown (and all selected with bAll). */
function setup(aRows: number[], { bAll = false, nTab = 0, rtl = false } = {}) {
  const doc = newDoc(aRows.length), sh = new ScDocShell(doc);
  aRows.forEach((n, t) => { for (let r = 0; r < n; r++) for (let c = 0; c < 3; c++) doc.SetValue(c, r, t, r + 1); });
  if (rtl) doc.SetLayoutRTL(0, true);
  const view = new ScTabViewShell(sh, () => new ScInputOptions());
  view.SetTabNo(nTab);
  if (bAll) aRows.forEach((_, t) => view.GetViewData().GetMarkData().SelectTable(t, true));
  const shell = new ScPreviewShell(view, sh, () => {}), preview = shell.GetPreview();
  sh.AddChangeListener(() => preview.DataChanged());
  shell.AdjustPosSizePixel(1200, 900);
  const paint = () => { const r = recorder(); shell.UpdateScrollBars(); preview.Paint(r.ctx, OPTS); return r.texts; };
  const style = () => doc.GetStyleSheetPool().Find('Default', SfxStyleFamily.Page)!;
  const setStyle = (items: ScItemSet) => { style().SetItemSet({ ...style().GetItemSet(), ...items }); preview.DataChanged(); };
  /** A position on the page (twips) in the window. */
  const at = (x: number, y: number) => { const o = preview.GetOffset(), z = preview.GetZoom() / 1500; return { X: (x - o.X) * z, Y: (y - o.Y) * z }; };
  const drag = (from: { X: number; Y: number }, to: { X: number; Y: number }) => {
    paint();
    preview.MouseMove(from);
    const p = preview.GetPointer();
    preview.MouseButtonDown(from);
    preview.MouseMove(to);
    preview.MouseButtonUp(to);
    return p;
  };
  return { doc, sh, shell, preview, paint, style, setStyle, at, drag };
}

describe('zoomtools', () => {
  it('steps through common zoom factors', () => {
    expect([100, 110, 20, 190].map(zoomIn)).toEqual([110, 120, 22, 200]);
    expect([100, 110, 55].map(zoomOut)).toEqual([90, 100, 50]);
  });
});

describe('ScPreview: pages', () => {
  it('goes through the pages of the shown sheet', () => {
    const { preview, shell, paint } = setup([120]);
    expect(preview.GetPosString('Page')).toBe('Page 1 / 3');
    expect(paint()).toContain('1');
    expect(shell.IsFirstPage()).toBe(true);
    shell.NextPage();
    expect(paint()).toContain('54');
    shell.LastPage();
    expect(preview.GetPosString('Page')).toBe('Page 3 / 3');
    expect(paint()).toContain('120');
    shell.NextPage();
    expect(preview.GetPageNo()).toBe(2);
    shell.FirstPage();
    expect(preview.GetPageNo()).toBe(0);
  });

  it('shows the selected sheets, starting with the shown one', () => {
    expect(setup([120, 10, 60]).preview.GetTotalPages()).toBe(3);
    const { preview, shell } = setup([120, 10, 60], { bAll: true, nTab: 1 });
    expect([preview.GetTotalPages(), preview.GetPageNo(), preview.GetTab()]).toEqual([6, 3, 1]);
    shell.NextPage();
    expect(preview.GetTab()).toBe(2);
  });

  it('follows changes of the document and stays on an existing page', () => {
    const { doc, sh, preview, shell } = setup([120]);
    shell.LastPage();
    for (let r = 20; r < 120; r++) for (let c = 0; c < 3; c++) doc.SetEmptyCell(new ScAddress(c, r, 0));
    sh.SetDocumentModified();
    expect(preview.GetPosString('Page')).toBe('Page 1 / 1');
  });

  it('says when there is nothing to print', () => {
    const { paint, preview, shell } = setup([0]);
    expect(preview.GetTotalPages()).toBe(0);
    expect(paint()).toEqual(['No Data']);
    expect([shell.IsFirstPage(), shell.IsLastPage()]).toEqual([true, true]);
  });
});

describe('ScPreviewShell: zoom and scrolling', () => {
  it('fits the page into the window and scrolls a larger one', () => {
    const { preview, shell } = setup([120]);
    // A4's 16838 twips in 900 pixels, without the margins
    expect(preview.GetZoom()).toBe(79);
    expect(shell.IsPageFit()).toBe(true);
    expect(preview.GetOffset().X).toBeLessThan(0); // centred
    shell.DoScroll('DOWN');
    expect(preview.GetPageNo()).toBe(1);
    shell.SetZoom('PERCENT', 200);
    expect(shell.IsPageFit()).toBe(false);
    expect(preview.GetOffset()).toEqual({ X: 0, Y: 0 });
    shell.DoScroll('PAGEDOWN');
    expect(preview.GetPageNo()).toBe(1);
    expect(preview.GetOffset().Y).toBeCloseTo(900 * 7.5);
    shell.DoScroll('END');
    expect(preview.GetOffset().Y).toBeCloseTo(16838 - 900 * 7.5);
    shell.DoScroll('PAGEDOWN');
    expect([preview.GetPageNo(), preview.GetOffset().Y]).toEqual([2, 0]);
    shell.DoScroll('PAGEUP');
    expect(preview.GetPageNo()).toBe(1);
    expect(preview.GetOffset().Y).toBeCloseTo(16838 - 900 * 7.5);
    shell.SetZoom('PAGEWIDTH');
    expect(preview.GetZoom()).toBe(150);
    shell.SetZoom('PERCENT', 1000);
    expect(preview.GetZoom()).toBe(400);
  });
});

describe('ScPreview: margins', () => {
  it('drags nothing until Margins is on', () => {
    const { drag, at, style } = setup([120]);
    expect(drag(at(1134, 8000), at(2000, 8000))).toBe('Arrow');
    expect(style().GetItem('ATTR_LRSPACE').nLeft).toBe(1134);
  });

  it('drags the left, right, top and bottom margin, with undo', () => {
    const { drag, at, style, shell, sh } = setup([120]);
    shell.ToggleMargins();
    expect(drag(at(1134, 8000), at(2000, 8000))).toBe('HSizeBar');
    expect(drag(at(11906 - 1134, 8000), at(9906, 8000))).toBe('HSizeBar');
    expect(style().GetItem('ATTR_LRSPACE')).toEqual({ nLeft: 2000, nRight: 2000 });
    expect(drag(at(9000, 1134), at(9000, 2000))).toBe('VSizeBar');
    expect(drag(at(9000, 16838 - 1134), at(9000, 14838))).toBe('VSizeBar');
    expect(style().GetItem('ATTR_ULSPACE')).toEqual({ nUpper: 2000, nLower: 2000 });
    sh.GetUndoManager().Undo();
    expect(style().GetItem('ATTR_ULSPACE')).toEqual({ nUpper: 2000, nLower: 1134 });
  });

  it('refuses a margin past the other one or off the page', () => {
    const { drag, at, style, shell, sh } = setup([120]);
    shell.ToggleMargins();
    const before = style().GetItemSet();
    drag(at(1134, 8000), at(11500, 8000));
    drag(at(1134, 8000), at(-500, 8000));
    drag(at(9000, 1134), at(9000, 16500));
    expect(style().GetItemSet()).toEqual(before);
    expect(sh.GetUndoManager().GetUndoActionCount()).toBe(0);
  });

  it("drags the header's height, at the page style's scaling", () => {
    const { drag, at, style, setStyle, shell, preview } = setup([120]);
    setStyle({ ATTR_PAGE_SCALE: 50 });
    shell.ToggleMargins();
    const h = style().GetItem('ATTR_PAGE_HEADERSET').nHeight;
    expect(drag(at(9000, 1134 + h / 2), at(9000, 1134 + 1000))).toBe('VSizeBar');
    expect(style().GetItem('ATTR_PAGE_HEADERSET').nHeight).toBe(2000);
    expect(preview.GetPointer()).toBe('Arrow');
  });

  it('drags column widths', () => {
    const { drag, at, doc, shell, sh } = setup([120]);
    shell.ToggleMargins();
    const w = doc.GetColWidth(1, 0);
    expect(drag(at(1134 + 2 * w, 8000), at(1134 + 2 * w + 600, 8000))).toBe('HSplit');
    expect(Math.abs(doc.GetColWidth(1, 0) - w - 600)).toBeLessThan(25); // to a pixel
    expect(doc.GetColWidth(0, 0)).toBe(w);
    sh.GetUndoManager().Undo();
    expect(doc.GetColWidth(1, 0)).toBe(w);
  });

  it('drags column widths on a right-to-left sheet', () => {
    const { drag, at, doc, shell } = setup([120], { rtl: true });
    shell.ToggleMargins();
    const w = doc.GetColWidth(0, 0), x = 11906 - 1134 - w;
    expect(drag(at(x, 8000), at(x - 600, 8000))).toBe('HSplit');
    expect(Math.abs(doc.GetColWidth(0, 0) - w - 600)).toBeLessThan(40);
    expect(doc.GetColWidth(1, 0)).toBe(w);
  });
});

describe('ScPreviewShell: scaling factor', () => {
  it('scales the page style, and is off with another scaling mode', () => {
    const { shell, preview, setStyle, sh } = setup([120]);
    expect(shell.GetScalingFactor()).toBe(100);
    shell.SetScalingFactor(50);
    expect(shell.GetScalingFactor()).toBe(50);
    expect(preview.GetTotalPages()).toBeLessThan(3);
    sh.GetUndoManager().Undo();
    expect(preview.GetTotalPages()).toBe(3);
    setStyle({ ATTR_PAGE_SCALETO: { nWidth: 1, nHeight: 1 } });
    expect(shell.GetScalingFactor()).toBe(null);
  });
});
