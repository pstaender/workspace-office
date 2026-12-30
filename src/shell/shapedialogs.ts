// What the drawing object dialogs (src/shell/ui/ShapeDialogs.tsx) make of a shape's attributes:
// the kinds of fills (cui's SvxAreaTabPage with its gradient, hatch, pattern and image pages), the
// line styles and line ends of the standard lists, the shadow's direction (SvxShadowTabPage), the
// transparency gradient (SvxTransparenceTabPage), and the changes a dialog applies to several
// marked objects (only what was changed in it, as the tab pages put only changed items).
import { importFromSvgD } from '@lo/basegfx/source/polygon/b2dsvgpolypolygon.ts';
import type { BGradient } from '@lo/basegfx/source/tools/gradienttools.ts';
import type { SdrGraphic } from '@lo/svx/source/svdraw/svdobj.ts';
import { GetLineEnd, LINE_END_WIDTH_DEFAULT } from '@lo/svx/source/xoutdev/xtablend.ts';
import type { RectPoint, SdrShadow, XFillBitmap, XPattern } from '@lo/svx/source/xoutdev/xattr.ts';
import { STANDARD_DASHES, STANDARD_GRADIENTS, STANDARD_HATCHES, STANDARD_LINE_ENDS, STANDARD_PATTERNS } from '@lo/svx/source/xoutdev/xtabpalettes.ts';
import { createHistorical8x8FromArray } from '@lo/vcl/source/bitmap/BitmapTools.ts';
import { COL_DEFAULT_SHAPE_FILLING, COL_DEFAULT_SHAPE_STROKE, type SdrLineEnd, type SdrShape } from '@lo/sw/inc/frmfmt.ts';

/** The area tab page's buttons. */
export type FillKind = 'none' | 'color' | 'gradient' | 'image' | 'pattern' | 'hatch';
export const FILL_KINDS: readonly FillKind[] = ['none', 'color', 'gradient', 'image', 'pattern', 'hatch'];

export const fillKind = (s: SdrShape): FillKind =>
  s.m_aGradient ? 'gradient' : s.m_aHatch ? 'hatch' : s.m_aFillBitmap ? (s.m_aFillBitmap.aPattern ? 'pattern' : 'image') : s.m_aFill ? 'color' : 'none';

const NO_FILL: Partial<SdrShape> = { m_aGradient: undefined, m_aHatch: undefined, m_bFillBackground: undefined, m_aFillBitmap: undefined };
/** A fill in one colour (or none), in place of any other fill. */
export const solidFill = (color: string | null): Partial<SdrShape> => ({ ...NO_FILL, m_aFill: color });
export const gradientFill = (g: BGradient): Partial<SdrShape> => ({ ...NO_FILL, m_aFill: g.aColorStops[0]!.aStopColor, m_aGradient: g });
export const imageFill = (b: XFillBitmap): Partial<SdrShape> => ({ ...NO_FILL, m_aFill: COL_DEFAULT_SHAPE_FILLING, m_aFillBitmap: b });

/** The 64 pixels of a pattern of the standard list. */
export const patternPixels = (sRows: string): number[] => (sRows.match(/../g) ?? []).flatMap((h) => Array.from({ length: 8 }, (_, b) => (parseInt(h, 16) >> (7 - b)) & 1));
export const patternFill = (p: XPattern, sName?: string): Partial<SdrShape> =>
  imageFill({ sName, eMode: 'tile', aPattern: p, aGraphic: { maData: createHistorical8x8FromArray(p.aPixels, p.aColor, p.aBackColor), maMimeType: 'image/png' } });

/** The fill a shape gets when a kind is chosen in the dialog: the first of its list, or what the shape had of it. */
export function chooseFill(eKind: FillKind, s: SdrShape, rOld: SdrShape): Partial<SdrShape> {
  if (eKind === fillKind(rOld)) return { ...NO_FILL, m_aFill: rOld.m_aFill, m_aGradient: rOld.m_aGradient, m_aHatch: rOld.m_aHatch, m_bFillBackground: rOld.m_bFillBackground, m_aFillBitmap: rOld.m_aFillBitmap };
  switch (eKind) {
    case 'none': return solidFill(null);
    case 'gradient': return gradientFill(STANDARD_GRADIENTS[0]!.aGradient);
    case 'hatch': return { ...NO_FILL, m_aFill: s.m_aFill ?? '#ffffff', m_aHatch: STANDARD_HATCHES[0]! };
    case 'pattern': return patternFill({ aPixels: patternPixels(STANDARD_PATTERNS[0]!.sRows), aColor: '#000000', aBackColor: '#ffffff' }, STANDARD_PATTERNS[0]!.sName);
    default: return solidFill(s.m_aFill ?? COL_DEFAULT_SHAPE_FILLING);
  }
}
export const imageBitmap = (g: SdrGraphic): XFillBitmap => ({ aGraphic: g, eMode: 'tile', ePos: 'MM' });

