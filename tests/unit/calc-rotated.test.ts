// Rotated, vertical, stacked and shrunk text in cells: ScOutputData's DrawRotated, DrawEditBottomTop,
// DrawEditTopBottom and DrawEditStacked, and the row heights and column widths they need.
import { describe, expect, it } from 'vitest';
import { ScTableInfo } from '../../src/lo/sc/inc/fillinfo.ts';
import type { ScItemSet } from '../../src/lo/sc/inc/scitems.ts';
import { FillInfo } from '../../src/lo/sc/source/core/data/fillinfo.ts';
import { ScDocShell } from '../../src/lo/sc/source/ui/docshell/docsh.ts';
import { ScOutputData, ScOutputType, type ScRenderContext } from '../../src/lo/sc/source/ui/view/output.ts';
import type { TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const measurer: TextMeasurer = {
  GetTextWidth: (font, text) => text.length * font.size * 0.5,
  GetFontMetric: (font) => ({ ascent: Math.round(font.size * 0.9), descent: Math.round(font.size * 0.25) }),
};

/** A context that notes each text with the position, the angle and the font size it is painted at. */
function recorder() {
  type M = [number, number, number, number, number, number];
  let m: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const mul = ([a, b, c, d, e, f]: M) => { const [A, B, C, D, E, F] = m; m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]; };
  const texts: { text: string; x: number; y: number; angle: number; size: number }[] = [];
  const nop = () => {};
  const ctx: ScRenderContext = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    save: () => { stack.push(m); }, restore: () => { m = stack.pop()!; }, beginPath: nop, closePath: nop, rect: nop, clip: nop, fill: nop, stroke: nop, moveTo: nop, lineTo: nop, fillRect: nop, setLineDash: nop,
    translate: (x, y) => mul([1, 0, 0, 1, x, y]), scale: (x, y) => mul([x, 0, 0, y, 0, 0]), rotate: (a) => mul([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]),
    fillText: (text) => { texts.push({ text, x: Math.round(m[4]), y: Math.round(m[5]), angle: Math.round((-Math.atan2(m[1], m[0]) * 180) / Math.PI), size: parseFloat(/([\d.]+)px/.exec(ctx.font)![1]!) }); },
  };
  return { ctx, texts };
}

function paint(sText: string, rItems: ScItemSet, nRowHeight = 1500) {
  const sh = new ScDocShell(), doc = sh.GetDocument();
  doc.SetRefDevice(measurer);
  doc.SetString(1, 0, 0, sText);
  doc.ApplyPatternAreaTab(1, 0, 1, 0, 0, rItems);
  doc.SetRowHeightRange(0, 0, 0, nRowHeight);
  const info = new ScTableInfo(0, 3, true);
  FillInfo(doc, info, 0, 0, 4, 3, 0, 1 / 15, 1 / 15, false, false, null);
  const r = recorder();
  const out = new ScOutputData(r.ctx, ScOutputType.OUTTYPE_WINDOW, info, doc, 0, 0, 0, 0, 0, 4, 3, 1 / 15, 1 / 15, measurer);
  out.DrawStrings();
  out.DrawEdit();
  return { doc, texts: r.texts, info };
}

describe('turned text in cells', () => {
  it('draws text upwards at 90 degrees and downwards at 270, in the cell', () => {
    const [up] = paint('Upwards', { ATTR_ROTATE_VALUE: 9000 }).texts;
    expect(up).toMatchObject({ text: 'Upwards', angle: 90 });
    // bottom aligned: it starts at the bottom of the row of 100 pixels
    expect(up!.y).toBeGreaterThan(95);
    expect(up!.x).toBeGreaterThan(85);
    const [down] = paint('Downwards', { ATTR_ROTATE_VALUE: 27000, ATTR_VER_JUSTIFY: 'Top' }).texts;
    expect(down).toMatchObject({ text: 'Downwards', angle: -90 });
    expect(down!.y).toBeLessThan(5);
  });

  it('draws text at another angle over the neighbours, whose grid lines give way', () => {
    const { texts, info } = paint('Slanted heading', { ATTR_ROTATE_VALUE: 4500 });
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ text: 'Slanted heading', angle: 45 });
    expect(info.mpRowInfo[1]!.cellInfo(1).bHideGrid).toBe(true);
  });

  it('stacks one character per line', () => {
    const { texts } = paint('Abc', { ATTR_STACKED: true, ATTR_VER_JUSTIFY: 'Top' });
    expect(texts.map((t) => t.text)).toEqual(['A', 'b', 'c']);
    expect(new Set(texts.map((t) => t.x)).size).toBe(1);
    expect(texts[1]!.y - texts[0]!.y).toBe(15);
  });

  it('shrinks text and numbers to the cell instead of clipping them', () => {
    const [text] = paint('A text wider than its cell', { ATTR_SHRINKTOFIT: true }).texts;
    expect(text!.text).toBe('A text wider than its cell');
    expect(text!.size).toBeLessThan(110);
    expect(26 * text!.size * 0.5).toBeLessThanOrEqual(1280);
    expect(paint('1234567890.123', { ATTR_SHRINKTOFIT: true, ATTR_VALUE_FORMAT: '0.000' }).texts[0]!.text).toBe('1234567890.123');
    expect(paint('Fits', { ATTR_SHRINKTOFIT: true }).texts[0]!.size).toBe(200);
  });

  it('gives rows the height and columns the width of turned text', () => {
    const height = (rItems: ScItemSet, s = 'Ten chars!') => { const { doc } = paint(s, rItems); doc.SetOptimalHeight(0, 0, 0); return doc.GetRowHeight(0, 0); };
    expect(height({ ATTR_ROTATE_VALUE: 9000 })).toBe(1000 + 40);
    expect(height({ ATTR_ROTATE_VALUE: 3000 })).toBe(Math.ceil(230 * Math.cos(Math.PI / 6) + 500) + 40);
    expect(height({ ATTR_STACKED: true })).toBe(2300 + 40);
    expect(paint('Ten chars!', { ATTR_ROTATE_VALUE: 9000 }).doc.GetOptimalColWidth(1, 0)).toBeLessThan(400);
  });
});
