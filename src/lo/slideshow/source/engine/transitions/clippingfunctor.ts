// SPDX-License-Identifier: MPL-2.0
// @upstream slideshow/source/engine/transitions/clippingfunctor.cxx reduced
// @upstream slideshow/source/engine/transitions/parametricpolypolygonfactory.cxx reduced
// @upstream slideshow/source/engine/transitions/transitionfactorytab.cxx partial
// @upstream slideshow/source/engine/transitions/barwipepolypolygon.cxx reduced
// @upstream slideshow/source/engine/transitions/barndoorwipe.cxx reduced
// @upstream slideshow/source/engine/transitions/iriswipe.cxx reduced
// @upstream slideshow/source/engine/transitions/ellipsewipe.cxx reduced
// @upstream slideshow/source/engine/transitions/fourboxwipe.cxx reduced
// @upstream slideshow/source/engine/transitions/checkerboardwipe.cxx reduced
// @upstream slideshow/source/engine/transitions/randomwipe.cxx reduced
// @upstream slideshow/source/engine/transitions/clockwipe.cxx reduced
// @upstream slideshow/source/engine/transitions/pinwheelwipe.cxx reduced
// @upstream slideshow/source/engine/transitions/fanwipe.cxx reduced
// The clip of a shape during a transition filter effect: the parametric poly-polygon of the
// transition type at the progress (in the unit square), transformed by the sub type's rotation and
// scaling (TransitionInfo), flipped, rotated or inverted for the reverse direction, and inverted
// (or swept backwards) for the "out" mode, as ClippingFunctor does.
// Reduced: the polygons are point lists (curves as segments); the snake, spiral and waterfall
// wipes reveal cells of a grid in their order, the random wipes in a fixed pseudo-random order;
// slideWipe moves the shape inside its bounds; fade and the types not ported change the opacity.

/** A clip: polygons in the shape's unit square (x, y pairs), to be filled with the even-odd rule. */
export interface TransitionClip {
  /** the polygons, each [x0, y0, x1, y1, …] */
  maPolygons: number[][];
  /** fade: the opacity instead of a clip */
  mfOpacity?: number;
  /** slideWipe: the shape's offset in its unit square (it is clipped to its bounds) */
  maOffset?: [number, number];
}

const ReverseMethod = { Ignore: 0, SubtractAndInvert: 1, Rotate180: 2, FlipX: 3, FlipY: 4 } as const;
type ReverseMethod = (typeof ReverseMethod)[keyof typeof ReverseMethod];
interface TransitionInfo { mnRotationAngle: number; mnScaleX: number; mnScaleY: number; meReverseMethod: ReverseMethod; mbOutInvertsSweep: boolean; mbScaleIsotrophically: boolean }
const info = (mnRotationAngle: number, meReverseMethod: ReverseMethod, mbOutInvertsSweep: boolean, mnScale = 1, mbScaleIsotrophically = false): TransitionInfo =>
  ({ mnRotationAngle, mnScaleX: mnScale, mnScaleY: mnScale, meReverseMethod, mbOutInvertsSweep, mbScaleIsotrophically });

