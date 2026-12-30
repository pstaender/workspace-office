// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/fillproperties.cxx partial
// FillProperties::pushToPropMap for a:gradFill (the colour stops, a:lin's angle, a:path with its
// fillToRect centre, tryToConvertToAxial), and DrawingML::WriteGradientFill for the way back.
// The colours' alpha is ImportGradFillTransparency's gradient, and ExportGradFill's third argument. Shape rotation and mirroring are not added to the angle: Writer
// for the web turns and mirrors a shape's fill with the shape, as Word does.
import { child, childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { GetColor, GetTransparency, type ThemeColors } from './color.ts';
import { getInterpolatedBColor, type BColorStop, type BGradient } from '../../../basegfx/source/tools/gradienttools.ts';

const MAX_PERCENT = 100000;

/** BGradient::tryToConvertToAxial: symmetric stops become an axial gradient of their first half. */
function tryToConvertToAxial(g: BGradient): void {
  const s = g.aColorStops;
  if (g.eStyle !== 'linear' || s.length < 3) return;
  for (let i = 0, j = s.length - 1; i < j; i++, j--) {
    if (s[i]!.aStopColor !== s[j]!.aStopColor || Math.abs(s[i]!.fStopOffset - (1 - s[j]!.fStopOffset)) > 1e-6) return;
  }
  // The first half, from the edge (0) to the centre (1).
  g.aColorStops = s.filter((x) => x.fStopOffset <= 0.5).map((x) => ({ fStopOffset: x.fStopOffset * 2, aStopColor: x.aStopColor }));
  g.eStyle = 'axial';
}

/** a:gradFill as a gradient, or null without colour stops. */
export function ImportGradFill(gradFill: XmlElement, theme: ThemeColors): BGradient | null {
  const aColorStops: BColorStop[] = [];
  for (const gs of childElements(child(gradFill, 'a:gsLst') ?? gradFill).filter((e) => e.name === 'a:gs')) {
    const c = GetColor(gs, theme);
    if (c) aColorStops.push({ fStopOffset: Number(gs.attrs.get('pos') ?? 0) / MAX_PERCENT, aStopColor: c });
  }
  if (!aColorStops.length) return null;
  aColorStops.sort((a, b) => a.fStopOffset - b.fStopOffset);
  const g: BGradient = { eStyle: 'linear', aColorStops, nAngle: 900, nBorder: 0, nOffsetX: 0, nOffsetY: 0, nIntensStart: 100, nIntensEnd: 100, nStepCount: 0 };
  const path = child(gradFill, 'a:path');
  if (path) {
    const r = child(path, 'a:fillToRect');
    const n = (k: string) => Number(r?.attrs.get(k) ?? 0);
    const nCenterX = (MAX_PERCENT + n('l') - n('r')) / 2, nCenterY = (MAX_PERCENT + n('t') - n('b')) / 2;
    g.nOffsetX = Math.min(100, Math.max(0, Math.round(nCenterX / 1000)));
    g.nOffsetY = Math.min(100, Math.max(0, Math.round(nCenterY / 1000)));
    // XML_rect or XML_shape, but the latter is not implemented.
    g.eStyle = path.attrs.get('path') === 'circle' ? 'radial' : 'rectangular';
    // DrawingML runs from the centre outwards, ODF from the outside in.
    g.aColorStops = aColorStops.map((s) => ({ fStopOffset: 1 - s.fStopOffset, aStopColor: s.aStopColor })).reverse();
  } else {
    const nDmlAngle = Number(child(gradFill, 'a:lin')?.attrs.get('ang') ?? 0);
    // DrawingML angle (1/60000 degrees, clockwise from left to right) to API angle (1/10 degrees)
    g.nAngle = (((8100 - Math.round(nDmlAngle / 6000)) % 3600) + 3600) % 3600;
    tryToConvertToAxial(g);
  }
  return g;
}

/**
 * The transparence gradient of a:gradFill (FillProperties::pushToPropMap's aTransparencyStops): the
 * colours' alpha as greys, white transparent; a number when all are the same percentage.
 */
export function ImportGradFillTransparency(gradFill: XmlElement): BGradient | number {
  const aGrey = (n: number) => Math.round(n * 2.55).toString(16).padStart(2, '0').repeat(3);
  const aStops = childElements(child(gradFill, 'a:gsLst') ?? gradFill).filter((e) => e.name === 'a:gs').map((e) => ({ e, n: GetTransparency(e) }));
  if (aStops.every((s) => s.n === aStops[0]!.n)) return aStops[0]?.n ?? 0;
  // the same gradient of the greys
  const clr = (n: number): XmlElement => ({ name: 'a:srgbClr', attrs: new Map([['val', aGrey(n)]]), children: [] });
  const lst: XmlElement = { name: 'a:gsLst', attrs: new Map(), children: aStops.map((s) => ({ ...s.e, children: [clr(s.n)] })) };
  return ImportGradFill({ ...gradFill, children: [lst, ...childElements(gradFill).filter((e) => e.name !== 'a:gsLst')] }, {}) ?? 0;
}

/** DrawingML::WriteColor with its alpha: a colour with a transparence in percent. */
export const WriteColor = (c: string, nTransparence = 0): string => `<a:srgbClr val="${c.replace('#', '').toUpperCase()}"${nTransparence ? `><a:alpha val="${(100 - nTransparence) * 1000}"/></a:srgbClr>` : '/>'}`;

/** DrawingML::WriteGradientFill; pTransparence is the transparence gradient, or a percentage. */
export function ExportGradFill(g: BGradient, pTransparence: BGradient | number = 0): string {
  // (at the place of the written colour stops, which run from the centre outwards for a path gradient)
  const transparence = (fPos: number): number => {
    if (typeof pTransparence === 'number') return pTransparence;
    const t = pTransparence, b = t.nBorder / 100, bPath = g.eStyle !== 'linear' && g.eStyle !== 'axial';
    let f = bPath ? 1 - fPos : g.eStyle === 'axial' ? 1 - Math.abs(1 - 2 * fPos) : fPos;
    f = b < 1 ? Math.max(0, (f - b) / (1 - b)) : 0;
    return Math.round(parseInt(getInterpolatedBColor(t, f).slice(1, 3), 16) / 2.55);
  };
  const gs = (stops: BColorStop[]) => `<a:gsLst>${stops.map((s) => `<a:gs pos="${Math.round(s.fStopOffset * MAX_PERCENT)}">${WriteColor(s.aStopColor, transparence(s.fStopOffset))}</a:gs>`).join('')}</a:gsLst>`;
  // The intensities and the border are part of the colours DrawingML knows.
  const stops = g.aColorStops.map((s) => ({ ...s, aStopColor: getInterpolatedBColor(g, s.fStopOffset) }));
  if (g.nBorder > 0) {
    const b = g.nBorder / 100;
    for (const s of stops) s.fStopOffset = b + s.fStopOffset * (1 - b);
    stops.unshift({ fStopOffset: 0, aStopColor: stops[0]!.aStopColor });
  }
  switch (g.eStyle) {
    case 'linear': case 'axial': {
      const ang = (((8100 - g.nAngle) % 3600) + 3600) % 3600 * 6000;
      // An axial gradient is the linear one there and back.
      const all = g.eStyle === 'axial' ? [...stops.map((s) => ({ ...s, fStopOffset: s.fStopOffset / 2 })), ...stops.slice().reverse().map((s) => ({ ...s, fStopOffset: 1 - s.fStopOffset / 2 }))] : stops;
      return `<a:gradFill rotWithShape="1">${gs(all)}<a:lin ang="${ang}" scaled="0"/></a:gradFill>`;
    }
    default: {
      const reversed = stops.map((s) => ({ ...s, fStopOffset: 1 - s.fStopOffset })).reverse();
      const x = g.nOffsetX * 1000, y = g.nOffsetY * 1000;
      return `<a:gradFill rotWithShape="1">${gs(reversed)}<a:path path="${g.eStyle === 'radial' || g.eStyle === 'ellipsoid' ? 'circle' : 'rect'}"><a:fillToRect l="${x}" t="${y}" r="${MAX_PERCENT - x}" b="${MAX_PERCENT - y}"/></a:path></a:gradFill>`;
    }
  }
}
