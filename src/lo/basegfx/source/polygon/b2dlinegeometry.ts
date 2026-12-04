// SPDX-License-Identifier: MPL-2.0
// @upstream basegfx/source/polygon/b2dlinegeometry.cxx partial
// createAreaGeometryForLineStartEnd: a line start or end placed on a polygon's first or last point.
// Positions along the polygon (getPositionAbsolute) are taken on its outline flattened to short
// lines, which is where upstream's adaptive subdivision ends up as well, within a fraction of a
// twip. getSnippetAbsolute, which the stroke uses to leave out the part under a mark, is
// SnippetAbsolute here on the same flattened outline.
import type { B2DPoint, B2DPolygon } from '../../../svx/source/customshapes/EnhancedCustomShape2d.ts';

type P = [number, number];

/** The polygon's outline as points (Bézier segments subdivided). */
export function FlattenPolygon(rCandidate: B2DPolygon, nSteps = 16): P[] {
  const pts = rCandidate.pts;
  if (!pts.length) return [];
  const out: P[] = [[pts[0]!.x, pts[0]!.y]];
  const edges = pts.length - 1 + (rCandidate.closed ? 1 : 0);
  for (let k = 0; k < edges; k++) {
    const a: B2DPoint = pts[k]!, b: B2DPoint = pts[(k + 1) % pts.length]!;
    if (a.next || b.prev) {
      const c1 = a.next ?? [a.x, a.y], c2 = b.prev ?? [b.x, b.y];
      for (let i = 1; i <= nSteps; i++) {
        const t = i / nSteps, u = 1 - t;
        out.push([u * u * u * a.x + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b.x, u * u * u * a.y + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b.y]);
      }
    } else out.push([b.x, b.y]);
  }
  return out;
}

/** getLength */
export function getLength(pts: P[]): number {
  let f = 0;
  for (let k = 1; k < pts.length; k++) f += Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]);
  return f;
}

/** getPositionAbsolute: the point at a distance along the outline. */
export function getPositionAbsolute(pts: P[], fDistance: number): P {
  if (fDistance <= 0) return pts[0]!;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!, b = pts[k]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (fDistance <= l && l > 0) return [a[0] + ((b[0] - a[0]) * fDistance) / l, a[1] + ((b[1] - a[1]) * fDistance) / l];
    fDistance -= l;
  }
  return pts[pts.length - 1]!;
}

/** getSnippetAbsolute: the outline between two distances along it. */
export function SnippetAbsolute(pts: P[], fFrom: number, fTo: number): P[] {
  const out: P[] = [getPositionAbsolute(pts, fFrom)];
  let d = 0;
  for (let k = 1; k < pts.length; k++) {
    d += Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]);
    if (d > fFrom && d < fTo) out.push(pts[k]!);
  }
  out.push(getPositionAbsolute(pts, fTo));
  return out;
}

/**
 * createAreaGeometryForLineStartEnd: the mark (its range's top centre is its tip) scaled to fWidth,
 * turned along the polygon and docked at its start or end; also the length of the polygon it covers.
 */
export function createAreaGeometryForLineStartEnd(rCandidate: P[], rArrow: B2DPolygon[], bStart: boolean, fWidth: number, fCandidateLength: number, fDockingPosition: number, fShift = 0): { aRetval: P[][]; fConsumedLength: number } {
  if (rCandidate.length < 2 || !rArrow.length || !fWidth) return { aRetval: [], fConsumedLength: 0 };
  fWidth = Math.abs(fWidth);
  fDockingPosition = Math.min(1, Math.max(0, fDockingPosition));
  // get size of the arrow
  const flat = rArrow.map((p) => FlattenPolygon(p));
  const all = flat.flat();
  const minX = Math.min(...all.map((p) => p[0])), maxX = Math.max(...all.map((p) => p[0]));
  const minY = Math.min(...all.map((p) => p[1])), maxY = Math.max(...all.map((p) => p[1]));
  const cx = (minX + maxX) / 2;
  // build ArrowTransform; center in X, align with axis in Y; scale to target size
  const fArrowScale = fWidth / (maxX - minX);
  // get arrow size in Y
  const fArrowYLength = Math.abs((maxY - minY) * fArrowScale);
  // move arrow to have docking position centered
  const fDy = -fArrowYLength * fDockingPosition + fShift;
  // get the polygon vector we want to plant this arrow on
  const fConsumedLength = fArrowYLength * (1 - fDockingPosition) - fShift;
  const aHead = bStart ? rCandidate[0]! : rCandidate[rCandidate.length - 1]!;
  const aTail = getPositionAbsolute(rCandidate, bStart ? fConsumedLength : fCandidateLength - fConsumedLength);
  // from that vector, take the needed rotation and add rotate for arrow to transformation
  const fRotation = Math.atan2(aHead[1] - aTail[1], aHead[0] - aTail[0]) + Math.PI / 2;
  const cos = Math.cos(fRotation), sin = Math.sin(fRotation);
  const aRetval = flat.map((poly) => poly.map(([x, y]): P => {
    const ax = (x - cx) * fArrowScale, ay = (y - minY) * fArrowScale + fDy;
    // rotate around docking position, move arrow docking position to polygon head
    return [ax * cos - ay * sin + aHead[0], ax * sin + ay * cos + aHead[1]];
  }));
  return { aRetval, fConsumedLength };
}
