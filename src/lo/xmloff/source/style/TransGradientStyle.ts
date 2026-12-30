// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/style/TransGradientStyle.cxx partial
// XMLTransGradientStyleImport::importXML and XMLTransGradientStyleExport::exportXML: draw:opacity
// with its loext:opacity-stop children, as a gradient of greys (white is transparent). Left out are
// tryToConvertToAxial and tryToRecreateBorder, which only help applications without the stops.
import { childElements, type XmlElement } from '../core/xmlparse.ts';
import { ImportGradientStyle } from './GradientStyle.ts';
import type { BGradient } from '../../../basegfx/source/tools/gradienttools.ts';

const grey = (fTransparency: number): string => `#${Math.round(Math.min(1, Math.max(0, fTransparency)) * 255).toString(16).padStart(2, '0').repeat(3)}`;
/** The transparence (0 to 1) a colour of the gradient stands for. */
const transparency = (c: string): number => parseInt(c.slice(1, 3), 16) / 255;

/** XMLTransGradientStyleImport::importXML (without the name) */
export function ImportTransGradientStyle(el: XmlElement): BGradient {
  const n = (k: string, d: number) => { const v = parseFloat(el.attrs.get(k) ?? ''); return Number.isFinite(v) ? v : d; };
  const stops = childElements(el).filter((c) => c.name === 'loext:opacity-stop').map((s) => ({ fStopOffset: Math.min(1, Math.max(0, parseFloat(s.attrs.get('svg:offset') ?? '0'))), aStopColor: grey(1 - parseFloat(s.attrs.get('svg:stop-opacity') ?? '1')) }));
  return {
    ...ImportGradientStyle(el),
    nOffsetX: n('draw:cx', 0), nOffsetY: n('draw:cy', 0), nIntensStart: 100, nIntensEnd: 100,
    aColorStops: stops.length ? stops : [{ fStopOffset: 0, aStopColor: grey(1 - n('draw:start', 100) / 100) }, { fStopOffset: 1, aStopColor: grey(1 - n('draw:end', 100) / 100) }],
  };
}

/** XMLTransGradientStyleExport::exportXML */
export function ExportTransGradientStyle(g: BGradient, sName: string): string {
  const s = g.aColorStops, o = (c: string) => Math.round((1 - transparency(c)) * 1e4) / 1e4;
  const a = [`draw:name="${sName}"`, `draw:style="${g.eStyle}"`];
  if (g.eStyle !== 'linear' && g.eStyle !== 'axial') a.push(`draw:cx="${g.nOffsetX}%"`, `draw:cy="${g.nOffsetY}%"`);
  a.push(`draw:start="${Math.round(o(s[0]!.aStopColor) * 100)}%"`, `draw:end="${Math.round(o(s[s.length - 1]!.aStopColor) * 100)}%"`);
  if (g.eStyle !== 'radial') a.push(`draw:angle="${g.nAngle / 10}deg"`);
  a.push(`draw:border="${g.nBorder}%"`);
  let fPreviousOffset = 0;
  return `<draw:opacity ${a.join(' ')}>${s.map((c) => {
    // Make sure offsets are increasing.
    fPreviousOffset = Math.max(fPreviousOffset, Math.min(1, Math.max(0, c.fStopOffset)));
    return `<loext:opacity-stop svg:offset="${fPreviousOffset}" svg:stop-opacity="${o(c.aStopColor)}"/>`;
  }).join('')}</draw:opacity>`;
}