/** transitionfactorytab's entries of the types and sub types ported (type/subtype; type/* for any sub type). */
const TABLE: Record<string, TransitionInfo> = {
  'barWipe/leftToRight': info(0, ReverseMethod.FlipX, false),
  'barWipe/topToBottom': info(90, ReverseMethod.FlipY, false),
  'blindsWipe/vertical': info(0, ReverseMethod.FlipY, true),
  'blindsWipe/horizontal': info(90, ReverseMethod.FlipX, true),
  'fourBoxWipe/cornersIn': info(0, ReverseMethod.SubtractAndInvert, true),
  'fourBoxWipe/cornersOut': info(0, ReverseMethod.SubtractAndInvert, true),
  'barnDoorWipe/vertical': info(0, ReverseMethod.SubtractAndInvert, true),
  'barnDoorWipe/horizontal': info(90, ReverseMethod.SubtractAndInvert, true),
  'irisWipe/rectangle': info(0, ReverseMethod.SubtractAndInvert, true),
  'irisWipe/diamond': info(45, ReverseMethod.SubtractAndInvert, true, Math.SQRT2),
  'ellipseWipe/circle': info(0, ReverseMethod.SubtractAndInvert, true, 1, true),
  'ellipseWipe/horizontal': info(0, ReverseMethod.SubtractAndInvert, true),
  'ellipseWipe/vertical': info(90, ReverseMethod.SubtractAndInvert, true, 1, true),
  'checkerBoardWipe/across': info(0, ReverseMethod.FlipX, true),
  'checkerBoardWipe/down': info(90, ReverseMethod.FlipY, true),
  'randomBarWipe/vertical': info(0, ReverseMethod.Ignore, true),
  'randomBarWipe/horizontal': info(90, ReverseMethod.Ignore, true),
  'dissolve/*': info(0, ReverseMethod.Ignore, true),
  'clockWipe/clockwiseTwelve': info(0, ReverseMethod.FlipX, true),
  'clockWipe/clockwiseThree': info(90, ReverseMethod.Rotate180, true),
  'clockWipe/clockwiseSix': info(180, ReverseMethod.Rotate180, true),
  'clockWipe/clockwiseNine': info(270, ReverseMethod.Rotate180, true),
  'pinWheelWipe/*': info(0, ReverseMethod.FlipX, true),
  'fanWipe/centerTop': info(0, ReverseMethod.FlipY, true),
  'fanWipe/centerRight': info(90, ReverseMethod.FlipX, true),
  'waterfallWipe/horizontalLeft': info(0, ReverseMethod.FlipX, true),
  'waterfallWipe/horizontalRight': info(0, ReverseMethod.FlipX, true),
  'snakeWipe/topLeftHorizontal': info(0, ReverseMethod.SubtractAndInvert, true),
  'snakeWipe/topLeftVertical': info(0, ReverseMethod.SubtractAndInvert, true),
  'spiralWipe/topLeftClockwise': info(0, ReverseMethod.SubtractAndInvert, true),
  'spiralWipe/topRightCounterClockwise': info(0, ReverseMethod.SubtractAndInvert, true),
};

