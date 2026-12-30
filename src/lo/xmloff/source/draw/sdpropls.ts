// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/draw/sdpropls.cxx reduced
// @upstream xmloff/source/style/FillStyleContext.cxx reduced
// @upstream xmloff/source/style/XMLFillBitmapSizePropertyHandler.cxx faithful
// @upstream xmloff/source/style/XMLBitmapRepeatOffsetPropertyHandler.cxx faithful
// The line, fill and shadow properties of style:graphic-properties (aXMLSDProperties) read into and
// written from the port's SdrShape, with the named styles they use (draw:gradient, draw:hatch,
// draw:fill-image, draw:opacity, draw:stroke-dash, draw:marker). Reduced: glow, soft edges, theme
// colours and the slide's background as a fill are not kept; glow and soft edges are reported.
import { escapeXml, type XmlElement } from '../core/xmlparse.ts';
import { convertMeasureToMm100, convertMm100ToMeasure, MIME_BY_EXT, Base64ToBytes } from '../core/xmluconv.ts';
import { ImportGradientStyle, ExportGradientStyle } from '../style/GradientStyle.ts';
import { ImportTransGradientStyle, ExportTransGradientStyle } from '../style/TransGradientStyle.ts';
import { ImportHatchStyle, ExportHatchStyle } from '../style/HatchStyle.ts';
import { ImportDashStyle, ExportDashStyle } from '../style/DashStyle.ts';
import { ImportMarkerStyle, ExportMarkerStyle } from '../style/MarkerStyle.ts';
import { COL_DEFAULT_SHAPE_FILLING, COL_DEFAULT_SHAPE_STROKE, type SdrLineEnd, type SdrShape } from '../../../sw/inc/frmfmt.ts';
import type { SdrGraphic } from '../../../svx/source/svdraw/svdobj.ts';
import type { LineCap, LineJoint, RectPoint, XFillBitmap } from '../../../svx/source/xoutdev/xattr.ts';

/** The attributes of SdrShape that are its line, fill and shadow. */
export const SHAPE_ATTR_KEYS = ['m_aFill', 'm_aGradient', 'm_nFillTransparence', 'm_aFillTransparenceGradient', 'm_aHatch', 'm_bFillBackground', 'm_aFillBitmap', 'm_aLine', 'm_aLineStart', 'm_aLineEnd', 'm_aLineDash', 'm_nLineTransparence', 'm_eLineJoint', 'm_eLineCap', 'm_aShadow'] as const;
export type ShapeAttr = Pick<SdrShape, (typeof SHAPE_ATTR_KEYS)[number]>;

/** What reading the properties needs. */
export interface GraphicPropertiesImport {
  /** A property, through the style's parents. */
  gp: (sKey: string) => string | undefined;
  /** A named style of office:styles ("draw:gradient" …). */
  named: (sElement: string, sName: string | undefined) => XmlElement | undefined;
  picture: (sHref: string) => Uint8Array | null;
  lost: Set<string>;
}

const MM100_TO_TWIP = 72 / 127;
const lineWidth = (s: string | undefined): number => Math.round((convertMeasureToMm100(s) ?? 0) * MM100_TO_TWIP);
const percent = (s: string | undefined): number | undefined => { const n = parseFloat(s ?? ''); return Number.isFinite(n) ? n : undefined; };
/** An opacity: a percentage, or (svg:stroke-opacity, XMLOpacityPropertyHdl) also a number up to 1; as transparence. */
const transparence = (s: string | undefined): number => { const n = percent(s); return n === undefined ? 0 : Math.min(100, Math.max(0, Math.round(100 - (s!.includes('%') || n > 1 ? n : n * 100)))); };
const text = (e: XmlElement): string => e.children.map((c) => (typeof c === 'string' ? c : text(c))).join('');

/** aXML_RefPoint_EnumMap */
const REF_POINT: Record<string, RectPoint> = { 'top-left': 'LT', top: 'MT', 'top-right': 'RT', left: 'LM', center: 'MM', right: 'RM', 'bottom-left': 'LB', bottom: 'MB', 'bottom-right': 'RB' };
const refPointXml = (e: RectPoint): string => Object.entries(REF_POINT).find(([, v]) => v === e)![0];

const displayName = (e: XmlElement): string => e.attrs.get('draw:display-name') ?? (e.attrs.get('draw:name') ?? '').replace(/_([0-9a-f]+)_/g, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)));

