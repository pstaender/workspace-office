// The drawing object dialogs' attribute changes (src/shell/shapedialogs.ts, cui's tab pages), and
// Presentation's cropping, aligning and turning of objects.
import { describe, expect, it } from 'vitest';
import { applyShapeChange, chooseFill, fillKind, FILL_KINDS, greyPercent, lineStyle, LINE_END_LIST, namedLineEnd, patternFill, patternPixels, percentGrey, placeShadow, SHADOW_SIDES, shadowSide, solidFill, withStop } from '../../src/shell/shapedialogs.ts';
import { croppedTo } from '../../src/presentation/objectcommands.ts';
import { STANDARD_DASHES, STANDARD_GRADIENTS, STANDARD_HATCHES, STANDARD_PATTERNS } from '../../src/lo/svx/source/xoutdev/xtabpalettes.ts';
import { DetectGraphic } from '../../src/lo/vcl/source/filter/GraphicFormatDetector.ts';
import { SdrObject, SdrObjKind } from '../../src/lo/svx/source/svdraw/svdobj.ts';
import { Rectangle } from '../../src/lo/tools/source/generic/gen.ts';
import type { SdrShape } from '../../src/lo/sw/inc/frmfmt.ts';

const shape: SdrShape = { m_sType: 'rectangle', m_aFill: '#729fcf', m_aLine: { color: '#3465a4', width: 0 } };

describe('the area and line dialogs', () => {
  it('switches between the kinds of fills, leaving one at a time', () => {
    let s = shape;
    for (const k of ['gradient', 'hatch', 'pattern', 'color', 'none'] as const) {
      s = { ...s, ...chooseFill(k, s, shape) };
      expect(fillKind(s)).toBe(k);
      expect([s.m_aGradient, s.m_aHatch, s.m_aFillBitmap].filter(Boolean).length).toBe(['color', 'none'].includes(k) ? 0 : 1);
    }
    expect(FILL_KINDS).toHaveLength(6);
    // back to the kind the shape had: its own fill
    const g = { ...shape, ...chooseFill('gradient', shape, shape), m_aGradient: STANDARD_GRADIENTS[5]!.aGradient };
    expect(chooseFill('gradient', { ...g, ...solidFill('#000000') }, g).m_aGradient).toBe(STANDARD_GRADIENTS[5]!.aGradient);
  });

  it('makes a pattern an image of 8 by 8 pixels', () => {
    const aPixels = patternPixels(STANDARD_PATTERNS[0]!.sRows);
    expect(aPixels).toHaveLength(64);
    expect(aPixels.filter(Boolean)).toHaveLength(2);
    const b = patternFill({ aPixels, aColor: '#ff0000', aBackColor: '#ffffff' }).m_aFillBitmap!;
    expect(DetectGraphic(b.aGraphic.maData)).toMatchObject({ mnPixWidth: 8, mnPixHeight: 8 });
  });

  it('keeps the colours between a gradient\'s ends', () => {
    const g = STANDARD_GRADIENTS.find((x) => x.aGradient.aColorStops.length > 2)!.aGradient;
    const n = withStop(g, true, '#123456');
    expect(n.aColorStops).toHaveLength(g.aColorStops.length);
    expect(n.aColorStops.slice(0, -1)).toEqual(g.aColorStops.slice(0, -1));
    expect(n.aColorStops.at(-1)!.aStopColor).toBe('#123456');
    for (const p of [0, 1, 33, 50, 99, 100]) expect(greyPercent(percentGrey(p))).toBe(p);
  });

  it('sets line styles, the rounded dashes with round caps, and every line end of the palette', () => {
    expect(lineStyle(shape, null)).toMatchObject({ m_aLine: null });
    const s = { ...shape, ...lineStyle(shape, 'Dash (Rounded)') };
    expect(s).toMatchObject({ m_eLineCap: 'round', m_aLineDash: STANDARD_DASHES.find((d) => d.sName === 'Dash (Rounded)') });
    expect(lineStyle(s, '')).toEqual({ m_aLine: shape.m_aLine, m_aLineDash: undefined, m_eLineCap: undefined });
    for (const n of LINE_END_LIST) expect(namedLineEnd(n, 300), n).toMatchObject({ sName: n, nWidth: 300 });
    expect(LINE_END_LIST.every((n) => namedLineEnd(n)!.aPolyPolygon.length > 0)).toBe(true);
    expect(namedLineEnd('')).toBeUndefined();
  });

  it('places the shadow at a side of the object', () => {
    for (const e of SHADOW_SIDES) expect(shadowSide({ aColor: '#000000', nTransparence: 0, nBlur: 0, ...placeShadow(e, 250) })).toEqual({ eSide: e, nDist: 250 });
  });

  it('changes only what was changed in the dialog on each marked object', () => {
    const other: SdrShape = { m_sType: 'ellipse', m_aFill: '#ff0000', m_aLine: { color: '#00ff00', width: 40 }, m_aHatch: STANDARD_HATCHES[0]! };
    expect(applyShapeChange(other, shape, { ...shape, m_aLine: { color: '#3465a4', width: 60 } })).toEqual({ ...other, m_aLine: { color: '#00ff00', width: 60 } });
    expect(applyShapeChange(other, shape, { ...shape, m_nFillTransparence: 30 })).toEqual({ ...other, m_nFillTransparence: 30 });
    expect(applyShapeChange(other, { ...shape, m_aHatch: STANDARD_HATCHES[1]! }, shape).m_aHatch).toBeUndefined();
  });
});

describe('cropping with the handles', () => {
  it('leaves the image where it is, mirrored or not', () => {
    const o = new SdrObject(SdrObjKind.Graphic, new Rectangle(1000, 1000, 2999, 1999));
    const none = { nLeft: 0, nTop: 0, nRight: 0, nBottom: 0 };
    // shown at half its size: a quarter of the frame from the left and the top
    expect(croppedTo(o, { width: 4000, height: 2000 }, none, new Rectangle(1500, 1250, 2999, 1999))).toEqual({ nLeft: 1000, nTop: 500, nRight: 0, nBottom: 0 });
    o.SetMergedItemSet({ SDRATTR_GRAFMIRROR: { bHori: true } });
    expect(croppedTo(o, { width: 4000, height: 2000 }, none, new Rectangle(1500, 1000, 2999, 1999))).toEqual({ nLeft: 0, nTop: 0, nRight: 1000, nBottom: 0 });
  });
});