const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const circle = (cx: number, cy: number, rx: number, ry: number, a0 = 0, a1 = 2 * Math.PI, bPie = false): number[] => {
  const n = Math.max(8, Math.ceil((Math.abs(a1 - a0) / (2 * Math.PI)) * 64));
  const out: number[] = bPie ? [cx, cy] : [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a)); }
  return out;
};
/** A fixed pseudo-random order of n elements (RandomWipe's shuffled positions). */
const shuffled = (n: number): number[] => {
  const a = Array.from({ length: n }, (_, i) => i);
  let s = 12345;
  for (let i = n - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const j = s % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
};
/** The cells of an n×n grid in an order, the first t·n² shown (the last one partly, along x). */
const cells = (order: [number, number][], n: number, t: number): number[][] => {
  const k = t * order.length, out: number[][] = [];
  for (let i = 0; i < order.length && i < k; i++) {
    const [cx, cy] = order[i]!, f = Math.min(1, k - i);
    out.push(rect(cx / n, cy / n, (cx + f) / n, (cy + 1) / n));
  }
  return out;
};

/** ParametricPolyPolygonFactory::createClipPolyPolygon's polygon at a progress. */
function ParametricPolyPolygon(sType: string, sSubType: string, t: number): number[][] | null {
  switch (sType) {
    case 'barWipe': return [rect(0, 0, t, 1)];
    case 'blindsWipe': { const n = 6; return Array.from({ length: n }, (_, i) => rect(i / n, 0, (i + t) / n, 1)); }
    case 'barnDoorWipe': return [rect(0.5 - t / 2, 0, 0.5 + t / 2, 1)];
    case 'irisWipe': return [rect(0.5 - t / 2, 0.5 - t / 2, 0.5 + t / 2, 0.5 + t / 2)];
    case 'ellipseWipe': return [circle(0.5, 0.5, t * Math.SQRT1_2, t * Math.SQRT1_2)];
    case 'fourBoxWipe': {
      const d = t / 2;
      return sSubType === 'cornersOut'
        ? [rect(0.25 - d / 2, 0.25 - d / 2, 0.25 + d / 2, 0.25 + d / 2), rect(0.75 - d / 2, 0.25 - d / 2, 0.75 + d / 2, 0.25 + d / 2), rect(0.25 - d / 2, 0.75 - d / 2, 0.25 + d / 2, 0.75 + d / 2), rect(0.75 - d / 2, 0.75 - d / 2, 0.75 + d / 2, 0.75 + d / 2)]
        : [rect(0, 0, d, d), rect(1 - d, 0, 1, d), rect(0, 1 - d, d, 1), rect(1 - d, 1 - d, 1, 1)];
    }
    case 'checkerBoardWipe': {
      // unitsPerEdge 4: each row's squares grow across two squares' width, every other row offset by one
      const n = 4, w = 1 / n, out: number[][] = [];
      for (let y = 0; y < n; y++) for (let x = -1; x < n; x += 2) {
        const x0 = (x + (y % 2)) * w;
        out.push(rect(Math.max(0, x0), y * w, Math.min(1, x0 + 2 * w * t), (y + 1) * w));
      }
      return out;
    }
    case 'randomBarWipe': { const n = 128, order = shuffled(n), k = Math.floor(t * n); return order.slice(0, k).map((i) => rect(i / n, 0, (i + 1) / n, 1)); }
    case 'dissolve': { const n = 16, order = shuffled(n * n), k = Math.floor(t * n * n); return order.slice(0, k).map((i) => rect((i % n) / n, Math.floor(i / n) / n, (i % n + 1) / n, (Math.floor(i / n) + 1) / n)); }
    case 'clockWipe': return t <= 0 ? [] : [circle(0.5, 0.5, 1, 1, -Math.PI / 2, -Math.PI / 2 + t * 2 * Math.PI, true)];
    case 'pinWheelWipe': {
      const nBlades = { oneBlade: 1, threeBlade: 3, fourBlade: 4, eightBlade: 8 }[sSubType] ?? 2;
      return t <= 0 ? [] : Array.from({ length: nBlades }, (_, i) => { const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / nBlades; return circle(0.5, 0.5, 1, 1, a0, a0 + (t * 2 * Math.PI) / nBlades, true); });
    }
    case 'fanWipe': return t <= 0 ? [] : [circle(0.5, 0, 1.2, 1.2, Math.PI / 2 - t * Math.PI / 2, Math.PI / 2 + t * Math.PI / 2, true)];
    case 'waterfallWipe': {
      // the columns fall one after the other
      const n = 16, out: number[][] = [], bRight = sSubType === 'horizontalRight';
      for (let i = 0; i < n; i++) {
        const f = Math.max(0, Math.min(1, t * 2 - (i / n)));
        const x = bRight ? n - 1 - i : i;
        if (f > 0) out.push(rect(x / n, 0, (x + 1) / n, f));
      }
      return out;
    }
    case 'snakeWipe': {
      const n = 8, order: [number, number][] = [], bVertical = sSubType === 'topLeftVertical';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const cc = r % 2 ? n - 1 - c : c; order.push(bVertical ? [r, cc] : [cc, r]); }
      return cells(order, n, t);
    }
    case 'spiralWipe': {
      const n = 8, order: [number, number][] = [];
      let x0 = 0, y0 = 0, x1 = n - 1, y1 = n - 1;
      while (x0 <= x1 && y0 <= y1) {
        for (let x = x0; x <= x1; x++) order.push([x, y0]);
        for (let y = y0 + 1; y <= y1; y++) order.push([x1, y]);
        if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) order.push([x, y1]);
        if (x1 > x0) for (let y = y1 - 1; y > y0; y--) order.push([x0, y]);
        x0++; y0++; x1--; y1--;
      }
      if (sSubType === 'topRightCounterClockwise') for (const p of order) p[0] = n - 1 - p[0];
      return cells(order, n, t);
    }
    default: return null;
  }
}

const transform = (m: number[], x: number, y: number): [number, number] => [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!];
const mul = (a: number[], b: number[]): number[] => [
  a[0]! * b[0]! + a[2]! * b[1]!, a[1]! * b[0]! + a[3]! * b[1]!,
  a[0]! * b[2]! + a[2]! * b[3]!, a[1]! * b[2]! + a[3]! * b[3]!,
  a[0]! * b[4]! + a[2]! * b[5]! + a[4]!, a[1]! * b[4]! + a[3]! * b[5]! + a[5]!,
];
const translate = (x: number, y: number) => [1, 0, 0, 1, x, y];
const rotate = (a: number) => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
const scale = (x: number, y: number) => [x, 0, 0, y, 0, 0];

