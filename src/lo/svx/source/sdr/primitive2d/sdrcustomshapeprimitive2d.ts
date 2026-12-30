// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.cxx reduced
// SdrCustomShapePrimitive2D, reduced to painting on a canvas-like context: the sub-paths of a
// custom shape's geometry (EnhancedCustomShape2d), filled (solid, gradient steps, a hatch or an image,
// with a transparence or a transparence gradient) and stroked (dashes, joints, caps, transparence)
// with their line start and end marks, mirrored, slanted and rotated around the shape's centre, their
// shadow (offset, size, transparence, blur), and Fontwork along the plain text path. Shared by the
// drawing objects of every application. Glow and soft edges are not ported.
// @upstream svx/source/sdr/primitive2d/sdrdecompositiontools.cxx partial
import { FlattenPolygon, SnippetAbsolute, createAreaGeometryForLineStartEnd, getLength } from '../../../../basegfx/source/polygon/b2dlinegeometry.ts';
import { createGradientSteps, type BGradient } from '../../../../basegfx/source/tools/gradienttools.ts';
import { createHatchLines } from '../../../../drawinglayer/source/texture/texture.ts';
import { createFillGraphicTiles, GraphicLogicSize } from '../../../../drawinglayer/source/attribute/sdrfillgraphicattribute.ts';
import { DrawTransparentLayer, type LayerBounds } from '../../../../vcl/source/outdev/transparent.ts';
import { CreateDotDashArray, type SdrShadow } from '../../xoutdev/xattr.ts';
import type { SdrGraphic } from '../../svdraw/svdobj.ts';
import { cssFont, NO_LIGATURE_SPACING, NoLigatures, type FontDesc } from '../../../../vcl/source/outdev/text.ts';
import type { SdrShape } from '../../../../sw/inc/frmfmt.ts';
import { EnhancedCustomShape2d, type SdrPathObj } from '../../customshapes/EnhancedCustomShape2d.ts';
import { GetCustomShapeContent } from '../../customshapes/EnhancedCustomShapeGeometry.ts';

function setFont(ctx: CanvasRenderingContext2D, f: FontDesc): void {
  ctx.font = cssFont(f);
  ctx.letterSpacing = NoLigatures(f.family) ? NO_LIGATURE_SPACING : '0px';
}

/** The sub-paths of a shape at a size, cached per shape (formats are replaced, never changed). */
const shapeCache = new WeakMap<SdrShape, { w: number; h: number; objs: SdrPathObj[] }>();
export function ShapePaths(shape: SdrShape, w: number, h: number): SdrPathObj[] {
  const hit = shapeCache.get(shape);
  if (hit && hit.w === w && hit.h === h) return hit.objs;
  const preset = GetCustomShapeContent(shape.m_sType);
  // The type decides the shading (EnhancedCustomShapeTypeNames::Get), also for a shape's own path.
  const geom = shape.m_aGeometry ? { ...shape.m_aGeometry, mso: preset?.mso } : preset ?? GetCustomShapeContent('rectangle')!;
  const objs = new EnhancedCustomShape2d(shape.m_sType, geom, w, h, !!shape.m_aFill, !!shape.m_aLine, shape.m_aAdjust).CreatePathObj();
  shapeCache.set(shape, { w, h, objs });
  return objs;
}

