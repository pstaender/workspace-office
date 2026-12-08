// The slide show's painting of a slide's animated state: the states of the slide show engine
// (SlideAnimations) applied to the canvas as the slide show's shape attribute layers change the
// shapes: hidden shapes left out, the others painted with their opacity, moved, scaled, rotated
// and skewed around their centre, clipped by a transition filter's polygons, their fill and line
// colour (or none) changed; paragraphs animated on their own the same way.
// A slide transition's layers (the slide show engine's slide changes) composed from the bitmaps
// of the leaving and entering slide.
// Not shown (see README): changes of character attributes (colour, size, weight, posture,
// underline).
import type { AnimatedShape, AnimatedShapeState } from '@lo/slideshow/source/engine/slide/slideanimations.ts';
import type { SdPage } from '@lo/sd/source/core/sdpage.ts';
import type { SdrObject } from '@lo/svx/source/svdraw/svdobj.ts';
import type { PaintOptions } from './render.ts';
import type { SlideLayer } from '@lo/slideshow/source/engine/transitions/slidetransitionfactory.ts';

/** Applies a state to the canvas (in the slide's 1/100 mm) for an object of a bounds. */
function applyState(ctx: CanvasRenderingContext2D, s: AnimatedShapeState, rPage: SdPage, b: { x: number; y: number; w: number; h: number }): void {
  const W = rPage.GetWidth(), H = rPage.GetHeight();
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  ctx.globalAlpha *= Math.max(0, Math.min(1, s.fOpacity));
  // the new centre, rotation, skew and size, around the shape's centre
  ctx.translate(s.fX * W, s.fY * H);
  if (s.fRotate) ctx.rotate((s.fRotate * Math.PI) / 180);
  if (s.fSkewX || s.fSkewY) ctx.transform(1, Math.tan((s.fSkewY * Math.PI) / 180), Math.tan((s.fSkewX * Math.PI) / 180), 1, 0, 0);
  const sx = b.w ? (s.fWidth * W) / b.w : 1, sy = b.h ? (s.fHeight * H) / b.h : 1;
  ctx.scale(sx || 0.0001, sy || 0.0001);
  ctx.translate(-cx, -cy);
  const c = s.aClip;
  if (c) {
    if (c.mfOpacity !== undefined) ctx.globalAlpha *= Math.max(0, Math.min(1, c.mfOpacity));
    else {
      // the clip polygons are in the shape's unit square (a slide wipe moves the shape inside it)
      const path = new Path2D();
      for (const poly of c.maPolygons) {
        for (let i = 0; i < poly.length; i += 2) {
          const px = b.x + poly[i]! * b.w, py = b.y + poly[i + 1]! * b.h;
          if (i === 0) path.moveTo(px, py); else path.lineTo(px, py);
        }
        path.closePath();
      }
      ctx.clip(path, 'evenodd');
      if (c.maOffset) ctx.translate(c.maOffset[0] * b.w, c.maOffset[1] * b.h);
    }
  }
}

const bounds = (o: SdrObject) => { const r = o.GetSnapRect(); return { x: r.Left(), y: r.Top(), w: r.GetWidth(), h: r.GetHeight() }; };

/** The paint options of the slide show's animated state of a slide. */
export function animatedPaintOptions(rPage: SdPage, states: Map<SdrObject, AnimatedShape>): Pick<PaintOptions, 'fnVisible' | 'fnAnimate' | 'fnParagraph'> {
  return {
    fnVisible: (o) => states.get(o)?.maShape.bVisible ?? true,
    fnAnimate: (o, ctx, fnPaint) => {
      const st = states.get(o);
      if (!st) return false;
      const s = st.maShape;
      ctx.save();
      applyState(ctx, s, rPage, bounds(o));
      // fill and line colour (or none): the shape painted with them, then its own again
      const sh = o.mpShape;
      if (sh && (s.sFillColor || s.sLineColor || s.bFill === false || s.bLine === false)) {
        o.mpShape = {
          ...sh,
          m_aFill: s.bFill === false ? null : s.sFillColor ?? sh.m_aFill,
          m_aLine: s.bLine === false ? null : s.sLineColor && sh.m_aLine ? { ...sh.m_aLine, color: s.sLineColor } : sh.m_aLine,
        };
        try { fnPaint(); } finally { o.mpShape = sh; }
      } else fnPaint();
      ctx.restore();
      return true;
    },
    fnParagraph: (o, nPara, ctx, fnPaint) => {
      const s = states.get(o)?.maParagraphs.get(nPara);
      if (!s) { fnPaint(); return; }
      if (!s.bVisible) return;
      ctx.save();
      applyState(ctx, s, rPage, bounds(o));
      fnPaint();
      ctx.restore();
    },
  };
}

/**
 * Paints a slide change's layers (bottom first) over black into a context of the bitmaps' size:
 * a colour, or a slide's bitmap with its opacity, moved by its offset, its clip moving with it.
 */
export function paintSlideChange(ctx: CanvasRenderingContext2D, layers: readonly SlideLayer[], leaving: CanvasImageSource, entering: CanvasImageSource): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);
  for (const l of layers) {
    if (l.mfAlpha <= 0) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(1, l.mfAlpha);
    if (l.meSource === 'color') {
      ctx.fillStyle = l.maColor ?? '#000000';
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.translate(l.maOffset[0] * W, l.maOffset[1] * H);
      if (l.maClip) {
        const path = new Path2D();
        for (const poly of l.maClip) {
          for (let i = 0; i < poly.length; i += 2) {
            if (i === 0) path.moveTo(poly[i]! * W, poly[i + 1]! * H); else path.lineTo(poly[i]! * W, poly[i + 1]! * H);
          }
          path.closePath();
        }
        ctx.clip(path, 'evenodd');
      }
      ctx.drawImage(l.meSource === 'leaving' ? leaving : entering, 0, 0);
    }
    ctx.restore();
  }
  ctx.restore();
}
