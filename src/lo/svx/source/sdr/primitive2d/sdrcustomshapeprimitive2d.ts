// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/sdr/primitive2d/sdrcustomshapeprimitive2d.cxx reduced
// SdrCustomShapePrimitive2D, reduced to painting on a canvas-like context: the sub-paths of a
// custom shape's geometry (EnhancedCustomShape2d), filled (solid or gradient steps) and stroked with
// their line start and end marks, mirrored and rotated around the shape's centre, and Fontwork along
// the plain text path. Shared by Writer's and Calc's drawing objects. Shadows, hatches, bitmap fills,
// glow and soft edges are not ported.
import { FlattenPolygon, SnippetAbsolute, createAreaGeometryForLineStartEnd, getLength } from '../../../../basegfx/source/polygon/b2dlinegeometry.ts';
import { createGradientSteps } from '../../../../basegfx/source/tools/gradienttools.ts';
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

/**
 * SdrObjCustomShape painting: the sub-paths of the shape's geometry, mirrored and rotated around
 * its centre, filled (even-odd) and stroked. Points are transformed here, so that any canvas-like
 * context (the PDF writer too) only needs moveTo, lineTo, bezierCurveTo, closePath, fill and stroke.
 */
export function PaintShape(ctx: CanvasRenderingContext2D, shape: SdrShape, left: number, top: number, w: number, h: number): void {
  // XFillTransparenceItem: the shape's fill (and Fontwork text) drawn transparent.
  const alpha = shape.m_nFillTransparence ? Math.max(0, 1 - shape.m_nFillTransparence / 100) : 1;
  if (shape.m_bTextPath) { PaintFontwork(ctx, shape, left, top, w, h, alpha); return; }
  const objs = ShapePaths(shape, w, h);
  const rad = ((shape.m_nRotate ?? 0) * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const tf = (x: number, y: number): [number, number] => {
    if (shape.m_bFlipH) x = w - x;
    if (shape.m_bFlipV) y = h - y;
    const dx = x - w / 2, dy = y - h / 2;
    return [left + w / 2 + dx * cos - dy * sin, top + h / 2 + dx * sin + dy * cos];
  };
  for (const o of objs) {
    ctx.beginPath();
    for (const poly of o.polys) {
      const pts = poly.pts;
      if (!pts.length) continue;
      ctx.moveTo(...tf(pts[0]!.x, pts[0]!.y));
      const seg = (a: (typeof pts)[number], b: (typeof pts)[number]) => {
        if (a.next || b.prev) ctx.bezierCurveTo(...tf(...(a.next ?? [a.x, a.y])), ...tf(...(b.prev ?? [b.x, b.y])), ...tf(b.x, b.y));
        else ctx.lineTo(...tf(b.x, b.y));
      };
      for (let k = 1; k < pts.length; k++) seg(pts[k - 1]!, pts[k]!);
      if (poly.closed) { seg(pts[pts.length - 1]!, pts[0]!); ctx.closePath(); }
    }
    if (o.fill && shape.m_aFill && shape.m_aGradient) {
      // FillGradientPrimitive2D: the solid steps, clipped to the part.
      ctx.save();
      ctx.clip('evenodd');
      for (const step of createGradientSteps(shape.m_aGradient, w, h)) {
        ctx.beginPath();
        const pts = step.poly.pts;
        ctx.moveTo(...tf(pts[0]!.x, pts[0]!.y));
        for (let k = 1; k <= pts.length; k++) {
          const a = pts[k - 1]!, b = pts[k % pts.length]!;
          if (a.next || b.prev) ctx.bezierCurveTo(...tf(...(a.next ?? [a.x, a.y])), ...tf(...(b.prev ?? [b.x, b.y])), ...tf(b.x, b.y));
          else ctx.lineTo(...tf(b.x, b.y));
        }
        ctx.closePath();
        ctx.fillStyle = ShadeColor(step.color, o.brightness);
        ctx.fill();
      }
      ctx.restore();
    } else if (o.fill && shape.m_aFill) {
      ctx.fillStyle = o.luminance ? LuminanceColor(shape.m_aFill, o.luminance) : ShadeColor(shape.m_aFill, o.brightness);
      ctx.globalAlpha = alpha;
      ctx.fill('evenodd');
      ctx.globalAlpha = 1;
    }
    if (o.stroke && shape.m_aLine) {
      ctx.strokeStyle = shape.m_aLine.color;
      // A hairline is one device pixel wide at any zoom.
      ctx.lineWidth = shape.m_aLine.width || 1 / Math.max(1e-6, Math.hypot(ctx.getTransform?.().a ?? 1, ctx.getTransform?.().b ?? 0));
      ctx.setLineDash([]);
      if (!shape.m_aLineStart && !shape.m_aLineEnd) { ctx.stroke(); continue; }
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
      ctx.fillStyle = shape.m_aLine.color;
      for (const m of marks) {
        ctx.beginPath();
        ctx.moveTo(...m[0]!);
        for (let k = 1; k < m.length; k++) ctx.lineTo(...m[k]!);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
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
    ctx.globalAlpha = alpha;
    ctx.fillText(text, 0, 0);
  }
  ctx.restore();
}