/** EnhancedCustomShape2d::GetColorData, LibreOffice's way: blend towards white or black. */
function ShadeColor(color: string, dBrightness: number): string {
  if (!dBrightness) return color;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return color;
  const ch = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16)).map((c) => Math.round(Math.min(255, Math.max(0, dBrightness >= 0 ? c * (1 - dBrightness) + dBrightness * 255 : c * (1 + dBrightness)))));
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** EnhancedCustomShape2d::GetColorData, the OpenOffice way: a luminance change in HSV. */
function LuminanceColor(color: string, nLuminance: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return color;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  let s = max ? d / max : 0, v = max;
  const f = nLuminance / 100;
  if (f > 0) { s *= 1 - f; v = f + (1 - f) * v; } else v *= 1 + f;
  const c = v * s, x = c * (1 - Math.abs((h % 2) - 1)), m0 = v - c;
  const [r1, g1, b1] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return `#${[r1, g1, b1].map((u) => Math.round(Math.min(1, Math.max(0, u + m0)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Twips per 1/100 mm: shapes are painted in twips, the line and fill attributes' lengths are 1/100 mm. */
const HMM_TO_TWIPS = 1440 / 2540;

export interface PaintShapeOptions {
  /** The decoded image of a fill bitmap; null while it is not ready. */
  fnGraphic?: (g: SdrGraphic) => CanvasImageSource | null;
  /** The joint of lines without their own (the pool's default is round). */
  eDefaultJoint?: CanvasLineJoin;
  /** The application paints the shadow itself (with the object's text). */
  bNoShadow?: boolean;
  /**
   * Gradients, hatches and images cover the bounds of the turned and mirrored outline and stay upright,
   * as upstream paints them; else they turn with the shape (Writer and Calc).
   */
  bUprightFill?: boolean;
}

/** The bounds of a part's turned outline (getB2DPolygonRange), its fill's definition range. */
function PathRange(o: SdrPathObj, tf: (x: number, y: number) => [number, number]): LayerBounds {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  for (const { pts, closed } of o.polys) pts.forEach((p, i) => {
    const p0 = tf(p.x, p.y);
    add(...p0);
    const q = pts[i + 1] ?? (closed ? pts[0] : undefined);
    if (!q || (!p.next && !q.prev)) return;
    const p1 = p.next ? tf(...p.next) : p0, p3 = tf(q.x, q.y), p2 = q.prev ? tf(...q.prev) : p3;
    // (the curve's extremes, closely enough)
    for (let k = 1; k < 16; k++) {
      const t = k / 16, u = 1 - t, at = (n: 0 | 1) => u * u * u * p0[n] + 3 * u * u * t * p1[n] + 3 * u * t * t * p2[n] + t * t * t * p3[n];
      add(at(0), at(1));
    }
  });
  return b;
}

/** The size of a pixel of the device in the context's coordinates. */
const discreteUnit = (ctx: CanvasRenderingContext2D): number => 1 / Math.max(1e-6, Math.hypot(ctx.getTransform?.().a ?? 1, ctx.getTransform?.().b ?? 0));

/**
 * createEmbeddedShadowPrimitive: what fnPaint paints within aBounds with its shadow behind it; fUnit
 * is the context's units per 1/100 mm (bShadow tells the shadow's painting), (x, y) the object's top left, which the shadow is scaled about.
 */
export function PaintWithShadow(ctx: CanvasRenderingContext2D, rShadow: SdrShadow | undefined, nFillTransparence: number, aBounds: LayerBounds, x: number, y: number, fUnit: number, fnPaint: (ctx: CanvasRenderingContext2D, bShadow: boolean) => void): void {
  // a shadow as transparent as the object does not really have an own transparence
  // (createNewSdrShadowAttribute)
  const nTransparence = !rShadow || rShadow.nTransparence === nFillTransparence ? 0 : rShadow.nTransparence;
  if (rShadow && nTransparence < 100) {
    const sx = (rShadow.nSizeX ?? 100) / 100, sy = (rShadow.nSizeY ?? 100) / 100;
    const e = x - x * sx + rShadow.nXDist * fUnit, f = y - y * sy + rShadow.nYDist * fUnit;
    const b: LayerBounds = [aBounds[0] * sx + e, aBounds[1] * sy + f, aBounds[2] * sx + e, aBounds[3] * sy + f];
    DrawTransparentLayer(ctx, b, { alpha: 1 - nTransparence / 100, blur: rShadow.nBlur * fUnit, tint: rShadow.aColor }, (c) => {
      c.save();
      c.transform(sx, 0, 0, sy, e, f);
      fnPaint(c, true);
      c.restore();
    });
  }
  fnPaint(ctx, false);
}

/** The point of a shape's unturned rectangle where its flips, slant and rotation take it. */
function ShapeTransform(shape: SdrShape, left: number, top: number, w: number, h: number): (x: number, y: number) => [number, number] {
  const rad = ((shape.m_nRotate ?? 0) * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad), shear = Math.tan(((shape.m_nShear ?? 0) * Math.PI) / 180);
  return (x, y) => {
    if (shape.m_bFlipH) x = w - x;
    if (shape.m_bFlipV) y = h - y;
    const dy = y - h / 2, dx = x - w / 2 - dy * shear;
    return [left + w / 2 + dx * cos - dy * sin, top + h / 2 + dx * sin + dy * cos];
  };
}

/** The area a shape is painted in, with its line and its line ends. */
export function ShapeBounds(shape: SdrShape, left: number, top: number, w: number, h: number): LayerBounds {
  const tf = ShapeTransform(shape, left, top, w, h);
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number) => { const [px, py] = tf(x, y); b[0] = Math.min(b[0]!, px); b[1] = Math.min(b[1]!, py); b[2] = Math.max(b[2]!, px); b[3] = Math.max(b[3]!, py); };
  add(0, 0); add(w, 0); add(0, h); add(w, h);
  for (const o of ShapePaths(shape, w, h)) for (const poly of o.polys) for (const p of poly.pts) { add(p.x, p.y); if (p.prev) add(...p.prev); if (p.next) add(...p.next); }
  const n = (shape.m_aLine?.width ?? 0) * 4 + Math.max(shape.m_aLineStart?.nWidth ?? 0, shape.m_aLineEnd?.nWidth ?? 0) * 3 + 20;
  return [b[0]! - n, b[1]! - n, b[2]! + n, b[3]! + n];
}

/** The steps of a gradient over a shape, turned with it. */
function PaintGradientSteps(ctx: CanvasRenderingContext2D, g: BGradient, w: number, h: number, tf: (x: number, y: number) => [number, number], fnColor: (c: string) => string): void {
  for (const step of createGradientSteps(g, w, h)) {
    ctx.beginPath();
    const pts = step.poly.pts;
    ctx.moveTo(...tf(pts[0]!.x, pts[0]!.y));
    for (let k = 1; k <= pts.length; k++) {
      const a = pts[k - 1]!, b = pts[k % pts.length]!;
      if (a.next || b.prev) ctx.bezierCurveTo(...tf(...(a.next ?? [a.x, a.y])), ...tf(...(b.prev ?? [b.x, b.y])), ...tf(b.x, b.y));
      else ctx.lineTo(...tf(b.x, b.y));
    }
    ctx.closePath();
    ctx.fillStyle = fnColor(step.color);
    ctx.fill();
  }
}

/** The colour whose luminance is the opacity where a transparence gradient's is the transparence. */
const invertColor = (c: string): string => `#${(0xffffff - parseInt(c.replace('#', ''), 16)).toString(16).padStart(6, '0')}`;

/**
 * SdrObjCustomShape painting: the sub-paths of the shape's geometry, mirrored, slanted and rotated
 * around its centre, filled (even-odd) and stroked, with its shadow. Points are transformed here, so
 * that any canvas-like context (the PDF writer too) only needs moveTo, lineTo, bezierCurveTo,
 * closePath, fill and stroke for a plain shape.
 */
export function PaintShape(ctx: CanvasRenderingContext2D, shape: SdrShape, left: number, top: number, w: number, h: number, o: PaintShapeOptions = {}): void {
  if (shape.m_aShadow && !o.bNoShadow) PaintWithShadow(ctx, shape.m_aShadow, shape.m_nFillTransparence ?? 0, ShapeBounds(shape, left, top, w, h), left, top, HMM_TO_TWIPS, (c) => PaintShapeContent(c, shape, left, top, w, h, o));
  else PaintShapeContent(ctx, shape, left, top, w, h, o);
}

function PaintShapeContent(ctx: CanvasRenderingContext2D, shape: SdrShape, left: number, top: number, w: number, h: number, opt: PaintShapeOptions): void {
  // XFillTransparenceItem: the shape's fill (and Fontwork text) drawn transparent.
  const alpha = shape.m_nFillTransparence ? Math.max(0, 1 - shape.m_nFillTransparence / 100) : 1;
  if (shape.m_bTextPath) { PaintFontwork(ctx, shape, left, top, w, h, alpha); return; }
  const objs = ShapePaths(shape, w, h);
  const tf = ShapeTransform(shape, left, top, w, h);
  const bPlain = !shape.m_aGradient && !shape.m_aHatch && !shape.m_aFillBitmap && !shape.m_aFillTransparenceGradient;
  const bounds = (bPlain || (alpha === 1 && !shape.m_aFillTransparenceGradient)) && !shape.m_nLineTransparence ? null : ShapeBounds(shape, left, top, w, h);
  for (const o of objs) {
    const path = (c: CanvasRenderingContext2D): void => {
      c.beginPath();
      for (const poly of o.polys) {
        const pts = poly.pts;
        if (!pts.length) continue;
        c.moveTo(...tf(pts[0]!.x, pts[0]!.y));
        const seg = (a: (typeof pts)[number], b: (typeof pts)[number]) => {
          if (a.next || b.prev) c.bezierCurveTo(...tf(...(a.next ?? [a.x, a.y])), ...tf(...(b.prev ?? [b.x, b.y])), ...tf(b.x, b.y));
          else c.lineTo(...tf(b.x, b.y));
        };
        for (let k = 1; k < pts.length; k++) seg(pts[k - 1]!, pts[k]!);
        if (poly.closed) { seg(pts[pts.length - 1]!, pts[0]!); c.closePath(); }
      }
    };
    path(ctx);
    if (o.fill && shape.m_aFill && bPlain) {
      const fBase = ctx.globalAlpha;
      ctx.fillStyle = o.luminance ? LuminanceColor(shape.m_aFill, o.luminance) : ShadeColor(shape.m_aFill, o.brightness);
      ctx.globalAlpha = fBase * alpha;
      ctx.fill('evenodd');
      ctx.globalAlpha = fBase;
    } else if (o.fill && shape.m_aFill && alpha > 0) {
      // the area the fill covers, in the shape's or in the page's directions
      let a = { shape, w, h, tf };
      if (opt.bUprightFill && (shape.m_nRotate || shape.m_nShear || shape.m_bFlipH || shape.m_bFlipV)) {
        const r = PathRange(o, tf);
        a = { shape: { ...shape, m_nRotate: 0, m_nShear: 0, m_bFlipH: false, m_bFlipV: false }, w: r[2] - r[0], h: r[3] - r[1], tf: (x, y) => [r[0] + x, r[1] + y] };
      }
      const fill = (c: CanvasRenderingContext2D): void => PaintFill(c, a.shape, a.w, a.h, a.tf, (x) => ShadeColor(x, o.brightness), opt, () => path(c));
      if (!bounds || (alpha === 1 && !shape.m_aFillTransparenceGradient)) fill(ctx);
      else {
        const g = shape.m_aFillTransparenceGradient;
        DrawTransparentLayer(ctx, bounds, { alpha, ...(g ? { fnMask: (c: CanvasRenderingContext2D) => PaintGradientSteps(c, g, a.w, a.h, a.tf, invertColor) } : {}) }, fill);
      }
      path(ctx);
    }
    if (o.stroke && shape.m_aLine) {
      const fLine = shape.m_nLineTransparence ? Math.max(0, 1 - shape.m_nLineTransparence / 100) : 1;
      if (fLine === 1) PaintStroke(ctx, shape, o, tf, opt);
      // (the marks over the line's ends must not show through)
      else DrawTransparentLayer(ctx, bounds!, { alpha: fLine }, (c) => { path(c); PaintStroke(c, shape, o, tf, opt); });
    }
  }
}

/** createPolyPolygonFillPrimitive for a gradient, a hatch or an image, clipped to the part's path. */
function PaintFill(ctx: CanvasRenderingContext2D, shape: SdrShape, w: number, h: number, tf: (x: number, y: number) => [number, number], shade: (c: string) => string, opt: PaintShapeOptions, path: () => void): void {
  path();
  if (shape.m_aGradient) {
    // FillGradientPrimitive2D: the solid steps, clipped to the part.
    ctx.save();
    ctx.clip('evenodd');
    PaintGradientSteps(ctx, shape.m_aGradient, w, h, tf, shade);
    ctx.restore();
    return;
  }
  if (shape.m_aHatch) {
    // FillHatchPrimitive2D: the filled background, then the lines, at least 3 pixels apart
    if (shape.m_bFillBackground) { ctx.fillStyle = shade(shape.m_aFill!); ctx.fill('evenodd'); }
    const fPixel = discreteUnit(ctx);
    ctx.save();
    ctx.clip('evenodd');
    ctx.strokeStyle = shape.m_aHatch.aColor;
    ctx.lineWidth = fPixel;
    ctx.setLineDash([]);
    ctx.beginPath();
    const u = shape.m_bFlipH ? -1 : 1, v = shape.m_bFlipV ? -1 : 1;
    // (the hatch's angle stays when the shape is mirrored)
    const at = (x: number, y: number) => tf(u < 0 ? w - x : x, v < 0 ? h - y : y);
    for (const [x1, y1, x2, y2] of createHatchLines(shape.m_aHatch, w, h, Math.max(shape.m_aHatch.nDistance * HMM_TO_TWIPS, 3 * fPixel))) { ctx.moveTo(...at(x1, y1)); ctx.lineTo(...at(x2, y2)); }
    ctx.stroke();
    ctx.restore();
    return;
  }
  const bmp = shape.m_aFillBitmap;
  if (!bmp) { ctx.fillStyle = shade(shape.m_aFill!); ctx.fill('evenodd'); return; }
  const img = opt.fnGraphic?.(bmp.aGraphic) ?? null;
  // FillGraphicPrimitive2D; while the image is not there, the fill colour
  if (!img || typeof ctx.drawImage !== 'function' || !ctx.transform) { ctx.fillStyle = shape.m_aFill!; ctx.fill('evenodd'); return; }
  const nImgW = (img as HTMLImageElement).naturalWidth || (img as { width: number }).width, nImgH = (img as HTMLImageElement).naturalHeight || (img as { height: number }).height;
  const f = HMM_TO_TWIPS;
  const aLogic = GraphicLogicSize(bmp.aGraphic) ?? (nImgW && nImgH ? { width: (nImgW * 2540) / 96, height: (nImgH * 2540) / 96 } : null);
  ctx.save();
  ctx.clip('evenodd');
  // the shape's rotation and slant, without its flips; then 1/100 mm
  const m = { ...shape, m_bFlipH: false, m_bFlipV: false };
  const [ox, oy] = tf(0, 0);
  const t = ShapeTransform(m, 0, 0, w, h);
  const [x0, y0] = t(0, 0), [x1, y1] = t(1, 0), [x2, y2] = t(0, 1);
  const [cx, cy] = t(shape.m_bFlipH ? w : 0, shape.m_bFlipV ? h : 0);
  ctx.transform((x1 - x0) * f, (y1 - y0) * f, (x2 - x0) * f, (y2 - y0) * f, ox - cx + x0, oy - cy + y0);
  const W = w / f, H = h / f;
  const pattern = bmp.eMode === 'tile' && !bmp.nTileOffsetX && !bmp.nTileOffsetY && nImgW && nImgH && ctx.createPattern ? ctx.createPattern(img, 'repeat') : null;
  if (pattern) {
    const [x, y, tw, th] = createFillGraphicTiles({ ...bmp, eMode: 'none', nPosOffsetX: 0, nPosOffsetY: 0 }, W, H, aLogic)[0]!;
    pattern.setTransform({ a: tw / nImgW, b: 0, c: 0, d: th / nImgH, e: x + (tw * (bmp.nPosOffsetX ?? 0)) / 100, f: y + (th * (bmp.nPosOffsetY ?? 0)) / 100 });
    // (a pattern of a few pixels stays sharp)
    if (nImgW <= 8) ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, W, H);
  } else for (const [x, y, tw, th] of createFillGraphicTiles(bmp, W, H, aLogic)) ctx.drawImage(img, x, y, tw, th);
  ctx.restore();
}

