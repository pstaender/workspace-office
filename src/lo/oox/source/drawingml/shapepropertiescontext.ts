// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/drawingml/shapepropertiescontext.cxx reduced
// @upstream oox/source/drawingml/fillproperties.cxx partial
// @upstream oox/source/drawingml/effectproperties.cxx reduced
// @upstream oox/source/export/drawingml.cxx partial
// The fill, line and effects of a shape's properties (spPr) as the attributes of the port's SdrShape
// and back: a:solidFill with its alpha, a:gradFill with transparent stops, a:pattFill as a hatch,
// a:blipFill (tiled, or stretched into a:fillRect), a:ln with its dash, caps, joint and arrows and
// a:outerShdw, each from the shape itself, else its style's reference (p:style) to the theme's format
// scheme. Reduced: a picture fill's off-centre crop, line gradients, inner and preset shadows, glow,
// soft edges, reflections and 3D effects are reported, not kept.
import type { BGradient } from '../../../basegfx/source/tools/gradienttools.ts';
import { childElements, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';
import { GetColor, GetTransparency, type ThemeColors } from './color.ts';
import { ExportGradFill, ImportGradFill, ImportGradFillTransparency, WriteColor } from './fillproperties.ts';
import { ImportLineStyle, lclPushMarkerProperties } from './lineproperties.ts';
import { createHatch, GetHatchPattern } from '../../inc/drawingml/hatchmap.ts';
import { GraphicLogicSize } from '../../../drawinglayer/source/attribute/sdrfillgraphicattribute.ts';
import type { SdrGraphic } from '../../../svx/source/svdraw/svdobj.ts';
import type { RectPoint, SdrShadow, XFillBitmap } from '../../../svx/source/xoutdev/xattr.ts';
import type { ShapeAttr } from '../../../xmloff/source/draw/sdpropls.ts';
import type { SdrShape } from '../../../sw/inc/frmfmt.ts';
import { MIME_BY_EXT } from '../../../xmloff/source/core/xmluconv.ts';

const ln = (e: XmlElement) => e.name.replace(/^.*:/, '');
const kid = (e: XmlElement | undefined, name: string) => (e ? childElements(e).find((c) => ln(c) === name) : undefined);
const num = (s: string | undefined) => { const n = parseFloat(s ?? ''); return Number.isFinite(n) ? n : 0; };
/** GetST_Percentage, in percent. */
const pct = (s: string | undefined): number => (s?.endsWith('%') ? num(s) : num(s) / 1000);

/** a:fmtScheme's lists, by the style references' idx (from 1). */
export interface FormatScheme { aFills: XmlElement[]; aLines: XmlElement[]; aEffects: XmlElement[] }
export function ReadFormatScheme(theme: XmlElement | undefined): FormatScheme {
  const fmt = kid(kid(theme && ln(theme) === 'theme' ? theme : kid(theme, 'theme'), 'themeElements'), 'fmtScheme');
  const l = (n: string) => { const e = kid(fmt, n); return e ? childElements(e) : []; };
  return { aFills: l('fillStyleLst'), aLines: l('lnStyleLst'), aEffects: l('effectStyleLst') };
}

export interface ShapePropertiesImport {
  theme: ThemeColors;
  bytes(path: string): Uint8Array | undefined;
  rels: Map<string, { type: string; target: string; external: boolean }>;
  lost: Set<string>;
  fmtScheme?: FormatScheme;
  /** The application's fills do not turn with the shapes: a gradient's angle gets the shape's rotation and flips. */
  bUprightFill?: boolean;
}

/** The picture of a blip in the package, once for each part. */
const aBlips = new WeakMap<Uint8Array, SdrGraphic>();
export function ImportBlip(rCxt: ShapePropertiesImport, blip: XmlElement | undefined): SdrGraphic | null {
  const rel = rCxt.rels.get(blip?.attrs.get('r:embed') ?? '');
  const data = rel && !rel.external ? rCxt.bytes(rel.target) : undefined;
  if (!data) return null;
  let g = aBlips.get(data);
  if (!g) { g = { maData: data, maMimeType: MIME_BY_EXT[/\.([a-z0-9]+)$/i.exec(rel!.target)?.[1]?.toLowerCase() ?? ''] ?? 'image/png' }; aBlips.set(data, g); }
  return g;
}
/** a:alphaModFix: a picture's transparence in percent. */
export const BlipTransparency = (blip: XmlElement | undefined): number => { const a = kid(blip, 'alphaModFix')?.attrs.get('amt'); return a === undefined ? 0 : Math.round(100 - Math.min(100, Math.max(0, pct(a)))); };

const ALGN: Record<string, RectPoint> = { tl: 'LT', t: 'MT', tr: 'RT', l: 'LM', ctr: 'MM', r: 'RM', bl: 'LB', b: 'MB', br: 'RB' };

function ImportBlipFill(rCxt: ShapePropertiesImport, fill: XmlElement): Partial<ShapeAttr> | null {
  const blip = kid(fill, 'blip'), g = ImportBlip(rCxt, blip);
  if (!g) return null;
  const b: XFillBitmap = { aGraphic: g, eMode: 'stretch' };
  const tile = kid(fill, 'tile'), rect = kid(kid(fill, 'stretch'), 'fillRect'), src = kid(fill, 'srcRect');
  const part = (e: XmlElement | undefined, k: string) => pct(e?.attrs.get(k)) / 100;
  if (tile) {
    b.eMode = 'tile';
    const size = GraphicLogicSize(g);
    const sx = pct(tile.attrs.get('sx') ?? '100000'), sy = pct(tile.attrs.get('sy') ?? '100000');
    if (size) {
      const w = (size.width * sx) / 100, h = (size.height * sy) / 100;
      if (sx !== 100) b.nSizeX = Math.round(w);
      if (sy !== 100) b.nSizeY = Math.round(h);
      const ox = w ? Math.round(num(tile.attrs.get('tx')) / 3.6 / w) : 0, oy = h ? Math.round(num(tile.attrs.get('ty')) / 3.6 / h) : 0;
      if (ox) b.nPosOffsetX = ox;
      if (oy) b.nPosOffsetY = oy;
    }
    b.ePos = ALGN[tile.attrs.get('algn') ?? 'tl'] ?? 'LT';
    if (src && ['l', 't', 'r', 'b'].some((k) => part(src, k))) rCxt.lost.add('Cropped picture fills');
  } else {
    // the part of the picture left (a:srcRect) over the rectangle (a:fillRect): the whole picture's place
    const place = (a: string, z: string): { n: number; e: 'near' | 'mid' | 'far' } => {
      const f = (1 - part(rect, a) - part(rect, z)) / Math.max(1e-6, 1 - part(src, a) - part(src, z));
      const nNear = part(rect, a) - part(src, a) * f, nFar = 1 - nNear - f;
      const e = Math.abs(nNear - nFar) < 0.01 ? 'mid' : Math.abs(nNear) < 0.005 ? 'near' : Math.abs(nFar) < 0.005 ? 'far' : null;
      if (!e) rCxt.lost.add('Cropped picture fills');
      return { n: f, e: e ?? 'mid' };
    };
    const x = place('l', 'r'), y = place('t', 'b');
    if (Math.abs(x.n - 1) > 0.001 || Math.abs(y.n - 1) > 0.001 || x.e !== 'mid' || y.e !== 'mid') {
      const P = { near: 'L', mid: 'M', far: 'R' }, Q = { near: 'T', mid: 'M', far: 'B' };
      Object.assign(b, { eMode: 'none', nSizeX: -Math.max(1, Math.round(x.n * 100)), nSizeY: -Math.max(1, Math.round(y.n * 100)), ePos: `${P[x.e]}${Q[y.e]}` as RectPoint });
    }
  }
  const nTrans = BlipTransparency(blip);
  return { m_aFill: '#ffffff', m_aFillBitmap: b, ...(nTrans ? { m_nFillTransparence: nTrans } : {}) };
}

/** FillProperties::pushToPropMap for a fill element; null for a:grpFill and fills that cannot be read. */
export function ImportFillProperties(rCxt: ShapePropertiesImport, fill: XmlElement, theme = rCxt.theme): Partial<ShapeAttr> | null {
  const tr = (n: number) => (n ? { m_nFillTransparence: n } : {});
  switch (ln(fill)) {
    case 'noFill': return { m_aFill: null };
    case 'solidFill': { const c = GetColor(fill, theme), n = GetTransparency(fill); return c ? (n >= 100 ? { m_aFill: null } : { m_aFill: c, ...tr(n) }) : null; }
    case 'gradFill': {
      const g = ImportGradFill(fill, theme);
      if (!g) return null;
      const t = ImportGradFillTransparency(fill);
      return { m_aFill: g.aColorStops[0]!.aStopColor, m_aGradient: g, ...(typeof t === 'number' ? tr(t) : { m_aFillTransparenceGradient: t }) };
    }
    case 'pattFill': {
      const fg = kid(fill, 'fgClr'), bg = kid(fill, 'bgClr');
      const c = GetColor(fg, theme) ?? '#000000', b = GetColor(bg, theme);
      return { m_aFill: b ?? '#ffffff', m_aHatch: createHatch(fill.attrs.get('prst') ?? '', c), m_bFillBackground: GetTransparency(bg) < 100, ...tr(GetTransparency(fg)) };
    }
    case 'blipFill': return ImportBlipFill(rCxt, fill);
    default: return null;
  }
}

/** An angle of a linear gradient (1/10 degrees) with the shape's flips and its rotation (degrees). */
const TurnedAngle = (nAngle: number, bFlipH: boolean, bFlipV: boolean, nRotate: number): number => {
  let nShadeAngle = 8100 - nAngle;
  // Adjust for flips
  if (bFlipH) nShadeAngle = 1800 - nShadeAngle;
  if (bFlipV) nShadeAngle = -nShadeAngle;
  return (((8100 - Math.round(nShadeAngle + nRotate * 10)) % 3600) + 3600) % 3600;
};
const mapLinear = <T extends Partial<ShapeAttr>>(a: T, fn: (nAngle: number) => number): T => {
  const turn = (g: BGradient | undefined) => (g && (g.eStyle === 'linear' || g.eStyle === 'axial') ? { ...g, nAngle: fn(g.nAngle) } : g);
  return { ...a, ...(a.m_aGradient ? { m_aGradient: turn(a.m_aGradient) } : {}), ...(a.m_aFillTransparenceGradient ? { m_aFillTransparenceGradient: turn(a.m_aFillTransparenceGradient) } : {}) };
};

/** FillProperties::pushToPropMap's nShapeRotation, bFlipH and bFlipV: a gradient that turns with its shape, for fills that do not. */
function TurnGradients(a: Partial<ShapeAttr>, fill: XmlElement, xfrm: XmlElement | undefined): Partial<ShapeAttr> {
  const at = (k: string) => /^(1|true)$/.test(xfrm?.attrs.get(k) ?? '');
  const nRotate = /^(0|false)$/.test(fill.attrs.get('rotWithShape') ?? '') ? 0 : num(xfrm?.attrs.get('rot')) / 60000;
  return mapLinear(a, (n) => TurnedAngle(n, at('flipH'), at('flipV'), nRotate));
}

/** WriteFill for a fill that does not turn with its shape: as upstream writes them, with rotWithShape 0. */
export function WriteUprightFill(sh: ShapeAttr & Pick<SdrShape, 'm_bFlipH' | 'm_bFlipV'>, w: number, h: number, fnGraphic: WriteGraphic): string {
  // (the import applies the flips: undone here in the other order)
  const fn = (n: number) => TurnedAngle(TurnedAngle(n, false, !!sh.m_bFlipV, 0), !!sh.m_bFlipH, false, 0);
  return WriteFill(mapLinear(sh, fn), w, h, fnGraphic).replace(' rotWithShape="1"', ' rotWithShape="0"');
}

const isFill = (e: XmlElement) => /^(noFill|solidFill|gradFill|pattFill|blipFill|grpFill)$/.test(ln(e));

/** EffectProperties::pushToPropMap: a:outerShdw as a shadow. */
function ImportEffects(rCxt: ShapePropertiesImport, lst: XmlElement, theme: ThemeColors): SdrShadow | undefined {
  let r: SdrShadow | undefined;
  for (const e of childElements(lst)) {
    if (ln(e) !== 'outerShdw') { rCxt.lost.add(['glow', 'softEdge'].includes(ln(e)) ? 'Glow and soft edges' : 'Effects of drawing objects'); continue; }
    const nAngle = (num(e.attrs.get('dir')) / 60000) * (Math.PI / 180), nDist = Math.round(num(e.attrs.get('dist')) / 360);
    const sx = pct(e.attrs.get('sx') ?? '100000'), sy = pct(e.attrs.get('sy') ?? '100000');
    r = {
      aColor: GetColor(e, theme) ?? '#000000', nXDist: Math.trunc(Math.cos(nAngle) * nDist + 1e-6) || 0, nYDist: Math.trunc(Math.sin(nAngle) * nDist + 1e-6) || 0,
      nTransparence: GetTransparency(e), nBlur: Math.round(num(e.attrs.get('blurRad')) / 360), ...(sx !== 100 ? { nSizeX: sx } : {}), ...(sy !== 100 ? { nSizeY: sy } : {}),
    };
  }
  return r;
}

/**
 * Shape::createAndInsert's fill, line and effects: those of the first of the shape properties that
 * has them (a placeholder's own, its layout's, its master's), else of the style's references.
 */
export function ImportShapeProperties(rCxt: ShapePropertiesImport, aSpPrs: readonly (XmlElement | undefined)[], style: XmlElement | undefined, bNoFill = false): ShapeAttr {
  const { theme, fmtScheme } = rCxt;
  const r: ShapeAttr = { m_aFill: null, m_aLine: null };
  const ref = (name: string): { nIdx: number; aTheme: ThemeColors; c: string } | null => {
    const e = kid(style, name), nIdx = num(e?.attrs.get('idx')), c = GetColor(e, theme);
    return e && nIdx > 0 && c ? { nIdx, c, aTheme: { ...theme, phClr: c } } : null;
  };
  const first = <T>(fn: (p: XmlElement) => T | undefined): T | undefined => { for (const p of aSpPrs) { const v = p && fn(p); if (v) return v; } return undefined; };

  const fill = first((p) => childElements(p).find(isFill)), fillRef = ref('fillRef');
  if (!bNoFill) {
    if (fill) {
      const a = ImportFillProperties(rCxt, fill);
      if (a) Object.assign(r, rCxt.bUprightFill ? TurnGradients(a, fill, first((p) => kid(p, 'xfrm'))) : a);
      else {
        rCxt.lost.add(ln(fill) === 'blipFill' ? 'Picture fills (shown in the fill colour)' : 'Fills of groups');
        r.m_aFill = fillRef?.c ?? null;
      }
    } else if (fillRef) {
      const themed = fillRef.nIdx < 1000 ? fmtScheme?.aFills[fillRef.nIdx - 1] : undefined;
      const a = themed && ln(themed) !== 'blipFill' ? ImportFillProperties(rCxt, themed, fillRef.aTheme) : null;
      Object.assign(r, a ? (rCxt.bUprightFill ? TurnGradients(a, themed!, first((p) => kid(p, 'xfrm'))) : a) : { m_aFill: fillRef.c });
    }
  }

  // the line: what the shape's a:ln does not say is the theme's
  const lnEl = first((p) => kid(p, 'ln')), lnRef = ref('lnRef');
  const themed = lnRef ? fmtScheme?.aLines[lnRef.nIdx - 1] : undefined;
  const lineFill = lnEl && childElements(lnEl).find(isFill);
  const lineColor = (f: XmlElement | undefined, t: ThemeColors): { c: string; n: number } | null => {
    if (!f || ln(f) === 'noFill') return null;
    const e = ln(f) === 'gradFill' ? childElements(kid(f, 'gsLst') ?? f)[0] : ln(f) === 'pattFill' ? kid(f, 'fgClr') : f;
    if (e !== f) rCxt.lost.add('Gradient and pattern lines (shown in one colour)');
    const c = GetColor(e, t);
    return c ? { c, n: GetTransparency(e) } : null;
  };
  const aLine = lineFill ? lineColor(lineFill, theme) : lnRef ? { c: lnRef.c, n: 0, ...lineColor(themed && childElements(themed).find((e) => ln(e) === 'solidFill'), lnRef.aTheme) } : null;
  if (aLine && aLine.n < 100) {
    // EMU to twips: 635 EMU a twip
    r.m_aLine = { color: aLine.c, width: Math.round(num(lnEl?.attrs.get('w') ?? themed?.attrs.get('w') ?? '9525') / 635) };
    if (aLine.n) r.m_nLineTransparence = aLine.n;
    if (lnEl) {
      Object.assign(r, ImportLineStyle(lnEl, r.m_aLine.width));
      const s = lclPushMarkerProperties(kid(lnEl, 'headEnd'), r.m_aLine.width), e = lclPushMarkerProperties(kid(lnEl, 'tailEnd'), r.m_aLine.width);
      if (s) r.m_aLineStart = s;
      if (e) r.m_aLineEnd = e;
    }
  }

  const effects = first((p) => kid(p, 'effectLst') ?? kid(p, 'effectDag')), effectRef = ref('effectRef');
  const themedEffects = effectRef ? kid(fmtScheme?.aEffects[effectRef.nIdx - 1], 'effectLst') : undefined;
  const s = effects ? ImportEffects(rCxt, effects, theme) : themedEffects ? ImportEffects({ ...rCxt, lost: new Set() }, themedEffects, effectRef!.aTheme) : undefined;
  if (s) r.m_aShadow = s;
  if (aSpPrs.some((p) => kid(p, 'scene3d') || kid(p, 'sp3d'))) rCxt.lost.add('Effects of drawing objects');
  return r;
}

// ---- export ----

/** Writes a picture's media and gives its relation id. */
export type WriteGraphic = (g: SdrGraphic) => string;

/** DrawingML::WriteXGraphicBlip's a:blip, with its transparence in percent. */
export const WriteBlip = (sRelId: string, nTransparence = 0): string => (nTransparence ? `<a:blip r:embed="${sRelId}"><a:alphaModFix amt="${(100 - nTransparence) * 1000}"/></a:blip>` : `<a:blip r:embed="${sRelId}"/>`);

/** DrawingML::WriteFill; the object's size in 1/100 mm. */
export function WriteFill(sh: ShapeAttr, w: number, h: number, fnGraphic: WriteGraphic): string {
  const nTrans = sh.m_nFillTransparence ?? 0;
  if (!sh.m_aFill || nTrans >= 100) return '<a:noFill/>';
  const t = sh.m_aFillTransparenceGradient;
  if (sh.m_aGradient) return ExportGradFill(sh.m_aGradient, t ?? nTrans);
  if (sh.m_aHatch) {
    // WritePattFill
    const bBack = sh.m_bFillBackground;
    return `<a:pattFill prst="${GetHatchPattern(sh.m_aHatch)}"><a:fgClr>${WriteColor(sh.m_aHatch.aColor, nTrans)}</a:fgClr><a:bgClr>${WriteColor(bBack ? sh.m_aFill : '#ffffff', bBack ? nTrans : 100)}</a:bgClr></a:pattFill>`;
  }
  const b = sh.m_aFillBitmap;
  if (b) return `<a:blipFill rotWithShape="1">${WriteBlip(fnGraphic(b.aGraphic), nTrans)}${WriteXGraphicMode(b, w, h)}</a:blipFill>`;
  // a colour with a transparence gradient is a gradient of the one colour
  if (t) return ExportGradFill({ ...t, aColorStops: t.aColorStops.map((s) => ({ ...s, aStopColor: sh.m_aFill! })) }, t);
  return `<a:solidFill>${WriteColor(sh.m_aFill, nTrans)}</a:solidFill>`;
}

/** WriteXGraphicStretch, WriteXGraphicTile and WriteXGraphicCustomPosition */
function WriteXGraphicMode(b: XFillBitmap, w: number, h: number): string {
  if (b.eMode === 'stretch') return '<a:stretch><a:fillRect/></a:stretch>';
  const own = GraphicLogicSize(b.aGraphic) ?? { width: w, height: h };
  const size = (n: number | undefined, nObj: number, nOwn: number) => (!n ? nOwn : n < 0 ? (nObj * -n) / 100 : n);
  const W = size(b.nSizeX, w, own.width), H = size(b.nSizeY, h, own.height), e = b.ePos ?? 'MM';
  if (b.eMode === 'tile') {
    const algn = Object.entries(ALGN).find(([, v]) => v === e)![0];
    return `<a:tile tx="${Math.round((b.nPosOffsetX ?? 0) * W * 3.6)}" ty="${Math.round((b.nPosOffsetY ?? 0) * H * 3.6)}" sx="${Math.round((W / own.width) * 100000)}" sy="${Math.round((H / own.height) * 100000)}" algn="${algn}"/>`;
  }
  const nW = Math.round((1 - W / Math.max(1, w)) * 100000), nH = Math.round((1 - H / Math.max(1, h)) * 100000);
  const l = e[0] === 'L' ? 0 : e[0] === 'R' ? nW : Math.round(nW / 2), t = e[1] === 'T' ? 0 : e[1] === 'B' ? nH : Math.round(nH / 2);
  const at = (k: string, n: number) => (n ? ` ${k}="${n}"` : '');
  return `<a:stretch><a:fillRect${at('l', l)}${at('t', t)}${at('r', nW - l)}${at('b', nH - t)}/></a:stretch>`;
}

/** DrawingML::WriteShapeEffects */
export function WriteShapeEffects(s: SdrShadow | undefined): string {
  if (!s) return '';
  // lcl_CalculateDist and lcl_CalculateDir
  const nDir = Math.round((((Math.atan2(s.nYDist, s.nXDist) * 180) / Math.PI + 360) % 360) * 60000);
  const at = (k: string, n: number | undefined) => (n !== undefined && n !== 100 ? ` ${k}="${Math.round(n * 1000)}"` : '');
  return `<a:effectLst><a:outerShdw${s.nBlur ? ` blurRad="${Math.round(s.nBlur * 360)}"` : ''} dist="${Math.round(Math.hypot(s.nXDist, s.nYDist) * 360)}" dir="${nDir}"${at('sx', s.nSizeX)}${at('sy', s.nSizeY)} rotWithShape="0">${WriteColor(s.aColor, s.nTransparence)}</a:outerShdw></a:effectLst>`;
}

/** Whether anything of a rectangle's attributes shows. */
export const HasShapeAttr = (r: ShapeAttr): boolean => !!(r.m_aFill || r.m_aLine || r.m_aShadow);
/** The attributes as a rectangle's (SdrRectAttrItems). */
export const RectOf = (r: ShapeAttr): SdrShape => ({ m_sType: 'rectangle', ...r });