/**
 * ClippingFunctor: the clip of a transition filter at a progress, for a shape of a size (the
 * isotropic types are scaled to the larger side); null for a type that only fades.
 */
export function TransitionClipAt(sType: string, sSubType: string, bDirectionForward: boolean, bModeIn: boolean, fValue: number, fWidth = 1, fHeight = 1): TransitionClip {
  if (sType === 'slideWipe') {
    // the shape slides in from (or out to) a side, inside its bounds
    const f = bModeIn ? 1 - fValue : fValue;
    const d = { fromLeft: [-f, 0], fromRight: [f, 0], fromTop: [0, -f], fromBottom: [0, f] }[sSubType] ?? [-f, 0];
    return { maPolygons: [rect(0, 0, 1, 1)], maOffset: [d[0]!, d[1]!] };
  }
  const rInfo = TABLE[`${sType}/${sSubType}`] ?? TABLE[`${sType}/*`] ?? (ParametricPolyPolygon(sType, sSubType, 0) ? info(0, ReverseMethod.SubtractAndInvert, true) : null);
  if (sType === 'fade' || !rInfo) return { maPolygons: [], mfOpacity: bModeIn ? fValue : 1 - fValue };
  let maStaticTransformation = [1, 0, 0, 1, 0, 0];
  let mbForwardParameterSweep = true, mbSubtractPolygon = false, mbFlip = false;
  if (rInfo.mnRotationAngle !== 0 || rInfo.mnScaleX !== 1 || rInfo.mnScaleY !== 1) {
    maStaticTransformation = mul(translate(0.5, 0.5), mul(scale(rInfo.mnScaleX, rInfo.mnScaleY), mul(rotate((rInfo.mnRotationAngle * Math.PI) / 180), translate(-0.5, -0.5))));
  }
  if (!bDirectionForward) {
    switch (rInfo.meReverseMethod) {
      case ReverseMethod.SubtractAndInvert: mbForwardParameterSweep = !mbForwardParameterSweep; mbSubtractPolygon = !mbSubtractPolygon; break;
      case ReverseMethod.Rotate180: maStaticTransformation = mul(mul(translate(0.5, 0.5), mul(rotate(Math.PI), translate(-0.5, -0.5))), maStaticTransformation); break;
      case ReverseMethod.FlipX: maStaticTransformation = mul([-1, 0, 0, 1, 1, 0], maStaticTransformation); mbFlip = true; break;
      case ReverseMethod.FlipY: maStaticTransformation = mul([1, 0, 0, -1, 0, 1], maStaticTransformation); mbFlip = true; break;
      default: break;
    }
  }
  if (!bModeIn) {
    if (rInfo.mbOutInvertsSweep) mbForwardParameterSweep = !mbForwardParameterSweep;
    else mbSubtractPolygon = !mbSubtractPolygon;
  }
  void mbFlip;
  const aClipPoly = ParametricPolyPolygon(sType, sSubType, mbForwardParameterSweep ? fValue : 1 - fValue) ?? [];
  let aMatrix = maStaticTransformation;
  if (rInfo.mbScaleIsotrophically) {
    // scaled to the larger side, centred (in the shape's unit square)
    const nScale = Math.max(fWidth, fHeight);
    aMatrix = mul(scale(1 / fWidth, 1 / fHeight), mul(translate(-(nScale - fWidth) / 2, -(nScale - fHeight) / 2), mul(scale(nScale, nScale), aMatrix)));
  }
  const maPolygons = aClipPoly.map((p) => { const out: number[] = []; for (let i = 0; i < p.length; i += 2) out.push(...transform(aMatrix, p[i]!, p[i + 1]!)); return out; });
  // subtraction: the polygons inside a larger background, filled even-odd
  if (mbSubtractPolygon) maPolygons.unshift(rect(-1, -1, 2, 2));
  return { maPolygons };
}