/** PolygonStrokeArrowPrimitive2D for the current path. */
function PaintStroke(ctx: CanvasRenderingContext2D, shape: SdrShape, o: SdrPathObj, tf: (x: number, y: number) => [number, number], opt: PaintShapeOptions): void {
  const rLine = shape.m_aLine!;
  ctx.strokeStyle = rLine.color;
  // A hairline is one device pixel wide at any zoom.
  ctx.lineWidth = rLine.width || discreteUnit(ctx);
  const eJoint = shape.m_eLineJoint ? (shape.m_eLineJoint === 'none' ? 'bevel' : shape.m_eLineJoint) : opt.eDefaultJoint;
  const bOwnEnds = !!eJoint || !!shape.m_eLineCap;
  if (bOwnEnds) { ctx.save(); if (eJoint) ctx.lineJoin = eJoint; if (shape.m_eLineCap) ctx.lineCap = shape.m_eLineCap; }
  ctx.setLineDash(shape.m_aLineDash ? CreateDotDashArray(shape.m_aLineDash, rLine.width / HMM_TO_TWIPS).map((n) => n * HMM_TO_TWIPS) : []);
  const done = () => { if (shape.m_aLineDash) ctx.setLineDash([]); if (bOwnEnds) ctx.restore(); };
  if (!shape.m_aLineStart && !shape.m_aLineEnd) { ctx.stroke(); done(); return; }
  // PolygonStrokeArrowPrimitive2D: open polygons get their line start and end, and the stroke
  // leaves out what a mark not centred on the end covers.
  const marks: [number, number][][] = [];
  ctx.beginPath();
  for (const poly of o.polys) {
    if (poly.pts.length < 2) continue;
    const pts = FlattenPolygon({ closed: poly.closed, pts: poly.pts.map((p) => ({ x: tf(p.x, p.y)[0], y: tf(p.x, p.y)[1], prev: p.prev && tf(...p.prev), next: p.next && tf(...p.next) })) });
    let fFrom = 0, fTo = getLength(pts);
    const fLength = fTo;
    if (!poly.closed) {
      for (const [rEnd, bStart] of [[shape.m_aLineStart, true], [shape.m_aLineEnd, false]] as const) {
        if (!rEnd) continue;
        const r = createAreaGeometryForLineStartEnd(pts, rEnd.aPolyPolygon, bStart, rEnd.nWidth, fLength, rEnd.bCenter ? 0.5 : 0);
        marks.push(...r.aRetval);
        if (bStart) fFrom = r.fConsumedLength; else fTo = fLength - r.fConsumedLength;
      }
    }
    const line = poly.closed ? pts : fTo > fFrom ? SnippetAbsolute(pts, fFrom, fTo) : [];
    if (!line.length) continue;
    ctx.moveTo(...line[0]!);
    for (let k = 1; k < line.length; k++) ctx.lineTo(...line[k]!);
    if (poly.closed) ctx.closePath();
  }
  ctx.stroke();
  ctx.fillStyle = rLine.color;
  for (const m of marks) {
    ctx.beginPath();
    ctx.moveTo(...m[0]!);
    for (let k = 1; k < m.length; k++) ctx.lineTo(...m[k]!);
    ctx.closePath();
    ctx.fill();
  }
  done();
}

