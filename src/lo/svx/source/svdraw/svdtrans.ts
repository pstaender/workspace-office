// SPDX-License-Identifier: MPL-2.0
// @upstream svx/source/svdraw/svdtrans.cxx reduced
// @upstream svx/source/svdraw/svdotxtr.cxx reduced
// @upstream svx/source/svdraw/svdoashp.cxx reduced
// An object's place on its page as its unturned rectangle, its slant (GeoStat::m_nShearAngle) and
// its rotation (GeoStat::m_nRotationAngle): RotatePoint and ShearPoint, the turned corners, and
// SdrTextObj's TRGetBaseGeometry and TRSetBaseGeometry with NbcRotate and NbcShear through them.
// Differs from upstream in the parameters only: the rotation is in degrees, clockwise on the
// screen, and like the slant about the rectangle's centre instead of its top left corner.
import { Point, Rectangle } from '../../../tools/source/generic/gen.ts';
import type { SdrObject } from './svdobj.ts';

/** RotatePoint: a point turned about another, clockwise degrees. */
export function RotatePoint(rPnt: Point, rRef: Point, nAngle: number): Point {
  const a = (nAngle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), dx = rPnt.X() - rRef.X(), dy = rPnt.Y() - rRef.Y();
  return new Point(Math.round(rRef.X() + dx * cos - dy * sin), Math.round(rRef.Y() + dx * sin + dy * cos));
}

/** NormAngle36000 in degrees, whole hundredths. */
export const NormAngle360 = (n: number): number => { const a = Math.round((((n % 360) + 360) % 360) * 100) / 100; return a >= 360 ? 0 : a; };

/** A linear map with a translation: x' = a x + c y + e, y' = b x + d y + f. */
export interface HomMatrix { a: number; b: number; c: number; d: number; e: number; f: number }
/** n after m. */
export const Multiply = (m: HomMatrix, n: HomMatrix): HomMatrix => ({
  a: n.a * m.a + n.c * m.b, b: n.b * m.a + n.d * m.b,
  c: n.a * m.c + n.c * m.d, d: n.b * m.c + n.d * m.d,
  e: n.a * m.e + n.c * m.f + n.e, f: n.b * m.e + n.d * m.f + n.f,
});

/** What a matrix makes of the unit square: the rectangle, its slant, rotation and whether it is mirrored (B2DHomMatrix::decompose). */
export interface ObjGeometry { aRect: Rectangle; nShear: number; nRotate: number; bMirrorY: boolean }

/** TRGetBaseGeometry: the matrix that makes the object's outline of the unit square. */
export function TRGetBaseGeometry(aRect: Rectangle, nShear: number, nRotate: number): HomMatrix {
  const w = aRect.GetWidth(), h = aRect.GetHeight(), cx = aRect.Left() + w / 2, cy = aRect.Top() + h / 2;
  const r = (nRotate * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r), k = -Math.tan((nShear * Math.PI) / 180);
  const a = w * cos, b = w * sin, c = h * (k * cos - sin), d = h * (k * sin + cos);
  return { a, b, c, d, e: cx - (a + c) / 2, f: cy - (b + d) / 2 };
}

/** B2DHomMatrix::decompose into the object's parameters. */
export function Decompose(m: HomMatrix): ObjGeometry {
  const w = Math.hypot(m.a, m.b), r = w ? Math.atan2(m.b, m.a) : 0, cos = Math.cos(r), sin = Math.sin(r);
  // the second axis with the rotation taken back
  const sx = m.c * cos + m.d * sin, sy = -m.c * sin + m.d * cos;
  const nShear = sy ? (Math.atan(-sx / sy) * 180) / Math.PI : 0;
  const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round(Math.abs(sy)));
  const x = Math.round(m.e + (m.a + m.c) / 2 - W / 2), y = Math.round(m.f + (m.b + m.d) / 2 - H / 2);
  return { aRect: new Rectangle(x, y, x + W - 1, y + H - 1), nShear: Math.abs(nShear) < 0.005 ? 0 : Math.round(nShear * 100) / 100, nRotate: NormAngle360((r * 180) / Math.PI), bMirrorY: sy < 0 };
}

/** A point of an object's unturned coordinates where its slant and rotation about rRef show it. */
export function TurnPoint(p: Point, rRef: Point, nShear: number, nRotate: number): Point {
  const k = Math.tan((nShear * Math.PI) / 180);
  return RotatePoint(new Point(Math.round(p.X() - k * (p.Y() - rRef.Y())), p.Y()), rRef, nRotate);
}

/** The four corners of an object as shown: upper left, upper right, lower left, lower right. */
export function TurnedCorners(aRect: Rectangle, nShear: number, nRotate: number): [Point, Point, Point, Point] {
  const c = aRect.Center();
  const at = (p: Point) => TurnPoint(p, c, nShear, nRotate);
  return [at(aRect.TopLeft()), at(aRect.TopRight()), at(aRect.BottomLeft()), at(aRect.BottomRight())];
}

/** A point of the page in the object's unturned coordinates ("Unrotate", "Unshear"). */
export function UnturnPoint(p: Point, pObj: SdrObject): Point {
  const c = pObj.GetLogicRect().Center();
  const q = RotatePoint(p, c, -pObj.GetRotateAngle());
  const k = Math.tan((pObj.GetShearAngle() * Math.PI) / 180);
  return k ? new Point(Math.round(q.X() + k * (q.Y() - c.Y())), q.Y()) : q;
}

