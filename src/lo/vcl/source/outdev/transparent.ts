// SPDX-License-Identifier: MPL-2.0
// @upstream vcl/source/outdev/transparent.cxx reduced
// @upstream drawinglayer/source/processor2d/vclpixelprocessor2d.cxx reduced
// @upstream drawinglayer/source/tools/converters.cxx reduced
// Painting something as one layer: OutputDevice::DrawTransparent of a metafile with a transparence
// or a transparence gradient (processTransparencePrimitive2D's mask) and the blurred, one-coloured
// copy a shadow is (ShadowPrimitive2D with ProcessAndBlurAlphaMask). The layer is painted at the
// device's resolution on a canvas of its own and put on the device; an SVG context (printing) writes a
// group with its opacity, mask and filter instead. Without a canvas of its own (Node) the content is
// painted directly, with the transparence only.

/** An area: left, top, right and bottom in the context's coordinates. */
export type LayerBounds = readonly [number, number, number, number];

export interface TransparentLayer {
  /** The layer's opacity, 0 to 1. */
  alpha?: number;
  /** The blur radius (SDRATTR_SHADOWBLUR), in the context's coordinates. */
  blur?: number;
  /** Everything in this colour (a shadow's). */
  tint?: string;
  /** Paints the mask: white where the content shows, black where it does not. */
  fnMask?: (ctx: CanvasRenderingContext2D) => void;
}

/** A context that writes layers itself (SVGContext). */
export interface LayerContext { DrawLayer(aBounds: LayerBounds, r: TransparentLayer, fnPaint: (ctx: CanvasRenderingContext2D) => void): void }

type Mat = { a: number; b: number; c: number; d: number; e: number; f: number };

/** Paints fnPaint's content within aBounds as one layer. */
export function DrawTransparentLayer(ctx: CanvasRenderingContext2D, aBounds: LayerBounds, r: TransparentLayer, fnPaint: (ctx: CanvasRenderingContext2D) => void): void {
  const alpha = r.alpha ?? 1;
  if (alpha <= 0) return;
  if ('DrawLayer' in ctx) { (ctx as unknown as LayerContext).DrawLayer(aBounds, r, fnPaint); return; }
  const m = ctx.getTransform?.() as Mat | undefined;
  const pCanvas = (ctx as { canvas?: { width: number; height: number } }).canvas;
  if (typeof OffscreenCanvas === 'undefined' || !pCanvas || !m || m.c === undefined) {
    // (a shadow in the object's own colours would be a second object)
    if (r.tint) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    fnPaint(ctx);
    ctx.restore();
    return;
  }
  // the layer's area on the device, as far as the device shows it (and its blur)
  const fScale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  const nBlur = (r.blur ?? 0) * fScale;
  const xs: number[] = [], ys: number[] = [];
  for (const x of [aBounds[0], aBounds[2]]) for (const y of [aBounds[1], aBounds[3]]) { xs.push(m.a * x + m.c * y + m.e); ys.push(m.b * x + m.d * y + m.f); }
  const nMargin = Math.ceil(nBlur * 1.5) + 2;
  const nLeft = Math.max(-nMargin, Math.floor(Math.min(...xs)) - nMargin), nTop = Math.max(-nMargin, Math.floor(Math.min(...ys)) - nMargin);
  const nWidth = Math.min(pCanvas.width + nMargin, Math.ceil(Math.max(...xs)) + nMargin) - nLeft, nHeight = Math.min(pCanvas.height + nMargin, Math.ceil(Math.max(...ys)) + nMargin) - nTop;
  if (!(nWidth > 0 && nHeight > 0)) return;
  const layer = (fn: (c: CanvasRenderingContext2D) => void): { canvas: OffscreenCanvas; c: OffscreenCanvasRenderingContext2D } => {
    const canvas = new OffscreenCanvas(nWidth, nHeight);
    const c = canvas.getContext('2d')!;
    c.setTransform(m.a, m.b, m.c, m.d, m.e - nLeft, m.f - nTop);
    fn(c as unknown as CanvasRenderingContext2D);
    c.setTransform(1, 0, 0, 1, 0, 0);
    return { canvas, c };
  };
  const p = layer((c) => {
    // (text is painted with the device's settings)
    for (const k of ['textBaseline', 'fontKerning', 'textRendering', 'direction'] as const) if (ctx[k] !== undefined) (c as unknown as Record<string, unknown>)[k] = ctx[k];
    fnPaint(c);
  });
  p.c.globalAlpha = 1;
  if (r.fnMask) {
    // the mask's luminance becomes the opacity
    const q = layer(r.fnMask);
    const d = q.c.getImageData(0, 0, nWidth, nHeight), a = d.data;
    for (let i = 0; i < a.length; i += 4) a[i + 3] = Math.round((a[i]! * 0.299 + a[i + 1]! * 0.587 + a[i + 2]! * 0.114) * (a[i + 3]! / 255));
    q.c.putImageData(d, 0, 0);
    p.c.globalCompositeOperation = 'destination-in';
    p.c.drawImage(q.canvas, 0, 0);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha *= alpha;
  if (r.tint) {
    // a canvas shadow is the layer's outline in one colour, blurred (its standard deviation is half
    // the shadow's blur); the layer itself stays outside the device
    const nAway = pCanvas.width + nWidth + 2 * nMargin + 10;
    ctx.shadowColor = r.tint;
    ctx.shadowBlur = nBlur;
    ctx.shadowOffsetX = nAway;
    ctx.shadowOffsetY = 0;
    ctx.drawImage(p.canvas, nLeft - nAway, nTop);
  } else ctx.drawImage(p.canvas, nLeft, nTop);
  ctx.restore();
}