/**
 * EnhancedCustomShapeFontWork, reduced to Fontwork along the plain text path (fontwork-plain-text,
 * as watermarks use): one line of text whose glyph bounds are stretched to the shape, filled with
 * the fill colour and turned with the shape. The other Fontwork paths are not ported.
 */
function PaintFontwork(ctx: CanvasRenderingContext2D, shape: SdrShape, left: number, top: number, w: number, h: number, alpha: number): void {
  const text = shape.m_sText;
  if (!text || !shape.m_aFill || w <= 0 || h <= 0) return;
  const S = 1000;
  ctx.save();
  setFont(ctx, { family: shape.m_sFontName || 'Liberation Sans', size: S, bold: false, italic: false });
  ctx.wordSpacing = '0px';
  ctx.textAlign = 'left';
  const m = ctx.measureText(text);
  const tw = m.width;
  // Without glyph bounds (a context that cannot tell), the Latin capital height and no descent.
  const asc = m.actualBoundingBoxAscent ?? S * 0.72, desc = m.actualBoundingBoxDescent ?? 0;
  if (tw > 0 && asc + desc > 0) {
    const sx = (shape.m_bFlipH ? -1 : 1) * (w / tw), sy = (shape.m_bFlipV ? -1 : 1) * (h / (asc + desc));
    const rad = ((shape.m_nRotate ?? 0) * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const cx = left + w / 2, cy = top + h / 2;
    // Text space (baseline at 0) to the shape's centre, then turned about it.
    const ox = -tw / 2 * sx, oy = -(desc - asc) / 2 * sy;
    ctx.transform(cos * sx, sin * sx, -sin * sy, cos * sy, cx + cos * ox - sin * oy, cy + sin * ox + cos * oy);
    ctx.fillStyle = shape.m_aFill;
    ctx.globalAlpha *= alpha;
    ctx.fillText(text, 0, 0);
  }
  ctx.restore();
}