/** SdrObjTransformInfoRec::bRotateFreeAllowed: shapes, texts and graphics turn, groups of them (tables and charts do not). */
export const IsRotatable = (pObj: SdrObject): boolean => { const l = pObj.GetSubList(); return l ? l.GetObjCount() > 0 && [...l].every(IsRotatable) : !!pObj.mpShape || !!pObj.mpGraphic || pObj.IsTextObj(); };
/** SdrObjTransformInfoRec::bShearAllowed: shapes slant, and groups of them. */
export const IsShearable = (pObj: SdrObject): boolean => { const l = pObj.GetSubList(); return l ? l.GetObjCount() > 0 && [...l].every(IsShearable) : !!pObj.mpShape; };

/** Applies a map of the page (a rotation, slant or scale) to an object: TRSetBaseGeometry of the product. */
export function TransformObj(pObj: SdrObject, m: HomMatrix): void {
  // SdrObjGroup::NbcRotate and NbcShear: each of the group's objects about the same point
  const pSub = pObj.GetSubList();
  if (pSub) { for (const o of pSub) TransformObj(o, m); return; }
  if (!IsRotatable(pObj)) {
    // a table or chart goes to its new place upright
    const c = pObj.GetSnapRect().Center();
    pObj.NbcMove(Math.round(m.a * c.X() + m.c * c.Y() + m.e) - c.X(), Math.round(m.b * c.X() + m.d * c.Y() + m.f) - c.Y());
    return;
  }
  const r = pObj.GetLogicRect(), sh = pObj.mpShape;
  if (sh && sh.m_sType === 'line' && !sh.m_nRotate && !sh.m_nShear) {
    // a line is its two points
    const map = (x: number, y: number) => new Point(Math.round(m.a * x + m.c * y + m.e), Math.round(m.b * x + m.d * y + m.f));
    const [x1, x2] = sh.m_bFlipH ? [r.Right(), r.Left()] : [r.Left(), r.Right()], [y1, y2] = sh.m_bFlipV ? [r.Bottom(), r.Top()] : [r.Top(), r.Bottom()];
    const p = map(x1, y1), q = map(x2, y2);
    pObj.SetLogicRect(Rectangle.Normalize(p, q));
    pObj.mpShape = { ...sh, m_bFlipH: q.X() < p.X(), m_bFlipV: q.Y() < p.Y() };
    return;
  }
  const g = Decompose(Multiply(TRGetBaseGeometry(r, pObj.GetShearAngle(), pObj.GetRotateAngle()), m));
  // (a turn keeps the size exactly)
  if (Math.abs(g.aRect.GetWidth() - r.GetWidth()) <= 1 && Math.abs(g.aRect.GetHeight() - r.GetHeight()) <= 1) {
    const c = g.aRect.Center(), o = r.Center();
    pObj.NbcMove(c.X() - o.X(), c.Y() - o.Y());
  } else pObj.SetLogicRect(g.aRect);
  pObj.SetRotateAngle(g.nRotate);
  if (sh) {
    pObj.SetShearAngle(g.nShear);
    if (g.bMirrorY) pObj.mpShape = { ...pObj.mpShape!, m_bFlipV: !sh.m_bFlipV };
  }
}

/** An object flipped where it is: a shape's flip, an image's mirroring (a text stays readable), its rotation and slant the other way round. */
export function ImpMirror(pObj: SdrObject, bHorizontal: boolean): void {
  const s = pObj.mpShape;
  if (s) {
    pObj.mpShape = { ...s, ...(bHorizontal ? { m_bFlipH: !s.m_bFlipH } : { m_bFlipV: !s.m_bFlipV }), ...(s.m_nRotate ? { m_nRotate: (360 - s.m_nRotate) % 360 } : {}), ...(s.m_nShear ? { m_nShear: -s.m_nShear } : {}) };
    return;
  }
  if (pObj.GetRotateAngle()) pObj.SetRotateAngle(NormAngle360(-pObj.GetRotateAngle()));
  if (!pObj.mpGraphic) return;
  const m = pObj.GetMergedItemSet().SDRATTR_GRAFMIRROR ?? { bHori: false, bVert: false };
  const n = bHorizontal ? { ...m, bHori: !m.bHori } : { ...m, bVert: !m.bVert };
  pObj.SetMergedItemSet({ SDRATTR_GRAFMIRROR: n.bHori || n.bVert ? n : undefined });
}

/** SdrObject::NbcMirror about the middle of a rectangle, SdrObjGroup::NbcMirror every object of a group. */
export function NbcMirror(pObj: SdrObject, rAround: Rectangle, bHorizontal: boolean): void {
  const pSub = pObj.GetSubList();
  if (pSub) { for (const o of pSub) NbcMirror(o, rAround, bHorizontal); return; }
  ImpMirror(pObj, bHorizontal);
  const r = pObj.GetSnapRect();
  if (bHorizontal) pObj.NbcMove(rAround.Left() + rAround.Right() - r.Left() - r.Right(), 0);
  else pObj.NbcMove(0, rAround.Top() + rAround.Bottom() - r.Top() - r.Bottom());
}

/** SdrObject::NbcRotate about a point, clockwise degrees. */
export function NbcRotate(pObj: SdrObject, rRef: Point, nAngle: number): void {
  const a = (nAngle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), x = rRef.X(), y = rRef.Y();
  TransformObj(pObj, { a: cos, b: sin, c: -sin, d: cos, e: x - cos * x + sin * y, f: y - sin * x - cos * y });
}

/** SdrObject::NbcShear about a point: the slant in degrees (positive leaning the top to the right), of the rows or (bVShear) the columns. */
export function NbcShear(pObj: SdrObject, rRef: Point, nAngle: number, bVShear: boolean): void {
  const k = -Math.tan((nAngle * Math.PI) / 180);
  TransformObj(pObj, bVShear ? { a: 1, b: k, c: 0, d: 1, e: 0, f: -k * rRef.X() } : { a: 1, b: 0, c: k, d: 1, e: -k * rRef.Y(), f: 0 });
}