/** One graphic for a fill image, however many objects use it. */
const aImages = new WeakMap<XmlElement, SdrGraphic>();
function fillImage(c: GraphicPropertiesImport, img: XmlElement): SdrGraphic | null {
  const known = aImages.get(img);
  if (known) return known;
  const sHref = img.attrs.get('xlink:href')?.replace(/^\.\//, '');
  const bin = img.children.find((k): k is XmlElement => typeof k !== 'string' && k.name === 'office:binary-data');
  const data = sHref ? c.picture(sHref) : bin ? Base64ToBytes(text(bin)) : null;
  if (!data) return null;
  const g = { maData: data, maMimeType: MIME_BY_EXT[(sHref?.split('.').pop() ?? '').toLowerCase()] ?? 'image/png' };
  aImages.set(img, g);
  return g;
}

/**
 * The line, fill and shadow a style's properties give; sDefault is the draw:fill and draw:stroke of
 * a style that has none (a shape's default is "solid").
 */
export function ImportGraphicProperties(c: GraphicPropertiesImport, sDefault: 'solid' | 'none' = 'solid', bNoFill = false): ShapeAttr {
  const { gp, named } = c;
  const r: ShapeAttr = { m_aFill: null, m_aLine: null };
  const sFill = bNoFill ? 'none' : gp('draw:fill') ?? sDefault;
  if (sFill !== 'none') {
    r.m_aFill = gp('draw:fill-color') ?? COL_DEFAULT_SHAPE_FILLING;
    if (sFill === 'gradient') {
      const g = named('draw:gradient', gp('draw:fill-gradient-name'));
      if (g) {
        r.m_aGradient = { ...ImportGradientStyle(g), nStepCount: parseInt(gp('draw:gradient-step-count') ?? '0', 10) || 0 };
        r.m_aFill = r.m_aGradient.aColorStops[0]?.aStopColor ?? r.m_aFill;
      } else c.lost.add('Gradient, hatch and bitmap fills (shown in the fill colour)');
    } else if (sFill === 'hatch') {
      const h = named('draw:hatch', gp('draw:fill-hatch-name'));
      if (h) { r.m_aHatch = { sName: displayName(h), ...ImportHatchStyle(h) }; if (gp('draw:fill-hatch-solid') === 'true') r.m_bFillBackground = true; } else c.lost.add('Gradient, hatch and bitmap fills (shown in the fill colour)');
    } else if (sFill === 'bitmap') {
      const img = named('draw:fill-image', gp('draw:fill-image-name'));
      const g = img ? fillImage(c, img) : null;
      if (img && g) {
        const sRepeat = gp('style:repeat') ?? 'repeat';
        const b: XFillBitmap = { sName: displayName(img), aGraphic: g, eMode: sRepeat === 'stretch' ? 'stretch' : sRepeat === 'no-repeat' ? 'none' : 'tile' };
        const size = (s: string | undefined) => (s?.includes('%') ? -Math.round(parseFloat(s)) : convertMeasureToMm100(s)) || undefined;
        b.nSizeX = size(gp('draw:fill-image-width'));
        b.nSizeY = size(gp('draw:fill-image-height'));
        b.ePos = REF_POINT[gp('draw:fill-image-ref-point') ?? ''];
        b.nPosOffsetX = percent(gp('draw:fill-image-ref-point-x')) || undefined;
        b.nPosOffsetY = percent(gp('draw:fill-image-ref-point-y')) || undefined;
        const [sOff, sDir] = (gp('draw:tile-repeat-offset') ?? '').split(/\s+/);
        if (sDir === 'horizontal') b.nTileOffsetX = percent(sOff) || undefined;
        else if (sDir === 'vertical') b.nTileOffsetY = percent(sOff) || undefined;
        for (const k of Object.keys(b) as (keyof XFillBitmap)[]) if (b[k] === undefined) delete b[k];
        r.m_aFillBitmap = b;
      } else c.lost.add('Gradient, hatch and bitmap fills (shown in the fill colour)');
    }
    const n = transparence(gp('draw:opacity'));
    if (n) r.m_nFillTransparence = n;
    const t = named('draw:opacity', gp('draw:opacity-name'));
    if (t) r.m_aFillTransparenceGradient = ImportTransGradientStyle(t);
  }
  const sStroke = gp('draw:stroke') ?? sDefault;
  if (sStroke !== 'none') {
    // XLineWidthItem in twips (the port's SdrShape)
    r.m_aLine = { color: gp('svg:stroke-color') ?? COL_DEFAULT_SHAPE_STROKE, width: lineWidth(gp('svg:stroke-width')) };
    if (sStroke === 'dash') {
      const d = named('draw:stroke-dash', gp('draw:stroke-dash'));
      if (d) r.m_aLineDash = { sName: displayName(d), ...ImportDashStyle(d) }; else c.lost.add('Dashed lines (shown continuous)');
    }
    const n = transparence(gp('svg:stroke-opacity'));
    if (n) r.m_nLineTransparence = n;
    const eJoint = gp('draw:stroke-linejoin'), eCap = gp('svg:stroke-linecap');
    if (eJoint === 'miter' || eJoint === 'middle') r.m_eLineJoint = 'miter'; else if (eJoint === 'none' || eJoint === 'bevel' || eJoint === 'round') r.m_eLineJoint = eJoint as LineJoint;
    if (eCap === 'butt' || eCap === 'round' || eCap === 'square') r.m_eLineCap = eCap as LineCap;
  }
  for (const [k, s] of [['m_aLineStart', 'start'], ['m_aLineEnd', 'end']] as const) {
    const m = named('draw:marker', gp(`draw:marker-${s}`) || undefined);
    const p = m && ImportMarkerStyle(m);
    // (XLineStartWidthItem's default is 3 mm)
    if (p) r[k] = { sName: displayName(m), aPolyPolygon: p, nWidth: lineWidth(gp(`draw:marker-${s}-width`) ?? '0.3cm'), bCenter: gp(`draw:marker-${s}-center`) === 'true' } satisfies SdrLineEnd;
  }
  if (gp('draw:shadow') === 'visible') {
    r.m_aShadow = {
      aColor: gp('draw:shadow-color') ?? '#808080', nXDist: convertMeasureToMm100(gp('draw:shadow-offset-x')) ?? 0, nYDist: convertMeasureToMm100(gp('draw:shadow-offset-y')) ?? 0,
      nTransparence: transparence(gp('draw:shadow-opacity')), nBlur: convertMeasureToMm100(gp('loext:shadow-blur')) ?? 0,
    };
  }
  if (convertMeasureToMm100(gp('loext:glow-radius')) || convertMeasureToMm100(gp('loext:softedge-radius'))) c.lost.add('Glow and soft edges');
  return r;
}

/** The names of the named styles written: their XML with %NAME% for the name, the element's kind and the wished name. */
export type NamedStyleExport = (sXml: string, sKind: string, sName: string | undefined) => string;

/** Collects named styles, equal ones once, two of a name numbered. */
export function NamedStyles(): { add: NamedStyleExport; Xml: () => string } {
  const aNames = new Map<string, { n: string; sXml: string; sName?: string }>(), aUsed = new Set<string>();
  return {
    add: (sXml, sKind, sName) => {
      const sKey = `${sKind} ${sName ?? ''} ${sXml}`;
      const known = aNames.get(sKey);
      if (known) return known.n;
      const enc = (sName || `${sKind} 1`).replace(/[^A-Za-z0-9]/g, (ch) => `_${ch.codePointAt(0)!.toString(16)}_`).replace(/^(?=\d)/, '_');
      let n = enc;
      for (let i = 2; aUsed.has(`${sKind}/${n}`); i++) n = sName ? `${enc}_${i}` : `${sKind}_20_${i}`;
      aUsed.add(`${sKind}/${n}`);
      aNames.set(sKey, { n, sXml, ...(sName ? { sName } : {}) });
      return n;
    },
    Xml: () => [...aNames.values()].map(({ n, sXml, sName }) => sXml.replace('"%NAME%"', () => `"${n}"${sName && sName !== n ? ` draw:display-name="${escapeXml(sName)}"` : ''}`)).join(''),
  };
}

/** The properties of a line, fill and shadow; fnImage gives a fill image's xlink attributes or content. */
export function ExportGraphicProperties(sh: ShapeAttr, add: NamedStyleExport, fnImage: (g: SdrGraphic) => string): string[] {
  const p: string[] = [];
  const len = (n: number) => convertMm100ToMeasure(n), twips = (n: number) => len(Math.round(n / MM100_TO_TWIP));
  if (!sh.m_aFill) p.push('draw:fill="none"');
  else {
    const sColor = `draw:fill-color="${sh.m_aFill}"`;
    if (sh.m_aGradient) p.push(`draw:fill="gradient" ${sColor} draw:fill-gradient-name="${add(ExportGradientStyle(sh.m_aGradient, '%NAME%'), 'Gradient', undefined)}"${sh.m_aGradient.nStepCount ? ` draw:gradient-step-count="${sh.m_aGradient.nStepCount}"` : ''}`);
    else if (sh.m_aHatch) p.push(`draw:fill="hatch" ${sColor} draw:fill-hatch-name="${add(ExportHatchStyle(sh.m_aHatch, '%NAME%'), 'Hatch', sh.m_aHatch.sName)}" draw:fill-hatch-solid="${!!sh.m_bFillBackground}"`);
    else if (sh.m_aFillBitmap) {
      const b = sh.m_aFillBitmap, size = (n: number) => (n < 0 ? `${-n}%` : len(n));
      p.push(`draw:fill="bitmap" ${sColor} draw:fill-image-name="${add(`<draw:fill-image draw:name="%NAME%" ${fnImage(b.aGraphic)}`, 'Bitmap', b.sName)}" style:repeat="${b.eMode === 'stretch' ? 'stretch' : b.eMode === 'none' ? 'no-repeat' : 'repeat'}"`);
      p.push(`draw:fill-image-width="${size(b.nSizeX ?? 0)}" draw:fill-image-height="${size(b.nSizeY ?? 0)}" draw:fill-image-ref-point="${refPointXml(b.ePos ?? 'MM')}" draw:fill-image-ref-point-x="${b.nPosOffsetX ?? 0}%" draw:fill-image-ref-point-y="${b.nPosOffsetY ?? 0}%"`);
      p.push(b.nTileOffsetY ? `draw:tile-repeat-offset="${b.nTileOffsetY}% vertical"` : `draw:tile-repeat-offset="${b.nTileOffsetX ?? 0}% horizontal"`);
    } else p.push(`draw:fill="solid" ${sColor}`);
    if (sh.m_nFillTransparence) p.push(`draw:opacity="${100 - sh.m_nFillTransparence}%"`);
    if (sh.m_aFillTransparenceGradient) p.push(`draw:opacity-name="${add(ExportTransGradientStyle(sh.m_aFillTransparenceGradient, '%NAME%'), 'Transparency', undefined)}"`);
  }
  if (!sh.m_aLine) p.push('draw:stroke="none"');
  else {
    p.push(sh.m_aLineDash ? `draw:stroke="dash" draw:stroke-dash="${add(ExportDashStyle(sh.m_aLineDash, '%NAME%'), 'Dash', sh.m_aLineDash.sName)}"` : 'draw:stroke="solid"');
    p.push(`svg:stroke-color="${sh.m_aLine.color}" svg:stroke-width="${twips(sh.m_aLine.width)}"`);
    if (sh.m_nLineTransparence) p.push(`svg:stroke-opacity="${100 - sh.m_nLineTransparence}%"`);
    if (sh.m_eLineJoint) p.push(`draw:stroke-linejoin="${sh.m_eLineJoint}"`);
    if (sh.m_eLineCap) p.push(`svg:stroke-linecap="${sh.m_eLineCap}"`);
  }
  for (const [s, m] of [['start', sh.m_aLineStart], ['end', sh.m_aLineEnd]] as const) {
    if (m) p.push(`draw:marker-${s}="${add(ExportMarkerStyle(m.aPolyPolygon, '%NAME%'), 'Marker', m.sName)}" draw:marker-${s}-width="${twips(m.nWidth)}"${m.bCenter ? ` draw:marker-${s}-center="true"` : ''}`);
  }
  const s = sh.m_aShadow;
  if (s) p.push(`draw:shadow="visible" draw:shadow-offset-x="${len(s.nXDist)}" draw:shadow-offset-y="${len(s.nYDist)}" draw:shadow-color="${s.aColor}" draw:shadow-opacity="${100 - s.nTransparence}%"${s.nBlur ? ` loext:shadow-blur="${len(s.nBlur)}"` : ''}`);
  return p;
}
