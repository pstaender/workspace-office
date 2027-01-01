// The page breaks in the normal view (ScOutputData::DrawGrid's bPage).
import { describe, expect, it } from 'vitest';
import { ScInputOptions } from '../../src/lo/sc/inc/inputopt.ts';
import { ViewOption } from '../../src/lo/sc/inc/viewopti.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { DrawPane } from '../../src/lo/sc/source/ui/view/gridwin4.ts';
import type { ScRenderContext } from '../../src/lo/sc/source/ui/view/output.ts';
import { ScTabViewShell } from '../../src/lo/sc/source/ui/view/tabvwsh.ts';
import { SC_SPLIT_BOTTOMLEFT } from '../../src/lo/sc/source/ui/view/viewdata.ts';

const MANUAL = '#2300dc', AUTO = '#666666';

function setup() {
  const sh = new ScDocShell(), doc = sh.GetDocument();
  const v = new ScTabViewShell(sh, () => new ScInputOptions()), vd = v.GetViewData();
  /** The lines in a colour: "x<pixel>" for vertical ones, "y<pixel>" for horizontal ones. */
  const lines = (color: string) => {
    const out = new Map<string, number>();
    const o: Record<string, unknown> = { fillStyle: '', fillRect(x: number, y: number, w: number, h: number) {
      if (o.fillStyle !== color) return;
      const k = w === 1 ? `x${x}` : h === 1 ? `y${y}` : 'area';
      out.set(k, (out.get(k) ?? 0) + 1);
      expect(Math.max(w, h)).toBeLessThanOrEqual(5); // dashes
    }, measureText: () => ({ width: 10 }) };
    const ctx = new Proxy(o, { get: (t, k: string) => t[k] ?? (() => {}), set: (t, k: string, x) => { t[k] = x; return true; } }) as unknown as ScRenderContext;
    DrawPane(ctx, vd, SC_SPLIT_BOTTOMLEFT, 0, 0, 800, 600, { measureText: () => 10, getFontMetrics: () => ({ ascent: 10, descent: 3 }) } as never);
    return [...out.keys()].sort();
  };
  const x = (nCol: number) => `x${vd.GetScrPos(nCol, 0, SC_SPLIT_BOTTOMLEFT, true).X - 1}`, y = (nRow: number) => `y${vd.GetScrPos(0, nRow, SC_SPLIT_BOTTOMLEFT, true).Y - 1}`;
  return { doc, v, vd, lines, x, y };
}

describe('page break lines', () => {
  it('draws manual and automatic breaks dashed in their colours', () => {
    const { doc, lines, x, y } = setup();
    expect([lines(MANUAL), lines(AUTO)]).toEqual([[], []]);
    doc.SetColBreak(2, 0, false, true);
    doc.SetRowBreak(5, 0, false, true);
    doc.SetColBreak(4, 0, true, false);
    doc.SetRowBreak(7, 0, true, false);
    expect(lines(MANUAL)).toEqual([x(2), y(5)]);
    expect(lines(AUTO)).toEqual([x(4), y(7)]);
  });

  it('shows the break of a hidden column or row before the next shown one', () => {
    const { doc, lines, x, y } = setup();
    doc.SetColBreak(3, 0, false, true);
    doc.SetRowBreak(6, 0, false, true);
    doc.SetColHidden(2, 4, 0, true);
    doc.SetRowHidden(5, 8, 0, true);
    expect(lines(MANUAL)).toEqual([x(5), y(9)]);
  });

  it('without the grid too, and not with the option off', () => {
    const { doc, vd, lines, x } = setup();
    doc.SetColBreak(2, 0, false, true);
    vd.SetShowGrid(false);
    expect(lines(MANUAL)).toEqual([x(2)]);
    const o = vd.GetOptions();
    o.SetOption(ViewOption.PAGEBREAKS, false);
    vd.SetOptions(o);
    expect(lines(MANUAL)).toEqual([]);
  });
});