/** A gradient with another first or last colour (the colours between them stay). */
export const withStop = (g: BGradient, bLast: boolean, color: string): BGradient => {
  const l = g.aColorStops, n = bLast ? l.length - 1 : 0;
  if (l.length < 2) return { ...g, aColorStops: [{ fStopOffset: 0, aStopColor: bLast ? l[0]!.aStopColor : color }, { fStopOffset: 1, aStopColor: bLast ? color : l[0]!.aStopColor }] };
  return { ...g, aColorStops: l.map((s, i) => (i === n ? { ...s, aStopColor: color } : s)) };
};

/** XFillFloatTransparenceItem's colours: a percentage as a grey. */
export const percentGrey = (n: number): string => { const v = Math.round((Math.min(100, Math.max(0, n)) * 255) / 100).toString(16).padStart(2, '0'); return `#${v}${v}${v}`; };
export const greyPercent = (c: string): number => Math.round((parseInt(c.slice(1, 3), 16) * 100) / 255);
/** The transparency gradient chosen first: from opaque to transparent. */
export const TRANSPARENCE_GRADIENT: BGradient = { eStyle: 'linear', aColorStops: [{ fStopOffset: 0, aStopColor: '#000000' }, { fStopOffset: 1, aStopColor: '#ffffff' }], nAngle: 0, nBorder: 0, nOffsetX: 50, nOffsetY: 50, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 };

/** Sets the line's style: none, continuous (''), or a dash of the standard list (its rounded ones have round caps). */
export function lineStyle(s: SdrShape, sDash: string | null): Partial<SdrShape> {
  if (sDash === null) return { m_aLine: null, m_aLineDash: undefined };
  const m_aLine = s.m_aLine ?? { color: COL_DEFAULT_SHAPE_STROKE, width: 0 };
  if (!sDash) return { m_aLine, m_aLineDash: undefined, ...(s.m_aLineDash?.eDash.startsWith('round') ? { m_eLineCap: undefined } : {}) };
  const aDash = STANDARD_DASHES.find((d) => d.sName === sDash);
  return aDash ? { m_aLine, m_aLineDash: aDash, m_eLineCap: aDash.eDash.startsWith('round') ? 'round' : undefined } : {};
}

/** A line end by its name: the three standard ones (XLineEndList::Create), then the standard palette's. */
export function namedLineEnd(sName: string, nWidth = LINE_END_WIDTH_DEFAULT): SdrLineEnd | undefined {
  const r = GetLineEnd(sName, nWidth);
  if (r || !sName) return r;
  const p = STANDARD_LINE_ENDS.find((e) => e.sName === sName);
  return p && { sName, aPolyPolygon: importFromSvgD(p.sSvgD), nWidth };
}
export const LINE_END_LIST: readonly string[] = [...new Set(['Arrow', 'Square', 'Circle', ...STANDARD_LINE_ENDS.map((e) => e.sName)])];

/** The Impress default style's shadow (drawdoc4.cxx): grey, 2 mm to the right. */
export const DEFAULT_SHADOW: SdrShadow = { aColor: '#808080', nXDist: 200, nYDist: 0, nTransparence: 0, nBlur: 0 };
/** SvxShadowTabPage: the shadow's side and its distance (the larger of the two). */
export const SHADOW_SIDES: readonly RectPoint[] = ['LT', 'MT', 'RT', 'LM', 'RM', 'LB', 'MB', 'RB'];
export function shadowSide(r: SdrShadow): { eSide: RectPoint; nDist: number } {
  const v = r.nYDist < 0 ? 'T' : r.nYDist > 0 ? 'B' : 'M', h = r.nXDist < 0 ? 'L' : r.nXDist > 0 ? 'R' : 'M';
  const nDist = Math.max(Math.abs(r.nXDist), Math.abs(r.nYDist));
  return { eSide: nDist ? (`${h}${v}` as RectPoint) : 'RB', nDist };
}
export const placeShadow = (eSide: RectPoint, nDist: number): Pick<SdrShadow, 'nXDist' | 'nYDist'> => ({
  nXDist: eSide[0] === 'L' ? -nDist : eSide[0] === 'R' ? nDist : 0,
  nYDist: eSide[1] === 'T' ? -nDist : eSide[1] === 'B' ? nDist : 0,
});

/** What a dialog changed, applied to one of the marked objects: attributes left alone keep the object's own value. */
export function applyShapeChange(o: SdrShape, rInit: SdrShape, rNew: SdrShape): SdrShape {
  const out = { ...o } as Record<string, unknown>;
  for (const k of new Set([...Object.keys(rInit), ...Object.keys(rNew)]) as Set<keyof SdrShape>) {
    const a = rInit[k], b = rNew[k];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    if ((k === 'm_aLine' || k === 'm_aShadow') && a && b && o[k]) {
      const own = { ...o[k] } as Record<string, unknown>;
      for (const [n, v] of Object.entries(b)) if ((a as unknown as Record<string, unknown>)[n] !== v) own[n] = v;
      out[k] = own;
    } else if (b === undefined) delete out[k];
    else out[k] = b;
  }
  return out as unknown as SdrShape;
}
